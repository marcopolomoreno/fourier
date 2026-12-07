import { describe, expect, it } from 'vitest';
import { parseProject, serialize } from '../../src/core/fpj';
import {
  flipMatrix, matrixAt, matrixColumns, matrixFromColumns, matrixRange, matrixToGrid, matrixToXYZ, newMatrixSheet,
  pasteBlock, resizeMatrix, transposeMatrix, xOf, yOf,
} from '../../src/core/matrix';
import { explorerRows, graphSource, newMatrix, newProject, uid, type GraphItem } from '../../src/core/project';
import { newColorMap, newGraph, setLayerMap } from '../../src/plot/model';

/** 3 linhas × 4 colunas: 1 2 3 4 / 5 6 7 8 / 9 10 11 12 (a de cima primeiro). */
const sample = () => newMatrixSheet('n1', 'M1', 3, 4, Array.from({ length: 12 }, (_, i) => i + 1));

describe('matriz', () => {
  it('nova: vazia, com coordenadas 1…colunas e 1…linhas', () => {
    const m = newMatrixSheet('n', 'M1', 2, 3);
    expect(Array.from(m.values).every(Number.isNaN)).toBe(true);
    expect([m.x1, m.x2, m.y1, m.y2]).toEqual([1, 3, 1, 2]);
    expect(() => newMatrixSheet('n', 'M', 0, 3)).toThrow(/uma linha/);
    expect(() => newMatrixSheet('n', 'M', 3000, 3000)).toThrow(/4 milhões/);
  });

  it('coordenadas: a linha de cima fica no y maior', () => {
    const m = sample();
    Object.assign(m, { x1: 10, x2: 11.5, y1: -1, y2: 3 });
    expect([xOf(m, 0), xOf(m, 3)]).toEqual([10, 11.5]);
    expect([yOf(m, 0), yOf(m, 2)]).toEqual([3, -1]);
  });

  it('grade do mapa: x e y crescentes, a linha de cima da matriz no alto', () => {
    const m = sample();
    Object.assign(m, { x1: 10, x2: 11.5, y1: -1, y2: 3 });
    const g = matrixToGrid(m);
    expect(Array.from(g.x)).toEqual([10, 10.5, 11, 11.5]);
    expect(Array.from(g.y)).toEqual([-1, 1, 3]);
    expect(Array.from(g.z.slice(0, 4))).toEqual([9, 10, 11, 12]); // y1: a linha de baixo
    expect(Array.from(g.z.slice(8))).toEqual([1, 2, 3, 4]);
  });

  it('mapa recusa matriz pequena e coordenadas que não crescem', () => {
    expect(() => matrixToGrid(newMatrixSheet('n', 'M', 1, 4))).toThrow(/duas/);
    const m = sample();
    m.x2 = m.x1;
    expect(() => matrixToGrid(m)).toThrow(/última coluna/);
  });

  it('muda o tamanho mantendo o canto de cima à esquerda e o passo', () => {
    const m = sample();
    resizeMatrix(m, 2, 5);
    expect([m.rows, m.cols]).toEqual([2, 5]);
    expect(Array.from(m.values.subarray(0, 4))).toEqual([1, 2, 3, 4]);
    expect(Number.isNaN(m.values[4])).toBe(true);
    expect(Array.from(m.values.subarray(5, 9))).toEqual([5, 6, 7, 8]);
    expect([m.x1, m.x2, m.y1, m.y2]).toEqual([1, 5, 2, 3]); // a de cima continua em y = 3
  });

  it('transpõe e espelha', () => {
    const t = sample();
    transposeMatrix(t);
    expect([t.rows, t.cols]).toEqual([4, 3]);
    expect([matrixAt(t, 0, 0), matrixAt(t, 0, 2), matrixAt(t, 3, 0)]).toEqual([1, 9, 4]);
    const v = sample();
    flipMatrix(v, 'v');
    expect(Array.from(v.values.subarray(0, 4))).toEqual([9, 10, 11, 12]);
    const h = sample();
    flipMatrix(h, 'h');
    expect(Array.from(h.values.subarray(0, 4))).toEqual([4, 3, 2, 1]);
  });

  it('de colunas de planilha e de volta; XYZ sem as vazias', () => {
    const m = matrixFromColumns('n', 'M', [[1, 5, 9], [2, 6], [3, NaN, 11]]);
    expect([m.rows, m.cols]).toEqual([3, 3]);
    expect(matrixAt(m, 2, 0)).toBe(9);
    expect(Number.isNaN(matrixAt(m, 2, 1))).toBe(true);
    expect(matrixColumns(m)[0]).toEqual([1, 5, 9]);
    const xyz = matrixToXYZ(m);
    expect(xyz.z).toEqual([1, 2, 3, 5, 6, 9, 11]);
    expect(xyz.y.slice(0, 3)).toEqual([3, 3, 3]);
    expect(xyz.x.slice(0, 3)).toEqual([1, 2, 3]);
  });

  it('colar cresce a matriz se preciso', () => {
    const m = sample();
    expect(pasteBlock(m, 0, 0, [[0, 0]])).toBe(false);
    expect(pasteBlock(m, 2, 3, [[7, 8], [9, 10]])).toBe(true);
    expect([m.rows, m.cols]).toEqual([4, 5]);
    expect([matrixAt(m, 0, 0), matrixAt(m, 2, 4), matrixAt(m, 3, 3)]).toEqual([0, 8, 9]);
    expect(matrixRange(m)).toEqual([0, 11]); // o 12 foi coberto pelo 7
  });
});

describe('matriz no projeto', () => {
  it('o .fpj guarda e reabre a matriz e o mapa dela', () => {
    const p = newProject();
    const mx = newMatrix(p, 'feixe', 2, 3);
    mx.sheets[0].values.set([1, NaN, 3, 4, 5, 6]);
    Object.assign(mx.sheets[0], { x1: 0, x2: 4, y1: 0, y2: 1, longName: 'Intensidade', xyUnits: 'px' });
    p.items.push(mx);
    const g = newGraph(uid(p, 'l'));
    setLayerMap(g.layers[0], { ...newColorMap({ sheet: mx.id, x: '', y: '', z: '' }), matrix: { sheet: mx.sheets[0].id } });
    const gi: GraphItem = { kind: 'graph', id: uid(p, 'g'), name: 'Mapa', graph: g };
    p.items.push(gi);
    expect(graphSource(p, gi)).toBe(mx.id);
    expect(explorerRows(p).find((r) => r.id === gi.id)?.parent).toBe(mx.id);

    const back = parseProject(serialize(p));
    const m2 = back.items.find((i) => i.kind === 'matrix');
    expect(m2?.kind).toBe('matrix');
    if (m2?.kind !== 'matrix') return;
    const s = m2.sheets[0];
    expect(s.values).toBeInstanceOf(Float64Array);
    expect(Array.from(s.values, (v) => (Number.isNaN(v) ? null : v))).toEqual([1, null, 3, 4, 5, 6]);
    expect([s.rows, s.cols, s.x1, s.x2, s.y1, s.y2, s.longName, s.xyUnits]).toEqual([2, 3, 0, 4, 0, 1, 'Intensidade', 'px']);
    const g2 = back.items.find((i) => i.kind === 'graph');
    expect(g2?.kind === 'graph' && g2.graph.layers[0].map?.matrix).toEqual({ sheet: s.id });
  });

  it('cópia (desfazer) mantém os valores', () => {
    const p = newProject();
    const mx = newMatrix(p, 'M', 2, 2);
    mx.sheets[0].values.set([1, 2, 3, 4]);
    const c = structuredClone(mx);
    c.sheets[0].values[0] = 9;
    expect(mx.sheets[0].values[0]).toBe(1);
  });
});
