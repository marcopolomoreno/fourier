/**
 * Comandos de análise: ajustes, estatística descritiva, Pearson, correlação cruzada,
 * autocorrelação e FFT. Os resultados viram relatórios, planilhas e curvas nos gráficos.
 */
import type { App } from '../app';
import { spectrum, uniformStep, type WindowName } from '../core/fft';
import { polyFit } from '../core/fit/linear';
import { MODELS, modelById, userModel, type Model, type UserModel } from '../core/fit/models';
import { nonlinearFit } from '../core/fit/nonlinear';
import { searchStart } from '../core/fit/start';
import type { FitResult } from '../core/fit/result';
import { cleanData } from '../core/fit/result';
import { fitPoints, fitReport, maskedNote, sampleFit, signatureOf, type FitData, type FitLink, type FitSpec } from '../core/fit/link';
import { hideRows, keptValues, maskedCount, rowMask } from '../core/mask';
import { columnTitle, findColumn, findItem, uid, xFor, errFor, type Column, type GraphItem, type ReportTable, type Sheet } from '../core/project';
import { computeHistogram, dataSignature, fitHistogram, histogramInfo, HIST_FIT_NOTE, HIST_N, HIST_X, HIST_Y, type HistInfo, type HistNorm, type HistSettings, type HistTable } from '../core/histogram';
import { binsByWidth, crossCorrelation, descriptive, descriptiveTables, pearson, MAX_BINS, type CorrNormalization } from '../core/stats';
import { allLayers, defaultSeries, isStacked, newGraph, newLayer, pruneBands, type Layer, type Series } from '../plot/model';
import { showError } from '../platform';
import { buildFields, dialogWindow, editDialog, formDialog, readNumber, type Field, type Values } from './dialogs';
import { localNumber } from './prefs';
import { recallFields, rememberValues } from './prefs';
import { tableElement } from './report';
import { _t, variants } from '../core/i18n';

export interface Source {
  label: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  yErr: ArrayLike<number> | null;
  /** Com máscara, `y` traz NaN nos pontos mascarados; aqui fica o y inteiro (a FFT precisa dele). */
  allY?: ArrayLike<number>;
  /** Quantos pontos a máscara tirou. */
  masked?: number;
  /** As colunas dos pontos, para o ajuste se refazer quando elas mudarem (curvas sem planilha não têm). */
  data?: FitData;
  xTitle: string;
  yTitle: string;
  /** Letra e nome longo da coluna X, que a função do usuário aceita no lugar de x. */
  xColumn?: Column;
  /** Curva de um gráfico (o ajuste é desenhado nela) ou coluna de planilha. */
  graph?: { item: GraphItem; layer: number; color: string; xlog: boolean };
  sheet?: { sheet: Sheet; x: Column | null; y: Column; yErr: Column | null };
}

function sources(app: App): Source[] {
  const out: Source[] = [];
  const gi = app.graphItem;
  if (gi) {
    const res = app.resolver();
    gi.graph.layers.forEach((l, li) => {
      if (l.role === 'residuals' || l.view3d) return;
      for (const s of l.series) {
        if (!s.visible || variants('Ajuste').some((v) => s.name.startsWith(v))) continue;
        if (!res(s)) continue;
        // os dados são lidos na hora de calcular: com a janela aberta ainda dá para editar a planilha
        const d = () => app.resolver()(s)!;
        const ref = s.ref && findItem(app.project, s.ref.sheet, 'sheet') ? s.ref : null;
        out.push({
          data: ref ? { sheet: ref.sheet, x: ref.x, y: ref.y, yErr: ref.yErr ?? null, xErr: ref.xErr ?? null, rows: null } : undefined,
          label: s.name || _t('curva'), xTitle: l.xAxis.title, yTitle: l.yAxis.title,
          xColumn: s.ref?.x ? findColumn(app.project, s.ref.sheet, s.ref.x) : undefined,
          get x() { return d().x; }, get y() { return hideRows(d().y, d().masked); }, get yErr() { return d().yErr ?? null; },
          get allY() { return d().y; }, get masked() { return countMasked(d().y, d().masked); },
          graph: { item: gi, layer: li, color: s.color, xlog: l.xAxis.scale === 'log' },
        });
      }
    });
    return out;
  }
  const sh = app.sheet;
  if (!sh) return out;
  let ys = app.grid.selectedColumns().filter((c) => c.role === 'Y');
  // coluna de erro selecionada: vale a Y a que ela pertence (a Y mais próxima à esquerda)
  const err = ys.length ? null : app.grid.selectedColumns().find((c) => c.role === 'yErr' || c.role === 'xErr');
  if (err) {
    const owner = sh.columns.slice(0, sh.columns.indexOf(err)).reverse().find((c) => c.role === 'Y');
    if (owner) ys = [owner];
  }
  if (ys.length === 0) { const sel = app.grid.selectedColumns(); ys = sel.length === 1 && sel[0].role !== 'X' ? sel : sh.columns.filter((c) => c.role === 'Y' && c.values.length); }
  for (const y of ys) {
    const x = xFor(sh, y);
    const e = errFor(sh, y, 'yErr');
    const rows = app.grid.selectedRows();
    const cut = <T>(v: ArrayLike<T>): ArrayLike<T> => (rows ? Array.from(v).slice(rows[0], rows[1] + 1) : v);
    const mask = () => rowMask(y.values.length, x, y, x && errFor(sh, y, 'xErr'), e);
    out.push({
      data: { sheet: sh.id, x: x?.id ?? null, y: y.id, yErr: e?.id ?? null, xErr: (x && errFor(sh, y, 'xErr')?.id) || null, rows },
      label: y.longName || y.name,
      get x() { return cut(x ? x.values : y.values.map((_, i) => i + 1)); }, get y() { return cut(hideRows(y.values, mask())); }, get yErr() { return e ? cut(e.values) : null; },
      get allY() { return cut(y.values); }, get masked() { const m = mask(); return countMasked(cut(y.values), m && cut(m)); },
      xTitle: x ? columnTitle(x) : _t('Linha##row'), yTitle: columnTitle(y), sheet: { sheet: sh, x, y, yErr: e }, xColumn: x ?? undefined,
    });
  }
  return out;
}

/** Pontos com valor que a máscara tira. */
function countMasked(y: ArrayLike<number>, mask: ArrayLike<boolean> | null | undefined): number {
  let n = 0;
  if (mask) for (let i = 0; i < y.length; i++) if (mask[i] && Number.isFinite(y[i])) n++;
  return n;
}

export function needSources(app: App, what: string): Source[] | null {
  const s = sources(app);
  if (s.length === 0) {
    void showError(_t('Para {0}, abra um gráfico ou selecione uma coluna Y numa planilha.', what));
    return null;
  }
  return s;
}

// ================================================================ ajuste

/** Nomes da coluna X que podem ser escritos numa expressão. */
function columnNames(c: Column | undefined): string[] {
  if (!c) return [];
  return [c.name, c.longName].filter((n, i, all) => /^[A-Za-z_]\w*$/.test(n) && all.indexOf(n) === i);
}

type ModelChoice = 'line' | 'poly' | 'user' | string;

/** Escolhas do ajuste que valem de uma vez para outra (o modelo vem do comando; limites e ordem são dos dados). */
const FIT_KEYS = ['origin', 'weight', 'scale', 'resid', 'sheet', 'auto'];

export async function fitCommand(app: App, preset: ModelChoice = 'line'): Promise<void> {
  const srcs = needSources(app, _t('fazer um ajuste'));
  if (!srcs) return;
  const fields: Field[] = [];
  if (srcs.length > 1) fields.push({ kind: 'select', key: 'src', label: _t('Dados'), value: '0', options: srcs.map((s, i) => [String(i), s.label]) });
  fields.push(
    { kind: 'select', key: 'model', label: _t('Modelo##fit'), value: preset, options: [['line', _t('Reta (y = a + b·x)')], ['poly', _t('Polinômio')], ...MODELS.map((m): [string, string] => [m.id, m.model]), ['user', _t('Função do usuário…')]] },
    { kind: 'number', key: 'order', label: _t('Ordem'), value: 2 },
    { kind: 'text', key: 'expr', label: 'y =', value: 'y0 + A*exp(-x/t)', mono: true, hint: _t('x é a variável; as outras letras são os parâmetros') },
    { kind: 'check', key: 'origin', label: _t('Passar pela origem (a = 0)'), value: false },
    { kind: 'number', key: 'xmin', label: _t('Ajustar de x ='), value: null, placeholder: _t('início') },
    { kind: 'number', key: 'xmax', label: _t('até x ='), value: null, placeholder: _t('fim') },
    { kind: 'check', key: 'weight', label: _t('Ponderar pelos erros em Y (w = 1/σ²)'), value: true },
    { kind: 'check', key: 'scale', label: _t('Escalar os erros por √χ²red'), value: true },
    { kind: 'check', key: 'resid', label: _t('Painel de resíduos embaixo do gráfico'), value: true },
    { kind: 'check', key: 'sheet', label: _t('Gravar dados, ajuste e resíduos numa planilha'), value: false },
    { kind: 'check', key: 'auto', label: _t('Recalcular sozinho quando os dados mudarem'), value: true },
  );
  const { root, values, inputs } = buildFields(recallFields('fit', fields, FIT_KEYS));
  const formula = document.createElement('p');
  formula.className = 'form-note mono';
  const params = document.createElement('div');
  params.className = 'fit-params';
  const err = document.createElement('p');
  err.className = 'form-error';
  const maskNote = document.createElement('p');
  maskNote.className = 'form-note';
  root.append(formula, params, maskNote, err);

  const row = (k: string) => inputs.get(k)!.closest('label') as HTMLElement;
  const src = () => srcs[Number(values().src ?? 0)];
  const sliced = () => {
    const v = values();
    const s = src();
    const x0 = (v.xmin as number | null) ?? -Infinity, x1 = (v.xmax as number | null) ?? Infinity;
    const xs: number[] = [], ys: number[] = [], es: number[] = [];
    for (let i = 0; i < Math.min(s.x.length, s.y.length); i++) {
      if (s.x[i] >= x0 && s.x[i] <= x1) { xs.push(s.x[i]); ys.push(s.y[i]); es.push(s.yErr ? s.yErr[i] : NaN); }
    }
    return { x: xs, y: ys, e: s.yErr && v.weight ? es : null };
  };
  let model: Model | null = null;
  const paramInputs: { value: HTMLInputElement; fixed: HTMLInputElement }[] = [];
  /** Função do usuário: o que foi digitado em cada parâmetro continua enquanto a expressão muda. */
  const typed = new Map<string, { value: string; fixed: boolean }>();
  const initial = (): (number | null)[] => paramInputs.map((pi) => readNumber(pi.value.value));
  const fixedParams = () => paramInputs.map((pi) => pi.fixed.checked);
  const show = (p: number[]) => p.forEach((v, i) => { if (paramInputs[i]) paramInputs[i].value.value = localNumber(String(Number(v.toPrecision(6)))); });
  /** Botão: estima os valores iniciais; na função do usuário, procura os que não estão fixos. */
  const guess = () => {
    if (!model) return;
    const sd = sliced();
    const d = cleanData(sd.x, sd.y);
    if (d.x.length < 2) return;
    if (model.id !== 'user') { show(model.guess(d.x, d.y)); return; }
    err.textContent = '';
    try {
      const fixed = fixedParams();
      show(searchStart(model, sd.x, sd.y, initial().map((v, i) => (fixed[i] && !Number.isNaN(v) ? v : null)), { yErr: sd.e, fixed }));
    } catch (e) { err.textContent = (e as Error).message; }
  };
  const rebuild = () => {
    const v = values();
    const m = v.model as string;
    row('order').hidden = m !== 'poly';
    row('expr').hidden = m !== 'user';
    row('origin').hidden = m !== 'line';
    row('weight').hidden = !src().yErr;
    const out = src().masked ?? 0;
    maskNote.hidden = !out;
    maskNote.textContent = out ? _t('{0}: {1} fora do ajuste.', maskedCount(out, 'ponto'), out === 1 ? _t('fica') : _t('ficam')) : '';
    err.textContent = '';
    model = null;
    try {
      model = m === 'user' ? userModel(String(v.expr), columnNames(src().xColumn)) : m === 'line' || m === 'poly' ? null : modelById(m)!;
    } catch (e) { err.textContent = (e as Error).message; }
    formula.textContent = m === 'line' ? 'y = a + b·x' : m === 'poly' ? 'y = b0 + b1·x + b2·x² + …' : model ? model.formula : '';
    paramInputs.length = 0;
    params.replaceChildren();
    if (!model) return;
    const user = model.id === 'user';
    if (user) {
      const { variable } = model as UserModel;
      const column = src().xColumn;
      const note = document.createElement('p');
      note.className = 'form-note';
      note.textContent = _t('Variável: {0}{1}. Deixe os valores iniciais em branco para o Fourier procurá-los.', variable, column ? _t(' (coluna {0})', column.name) : '');
      params.append(note);
    }
    const t = document.createElement('table');
    t.innerHTML = _t('<thead><tr><th>Parâmetro</th><th>Valor inicial</th><th>Fixo</th></tr></thead>');
    const tb = document.createElement('tbody');
    for (const name of model.names) {
      const tr = document.createElement('tr');
      const a = document.createElement('td'); a.textContent = name;
      const b = document.createElement('td'); const vi = document.createElement('input'); vi.type = 'text'; vi.spellcheck = false; b.append(vi);
      const c = document.createElement('td'); const fx = document.createElement('input'); fx.type = 'checkbox'; c.append(fx);
      tr.append(a, b, c); tb.append(tr);
      paramInputs.push({ value: vi, fixed: fx });
      if (user) {
        vi.placeholder = _t('automático');
        const kept = typed.get(name);
        if (kept) { vi.value = kept.value; fx.checked = kept.fixed; }
        const keep = () => typed.set(name, { value: vi.value, fixed: fx.checked });
        vi.addEventListener('input', keep);
        fx.addEventListener('change', keep);
      }
    }
    t.append(tb);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = user ? _t('Procurar valores iniciais') : _t('Estimar valores iniciais');
    btn.addEventListener('click', guess);
    params.append(t, btn);
    if (!user) guess();
  };
  inputs.get('model')!.addEventListener('change', rebuild);
  // a cada tecla: com Enter, o ajuste roda antes de o campo avisar que mudou
  inputs.get('expr')!.addEventListener('input', rebuild);
  inputs.get('src')?.addEventListener('change', rebuild);
  rebuild();

  let result: FitResult | null = null;
  let searched = false;
  const run = (): string | null => {
    const v = values();
    const m = v.model as string;
    const d = sliced();
    const opts = { yErr: d.e, scaleErrors: !!v.scale };
    try {
      if (m === 'line') result = polyFit(d.x, d.y, 1, { ...opts, throughOrigin: !!v.origin });
      else if (m === 'poly') {
        const order = v.order as number | null;
        if (!order || !Number.isInteger(order)) return _t('A ordem deve ser um inteiro de 1 a 12.');
        result = polyFit(d.x, d.y, order, opts);
      } else {
        if (!model) return err.textContent || _t('Modelo inválido.');
        const p0 = initial();
        const user = model.id === 'user';
        const bad = p0.findIndex((p) => (p === null && !user) || Number.isNaN(p));
        if (bad >= 0) return _t('Valor inicial de {0} inválido.', model.names[bad]);
        const fixed = fixedParams();
        searched = p0.includes(null);
        const start = searchStart(model, d.x, d.y, p0, { yErr: d.e, fixed });
        result = nonlinearFit(model, d.x, d.y, start, { ...opts, fixed });
      }
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };
  const r = await dialogWindow(_t('Ajuste de curva'), root, [{ label: _t('Cancelar'), value: 'cancel' }, { label: _t('Ajustar'), value: 'ok', primary: true }], {
    onButton: (b) => {
      if (b !== 'ok') return true;
      const msg = run();
      err.textContent = msg ?? '';
      return msg === null;
    },
  });
  if (r !== 'ok' || !result) return;
  rememberValues('fit', values(), FIT_KEYS);
  // erros dos pontos usados (mesma limpeza do ajuste), para as barras dos resíduos
  const sd = sliced();
  const w = cleanData(sd.x, sd.y, sd.e).w;
  const errs = w ? Array.from(w, (v) => 1 / Math.sqrt(v)) : null;
  const notes: string[] = [];
  const variable = (model as UserModel | null)?.variable;
  if (values().model === 'user' && variable && variable !== 'x') notes.push(_t('Variável independente: {0} (coluna X).', variable));
  if (searched) notes.push(_t('Valores iniciais procurados automaticamente.'));
  const v = values();
  const m = v.model as string;
  const nonlinear = m !== 'line' && m !== 'poly';
  const spec: FitSpec = {
    model: m, xmin: v.xmin as number | null, xmax: v.xmax as number | null, weight: !!v.weight, scaleErrors: !!v.scale,
    ...(m === 'line' ? { origin: !!v.origin } : {}),
    ...(m === 'poly' ? { order: v.order as number } : {}),
    ...(m === 'user' ? { expr: String(v.expr) } : {}),
    ...(nonlinear ? { fixed: fixedParams() } : {}),
  };
  applyFit(app, src(), result, { toSheet: !!v.sheet, residuals: !!v.resid, errs, notes, link: { spec, auto: !!v.auto } });
}

interface ApplyOpts {
  toSheet: boolean;
  residuals: boolean;
  errs?: number[] | null;
  notes?: string[];
  /** false quando quem chama já abriu o passo de desfazer. */
  snapshot?: boolean;
  /** Como refazer o ajuste quando os dados mudarem. */
  link?: { spec: FitSpec; auto: boolean };
}

function newFitSeries(app: App, f: FitResult, data: { x: number[]; y: number[] }, dataColor: string): Series {
  const s = defaultSeries(uid(app.project, 'r'), _t('Ajuste: {0}', f.model), 'line', 1);
  s.color = dataColor.toLowerCase() === '#e41a1c' ? '#000000' : '#e41a1c';
  s.lineWidth = 2;
  s.data = data;
  return s;
}

/** Desenha a curva, cria o relatório e mostra o resumo; devolve os identificadores dos dois. */
function applyFit(app: App, s: Source, f: FitResult, o: ApplyOpts): { series: string; report: string } {
  if (o.snapshot !== false) app.beginChange();
  const curve = sampleFit(f, !!s.graph?.xlog);
  let target: GraphItem;
  let layerIdx = 0;
  if (s.graph) { target = s.graph.item; layerIdx = s.graph.layer; }
  else {
    const g = newGraph(uid(app.project, 'l'));
    const l = g.layers[0];
    // sinais longos (simulação, osciloscópio) ficam legíveis como linha; medidas, como pontos
    const data = defaultSeries(uid(app.project, 'r'), s.label, s.y.length > 300 ? 'line' : 'scatter', 0);
    data.ref = { sheet: s.sheet!.sheet.id, x: s.sheet!.x?.id ?? null, y: s.sheet!.y.id, yErr: s.sheet!.yErr?.id ?? null };
    l.series.push(data);
    l.xAxis.title = s.xTitle;
    l.yAxis.title = s.yTitle;
    app.styleNewGraph(g);
    target = { kind: 'graph', id: uid(app.project, 'g'), name: uniqueGraphName(app), graph: g };
    app.project.items.push(target);
  }
  const layer = target.graph.layers[layerIdx];
  const fitSeries = newFitSeries(app, f, curve, s.graph?.color ?? '#000000');
  layer.series.push(fitSeries);
  layer.legend.show = true;
  const residuals = o.residuals ? addResiduals(app, target, layerIdx, s, f, o.errs ?? null) : undefined;
  app.current = target.id;

  const content = fitReport(f, s.label, [...(o.notes ?? []), ...maskedNote(s.masked ?? 0)]);
  const report = app.addReport({ ...content, source: target.id }, _t('Ajuste'));
  let resultSheet: string | undefined;
  if (o.toSheet) {
    resultSheet = app.addResultSheet(_t('Ajuste {0}', s.label), [
      { longName: 'x', role: 'X', values: Array.from(f.x) },
      { longName: 'y', role: 'Y', values: Array.from(f.y) },
      { longName: _t('Ajuste'), role: 'Y', values: Array.from(f.fitted) },
      { longName: _t('Resíduo'), role: 'Y', values: Array.from(f.residuals) },
    ], target.id).id;
  }
  if (o.link && s.data) {
    const nonlinear = o.link.spec.model !== 'line' && o.link.spec.model !== 'poly';
    fitSeries.fit = linkFit(app, {
      ...s.data, ...o.link.spec, auto: o.link.auto, label: s.label, notes: o.notes ?? [], report: report.id,
      ...(nonlinear ? { params: f.params.map((q) => q.value) } : {}),
      ...(residuals ? { residuals } : {}),
      ...(resultSheet ? { resultSheet } : {}),
      signature: '',
    });
  }
  app.changed();
  showFitResult(app, f.model, report.id);
  return { series: fitSeries.id, report: report.id };
}

/**
 * Resumo na tela do ajuste feito. A janela mostra o relatório como ele está: se o ajuste for refeito
 * (máscara, dados), ela acompanha, e fecha se o relatório for desfeito.
 */
function showFitResult(app: App, model: string, reportId: string): void {
  const box = document.createElement('div');
  box.className = 'fit-summary';
  let shown = '';
  const fill = (): boolean => {
    const r = findItem(app.project, reportId, 'report');
    if (!r) return false;
    const icon = app.fitIcon(reportId);
    const now = JSON.stringify([r.notes, r.tables, icon?.className]);
    if (now === shown) return true;
    shown = now;
    const line = (cls: string, text: string) => {
      const p = document.createElement('p');
      p.className = cls;
      p.textContent = text;
      return p;
    };
    const [formula, ...notes] = r.notes;
    box.replaceChildren(
      ...(icon ? [icon] : []),
      line('form-note mono', formula ?? ''),
      ...notes.filter((n) => variants('Atenção:').some((v) => n.startsWith(v))).map((n) => line('form-error', n)),
      ...notes.filter((n) => variants('fora do ajuste.').some((v) => n.endsWith(v))).map((n) => line('form-note', n)),
      ...r.tables.map((t) => tableElement(t)),
    );
    return true;
  };
  if (!fill()) return;
  void dialogWindow(_t('Resultado: {0}', model), box, [{ label: 'OK', value: 'ok', primary: true }], { sync: fill });
}

/**
 * Painel de resíduos embaixo dos dados, com o X comum. Se já houver um (outro ajuste no mesmo
 * gráfico), a nova curva de resíduos entra nele. Gráficos com camadas livres não são mexidos.
 */
function addResiduals(app: App, gi: GraphItem, layerIdx: number, s: Source, f: FitResult, errs: number[] | null): string | undefined {
  const g = gi.graph;
  let rl = g.layers.find((l) => l.role === 'residuals');
  if (!rl) {
    if (g.layers.length > 1) return;
    const main = g.layers[layerIdx];
    rl = newLayer(uid(app.project, 'l'));
    rl.role = 'residuals';
    rl.legend.show = false;
    rl.yAxis.title = _t('Resíduo');
    rl.xAxis = structuredClone(main.xAxis); // no empilhamento, o X da camada de baixo vale para as duas
    // os ticks e as fontes acompanham o painel dos dados
    const { ticks, minor, tickFont, titleFont } = main.yAxis;
    Object.assign(rl.yAxis, structuredClone({ ticks, minor, ...(tickFont ? { tickFont } : {}), ...(titleFont ? { titleFont } : {}) }));
    g.layers.push(rl);
    g.stack = { weights: [3, 1], gap: 8 };
    g.height = Math.round(g.height * 1.25);
  }
  const k = rl.series.length;
  const rs = defaultSeries(uid(app.project, 'r'), _t('Resíduos: {0}', s.label), 'scatter', k);
  rs.color = s.graph?.color ?? (k === 0 ? '#000000' : rs.color);
  rs.symbolSize = 6;
  rs.data = { x: Array.from(f.x), y: Array.from(f.residuals), yErr: errs && errs.length === f.x.length ? errs : null };
  rl.series.push(rs);
  if (!isStacked(g)) g.stack = null;
  return rs.id;
}

/** Marca o ajuste como em dia com os pontos de agora. */
function linkFit(app: App, link: FitLink): FitLink {
  const d = fitPoints(app.project, link);
  if (d) link.signature = signatureOf(d);
  delete link.error;
  delete link.failed;
  return link;
}

function uniqueGraphName(app: App): string {
  const used = new Set(app.project.items.map((i) => i.name));
  for (let k = 1; ; k++) if (!used.has(k === 1 ? _t('Gráfico') : _t('Gráfico{0}', k))) return k === 1 ? _t('Gráfico') : _t('Gráfico{0}', k);
}

// ================================================================ estatística

function selectedNumeric(app: App, min: number, what: string): Column[] | null {
  const s = app.sheet;
  if (!s) { void showError(_t('Para {0}, selecione colunas numa planilha.', what)); return null; }
  let cols = app.grid.selectedColumns().filter((c) => c.role !== 'L' && c.values.some(Number.isFinite));
  if (cols.length < min) cols = s.columns.filter((c) => c.role !== 'L' && c.role !== 'N' && c.values.some(Number.isFinite));
  if (cols.length < min) { void showError(_t('Para {0}, selecione pelo menos {1} coluna(s) com números.', what, min)); return null; }
  return cols;
}

/** Nota do relatório sobre as células que a máscara deixou de fora. */
function maskNotes(cols: Column[]): string[] {
  const n = cols.reduce((s, c) => s + c.values.length - keptValues(c).length, 0);
  return n ? [_t('{0} fora do cálculo.', maskedCount(n, 'célula'))] : [];
}

export function descriptiveCommand(app: App): void {
  const cols = selectedNumeric(app, 1, _t('a estatística descritiva'));
  if (!cols) return;
  const tables = descriptiveTables(cols.map((c) => ({ name: c.longName || c.name, values: keptValues(c) })));
  app.beginChange();
  app.addReport({
    title: _t('Estatística descritiva — {0}', app.sheet!.name),
    notes: [_t('DP: desvio padrão amostral (n − 1). EP: erro padrão da média. Quartis por interpolação linear (como o QUARTIL.INC do Excel). Curtose: excesso (0 para a normal).'), ...maskNotes(cols)],
    source: app.sheet!.id,
    tables,
    sideBySide: true,
  }, _t('Estatística##report'), true);
  app.changed();
}

export function pearsonCommand(app: App): void {
  const cols = selectedNumeric(app, 2, _t('a correlação de Pearson'));
  if (!cols) return;
  const names = cols.map((c) => c.longName || c.name);
  const pairs: (string | number)[][] = [];
  const mr: (string | number)[][] = names.map((n) => [n]);
  try {
    for (let i = 0; i < cols.length; i++) {
      for (let j = 0; j < cols.length; j++) {
        if (i === j) { mr[i].push(1); continue; }
        const p = pearson(hideRows(cols[i].values, rowMask(cols[i].values.length, cols[i])), hideRows(cols[j].values, rowMask(cols[j].values.length, cols[j])));
        mr[i].push(p.r);
        if (j > i) pairs.push([`${names[i]} × ${names[j]}`, p.n, p.r, p.r2, p.t, p.p]);
      }
    }
  } catch (e) { void showError((e as Error).message); return; }
  app.beginChange();
  const tables: ReportTable[] = [{ title: _t('Pares'), header: [_t('Par'), 'N', 'r', 'r²', 't', 'valor-p'], rows: pairs }];
  if (cols.length > 2) tables.push({ title: _t('Matriz de r'), header: ['', ...names], rows: mr });
  app.addReport({
    title: _t('Correlação de Pearson — {0}', app.sheet!.name),
    source: app.sheet!.id,
    notes: [_t('valor-p bilateral do teste t (H0: ρ = 0), com N − 2 graus de liberdade. Linhas com célula vazia são ignoradas em cada par.'), ...maskNotes(cols)],
    tables,
  }, _t('Pearson'), true);
  app.changed();
}

/** Passo do X associado (para converter atrasos em unidades de X), ou null. */
function stepOf(sheet: Sheet, col: Column): { dt: number; units: string; title: string } | null {
  const x = xFor(sheet, col);
  if (!x) return null;
  try {
    const dt = uniformStep(x.values.slice(0, col.values.length));
    return { dt, units: x.units, title: x.longName || x.name };
  } catch { return null; }
}

export async function correlationCommand(app: App, auto: boolean): Promise<void> {
  const what = auto ? _t('a autocorrelação') : _t('a correlação cruzada');
  const cols = selectedNumeric(app, auto ? 1 : 2, what);
  if (!cols) return;
  const s = app.sheet!;
  const opts = s.columns.filter((c) => c.role !== 'L' && c.values.some(Number.isFinite)).map((c): [string, string] => [c.id, `${c.name}${c.longName ? ` — ${c.longName}` : ''}`]);
  const fields: Field[] = [{ kind: 'select', key: 'a', label: auto ? _t('Coluna') : _t('Sinal A'), value: cols[0].id, options: opts }];
  if (!auto) fields.push({ kind: 'select', key: 'b', label: _t('Sinal B'), value: cols[1].id, options: opts });
  fields.push(
    { kind: 'select', key: 'norm', label: _t('Normalização'), value: 'coef', options: [['coef', _t('Coeficiente (pico = 1 na autocorrelação)')], ['imparcial', _t('Imparcial (÷ termos de cada atraso)')], ['nenhuma', _t('Nenhuma (soma)')]] },
    { kind: 'check', key: 'mean', label: _t('Subtrair as médias'), value: true },
    { kind: 'number', key: 'lag', label: _t('Atraso máximo (amostras)'), value: null, placeholder: _t('todos') },
    { kind: 'note', label: auto ? 'R(m) = Σ a[n+m]·a[n].' : _t('R(m) = Σ a[n+m]·b[n]: atraso positivo quando A vem depois de B.') },
  );
  if (s.columns.some((c) => c.masked)) fields.push({ kind: 'note', label: _t('Há células mascaradas: a correlação usa todas, porque precisa do sinal inteiro, com passo constante.') });
  const v = await formDialog(auto ? _t('Autocorrelação') : _t('Correlação cruzada'), fields, { remember: { id: auto ? 'acorr' : 'xcorr', keys: ['norm', 'mean'] } });
  if (!v) return;
  const a = s.columns.find((c) => c.id === v.a)!;
  const b = auto ? a : s.columns.find((c) => c.id === v.b)!;
  let res;
  try {
    res = crossCorrelation(a.values, b.values, { normalization: v.norm as CorrNormalization, removeMean: !!v.mean, maxLag: (v.lag as number | null) ?? undefined });
  } catch (e) { void showError((e as Error).message); return; }
  const st = stepOf(s, a);
  const lags = Array.from(res.lags, (m) => (st ? m * st.dt : m));
  const name = auto ? _t('Autocorrelação {0}', a.longName || a.name) : _t('Correlação {0} × {1}', a.longName || a.name, b.longName || b.name);
  app.beginChange();
  const out = app.addResultSheet(name, [
    { longName: st ? _t('Atraso') : _t('Atraso (amostras)'), units: st?.units ?? '', role: 'X', values: lags },
    { longName: auto ? _t('Autocorrelação') : _t('Correlação'), role: 'Y', values: Array.from(res.values) },
  ], s.id);
  app.addLineGraph(_t('Gráfico {0}', name), out, 0, [1]);
  app.changed();
}

const sentence = (m: string) => `${m[0].toUpperCase()}${m.slice(1)}.`;
const binsProblem = (b: number | null) => (b !== null && !(Number.isInteger(b) && b >= 1 && b <= MAX_BINS) ? _t('O número de intervalos deve ser um inteiro de 1 a {0}.', MAX_BINS) : null);
const numericColumns = (s: Sheet) => s.columns.filter((c) => c.role !== 'L' && c.values.some(Number.isFinite));
const columnOptions = (cols: Column[]) => cols.map((c): [string, string] => [c.id, `${c.name}${c.longName ? ` — ${c.longName}` : ''}`]);

export function histNotes(t: HistTable, values: number[]): string[] {
  const d = descriptive(values);
  return [_t('{0} {1} barras (largura {2}), com y0 = 0 fixo.', HIST_FIT_NOTE, t.counts.length, fmtNum(t.binWidth)), _t('Dos dados: N = {0}; média = {1}; desvio padrão = {2}.', t.n, fmtNum(d.mean), fmtNum(d.sd))];
}

export async function histogramCommand(app: App): Promise<void> {
  // num gráfico de histograma, o mesmo comando altera o que está ali
  if (app.graphItem && currentHistogram(app)) return editHistogramCommand(app);
  const cols = selectedNumeric(app, 1, _t('o histograma'));
  if (!cols) return;
  const s = app.sheet!;
  const valuesOf = (id: unknown) => keptValues(s.columns.find((c) => c.id === id)!).filter(Number.isFinite);
  const byWidth = (vv: Values) => binsByWidth(valuesOf(vv.col), vv.width as number, (vv.min as number | null) ?? undefined, (vv.max as number | null) ?? undefined);
  const v = await formDialog(_t('Histograma'), [
    { kind: 'select', key: 'col', label: _t('Coluna'), value: cols[0].id, options: columnOptions(numericColumns(s)) },
    { kind: 'number', key: 'bins', label: _t('Número de intervalos'), value: null, placeholder: _t('automático (Sturges)') },
    { kind: 'number', key: 'width', label: _t('Largura do intervalo'), value: null, placeholder: _t('pelo número de intervalos') },
    { kind: 'number', key: 'min', label: _t('De'), value: null, placeholder: _t('mínimo dos dados') },
    { kind: 'number', key: 'max', label: _t('Até'), value: null, placeholder: _t('máximo dos dados') },
    { kind: 'select', key: 'norm', label: _t('Altura das barras'), value: 'count', options: Object.entries(HIST_Y) },
    { kind: 'check', key: 'fit', label: _t('Ajustar uma gaussiana'), value: true },
    { kind: 'note', label: _t('Preencha o número de intervalos ou a largura. Com a largura, o último intervalo fica inteiro, mesmo que passe de “Até”.') },
  ], {
    validate: (vv) => {
      const b = vv.bins as number | null;
      if (b !== null && vv.width !== null) return _t('Preencha só um: o número de intervalos ou a largura.');
      if (binsProblem(b)) return binsProblem(b);
      if (vv.min !== null && vv.max !== null && (vv.min as number) >= (vv.max as number)) return _t('“De” deve ser menor que “Até”.');
      if (vv.width !== null) {
        try { byWidth(vv); }
        catch (e) { return sentence((e as Error).message); }
      }
      return null;
    },
    remember: { id: 'hist', keys: ['norm', 'fit'] },
  });
  if (!v) return;
  const col = s.columns.find((c) => c.id === v.col)!;
  const data = keptValues(col).filter(Number.isFinite);
  const settings: HistSettings = { bins: v.bins as number | null, width: v.width as number | null, from: v.min as number | null, to: v.max as number | null, norm: v.norm as HistNorm };
  let h: HistTable;
  try { h = computeHistogram(data, settings); }
  catch (e) { void showError((e as Error).message); return; }
  const name = col.longName || col.name;
  app.beginChange();
  const out = app.addResultSheet(_t('Histograma {0}', name), [
    { longName: HIST_X, units: col.units, role: 'X', values: h.centers },
    { longName: HIST_Y[settings.norm], role: 'Y', values: h.heights },
    { longName: HIST_N, role: 'N', values: h.counts },
  ], s.id);
  const info: HistInfo = { ...settings, sheet: s.id, column: col.id, signature: dataSignature(data) };
  out.histogram = info;
  const gi = app.addLineGraph(_t('Gráfico histograma {0}', name), out, 0, [1]);
  const layer = gi.graph.layers[0];
  layer.xAxis.title = columnTitle(col);
  const bars = layer.series[0];
  Object.assign(bars, { kind: 'bar', color: '#000000', fillColor: '#c8c8c8', lineWidth: 1, name });
  if (v.fit) {
    try {
      const f = fitHistogram(h);
      const src: Source = {
        label: name, x: h.centers, y: h.heights, yErr: null, xTitle: layer.xAxis.title, yTitle: layer.yAxis.title, graph: { item: gi, layer: 0, color: '#000000', xlog: false },
        data: { sheet: out.id, x: out.columns[0].id, y: out.columns[1].id, yErr: null, xErr: null, rows: null },
      };
      // como em fitHistogram: gaussiana com a linha de base presa em zero
      const spec: FitSpec = { model: 'gauss', fixed: [true, false, false, false], xmin: null, xmax: null, weight: false, scaleErrors: true };
      const made = applyFit(app, src, f, { toSheet: false, residuals: false, snapshot: false, notes: histNotes(h, data), link: { spec, auto: true } });
      Object.assign(info, { fitSeries: made.series, fitReport: made.report });
      return;
    } catch (e) { void showError(_t('Ajuste gaussiano: {0}', (e as Error).message)); }
  }
  app.changed();
}

// ------------------------------------------------------------ alterar um histograma

/** Onde as barras do histograma `sheet` estão desenhadas. */
function histogramLayers(app: App, sheet: Sheet): { item: GraphItem; layer: Layer }[] {
  return app.project.items.flatMap((item) => (item.kind === 'graph'
    ? allLayers(item.graph).filter((l) => l.series.some((s) => s.ref?.sheet === sheet.id && s.ref.y === sheet.columns[1]?.id)).map((layer) => ({ item, layer }))
    : []));
}

/** O histograma da janela ativa: a própria planilha de resultados ou a das barras do gráfico. */
export function currentHistogram(app: App, sheetId?: string): Sheet | null {
  const g = app.graphItem?.graph;
  const ids = sheetId ? [sheetId] : app.sheet ? [app.sheet.id] : g ? allLayers(g).flatMap((l) => l.series.map((s) => s.ref?.sheet)) : [];
  for (const id of ids) {
    const s = app.project.items.find((i): i is Sheet => i.kind === 'sheet' && i.id === id);
    if (s && histogramInfo(app.project, s)) return s;
  }
  return null;
}

/** Refaz um histograma no lugar: a planilha, as barras e a gaussiana, se houver. */
export async function editHistogramCommand(app: App, sheetId?: string): Promise<void> {
  const first = currentHistogram(app, sheetId);
  if (!first) { void showError(_t('Para alterar um histograma, abra o gráfico ou a planilha dele.')); return; }
  const id = first.id;
  const at = () => {
    const sheet = currentHistogram(app, id);
    if (!sheet) return null;
    const info = histogramInfo(app.project, sheet)!;
    const source = app.project.items.find((i): i is Sheet => i.kind === 'sheet' && i.id === info.sheet)!;
    return { sheet, info, source, col: source.columns.find((c) => c.id === info.column) };
  };
  const INTERVALS = ['col', 'by', 'width', 'bins', 'from', 'to'];
  await editDialog({
    title: _t('Alterar: {0}', first.name), owner: app.item?.id,
    fields: () => {
      const t = at();
      if (!t) return null;
      const { sheet, info, source, col } = t;
      const centers = sheet.columns[0].values.filter(Number.isFinite);
      const width = centers.length > 1 ? (centers[centers.length - 1] - centers[0]) / (centers.length - 1) : null;
      const layers = histogramLayers(app, sheet);
      const fitted = layers.some(({ layer }) => layer.series.some((s) => s.id === info.fitSeries))
        || app.project.items.some((i) => i.id === info.fitReport);
      return [
        ...(col ? [] : [{ kind: 'select', key: 'col', label: _t('Coluna dos dados'), value: '', options: [['', _t('escolha…')], ...columnOptions(numericColumns(source))] } as Field]),
        { kind: 'select', key: 'by', label: _t('Definir os intervalos'), value: info.bins === null ? 'width' : 'bins', options: [['width', _t('pela largura')], ['bins', _t('pelo número')]] },
        { kind: 'number', key: 'width', label: _t('Largura do intervalo'), value: info.width ?? (width === null ? null : Number(width.toPrecision(6))), hideWhen: { key: 'by', is: 'bins' } },
        { kind: 'number', key: 'bins', label: _t('Número de intervalos'), value: info.bins ?? centers.length, placeholder: _t('automático (Sturges)'), hideWhen: { key: 'by', is: 'width' } },
        { kind: 'number', key: 'from', label: _t('De'), value: info.from },
        { kind: 'number', key: 'to', label: _t('Até'), value: info.to },
        { kind: 'select', key: 'norm', label: _t('Altura das barras'), value: info.norm, options: Object.entries(HIST_Y) },
        ...(layers.length ? [{ kind: 'check', key: 'fit', label: _t('Ajustar uma gaussiana'), value: fitted } as Field] : []),
        { kind: 'note', label: _t('Refaz a planilha e o gráfico deste histograma com os dados atuais. Outros ajustes feitos sobre ele não são refeitos.') },
      ];
    },
    validate: (v) => {
      if (v.col === '') return _t('Escolha a coluna dos dados.');
      if (v.by === 'bins' && binsProblem(v.bins as number | null)) return binsProblem(v.bins as number | null);
      if (v.by === 'width' && v.width !== null && !((v.width as number) > 0)) return _t('A largura deve ser maior que zero.');
      if (v.from !== null && v.to !== null && (v.from as number) >= (v.to as number)) return _t('“De” deve ser menor que “Até”.');
      return null;
    },
    apply: (v, touched) => {
      const { sheet, info, source, col: known } = at()!;
      const col = known ?? source.columns.find((c) => c.id === v.col)!;
      // sem mexer nos intervalos, vale o que estava guardado (a largura mostrada é arredondada)
      const intervals = INTERVALS.some((k) => touched.has(k))
        ? { bins: v.by === 'bins' ? v.bins as number | null : null, width: v.by === 'width' ? v.width as number | null : null, from: v.from as number | null, to: v.to as number | null }
        : { bins: info.bins, width: info.width, from: info.from, to: info.to };
      const settings: HistSettings = { ...intervals, norm: v.norm as HistNorm };
      const data = keptValues(col).filter(Number.isFinite);
      let h: HistTable, f: FitResult | null = null;
      try { h = computeHistogram(data, settings); }
      catch (e) { throw new Error(sentence((e as Error).message)); }
      if (v.fit) {
        try { f = fitHistogram(h); }
        catch (e) { throw new Error(sentence(_t('ajuste gaussiano: {0} (desmarque o ajuste para só refazer as barras)', (e as Error).message))); }
      }
      app.beginChange();
      redoHistogram(app, sheet, col, { ...settings, sheet: source.id, column: col.id, fitSeries: info.fitSeries, fitReport: info.fitReport, auto: info.auto, signature: dataSignature(data) }, h, f, v.fit === false);
      app.changed();
      if (f?.message) app.status(_t('Atenção, ajuste gaussiano: {0}.', f.message));
    },
  });
}

function redoHistogram(app: App, sheet: Sheet, col: Column, info: HistInfo, h: HistTable, f: FitResult | null, dropFit: boolean): void {
  const [x, y, n] = sheet.columns;
  const layers = histogramLayers(app, sheet);
  const oldTitle = y.longName;
  x.values = h.centers; x.units = col.units;
  y.values = h.heights; y.longName = HIST_Y[info.norm];
  n.values = h.counts;
  // os intervalos mudaram: a máscara das barras antigas não vale para as novas
  for (const c of [x, y, n]) delete c.masked;
  for (const { layer } of layers) if (layer.yAxis.title === oldTitle) layer.yAxis.title = y.longName;
  const drawn = layers.find(({ layer }) => layer.series.some((s) => s.id === info.fitSeries));
  const report = app.project.items.find((i) => i.id === info.fitReport && i.kind === 'report' && layers.some(({ item }) => item.id === i.source));
  const host = drawn ?? layers[0];
  if (f && host) {
    const label = col.longName || col.name;
    const curve = sampleFit(f, host.layer.xAxis.scale === 'log');
    const old = drawn?.layer.series.find((s) => s.id === info.fitSeries);
    if (old) old.data = curve;
    else {
      const s = newFitSeries(app, f, curve, '#000000');
      host.layer.series.push(s);
      host.layer.legend.show = true;
      info.fitSeries = s.id;
    }
    const notes = histNotes(h, keptValues(col).filter(Number.isFinite));
    const content = fitReport(f, label, notes);
    if (report?.kind === 'report') Object.assign(report, content);
    else info.fitReport = app.addReport({ ...content, source: host.item.id }, _t('Ajuste')).id;
    const link = host.layer.series.find((q) => q.id === info.fitSeries)?.fit;
    if (link) linkFit(app, Object.assign(link, { notes, label, report: info.fitReport, params: f.params.map((q) => q.value) }));
  } else if (dropFit) {
    if (drawn) { drawn.layer.series = drawn.layer.series.filter((s) => s.id !== info.fitSeries); pruneBands(drawn.layer); }
    if (report) app.project.items = app.project.items.filter((i) => i !== report);
    delete info.fitSeries;
    delete info.fitReport;
  }
  if (info.fitSeries === undefined) delete info.fitSeries;
  if (info.fitReport === undefined) delete info.fitReport;
  sheet.histogram = info;
}

const fmtNum = (x: number) => localNumber(Number(x.toPrecision(6)).toString());

export async function fftCommand(app: App): Promise<void> {
  const srcs = needSources(app, _t('a FFT'));
  if (!srcs) return;
  const fields: Field[] = [];
  if (srcs.length > 1) fields.push({ kind: 'select', key: 'src', label: _t('Sinal'), value: '0', options: srcs.map((s, i) => [String(i), s.label]) });
  fields.push(
    { kind: 'select', key: 'win', label: _t('Janela##fftwin'), value: 'retangular', options: [['retangular', _t('Retangular (nenhuma)')], ['hann', _t('Hann')], ['hamming', _t('Hamming')], ['blackman', _t('Blackman')]] },
    { kind: 'check', key: 'mean', label: _t('Remover a média (componente DC)'), value: true },
    { kind: 'check', key: 'pad', label: _t('Completar com zeros até potência de 2'), value: false },
    { kind: 'check', key: 'log', label: _t('Gráfico da amplitude em escala log'), value: false },
    { kind: 'note', label: _t('Amplitude de pico unilateral: um cosseno de amplitude A aparece com altura A. A coluna X deve ter passo constante.') },
  );
  if (srcs.some((s) => s.masked)) fields.push({ kind: 'note', label: _t('Há pontos mascarados: a FFT usa todos, porque precisa do sinal inteiro, com passo constante.') });
  const v = await formDialog('FFT', fields, { remember: { id: 'fft', keys: ['win', 'mean', 'pad', 'log'] } });
  if (!v) return;
  const s = srcs[Number(v.src ?? 0)];
  const d = cleanData(s.x, s.allY ?? s.y);
  let sp;
  try { sp = spectrum(d.x, d.y, { window: v.win as WindowName, removeMean: !!v.mean, zeroPad: !!v.pad }); }
  catch (e) { void showError(`FFT: ${(e as Error).message}`); return; }
  const xUnits = s.sheet?.x?.units ?? '';
  const fUnits = xUnits === 's' ? 'Hz' : xUnits === 'ms' ? 'kHz' : xUnits === 'µs' || xUnits === 'us' ? 'MHz' : xUnits ? `1/${xUnits}` : '';
  app.beginChange();
  const out = app.addResultSheet(`FFT ${s.label}`, [
    { longName: _t('Frequência'), units: fUnits, role: 'X', values: Array.from(sp.freq) },
    { longName: _t('Amplitude'), role: 'Y', values: Array.from(sp.amplitude) },
    { longName: _t('Potência'), role: 'Y', values: Array.from(sp.power) },
    { longName: _t('Fase'), units: 'rad', role: 'Y', values: Array.from(sp.phase) },
  ], s.graph?.item.id ?? s.sheet?.sheet.id);
  app.addLineGraph(_t('Gráfico FFT {0}', s.label), out, 0, [1], { ylog: !!v.log });
  app.changed();
}
