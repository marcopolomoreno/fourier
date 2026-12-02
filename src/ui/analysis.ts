/**
 * Comandos de análise: ajustes, estatística descritiva, Pearson, correlação cruzada,
 * autocorrelação e FFT. Os resultados viram relatórios, planilhas e curvas nos gráficos.
 */
import type { App } from '../app';
import { spectrum, uniformStep, type WindowName } from '../core/fft';
import { polyFit } from '../core/fit/linear';
import { MODELS, modelById, userModel, type Model } from '../core/fit/models';
import { nonlinearFit } from '../core/fit/nonlinear';
import type { FitResult } from '../core/fit/result';
import { cleanData } from '../core/fit/result';
import { columnTitle, uid, xFor, errFor, type Column, type GraphItem, type ReportTable, type Sheet } from '../core/project';
import { crossCorrelation, descriptive, pearson, type CorrNormalization } from '../core/stats';
import { defaultSeries, newGraph } from '../plot/model';
import { showError } from '../platform';
import { buildFields, formDialog, modal, readNumber, type Field } from './dialogs';
import { tableElement } from './report';

interface Source {
  label: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  yErr: ArrayLike<number> | null;
  xTitle: string;
  yTitle: string;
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
      for (const s of l.series) {
        if (!s.visible || s.name.startsWith('Ajuste')) continue;
        const d = res(s);
        if (!d) continue;
        out.push({
          label: s.name || 'curva', x: d.x, y: d.y, yErr: d.yErr ?? null, xTitle: l.xAxis.title, yTitle: l.yAxis.title,
          graph: { item: gi, layer: li, color: s.color, xlog: l.xAxis.scale === 'log' },
        });
      }
    });
    return out;
  }
  const sh = app.sheet;
  if (!sh) return out;
  let ys = app.grid.selectedColumns().filter((c) => c.role === 'Y');
  if (ys.length === 0) { const sel = app.grid.selectedColumns(); ys = sel.length === 1 && sel[0].role !== 'X' ? sel : sh.columns.filter((c) => c.role === 'Y' && c.values.length); }
  for (const y of ys) {
    const x = xFor(sh, y);
    const e = errFor(sh, y, 'yErr');
    const rows = app.grid.selectedRows();
    const cut = <T extends ArrayLike<number>>(v: T) => (rows ? Array.from(v).slice(rows[0], rows[1] + 1) : v);
    out.push({
      label: y.longName || y.name, x: cut(x ? x.values : y.values.map((_, i) => i + 1)), y: cut(y.values), yErr: e ? cut(e.values) : null,
      xTitle: x ? columnTitle(x) : 'Linha', yTitle: columnTitle(y), sheet: { sheet: sh, x, y, yErr: e },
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

type ModelChoice = 'line' | 'poly' | 'user' | string;

export async function fitCommand(app: App, preset: ModelChoice = 'line'): Promise<void> {
  const srcs = needSources(app, 'fazer um ajuste');
  if (!srcs) return;
  const fields: Field[] = [];
  if (srcs.length > 1) fields.push({ kind: 'select', key: 'src', label: 'Dados', value: '0', options: srcs.map((s, i) => [String(i), s.label]) });
  fields.push(
    { kind: 'select', key: 'model', label: 'Modelo', value: preset, options: [['line', 'Reta (y = a + b·x)'], ['poly', 'Polinômio'], ...MODELS.map((m): [string, string] => [m.id, m.model]), ['user', 'Função do usuário…']] },
    { kind: 'number', key: 'order', label: 'Ordem', value: 2 },
    { kind: 'text', key: 'expr', label: 'y =', value: 'y0 + A*exp(-x/t)', mono: true, hint: 'parâmetros: os nomes além de x' },
    { kind: 'check', key: 'origin', label: 'Passar pela origem (a = 0)', value: false },
    { kind: 'number', key: 'xmin', label: 'Ajustar de x =', value: null, placeholder: 'início' },
    { kind: 'number', key: 'xmax', label: 'até x =', value: null, placeholder: 'fim' },
    { kind: 'check', key: 'weight', label: 'Ponderar pelos erros em Y (w = 1/σ²)', value: true },
    { kind: 'check', key: 'scale', label: 'Escalar os erros por √χ²red', value: true },
    { kind: 'check', key: 'sheet', label: 'Gravar dados, ajuste e resíduos numa planilha', value: false },
  );
  const { root, values, inputs } = buildFields(fields);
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
  const guess = () => {
    if (!model) return;
    const sd = sliced();
    const d = cleanData(sd.x, sd.y);
    if (d.x.length < 2) return;
    const g = model.guess(d.x, d.y);
    g.forEach((v, i) => { if (paramInputs[i]) paramInputs[i].value.value = String(Number(v.toPrecision(6))); });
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
      model = m === 'user' ? userModel(String(v.expr)) : m === 'line' || m === 'poly' ? null : modelById(m)!;
    } catch (e) { err.textContent = (e as Error).message; }
    formula.textContent = m === 'line' ? 'y = a + b·x' : m === 'poly' ? 'y = b0 + b1·x + b2·x² + …' : model ? model.formula : '';
    paramInputs.length = 0;
    params.replaceChildren();
    if (!model) return;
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
    }
    t.append(tb);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Estimar valores iniciais';
    btn.addEventListener('click', guess);
    params.append(t, btn);
    guess();
  };
  inputs.get('model')!.addEventListener('change', rebuild);
  inputs.get('expr')!.addEventListener('change', rebuild);
  inputs.get('src')?.addEventListener('change', rebuild);
  rebuild();

  let result: FitResult | null = null;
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
        const p0 = paramInputs.map((pi) => readNumber(pi.value.value));
        const bad = p0.findIndex((p) => p === null || Number.isNaN(p));
        if (bad >= 0) return `Valor inicial de ${model.names[bad]} inválido.`;
        result = nonlinearFit(model, d.x, d.y, p0 as number[], { ...opts, fixed: paramInputs.map((pi) => pi.fixed.checked) });
      }
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };
  const r = await modal('Ajuste de curva', root, [{ label: 'Cancelar', value: 'cancel' }, { label: 'Ajustar', value: 'ok', primary: true }], (b) => {
    if (b !== 'ok') return true;
    const msg = run();
    err.textContent = msg ?? '';
    return msg === null;
  });
  if (r !== 'ok' || !result) return;
  applyFit(app, src(), result, !!values().sheet);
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

function applyFit(app: App, s: Source, f: FitResult, toSheet: boolean): void {
  app.beginChange();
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
  app.current = target.id;

  const notes = [
    f.formula,
    f.weighted ? 'Ajuste ponderado pelos erros em Y (w = 1/σ²).' : 'Ajuste sem pesos.',
    f.scaledErrors ? 'Erros padrão multiplicados por √χ²red.' : 'Erros padrão sem escala por √χ²red.',
  ];
  if (f.message) notes.push(`Atenção: ${f.message}.`);
  const tables = fitTables(f);
  app.addReport({ title: `Ajuste ${f.model.toLowerCase()} — ${s.label}`, notes, tables }, 'Ajuste');
  if (toSheet) {
    app.addResultSheet(`Ajuste ${s.label}`, [
      { longName: 'x', role: 'X', values: Array.from(f.x) },
      { longName: 'y', role: 'Y', values: Array.from(f.y) },
      { longName: 'Ajuste', role: 'Y', values: Array.from(f.fitted) },
      { longName: 'Resíduo', role: 'Y', values: Array.from(f.residuals) },
    ]);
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
  void modal(`Resultado: ${f.model}`, box, [{ label: 'OK', value: 'ok', primary: true }]);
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
  const rows = cols.map((c) => {
    const d = descriptive(c.values);
    return [c.longName || c.name, d.n, d.mean, d.sd, d.se, d.min, d.q1, d.median, d.q3, d.max, d.range, d.sum, d.skewness, d.kurtosis, d.missing];
  });
  app.beginChange();
  app.addReport({
    title: `Estatística descritiva — ${app.sheet!.name}`,
    notes: ['DP: desvio padrão amostral (n − 1). EP: erro padrão da média. Quartis por interpolação linear (como o QUARTIL.INC do Excel). Curtose: excesso (0 para a normal).'],
    tables: [{ header: ['Coluna', 'N', 'Média', 'DP', 'EP', 'Mínimo', 'Q1', 'Mediana', 'Q3', 'Máximo', 'Amplitude', 'Soma', 'Assimetria', 'Curtose', 'Vazias'], rows }],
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
  const v = await formDialog(auto ? 'Autocorrelação' : 'Correlação cruzada', fields);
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
  ]);
  app.addLineGraph(`Gráfico ${name}`, out, 0, [1]);
  app.changed();
}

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
  const v = await formDialog('FFT', fields);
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
  ]);
  app.addLineGraph(`Gráfico FFT ${s.label}`, out, 0, [1], { ylog: !!v.log });
  app.changed();
}
