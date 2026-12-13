import { describe, expect, test } from 'vitest';
import { addErrorColumn, errorsOf, errorValues, relinkErrors, setCurveErrors } from '../../src/core/errorbars';
import { errFor, newProject, newSheet, refreshFormulas, uid, type Project, type Sheet } from '../../src/core/project';
import { defaultSeries, newGraph, type Series } from '../../src/plot/model';

/** Planilha A(X), B(Y) e um gráfico com a curva de B. */
function setup(): { p: Project; s: Sheet; curve: Series } {
  const p = newProject();
  const s = newSheet(p, 'Dados');
  s.columns[0].values = [1, 2, 3, 4];
  s.columns[1].values = [10, -20, NaN, 40];
  const graph = newGraph(uid(p, 'l'));
  const curve = defaultSeries(uid(p, 'r'), 'B', 'scatter', 0);
  curve.ref = { sheet: s.id, x: s.columns[0].id, y: s.columns[1].id, yErr: null, xErr: null };
  graph.layers[0].series.push(curve);
  p.items.push(s, { kind: 'graph', id: uid(p, 'g'), name: 'Gráfico', graph });
  return { p, s, curve };
}

describe('valores do erro', () => {
  const y = [10, -20, NaN, 40];
  test('porcentagem, constante e raiz', () => {
    expect(errorValues(y, 'percent', 5)).toEqual([0.5, 1, NaN, 2]);
    expect(errorValues(y, 'constant', 3)).toEqual([3, 3, NaN, 3]);
    expect(errorValues([4, -9], 'sqrt')).toEqual([2, 3]);
  });

  test('desvio padrão e erro padrão', () => {
    expect(errorValues([1, 2, 3], 'sd')).toEqual([1, 1, 1]);
    expect(errorValues([1, 2, 3], 'se')[0]).toBeCloseTo(1 / Math.sqrt(3), 12);
    expect(() => errorValues([1], 'sd')).toThrow(/2 valores/);
  });
});

describe('coluna de erro', () => {
  test('entra depois da Y, acompanha os dados e é reaproveitada', () => {
    const { p, s } = setup();
    const y = s.columns[1];
    const e = addErrorColumn(p, s, y, 'yErr', 'percent', 10);
    expect(s.columns.indexOf(e)).toBe(2);
    expect(errFor(s, y, 'yErr')).toBe(e);
    expect(e.values).toEqual([1, 2, NaN, 4]);
    y.values = [100, 200, 300, 400];
    refreshFormulas(s);
    expect(e.values).toEqual([10, 20, 30, 40]);
    const again = addErrorColumn(p, s, y, 'yErr', 'constant', 2);
    expect(again).toBe(e);
    expect(again.formula).toBeUndefined();
    expect(s.columns).toHaveLength(3);
  });

  test('a coluna digitada não é reescrita', () => {
    const { p, s } = setup();
    const y = s.columns[1];
    const typed = { ...s.columns[1], id: uid(p, 'c'), name: 'C', role: 'yErr' as const, values: [7, 7, 7, 7] };
    s.columns.push(typed);
    const e = addErrorColumn(p, s, y, 'yErr', 'sqrt');
    expect(typed.values).toEqual([7, 7, 7, 7]);
    expect(errFor(s, y, 'yErr')).toBe(e);
  });

  test('os erros em Y e em X ficam na ordem em que foram criados', () => {
    const { p, s } = setup();
    const y = s.columns[1];
    const ey = addErrorColumn(p, s, y, 'yErr', 'sqrt'), ex = addErrorColumn(p, s, y, 'xErr', 'constant', 1);
    expect(s.columns.slice(2)).toEqual([ey, ex]);
    expect([errFor(s, y, 'yErr'), errFor(s, y, 'xErr')]).toEqual([ey, ex]);
  });

  test('erro em X usa a coluna X', () => {
    const { p, s } = setup();
    expect(addErrorColumn(p, s, s.columns[1], 'xErr', 'percent', 50).values).toEqual([0.5, 1, 1.5, 2]);
  });
});

describe('curvas', () => {
  test('liga e desliga as barras nas curvas da coluna', () => {
    const { p, s, curve } = setup();
    curve.errorBars = false;
    expect(setCurveErrors(p, s, s.columns[1].id, 'yErr', 'x')).toBe(1);
    expect([curve.ref!.yErr, curve.errorBars]).toEqual(['x', true]);
    setCurveErrors(p, s, s.columns[1].id, 'yErr', null);
    expect(curve.ref!.yErr).toBeNull();
    expect(setCurveErrors(p, s, s.columns[1].id, 'yErr', 'x', new Set(['outra']))).toBe(0);
  });

  test('marcar a coluna como erro depois do gráfico pronto põe as barras; desmarcar tira', () => {
    const { p, s, curve } = setup();
    s.columns.push({ ...s.columns[1], id: uid(p, 'c'), name: 'C', values: [1, 1, 1, 1] });
    let before = errorsOf(s);
    s.columns[2].role = 'yErr';
    relinkErrors(p, s, before);
    expect(curve.ref!.yErr).toBe(s.columns[2].id);
    before = errorsOf(s);
    s.columns[2].role = 'Y';
    relinkErrors(p, s, before);
    expect(curve.ref!.yErr).toBeNull();
  });
});
