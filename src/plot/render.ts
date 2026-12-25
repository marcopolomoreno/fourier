/**
 * Desenha um gráfico (modelo de `model.ts`) num Painter e devolve a geometria de cada camada,
 * usada pela tela para converter cliques em coordenadas e saber o que foi clicado.
 */
import { buildGrid, colorRange, colorTable, gridExtent, sampleIndices, valueAt, type MapGrid, type RGB } from '../core/colormap';
import { compile } from '../core/expr';
import { hideRows } from '../core/mask';
import { cellOf, fontSizes, textFont, type Band, type ColorMap, lighten, panelLabel, panelSpec, usesX2, usesY2, xOwner, type Axis, type Graph, type Layer, type PanelLabels, type PanelSpec, type Series, type TextNote, type TopAxis } from './model';
import { dashFor, type Font, type Painter, type Stroke } from './painter';
import { drawRich, drawSymbol, richWidth } from './draw';
import { draw3d, type View3dGeom } from './render3d';
import { autoRange, mapper, niceStep, tickLabel, ticksFor } from './scale';
import { drawTimeLine, drawTrajectoryMarks, equalScale, hex, seriesScale, timeColor, timesOf, timeScale } from './trajectory';
import { _t } from '../core/i18n';

export interface SeriesData {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  xErr?: ArrayLike<number> | null;
  yErr?: ArrayLike<number> | null;
  /** Tempo das trajetórias; ausente = número da linha. */
  t?: ArrayLike<number> | null;
  /** Terceira coordenada (vistas 3D). */
  z?: ArrayLike<number> | null;
  /** Pontos mascarados na planilha: saem em cinza. */
  masked?: ArrayLike<boolean> | null;
}

/** Colunas de um mapa de cor. */
/** Colunas de um mapa de cor, ou a grade já montada (mapa de uma planilha-matriz). */
export interface MapData { x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number>; grid?: MapGrid }

export interface Resolver {
  (s: Series): SeriesData | null;
  /** Dados dos mapas de cor. */
  map?(m: ColorMap): MapData | null;
}

export interface Rect { x: number; y: number; w: number; h: number }

/** Parte clicável de um eixo: a linha com os ticks, os números ou o título. */
export interface AxisPart { kind: 'axis' | 'ticks' | 'title'; axis: 'x' | 'y' | 'x2' | 'y2'; rect: Rect }

export interface LayerGeom {
  /** Partes dos eixos 2D, para selecionar com um clique. */
  parts?: AxisPart[];
  layerId: string;
  box: Rect;
  xRange: [number, number];
  yRange: [number, number];
  toPx: (x: number, y: number) => [number, number];
  fromPx: (px: number, py: number) => [number, number];
  /** Regiões clicáveis. */
  xAxisRect: Rect;
  yAxisRect: Rect;
  legendRect: Rect | null;
  /** Pontos de cada curva em pixels (para achar a curva clicada). */
  seriesPx: Map<string, Float64Array>;
  /** Retângulos das curvas em barras, para o clique em qualquer ponto de uma barra. */
  seriesBars?: Map<string, Rect[]>;
  /** Eixo Y da direita, se a camada tem duplo eixo. */
  y2?: { range: [number, number]; fromPy: (py: number) => number; rect: Rect };
  /** Eixo X do topo; `linked` = calculado a partir do X de baixo (zoom não o altera). */
  x2?: { range: [number, number]; linked: boolean; fromPx: (px: number) => number; rect: Rect };
  /** Mapa de cor: valor no ponto (px da página; NaN fora dele) e a região clicável da barra de cores. */
  zAt?: (px: number, py: number) => number;
  barRect?: Rect;
  /** Barras de cores das trajetórias e o tempo de cada ponto delas (mesmos índices de `seriesPx`). */
  timeBars?: { seriesId: string; rect: Rect }[];
  seriesT?: Map<string, ArrayLike<number>>;
  /** Camada 3D: a vista e onde ficam os eixos (`toPx`/`fromPx` não valem nela). */
  view3d?: View3dGeom;
}

const TICK = 8, MINOR = 4;
const BLACK = '#000';

/** Resolvedor que já aplica o deslocamento vertical de cada curva (extensão dos eixos, faixas, tudo). */
function withOffsets(resolve: Resolver): Resolver {
  const out: Resolver = (s) => {
    const d = resolve(s);
    const off = s.yOffset;
    if (!d || !off || !Number.isFinite(off)) return d;
    return { ...d, y: Array.from(d.y, (v) => v + off) };
  };
  out.map = resolve.map;
  return out;
}

/** Gráfico que esconde os pontos mascarados: eles viram vazios (saem também da extensão dos eixos). */
function withoutMasked(resolve: Resolver): Resolver {
  const out: Resolver = (s) => {
    const d = resolve(s);
    if (!d?.masked) return d;
    return { ...d, y: hideRows(d.y, d.masked), masked: null };
  };
  out.map = resolve.map;
  return out;
}

/** Cor dos pontos mascarados. */
export const MASKED_COLOR = '#b4b4b4';
const MASKED_FILL = '#ececec';

// ---------------------------------------------------------------- mapa de cor

/** Grades já montadas, por objeto de dados (montar de novo a cada medida de eixo custaria caro). */
const grids = new WeakMap<MapData, MapGrid | null>();

/** Grade do mapa da camada; null se não há mapa ou os dados não formam uma grade. */
export function mapGrid(layer: Layer, resolve: Resolver): MapGrid | null {
  const d = layer.map && resolve.map?.(layer.map);
  if (!d) return null;
  let g = grids.get(d);
  if (g === undefined) {
    try { g = d.grid ?? buildGrid(d.x, d.y, d.z); } catch { g = null; }
    grids.set(d, g);
  }
  return g;
}

/** Faixa e cores do mapa. */
function mapColors(m: ColorMap, grid: MapGrid): { lo: number; hi: number; log: boolean; table: RGB[] } {
  const log = m.scale === 'log';
  const [lo, hi] = colorRange(grid.z, m.min, m.max, log);
  return { lo, hi, log, table: colorTable(m.palette, m.levels, m.reverse) };
}

const MAX_IMAGE = 2400;

/** Pinta o mapa dentro da moldura: uma cor por pixel de imagem, os eixos continuam vetoriais. */
function drawMap(p: Painter, m: ColorMap, grid: MapGrid, box: Rect, fromPx: (px: number, py: number) => [number, number]): void {
  const res = p.resolution ?? 3;
  const size = (v: number) => Math.min(MAX_IMAGE, Math.max(1, Math.round(v * res)));
  const w = size(box.w), h = size(box.h);
  const px = Array.from({ length: w }, (_, i) => fromPx(box.x + ((i + 0.5) * box.w) / w, 0)[0]);
  const py = Array.from({ length: h }, (_, j) => fromPx(0, box.y + ((j + 0.5) * box.h) / h)[1]);
  const c = mapColors(m, grid);
  const pixels = sampleIndices(grid, px, py, { lo: c.lo, hi: c.hi, log: c.log, n: c.table.length, smooth: m.smooth });
  p.image(box.x, box.y, box.w, box.h, { width: w, height: h, pixels, palette: [...c.table, [255, 255, 255]] });
}

const barWidthPx = (g: Graph) => Math.max(10, fontSizes(g).ticks * 0.9);
const BAR_TICK = 4;

/** Ticks da barra de cores (para uma barra com `length` px). */
function barTicks(g: Graph, lo: number, hi: number, log: boolean, length: number) {
  const ax: Axis = { title: '', min: lo, max: hi, scale: log ? 'log' : 'linear', step: null, minor: 0, ticks: 'out', grid: false };
  const t = ticksFor(ax, lo, hi, length * 1.6);
  return { values: t.major, labels: labelsOf(g, t, log) };
}

/** O que uma barra de cores mostra: a do mapa da camada, ou a do tempo de uma trajetória. */
interface Bar { lo: number; hi: number; log: boolean; table: RGB[]; title: string; seriesId?: string }

function layerBars(layer: Layer, resolve: Resolver): Bar[] {
  const out: Bar[] = [];
  const m = layer.map, grid = m?.bar.show ? mapGrid(layer, resolve) : null;
  if (m && grid) out.push({ ...mapColors(m, grid), title: m.bar.title });
  for (const s of layer.series) {
    const c = s.trajectory?.color;
    const d = s.visible && c?.bar ? resolve(s) : null;
    if (c && d) out.push({ ...timeScale(c, timesOf(d)), log: false, title: c.title, seriesId: s.id });
  }
  return out;
}

/** Largura que as barras de cores (com números e títulos) ocupam à direita dos eixos. */
function barSpace(g: Graph, p: Painter, layer: Layer, resolve: Resolver, height: number): number {
  const fs = fontSizes(g);
  const font = textFont(g, 'ticks');
  const gap = fs.ticks * 0.45;
  let w = 0;
  for (const c of layerBars(layer, resolve)) {
    const labelW = Math.max(0, ...barTicks(g, c.lo, c.hi, c.log, height).labels.map((s) => richWidth(p, s, font)));
    w += gap * 2 + barWidthPx(g) + BAR_TICK + gap + labelW + (c.title ? fs.title * 1.25 + gap : 0);
  }
  return w;
}

/** Barra de cores vertical, com o canto de cima à esquerda em (x, box.y) e a altura dos eixos. */
function drawColorBar(p: Painter, g: Graph, c: Bar, box: Rect, x: number): Rect {
  const fs = fontSizes(g);
  const font = textFont(g, 'ticks');
  const w = barWidthPx(g), n = c.table.length, gap = fs.ticks * 0.45;
  const step = box.h / n;
  // retângulos (e não imagem) para a barra sair vetorial; a sobra esconde frestas entre eles
  c.table.forEach((col, k) => {
    const y = box.y + box.h - (k + 1) * step;
    p.rect(x, y, w, step + (k > 0 ? 0.6 : 0), hex(col), null);
  });
  p.rect(x, box.y, w, box.h, null, { color: BLACK, width: g.axisWidth, cap: 'square' });
  const at = mapper(c.lo, c.hi, box.y + box.h, box.y, c.log);
  const t = barTicks(g, c.lo, c.hi, c.log, box.h);
  let labelW = 0;
  const segs: number[] = [];
  t.values.forEach((v, i) => {
    const y = at.to(v);
    if (y < box.y - 0.5 || y > box.y + box.h + 0.5) return;
    segs.push(x + w, y, x + w + BAR_TICK, y, NaN, NaN);
    labelW = Math.max(labelW, drawRich(p, t.labels[i], x + w + BAR_TICK + gap, y, font, BLACK, 'left', 'middle'));
  });
  p.polyline(segs, { color: BLACK, width: g.axisWidth });
  let end = x + w + BAR_TICK + gap + labelW;
  if (c.title) {
    const titleFont = textFont(g, 'title');
    const tx = end + gap + fs.title;
    drawRich(p, c.title, tx, box.y + box.h / 2, titleFont, BLACK, 'center', 'baseline', -Math.PI / 2);
    end = tx + fs.title * 0.25;
  }
  return { x, y: box.y, w: end - x, h: box.h };
}

export function renderGraph(g: Graph, painter: Painter, rawResolve: Resolver): LayerGeom[] {
  const resolve = withOffsets(g.hideMasked ? withoutMasked(rawResolve) : rawResolve);
  painter.rect(0, 0, g.width, g.height, '#fff', null);
  const spec = panelSpec(g);
  const main = spec ? renderGrid(g, painter, resolve, spec) : g.layers.map((layer, li) => renderLayer(g, layer, painter, resolve, { label: panelLabel(g, li) }));
  const geoms = [...main, ...renderInsets(g, painter, resolve, main)];
  drawNotes(g, painter);
  return geoms;
}

// ---------------------------------------------------------------- textos livres

const NOTE_PAD = 4, NOTE_LINE = 1.3;

/** Retângulo (px da página) e linhas de um texto livre; usado para desenhar e para achar o clique. */
export function noteLayout(p: Painter, g: Graph, t: TextNote): { rect: Rect; lines: string[]; font: Font } {
  const font: Font = { family: t.family ?? g.fontFamily, size: t.size ?? g.fontSize, bold: t.bold, italic: t.italic };
  const lines = t.text.split('\n');
  const w = Math.max(...lines.map((s) => richWidth(p, s, font)), font.size * 0.5);
  const h = lines.length * font.size * NOTE_LINE;
  const x0 = t.x * g.width - (t.align === 'center' ? w / 2 : t.align === 'right' ? w : 0);
  const pad = t.frame ? NOTE_PAD : 0;
  return { rect: { x: x0 - pad, y: t.y * g.height - pad, w: w + 2 * pad, h: h + 2 * pad }, lines, font };
}

function drawNotes(g: Graph, p: Painter): void {
  for (const t of g.texts ?? []) {
    if (!t.text.trim()) continue;
    const { rect, lines, font } = noteLayout(p, g, t);
    if (t.frame) p.rect(rect.x, rect.y, rect.w, rect.h, '#fff', { color: '#000', width: 0.8 });
    const pad = t.frame ? NOTE_PAD : 0;
    const ax = t.align === 'center' ? rect.x + rect.w / 2 : t.align === 'right' ? rect.x + rect.w - pad : rect.x + pad;
    lines.forEach((s, i) => drawRich(p, s, ax, rect.y + pad + i * font.size * NOTE_LINE, font, t.color, t.align, 'top'));
  }
}

/** Gráficos inseridos: retângulo da região no painel, fundo branco e fonte menor. */
function renderInsets(g: Graph, p: Painter, resolve: Resolver, main: LayerGeom[]): LayerGeom[] {
  const insets = (g.insets ?? []).filter((l) => l.box);
  // retângulo tracejado no painel de origem, onde o inserido amplia (antes dele, que pode cobri-lo)
  for (const l of insets) {
    const parent = main[l.inset?.parent ?? 0];
    if (!l.inset?.region || !parent) continue;
    const xr = axisRange(l, resolve, 'x'), yr = axisRange(l, resolve, 'y');
    const [xa, ya] = parent.toPx(xr[0], yr[0]), [xb, yb] = parent.toPx(xr[1], yr[1]);
    if (![xa, ya, xb, yb].every(Number.isFinite)) continue;
    const bx = parent.box;
    p.clip(bx.x - 0.5, bx.y - 0.5, bx.w + 1, bx.h + 1);
    p.rect(Math.min(xa, xb), Math.min(ya, yb), Math.abs(xb - xa), Math.abs(yb - ya), null, { color: '#555', width: 0.8, dash: [4, 3] });
    p.unclip();
  }
  const fs = fontSizes(g);
  return insets.map((l) => {
    const k = l.inset?.fontScale ?? 0.75;
    const gi: Graph = { ...g, fontSize: g.fontSize * k, tickSize: fs.ticks * k, titleSize: fs.title * k, legendSize: fs.legend * k, axisWidth: Math.max(0.75, g.axisWidth * Math.max(k, 0.8)) };
    const b = l.box!;
    p.rect(b.x * g.width, b.y * g.height, b.w * g.width, b.h * g.height, '#fff', null);
    return renderLayer(gi, l, p, resolve, {});
  });
}

// ---------------------------------------------------------------- faixas

/** Ponto (em pixels) onde ancorar o rótulo: o último (ou primeiro) ponto visível da curva em x. */
export function labelAnchor(px: ArrayLike<number>, box: Rect, pos: 'end' | 'start'): [number, number] | null {
  let best: [number, number] | null = null;
  for (let i = 0; i + 1 < px.length; i += 2) {
    const x = px[i], y = px[i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) continue;
    if (!best || (pos === 'end' ? x >= best[0] : x <= best[0])) best = [x, y];
  }
  return best;
}

/** Uma borda de faixa: pontos em coordenadas de dados, em ordem crescente de x. */
interface Edge { x: number[]; y: number[] }
export interface BandEdges { a: Edge; b: Edge; sa: Series; sb: Series }

function sortedEdge(x: ArrayLike<number>, y: (i: number) => number, n: number): Edge {
  const idx: number[] = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(x[i]) && Number.isFinite(y(i))) idx.push(i);
  idx.sort((i, j) => x[i] - x[j]);
  return { x: idx.map((i) => x[i]), y: idx.map((i) => y(i)) };
}

/**
 * As duas bordas de uma faixa, ou null se ela não se aplica (curva ausente ou oculta, sem coluna
 * de erro, valor fixo inválido). Em `between` as curvas não precisam ter os mesmos x.
 */
export function bandEdges(layer: Layer, band: Band, resolve: Resolver): BandEdges | null {
  if (!band.visible) return null;
  const sa = layer.series.find((s) => s.id === band.a);
  if (!sa) return null;
  const da = resolve(sa);
  if (!da) return null;
  const na = Math.min(da.x.length, da.y.length);
  if (band.kind === 'between') {
    const sb = layer.series.find((s) => s.id === band.b);
    const db = sb && resolve(sb);
    if (!sb || !db) return null;
    return { a: sortedEdge(da.x, (i) => da.y[i], na), b: sortedEdge(db.x, (i) => db.y[i], Math.min(db.x.length, db.y.length)), sa, sb };
  }
  let half: (i: number) => number;
  if (band.kind === 'fixed') {
    const dl = Math.abs(band.delta ?? 0);
    if (!(dl > 0)) return null;
    half = () => dl;
  } else {
    const e = da.yErr;
    if (!e) return null;
    half = (i) => (Number.isFinite(e[i]) ? Math.abs(e[i]) : NaN);
  }
  return {
    a: sortedEdge(da.x, (i) => da.y[i] + half(i), na),
    b: sortedEdge(da.x, (i) => da.y[i] - half(i), na),
    sa, sb: sa,
  };
}

function dataExtent(series: Series[], resolve: Resolver, axis: 'x' | 'y', log: boolean): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const s of series) {
    if (!s.visible) continue;
    const d = resolve(s);
    if (!d) continue;
    const v = axis === 'x' ? d.x : d.y;
    const other = axis === 'x' ? d.y : d.x;
    const e = s.errorBars ? (axis === 'x' ? d.xErr : d.yErr) : null;
    const half = s.kind === 'bar' && axis === 'x' ? barWidth(d.x) / 2 : 0;
    if (s.kind === 'bar' && axis === 'y' && !log) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    for (let i = 0; i < v.length; i++) {
      const a = v[i];
      if (!Number.isFinite(a) || !Number.isFinite(other[i])) continue;
      const err = e && Number.isFinite(e[i]) ? Math.abs(e[i]) : half;
      const a0 = a - err, a1 = a + err;
      if (log) {
        if (a1 > 0) { lo = Math.min(lo, a0 > 0 ? a0 : a); hi = Math.max(hi, a1); }
      } else { lo = Math.min(lo, a0); hi = Math.max(hi, a1); }
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

export type AxisWhich = 'x' | 'y' | 'x2' | 'y2';

/** Eixo `which` da camada (os extras podem não existir). */
export const axisOf = (layer: Layer, which: AxisWhich): Axis | null | undefined =>
  which === 'x' ? layer.xAxis : which === 'y' ? layer.yAxis : which === 'x2' ? layer.x2 : layer.y2;

/**
 * Folga na faixa automática: meio passo no lado em que os dados encostam na moldura. Nos eixos Y
 * vale para qualquer curva (a linha de base de um espectro sumiria sob o quadro); nos X, só para
 * símbolos e pontas de trajetória (uma linha pode ir de borda a borda). Barras ficam apoiadas no zero.
 */
function breathe(range: [number, number], [lo, hi]: [number, number], series: Series[], dim: 'x' | 'y'): void {
  const shown = series.filter((s) => s.visible);
  const symbols = shown.some((s) => s.kind === 'scatter' || s.kind === 'linesymbol' || s.trajectory?.ends);
  if (!(hi > lo) || (dim === 'x' && !symbols)) return;
  const bars = dim === 'y' && shown.some((s) => s.kind === 'bar');
  const half = niceStep(range[1] - range[0], 5) / 2;
  const tol = (range[1] - range[0]) * (dim === 'y' ? 0.02 : 0.01);
  if (lo - range[0] < tol && !(bars && lo === 0)) range[0] -= half;
  if (range[1] - hi < tol && !(bars && hi === 0)) range[1] += half;
}

/** Faixa do eixo: a fixada pelo usuário ou a automática (com folga onde os dados encostam). */
export function axisRange(layer: Layer, resolve: Resolver, which: AxisWhich): [number, number] {
  const ax = axisOf(layer, which) ?? layer.xAxis;
  const dim = which[0] as 'x' | 'y';
  const mine = layer.series.filter((s) => (which === 'x' ? !usesX2(layer, s) : which === 'y' ? !usesY2(layer, s) : which === 'x2' ? usesX2(layer, s) : usesY2(layer, s)));
  const log = ax.scale === 'log';
  let range: [number, number];
  const grid = which === 'x' || which === 'y' ? mapGrid(layer, resolve) : null;
  if (ax.min !== null && ax.max !== null && ax.max !== ax.min && (!log || (ax.min > 0 && ax.max > 0))) {
    range = [ax.min, ax.max];
  } else if (grid) {
    // mapa: os eixos vão exatamente de ponta a ponta dele
    range = gridExtent(dim === 'x' ? grid.x : grid.y, layer.map!.smooth, log);
    if (ax.min !== null && (!log || ax.min > 0)) range[0] = ax.min;
    if (ax.max !== null && (!log || ax.max > 0)) range[1] = ax.max;
    if (range[0] >= range[1]) range = autoRange(range[0], range[0], log);
  } else {
    let ext = dataExtent(mine, resolve, dim, log);
    if (dim === 'y') {
      // faixas de erro (e valor fixo) podem passar dos pontos das curvas
      for (const band of layer.bands ?? []) {
        const be = bandEdges(layer, band, resolve);
        if (!be) continue;
        for (const [sr, e] of [[be.sa, be.a], [be.sb, be.b]] as const) {
          if (!mine.includes(sr)) continue;
          for (const v of e.y) if (!log || v > 0) ext = ext ? [Math.min(ext[0], v), Math.max(ext[1], v)] : [v, v];
        }
      }
    }
    if (!ext) range = log ? [1, 10] : [0, 1];
    else {
      let [lo, hi] = ext;
      // resíduos: faixa simétrica em torno do zero
      if (layer.role === 'residuals' && dim === 'y' && !log) { const a = Math.max(Math.abs(lo), Math.abs(hi)) || 1; lo = -a; hi = a; }
      range = autoRange(lo, hi, log);
      if (!log) breathe(range, [lo, hi], mine, dim);
    }
    if (ax.min !== null && (!log || ax.min > 0)) range[0] = ax.min;
    if (ax.max !== null && (!log || ax.max > 0)) range[1] = ax.max;
    if (range[0] >= range[1]) range = autoRange(range[0], range[0], log);
  }
  return ax.max !== null && ax.min !== null && ax.max < ax.min ? [ax.max, ax.min] : range;
}

// ---------------------------------------------------------------- camada

type Ticks = ReturnType<typeof ticksFor>;
interface Margins { left: number; right: number; top: number; bottom: number }

const labelsOf = (g: Graph, t: Ticks, log: boolean) => t.major.map((v) => tickLabel(v, t.step, log, g.decimalComma));

/** Eixos extras de uma camada: Y da direita e X do topo, com suas faixas. */
interface Sec {
  y2?: { ax: Axis; r: [number, number] };
  x2?: { ax: TopAxis; r: [number, number]; f: ((x: number) => number) | null };
}

/** Eixos extras (se válidos) para a faixa `xr` do X de baixo. */
function secondary(layer: Layer, resolve: Resolver, xr: [number, number]): Sec {
  const sec: Sec = {};
  if (layer.y2) sec.y2 = { ax: layer.y2, r: axisRange(layer, resolve, 'y2') };
  const t = layer.x2;
  if (t) {
    if (t.expr.trim()) {
      try {
        const f = compile(t.expr).bind(['x']);
        const fx = (x: number) => f([x]);
        // faixa pelos valores finitos de f ao longo do X de baixo (1/x com o X começando em 0, por exemplo)
        const logX = layer.xAxis.scale === 'log' && xr[0] > 0;
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i <= 100; i++) {
          const u = i / 100;
          const v = fx(logX ? xr[0] * Math.pow(xr[1] / xr[0], u) : xr[0] + (xr[1] - xr[0]) * u);
          if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
        }
        if (lo < hi && (t.scale !== 'log' || lo > 0)) sec.x2 = { ax: t, r: [lo, hi], f: fx };
      } catch { /* expressão inválida: o eixo do topo não aparece */ }
    } else sec.x2 = { ax: t, r: axisRange(layer, resolve, 'x2'), f: null };
  }
  return sec;
}

const secTicks = (sec: Sec, w: number, h: number) => ({
  y2: sec.y2 && ticksFor(sec.y2.ax, sec.y2.r[0], sec.y2.r[1], h),
  x2: sec.x2 && ticksFor(sec.x2.ax, sec.x2.r[0], sec.x2.r[1], w),
});

/** Fontes dos números e do título de um eixo. */
const axisFonts = (g: Graph, a: Axis) => ({ ticks: textFont(g, 'ticks', a.tickFont), title: textFont(g, 'title', a.titleFont) });

/** Margens em volta dos eixos para caber números e títulos (`showX`: números e título do X). */
function autoMargins(g: Graph, p: Painter, xAxis: Axis, yAxis: Axis, xt: Ticks, yt: Ticks, showX: boolean,
  sec: Sec = {}, st: ReturnType<typeof secTicks> = { y2: undefined, x2: undefined }, bar = 0): Margins {
  const fs = fontSizes(g);
  const x = axisFonts(g, xAxis), y = axisFonts(g, yAxis);
  const gap = fs.ticks * 0.45, pad = fs.base * 0.5;
  const outX = xAxis.ticks !== 'in' ? TICK : 0, outY = yAxis.ticks !== 'in' ? TICK : 0;
  const yLabelW = Math.max(0, ...labelsOf(g, yt, yAxis.scale === 'log').map((s) => richWidth(p, s, y.ticks)));
  const xlabels = labelsOf(g, xt, xAxis.scale === 'log');
  const lastXW = xlabels.length ? richWidth(p, xlabels[xlabels.length - 1], x.ticks) : 0;
  let right = Math.max(pad * 1.5, showX ? lastXW / 2 + 4 : 0), top = Math.max(pad, y.ticks.size * 0.7);
  if (sec.y2 && st.y2) {
    const r = axisFonts(g, sec.y2.ax);
    const w2 = Math.max(0, ...labelsOf(g, st.y2, sec.y2.ax.scale === 'log').map((s) => richWidth(p, s, r.ticks)));
    right = Math.max(right, pad + (sec.y2.ax.title ? r.title.size * 1.25 + gap : 0) + w2 + gap + (sec.y2.ax.ticks !== 'in' ? TICK : 0));
  }
  if (bar) right = Math.max(right, (sec.y2 ? right : 0) + bar + pad);
  if (sec.x2) {
    const t = axisFonts(g, sec.x2.ax);
    top = Math.max(top, pad + (sec.x2.ax.title ? t.title.size * 1.25 + gap : 0) + t.ticks.size * 1.05 + gap + (sec.x2.ax.ticks !== 'in' ? TICK : 0));
  }
  return {
    left: pad + (yAxis.title ? y.title.size * 1.25 + gap : 0) + yLabelW + gap + outY,
    bottom: showX ? pad + (xAxis.title ? x.title.size * 1.25 + gap : 0) + x.ticks.size * 1.05 + gap + outX : pad,
    top, right,
  };
}

/**
 * Painéis em grade (a pilha é a grade de uma coluna). Com X compartilhado, cada coluna tem uma
 * faixa e ticks em X só (os da camada de baixo da coluna) e números e título do X só nela; sem
 * compartilhar, cada painel tem o seu X. A margem esquerda é única por coluna, para os eixos Y de
 * uma coluna ficarem alinhados.
 */
function renderGrid(g: Graph, p: Painter, resolve: Resolver, spec: PanelSpec): LayerGeom[] {
  const { cols, rows } = spec;
  const owner = (li: number) => xOwner(g, li);
  // o eixo X do topo só existe nos painéis da primeira linha
  const eff = g.layers.map((l, li) => (l.x2 && cellOf(spec, li).row > 0 ? { ...l, x2: null } : l));
  const showX = (li: number) => !spec.shareX || owner(li) === li;
  const xAxisOf = g.layers.map((l, li) => g.layers[owner(li)].xAxis ?? l.xAxis);
  const colOf = (li: number) => cellOf(spec, li).col;
  const rowOf = (li: number) => cellOf(spec, li).row;
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

  // faixas: X por coluna (ou por painel), Y por painel
  const xrs: [number, number][] = g.layers.map((_l, li) => {
    if (!spec.shareX) return axisRange(eff[li], resolve, 'x');
    const members = eff.filter((_, k) => colOf(k) === colOf(li));
    const maps = members.filter((m) => m.map);
    if (maps.length) {
      const each = maps.map((m) => axisRange({ ...eff[owner(li)], map: m.map, x2: null, series: [] }, resolve, 'x'));
      return [Math.min(...each.map((r) => r[0])), Math.max(...each.map((r) => r[1]))];
    }
    return axisRange({ ...eff[owner(li)], x2: null, series: members.flatMap((m) => m.series.filter((s) => !usesX2(m, s))) }, resolve, 'x');
  });
  const yrs = eff.map((l) => axisRange(l, resolve, 'y'));
  const secs = eff.map((l, li) => secondary(l, resolve, xrs[li]));

  // margens de cada painel (com um tamanho provisório) e o máximo por coluna / linha
  const margins = g.layers.map((l, li) => {
    const w = (g.width * 0.75 * spec.colWeights[colOf(li)]) / sum(spec.colWeights);
    const h = (g.height * 0.75 * spec.rowWeights[rowOf(li)]) / sum(spec.rowWeights);
    const xt = ticksFor(xAxisOf[li], xrs[li][0], xrs[li][1], w);
    const yt = ticksFor(l.yAxis, yrs[li][0], yrs[li][1], h);
    return autoMargins(g, p, xAxisOf[li], l.yAxis, xt, yt, showX(li), secs[li], secTicks(secs[li], w, h), barSpace(g, p, l, resolve, h));
  });
  const inCol = (c: number) => margins.filter((_, li) => colOf(li) === c);
  const inRow = (r: number) => margins.filter((_, li) => rowOf(li) === r);
  const left = Array.from({ length: cols }, (_, c) => Math.max(...inCol(c).map((m) => m.left)));
  const right = Array.from({ length: cols }, (_, c) => Math.max(...inCol(c).map((m) => m.right)));
  const top = Math.max(...inRow(0).map((m) => m.top));
  const bottom = Math.max(...inRow(rows - 1).map((m) => m.bottom));
  // entre linhas: o espaço pedido; sem X compartilhado, mais o que os números do X ocupam
  const gapAfter = Array.from({ length: Math.max(0, rows - 1) }, (_, r) =>
    spec.shareX ? spec.gapY : spec.gapY + Math.max(...inRow(r).map((m) => m.bottom)) + Math.max(...inRow(r + 1).map((m) => m.top)));

  const Wtot = Math.max(40 * cols, g.width - sum(left) - sum(right) - spec.gapX * (cols - 1));
  const Htot = Math.max(30 * rows, g.height - top - bottom - sum(gapAfter));
  const colX: number[] = [], colW: number[] = [];
  let x = 0;
  for (let c = 0; c < cols; c++) {
    colW[c] = (Wtot * spec.colWeights[c]) / sum(spec.colWeights);
    colX[c] = x + left[c];
    x += left[c] + colW[c] + right[c] + spec.gapX;
  }
  const rowY: number[] = [], rowH: number[] = [];
  let y = top;
  for (let r = 0; r < rows; r++) {
    rowH[r] = (Htot * spec.rowWeights[r]) / sum(spec.rowWeights);
    rowY[r] = y;
    y += rowH[r] + (gapAfter[r] ?? 0);
  }
  return eff.map((l, li) => {
    const box: Rect = { x: colX[colOf(li)], y: rowY[rowOf(li)], w: colW[colOf(li)], h: rowH[rowOf(li)] };
    return renderLayer(g, l, p, resolve, {
      box, xr: xrs[li], yr: yrs[li], sec: secs[li], xAxis: xAxisOf[li], xLabels: showX(li),
      trimTop: rowOf(li) > 0 && spec.shareX, label: panelLabel(g, li), sharedX: spec.shareX,
    });
  });
}

interface LayerOpts {
  box?: Rect;
  xr?: [number, number];
  yr?: [number, number];
  /** Eixos extras já calculados (senão, calcula). */
  sec?: Sec;
  /** Eixo X que vale para esta camada (o da camada de baixo, se empilhadas). */
  xAxis?: Axis;
  /** Desenhar números e título do eixo X (falso nos painéis de cima de uma pilha). */
  xLabels?: boolean;
  /** Omitir o número do Y rente à borda de cima (encostaria no painel de cima). */
  trimTop?: boolean;
  /** Rótulo do painel (“(a)”); vazio = nenhum. */
  label?: string;
  /** O X é dividido com outros painéis: a escala igual não vale (desalinharia a coluna). */
  sharedX?: boolean;
}

/** Camada 3D: a caixa ocupa a área da camada, com as barras de cores à direita e a legenda dentro. */
function renderLayer3d(g: Graph, layer: Layer, p: Painter, resolve: Resolver, o: LayerOpts): LayerGeom {
  const fs = fontSizes(g);
  const pad = fs.base * 0.5, gap = fs.ticks * 0.45;
  const bars = barSpace(g, p, layer, resolve, g.height * 0.7);
  let box: Rect;
  if (o.box) box = o.box;
  else if (layer.box) box = { x: layer.box.x * g.width, y: layer.box.y * g.height, w: layer.box.w * g.width, h: layer.box.h * g.height };
  else box = { x: pad, y: pad, w: Math.max(80, g.width - 2 * pad - (bars ? bars + pad : 0)), h: Math.max(80, g.height - 2 * pad) };
  const drawn = draw3d(g, layer, p, resolve, box, bars > 0);
  const timeBars: { seriesId: string; rect: Rect }[] = [];
  // a barra é mais baixa que a área: acompanha a caixa, que não vai de borda a borda
  const barBox: Rect = { x: box.x, y: box.y + box.h * 0.14, w: box.w, h: box.h * 0.72 };
  let end = drawn.right;
  for (const bar of layerBars(layer, resolve)) {
    const rect = drawColorBar(p, g, bar, barBox, end + gap);
    end = rect.x + rect.w;
    if (bar.seriesId) timeBars.push({ seriesId: bar.seriesId, rect });
  }
  const legendRect = layer.legend.show ? drawLegend(p, g, layer, box, resolve) : null;
  if (o.label && g.panelLabels) drawPanelLabel(p, g, box, o.label, g.panelLabels);
  const none: Rect = { x: 0, y: 0, w: 0, h: 0 };
  return {
    layerId: layer.id, box, xRange: drawn.ranges[0], yRange: drawn.ranges[1],
    toPx: () => [NaN, NaN], fromPx: () => [NaN, NaN], xAxisRect: none, yAxisRect: none,
    legendRect, seriesPx: drawn.seriesPx, view3d: drawn.view,
    ...(drawn.seriesT.size ? { seriesT: drawn.seriesT, timeBars } : {}),
  };
}

function renderLayer(g: Graph, layer: Layer, p: Painter, resolve: Resolver, o: LayerOpts): LayerGeom {
  if (layer.view3d) return renderLayer3d(g, layer, p, resolve, o);
  const fs = fontSizes(g);
  const xAxis = o.xAxis ?? layer.xAxis, yAxis = layer.yAxis;
  const xFont = axisFonts(g, xAxis), yFont = axisFonts(g, yAxis);
  const showX = o.xLabels ?? true;
  let xr = o.xr ?? axisRange(layer, resolve, 'x');
  let yr = o.yr ?? axisRange(layer, resolve, 'y');
  let sec = o.sec ?? secondary(layer, resolve, xr);
  const xlog = xAxis.scale === 'log', ylog = yAxis.scale === 'log';
  const outX = xAxis.ticks !== 'in' ? TICK : 0, outY = yAxis.ticks !== 'in' ? TICK : 0;
  const gap = fs.ticks * 0.45;

  let box: Rect;
  if (o.box) box = o.box;
  else if (layer.box) {
    box = { x: layer.box.x * g.width, y: layer.box.y * g.height, w: layer.box.w * g.width, h: layer.box.h * g.height };
  } else {
    // ticks com um comprimento provisório, para medir os números e calcular as margens
    const w0 = g.width * 0.75, h0 = g.height * 0.75;
    const m = autoMargins(g, p, xAxis, yAxis, ticksFor(xAxis, xr[0], xr[1], w0), ticksFor(yAxis, yr[0], yr[1], h0), true, sec, secTicks(sec, w0, h0), barSpace(g, p, layer, resolve, h0));
    box = { x: m.left, y: m.top, w: Math.max(40, g.width - m.left - m.right), h: Math.max(40, g.height - m.top - m.bottom) };
  }
  if (layer.equalScale && !o.sharedX && !xlog && !ylog) {
    const auto = (a: Axis) => a.min === null && a.max === null;
    const eq = equalScale(box, xr, yr, auto(xAxis), auto(yAxis));
    ({ box, xr, yr } = eq);
    sec = secondary(layer, resolve, xr);
  }
  const xt = ticksFor(xAxis, xr[0], xr[1], box.w);
  const yt = ticksFor(yAxis, yr[0], yr[1], box.h);
  const st2 = secTicks(sec, box.w, box.h);

  const mx = mapper(xr[0], xr[1], box.x, box.x + box.w, xlog);
  const my = mapper(yr[0], yr[1], box.y + box.h, box.y, ylog);
  const toPx = (x: number, y: number): [number, number] => [mx.to(x), my.to(y)];
  const fromPx = (px: number, py: number): [number, number] => [mx.from(px), my.from(py)];

  // eixos extras: Y da direita (escala própria) e X do topo (própria, ou função do X de baixo)
  const y2log = sec.y2?.ax.scale === 'log', x2log = sec.x2?.ax.scale === 'log';
  const my2 = sec.y2 ? mapper(sec.y2.r[0], sec.y2.r[1], box.y + box.h, box.y, y2log) : my;
  let mx2: { to: (v: number) => number; from: (px: number) => number } = mx;
  if (sec.x2?.f) {
    const f = sec.x2.f;
    const fpx = (px: number) => f(mx.from(px));
    const inc = fpx(box.x + box.w) >= fpx(box.x);
    // valor → pixel por bisecção (a função é monótona); fora da faixa → NaN
    const to = (v: number): number => {
      let a = box.x, b = box.x + box.w;
      const fa = fpx(a), fb = fpx(b);
      if ((v - fa) * (v - fb) > 0) return NaN;
      for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if ((fpx(m) < v) === inc) a = m; else b = m; }
      return (a + b) / 2;
    };
    mx2 = { to, from: fpx };
  } else if (sec.x2) mx2 = mapper(sec.x2.r[0], sec.x2.r[1], box.x, box.x + box.w, x2log);
  const axisStroke: Stroke = { color: BLACK, width: g.axisWidth, cap: 'square' };

  // eixos extras usam a fonte própria; sem eles, o topo e a direita não têm números
  const x2Font = axisFonts(g, sec.x2?.ax ?? xAxis), y2Font = axisFonts(g, sec.y2?.ax ?? yAxis);

  // eixo do topo por função (1/x, por exemplo): os ticks podem se amontoar onde a função varia
  // depressa; ficam só os que não se sobrepõem
  let x2t = st2.x2;
  if (sec.x2?.f && x2t) {
    const f = sec.x2;
    const thin = (t: Ticks): Ticks => {
      const labels = labelsOf(g, t, x2log);
      const pts = t.major.map((v, i) => ({ v, px: mx2.to(v), w: richWidth(p, labels[i], x2Font.ticks) })).filter((q) => Number.isFinite(q.px)).sort((a, b) => a.px - b.px);
      let end = -Infinity;
      const major: number[] = [];
      for (const q of pts) if (q.px - q.w / 2 >= end + 8) { major.push(q.v); end = q.px + q.w / 2; }
      let last = -Infinity;
      const minor = t.minor.map((v) => ({ v, px: mx2.to(v) })).filter((q) => Number.isFinite(q.px)).sort((a, b) => a.px - b.px)
        .filter((q) => (q.px - last >= 5 ? ((last = q.px), true) : false)).map((q) => q.v);
      return { ...t, major, minor };
    };
    x2t = thin(x2t);
    // quase tudo caiu no mesmo canto: tenta uma grade bem mais fina e escolhe os que cabem
    if (x2t.major.length < 3) {
      const dense = thin(ticksFor({ ...f.ax, step: null }, f.r[0], f.r[1], box.w * 6));
      if (dense.major.length > x2t.major.length) x2t = dense;
    }
  }

  // mapa de cor (no fundo; grade, faixas e curvas vão por cima)
  const map = mapGrid(layer, resolve);
  if (map) drawMap(p, layer.map!, map, box, fromPx);
  else if (layer.map) drawRich(p, _t('os dados do mapa não formam uma grade'), box.x + box.w / 2, box.y + box.h / 2, textFont(g, 'ticks'), '#808080', 'center', 'middle');

  // grade
  const gridStroke: Stroke = { color: '#d0d0d0', width: 0.8 };
  if (xAxis.grid) for (const v of xt.major) { const x = mx.to(v); p.polyline([x, box.y, x, box.y + box.h], gridStroke); }
  if (yAxis.grid) for (const v of yt.major) { const y = my.to(v); p.polyline([box.x, y, box.x + box.w, y], gridStroke); }
  if (sec.x2?.ax.grid && x2t) for (const v of x2t.major) { const x = mx2.to(v); if (Number.isFinite(x)) p.polyline([x, box.y, x, box.y + box.h], gridStroke); }
  if (sec.y2?.ax.grid && st2.y2) for (const v of st2.y2.major) { const y = my2.to(v); p.polyline([box.x, y, box.x + box.w, y], gridStroke); }

  // resíduos: linha do zero
  if (layer.role === 'residuals' && !ylog && yr[0] < 0 && yr[1] > 0) {
    const y0 = my.to(0);
    p.polyline([box.x, y0, box.x + box.w, y0], { color: '#808080', width: 1, dash: [5, 4] });
  }

  // faixas sombreadas (atrás das curvas), cada borda nos eixos da sua curva
  p.clip(box.x - 0.5, box.y - 0.5, box.w + 1, box.h + 1);
  for (const band of layer.bands ?? []) {
    const be = bandEdges(layer, band, resolve);
    if (!be) continue;
    const mapEdge = (e: Edge, sr: Series): number[] => {
      const top = usesX2(layer, sr) && !!sec.x2, right = usesY2(layer, sr) && !!sec.y2;
      const fx = (top ? mx2 : mx).to, fy = (right ? my2 : my).to;
      const lx = top ? x2log : xlog, ly = right ? y2log : ylog;
      const out: number[] = [];
      e.x.forEach((x, i) => {
        if (lx && x <= 0) return;
        // log: valor não positivo vai para a borda de baixo do gráfico
        const y = ly && e.y[i] <= 0 ? NaN : e.y[i];
        const py = Number.isFinite(y) ? fy(y) : box.y + box.h;
        const px = fx(x);
        if (Number.isFinite(px) && Number.isFinite(py)) out.push(px, py);
      });
      return out;
    };
    const A = mapEdge(be.a, be.sa), B = mapEdge(be.b, be.sb);
    if (A.length < 2 || B.length < 2) continue;
    const rev: number[] = [];
    for (let i = B.length - 2; i >= 0; i -= 2) rev.push(B[i], B[i + 1]);
    p.polygon([...A, ...rev], band.color, null, Math.min(1, Math.max(0, band.opacity)));
    if (band.edge) {
      const st: Stroke = { color: band.color, width: 0.8 };
      p.polyline(A, st);
      p.polyline(B, st);
    }
  }
  p.unclip();

  // curvas (cada uma no seu par de eixos)
  const seriesPx = new Map<string, Float64Array>();
  const seriesT = new Map<string, ArrayLike<number>>();
  const seriesBars = new Map<string, Rect[]>();
  p.clip(box.x - 0.5, box.y - 0.5, box.w + 1, box.h + 1);
  for (const s of layer.series) {
    if (!s.visible) continue;
    const d = resolve(s);
    if (!d) continue;
    const top = usesX2(layer, s) && !!sec.x2, right = usesY2(layer, s) && !!sec.y2;
    const bars: Rect[] = [];
    seriesPx.set(s.id, drawSeries(p, s, d, (top ? mx2 : mx).to, (right ? my2 : my).to, top ? x2log : xlog, right ? y2log : ylog, box, bars));
    if (bars.length) seriesBars.set(s.id, bars);
    if (s.trajectory) seriesT.set(s.id, timesOf(d));
  }
  p.unclip();

  // rótulos junto às curvas (dentro da moldura, na cor da curva)
  for (const s of layer.series) {
    const px = seriesPx.get(s.id);
    const text = s.label && (s.label.text?.trim() || s.name);
    if (!px || !s.label || !text) continue;
    const at = labelAnchor(px, box, s.label.pos);
    if (!at) continue;
    const lf = textFont(g, 'legend', layer.legend.font);
    const end = s.label.pos === 'end';
    const x = end ? Math.min(at[0], box.x + box.w - 4) : Math.max(at[0], box.x + 4);
    const y = Math.max(at[1] - lf.size * 0.45, box.y + lf.size);
    drawRich(p, text, x, y, lf, s.color, end ? 'right' : 'left', 'baseline');
  }

  // moldura e ticks nos quatro lados (o da direita e o do topo repetem os da esquerda e de baixo,
  // a não ser que a camada tenha eixo extra)
  const topName = sec.x2 ? 'x2' : 'x', rightName = sec.y2 ? 'y2' : 'y';
  const xColor = xAxis.color ?? BLACK, yColor = yAxis.color ?? BLACK;
  const topColor = sec.x2?.ax.color ?? xColor, rightColor = sec.y2?.ax.color ?? yColor;
  if ([xColor, yColor, topColor, rightColor].every((c) => c === BLACK)) p.rect(box.x, box.y, box.w, box.h, null, axisStroke);
  else {
    const x1 = box.x + box.w, y1 = box.y + box.h;
    p.polyline([box.x, box.y, x1, box.y], { ...axisStroke, color: topColor });
    p.polyline([x1, box.y, x1, y1], { ...axisStroke, color: rightColor });
    p.polyline([box.x, box.y, box.x, y1], { ...axisStroke, color: yColor });
    p.polyline([box.x, y1, x1, y1], { ...axisStroke, color: xColor });
  }
  const tickStroke = (color: string): Stroke => ({ color, width: g.axisWidth });
  const minorStroke = (color: string): Stroke => ({ color, width: Math.max(0.75, g.axisWidth * 0.75) });
  const side = (vals: number[], pos: (v: number) => number, len: number, dir: Axis['ticks'], at: 'bottom' | 'top' | 'left' | 'right', st: Stroke) => {
    const inn = dir === 'out' ? 0 : len, out = dir === 'in' ? 0 : len;
    const segs: number[] = [];
    for (const v of vals) {
      const q = pos(v);
      if (!Number.isFinite(q)) continue;
      if (at === 'bottom' || at === 'top') {
        if (q < box.x - 0.5 || q > box.x + box.w + 0.5) continue;
        if (at === 'bottom') segs.push(q, box.y + box.h + out, q, box.y + box.h - inn, NaN, NaN);
        else segs.push(q, box.y - out, q, box.y + inn, NaN, NaN);
      } else {
        if (q < box.y - 0.5 || q > box.y + box.h + 0.5) continue;
        if (at === 'left') segs.push(box.x - out, q, box.x + inn, q, NaN, NaN);
        else segs.push(box.x + box.w + out, q, box.x + box.w - inn, q, NaN, NaN);
      }
    }
    p.polyline(segs, st);
  };
  const topAx: Axis = sec.x2?.ax ?? xAxis, topT = x2t ?? xt, topPos = sec.x2 ? mx2.to : mx.to;
  const rightAx: Axis = sec.y2?.ax ?? yAxis, rightT = st2.y2 ?? yt, rightPos = sec.y2 ? my2.to : my.to;
  side(xt.major, mx.to, TICK, xAxis.ticks, 'bottom', tickStroke(xColor));
  side(xt.minor, mx.to, MINOR, xAxis.ticks, 'bottom', minorStroke(xColor));
  // num mapa, sem eixo extra, o topo e a direita ficam sem ticks (para fora, iriam contra a barra)
  const mirrorTop = !map || !!sec.x2, mirrorRight = !map || !!sec.y2;
  if (mirrorTop) {
    side(topT.major, topPos, TICK, topAx.ticks, 'top', tickStroke(topColor));
    side(topT.minor, topPos, MINOR, topAx.ticks, 'top', minorStroke(topColor));
  }
  side(yt.major, my.to, TICK, yAxis.ticks, 'left', tickStroke(yColor));
  side(yt.minor, my.to, MINOR, yAxis.ticks, 'left', minorStroke(yColor));
  if (mirrorRight) {
    side(rightT.major, rightPos, TICK, rightAx.ticks, 'right', tickStroke(rightColor));
    side(rightT.minor, rightPos, MINOR, rightAx.ticks, 'right', minorStroke(rightColor));
  }

  // as partes clicáveis: as linhas dos quatro lados e, abaixo, os números e os títulos desenhados
  const parts: AxisPart[] = [];
  const part = (kind: AxisPart['kind'], axis: AxisPart['axis'], x: number, y: number, w: number, h: number) => parts.push({ kind, axis, rect: { x, y, w, h } });
  const reach = 4;
  part('axis', 'x', box.x, box.y + box.h - reach, box.w, 2 * reach);
  part('axis', topName, box.x, box.y - reach, box.w, 2 * reach);
  part('axis', 'y', box.x - reach, box.y, 2 * reach, box.h);
  part('axis', rightName, box.x + box.w - reach, box.y, 2 * reach, box.h);

  // números dos eixos
  const xl = labelsOf(g, xt, xlog);
  const labelTop = box.y + box.h + gap + outX;
  if (showX) {
    let lo = Infinity, hi = -Infinity;
    xt.major.forEach((v, i) => {
      const x = mx.to(v), w = drawRich(p, xl[i], x, labelTop, xFont.ticks, xAxis.tickColor ?? BLACK, 'center', 'top');
      if (Number.isFinite(x)) { lo = Math.min(lo, x - w / 2); hi = Math.max(hi, x + w / 2); }
    });
    if (hi > lo) part('ticks', 'x', lo, labelTop, hi - lo, xFont.ticks.size * 1.15);
  }
  const yl = labelsOf(g, yt, ylog);
  let yLabelW = 0;
  yt.major.forEach((v, i) => {
    if (o.trimTop && my.to(v) < box.y + yFont.ticks.size * 0.5) return;
    yLabelW = Math.max(yLabelW, drawRich(p, yl[i], box.x - gap - outY, my.to(v), yFont.ticks, yAxis.tickColor ?? BLACK, 'right', 'middle')); });
  if (yLabelW) part('ticks', 'y', box.x - gap - outY - yLabelW, box.y - yFont.ticks.size / 2, yLabelW, box.h + yFont.ticks.size);

  // títulos
  const xTitleY = showX ? labelTop + xFont.ticks.size * 1.05 + gap : box.y + box.h;
  if (showX && xAxis.title) {
    const w = drawRich(p, xAxis.title, box.x + box.w / 2, xTitleY, xFont.title, xAxis.titleColor ?? BLACK, 'center', 'top');
    part('title', 'x', box.x + box.w / 2 - w / 2, xTitleY, w, xFont.title.size * 1.25);
  }
  const yTitleX = box.x - gap - outY - yLabelW - gap - yFont.title.size * 0.25;
  if (yAxis.title) {
    const w = drawRich(p, yAxis.title, yTitleX, box.y + box.h / 2, yFont.title, yAxis.titleColor ?? BLACK, 'center', 'baseline', -Math.PI / 2);
    part('title', 'y', yTitleX - yFont.title.size, box.y + box.h / 2 - w / 2, yFont.title.size * 1.25, w);
  }

  // eixo X do topo: números acima da moldura e o título acima deles
  let x2geo: LayerGeom['x2'];
  if (sec.x2 && x2t) {
    const outT = sec.x2.ax.ticks !== 'in' ? TICK : 0;
    const base = box.y - gap - outT;
    const tl = labelsOf(g, x2t, x2log);
    x2t.major.forEach((v, i) => { const x = mx2.to(v); if (Number.isFinite(x) && x >= box.x - 0.5 && x <= box.x + box.w + 0.5) drawRich(p, tl[i], x, base, x2Font.ticks, sec.x2!.ax.tickColor ?? BLACK, 'center', 'baseline'); });
    part('ticks', 'x2', box.x, base - x2Font.ticks.size, box.w, x2Font.ticks.size * 1.2);
    const titleBase = base - x2Font.ticks.size * 1.05 - gap;
    if (sec.x2.ax.title) {
      const w = drawRich(p, sec.x2.ax.title, box.x + box.w / 2, titleBase, x2Font.title, sec.x2.ax.titleColor ?? BLACK, 'center', 'baseline');
      part('title', 'x2', box.x + box.w / 2 - w / 2, titleBase - x2Font.title.size, w, x2Font.title.size * 1.25);
    }
    const y0 = sec.x2.ax.title ? titleBase - x2Font.title.size : base - x2Font.ticks.size;
    x2geo = {
      range: sec.x2.r, linked: !!sec.x2.f, fromPx: mx2.from,
      rect: { x: box.x, y: y0, w: box.w, h: box.y + TICK - y0 },
    };
  }
  // eixo Y da direita: números à direita da moldura e o título (lido de cima para baixo) depois deles
  let y2geo: LayerGeom['y2'];
  if (sec.y2 && st2.y2) {
    const outR = sec.y2.ax.ticks !== 'in' ? TICK : 0;
    const xl0 = box.x + box.w + gap + outR;
    const rl = labelsOf(g, st2.y2, y2log);
    let w2 = 0;
    st2.y2.major.forEach((v, i) => {
      if (o.trimTop && my2.to(v) < box.y + y2Font.ticks.size * 0.5) return;
      w2 = Math.max(w2, drawRich(p, rl[i], xl0, my2.to(v), y2Font.ticks, sec.y2!.ax.tickColor ?? BLACK, 'left', 'middle'));
    });
    if (w2) part('ticks', 'y2', xl0, box.y - y2Font.ticks.size / 2, w2, box.h + y2Font.ticks.size);
    const titleX = xl0 + w2 + gap + y2Font.title.size * 0.25;
    if (sec.y2.ax.title) {
      const w = drawRich(p, sec.y2.ax.title, titleX, box.y + box.h / 2, y2Font.title, sec.y2.ax.titleColor ?? BLACK, 'center', 'baseline', Math.PI / 2);
      part('title', 'y2', titleX - y2Font.title.size * 0.25, box.y + box.h / 2 - w / 2, y2Font.title.size * 1.25, w);
    }
    const x1 = sec.y2.ax.title ? titleX + y2Font.title.size : xl0 + w2;
    y2geo = {
      range: sec.y2.r, fromPy: my2.from,
      rect: { x: box.x + box.w - TICK, y: box.y, w: x1 - (box.x + box.w - TICK), h: box.h },
    };
  }

  let barRect: Rect | undefined;
  const timeBars: { seriesId: string; rect: Rect }[] = [];
  let barEnd = y2geo ? y2geo.rect.x + y2geo.rect.w : box.x + box.w;
  for (const bar of layerBars(layer, resolve)) {
    const rect = drawColorBar(p, g, bar, box, barEnd + gap * 2);
    barEnd = rect.x + rect.w;
    if (bar.seriesId) timeBars.push({ seriesId: bar.seriesId, rect });
    else barRect = rect;
  }

  const legendRect = layer.legend.show ? drawLegend(p, g, layer, box, resolve) : null;
  if (o.label && g.panelLabels) drawPanelLabel(p, g, box, o.label, g.panelLabels);

  return {
    layerId: layer.id, box, xRange: xr, yRange: yr, toPx, fromPx,
    xAxisRect: { x: box.x, y: box.y + box.h - TICK, w: box.w, h: (showX ? xTitleY + (xAxis.title ? xFont.title.size : xFont.ticks.size) * 1.3 : box.y + box.h + TICK) - (box.y + box.h - TICK) },
    yAxisRect: { x: yTitleX - yFont.title.size, y: box.y, w: box.x + TICK - (yTitleX - yFont.title.size), h: box.h },
    legendRect, seriesPx, x2: x2geo, y2: y2geo, barRect, parts,
    ...(seriesBars.size ? { seriesBars } : {}),
    ...(seriesT.size ? { seriesT, timeBars } : {}),
    ...(map ? { zAt: (px: number, py: number) => valueAt(map, ...fromPx(px, py), layer.map!.smooth) } : {}),
  };
}

/** Rótulo do painel (“(a)”) num canto, dentro da moldura. */
function drawPanelLabel(p: Painter, g: Graph, box: Rect, label: string, pl: PanelLabels): void {
  const size = pl.size ?? g.fontSize * 1.1;
  const font: Font = { family: g.fontFamily, size, bold: pl.bold };
  const pad = size * 0.4;
  const right = pl.pos === 'tr' || pl.pos === 'br';
  const x = right ? box.x + box.w - pad : box.x + pad;
  if (pl.pos === 'tl' || pl.pos === 'tr') drawRich(p, label, x, box.y + pad, font, BLACK, right ? 'right' : 'left', 'top');
  else drawRich(p, label, x, box.y + box.h - pad, font, BLACK, right ? 'right' : 'left', 'baseline');
}

// ---------------------------------------------------------------- curvas

function drawSeries(p: Painter, s: Series, d: SeriesData, tx: (v: number) => number, ty: (v: number) => number,
  xlog: boolean, ylog: boolean, box: Rect, bars: Rect[]): Float64Array {
  const n = Math.min(d.x.length, d.y.length);
  const pts = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    const x = d.x[i], y = d.y[i];
    const ok = Number.isFinite(x) && Number.isFinite(y) && (!xlog || x > 0) && (!ylog || y > 0);
    pts[2 * i] = ok ? tx(x) : NaN;
    pts[2 * i + 1] = ok ? ty(y) : NaN;
  }
  const t = s.trajectory ? timesOf(d) : null;
  const scale = t ? seriesScale(s, t) : null;
  const masked = d.masked;
  // a linha com as cores da curva pula os pontos mascarados; os trechos que os tocam saem em cinza
  const only = (keep: (i: number) => boolean) => pts.map((v, k) => (keep(k >> 1) ? v : NaN));
  const line = masked ? only((i) => !masked[i]) : pts;
  const stroke = (color: string): Stroke => ({ color, width: s.lineWidth, dash: dashFor(s.lineStyle, s.lineWidth), cap: s.lineStyle === 'dot' ? 'round' : 'butt' });
  if (s.kind === 'bar') drawBars(p, s, d, tx, ty, xlog, ylog, box, bars);
  else if (s.kind !== 'scatter') {
    if (masked) p.polyline(decimate(only((i) => !!(masked[i - 1] || masked[i] || masked[i + 1])), box), stroke(MASKED_COLOR));
    if (t && scale) drawTimeLine(p, line, t, scale, s.lineWidth);
    else p.polyline(decimate(line, box), stroke(s.color));
  }
  if (s.errorBars && (d.yErr || d.xErr)) {
    const kept: number[] = [], grey: number[] = [];
    const cap = s.errorCap ?? Math.max(3, s.symbolSize * 0.45);
    for (let i = 0; i < n; i++) {
      const px = pts[2 * i], py = pts[2 * i + 1];
      if (!Number.isFinite(px)) continue;
      const segs = masked?.[i] ? grey : kept;
      const ey = d.yErr?.[i], ex = d.xErr?.[i];
      if (ey !== undefined && Number.isFinite(ey) && ey !== 0) {
        const y0 = d.y[i] - Math.abs(ey), y1 = d.y[i] + Math.abs(ey);
        const a = ylog && y0 <= 0 ? box.y + box.h + 10 : ty(y0), b = ty(y1);
        segs.push(px, a, px, b, NaN, NaN, px - cap, a, px + cap, a, NaN, NaN, px - cap, b, px + cap, b, NaN, NaN);
      }
      if (ex !== undefined && Number.isFinite(ex) && ex !== 0) {
        const x0 = d.x[i] - Math.abs(ex), x1 = d.x[i] + Math.abs(ex);
        const a = xlog && x0 <= 0 ? box.x - 10 : tx(x0), b = tx(x1);
        segs.push(a, py, b, py, NaN, NaN, a, py - cap, a, py + cap, NaN, NaN, b, py - cap, b, py + cap, NaN, NaN);
      }
    }
    const width = s.errorWidth ?? Math.max(1, s.lineWidth * 0.8);
    if (grey.length) p.polyline(grey, { color: MASKED_COLOR, width });
    if (kept.length) p.polyline(kept, { color: s.errorColor ?? s.color, width });
  }
  if (s.kind === 'scatter' || s.kind === 'linesymbol') {
    for (let i = 0; i < n; i++) {
      const px = pts[2 * i], py = pts[2 * i + 1];
      if (!Number.isFinite(px) || px < box.x - 20 || px > box.x + box.w + 20 || py < box.y - 20 || py > box.y + box.h + 20) continue;
      const color = masked?.[i] ? MASKED_COLOR : scale ? timeColor(scale, t![i]) : s.color;
      drawSymbol(p, s.symbol, px, py, s.symbolSize, color, s.symbolFill === 'solid');
    }
  }
  if (t) drawTrajectoryMarks(p, s, pts, t, scale, box);
  return pts;
}

/** Largura das barras: o menor espaçamento entre valores de x distintos (1 se houver um só). */
export function barWidth(x: ArrayLike<number>): number {
  const v = Array.from(x).filter(Number.isFinite).sort((a, b) => a - b);
  let w = Infinity;
  for (let i = 1; i < v.length; i++) if (v[i] > v[i - 1]) w = Math.min(w, v[i] - v[i - 1]);
  return Number.isFinite(w) ? w : 1;
}

/** Colunas de y = 0 (ou do pé do eixo, em escala log) até cada ponto, encostadas umas nas outras. */
function drawBars(p: Painter, s: Series, d: SeriesData, tx: (v: number) => number, ty: (v: number) => number,
  xlog: boolean, ylog: boolean, box: Rect, drawn: Rect[]): void {
  const w = barWidth(d.x);
  const fill = s.fillColor ?? lighten(s.color);
  const stroke: Stroke = { color: s.color, width: Math.max(0.75, s.lineWidth * 0.7) };
  const base = ylog ? box.y + box.h + 2 : Math.min(box.y + box.h + 2, Math.max(box.y - 2, ty(0)));
  for (let i = 0; i < Math.min(d.x.length, d.y.length); i++) {
    const x = d.x[i], y = d.y[i];
    if (!Number.isFinite(x) || !Number.isFinite(y) || (ylog && y <= 0) || (xlog && x - w / 2 <= 0)) continue;
    const x0 = tx(x - w / 2), x1 = tx(x + w / 2), yt = ty(y);
    const r = { x: Math.min(x0, x1), y: Math.min(yt, base), w: Math.abs(x1 - x0), h: Math.abs(base - yt) };
    if (d.masked?.[i]) p.rect(r.x, r.y, r.w, r.h, MASKED_FILL, { ...stroke, color: MASKED_COLOR });
    else p.rect(r.x, r.y, r.w, r.h, fill, stroke);
    drawn.push(r);
  }
}

/**
 * Com muito mais pontos que pixels (sinais longos de simulação), guarda por coluna de pixel só o
 * primeiro, o mínimo, o máximo e o último: o desenho fica idêntico e muito mais rápido.
 */
function decimate(pts: Float64Array, box: Rect): Float64Array {
  const n = pts.length / 2;
  if (n < 4 * box.w + 100) return pts;
  for (let i = 2; i < pts.length; i += 2) if (pts[i] < pts[i - 2]) return pts; // só para x crescente
  const out: number[] = [];
  let col = NaN, first = -1, last = -1, imin = -1, imax = -1;
  const flush = () => {
    if (first < 0) return;
    const idx = [first, imin, imax, last].filter((v, k, a) => a.indexOf(v) === k).sort((a, b) => a - b);
    for (const i of idx) out.push(pts[2 * i], pts[2 * i + 1]);
  };
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i], y = pts[2 * i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) { flush(); first = -1; out.push(NaN, NaN); col = NaN; continue; }
    const c = Math.floor(x);
    if (c !== col) { flush(); col = c; first = last = imin = imax = i; continue; }
    last = i;
    if (y < pts[2 * imin + 1]) imin = i;
    if (y > pts[2 * imax + 1]) imax = i;
  }
  flush();
  return Float64Array.from(out);
}

// ---------------------------------------------------------------- legenda

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/**
 * Legenda redimensionada pelo canto `corner`, arrastado (dx, dy) px: o canto oposto fica no lugar e
 * tudo cresce na mesma proporção (o bloco é medido pela fonte), então muda só o tamanho da fonte.
 * O fator sai da projeção do arrasto na diagonal do bloco; a fonte fica entre 4 e 72 px, de meio em meio.
 */
export function legendResize(r: Rect, corner: Corner, dx: number, dy: number, size0: number): { x: number; y: number; size: number } {
  const sx = corner === 'ne' || corner === 'se' ? 1 : -1, sy = corner === 'sw' || corner === 'se' ? 1 : -1;
  const k0 = 1 + (sx * dx * r.w + sy * dy * r.h) / (r.w * r.w + r.h * r.h);
  const size = Math.max(4, Math.min(72, Math.round(size0 * k0 * 2) / 2));
  const k = size / size0;
  return { x: sx > 0 ? r.x : r.x + r.w - k * r.w, y: sy > 0 ? r.y : r.y + r.h - k * r.h, size };
}

function drawLegend(p: Painter, g: Graph, layer: Layer, box: Rect, resolve: Resolver): Rect | null {
  const series = layer.series.filter((s) => s.visible && s.name && resolve(s));
  const bands = (layer.bands ?? []).filter((b) => b.visible && b.name && bandEdges(layer, b, resolve));
  const items: (Series | Band)[] = [...bands, ...series];
  if (items.length === 0) return null;
  const font = textFont(g, 'legend', layer.legend.font);
  // símbolos na proporção da fonte própria da legenda (crescem junto quando ela é redimensionada)
  const grow = font.size / textFont(g, 'legend').size;
  const symbol = (s: Series) => Math.min(s.symbolSize * grow, font.size * 0.8);
  const row = font.size * 1.45;
  const sample = font.size * 2.2;
  const pad = font.size * 0.45;
  const textW = Math.max(...items.map((s) => richWidth(p, s.name, font)));
  const w = pad * 2 + sample + pad + textW;
  const h = pad * 2 + row * items.length - (row - font.size * 1.1);
  let x: number, y: number;
  if (layer.legend.x === null || layer.legend.y === null) {
    x = box.x + box.w - w - 10;
    y = box.y + 10;
  } else {
    x = box.x + layer.legend.x * box.w;
    y = box.y + layer.legend.y * box.h;
  }
  p.rect(x, y, w, h, '#fff', { color: BLACK, width: 0.8 });
  items.forEach((s, i) => {
    const cy = y + pad + font.size * 0.55 + i * row;
    const x0 = x + pad, x1 = x0 + sample;
    if (!('lineWidth' in s)) {
      // faixa sombreada: retângulo na cor e opacidade dela
      p.polygon([x0 + sample * 0.1, cy - font.size * 0.4, x1 - sample * 0.1, cy - font.size * 0.4, x1 - sample * 0.1, cy + font.size * 0.4, x0 + sample * 0.1, cy + font.size * 0.4], s.color, null, s.opacity);
      drawRich(p, s.name, x1 + pad, cy, font, BLACK, 'left', 'middle');
      return;
    }
    const scale = s.trajectory?.color ? timeScale(s.trajectory.color, []) : null;
    if (scale) {
      // colorida pelo tempo: a amostra percorre a paleta
      const color = (u: number) => hex(scale.table[Math.round(u * (scale.table.length - 1))]);
      if (s.kind !== 'scatter') for (let k = 0; k < 6; k++) p.polyline([x0 + (sample * k) / 6, cy, x0 + (sample * (k + 1)) / 6, cy], { color: color((k + 0.5) / 6), width: s.lineWidth });
      if (s.kind !== 'line') drawSymbol(p, s.symbol, (x0 + x1) / 2, cy, symbol(s), color(0.5), s.symbolFill === 'solid');
      drawRich(p, s.name, x1 + pad, cy, font, BLACK, 'left', 'middle');
      return;
    }
    if (s.kind === 'bar') p.rect(x0 + sample * 0.2, cy - font.size * 0.4, sample * 0.6, font.size * 0.8, s.fillColor ?? lighten(s.color), { color: s.color, width: 0.8 });
    else if (s.kind !== 'scatter') p.polyline([x0, cy, x1, cy], { color: s.color, width: s.lineWidth, dash: dashFor(s.lineStyle, s.lineWidth) });
    if (s.kind === 'scatter' || s.kind === 'linesymbol') drawSymbol(p, s.symbol, (x0 + x1) / 2, cy, symbol(s), s.color, s.symbolFill === 'solid');
    drawRich(p, s.name, x1 + pad, cy, font, BLACK, 'left', 'middle');
  });
  return { x, y, w, h };
}
