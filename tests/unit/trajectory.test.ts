import { describe, expect, test } from 'vitest';
import { parseProject, serialize } from '../../src/core/fpj';
import { newColumn, newProject, newSheet, trajectoryColumns, type GraphItem } from '../../src/core/project';
import { defaultSeries, newGraph, type Graph, type Trajectory } from '../../src/plot/model';
import { renderGraph, type Resolver } from '../../src/plot/render';
import { SvgPainter } from '../../src/plot/svg';
import { arrowSpots, drawTimeLine, equalScale, timeColor, timeScale } from '../../src/plot/trajectory';

const color = { palette: 'viridis' as const, min: null, max: null, bar: true, title: 'tempo' };

/** Círculo de raio 1 percorrido uma vez. */
const n = 101;
const t = Array.from({ length: n }, (_, i) => i / 10);
const circle = { x: t.map((v) => Math.cos((v / 10) * 2 * Math.PI)), y: t.map((v) => Math.sin((v / 10) * 2 * Math.PI)), t };

function graph(trajectory: Trajectory, equal = true): Graph {
  const g = newGraph('l1');
  const s = defaultSeries('s1', 'órbita', 'line', 0);
  s.trajectory = trajectory;
  g.layers[0].series = [s];
  if (equal) g.layers[0].equalScale = true;
  return g;
}
const resolve: Resolver = () => circle;

describe('colunas sugeridas', () => {
  const sheet = (...names: string[]) => {
    const p = newProject();
    const s = newSheet(p);
    s.columns = names.map((n, i) => {
      const c = newColumn(p, s, i === 0 ? 'X' : 'Y', [1, 2]);
      c.longName = n;
      return c;
    });
    return s;
  };
  const pick = (s: ReturnType<typeof sheet>, ...i: number[]) => {
    const r = trajectoryColumns(s, i.map((k) => s.columns[k]));
    return [r.t?.longName ?? null, r.x.longName, r.y.longName];
  };

  test('o tempo vem junto mesmo com só x e y selecionadas', () => {
    const s = sheet('t', 'x', 'y');
    expect(pick(s)).toEqual(['t', 'x', 'y']);
    expect(pick(s, 1, 2)).toEqual(['t', 'x', 'y']);
    expect(pick(s, 2)).toEqual(['t', 'x', 'y']);
    expect(pick(s, 0, 1)).toEqual(['t', 'x', 'y']);
  });

  test('pelo nome, em qualquer posição; sem nome, a primeira de três', () => {
    expect(pick(sheet('x', 'y', 'Tempo'))).toEqual(['Tempo', 'x', 'y']);
    expect(pick(sheet('instante', 'x', 'y'), 1, 2)).toEqual(['instante', 'x', 'y']);
    expect(pick(sheet('tensão', 'corrente'))).toEqual([null, 'tensão', 'corrente']);
  });

  test('sem coluna sobrando, vale o número da linha', () => {
    expect(pick(sheet('x', 'y'))).toEqual([null, 'x', 'y']);
    expect(pick(sheet('t', 'x'))).toEqual([null, 't', 'x']);
    expect(pick(sheet('u', 'v', 'w'), 0, 1)).toEqual([null, 'u', 'v']);
  });

  test('três selecionadas valem como t, x, y', () => {
    expect(pick(sheet('a', 'b', 'c', 'd'), 1, 2, 3)).toEqual(['b', 'c', 'd']);
  });
});

describe('mesma escala', () => {
  test('a moldura encolhe, centrada, no sentido que sobra', () => {
    const r = equalScale({ x: 0, y: 0, w: 400, h: 200 }, [-1, 1], [-1, 1], true, true);
    expect(r.box).toEqual({ x: 100, y: 0, w: 200, h: 200 });
    expect(r.xr).toEqual([-1, 1]);
  });

  test('faixa muito alongada alarga o eixo automático, mas não o fixado', () => {
    const box = { x: 0, y: 0, w: 400, h: 200 };
    const auto = equalScale(box, [0, 100], [0, 1], true, true);
    expect(auto.box.h).toBeCloseTo(70);
    expect(auto.box.w / 100).toBeCloseTo(auto.box.h / (auto.yr[1] - auto.yr[0]));
    expect((auto.yr[0] + auto.yr[1]) / 2).toBeCloseTo(0.5);
    const fixed = equalScale(box, [0, 100], [0, 1], true, false);
    expect(fixed.yr).toEqual([0, 1]);
    expect(fixed.box.h).toBeCloseTo(4);
  });

  test('no desenho, um círculo sai redondo; sem a opção, não', () => {
    const p = new SvgPainter(640, 480);
    const [geo] = renderGraph(graph({ t: null, ends: false, arrows: 0 }), p, resolve);
    const sx = geo.box.w / (geo.xRange[1] - geo.xRange[0]), sy = geo.box.h / (geo.yRange[1] - geo.yRange[0]);
    expect(sx).toBeCloseTo(sy, 6);
    const [free] = renderGraph(graph({ t: null, ends: false, arrows: 0 }, false), new SvgPainter(640, 480), resolve);
    expect(free.box.w).toBeGreaterThan(free.box.h * 1.2);
  });
});

describe('tempo e sentido', () => {
  test('cores pelas pontas da faixa; sem valor, cinza', () => {
    const s = timeScale(color, [0, 5, 10, NaN]);
    expect([s.lo, s.hi]).toEqual([0, 10]);
    expect(timeColor(s, 0)).toBe('#440154');
    expect(timeColor(s, 10)).toBe('#fde725');
    expect(timeColor(s, NaN)).toBe('#808080');
  });

  test('a linha colorida agrupa trechos da mesma cor e para nos buracos', () => {
    const lines: number[][] = [];
    const p = new SvgPainter(10, 10);
    p.polyline = (pts) => { lines.push(Array.from(pts)); };
    const s = timeScale({ ...color, min: 0, max: 1 }, []);
    drawTimeLine(p, [0, 0, 1, 0, 2, 0, NaN, NaN, 4, 0, 5, 0], [0, 0, 0, 0, 0, 0], s, 1);
    expect(lines).toEqual([[0, 0, 1, 0, 2, 0], [4, 0, 5, 0]]);
  });

  test('setas igualmente espaçadas no comprimento visível', () => {
    const box = { x: 0, y: 0, w: 100, h: 100 };
    const a = arrowSpots([0, 50, 30, 50, 90, 50, 200, 50, 300, 50], box, 2);
    expect(a.map((q) => q.x)).toEqual([30, 60]);
    expect(a.every((q) => q.angle === 0)).toBe(true);
    expect(arrowSpots([200, 0, 300, 0], box, 3)).toEqual([]);
  });

  test('barra do tempo, tempo por ponto e curva em várias cores no SVG', () => {
    const p = new SvgPainter(640, 480);
    const [geo] = renderGraph(graph({ t: 'c', color, ends: true, arrows: 3 }), p, resolve);
    expect(geo.timeBars?.map((b) => b.seriesId)).toEqual(['s1']);
    expect(geo.timeBars![0].rect.x).toBeGreaterThan(geo.box.x + geo.box.w);
    expect(geo.timeBars![0].rect.x + geo.timeBars![0].rect.w).toBeLessThanOrEqual(640);
    expect(geo.seriesT?.get('s1')?.[100]).toBe(10);
    const svg = p.toString();
    expect(svg).toContain('#440154');
    expect(svg).toContain('#fde725');
    expect(svg).toContain('tempo');
  });

  test('sem coluna de tempo, vale o número da linha', () => {
    const g = graph({ t: null, color: { ...color, bar: false }, ends: false, arrows: 0 });
    const [geo] = renderGraph(g, new SvgPainter(640, 480), () => ({ x: circle.x, y: circle.y }));
    expect(geo.seriesT?.get('s1')?.[0]).toBe(1);
    expect(geo.timeBars).toEqual([]);
  });

  test('vai e volta no .fpj sem mudar a versão', () => {
    const p = newProject();
    p.items.push(newSheet(p));
    const g = graph({ t: 'c', color, ends: true, arrows: 2 });
    const item: GraphItem = { kind: 'graph', id: 'g1', name: 'T', graph: g };
    p.items.push(item);
    const text = serialize(p);
    expect(JSON.parse(text).version).toBe(1);
    const back = parseProject(text).items.find((i) => i.id === 'g1') as GraphItem;
    expect(back.graph.layers[0].equalScale).toBe(true);
    expect(back.graph.layers[0].series[0].trajectory).toEqual(g.layers[0].series[0].trajectory);
  });
});
