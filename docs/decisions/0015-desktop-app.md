# 0015 Desktop app with a larger model run natively

Date: 2026-12-13
Status: accepted, amended by [0018](0018-larger-model-in-the-browser.md). Linux first; tried on a virtual display, not yet on a real desktop (see Consequences).

## Context

The browser app is limited to small models: DistilBERT is 138 MB and runs single-threaded in
WebAssembly. A comparison of larger models (eval/comparison/README.md, "Larger models for a desktop
app") found that `urchade/gliner_multi_pii-v1` (Apache-2.0), added to the rules and DistilBERT, raises
character recall on the three independent sets from 92.3 / 88.6 / 86.2 % to 99.6 / 99.3 / 95.9 %
(Nemotron-PII, Gretel, MultiGraSCCo), mostly street addresses, identity numbers and the rest of
person names. The cost is 11 to 21 points of character precision. Exported to ONNX with 8-bit weights
(366 MB) it gives the same results, but in single-threaded WebAssembly it takes about 6.5 s per 1,000
characters, five times the shipped model; natively, on the same 4-core laptop, about 0.7 s. A local
4B LLM was slower still and found less.

## Decision

A desktop app built with **Tauri 2** (the author's choice over Electron), for Linux first.

- **The same web app in the window.** `npm run build:desktop` builds it with one difference: the
  CSP's `connect-src` also allows Tauri's IPC origins (`ipc:`, `http://ipc.localhost`), which stay
  inside the app (`config/csp.ts`). Rules, DistilBERT (still downloaded on request from Hugging Face
  and verified, as in the browser), documents, OCR, review and audit are unchanged.
- **Extended detection, natively.** `desktop/gliner` is a Rust port of what the Python `gliner`
  package does around the network: the same text pieces as the evaluation (1,000 characters,
  150 overlap), word splitting, prompt and word mask, span enumeration, greedy flat decoding. ONNX
  Runtime is linked statically and uses every core. Parity is tested: the Rust engine returns the same
  entities as the Python package on a fixture of ten synthetic texts (`tests/parity.rs`) and on all
  200 evaluation documents it was run on (identical spans, scores within 0.0001).
- **Its spans are a model layer** (`src/core/ner/extended.ts`): the same 19 labels and the 0.5
  threshold that were measured, mapped to our types, merged by the usual policy (ADR 0004). The audit
  report records its version in `tool.extended` and `layers.extended`.
- **On by default, with a switch** (the author's choice): finding more is the reason for the desktop
  app. The switch is remembered in the window's local storage.
- **The model is never downloaded by the app.** `make desktop-model` copies it into the app's data
  folder (`~/.local/share/org.piilens.desktop/models/gliner-multi-pii-q8`) after checking it against
  the SHA-256 hashes pinned in `desktop/app/src/main.rs`; the app checks them again before loading.
  `make desktop-model-build` produces the file from the published model with the exact library
  versions that gave the pinned hash (`desktop/requirements-model.txt`). So that nobody has to
  rebuild it, the two files can also be published as assets of a GitHub release of this repository
  (tag `desktop-model-v1`), with the Apache-2.0 and MIT license texts and a notice of the changes
  (`desktop/model/`); `make desktop-model-download` fetches them and applies the same hash check. That
  download is a step the user runs, never something the app does.
- **CI** checks the Rust side on every push (`cargo fmt`, `clippy -D warnings`, `cargo test`), after
  installing the WebKitGTK packages and building the desktop web bundle the app embeds. The parity
  test against the Python package needs the model, so it runs in a manual job that downloads it from
  the release.
- **Saving** goes through the system's save dialog (a Rust command), because the web view has no
  downloads. The app's own commands are the only native capability the window has; the dialog plugin
  is used from Rust only.

## Consequences

- **What was tried in the window.** The build machine has no display, so the release build was run
  on a virtual X display (Xvfb) with WebKitGTK from the distribution's packages, driven by xdotool.
  Seen working: the window opens; the model is verified and loaded (the panel says "On"); typed text
  is analysed and names, addresses and dates come from the native model with DistilBERT off (rules
  cannot find them); the switch is shown; "Download .txt" opens the GTK save dialog and the file
  written holds only the masked text; the wording says "this window" and "on this computer". The
  `.deb` built with `tauri build` (23.5 MB) depends on `libwebkit2gtk-4.1-0` and `libgtk-3-0` only.
- **PDFs in the window, end to end** (`desktop/e2e/pdf.e2e.ts`, WebDriver through `tauri-driver`, same
  virtual display). A synthetic two-page PDF opened through the file input; pdf.js rendered it in
  WebKitGTK and the review boxes were drawn. With extended detection off the boxes were ADDRESS,
  ADDRESS, EMAIL, IBAN; on, a PERSON box was added for a lowercase name ("maria sanchez lopez") that
  the rules and DistilBERT missed. The export was "Verified", was saved through the real GTK save
  dialog (xdotool typed the path) and the saved file was read back: no text layer or metadata, and
  OCR of the pages, with the black boxes whitened, reads the labels ("Informe de alta", "Paciente",
  "Domicilio", "IBAN", the second page) and none of the values; a control shows the same OCR check
  does read every value when nothing covers it. The option that keeps pages without findings copied
  the second page unchanged and leaked nothing from the first. One box covered a whole line,
  including its "Correo:" label: more than needed, nothing missed. Clicks sent by WebDriver worked.
- **Measured end to end** (`eval/comparison/README.md`, "The desktop app, measured end to end"): the
  app's real pipeline (Rust engine, `ExtendedDetector`, `mergeSpans`) on the same 500 documents gives
  the character recall and precision of the earlier emulation exactly.
- **Not yet tried:** a real desktop session (window manager, GPU, themes), the GTK file chooser for
  opening files (the test sets the file input directly) and drag and drop. Mouse clicks sent
  by xdotool did not trigger the app's buttons on the virtual display, while keyboard activation and
  WebDriver clicks did; this looks like a test tool quirk and should be checked by hand.
- **Tried since** (December 2026, same test file): a scan with a digital stamp read by OCR, a Word document,
  and DistilBERT inside WebKitGTK. The last one found a serious fault: about 100 seconds after loading the
  model, WebKit's optimizing WebAssembly compiler took memory without limit until the system killed the
  page at 8 GB. `main.rs` now turns that compiler stage off (`JSC_useOMGJIT=0`). Memory stays at about
  850 MB and the model loads in 9 instead of 21 seconds; each analysis takes about 20% longer.
- More findings to review: the precision cost above is the honest size of it. Known false positives
  from a spot check: "committee" as an organization, "El paciente" as a person, and a title kept inside a name
  ("doctora Elena Ruiz Ortega"), which covers more than needed.
- The app needs 366 MB for the model plus about 1 to 2 GB of memory while it analyses.
- Windows and macOS are not built. Tauri supports both; each needs its own build machine or CI, and
  signing.
- The npm package `@tauri-apps/api` (Apache-2.0 OR MIT) is now a dependency of the web build too;
  outside the desktop app it is never called.
