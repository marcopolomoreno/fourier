/**
 * Ponte com o Tauri (arquivos, diálogos, janela). Fora do Tauri (Vite no navegador, usado para
 * mexer na interface) os arquivos são escolhidos pelo navegador e salvos como download.
 */
import { invoke, isTauri, type InvokeArgs } from '@tauri-apps/api/core';
import { shortcutText, type Where } from './ui/shortcuts';
import { addFile, canWriteTo, chooseFile, downloadPath, pickOpenWeb, pickSaveWeb, readWeb, writeWeb } from './webfiles';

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
// Importar aceita também projetos. No macOS vai sem filtro, para dados com qualquer extensão
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'gif', 'webp'];
const IMAGE_FILTER = [{ name: 'Imagem (.png, .jpg, .tif, .bmp)', extensions: IMAGE_EXT }];
const DATA_FILTER = isMac ? [] : [
  { name: 'Dados em colunas (.txt, .csv, .dat)', extensions: ['txt', 'csv', 'dat', 'tsv', 'prn', 'asc'] },
  ...IMAGE_FILTER,
  ...PROJECT_FILTER,
  ...FOREIGN_FILTER,
  { name: 'Todos os arquivos', extensions: ['*'] },
];

// ---------------------------------------------------------------- arquivos

/** O Rust devolve os erros como texto; aqui eles viram `Error`, como no resto do código. */
async function native<T>(command: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export async function readBytes(path: string): Promise<Uint8Array> {
  if (!inTauri || path.startsWith('web:')) return readWeb(path);
  return new Uint8Array(await native<ArrayBuffer>('read_file_bytes', { path }));
}

export async function writeText(path: string, contents: string): Promise<void> {
  if (!inTauri) return writeWeb(path, contents);
  await native('write_text_file', { path, contents });
}

export async function writeBytes(path: string, contents: Uint8Array): Promise<void> {
  if (!inTauri) return writeWeb(path, contents);
  await native('write_file_bytes', { path, contents: Array.from(contents) });
}

/** O gráfico vai para a área de transferência em vetor? No app: PDF no Mac, EMF no Windows. */
export const copiesVector = inTauri && (isMac || /^Win/.test(navigator.platform));

/**
 * Gráfico na área de transferência: o vetor (PDF no Mac, EMF no Windows), o PNG e, no Windows, um
 * bitmap (DIB) para os programas que não aceitam nem vetor nem PNG. Vai em binário: cada parte
 * precedida do tamanho (u32).
 */
export async function copyImage(vector: Uint8Array, png: Uint8Array, dib: Uint8Array = new Uint8Array(0)): Promise<void> {
  const parts = [vector, png, dib];
  const body = new Uint8Array(parts.reduce((n, p) => n + 4 + p.length, 0));
  const view = new DataView(body.buffer);
  let o = 0;
  for (const p of parts) { view.setUint32(o, p.length, true); body.set(p, o + 4); o += 4 + p.length; }
  await native('copy_image', body);
}

/** Salvar grava no mesmo arquivo? No navegador, só onde ele deixa; senão, é "Salvar como". */
export const canSaveTo = (path: string): boolean => inTauri || canWriteTo(path);

/** Projeto do Fourier (.fpj) ou de outro programa (.opj). */
export async function pickOpenProject(): Promise<string | null> {
  if (!inTauri) return pickOpenWeb('Projeto', ['fpj', 'opj', 'opju']);
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: OPEN_FILTER });
  return typeof r === 'string' ? r : null;
}

/** Projeto de outro programa de análise de dados (.opj). */
export async function pickOpenForeign(): Promise<string | null> {
  if (!inTauri) return chooseFile('.opj,.opju');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: FOREIGN_FILTER });
  return typeof r === 'string' ? r : null;
}

export async function pickImport(): Promise<string[]> {
  if (!inTauri) { const r = await chooseFile('.txt,.csv,.dat,.tsv,.prn,.asc,.fpj,.fpt,.opj,.opju,text/plain,image/*,.tif,.tiff'); return r ? [r] : []; }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: true, directory: false, filters: DATA_FILTER });
  return Array.isArray(r) ? r : typeof r === 'string' ? [r] : [];
}

/** Imagem para virar matriz (PNG, JPEG, TIFF, BMP…). */
export async function pickImage(): Promise<string | null> {
  if (!inTauri) return chooseFile('image/*,.tif,.tiff');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: IMAGE_FILTER });
  return typeof r === 'string' ? r : null;
}

export async function pickSaveProject(defaultPath: string): Promise<string | null> {
  if (!inTauri) return pickSaveWeb(defaultPath, PROJECT_FILTER[0].name, 'fpj');
  const { save } = await import('@tauri-apps/plugin-dialog');
  const r = await save({ defaultPath, filters: PROJECT_FILTER });
  if (!r) return null;
  return /\.fpj$/i.test(r) ? r : `${r}.fpj`;
}

/** Onde exportar uma figura (PNG, SVG ou PDF). */
export async function pickExport(defaultPath: string, ext: 'png' | 'svg' | 'pdf'): Promise<string | null> {
  if (!inTauri) return downloadPath(defaultPath);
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
  return native<string | null>('read_templates');
}

export async function writeTemplateStore(contents: string): Promise<void> {
  if (!inTauri) return localStorage.setItem(TEMPLATES_KEY, contents);
  await native('write_templates', { contents });
}

export async function pickOpenTemplate(): Promise<string | null> {
  if (!inTauri) return chooseFile('.fpt');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: TEMPLATE_FILTER });
  return typeof r === 'string' ? r : null;
}

export async function pickSaveTemplate(defaultPath: string): Promise<string | null> {
  if (!inTauri) return downloadPath(defaultPath);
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
    if (files.length) cb(await Promise.all(files.map(addFile)));
  });
}

export const baseName = (path: string) => path.replace(/^web:/, '').split(/[\\/]/).pop() ?? path;
