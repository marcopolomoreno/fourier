import { describe, expect, test } from 'vitest';
import { polyFit } from '../../src/core/fit/linear';
import { parseProject, serialize } from '../../src/core/fpj';
import { hideRows, keptValues, maskCells, maskedCount, maskWouldChange, rowMask } from '../../src/core/mask';
import { newProject, newSheet, type Sheet } from '../../src/core/project';
import { defaultSeries, newGraph, type SeriesKind } from '../../src/plot/model';
import { MASKED_COLOR, renderGraph, type Resolver } from '../../src/plot/render';
import { SvgPainter } from '../../src/plot/svg';

function column(values: number[]) {
  const c = newSheet(newProject(), 'P', 1).columns[0];
  c.values = values;
  return c;
}

describe('células mascaradas', () => {
  test('mascara só as linhas que existem e some ao desmascarar tudo', () => {
    const c = column([1, 2, 3]);
    expect(maskWouldChange(c, 1, 99, true)).toBe(true);
    maskCells(c, 1, 99, true);
    expect(c.masked).toEqual({ 1: true, 2: true });
    expect(maskWouldChange(c, 1, 2, true)).toBe(false);
    maskCells(c, 1, 1, false);
    expect(c.masked).toEqual({ 2: true });
    maskCells(c, 0, 99, false);
    expect('masked' in c).toBe(false);
    expect(maskWouldChange(c, 0, 2, false)).toBe(false);
  });

  test('um ponto está mascarado se qualquer célula dele estiver', () => {
    const x = column([1, 2, 3]), y = column([4, 5, 6]);
    expect(rowMask(3, x, y, null)).toBeNull();
    maskCells(x, 0, 0, true);
    maskCells(y, 2, 2, true);
    expect(rowMask(3, x, y)).toEqual([true, false, true]);
    expect(hideRows(y.values, rowMask(3, x, y))).toEqual([NaN, 5, NaN]);
    expect(keptValues(y)).toEqual([4, 5]);
    expect(y.values).toEqual([4, 5, 6]); // os dados não mudam
  });

  test('o ajuste ignora o pico mascarado', () => {
    const x = column([0, 1, 2, 3, 4, 5]);
    const y = column([1, 3, 5, 90, 9, 11]);
    maskCells(y, 3, 3, true);
    const f = polyFit(x.values, hideRows(y.values, rowMask(6, x, y)), 1);
    expect(f.n).toBe(5);
    expect(f.params[0].value).toBeCloseTo(1, 10);
    expect(f.params[1].value).toBeCloseTo(2, 10);
  });

  test('a máscara é salva no .fpj', () => {
    const p = newProject();
    const s = newSheet(p);
    s.columns[1].values = [1, 2, 3];
    maskCells(s.columns[1], 1, 1, true);
    p.items.push(s);
    const back = parseProject(serialize(p)).items[0] as Sheet;
    expect(back.columns[1].masked).toEqual({ 1: true });
    expect(back.columns[0].masked).toBeUndefined();
  });

  test('contagem em português', () => {
    expect(maskedCount(1, 'ponto')).toBe('1 ponto mascarado');
    expect(maskedCount(3, 'ponto')).toBe('3 pontos mascarados');
    expect(maskedCount(1, 'célula')).toBe('1 célula mascarada');
    expect(maskedCount(2, 'célula')).toBe('2 células mascaradas');
  });
});

describe('pontos mascarados no gráfico', () => {
  const masked = [false, false, false, true];
  const resolve: Resolver = (s) => (s.data ? { ...s.data, masked } : null);

  function draw(kind: SeriesKind, hide: boolean) {
    const g = newGraph('l1');
    const s = defaultSeries('r1', 'dados', kind, 0);
    s.color = '#112233';
    s.data = { x: [1, 2, 3, 4], y: [2, 4, 3, 100] };
    g.layers[0].series.push(s);
    g.layers[0].legend.show = false;
    if (hide) g.hideMasked = true;
    const p = new SvgPainter(g.width, g.height);
    const [geo] = renderGraph(g, p, resolve);
    return { geo, svg: p.toString() };
  }

  test('em cinza, e contam na extensão dos eixos', () => {
    for (const kind of ['scatter', 'line', 'bar'] as const) {
      const { geo, svg } = draw(kind, false);
      expect(svg).toContain(MASKED_COLOR);
      expect(geo.yRange[1]).toBeGreaterThanOrEqual(100);
    }
  });

  test('escondidos, somem do desenho e dos eixos', () => {
    for (const kind of ['scatter', 'line', 'bar'] as const) {
      const { geo, svg } = draw(kind, true);
      expect(svg).not.toContain(MASKED_COLOR);
      expect(geo.yRange[1]).toBeLessThan(100);
      expect(Number.isNaN(geo.seriesPx.get('r1')![6])).toBe(true);
    }
  });
});
