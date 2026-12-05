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
import { columnTitle, findColumn, uid, xFor, errFor, type Column, type GraphItem, type ReportTable, type Sheet } from '../core/project';
import { crossCorrelation, descriptive, descriptiveTables, histogram, pearson, type CorrNormalization } from '../core/stats';
import { defaultSeries, isStacked, newGraph, newLayer } from '../plot/model';
import { showError } from '../platform';
import { buildFields, dialogWindow, formDialog, readNumber, type Field } from './dialogs';
import { localNumber } from './prefs';
import { recallFields, rememberValues } from './prefs';
import { tableElement } from './report';

interface Source {
  label: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  yErr: ArrayLike<number> | null;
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
        if (!s.visible || s.name.startsWith('Ajuste')) continue;
        if (!res(s)) continue;
        // os dados são lidos na hora de calcular: com a janela aberta ainda dá para editar a planilha
        const d = () => app.resolver()(s)!;
        out.push({
          label: s.name || 'curva', xTitle: l.xAxis.title, yTitle: l.yAxis.title,
          xColumn: s.ref?.x ? findColumn(app.project, s.ref.sheet, s.ref.x) : undefined,
          get x() { return d().x; }, get y() { return d().y; }, get yErr() { return d().yErr ?? null; },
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
    const cut = <T extends ArrayLike<number>>(v: T) => (rows ? Array.from(v).slice(rows[0], rows[1] + 1) : v);
    out.push({
      label: y.longName || y.name,
      get x() { return cut(x ? x.values : y.values.map((_, i) => i + 1)); }, get y() { return cut(y.values); }, get yErr() { return e ? cut(e.values) : null; },
      xTitle: x ? columnTitle(x) : 'Linha', yTitle: columnTitle(y), sheet: { sheet: sh, x, y, yErr: e }, xColumn: x ?? undefined,
    });
  }
  return out;
}

function needSources(app: App, what: string): Source[] | null {
  const s = sources(app);
  if (s.length === 0) {
    void showError(`Para ${what}, abra um gráfico ou selecione uma coluna Y numa planilha.`);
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
const FIT_KEYS = ['origin', 'weight', 'scale', 'resid', 'sheet'];

export async function fitCommand(app: App, preset: ModelChoice = 'line'): Promise<void> {
  const srcs = needSources(app, 'fazer um ajuste');
  if (!srcs) return;
  const fields: Field[] = [];
  if (srcs.length > 1) fields.push({ kind: 'select', key: 'src', label: 'Dados', value: '0', options: srcs.map((s, i) => [String(i), s.label]) });
  fields.push(
    { kind: 'select', key: 'model', label: 'Modelo', value: preset, options: [['line', 'Reta (y = a + b·x)'], ['poly', 'Polinômio'], ...MODELS.map((m): [string, string] => [m.id, m.model]), ['user', 'Função do usuário…']] },
    { kind: 'number', key: 'order', label: 'Ordem', value: 2 },
    { kind: 'text', key: 'expr', label: 'y =', value: 'y0 + A*exp(-x/t)', mono: true, hint: 'x é a variável; as outras letras são os parâmetros' },
    { kind: 'check', key: 'origin', label: 'Passar pela origem (a = 0)', value: false },
    { kind: 'number', key: 'xmin', label: 'Ajustar de x =', value: null, placeholder: 'início' },
    { kind: 'number', key: 'xmax', label: 'até x =', value: null, placeholder: 'fim' },
    { kind: 'check', key: 'weight', label: 'Ponderar pelos erros em Y (w = 1/σ²)', value: true },
    { kind: 'check', key: 'scale', label: 'Escalar os erros por √χ²red', value: true },
    { kind: 'check', key: 'resid', label: 'Painel de resíduos embaixo do gráfico', value: true },
    { kind: 'check', key: 'sheet', label: 'Gravar dados, ajuste e resíduos numa planilha', value: false },
  );
  const { root, values, inputs } = buildFields(recallFields('fit', fields, FIT_KEYS));
  const formula = document.createElement('p');
  formula.className = 'form-note mono';
  const params = document.createElement('div');
  params.className = 'fit-params';
  const err = document.createElement('p');
  err.className = 'form-error';
  root.append(formula, params, err);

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
      note.textContent = `Variável: ${variable}${column ? ` (coluna ${column.name})` : ''}. Deixe os valores iniciais em branco para o Fourier procurá-los.`;
      params.append(note);
    }
    const t = document.createElement('table');
    t.innerHTML = '<thead><tr><th>Parâmetro</th><th>Valor inicial</th><th>Fixo</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const name of model.names) {
      const tr = document.createElement('tr');
      const a = document.createElement('td'); a.textContent = name;
      const b = document.createElement('td'); const vi = document.createElement('input'); vi.type = 'text'; vi.spellcheck = false; b.append(vi);
      const c = document.createElement('td'); const fx = document.createElement('input'); fx.type = 'checkbox'; c.append(fx);
      tr.append(a, b, c); tb.append(tr);
      paramInputs.push({ value: vi, fixed: fx });
      if (user) {
        vi.placeholder = 'automático';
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
    btn.textContent = user ? 'Procurar valores iniciais' : 'Estimar valores iniciais';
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
        if (!order || !Number.isInteger(order)) return 'A ordem deve ser um inteiro de 1 a 12.';
        result = polyFit(d.x, d.y, order, opts);
      } else {
        if (!model) return err.textContent || 'Modelo inválido.';
        const p0 = initial();
        const user = model.id === 'user';
        const bad = p0.findIndex((p) => (p === null && !user) || Number.isNaN(p));
        if (bad >= 0) return `Valor inicial de ${model.names[bad]} inválido.`;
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
  const r = await dialogWindow('Ajuste de curva', root, [{ label: 'Cancelar', value: 'cancel' }, { label: 'Ajustar', value: 'ok', primary: true }], {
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
  if (values().model === 'user' && variable && variable !== 'x') notes.push(`Variável independente: ${variable} (coluna X).`);
  if (searched) notes.push('Valores iniciais procurados automaticamente.');
  applyFit(app, src(), result, { toSheet: !!values().sheet, residuals: !!values().resid, errs, notes });
}

function fitTables(f: FitResult): ReportTable[] {
  const t: ReportTable[] = [{
    title: 'Parâmetros',
    header: ['Parâmetro', 'Valor', 'Erro padrão', ''],
    rows: f.params.map((p) => [p.name, p.value, p.fixed ? 0 : p.error, p.fixed ? 'fixo' : '']),
  }];
  if (f.derived.length) t.push({ title: 'Grandezas derivadas', header: ['Grandeza', 'Valor', 'Erro padrão'], rows: f.derived.map((p) => [p.name, p.value, p.error]) });
  const stats: (string | number)[][] = [
    ['Pontos', f.n], ['Graus de liberdade', f.dof],
    [f.weighted ? 'χ² (soma ponderada dos resíduos²)' : 'Soma dos resíduos²', f.chi2],
    ['χ² reduzido', f.chi2red], ['R²', f.r2], ['R² ajustado', f.adjR2],
  ];
  if (f.pearsonR !== undefined) stats.push(['r de Pearson', f.pearsonR]);
  if (f.fValue !== undefined) stats.push(['F', f.fValue], ['valor-p (F)', f.pValue!]);
  if (f.iterations !== undefined) stats.push(['Iterações', f.iterations]);
  t.push({ title: 'Qualidade do ajuste', header: ['Estatística', 'Valor'], rows: stats });
  return t;
}

interface ApplyOpts {
  toSheet: boolean;
  residuals: boolean;
  errs?: number[] | null;
  notes?: string[];
  /** false quando quem chama já abriu o passo de desfazer. */
  snapshot?: boolean;
}

function applyFit(app: App, s: Source, f: FitResult, o: ApplyOpts): void {
  if (o.snapshot !== false) app.beginChange();
  // curva ajustada, amostrada na faixa dos dados usados
  let x0 = Infinity, x1 = -Infinity;
  for (const v of f.x) { x0 = Math.min(x0, v); x1 = Math.max(x1, v); }
  const N = 600;
  const logx = !!s.graph?.xlog && x0 > 0;
  const xs = Array.from({ length: N }, (_, i) => (logx ? x0 * Math.pow(x1 / x0, i / (N - 1)) : x0 + ((x1 - x0) * i) / (N - 1)));
  const ys = xs.map((x) => f.evaluate(x));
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
  const fitSeries = defaultSeries(uid(app.project, 'r'), `Ajuste: ${f.model}`, 'line', 1);
  fitSeries.color = (s.graph?.color ?? '#000000').toLowerCase() === '#e41a1c' ? '#000000' : '#e41a1c';
  fitSeries.lineWidth = 2;
  fitSeries.data = { x: xs, y: ys };
  layer.series.push(fitSeries);
  layer.legend.show = true;
  if (o.residuals) addResiduals(app, target, layerIdx, s, f, o.errs ?? null);
  app.current = target.id;

  const notes = [
    f.formula,
    f.weighted ? 'Ajuste ponderado pelos erros em Y (w = 1/σ²).' : 'Ajuste sem pesos.',
    f.scaledErrors ? 'Erros padrão multiplicados por √χ²red.' : 'Erros padrão sem escala por √χ²red.',
  ];
  if (o.notes) notes.push(...o.notes);
  if (f.message) notes.push(`Atenção: ${f.message}.`);
  const tables = fitTables(f);
  app.addReport({ title: `Ajuste ${f.model.toLowerCase()} — ${s.label}`, notes, tables, source: target.id }, 'Ajuste');
  if (o.toSheet) {
    app.addResultSheet(`Ajuste ${s.label}`, [
      { longName: 'x', role: 'X', values: Array.from(f.x) },
      { longName: 'y', role: 'Y', values: Array.from(f.y) },
      { longName: 'Ajuste', role: 'Y', values: Array.from(f.fitted) },
      { longName: 'Resíduo', role: 'Y', values: Array.from(f.residuals) },
    ], target.id);
  }
  app.changed();
  // resumo na tela
  const box = document.createElement('div');
  box.className = 'fit-summary';
  const p = document.createElement('p');
  p.className = 'form-note mono';
  p.textContent = f.formula;
  box.append(p);
  if (f.message) { const w = document.createElement('p'); w.className = 'form-error'; w.textContent = `Atenção: ${f.message}.`; box.append(w); }
  for (const t of tables) box.append(tableElement(t));
  void dialogWindow(`Resultado: ${f.model}`, box, [{ label: 'OK', value: 'ok', primary: true }]);
}

/**
 * Painel de resíduos embaixo dos dados, com o X comum. Se já houver um (outro ajuste no mesmo
 * gráfico), a nova curva de resíduos entra nele. Gráficos com camadas livres não são mexidos.
 */
function addResiduals(app: App, gi: GraphItem, layerIdx: number, s: Source, f: FitResult, errs: number[] | null): void {
  const g = gi.graph;
  let rl = g.layers.find((l) => l.role === 'residuals');
  if (!rl) {
    if (g.layers.length > 1) return;
    const main = g.layers[layerIdx];
    rl = newLayer(uid(app.project, 'l'));
    rl.role = 'residuals';
    rl.legend.show = false;
    rl.yAxis.title = 'Resíduo';
    rl.xAxis = structuredClone(main.xAxis); // no empilhamento, o X da camada de baixo vale para as duas
    // os ticks e as fontes acompanham o painel dos dados
    const { ticks, minor, tickFont, titleFont } = main.yAxis;
    Object.assign(rl.yAxis, structuredClone({ ticks, minor, ...(tickFont ? { tickFont } : {}), ...(titleFont ? { titleFont } : {}) }));
    g.layers.push(rl);
    g.stack = { weights: [3, 1], gap: 8 };
    g.height = Math.round(g.height * 1.25);
  }
  const k = rl.series.length;
  const rs = defaultSeries(uid(app.project, 'r'), `Resíduos: ${s.label}`, 'scatter', k);
  rs.color = s.graph?.color ?? (k === 0 ? '#000000' : rs.color);
  rs.symbolSize = 6;
  rs.data = { x: Array.from(f.x), y: Array.from(f.residuals), yErr: errs && errs.length === f.x.length ? errs : null };
  rl.series.push(rs);
  if (!isStacked(g)) g.stack = null;
}

function uniqueGraphName(app: App): string {
  const used = new Set(app.project.items.map((i) => i.name));
  for (let k = 1; ; k++) if (!used.has(k === 1 ? 'Gráfico' : `Gráfico${k}`)) return k === 1 ? 'Gráfico' : `Gráfico${k}`;
}

// ================================================================ estatística

function selectedNumeric(app: App, min: number, what: string): Column[] | null {
  const s = app.sheet;
  if (!s) { void showError(`Para ${what}, selecione colunas numa planilha.`); return null; }
  let cols = app.grid.selectedColumns().filter((c) => c.role !== 'L' && c.values.some(Number.isFinite));
  if (cols.length < min) cols = s.columns.filter((c) => c.role !== 'L' && c.role !== 'N' && c.values.some(Number.isFinite));
  if (cols.length < min) { void showError(`Para ${what}, selecione pelo menos ${min} coluna(s) com números.`); return null; }
  return cols;
}

export function descriptiveCommand(app: App): void {
  const cols = selectedNumeric(app, 1, 'a estatística descritiva');
  if (!cols) return;
  const tables = descriptiveTables(cols.map((c) => ({ name: c.longName || c.name, values: c.values })));
  app.beginChange();
  app.addReport({
    title: `Estatística descritiva — ${app.sheet!.name}`,
    notes: ['DP: desvio padrão amostral (n − 1). EP: erro padrão da média. Quartis por interpolação linear (como o QUARTIL.INC do Excel). Curtose: excesso (0 para a normal).'],
    source: app.sheet!.id,
    tables,
    sideBySide: true,
  }, 'Estatística', true);
  app.changed();
}

export function pearsonCommand(app: App): void {
  const cols = selectedNumeric(app, 2, 'a correlação de Pearson');
  if (!cols) return;
  const names = cols.map((c) => c.longName || c.name);
  const pairs: (string | number)[][] = [];
  const mr: (string | number)[][] = names.map((n) => [n]);
  try {
    for (let i = 0; i < cols.length; i++) {
      for (let j = 0; j < cols.length; j++) {
        if (i === j) { mr[i].push(1); continue; }
        const p = pearson(cols[i].values, cols[j].values);
        mr[i].push(p.r);
        if (j > i) pairs.push([`${names[i]} × ${names[j]}`, p.n, p.r, p.r2, p.t, p.p]);
      }
    }
  } catch (e) { void showError((e as Error).message); return; }
  app.beginChange();
  const tables: ReportTable[] = [{ title: 'Pares', header: ['Par', 'N', 'r', 'r²', 't', 'valor-p'], rows: pairs }];
  if (cols.length > 2) tables.push({ title: 'Matriz de r', header: ['', ...names], rows: mr });
  app.addReport({
    title: `Correlação de Pearson — ${app.sheet!.name}`,
    source: app.sheet!.id,
    notes: ['valor-p bilateral do teste t (H0: ρ = 0), com N − 2 graus de liberdade. Linhas com célula vazia são ignoradas em cada par.'],
    tables,
  }, 'Pearson', true);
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
  const what = auto ? 'a autocorrelação' : 'a correlação cruzada';
  const cols = selectedNumeric(app, auto ? 1 : 2, what);
  if (!cols) return;
  const s = app.sheet!;
  const opts = s.columns.filter((c) => c.role !== 'L' && c.values.some(Number.isFinite)).map((c): [string, string] => [c.id, `${c.name}${c.longName ? ` — ${c.longName}` : ''}`]);
  const fields: Field[] = [{ kind: 'select', key: 'a', label: auto ? 'Coluna' : 'Sinal A', value: cols[0].id, options: opts }];
  if (!auto) fields.push({ kind: 'select', key: 'b', label: 'Sinal B', value: cols[1].id, options: opts });
  fields.push(
    { kind: 'select', key: 'norm', label: 'Normalização', value: 'coef', options: [['coef', 'Coeficiente (pico = 1 na autocorrelação)'], ['imparcial', 'Imparcial (÷ termos de cada atraso)'], ['nenhuma', 'Nenhuma (soma)']] },
    { kind: 'check', key: 'mean', label: 'Subtrair as médias', value: true },
    { kind: 'number', key: 'lag', label: 'Atraso máximo (amostras)', value: null, placeholder: 'todos' },
    { kind: 'note', label: auto ? 'R(m) = Σ a[n+m]·a[n].' : 'R(m) = Σ a[n+m]·b[n]: atraso positivo quando A vem depois de B.' },
  );
  const v = await formDialog(auto ? 'Autocorrelação' : 'Correlação cruzada', fields, { remember: { id: auto ? 'acorr' : 'xcorr', keys: ['norm', 'mean'] } });
  if (!v) return;
  const a = s.columns.find((c) => c.id === v.a)!;
  const b = auto ? a : s.columns.find((c) => c.id === v.b)!;
  let res;
  try {
    res = crossCorrelation(a.values, b.values, { normalization: v.norm as CorrNormalization, removeMean: !!v.mean, maxLag: (v.lag as number | null) ?? undefined });
  } catch (e) { void showError((e as Error).message); return; }
  const st = stepOf(s, a);
  const lags = Array.from(res.lags, (m) => (st ? m * st.dt : m));
  const name = auto ? `Autocorrelação ${a.longName || a.name}` : `Correlação ${a.longName || a.name} × ${b.longName || b.name}`;
  app.beginChange();
  const out = app.addResultSheet(name, [
    { longName: st ? 'Atraso' : 'Atraso (amostras)', units: st?.units ?? '', role: 'X', values: lags },
    { longName: auto ? 'Autocorrelação' : 'Correlação', role: 'Y', values: Array.from(res.values) },
  ], s.id);
  app.addLineGraph(`Gráfico ${name}`, out, 0, [1]);
  app.changed();
}

type HistNorm = 'count' | 'fraction' | 'density';
const HIST_Y: Record<HistNorm, string> = { count: 'Contagem', fraction: 'Fração', density: 'Densidade de probabilidade' };

export async function histogramCommand(app: App): Promise<void> {
  const cols = selectedNumeric(app, 1, 'o histograma');
  if (!cols) return;
  const s = app.sheet!;
  const opts = s.columns.filter((c) => c.role !== 'L' && c.values.some(Number.isFinite)).map((c): [string, string] => [c.id, `${c.name}${c.longName ? ` — ${c.longName}` : ''}`]);
  const v = await formDialog('Histograma', [
    { kind: 'select', key: 'col', label: 'Coluna', value: cols[0].id, options: opts },
    { kind: 'number', key: 'bins', label: 'Número de intervalos', value: null, placeholder: 'automático (Sturges)' },
    { kind: 'number', key: 'min', label: 'De', value: null, placeholder: 'mínimo dos dados' },
    { kind: 'number', key: 'max', label: 'Até', value: null, placeholder: 'máximo dos dados' },
    { kind: 'select', key: 'norm', label: 'Altura das barras', value: 'count', options: Object.entries(HIST_Y) },
    { kind: 'check', key: 'fit', label: 'Ajustar uma gaussiana', value: true },
  ], {
    validate: (vv) => {
      const b = vv.bins as number | null;
      if (b !== null && !(Number.isInteger(b) && b >= 1 && b <= 10000)) return 'O número de intervalos deve ser um inteiro de 1 a 10000.';
      if (vv.min !== null && vv.max !== null && (vv.min as number) >= (vv.max as number)) return '“De” deve ser menor que “Até”.';
      return null;
    },
    remember: { id: 'hist', keys: ['norm', 'fit'] },
  });
  if (!v) return;
  const col = s.columns.find((c) => c.id === v.col)!;
  const data = col.values.filter(Number.isFinite);
  let lo = v.min as number | null, hi = v.max as number | null;
  if (lo === null || hi === null) {
    let a = Infinity, b = -Infinity;
    for (const x of data) { a = Math.min(a, x); b = Math.max(b, x); }
    lo ??= a; hi ??= b;
  }
  let h;
  try { h = histogram(data, (v.bins as number | null) ?? undefined, lo < hi ? [lo, hi] : undefined); }
  catch (e) { void showError((e as Error).message); return; }
  const norm = v.norm as HistNorm;
  const n = data.length;
  const k = norm === 'fraction' ? 1 / n : norm === 'density' ? 1 / (n * h.binWidth) : 1;
  const heights = Array.from(h.counts, (c) => c * k);
  const name = col.longName || col.name;
  app.beginChange();
  const out = app.addResultSheet(`Histograma ${name}`, [
    { longName: 'Centro do intervalo', units: col.units, role: 'X', values: Array.from(h.centers) },
    { longName: HIST_Y[norm], role: 'Y', values: heights },
    { longName: 'Contagem', role: 'N', values: Array.from(h.counts) },
  ], s.id);
  const gi = app.addLineGraph(`Gráfico histograma ${name}`, out, 0, [1]);
  const layer = gi.graph.layers[0];
  layer.xAxis.title = columnTitle(col);
  const bars = layer.series[0];
  Object.assign(bars, { kind: 'bar', color: '#000000', fillColor: '#c8c8c8', lineWidth: 1, name });
  const d = descriptive(data);
  if (v.fit) {
    const gauss = modelById('gauss')!;
    const p0 = gauss.guess(Float64Array.from(h.centers), Float64Array.from(heights));
    p0[0] = 0;
    try {
      const f = nonlinearFit(gauss, h.centers, heights, p0, { fixed: [true, false, false, false], scaleErrors: true });
      const src: Source = { label: name, x: h.centers, y: heights, yErr: null, xTitle: layer.xAxis.title, yTitle: layer.yAxis.title, graph: { item: gi, layer: 0, color: '#000000', xlog: false } };
      applyFit(app, src, f, {
        toSheet: false, residuals: false, snapshot: false,
        notes: [`Ajuste às alturas das ${h.counts.length} barras (largura ${fmtNum(h.binWidth)}), com y0 = 0 fixo.`, `Dos dados: N = ${n}; média = ${fmtNum(d.mean)}; desvio padrão = ${fmtNum(d.sd)}.`],
      });
      return;
    } catch (e) { void showError(`Ajuste gaussiano: ${(e as Error).message}`); }
  }
  app.changed();
}

const fmtNum = (x: number) => localNumber(Number(x.toPrecision(6)).toString());

export async function fftCommand(app: App): Promise<void> {
  const srcs = needSources(app, 'a FFT');
  if (!srcs) return;
  const fields: Field[] = [];
  if (srcs.length > 1) fields.push({ kind: 'select', key: 'src', label: 'Sinal', value: '0', options: srcs.map((s, i) => [String(i), s.label]) });
  fields.push(
    { kind: 'select', key: 'win', label: 'Janela', value: 'retangular', options: [['retangular', 'Retangular (nenhuma)'], ['hann', 'Hann'], ['hamming', 'Hamming'], ['blackman', 'Blackman']] },
    { kind: 'check', key: 'mean', label: 'Remover a média (componente DC)', value: true },
    { kind: 'check', key: 'pad', label: 'Completar com zeros até potência de 2', value: false },
    { kind: 'check', key: 'log', label: 'Gráfico da amplitude em escala log', value: false },
    { kind: 'note', label: 'Amplitude de pico unilateral: um cosseno de amplitude A aparece com altura A. A coluna X deve ter passo constante.' },
  );
  const v = await formDialog('FFT', fields, { remember: { id: 'fft', keys: ['win', 'mean', 'pad', 'log'] } });
  if (!v) return;
  const s = srcs[Number(v.src ?? 0)];
  const d = cleanData(s.x, s.y);
  let sp;
  try { sp = spectrum(d.x, d.y, { window: v.win as WindowName, removeMean: !!v.mean, zeroPad: !!v.pad }); }
  catch (e) { void showError(`FFT: ${(e as Error).message}`); return; }
  const xUnits = s.sheet?.x?.units ?? '';
  const fUnits = xUnits === 's' ? 'Hz' : xUnits === 'ms' ? 'kHz' : xUnits === 'µs' || xUnits === 'us' ? 'MHz' : xUnits ? `1/${xUnits}` : '';
  app.beginChange();
  const out = app.addResultSheet(`FFT ${s.label}`, [
    { longName: 'Frequência', units: fUnits, role: 'X', values: Array.from(sp.freq) },
    { longName: 'Amplitude', role: 'Y', values: Array.from(sp.amplitude) },
    { longName: 'Potência', role: 'Y', values: Array.from(sp.power) },
    { longName: 'Fase', units: 'rad', role: 'Y', values: Array.from(sp.phase) },
  ], s.graph?.item.id ?? s.sheet?.sheet.id);
  app.addLineGraph(`Gráfico FFT ${s.label}`, out, 0, [1], { ylog: !!v.log });
  app.changed();
}
