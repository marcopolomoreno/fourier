/**
 * Arquivos no navegador (sem o app). O resto do programa trabalha com caminhos de texto; aqui eles
 * são virtuais: `web:3/medidas.fpj` aponta para um arquivo que o usuário escolheu ou soltou na
 * página e `web:dl/medidas.fpj` para um nome que só pode ser baixado.
 *
 * - Abrir: o seletor de arquivos (`showOpenFilePicker` no Chrome e no Edge, `<input type=file>` nos
 *   outros) ou arrastar e soltar.
 * - Salvar: no Chrome e no Edge grava no próprio arquivo escolhido; nos outros navegadores vira um
 *   download (o navegador escolhe a pasta, e salvar de novo baixa outra cópia).
 */
import { _t } from './core/i18n';


const PREFIX = 'web:';

/** O pedaço da File System Access API que usamos (ainda fora do lib.dom). */
interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}
interface PickerType { description: string; accept: Record<string, string[]> }
interface Pickers {
  showOpenFilePicker?(o: { multiple: boolean; types: PickerType[] }): Promise<FileHandle[]>;
  showSaveFilePicker?(o: { suggestedName: string; types: PickerType[] }): Promise<FileHandle>;
}

interface Entry { name: string; bytes?: Uint8Array; handle?: FileHandle }

const registry = new Map<string, Entry>();
let counter = 0;

const nameOf = (path: string) => path.replace(/^web:/, '').split('/').pop()!;
const pickers = () => window as unknown as Pickers;
const aborted = (e: unknown) => (e as Error | null)?.name === 'AbortError';
const types = (description: string, extensions: string[]): PickerType[] =>
  [{ description, accept: { 'application/octet-stream': extensions.map((x) => `.${x}`) } }];

function register(entry: Entry): string {
  const path = `${PREFIX}${++counter}/${entry.name}`;
  registry.set(path, entry);
  return path;
}

/** Caminho virtual de um arquivo que só pode ser baixado. */
export const downloadPath = (name: string): string => `${PREFIX}dl/${nameOf(name)}`;

/** Dá para gravar de volta neste arquivo, sem baixar outra cópia? */
export const canWriteTo = (path: string): boolean => !!registry.get(path)?.handle;

/** Guarda um arquivo recebido (escolhido no `<input>` ou solto na página). */
export async function addFile(file: File): Promise<string> {
  return register({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
}

/** Seletor de arquivo comum: serve em todos os navegadores, mas só para ler. */
export async function chooseFile(accept: string): Promise<string | null> {
  return (await chooseFiles(accept, false))[0] ?? null;
}

/** O mesmo seletor, deixando marcar vários de uma vez. Vazio se cancelar. */
export function chooseFiles(accept: string, multiple = true): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener('change', () => {
      Promise.all(Array.from(input.files ?? [], addFile)).then(resolve, reject);
    }, { once: true });
    input.addEventListener('cancel', () => resolve([]), { once: true });
    input.click();
  });
}

/** Abrir um arquivo que depois poderá ser gravado (onde o navegador deixa). `null` se cancelar. */
export async function pickOpenWeb(description: string, extensions: string[]): Promise<string | null> {
  const w = pickers();
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ multiple: false, types: types(description, extensions) });
      return handle ? register({ name: handle.name, handle }) : null;
    } catch (e) {
      if (aborted(e)) return null;
      // recusado (página dentro de outra, por exemplo): fica o seletor comum
    }
  }
  return chooseFile(extensions.map((x) => `.${x}`).join(','));
}

/** Onde salvar. Sem gravação direta, o programa pergunta o nome e o salvamento vira download. */
export async function pickSaveWeb(defaultPath: string, description: string, ext: string): Promise<string | null> {
  const withExt = (n: string) => (n.toLowerCase().endsWith(`.${ext}`) ? n : `${n}.${ext}`);
  const suggested = withExt(nameOf(defaultPath));
  const w = pickers();
  if (w.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({ suggestedName: suggested, types: types(description, [ext]) });
      return register({ name: handle.name, handle });
    } catch (e) {
      if (aborted(e)) return null;
    }
  }
  const typed = window.prompt(_t('Nome do arquivo (o navegador vai baixá-lo como .{0}):', ext), suggested);
  if (typed === null) return null;
  const clean = typed.trim().replace(/[\\/:*?"<>|]/g, '-');
  return downloadPath(clean ? withExt(clean) : suggested);
}

export async function readWeb(path: string): Promise<Uint8Array> {
  const e = registry.get(path);
  if (e?.handle) return new Uint8Array(await (await e.handle.getFile()).arrayBuffer());
  if (e?.bytes) return e.bytes;
  throw new Error(_t('arquivo não disponível: {0} (escolha-o de novo)', nameOf(path)));
}

/** Grava no arquivo escolhido, ou baixa quando o caminho não tem arquivo por trás. */
export async function writeWeb(path: string, contents: Uint8Array | string): Promise<void> {
  const type = /\.png$/i.test(path) ? 'image/png' : /\.pdf$/i.test(path) ? 'application/pdf' : /\.svg$/i.test(path) ? 'image/svg+xml' : 'application/json';
  const blob = new Blob([contents as BlobPart], { type });
  const handle = registry.get(path)?.handle;
  if (!handle) return download(nameOf(path), blob);
  try {
    const out = await handle.createWritable();
    await out.write(blob);
    await out.close();
  } catch (e) {
    if ((e as Error).name === 'NotAllowedError') throw new Error(_t('o navegador não deu permissão para gravar neste arquivo; use Salvar como.'));
    throw e;
  }
}

function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
