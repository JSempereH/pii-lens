//! The Rust engine against what the Python package computed (fixtures/parity.json).
//!
//! Needs the quantized model: GLINER_MODEL_DIR=<dir with model_quantized.onnx and tokenizer.json>.
//! Skipped (passes with a note) when it is not set.

use std::path::PathBuf;

use pii_lens_gliner::Gliner;
use serde_json::Value;

/// Python counts code points, JavaScript (and this engine) UTF-16 units.
fn utf16(text: &str, cp: usize) -> usize {
    text.chars().take(cp).map(char::len_utf16).sum()
}

#[test]
fn matches_the_python_package() {
    let Ok(dir) = std::env::var("GLINER_MODEL_DIR") else {
        eprintln!("GLINER_MODEL_DIR not set: parity test skipped");
        return;
    };
    let dir = PathBuf::from(dir);
    let mut model = Gliner::load_unverified(
        &dir.join("model_quantized.onnx"),
        &dir.join("tokenizer.json"),
        4,
    )
    .unwrap();
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/parity.json")).expect("fixtures/parity.json");
    let labels: Vec<String> = fixture["labels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l.as_str().unwrap().to_string())
        .collect();
    let threshold = fixture["threshold"].as_f64().unwrap() as f32;
    let mut total = 0;
    for (i, case) in fixture["cases"].as_array().unwrap().iter().enumerate() {
        let text = case["text"].as_str().unwrap();
        let got = model.predict(text, &labels, threshold).unwrap();
        let want: Vec<(usize, usize, String, f64)> = case["spans"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| {
                (
                    utf16(text, s["s"].as_u64().unwrap() as usize),
                    utf16(text, s["e"].as_u64().unwrap() as usize),
                    s["label"].as_str().unwrap().to_string(),
                    s["p"].as_f64().unwrap(),
                )
            })
            .collect();
        assert_eq!(got.len(), want.len(), "case {i}: {got:?}\nwanted {want:?}");
        for (g, w) in got.iter().zip(&want) {
            assert_eq!(
                (g.start, g.end, g.label.as_str()),
                (w.0, w.1, w.2.as_str()),
                "case {i}"
            );
            assert!(
                (f64::from(g.score) - w.3).abs() < 2e-3,
                "case {i}: score {} against {}",
                g.score,
                w.3
            );
        }
        total += got.len();
    }
    eprintln!("{total} entities match");
}
