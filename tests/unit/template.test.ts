import { describe, expect, it } from 'vitest';
import { newColumn, newProject, newSheet, uid, type Sheet } from '../../src/core/project';
import { addPanel, allLayers, defaultSeries, newAxis, newBand, newColorMap, newGraph, newInset, newTextNote, PALETTE, setLayerMap, setLayer3d, type Graph, type Series } from '../../src/plot/model';
import {
  applyDefaults, applyTemplate, emptyLibrary, graphFromTemplate, makeTemplate, parseLibrary, parseTemplate, putTemplate, removeTemplate, renameTemplate,
  serializeLibrary, serializeTemplate, templateMaps, templateSlots, uniqueTemplateName, type CurvePick, type TemplateKeep,
} from '../../src/plot/template';

const NONE: TemplateKeep = { titles: false, limits: false, texts: false };
const ALL = { page: true, axes: true, series: true, legend: true };

function sheetWith(names: string[]): { sheet: Sheet; ids: string[]; next: (p: string) => string } {
  const p = newProject();
  const sheet = newSheet(p, 'Dados', 0);
  names.forEach((n, i) => {
    const c = newColumn(p, sheet, i === 0 ? 'X' : 'Y', [1, 2, 3]);
    c.longName = n;
    sheet.columns.push(c);
  });
  return { sheet, ids: sheet.columns.map((c) => c.id), next: (prefix) => uid(p, prefix) };
}

function curve(id: string, y: string, k: number, extra: Partial<Series> = {}): Series {
  return { ...defaultSeries(id, `nome ${y}`, 'line', k), ref: { sheet: 's', x: 'x', y }, ...extra };
}

/** Dois painéis empilhados, um com um inserido que repete a curva, e uma curva de ajuste. */
function twoPanels(): Graph {
  const g = newGraph('l1');
  g.fontFamily = 'Georgia';
  g.titleFace = { bold: true };
  const top = g.layers[0];
  top.series = [curve('a', 'y1', 0, { color: '#e41a1c', label: { text: '300 K', pos: 'end' } }), { ...defaultSeries('fit', 'Ajuste', 'line', 1), data: { x: [1], y: [2] } }];
  top.yAxis.title = 'Sinal (V)';
  top.yAxis.min = 0;
  top.yAxis.max = 5;
  const low = addPanel(g, 'l2');
  low.series = [curve('b', 'y2', 2, { kind: 'scatter' })];
  low.xAxis.title = 'Tempo (s)';
  low.xAxis.ticks = 'out';
  const inset = newInset('l3', 0);
  inset.series = [curve('c', 'y1', 0, { color: '#1f4fd1' })];
  g.insets = [inset];
  g.panelLabels = { style: '(a)', pos: 'tl' };
  g.texts = [newTextNote('t1', 0.5, 0.5, 'T = 300 K')];
  return g;
}

describe('fazer um modelo', () => {
  it('tira os dados, os nomes e as curvas de ajuste, e junta as curvas dos mesmos dados', () => {
    const g = twoPanels();
    const t = makeTemplate(g, 'dois', NONE);
    expect(t.slots).toEqual([['a', 'c'], ['b']]);
    expect(templateSlots(t).map((s) => s.label)).toEqual(['Painel 1, curva 1', 'Painel 2, curva 1']);
    for (const l of allLayers(t.graph)) for (const s of l.series) {
      expect(s.ref).toBeUndefined();
      expect(s.data).toBeUndefined();
      expect(s.name).toBe('');
    }
    expect(t.graph.layers[0].series.map((s) => s.id)).toEqual(['a']);
    expect(t.graph.layers[0].series[0].label).toEqual({ pos: 'end' });
    expect(t.graph.layers[0].yAxis).toMatchObject({ title: '', min: null, max: null });
    expect(t.graph.texts).toBeUndefined();
    // o original não muda
    expect(g.layers[0].series).toHaveLength(2);
    expect(g.layers[0].yAxis.title).toBe('Sinal (V)');
  });

  it('guarda títulos, limites e textos quando pedido', () => {
    const t = makeTemplate(twoPanels(), 'dois', { titles: true, limits: true, texts: true });
    expect(t.graph.layers[0].yAxis).toMatchObject({ title: 'Sinal (V)', min: 0, max: 5 });
    expect(t.graph.texts?.[0].text).toBe('T = 300 K');
  });

  it('mantém o título do eixo do topo que é conversão de unidade', () => {
    const g = newGraph('l');
    g.layers[0].x2 = { ...newAxis('λ (nm)'), expr: '1239.84/x' };
    expect(makeTemplate(g, 'x', NONE).graph.layers[0].x2?.title).toBe('λ (nm)');
  });

  it('deixa de fora o painel de resíduos', () => {
    const g = newGraph('l1');
    g.layers[0].series = [curve('a', 'y1', 0)];
    const r = addPanel(g, 'l2');
    r.role = 'residuals';
    r.series = [{ ...defaultSeries('r', 'Resíduos', 'scatter', 0), data: { x: [1], y: [0] } }];
    const t = makeTemplate(g, 'x', NONE);
    expect(t.graph.layers).toHaveLength(1);
    expect(t.graph.stack).toBeNull();
  });
});

describe('gráfico novo a partir de um modelo', () => {
  it('preenche os lugares, com nomes e títulos vindos das colunas', () => {
    const { sheet, ids: [x, p, q], next } = sheetWith(['Tempo', 'Alfa', 'Beta']);
    const t = makeTemplate(twoPanels(), 'dois', NONE);
    const g = graphFromTemplate(t, sheet, { curves: [{ x, y: p }, { x, y: q }], extra: [], maps: [] }, next);
    expect(g.fontFamily).toBe('Georgia');
    expect(g.layers[0].series[0]).toMatchObject({ name: 'Alfa', color: '#e41a1c', ref: { sheet: sheet.id, x, y: p } });
    expect(g.layers[1].series[0]).toMatchObject({ name: 'Beta', kind: 'scatter' });
    expect(g.insets![0].series[0]).toMatchObject({ color: '#1f4fd1', ref: { y: p } });
    expect(g.layers[0].yAxis.title).toBe('Alfa');
    expect(g.layers[1].xAxis.title).toBe('Tempo');
    // ids novos, sem repetir
    const ids = allLayers(g).flatMap((l) => [l.id, ...l.series.map((s) => s.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('a');
  });

  it('deixa vazio o lugar sem coluna e tira as faixas dele', () => {
    const { sheet, ids: [x, p], next } = sheetWith(['x', 'p']);
    const g0 = newGraph('l');
    g0.layers[0].series = [curve('a', 'y1', 0), curve('b', 'y2', 1)];
    g0.layers[0].bands = [newBand('k1', 'a', '#000000'), newBand('k2', 'b', '#000000')];
    const g = graphFromTemplate(makeTemplate(g0, 'x', NONE), sheet, { curves: [{ x, y: p }, null], extra: [], maps: [] }, next);
    expect(g.layers[0].series).toHaveLength(1);
    expect(g.layers[0].bands).toHaveLength(1);
    expect(g.layers[0].bands![0].a).toBe(g.layers[0].series[0].id);
  });

  it('dá às colunas a mais o estilo da última curva, com outra cor e o deslocamento seguindo', () => {
    const { sheet, ids: [x, a, b, c, d], next } = sheetWith(['x', 'a', 'b', 'c', 'd']);
    const g0 = newGraph('l');
    g0.layers[0].legend.show = false;
    g0.layers[0].series = [curve('a', 'y1', 0, { yOffset: 0 }), curve('b', 'y2', 1, { yOffset: 2, lineStyle: 'dash' })];
    const pick = (y: string): CurvePick => ({ x, y });
    const g = graphFromTemplate(makeTemplate(g0, 'x', NONE), sheet, { curves: [pick(a), pick(b)], extra: [pick(c), pick(d)], maps: [] }, next);
    const s = g.layers[0].series;
    expect(s.map((q) => q.yOffset)).toEqual([0, 2, 4, 6]);
    expect(s[2].lineStyle).toBe('dash');
    expect(new Set(s.map((q) => q.color)).size).toBe(4);
    expect(PALETTE).toContain(s[3].color);
    expect(g.layers[0].legend.show).toBe(true);
  });

  it('pede as três colunas de um mapa', () => {
    const { sheet, ids: [x, y, z], next } = sheetWith(['px', 'py', 'pz']);
    const g0 = newGraph('l');
    setLayerMap(g0.layers[0], { ...newColorMap({ sheet: 's', x: 'a', y: 'b', z: 'c' }), palette: 'viridis' });
    const t = makeTemplate(g0, 'mapa', NONE);
    expect(templateMaps(t)).toEqual(['Mapa']);
    const g = graphFromTemplate(t, sheet, { curves: [], extra: [], maps: [{ x, y, z }] }, next);
    expect(g.layers[0].map).toMatchObject({ palette: 'viridis', ref: { sheet: sheet.id, x, y, z }, bar: { title: 'pz' } });
    expect(() => graphFromTemplate(t, sheet, { curves: [], extra: [], maps: [] }, next)).toThrow(/mapa/);
  });

  it('monta uma trajetória 3D com o tempo escolhido', () => {
    const { sheet, ids: [t0, x, y, z], next } = sheetWith(['t', 'x', 'y', 'z']);
    const g0 = newGraph('l');
    setLayer3d(g0.layers[0]);
    g0.layers[0].series = [curve('a', 'y1', 0, { ref: { sheet: 's', x: 'x', y: 'y', z: 'z' }, trajectory: { t: 'c9', ends: true, arrows: 2, color: { palette: 'viridis', min: 0, max: 1, bar: true, title: 'tempo velho' } } })];
    const t = makeTemplate(g0, '3d', NONE);
    expect(templateSlots(t)).toEqual([{ label: 'Curva 1', kind: 'trajectory3d' }]);
    const g = graphFromTemplate(t, sheet, { curves: [{ x, y, z, t: t0 }], extra: [], maps: [] }, next);
    expect(g.layers[0].series[0].trajectory).toMatchObject({ t: t0, arrows: 2, color: { title: 't', min: null } });
    expect(g.layers[0].view3d!.zAxis.title).toBe('z');
  });
});

describe('aplicar um modelo a um gráfico', () => {
  function plain(): Graph {
    const g = newGraph('m1');
    g.layers[0].series = [curve('p', 'q1', 3), curve('q', 'q2', 4), { ...defaultSeries('f', 'Ajuste', 'line', 1), data: { x: [1], y: [1] } }];
    g.layers[0].yAxis.title = 'Meu Y';
    g.layers[0].yAxis.min = -1;
    return g;
  }

  it('muda a aparência sem mexer nos dados, nos títulos nem nos limites', () => {
    const g = plain();
    const before = structuredClone(g);
    applyTemplate(g, makeTemplate(twoPanels(), 'dois', NONE), ALL);
    const l = g.layers[0];
    expect(g.fontFamily).toBe('Georgia');
    expect(l.yAxis).toMatchObject({ title: 'Meu Y', min: -1 });
    expect(l.series.map((s) => s.id)).toEqual(['p', 'q', 'f']);
    expect(l.series[0]).toMatchObject({ color: '#e41a1c', name: 'nome q1', ref: before.layers[0].series[0].ref });
    // a segunda passa das curvas do modelo: copia o estilo e fica com a própria cor
    expect(l.series[1].color).toBe(before.layers[0].series[1].color);
    expect(l.series[2]).toEqual(before.layers[0].series[2]);
    expect(g.layers).toHaveLength(1);
    expect(g.texts).toBeUndefined();
  });

  it('aplica só as partes escolhidas', () => {
    const g = plain();
    const before = structuredClone(g);
    applyTemplate(g, makeTemplate(twoPanels(), 'dois', NONE), { page: false, axes: false, series: true, legend: false });
    expect(g.fontFamily).toBe(before.fontFamily);
    expect(g.layers[0].xAxis).toEqual(before.layers[0].xAxis);
    expect(g.layers[0].series[0].color).toBe('#e41a1c');
  });

  it('leva os limites guardados e cria o eixo Y direito para a curva que o usa', () => {
    const src = newGraph('l');
    src.layers[0].y2 = newAxis('Direita');
    src.layers[0].yAxis.max = 9;
    src.layers[0].series = [curve('a', 'y1', 0), curve('b', 'y2', 1, { onY2: true })];
    const g = plain();
    applyTemplate(g, makeTemplate(src, 'duplo', { titles: false, limits: true, texts: false }), ALL);
    expect(g.layers[0].yAxis.max).toBe(9);
    expect(g.layers[0].series[1].onY2).toBe(true);
    expect(g.layers[0].y2).toMatchObject({ title: 'nome q2' });
  });

  it('descarta o limite que não cabe numa escala logarítmica', () => {
    const src = newGraph('l');
    src.layers[0].yAxis.scale = 'log';
    const g = plain();
    applyTemplate(g, makeTemplate(src, 'log', NONE), ALL);
    expect(g.layers[0].yAxis).toMatchObject({ scale: 'log', min: null });
  });

  it('o modelo padrão dá página, fontes e ticks, sem escala nem títulos', () => {
    const src = twoPanels();
    src.width = 325;
    src.layers[0].xAxis.ticks = 'both';
    src.layers[0].xAxis.scale = 'log';
    src.layers[0].xAxis.tickFont = { size: 11 };
    const g = plain();
    applyDefaults(g, makeTemplate(src, 'padrão', { titles: true, limits: true, texts: true }));
    expect(g.width).toBe(325);
    expect(g.titleFace).toEqual({ bold: true });
    expect(g.layers[0].xAxis).toMatchObject({ ticks: 'both', scale: 'linear', title: '', tickFont: { size: 11 } });
    expect(g.layers[0].series[0].color).toBe(PALETTE[3]);
    expect(g.panelLabels).toBeUndefined();
    expect(g.texts).toBeUndefined();
  });
});

describe('biblioteca e arquivos', () => {
  const t = makeTemplate(twoPanels(), 'Dois painéis', NONE);

  it('vai e volta pelo arquivo', () => {
    expect(parseTemplate(serializeTemplate(t))).toEqual(JSON.parse(JSON.stringify(t)));
    const lib = { ...putTemplate(emptyLibrary(), t), default: t.name };
    expect(parseLibrary(serializeLibrary(lib)).default).toBe(t.name);
  });

  it('recusa arquivo de outra coisa, de versão nova ou estragado', () => {
    expect(() => parseTemplate('xx')).toThrow(/JSON/);
    expect(() => parseTemplate('{"format":"fourier-project","version":1}')).toThrow(/não é um modelo/);
    expect(() => parseTemplate('{"format":"fourier-graph-template","version":9}')).toThrow(/mais nova/);
    expect(() => parseTemplate('{"format":"fourier-graph-template","version":1,"name":"a","graph":{},"slots":[]}')).toThrow(/estragado/);
    expect(() => parseTemplate(serializeTemplate({ ...t, slots: [['nada']] }))).toThrow(/estragado/);
  });

  it('troca pelo mesmo nome, renomeia levando o padrão e apaga', () => {
    let lib = putTemplate(putTemplate(emptyLibrary(), { ...t, name: 'b' }), { ...t, name: 'a' });
    lib = putTemplate(lib, { ...t, name: 'b' });
    expect(lib.templates.map((q) => q.name)).toEqual(['a', 'b']);
    expect(uniqueTemplateName(lib, 'a')).toBe('a 2');
    lib = renameTemplate({ ...lib, default: 'a' }, 'a', 'c');
    expect(lib.default).toBe('c');
    expect(() => renameTemplate(lib, 'c', 'b')).toThrow(/já há/);
    expect(removeTemplate(lib, 'c')).toMatchObject({ default: null, templates: [{ name: 'b' }] });
  });
});
