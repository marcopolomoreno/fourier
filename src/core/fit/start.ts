/**
 * Valores iniciais para funções cujo significado dos parâmetros não se conhece (as do usuário).
 * O Levenberg–Marquardt só desce até o mínimo mais próximo, e numa oscilação uma frequência
 * inicial errada leva a um mínimo local. Aqui se fazem muitos ajustes curtos, a partir de pontos
 * sorteados nas escalas dos próprios dados (amplitude, intervalo de x, frequência dominante), e
 * fica o de menor χ². O sorteio tem semente fixa: os mesmos dados dão sempre o mesmo resultado.
 */
import { nonlinearFit, type NonlinearSpec } from './nonlinear';
import { cleanData } from './result';
import { _t } from '../i18n';

export interface SearchOptions {
  yErr?: ArrayLike<number> | null;
  fixed?: boolean[];
}

const MAX_POINTS = 1000;
/** Orçamento de avaliações do modelo na busca (alguns décimos de segundo). */
const BUDGET = 5e6;
const SHORT_ITER = 25;

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Frequência angular dominante: pico do periodograma (vale para x sem passo constante). */
export function dominantFrequency(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = x.length;
  const xs = Array.from(x).sort((a, b) => a - b);
  const span = xs[n - 1] - xs[0];
  if (!(span > 0)) return 1;
  const steps = xs.slice(1).map((v, i) => v - xs[i]).filter((d) => d > 0).sort((a, b) => a - b);
  const nyquist = Math.PI / steps[Math.floor(steps.length / 2)];
  let mean = 0;
  for (let i = 0; i < n; i++) mean += y[i];
  mean /= n;
  const first = Math.PI / span;
  const m = Math.min(2000, Math.max(1, Math.ceil((nyquist - first) / (first / 2))));
  let best = first, bestPower = -1;
  for (let k = 0; k <= m; k++) {
    const w = first + ((nyquist - first) * k) / m;
    let c = 0, s = 0;
    for (let i = 0; i < n; i++) {
      c += (y[i] - mean) * Math.cos(w * x[i]);
      s += (y[i] - mean) * Math.sin(w * x[i]);
    }
    const power = c * c + s * s;
    if (power > bestPower) { bestPower = power; best = w; }
  }
  return best;
}

/**
 * Valores iniciais completos: os dados em `init` são o ponto de partida; os `null` são procurados.
 * Sem nenhum `null`, devolve `init` como está.
 */
export function searchStart(spec: NonlinearSpec, xIn: ArrayLike<number>, yIn: ArrayLike<number>, init: (number | null)[], opts: SearchOptions = {}): number[] {
  const missing = init.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
  if (missing.length === 0) return init as number[];
  const fixed = opts.fixed ?? init.map(() => false);
  const held = missing.find((i) => fixed[i]);
  if (held !== undefined) throw new Error(_t('dê o valor de {0} para mantê-lo fixo', spec.names[held]));

  const clean = cleanData(xIn, yIn, opts.yErr);
  const total = clean.x.length;
  const stride = Math.max(1, Math.ceil(total / MAX_POINTS));
  const pick = (v: Float64Array) => (stride === 1 ? v : v.filter((_, i) => i % stride === 0));
  const x = pick(clean.x), y = pick(clean.y);
  const yErr = clean.w ? pick(clean.w).map((w) => 1 / Math.sqrt(w)) : null;
  const n = x.length;
  if (n === 0) throw new Error(_t('não há pontos válidos para ajustar'));

  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity, ymean = 0, norm = 0;
  for (let i = 0; i < n; i++) {
    xmin = Math.min(xmin, x[i]); xmax = Math.max(xmax, x[i]);
    ymin = Math.min(ymin, y[i]); ymax = Math.max(ymax, y[i]);
    ymean += y[i] / n;
    norm += yErr ? (y[i] / yErr[i]) ** 2 : y[i] ** 2;
  }
  const span = xmax - xmin || 1;
  const amp = (ymax - ymin) / 2 || 1;
  const omega = dominantFrequency(x, y);

  const rnd = random(20261205);
  const between = (a: number, b: number) => a + (b - a) * rnd();
  const logBetween = (a: number, b: number) => a * Math.pow(b / a, rnd());
  const signed = (v: number) => (rnd() < 0.25 ? -v : v);
  const families: (() => number)[] = [
    () => signed(logBetween(0.1, 10)),
    () => signed(logBetween(1e-3, 1e3)),
    () => signed(amp * logBetween(0.5, 2)),
    () => ymean,
    () => signed(logBetween(0.3, 10) / span),
    () => signed(logBetween(0.03, 1) * span),
    () => between(xmin, xmax),
    () => signed(omega * between(0.95, 1.05)),
    () => signed((omega / (2 * Math.PI)) * between(0.95, 1.05)),
    () => between(-Math.PI, Math.PI),
    () => omega * between(0, 1.5),
  ];
  const draw = () => families[Math.floor(rnd() * families.length)]();

  const nFree = fixed.filter((f) => !f).length;
  // mais parâmetros, mais combinações a tentar
  const more = Math.max(1, nFree / 3);
  const starts = Math.round(Math.min(500 * more, Math.max(60 * more, (BUDGET * more) / (n * (2 * nFree + 2) * 12))));
  // do melhor para o pior
  const found: { p: number[]; chi2: number }[] = [];
  for (let k = 0; k < starts; k++) {
    let p0: number[];
    if (k < starts / 2 || found.length === 0) {
      // o primeiro ponto é o mais simples: tudo 1
      p0 = init.map((v) => v ?? (k === 0 ? 1 : draw()));
    } else {
      // na segunda metade parte-se dos melhores, sorteando de novo de um a três parâmetros: o que
      // já está certo (a frequência, por exemplo, ou o primeiro de dois picos) se conserva
      p0 = found[Math.floor(rnd() * Math.min(8, found.length))].p.slice();
      for (let t = 1 + Math.floor(rnd() * 3); t > 0; t--) p0[missing[Math.floor(rnd() * missing.length)]] = draw();
    }
    try {
      const f = nonlinearFit(spec, x, y, p0, { yErr, fixed, maxIter: SHORT_ITER });
      if (!Number.isFinite(f.chi2)) continue;
      const at = found.findIndex((c) => c.chi2 > f.chi2);
      found.splice(at < 0 ? found.length : at, 0, { p: f.params.map((q) => q.value), chi2: f.chi2 });
    } catch { /* o modelo não existe neste ponto */ }
  }
  if (found.length === 0) throw new Error(_t('não achei valores iniciais em que a função possa ser calculada; informe-os na tabela'));

  const best = found[0];
  const limit = best.chi2 * (1 + 1e-6) + 1e-12 * norm;
  const chi2 = (p: number[]) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += ((y[i] - spec.f(x[i], p)) / (yErr ? yErr[i] : 1)) ** 2;
    return s;
  };
  const candidates = found.filter((c) => c.chi2 <= limit).sort((a, b) => cost(a.p) - cost(b.p));
  return simplest(candidates[0].p, missing, (p) => chi2(p) <= limit);
}

/** Quanto menor, mais simples de ler: valores pequenos e, de preferência, positivos. */
const cost = (p: number[]) => p.reduce((s, v) => s + (v < 0 ? -2 * v : v), 0);

/**
 * Soluções equivalentes — A·sin(w·x) = −A·sin(−w·x), fases a menos de 2π ou de π com a amplitude
 * trocada de sinal —: troca-se por uma mais simples enquanto a curva continuar a mesma (`same`).
 * Só mexe nos parâmetros procurados (`free`).
 */
function simplest(start: number[], free: number[], same: (p: number[]) => boolean): number[] {
  let p = start;
  const turn = 2 * Math.PI;
  for (let pass = 0; pass < 4; pass++) {
    const options: number[][] = [];
    const change = (edits: [number, number][]) => {
      const q = p.slice();
      for (const [i, v] of edits) q[i] = v;
      if (cost(q) < cost(p) - 1e-9) options.push(q);
    };
    for (const i of free) {
      change([[i, p[i] - turn * Math.round(p[i] / turn)]]);
      if (p[i] >= 0) continue;
      for (const j of free) {
        if (j === i) continue;
        if (p[j] < 0) change([[i, -p[i]], [j, -p[j]]]);
        for (const h of [Math.PI, -Math.PI]) {
          const shifted = p[j] + h;
          change([[i, -p[i]], [j, shifted - turn * Math.round(shifted / turn)]]);
        }
        // as três juntas: amplitude, frequência e fase de um seno
        for (const k of free) if (k !== i && k !== j && p[j] < 0) change([[i, -p[i]], [j, -p[j]], [k, -p[k]]]);
      }
    }
    const next = options.sort((a, b) => cost(a) - cost(b)).find(same);
    if (!next) break;
    p = next;
  }
  return p;
}
