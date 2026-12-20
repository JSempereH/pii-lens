//! Runs the engine over an evaluation set, for comparison with the Python predictions.
//!
//!   cargo run --release -p pii-lens-gliner --example run_jsonl -- <model dir> <dataset.jsonl> <ids.txt> <out.jsonl>
//!
//! Labels and threshold come from tests/fixtures/parity.json (the evaluation's). Output: one line
//! per document, {"id", "spans": [{"start","end","label","score"}] (UTF-16 offsets), "ms"}.

use std::io::Write;
use std::path::PathBuf;
use std::time::Instant;

use pii_lens_gliner::Gliner;
use serde_json::{Value, json};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [dir, dataset, ids, out] = &args[..] else {
        eprintln!("usage: run_jsonl <model dir> <dataset.jsonl> <ids.txt> <out.jsonl>");
        std::process::exit(2);
    };
    let dir = PathBuf::from(dir);
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    let mut model = Gliner::load_unverified(
        &dir.join("model_quantized.onnx"),
        &dir.join("tokenizer.json"),
        threads,
    )
    .unwrap();
    let fixture: Value =
        serde_json::from_str(include_str!("../tests/fixtures/parity.json")).unwrap();
    let labels: Vec<String> = fixture["labels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l.as_str().unwrap().to_string())
        .collect();
    let threshold = fixture["threshold"].as_f64().unwrap() as f32;
    let docs: std::collections::HashMap<String, String> = std::fs::read_to_string(dataset)
        .unwrap()
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let v: Value = serde_json::from_str(l).unwrap();
            (
                v["id"].as_str().unwrap().to_string(),
                v["text"].as_str().unwrap().to_string(),
            )
        })
        .collect();
    let mut f = std::fs::File::create(out).unwrap();
    for id in std::fs::read_to_string(ids).unwrap().split_whitespace() {
        let t = Instant::now();
        let spans = model.predict(&docs[id], &labels, threshold).unwrap();
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        writeln!(f, "{}", json!({ "id": id, "spans": spans, "ms": ms })).unwrap();
    }
}
