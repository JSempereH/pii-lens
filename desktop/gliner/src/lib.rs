//! GLiNER span model (urchade/gliner_multi_pii-v1), run natively with ONNX Runtime.
//!
//! A port of what the Python `gliner` package does around the network, so that the desktop app finds
//! what `eval/comparison/desktop_models.py` measured:
//!
//! 1. The text is cut into pieces of at most 1,000 characters that overlap by about 150, at a
//!    newline or space (`chunks`, the same function as the evaluation).
//! 2. Each piece is split into words with the package's "whitespace" splitter.
//! 3. The prompt `<<ENT>> label ... <<SEP>>` is put before the words, and the whole is tokenized
//!    word by word. Each word is marked on its first sub-token (`words_mask`).
//! 4. Every span of up to 12 words is scored for every label. Spans above the threshold are kept
//!    greedily from the highest score, skipping any that overlaps one already kept.
//!
//! Offsets in the result are UTF-16 code units, as JavaScript counts them.

use std::fmt;
use std::path::Path;

use ort::session::Session;
use ort::session::builder::GraphOptimizationLevel;
use ort::value::Tensor;
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokenizers::{EncodeInput, InputSequence, Tokenizer};

/// Characters per piece of text and overlap between pieces (as in the evaluation).
pub const CHUNK_CHARS: usize = 1000;
pub const CHUNK_OVERLAP: usize = 150;

/// From the model's gliner_config.json.
const MAX_WIDTH: usize = 12;
const MAX_WORDS: usize = 384;
/// Words shared by two windows of a piece with more than `MAX_WORDS` words. More than `MAX_WIDTH`,
/// so an entity cut by one window is whole in the next.
const WORDS_OVERLAP: usize = 48;
const ENT_TOKEN: &str = "<<ENT>>";
const SEP_TOKEN: &str = "<<SEP>>";

#[derive(Debug)]
pub struct Error(String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

fn err(context: &str, e: impl fmt::Display) -> Error {
    Error(format!("{context}: {e}"))
}

/// One entity. `start` and `end` are UTF-16 offsets into the text given to `predict`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entity {
    pub start: usize,
    pub end: usize,
    pub label: String,
    pub score: f32,
}

/// The files of a model and the SHA-256 each one must have.
pub struct ModelFiles<'a> {
    pub model: (&'a Path, &'a str),
    pub tokenizer: (&'a Path, &'a str),
}

pub struct Gliner {
    /// Kept alive for as long as the session.
    _env: ort::environment::Environment,
    session: Session,
    tokenizer: Tokenizer,
    words: Regex,
}

/// SHA-256 of a file, lowercase hex.
pub fn sha256_file(path: &Path) -> Result<String, Error> {
    use std::io::Read;
    let mut f = std::fs::File::open(path).map_err(|e| err(&path.display().to_string(), e))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f
            .read(&mut buf)
            .map_err(|e| err(&path.display().to_string(), e))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn verified(path: &Path, sha256: &str) -> Result<(), Error> {
    let got = sha256_file(path)?;
    if got != sha256 {
        return Err(Error(format!(
            "{} does not match the pinned SHA-256 (expected {sha256}, found {got})",
            path.display()
        )));
    }
    Ok(())
}

impl Gliner {
    /// Loads the model after checking both files against their pinned hashes.
    pub fn load(files: &ModelFiles<'_>, threads: usize) -> Result<Self, Error> {
        verified(files.model.0, files.model.1)?;
        verified(files.tokenizer.0, files.tokenizer.1)?;
        Self::load_unverified(files.model.0, files.tokenizer.0, threads)
    }

    /// Loads without hash checks (tests and tools that already verified the files).
    pub fn load_unverified(model: &Path, tokenizer: &Path, threads: usize) -> Result<Self, Error> {
        let env = ort::init()
            .build()
            .map_err(|e| err("starting ONNX Runtime", e))?;
        let session = Session::builder(&env)
            .map_err(|e| err("loading the model", e))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| err("loading the model", e))?
            .with_intra_threads(threads.max(1))
            .map_err(|e| err("loading the model", e))?
            .commit_from_file(model)
            .map_err(|e| err("loading the model", e))?;
        let tokenizer =
            Tokenizer::from_file(tokenizer).map_err(|e| err("loading the tokenizer", e))?;
        // Python's `\w` in a str pattern is a letter, a number or "_" (str.isalnum() or "_").
        let words =
            Regex::new(r"[\p{L}\p{N}_]+(?:[-_][\p{L}\p{N}_]+)*|\S").map_err(|e| err("regex", e))?;
        Ok(Self {
            _env: env,
            session,
            tokenizer,
            words,
        })
    }

    /// Entities of `labels` in `text` scoring above `threshold`, ordered by position.
    pub fn predict(
        &mut self,
        text: &str,
        labels: &[String],
        threshold: f32,
    ) -> Result<Vec<Entity>, Error> {
        let chars: Vec<char> = text.chars().collect();
        // UTF-16 offset of every character boundary.
        let mut utf16 = Vec::with_capacity(chars.len() + 1);
        let mut at = 0usize;
        for c in &chars {
            utf16.push(at);
            at += c.len_utf16();
        }
        utf16.push(at);
        let mut out = Vec::new();
        for (start, end) in chunks(&chars, CHUNK_CHARS, CHUNK_OVERLAP) {
            let piece: String = chars[start..end].iter().collect();
            let words = split_words(&self.words, &piece);
            for (from, to) in word_windows(words.len(), MAX_WORDS, WORDS_OVERLAP) {
                for (s, e, label, score) in
                    self.predict_words(&words[from..to], labels, threshold)?
                {
                    out.push(Entity {
                        start: utf16[start + s],
                        end: utf16[start + e],
                        label,
                        score,
                    });
                }
            }
        }
        Ok(out)
    }

    /// Entities among at most `MAX_WORDS` words, as character (code point) offsets.
    fn predict_words(
        &mut self,
        words: &[Word],
        labels: &[String],
        threshold: f32,
    ) -> Result<Vec<(usize, usize, String, f32)>, Error> {
        if words.is_empty() || labels.is_empty() {
            return Ok(Vec::new());
        }
        let n = words.len();

        let mut input: Vec<String> = Vec::with_capacity(2 * labels.len() + 1 + n);
        for l in labels {
            input.push(ENT_TOKEN.to_string());
            input.push(l.clone());
        }
        input.push(SEP_TOKEN.to_string());
        let prompt = input.len();
        input.extend(words.iter().map(|w| w.text.clone()));

        let enc = self
            .tokenizer
            .encode(EncodeInput::Single(InputSequence::from(input)), true)
            .map_err(|e| err("tokenizing", e))?;
        let ids: Vec<i64> = enc.get_ids().iter().map(|&i| i64::from(i)).collect();
        let len = ids.len();
        let mut words_mask = vec![0i64; len];
        let mut prev: Option<u32> = None;
        for (i, wid) in enc.get_word_ids().iter().enumerate() {
            if let Some(w) = *wid {
                let w_usize = w as usize;
                if prev != Some(w) && w_usize >= prompt {
                    words_mask[i] = (w_usize - prompt + 1) as i64;
                }
            }
            prev = *wid;
        }

        let spans = n * MAX_WIDTH;
        let mut span_idx = Vec::with_capacity(spans * 2);
        let mut span_mask = Vec::with_capacity(spans);
        for i in 0..n {
            for k in 0..MAX_WIDTH {
                span_idx.push(i as i64);
                span_idx.push((i + k) as i64);
                span_mask.push(i + k < n);
            }
        }

        let tensor = |shape: Vec<usize>, data: Vec<i64>| {
            Tensor::from_array((shape, data)).map_err(|e| err("input", e))
        };
        let inputs = ort::inputs![
            "input_ids" => tensor(vec![1, len], ids)?,
            "attention_mask" => tensor(vec![1, len], vec![1; len])?,
            "words_mask" => tensor(vec![1, len], words_mask)?,
            "text_lengths" => tensor(vec![1, 1], vec![n as i64])?,
            "span_idx" => tensor(vec![1, spans, 2], span_idx)?,
            "span_mask" => Tensor::from_array((vec![1, spans], span_mask)).map_err(|e| err("input", e))?,
        ];
        let outputs = self
            .session
            .run(inputs)
            .map_err(|e| err("running the model", e))?;
        let (shape, logits) = outputs["logits"]
            .try_extract_tensor::<f32>()
            .map_err(|e| err("reading the output", e))?;
        let classes = labels.len();
        if shape.len() != 4
            || shape[1] as usize != n
            || shape[2] as usize != MAX_WIDTH
            || shape[3] as usize != classes
        {
            return Err(Error(format!("unexpected output shape {shape:?}")));
        }

        // Candidates in the order torch.where returns them: by span, then by class.
        let mut cands: Vec<(usize, usize, usize, f32)> = Vec::new();
        for i in 0..n {
            for k in 0..MAX_WIDTH {
                if i + k >= n {
                    continue;
                }
                for c in 0..classes {
                    let p = sigmoid(logits[(i * MAX_WIDTH + k) * classes + c]);
                    if p > threshold {
                        cands.push((i, i + k, c, p));
                    }
                }
            }
        }
        Ok(greedy(cands)
            .into_iter()
            .map(|(s, e, c, p)| (words[s].start, words[e].end, labels[c].clone(), p))
            .collect())
    }
}

/// Ranges of at most `size` words that together cover `n` words.
///
/// The Python package drops the words of a piece after the first 384. Ordinary prose never gets
/// there (1,000 characters are about 200 words), but tables of figures and letter-spaced text do,
/// because every punctuation mark and every single letter is a word, and what came after was
/// silently not analysed.
fn word_windows(n: usize, size: usize, overlap: usize) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = 0;
    while start < n {
        let end = n.min(start + size);
        out.push((start, end));
        if end == n {
            break;
        }
        start = end - overlap;
    }
    out
}

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// Flat decoding: highest score first, a span is dropped when it overlaps one already kept.
/// Returns the kept spans ordered by start word (a stable sort, as Python's).
fn greedy(mut cands: Vec<(usize, usize, usize, f32)>) -> Vec<(usize, usize, usize, f32)> {
    cands.sort_by(|a, b| b.3.total_cmp(&a.3));
    let mut kept: Vec<(usize, usize, usize, f32)> = Vec::new();
    for c in cands {
        let overlaps = kept
            .iter()
            .any(|k| (k.0, k.1) == (c.0, c.1) || !(c.0 > k.1 || k.0 > c.1));
        if !overlaps {
            kept.push(c);
        }
    }
    kept.sort_by_key(|k| k.0);
    kept
}

/// A word and its character (code point) range in the piece.
#[derive(Debug, Clone, PartialEq)]
pub struct Word {
    pub text: String,
    pub start: usize,
    pub end: usize,
}

fn split_words(re: &Regex, text: &str) -> Vec<Word> {
    // Byte offset to character offset.
    let mut char_at = vec![0usize; text.len() + 1];
    let mut ci = 0;
    for (b, _) in text.char_indices() {
        char_at[b] = ci;
        ci += 1;
    }
    char_at[text.len()] = ci;
    re.find_iter(text)
        .map(|m| Word {
            text: m.as_str().to_string(),
            start: char_at[m.start()],
            end: char_at[m.end()],
        })
        .collect()
}

/// Pieces of at most `size` characters, cut at the last newline or space in their second half,
/// each starting after a space about `overlap` characters before the previous piece ends.
/// Character (code point) ranges. A port of `chunks` in eval/comparison/desktop_models.py.
pub fn chunks(text: &[char], size: usize, overlap: usize) -> Vec<(usize, usize)> {
    let n = text.len();
    let mut out = Vec::new();
    let mut start = 0usize;
    // Python's str.rfind/find over [lo, hi): the index, or None.
    let rfind = |c: char, lo: usize, hi: usize| (lo..hi.min(n)).rev().find(|&i| text[i] == c);
    let find = |c: char, lo: usize, hi: usize| (lo..hi.min(n)).find(|&i| text[i] == c);
    while start < n {
        let mut end = n.min(start + size);
        if end < n {
            let lo = start + size / 2;
            let cut = rfind('\n', lo, end).max(rfind(' ', lo, end));
            if let Some(cut) = cut.filter(|&c| c > start) {
                end = cut;
            }
        }
        out.push((start, end));
        if end >= n {
            break;
        }
        let next = end.saturating_sub(overlap);
        start = match find(' ', next, end) {
            Some(sp) if sp > start => sp + 1,
            _ => end,
        };
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_words_like_the_python_splitter() {
        let re = Regex::new(r"[\p{L}\p{N}_]+(?:[-_][\p{L}\p{N}_]+)*|\S").unwrap();
        let w: Vec<String> = split_words(&re, "Pérez-Gómez, jose_perez@example.org ☕!")
            .into_iter()
            .map(|w| w.text)
            .collect();
        assert_eq!(
            w,
            [
                "Pérez-Gómez",
                ",",
                "jose_perez",
                "@",
                "example",
                ".",
                "org",
                "☕",
                "!"
            ]
        );
    }

    #[test]
    fn keeps_the_best_of_overlapping_spans() {
        let kept = greedy(vec![
            (0, 1, 0, 0.6),
            (1, 2, 1, 0.9),
            (3, 3, 0, 0.7),
            (3, 3, 1, 0.8),
        ]);
        assert_eq!(kept, vec![(1, 2, 1, 0.9), (3, 3, 1, 0.8)]);
    }

    #[test]
    fn windows_cover_every_word() {
        assert_eq!(word_windows(0, 384, 48), vec![]);
        assert_eq!(word_windows(384, 384, 48), vec![(0, 384)]);
        assert_eq!(word_windows(500, 384, 48), vec![(0, 384), (336, 500)]);
    }

    #[test]
    fn cuts_long_text_into_overlapping_pieces() {
        let text: Vec<char> = "word ".repeat(500).chars().collect();
        let c = chunks(&text, 1000, 150);
        assert_eq!(c.first(), Some(&(0, 999)));
        assert!(
            c.windows(2)
                .all(|w| w[1].0 < w[0].1 && w[1].0 > w[0].1 - 160)
        );
        assert_eq!(c.last().map(|x| x.1), Some(text.len()));
    }
}
