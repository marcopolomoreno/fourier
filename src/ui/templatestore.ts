/**
 * A biblioteca de modelos de gráfico do usuário: lida uma vez e mantida na memória; cada mudança é
 * gravada. Se o arquivo existe e não dá para entender, nada é gravado por cima dele.
 */
import { readTemplateStore, writeTemplateStore } from '../platform';
import { emptyLibrary, parseLibrary, serializeLibrary, type TemplateLibrary } from '../plot/template';
import { _t } from '../core/i18n';

let library: TemplateLibrary = emptyLibrary();
let loading: Promise<void> | null = null;

async function load(): Promise<void> {
  try {
    const text = await readTemplateStore();
    library = text === null ? emptyLibrary() : parseLibrary(text);
  } catch (e) {
    loading = null; // da próxima vez tenta de novo (o arquivo pode ter sido consertado)
    throw new Error(_t('não foi possível ler os modelos guardados: {0}', e instanceof Error ? e.message : String(e)));
  }
}

export function loadTemplates(): Promise<void> {
  return (loading ??= load());
}

/** A biblioteca como está na memória (vazia antes de `loadTemplates`). */
export const templateLibrary = (): TemplateLibrary => library;

/** Aplica `change` à biblioteca e grava; se a gravação falhar, nada muda. */
export async function changeTemplates(change: (lib: TemplateLibrary) => TemplateLibrary): Promise<void> {
  await loadTemplates();
  const next = change(library);
  await writeTemplateStore(serializeLibrary(next));
  library = next;
}
