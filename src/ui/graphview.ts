/**
 * Tela do gráfico: desenha num canvas (ajustado à área disponível) e trata o mouse: zoom por
 * retângulo, arrastar a legenda (e mudar o tamanho dela pelos cantos), um clique para selecionar
 * (curva, eixo, números, título, legenda ou texto) e duplo clique para editar.
 * Com a máscara ligada, o retângulo e o clique marcam pontos em vez de dar zoom.
 */
import { CanvasPainter } from '../plot/canvas';
import type { Painter } from '../plot/painter';
import { allLayers, textFont, type Graph, type Legend } from '../plot/model';
import { dragView } from '../plot/projection';
import { legendResize, noteLayout, renderGraph, type Corner, type LayerGeom, type Rect, type Resolver } from '../plot/render';
import { axisPartAt, selectionMarks, type Selection } from '../plot/selection';
import { localNumber } from './prefs';
import { fitButton, setFitButton } from './fitbutton';
import type { FitState } from '../core/fit/link';
import { _t } from '../core/i18n';

export type GraphHit =
  | { kind: 'series'; layer: number; seriesId: string }
  | { kind: 'axis'; layer: number; axis: 'x' | 'y' | 'x2' | 'y2' | 'z' }
  | { kind: 'legend'; layer: number }
  | { kind: 'colorbar'; layer: number }
  | { kind: 'timebar'; layer: number; seriesId: string }
  | { kind: 'plot'; layer: number }
  | { kind: 'text'; id: string }
  | { kind: 'none' };

export interface GraphViewHost {
  zoom(layer: number, x: [number, number], y: [number, number], y2?: [number, number], x2?: [number, number]): void;
  moveLegend(layer: number, fx: number, fy: number): void;
  /** Legenda redimensionada: novo canto (fração dos eixos) e tamanho da fonte dela (px). */
  resizeLegend(layer: number, fx: number, fy: number, size: number): void;
  /** Novo retângulo (fração da página) do gráfico inserido `layer`. */
  moveInset(layer: number, box: { x: number; y: number; w: number; h: number }): void;
  /** Nova âncora (fração da página) do texto livre `id`. */
  moveText(id: string, fx: number, fy: number): void;
  /** Nova vista da camada 3D `layer` (graus). */
  rotate(layer: number, azimuth: number, elevation: number): void;
  edit(hit: GraphHit): void;
  /** Máscara: os pontos (índices) de cada curva dentro do retângulo; `unmask` com Shift. */
  maskRect(layer: number, hits: Map<string, number[]>, unmask: boolean): void;
  /** Máscara: os pontos sob o clique, do mais próximo ao mais distante. */
  maskPoint(layer: number, near: { seriesId: string; index: number }[]): void;
  /** Clique no ícone de recálculo dos ajustes (coordenadas da tela). */
  fitMenu(x: number, y: number): void;
  /** Clique (sem arrastar): o que passa a estar selecionado; null = nada. */
  select(sel: Selection | null): void;
  /** `at`: o ponto clicado, em fração da página (para pôr um texto ali). */
  /** `data`: as coordenadas do clique nos eixos do painel (null fora dos painéis e no 3D). */
  menu(x: number, y: number, hit: GraphHit, at: { fx: number; fy: number; data: { x: number; y: number } | null }): void;
  status(msg: string): void;
}

const inside = (r: Rect, x: number, y: number, m = 0) => x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m;

export class GraphView {
  private page: HTMLElement;
  private canvas: HTMLCanvasElement;
  private band: HTMLElement;
  private graph: Graph | null = null;
  private resolve: Resolver | null = null;
  private geoms: LayerGeom[] = [];
  private painter: Painter | null = null;
  private scale = 1;
  private drag: null | {
    kind: 'zoom' | 'mask' | 'legend' | 'legend-size' | 'inset-move' | 'inset-size' | 'text' | 'rotate'; layer: number; id?: string;
    /** Máscara: Shift apertado no começo (desmascarar). */ shift?: boolean;
    x0: number; y0: number; ox?: number; oy?: number;
    /** Legenda: canto puxado, retângulo e fonte de partida, e como ela estava (para desfazer o desenho ao vivo). */
    corner?: Corner; rect?: Rect; size0?: number; saved?: Legend;
  } = null;

  /** Leitor de dados: uma bolinha segue o mouse e gruda no ponto mais próximo de uma curva. */
  private reader = false;
  /** Ferramenta de máscara: o retângulo marca pontos em vez de dar zoom. */
  private masking = false;
  private dot: HTMLElement;
  private tip: HTMLElement;
  private selected: Selection | null = null;
  /** Contornos e alças da seleção: só na tela, não vão para as figuras. */
  private marks = document.createElement('div');
  /** Onde o botão desceu, para distinguir o clique do arrasto. */
  private press: [number, number] | null = null;
  /** Ícone de recálculo, no canto da página; é da tela, não vai para as figuras. */
  private fit = fitButton();

  private life = new AbortController();
  private resize = new ResizeObserver(() => this.draw());

  constructor(private root: HTMLElement, private host: GraphViewHost) {
    root.classList.add('graph-view');
    this.page = document.createElement('div');
    this.page.className = 'graph-page';
    this.canvas = document.createElement('canvas');
    this.band = document.createElement('div');
    this.band.className = 'zoom-band';
    this.band.hidden = true;
    this.dot = document.createElement('div');
    this.dot.className = 'reader-dot';
    this.tip = document.createElement('div');
    this.tip.className = 'reader-tip';
    this.dot.hidden = this.tip.hidden = true;
    this.fit.hidden = true;
    this.fit.addEventListener('click', () => { const r = this.fit.getBoundingClientRect(); this.host.fitMenu(r.left, r.bottom); });
    this.marks.className = 'sel-layer';
    this.page.append(this.canvas, this.marks, this.band, this.dot, this.tip, this.fit);
    root.append(this.page);
    this.resize.observe(root);
    const signal = this.life.signal;
    this.canvas.addEventListener('mousedown', (e) => this.onDown(e));
    // clique fora da página, ou Esc: nada selecionado
    root.addEventListener('mousedown', (e) => { if (e.target === root) this.host.select(null); });
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null;
      if (e.key === 'Escape' && this.selected && !t?.closest?.('input, select, textarea, dialog, .dlg')) this.host.select(null);
    }, { signal });
    window.addEventListener('mousemove', (e) => this.onMove(e), { signal });
    window.addEventListener('mouseup', (e) => this.onUp(e), { signal });
    this.canvas.addEventListener('dblclick', (e) => {
      const [x, y] = this.local(e);
      const hit = this.hitTest(x, y);
      // com a máscara ligada, dois cliques nos pontos são só dois cliques
      if (!this.masking || (hit.kind !== 'plot' && hit.kind !== 'series')) this.host.edit(hit);
    });
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const [x, y] = this.local(e);
      const g = this.graph;
      const geo = this.geoms.find((gg) => inside(gg.box, x, y) && !gg.view3d);
      const d = geo?.fromPx(x, y);
      this.host.menu(e.clientX, e.clientY, this.hitTest(x, y), { fx: g ? x / g.width : 0, fy: g ? y / g.height : 0, data: d ? { x: d[0], y: d[1] } : null });
    });
    this.canvas.addEventListener('mouseleave', () => { this.host.status(''); this.hideReader(); });
  }

  /** Solta o que o gráfico prende fora dele (janela fechada). */
  dispose(): void {
    this.life.abort();
    this.resize.disconnect();
  }

  setReader(on: boolean): void {
    this.reader = on;
    if (!on) this.hideReader();
  }

  /** Mostra o ícone de recálculo no estado dado; null = o gráfico não tem ajuste ligado. */
  setFitState(state: FitState | null, what?: string): void {
    this.fit.hidden = !state;
    if (state) setFitButton(this.fit, state, what);
  }

  /** Liga a máscara. Enquanto ligada, os pontos escondidos aparecem, para poder desmascará-los. */
  setMasking(on: boolean): void {
    if (this.masking === on) return;
    this.masking = on;
    this.draw();
  }

  private hideReader(): void { this.dot.hidden = this.tip.hidden = true; }

  /** Ponto de dados (de uma curva visível) mais próximo do mouse, a até `maxD` px da página. */
  private nearestPoint(x: number, y: number, maxD = 30): { px: number; py: number; color: string; name: string; dx: number; dy: number; dz?: number } | null {
    const g = this.graph, resolve = this.resolve;
    if (!g || !resolve) return null;
    const layers = allLayers(g);
    let best: { px: number; py: number; color: string; name: string; dx: number; dy: number; dz?: number } | null = null;
    let bestD = maxD * maxD;
    this.geoms.forEach((geo, li) => {
      if (!inside(geo.box, x, y, maxD)) return;
      for (const [id, pts] of geo.seriesPx) {
        let at = -1;
        for (let i = 0; i + 1 < pts.length; i += 2) {
          const ax = pts[i], ay = pts[i + 1];
          if (!Number.isFinite(ax) || ax < geo.box.x - 1 || ax > geo.box.x + geo.box.w + 1 || ay < geo.box.y - 1 || ay > geo.box.y + geo.box.h + 1) continue;
          const d = (ax - x) ** 2 + (ay - y) ** 2;
          if (d < bestD) { bestD = d; at = i / 2; }
        }
        if (at < 0) continue;
        const s = layers[li]?.series.find((q) => q.id === id);
        const data = s && resolve(s);
        if (!s || !data) continue;
        best = { px: pts[2 * at], py: pts[2 * at + 1], color: s.color, name: s.name, dx: data.x[at], dy: data.y[at], dz: geo.view3d ? data.z?.[at] : undefined };
      }
    });
    return best;
  }

  /** Tempo do ponto de trajetória junto ao mouse, para a barra de estado; vazio longe delas. */
  private timeAt(geo: LayerGeom, x: number, y: number): string {
    let best = 8 * 8, t: number | undefined;
    for (const [id, times] of geo.seriesT ?? []) {
      const pts = geo.seriesPx.get(id)!;
      for (let i = 0; 2 * i + 1 < pts.length; i++) {
        const d = (pts[2 * i] - x) ** 2 + (pts[2 * i + 1] - y) ** 2;
        if (d < best) { best = d; t = times[i]; }
      }
    }
    return t !== undefined && Number.isFinite(t) ? `   t = ${fmt(t)}` : '';
  }

  /** Ponto de curva 3D junto ao mouse, para a barra de estado: t, x, y e z; vazio longe delas. */
  private point3d(li: number, x: number, y: number): string {
    const geo = this.geoms[li];
    let best = 8 * 8, id = '', at = -1;
    for (const [key, pts] of geo.seriesPx) {
      for (let i = 0; 2 * i + 1 < pts.length; i++) {
        const d = (pts[2 * i] - x) ** 2 + (pts[2 * i + 1] - y) ** 2;
        if (d < best) { best = d; id = key; at = i; }
      }
    }
    const s = at < 0 ? undefined : allLayers(this.graph!)[li]?.series.find((q) => q.id === id);
    const data = s && this.resolve!(s);
    if (!s || !data) return '';
    const t = geo.seriesT?.get(id)?.[at];
    const name = geo.seriesPx.size > 1 ? `${s.name}:   ` : '';
    const time = t !== undefined && Number.isFinite(t) ? `t = ${fmt(t)}   ` : '';
    return `${name}${time}x = ${fmt(data.x[at])}   y = ${fmt(data.y[at])}   z = ${fmt(data.z![at])}`;
  }

  /** Posiciona a bolinha e a etiqueta sobre o ponto; devolve o texto para a barra de estado. */
  private showReader(x: number, y: number): string {
    const pt = this.nearestPoint(x, y);
    if (!pt) { this.hideReader(); return _t('Leitor de dados: aproxime o mouse de uma curva'); }
    const sc = this.scale;
    Object.assign(this.dot.style, { left: `${pt.px * sc}px`, top: `${pt.py * sc}px`, borderColor: pt.color });
    const z = pt.dz === undefined ? null : fmt(pt.dz);
    this.tip.textContent = `${pt.name}\nx = ${fmt(pt.dx)}\ny = ${fmt(pt.dy)}${z === null ? '' : `\nz = ${z}`}`;
    this.dot.hidden = this.tip.hidden = false;
    // etiqueta à direita e acima do ponto; vira para o outro lado perto das bordas da página
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    const pageW = this.graph!.width * sc;
    const left = pt.px * sc + 12 + w > pageW ? pt.px * sc - 12 - w : pt.px * sc + 12;
    const top = Math.max(2, pt.py * sc - 12 - h);
    Object.assign(this.tip.style, { left: `${Math.max(2, left)}px`, top: `${top}px` });
    return `${pt.name}:   x = ${fmt(pt.dx)}   y = ${fmt(pt.dy)}${z === null ? '' : `   z = ${z}`}`;
  }

  show(graph: Graph, resolve: Resolver): void {
    this.graph = graph;
    this.resolve = resolve;
    this.draw();
  }

  draw(): void {
    const g = this.graph;
    if (!g || !this.resolve || !this.root.isConnected || this.root.offsetParent === null) return;
    const availW = this.root.clientWidth - 40, availH = this.root.clientHeight - 40;
    this.scale = Math.max(0.2, Math.min(1.6, availW / g.width, availH / g.height));
    const cssW = g.width * this.scale, cssH = g.height * this.scale;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    const ctx = this.canvas.getContext('2d')!;
    const p = new CanvasPainter(ctx, g.width, g.height, dpr * this.scale);
    this.painter = p;
    this.geoms = renderGraph(this.masking && g.hideMasked ? { ...g, hideMasked: false } : g, p, this.resolve);
    this.hideReader();
    this.drawMarks();
  }

  /** Destaca o que está selecionado (null: nada). */
  setSelection(sel: Selection | null): void {
    this.selected = sel;
    this.drawMarks();
  }

  private drawMarks(): void {
    const sel = this.selected;
    const found = sel ? selectionMarks(this.geoms, sel, sel.kind === 'text' ? this.noteRect(sel.id) : null) : { boxes: [], handles: [] };
    const k = this.scale;
    const mark = (cls: string, style: Partial<CSSStyleDeclaration>) => { const d = document.createElement('div'); d.className = cls; Object.assign(d.style, style); return d; };
    this.marks.replaceChildren(
      ...found.boxes.map((r) => mark('sel-box', { left: `${r.x * k}px`, top: `${r.y * k}px`, width: `${r.w * k}px`, height: `${r.h * k}px` })),
      ...found.handles.map(([x, y]) => mark('sel-handle', { left: `${x * k}px`, top: `${y * k}px` })),
    );
  }

  /** O que um clique em (x, y) seleciona. */
  private selectionAt(x: number, y: number): Selection | null {
    const hit = this.hitTest(x, y);
    if (hit.kind === 'text') return hit;
    if (hit.kind === 'legend') return hit;
    if (hit.kind === 'series' || hit.kind === 'timebar') return { kind: 'series', layer: hit.layer, seriesId: hit.seriesId };
    return hit.kind === 'colorbar' ? null : axisPartAt(this.geoms, x, y);
  }

  /** Coordenadas do mouse no sistema do gráfico (px da página). */
  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / this.scale, (e.clientY - r.top) / this.scale];
  }

  /** Retângulo (px da página) do texto livre `id`. */
  private noteRect(id: string): Rect | null {
    const g = this.graph, t = g?.texts?.find((n) => n.id === id);
    return g && t && this.painter ? noteLayout(this.painter, g, t).rect : null;
  }

  hitTest(x: number, y: number): GraphHit {
    const texts = this.graph?.texts ?? [];
    for (let i = texts.length - 1; i >= 0; i--) {
      const r = this.noteRect(texts[i].id);
      if (r && texts[i].text.trim() && inside(r, x, y, 3)) return { kind: 'text', id: texts[i].id };
    }
    for (let li = this.geoms.length - 1; li >= 0; li--) {
      const g = this.geoms[li];
      if (g.legendRect && inside(g.legendRect, x, y)) return { kind: 'legend', layer: li };
      if (g.barRect && inside(g.barRect, x, y, 3)) return { kind: 'colorbar', layer: li };
      const bar = g.timeBars?.find((b) => inside(b.rect, x, y, 3));
      if (bar) return { kind: 'timebar', layer: li, seriesId: bar.seriesId };
      if (g.view3d) {
        const hit = this.hit3d(g, li, x, y);
        if (hit) return hit;
        continue;
      }
      if (inside(g.box, x, y)) {
        let best: string | null = null, bestD = 7;
        for (const [id, pts] of g.seriesPx) {
          const d = distance(pts, x, y);
          if (d < bestD) { bestD = d; best = id; }
        }
        // longe das linhas, vale a barra sob o mouse (a desenhada por último fica por cima)
        if (!best) for (const [id, rects] of g.seriesBars ?? []) if (rects.some((r) => inside(r, x, y))) best = id;
        if (best) return { kind: 'series', layer: li, seriesId: best };
      }
      if (g.x2 && inside(g.x2.rect, x, y) && y < g.box.y + 3) return { kind: 'axis', layer: li, axis: 'x2' };
      if (g.y2 && inside(g.y2.rect, x, y) && x > g.box.x + g.box.w - 3) return { kind: 'axis', layer: li, axis: 'y2' };
      if (inside(g.xAxisRect, x, y) && y > g.box.y + g.box.h - 3) return { kind: 'axis', layer: li, axis: 'x' };
      if (inside(g.yAxisRect, x, y) && x < g.box.x + 3) return { kind: 'axis', layer: li, axis: 'y' };
      if (inside(g.box, x, y)) return { kind: 'plot', layer: li };
    }
    return { kind: 'none' };
  }

  /** O que há em (x, y) numa camada 3D: uma curva, um eixo (aresta ou números) ou a caixa. */
  private hit3d(g: LayerGeom, li: number, x: number, y: number): GraphHit | null {
    if (!inside(g.box, x, y)) return null;
    let best: string | null = null, bestD = 7;
    for (const [id, pts] of g.seriesPx) {
      const d = distance(pts, x, y);
      if (d < bestD) { bestD = d; best = id; }
    }
    if (best) return { kind: 'series', layer: li, seriesId: best };
    const axis = g.view3d!.axes.find((a) => a.rects.some((r) => inside(r, x, y, 3)) || distance(Float64Array.from(a.edge), x, y) < 6);
    if (axis) return { kind: 'axis', layer: li, axis: axis.axis };
    return { kind: 'plot', layer: li };
  }

  /** Vista da camada 3D que está sendo girada, depois de o mouse chegar a (x, y). */
  private turned(d: { x0: number; y0: number; ox?: number; oy?: number }, x: number, y: number) {
    return dragView(d.ox!, d.oy!, (x - d.x0) * this.scale, (y - d.y0) * this.scale);
  }

  /** Canto de uma legenda sob o mouse (puxá-lo muda o tamanho dela). */
  private legendHandle(x: number, y: number): { layer: number; corner: Corner } | null {
    for (let li = this.geoms.length - 1; li >= 0; li--) {
      const r = this.geoms[li].legendRect;
      if (!r) continue;
      const m = Math.min(6, r.w / 4, r.h / 4);
      const left = Math.abs(x - r.x) <= m, right = Math.abs(x - r.x - r.w) <= m;
      const top = Math.abs(y - r.y) <= m, bottom = Math.abs(y - r.y - r.h) <= m;
      if ((left || right) && (top || bottom)) return { layer: li, corner: `${top ? 'n' : 's'}${left ? 'w' : 'e'}` as Corner };
    }
    return null;
  }

  /** Borda (mover) ou canto de baixo à direita (redimensionar) de um gráfico inserido sob o mouse. */
  private insetHandle(x: number, y: number): { layer: number; kind: 'inset-move' | 'inset-size' } | null {
    const n = this.graph?.layers.length ?? 0;
    for (let li = this.geoms.length - 1; li >= n; li--) {
      const b = this.geoms[li].box;
      if (!inside(b, x, y, 3)) continue;
      const r = b.x + b.w, bt = b.y + b.h, m = 5;
      if (Math.abs(x - r) <= 9 && Math.abs(y - bt) <= 9) return { layer: li, kind: 'inset-size' };
      if (x - b.x <= m || r - x <= m || y - b.y <= m || bt - y <= m) return { layer: li, kind: 'inset-move' };
    }
    return null;
  }

  private onDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    const [x, y] = this.local(e);
    this.press = [x, y];
    const corner = this.legendHandle(x, y);
    const layer = corner && this.graph ? allLayers(this.graph)[corner.layer] : undefined;
    if (corner && layer) {
      const rect = this.geoms[corner.layer].legendRect!;
      const saved = { ...layer.legend };
      this.drag = { kind: 'legend-size', layer: corner.layer, x0: x, y0: y, corner: corner.corner, rect, saved, size0: textFont(this.graph!, 'legend', saved.font).size };
      e.preventDefault();
      return;
    }
    const handle = this.insetHandle(x, y);
    if (handle) {
      const b = this.geoms[handle.layer].box;
      this.drag = { kind: handle.kind, layer: handle.layer, x0: x, y0: y, ox: b.x, oy: b.y };
      e.preventDefault();
      return;
    }
    const hit = this.hitTest(x, y);
    if (hit.kind === 'text') {
      const r = this.noteRect(hit.id)!;
      this.drag = { kind: 'text', layer: -1, id: hit.id, x0: x, y0: y, ox: r.x, oy: r.y };
      e.preventDefault();
    } else if (hit.kind === 'legend') {
      const r = this.geoms[hit.layer].legendRect!;
      this.drag = { kind: 'legend', layer: hit.layer, x0: x, y0: y, ox: r.x, oy: r.y };
      e.preventDefault();
    } else if ((hit.kind === 'plot' || hit.kind === 'series') && this.geoms[hit.layer].view3d) {
      const v = this.geoms[hit.layer].view3d!;
      this.drag = { kind: 'rotate', layer: hit.layer, x0: x, y0: y, ox: v.azimuth, oy: v.elevation };
      e.preventDefault();
    } else if (this.masking && (hit.kind === 'plot' || hit.kind === 'series')) {
      this.drag = { kind: 'mask', layer: hit.layer, x0: x, y0: y, shift: e.shiftKey };
      e.preventDefault();
    } else if (hit.kind === 'plot' || hit.kind === 'series') {
      this.drag = { kind: 'zoom', layer: hit.layer, x0: x, y0: y };
      e.preventDefault();
    }
  }

  /** Retângulo do inserido (px da página) depois de arrastar até (x, y), dentro da página. */
  private insetBox(d: { kind: string; x0: number; y0: number }, b: Rect, x: number, y: number): Rect {
    const g = this.graph!;
    const dx = x - d.x0, dy = y - d.y0;
    if (d.kind === 'inset-move') {
      return { x: Math.max(0, Math.min(g.width - b.w, b.x + dx)), y: Math.max(0, Math.min(g.height - b.h, b.y + dy)), w: b.w, h: b.h };
    }
    return { x: b.x, y: b.y, w: Math.max(40, Math.min(g.width - b.x, b.w + dx)), h: Math.max(30, Math.min(g.height - b.y, b.h + dy)) };
  }

  private onMove(e: MouseEvent): void {
    if (!this.graph) return;
    const [x, y] = this.local(e);
    if (this.drag?.kind === 'rotate') {
      const view = allLayers(this.graph)[this.drag.layer]?.view3d;
      if (!view) return;
      const v = this.turned(this.drag, x, y);
      // gira ao vivo; o modelo só muda de vez (com desfazer) ao soltar
      Object.assign(view, v);
      this.draw();
      this.canvas.style.cursor = 'grabbing';
      this.host.status(viewText(v));
    } else if (this.drag?.kind === 'legend-size') {
      // a fonte muda ao vivo; o modelo só muda de vez (com desfazer) ao soltar
      const d = this.drag, legend = allLayers(this.graph)[d.layer]?.legend;
      if (!legend) return;
      const n = legendResize(d.rect!, d.corner!, x - d.x0, y - d.y0, d.size0!);
      const b = this.geoms[d.layer].box;
      Object.assign(legend, { x: (n.x - b.x) / b.w, y: (n.y - b.y) / b.h, font: { ...d.saved!.font, size: n.size } });
      this.draw();
      this.canvas.style.cursor = cornerCursor(d.corner!);
      this.host.status(_t('Fonte da legenda: {0} px', localNumber(String(n.size))));
    } else if (this.drag?.kind === 'text') {
      const r = this.noteRect(this.drag.id!);
      this.canvas.style.cursor = 'move';
      if (r) {
        Object.assign(this.band.style, {
          left: `${(this.drag.ox! + x - this.drag.x0) * this.scale}px`, top: `${(this.drag.oy! + y - this.drag.y0) * this.scale}px`,
          width: `${r.w * this.scale}px`, height: `${r.h * this.scale}px`,
        });
        this.band.hidden = false;
      }
    } else if (this.drag?.kind === 'zoom' || this.drag?.kind === 'mask') {
      this.band.classList.toggle('mask', this.drag.kind === 'mask');
      const b = this.geoms[this.drag.layer].box;
      const cx = Math.max(b.x, Math.min(b.x + b.w, x)), cy = Math.max(b.y, Math.min(b.y + b.h, y));
      const x0 = Math.min(this.drag.x0, cx), y0 = Math.min(this.drag.y0, cy);
      Object.assign(this.band.style, {
        left: `${x0 * this.scale}px`, top: `${y0 * this.scale}px`,
        width: `${Math.abs(cx - this.drag.x0) * this.scale}px`, height: `${Math.abs(cy - this.drag.y0) * this.scale}px`,
      });
      this.band.hidden = false;
    } else if (this.drag?.kind === 'inset-move' || this.drag?.kind === 'inset-size') {
      const b = this.geoms[this.drag.layer].box;
      const nb = this.insetBox(this.drag, b, x, y);
      this.canvas.style.cursor = this.drag.kind === 'inset-move' ? 'move' : 'nwse-resize';
      Object.assign(this.band.style, { left: `${nb.x * this.scale}px`, top: `${nb.y * this.scale}px`, width: `${nb.w * this.scale}px`, height: `${nb.h * this.scale}px` });
      this.band.hidden = false;
    } else if (this.drag?.kind === 'legend') {
      this.canvas.style.cursor = 'move';
      const lr = this.geoms[this.drag.layer].legendRect;
      if (lr) {
        Object.assign(this.band.style, {
          left: `${(this.drag.ox! + x - this.drag.x0) * this.scale}px`, top: `${(this.drag.oy! + y - this.drag.y0) * this.scale}px`,
          width: `${lr.w * this.scale}px`, height: `${lr.h * this.scale}px`,
        });
        this.band.hidden = false;
      }
    } else if (e.target === this.canvas) {
      const gi = this.geoms.findIndex((gg) => inside(gg.box, x, y));
      const g = this.geoms[gi];
      if (this.reader) this.host.status(g ? this.showReader(x, y) : (this.hideReader(), ''));
      else if (g?.view3d) this.host.status(this.point3d(gi, x, y) || _t('Arraste para girar   {0}', viewText(g.view3d)));
      else if (g) {
        const [dx, dy] = g.fromPx(x, y);
        const z = g.zAt?.(x, y);
        const extra = (z !== undefined && Number.isFinite(z) ? `   z = ${fmt(z)}` : '') + (g.x2 ? `   x₂ = ${fmt(g.x2.fromPx(x))}` : '') + (g.y2 ? `   y₂ = ${fmt(g.y2.fromPy(y))}` : '');
        this.host.status(`x = ${fmt(dx)}   y = ${fmt(dy)}${extra}${this.timeAt(g, x, y)}`);
      } else this.host.status('');
      const corner = this.legendHandle(x, y);
      if (corner) { this.canvas.style.cursor = cornerCursor(corner.corner); return; }
      const hit = this.hitTest(x, y);
      const handle = this.insetHandle(x, y);
      if (handle) { this.canvas.style.cursor = handle.kind === 'inset-move' ? 'move' : 'nwse-resize'; return; }
      if (this.masking && (hit.kind === 'plot' || hit.kind === 'series') && !this.geoms[hit.layer].view3d) { this.canvas.style.cursor = 'crosshair'; return; }
      // sobre o título, os números ou a linha de um eixo, o clique seleciona
      if ((hit.kind === 'plot' || hit.kind === 'none') && axisPartAt(this.geoms, x, y)) { this.canvas.style.cursor = 'pointer'; return; }
      this.canvas.style.cursor = hit.kind === 'legend' || hit.kind === 'text' ? 'move' : hit.kind === 'axis' || hit.kind === 'series' || hit.kind === 'colorbar' || hit.kind === 'timebar' ? 'pointer' : hit.kind === 'plot' ? (this.geoms[hit.layer].view3d ? 'grab' : 'crosshair') : 'default';
    }
  }

  private onUp(e: MouseEvent): void {
    const press = this.press;
    this.press = null;
    if (press && !this.masking) {
      const [ux, uy] = this.local(e);
      if (Math.abs(ux - press[0]) <= 2 && Math.abs(uy - press[1]) <= 2) this.host.select(this.selectionAt(press[0], press[1]));
    }
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.band.hidden = true;
    this.band.classList.remove('mask');
    this.canvas.style.cursor = '';
    const [x, y] = this.local(e);
    if (d.kind === 'text') {
      const g = this.graph, t = g?.texts?.find((n) => n.id === d.id);
      if (!g || !t || (Math.abs(x - d.x0) < 2 && Math.abs(y - d.y0) < 2)) return;
      // a âncora anda o mesmo que o mouse, mantida dentro da página
      this.host.moveText(t.id, Math.max(0, Math.min(1, t.x + (x - d.x0) / g.width)), Math.max(0, Math.min(1, t.y + (y - d.y0) / g.height)));
      return;
    }
    if (d.kind === 'legend-size') {
      const legend = this.graph && allLayers(this.graph)[d.layer]?.legend;
      if (!legend) return;
      const now = { x: legend.x, y: legend.y, size: legend.font?.size };
      // volta ao que era e entrega a mudança ao app, que a grava com desfazer
      for (const k of Object.keys(legend) as (keyof Legend)[]) delete legend[k];
      Object.assign(legend, d.saved);
      if (now.size !== undefined && now.x !== null && now.y !== null && now.size !== d.size0) this.host.resizeLegend(d.layer, now.x, now.y, now.size);
      else this.draw();
      return;
    }
    const geo = this.geoms[d.layer];
    if (!geo) return;
    if (d.kind === 'rotate') {
      const view = this.graph && allLayers(this.graph)[d.layer]?.view3d;
      if (!view) return;
      const v = this.turned(d, x, y);
      Object.assign(view, { azimuth: d.ox, elevation: d.oy });
      if (Math.abs(x - d.x0) > 2 || Math.abs(y - d.y0) > 2) this.host.rotate(d.layer, v.azimuth, v.elevation);
      else this.draw();
      return;
    }
    if (d.kind === 'inset-move' || d.kind === 'inset-size') {
      if (Math.abs(x - d.x0) < 2 && Math.abs(y - d.y0) < 2) return;
      const nb = this.insetBox(d, geo.box, x, y);
      const g = this.graph!;
      this.host.moveInset(d.layer, { x: nb.x / g.width, y: nb.y / g.height, w: nb.w / g.width, h: nb.h / g.height });
      return;
    }
    if (d.kind === 'mask') {
      const b = geo.box;
      if (Math.abs(x - d.x0) < 4 && Math.abs(y - d.y0) < 4) {
        const near: { seriesId: string; index: number; d: number }[] = [];
        for (const [seriesId, pts] of geo.seriesPx) {
          for (let i = 0; 2 * i + 1 < pts.length; i++) {
            const dist = Math.hypot(pts[2 * i] - d.x0, pts[2 * i + 1] - d.y0);
            if (dist <= 8) near.push({ seriesId, index: i, d: dist });
          }
        }
        this.host.maskPoint(d.layer, near.sort((p, q) => p.d - q.d));
        return;
      }
      const cx = Math.max(b.x, Math.min(b.x + b.w, x)), cy = Math.max(b.y, Math.min(b.y + b.h, y));
      const rect = { x: Math.min(d.x0, cx), y: Math.min(d.y0, cy), w: Math.abs(cx - d.x0), h: Math.abs(cy - d.y0) };
      const hits = new Map<string, number[]>();
      for (const [seriesId, pts] of geo.seriesPx) {
        const found: number[] = [];
        for (let i = 0; 2 * i + 1 < pts.length; i++) if (inside(rect, pts[2 * i], pts[2 * i + 1])) found.push(i);
        hits.set(seriesId, found);
      }
      this.host.maskRect(d.layer, hits, !!d.shift || e.shiftKey);
    } else if (d.kind === 'zoom') {
      if (Math.abs(x - d.x0) < 6 || Math.abs(y - d.y0) < 6) return;
      const b = geo.box;
      const cx = Math.max(b.x, Math.min(b.x + b.w, x)), cy = Math.max(b.y, Math.min(b.y + b.h, y));
      const [ax, ay] = geo.fromPx(d.x0, d.y0), [bx, by] = geo.fromPx(cx, cy);
      const span = (a: number, b: number): [number, number] => [Math.min(a, b), Math.max(a, b)];
      const y2 = geo.y2 ? span(geo.y2.fromPy(d.y0), geo.y2.fromPy(cy)) : undefined;
      const x2 = geo.x2 && !geo.x2.linked ? span(geo.x2.fromPx(d.x0), geo.x2.fromPx(cx)) : undefined;
      this.host.zoom(d.layer, span(ax, bx), span(ay, by), y2, x2);
    } else if (Math.abs(x - d.x0) > 2 || Math.abs(y - d.y0) > 2) {
      const b = geo.box;
      this.host.moveLegend(d.layer, (d.ox! + x - d.x0 - b.x) / b.w, (d.oy! + y - d.y0 - b.y) / b.h);
    }
  }
}

function distance(pts: Float64Array, x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const ax = pts[i], ay = pts[i + 1];
    if (!Number.isFinite(ax)) continue;
    best = Math.min(best, Math.hypot(ax - x, ay - y));
    if (i + 3 < pts.length) {
      const bx = pts[i + 2], by = pts[i + 3];
      if (!Number.isFinite(bx)) continue;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      if (L > 0) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
        best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
      }
    }
  }
  return best;
}

const cornerCursor = (c: Corner) => (c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize');

const viewText = (v: { azimuth: number; elevation: number }) => _t('azimute {0}°, elevação {1}°', Math.round(v.azimuth), Math.round(v.elevation));

const fmt = (v: number) => localNumber(Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(4) : Number(v.toPrecision(6)).toString());
