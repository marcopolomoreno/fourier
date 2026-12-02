//! Backend fino: E/S de arquivos e arquivos abertos pelo Finder.
//! Toda a análise e os gráficos rodam no webview (TypeScript).

use std::fs;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

/// Arquivos recebidos do sistema (duplo clique em .fpj) antes de a interface pedir.
#[derive(Default)]
struct OpenedFiles(Mutex<Vec<String>>);

/// Lê um arquivo como bytes (a interface decodifica: dados antigos podem ser Windows-1252).
#[tauri::command]
fn read_file_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| format!("{path}: {e}"))
}

/// Grava um arquivo de texto de forma atômica (arquivo temporário + rename).
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    write_atomic(&path, contents.as_bytes())
}

/// Grava bytes (imagem PNG de um gráfico) de forma atômica.
#[tauri::command]
fn write_file_bytes(path: String, contents: Vec<u8>) -> Result<(), String> {
    write_atomic(&path, &contents)
}

fn write_atomic(path: &str, contents: &[u8]) -> Result<(), String> {
    let tmp = format!("{path}.tmp-fourier");
    fs::write(&tmp, contents).map_err(|e| format!("{tmp}: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("{path}: {e}"))
}

/// Devolve (e esvazia) a lista de arquivos abertos pelo sistema.
#[tauri::command]
fn take_opened_files(state: tauri::State<OpenedFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(OpenedFiles::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![read_file_bytes, write_text_file, write_file_bytes, take_opened_files])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Fourier")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                let paths: Vec<String> = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect();
                if paths.is_empty() {
                    return;
                }
                // guarda para a interface pedir no boot e avisa se ela já estiver rodando
                app.state::<OpenedFiles>().0.lock().unwrap().extend(paths.clone());
                let _ = app.emit("open-files", paths);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
