/**
 * Minigráfico (sparkline) de uma coluna: o traço da curva numa caixa pequena, sem eixos, já em
 * coordenadas da caixa. Sem DOM: a planilha transforma o resultado em SVG.
 */

export interface Sparkline {
  /** Traços (atributo `d` de um caminho SVG). */
  line: string;
  /** Pontos isolados, sem vizinhos para ligar, como traços de comprimento zero. */
  dots: string;
  /** Pontos desenháveis (com x e y numéricos) e a faixa dos y deles. */
  count: number;
  yMin: number;
  yMax: number;
}

/** Acima disto, os pontos são saltados: só acontece com muitas linhas e x fora de ordem. */
const MAX_POINTS = 2000;

/**
 * `x` nulo: o número da linha. Células sem número interrompem o traço, como no gráfico. Os pontos
 * seguidos que caem na mesma coluna de pixels viram até quatro (primeiro, mínimo, máximo e último),
 * o que mantém os picos de colunas longas. Devolve null se não houver ponto a desenhar.
 */
export function sparkline(x: readonly number[] | null, y: readonly number[], width: number, height: number, pad = 3): Sparkline | null {
  const at = (i: number) => (x ? x[i] ?? NaN : i + 1);
  const runs: number[][] = [];
  let run: number[] | null = null;
  let count = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < y.length; i++) {
    const u = at(i), v = y[i];
    if (!Number.isFinite(u) || !Number.isFinite(v)) { run = null; continue; }
    if (!run) runs.push((run = []));
    run.push(i);
    count++;
    if (u < x0) x0 = u;
    if (u > x1) x1 = u;
    if (v < y0) y0 = v;
    if (v > y1) y1 = v;
  }
  if (!count) return null;

  // faixa nula (um ponto, coluna constante): no meio da caixa
  const sx = (u: number) => (x1 > x0 ? pad + ((u - x0) / (x1 - x0)) * (width - 2 * pad) : width / 2);
  const sy = (v: number) => (y1 > y0 ? height - pad - ((v - y0) / (y1 - y0)) * (height - 2 * pad) : height / 2);

  // mais falhas do que pixels: não daria para vê-las, e o traço segue direto
  const pieces = runs.length > width ? [runs.flat()] : runs;
  const reduced = pieces.map((r) => thin(r, (i) => Math.floor(sx(at(i))), (i) => y[i]));
  const total = reduced.reduce((n, r) => n + r.length, 0);
  const step = Math.max(1, Math.ceil(total / MAX_POINTS));

  let line = '', dots = '';
  const point = (i: number) => `${round(sx(at(i)))} ${round(sy(y[i]))}`;
  for (const r of reduced) {
    if (r.length === 1) { dots += `M${point(r[0])}h0`; continue; }
    const kept = step === 1 ? r : r.filter((_, k) => k % step === 0 || k === r.length - 1);
    line += `M${kept.map(point).join('L')}`;
  }
  return { line, dots, count, yMin: y0, yMax: y1 };
}

const round = (v: number) => Math.round(v * 10) / 10;

/** De cada trecho seguido na mesma coluna de pixels, ficam o primeiro, o mínimo, o máximo e o último. */
function thin(idx: number[], column: (i: number) => number, value: (i: number) => number): number[] {
  const out: number[] = [];
  for (let a = 0; a < idx.length;) {
    const c = column(idx[a]);
    let lo = a, hi = a, b = a + 1;
    for (; b < idx.length && column(idx[b]) === c; b++) {
      if (value(idx[b]) < value(idx[lo])) lo = b;
      if (value(idx[b]) > value(idx[hi])) hi = b;
    }
    for (const k of [...new Set([a, Math.min(lo, hi), Math.max(lo, hi), b - 1])]) out.push(idx[k]);
    a = b;
  }
  return out;
}
