//! Backend fino: E/S de arquivos e arquivos abertos pelo sistema (Finder, Explorador de Arquivos).
//! Toda a análise e os gráficos rodam no webview (TypeScript).

use std::fs;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

/// Arquivos recebidos do sistema (duplo clique em .fpj) antes de a interface pedir.
struct OpenedFiles(Mutex<Vec<String>>);

/// Lê um arquivo como bytes (a interface decodifica: dados antigos podem ser Windows-1252).
#[tauri::command]
fn read_file_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    // arrastar uma pasta (ou um .app, que é uma pasta) para a janela chega aqui
    if std::path::Path::new(&path).is_dir() {
        return Err(format!("{path}: é uma pasta, não um arquivo"));
    }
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

/// Biblioteca de modelos de gráfico, na pasta de dados do app (vale para todos os projetos).
fn templates_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map(|d| d.join("modelos.json")).map_err(|e| e.to_string())
}

/// O texto da biblioteca; `None` se ainda não há nenhuma.
#[tauri::command]
fn read_templates(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = templates_path(&app)?;
    match fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

#[tauri::command]
fn write_templates(app: tauri::AppHandle, contents: String) -> Result<(), String> {
    let path = templates_path(&app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    write_atomic(&path.to_string_lossy(), contents.as_bytes())
}

/// Põe um gráfico na área de transferência. O corpo do pedido vem em binário: três partes, cada
/// uma precedida do tamanho (u32, little-endian): o vetor (PDF no Mac, EMF no Windows), o PNG e,
/// no Windows, o bitmap (DIB) para os programas que não aceitam nem vetor nem PNG.
#[tauri::command]
fn copy_image(window: tauri::WebviewWindow, request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("imagem em formato inesperado".into());
    };
    let parts = split_parts(body).ok_or("imagem incompleta")?;
    let [vector, png, dib] = parts;
    copy_to_clipboard(&window, vector, png, dib)
}

/// As três partes de `copy_image`.
fn split_parts(mut b: &[u8]) -> Option<[&[u8]; 3]> {
    let mut out: [&[u8]; 3] = [&[], &[], &[]];
    for part in out.iter_mut() {
        let len = u32::from_le_bytes(b.get(..4)?.try_into().ok()?) as usize;
        *part = b.get(4..4 + len)?;
        b = &b[4 + len..];
    }
    Some(out)
}

#[cfg(target_os = "macos")]
fn copy_to_clipboard(_window: &tauri::WebviewWindow, pdf: &[u8], png: &[u8], _dib: &[u8]) -> Result<(), String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypePDF, NSPasteboardTypePNG};
    use objc2_foundation::NSData;
    let board = NSPasteboard::generalPasteboard();
    board.clearContents();
    let ok = unsafe {
        board.setData_forType(Some(&NSData::with_bytes(pdf)), NSPasteboardTypePDF)
            && board.setData_forType(Some(&NSData::with_bytes(png)), NSPasteboardTypePNG)
    };
    if ok { Ok(()) } else { Err("a área de transferência recusou a imagem".into()) }
}

#[cfg(windows)]
fn copy_to_clipboard(window: &tauri::WebviewWindow, emf: &[u8], png: &[u8], dib: &[u8]) -> Result<(), String> {
    use windows_sys::Win32::Graphics::Gdi::{DeleteEnhMetaFile, SetEnhMetaFileBits};
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData};
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows_sys::Win32::System::Ole::{CF_DIB, CF_ENHMETAFILE};

    /// Cópia dos bytes num bloco de memória global (o sistema fica com ele se a área aceitar).
    unsafe fn global(data: &[u8]) -> Option<*mut core::ffi::c_void> {
        let h = GlobalAlloc(GMEM_MOVEABLE, data.len());
        if h.is_null() { return None; }
        let p = GlobalLock(h) as *mut u8;
        if p.is_null() { GlobalFree(h); return None; }
        core::ptr::copy_nonoverlapping(data.as_ptr(), p, data.len());
        GlobalUnlock(h);
        Some(h)
    }

    // a área de transferência precisa de um dono (a janela), senão SetClipboardData falha
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as *mut core::ffi::c_void;
    unsafe {
        if OpenClipboard(hwnd) == 0 {
            return Err("a área de transferência está ocupada por outro programa".into());
        }
        EmptyClipboard();
        // primeiro o vetor: o Office escolhe o formato mais rico que encontrar
        let meta = SetEnhMetaFileBits(emf.len() as u32, emf.as_ptr());
        let vector_ok = !meta.is_null() && !SetClipboardData(CF_ENHMETAFILE as u32, meta).is_null();
        if !meta.is_null() && !vector_ok { DeleteEnhMetaFile(meta); }
        let name: Vec<u16> = "PNG".encode_utf16().chain(Some(0)).collect();
        for (format, data) in [(RegisterClipboardFormatW(name.as_ptr()), png), (CF_DIB as u32, dib)] {
            if data.is_empty() || format == 0 { continue; }
            if let Some(h) = global(data) {
                if SetClipboardData(format, h).is_null() { GlobalFree(h); }
            }
        }
        CloseClipboard();
        if vector_ok { Ok(()) } else { Err("a área de transferência recusou o gráfico em EMF".into()) }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn copy_to_clipboard(_window: &tauri::WebviewWindow, _vector: &[u8], _png: &[u8], _dib: &[u8]) -> Result<(), String> {
    Err("cópia em vetor só no macOS e no Windows".into())
}

/// Os arquivos passados na linha de comando: é assim que o Windows e o Linux entregam o duplo
/// clique e o “Abrir com” (o macOS usa o evento `Opened`, abaixo).
fn command_line_files() -> Vec<String> {
    std::env::args_os()
        .skip(1)
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// Devolve (e esvazia) a lista de arquivos abertos pelo sistema.
#[tauri::command]
fn take_opened_files(state: tauri::State<OpenedFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(OpenedFiles(Mutex::new(command_line_files())))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![read_file_bytes, write_text_file, write_file_bytes, take_opened_files, read_templates, write_templates, copy_image])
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
