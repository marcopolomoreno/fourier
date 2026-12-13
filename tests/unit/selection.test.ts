import { describe, expect, test } from 'vitest';
import { defaultSeries, newGraph, newTextNote, type Graph } from '../../src/plot/model';
import { renderGraph } from '../../src/plot/render';
import { axisPartAt, selectionMarks, selectionStyle, setSelectionColor, setSelectionSize, stepSelectionSize, toggleSelectionBold, type Selection } from '../../src/plot/selection';
import { SvgPainter } from '../../src/plot/svg';

function graph(): Graph {
  const g = newGraph('l');
  const s = defaultSeries('r', 'dados', 'linesymbol', 0);
  s.data = { x: [1, 2, 3, 4], y: [1, 4, 9, 16] };
  g.layers[0].series.push(s);
  g.layers[0].xAxis.title = 'tempo';
  g.layers[0].yAxis.title = 'sinal';
  return g;
}

const draw = (g: Graph) => {
  const p = new SvgPainter(g.width, g.height);
  const geoms = renderGraph(g, p, (s) => s.data ?? null);
  return { geoms, svg: p.toString() };
};

const center = (r: { x: number; y: number; w: number; h: number }) => [r.x + r.w / 2, r.y + r.h / 2] as const;

describe('o que há sob o clique', () => {
  const g = graph();
  const { geoms } = draw(g);
  const geo = geoms[0];

  test('título, números e linha de cada eixo', () => {
    for (const axis of ['x', 'y'] as const) {
      for (const kind of ['title', 'ticks'] as const) {
        const part = geo.parts!.find((q) => q.kind === kind && q.axis === axis)!;
        expect(axisPartAt(geoms, ...center(part.rect))).toEqual({ kind, layer: 0, axis });
      }
    }
    const b = geo.box;
    expect(axisPartAt(geoms, b.x + b.w / 3, b.y + b.h)).toEqual({ kind: 'axis', layer: 0, axis: 'x' });
    expect(axisPartAt(geoms, b.x, b.y + b.h / 3)).toEqual({ kind: 'axis', layer: 0, axis: 'y' });
    // o lado de cima, sem eixo próprio, é do X
    expect(axisPartAt(geoms, b.x + b.w / 3, b.y)).toEqual({ kind: 'axis', layer: 0, axis: 'x' });
    expect(axisPartAt(geoms, b.x + b.w / 2, b.y + b.h / 2)).toBeNull();
  });

  test('o destaque acompanha a seleção', () => {
    expect(selectionMarks(geoms, { kind: 'series', layer: 0, seriesId: 'r' }, null).handles).toHaveLength(4);
    expect(selectionMarks(geoms, { kind: 'ticks', layer: 0, axis: 'x' }, null).boxes).toHaveLength(1);
    expect(selectionMarks(geoms, { kind: 'axis', layer: 0, axis: 'y' }, null).handles).toHaveLength(6);
    expect(selectionMarks(geoms, { kind: 'series', layer: 0, seriesId: 'sumiu' }, null).handles).toHaveLength(0);
  });
});

describe('o que a barra muda', () => {
  test('curva: cor e tamanho do símbolo com a linha', () => {
    const g = graph();
    const sel: Selection = { kind: 'series', layer: 0, seriesId: 'r' };
    const s = g.layers[0].series[0];
    const [size, width] = [s.symbolSize, s.lineWidth];
    setSelectionColor(g, sel, '#cc0000');
    stepSelectionSize(g, sel, 1);
    expect([s.color, s.symbolSize, s.lineWidth]).toEqual(['#cc0000', size + 1, width + 0.25]);
    expect(selectionStyle(g, sel)!.bold).toBeNull();
    s.kind = 'bar';
    expect(selectionStyle(g, sel)!.size).toBeNull();
  });

  test('números de um eixo: só eles mudam de fonte e de cor', () => {
    const g = graph();
    const sel: Selection = { kind: 'ticks', layer: 0, axis: 'x' };
    stepSelectionSize(g, sel, 1);
    toggleSelectionBold(g, sel);
    setSelectionColor(g, sel, '#0000ff');
    const x = g.layers[0].xAxis;
    expect(x.tickFont).toEqual({ size: g.fontSize + 1, bold: true });
    expect(x.tickColor).toBe('#0000ff');
    expect([g.fontSize, x.titleFont, g.layers[0].yAxis.tickFont]).toEqual([newGraph('l').fontSize, undefined, undefined]);
    expect(draw(g).svg).toContain('fill="#0000ff"');
    setSelectionColor(g, sel, '#000000');
    expect(x.tickColor).toBeUndefined();
  });

  test('a cor de um eixo pinta a linha dele; sem cor própria, a moldura continua um retângulo', () => {
    const g = graph();
    expect(draw(g).svg).not.toContain('#00aa00');
    setSelectionColor(g, { kind: 'axis', layer: 0, axis: 'y' }, '#00aa00');
    expect(draw(g).svg).toContain('stroke="#00aa00"');
    setSelectionSize(g, { kind: 'axis', layer: 0, axis: 'y' }, 3);
    expect(g.axisWidth).toBe(3);
  });

  test('texto livre; o que não existe não tem estilo', () => {
    const g = graph();
    g.texts = [newTextNote('t', 0.5, 0.5)];
    setSelectionSize(g, { kind: 'text', id: 't' }, 500);
    expect(g.texts[0].size).toBe(72);
    expect(selectionStyle(g, { kind: 'text', id: 'outro' })).toBeNull();
    expect(selectionStyle(g, { kind: 'ticks', layer: 0, axis: 'y2' })).toBeNull();
  });
});
