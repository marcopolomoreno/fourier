import { describe, expect, test } from 'vitest';
import { signatureOf, type FitLink } from '../../src/core/fit/link';
import { parseProject, serialize } from '../../src/core/fpj';
import { computeHistogram, dataSignature, fitHistogram, histogramInfo, histogramState, linkedHistograms, recalculateHistograms, HIST_FIT_NOTE, HIST_FIT_SERIES, HIST_N, HIST_X, HIST_Y, type HistSettings } from '../../src/core/histogram';
import { newColumn, newProject, newSheet, type GraphItem, type Project, type Sheet } from '../../src/core/project';
import { defaultSeries, newGraph } from '../../src/plot/model';

const data = [3, 480, 500, 990, 1700, 2100, 2200, 2300];
const auto: HistSettings = { bins: null, width: null, from: null, to: null, norm: 'count' };

/** Um projeto com a planilha dos dados e a do histograma, como o app a cria (sem o que se guarda agora). */
function made(s: HistSettings): { p: Project; source: Sheet; result: Sheet } {
  const p = newProject();
  const source = newSheet(p, 'Dados');
  source.columns[0].values = data.map((_, i) => i);
  source.columns[1].values = [...data];
  p.items.push(source);
  const t = computeHistogram(data, s);
  const result: Sheet = { kind: 'sheet', id: 'h', name: 'Histograma B', source: source.id, columns: [] };
  for (const [longName, values] of [[HIST_X, t.centers], [HIST_Y[s.norm], t.heights], [HIST_N, t.counts]] as const) {
    const c = newColumn(p, result, 'Y', [...values]);
    c.longName = longName;
    result.columns.push(c);
  }
  p.items.push(result);
  return { p, source, result };
}

describe('histograma', () => {
  test('alturas em contagem, fração e densidade, pela largura', () => {
    const s: HistSettings = { ...auto, width: 1000 };
    const t = computeHistogram(data, s);
    expect(t.centers).toEqual([500, 1500, 2500]);
    expect(t.counts).toEqual([4, 1, 3]);
    expect(t.heights).toEqual([4, 1, 3]);
    expect(computeHistogram(data, { ...s, norm: 'fraction' }).heights).toEqual([0.5, 0.125, 0.375]);
    expect(computeHistogram(data, { ...s, norm: 'density' }).heights[0]).toBeCloseTo(0.0005, 12);
  });

  test('pelo número de intervalos, entre os limites dados ou os dos dados', () => {
    expect(computeHistogram(data, auto).centers.length).toBe(4);
    const t = computeHistogram(data, { ...auto, bins: 2, from: 0, to: 1000 });
    expect(t.counts).toEqual([2, 2]);
    expect(t.n).toBe(8);
    expect(() => computeHistogram(data, { ...auto, from: 5000 })).toThrow('não há faixa');
  });

  test('um histograma antigo é reconhecido: coluna e intervalos automáticos', () => {
    const { p, source, result } = made(auto);
    expect(histogramInfo(p, result)).toEqual({ ...auto, sheet: source.id, column: source.columns[1].id });
  });

  test('um histograma antigo com número de intervalos e limites escolhidos', () => {
    const s: HistSettings = { ...auto, bins: 5, from: 0, to: 2500, norm: 'density' };
    const { p, source, result } = made(s);
    expect(histogramInfo(p, result)).toEqual({ ...s, sheet: source.id, column: source.columns[1].id });
  });

  test('se os dados mudaram, a coluna é achada pelo nome; sem nome igual, fica em branco', () => {
    const { p, source, result } = made(auto);
    source.columns[1].values.push(10, 20);
    expect(histogramInfo(p, result)!.column).toBe(source.columns[1].id);
    result.name = 'outro nome';
    expect(histogramInfo(p, result)!.column).toBe('');
  });

  test('a gaussiana de um histograma antigo é reconhecida no gráfico', () => {
    const { p, result } = made(auto);
    const g = newGraph('l1');
    const bars = defaultSeries('r1', 'B', 'bar', 0);
    bars.ref = { sheet: result.id, x: result.columns[0].id, y: result.columns[1].id };
    const curve = defaultSeries('r2', HIST_FIT_SERIES, 'line', 1);
    curve.data = { x: [0, 1], y: [0, 1] };
    g.layers[0].series.push(bars, curve);
    const graph: GraphItem = { kind: 'graph', id: 'g1', name: 'Gráfico', graph: g };
    p.items.push(graph, { kind: 'report', id: 'p1', name: 'Ajuste', title: '', notes: [`${HIST_FIT_NOTE} 4 barras`], tables: [], source: 'g1' });
    expect(histogramInfo(p, result)).toMatchObject({ fitSeries: 'r2', fitReport: 'p1' });
  });

  test('planilhas comuns não são histogramas', () => {
    const { p, source } = made(auto);
    expect(histogramInfo(p, source)).toBeNull();
  });

  test('as escolhas são guardadas no .fpj', () => {
    const { p, source, result } = made({ ...auto, width: 500 });
    result.histogram = { ...auto, width: 500, sheet: source.id, column: source.columns[1].id };
    const back = parseProject(serialize(p)).items[1] as Sheet;
    expect(back.histogram).toEqual(result.histogram);
    expect(histogramInfo(p, result)).toBe(result.histogram);
  });

  test('a gaussiana ajustada mantém a linha de base em zero', () => {
    const x = Array.from({ length: 400 }, (_, i) => Math.sin(i * 12.9898) + Math.sin(i * 4.1414) + Math.sin(i * 7.77));
    const f = fitHistogram(computeHistogram(x, { ...auto, bins: 15 }));
    expect(f.params[0]).toMatchObject({ value: 0, fixed: true });
    expect(f.r2).toBeGreaterThan(0.8);
  });
});

describe('histograma ligado aos dados', () => {
  const notes = () => ['notas novas'];

  /** O histograma guardado, com as barras num gráfico. */
  function linked(s: HistSettings, signed = true) {
    const { p, source, result } = made(s);
    result.histogram = { ...s, sheet: source.id, column: source.columns[1].id, ...(signed ? { signature: dataSignature(data) } : {}) };
    const g = newGraph('l1');
    const bars = defaultSeries('r1', 'B', 'bar', 0);
    bars.ref = { sheet: result.id, x: result.columns[0].id, y: result.columns[1].id };
    g.layers[0].series.push(bars);
    const graph: GraphItem = { kind: 'graph', id: 'g1', name: 'Gráfico', graph: g };
    p.items.push(graph);
    return { p, source, result, graph };
  }

  test('o gráfico acha o histograma que desenha', () => {
    const { p, result, graph } = linked(auto);
    expect(linkedHistograms(p, graph)).toEqual([result]);
    expect(histogramState(p, [result])).toBe('auto');
  });

  test('mudados os dados, as barras são refeitas', () => {
    const { p, source, result } = linked({ ...auto, width: 1000 });
    result.columns[0].masked = { 1: true };
    source.columns[1].values = [100, 200, 4100];
    expect(histogramState(p, [result])).toBe('stale');
    expect(recalculateHistograms(p, notes)).toEqual({ done: 1, errors: [] });
    expect(result.columns[0].values).toEqual([500, 1500, 2500, 3500, 4500]);
    expect(result.columns[2].values).toEqual([2, 0, 0, 0, 1]);
    expect(result.columns[0].masked).toBeUndefined();
    expect(histogramState(p, [result])).toBe('auto');
    expect(recalculateHistograms(p, notes).done).toBe(0);
  });

  test('sem recálculo automático, só a pedido', () => {
    const { p, source, result } = linked({ ...auto, width: 1000 });
    result.histogram!.auto = false;
    expect(histogramState(p, [result])).toBe('manual');
    source.columns[1].values = [100];
    expect(recalculateHistograms(p, notes).done).toBe(0);
    expect(histogramState(p, [result])).toBe('stale');
    expect(recalculateHistograms(p, notes, new Set([result])).done).toBe(1);
    expect(result.columns[2].values).toEqual([1]);
  });

  test('um histograma feito antes do resumo dos dados também é refeito, e só se mudou', () => {
    const { p, source, result } = linked(auto, false);
    expect(histogramState(p, [result])).toBe('auto');
    expect(recalculateHistograms(p, notes).done).toBe(0);
    expect(result.histogram!.signature).toBe(dataSignature(data));
    delete result.histogram!.signature;
    source.columns[1].values = data.map(() => 1);
    expect(histogramState(p, [result])).toBe('stale');
    expect(recalculateHistograms(p, notes).done).toBe(1);
  });

  test('coluna sem valores: fica como estava, com o motivo', () => {
    const { p, source, result } = linked(auto);
    const before = [...result.columns[2].values];
    source.columns[1].values = [];
    expect(recalculateHistograms(p, notes).errors).toEqual(['Histograma B: a coluna não tem valores']);
    expect(result.columns[2].values).toEqual(before);
    expect(histogramState(p, [result])).toBe('error');
    expect(recalculateHistograms(p, notes).errors).toEqual([]);
    source.columns[1].values = [...data];
    recalculateHistograms(p, notes);
    expect(histogramState(p, [result])).toBe('auto');
  });

  test('a gaussiana ligada recebe as notas novas e fica para ser refeita', () => {
    const { p, source, result, graph } = linked({ ...auto, width: 1000 });
    const curve = defaultSeries('r2', HIST_FIT_SERIES, 'line', 1);
    curve.fit = { sheet: result.id, signature: signatureOf({ x: [1], y: [1], e: null, masked: 0 }), notes: ['velhas'] } as FitLink;
    graph.graph.layers[0].series.push(curve);
    result.histogram!.fitSeries = curve.id;
    source.columns[1].values.push(50);
    recalculateHistograms(p, notes);
    expect(curve.fit.notes).toEqual(['notas novas']);
    expect(curve.fit.signature).toBe('');
  });
});
