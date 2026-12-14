/**
 * Área de trabalho com janelas internas: cada planilha, gráfico ou relatório aberto ganha uma
 * janela com barra de título, que se arrasta, redimensiona, maximiza e fecha. Uma janela que passa
 * da borda de baixo ou da direita faz a área ganhar barras de rolagem. A geometria fica
 * em coordenadas da área (px). O conteúdo de cada janela é de quem a abriu (o App).
 */
import type { Layout, WindowState } from '../core/project';
import { WHERE } from '../platform';
import { withShortcut } from './shortcuts';
import { _t } from '../core/i18n';

export interface WorkspaceHost {
  /** A janela foi clicada (ou trazida à frente) e deve virar a ativa. */
  activate(id: string): void;
  /** O usuário fechou a janela. */
  close(id: string): void;
  /** Botão direito na barra de título (coordenadas da tela). */
  titleMenu(id: string, x: number, y: number): void;
}

interface Win { el: HTMLElement; body: HTMLElement; name: HTMLElement; st: WindowState }

const TITLE_H = 24;
const MIN_W = 220, MIN_H = 140;
const CASCADE_STEP = 26;
const DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;

/** Retângulos de “lado a lado” para n janelas numa área W × H: colunas ≈ √n, linhas completas. */
export function tileRects(n: number, W: number, H: number): { x: number; y: number; w: number; h: number }[] {
  if (n <= 0) return [];
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let k = 0; k < n; k++) {
    const r = Math.floor(k / cols);
    // a última linha, se incompleta, divide a largura só entre as janelas dela
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const c = k - r * cols;
    const x0 = Math.round((c * W) / inRow), x1 = Math.round(((c + 1) * W) / inRow);
    const y0 = Math.round((r * H) / rows), y1 = Math.round(((r + 1) * H) / rows);
    out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return out;
}

/**
 * Cascata de n janelas dentro de uma célula: cada uma desce e avança um degrau; a janela ocupa a
 * célula menos os degraus (no máximo 38% da célula, e aí os degraus voltam ao início).
 */
export function cascadeRects(n: number, cell: { x: number; y: number; w: number; h: number }, step = CASCADE_STEP): { x: number; y: number; w: number; h: number }[] {
  if (n <= 0) return [];
  const room = Math.min(cell.w * 0.38, cell.h * 0.38, cell.w - MIN_W, cell.h - MIN_H);
  const span = Math.max(0, Math.min(n - 1, Math.floor(Math.max(0, room) / step)));
  const w = Math.min(cell.w, cell.w - span * step), h = Math.min(cell.h, cell.h - span * step);
  return Array.from({ length: n }, (_, k) => {
    const off = (k % (span + 1)) * step;
    return { x: cell.x + off, y: cell.y + off, w, h };
  });
}

/**
 * Segura o tamanho atual da área durante um arrasto: se ela encolhesse, a rolagem andaria sozinha.
 * Devolve como soltar.
 */
export function holdScrollArea(root: HTMLElement): () => void {
  const hold = document.createElement('div');
  hold.style.cssText = `position:absolute;left:${root.scrollLeft + root.clientWidth - 1}px;top:${root.scrollTop + root.clientHeight - 1}px;width:1px;height:1px`;
  root.append(hold);
  return () => hold.remove();
}

export class Workspace {
  private wins = new Map<string, Win>();
  /** Ordem de empilhamento, de baixo para cima (a última é a da frente). */
  private order: string[] = [];
  private maxed = false;
  /** Rolagem de antes de maximizar, para voltar a ela. */
  private scrolledAt = { x: 0, y: 0 };
  /** Onde ficavam as janelas fechadas (reabrem no mesmo lugar). */
  private closedAt = new Map<string, WindowState>();

  constructor(private root: HTMLElement, private host: WorkspaceHost) {
    root.classList.add('workspace');
  }

  get maximized(): boolean { return this.maxed; }
  has(id: string): boolean { return this.wins.has(id); }
  ids(): string[] { return [...this.order]; }
  top(): string | null { return this.order[this.order.length - 1] ?? null; }
  body(id: string): HTMLElement | undefined { return this.wins.get(id)?.body; }

  private area(): { W: number; H: number } {
    return { W: Math.max(300, this.root.clientWidth), H: Math.max(200, this.root.clientHeight) };
  }

  /** Abre uma janela (na posição de cascata seguinte) e devolve o elemento do conteúdo. */
  open(id: string, kind: string, title: string, size: { w: number; h: number }, at?: WindowState): HTMLElement {
    const old = this.wins.get(id);
    if (old) return old.body;
    const { W, H } = this.area();
    let st: WindowState;
    at ??= this.closedAt.get(id);
    if (at) st = { ...at, id };
    else {
      const k = this.order.length % 8;
      const w = Math.min(size.w, W - 20), h = Math.min(size.h + TITLE_H, H - 20);
      // no que está à vista, mesmo com a área rolada
      const { scrollLeft: sx, scrollTop: sy } = this.root;
      st = { id, x: sx + Math.min(10 + k * CASCADE_STEP, Math.max(0, W - w)), y: sy + Math.min(10 + k * CASCADE_STEP, Math.max(0, H - h)), w, h };
    }
    const el = document.createElement('div');
    el.className = `win win-${kind}`;
    const bar = document.createElement('div');
    bar.className = 'win-title';
    const icon = document.createElement('span');
    icon.className = 'win-icon';
    icon.textContent = kind === 'sheet' ? '▦' : kind === 'matrix' ? '▩' : kind === 'graph' ? '◢' : kind === 'note' ? '✎' : '≣';
    const name = document.createElement('span');
    name.className = 'win-name';
    name.textContent = title;
    const bMax = this.button('win-max', _t('Maximizar / restaurar'), () => this.toggleMax());
    const bClose = this.button('win-close', withShortcut(_t('Fechar janela'), 'CmdOrCtrl+W', WHERE), () => this.host.close(id));
    bar.append(icon, name, bMax, bClose);
    const body = document.createElement('div');
    body.className = 'win-body';
    el.append(bar, body);
    for (const d of DIRS) {
      const h = document.createElement('div');
      h.className = `win-rs ${d}`;
      this.dragHandle(h, id, d);
      el.append(h);
    }
    this.dragHandle(bar, id, 'move');
    bar.addEventListener('dblclick', (e) => { if (!(e.target as HTMLElement).closest('button')) this.toggleMax(); });
    bar.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.host.titleMenu(id, e.clientX, e.clientY);
    });
    // ativa antes de a planilha ou o gráfico tratarem o clique
    // (pointerdown: vem antes do mousedown e não some quando o arrasto da barra cancela o padrão)
    el.addEventListener('pointerdown', () => { if (this.top() !== id) this.host.activate(id); }, true);
    const w: Win = { el, body, name, st };
    this.wins.set(id, w);
    this.order.push(id);
    this.root.append(el);
    this.apply(w);
    this.restack();
    return body;
  }

  private button(cls: string, title: string, run: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = `win-btn ${cls}`;
    b.title = title;
    b.tabIndex = -1;
    b.addEventListener('mousedown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
    return b;
  }

  setTitle(id: string, title: string): void {
    const w = this.wins.get(id);
    if (w && w.name.textContent !== title) w.name.textContent = title;
  }

  /** Traz a janela para a frente e a marca como ativa. */
  raise(id: string): void {
    if (!this.wins.has(id)) return;
    this.order = this.order.filter((x) => x !== id);
    this.order.push(id);
    this.restack();
  }

  close(id: string): void {
    const w = this.wins.get(id);
    if (!w) return;
    w.el.remove();
    this.closedAt.set(id, { ...w.st });
    this.wins.delete(id);
    this.order = this.order.filter((x) => x !== id);
    this.restack();
  }

  /** Fecha todas (`forget`: esquece também as posições, ao trocar de projeto). */
  closeAll(forget = false): void {
    for (const id of this.ids()) this.close(id);
    if (forget) { this.closedAt.clear(); this.toggleMax(false); }
  }

  toggleMax(on = !this.maxed): void {
    const was = this.maxed;
    if (on && !was) this.scrolledAt = { x: this.root.scrollLeft, y: this.root.scrollTop };
    this.maxed = on;
    this.root.classList.toggle('maxed', on);
    if (on) this.scrollTo(0, 0);
    else if (was) this.scrollTo(this.scrolledAt.x, this.scrolledAt.y);
  }

  private scrollTo(x: number, y: number): void {
    this.root.scrollLeft = x;
    this.root.scrollTop = y;
  }

  /** Rola a área até a barra de título da janela, se ela estiver fora de vista. */
  reveal(id: string): void {
    const w = this.wins.get(id);
    if (!w || this.maxed) return;
    const { W, H } = this.area();
    const { scrollLeft: sx, scrollTop: sy } = this.root;
    const x = w.st.x + w.st.w < sx + 60 || w.st.x > sx + W - 60 ? Math.max(0, w.st.x - 10) : sx;
    const y = w.st.y < sy || w.st.y > sy + H - TITLE_H ? Math.max(0, w.st.y - 10) : sy;
    this.scrollTo(x, y);
  }

  /** Lado a lado, na ordem dada (a da janela ativa não muda). */
  tile(ids = this.ids()): void {
    this.toggleMax(false);
    this.scrollTo(0, 0);
    const { W, H } = this.area();
    const list = ids.filter((id) => this.wins.has(id));
    tileRects(list.length, W, H).forEach((r, k) => { const w = this.wins.get(list[k])!; Object.assign(w.st, r); this.apply(w); });
  }

  /**
   * Cascata por grupos: cada grupo (uma planilha com o que veio dela) ganha uma região da área,
   * com as janelas dele em cascata. A ativa fica na frente do seu grupo, e o grupo dela por cima.
   */
  cascade(groups: string[][] = [this.ids()]): void {
    this.toggleMax(false);
    this.scrollTo(0, 0);
    const { W, H } = this.area();
    const active = this.top();
    const lists = groups
      .map((g) => g.filter((id) => this.wins.has(id)))
      .filter((g) => g.length)
      .map((g) => (active && g.includes(active) ? [...g.filter((id) => id !== active), active] : g));
    const gap = lists.length > 1 ? 3 : 0;
    const cells = tileRects(lists.length, W, H);
    lists.forEach((list, gi) => {
      const c = cells[gi];
      const cell = { x: c.x + gap, y: c.y + gap, w: c.w - 2 * gap, h: c.h - 2 * gap };
      cascadeRects(list.length, cell).forEach((r, k) => { const win = this.wins.get(list[k])!; Object.assign(win.st, r); this.apply(win); });
    });
    // o grupo da janela ativa vai por último, para ficar por cima
    const ordered = [...lists.filter((g) => !(active && g.includes(active))), ...lists.filter((g) => active && g.includes(active))].flat();
    this.order = [...this.order.filter((x) => !ordered.includes(x)), ...ordered];
    this.restack();
  }

  layout(): Layout {
    return { windows: this.order.map((id) => ({ ...this.wins.get(id)!.st })), maximized: this.maxed };
  }

  private apply(w: Win): void {
    const s = w.el.style;
    s.left = `${w.st.x}px`;
    s.top = `${w.st.y}px`;
    s.width = `${w.st.w}px`;
    s.height = `${w.st.h}px`;
  }

  private restack(): void {
    const top = this.top();
    this.order.forEach((id, k) => {
      const w = this.wins.get(id)!;
      w.el.style.zIndex = String(k + 1);
      w.el.classList.toggle('active', id === top);
    });
  }

  /** Arrastar a barra de título (mover) ou uma borda (redimensionar). */
  private dragHandle(h: HTMLElement, id: string, mode: 'move' | (typeof DIRS)[number]): void {
    h.addEventListener('pointerdown', (e) => {
      // ⌃+clique no Mac é botão direito (menu de contexto), não arrasto
      if (e.button !== 0 || e.ctrlKey || this.maxed || (e.target as HTMLElement).closest('button')) return;
      const w = this.wins.get(id);
      if (!w) return;
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      const x0 = e.clientX, y0 = e.clientY;
      const s0 = { ...w.st };
      const { W, H } = this.area();
      const { scrollLeft: sx, scrollTop: sy } = this.root;
      const release = holdScrollArea(this.root);
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - x0, dy = ev.clientY - y0;
        const st = w.st;
        if (mode === 'move') {
          st.x = Math.round(Math.min(sx + W - 60, Math.max(60 - s0.w, s0.x + dx)));
          st.y = Math.round(Math.min(sy + H - TITLE_H, Math.max(0, s0.y + dy)));
        } else {
          if (mode.includes('e')) st.w = Math.max(MIN_W, s0.w + dx);
          if (mode.includes('s')) st.h = Math.max(MIN_H, s0.h + dy);
          if (mode.includes('w')) { const nw = Math.max(MIN_W, s0.w - dx); st.x = s0.x + s0.w - nw; st.w = nw; }
          if (mode.includes('n')) {
            const ny = Math.max(0, Math.min(s0.y + s0.h - MIN_H, s0.y + dy));
            st.h = s0.h + s0.y - ny;
            st.y = ny;
          }
          st.w = Math.round(st.w); st.h = Math.round(st.h); st.x = Math.round(st.x);
        }
        this.apply(w);
      };
      const up = () => {
        release();
        h.removeEventListener('pointermove', move);
        h.removeEventListener('pointerup', up);
        h.removeEventListener('pointercancel', up);
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up);
      h.addEventListener('pointercancel', up);
    });
  }
}
