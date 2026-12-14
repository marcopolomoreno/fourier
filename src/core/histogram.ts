/**
 * Histograma de uma coluna como planilha de resultados (centro, altura, contagem), o que se guarda
 * para poder alterá-lo e refazê-lo quando os dados mudam, e o reconhecimento dos histogramas criados
 * antes disso. Sem DOM.
 */
import { allLayers } from '../plot/model';
import { fitReport, sampleFit, signatureOf, type FitState } from './fit/link';
import { modelById } from './fit/models';
import { nonlinearFit } from './fit/nonlinear';
import type { FitResult } from './fit/result';
import { keptValues } from './mask';
import { findItem, type Column, type GraphItem, type Project, type Sheet } from './project';
import { binsByWidth, histogram } from './stats';
import { _t, variants } from './i18n';

export type HistNorm = 'count' | 'fraction' | 'density';
const HIST_Y_KEYS: Record<HistNorm, string> = { count: 'Contagem', fraction: 'Fração', density: 'Densidade de probabilidade' };
export const HIST_Y: Record<HistNorm, string> = { count: _t('Contagem'), fraction: _t('Fração'), density: _t('Densidade de probabilidade') };
export const HIST_X = _t('Centro do intervalo');
export const HIST_N = _t('Contagem');
/** Começo da nota do relatório do ajuste: é por ele que se reconhece o de um histograma antigo. */
export const HIST_FIT_NOTE = _t('Ajuste às alturas das');
export const HIST_FIT_SERIES = _t('Ajuste: Gaussiana');

/** Como os intervalos foram pedidos; null = automático. Só um de `bins` e `width` é usado. */
export interface HistSettings { bins: number | null; width: number | null; from: number | null; to: number | null; norm: HistNorm }

/**
 * Guardado na planilha de resultados: de onde vêm os dados e como foram agrupados. `fitSeries` e
 * `fitReport`: a curva e o relatório da gaussiana ajustada junto, se houver. `column` vazia: não se
 * sabe qual foi.
 */
export interface HistInfo extends HistSettings {
  sheet: string;
  column: string;
  fitSeries?: string;
  fitReport?: string;
  /** Refazer sozinho quando os dados mudarem (ausente = sim). */
  auto?: boolean;
  /** Resumo dos dados do último cálculo; ausente nos histogramas feitos antes dele. */
  signature?: string;
  /** Por que o último recálculo falhou, e com quais dados (para não tentar de novo à toa). */
  error?: string;
  failed?: string;
}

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
    if (data.length && lo > hi) throw new Error(_t('não há faixa entre o começo e o fim dos intervalos'));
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
  // o projeto pode ter sido salvo com o app no outro idioma: os nomes valem nos dois
  const is = (name: string, key: string) => variants(key).includes(name);
  if (!c || !is(x.longName, 'Centro do intervalo') || !is(c.longName, 'Contagem')) return null;
  const norm = (Object.keys(HIST_Y) as HistNorm[]).find((k) => is(y.longName, HIST_Y_KEYS[k]));
  const source = p.items.find((i): i is Sheet => i.kind === 'sheet' && i.id === sheet.source);
  if (!norm || !source) return null;
  const centers = x.values.filter(Number.isFinite), n = centers.length;
  if (n < 2) return null; // com um intervalo só não se sabe a largura
  const candidates = source.columns.filter(isNumeric);
  const named = (col: Column) => variants('Histograma {0}', col.longName || col.name).some((v) => sheet.name.startsWith(v));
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
      const curve = l.series.find((s) => s.data && variants('Ajuste: Gaussiana').includes(s.name));
      const report = p.items.find((r) => r.kind === 'report' && r.source === it.id && r.notes.some((note) => variants('Ajuste às alturas das').some((v) => note.startsWith(v))));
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

// ------------------------------------------------------------ histograma ligado aos dados

/** Resumo dos valores que entram no histograma. */
export const dataSignature = (data: number[]): string => signatureOf({ x: data, y: data, e: null, masked: 0 });

/** Os valores que entram no histograma, lidos agora; null se a coluna sumiu. */
function sourceData(p: Project, h: HistInfo): { column: Column; data: number[] } | null {
  const column = findItem(p, h.sheet, 'sheet')?.columns.find((c) => c.id === h.column);
  return column ? { column, data: keptValues(column).filter(Number.isFinite) } : null;
}

/** As planilhas de histograma, ligadas aos dados, cujas barras estão no gráfico. */
export function linkedHistograms(p: Project, g: GraphItem): Sheet[] {
  const drawn = allLayers(g.graph).flatMap((l) => l.series);
  return p.items.filter((i): i is Sheet => i.kind === 'sheet' && !!i.histogram && drawn.some((s) => s.ref?.sheet === i.id && s.ref.y === i.columns[1]?.id));
}

/** Os dados mudaram desde o último cálculo? */
export function isHistogramStale(p: Project, sheet: Sheet): boolean {
  const info = sheet.histogram!;
  const src = sourceData(p, info);
  if (!src) return true;
  if (info.signature !== undefined) return dataSignature(src.data) !== info.signature;
  // feito antes de se guardar o resumo: vale se as barras ainda são as destes dados
  try {
    const h = computeHistogram(src.data, info);
    const [x, , n] = sheet.columns;
    const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => close(v, b[i], h.binWidth));
    return !same(x.values, h.centers) || !same(n.values, h.counts);
  } catch { return true; }
}

export function histogramState(p: Project, sheets: Sheet[]): FitState | null {
  if (!sheets.length) return null;
  if (sheets.some((s) => s.histogram!.error && isHistogramStale(p, s))) return 'error';
  if (sheets.some((s) => isHistogramStale(p, s))) return 'stale';
  return sheets.every((s) => s.histogram!.auto !== false) ? 'auto' : 'manual';
}

/** Notas do relatório da gaussiana que mudam com os dados. */
export type HistNotes = (table: HistTable, data: number[]) => string[];

/** Refaz a planilha de um histograma e deixa a gaussiana dele, se houver, pronta para ser refeita. */
function redo(p: Project, sheet: Sheet, column: Column, data: number[], notes: HistNotes): void {
  const info = sheet.histogram!;
  const h = computeHistogram(data, info);
  const [x, y, n] = sheet.columns;
  const sameBins = x.values.length === h.centers.length && x.values.every((v, i) => close(v, h.centers[i], h.binWidth));
  x.values = h.centers; x.units = column.units;
  y.values = h.heights;
  n.values = h.counts;
  // com outros intervalos, a máscara das barras antigas não vale
  if (!sameBins) for (const c of [x, y, n]) delete c.masked;
  if (info.fitSeries === undefined) return;
  for (const g of p.items) {
    if (g.kind !== 'graph') continue;
    for (const layer of allLayers(g.graph)) {
      const curve = layer.series.find((s) => s.id === info.fitSeries);
      if (!curve) continue;
      if (curve.fit) {
        if (curve.fit.sheet !== sheet.id) continue;
        curve.fit.notes = notes(h, data);
        // as notas mudaram mesmo que as barras não: o ajuste é refeito de qualquer modo
        curve.fit.signature = '';
        delete curve.fit.failed;
      } else if (layer.series.some((s) => s.ref?.sheet === sheet.id)) {
        // gaussiana sem ligação própria (projeto antigo): refeita aqui
        const f = fitHistogram(h);
        curve.data = sampleFit(f, layer.xAxis.scale === 'log');
        const report = info.fitReport ? findItem(p, info.fitReport, 'report') : undefined;
        if (report) Object.assign(report, fitReport(f, column.longName || column.name, notes(h, data)));
      }
    }
  }
}

/**
 * Refaz os histogramas cujos dados mudaram (os de recálculo automático) ou, com `forced`, os dados,
 * mudados ou não. Um que falhe fica como estava, com o motivo em `error`.
 */
export function recalculateHistograms(p: Project, notes: HistNotes, forced?: ReadonlySet<Sheet>): { done: number; errors: string[] } {
  let done = 0;
  const errors: string[] = [];
  for (const sheet of p.items) {
    if (sheet.kind !== 'sheet' || !sheet.histogram || sheet.columns.length < 3) continue;
    const info = sheet.histogram;
    const force = !!forced?.has(sheet);
    if (forced ? !force : info.auto === false) continue;
    const src = sourceData(p, info);
    const now = src ? dataSignature(src.data) : _t('sem dados');
    if (!force && !isHistogramStale(p, sheet)) {
      // os dados voltaram a ser os do último cálculo (ou nunca mudaram): vale o que está lá
      info.signature = now;
      delete info.error;
      delete info.failed;
      continue;
    }
    if (!force && now === info.failed) continue;
    try {
      if (!src) throw new Error(_t('os dados de origem foram apagados'));
      redo(p, sheet, src.column, src.data, notes);
      info.signature = now;
      delete info.error;
      delete info.failed;
      done++;
    } catch (e) {
      info.error = (e as Error).message;
      info.failed = now;
      errors.push(`${sheet.name}: ${info.error}`);
    }
  }
  return { done, errors };
}
