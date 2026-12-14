/**
 * Operações sobre colunas: derivada, integral e convolução. Sem DOM.
 */
import { fft, nextPow2 } from './fft';
import { _t } from './i18n';

/** Índices dos pontos com x e y válidos. */
function validRows(x: ArrayLike<number>, y: ArrayLike<number>): number[] {
  const rows: number[] = [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) rows.push(i);
  return rows;
}

/** Erro se o x dos pontos usados não for estritamente crescente ou estritamente decrescente. */
function checkMonotonic(x: ArrayLike<number>, rows: number[]): void {
  const sign = Math.sign(x[rows[1]] - x[rows[0]]);
  for (let k = 1; k < rows.length; k++) {
    if (sign === 0 || Math.sign(x[rows[k]] - x[rows[k - 1]]) !== sign) {
      throw new Error(_t('a coluna X precisa ser sempre crescente (ou sempre decrescente), sem repetir valores (linha {0})', rows[k] + 1));
    }
  }
}

/**
 * Derivada numérica, de segunda ordem também com passo variável: em cada ponto, a da parábola que
 * passa por ele e pelos vizinhos (nas pontas, pelos três primeiros ou últimos). Devolve um valor por
 * linha; NaN onde falta x ou y, e os pontos vizinhos se ligam por cima do buraco.
 */
export function derivative(x: ArrayLike<number>, y: ArrayLike<number>, order: 1 | 2 = 1): Float64Array {
  const rows = validRows(x, y);
  const n = rows.length;
  if (n < order + 1) throw new Error(_t('são necessários pelo menos {0} pontos', order + 1));
  checkMonotonic(x, rows);
  const out = new Float64Array(Math.min(x.length, y.length)).fill(NaN);
  for (let k = 0; k < n; k++) {
    if (n === 2) { out[rows[k]] = (y[rows[1]] - y[rows[0]]) / (x[rows[1]] - x[rows[0]]); continue; }
    // os três pontos da parábola: centrados em k, ou encostados na ponta
    const m = Math.min(Math.max(k, 1), n - 2);
    const i0 = rows[m - 1], i1 = rows[m], i2 = rows[m + 1];
    const h1 = x[i1] - x[i0], h2 = x[i2] - x[i1];
    const s1 = (y[i1] - y[i0]) / h1, s2 = (y[i2] - y[i1]) / h2;
    const curve = (s2 - s1) / (h1 + h2); // coeficiente de x² da parábola
    out[rows[k]] = order === 2 ? 2 * curve : s1 + curve * (2 * x[rows[k]] - x[i0] - x[i1]);
  }
  return out;
}

export interface IntegralOptions {
  from?: number | null;
  to?: number | null;
  /** `line`: desconta a reta que liga o primeiro ao último ponto usado. */
  baseline?: 'zero' | 'line';
}

export interface Integral {
  /** A integral acumulada até cada linha; NaN nas linhas fora da conta. */
  cumulative: Float64Array;
  area: number;
  /** ∫|y|: o que está abaixo da linha de base soma em vez de descontar. */
  absArea: number;
  from: number;
  to: number;
  n: number;
}

/** Integral pela regra dos trapézios. */
export function integrate(x: ArrayLike<number>, y: ArrayLike<number>, opts: IntegralOptions = {}): Integral {
  const lo = opts.from ?? -Infinity, hi = opts.to ?? Infinity;
  const rows = validRows(x, y).filter((i) => x[i] >= lo && x[i] <= hi);
  if (rows.length < 2) throw new Error(_t('são necessários pelo menos 2 pontos no intervalo'));
  checkMonotonic(x, rows);
  const first = rows[0], last = rows[rows.length - 1];
  const slope = opts.baseline === 'line' ? (y[last] - y[first]) / (x[last] - x[first]) : 0;
  const base = opts.baseline === 'line' ? (i: number) => y[first] + slope * (x[i] - x[first]) : () => 0;
  const cumulative = new Float64Array(Math.min(x.length, y.length)).fill(NaN);
  cumulative[first] = 0;
  let area = 0, absArea = 0;
  for (let k = 1; k < rows.length; k++) {
    const i = rows[k - 1], j = rows[k];
    const h = x[j] - x[i], a = y[i] - base(i), b = y[j] - base(j);
    area += (h * (a + b)) / 2;
    // cruzando a base, são dois triângulos; senão, o mesmo trapézio
    absArea += Math.abs(h) * (a * b < 0 ? (a * a + b * b) / (2 * (Math.abs(a) + Math.abs(b))) : Math.abs(a + b) / 2);
    cumulative[j] = area;
  }
  return { cumulative, area, absArea, from: x[first], to: x[last], n: rows.length };
}

/** Os valores de um sinal sem as células vazias do fim; vazia no meio é erro. */
export function signal(values: ArrayLike<number>): number[] {
  let n = values.length;
  while (n > 0 && !Number.isFinite(values[n - 1])) n--;
  const out = Array.from({ length: n }, (_, i) => values[i]);
  const hole = out.findIndex((v) => !Number.isFinite(v));
  if (hole >= 0) throw new Error(_t('há uma célula vazia ou inválida no meio dos dados (linha {0})', hole + 1));
  return out;
}

/** Acima disto (produto dos tamanhos), a convolução vai pela FFT. */
const DIRECT_LIMIT = 4e6;

/** Convolução linear (a∗b)[n] = Σ a[k]·b[n − k], com na + nb − 1 pontos. */
export function convolve(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const na = a.length, nb = b.length;
  if (!na || !nb) throw new Error(_t('os dois sinais precisam ter pontos'));
  const out = new Float64Array(na + nb - 1);
  if (na * nb <= DIRECT_LIMIT) {
    for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) out[i + j] += a[i] * b[j];
    return out;
  }
  const N = nextPow2(out.length);
  const pa = new Float64Array(N), pb = new Float64Array(N);
  pa.set(a); pb.set(b);
  const A = fft(pa, null), B = fft(pb, null);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    re[k] = A.re[k] * B.re[k] - A.im[k] * B.im[k];
    im[k] = A.re[k] * B.im[k] + A.im[k] * B.re[k];
  }
  out.set(fft(re, im, true).re.subarray(0, out.length));
  return out;
}

/** O trecho da convolução que acompanha `a`, com a resposta centrada no meio dela. */
export function centered(full: Float64Array, na: number, nb: number): Float64Array {
  const start = Math.floor((nb - 1) / 2);
  return full.slice(start, start + na);
}
