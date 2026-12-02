/**
 * Desenha um gráfico (modelo de `model.ts`) num Painter e devolve a geometria de cada camada,
 * usada pela tela para converter cliques em coordenadas e saber o que foi clicado.
 */
import type { Axis, Graph, Layer, Series, SymbolShape } from './model';
import { dashFor, type Font, type Painter, type Stroke } from './painter';
import { parseRich, SCRIPT_SCALE, SCRIPT_SHIFT } from './richtext';
import { autoRange, mapper, niceStep, tickLabel, ticksFor } from './scale';

export interface SeriesData {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  xErr?: ArrayLike<number> | null;
  yErr?: ArrayLike<number> | null;
}

export type Resolver = (s: Series) => SeriesData | null;

export interface Rect { x: number; y: number; w: number; h: number }

export interface LayerGeom {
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
}

const TICK = 8, MINOR = 4;
const BLACK = '#000';

export function renderGraph(g: Graph, painter: Painter, resolve: Resolver): LayerGeom[] {
  painter.rect(0, 0, g.width, g.height, '#fff', null);
  return g.layers.map((layer) => renderLayer(g, layer, painter, resolve));
}

// ---------------------------------------------------------------- texto rico

function richWidth(p: Painter, src: string, font: Font): number {
  let w = 0;
  for (const r of parseRich(src)) w += p.measure(r.text, r.script ? { ...font, size: font.size * SCRIPT_SCALE } : font);
  return w;
}

/**
 * Desenha texto rico. `align` no eixo do texto; `vAlign`: 'baseline', 'middle' (centro das
 * maiúsculas) ou 'top'. `rot` em radianos, em torno de (x, y).
 */
export function drawRich(p: Painter, src: string, x: number, y: number, font: Font, color: string,
  align: 'left' | 'center' | 'right' = 'left', vAlign: 'baseline' | 'middle' | 'top' = 'baseline', rot = 0): number {
  const runs = parseRich(src);
  const w = richWidth(p, src, font);
  let cx = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
  const base = vAlign === 'middle' ? font.size * 0.35 : vAlign === 'top' ? font.size * 0.75 : 0;
  p.push(x, y, rot);
  for (const r of runs) {
    const f = r.script ? { ...font, size: font.size * SCRIPT_SCALE } : font;
    const dy = r.script ? SCRIPT_SHIFT[r.script] * font.size : 0;
    p.text(r.text, cx, base + dy, f, color);
    cx += p.measure(r.text, f);
  }
  p.pop();
  return w;
}

// ---------------------------------------------------------------- faixas

function dataExtent(layer: Layer, resolve: Resolver, axis: 'x' | 'y', log: boolean): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const s of layer.series) {
    if (!s.visible) continue;
    const d = resolve(s);
    if (!d) continue;
    const v = axis === 'x' ? d.x : d.y;
    const other = axis === 'x' ? d.y : d.x;
    const e = s.errorBars ? (axis === 'x' ? d.xErr : d.yErr) : null;
    for (let i = 0; i < v.length; i++) {
      const a = v[i];
      if (!Number.isFinite(a) || !Number.isFinite(other[i])) continue;
      const err = e && Number.isFinite(e[i]) ? Math.abs(e[i]) : 0;
      const a0 = a - err, a1 = a + err;
      if (log) {
        if (a1 > 0) { lo = Math.min(lo, a0 > 0 ? a0 : a); hi = Math.max(hi, a1); }
      } else { lo = Math.min(lo, a0); hi = Math.max(hi, a1); }
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Faixa do eixo: a fixada pelo usuário ou a automática (com folga para símbolos). */
export function axisRange(layer: Layer, resolve: Resolver, which: 'x' | 'y'): [number, number] {
  const ax = which === 'x' ? layer.xAxis : layer.yAxis;
  const log = ax.scale === 'log';
  let range: [number, number];
  if (ax.min !== null && ax.max !== null && ax.max !== ax.min && (!log || (ax.min > 0 && ax.max > 0))) {
    range = [ax.min, ax.max];
  } else {
    const ext = dataExtent(layer, resolve, which, log);
    if (!ext) range = log ? [1, 10] : [0, 1];
    else {
      const [lo, hi] = ext;
      range = autoRange(lo, hi, log);
      // símbolos encostados na moldura: meio passo de folga só no lado em que encostam
      const symbols = layer.series.some((s) => s.visible && s.kind !== 'line');
      if (symbols && !log && hi > lo) {
        const half = niceStep(range[1] - range[0], 5) / 2;
        const tol = (range[1] - range[0]) * 0.01;
        if (lo - range[0] < tol) range[0] -= half;
        if (range[1] - hi < tol) range[1] += half;
      }
    }
    if (ax.min !== null && (!log || ax.min > 0)) range[0] = ax.min;
    if (ax.max !== null && (!log || ax.max > 0)) range[1] = ax.max;
    if (range[0] >= range[1]) range = autoRange(range[0], range[0], log);
  }
  return ax.max !== null && ax.min !== null && ax.max < ax.min ? [ax.max, ax.min] : range;
}

// ---------------------------------------------------------------- camada

function renderLayer(g: Graph, layer: Layer, p: Painter, resolve: Resolver): LayerGeom {
  const font: Font = { family: g.fontFamily, size: g.fontSize };
  const xr = axisRange(layer, resolve, 'x');
  const yr = axisRange(layer, resolve, 'y');
  const xlog = layer.xAxis.scale === 'log', ylog = layer.yAxis.scale === 'log';

  // ticks com um comprimento provisório, para medir os números e calcular as margens
  const provisional = { w: g.width * 0.75, h: g.height * 0.75 };
  let xt = ticksFor(layer.xAxis, xr[0], xr[1], provisional.w);
  let yt = ticksFor(layer.yAxis, yr[0], yr[1], provisional.h);
  const labelsOf = (t: typeof xt, log: boolean) => t.major.map((v) => tickLabel(v, t.step, log, g.decimalComma));
  const outX = layer.xAxis.ticks !== 'in' ? TICK : 0, outY = layer.yAxis.ticks !== 'in' ? TICK : 0;
  const gap = font.size * 0.45;

  let box: Rect;
  if (layer.box) {
    box = { x: layer.box.x * g.width, y: layer.box.y * g.height, w: layer.box.w * g.width, h: layer.box.h * g.height };
  } else {
    const ylabels = labelsOf(yt, ylog);
    const yLabelW = Math.max(0, ...ylabels.map((s) => richWidth(p, s, font)));
    const xlabels = labelsOf(xt, xlog);
    const lastXW = xlabels.length ? richWidth(p, xlabels[xlabels.length - 1], font) : 0;
    const pad = font.size * 0.5;
    const left = pad + (layer.yAxis.title ? font.size * 1.25 + gap : 0) + yLabelW + gap + outY;
    const bottom = pad + (layer.xAxis.title ? font.size * 1.25 + gap : 0) + font.size * 1.05 + gap + outX;
    const top = Math.max(pad, font.size * 0.7);
    const right = Math.max(pad * 1.5, lastXW / 2 + 4);
    box = { x: left, y: top, w: Math.max(40, g.width - left - right), h: Math.max(40, g.height - top - bottom) };
  }
  xt = ticksFor(layer.xAxis, xr[0], xr[1], box.w);
  yt = ticksFor(layer.yAxis, yr[0], yr[1], box.h);

  const mx = mapper(xr[0], xr[1], box.x, box.x + box.w, xlog);
  const my = mapper(yr[0], yr[1], box.y + box.h, box.y, ylog);
  const toPx = (x: number, y: number): [number, number] => [mx.to(x), my.to(y)];
  const fromPx = (px: number, py: number): [number, number] => [mx.from(px), my.from(py)];
  const axisStroke: Stroke = { color: BLACK, width: g.axisWidth, cap: 'square' };

  // grade
  const gridStroke: Stroke = { color: '#d0d0d0', width: 0.8 };
  if (layer.xAxis.grid) for (const v of xt.major) { const x = mx.to(v); p.polyline([x, box.y, x, box.y + box.h], gridStroke); }
  if (layer.yAxis.grid) for (const v of yt.major) { const y = my.to(v); p.polyline([box.x, y, box.x + box.w, y], gridStroke); }

  // curvas
  const seriesPx = new Map<string, Float64Array>();
  p.clip(box.x - 0.5, box.y - 0.5, box.w + 1, box.h + 1);
  for (const s of layer.series) {
    if (!s.visible) continue;
    const d = resolve(s);
    if (!d) continue;
    seriesPx.set(s.id, drawSeries(p, s, d, mx.to, my.to, xlog, ylog, box));
  }
  p.unclip();

  // moldura e ticks nos quatro lados
  p.rect(box.x, box.y, box.w, box.h, null, axisStroke);
  const tickStroke: Stroke = { color: BLACK, width: g.axisWidth };
  const minorStroke: Stroke = { color: BLACK, width: Math.max(0.75, g.axisWidth * 0.75) };
  const ticks = (vals: number[], len: number, dir: Axis['ticks'], horizontal: boolean, st: Stroke) => {
    const inn = dir === 'out' ? 0 : len, out = dir === 'in' ? 0 : len;
    const segs: number[] = [];
    for (const v of vals) {
      if (horizontal) {
        const x = mx.to(v);
        if (x < box.x - 0.5 || x > box.x + box.w + 0.5) continue;
        segs.push(x, box.y + box.h + out, x, box.y + box.h - inn, NaN, NaN, x, box.y - out, x, box.y + inn, NaN, NaN);
      } else {
        const y = my.to(v);
        if (y < box.y - 0.5 || y > box.y + box.h + 0.5) continue;
        segs.push(box.x - out, y, box.x + inn, y, NaN, NaN, box.x + box.w + out, y, box.x + box.w - inn, y, NaN, NaN);
      }
    }
    p.polyline(segs, st);
  };
  ticks(xt.major, TICK, layer.xAxis.ticks, true, tickStroke);
  ticks(xt.minor, MINOR, layer.xAxis.ticks, true, minorStroke);
  ticks(yt.major, TICK, layer.yAxis.ticks, false, tickStroke);
  ticks(yt.minor, MINOR, layer.yAxis.ticks, false, minorStroke);

  // números dos eixos
  const xl = labelsOf(xt, xlog);
  const labelTop = box.y + box.h + gap + outX;
  xt.major.forEach((v, i) => drawRich(p, xl[i], mx.to(v), labelTop, font, BLACK, 'center', 'top'));
  const yl = labelsOf(yt, ylog);
  let yLabelW = 0;
  yt.major.forEach((v, i) => { yLabelW = Math.max(yLabelW, drawRich(p, yl[i], box.x - gap - outY, my.to(v), font, BLACK, 'right', 'middle')); });

  // títulos
  const xTitleY = labelTop + font.size * 1.05 + gap;
  if (layer.xAxis.title) drawRich(p, layer.xAxis.title, box.x + box.w / 2, xTitleY, font, BLACK, 'center', 'top');
  const yTitleX = box.x - gap - outY - yLabelW - gap - font.size * 0.25;
  if (layer.yAxis.title) drawRich(p, layer.yAxis.title, yTitleX, box.y + box.h / 2, font, BLACK, 'center', 'baseline', -Math.PI / 2);

  const legendRect = layer.legend.show ? drawLegend(p, g, layer, box, resolve) : null;

  return {
    layerId: layer.id, box, xRange: xr, yRange: yr, toPx, fromPx,
    xAxisRect: { x: box.x, y: box.y + box.h - TICK, w: box.w, h: xTitleY + font.size * 1.3 - (box.y + box.h - TICK) },
    yAxisRect: { x: yTitleX - font.size, y: box.y, w: box.x + TICK - (yTitleX - font.size), h: box.h },
    legendRect, seriesPx,
  };
}

// ---------------------------------------------------------------- curvas

function drawSeries(p: Painter, s: Series, d: SeriesData, tx: (v: number) => number, ty: (v: number) => number,
  xlog: boolean, ylog: boolean, box: Rect): Float64Array {
  const n = Math.min(d.x.length, d.y.length);
  const pts = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    const x = d.x[i], y = d.y[i];
    const ok = Number.isFinite(x) && Number.isFinite(y) && (!xlog || x > 0) && (!ylog || y > 0);
    pts[2 * i] = ok ? tx(x) : NaN;
    pts[2 * i + 1] = ok ? ty(y) : NaN;
  }
  if (s.kind !== 'scatter') {
    p.polyline(decimate(pts, box), { color: s.color, width: s.lineWidth, dash: dashFor(s.lineStyle, s.lineWidth), cap: s.lineStyle === 'dot' ? 'round' : 'butt' });
  }
  if (s.errorBars && (d.yErr || d.xErr)) {
    const segs: number[] = [];
    const cap = Math.max(3, s.symbolSize * 0.45);
    for (let i = 0; i < n; i++) {
      const px = pts[2 * i], py = pts[2 * i + 1];
      if (!Number.isFinite(px)) continue;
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
    if (segs.length) p.polyline(segs, { color: s.color, width: Math.max(1, s.lineWidth * 0.8) });
  }
  if (s.kind !== 'line') {
    for (let i = 0; i < n; i++) {
      const px = pts[2 * i], py = pts[2 * i + 1];
      if (!Number.isFinite(px) || px < box.x - 20 || px > box.x + box.w + 20 || py < box.y - 20 || py > box.y + box.h + 20) continue;
      drawSymbol(p, s.symbol, px, py, s.symbolSize, s.color, s.symbolFill === 'solid');
    }
  }
  return pts;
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

export function drawSymbol(p: Painter, shape: SymbolShape, x: number, y: number, size: number, color: string, solid: boolean): void {
  const r = size / 2;
  const fill = solid ? color : '#fff';
  const stroke: Stroke = { color, width: Math.max(1, size / 8) };
  switch (shape) {
    case 'circle': p.circle(x, y, r, fill, stroke); break;
    case 'square': p.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, fill, stroke); break;
    case 'diamond': p.polygon([x, y - r * 1.15, x + r * 1.15, y, x, y + r * 1.15, x - r * 1.15, y], fill, stroke); break;
    case 'triangle': p.polygon([x, y - r * 1.15, x + r, y + r * 0.6, x - r, y + r * 0.6], fill, stroke); break;
    case 'triangleDown': p.polygon([x, y + r * 1.15, x + r, y - r * 0.6, x - r, y - r * 0.6], fill, stroke); break;
    case 'star': {
      const pts: number[] = [];
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const rr = k % 2 ? r * 0.5 : r * 1.2;
        pts.push(x + rr * Math.cos(a), y + rr * Math.sin(a));
      }
      p.polygon(pts, fill, stroke);
      break;
    }
    case 'cross': p.polyline([x - r, y - r, x + r, y + r, NaN, NaN, x - r, y + r, x + r, y - r], { ...stroke, width: Math.max(1.2, size / 6) }); break;
    case 'plus': p.polyline([x - r, y, x + r, y, NaN, NaN, x, y - r, x, y + r], { ...stroke, width: Math.max(1.2, size / 6) }); break;
  }
}

// ---------------------------------------------------------------- legenda

function drawLegend(p: Painter, g: Graph, layer: Layer, box: Rect, resolve: Resolver): Rect | null {
  const items = layer.series.filter((s) => s.visible && s.name && resolve(s));
  if (items.length === 0) return null;
  const font: Font = { family: g.fontFamily, size: g.fontSize * 0.8 };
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
    if (s.kind !== 'scatter') p.polyline([x0, cy, x1, cy], { color: s.color, width: s.lineWidth, dash: dashFor(s.lineStyle, s.lineWidth) });
    if (s.kind !== 'line') drawSymbol(p, s.symbol, (x0 + x1) / 2, cy, Math.min(s.symbolSize, font.size * 0.8), s.color, s.symbolFill === 'solid');
    drawRich(p, s.name, x1 + pad, cy, font, BLACK, 'left', 'middle');
  });
  return { x, y, w, h };
}
