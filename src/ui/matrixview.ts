/**
 * Janela de uma matriz: a grade de números (linhas e colunas numeradas, só as células visíveis
 * existem no DOM, nas duas direções), ou a matriz vista como imagem; abas embaixo, uma por aba da
 * matriz. Edição de células, seleção, copiar e colar (TSV, aceita vírgula decimal).
 */
import { colorTable, type RGB } from '../core/colormap';
import { parseNumber } from '../core/importer';
import { matrixAt, matrixRange, newMatrixSheet, pasteBlock, xOf, yOf, type MatrixItem, type MatrixSheet } from '../core/matrix';
import { formatValue } from './grid';
import { localNumber } from './prefs';
import { _t } from '../core/i18n';

export interface MatrixHost {
  /** Altera o projeto (para desfazer): `fn` muda a matriz; depois tudo é redesenhado. */
  change(fn: () => void): void;
  /** Menu das células (clique direito). */
  menu(x: number, y: number): void;
  /** Nova aba (id único do projeto). */
  newId(): string;
  status(msg: string): void;
  error(msg: string): void;
}

const ROW_H = 22;
const HEAD_H = 22;
const ROW_HEAD_W = 56;
const COL_W = 84;
const PAD = 2;

export type MatrixMode = 'numbers' | 'image';

/** Seleção: retângulo de células (`r0,c0` é onde começou). */
interface Sel { r0: number; c0: number; r1: number; c1: number }

/** Número curto para a célula estreita (a edição mostra o valor inteiro). */
function compact(v: number): string {
  if (!Number.isFinite(v)) return formatValue(v);
  if (Number.isInteger(v) && Math.abs(v) < 1e7) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e7)) return localNumber(v.toExponential(3).replace(/\.?0+e/, 'e'));
  return localNumber(String(Number(v.toPrecision(6))));
}

export class MatrixView {
  item: MatrixItem | null = null;
  /** Aba mostrada (id). */
  private sheetId = '';
  mode: MatrixMode = 'numbers';
  sel: Sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
  private gridEl: HTMLElement;
  private scroller: HTMLElement;
  private inner: HTMLElement;
  private head: HTMLElement;
  private rowsEl: HTMLElement;
  private body: HTMLElement;
  private imageEl: HTMLElement;
  private canvas: HTMLCanvasElement;
  private tabs: HTMLElement;
  private editor: HTMLInputElement | null = null;
  private dragging = false;
  private life = new AbortController();
  private resize = new ResizeObserver(() => this.renderVisible());
  /** Imagem da aba já pintada (refeita quando a matriz muda). */
  private picture: { sheet: MatrixSheet; values: Float64Array; canvas: HTMLCanvasElement } | null = null;

  constructor(root: HTMLElement, private host: MatrixHost) {
    root.classList.add('matrix-win');
    this.gridEl = document.createElement('div');
    this.gridEl.className = 'grid matrix-grid';
    this.gridEl.tabIndex = 0;
    this.scroller = document.createElement('div');
    this.scroller.className = 'grid-scroll';
    this.inner = document.createElement('div');
    this.inner.className = 'grid-inner';
    this.head = document.createElement('div');
    this.head.className = 'grid-head';
    this.rowsEl = document.createElement('div');
    this.rowsEl.className = 'grid-rows';
    this.body = document.createElement('div');
    this.body.className = 'grid-body';
    this.inner.append(this.head, this.rowsEl, this.body);
    this.scroller.append(this.inner);
    this.gridEl.append(this.scroller);
    this.imageEl = document.createElement('div');
    this.imageEl.className = 'matrix-image';
    this.imageEl.tabIndex = 0;
    this.canvas = document.createElement('canvas');
    this.imageEl.append(this.canvas);
    this.tabs = document.createElement('div');
    this.tabs.className = 'sheet-tabs';
    root.append(this.gridEl, this.imageEl, this.tabs);

    this.scroller.addEventListener('scroll', () => this.renderVisible());
    this.gridEl.addEventListener('keydown', (e) => this.onKey(e));
    this.gridEl.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.gridEl.addEventListener('contextmenu', (e) => this.onContext(e));
    this.imageEl.addEventListener('contextmenu', (e) => { e.preventDefault(); this.host.menu(e.clientX, e.clientY); });
    this.imageEl.addEventListener('mousemove', (e) => this.imageStatus(e));
    this.gridEl.addEventListener('copy', (e) => this.onCopy(e, false));
    this.gridEl.addEventListener('cut', (e) => this.onCopy(e, true));
    this.gridEl.addEventListener('paste', (e) => this.onPaste(e));
    const signal = this.life.signal;
    window.addEventListener('mousemove', (e) => this.onMouseMove(e), { signal });
    window.addEventListener('mouseup', () => { this.dragging = false; }, { signal });
    this.resize.observe(root);
  }

  dispose(): void {
    this.life.abort();
    this.resize.disconnect();
  }

  get sheet(): MatrixSheet | null {
    const it = this.item;
    return it ? it.sheets.find((s) => s.id === this.sheetId) ?? it.sheets[0] ?? null : null;
  }

  /** Mostra a matriz (a mesma ou outra); a aba e a seleção ficam onde estavam, se ainda couberem. */
  setMatrix(item: MatrixItem): void {
    if (item !== this.item && item.id !== this.item?.id) {
      this.sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
      this.scroller.scrollTop = this.scroller.scrollLeft = 0;
    }
    this.item = item;
    if (!item.sheets.some((s) => s.id === this.sheetId)) this.sheetId = item.sheets[0]?.id ?? '';
    const m = this.sheet;
    if (m) {
      const fit = (v: number, n: number) => Math.min(Math.max(0, v), n - 1);
      this.sel = { r0: fit(this.sel.r0, m.rows), c0: fit(this.sel.c0, m.cols), r1: fit(this.sel.r1, m.rows), c1: fit(this.sel.c1, m.cols) };
    }
    this.render();
  }

  showSheet(id: string): void {
    if (id === this.sheetId) return;
    this.closeEditor(false);
    this.sheetId = id;
    this.sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
    this.scroller.scrollTop = this.scroller.scrollLeft = 0;
    this.render();
  }

  setMode(mode: MatrixMode): void {
    this.closeEditor(true);
    this.mode = mode;
    this.render();
    this.focus();
  }

  focus(): void { (this.mode === 'image' ? this.imageEl : this.gridEl).focus({ preventScroll: true }); }

  /** Retângulo selecionado, em ordem. */
  range(): { r0: number; c0: number; r1: number; c1: number } {
    const s = this.sel;
    return { r0: Math.min(s.r0, s.r1), c0: Math.min(s.c0, s.c1), r1: Math.max(s.r0, s.r1), c1: Math.max(s.c0, s.c1) };
  }

  // ------------------------------------------------------------ desenho

  private render(): void {
    this.closeEditor(false);
    this.gridEl.hidden = this.mode !== 'numbers';
    this.imageEl.hidden = this.mode !== 'image';
    this.renderTabs();
    const m = this.sheet;
    if (!m) return;
    this.inner.style.width = `${ROW_HEAD_W + m.cols * COL_W}px`;
    this.inner.style.height = `${HEAD_H + m.rows * ROW_H}px`;
    this.picture = null;
    this.renderVisible();
  }

  private renderVisible(): void {
    if (this.mode === 'image') { this.paintImage(); return; }
    const m = this.sheet;
    if (!m) return;
    const { scrollTop: top, scrollLeft: left, clientHeight: h, clientWidth: w } = this.scroller;
    const r0 = Math.max(0, Math.floor((top) / ROW_H) - PAD), r1 = Math.min(m.rows, Math.ceil((top + h) / ROW_H) + PAD);
    const c0 = Math.max(0, Math.floor((left) / COL_W) - PAD), c1 = Math.min(m.cols, Math.ceil((left + w) / COL_W) + PAD);
    const s = this.range();
    const div = (cls: string, text: string, x: number, y: number, wd: number, ht: number) => {
      const d = document.createElement('div');
      d.className = cls;
      d.textContent = text;
      d.style.cssText = `left:${x}px;top:${y}px;width:${wd}px;height:${ht}px`;
      return d;
    };
    const head = document.createDocumentFragment();
    const corner = div('gh-label corner', '', 0, 0, ROW_HEAD_W, HEAD_H);
    corner.title = _t('Selecionar tudo');
    head.append(corner);
    for (let c = c0; c < c1; c++) {
      const d = div(`gh-cell gh-name${c >= s.c0 && c <= s.c1 ? ' sel' : ''}`, String(c + 1), ROW_HEAD_W + c * COL_W, 0, COL_W, HEAD_H);
      d.dataset.c = String(c);
      d.title = `x = ${compact(xOf(m, c))}`;
      head.append(d);
    }
    this.head.style.height = `${HEAD_H}px`;
    this.head.replaceChildren(head);
    const rows = document.createDocumentFragment();
    const body = document.createDocumentFragment();
    for (let r = r0; r < r1; r++) {
      const y = HEAD_H + r * ROW_H;
      const rh = div(`gr-head${r >= s.r0 && r <= s.r1 ? ' sel' : ''}`, String(r + 1), 0, r * ROW_H, ROW_HEAD_W, ROW_H); // a coluna dos números já começa abaixo do cabeçalho
      rh.dataset.r = String(r);
      rh.title = `y = ${compact(yOf(m, r))}`;
      rows.append(rh);
      for (let c = c0; c < c1; c++) {
        const inSel = r >= s.r0 && r <= s.r1 && c >= s.c0 && c <= s.c1;
        const anchor = r === this.sel.r1 && c === this.sel.c1;
        const d = div(`g-cell${inSel && !(s.r0 === s.r1 && s.c0 === s.c1) ? ' sel' : ''}${anchor ? ' anchor' : ''}`, compact(m.values[r * m.cols + c]), ROW_HEAD_W + c * COL_W, y, COL_W, ROW_H);
        body.append(d);
      }
    }
    this.rowsEl.replaceChildren(rows);
    this.body.replaceChildren(body);
  }

  /** A matriz como imagem (escala de cinza do mínimo ao máximo), do tamanho que couber na janela. */
  private paintImage(): void {
    const m = this.sheet;
    const box = this.imageEl;
    const W = box.clientWidth, H = box.clientHeight;
    if (!m || W < 4 || H < 4) return;
    if (!this.picture || this.picture.sheet !== m || this.picture.values !== m.values) {
      const pic = document.createElement('canvas');
      pic.width = m.cols; pic.height = m.rows;
      const ctx = pic.getContext('2d')!;
      const img = ctx.createImageData(m.cols, m.rows);
      const [lo, hi] = matrixRange(m);
      const table: RGB[] = colorTable('gray', 0, true); // contínua, do preto (mínimo) ao branco (máximo)
      const top = table.length - 1;
      const span = hi > lo ? hi - lo : 1;
      m.values.forEach((v, i) => {
        const o = i * 4;
        if (v !== v) { img.data[o + 3] = 0; return; }
        const [r, g, b] = table[Math.max(0, Math.min(top, Math.round(((v - lo) / span) * top)))];
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
      });
      ctx.putImageData(img, 0, 0);
      this.picture = { sheet: m, values: m.values, canvas: pic };
    }
    const dpr = window.devicePixelRatio || 1;
    const k = Math.min((W - 16) / m.cols, (H - 16) / m.rows);
    const w = Math.max(1, Math.round(m.cols * k)), h = Math.max(1, Math.round(m.rows * k));
    const c = this.canvas;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    c.style.width = `${w}px`; c.style.height = `${h}px`;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = k < 1; // ampliada, cada célula fica um quadrado nítido
    ctx.drawImage(this.picture.canvas, 0, 0, c.width, c.height);
  }

  private imageStatus(e: MouseEvent): void {
    const m = this.sheet;
    if (!m) return;
    const b = this.canvas.getBoundingClientRect();
    const c = Math.floor(((e.clientX - b.left) / b.width) * m.cols), r = Math.floor(((e.clientY - b.top) / b.height) * m.rows);
    if (r < 0 || c < 0 || r >= m.rows || c >= m.cols) return;
    this.host.status(this.cellText(m, r, c));
  }

  private cellText(m: MatrixSheet, r: number, c: number): string {
    const u = m.xyUnits ? ` ${m.xyUnits}` : '';
    const v = matrixAt(m, r, c);
    return _t('Linha {0}, coluna {1} (x = {2}{3}, y = {4}{5}): {6}{7}', r + 1, c + 1, compact(xOf(m, c)), u, compact(yOf(m, r)), u, Number.isNaN(v) ? _t('vazia') : formatValue(v), m.units && !Number.isNaN(v) ? ` ${m.units}` : '');
  }

  private renderTabs(): void {
    const it = this.item;
    const frag = document.createDocumentFragment();
    for (const s of it?.sheets ?? []) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.tabIndex = -1;
      tab.className = `sheet-tab${s.id === this.sheet?.id ? ' on' : ''}`;
      tab.textContent = s.name;
      tab.title = s.id === this.sheet?.id ? _t('{0} × {1}; duplo clique para renomear', s.rows, s.cols) : _t('Mostrar esta aba');
      tab.addEventListener('mousedown', (e) => { e.preventDefault(); if (e.button === 0 && !e.ctrlKey) { this.showSheet(s.id); this.focus(); } });
      tab.addEventListener('dblclick', () => this.renameTab(s, tab));
      tab.addEventListener('contextmenu', (e) => { e.preventDefault(); this.tabMenu(s, tab, e.clientX, e.clientY); });
      frag.append(tab);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.tabIndex = -1;
    add.className = 'sheet-tab add';
    add.textContent = '+';
    add.title = _t('Nova aba, do tamanho desta');
    add.addEventListener('mousedown', (e) => { e.preventDefault(); if (e.button === 0) this.addTab(); });
    frag.append(add);
    // à direita: números ou imagem
    const sw = document.createElement('div');
    sw.className = 'matrix-mode';
    for (const [mode, label] of [['numbers', _t('Números')], ['image', _t('Imagem')]] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.textContent = label;
      b.className = this.mode === mode ? 'on' : '';
      b.addEventListener('mousedown', (e) => { e.preventDefault(); if (e.button === 0) this.setMode(mode); });
      sw.append(b);
    }
    frag.append(sw);
    this.tabs.replaceChildren(frag);
  }

  private addTab(): void {
    const it = this.item, cur = this.sheet;
    if (!it || !cur) return;
    const used = new Set(it.sheets.map((s) => s.name));
    let k = it.sheets.length + 1;
    while (used.has(`M${k}`)) k++;
    const s = newMatrixSheet(this.host.newId(), `M${k}`, cur.rows, cur.cols);
    Object.assign(s, { x1: cur.x1, x2: cur.x2, y1: cur.y1, y2: cur.y2, xyUnits: cur.xyUnits });
    this.sheetId = s.id;
    this.host.change(() => it.sheets.push(s));
  }

  private tabMenu(s: MatrixSheet, tab: HTMLElement, x: number, y: number): void {
    this.showSheet(s.id);
    const it = this.item!;
    const items: { label: string; action: () => void }[] = [{ label: _t('Renomear aba'), action: () => this.renameTab(s, tab) }];
    if (it.sheets.length > 1) items.push({ label: _t('Apagar aba'), action: () => this.host.change(() => { it.sheets.splice(it.sheets.indexOf(s), 1); }) });
    void import('./dialogs').then(({ contextMenu }) => contextMenu(x, y, items));
  }

  private renameTab(s: MatrixSheet, tab: HTMLElement): void {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'tab-edit';
    input.value = s.name;
    input.style.width = `${Math.max(8, s.name.length + 2)}ch`;
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (save && name && name !== s.name) this.host.change(() => { s.name = name; });
      else this.renderTabs();
    };
    for (const t of ['mousedown', 'dblclick', 'click', 'contextmenu'] as const) input.addEventListener(t, (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    tab.replaceWith(input);
    input.focus();
    input.select();
  }

  // ------------------------------------------------------------ seleção e edição

  /** Linha e coluna sob o ponteiro: -1 no cabeçalho (r = -1: cabeçalho das colunas; c = -1: números das linhas). */
  private cellAt(e: MouseEvent): { r: number; c: number } | null {
    const m = this.sheet;
    if (!m) return null;
    const b = this.scroller.getBoundingClientRect();
    const px = e.clientX - b.left, py = e.clientY - b.top;
    if (px > this.scroller.clientWidth || py > this.scroller.clientHeight) return null; // barras de rolagem
    const x = px + this.scroller.scrollLeft - ROW_HEAD_W, y = py + this.scroller.scrollTop - HEAD_H;
    const r = py < HEAD_H ? -1 : Math.min(m.rows - 1, Math.floor(y / ROW_H));
    const c = px < ROW_HEAD_W ? -1 : Math.min(m.cols - 1, Math.floor(x / COL_W));
    return { r, c };
  }

  private onMouseDown(e: MouseEvent): void {
    const m = this.sheet;
    if (!m || (e.target as Element).closest('.cell-editor')) return;
    if (e.button !== 0 && this.inSel(this.cellAt(e))) return; // clique direito dentro da seleção: só o menu
    const p = this.cellAt(e);
    if (!p) return;
    this.closeEditor(true);
    e.preventDefault();
    this.gridEl.focus({ preventScroll: true });
    if (p.r < 0 && p.c < 0) this.sel = { r0: 0, c0: 0, r1: m.rows - 1, c1: m.cols - 1 };
    else if (p.r < 0) this.sel = e.shiftKey ? { ...this.sel, r0: 0, r1: m.rows - 1, c1: p.c } : { r0: 0, c0: p.c, r1: m.rows - 1, c1: p.c };
    else if (p.c < 0) this.sel = e.shiftKey ? { ...this.sel, c0: 0, c1: m.cols - 1, r1: p.r } : { r0: p.r, c0: 0, r1: p.r, c1: m.cols - 1 };
    else this.sel = e.shiftKey ? { ...this.sel, r1: p.r, c1: p.c } : { r0: p.r, c0: p.c, r1: p.r, c1: p.c };
    this.dragging = e.button === 0 && p.r >= 0 && p.c >= 0;
    this.selected();
    // duplo clique pelo `detail` do segundo mousedown: as células são redesenhadas a cada clique, o
    // que deixaria de gerar o evento dblclick
    if (e.button === 0 && e.detail === 2 && !e.shiftKey && p.r >= 0 && p.c >= 0) { this.dragging = false; this.startEdit(); }
  }

  private inSel(p: { r: number; c: number } | null): boolean {
    if (!p) return false;
    const s = this.range();
    return p.r >= s.r0 && p.r <= s.r1 && p.c >= s.c0 && p.c <= s.c1;
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.dragging) return;
    const m = this.sheet, p = this.cellAt(e);
    if (!m || !p) return;
    const r = Math.max(0, p.r), c = Math.max(0, p.c);
    if (r === this.sel.r1 && c === this.sel.c1) return;
    this.sel = { ...this.sel, r1: r, c1: c };
    this.selected();
  }

  private onContext(e: MouseEvent): void {
    e.preventDefault();
    const p = this.cellAt(e);
    if (p && p.r >= 0 && p.c >= 0 && !this.inSel(p)) { this.sel = { r0: p.r, c0: p.c, r1: p.r, c1: p.c }; this.selected(); }
    this.host.menu(e.clientX, e.clientY);
  }

  private selected(): void {
    const m = this.sheet;
    if (!m) return;
    const s = this.range();
    const n = (s.r1 - s.r0 + 1) * (s.c1 - s.c0 + 1);
    this.host.status(n === 1 ? this.cellText(m, this.sel.r1, this.sel.c1) : _t('{0} × {1} células selecionadas', s.r1 - s.r0 + 1, s.c1 - s.c0 + 1));
    this.scrollTo(this.sel.r1, this.sel.c1);
    this.renderVisible();
  }

  private scrollTo(r: number, c: number): void {
    const sc = this.scroller;
    const top = r * ROW_H, left = c * COL_W;
    const h = sc.clientHeight - HEAD_H, w = sc.clientWidth - ROW_HEAD_W;
    if (top < sc.scrollTop) sc.scrollTop = top;
    else if (top + ROW_H > sc.scrollTop + h) sc.scrollTop = top + ROW_H - h;
    if (left < sc.scrollLeft) sc.scrollLeft = left;
    else if (left + COL_W > sc.scrollLeft + w) sc.scrollLeft = left + COL_W - w;
  }

  private move(dr: number, dc: number, extend: boolean): void {
    const m = this.sheet;
    if (!m) return;
    const r = Math.min(m.rows - 1, Math.max(0, this.sel.r1 + dr)), c = Math.min(m.cols - 1, Math.max(0, this.sel.c1 + dc));
    this.sel = extend ? { ...this.sel, r1: r, c1: c } : { r0: r, c0: c, r1: r, c1: c };
    this.selected();
  }

  private onKey(e: KeyboardEvent): void {
    if (this.editor) return;
    const m = this.sheet;
    if (!m) return;
    const mod = e.metaKey || e.ctrlKey;
    const page = Math.max(1, Math.floor((this.scroller.clientHeight - HEAD_H) / ROW_H) - 1);
    const keys: Record<string, [number, number]> = {
      ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-page, 0], PageDown: [page, 0],
    };
    if (keys[e.key]) {
      e.preventDefault();
      const [dr, dc] = keys[e.key];
      // ⌘/Ctrl + seta: até a borda
      this.move(mod ? dr * m.rows : dr, mod ? dc * m.cols : dc, e.shiftKey);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      if (e.key === 'Enter' && !e.shiftKey && this.single()) this.startEdit();
      else this.move(e.key === 'Enter' ? (e.shiftKey ? -1 : 1) : 0, e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0, false);
    } else if (e.key === 'F2') {
      e.preventDefault();
      this.startEdit();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.clear();
    } else if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      this.sel = { r0: 0, c0: 0, r1: m.rows - 1, c1: m.cols - 1 };
      this.selected();
    } else if (!mod && !e.altKey && e.key.length === 1 && /[\d.,+\-eE]/.test(e.key)) {
      e.preventDefault();
      this.startEdit(e.key);
    }
  }

  private single(): boolean { const s = this.range(); return s.r0 === s.r1 && s.c0 === s.c1; }

  /** Esvazia as células selecionadas. */
  clear(): void {
    const m = this.sheet;
    if (!m) return;
    const s = this.range();
    this.host.change(() => { for (let r = s.r0; r <= s.r1; r++) m.values.fill(NaN, r * m.cols + s.c0, r * m.cols + s.c1 + 1); });
  }

  private startEdit(initial?: string): void {
    const m = this.sheet;
    if (!m || this.mode !== 'numbers') return;
    this.sel = { r0: this.sel.r1, c0: this.sel.c1, r1: this.sel.r1, c1: this.sel.c1 };
    const { r1: r, c1: c } = this.sel;
    this.scrollTo(r, c);
    this.renderVisible();
    const input = document.createElement('input');
    input.className = 'cell-editor';
    input.style.cssText = `left:${ROW_HEAD_W + c * COL_W}px;top:${HEAD_H + r * ROW_H}px;width:${COL_W}px;height:${ROW_H}px`;
    const v = matrixAt(m, r, c);
    input.value = initial ?? (Number.isNaN(v) ? '' : localNumber(String(v)));
    this.editor = input;
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); this.closeEditor(false); this.gridEl.focus(); }
      else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (!this.closeEditor(true)) return;
        this.gridEl.focus();
        this.move(e.key === 'Enter' ? (e.shiftKey ? -1 : 1) : 0, e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0, false);
      }
    });
    input.addEventListener('blur', () => this.closeEditor(true));
    this.body.append(input);
    input.focus();
    if (initial === undefined) input.select();
  }

  /** Fecha o campo de edição; `save` grava o valor. Falso se o texto não é número (o campo continua). */
  private closeEditor(save: boolean): boolean {
    const input = this.editor, m = this.sheet;
    if (!input) return true;
    if (save && m) {
      const t = input.value.trim();
      const v = t === '' ? NaN : parseNumber(t, t.includes(',') && !t.includes('.') ? ',' : '.');
      if (t !== '' && Number.isNaN(v)) { this.host.error(_t('“{0}” não é um número.', t)); input.focus(); return false; }
      const i = this.sel.r1 * m.cols + this.sel.c1;
      this.editor = null;
      input.remove();
      if (!Object.is(m.values[i], v)) this.host.change(() => { m.values[i] = v; });
      return true;
    }
    this.editor = null;
    input.remove();
    return true;
  }

  // ------------------------------------------------------------ copiar e colar

  /** O bloco selecionado em TSV (vazias = nada entre as tabulações). */
  selectionText(): string {
    const m = this.sheet;
    if (!m) return '';
    const s = this.range();
    const lines: string[] = [];
    for (let r = s.r0; r <= s.r1; r++) {
      const cells: string[] = [];
      for (let c = s.c0; c <= s.c1; c++) { const v = m.values[r * m.cols + c]; cells.push(Number.isNaN(v) ? '' : localNumber(String(v))); }
      lines.push(cells.join('\t'));
    }
    return lines.join('\n');
  }

  private onCopy(e: ClipboardEvent, cut: boolean): void {
    if (this.editor) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', this.selectionText());
    if (cut) this.clear();
  }

  private onPaste(e: ClipboardEvent): void {
    if (this.editor) return;
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (text) this.pasteText(text);
  }

  /** Cola um bloco de texto (TSV, ponto e vírgula ou espaços) a partir da célula selecionada. */
  pasteText(text: string): void {
    const m = this.sheet;
    if (!m) return;
    const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map((l) => l.split(l.includes('\t') ? '\t' : /;/.test(l) ? ';' : /\s+/).map((x) => x.trim()));
    const flat = lines.flat().filter(Boolean);
    const comma = flat.some((x) => /^[+-]?\d*,\d+([eE][+-]?\d+)?$/.test(x)) && !flat.some((x) => /^[+-]?\d*\.\d+([eE][+-]?\d+)?$/.test(x));
    const block = lines.map((l) => l.map((x) => (x === '' ? NaN : parseNumber(x, comma ? ',' : '.'))));
    const bad = flat.filter((x) => Number.isNaN(parseNumber(x, comma ? ',' : '.'))).length;
    const s = this.range();
    this.host.change(() => { pasteBlock(m, s.r0, s.c0, block); });
    const rows = block.length, cols = Math.max(...block.map((b) => b.length));
    this.sel = { r0: s.r0, c0: s.c0, r1: s.r0 + rows - 1, c1: s.c0 + cols - 1 };
    this.renderVisible();
    this.host.status(_t('Colado: {0} × {1}{2}', rows, cols, bad ? _t('; {0} {1} (a matriz só guarda números)', bad, bad === 1 ? _t('texto ficou vazio') : _t('textos ficaram vazios')) : ''));
  }
}
