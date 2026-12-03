/**
 * Trajetórias 2D: cor segundo o tempo, setas de sentido, marcas de começo e fim e a moldura com a
 * mesma escala nos dois eixos. Sem DOM.
 */
import { colorIndex, colorRange, colorTable, type RGB } from '../core/colormap';
import type { Series, TimeColor } from './model';
import type { Painter, Stroke } from './painter';
import type { Rect, SeriesData } from './render';

export const hex = (c: RGB): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export interface TimeScale { lo: number; hi: number; table: RGB[] }

/** Tempo de cada ponto de uma curva (o número da linha, se não há coluna). */
export const timesOf = (d: SeriesData): ArrayLike<number> => d.t ?? Array.from({ length: d.x.length }, (_, i) => i + 1);

/** Cores de uma curva segundo o tempo; null se ela tem uma cor só. */
export const seriesScale = (s: Series, t: ArrayLike<number>): TimeScale | null =>
  s.trajectory?.color ? timeScale(s.trajectory.color, t) : null;

export function timeScale(c: TimeColor, t: ArrayLike<number>): TimeScale {
  const [lo, hi] = colorRange(t, c.min, c.max, false);
  return { lo, hi, table: colorTable(c.palette, 0, c.reverse) };
}

/** Cor do instante `t`; sem valor, cinza. */
export function timeColor(s: TimeScale, t: number): string {
  const k = colorIndex(t, s.lo, s.hi, false, s.table.length);
  return k < 0 ? '#808080' : hex(s.table[k]);
}

/**
 * Linha cuja cor muda ao longo dela: cada trecho tem a cor do instante do meio, e trechos seguidos
 * da mesma cor saem numa só poligonal (arquivo vetorial menor). `pts` em pixels; NaN interrompe.
 */
export function drawTimeLine(p: Painter, pts: ArrayLike<number>, t: ArrayLike<number>, s: TimeScale, width: number): void {
  let run: number[] = [], color = '';
  const flush = () => {
    if (run.length >= 4) p.polyline(run, { color, width, cap: 'round' });
    run = [];
  };
  for (let i = 1; 2 * i + 1 < pts.length; i++) {
    const x0 = pts[2 * i - 2], y0 = pts[2 * i - 1], x1 = pts[2 * i], y1 = pts[2 * i + 1];
    if (![x0, y0, x1, y1].every(Number.isFinite)) { flush(); continue; }
    const c = timeColor(s, (t[i - 1] + t[i]) / 2);
    if (c !== color || run.length === 0) {
      flush();
      color = c;
      run = [x0, y0];
    }
    run.push(x1, y1);
  }
  flush();
}

export interface ArrowSpot {
  x: number;
  y: number;
  /** Direção do movimento, em radianos (coordenadas da tela). */
  angle: number;
  /** Índice do ponto em que o trecho termina. */
  i: number;
}

/**
 * `n` posições igualmente espaçadas ao longo do comprimento desenhado (só os trechos com o meio
 * dentro da moldura contam, para as setas continuarem visíveis depois de um zoom). `length` troca o
 * comprimento na tela por outro (em 3D, o do espaço: as setas não andam quando a caixa gira).
 */
export function arrowSpots(pts: ArrayLike<number>, box: Rect, n: number, length?: (i: number) => number): ArrowSpot[] {
  const segs: { i: number; len: number }[] = [];
  let total = 0;
  for (let i = 1; 2 * i + 1 < pts.length; i++) {
    const x0 = pts[2 * i - 2], y0 = pts[2 * i - 1], x1 = pts[2 * i], y1 = pts[2 * i + 1];
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    if (!(mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h)) continue;
    const drawn = Math.hypot(x1 - x0, y1 - y0);
    const len = length ? length(i) : drawn;
    if (!(drawn > 0 && len > 0)) continue;
    segs.push({ i, len });
    total += len;
  }
  const out: ArrowSpot[] = [];
  let k = 0, before = 0;
  for (let a = 0; a < n && segs.length; a++) {
    const at = (total * (a + 1)) / (n + 1);
    while (k < segs.length - 1 && before + segs[k].len < at) before += segs[k++].len;
    const { i, len } = segs[k];
    const u = Math.min(1, Math.max(0, (at - before) / len));
    const x0 = pts[2 * i - 2], y0 = pts[2 * i - 1], x1 = pts[2 * i], y1 = pts[2 * i + 1];
    out.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u, angle: Math.atan2(y1 - y0, x1 - x0), i });
  }
  return out;
}

/** Cor de uma seta: a do instante do trecho em que ela está, ou a da curva. */
export const arrowColor = (s: Series, a: ArrowSpot, t: ArrayLike<number>, scale: TimeScale | null): string =>
  scale ? timeColor(scale, (t[a.i - 1] + t[a.i]) / 2) : s.color;

/** Ponta de seta no ponto `a`, proporcional à espessura da linha. */
export function drawArrow(p: Painter, a: ArrowSpot, lineWidth: number, color: string): void {
  const L = 8 + 2.5 * lineWidth;
  const corner = (d: number, turn: number) => [a.x + d * Math.cos(a.angle + turn), a.y + d * Math.sin(a.angle + turn)];
  p.polygon([...corner(L * 0.6, 0), ...corner(L * 0.65, 2.45), ...corner(L * 0.15, Math.PI), ...corner(L * 0.65, -2.45)], color, { color, width: 0.6 });
}

/** Marcas de começo (círculo) e fim (quadrado), nos primeiro e último pontos desenhados. */
export function drawEndMarks(p: Painter, s: Series, pts: ArrayLike<number>, t: ArrayLike<number>, scale: TimeScale | null): void {
  if (!s.trajectory?.ends) return;
  let first = -1, last = -1;
  for (let i = 0; 2 * i + 1 < pts.length; i++) {
    if (!Number.isFinite(pts[2 * i]) || !Number.isFinite(pts[2 * i + 1])) continue;
    if (first < 0) first = i;
    last = i;
  }
  if (first < 0) return;
  const r = Math.max(4, s.symbolSize * 0.65);
  const edge: Stroke = { color: scale ? '#000000' : s.color, width: 1.4 };
  p.circle(pts[2 * first], pts[2 * first + 1], r, scale ? timeColor(scale, t[first]) : '#ffffff', edge);
  const h = r * 0.9;
  p.rect(pts[2 * last] - h, pts[2 * last + 1] - h, 2 * h, 2 * h, scale ? timeColor(scale, t[last]) : s.color, edge);
}

/** Setas de sentido e marcas de começo e fim, por cima da curva (vista plana). */
export function drawTrajectoryMarks(p: Painter, s: Series, pts: ArrayLike<number>, t: ArrayLike<number>, scale: TimeScale | null, box: Rect): void {
  if (!s.trajectory) return;
  for (const a of arrowSpots(pts, box, s.trajectory.arrows)) drawArrow(p, a, s.lineWidth, arrowColor(s, a, t, scale));
  drawEndMarks(p, s, pts, t, scale);
}

/** Menor fração do espaço disponível que um lado da moldura com escala igual ocupa sozinho. */
export const MIN_SIDE = 0.35;

/**
 * Moldura com a mesma escala (px por unidade) nos dois eixos: encolhe, centrada, no sentido que
 * sobra. Se um lado ficaria estreito demais e a faixa daquele eixo é automática, a faixa se alarga.
 */
export function equalScale(box: Rect, xr: [number, number], yr: [number, number], autoX: boolean, autoY: boolean):
  { box: Rect; xr: [number, number]; yr: [number, number] } {
  const dx = Math.abs(xr[1] - xr[0]), dy = Math.abs(yr[1] - yr[0]);
  if (!(dx > 0 && dy > 0)) return { box, xr, yr };
  const k = Math.min(box.w / dx, box.h / dy);
  let w = k * dx, h = k * dy;
  const widen = (r: [number, number], span: number): [number, number] => {
    const c = (r[0] + r[1]) / 2, half = (Math.sign(r[1] - r[0]) * span) / 2;
    return [c - half, c + half];
  };
  if (autoX && w < MIN_SIDE * box.w) { w = MIN_SIDE * box.w; xr = widen(xr, w / k); }
  if (autoY && h < MIN_SIDE * box.h) { h = MIN_SIDE * box.h; yr = widen(yr, h / k); }
  return { box: { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }, xr, yr };
}
