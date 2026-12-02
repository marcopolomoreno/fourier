/**
 * Funções especiais: gama, beta e gama incompletas (valores-p), erf e o perfil de Voigt.
 */
import { fft } from './fft';

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** ln Γ(x), x > 0 (Lanczos, g = 7). */
export function lgamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Gama incompleta regularizada inferior P(a, x). */
export function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let sum = 1 / a, del = sum, ap = a;
    for (let n = 0; n < 1000; n++) {
      ap += 1; del *= x / ap; sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-16) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
  }
  return 1 - gammaQcf(a, x);
}

/** Q(a, x) = 1 − P(a, x) por fração contínua (Lentz), para x ≥ a + 1. */
function gammaQcf(a: number, x: number): number {
  const tiny = 1e-300;
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

export function erf(x: number): number {
  if (x === 0) return 0;
  const v = x * x < 1.5 ? gammaP(0.5, x * x) : 1 - gammaQcf(0.5, x * x);
  return x > 0 ? v : -v;
}

export function erfc(x: number): number {
  if (x < 0.5) return 1 - erf(x);
  return gammaQcf(0.5, x * x);
}

/** Beta incompleta regularizada I_x(a, b). */
export function betaI(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function betacf(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 1000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return h;
}

/** P(|T| > |t|) para a distribuição t de Student com `df` graus de liberdade. */
export function studentTwoTailed(t: number, df: number): number {
  return betaI(df / 2, 0.5, df / (df + t * t));
}

/** Quantil bilateral da t de Student: t tal que P(|T| > t) = alpha (bissecção). */
export function studentQuantile(alpha: number, df: number): number {
  let lo = 0, hi = 1;
  while (studentTwoTailed(hi, df) > alpha) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (studentTwoTailed(mid, df) > alpha) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** P(F > f) para a distribuição F(d1, d2). */
export function fTail(f: number, d1: number, d2: number): number {
  if (!(f > 0)) return 1;
  return betaI(d2 / 2, d1 / 2, d2 / (d2 + d1 * f));
}

// ---------- Faddeeva w(z) = e^{-z²} erfc(-iz), algoritmo de Weideman (1994), N = 32 ----------

const W_N = 32;
const W_L = Math.sqrt(W_N / Math.SQRT2);
let wCoef: Float64Array | null = null;

function weidemanCoefficients(): Float64Array {
  const M = 2 * W_N, M2 = 2 * M;
  const f = new Float64Array(M2); // f[0] = 0; f[1..] para k = −M+1 … M−1
  for (let j = 1; j < M2; j++) {
    const k = j - M;
    const t = W_L * Math.tan((k * Math.PI) / M / 2);
    f[j] = Math.exp(-t * t) * (W_L * W_L + t * t);
  }
  const shift = (v: Float64Array) => { const o = new Float64Array(M2); for (let i = 0; i < M2; i++) o[i] = v[(i + M) % M2]; return o; };
  // f é par: a FFT é real e par; os coeficientes do polinômio são os harmônicos 1…N
  const X = fft(shift(f), null).re;
  const c = new Float64Array(W_N);
  for (let n = 0; n < W_N; n++) c[n] = X[n + 1] / M2; // coeficiente de Z^n
  return c;
}

/** w(z) para Im z ≥ 0. Devolve [Re, Im]. */
export function faddeeva(x: number, y: number): [number, number] {
  wCoef ??= weidemanCoefficients();
  // Z = (L + iz)/(L − iz), com iz = −y + ix
  const nr = W_L - y, ni = x;      // L + iz
  const dr = W_L + y, di = -x;     // L − iz
  const dd = dr * dr + di * di;
  const zr = (nr * dr + ni * di) / dd, zi = (ni * dr - nr * di) / dd;
  // p(Z) por Horner
  let pr = 0, pi = 0;
  for (let n = W_N - 1; n >= 0; n--) {
    const r = pr * zr - pi * zi + wCoef[n];
    pi = pr * zi + pi * zr; pr = r;
  }
  // 1/(L − iz) e 1/(L − iz)²
  const ir = dr / dd, ii = -di / dd;
  const i2r = ir * ir - ii * ii, i2i = 2 * ir * ii;
  const s = 1 / Math.sqrt(Math.PI);
  return [2 * (pr * i2r - pi * i2i) + s * ir, 2 * (pr * i2i + pi * i2r) + s * ii];
}

const FWHM_G = 2 * Math.sqrt(2 * Math.LN2);

/**
 * Perfil de Voigt normalizado (área 1) em x, com larguras a meia altura gaussiana `wG` e
 * lorentziana `wL`.
 */
export function voigtProfile(x: number, wG: number, wL: number): number {
  const sigma = Math.abs(wG) / FWHM_G;
  const gamma = Math.abs(wL) / 2;
  if (sigma < 1e-12 * (gamma || 1)) return gamma / (Math.PI * (x * x + gamma * gamma));
  if (gamma === 0) return Math.exp(-(x * x) / (2 * sigma * sigma)) / (sigma * Math.sqrt(2 * Math.PI));
  const k = sigma * Math.SQRT2;
  return faddeeva(x / k, gamma / k)[0] / (sigma * Math.sqrt(2 * Math.PI));
}

/** Largura a meia altura aproximada do Voigt (Olivero e Longbothum, 0,02%). */
export function voigtFwhm(wG: number, wL: number): number {
  return 0.5346 * Math.abs(wL) + Math.sqrt(0.2166 * wL * wL + wG * wG);
}
