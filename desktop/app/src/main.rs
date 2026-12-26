//! PII Lens desktop: the web app in a native window, plus a larger detection model run natively.
//!
//! The window shows the same build as the web version (`npm run build:desktop`). What the desktop
//! adds is in this file:
//!
//! - **Extended detection.** The GLiNER model measured in eval/comparison/README.md
//!   (urchade/gliner_multi_pii-v1, ONNX, 8-bit weights), run by ONNX Runtime with every core. It is
//!   loaded from the app's data folder, checked against pinned SHA-256 hashes first, and never
//!   downloaded by the app (`make desktop-model` puts it there).
//! - **Saving files** through the system's save dialog, because the web view has no downloads.
//!
//! Nothing here opens a network connection. The text to analyse arrives over IPC from the window
//! and the entities go back the same way.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use pii_lens_gliner::{Entity, Gliner, ModelFiles};
use serde::Serialize;
use tauri::Manager;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

/// Folder name under the app's data directory, and the files it must hold.
const MODEL_DIR: &str = "models/gliner-multi-pii-q8";
const MODEL_FILE: &str = "model_quantized.onnx";
const MODEL_SHA256: &str = "c98e7d75dd67e9c71e0efc8842809d3b95f06d7e5001f5440154dfdb92311198";
const TOKENIZER_FILE: &str = "tokenizer.json";
const TOKENIZER_SHA256: &str = "c5b8041501fcdee792b9b112dd592861f04391a24633a73fd9f05aaaf6e8eff1";

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
enum ModelState {
    Loading,
    Ready,
    /// The files are not there. `dir` is where they are expected.
    Missing {
        dir: String,
    },
    Failed {
        message: String,
    },
}

struct Extended {
    state: Mutex<ModelState>,
    model: Mutex<Option<Gliner>>,
}

fn model_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|d| d.join(MODEL_DIR))
        .map_err(|e| e.to_string())
}

/// Verifies and loads the model in the background, so the window opens at once.
fn start_loading(app: &tauri::AppHandle, ext: Arc<Extended>) {
    let dir = match model_dir(app) {
        Ok(d) => d,
        Err(message) => {
            *ext.state.lock().unwrap() = ModelState::Failed { message };
            return;
        }
    };
    std::thread::spawn(move || {
        let model = dir.join(MODEL_FILE);
        let tokenizer = dir.join(TOKENIZER_FILE);
        if !model.exists() || !tokenizer.exists() {
            *ext.state.lock().unwrap() = ModelState::Missing {
                dir: dir.display().to_string(),
            };
            return;
        }
        let threads = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4);
        let files = ModelFiles {
            model: (&model, MODEL_SHA256),
            tokenizer: (&tokenizer, TOKENIZER_SHA256),
        };
        match Gliner::load(&files, threads) {
            Ok(g) => {
                *ext.model.lock().unwrap() = Some(g);
                *ext.state.lock().unwrap() = ModelState::Ready;
            }
            Err(e) => {
                *ext.state.lock().unwrap() = ModelState::Failed {
                    message: e.to_string(),
                }
            }
        }
    });
}

#[tauri::command]
fn extended_status(ext: tauri::State<'_, Arc<Extended>>) -> ModelState {
    ext.state.lock().unwrap().clone()
}

/// Entities of `labels` in `text` above `threshold`. Offsets are UTF-16, as JavaScript counts.
#[tauri::command]
async fn extended_detect(
    ext: tauri::State<'_, Arc<Extended>>,
    text: String,
    labels: Vec<String>,
    threshold: f32,
) -> Result<Vec<Entity>, String> {
    let ext = Arc::clone(&ext);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = ext.model.lock().map_err(|e| e.to_string())?;
        let model = guard.as_mut().ok_or("the extended model is not loaded")?;
        model
            .predict(&text, &labels, threshold)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Asks where to save and writes the bytes of the request body there. The suggested file name
/// comes in the `x-filename` header (URI-encoded). Returns false when the user cancels.
#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let name = request
        .headers()
        .get("x-filename")
        .and_then(|v| v.to_str().ok())
        .map(decode_uri_component)
        .unwrap_or_else(|| "pii-lens-output".to_string());
    let bytes = bytes.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_file_name(&name)
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let chosen = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;
    let Some(path) = chosen else { return Ok(false) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(true)
}

/// Percent-decoding for the file name header (UTF-8).
fn decode_uri_component(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        if b[i] == b'%'
            && i + 2 < b.len()
            && let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2]))
        {
            out.push((h * 16 + l) as u8);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Turns off the last optimizing stage ("OMG") of WebKitGTK's WebAssembly compiler.
///
/// With the optional browser model loaded, that stage started on one of ONNX Runtime's functions about
/// 100 seconds later and took some 170 MB more every second, with the window idle, until the system
/// killed the page at 8 GB (WebKitGTK 2.52.6, December 2026). Without it memory stays at 850 MB, the
/// model loads and OCR runs in about half the time, and the model itself is about 20% slower. The
/// native model does not use WebAssembly. A value set by the user is respected.
#[cfg(target_os = "linux")]
fn tame_webassembly_compiler() {
    if std::env::var_os("JSC_useOMGJIT").is_none() {
        // SAFETY: called first thing in main, before any other thread exists.
        unsafe { std::env::set_var("JSC_useOMGJIT", "0") };
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    tame_webassembly_compiler();
    let ext = Arc::new(Extended {
        state: Mutex::new(ModelState::Loading),
        model: Mutex::new(None),
    });
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Arc::clone(&ext))
        .setup(move |app| {
            start_loading(app.handle(), Arc::clone(&ext));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            extended_status,
            extended_detect,
            save_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running PII Lens");
}

#[cfg(test)]
mod tests {
    use super::decode_uri_component;

    #[test]
    fn decodes_file_names() {
        assert_eq!(
            decode_uri_component("informe%20final%C3%B1.pdf"),
            "informe finalñ.pdf"
        );
        assert_eq!(decode_uri_component("100%"), "100%");
    }
}
