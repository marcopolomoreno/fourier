/**
 * Estatística: descritiva, correlação de Pearson, correlação cruzada e autocorrelação.
 */
import { fft, nextPow2 } from './fft';
import type { ReportTable } from './project';
import { studentTwoTailed } from './special';
import { _t } from './i18n';

export interface Descriptive {
  n: number;
  missing: number;
  mean: number;
  sd: number;        // desvio padrão amostral (n − 1)
  se: number;        // erro padrão da média
  variance: number;
  min: number;
  max: number;
  range: number;
  sum: number;
  median: number;
  q1: number;
  q3: number;
  skewness: number;
  kurtosis: number;  // excesso de curtose
}

/** Quantil por interpolação linear entre as estatísticas de ordem (como QUARTIL.INC do Excel). */
export function quantile(sortedVals: ArrayLike<number>, q: number): number {
  const n = sortedVals.length;
  if (n === 0) return NaN;
  const h = (n - 1) * q;
  const lo = Math.floor(h), hi = Math.ceil(h);
  return sortedVals[lo] + (h - lo) * (sortedVals[hi] - sortedVals[lo]);
}

export function descriptive(values: ArrayLike<number>): Descriptive {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) v.push(values[i]);
  const n = v.length;
  const missing = values.length - n;
  const sum = v.reduce((s, a) => s + a, 0);
  const mean = n ? sum / n : NaN;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const a of v) { const d = a - mean; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
  const variance = n > 1 ? m2 / (n - 1) : NaN;
  const sd = Math.sqrt(variance);
  const s = v.slice().sort((a, b) => a - b);
  // assimetria e curtose amostrais corrigidas (as mesmas do Excel)
  const skewness = n > 2 ? ((n / ((n - 1) * (n - 2))) * m3) / sd ** 3 : NaN;
  const kurtosis = n > 3
    ? ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * (m4 / sd ** 4) - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3))
    : NaN;
  return {
    n, missing, mean, sd, se: sd / Math.sqrt(n), variance,
    min: n ? s[0] : NaN, max: n ? s[n - 1] : NaN, range: n ? s[n - 1] - s[0] : NaN, sum,
    median: quantile(s, 0.5), q1: quantile(s, 0.25), q3: quantile(s, 0.75),
    skewness, kurtosis,
  };
}

/** Os dois blocos do relatório descritivo: título e medidas (rótulo e campo). */
const DESCRIPTIVE_BLOCKS: [string, [string, keyof Descriptive][]][] = [
  [_t('Posição'), [['N', 'n'], [_t('Vazias'), 'missing'], [_t('Mínimo'), 'min'], ['Q1', 'q1'], [_t('Mediana'), 'median'], ['Q3', 'q3'], [_t('Máximo'), 'max']]],
  [_t('Média e dispersão'), [[_t('Média'), 'mean'], [_t('DP'), 'sd'], [_t('EP'), 'se'], [_t('Soma'), 'sum'], [_t('Amplitude##range'), 'range'], [_t('Assimetria'), 'skewness'], [_t('Curtose'), 'kurtosis']]],
];

/** Tabelas do relatório descritivo: uma medida por linha, uma coluna de valores para cada coluna de dados. */
export function descriptiveTables(columns: { name: string; values: ArrayLike<number> }[]): ReportTable[] {
  const stats = columns.map((c) => descriptive(c.values));
  return DESCRIPTIVE_BLOCKS.map(([title, measures]) => ({
    title,
    header: [_t('Medida'), ...columns.map((c) => c.name)],
    rows: measures.map(([label, key]) => [label, ...stats.map((d) => d[key])]),
  }));
}

export interface Pearson { r: number; r2: number; n: number; t: number; p: number }

/** Coeficiente de correlação de Pearson e valor-p bilateral (H0: ρ = 0). Ignora pares com NaN. */
export function pearson(xIn: ArrayLike<number>, yIn: ArrayLike<number>): Pearson {
  const x: number[] = [], y: number[] = [];
  for (let i = 0; i < Math.min(xIn.length, yIn.length); i++) {
    if (Number.isFinite(xIn[i]) && Number.isFinite(yIn[i])) { x.push(xIn[i]); y.push(yIn[i]); }
  }
  const n = x.length;
  if (n < 3) throw new Error(_t('são necessários pelo menos 3 pares válidos'));
  const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  if (sxx === 0 || syy === 0) throw new Error(_t('uma das colunas é constante: a correlação não está definida'));
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  const df = n - 2;
  const t = Math.abs(r) === 1 ? Infinity : r * Math.sqrt(df / (1 - r * r));
  const p = Math.abs(r) === 1 ? 0 : studentTwoTailed(t, df);
  return { r, r2: r * r, n, t, p };
}

export type CorrNormalization = 'coef' | 'nenhuma' | 'imparcial';

export interface CorrOptions {
  /** Subtrai as médias antes (padrão: true). */
  removeMean?: boolean;
  /**
   * 'coef': divide por √(Σa²·Σb²), o pico da autocorrelação vale 1 (padrão);
   * 'imparcial': divide pelo número de termos de cada atraso; 'nenhuma': soma pura.
   */
  normalization?: CorrNormalization;
  /** Maior atraso (em amostras) a devolver; padrão: todos. */
  maxLag?: number;
}

export interface Correlation { lags: Int32Array; values: Float64Array }

/**
 * Correlação cruzada R_ab(m) = Σ_n a[n + m]·b[n], para m de −(nb − 1) a na − 1.
 * Atraso positivo: o sinal `a` vem depois de `b`. Calculada por FFT.
 */
export function crossCorrelation(aIn: ArrayLike<number>, bIn: ArrayLike<number>, opts: CorrOptions = {}): Correlation {
  const a = Float64Array.from(aIn), b = Float64Array.from(bIn);
  const na = a.length, nb = b.length;
  if (na < 2 || nb < 2) throw new Error(_t('são necessários pelo menos 2 pontos em cada coluna'));
  for (const v of [a, b]) for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) throw new Error(_t('as colunas não podem ter células vazias ou inválidas'));
  if (opts.removeMean ?? true) {
    for (const v of [a, b]) {
      const m = v.reduce((s, x) => s + x, 0) / v.length;
      for (let i = 0; i < v.length; i++) v[i] -= m;
    }
  }
  const N = nextPow2(na + nb - 1);
  const A = new Float64Array(N), B = new Float64Array(N);
  A.set(a); B.set(b);
  const FA = fft(A, null), FB = fft(B, null);
  // A · conj(B)
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    re[k] = FA.re[k] * FB.re[k] + FA.im[k] * FB.im[k];
    im[k] = FA.im[k] * FB.re[k] - FA.re[k] * FB.im[k];
  }
  const c = fft(re, im, true).re; // c[m] para m ≥ 0; c[N + m] para m < 0
  const maxPos = Math.min(na - 1, opts.maxLag ?? Infinity);
  const maxNeg = Math.min(nb - 1, opts.maxLag ?? Infinity);
  const len = maxNeg + maxPos + 1;
  const lags = new Int32Array(len), values = new Float64Array(len);
  const norm = opts.normalization ?? 'coef';
  let denom = 1;
  if (norm === 'coef') {
    const ea = a.reduce((s, x) => s + x * x, 0), eb = b.reduce((s, x) => s + x * x, 0);
    denom = Math.sqrt(ea * eb);
    if (denom === 0) throw new Error(_t('um dos sinais é constante (ou nulo): a correlação normalizada não está definida'));
  }
  for (let i = 0; i < len; i++) {
    const m = i - maxNeg;
    let v = m >= 0 ? c[m] : c[N + m];
    if (norm === 'coef') v /= denom;
    else if (norm === 'imparcial') v /= Math.min(na, nb + m) - Math.max(0, m);
    lags[i] = m;
    values[i] = v;
  }
  return { lags, values };
}

export function autocorrelation(a: ArrayLike<number>, opts: CorrOptions = {}): Correlation {
  return crossCorrelation(a, a, opts);
}

export interface Histogram { centers: Float64Array; counts: Float64Array; edges: Float64Array; binWidth: number }

/** Folga, em fração da largura, para um valor que cai na borda não escorregar pelo arredondamento. */
const EDGE_SLACK = 1e-9;
export const MAX_BINS = 10000;

/**
 * Número de intervalos e faixa para intervalos de largura `width`. Sem `from`, começam num múltiplo
 * da largura; sem `to`, vão até o maior valor. O último fica inteiro, mesmo que passe de `to`.
 */
export function binsByWidth(values: ArrayLike<number>, width: number, from?: number, to?: number): { bins: number; range: [number, number] } {
  if (!(width > 0 && Number.isFinite(width))) throw new Error(_t('a largura do intervalo deve ser maior que zero'));
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) { min = Math.min(min, values[i]); max = Math.max(max, values[i]); }
  if (min > max) throw new Error(_t('a coluna não tem valores'));
  const lo = from ?? Math.floor(min / width + EDGE_SLACK) * width;
  const hi = to ?? max;
  if (hi < lo || (to !== undefined && hi === lo)) throw new Error(_t('não há faixa entre o começo e o fim dos intervalos'));
  const q = (hi - lo) / width;
  const bins = Math.max(1, Math.ceil(q - EDGE_SLACK * Math.max(1, q)));
  if (!(bins <= MAX_BINS)) throw new Error(_t('largura pequena demais: passaria de {0} intervalos', MAX_BINS));
  return { bins, range: [lo, lo + bins * width] };
}

/** Histograma com `bins` intervalos iguais (padrão: regra de Sturges). */
export function histogram(values: ArrayLike<number>, bins?: number, range?: [number, number]): Histogram {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) v.push(values[i]);
  if (v.length === 0) throw new Error(_t('a coluna não tem valores'));
  const k = bins ?? Math.max(1, Math.ceil(Math.log2(v.length) + 1));
  let [lo, hi] = range ?? v.reduce<[number, number]>((r, x) => [Math.min(r[0], x), Math.max(r[1], x)], [Infinity, -Infinity]);
  if (lo === hi) { lo -= 0.5; hi += 0.5; }
  const w = (hi - lo) / k;
  const counts = new Float64Array(k);
  for (const x of v) {
    if (x < lo - w * EDGE_SLACK || x > hi + w * EDGE_SLACK) continue;
    counts[Math.max(0, Math.min(k - 1, Math.floor((x - lo) / w + EDGE_SLACK)))]++;
  }
  const edges = Float64Array.from({ length: k + 1 }, (_, i) => lo + i * w);
  const centers = Float64Array.from({ length: k }, (_, i) => lo + (i + 0.5) * w);
  return { centers, counts, edges, binWidth: w };
}
