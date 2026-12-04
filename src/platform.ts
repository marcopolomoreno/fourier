/**
 * Ponte com o Tauri (arquivos, diálogos, janela). Fora do Tauri (Vite no navegador, usado para
 * mexer na interface) os arquivos são escolhidos pelo navegador e salvos como download.
 */
import { invoke, isTauri } from '@tauri-apps/api/core';
import { shortcutText, type Where } from './ui/shortcuts';

export const inTauri = isTauri();
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const APP_NAME = 'Fourier';
export const WHERE: Where = { mac: isMac, browser: !inTauri };
/** Um atalho como aparece escrito neste sistema. */
export const shortcut = (accel: string) => shortcutText(accel, WHERE);

// no macOS o diálogo junta as extensões de todos os filtros e apaga o resto ("*" não libera nada)
const PROJECT_FILTER = [{ name: 'Projeto do Fourier', extensions: ['fpj'] }];
const FOREIGN_FILTER = [{ name: 'Projeto de outro programa de análise de dados (.opj, .opju)', extensions: ['opj', 'opju'] }];
const OPEN_FILTER = [...PROJECT_FILTER, ...FOREIGN_FILTER];
const DATA_FILTER = [
  { name: 'Dados em colunas (.txt, .csv, .dat)', extensions: ['txt', 'csv', 'dat', 'tsv', 'prn', 'asc'] },
  ...FOREIGN_FILTER,
  { name: 'Todos os arquivos', extensions: ['*'] },
];

// ---------------------------------------------------------------- navegador

const webFiles = new Map<string, Uint8Array>();

function pickWeb(accept: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      const key = `web:${f.name}`;
      webFiles.set(key, new Uint8Array(await f.arrayBuffer()));
      resolve(key);
    };
    input.click();
  });
}

function download(name: string, data: Uint8Array | string, type: string) {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/^web:/, '').split('/').pop()!;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

/** Registra um arquivo solto na janela do navegador. */
export async function registerWebFile(f: File): Promise<string> {
  const key = `web:${f.name}`;
  webFiles.set(key, new Uint8Array(await f.arrayBuffer()));
  return key;
}

// ---------------------------------------------------------------- arquivos

export async function readBytes(path: string): Promise<Uint8Array> {
  if (!inTauri || path.startsWith('web:')) {
    const b = webFiles.get(path);
    if (!b) throw new Error(`arquivo não encontrado: ${path}`);
    return b;
  }
  return new Uint8Array(await invoke<ArrayBuffer>('read_file_bytes', { path }));
}

export async function writeText(path: string, contents: string): Promise<void> {
  if (!inTauri) return download(path, contents, 'application/json');
  await invoke('write_text_file', { path, contents });
}

export async function writeBytes(path: string, contents: Uint8Array): Promise<void> {
  if (!inTauri) return download(path, contents, 'application/octet-stream');
  await invoke('write_file_bytes', { path, contents: Array.from(contents) });
}

/** Projeto do Fourier (.fpj) ou de outro programa (.opj). */
export async function pickOpenProject(): Promise<string | null> {
  if (!inTauri) return pickWeb('.fpj,.opj,.opju');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: OPEN_FILTER });
  return typeof r === 'string' ? r : null;
}

/** Projeto de outro programa de análise de dados (.opj). */
export async function pickOpenForeign(): Promise<string | null> {
  if (!inTauri) return pickWeb('.opj,.opju');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: FOREIGN_FILTER });
  return typeof r === 'string' ? r : null;
}

export async function pickImport(): Promise<string[]> {
  if (!inTauri) { const r = await pickWeb('.txt,.csv,.dat,.tsv,.prn,.asc,.opj,.opju,text/plain'); return r ? [r] : []; }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: true, directory: false, filters: DATA_FILTER });
  return Array.isArray(r) ? r : typeof r === 'string' ? [r] : [];
}

export async function pickSaveProject(defaultPath: string): Promise<string | null> {
  if (!inTauri) {
    const name = window.prompt('Nome do arquivo:', defaultPath.split('/').pop());
    return name ? `web:${name.endsWith('.fpj') ? name : name + '.fpj'}` : null;
  }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const r = await save({ defaultPath, filters: PROJECT_FILTER });
  if (!r) return null;
  return /\.fpj$/i.test(r) ? r : `${r}.fpj`;
}

/** Onde exportar uma figura (PNG, SVG ou PDF). */
export async function pickExport(defaultPath: string, ext: 'png' | 'svg' | 'pdf'): Promise<string | null> {
  if (!inTauri) return `web:${defaultPath.split('/').pop()}`;
  const { save } = await import('@tauri-apps/plugin-dialog');
  const name = ext === 'png' ? 'Imagem PNG' : ext === 'svg' ? 'Imagem vetorial SVG' : 'Documento PDF (vetorial)';
  const r = await save({ defaultPath, filters: [{ name, extensions: [ext] }] });
  if (!r) return null;
  return r.toLowerCase().endsWith(`.${ext}`) ? r : `${r}.${ext}`;
}

// ---------------------------------------------------------------- modelos de gráfico

const TEMPLATES_KEY = 'fourier.templates';
const TEMPLATE_FILTER = [{ name: 'Modelo de gráfico do Fourier', extensions: ['fpt'] }];

/** O texto da biblioteca de modelos do usuário (na pasta de dados do app); null se ainda não há. */
export async function readTemplateStore(): Promise<string | null> {
  if (!inTauri) return localStorage.getItem(TEMPLATES_KEY);
  return invoke<string | null>('read_templates');
}

export async function writeTemplateStore(contents: string): Promise<void> {
  if (!inTauri) return localStorage.setItem(TEMPLATES_KEY, contents);
  await invoke('write_templates', { contents });
}

export async function pickOpenTemplate(): Promise<string | null> {
  if (!inTauri) return pickWeb('.fpt');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: TEMPLATE_FILTER });
  return typeof r === 'string' ? r : null;
}

export async function pickSaveTemplate(defaultPath: string): Promise<string | null> {
  if (!inTauri) return `web:${defaultPath}`;
  const { save } = await import('@tauri-apps/plugin-dialog');
  const r = await save({ defaultPath, filters: TEMPLATE_FILTER });
  if (!r) return null;
  return /\.fpt$/i.test(r) ? r : `${r}.fpt`;
}

// ---------------------------------------------------------------- diálogos

/** Alterações não salvas: Salvar (padrão), Não salvar ou Cancelar. */
export async function askUnsaved(message: string): Promise<'save' | 'discard' | 'cancel'> {
  if (!inTauri) return window.confirm(`${message}\n\nOK descarta as alterações.`) ? 'discard' : 'cancel';
  const { message: tauriMessage } = await import('@tauri-apps/plugin-dialog');
  const labels = { yes: 'Salvar', no: 'Não salvar', cancel: 'Cancelar' };
  const r = await tauriMessage(message, { title: APP_NAME, kind: 'warning', buttons: labels });
  if (r === 'Yes' || r === labels.yes) return 'save';
  if (r === 'No' || r === labels.no) return 'discard';
  return 'cancel';
}

export async function askYesNo(message: string): Promise<boolean> {
  if (!inTauri) return window.confirm(message);
  const { ask } = await import('@tauri-apps/plugin-dialog');
  return ask(message, { title: APP_NAME, kind: 'warning', okLabel: 'Sim', cancelLabel: 'Não' });
}

export async function showError(message: string): Promise<void> {
  if (!inTauri) return window.alert(message);
  const { message: tauriMessage } = await import('@tauri-apps/plugin-dialog');
  await tauriMessage(message, { title: APP_NAME, kind: 'error' });
}

// ---------------------------------------------------------------- janela

export async function setTitle(title: string): Promise<void> {
  document.title = title;
  if (!inTauri) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setTitle(title);
}

export async function onCloseRequested(canClose: () => Promise<boolean>, hasUnsaved: () => boolean): Promise<void> {
  if (!inTauri) {
    window.addEventListener('beforeunload', (e) => { if (hasUnsaved()) e.preventDefault(); });
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().onCloseRequested(async (e) => { if (!(await canClose())) e.preventDefault(); });
}

export async function closeWindow(): Promise<void> {
  if (!inTauri) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().destroy();
}

/** Arquivos abertos pelo Finder (duplo clique em .fpj): os pendentes e os que chegarem depois. */
export async function onOpenFiles(cb: (paths: string[]) => void): Promise<void> {
  if (!inTauri) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen<string[]>('open-files', (e) => cb(e.payload));
  const pending = await invoke<string[]>('take_opened_files');
  if (pending.length > 0) cb(pending);
}

/** Arquivos arrastados para a janela. */
export async function onDropFiles(cb: (paths: string[]) => void): Promise<void> {
  if (inTauri) {
    const { getCurrentWebview } = await import('@tauri-apps/api/webview');
    await getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === 'drop' && e.payload.paths.length) cb(e.payload.paths);
    });
    return;
  }
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length) cb(await Promise.all(files.map(registerWebFile)));
  });
}

export const baseName = (path: string) => path.replace(/^web:/, '').split(/[\\/]/).pop() ?? path;
