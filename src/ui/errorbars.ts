/**
 * Janela "Barras de erro": calcula o erro das colunas Y (na planilha) ou das curvas (no gráfico),
 * escolhe uma coluna pronta ou tira as barras. A aparência fica nas propriedades da curva.
 */
import type { App } from '../app';
import { addErrorColumn, setCurveErrors, type ErrorKind, type ErrorRole } from '../core/errorbars';
import { findColumn, findItem, selectedY, xFor, type Column, type Sheet } from '../core/project';
import { allLayers } from '../plot/model';
import { showError } from '../platform';
import { formDialog, type Field } from './dialogs';

interface Target { sheet: Sheet; y: Column; curves?: Set<string> }
interface Curve { id: string; name: string; sheet: Sheet; y: Column }

/** As curvas 2D do gráfico que vêm de uma planilha. */
function curvesOf(app: App): Curve[] {
  const g = app.graphItem!;
  return allLayers(g.graph).filter((l) => !l.view3d).flatMap((l) => l.series).flatMap((s) => {
    const sheet = s.ref && findItem(app.project, s.ref.sheet, 'sheet');
    const y = sheet && findColumn(app.project, sheet.id, s.ref!.y);
    return sheet && y ? [{ id: s.id, name: s.name, sheet, y }] : [];
  });
}

/** `curve`: a curva clicada, que já vem escolhida. */
export async function errorBarsCommand(app: App, curve?: string): Promise<void> {
  const curves = app.graphItem ? curvesOf(app) : null;
  let columns: Target[] = [];
  if (curves) {
    if (!curves.length) { void showError('Este gráfico não tem curvas de dados vindas de uma planilha.'); return; }
  } else {
    const sheet = app.sheet;
    if (!sheet) { void showError('Para as barras de erro, abra um gráfico ou selecione uma coluna Y numa planilha.'); return; }
    const data = (c: Column) => c.role !== 'yErr' && c.role !== 'xErr' && c.role !== 'L' && c.values.some(Number.isFinite);
    let ys = selectedY(sheet, app.grid.selectedColumns()).filter(data);
    if (!ys.length) ys = sheet.columns.filter((c) => c.role === 'Y' && data(c));
    if (!ys.length) { void showError('Para as barras de erro, a planilha precisa de uma coluna Y com números.'); return; }
    columns = ys.map((y) => ({ sheet, y }));
  }

  const sheets = [...new Set((curves ?? []).map((c) => c.sheet))];
  const choices = sheets.flatMap((s) => s.columns.filter((c) => c.values.some(Number.isFinite)).map((c): [string, string] => [c.id, `${sheets.length > 1 ? `${s.name}: ` : ''}${c.name}${c.longName ? ` — ${c.longName}` : ''}`]));
  const notKind = (k: string) => ({ key: 'kind', is: ['percent', 'constant', 'sqrt', 'sd', 'se', 'column', 'none'].filter((x) => x !== k) });
  const fields: Field[] = [];
  if (curves) {
    const options: [string, string][] = curves.map((c) => [c.id, c.name]);
    if (curves.length > 1) options.unshift(['all', `Todas (${curves.length})`]);
    fields.push({ kind: 'select', key: 'curve', label: 'Curva', value: curve && curves.some((c) => c.id === curve) ? curve : options[0][0], options });
  } else {
    fields.push({ kind: 'note', label: columns.length > 1 ? `Colunas: ${columns.map((t) => t.y.name).join(', ')}.` : `Coluna ${columns[0].y.name}.` });
  }
  fields.push(
    { kind: 'select', key: 'dir', label: 'Direção', value: 'yErr', options: [['yErr', 'Em Y (barras verticais)'], ['xErr', 'Em X (barras horizontais)']] },
    { kind: 'select', key: 'kind', label: 'Erro', value: 'percent', options: [
      ['percent', 'Porcentagem de cada valor'], ['constant', 'Valor constante'], ['sqrt', 'Raiz quadrada do valor (contagens)'],
      ['sd', 'Desvio padrão da coluna'], ['se', 'Erro padrão da média'],
      ...(curves ? [['column', 'Uma coluna da planilha'], ['none', 'Tirar as barras']] as [string, string][] : []),
    ] },
    { kind: 'number', key: 'percent', label: 'Porcentagem (%)', value: 5, hideWhen: notKind('percent') },
    { kind: 'number', key: 'value', label: 'Valor do erro', value: null, placeholder: '', hideWhen: notKind('constant') },
    ...(curves ? [{ kind: 'select', key: 'col', label: 'Coluna', value: choices[0]?.[0] ?? '', options: choices, hideWhen: notKind('column') } as Field] : []),
    { kind: 'note', label: 'O erro calculado vai para uma coluna ao lado da Y, que dá para editar. Espessura, tampas e cor ficam nas propriedades da curva.' },
  );
  const v = await formDialog('Barras de erro', fields, {
    remember: { id: 'errbars', keys: ['kind', 'percent'] },
    validate: (q) => {
      const n = q.kind === 'percent' ? q.percent : q.kind === 'constant' ? q.value : 0;
      return n === null || (n as number) < 0 ? 'Escreva um número que não seja negativo.' : null;
    },
  });
  if (!v) return;

  const role = v.dir as ErrorRole, kind = v.kind as ErrorKind | 'column' | 'none';
  const targets: Target[] = curves ? curves.filter((c) => v.curve === undefined || v.curve === 'all' || c.id === v.curve).map((c) => ({ sheet: c.sheet, y: c.y, curves: new Set([c.id]) })) : columns;
  if (kind === 'column' && targets.some((t) => !t.sheet.columns.some((c) => c.id === v.col))) { void showError('A coluna de erro precisa ser da mesma planilha da curva.'); return; }
  if (kind !== 'column' && kind !== 'none' && kind !== 'constant' && role === 'xErr' && targets.some((t) => !xFor(t.sheet, t.y))) {
    void showError('Não há coluna X: para o número da linha, só o valor constante.'); return;
  }
  app.beginChange();
  try {
    for (const t of targets) {
      const id = kind === 'none' ? null : kind === 'column' ? String(v.col)
        : addErrorColumn(app.project, t.sheet, t.y, role, kind, kind === 'percent' ? (v.percent as number) : kind === 'constant' ? (v.value as number) : 0).id;
      setCurveErrors(app.project, t.sheet, t.y.id, role, id, t.curves);
    }
  } catch (e) {
    app.changed();
    void showError(`Barras de erro: ${(e as Error).message}`);
    return;
  }
  app.changed();
}
