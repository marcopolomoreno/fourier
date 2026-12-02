/**
 * Modelos prontos para o ajuste não linear, com estimativas iniciais automáticas, e o modelo
 * definido pelo usuário a partir de uma expressão.
 */
import { compile, FUNCTION_NAMES } from '../expr';
import { voigtFwhm, voigtProfile } from '../special';
import { polyFit } from './linear';
import { propagate, type NonlinearSpec } from './nonlinear';

export interface Model extends NonlinearSpec {
  id: string;
  /** Valores iniciais estimados dos dados. */
  guess(x: Float64Array, y: Float64Array): number[];
}

const SQ2PI = Math.sqrt(2 * Math.PI);
const FWHM_G = 2 * Math.sqrt(2 * Math.LN2);

function sorted(x: Float64Array, y: Float64Array) {
  const idx = Array.from(x.keys()).sort((a, b) => x[a] - x[b]);
  return { x: Float64Array.from(idx, (i) => x[i]), y: Float64Array.from(idx, (i) => y[i]) };
}

/** Linha de base, posição, altura e largura a meia altura de um pico (positivo ou negativo). */
export function peakGuess(xIn: Float64Array, yIn: Float64Array) {
  const { x, y } = sorted(xIn, yIn);
  const n = x.length;
  const m = Math.max(1, Math.floor(n / 10));
  const edges = [...y.slice(0, m), ...y.slice(n - m)].sort((a, b) => a - b);
  const y0 = edges[Math.floor(edges.length / 2)];
  let ip = 0;
  for (let i = 1; i < n; i++) if (Math.abs(y[i] - y0) > Math.abs(y[ip] - y0)) ip = i;
  const h = y[ip] - y0;
  const half = Math.abs(h) / 2;
  let il = ip, ir = ip;
  while (il > 0 && Math.abs(y[il] - y0) > half) il--;
  while (ir < n - 1 && Math.abs(y[ir] - y0) > half) ir++;
  let fwhm = x[ir] - x[il];
  if (!(fwhm > 0)) fwhm = (x[n - 1] - x[0]) / 10 || 1;
  return { y0, xc: x[ip], h, fwhm };
}

function derivedPeak(area: (p: number[]) => number, fwhm: (p: number[]) => number, height: (p: number[]) => number) {
  return (p: number[], cov: number[][]) => [
    { name: 'FWHM', ...propagate(fwhm, p, cov) },
    { name: 'Área', ...propagate(area, p, cov) },
    { name: 'Altura', ...propagate(height, p, cov) },
  ];
}

export const MODELS: Model[] = [
  {
    id: 'gauss',
    model: 'Gaussiana',
    formula: 'y = y0 + A·exp(−(x − xc)² / (2σ²))',
    names: ['y0', 'A', 'xc', 'σ'],
    f: (x, p) => p[0] + p[1] * Math.exp(-((x - p[2]) ** 2) / (2 * p[3] * p[3])),
    guess(x, y) { const g = peakGuess(x, y); return [g.y0, g.h, g.xc, g.fwhm / FWHM_G]; },
    derived: derivedPeak((p) => p[1] * Math.abs(p[3]) * SQ2PI, (p) => FWHM_G * Math.abs(p[3]), (p) => p[1]),
  },
  {
    id: 'lorentz',
    model: 'Lorentziana',
    formula: 'y = y0 + A / (1 + 4(x − xc)²/w²)',
    names: ['y0', 'A', 'xc', 'w'],
    f: (x, p) => p[0] + p[1] / (1 + (4 * (x - p[2]) ** 2) / (p[3] * p[3])),
    guess(x, y) { const g = peakGuess(x, y); return [g.y0, g.h, g.xc, g.fwhm]; },
    derived: derivedPeak((p) => (p[1] * Math.PI * Math.abs(p[3])) / 2, (p) => Math.abs(p[3]), (p) => p[1]),
  },
  {
    id: 'voigt',
    model: 'Voigt',
    formula: 'y = y0 + A·V(x − xc; wG, wL)   (A = área; wG, wL = larguras a meia altura)',
    names: ['y0', 'A', 'xc', 'wG', 'wL'],
    f: (x, p) => p[0] + p[1] * voigtProfile(x - p[2], p[3], p[4]),
    guess(x, y) {
      const g = peakGuess(x, y);
      const w = g.fwhm / 1.6;
      return [g.y0, g.h / voigtProfile(0, w, w), g.xc, w, w];
    },
    derived: derivedPeak((p) => p[1], (p) => voigtFwhm(p[3], p[4]), (p) => p[1] * voigtProfile(0, p[3], p[4])),
  },
  {
    id: 'expdec',
    model: 'Exponencial',
    formula: 'y = y0 + A·exp(−x/τ)',
    names: ['y0', 'A', 'τ'],
    f: (x, p) => p[0] + p[1] * Math.exp(-x / p[2]),
    guess(xIn, yIn) {
      const { x, y } = sorted(xIn, yIn);
      const n = x.length;
      const y0 = y[n - 1];
      const span = x[n - 1] - x[0] || 1;
      // reta em ln|y − y0| com os pontos longe da assíntota
      const lx: number[] = [], ly: number[] = [];
      const sgn = Math.sign(y[0] - y0) || 1;
      for (let i = 0; i < n - 1; i++) {
        const d = (y[i] - y0) * sgn;
        if (d > 0) { lx.push(x[i]); ly.push(Math.log(d)); }
      }
      if (lx.length >= 2) {
        try {
          const f = polyFit(lx, ly, 1);
          const slope = f.params[1].value;
          if (slope < 0) return [y0, sgn * Math.exp(f.params[0].value), -1 / slope];
        } catch { /* usa o palpite simples */ }
      }
      return [y0, y[0] - y0, span / 3];
    },
    derived: (p, cov) => [{ name: 'Meia-vida', ...propagate((q) => q[2] * Math.LN2, p, cov) }],
  },
  {
    id: 'sine',
    model: 'Seno',
    formula: 'y = y0 + A·sin(2π·f·x + φ)',
    names: ['y0', 'A', 'f', 'φ'],
    f: (x, p) => p[0] + p[1] * Math.sin(2 * Math.PI * p[2] * x + p[3]),
    guess: (x, y) => sineGuess(x, y, false),
    derived: (p, cov) => [{ name: 'Período', ...propagate((q) => 1 / q[2], p, cov) }],
  },
  {
    id: 'dampedsine',
    model: 'Seno amortecido',
    formula: 'y = y0 + A·exp(−x/τ)·sin(2π·f·x + φ)',
    names: ['y0', 'A', 'τ', 'f', 'φ'],
    f: (x, p) => p[0] + p[1] * Math.exp(-x / p[2]) * Math.sin(2 * Math.PI * p[3] * x + p[4]),
    guess(x, y) {
      const [y0, A, f, ph] = sineGuess(x, y, true);
      let x0 = Infinity, x1 = -Infinity;
      for (const v of x) { x0 = Math.min(x0, v); x1 = Math.max(x1, v); }
      return [y0, A, (x1 - x0) / 2 || 1, f, ph];
    },
    derived: (p, cov) => [{ name: 'Período', ...propagate((q) => 1 / q[3], p, cov) }],
  },
  {
    id: 'power',
    model: 'Potência',
    formula: 'y = A·x^b',
    names: ['A', 'b'],
    f: (x, p) => p[0] * Math.pow(x, p[1]),
    guess(x, y) {
      const lx: number[] = [], ly: number[] = [];
      for (let i = 0; i < x.length; i++) if (x[i] > 0 && y[i] > 0) { lx.push(Math.log(x[i])); ly.push(Math.log(y[i])); }
      if (lx.length >= 2) {
        try { const f = polyFit(lx, ly, 1); return [Math.exp(f.params[0].value), f.params[1].value]; } catch { /* simples */ }
      }
      return [1, 1];
    },
  },
];

/** Amplitude, frequência e fase iniciais pelos cruzamentos da média e uma busca de fase. */
function sineGuess(xIn: Float64Array, yIn: Float64Array, damped: boolean): number[] {
  const { x, y } = sorted(xIn, yIn);
  const n = x.length;
  let mean = 0;
  for (const v of y) mean += v;
  mean /= n;
  let ymin = Infinity, ymax = -Infinity;
  for (const v of y) { ymin = Math.min(ymin, v); ymax = Math.max(ymax, v); }
  let A = (ymax - ymin) / 2;
  if (damped) {
    const m = Math.max(2, Math.floor(n / 8));
    let a = 0;
    for (let i = 0; i < m; i++) a = Math.max(a, Math.abs(y[i] - mean));
    A = a || A;
  }
  let crossings = 0;
  for (let i = 1; i < n; i++) if ((y[i - 1] - mean) * (y[i] - mean) < 0) crossings++;
  const span = x[n - 1] - x[0] || 1;
  const f = Math.max(crossings, 1) / (2 * span);
  let best = 0, bestS = Infinity;
  for (let k = 0; k < 24; k++) {
    const ph = (k * Math.PI) / 12;
    let s = 0;
    for (let i = 0; i < n; i++) s += (y[i] - mean - A * Math.sin(2 * Math.PI * f * x[i] + ph)) ** 2;
    if (s < bestS) { bestS = s; best = ph; }
  }
  return [mean, A, f, best];
}

export function modelById(id: string): Model | undefined {
  return MODELS.find((m) => m.id === id);
}

/**
 * Modelo a partir de uma expressão do usuário em `x` (ou outro nome de variável independente).
 * Os parâmetros são os demais nomes, na ordem em que aparecem.
 */
export function userModel(expr: string, xName = 'x'): Model {
  const c = compile(expr);
  if (!c.vars.includes(xName)) throw new Error(`a expressão não usa a variável ${xName}`);
  const names = c.vars.filter((v) => v !== xName && !FUNCTION_NAMES.has(v));
  if (names.length === 0) throw new Error('a expressão não tem parâmetros para ajustar');
  const fn = c.bind([xName, ...names]);
  const buf = new Float64Array(names.length + 1);
  return {
    id: 'user',
    model: 'Função do usuário',
    formula: `y = ${expr}`,
    names,
    f: (x, p) => { buf[0] = x; for (let i = 0; i < names.length; i++) buf[i + 1] = p[i]; return fn(buf); },
    guess: () => names.map(() => 1),
  };
}
