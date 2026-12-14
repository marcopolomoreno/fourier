/**
 * Ajuste ligado aos dados: a curva ajustada guarda de onde vieram os pontos e como o ajuste foi
 * feito, e é refeita quando eles mudam (valores, máscara, fórmula) — com o relatório, os resíduos e
 * a planilha de resultados dele. Sem DOM.
 */
import { allLayers, type Series } from '../../plot/model';
import { hideRows, maskedCount, rowMask } from '../mask';
import { findItem, type GraphItem, type Project, type ReportTable } from '../project';
import { polyFit } from './linear';
import { modelById, userModel, type Model } from './models';
import { nonlinearFit } from './nonlinear';
import { cleanData, type FitResult } from './result';
import { searchStart } from './start';
import { _t } from '../i18n';

/** Colunas (ids) de onde vêm os pontos; `x` nulo = número da linha. */
export interface FitData {
  sheet: string;
  x: string | null;
  y: string;
  yErr: string | null;
  xErr: string | null;
  /** Linhas escolhidas na planilha ao ajustar; nulo = todas. */
  rows: [number, number] | null;
}

/** Como o ajuste foi pedido. */
export interface FitSpec {
  /** `line`, `poly`, `user` ou o id de um modelo pronto. */
  model: string;
  order?: number;
  origin?: boolean;
  /** Expressão da função do usuário. */
  expr?: string;
  xmin: number | null;
  xmax: number | null;
  weight: boolean;
  scaleErrors: boolean;
  /** Parâmetros presos no valor de `params`. */
  fixed?: boolean[];
}

export interface FitLink extends FitData, FitSpec {
  /** Os valores do último ajuste não linear: ponto de partida do próximo. */
  params?: number[];
  /** O que o relatório e a planilha de resultados chamam os dados. */
  label: string;
  /** Notas do relatório que não mudam com os dados. */
  notes: string[];
  report?: string;
  /** id da curva de resíduos, no mesmo gráfico. */
  residuals?: string;
  resultSheet?: string;
  /** Refazer sozinho quando os dados mudarem. */
  auto: boolean;
  /** Resumo dos pontos do último ajuste: diferente do atual, o ajuste está desatualizado. */
  signature: string;
  /** Por que o último recálculo falhou, e com quais pontos (para não tentar de novo à toa). */
  error?: string;
  failed?: string;
}

export interface FitPoints {
  x: number[];
  y: number[];
  e: number[] | null;
  /** Pontos com valor que a máscara tirou. */
  masked: number;
}

/** Os pontos que o ajuste usa, lidos da planilha agora; null se as colunas sumiram. */
export function fitPoints(p: Project, link: FitData & Pick<FitSpec, 'xmin' | 'xmax' | 'weight'>): FitPoints | null {
  const sheet = findItem(p, link.sheet, 'sheet');
  const col = (id: string | null) => (id ? sheet?.columns.find((c) => c.id === id) : undefined);
  const yc = col(link.y), xc = col(link.x), ec = col(link.yErr);
  if (!yc || (link.x && !xc)) return null;
  const mask = rowMask(yc.values.length, xc, yc, col(link.xErr), ec);
  const all = xc ? xc.values : yc.values.map((_, i) => i + 1);
  const values = hideRows(yc.values, mask);
  const x0 = link.xmin ?? -Infinity, x1 = link.xmax ?? Infinity;
  const [r0, r1] = link.rows ?? [0, Infinity];
  const out: FitPoints = { x: [], y: [], e: link.weight && ec ? [] : null, masked: 0 };
  for (let i = r0; i < Math.min(all.length, values.length, r1 + 1); i++) {
    if (!(all[i] >= x0 && all[i] <= x1)) continue;
    if (mask?.[i] && Number.isFinite(yc.values[i])) out.masked++;
    out.x.push(all[i]);
    out.y.push(values[i]);
    out.e?.push(ec!.values[i] ?? NaN);
  }
  return out;
}

/** Resumo (FNV-1a) dos pontos que entram na conta. */
export function signatureOf(d: FitPoints): string {
  const clean = cleanData(d.x, d.y, d.e);
  let h = 0x811c9dc5;
  for (const list of [clean.x, clean.y, clean.w]) {
    if (!list) continue;
    for (const byte of new Uint8Array(list.buffer)) h = Math.imul(h ^ byte, 0x01000193);
  }
  return `${clean.x.length}:${(h >>> 0).toString(36)}`;
}

/** Os dados mudaram desde o último ajuste desta curva? */
export function isStale(p: Project, link: FitLink): boolean {
  const d = fitPoints(p, link);
  return !d || signatureOf(d) !== link.signature;
}

function modelOf(p: Project, link: FitLink): Model {
  if (link.model !== 'user') {
    const m = modelById(link.model);
    if (!m) throw new Error(_t('modelo desconhecido: {0}', link.model));
    return m;
  }
  const xc = link.x ? findItem(p, link.sheet, 'sheet')?.columns.find((c) => c.id === link.x) : undefined;
  const names = xc ? [xc.name, xc.longName].filter((n, i, all) => /^[A-Za-z_]\w*$/.test(n) && all.indexOf(n) === i) : [];
  return userModel(link.expr ?? '', names);
}

/**
 * Refaz o ajuste com os pontos dados. No não linear parte dos valores anteriores e de uma estimativa
 * nova, e fica com o que passar mais perto: sem o que foi mascarado, o mínimo pode ser outro.
 */
export function runFit(p: Project, link: FitLink, d: FitPoints): FitResult {
  const opts = { yErr: d.e, scaleErrors: link.scaleErrors };
  if (link.model === 'line') return polyFit(d.x, d.y, 1, { ...opts, throughOrigin: !!link.origin });
  if (link.model === 'poly') return polyFit(d.x, d.y, link.order ?? 2, opts);
  const model = modelOf(p, link);
  const fixed = link.fixed ?? model.names.map(() => false);
  const last = link.params;
  const results: FitResult[] = [];
  let failure: unknown;
  const attempt = (start: () => number[]) => {
    try {
      results.push(nonlinearFit(model, d.x, d.y, start(), { ...opts, fixed }));
    } catch (e) { failure = e; }
  };
  if (last) attempt(() => last);
  // a busca da função do usuário é demorada: só se partir dos valores anteriores não bastar
  if (link.model !== 'user') {
    attempt(() => {
      const clean = cleanData(d.x, d.y);
      return model.guess(clean.x, clean.y).map((v, i) => (fixed[i] && last ? last[i] : v));
    });
  } else if (!results.length || results[0].message) {
    attempt(() => searchStart(model, d.x, d.y, model.names.map((_, i) => (fixed[i] && last ? last[i] : null)), { yErr: d.e, fixed }));
  }
  const good = results.filter((r) => Number.isFinite(r.chi2));
  if (!good.length) throw failure instanceof Error ? failure : new Error(_t('o ajuste não convergiu'));
  return good.reduce((best, r) => (r.chi2 < best.chi2 * (1 - 1e-9) ? r : best));
}

/** A curva ajustada, amostrada na faixa dos dados usados. */
export function sampleFit(f: FitResult, xlog: boolean): { x: number[]; y: number[] } {
  let x0 = Infinity, x1 = -Infinity;
  for (const v of f.x) { x0 = Math.min(x0, v); x1 = Math.max(x1, v); }
  const N = 600;
  const logx = xlog && x0 > 0;
  const x = Array.from({ length: N }, (_, i) => (logx ? x0 * Math.pow(x1 / x0, i / (N - 1)) : x0 + ((x1 - x0) * i) / (N - 1)));
  return { x, y: x.map((v) => f.evaluate(v)) };
}

export function fitTables(f: FitResult): ReportTable[] {
  const t: ReportTable[] = [{
    title: _t('Parâmetros'),
    header: [_t('Parâmetro'), _t('Valor'), _t('Erro padrão'), ''],
    rows: f.params.map((p) => [p.name, p.value, p.fixed ? 0 : p.error, p.fixed ? _t('fixo') : '']),
  }];
  if (f.derived.length) t.push({ title: _t('Grandezas derivadas'), header: [_t('Grandeza'), _t('Valor'), _t('Erro padrão')], rows: f.derived.map((p) => [p.name, p.value, p.error]) });
  const stats: (string | number)[][] = [
    [_t('Pontos'), f.n], [_t('Graus de liberdade'), f.dof],
    [f.weighted ? _t('χ² (soma ponderada dos resíduos²)') : _t('Soma dos resíduos²'), f.chi2],
    [_t('χ² reduzido'), f.chi2red], ['R²', f.r2], [_t('R² ajustado'), f.adjR2],
  ];
  if (f.pearsonR !== undefined) stats.push([_t('r de Pearson'), f.pearsonR]);
  if (f.fValue !== undefined) stats.push(['F', f.fValue], [_t('valor-p (F)'), f.pValue!]);
  if (f.iterations !== undefined) stats.push([_t('Iterações'), f.iterations]);
  t.push({ title: _t('Qualidade do ajuste'), header: [_t('Estatística'), _t('Valor')], rows: stats });
  return t;
}

export function fitReport(f: FitResult, label: string, extra: string[] = []): { title: string; notes: string[]; tables: ReportTable[] } {
  const notes = [
    f.formula,
    f.weighted ? _t('Ajuste ponderado pelos erros em Y (w = 1/σ²).') : _t('Ajuste sem pesos.'),
    f.scaledErrors ? _t('Erros padrão multiplicados por √χ²red.') : _t('Erros padrão sem escala por √χ²red.'),
    ...extra,
  ];
  if (f.message) notes.push(_t('Atenção: {0}.', f.message));
  return { title: _t('Ajuste {0} — {1}', f.model.toLowerCase(), label), notes, tables: fitTables(f) };
}

/** Nota sobre o que a máscara deixou fora do ajuste (nenhuma, sem máscara). */
export const maskedNote = (n: number): string[] => (n ? [_t('{0} fora do ajuste.', maskedCount(n, 'ponto'))] : []);

/** As curvas de ajuste ligadas a dados num gráfico. */
export function linkedFits(g: GraphItem): (Series & { fit: FitLink })[] {
  return allLayers(g.graph).flatMap((l) => l.series.filter((s): s is Series & { fit: FitLink } => !!s.fit));
}

/** Estado dos ajustes ligados, do que mais pede atenção ao que menos; null se não há nenhum. */
export type FitState = 'error' | 'stale' | 'manual' | 'auto';

export function fitState(p: Project, fits: (Series & { fit: FitLink })[]): FitState | null {
  if (!fits.length) return null;
  if (fits.some((s) => s.fit.error && isStale(p, s.fit))) return 'error';
  if (fits.some((s) => isStale(p, s.fit))) return 'stale';
  return fits.every((s) => s.fit.auto) ? 'auto' : 'manual';
}

function refit(p: Project, g: GraphItem, s: Series & { fit: FitLink }, d: FitPoints): void {
  const link = s.fit;
  const f = runFit(p, link, d);
  const layers = allLayers(g.graph);
  const layer = layers.find((l) => l.series.includes(s))!;
  s.data = sampleFit(f, layer.xAxis.scale === 'log');
  if (link.model !== 'line' && link.model !== 'poly') link.params = f.params.map((q) => q.value);
  const residuals = layers.flatMap((l) => l.series).find((q) => q.id === link.residuals);
  if (residuals) {
    const w = cleanData(d.x, d.y, d.e).w;
    residuals.data = { x: Array.from(f.x), y: Array.from(f.residuals), yErr: w ? Array.from(w, (v) => 1 / Math.sqrt(v)) : null };
  }
  const report = link.report ? findItem(p, link.report, 'report') : undefined;
  if (report) Object.assign(report, fitReport(f, link.label, [...link.notes, ...maskedNote(d.masked)]));
  const sheet = link.resultSheet ? findItem(p, link.resultSheet, 'sheet') : undefined;
  [f.x, f.y, f.fitted, f.residuals].forEach((values, k) => { const c = sheet?.columns[k]; if (c) c.values = Array.from(values); });
  link.signature = signatureOf(d);
  delete link.error;
  delete link.failed;
}

/**
 * Refaz os ajustes ligados cujos pontos mudaram (os de recálculo automático) ou, com `forced`, os
 * dados, mudados ou não. Um que falhe fica como estava, com o motivo em `error`.
 */
export function recalculateFits(p: Project, forced?: ReadonlySet<Series>): { done: number; errors: string[] } {
  let done = 0;
  const errors: string[] = [];
  for (const g of p.items) {
    if (g.kind !== 'graph') continue;
    for (const s of linkedFits(g)) {
      const link = s.fit;
      const force = !!forced?.has(s);
      if (forced ? !force : !link.auto) continue;
      const d = fitPoints(p, link);
      const now = d ? signatureOf(d) : _t('sem dados');
      // os pontos voltaram a ser os do último ajuste: ele vale de novo, e a falha fica para trás
      if (!force && now === link.signature) { delete link.error; delete link.failed; }
      if (!force && (now === link.signature || now === link.failed)) continue;
      try {
        if (!d) throw new Error(_t('os dados de origem foram apagados'));
        refit(p, g, s, d);
        done++;
      } catch (e) {
        link.error = (e as Error).message;
        link.failed = now;
        errors.push(`${s.name}: ${link.error}`);
      }
    }
  }
  return { done, errors };
}
