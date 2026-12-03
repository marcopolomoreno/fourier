import { inflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { buildGrid, colorIndex, colorRange, colorTable, gridExtent, paletteColor, sampleIndices, valueAt } from '../../src/core/colormap';
import { parseProject, serialize } from '../../src/core/fpj';
import { graphSource, newProject, newSheet, type GraphItem } from '../../src/core/project';
import { newAxis, newColorMap, newGraph, setLayerMap, type Graph } from '../../src/plot/model';
import type { IndexedImage } from '../../src/plot/painter';
import { PdfPainter } from '../../src/plot/pdf';
import { base64, encodePng } from '../../src/plot/png';
import { axisRange, renderGraph, type MapData, type Resolver } from '../../src/plot/render';
import { ticksFor } from '../../src/plot/scale';
import { SvgPainter } from '../../src/plot/svg';

/** z = x + 10·y numa grade 3 × 2, em três colunas. */
const data: MapData = { x: [0, 1, 3, 0, 1, 3], y: [0, 0, 0, 2, 2, 2], z: [0, 1, 3, 20, 21, 23] };

describe('grade', () => {
  test('monta em qualquer ordem de linhas, com espaçamento irregular', () => {
    const order = [4, 0, 5, 2, 1, 3];
    const pick = (a: ArrayLike<number>) => order.map((k) => a[k]);
    const g = buildGrid(pick(data.x), pick(data.y), pick(data.z));
    expect([...g.x]).toEqual([0, 1, 3]);
    expect([...g.y]).toEqual([0, 2]);
    expect([...g.z]).toEqual([0, 1, 3, 20, 21, 23]);
  });

  test('arredondamento nas coordenadas não cria valores novos; buraco fica vazio', () => {
    const g = buildGrid([0.3, 0.1 + 0.2, 1, 1, NaN], [0, 1, 0, 1, 5], [1, 2, 3, NaN, 9]);
    expect(g.x.length).toBe(2);
    expect(g.y.length).toBe(2);
    expect([...g.z]).toEqual([1, 3, 2, NaN]);
  });

  test('pontos que não formam grade dão erro explicado', () => {
    const t = Array.from({ length: 50 }, (_, i) => i);
    expect(() => buildGrid(t, t.map((v) => v * v), t)).toThrow(/não formam uma grade/);
    expect(() => buildGrid([1, 2, 3], [0, 0, 0], [1, 2, 3])).toThrow(/dois valores/);
    expect(() => buildGrid([NaN], [NaN], [1])).toThrow(/numéricos/);
  });
});

describe('cores', () => {
  test('faixa automática, fixada e logarítmica', () => {
    expect(colorRange([3, -1, NaN, 5], null, null, false)).toEqual([-1, 5]);
    expect(colorRange([3, -1, 5], 0, null, false)).toEqual([0, 5]);
    expect(colorRange([0, -2, 1e-3, 10], null, null, true)).toEqual([1e-3, 10]);
    expect(colorRange([1e-30, 1], null, null, true)).toEqual([1e-8, 1]); // no máximo oito décadas
    expect(colorRange([1e-30, 1], 1e-12, null, true)).toEqual([1e-12, 1]);
    expect(colorRange([2, 2], null, null, false)[1]).toBeGreaterThan(2);
  });

  test('índice da cor: pontas, faixas, log e vazio', () => {
    expect(colorIndex(0, 0, 10, false, 5)).toBe(0);
    expect(colorIndex(10, 0, 10, false, 5)).toBe(4);
    expect(colorIndex(-7, 0, 10, false, 5)).toBe(0);
    expect(colorIndex(4.1, 0, 10, false, 5)).toBe(2);
    expect(colorIndex(1e-18, 1e-21, 1e-15, true, 6)).toBe(3); // uma faixa por década
    expect(colorIndex(-1, 1, 10, true, 4)).toBe(0);
    expect(colorIndex(NaN, 0, 1, false, 4)).toBe(-1);
  });

  test('paletas: do branco ao quase preto, inversão, número de cores', () => {
    expect(paletteColor('fire', 0)).toEqual([255, 255, 255]);
    expect(paletteColor('fire', 1)).toEqual([20, 0, 0]);
    expect(paletteColor('gray', 0, true)).toEqual([0, 0, 0]);
    expect(colorTable('viridis', 0).length).toBe(255);
    expect(colorTable('viridis', 8).length).toBe(8);
  });
});

describe('amostragem', () => {
  const g = buildGrid(data.x, data.y, data.z);

  test('interpolada é exata num plano; fora dos pontos não há valor', () => {
    expect(valueAt(g, 2, 1, true)).toBeCloseTo(12);
    expect(valueAt(g, 3, 2, true)).toBeCloseTo(23);
    expect(valueAt(g, 3.01, 1, true)).toBeNaN();
    expect(gridExtent(g.x, true)).toEqual([0, 3]);
  });

  test('por células: o ponto mais próximo, até meio passo além das pontas', () => {
    expect(valueAt(g, 1.9, 0.9, false)).toBe(1);
    expect(valueAt(g, 2.1, 1.1, false)).toBe(23);
    expect(gridExtent(g.x, false)).toEqual([-0.5, 4]);
    expect(valueAt(g, -0.5, -1, false)).toBe(0);
    expect(valueAt(g, 4.01, 0, false)).toBeNaN();
  });

  test('imagem de índices: linhas de cima para baixo; fora do mapa é o índice extra', () => {
    const px = sampleIndices(g, [0, 3, 9], [2, 0], { lo: 0, hi: 23, log: false, n: 10, smooth: true });
    expect([...px]).toEqual([8, 9, 10, 0, 1, 10]);
  });
});

const img: IndexedImage = { width: 3, height: 2, pixels: Uint8Array.from([0, 1, 2, 2, 1, 0]), palette: [[255, 0, 0], [0, 255, 0], [0, 0, 255]] };

/** Pedaços de um PNG: tipo → dados. */
function chunks(b: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const v = new DataView(b.buffer);
  for (let at = 8; at < b.length;) {
    const n = v.getUint32(at);
    out.set(String.fromCharCode(...b.subarray(at + 4, at + 8)), b.subarray(at + 8, at + 8 + n));
    at += 12 + n;
  }
  return out;
}

function mapGraph(): { g: Graph; resolve: Resolver } {
  const g = newGraph('l1');
  setLayerMap(g.layers[0], newColorMap({ sheet: 's', x: 'x', y: 'y', z: 'z' }));
  g.layers[0].map!.bar.title = 'Sinal';
  const resolve: Resolver = () => null;
  resolve.map = () => data;
  return { g, resolve };
}

describe('desenho e exportação', () => {
  test('PNG indexado: o zlib descomprime nas linhas originais', () => {
    const c = chunks(encodePng(img));
    expect([...c.get('PLTE')!]).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255]);
    expect([...inflateSync(c.get('IDAT')!)]).toEqual([0, 0, 1, 2, 0, 2, 1, 0]);
    // imagem maior que um bloco do zlib (64 KiB)
    const big = { ...img, width: 400, height: 300, pixels: new Uint8Array(120000).fill(1) };
    expect(inflateSync(chunks(encodePng(big)).get('IDAT')!).length).toBe(300 * 401);
    expect(Buffer.from(base64(big.pixels), 'base64').length).toBe(120000);
  });

  test('os eixos vão de ponta a ponta do mapa e o desenho devolve valor e barra', () => {
    const { g, resolve } = mapGraph();
    expect(axisRange(g.layers[0], resolve, 'x')).toEqual([0, 3]);
    expect(axisRange(g.layers[0], resolve, 'y')).toEqual([0, 2]);
    const p = new SvgPainter(g.width, g.height);
    const [geo] = renderGraph(g, p, resolve);
    expect(geo.zAt!(...geo.toPx(2, 1))).toBeCloseTo(12);
    expect(geo.barRect!.x).toBeGreaterThan(geo.box.x + geo.box.w);
    expect(geo.barRect!.x + geo.barRect!.w).toBeLessThanOrEqual(g.width);
    const svg = p.toString();
    expect(svg).toContain('xlink:href="data:image/png;base64,');
    expect(svg).toContain('>Sinal</text>');
  });

  test('PDF: imagem indexada como objeto, com o xref certo', async () => {
    const { g, resolve } = mapGraph();
    const p = new PdfPainter(g.width, g.height);
    renderGraph(g, p, resolve);
    const s = Array.from(await p.toBytes(false), (c) => String.fromCharCode(c)).join('');
    expect(s).toContain('/XObject << /Im1 ');
    expect(s).toContain('/ColorSpace [/Indexed /DeviceRGB 255 <ffffff');
    expect(p.content()).toContain('/Im1 Do');
    const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
    const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((off, i) => expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const ref = Number(/\/Im1 (\d+) 0 R/.exec(s)![1]);
    expect(s.slice(offsets[ref - 1], offsets[ref - 1] + 80)).toContain('/Subtype /Image');
  });

  test('dados que não formam grade: o gráfico é desenhado sem imagem', () => {
    const { g, resolve } = mapGraph();
    resolve.map = () => ({ x: [1, 2, 3], y: [1, 2, 3], z: [1, 2, 3] });
    const p = new SvgPainter(g.width, g.height);
    renderGraph(g, p, resolve);
    expect(p.toString()).not.toContain('<image');
  });

  test('o mapa vai e volta no .fpj, e o gráfico fica sob a planilha dele', () => {
    const project = newProject();
    const sheet = newSheet(project, 'Dados', 3);
    project.items.push(sheet);
    const { g } = mapGraph();
    g.layers[0].map!.ref.sheet = sheet.id;
    const item: GraphItem = { kind: 'graph', id: 'g9', name: 'Mapa', graph: g };
    project.items.push(item);
    const back = parseProject(serialize(project)).items[1] as GraphItem;
    expect(back.graph.layers[0].map).toEqual(g.layers[0].map);
    expect(graphSource(project, item)).toBe(sheet.id);
  });
});

describe('números muito pequenos', () => {
  test('o eixo de um sinal da ordem de 10^-23 tem todos os ticks', () => {
    const t = ticksFor(newAxis(), 0, 9e-23, 400);
    expect(t.major.length).toBeGreaterThanOrEqual(4);
    expect(t.major[0]).toBe(0);
    expect(t.major[1]).toBeGreaterThan(0);
  });
});
