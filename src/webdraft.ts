/**
 * Rascunho automático no navegador. Lá o programa não grava sozinho num arquivo, e fechar a aba
 * perderia o trabalho: o projeto com alterações não salvas fica guardado no próprio navegador
 * (IndexedDB) e volta na visita seguinte. Cada aba tem o seu rascunho; uma trava
 * (`navigator.locks`) diz quais abas estão abertas, para uma não tomar o rascunho da outra.
 */

export interface Snapshot {
  /** Nome do arquivo de onde o projeto veio ou onde foi salvo; vazio se ainda não tem. */
  name: string;
  /** O projeto inteiro, no formato .fpj. */
  text: string;
}
export interface Draft extends Snapshot { id: string; time: number }

export interface DraftStore {
  list(): Promise<Draft[]>;
  put(d: Draft): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Toma a trava `id` até a página fechar; `false` se outra aba já a tem. */
export type Claim = (id: string) => Promise<boolean>;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class DraftKeeper {
  private id = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: (() => Snapshot | null) | null = null;
  private writing = 0;
  private failed = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(private store: DraftStore, private claim: Claim, private delay = 800) {}

  /** O que está na tela já está guardado (ou não há o que guardar)? */
  get safe(): boolean { return !this.pending && this.writing === 0 && !this.failed; }

  /**
   * Escolhe a identidade desta aba (`previous` é a que ela tinha antes de recarregar) e devolve o
   * rascunho a recuperar: o dela ou, se não há, o mais recente de uma aba já fechada.
   */
  async open(previous: string | null): Promise<{ id: string; draft: Draft | null }> {
    if (previous && await this.claim(previous)) this.id = previous;
    else await this.abandon();
    const drafts = (await this.store.list()).sort((a, b) => b.time - a.time);
    const own = drafts.find((d) => d.id === this.id);
    if (own) return { id: this.id, draft: own };
    for (const d of drafts) {
      if (!await this.claim(d.id)) continue;
      const moved = { ...d, id: this.id };
      await this.store.put(moved);
      await this.store.remove(d.id);
      return { id: this.id, draft: moved };
    }
    return { id: this.id, draft: null };
  }

  /** Passa a usar outra identidade, sem tocar no rascunho da atual (que não pôde ser usado). */
  async abandon(): Promise<string> {
    this.id = newId();
    await this.claim(this.id);
    return this.id;
  }

  /**
   * O projeto mudou. Com alterações, grava daqui a pouco (várias seguidas viram uma gravação);
   * sem elas (salvou, abriu, começou outro), apaga o rascunho já.
   */
  update(dirty: boolean, snapshot: () => Snapshot): void {
    this.pending = dirty ? snapshot : () => null;
    clearTimeout(this.timer);
    if (dirty) this.timer = setTimeout(() => void this.flush(), this.delay);
    else void this.flush();
  }

  /** Grava o que estiver esperando. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const take = this.pending;
    if (!take) return this.queue;
    this.pending = null;
    this.writing++;
    const id = this.id;
    this.queue = this.queue.then(async () => {
      try {
        const s = take();
        if (s) await this.store.put({ ...s, id, time: Date.now() });
        else await this.store.remove(id);
        this.failed = false;
      } catch {
        this.failed = true; // sem espaço ou sem armazenamento: o navegador avisa ao fechar
      } finally {
        this.writing--;
      }
    });
    return this.queue;
  }
}

// ---------------------------------------------------------------- no navegador

const DB = 'fourier';
const STORE = 'rascunhos';

async function transact<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const browserStore: DraftStore = {
  list: async () => ((await transact('readonly', (s) => s.getAll())) as Draft[]).filter((d) => typeof d?.id === 'string' && typeof d?.text === 'string'),
  put: async (d) => { await transact('readwrite', (s) => s.put(d)); },
  remove: async (id) => { await transact('readwrite', (s) => s.delete(id)); },
};

export const browserClaim: Claim = (id) => new Promise((resolve) => {
  // as travas pedem um endereço seguro (https ou localhost); sem elas, toda aba se dá por única
  if (!navigator.locks) return resolve(true);
  void navigator.locks.request(`fourier-rascunho-${id}`, { ifAvailable: true }, (lock) => {
    resolve(!!lock);
    return lock ? new Promise<void>(() => {}) : undefined; // segura até a página fechar
  });
});
