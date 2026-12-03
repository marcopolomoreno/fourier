import { describe, expect, test } from 'vitest';
import { parseProject, serialize } from '../../src/core/fpj';
import { newColumn, newProject, newSheet, sameUnits, trajectoryColumns3, type GraphItem } from '../../src/core/project';
import { defaultSeries, newGraph, setLayer3d, type Graph, type Trajectory } from '../../src/plot/model';
import { backSides, camera, clipSegment, dot, dragView, FRONT_VIEW, normalizeView, project, SIDE_VIEW, TOP_VIEW, type Vec3 } from '../../src/plot/projection';
import { renderGraph, type Resolver } from '../../src/plot/render';
import { SvgPainter } from '../../src/plot/svg';
import { arrowSpots } from '../../src/plot/trajectory';

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

describe('projeção', () => {
  test('a base da câmera é ortonormal em qualquer vista', () => {
    for (const [az, el] of [[0, 0], [-40, 25], [135, -60], [90, 90]]) {
      const c = camera(az, el);
      for (const v of [c.right, c.up, c.forward]) expect(dot(v, v)).toBeCloseTo(1, 12);
      expect(dot(c.right, c.up)).toBeCloseTo(0, 12);
      expect(dot(c.right, c.forward)).toBeCloseTo(0, 12);
      expect(dot(c.up, c.forward)).toBeCloseTo(0, 12);
    }
  });

  test('de frente vê-se x–z; de cima, x–y', () => {
    const p: Vec3 = [1, 2, 3];
    close(project(camera(0, 0), p), [1, 3, 2]);
    close(project(camera(0, 90), p), [1, 2, -3]);
    close(project(camera(90, 0), p), [2, 3, -1]);
  });

  test('faces do fundo: o chão visto de cima, o teto visto de baixo', () => {
    expect(backSides(camera(-40, 25))).toEqual([0.5, 0.5, -0.5]);
    expect(backSides(camera(-40, -25))[2]).toBe(0.5);
    expect(backSides(camera(0, 0))[2]).toBe(-0.5);
    expect(backSides(camera(140, 25))).toEqual([-0.5, -0.5, -0.5]);
  });

  test('corte de um trecho na caixa', () => {
    expect(clipSegment([0, 0, 0], [0.2, 0.2, 0.2])).toEqual([0, 1]);
    const [a, b] = clipSegment([-1, 0, 0], [1, 0, 0])!;
    expect(a).toBeCloseTo(0.25, 6);
    expect(b).toBeCloseTo(0.75, 6);
    expect(clipSegment([1, 0, 0], [2, 0, 0])).toBeNull();
    expect(clipSegment([-1, 0.6, 0], [1, 0.6, 0])).toBeNull();
  });

  test('corte numa caixa de lados diferentes', () => {
    const [a, b] = clipSegment([0, 0, -1], [0, 0, 1], [0.5, 0.5, 0.25])!;
    expect(a).toBeCloseTo(0.375, 6);
    expect(b).toBeCloseTo(0.625, 6);
  });

  test('vistas prontas e ângulos digitados', () => {
    const p: Vec3 = [1, 2, 3];
    close(project(camera(TOP_VIEW.azimuth, TOP_VIEW.elevation), p), [1, 2, -3]);
    close(project(camera(FRONT_VIEW.azimuth, FRONT_VIEW.elevation), p), [1, 3, 2]);
    close(project(camera(SIDE_VIEW.azimuth, SIDE_VIEW.elevation), p), [2, 3, -1]);
    expect(normalizeView(400, 120)).toEqual({ azimuth: 40, elevation: 90 });
    expect(normalizeView(-180, -33.33)).toEqual({ azimuth: 180, elevation: -33.3 });
  });

  test('arrastar gira: azimute dá a volta, elevação para nos polos', () => {
    expect(dragView(0, 0, 100, 0)).toEqual({ azimuth: -50, elevation: 0 });
    expect(dragView(-170, 0, 40, 0)).toEqual({ azimuth: 170, elevation: 0 });
    expect(dragView(0, 80, 0, 100).elevation).toBe(90);
    expect(dragView(0, -80, 0, -100).elevation).toBe(-90);
  });
});

describe('colunas sugeridas em 3D', () => {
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
    const r = trajectoryColumns3(s, i.map((k) => s.columns[k]));
    return [r.t?.longName ?? null, r.x.longName, r.y.longName, r.z.longName];
  };

  test('quatro colunas são t, x, y, z; os nomes dizem o lugar', () => {
    const s = sheet('t', 'x', 'y', 'z');
    expect(pick(s)).toEqual(['t', 'x', 'y', 'z']);
    expect(pick(s, 0, 1, 2, 3)).toEqual(['t', 'x', 'y', 'z']);
    expect(pick(s, 1, 2, 3)).toEqual(['t', 'x', 'y', 'z']);
    expect(pick(s, 3, 1, 2)).toEqual(['t', 'x', 'y', 'z']);
    expect(pick(s, 1)).toEqual(['t', 'x', 'y', 'z']);
  });

  test('nomes x, y, z em qualquer ordem, com ou sem a unidade', () => {
    expect(pick(sheet('z', 'y', 'x', 't'))).toEqual(['t', 'x', 'y', 'z']);
    expect(pick(sheet('t', 'vx', 'x', 'vy', 'y', 'vz', 'z'))).toEqual(['t', 'x', 'y', 'z']);
    expect(pick(sheet('Z (mm)', 'X(mm)', 'y [mm]', 'V'))).toEqual([null, 'X(mm)', 'y [mm]', 'Z (mm)']);
    expect(pick(sheet('t', 'z', 'u', 'v'))).toEqual(['t', 'u', 'v', 'z']);
    // nomes que só começam com a letra não contam
    expect(pick(sheet('t', 'xa', 'z_erro', 'y2'))).toEqual(['t', 'xa', 'z_erro', 'y2']);
    // selecionadas a mais: o tempo sai delas e as nomeadas têm prioridade
    expect(pick(sheet('a', 'e', 'z', 'y', 'x'), 0, 1, 2, 3, 4)).toEqual(['a', 'x', 'y', 'z']);
  });

  test('a ordem de uma curva já desenhada é mantida', () => {
    const s = sheet('t', 'x', 'y', 'z');
    const r = trajectoryColumns3(s, [s.columns[3], s.columns[1], s.columns[2]], true);
    expect([r.x.longName, r.y.longName, r.z.longName]).toEqual(['z', 'x', 'y']);
  });

  test('mesma unidade nas três colunas', () => {
    const s = sheet('x', 'y', 'z');
    expect(sameUnits(s.columns)).toBe(false);
    for (const c of s.columns) c.units = 'mm';
    expect(sameUnits(s.columns)).toBe(true);
    s.columns[2].units = 'cm';
    expect(sameUnits(s.columns)).toBe(false);
  });

  test('com três colunas, sem tempo', () => {
    expect(pick(sheet('x', 'y', 'z'))).toEqual([null, 'x', 'y', 'z']);
    expect(pick(sheet('u', 'v', 'w', 'q'), 0, 1, 2)).toEqual([null, 'u', 'v', 'w']);
  });
});

/** Hélice de duas voltas. */
const n = 201;
const t = Array.from({ length: n }, (_, i) => i / 10);
const helix = { x: t.map((v) => Math.cos((v / 10) * 2 * Math.PI)), y: t.map((v) => Math.sin((v / 10) * 2 * Math.PI)), z: t.map((v) => v / 4), t };

const trajectory: Trajectory = { t: 'c1', color: { palette: 'viridis', min: null, max: null, bar: true, title: 'tempo' }, ends: true, arrows: 3 };

function graph(tr: Trajectory | undefined = trajectory): Graph {
  const g = newGraph('l1');
  const s = defaultSeries('s1', 'hélice', 'line', 0);
  if (tr) s.trajectory = structuredClone(tr);
  const l = g.layers[0];
  l.series = [s];
  l.legend.show = false;
  l.xAxis.title = 'eixo x';
  l.yAxis.title = 'eixo y';
  setLayer3d(l, 'eixo z');
  return g;
}

const render = (g: Graph, resolve: Resolver = () => helix) => {
  const p = new SvgPainter(g.width, g.height);
  const [geo] = renderGraph(g, p, resolve);
  return { geo, svg: p.toString() };
};

describe('camada 3D', () => {
  test('desenha os três eixos, a curva dentro da página e a barra do tempo', () => {
    const g = graph();
    const { geo, svg } = render(g);
    for (const title of ['eixo x', 'eixo y', 'eixo z', 'tempo']) expect(svg).toContain(title);
    expect(geo.view3d!.axes.map((a) => a.axis).sort()).toEqual(['x', 'y', 'z']);
    const pts = geo.seriesPx.get('s1')!;
    expect(pts.length).toBe(2 * n);
    for (let i = 0; i < pts.length; i += 2) {
      expect(pts[i]).toBeGreaterThan(0);
      expect(pts[i]).toBeLessThan(g.width);
      expect(pts[i + 1]).toBeGreaterThan(0);
      expect(pts[i + 1]).toBeLessThan(g.height);
    }
    expect(geo.timeBars).toHaveLength(1);
    expect(geo.seriesT!.get('s1')).toBe(t);
  });

  test('de cima o eixo z some e a hélice vira um círculo', () => {
    const g = graph();
    Object.assign(g.layers[0].view3d!, { azimuth: 0, elevation: 90 });
    const { geo, svg } = render(g);
    expect(geo.view3d!.axes.map((a) => a.axis).sort()).toEqual(['x', 'y']);
    expect(svg).not.toContain('eixo z');
    const pts = geo.seriesPx.get('s1')!;
    const xs = Array.from(pts).filter((_, i) => i % 2 === 0), ys = Array.from(pts).filter((_, i) => i % 2 === 1);
    const span = (v: number[]) => Math.max(...v) - Math.min(...v);
    expect(span(xs)).toBeCloseTo(span(ys), 6);
  });

  test('o trecho mais distante é desenhado antes', () => {
    const g = graph({ t: null, ends: false, arrows: 0 });
    const s2 = structuredClone(g.layers[0].series[0]);
    Object.assign(s2, { id: 's2', color: '#00ff00' });
    g.layers[0].series[0].color = '#ff0000';
    g.layers[0].series.push(s2);
    Object.assign(g.layers[0].view3d!, { azimuth: 0, elevation: 0 });
    // de frente (olhando no sentido de +y): a verde está atrás (y maior)
    const resolve: Resolver = (s) => ({ x: [0, 1], y: s.id === 's1' ? [0, 0] : [1, 1], z: [0, 1] });
    const { svg } = render(g, resolve);
    expect(svg.indexOf('#00ff00')).toBeGreaterThan(0);
    expect(svg.indexOf('#00ff00')).toBeLessThan(svg.indexOf('#ff0000'));
  });

  test('fora dos limites a curva é cortada; sem coluna z não aparece', () => {
    const g = graph();
    Object.assign(g.layers[0].view3d!.zAxis, { min: 0, max: 2 });
    const { geo } = render(g);
    expect(geo.view3d!.zRange).toEqual([0, 2]);
    const pts = geo.seriesPx.get('s1')!;
    expect(Number.isFinite(pts[0])).toBe(true);
    expect(Number.isNaN(pts[2 * (n - 1)])).toBe(true);
    expect(render(graph(), () => ({ x: helix.x, y: helix.y })).geo.seriesPx.size).toBe(0);
  });

  test('com o comprimento do espaço, as setas não mudam de ponto quando a caixa gira', () => {
    const box = { x: -10, y: -10, w: 20, h: 20 };
    const length = () => 1;
    const a = arrowSpots([0, 0, 1, 0, 2, 0, 3, 0, 4, 0], box, 1, length);
    const b = arrowSpots([0, 0, 0.1, 0, 0.2, 0, 3, 0, 4, 0], box, 1, length);
    expect(a[0].i).toBe(b[0].i);
  });

  test('mesma escala: um milímetro mede o mesmo nos três eixos', () => {
    const g = graph({ t: null, ends: false, arrows: 0 });
    const l = g.layers[0];
    Object.assign(l.view3d!, { azimuth: 0, elevation: 0 });
    // de frente: x vai de 0 a 10 e z de 0 a 5
    const resolve: Resolver = () => ({ x: [0, 10], y: [0, 10], z: [0, 5] });
    const slope = () => {
      const pts = render(g, resolve).geo.seriesPx.get('s1')!;
      return (pts[1] - pts[3]) / (pts[2] - pts[0]);
    };
    expect(slope()).toBeCloseTo(1, 6);
    l.equalScale = true;
    expect(slope()).toBeCloseTo(0.5, 6);
  });

  test('mesma escala: lado muito curto com faixa automática se alarga', () => {
    const g = graph();
    g.layers[0].equalScale = true;
    const { geo } = render(g, () => ({ x: [0, 100], y: [0, 100], z: [0, 1] }));
    const [lo, hi] = geo.view3d!.zRange;
    expect(hi - lo).toBeCloseTo(35, 6);
    Object.assign(g.layers[0].view3d!.zAxis, { min: 0, max: 1 });
    expect(render(g, () => ({ x: [0, 100], y: [0, 100], z: [0, 1] })).geo.view3d!.zRange).toEqual([0, 1]);
  });

  test('sombras: a curva em cinza nas faces do fundo, atrás dela', () => {
    const g = graph({ t: null, ends: false, arrows: 0 });
    g.layers[0].series[0].color = '#ff0000';
    expect(render(g).svg).not.toContain('#b4b4b4');
    g.layers[0].view3d!.shadows = true;
    const { svg } = render(g);
    expect(svg.split('#b4b4b4').length - 1).toBe(3);
    expect(svg.lastIndexOf('#b4b4b4')).toBeLessThan(svg.indexOf('#ff0000'));
    // de cima só o chão aparece
    Object.assign(g.layers[0].view3d!, TOP_VIEW);
    expect(render(g).svg.split('#b4b4b4').length - 1).toBe(1);
  });

  test('a vista vai e volta do .fpj', () => {
    const p = newProject();
    const g = graph();
    g.layers[0].equalScale = true;
    g.layers[0].view3d!.shadows = true;
    g.layers[0].series[0].ref = { sheet: 's', x: 'a', y: 'b', z: 'c' };
    delete g.layers[0].series[0].data;
    const item: GraphItem = { kind: 'graph', id: 'g1', name: 'Trajetória 3D', graph: g };
    p.items.push(item);
    const back = (parseProject(serialize(p)).items[0] as GraphItem).graph.layers[0];
    expect(back.view3d).toEqual(g.layers[0].view3d);
    expect(back.equalScale).toBe(true);
    expect(back.view3d!.zAxis.min).toBeNull();
    expect(back.series[0].ref!.z).toBe('c');
  });
});
