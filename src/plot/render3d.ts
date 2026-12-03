/**
 * Camada 3D: a caixa com grade nas faces do fundo, os três eixos e as curvas (x, y, z), em projeção
 * ortográfica. Tudo vetorial; as curvas são desenhadas do trecho mais distante para o mais próximo.
 * Sem DOM.
 */
import { drawRich, drawSymbol, richWidth } from './draw';
import { fontSizes, textFont, type Axis, type Graph, type Layer, type Series, type View3D } from './model';
import { dashFor, type Painter, type Stroke } from './painter';
import { backSides, camera, clipSegment, project, type Vec3 } from './projection';
import type { Rect, Resolver, SeriesData } from './render';
import { autoRange, tickLabel, ticksFor, type Ticks } from './scale';
import { arrowColor, arrowSpots, drawArrow, drawEndMarks, MIN_SIDE, seriesScale, timeColor, timesOf, type TimeScale } from './trajectory';

export type Axis3 = 'x' | 'y' | 'z';

export interface View3dGeom {
  azimuth: number;
  elevation: number;
  zRange: [number, number];
  /** Eixos desenhados: a aresta [x0, y0, x1, y1] e os retângulos dos números e do título. */
  axes: { axis: Axis3; edge: [number, number, number, number]; rects: Rect[] }[];
}

export interface Drawn3d {
  ranges: [[number, number], [number, number], [number, number]];
  /** Pontos de cada curva na tela (NaN fora da caixa ou sem valor). */
  seriesPx: Map<string, Float64Array>;
  seriesT: Map<string, ArrayLike<number>>;
  view: View3dGeom;
  /** Até onde vão a caixa e os rótulos à direita, em qualquer giro em torno de z. */
  right: number;
}

const BLACK = '#000';
const GRID = '#d0d0d0';
const EDGE = '#8a8a8a';
const SHADOW = '#b4b4b4';
const TICK = 6, MINOR = 3;
/** Trechos em que, no máximo, uma curva longa é partida para a ordem de profundidade. */
const CHUNKS = 1500;
/** Quanto setas e símbolos avançam na ordem de profundidade, para a própria linha não os cobrir. */
const BIAS = 0.03;

interface Dataset { s: Series; d: SeriesData; n: number }

const axesOf = (layer: Layer, view: View3D): [Axis, Axis, Axis] => [layer.xAxis, layer.yAxis, view.zAxis];

/** Faixa de um eixo: a fixada pelo usuário ou a dos pontos, arredondada. */
function range3(ax: Axis, sets: Dataset[], k: number): [number, number] {
  if (ax.min !== null && ax.max !== null && ax.max !== ax.min) return [ax.min, ax.max];
  let lo = Infinity, hi = -Infinity;
  for (const { d, n } of sets) {
    for (let i = 0; i < n; i++) {
      const v = [d.x[i], d.y[i], d.z![i]];
      if (!v.every(Number.isFinite)) continue;
      lo = Math.min(lo, v[k]);
      hi = Math.max(hi, v[k]);
    }
  }
  const r = lo <= hi ? autoRange(lo, hi, false) : ([0, 1] as [number, number]);
  if (ax.min !== null) r[0] = ax.min;
  if (ax.max !== null) r[1] = ax.max;
  return r[0] < r[1] ? r : autoRange(r[0], r[0], false);
}

/**
 * Lados da caixa com a mesma escala nos três eixos: proporcionais às faixas, o maior valendo 1. Um
 * lado estreito demais com faixa automática alarga a faixa, como no plano (altera `ranges`).
 */
function equalSides(ranges: Drawn3d['ranges'], axes: Axis[]): Vec3 {
  const spans = ranges.map((r) => Math.abs(r[1] - r[0]));
  const max = Math.max(...spans);
  return ranges.map((r, a) => {
    const side = spans[a] / max;
    if (side >= MIN_SIDE || axes[a].min !== null || axes[a].max !== null) return side;
    const c = (r[0] + r[1]) / 2, half = (MIN_SIDE * max) / 2;
    ranges[a] = [c - half, c + half];
    return MIN_SIDE;
  }) as Vec3;
}

const overlaps = (a: Rect, b: Rect, m = 2) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;

/** `beside`: há algo à direita da caixa (barras de cores), e o conjunto fica centrado. */
export function draw3d(g: Graph, layer: Layer, p: Painter, resolve: Resolver, area: Rect, beside = false): Drawn3d {
  const view = layer.view3d!;
  const fs = fontSizes(g);
  const gap = fs.ticks * 0.35;
  const axes = axesOf(layer, view);
  const fonts = axes.map((a) => ({ ticks: textFont(g, 'ticks', a.tickFont), title: textFont(g, 'title', a.titleFont) }));

  const sets: Dataset[] = [];
  for (const s of layer.series) {
    const d = s.visible ? resolve(s) : null;
    if (d?.z) sets.push({ s, d, n: Math.min(d.x.length, d.y.length, d.z.length) });
  }
  const ranges = [0, 1, 2].map((k) => range3(axes[k], sets, k)) as Drawn3d['ranges'];
  const side: Vec3 = layer.equalScale ? equalSides(ranges, axes) : [1, 1, 1];
  const half = side.map((v) => v / 2) as Vec3;

  // escala: constante enquanto a caixa gira em torno de z; sobra lugar para números e títulos
  const cam = camera(view.azimuth, view.elevation);
  const room = Math.max(...fonts.map((f) => f.ticks.size)) * 2 + Math.max(...fonts.map((f) => f.title.size)) * 1.2;
  const wide = Math.hypot(side[0], side[1]);
  const tall = wide * Math.abs(cam.forward[2]) + side[2] * Math.abs(cam.up[2]);
  const k = Math.max(10, Math.min((area.w - 2 * room) / wide, (area.h - 2 * room) / tall));
  const reach = (k * wide) / 2 + room * 0.6;
  const cx = area.x + area.w / 2 + (beside ? Math.max(0, area.w / 2 - reach) / 2 : 0), cy = area.y + area.h / 2;
  /** Ponto da caixa → [x, y] na tela e a profundidade. */
  const at = (q: Vec3): Vec3 => { const [r, u, f] = project(cam, q); return [cx + k * r, cy - k * u, f]; };
  /** Posição de um valor no eixo `a`: fração (0 a 1) e coordenada na caixa. */
  const frac = (v: number, a: number) => (v - ranges[a][0]) / (ranges[a][1] - ranges[a][0]);
  const unit = (v: number, a: number) => (frac(v, a) - 0.5) * side[a];
  const within = (u: number, a: number) => Math.abs(u) <= half[a] + 1e-9;

  const back = backSides(cam).map((v, a) => Math.sign(v) * half[a]) as Vec3;
  const ticks: Ticks[] = [];
  const ends = (axis: number, fixed: Vec3): [Vec3, Vec3] => {
    const a: Vec3 = [...fixed], b: Vec3 = [...fixed];
    a[axis] = -half[axis];
    b[axis] = half[axis];
    return [a, b];
  };

  // arestas que levam os eixos: x e y no chão, do lado da frente; z na vertical mais à esquerda
  const front = back.map((v) => -v) as Vec3;
  const zEdges: Vec3[] = [[back[0], front[1], 0], [front[0], back[1], 0]];
  const edgeFixed: Vec3[] = [
    [0, front[1], back[2]],
    [front[0], 0, back[2]],
    at(zEdges[1])[0] < at(zEdges[0])[0] - 0.5 ? zEdges[1] : zEdges[0],
  ];
  for (let a = 0; a < 3; a++) {
    const [q0, q1] = ends(a, edgeFixed[a]).map(at);
    const length = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
    ticks[a] = ticksFor(axes[a], ranges[a][0], ranges[a][1], length * 2);
  }

  // pontos de cada curva na caixa e na tela, e o trecho de cada segmento que cabe nela
  const curves = sets.map(({ s, d, n }) => {
    const cube: Vec3[] = [], screen: Vec3[] = [], inside: boolean[] = [];
    const cuts: ([number, number] | null)[] = [null];
    const pts = new Float64Array(2 * n);
    for (let i = 0; i < n; i++) {
      const q: Vec3 = [unit(d.x[i], 0), unit(d.y[i], 1), unit(d.z![i], 2)];
      cube.push(q);
      screen.push(at(q));
      inside.push(q.every(within));
      pts[2 * i] = inside[i] ? screen[i][0] : NaN;
      pts[2 * i + 1] = inside[i] ? screen[i][1] : NaN;
      if (i) cuts.push(cube[i - 1].every(Number.isFinite) && q.every(Number.isFinite) ? clipSegment(cube[i - 1], q, half) : null);
    }
    /** Ponto da caixa na fração `u` do segmento que termina em `i`. */
    const along = (i: number, u: number): Vec3 => { const a = cube[i - 1], b = cube[i]; return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]; };
    return { s, d, n, cube, screen, inside, cuts, pts, along };
  });

  // faces do fundo: grade e contorno
  for (let d = 0; d < 3; d++) {
    if (Math.abs(cam.forward[d]) < 1e-6) continue; // de perfil: vira uma linha
    const [i, j] = [0, 1, 2].filter((v) => v !== d);
    /** Canto da face, com os sinais `u` e `v` ao longo dos dois eixos dela. */
    const corner = (u: number, v: number): Vec3 => { const q: Vec3 = [0, 0, 0]; q[d] = back[d]; q[i] = u * half[i]; q[j] = v * half[j]; return q; };
    const segs: number[] = [];
    for (const [a, o] of [[i, j], [j, i]]) {
      if (!axes[a].grid) continue;
      for (const v of ticks[a].major) {
        const u = unit(v, a);
        if (!within(u, a)) continue;
        const q0: Vec3 = [0, 0, 0];
        q0[d] = back[d];
        q0[a] = u;
        const q1: Vec3 = [...q0];
        q0[o] = -half[o];
        q1[o] = half[o];
        const s = at(q0), e = at(q1);
        segs.push(s[0], s[1], e[0], e[1], NaN, NaN);
      }
    }
    if (segs.length) p.polyline(segs, { color: GRID, width: 0.8 });
    const outline = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)].flatMap((q) => at(q).slice(0, 2));
    p.polyline(outline, { color: EDGE, width: 0.8 });
  }

  // sombras: cada curva achatada nas faces do fundo
  for (let f = 0; view.shadows && f < 3; f++) {
    if (Math.abs(cam.forward[f]) < 1e-6) continue;
    const flat = (q: Vec3) => { const r: Vec3 = [...q]; r[f] = back[f]; return at(r); };
    for (const { s, n, cube, inside, cuts, along } of curves) {
      if (s.kind === 'scatter') {
        for (let i = 0; i < n; i++) {
          if (!inside[i]) continue;
          const [x, y] = flat(cube[i]);
          drawSymbol(p, s.symbol, x, y, s.symbolSize * 0.7, SHADOW, s.symbolFill === 'solid');
        }
        continue;
      }
      const segs: number[] = [];
      let last = -1;
      for (let i = 1; i < n; i++) {
        const cut = cuts[i];
        if (!cut) continue;
        if (last !== i - 1 || cut[0] > 0) {
          const q = flat(along(i, cut[0]));
          segs.push(NaN, NaN, q[0], q[1]);
        }
        const q = flat(along(i, cut[1]));
        segs.push(q[0], q[1]);
        last = cut[1] < 1 ? -1 : i;
      }
      if (segs.length) p.polyline(segs.slice(2), { color: SHADOW, width: Math.max(0.75, s.lineWidth * 0.6), cap: 'round' });
    }
  }

  // eixos: aresta preta, ticks, números e título, para fora da caixa
  const placed: Rect[] = [];
  const geomAxes: View3dGeom['axes'] = [];
  for (const a of [2, 0, 1]) {
    const ax = axes[a];
    const [q0, q1] = ends(a, edgeFixed[a]).map(at);
    const dx = q1[0] - q0[0], dy = q1[1] - q0[1];
    const length = Math.hypot(dx, dy);
    if (length < 24) continue; // apontando para o observador
    // normal da aresta na tela, para o lado de fora do desenho
    let nx = -dy / length, ny = dx / length;
    if (nx * ((q0[0] + q1[0]) / 2 - cx) + ny * ((q0[1] + q1[1]) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
    p.polyline([q0[0], q0[1], q1[0], q1[1]], { color: BLACK, width: g.axisWidth, cap: 'square' });
    const marks = (values: number[], len: number, stroke: Stroke) => {
      const inn = ax.ticks === 'out' ? 0 : len, out = ax.ticks === 'in' ? 0 : len;
      const segs: number[] = [];
      for (const v of values) {
        const u = frac(v, a);
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const x = q0[0] + dx * u, y = q0[1] + dy * u;
        segs.push(x - nx * inn, y - ny * inn, x + nx * out, y + ny * out, NaN, NaN);
      }
      if (segs.length) p.polyline(segs, stroke);
    };
    marks(ticks[a].major, TICK, { color: BLACK, width: g.axisWidth });
    marks(ticks[a].minor, MINOR, { color: BLACK, width: Math.max(0.75, g.axisWidth * 0.75) });

    const off = (ax.ticks === 'in' ? 0 : TICK) + gap;
    const align = nx > 0.35 ? 'left' : nx < -0.35 ? 'right' : 'center';
    const vAlign = ny > 0.35 ? 'top' : ny < -0.35 ? 'baseline' : 'middle';
    const rects: Rect[] = [];
    let extent = 0;
    for (const v of ticks[a].major) {
      const u = frac(v, a);
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const label = tickLabel(v, ticks[a].step, false, g.decimalComma);
      const font = fonts[a].ticks;
      const w = richWidth(p, label, font), h = font.size * 0.8;
      const x = q0[0] + dx * u + nx * off, y = q0[1] + dy * u + ny * off;
      const rect: Rect = {
        x: align === 'left' ? x : align === 'right' ? x - w : x - w / 2,
        y: vAlign === 'top' ? y : vAlign === 'baseline' ? y - h : y - h / 2,
        w, h,
      };
      extent = Math.max(extent, Math.abs(nx) * w + Math.abs(ny) * h);
      if (placed.some((r) => overlaps(r, rect))) continue; // nos cantos, dois eixos se encontram
      placed.push(rect);
      rects.push(rect);
      drawRich(p, label, x, y, font, BLACK, align, vAlign);
    }
    if (ax.title) {
      const titleFont = fonts[a].title;
      const d = off + extent + gap + titleFont.size * 0.6;
      const x = (q0[0] + q1[0]) / 2 + nx * d, y = (q0[1] + q1[1]) / 2 + ny * d;
      let angle = Math.atan2(dy, dx);
      if (angle >= Math.PI / 2 - 0.01) angle -= Math.PI;
      else if (angle < -Math.PI / 2 - 0.01) angle += Math.PI;
      const w = drawRich(p, ax.title, x, y, titleFont, BLACK, 'center', 'middle', angle);
      const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
      const bw = c * w + s * titleFont.size, bh = s * w + c * titleFont.size;
      rects.push({ x: x - bw / 2, y: y - bh / 2, w: bw, h: bh });
    }
    geomAxes.push({ axis: (['x', 'y', 'z'] as const)[a], edge: [q0[0], q0[1], q1[0], q1[1]], rects });
  }

  // curvas: tudo vira uma lista de pedaços com profundidade, desenhada de trás para a frente
  const items: { depth: number; draw: () => void }[] = [];
  const marks: (() => void)[] = [];
  const seriesPx = new Map<string, Float64Array>();
  const seriesT = new Map<string, ArrayLike<number>>();
  for (const { s, d, n, cube, screen, inside, cuts, pts, along } of curves) {
    const t = s.trajectory ? timesOf(d) : null;
    const scale: TimeScale | null = t ? seriesScale(s, t) : null;
    seriesPx.set(s.id, pts);
    if (t) seriesT.set(s.id, t);

    if (s.kind !== 'scatter') {
      const dash = dashFor(s.lineStyle, s.lineWidth);
      // tracejada de uma cor só não se parte: o traço recomeçaria a cada pedaço
      const cap = dash && !scale ? Infinity : Math.max(1, Math.ceil(n / CHUNKS));
      let run: number[] = [], color = '', depth = 0, count = 0, last = -1;
      const flush = () => {
        if (count) {
          const line = run, stroke: Stroke = { color, width: s.lineWidth, dash: scale ? undefined : dash, cap: scale || !dash ? 'round' : 'butt' };
          items.push({ depth: depth / count, draw: () => p.polyline(line, stroke) });
        }
        run = [];
        depth = count = 0;
        last = -1;
      };
      for (let i = 1; i < n; i++) {
        const cut = cuts[i];
        if (!cut) { flush(); continue; }
        const p0 = at(along(i, cut[0])), p1 = at(along(i, cut[1]));
        const c = scale ? timeColor(scale, (t![i - 1] + t![i]) / 2) : s.color;
        if (c !== color || count >= cap || last !== i - 1 || cut[0] > 0) flush();
        if (!count) { color = c; run = [p0[0], p0[1]]; }
        run.push(p1[0], p1[1]);
        depth += (p0[2] + p1[2]) / 2;
        count++;
        last = i;
        if (cut[1] < 1) flush();
      }
      flush();
    }
    if (s.kind === 'scatter' || s.kind === 'linesymbol') {
      for (let i = 0; i < n; i++) {
        if (!inside[i]) continue;
        const [x, y, depth] = screen[i];
        const c = scale ? timeColor(scale, t![i]) : s.color;
        items.push({ depth: depth - BIAS, draw: () => drawSymbol(p, s.symbol, x, y, s.symbolSize, c, s.symbolFill === 'solid') });
      }
    }
    if (s.trajectory && t) {
      const space = (i: number) => Math.hypot(cube[i][0] - cube[i - 1][0], cube[i][1] - cube[i - 1][1], cube[i][2] - cube[i - 1][2]);
      for (const spot of arrowSpots(pts, area, s.trajectory.arrows, space)) {
        const color = arrowColor(s, spot, t, scale);
        items.push({ depth: (screen[spot.i - 1][2] + screen[spot.i][2]) / 2 - BIAS, draw: () => drawArrow(p, spot, s.lineWidth, color) });
      }
      marks.push(() => drawEndMarks(p, s, pts, t, scale));
    }
  }
  items.sort((a, b) => b.depth - a.depth);
  for (const it of items) it.draw();
  // começo e fim ficam sempre à vista
  for (const m of marks) m();

  return { ranges, seriesPx, seriesT, right: Math.min(area.x + area.w, cx + reach), view: { azimuth: view.azimuth, elevation: view.elevation, zRange: ranges[2], axes: geomAxes } };
}
