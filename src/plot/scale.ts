/** Escalas, ticks e números dos eixos. */
import type { Axis } from './model';

export interface Ticks { major: number[]; minor: number[]; step: number }

const NICE = [1, 2, 2.5, 5, 10];

export function niceStep(span: number, target: number): number {
  const raw = span / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  const m = NICE.find((n) => f <= n * 1.0000001) ?? 10;
  return m * p;
}

/** Faixa automática: arredonda para fora até o próximo tick (linear) ou década (log). */
export function autoRange(lo: number, hi: number, log: boolean): [number, number] {
  if (log) {
    if (!(lo > 0) || !(hi > 0)) return [1, 10];
    let a = Math.pow(10, Math.floor(Math.log10(lo) + 1e-9));
    let b = Math.pow(10, Math.ceil(Math.log10(hi) - 1e-9));
    if (a === b) { a /= 10; b *= 10; }
    return [a, b];
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
  if (lo === hi) {
    const d = lo === 0 ? 1 : Math.abs(lo) * 0.1;
    return [lo - d, hi + d];
  }
  const step = niceStep(hi - lo, 5);
  return [Math.floor(lo / step + 1e-9) * step, Math.ceil(hi / step - 1e-9) * step];
}

export function ticksFor(ax: Axis, lo: number, hi: number, lengthPx: number): Ticks {
  if (ax.scale === 'log') return logTicks(lo, hi, lengthPx);
  const target = Math.max(2, Math.min(10, Math.round(lengthPx / 90)));
  let step = ax.step && ax.step > 0 ? ax.step : niceStep(hi - lo, target);
  if ((hi - lo) / step > 200) step = niceStep(hi - lo, target);
  const major: number[] = [];
  const eps = step * 1e-9;
  const start = Math.ceil((lo - eps) / step);
  for (let k = start; k * step <= hi + eps; k++) major.push(cleanZero(k * step));
  const minor: number[] = [];
  const nm = Math.max(0, Math.min(9, ax.minor));
  if (nm > 0) {
    const ms = step / (nm + 1);
    for (let k = Math.ceil((lo - eps) / ms); k * ms <= hi + eps; k++) {
      const v = k * ms;
      if (Math.abs(v / step - Math.round(v / step)) > 1e-6) minor.push(v);
    }
  }
  return { major, minor, step };
}

const cleanZero = (v: number) => (Math.abs(v) < 1e-12 * Math.max(1, Math.abs(v)) ? 0 : v);

function logTicks(lo: number, hi: number, lengthPx: number): Ticks {
  const a = Math.floor(Math.log10(lo) + 1e-9), b = Math.ceil(Math.log10(hi) - 1e-9);
  const decades = Math.max(1, b - a);
  const every = Math.max(1, Math.ceil(decades / Math.max(2, lengthPx / 60)));
  const major: number[] = [], minor: number[] = [];
  for (let e = a; e <= b; e++) {
    const v = Math.pow(10, e);
    if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9) && (e - a) % every === 0) major.push(v);
    if (every === 1) for (let m = 2; m <= 9; m++) { const u = m * v; if (u > lo && u < hi) minor.push(u); }
  }
  return { major, minor, step: 0 };
}

/**
 * Número de um tick como texto rico (`^{…}` para expoentes): 0.5, 1.25, 2×10^{-4}, 10^{3}.
 * `step` define as casas decimais (todos os números do eixo com as mesmas casas).
 */
export function tickLabel(v: number, step: number, log: boolean, comma: boolean): string {
  const dec = (s: string) => (comma ? s.replace('.', ',') : s);
  if (log) {
    const e = Math.round(Math.log10(v));
    if (Math.abs(v - Math.pow(10, e)) < 1e-9 * v) {
      if (e >= -2 && e <= 3) return dec(String(Number(v.toPrecision(6))));
      return `10^{${e < 0 ? '−' + -e : e}}`;
    }
    return dec(String(Number(v.toPrecision(6))));
  }
  if (v === 0) return '0';
  const mag = Math.max(Math.abs(v), Math.abs(step));
  if (mag >= 1e5 || mag < 1e-3) {
    const e = Math.floor(Math.log10(Math.abs(v)) + 1e-12);
    const p = Math.pow(10, e);
    const decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(Math.abs(step) / p) + 1e-9)));
    const ms = (v / p).toFixed(decimals).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    const sign = ms.startsWith('-') ? '−' : '';
    return `${sign}${dec(ms.replace('-', ''))}×10^{${e < 0 ? '−' + -e : e}}`;
  }
  const decimals = Math.max(0, Math.min(10, -Math.floor(Math.log10(Math.abs(step)) + 1e-9)));
  // passos como 2,5 pedem uma casa a mais
  const extra = Math.abs(step / Math.pow(10, -decimals) - Math.round(step / Math.pow(10, -decimals))) > 1e-6 ? 1 : 0;
  const s = v.toFixed(decimals + extra);
  return (s.startsWith('-') ? '−' : '') + dec(s.replace('-', ''));
}

/** Mapa linear (ou log) de [lo, hi] para [a, b] em pixels. */
export function mapper(lo: number, hi: number, a: number, b: number, log: boolean) {
  if (log) {
    const l0 = Math.log10(lo), l1 = Math.log10(hi);
    const k = (b - a) / (l1 - l0);
    return { to: (v: number) => a + (Math.log10(v) - l0) * k, from: (p: number) => Math.pow(10, l0 + (p - a) / k) };
  }
  const k = (b - a) / (hi - lo);
  return { to: (v: number) => a + (v - lo) * k, from: (p: number) => lo + (p - a) / k };
}
