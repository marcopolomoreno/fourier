import { describe, expect, it } from 'vitest';
import { defaultSeries, fontSizes, newGraph, newTextNote, recolorSeries, resizeFonts } from '../../src/plot/model';

describe('tamanho da fonte pela barra', () => {
  it('sem tamanhos próprios, só a base muda e o resto acompanha', () => {
    const g = newGraph('l');
    resizeFonts(g, 24);
    expect(fontSizes(g)).toEqual({ base: 24, ticks: 24, title: 24, legend: 24 * 0.8 });
    expect(g.tickSize).toBeUndefined();
    expect(g.legendSize).toBeUndefined();
  });

  it('escala os tamanhos próprios na mesma proporção, uma vez cada', () => {
    const g = newGraph('l');
    const shared = { size: 10, bold: true };
    g.tickSize = 12;
    g.layers[0].xAxis.tickFont = shared;
    g.layers[0].yAxis.tickFont = shared;
    g.layers[0].legend.font = { family: 'Georgia' };
    g.panelLabels = { style: '(a)', pos: 'tl', size: 20 };
    g.texts = [{ ...newTextNote('t', 0, 0), size: 9 }, newTextNote('u', 0, 0)];
    resizeFonts(g, 36);
    expect(g.fontSize).toBe(36);
    expect(g.tickSize).toBe(24);
    expect(g.layers[0].xAxis.tickFont).toEqual({ size: 20, bold: true });
    expect(g.layers[0].yAxis.tickFont).toEqual({ size: 20, bold: true });
    expect(g.layers[0].legend.font).toEqual({ family: 'Georgia' });
    expect(g.panelLabels.size).toBe(40);
    expect(g.texts.map((t) => t.size)).toEqual([18, undefined]);
  });

  it('ida e volta recupera os tamanhos', () => {
    const g = newGraph('l');
    g.titleSize = 22;
    for (const v of [19, 20, 21, 20, 19, 18]) resizeFonts(g, v);
    expect(g.titleSize).toBeCloseTo(22, 1);
  });

  it('fica entre 4 e 72', () => {
    const g = newGraph('l');
    g.titleSize = 60;
    resizeFonts(g, 500);
    expect([g.fontSize, g.titleSize]).toEqual([72, 72]);
    resizeFonts(g, 1);
    expect(g.fontSize).toBe(4);
  });
});

describe('cor da curva pela barra', () => {
  it('nas barras, o preenchimento volta a seguir a cor; nas outras curvas não é tocado', () => {
    const bar = { ...defaultSeries('a', 'a', 'bar', 0), fillColor: '#ff0000' };
    recolorSeries(bar, '#1f4fd1');
    expect(bar.color).toBe('#1f4fd1');
    expect(bar.fillColor).toBeUndefined();
    const line = { ...defaultSeries('b', 'b', 'line', 0), fillColor: '#ff0000' };
    recolorSeries(line, '#1f4fd1');
    expect(line.fillColor).toBe('#ff0000');
  });
});
