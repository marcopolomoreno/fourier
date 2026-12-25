/**
 * Planilha: colunas com cabeçalhos (nome curto e papel, nome longo, unidade, fórmula e, se não
 * desligados, minigráficos), linhas virtualizadas (só as visíveis existem no DOM), seleção (colunas
 * salteadas com Ctrl/⌘+clique), edição, copiar e colar (TSV, como o Excel; aceita vírgula decimal).
 */
import { parseNumber } from '../core/importer';
import { maskCells } from '../core/mask';
import { writeNumber, type NumberFormat } from '../core/numformat';
import { localNumber } from './prefs';
import { cell, evaluateFormula, newColumn, ROLE_LABEL, rowCount, showsSparklines, xFor, type Column, type Project, type Sheet } from '../core/project';
import { sparkline, type Sparkline } from '../plot/sparkline';
import { _t } from '../core/i18n';
import { isMac } from '../platform';
import { copiedHeads, rememberCopy } from './colclip';
import { columnList, toggleColumn } from './colselect';

export interface GridHost {
  project(): Project;
  /** Antes de alterar a planilha (para desfazer). */
  beginChange(): void;
  /** Depois de alterar. */
  changed(): void;
  columnMenu(x: number, y: number): void;
  cellMenu(x: number, y: number): void;
  /** Gráfico das colunas selecionadas (duplo clique no minigráfico). */
  plotColumns(): void;
  error(msg: string): void;
  status(msg: string): void;
  /** A seleção mudou (a barra de ferramentas mostra o estilo das células selecionadas). */
  selection(): void;
}

const ROW_H = 22;
const HEAD_ROWS: { key: 'name' | HeadField; label: string }[] = [
  { key: 'name', label: '' },
  { key: 'longName', label: _t('Nome longo') },
  { key: 'units', label: _t('Unidade') },
  { key: 'formula', label: 'F(x) =' },
];
/** Altura da linha dos minigráficos, a última do cabeçalho (some nas planilhas que a desligam). */
const SPARK_H = 48;
/** Linhas do cabeçalho editáveis como células (de cima para baixo). */
type HeadField = 'longName' | 'units' | 'formula';
const EDIT_HEADS: HeadField[] = ['longName', 'units', 'formula'];
const ROW_HEAD_W = 80;
const COL_W = 116;
const EXTRA_ROWS = 40;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Spark { shape: Sparkline; against: string }

/** Seleção: retângulo de células; `cols`/`rows` = colunas ou linhas inteiras. */
/** `none`: nada selecionado (depois de clicar fora); r/c guardam só onde o teclado retoma. */
/** `more`: colunas inteiras somadas com Ctrl/⌘+clique, além da faixa c0..c1 (só com `cols`). */
export interface Selection { r0: number; c0: number; r1: number; c1: number; cols?: boolean; rows?: boolean; none?: boolean; more?: number[] }

/** Onde a planilha estava (rolagem e seleção), para voltar igual quando a aba é reaberta. */
export interface GridView { top: number; left: number; sel: Selection; anchor: { r: number; c: number } }

export function formatValue(v: number, format?: NumberFormat): string {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? '' : v > 0 ? '∞' : '−∞';
  if (format) return localNumber(writeNumber(v, format));
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-4 || a >= 1e12)) return localNumber(v.toExponential(6).replace(/\.?0+e/, 'e'));
  const s = String(v);
  return localNumber(s.length <= 13 ? s : String(Number(v.toPrecision(10))));
}

export class Grid {
  private scroller: HTMLElement;
  private inner: HTMLElement;
  private head: HTMLElement;
  private body: HTMLElement;
  private rows: HTMLElement;
  private editor: HTMLInputElement | null = null;
  private editorCommit: (() => boolean) | null = null;
  private dragging: 'cells' | 'cols' | 'rows' | null = null;
  sheet: Sheet | null = null;
  sel: Selection = { r0: 0, c0: 0, r1: 0, c1: 0 };
  private anchor = { r: 0, c: 0 };
  private pending: GridView | null = null;
  /** Célula do cabeçalho escolhida (nome longo, unidade ou fórmula), em vez de uma célula de dados. */
  private headCell: { key: HeadField; c: number } | null = null;
  /** Minigráficos já calculados; esquecidos quando o app avisa que o projeto mudou (`setSheet`). */
  private sparks = new Map<Column, Spark | null>();
  private life = new AbortController();
  private resize = new ResizeObserver(() => this.renderVisible());
  /** Colunas desenhadas no cabeçalho (só as visíveis e algumas de folga: matrizes têm centenas). */
  private headCols: [number, number] = [0, 0];

  constructor(private root: HTMLElement, private host: GridHost) {
    root.classList.add('grid');
    root.tabIndex = 0;
    this.scroller = document.createElement('div');
    this.scroller.className = 'grid-scroll';
    this.inner = document.createElement('div');
    this.inner.className = 'grid-inner';
    this.head = document.createElement('div');
    this.head.className = 'grid-head';
    this.body = document.createElement('div');
    this.body.className = 'grid-body';
    // números das linhas: coluna colada à esquerda (sticky), de altura zero; os números são absolutos nela
    this.rows = document.createElement('div');
    this.rows.className = 'grid-rows';
    this.inner.append(this.head, this.rows, this.body);
    this.scroller.append(this.inner);
    root.append(this.scroller);
    this.scroller.addEventListener('scroll', () => this.renderVisible());
    root.addEventListener('keydown', (e) => this.onKey(e));
    root.addEventListener('mousedown', (e) => this.onMouseDown(e));
    root.addEventListener('contextmenu', (e) => this.onContext(e));
    const signal = this.life.signal;
    window.addEventListener('mousemove', (e) => this.onMouseMove(e), { signal });
    window.addEventListener('mouseup', () => { this.dragging = null; }, { signal });
    // clique fora da planilha, na área de trabalho (fundo ou outra janela), tira a seleção;
    // a barra de ferramentas, o explorador, menus e diálogos não contam como “fora”
    window.addEventListener('mousedown', (e) => {
      const t = e.target as Element | null;
      if (!t || this.root.contains(t) || !this.root.isConnected) return;
      if (t.closest('.workspace') && !t.closest('.sheet-tabs, .dlg')) this.deselect();
    }, { signal, capture: true });
    root.addEventListener('copy', (e) => this.onCopy(e, false));
    root.addEventListener('cut', (e) => this.onCopy(e, true));
    root.addEventListener('paste', (e) => this.onPaste(e));
    this.resize.observe(this.scroller);
  }

  /** Solta o que a planilha prende fora dela (janela fechada). */
  dispose(): void {
    this.life.abort();
    this.resize.disconnect();
  }

  setSheet(sheet: Sheet | null): void {
    // a mesma planilha em outro objeto (desfazer e refazer) mantém a rolagem e a seleção
    const other = sheet?.id !== this.sheet?.id;
    this.sheet = sheet;
    const back = other ? this.pending : null;
    if (other) {
      this.pending = null;
      this.sel = back ? { ...back.sel } : { r0: 0, c0: 0, r1: 0, c1: 0 };
      this.anchor = back ? { ...back.anchor } : { r: 0, c: 0 };
      this.headCell = null;
    }
    this.sparks.clear();
    this.render();
    if (other) {
      // só depois de desenhar: antes disso não há largura nem altura para rolar
      this.scroller.scrollTop = back?.top ?? 0;
      this.scroller.scrollLeft = back?.left ?? 0;
      this.renderVisible();
    }
  }

  viewState(): GridView {
    return { top: this.scroller.scrollTop, left: this.scroller.scrollLeft, sel: { ...this.sel }, anchor: { ...this.anchor } };
  }

  /** Vale no próximo `setSheet` (a planilha recém-aberta numa janela). */
  restoreView(view: GridView): void { this.pending = view; }

  focus(): void { this.root.focus({ preventScroll: true }); }

  // ------------------------------------------------------------ desenho

  private get nrows(): number { return this.sheet ? rowCount(this.sheet) : 0; }
  private get headH(): number { return ROW_H * HEAD_ROWS.length + (this.sheet && showsSparklines(this.sheet) ? SPARK_H : 0); }

  /**
   * Colunas que aparecem (mais duas de cada lado): só elas existem no DOM, como as linhas. Uma
   * imagem importada como matriz tem centenas de colunas.
   */
  private visibleCols(): [number, number] {
    const n = this.sheet?.columns.length ?? 0;
    const left = this.scroller.scrollLeft, w = this.scroller.clientWidth || 2000;
    const c0 = Math.max(0, Math.floor((left - ROW_HEAD_W) / COL_W) - 2);
    const c1 = Math.min(n, Math.ceil((left + w - ROW_HEAD_W) / COL_W) + 2);
    return [c0, Math.max(c0, c1)];
  }

  /** Depois de rolar ou mudar de tamanho: o cabeçalho só se mudaram as colunas visíveis. */
  private renderVisible(): void {
    const [c0, c1] = this.visibleCols();
    if (c0 !== this.headCols[0] || c1 !== this.headCols[1]) this.renderHead();
    this.renderBody();
  }

  render(): void {
    this.closeEditor(false);
    this.renderHead();
    this.renderBody();
  }

  private renderHead(): void {
    const s = this.sheet;
    if (!s) { this.head.replaceChildren(); this.rows.replaceChildren(); this.body.replaceChildren(); return; }
    const [c0, c1] = this.headCols = this.visibleCols();
    const width = ROW_HEAD_W + s.columns.length * COL_W;
    const rows = this.nrows + EXTRA_ROWS;
    this.inner.style.width = `${width}px`;
    this.inner.style.height = `${this.headH + rows * ROW_H}px`;
    // cabeçalho
    const frag = document.createDocumentFragment();
    HEAD_ROWS.forEach((h, i) => {
      const lab = this.div('gh-label', h.label, 0, i * ROW_H, ROW_HEAD_W, ROW_H);
      if (i === 0) { lab.classList.add('corner'); lab.title = _t('Selecionar tudo'); lab.dataset.corner = '1'; }
      frag.append(lab);
    });
    for (let j = c0; j < c1; j++) {
      const c = s.columns[j];
      const x = ROW_HEAD_W + j * COL_W;
      const selCol = this.colSelected(j);
      HEAD_ROWS.forEach((h, i) => {
        let text: string;
        if (h.key === 'name') text = `${c.name}(${c.role === 'N' ? '—' : c.role === 'L' ? 'L' : ROLE_LABEL[c.role]})`;
        else text = (h.key === 'formula' ? c.formula : c[h.key]) ?? '';
        const isHead = this.headCell?.key === h.key && this.headCell.c === j;
        const d = this.div(`gh-cell gh-${h.key}${selCol ? ' sel' : ''}${isHead && !this.sel.none ? ' anchor' : ''}${c.role === 'X' && i === 0 ? ' role-x' : ''}`, text, x, i * ROW_H, COL_W, ROW_H);
        d.dataset.col = String(j);
        d.dataset.head = h.key;
        if (h.key === 'formula' && c.formula) d.title = `${c.name} = ${c.formula}`;
        if (h.key === 'name' && c.format) d.title = _t('Mostra {0} {1}', c.format.digits, c.format.kind === 'decimals' ? _t('casa(s) decimal(is)') : _t('algarismo(s) significativo(s)'));
        frag.append(d);
      });
    }
    if (showsSparklines(s)) this.renderSparks(s, frag, c0, c1);
    this.head.replaceChildren(frag);
    this.head.style.width = `${width}px`;
    this.head.style.height = `${this.headH}px`;
  }

  /** A linha dos minigráficos: cada coluna contra o X dela; as colunas X, contra o número da linha. */
  private renderSparks(s: Sheet, frag: DocumentFragment, c0: number, c1: number): void {
    const y = ROW_H * HEAD_ROWS.length;
    frag.append(this.div('gh-label gh-spark-label', _t('Minigráfico'), 0, y, ROW_HEAD_W, SPARK_H));
    s.columns.slice(c0, c1).forEach((c, i) => {
      const j = c0 + i;
      const d = this.div(`gh-cell gh-spark${this.colSelected(j) ? ' sel' : ''}`, '', ROW_HEAD_W + j * COL_W, y, COL_W, SPARK_H);
      d.dataset.col = String(j);
      d.dataset.head = 'spark';
      const k = this.spark(s, c);
      if (k) {
        const { count, yMin, yMax, line, dots } = k.shape;
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', String(COL_W - 1));
        svg.setAttribute('height', String(SPARK_H - 1));
        for (const [cls, path] of [['spark-line', line], ['spark-dots', dots]]) {
          if (!path) continue;
          const el = document.createElementNS(SVG_NS, 'path');
          el.setAttribute('class', cls);
          el.setAttribute('d', path);
          svg.append(el);
        }
        d.append(svg);
        d.title = _t('{0} × {1}\n{2} ponto(s), de {3} a {4}{5}', c.name, k.against, count, formatValue(yMin), formatValue(yMax), c.role === 'X' ? '' : _t('\nDuplo clique: fazer o gráfico'));
      }
      frag.append(d);
    });
  }

  private spark(s: Sheet, c: Column): Spark | null {
    let k = this.sparks.get(c);
    if (k === undefined) {
      const xc = c.role === 'X' ? null : xFor(s, c);
      const shape = sparkline(xc ? xc.values : null, c.values, COL_W - 1, SPARK_H - 1);
      k = shape ? { shape, against: xc ? xc.name : _t('número da linha') } : null;
      this.sparks.set(c, k);
    }
    return k;
  }

  private renderBody(): void {
    const s = this.sheet;
    if (!s) return;
    const top = this.scroller.scrollTop;
    const h = this.scroller.clientHeight;
    const first = Math.max(0, Math.floor(top / ROW_H) - 2);
    const last = Math.min(this.nrows + EXTRA_ROWS, Math.ceil((top + h) / ROW_H) + 2);
    const frag = document.createDocumentFragment();
    const rowHeads = document.createDocumentFragment();
    const [c0, c1] = this.visibleCols();
    for (let r = first; r < last; r++) {
      const y = this.headH + r * ROW_H;
      const rh = this.div(`gr-head${this.rowSelected(r) ? ' sel' : ''}`, String(r + 1), 0, r * ROW_H, ROW_HEAD_W, ROW_H);
      rh.dataset.row = String(r);
      rowHeads.append(rh);
      for (let j = c0; j < c1; j++) {
        const c = s.columns[j];
        const v = cell(c, r);
        const text = c.text?.[r] && Number.isNaN(v) ? c.text[r] : formatValue(v, c.format);
        const inSel = this.inSel(r, j);
        const isAnchor = !this.sel.none && !this.headCell && r === this.anchor.r && j === this.anchor.c;
        const d = this.div(`g-cell${inSel ? ' sel' : ''}${isAnchor ? ' anchor' : ''}${c.text?.[r] && Number.isNaN(v) ? ' txt' : ''}`, text, ROW_HEAD_W + j * COL_W, y, COL_W, ROW_H);
        d.dataset.row = String(r);
        d.dataset.col = String(j);
        if (c.masked?.[r]) d.classList.add('masked');
        const st = c.styles?.[r];
        if (st?.color) d.style.color = st.color;
        if (st?.bold) d.style.fontWeight = '700';
        frag.append(d);
      }
    }
    this.rows.replaceChildren(rowHeads);
    this.body.replaceChildren(frag);
  }

  private div(cls: string, text: string, x: number, y: number, w: number, h: number): HTMLDivElement {
    const d = document.createElement('div');
    d.className = cls;
    d.textContent = text;
    d.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    return d;
  }

  // ------------------------------------------------------------ seleção

  private norm(): { r0: number; r1: number; c0: number; c1: number } {
    const s = this.sel;
    return { r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) };
  }
  private inSel(r: number, c: number): boolean {
    if (this.sel.none) return false;
    const n = this.norm();
    if (this.sel.cols) return this.colSelected(c);
    if (this.sel.rows) return r >= n.r0 && r <= n.r1;
    return r >= n.r0 && r <= n.r1 && c >= n.c0 && c <= n.c1;
  }
  private colSelected(c: number): boolean {
    if (this.sel.none || !this.sel.cols) return false;
    const n = this.norm();
    return (c >= n.c0 && c <= n.c1) || !!this.sel.more?.includes(c);
  }
  private rowSelected(r: number): boolean { if (this.sel.none) return false; const n = this.norm(); return !!this.sel.rows && r >= n.r0 && r <= n.r1; }

  /** Índices das colunas da seleção, em ordem (podem ser salteados). */
  private colIndices(): number[] {
    return columnList(this.sel.cols ? this.sel : { c0: this.sel.c0, c1: this.sel.c1 }, this.sheet?.columns.length ?? 0);
  }

  /** Colunas selecionadas (inteiras, ou as tocadas pela seleção de células). */
  selectedColumns(): Column[] {
    if (!this.sheet || this.sel.none) return [];
    return this.colIndices().map((c) => this.sheet!.columns[c]);
  }

  /** Células selecionadas: as colunas e as linhas (colunas inteiras valem para todas as linhas com dados); null sem seleção. */
  selectedCells(): { cols: Column[]; r0: number; r1: number } | null {
    if (!this.sheet || this.sel.none) return null;
    const n = this.norm();
    const [r0, r1] = this.sel.cols ? [0, Math.max(0, this.nrows - 1)] : [n.r0, n.r1];
    return { cols: this.colIndices().map((c) => this.sheet!.columns[c]), r0, r1 };
  }

  /** Faixa de linhas selecionada, ou null se forem colunas inteiras. */
  selectedRows(): [number, number] | null {
    if (this.sel.cols || this.sel.none) return null;
    const n = this.norm();
    if (n.r0 === n.r1) return null;
    return [n.r0, n.r1];
  }

  /** Tira a seleção (clique fora). Sem seleção, os comandos usam a planilha toda. */
  deselect(): void {
    if (!this.sheet || this.sel.none) return;
    this.closeEditor(true);
    this.sel = { ...this.sel, none: true };
    this.headCell = null;
    this.render();
    this.host.selection();
    this.host.status('');
  }

  selectColumns(c0: number, c1 = c0): void {
    this.sel = { r0: 0, r1: 0, c0, c1, cols: true };
    this.anchor = { r: 0, c: c0 };
    this.headCell = null;
    this.render();
  }

  /**
   * Escolhe uma célula do cabeçalho (nome longo, unidade, fórmula). A coluna fica selecionada,
   * para os comandos de coluna continuarem valendo; digitar edita a célula.
   */
  private selectHead(key: HeadField, c: number): void {
    const s = this.sheet;
    if (!s) return;
    c = Math.max(0, Math.min(s.columns.length - 1, c));
    this.sel = { r0: 0, r1: 0, c0: c, c1: c, cols: true };
    this.anchor = { r: 0, c };
    this.headCell = { key, c };
    const x = ROW_HEAD_W + c * COL_W, sc = this.scroller;
    if (x - ROW_HEAD_W < sc.scrollLeft) sc.scrollLeft = x - ROW_HEAD_W;
    else if (x + COL_W > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = x + COL_W - sc.clientWidth;
    this.render();
    const label = HEAD_ROWS.find((h) => h.key === key)!.label.replace(' =', '');
    this.host.status(_t('{0} de {1}: digite para editar, Delete apaga', label, s.columns[c].name));
  }

  /**
   * Escolhe a célula do cabeçalho e já abre o editor (como num clique). Com o editor aberto,
   * acentos digitados com tecla morta (´ + a) funcionam desde a primeira letra.
   */
  private editHead(key: HeadField, c: number): void {
    this.selectHead(key, c);
    if (this.headCell) this.openEditor(-1, this.headCell.c, null, key);
  }

  /** Anda a partir da célula do cabeçalho; abaixo da fórmula vem a linha 1. */
  private moveHead(dr: number, dc: number): void {
    const h = this.headCell;
    if (!h) return;
    const i = EDIT_HEADS.indexOf(h.key) + dr;
    if (i >= EDIT_HEADS.length) this.setAnchor(0, h.c + dc, false);
    else this.editHead(EDIT_HEADS[Math.max(0, i)], h.c + dc);
  }

  private setAnchor(r: number, c: number, extend: boolean): void {
    if (!this.sheet) return;
    this.headCell = null;
    c = Math.max(0, Math.min(this.sheet.columns.length - 1, c));
    r = Math.max(0, r);
    if (extend) { this.sel = { ...this.sel, r1: r, c1: c, cols: false, rows: false, more: undefined }; }
    else { this.sel = { r0: r, r1: r, c0: c, c1: c }; this.anchor = { r, c }; }
    if (!extend) this.anchor = { r, c };
    this.scrollTo(extend ? this.sel.r1 : r, extend ? this.sel.c1 : c);
    this.render();
    this.reportSelection();
  }

  private reportSelection(): void {
    this.host.selection();
    const n = this.norm();
    if (this.sel.cols) this.host.status(_t('{0} coluna(s) selecionada(s)', this.colIndices().length));
    else if (n.r0 !== n.r1 || n.c0 !== n.c1) this.host.status(_t('{0} × {1} células', n.r1 - n.r0 + 1, n.c1 - n.c0 + 1));
    else this.host.status('');
  }

  private scrollTo(r: number, c: number): void {
    const sc = this.scroller;
    const y = this.headH + r * ROW_H;
    if (y - this.headH < sc.scrollTop) sc.scrollTop = y - this.headH;
    else if (y + ROW_H > sc.scrollTop + sc.clientHeight) sc.scrollTop = y + ROW_H - sc.clientHeight;
    const x = ROW_HEAD_W + c * COL_W;
    if (x - ROW_HEAD_W < sc.scrollLeft) sc.scrollLeft = x - ROW_HEAD_W;
    else if (x + COL_W > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = x + COL_W - sc.clientWidth;
  }

  /**
   * O que está sob o mouse, calculado pela posição (e não pelo alvo do evento: o mousedown redesenha
   * a planilha e o duplo clique chegaria a um elemento que já não existe).
   */
  private hit(e: MouseEvent): { r?: number; c?: number; head?: string; corner?: boolean } {
    const s = this.sheet;
    const rect = this.scroller.getBoundingClientRect();
    const vx = e.clientX - rect.left, vy = e.clientY - rect.top;
    if (!s || vx < 0 || vy < 0 || vx >= this.scroller.clientWidth || vy >= this.scroller.clientHeight) return {};
    const inRowHead = vx < ROW_HEAD_W, inHead = vy < this.headH;
    if (inRowHead && inHead) return vy < ROW_H ? { corner: true } : {};
    const cx = Math.floor((vx + this.scroller.scrollLeft - ROW_HEAD_W) / COL_W);
    const c = inRowHead || cx >= s.columns.length ? undefined : cx;
    if (inHead) return c === undefined ? {} : { c, head: HEAD_ROWS[Math.floor(vy / ROW_H)]?.key ?? 'spark' };
    const r = Math.floor((vy + this.scroller.scrollTop - this.headH) / ROW_H);
    if (!inRowHead && c === undefined) return {};
    return { r, c };
  }

  /** Barras de rolagem: o clique é da própria planilha, mas fora da área das células. */
  private onScrollbar(e: MouseEvent): boolean {
    if (e.target !== this.scroller) return false;
    const rect = this.scroller.getBoundingClientRect();
    return e.clientX - rect.left >= this.scroller.clientWidth || e.clientY - rect.top >= this.scroller.clientHeight;
  }

  private onMouseDown(e: MouseEvent): void {
    // rolar não mexe na seleção (para juntar colunas distantes)
    if (e.target === this.editor || this.onScrollbar(e)) return;
    this.closeEditor(true);
    const h = this.hit(e);
    // Ctrl (⌘ no Mac) soma colunas; no Mac, Ctrl+clique é o botão direito
    const add = isMac ? e.metaKey : e.ctrlKey;
    const context = e.button === 2 || (isMac && e.ctrlKey);
    // duplo clique tratado aqui: o redesenho do 1º clique troca os elementos e o navegador
    // deixaria de gerar o evento dblclick
    if (e.button === 0 && e.detail === 2 && !e.shiftKey && !add && !context) {
      e.preventDefault();
      this.onDouble(h, e);
      return;
    }
    if (context) {
      // botão direito: mantém a seleção se o clique cair nela
      if (h.c !== undefined && h.r !== undefined && this.inSel(h.r, h.c)) return;
      if (h.c !== undefined && h.head && this.colSelected(h.c)) return;
    }
    if (h.corner) { e.preventDefault(); this.focus(); this.selectAll(); return; }
    if (h.c === undefined && h.r === undefined) {
      // espaço vazio da planilha (à direita das colunas ou abaixo das linhas): tira a seleção
      if (e.button === 0 && this.scroller.contains(e.target as Node)) { this.focus(); this.deselect(); }
      return;
    }
    e.preventDefault();
    this.focus();
    if (h.head && h.c !== undefined) {
      if (add && e.button === 0) {
        this.toggleColumnAt(h.c);
        return;
      }
      if (h.head !== 'name' && h.head !== 'spark') {
        // nome longo, unidade e fórmula: um clique já abre o editor
        if (e.button === 0) this.editHead(h.head as HeadField, h.c);
        else this.selectHead(h.head as HeadField, h.c);
        return;
      }
      if (e.shiftKey && this.sel.cols) this.sel = { ...this.sel, c1: h.c };
      else this.selectColumns(h.c);
      this.dragging = 'cols';
      this.render();
      this.reportSelection();
    } else if (h.c === undefined && h.r !== undefined) {
      if (e.shiftKey && this.sel.rows) this.sel = { ...this.sel, r1: h.r };
      else this.sel = { r0: h.r, r1: h.r, c0: 0, c1: (this.sheet?.columns.length ?? 1) - 1, rows: true };
      this.headCell = null;
      this.dragging = 'rows';
      this.render();
      this.reportSelection();
    } else if (h.r !== undefined && h.c !== undefined) {
      this.setAnchor(h.r, h.c, e.shiftKey);
      this.dragging = 'cells';
    }
  }

  /** Ctrl/⌘+clique no cabeçalho: soma a coluna à seleção, ou tira. */
  private toggleColumnAt(c: number): void {
    if (!this.sheet) return;
    if (!this.sel.cols || this.sel.none) this.selectColumns(c);
    else {
      const next = toggleColumn(this.sel, c, this.sheet.columns.length);
      if (!next) { this.deselect(); return; }
      this.sel = { r0: 0, r1: 0, cols: true, ...next };
      this.anchor = { r: 0, c: next.c0 };
      this.headCell = null;
      this.render();
    }
    // arrastar depois de somar estende a partir desta coluna
    if (this.colSelected(c)) this.dragging = 'cols';
    this.reportSelection();
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.dragging || !this.sheet) return;
    const rect = this.scroller.getBoundingClientRect();
    const x = e.clientX - rect.left + this.scroller.scrollLeft - ROW_HEAD_W;
    const y = e.clientY - rect.top + this.scroller.scrollTop - this.headH;
    const c = Math.max(0, Math.min(this.sheet.columns.length - 1, Math.floor(x / COL_W)));
    const r = Math.max(0, Math.floor(y / ROW_H));
    if (this.dragging === 'cols') { if (this.sel.c1 !== c) { this.sel = { ...this.sel, c1: c }; this.render(); this.reportSelection(); } }
    else if (this.dragging === 'rows') { if (this.sel.r1 !== r) { this.sel = { ...this.sel, r1: r }; this.render(); this.reportSelection(); } }
    else if (this.sel.r1 !== r || this.sel.c1 !== c) { this.sel = { ...this.sel, r1: r, c1: c }; this.renderBody(); this.reportSelection(); }
  }

  private onDouble(h: { r?: number; c?: number; head?: string }, e: MouseEvent): void {
    if (h.c === undefined) return;
    if (h.head) {
      if (h.head === 'name') { this.host.columnMenu(e.clientX, e.clientY); return; }
      if (h.head === 'spark') {
        const s = this.sheet, col = s?.columns[h.c];
        if (!s || !col) return;
        this.selectColumns(h.c);
        if (col.role !== 'X' && this.spark(s, col)) this.host.plotColumns();
        return;
      }
      this.openEditor(-1, h.c, null, h.head as HeadField);
    } else if (h.r !== undefined) this.openEditor(h.r, h.c, null);
  }

  private onContext(e: MouseEvent): void {
    e.preventDefault();
    const h = this.hit(e);
    if (h.c === undefined && h.r === undefined) return;
    if (h.head || this.sel.cols) this.host.columnMenu(e.clientX, e.clientY);
    else this.host.cellMenu(e.clientX, e.clientY);
  }

  selectAll(): void {
    if (!this.sheet) return;
    this.sel = { r0: 0, r1: 0, c0: 0, c1: this.sheet.columns.length - 1, cols: true };
    this.headCell = null;
    this.render();
    this.reportSelection();
  }

  // ------------------------------------------------------------ teclado

  private onKey(e: KeyboardEvent): void {
    if (this.editor || !this.sheet) return;
    const mod = e.metaKey || e.ctrlKey;
    if (this.sel.none) {
      // sem seleção: ⌘A seleciona tudo; qualquer outra tecla de edição ou movimento volta à última célula
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selectAll(); return; }
      if (mod || e.key === 'Shift' || e.key === 'Meta' || e.key === 'Control' || e.key === 'Alt') return;
      e.preventDefault();
      this.setAnchor(this.anchor.r, this.anchor.c, false);
      return;
    }
    if (this.headCell && !mod && this.onHeadKey(e, this.headCell)) return;
    const { r, c } = this.sel.cols ? { r: 0, c: this.sel.c1 } : { r: this.sel.r1, c: this.sel.c1 };
    const move = (dr: number, dc: number) => { e.preventDefault(); this.setAnchor(r + dr, c + dc, e.shiftKey); };
    switch (e.key) {
      case 'ArrowUp':
        // da linha 1 sobe para a fórmula
        if (!mod && !e.shiftKey && !this.sel.cols && r === 0) { e.preventDefault(); this.editHead('formula', c); return; }
        return move(mod ? -r : -1, 0);
      case 'ArrowDown': return move(mod ? Math.max(0, this.nrows - 1) - r : 1, 0);
      case 'ArrowLeft': return move(0, mod ? -c : -1);
      case 'ArrowRight': return move(0, mod ? this.sheet.columns.length : 1);
      case 'PageDown': return move(Math.floor(this.scroller.clientHeight / ROW_H) - 1, 0);
      case 'PageUp': return move(-Math.floor(this.scroller.clientHeight / ROW_H) + 1, 0);
      case 'Home': return move(-r, mod ? 0 : -c);
      case 'Enter': e.preventDefault(); this.setAnchor(this.anchor.r + (e.shiftKey ? -1 : 1), this.anchor.c, false); return;
      case 'Tab': e.preventDefault(); this.setAnchor(this.anchor.r, this.anchor.c + (e.shiftKey ? -1 : 1), false); return;
      case 'F2': e.preventDefault(); this.openEditor(this.anchor.r, this.anchor.c, null); return;
      case 'Delete': case 'Backspace': e.preventDefault(); this.clearSelection(); return;
    }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selectAll(); return; }
    if (!mod && !e.altKey && e.key.length === 1) {
      e.preventDefault();
      this.openEditor(this.anchor.r, this.anchor.c, e.key);
    }
  }

  /** Teclas com uma célula do cabeçalho escolhida; true se a tecla foi tratada. */
  private onHeadKey(e: KeyboardEvent, h: { key: HeadField; c: number }): boolean {
    const go = (dr: number, dc: number) => { e.preventDefault(); this.moveHead(dr, dc); return true; };
    switch (e.key) {
      case 'ArrowUp': return go(-1, 0);
      case 'ArrowDown': return go(1, 0);
      case 'ArrowLeft': return go(0, -1);
      case 'ArrowRight': return go(0, 1);
      case 'Tab': return go(0, e.shiftKey ? -1 : 1);
      case 'Enter': case 'F2': e.preventDefault(); this.openEditor(-1, h.c, null, h.key); return true;
      case 'Delete': case 'Backspace': e.preventDefault(); this.applyHead(h.c, h.key, ''); return true;
    }
    if (!e.altKey && e.key.length === 1) { e.preventDefault(); this.openEditor(-1, h.c, e.key, h.key); return true; }
    return false;
  }

  // ------------------------------------------------------------ edição

  private openEditor(r: number, c: number, initial: string | null, head?: HeadField): void {
    const s = this.sheet;
    if (!s || c >= s.columns.length) return;
    this.closeEditor(true);
    const col = s.columns[c];
    const input = document.createElement('input');
    input.className = 'cell-editor';
    input.spellcheck = false;
    input.autocomplete = 'off';
    const x = ROW_HEAD_W + c * COL_W;
    let y: number;
    if (head) {
      y = HEAD_ROWS.findIndex((h) => h.key === head) * ROW_H + this.scroller.scrollTop;
      input.value = initial ?? (head === 'formula' ? col.formula : col[head]) ?? '';
      this.headCell = { key: head, c };
      input.classList.add('head');
      if (head === 'formula') input.placeholder = _t('ex.: 3*i - sqrt(A)');
    } else {
      y = this.headH + r * ROW_H;
      const v = cell(col, r);
      input.value = initial ?? (col.text?.[r] && Number.isNaN(v) ? col.text[r] : formatValue(v).replace('∞', 'Infinity').replace('−', '-'));
    }
    input.style.cssText = `left:${x}px;top:${y}px;width:${head === 'formula' ? Math.max(COL_W, 260) : COL_W}px;height:${ROW_H}px`;
    this.inner.append(input);
    this.editor = input;
    this.editorCommit = () => this.commit(r, c, head);
    input.focus();
    if (initial === null) input.select();
    else input.setSelectionRange(input.value.length, input.value.length);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); this.closeEditor(false); this.focus(); }
      else if (head && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        // no cabeçalho, as setas para cima e para baixo gravam e mudam de linha
        e.preventDefault();
        if (!this.commit(r, c, head)) return;
        this.closeEditor(false);
        this.focus();
        this.moveHead(e.key === 'ArrowUp' ? -1 : 1, 0);
      }
      else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (!this.commit(r, c, head)) return;
        this.closeEditor(false);
        this.focus();
        if (head) this.moveHead(e.key === 'Enter' ? (e.shiftKey ? -1 : 1) : 0, e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0);
        else {
          if (e.key === 'Enter') this.setAnchor(r + (e.shiftKey ? -1 : 1), c, false);
          else this.setAnchor(r, c + (e.shiftKey ? -1 : 1), false);
        }
      }
    });
    input.addEventListener('blur', () => { if (this.editor === input) this.closeEditor(true); });
  }

  private closeEditor(commit: boolean): void {
    const ed = this.editor;
    if (!ed) return;
    if (commit) this.editorCommit?.();
    this.editor = null;
    this.editorCommit = null;
    ed.remove();
  }

  /** Grava o editor; false se o valor for inválido (o editor continua aberto). */
  private commit(r: number, c: number, head?: HeadField): boolean {
    const s = this.sheet, ed = this.editor;
    if (!s || !ed) return true;
    if (head) return this.applyHead(c, head, ed.value);
    const col = s.columns[c];
    const text = ed.value;
    const old = cell(col, r);
    const t = text.trim();
    const v = t === '' ? NaN : parseNumber(t, t.includes(',') && !t.includes('.') ? ',' : '.');
    // texto numa coluna numérica fica guardado como rótulo (em cinza, ignorado nos cálculos)
    if (Object.is(old, v) && (col.text?.[r] ?? '') === (Number.isNaN(v) ? t : (col.text?.[r] ?? ''))) return true;
    this.host.beginChange();
    setCell(col, r, v, Number.isNaN(v) ? t : '');
    this.host.changed();
    return true;
  }

  /** Grava nome longo, unidade ou fórmula; false se a fórmula for inválida. */
  private applyHead(c: number, head: HeadField, text: string): boolean {
    const s = this.sheet;
    if (!s) return true;
    const col = s.columns[c];
    const t = text.trim();
    if (head === 'formula') {
      if (t === (col.formula ?? '')) return true;
      if (!t) { this.host.beginChange(); delete col.formula; this.host.changed(); return true; }
      let values: number[];
      try { values = evaluateFormula(s, t); } catch (err) { this.host.error(_t('Fórmula: {0}', (err as Error).message)); return false; }
      this.host.beginChange();
      col.formula = t;
      col.values = values;
      delete col.text;
      this.host.changed();
      return true;
    }
    if ((col[head] ?? '') === t) return true;
    this.host.beginChange();
    col[head] = t;
    this.host.changed();
    return true;
  }

  clearSelection(): void {
    const s = this.sheet;
    if (!s || this.sel.none) return;
    const n = this.norm();
    const [r0, r1] = this.sel.cols ? [0, this.nrows - 1] : [n.r0, n.r1];
    const picked = this.colIndices();
    this.host.beginChange();
    for (const c of picked) {
      const col = s.columns[c];
      for (let r = r0; r <= r1 && r < Math.max(col.values.length, col.text?.length ?? 0); r++) setCell(col, r, NaN, '');
      // célula apagada deixa de estar mascarada: o que for digitado nela entra nas análises
      maskCells(col, r0, r1, false);
      trim(col);
      if (this.sel.cols) delete col.formula;
    }
    this.host.changed();
  }

  // ------------------------------------------------------------ copiar e colar

  private onCopy(e: ClipboardEvent, cut: boolean): void {
    if (this.editor || !this.sheet) return;
    e.preventDefault();
    if (this.sel.none) return; // nada selecionado: nada a copiar
    const n = this.norm();
    const [r0, r1] = this.sel.cols ? [0, this.nrows - 1] : [n.r0, n.r1];
    const picked = this.colIndices();
    const lines: string[] = [];
    for (let r = r0; r <= r1; r++) {
      const cells: string[] = [];
      for (const c of picked) {
        const col = this.sheet.columns[c];
        const v = cell(col, r);
        cells.push(Number.isNaN(v) ? (col.text?.[r] ?? '') : localNumber(String(v)));
      }
      lines.push(cells.join('\t'));
    }
    const text = lines.join('\n') + '\n';
    e.clipboardData?.setData('text/plain', text);
    rememberCopy(text, this.sel.cols ? picked.map((c) => this.sheet!.columns[c]) : null);
    if (cut) this.clearSelection();
  }

  private onPaste(e: ClipboardEvent): void {
    if (this.editor || !this.sheet) return;
    e.preventDefault();
    if (this.sel.none) { this.host.status(_t('Selecione uma célula para colar')); return; }
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (text) this.pasteText(text);
  }

  pasteText(text: string): void {
    const s = this.sheet;
    if (!s || this.sel.none) return;
    // colunas inteiras copiadas aqui: separadas só por tabulação e sem linha de cabeçalho no texto
    const heads = copiedHeads(text);
    const rows = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map((l) => l.split(heads || l.includes('\t') ? '\t' : /;/.test(l) ? ';' : /\s+/));
    const flat = rows.flat().map((x) => x.trim()).filter(Boolean);
    const comma = flat.some((x) => /^[+-]?\d*,\d+([eE][+-]?\d+)?$/.test(x)) && !flat.some((x) => /^[+-]?\d*\.\d+([eE][+-]?\d+)?$/.test(x));
    const dec = comma ? ',' : '.';
    const n = this.norm();
    const r0 = this.sel.cols ? 0 : n.r0;
    const c0 = n.c0;
    this.host.beginChange();
    // coladas no topo, levam o nome longo e a unidade (os vazios não apagam os do destino)
    if (r0 === 0) heads?.forEach((h, k) => {
      const col = this.ensureColumn(c0 + k);
      if (h.longName) col.longName = h.longName;
      if (h.units) col.units = h.units;
    });
    // primeira linha com texto colada no topo das colunas: vira o nome longo
    let start = 0;
    if (!heads && r0 === 0 && rows.length > 1 && rows[0].every((x) => x.trim() === '' || Number.isNaN(parseNumber(x, dec))) && rows[1].some((x) => !Number.isNaN(parseNumber(x, dec)))) {
      rows[0].forEach((name, k) => { this.ensureColumn(c0 + k).longName = name.trim(); });
      start = 1;
    }
    for (let i = start; i < rows.length; i++) {
      rows[i].forEach((x, k) => {
        const col = this.ensureColumn(c0 + k);
        const t = x.trim();
        const v = t === '' ? NaN : parseNumber(t, dec);
        setCell(col, r0 + i - start, v, Number.isNaN(v) ? t : '');
        // o que foi colado vale mais que a fórmula; as outras colunas continuam calculadas
        delete col.formula;
      });
    }
    for (const col of s.columns) trim(col);
    this.sel = { r0, c0, r1: r0 + rows.length - 1 - start, c1: c0 + Math.max(...rows.map((r) => r.length)) - 1 };
    this.host.changed();
    this.host.status(_t('{0} linha(s) colada(s)', rows.length - start));
  }

  private ensureColumn(c: number): Column {
    const s = this.sheet!;
    while (s.columns.length <= c) s.columns.push(newColumn(this.host.project(), s, 'Y'));
    return s.columns[c];
  }
}

/** Grava uma célula (número ou texto) estendendo a coluna se preciso. */
export function setCell(col: Column, r: number, v: number, text: string): void {
  while (col.values.length <= r) col.values.push(NaN);
  col.values[r] = v;
  if (text) {
    col.text ??= [];
    while (col.text.length <= r) col.text.push('');
    col.text[r] = text;
  } else if (col.text && r < col.text.length) col.text[r] = '';
}

/** Remove células vazias no fim da coluna. */
export function trim(col: Column): void {
  let n = col.values.length;
  while (n > 0 && Number.isNaN(col.values[n - 1]) && !col.text?.[n - 1]) n--;
  col.values.length = n;
  if (col.text) {
    col.text.length = Math.min(col.text.length, n);
    if (col.text.every((t) => !t)) delete col.text;
  }
}
