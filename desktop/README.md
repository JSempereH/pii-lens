# PII Lens desktop

The web app in a native window, plus **extended detection**: a larger model
(`urchade/gliner_multi_pii-v1`, ONNX, 8-bit weights, 366 MB) run natively on every core. Why and how
it was chosen: [ADR 0015](../docs/decisions/0015-desktop-app.md) and
[the measurement](../eval/comparison/README.md#larger-models-for-a-desktop-app-december-2026).
Linux only for now.

## Build and run

Once, the system packages Tauri needs (Ubuntu or Debian) and Rust:

```bash
sudo apt install -y pkg-config build-essential libwebkit2gtk-4.1-dev libssl-dev libxdo-dev \
  libayatana-appindicator3-dev librsvg2-dev
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Then, from the repository root:

```bash
make desktop-model-download   # downloads and installs the model (see below)
make desktop-dev              # runs the app from source
make desktop                  # builds a .deb under desktop/target/release/bundle/deb
```

## The model

The app never downloads it. It looks in `~/.local/share/org.piilens.desktop/models/gliner-multi-pii-q8`
for `model_quantized.onnx` and `tokenizer.json`, checks both against SHA-256 hashes pinned in
`app/src/main.rs`, and only then loads them. Without them it works like the browser version and the
panel says where the files go.

Three ways to put them there, all with the same hash check:

- `make desktop-model-download` downloads the two files (382 MB) from the folder URL in
  `PII_LENS_MODEL_URL` (for example a GitHub release, see "Publishing the model") into
  `eval/.model-cache/desktop/gliner-multi-pii-q8`, then installs them. A file with another hash is
  deleted, not installed. No release is published yet and no default URL is set, so until then use
  one of the two other ways.
- `make desktop-model` copies them from `eval/.model-cache/desktop/gliner-multi-pii-q8` (produced by
  the evaluation or by the download).
- `make desktop-model-build` produces that folder from the published model: it downloads the model at
  the pinned revision and quantizes it with `eval/comparison/quantize_gliner.py`, using the exact
  library versions in `requirements-model.txt` (other versions may give a file with another hash,
  which the app refuses). It needs Python and about 2 GB of downloads.

The files are derived from `urchade/gliner_multi_pii-v1` (Apache-2.0) and the `mdeberta-v3-base`
tokenizer (MIT), not covered by the EUPL: see [`model/NOTICE.md`](model/NOTICE.md).

### Publishing the model

Done once by the maintainer, from a folder whose files match the pins (`make desktop-model` checks
that), with the [GitHub CLI](https://cli.github.com):

```bash
M=eval/.model-cache/desktop/gliner-multi-pii-q8
gh release create desktop-model-v1 --title "Desktop model (GLiNER multi-PII, 8-bit)" \
  --notes-file desktop/model/NOTICE.md \
  "$M/model_quantized.onnx" "$M/tokenizer.json" \
  desktop/model/NOTICE.md desktop/model/LICENSE-Apache-2.0.txt desktop/model/LICENSE-MIT-mdeberta.txt
```

If the pins in `app/src/main.rs` ever change, publish under a new tag and point `PII_LENS_MODEL_URL` at it.
Once published, the URL can be made the default in `scripts/desktop-model.mjs` (`RELEASE_URL`).

## Layout

```
gliner/   the engine: a Rust port of the Python gliner package's preprocessing and decoding
          tests/parity.rs checks it against the package's output (GLINER_MODEL_DIR=<model folder>)
          tests/make_fixtures.py regenerates that fixture from the evaluation environment
          examples/run_jsonl.rs runs it over an evaluation set
app/      the Tauri app: loads and verifies the model, detection and file saving commands
```

The window shows the web build made with `npm run build:desktop`; the only difference from the web
build is that its CSP allows Tauri's local IPC. In the window, `src/core/desktop.ts` reaches the Rust
side and `src/core/ner/extended.ts` turns its entities into a model layer.

## Tests

```bash
cd desktop
cargo test --release -p pii-lens-gliner        # unit tests; the parity test needs GLINER_MODEL_DIR
GLINER_MODEL_DIR=~/.local/share/org.piilens.desktop/models/gliner-multi-pii-q8 \
  cargo test --release -p pii-lens-gliner
```

The TypeScript side is covered by `npm run check` (extended detector, panel, CSP).

CI (`.github/workflows/ci.yml`, job `desktop`) runs `cargo fmt --check`, `clippy -D warnings` and
`cargo test` on every push, and checks that the crate license list
([`docs/third-party-rust.md`](../docs/third-party-rust.md), `npm run licenses:rust`) is current; the manual job `desktop-parity` downloads the model from the release and
runs the parity test.

### End-to-end tests of the window

`e2e/pdf.e2e.ts` drives the real app over WebDriver: it opens synthetic PDFs, compares the findings
with and without extended detection, exports through the GTK save dialog and reads the saved file back
by OCR (black boxes whitened first, with a control that the same check does read the values when
nothing covers them). It needs a display, a release build (`make desktop`),
[`tauri-driver`](https://crates.io/crates/tauri-driver), `WebKitWebDriver` (Debian and Ubuntu package
`webkitgtk-webdriver`) and `xdotool`:

```bash
cargo install tauri-driver --locked
tauri-driver &                       # listens on 127.0.0.1:4444
PII_LENS_DESKTOP_E2E=1 npx vitest run --config desktop/e2e/vitest.config.ts
```

It uses the installed model and the app's saved settings, and its windows appear on screen while it
runs. Not in CI (no display there).

## Limits

- More findings to review: on independent test sets, 11 to 21 points less character precision than
  the browser app, for 7 to 11 points more recall.
- About 0.7 s per 1,000 characters on a 4-core laptop, and 1 to 2 GB of memory while it analyses.
- The window runs in WebKitGTK, not Chromium: the browser end-to-end tests (Chromium) do not cover it.
  `e2e/pdf.e2e.ts` covers PDFs in the window; it was run on a virtual display only (ADR 0015 lists
  what was and was not checked).
- Not built for Windows or macOS.
