import { describe, expect, test } from 'vitest';
import { fitPoints, fitState, linkedFits, recalculateFits, runFit, signatureOf, type FitLink } from '../../src/core/fit/link';
import { parseProject, serialize } from '../../src/core/fpj';
import { maskCells } from '../../src/core/mask';
import { newProject, newSheet, type GraphItem, type Project, type ReportItem } from '../../src/core/project';
import { defaultSeries, newGraph } from '../../src/plot/model';

/** Planilha y = 1 + 2x com um ponto fora da reta, um gráfico com o ajuste ligado e o relatório. */
function setup(model = 'line') {
  const p: Project = newProject();
  const s = newSheet(p, 'P');
  s.columns[0].values = [0, 1, 2, 3, 4, 5];
  s.columns[1].values = [1, 3, 5, 90, 9, 11];
  const report: ReportItem = { kind: 'report', id: 'rep', name: 'Ajuste', title: '', notes: [], tables: [] };
  const graph: GraphItem = { kind: 'graph', id: 'g', name: 'Gráfico', graph: newGraph('l1') };
  const curve = defaultSeries('r1', 'Ajuste: Reta', 'line', 0);
  curve.data = { x: [0, 5], y: [0, 0] };
  const residuals = defaultSeries('r2', 'Resíduos', 'scatter', 0);
  residuals.data = { x: [], y: [] };
  graph.graph.layers[0].series.push(curve, residuals);
  const link: FitLink = {
    sheet: s.id, x: s.columns[0].id, y: s.columns[1].id, yErr: null, xErr: null, rows: null,
    model, xmin: null, xmax: null, weight: false, scaleErrors: true,
    label: 'B', notes: [], report: 'rep', residuals: 'r2', auto: true, signature: '',
  };
  p.items.push(s, graph, report);
  link.signature = signatureOf(fitPoints(p, link)!);
  curve.fit = link;
  return { p, s, graph, curve, residuals, report, link };
}

const at = (data: { x: number[]; y: number[] }, x: number) => data.y[data.x.findIndex((v) => Math.abs(v - x) < 1e-9)];

describe('ajuste ligado aos dados', () => {
  test('sem mudança nos dados, nada é refeito', () => {
    const { p, graph } = setup();
    expect(recalculateFits(p).done).toBe(0);
    expect(fitState(p, linkedFits(graph))).toBe('auto');
  });

  test('mascarar um ponto refaz a curva, os resíduos e o relatório', () => {
    const { p, s, curve, residuals, report } = setup();
    maskCells(s.columns[1], 3, 3, true);
    expect(recalculateFits(p)).toEqual({ done: 1, errors: [] });
    expect(at(curve.data!, 0)).toBeCloseTo(1, 10);
    expect(at(curve.data!, 5)).toBeCloseTo(11, 10);
    expect(residuals.data!.x).toEqual([0, 1, 2, 4, 5]);
    expect(report.notes).toContain('1 ponto mascarado fora do ajuste.');
    expect(recalculateFits(p).done).toBe(0);
  });

  test('no manual, o ajuste fica desatualizado até pedirem', () => {
    const { p, s, graph, curve, link } = setup();
    link.auto = false;
    s.columns[1].values[3] = 7;
    expect(recalculateFits(p).done).toBe(0);
    expect(fitState(p, linkedFits(graph))).toBe('stale');
    expect(recalculateFits(p, new Set([curve])).done).toBe(1);
    expect(fitState(p, linkedFits(graph))).toBe('manual');
    expect(at(curve.data!, 5)).toBeCloseTo(11, 10);
  });

  test('sem pontos suficientes, a curva fica como estava e o erro aparece', () => {
    const { p, s, graph, curve, link } = setup();
    maskCells(s.columns[1], 1, 5, true);
    const before = curve.data;
    const r = recalculateFits(p);
    expect(r.done).toBe(0);
    expect(r.errors).toHaveLength(1);
    expect(curve.data).toBe(before);
    expect(fitState(p, linkedFits(graph))).toBe('error');
    expect(recalculateFits(p).errors).toHaveLength(0); // não insiste com os mesmos pontos
    maskCells(s.columns[1], 0, 5, false);
    recalculateFits(p);
    expect(fitState(p, linkedFits(graph))).toBe('auto');
    expect(link.error).toBeUndefined();
  });

  test('a ligação é salva no .fpj e continua em dia ao reabrir', () => {
    const { p, s } = setup();
    s.columns[1].values[2] = NaN;
    recalculateFits(p);
    const back = parseProject(serialize(p));
    expect(recalculateFits(back).done).toBe(0);
  });

  test('não linear: sem o pico mascarado, a gaussiana é reencontrada', () => {
    const { p, s, link } = setup('gauss');
    const x = Array.from({ length: 81 }, (_, i) => -4 + i * 0.1);
    s.columns[0].values = x;
    s.columns[1].values = x.map((v) => 0.5 + 10 * Math.exp((-v * v) / 2) + (Math.abs(v - 2.4) < 0.25 ? 20 : 0));
    // parte de um ajuste que tinha grudado no pico menor
    link.params = [0.5, 20, 2.4, 0.2];
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - 2.4) < 0.25) maskCells(s.columns[1], i, i, true);
    const f = runFit(p, link, fitPoints(p, link)!);
    [0.5, 10, 0, 1].forEach((v, i) => expect(f.params[i].value).toBeCloseTo(v, 6));
  });
});
