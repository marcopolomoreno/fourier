/**
 * Comandos de operações com colunas (ou curvas): derivada, integral e convolução. O resultado vai
 * para uma planilha nova sob a origem, com um gráfico.
 */
import type { App } from '../app';
import { centered, convolve, derivative, integrate, signal } from '../core/calculus';
import { uniformStep } from '../core/fft';
import { maskedCount } from '../core/mask';
import { columnTitle, errFor, findColumn, uid, xFor, type Column, type Role, type Sheet } from '../core/project';
import { allLayers, defaultSeries } from '../plot/model';
import { showError } from '../platform';
import { needSources, type Source } from './analysis';
import { formDialog, type Field, type Values } from './dialogs';

type ResultColumn = { longName: string; units?: string; role: Role; values: number[] };

/** Unidades de x e de y de uma fonte (curvas sem planilha não têm). */
function unitsOf(app: App, s: Source): { x: string; y: string } {
  if (s.sheet) return { x: s.sheet.x?.units ?? '', y: s.sheet.y.units };
  const col = (id: string | null | undefined) => (s.data && id ? findColumn(app.project, s.data.sheet, id) : undefined);
  return { x: col(s.data?.x)?.units ?? '', y: col(s.data?.y)?.units ?? '' };
}

const originOf = (s: Source): string | undefined => s.graph?.item.id ?? s.sheet?.sheet.id;

/** Escolha de uma fonte ou de todas, quando há mais de uma. */
function sourceField(srcs: Source[]): Field[] {
  if (srcs.length < 2) return [];
  return [{ kind: 'select', key: 'src', label: 'Dados', value: 'all', options: [['all', `Todos (${srcs.length})`], ...srcs.map((s, i): [string, string] => [String(i), s.label])] }];
}

const chosen = (srcs: Source[], v: Values): Source[] => (v.src === undefined || v.src === 'all' ? srcs : [srcs[Number(v.src)]]);

/** Colunas de resultado, com o X repetido só quando muda (cada Y usa o X à esquerda dele). */
function withX(app: App, parts: { s: Source; y: ResultColumn }[]): ResultColumn[] {
  const out: ResultColumn[] = [];
  let last = '';
  for (const { s, y } of parts) {
    const x = Array.from(s.x);
    const key = x.join(',');
    if (key !== last) out.push({ longName: s.xColumn?.longName || s.xColumn?.name || s.xTitle || 'x', units: unitsOf(app, s).x, role: 'X', values: x });
    last = key;
    out.push(y);
  }
  return out;
}

/** Planilha de resultados e, se pedido, o gráfico com as curvas dela. */
function publish(app: App, name: string, cols: ResultColumn[], source: string | undefined, graph: boolean): void {
  app.beginChange();
  const out = app.addResultSheet(name, cols, source);
  if (graph) drawResult(app, name, out);
  else app.current = out.id;
  app.changed();
}

/** Gráfico das colunas Y da planilha de resultados; devolve o id dele. */
function drawResult(app: App, name: string, out: Sheet): string {
  const ys = out.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.role === 'Y');
  const first = ys[0].c;
  const x0 = xFor(out, first);
  const g = app.addLineGraph(`Gráfico ${name}`, out, x0 ? out.columns.indexOf(x0) : 0, ys.filter(({ c }) => xFor(out, c) === x0).map(({ i }) => i));
  const layer = allLayers(g.graph)[0];
  // várias curvas: o eixo Y leva o nome da operação, não o da primeira
  if (ys.length > 1) {
    const units = ys.every(({ c }) => c.units === first.units) ? first.units : '';
    layer.yAxis.title = columnTitle({ ...first, longName: name, units });
  }
  // as curvas com outro X entram no mesmo gráfico
  for (const { c } of ys) {
    const x = xFor(out, c);
    if (x === x0 || !x) continue;
    const s = defaultSeries(uid(app.project, 'r'), c.longName || c.name, 'line', layer.series.length);
    s.ref = { sheet: out.id, x: x.id, y: c.id };
    const err = errFor(out, c, 'yErr');
    if (err) s.ref.yErr = err.id;
    layer.series.push(s);
    layer.legend.show = true;
  }
  return g.id;
}

export async function derivativeCommand(app: App): Promise<void> {
  const srcs = needSources(app, 'derivar');
  if (!srcs) return;
  const v = await formDialog('Derivada', [
    ...sourceField(srcs),
    { kind: 'select', key: 'order', label: 'Ordem', value: '1', options: [['1', 'Primeira (dy/dx)'], ['2', 'Segunda (d²y/dx²)']] },
    { kind: 'check', key: 'graph', label: 'Criar um gráfico', value: true },
    { kind: 'note', label: 'Em cada ponto, a derivada da parábola que passa por ele e pelos vizinhos. Derivar aumenta o ruído dos dados. Células vazias e pontos mascarados ficam de fora.' },
  ], { remember: { id: 'deriv', keys: ['order', 'graph'] } });
  if (!v) return;
  const order = v.order === '2' ? 2 : 1;
  const list = chosen(srcs, v);
  const parts: { s: Source; y: ResultColumn }[] = [];
  try {
    for (const s of list) {
      const u = unitsOf(app, s);
      const xu = u.x && (order === 2 ? `${u.x}²` : u.x);
      parts.push({ s, y: { longName: `${order === 2 ? 'Derivada segunda' : 'Derivada'} de ${s.label}`, units: xu ? `${u.y || '1'}/${xu}` : u.y, role: 'Y', values: Array.from(derivative(s.x, s.y, order)) } });
    }
  } catch (e) { void showError(`Derivada: ${(e as Error).message}`); return; }
  publish(app, `Derivada ${list.length === 1 ? list[0].label : ''}`.trim(), withX(app, parts), originOf(list[0]), !!v.graph);
}

export async function integralCommand(app: App): Promise<void> {
  const srcs = needSources(app, 'integrar');
  if (!srcs) return;
  const v = await formDialog('Integral', [
    ...sourceField(srcs),
    { kind: 'number', key: 'from', label: 'Integrar de x =', value: null, placeholder: 'início' },
    { kind: 'number', key: 'to', label: 'até x =', value: null, placeholder: 'fim' },
    { kind: 'select', key: 'base', label: 'Linha de base', value: 'zero', options: [['zero', 'Zero'], ['line', 'Reta entre os extremos do intervalo']] },
    { kind: 'check', key: 'sheet', label: 'Gravar a integral acumulada numa planilha', value: true },
    { kind: 'check', key: 'graph', label: 'Criar um gráfico dela', value: true },
    { kind: 'note', label: 'Regra dos trapézios. Células vazias e pontos mascarados ficam de fora: a curva segue em reta por cima deles.' },
  ], { remember: { id: 'integ', keys: ['base', 'sheet', 'graph'] } });
  if (!v) return;
  const list = chosen(srcs, v);
  const rows: (string | number)[][] = [];
  const parts: { s: Source; y: ResultColumn }[] = [];
  let masked = 0;
  try {
    for (const s of list) {
      const r = integrate(s.x, s.y, { from: v.from as number | null, to: v.to as number | null, baseline: v.base as 'zero' | 'line' });
      const u = unitsOf(app, s);
      masked += s.masked ?? 0;
      rows.push([s.label, r.from, r.to, r.n, r.area, r.absArea]);
      parts.push({ s, y: { longName: `Integral de ${s.label}`, units: u.x && u.y ? `${u.y}·${u.x}` : u.x || u.y, role: 'Y', values: Array.from(r.cumulative) } });
    }
  } catch (e) { void showError(`Integral: ${(e as Error).message}`); return; }
  const name = list.length === 1 ? list[0].label : '';
  const source = originOf(list[0]);
  app.beginChange();
  let graph: string | null = null;
  if (v.sheet) {
    const out = app.addResultSheet(`Integral ${name}`.trim(), withX(app, parts), source);
    if (v.graph) graph = drawResult(app, `Integral ${name}`.trim(), out);
  }
  const report = app.addReport({
    title: `Integral${name ? ` — ${name}` : ''}`,
    notes: [
      `Regra dos trapézios; linha de base: ${v.base === 'line' ? 'reta entre os extremos do intervalo' : 'zero'}.`,
      'Área absoluta: o que está abaixo da linha de base soma em vez de descontar.',
      ...(masked ? [`${maskedCount(masked, 'ponto')} fora da integral.`] : []),
    ],
    tables: [{ title: 'Áreas', header: ['Curva', 'De x', 'Até x', 'Pontos', 'Área', 'Área absoluta'], rows }],
    source,
  }, 'Áreas'); // outro nome que o da planilha, para não virar "Integral2"
  app.changed();
  // o gráfico abre atrás; o relatório, na frente, é onde está a área
  if (graph) app.select(graph);
  app.select(report.id);
}

/** Uma coluna (ou curva) que pode entrar numa convolução. */
interface Signal { id: string; label: string; x: ArrayLike<number> | null; y: ArrayLike<number>; xName: string; xUnits: string }

/** Na planilha, todas as colunas Y (a escolha de A e de B é feita na janela); no gráfico, as curvas. */
function signals(app: App): { list: Signal[]; first: number; source?: string; masked: boolean } | null {
  const sh = app.graphItem ? undefined : app.sheet;
  if (sh) {
    const ys = sh.columns.filter((c) => c.role === 'Y' && c.values.some(Number.isFinite));
    if (!ys.length) { void showError('Para a convolução, a planilha precisa de colunas Y com números.'); return null; }
    const selected = app.grid.selectedColumns();
    const list = ys.map((y): Signal => {
      const x: Column | null = xFor(sh, y);
      return { id: y.id, label: y.longName ? `${y.name} — ${y.longName}` : y.name, x: x?.values ?? null, y: y.values, xName: x ? x.longName || x.name : 'Linha', xUnits: x?.units ?? '' };
    });
    return { list, first: Math.max(0, ys.findIndex((c) => selected.includes(c))), source: sh.id, masked: sh.columns.some((c) => c.masked) };
  }
  const srcs = needSources(app, 'a convolução');
  if (!srcs) return null;
  return { list: srcs.map((s, i) => ({ id: String(i), label: s.label, x: s.x, y: s.allY ?? s.y, xName: s.xColumn?.longName || s.xColumn?.name || s.xTitle || 'x', xUnits: unitsOf(app, s).x })), first: 0, source: originOf(srcs[0]), masked: srcs.some((s) => s.masked) };
}

export async function convolutionCommand(app: App): Promise<void> {
  const got = signals(app);
  if (!got) return;
  const { list, first } = got;
  const options = list.map((s): [string, string] => [s.id, s.label]);
  const fields: Field[] = [
    { kind: 'select', key: 'a', label: 'Sinal A', value: list[first].id, options },
    { kind: 'select', key: 'b', label: 'Resposta B', value: (list[first + 1] ?? list[0]).id, options },
    { kind: 'select', key: 'scale', label: 'Escala', value: 'integral', options: [['integral', 'Integral (soma × Δx)'], ['media', 'Média ponderada por B (conserva a altura de A)'], ['soma', 'Soma pura']] },
    { kind: 'select', key: 'size', label: 'Resultado', value: 'same', options: [['same', 'No X de A (B centrada no meio da coluna)'], ['full', 'Completa (NA + NB − 1 pontos, x = xA + xB)']] },
    { kind: 'check', key: 'graph', label: 'Criar um gráfico', value: true },
    { kind: 'note', label: '(A∗B)(x) = ∫ A(t)·B(x − t) dt. As colunas X precisam ter passo constante e igual.' },
  ];
  if (got.masked) fields.push({ kind: 'note', label: 'Há pontos mascarados: a convolução usa todos, porque precisa do sinal inteiro.' });
  const v = await formDialog('Convolução', fields, { remember: { id: 'conv', keys: ['scale', 'size', 'graph'] } });
  if (!v) return;
  const A = list.find((s) => s.id === v.a)!, B = list.find((s) => s.id === v.b)!;
  let x: number[], y: number[];
  try {
    const a = signal(A.y), b = signal(B.y);
    if (a.length < 2 || b.length < 2) throw new Error('são necessários pelo menos 2 pontos em cada sinal');
    const step = (s: Signal, n: number) => (s.x ? uniformStep(Array.from(s.x).slice(0, n)) : null);
    const da = step(A, a.length), db = step(B, b.length);
    if (da !== null && db !== null && Math.abs(da - db) > 0.01 * da) throw new Error('os dois sinais precisam ter o mesmo passo em X');
    const dx = da ?? db ?? 1;
    const k = v.scale === 'integral' ? dx : v.scale === 'media' ? 1 / b.reduce((s, q) => s + q, 0) : 1;
    if (!Number.isFinite(k)) throw new Error('a soma de B é zero: não há média ponderada por ela');
    const full = convolve(a, b);
    const same = v.size === 'same';
    y = Array.from(same ? centered(full, a.length, b.length) : full, (q) => q * k);
    const xa = A.x ? A.x[0] : 1, xb = B.x ? B.x[0] : 0;
    x = Array.from(y, (_, i) => (same ? (A.x ? A.x[i] : i + 1) : xa + xb + i * dx));
  } catch (e) { void showError(`Convolução: ${(e as Error).message}`); return; }
  const short = (s: Signal) => s.label.split(' — ').pop()!;
  const name = `Convolução ${short(A)} ∗ ${short(B)}`;
  publish(app, name, [
    { longName: A.xName, units: A.xUnits, role: 'X', values: x },
    { longName: name, role: 'Y', values: y },
  ], got.source, !!v.graph);
}
