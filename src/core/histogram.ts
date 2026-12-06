/**
 * Histograma de uma coluna como planilha de resultados (centro, altura, contagem), o que se guarda
 * para poder alterá-lo depois, e o reconhecimento dos histogramas criados antes disso. Sem DOM.
 */
import { modelById } from './fit/models';
import { nonlinearFit } from './fit/nonlinear';
import type { FitResult } from './fit/result';
import type { Column, Project, Sheet } from './project';
import { binsByWidth, histogram } from './stats';

export type HistNorm = 'count' | 'fraction' | 'density';
export const HIST_Y: Record<HistNorm, string> = { count: 'Contagem', fraction: 'Fração', density: 'Densidade de probabilidade' };
export const HIST_X = 'Centro do intervalo';
export const HIST_N = 'Contagem';
/** Começo da nota do relatório do ajuste: é por ele que se reconhece o de um histograma antigo. */
export const HIST_FIT_NOTE = 'Ajuste às alturas das';
export const HIST_FIT_SERIES = 'Ajuste: Gaussiana';

/** Como os intervalos foram pedidos; null = automático. Só um de `bins` e `width` é usado. */
export interface HistSettings { bins: number | null; width: number | null; from: number | null; to: number | null; norm: HistNorm }

/**
 * Guardado na planilha de resultados: de onde vêm os dados e como foram agrupados. `fitSeries` e
 * `fitReport`: a curva e o relatório da gaussiana ajustada junto, se houver. `column` vazia: não se
 * sabe qual foi.
 */
export interface HistInfo extends HistSettings { sheet: string; column: string; fitSeries?: string; fitReport?: string }

export interface HistTable { centers: number[]; heights: number[]; counts: number[]; binWidth: number; n: number }

export function computeHistogram(values: ArrayLike<number>, s: HistSettings): HistTable {
  const data = Array.from(values).filter(Number.isFinite);
  let h;
  if (s.width !== null) {
    const p = binsByWidth(data, s.width, s.from ?? undefined, s.to ?? undefined);
    h = histogram(data, p.bins, p.range);
  } else {
    let min = Infinity, max = -Infinity;
    for (const x of data) { min = Math.min(min, x); max = Math.max(max, x); }
    const lo = s.from ?? min, hi = s.to ?? max;
    if (data.length && lo > hi) throw new Error('não há faixa entre o começo e o fim dos intervalos');
    h = histogram(data, s.bins ?? undefined, lo < hi ? [lo, hi] : undefined);
  }
  const k = s.norm === 'fraction' ? 1 / data.length : s.norm === 'density' ? 1 / (data.length * h.binWidth) : 1;
  const counts = Array.from(h.counts);
  return { centers: Array.from(h.centers), heights: counts.map((c) => c * k), counts, binWidth: h.binWidth, n: data.length };
}

/** A gaussiana ajustada às alturas das barras, com a linha de base presa em zero. */
export function fitHistogram(t: HistTable): FitResult {
  const gauss = modelById('gauss')!;
  const x = Float64Array.from(t.centers), y = Float64Array.from(t.heights);
  const p0 = gauss.guess(x, y);
  p0[0] = 0;
  return nonlinearFit(gauss, x, y, p0, { fixed: [true, false, false, false], scaleErrors: true });
}

const isNumeric = (c: Column) => c.role !== 'L' && c.values.some(Number.isFinite);
const close = (a: number, b: number, scale: number) => Math.abs(a - b) <= 1e-9 * Math.max(scale, Math.abs(a), Math.abs(b));
const tidy = (v: number) => Number(v.toPrecision(12));

/** Reconstrói um histograma feito antes de se guardarem as escolhas, a partir da própria planilha. */
function recognize(p: Project, sheet: Sheet): HistInfo | null {
  const [x, y, c] = sheet.columns;
  if (!c || x.longName !== HIST_X || c.longName !== HIST_N) return null;
  const norm = (Object.keys(HIST_Y) as HistNorm[]).find((k) => HIST_Y[k] === y.longName);
  const source = p.items.find((i): i is Sheet => i.kind === 'sheet' && i.id === sheet.source);
  if (!norm || !source) return null;
  const centers = x.values.filter(Number.isFinite), n = centers.length;
  if (n < 2) return null; // com um intervalo só não se sabe a largura
  const candidates = source.columns.filter(isNumeric);
  const named = (col: Column) => sheet.name.startsWith(`Histograma ${col.longName || col.name}`);
  const w = (centers[n - 1] - centers[0]) / (n - 1);
  const from = tidy(centers[0] - w / 2), to = tidy(centers[n - 1] + w / 2);
  const gives = (col: Column) => {
    try {
      const h = computeHistogram(col.values, { bins: n, width: null, from, to, norm });
      return h.counts.every((v, i) => v === c.values[i]);
    } catch { return false; }
  };
  const same = candidates.filter(gives);
  const col = same.find(named) ?? same[0] ?? candidates.find(named);
  const info: HistInfo = { sheet: source.id, column: col?.id ?? '', bins: n, width: null, from, to, norm };
  const data = col?.values.filter(Number.isFinite) ?? [];
  if (data.length) {
    const min = data.reduce((a, b) => Math.min(a, b)), max = data.reduce((a, b) => Math.max(a, b));
    if (close(from, min, w)) info.from = null;
    if (close(to, max, w)) info.to = null;
    if (info.from === null && info.to === null && n === Math.max(1, Math.ceil(Math.log2(data.length) + 1))) info.bins = null;
  }
  Object.assign(info, oldFit(p, sheet));
  return info;
}

/** A curva e o relatório da gaussiana de um histograma antigo. */
function oldFit(p: Project, sheet: Sheet): Pick<HistInfo, 'fitSeries' | 'fitReport'> {
  for (const it of p.items) {
    if (it.kind !== 'graph') continue;
    for (const l of it.graph.layers) {
      if (!l.series.some((s) => s.ref?.sheet === sheet.id)) continue;
      const curve = l.series.find((s) => s.data && s.name === HIST_FIT_SERIES);
      const report = p.items.find((r) => r.kind === 'report' && r.source === it.id && r.notes.some((t) => t.startsWith(HIST_FIT_NOTE)));
      if (curve || report) return { ...(curve ? { fitSeries: curve.id } : {}), ...(report ? { fitReport: report.id } : {}) };
    }
  }
  return {};
}

/** O que se sabe do histograma guardado em `sheet`; null se ela não é um histograma que se possa refazer. */
export function histogramInfo(p: Project, sheet: Sheet): HistInfo | null {
  const h = sheet.histogram;
  if (!h) return recognize(p, sheet);
  return sheet.columns.length >= 3 && p.items.some((i) => i.kind === 'sheet' && i.id === h.sheet) ? h : null;
}
