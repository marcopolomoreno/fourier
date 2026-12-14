/**
 * FFT complexa (radix-2 no lugar; Bluestein para N qualquer) e espectro de sinais reais.
 */
import { _t } from './i18n';


/** FFT no lugar, N potência de 2. `inverse` não divide por N. */
function fftRadix2(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  // fatores de giro calculados diretamente (sem recorrência, que acumula erro em N grande)
  const half0 = n >> 1;
  const twr = new Float64Array(half0), twi = new Float64Array(half0);
  for (let k = 0; k < half0; k++) {
    twr[k] = Math.cos((2 * Math.PI * k) / n);
    twi[k] = sign * Math.sin((2 * Math.PI * k) / n);
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const stride = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const cr = twr[k * stride], ci = twi[k * stride];
        const a = i + k, b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

const isPow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;
export const nextPow2 = (n: number) => { let p = 1; while (p < n) p <<= 1; return p; };

/**
 * DFT de qualquer tamanho: X_k = Σ x_j e^{∓2πi jk/N}. Devolve arrays novos.
 * `inverse` usa o sinal + e divide por N.
 */
export function fft(reIn: ArrayLike<number>, imIn: ArrayLike<number> | null, inverse = false): { re: Float64Array; im: Float64Array } {
  const n = reIn.length;
  const re = Float64Array.from(reIn);
  const im = imIn ? Float64Array.from(imIn) : new Float64Array(n);
  if (n <= 1) return { re, im };
  if (isPow2(n)) fftRadix2(re, im, inverse);
  else bluestein(re, im, inverse);
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  return { re, im };
}

function bluestein(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  const m = nextPow2(2 * n - 1);
  const s = inverse ? 1 : -1;
  // chirp w_k = e^{s·iπk²/n}; k² mod 2n evita perda de precisão para k grande
  const cr = new Float64Array(n), ci = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const a = (s * Math.PI * ((k * k) % (2 * n))) / n;
    cr[k] = Math.cos(a); ci[k] = Math.sin(a);
  }
  const ar = new Float64Array(m), ai = new Float64Array(m);
  for (let k = 0; k < n; k++) {
    ar[k] = re[k] * cr[k] - im[k] * ci[k];
    ai[k] = re[k] * ci[k] + im[k] * cr[k];
  }
  const br = new Float64Array(m), bi = new Float64Array(m);
  br[0] = cr[0]; bi[0] = -ci[0];
  for (let k = 1; k < n; k++) {
    br[k] = br[m - k] = cr[k];
    bi[k] = bi[m - k] = -ci[k];
  }
  fftRadix2(ar, ai, false);
  fftRadix2(br, bi, false);
  for (let i = 0; i < m; i++) {
    const r = ar[i] * br[i] - ai[i] * bi[i];
    ai[i] = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = r;
  }
  fftRadix2(ar, ai, true);
  for (let k = 0; k < n; k++) {
    const r = ar[k] / m, i = ai[k] / m;
    re[k] = r * cr[k] - i * ci[k];
    im[k] = r * ci[k] + i * cr[k];
  }
}

export type WindowName = 'retangular' | 'hann' | 'hamming' | 'blackman';

export function windowValues(name: WindowName, n: number): Float64Array {
  const w = new Float64Array(n).fill(1);
  if (name === 'retangular' || n < 2) return w;
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / (n - 1);
    if (name === 'hann') w[i] = 0.5 - 0.5 * Math.cos(t);
    else if (name === 'hamming') w[i] = 0.54 - 0.46 * Math.cos(t);
    else w[i] = 0.42 - 0.5 * Math.cos(t) + 0.08 * Math.cos(2 * t);
  }
  return w;
}

export interface Spectrum {
  freq: Float64Array;
  amplitude: Float64Array; // amplitude de pico de cada componente (unilateral)
  power: Float64Array;     // amplitude²
  phase: Float64Array;     // radianos
  re: Float64Array;
  im: Float64Array;
  dt: number;
}

export interface SpectrumOptions {
  window?: WindowName;
  /** Subtrai a média antes (remove a componente DC). */
  removeMean?: boolean;
  /** Completa com zeros até a próxima potência de 2. */
  zeroPad?: boolean;
}

/**
 * Espectro unilateral de um sinal real amostrado. `t` são os tempos (espaçamento uniforme,
 * conferido) ou um número com o passo dt. A amplitude é corrigida pelo ganho coerente da janela:
 * um cosseno de amplitude A aparece com pico A.
 */
export function spectrum(t: ArrayLike<number> | number, y: ArrayLike<number>, opts: SpectrumOptions = {}): Spectrum {
  const n = y.length;
  if (n < 2) throw new Error(_t('são necessários pelo menos 2 pontos'));
  const dt = typeof t === 'number' ? t : uniformStep(t);
  const win = windowValues(opts.window ?? 'retangular', n);
  let mean = 0;
  if (opts.removeMean) { for (let i = 0; i < n; i++) mean += y[i]; mean /= n; }
  let gain = 0;
  for (let i = 0; i < n; i++) gain += win[i];
  gain /= n;
  const N = opts.zeroPad ? nextPow2(n) : n;
  const x = new Float64Array(N);
  for (let i = 0; i < n; i++) x[i] = (y[i] - mean) * win[i];
  const X = fft(x, null);
  const half = Math.floor(N / 2) + 1;
  const freq = new Float64Array(half), amplitude = new Float64Array(half), power = new Float64Array(half), phase = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    freq[k] = k / (N * dt);
    const mag = Math.hypot(X.re[k], X.im[k]) / (n * gain);
    const twoSided = k === 0 || (N % 2 === 0 && k === N / 2) ? 1 : 2;
    amplitude[k] = mag * twoSided;
    power[k] = amplitude[k] ** 2;
    phase[k] = Math.atan2(X.im[k], X.re[k]);
  }
  return { freq, amplitude, power, phase, re: X.re.slice(0, half), im: X.im.slice(0, half), dt };
}

/** Passo de amostragem; erro se os pontos não forem igualmente espaçados (tolerância 1%). */
export function uniformStep(t: ArrayLike<number>): number {
  const n = t.length;
  if (n < 2) throw new Error(_t('são necessários pelo menos 2 pontos'));
  const dt = (t[n - 1] - t[0]) / (n - 1);
  if (!(dt > 0)) throw new Error(_t('a coluna X precisa ser crescente'));
  for (let i = 1; i < n; i++) {
    if (Math.abs(t[i] - t[i - 1] - dt) > 0.01 * Math.abs(dt)) {
      throw new Error(_t('os pontos não são igualmente espaçados (linha {0}); a FFT exige passo constante', i + 1));
    }
  }
  return dt;
}
