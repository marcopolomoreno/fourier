/**
 * Mapas de cor: montagem da grade a partir de três colunas (X, Y, Z), faixa e escala de cores,
 * paletas e amostragem da grade (um índice de cor por pixel). Sem DOM.
 */
import { _t } from './i18n';


export type RGB = [number, number, number];

/** Grade retangular: coordenadas crescentes e os valores linha a linha (`z[j * x.length + i]`). */
export interface MapGrid {
  x: Float64Array;
  y: Float64Array;
  /** NaN = célula sem valor. */
  z: Float64Array;
}

export const MAX_CELLS = 4_000_000;

/** Valores distintos em ordem crescente; diferenças de arredondamento contam como o mesmo valor. */
function distinct(values: number[]): Float64Array {
  const s = Float64Array.from(values).sort();
  const tol = (s[s.length - 1] - s[0]) * 1e-7;
  const out: number[] = [];
  for (const v of s) if (!out.length || v - out[out.length - 1] > tol) out.push(v);
  return Float64Array.from(out);
}

/** Índice do valor de `c` (crescente) mais próximo de `v`. */
function nearest(c: Float64Array, v: number): number {
  let a = 0, b = c.length - 1;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (c[m] <= v) a = m; else b = m;
  }
  return v - c[a] <= c[b] - v ? a : b;
}

/**
 * Monta a grade a partir de três colunas, em qualquer ordem de linhas. O espaçamento pode ser
 * irregular, mas os pontos precisam cair num reticulado (pelo menos metade das células com valor).
 * Ponto repetido: vale o último.
 */
export function buildGrid(x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>): MapGrid {
  const n = Math.min(x.length, y.length, z.length);
  const rows: number[] = [];
  for (let k = 0; k < n; k++) if (Number.isFinite(x[k]) && Number.isFinite(y[k])) rows.push(k);
  if (rows.length === 0) throw new Error(_t('as colunas não têm pontos com X e Y numéricos'));
  const xs = distinct(rows.map((k) => x[k])), ys = distinct(rows.map((k) => y[k]));
  const nx = xs.length, ny = ys.length;
  if (nx < 2 || ny < 2) throw new Error(_t('um mapa precisa de pelo menos dois valores diferentes em X e em Y'));
  const cells = nx * ny;
  if (cells > 4 * rows.length) {
    throw new Error(_t('os pontos não formam uma grade: há {0} valores de X e {1} de Y para {2} pontos', nx, ny, rows.length));
  }
  if (cells > MAX_CELLS) throw new Error(_t('a grade tem {0} × {1} células; o limite é de 4 milhões', nx, ny));
  const grid = new Float64Array(cells).fill(NaN);
  const seen = new Uint8Array(cells);
  let filled = 0;
  for (const k of rows) {
    const at = nearest(ys, y[k]) * nx + nearest(xs, x[k]);
    if (!seen[at]) { seen[at] = 1; filled++; }
    grid[at] = z[k];
  }
  if (filled < cells / 2) {
    throw new Error(_t('os pontos não formam uma grade: há {0} valores de X e {1} de Y para {2} pontos', nx, ny, rows.length));
  }
  return { x: xs, y: ys, z: grid };
}

/** Bordas das células: a meio caminho entre os pontos; as de fora, meio espaçamento além. */
function edges(c: Float64Array): [number, number] {
  const n = c.length;
  return [c[0] - (c[1] - c[0]) / 2, c[n - 1] + (c[n - 1] - c[n - 2]) / 2];
}

/**
 * Faixa de uma coordenada coberta pelo mapa: dos pontos (cores interpoladas) ou das bordas das
 * células. Em escala log a parte não positiva fica de fora.
 */
export function gridExtent(c: Float64Array, smooth: boolean, log = false): [number, number] {
  const [lo, hi] = smooth ? [c[0], c[c.length - 1]] : edges(c);
  if (!log || lo > 0) return [lo, hi];
  const first = c.find((v) => v > 0);
  return first !== undefined && hi > first ? [first, hi] : [1, 10];
}

/**
 * Faixa das cores: a fixada, ou a dos valores. Em log só valem os positivos e, no automático, no
 * máximo oito décadas abaixo do maior (caudas quase nulas não apagam o resto).
 */
export function colorRange(z: ArrayLike<number>, min: number | null, max: number | null, log: boolean): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < z.length; i++) {
    const v = z[i];
    if (!Number.isFinite(v) || (log && v <= 0)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (lo > hi) [lo, hi] = log ? [1, 10] : [0, 1];
  if (log) lo = Math.max(lo, hi * 1e-8);
  if (min !== null && (!log || min > 0)) lo = min;
  if (max !== null && (!log || max > 0)) hi = max;
  if (!(hi > lo)) {
    if (log) hi = lo * 10;
    else hi = lo + (Math.abs(lo) || 1) * 0.1;
  }
  return [lo, hi];
}

// ---------------------------------------------------------------- paletas

export type PaletteName = 'fire' | 'gray' | 'viridis' | 'bluered';

export const PALETTE_LABEL: Record<PaletteName, string> = {
  fire: _t('Fogo (branco, amarelo, vermelho, preto)'),
  gray: _t('Cinza (branco a preto)'),
  viridis: _t('Viridis (roxo a amarelo)'),
  bluered: _t('Azul, branco, vermelho'),
};

const STOPS: Record<PaletteName, [number, string][]> = {
  fire: [[0, '#ffffff'], [0.15, '#ffff99'], [0.3, '#ffee00'], [0.5, '#ff8800'], [0.67, '#e60000'], [0.84, '#800000'], [1, '#140000']],
  gray: [[0, '#ffffff'], [1, '#000000']],
  viridis: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725']
    .map((c, i): [number, string] => [i / 9, c]),
  bluered: [[0, '#2166ac'], [0.17, '#67a9cf'], [0.33, '#d1e5f0'], [0.5, '#ffffff'], [0.67, '#fddbc7'], [0.83, '#ef8a62'], [1, '#b2182b']],
};

const rgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** Cor da paleta na posição `t` (0–1). */
export function paletteColor(name: PaletteName, t: number, reverse = false): RGB {
  const stops = STOPS[name] ?? STOPS.fire;
  const u = Math.min(1, Math.max(0, reverse ? 1 - t : t));
  let k = 1;
  while (k < stops.length - 1 && stops[k][0] < u) k++;
  const [a, ca] = stops[k - 1], [b, cb] = stops[k];
  const f = b > a ? (u - a) / (b - a) : 0;
  const p = rgb(ca), q = rgb(cb);
  return [0, 1, 2].map((i) => Math.round(p[i] + (q[i] - p[i]) * f)) as RGB;
}

export const MAX_LEVELS = 100;
/** Cores do modo contínuo (sobra um índice para o branco das células sem valor). */
const CONTINUOUS = 255;

/** Tabela de cores, da mais baixa à mais alta: `levels` faixas, ou contínua (0 ou 1). */
export function colorTable(name: PaletteName, levels: number, reverse = false): RGB[] {
  const n = levels >= 2 ? Math.min(MAX_LEVELS, Math.round(levels)) : CONTINUOUS;
  return Array.from({ length: n }, (_, k) => paletteColor(name, k / (n - 1), reverse));
}

/** Índice (0 a n−1) da cor do valor; fora da faixa vale a cor da ponta. −1 = sem valor. */
export function colorIndex(v: number, lo: number, hi: number, log: boolean, n: number): number {
  if (!Number.isFinite(v)) return -1;
  const t = log ? (v > 0 ? Math.log(v / lo) / Math.log(hi / lo) : 0) : (v - lo) / (hi - lo);
  return Math.min(n - 1, Math.max(0, Math.floor(t * n + 1e-9)));
}

// ---------------------------------------------------------------- amostragem

interface At { a: number; b: number; t: number }

/**
 * Onde a coordenada `v` cai: interpolando, entre os pontos `a` e `b` (peso `t` para `b`); por
 * células, a célula que a contém (`a` = `b`). null = fora do mapa.
 */
function locate(c: Float64Array, v: number, smooth: boolean): At | null {
  const n = c.length;
  const [lo, hi] = smooth ? [c[0], c[n - 1]] : edges(c);
  const tol = (hi - lo) * 1e-9;
  if (!(v >= lo - tol && v <= hi + tol)) return null;
  let a = 0, b = n - 1;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (c[m] <= v) a = m; else b = m;
  }
  const t = Math.min(1, Math.max(0, (v - c[a]) / (c[b] - c[a])));
  if (smooth) return { a, b, t };
  const k = t < 0.5 ? a : b;
  return { a: k, b: k, t: 0 };
}

function mix(g: MapGrid, i: At, j: At): number {
  const nx = g.x.length;
  const z00 = g.z[j.a * nx + i.a];
  if (i.a === i.b && j.a === j.b) return z00;
  // ponto exatamente numa linha da grade não depende do vizinho (que pode estar vazio)
  const row = (r: number) => (i.t === 0 ? g.z[r * nx + i.a] : i.t === 1 ? g.z[r * nx + i.b] : g.z[r * nx + i.a] * (1 - i.t) + g.z[r * nx + i.b] * i.t);
  return j.t === 0 ? row(j.a) : j.t === 1 ? row(j.b) : row(j.a) * (1 - j.t) + row(j.b) * j.t;
}

/** Valor do mapa no ponto (x, y); NaN fora dele. */
export function valueAt(g: MapGrid, x: number, y: number, smooth: boolean): number {
  const i = locate(g.x, x, smooth), j = locate(g.y, y, smooth);
  return i && j ? mix(g, i, j) : NaN;
}

/**
 * Índices de cor de uma imagem: `px` é o X de cada coluna de pixels e `py` o Y de cada linha (de
 * cima para baixo). `n` cores; o índice `n` marca pixel sem valor.
 */
export function sampleIndices(
  g: MapGrid, px: ArrayLike<number>, py: ArrayLike<number>,
  o: { lo: number; hi: number; log: boolean; n: number; smooth: boolean },
): Uint8Array {
  const w = px.length, h = py.length;
  const out = new Uint8Array(w * h).fill(o.n);
  const cols = Array.from({ length: w }, (_, c) => locate(g.x, px[c], o.smooth));
  for (let r = 0; r < h; r++) {
    const j = locate(g.y, py[r], o.smooth);
    if (!j) continue;
    for (let c = 0; c < w; c++) {
      const i = cols[c];
      if (!i) continue;
      const k = colorIndex(mix(g, i, j), o.lo, o.hi, o.log, o.n);
      if (k >= 0) out[r * w + c] = k;
    }
  }
  return out;
}
