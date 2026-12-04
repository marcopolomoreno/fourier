/** A versão no navegador: arquivos virtuais e rascunho automático (sem navegador de verdade). */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { canWriteTo, downloadPath, pickOpenWeb, pickSaveWeb, readWeb, writeWeb } from '../../src/webfiles';
import { DraftKeeper, type Claim, type Draft, type DraftStore } from '../../src/webdraft';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

/** Um arquivo escolhido num navegador que deixa gravar nele. */
function handle(name: string, text = '') {
  const file = { text };
  return {
    file,
    name,
    getFile: async () => new Blob([file.text]) as File,
    createWritable: async () => {
      let next = '';
      return { write: async (b: Blob) => { next = await b.text(); }, close: async () => { file.text = next; } };
    },
  };
}

describe('arquivos no navegador', () => {
  test('com acesso ao arquivo, abre e grava nele', async () => {
    const h = handle('medidas.fpj', 'antes');
    vi.stubGlobal('window', { showOpenFilePicker: async () => [h] });
    const path = (await pickOpenWeb('Projeto', ['fpj']))!;
    expect(path).toMatch(/^web:\d+\/medidas\.fpj$/);
    expect(canWriteTo(path)).toBe(true);
    expect(new TextDecoder().decode(await readWeb(path))).toBe('antes');
    await writeWeb(path, 'depois');
    expect(h.file.text).toBe('depois');
  });

  test('salvar como: o seletor recebe o nome com a extensão; desistir não é erro', async () => {
    let asked = '';
    vi.stubGlobal('window', { showSaveFilePicker: async (o: { suggestedName: string }) => { asked = o.suggestedName; return handle(o.suggestedName); } });
    expect(canWriteTo((await pickSaveWeb('web:3/medidas', 'Projeto', 'fpj'))!)).toBe(true);
    expect(asked).toBe('medidas.fpj');
    vi.stubGlobal('window', { showSaveFilePicker: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); } });
    expect(await pickSaveWeb('Projeto.fpj', 'Projeto', 'fpj')).toBeNull();
  });

  test('sem acesso a arquivos, pergunta o nome e o salvamento é um download', async () => {
    vi.stubGlobal('window', { prompt: () => 'a/b: teste' });
    const path = (await pickSaveWeb('Projeto.fpj', 'Projeto', 'fpj'))!;
    expect(path).toBe(downloadPath('a-b- teste.fpj'));
    expect(canWriteTo(path)).toBe(false);
    vi.stubGlobal('window', { prompt: () => null });
    expect(await pickSaveWeb('Projeto.fpj', 'Projeto', 'fpj')).toBeNull();
  });
});

/** Armazenamento e travas de mentira, partilhados entre "abas". */
function browser() {
  const drafts = new Map<string, Draft>();
  const store: DraftStore = {
    list: async () => [...drafts.values()],
    put: async (d) => { drafts.set(d.id, d); },
    remove: async (id) => { drafts.delete(id); },
  };
  const held = new Set<string>();
  const tab = () => {
    const mine: string[] = [];
    const claim: Claim = async (id) => { if (held.has(id)) return false; held.add(id); mine.push(id); return true; };
    return { keeper: new DraftKeeper(store, claim, 100), close: () => mine.forEach((id) => held.delete(id)) };
  };
  return { drafts, store, tab };
}
const snap = (text: string) => () => ({ name: 'p.fpj', text });

describe('rascunho automático', () => {
  test('várias alterações seguidas viram uma gravação; até lá não é seguro fechar', async () => {
    vi.useFakeTimers();
    const b = browser();
    const { keeper } = b.tab();
    const { id } = await keeper.open(null);
    keeper.update(true, snap('1'));
    keeper.update(true, snap('2'));
    expect(keeper.safe).toBe(false);
    expect(b.drafts.size).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(b.drafts.get(id)?.text).toBe('2');
    expect(keeper.safe).toBe(true);
  });

  test('salvar apaga o rascunho sem esperar', async () => {
    const b = browser();
    const { keeper } = b.tab();
    await keeper.open(null);
    keeper.update(true, snap('1'));
    await keeper.flush();
    keeper.update(false, snap('1'));
    await keeper.flush();
    expect(b.drafts.size).toBe(0);
  });

  test('recarregar a aba e abrir outra depois de fechar trazem o rascunho de volta', async () => {
    const b = browser();
    const first = b.tab();
    const { id } = await first.keeper.open(null);
    first.keeper.update(true, snap('meu'));
    await first.keeper.flush();
    first.close();
    const reloaded = b.tab();
    expect((await reloaded.keeper.open(id)).draft?.text).toBe('meu');
    reloaded.close();
    const later = b.tab();
    const again = await later.keeper.open(null);
    expect(again.draft?.text).toBe('meu');
    expect([...b.drafts.keys()]).toEqual([again.id]);
  });

  test('uma aba não toma nem apaga o rascunho de outra aberta (nem a duplicada)', async () => {
    const b = browser();
    const first = b.tab();
    const { id } = await first.keeper.open(null);
    first.keeper.update(true, snap('da primeira'));
    await first.keeper.flush();
    const copy = b.tab(); // aba duplicada: chega com a mesma identidade
    const opened = await copy.keeper.open(id);
    expect(opened.id).not.toBe(id);
    expect(opened.draft).toBeNull();
    copy.keeper.update(false, snap(''));
    await copy.keeper.flush();
    expect(b.drafts.get(id)?.text).toBe('da primeira');
  });

  test('se o armazenamento falha, não é seguro fechar', async () => {
    const b = browser();
    b.store.put = async () => { throw new Error('cheio'); };
    const { keeper } = b.tab();
    await keeper.open(null);
    keeper.update(true, snap('1'));
    await keeper.flush();
    expect(keeper.safe).toBe(false);
  });
});
