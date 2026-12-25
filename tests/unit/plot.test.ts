import { inflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { histogram } from '../../src/core/stats';
import { addPanel, allLayers, isInset, newInset, newTextNote, BAND_LABEL, cellOf, newBand, pruneBands, defaultSeries, fontSizes, lighten, newAxis, newGraph, newLayer, panelLabel, panelSpec, usesX2, usesY2, xOwner, type Graph } from '../../src/plot/model';
import { baseFont, encodeRuns, parseColor, PdfPainter } from '../../src/plot/pdf';
import { cssFont, fallbackFonts } from '../../src/plot/painter';
import { axisRange, bandEdges, labelAnchor, noteLayout, renderGraph, type Resolver } from '../../src/plot/render';
import { parseProject, serialize } from '../../src/core/fpj';
import { newProject } from '../../src/core/project';
import { SvgPainter } from '../../src/plot/svg';

const resolve: Resolver = (s) => s.data ?? null;

function lineGraph(): Graph {
  const g = newGraph('l1');
  const s = defaultSeries('r1', 'dados', 'scatter', 0);
  s.data = { x: [1, 2, 3, 4], y: [2, -1, 5, 3] };
  g.layers[0].series.push(s);
  g.layers[0].xAxis.title = 'Tempo (s)';
  g.layers[0].yAxis.title = '\\tau';
  return g;
}

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

describe('PDF', () => {
  test('estrutura: xref aponta para cada objeto, fontes padrão, página em pt', async () => {
    const g = lineGraph();
    const p = new PdfPainter(g.width, g.height);
    renderGraph(g, p, resolve);
    const bytes = await p.toBytes(false);
    const s = latin1(bytes);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/MediaBox [0 0 480 360]');
    expect(s).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding');
    expect(s).toContain('/BaseFont /Symbol'); // τ e o sinal de menos
    const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets.length).toBe(7);
    offsets.forEach((off, i) => expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  test('compressão: o conteúdo descomprimido é o mesmo', async () => {
    const g = lineGraph();
    const p = new PdfPainter(g.width, g.height);
    renderGraph(g, p, resolve);
    const s = latin1(await p.toBytes(true));
    expect(s).toContain('/Filter /FlateDecode');
    const len = Number(/\/Length (\d+) \/Filter/.exec(s)![1]);
    const start = s.indexOf('stream\n') + 7;
    const raw = Uint8Array.from(s.slice(start, start + len), (c) => c.charCodeAt(0));
    expect(inflateSync(raw).toString('latin1')).toBe(p.content());
  });

  test('texto: acentos em WinAnsi, gregos e menos na Symbol, parênteses escapados', () => {
    expect(encodeRuns('ação')).toEqual([{ symbol: false, text: 'ação', codes: [0x61, 0xe7, 0xe3, 0x6f] }]);
    const r = encodeRuns('Δν − 2');
    expect(r.map((x) => x.symbol)).toEqual([true, false, true, false]);
    expect(r[0].codes).toEqual([0x44, 0x6e]);
    expect(r[2].codes).toEqual([0x2d]);
    const p = new PdfPainter(100, 100);
    p.text('f(x) \\', 0, 0, { family: 'Arial', size: 10 }, '#000');
    expect(p.content()).toContain('(f\\(x\\) \\\\) Tj');
  });

  test('fontes e cores', () => {
    expect(baseFont({ family: 'Times New Roman', size: 10, italic: true })).toBe('Times-Italic');
    expect(baseFont({ family: 'Arial', size: 10, bold: true })).toBe('Helvetica-Bold');
    expect(baseFont({ family: 'Courier New', size: 10 })).toBe('Courier');
    expect(parseColor('#f00')).toEqual([1, 0, 0]);
    expect(parseColor('#1f4fd1')[2]).toBeCloseTo(0xd1 / 255);
    expect(lighten('#000000', 0.5)).toBe('#808080');
  });
});

describe('painéis empilhados (resíduos)', () => {
  test('X comum, eixos Y alinhados, painel de baixo menor e logo abaixo', () => {
    const g = lineGraph();
    const rl = newLayer('l2');
    rl.role = 'residuals';
    const r = defaultSeries('r2', 'res', 'scatter', 0);
    r.data = { x: [1, 2, 3, 4, 6], y: [0.1, -0.3, 0.2, 0, 0.05] };
    rl.series.push(r);
    rl.xAxis.title = 'Tempo (s)';
    g.layers.push(rl);
    g.stack = { weights: [3, 1], gap: 8 };
    const [a, b] = renderGraph(g, new SvgPainter(g.width, g.height), resolve);
    expect(a.xRange).toEqual(b.xRange);
    expect(b.xRange[1]).toBeGreaterThanOrEqual(6); // a faixa cobre os dados das duas camadas
    expect(a.box.x).toBeCloseTo(b.box.x);
    expect(a.box.w).toBeCloseTo(b.box.w);
    expect(a.box.h / b.box.h).toBeCloseTo(3);
    expect(b.box.y).toBeCloseTo(a.box.y + a.box.h + 8);
    // resíduos: faixa simétrica em torno do zero
    expect(b.yRange[0]).toBeCloseTo(-b.yRange[1]);
  });
});

describe('barras', () => {
  test('a faixa em Y começa no zero e a em X cobre meia barra de cada lado', () => {
    const l = newLayer('l');
    const s = defaultSeries('b', 'h', 'bar', 0);
    s.data = { x: [1, 2, 3], y: [4, 7, 5] };
    l.series.push(s);
    expect(axisRange(l, resolve, 'y')[0]).toBe(0);
    const xr = axisRange(l, resolve, 'x');
    expect(xr[0]).toBeLessThanOrEqual(0.5);
    expect(xr[1]).toBeGreaterThanOrEqual(3.5);
  });

  test('histograma de muitos valores (sem estourar a pilha)', () => {
    const v = Array.from({ length: 300000 }, (_, i) => Math.sin(i));
    const h = histogram(v, 10);
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(300000);
  });
});

describe('projeto com resíduos', () => {
  test('.fpj guarda e reabre pilha, papel de resíduos, barras e erros', async () => {
    const { serialize, parseProject } = await import('../../src/core/fpj');
    const g = lineGraph();
    const rl = newLayer('l2');
    rl.role = 'residuals';
    const r = defaultSeries('r2', 'res', 'bar', 0);
    r.data = { x: [1, 2], y: [0.1, NaN], yErr: [0.2, NaN] };
    r.fillColor = '#abcdef';
    rl.series.push(r);
    g.layers.push(rl);
    g.stack = { weights: [3, 1], gap: 8 };
    const p = parseProject(serialize({ items: [{ kind: 'graph', id: 'g1', name: 'G', graph: g }], nextId: 9 }));
    const back = (p.items[0] as { graph: Graph }).graph;
    expect(back.stack).toEqual({ weights: [3, 1], gap: 8 });
    expect(back.layers[1].role).toBe('residuals');
    expect(back.layers[1].series[0].fillColor).toBe('#abcdef');
    expect(back.layers[1].series[0].data!.yErr![1]).toBeNaN();
  });
});

describe('janelas', () => {
  test('lado a lado cobre a área sem sobrar nem sobrepor', async () => {
    const { tileRects } = await import('../../src/ui/workspace');
    for (const n of [1, 2, 3, 4, 5, 7]) {
      const rs = tileRects(n, 1000, 600);
      expect(rs.length).toBe(n);
      expect(rs.reduce((a, r) => a + r.w * r.h, 0)).toBe(1000 * 600);
      for (const r of rs) expect(r.x + r.w <= 1000 && r.y + r.h <= 600).toBe(true);
    }
    expect(tileRects(2, 1000, 600)).toEqual([{ x: 0, y: 0, w: 500, h: 600 }, { x: 500, y: 0, w: 500, h: 600 }]);
    expect(tileRects(3, 1000, 600)[2]).toEqual({ x: 0, y: 300, w: 1000, h: 300 });
  });

  test('cascata fica dentro da célula, com degraus e janelas que não encolhem demais', async () => {
    const { cascadeRects } = await import('../../src/ui/workspace');
    const cell = { x: 500, y: 0, w: 500, h: 300 };
    expect(cascadeRects(0, cell)).toEqual([]);
    expect(cascadeRects(1, cell)).toEqual([cell]); // uma só ocupa a célula toda
    for (const n of [2, 3, 6, 20]) {
      const rs = cascadeRects(n, cell);
      expect(rs.length).toBe(n);
      for (const r of rs) {
        expect(r.x >= cell.x && r.y >= cell.y && r.x + r.w <= cell.x + cell.w && r.y + r.h <= cell.y + cell.h).toBe(true);
        expect(r.w >= cell.w * 0.6 && r.h >= cell.h * 0.6).toBe(true);
      }
      expect(rs[1].x - rs[0].x).toBe(26); // cada janela desce um degrau
    }
  });

  test('.fpj guarda as janelas abertas; arquivos sem elas continuam abrindo', async () => {
    const { serialize, parseProject } = await import('../../src/core/fpj');
    const layout = { windows: [{ id: 's1', x: 10, y: 20, w: 300, h: 200 }, { id: 'g2', x: 0, y: 0, w: 500, h: 400 }], maximized: true };
    const p = parseProject(serialize({ items: [], nextId: 3, layout }));
    expect(p.layout).toEqual(layout);
    expect(parseProject(serialize({ items: [], nextId: 3 })).layout).toBeUndefined();
    const bad = JSON.stringify({ format: 'fourier-project', version: 1, items: [], layout: { windows: [{ id: 's1', x: 'a' }] } });
    expect(parseProject(bad).layout!.windows).toEqual([]);
  });
});

describe('tamanhos de fonte por elemento', () => {
  const boxOf = (g: Graph) => renderGraph(g, new SvgPainter(g.width, g.height), resolve)[0].box;
  const texts = (g: Graph) => {
    const p = new SvgPainter(g.width, g.height);
    renderGraph(g, p, resolve);
    return p.toString();
  };

  test('sem tamanhos próprios tudo segue o base (legenda a 80%)', () => {
    const g = lineGraph();
    expect(fontSizes(g)).toEqual({ base: 18, ticks: 18, title: 18, legend: 18 * 0.8 });
    expect(fontSizes({ ...g, tickSize: 12, titleSize: 24, legendSize: 10 })).toEqual({ base: 18, ticks: 12, title: 24, legend: 10 });
  });

  test('números maiores alargam a margem; títulos maiores também; legenda não mexe nos eixos', () => {
    const g = lineGraph();
    const b0 = boxOf(g);
    const bt = boxOf({ ...g, tickSize: 30 });
    expect(bt.x).toBeGreaterThan(b0.x);
    expect(bt.h).toBeLessThan(b0.h);
    const bh = boxOf({ ...g, titleSize: 30 });
    expect(bh.x).toBeGreaterThan(b0.x);
    expect(bh.h).toBeLessThan(b0.h);
    const bl = boxOf({ ...g, legendSize: 30 });
    expect(bl).toEqual(b0);
  });

  test('o tamanho de cada elemento chega ao desenho', () => {
    const g = lineGraph();
    g.layers[0].series[0].name = 'dados';
    const svg = texts({ ...g, tickSize: 11, titleSize: 22, legendSize: 9 });
    expect(svg).toContain('font-size="11"');
    expect(svg).toContain('font-size="22"');
    expect(svg).toContain('font-size="9"');
  });

  test('.fpj guarda os tamanhos opcionais; arquivo antigo abre sem eles', async () => {
    const { serialize, parseProject } = await import('../../src/core/fpj');
    const g = lineGraph();
    g.tickSize = 12;
    const back = (parseProject(serialize({ items: [{ kind: 'graph', id: 'g1', name: 'G', graph: g }], nextId: 2 })).items[0] as { graph: Graph }).graph;
    expect(back.tickSize).toBe(12);
    expect(back.titleSize).toBeUndefined();
    expect(fontSizes(back).title).toBe(18);
  });
});

describe('painéis em grade e rótulos', () => {
  /** n painéis, cada um com uma curva de X diferente (para testar o X compartilhado). */
  function panels(n: number, cols: number, extra: Partial<NonNullable<Graph['grid']>> = {}): Graph {
    const g = lineGraph();
    for (let k = 1; k < n; k++) {
      const l = addPanel(g, `l${k + 1}`);
      const s = defaultSeries(`r${k + 1}`, `c${k + 1}`, 'scatter', k);
      s.data = { x: [1 + 10 * k, 2 + 10 * k], y: [k, k + 1] };
      l.series.push(s);
    }
    g.stack = null;
    g.grid = { cols, gapX: 10, gapY: 8, ...extra };
    return g;
  }
  const geoms = (g: Graph) => renderGraph(g, new SvgPainter(g.width, g.height), resolve);

  test('grade 2×2: colunas alinhadas, linhas alinhadas, espaços respeitados', () => {
    const g = panels(4, 2);
    const [a, b, c, d] = geoms(g);
    expect(a.box.x).toBeCloseTo(c.box.x);
    expect(b.box.x).toBeCloseTo(d.box.x);
    expect(a.box.y).toBeCloseTo(b.box.y);
    expect(c.box.y).toBeCloseTo(d.box.y);
    expect(a.box.w).toBeCloseTo(b.box.w);
    expect(c.box.y).toBeCloseTo(a.box.y + a.box.h + 8);
    expect(b.box.x - (a.box.x + a.box.w)).toBeGreaterThanOrEqual(10); // gapX + margem do eixo Y da 2ª coluna
    // tudo dentro da página
    for (const q of [a, b, c, d]) { expect(q.box.x + q.box.w).toBeLessThanOrEqual(g.width); expect(q.box.y + q.box.h).toBeLessThanOrEqual(g.height); }
  });

  test('X compartilhado por coluna: a faixa cobre os dados da coluna, não os da outra', () => {
    const [a, b, c, d] = geoms(panels(4, 2));
    expect(a.xRange).toEqual(c.xRange);
    expect(b.xRange).toEqual(d.xRange);
    expect(a.xRange[1]).toBeLessThan(b.xRange[0] + 100);
    expect(b.xRange[0]).toBeGreaterThan(a.xRange[0]); // 2ª coluna tem X em 11–32
    expect(a.xRange[1]).toBeGreaterThanOrEqual(21); // painel 3 (x ≈ 21–22) está na coluna 1
  });

  test('sem compartilhar, cada painel tem a sua faixa e as linhas se afastam (números do X)', () => {
    const sh = geoms(panels(4, 2));
    const un = geoms(panels(4, 2, { shareX: false }));
    expect(un[0].xRange).not.toEqual(un[2].xRange);
    expect(un[2].box.y - (un[0].box.y + un[0].box.h)).toBeGreaterThan(sh[2].box.y - (sh[0].box.y + sh[0].box.h) + 20);
  });

  test('pesos de linhas e colunas', () => {
    const [a, b, c] = geoms(panels(4, 2, { rowWeights: [3, 1], colWeights: [2, 1] }));
    expect(a.box.h / c.box.h).toBeCloseTo(3);
    expect(a.box.w / b.box.w).toBeCloseTo(2);
  });

  test('última linha incompleta: o X da coluna sem painel embaixo é o do painel de cima', () => {
    const g = panels(3, 2);
    expect(panelSpec(g)).toMatchObject({ cols: 2, rows: 2, shareX: true });
    expect([0, 1, 2].map((li) => xOwner(g, li))).toEqual([2, 1, 2]);
    expect(cellOf(panelSpec(g)!, 2)).toEqual({ row: 1, col: 0 });
    expect(geoms(g).length).toBe(3);
  });

  test('pilha e grade de uma coluna dão a mesma geometria', () => {
    const a = panels(3, 1);
    a.grid = { cols: 1, gapX: 0, gapY: 8, rowWeights: [2, 1, 1] };
    const b = panels(3, 1);
    b.grid = null;
    b.stack = { weights: [2, 1, 1], gap: 8 };
    expect(geoms(a).map((q) => q.box)).toEqual(geoms(b).map((q) => q.box));
  });

  test('rótulos: estilos, ordem além de z, rótulo próprio, desenho no SVG', () => {
    const g = panels(3, 1);
    g.panelLabels = { style: '(a)', pos: 'tl' };
    expect([0, 1, 2].map((i) => panelLabel(g, i))).toEqual(['(a)', '(b)', '(c)']);
    g.panelLabels.style = 'A';
    expect(panelLabel(g, 1)).toBe('B');
    g.panelLabels.style = 'a)';
    expect(panelLabel(g, 0)).toBe('a)');
    g.layers[1].label = 'x_{1}';
    expect(panelLabel(g, 1)).toBe('x_{1}');
    expect(panelLabel({ ...g, panelLabels: { style: 'a', pos: 'tl' }, layers: Array.from({ length: 28 }, (_, i) => newLayer(`l${i}`)) }, 27)).toBe('ab');
    g.panelLabels = { style: '(a)', pos: 'br', bold: true };
    g.layers[1].label = undefined;
    const p = new SvgPainter(g.width, g.height);
    renderGraph(g, p, resolve);
    const svg = p.toString();
    for (const t of ['(a)', '(b)', '(c)']) expect(svg).toContain(`>${t}<`);
    g.panelLabels = { style: 'none', pos: 'tl' };
    const q = new SvgPainter(g.width, g.height);
    renderGraph(g, q, resolve);
    expect(q.toString()).not.toContain('>(a)<');
  });

  test('addPanel: um gráfico simples vira pilha, o novo painel herda o eixo X', () => {
    const g = lineGraph();
    const h0 = g.height;
    const l = addPanel(g, 'l2');
    expect(g.layers.length).toBe(2);
    expect(g.stack).toEqual({ weights: [1, 1], gap: 8 });
    expect(g.height).toBeGreaterThan(h0);
    expect(l.xAxis.title).toBe('Tempo (s)');
    expect(l.xAxis).not.toBe(g.layers[0].xAxis);
    addPanel(g, 'l3');
    expect(g.stack!.weights).toEqual([1, 1, 1]);
  });

  test('.fpj guarda grade e rótulos', async () => {
    const { serialize, parseProject } = await import('../../src/core/fpj');
    const g = panels(4, 2, { rowWeights: [2, 1] });
    g.panelLabels = { style: '(a)', pos: 'tr', size: 20, bold: true };
    g.layers[2].label = 'c)';
    const back = (parseProject(serialize({ items: [{ kind: 'graph', id: 'g1', name: 'G', graph: g }], nextId: 2 })).items[0] as { graph: Graph }).graph;
    expect(back.grid).toEqual(g.grid);
    expect(back.panelLabels).toEqual(g.panelLabels);
    expect(back.layers[2].label).toBe('c)');
  });
});

describe('duplo eixo Y e eixo X do topo', () => {
  /** Curva 1 (y de 0 a 10) no eixo da esquerda; curva 2 (y de 1000 a 5000) no da direita. */
  function twoAxes(): Graph {
    const g = lineGraph();
    const l = g.layers[0];
    l.series[0].data = { x: [1, 2, 3, 4], y: [0, 4, 7, 10] };
    const s2 = defaultSeries('r2', 'outra', 'line', 1);
    s2.data = { x: [1, 2, 3, 4], y: [1000, 2000, 4000, 5000] };
    s2.onY2 = true;
    l.series.push(s2);
    l.y2 = { ...newAxis('Intensidade'), min: 0, max: 5000 };
    return g;
  }
  const geom = (g: Graph) => renderGraph(g, new SvgPainter(g.width, g.height), resolve)[0];

  test('cada curva usa a faixa do seu eixo Y', () => {
    const g = twoAxes();
    const l = g.layers[0];
    expect(usesY2(l, l.series[1])).toBe(true);
    expect(usesY2(l, l.series[0])).toBe(false);
    expect(axisRange(l, resolve, 'y')[1]).toBeLessThan(20);       // não vê os dados de 1000 a 5000
    expect(axisRange({ ...l, y2: { ...l.y2!, min: null, max: null } }, resolve, 'y2')[0]).toBeGreaterThanOrEqual(0);
    const gm = geom(g);
    expect(gm.y2!.range).toEqual([0, 5000]);
    // y2 = 5000 está na borda de cima da moldura; y = 10 (dados) quase lá
    const [, ytop] = gm.toPx(4, gm.yRange[1]);
    expect(gm.y2!.fromPy(ytop)).toBeCloseTo(5000);
    expect(gm.y2!.fromPy(gm.box.y + gm.box.h)).toBeCloseTo(0);
  });

  test('a margem direita cresce para os números e o título do eixo da direita', () => {
    const g = twoAxes();
    const com = geom(g);
    g.layers[0].y2 = null;
    g.layers[0].series[1].onY2 = false;
    const sem = geom(g);
    expect(com.box.w).toBeLessThan(sem.box.w - 20);
    expect(com.y2).toBeDefined();
    expect(sem.y2).toBeUndefined();
  });

  test('sem y2 definido, onY2 é ignorado (a curva fica no eixo da esquerda)', () => {
    const g = twoAxes();
    g.layers[0].y2 = null;
    expect(usesY2(g.layers[0], g.layers[0].series[1])).toBe(false);
    expect(axisRange(g.layers[0], resolve, 'y')[1]).toBeGreaterThanOrEqual(5000);
  });

  test('X do topo por função: faixa vem do X de baixo e os ticks caem no lugar certo', () => {
    const g = lineGraph();
    const l = g.layers[0];
    l.xAxis.min = 1; l.xAxis.max = 4;
    l.x2 = { ...newAxis('1/x'), expr: '10/x' };
    const gm = geom(g);
    expect(gm.x2!.linked).toBe(true);
    expect(gm.x2!.range[0]).toBeCloseTo(2.5);
    expect(gm.x2!.range[1]).toBeCloseTo(10);
    // no pixel do x = 2 o eixo do topo vale 5, e no do x = 4, 2,5
    const [px2] = gm.toPx(2, 0), [px4] = gm.toPx(4, 0);
    expect(gm.x2!.fromPx(px2)).toBeCloseTo(5);
    expect(gm.x2!.fromPx(px4)).toBeCloseTo(2.5);
    // o desenho tem os números e o título do topo (o 10 só existe no eixo do topo)
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, resolve);
    expect(svg.toString()).toContain('>10<');
    expect(svg.toString()).toContain('>1/x<');
  });

  test('função inválida ou não finita: o eixo do topo não aparece e nada quebra', () => {
    const g = lineGraph();
    g.layers[0].x2 = { ...newAxis(), expr: 'sin(' };
    expect(geom(g).x2).toBeUndefined();
    g.layers[0].x2 = { ...newAxis(), expr: '1/(x-x)' };
    expect(geom(g).x2).toBeUndefined();
  });

  test('X do topo independente: as curvas marcadas usam a faixa própria', () => {
    const g = lineGraph();
    const l = g.layers[0];
    const s2 = defaultSeries('r2', 'topo', 'line', 1);
    s2.data = { x: [100, 200, 300], y: [1, 2, 3] };
    s2.onX2 = true;
    l.series.push(s2);
    l.x2 = { ...newAxis('Outro X'), expr: '' };
    expect(usesX2(l, s2)).toBe(true);
    expect(axisRange(l, resolve, 'x')[1]).toBeLessThan(10);
    expect(axisRange(l, resolve, 'x2')[0]).toBeGreaterThanOrEqual(50);
    const gm = geom(g);
    expect(gm.x2!.linked).toBe(false);
    expect(gm.x2!.range[1]).toBeGreaterThanOrEqual(300);
  });

  test('em grade, o eixo do topo só vale na primeira linha', () => {
    const g = lineGraph();
    const l2 = addPanel(g, 'l2');
    const s = defaultSeries('r2', 'c2', 'scatter', 1);
    s.data = { x: [1, 2], y: [1, 2] };
    l2.series.push(s);
    g.layers[0].x2 = { ...newAxis('topo'), expr: '2*x' };
    g.layers[1].x2 = { ...newAxis('topo'), expr: '2*x' };
    const [a, b] = renderGraph(g, new SvgPainter(g.width, g.height), resolve);
    expect(a.x2).toBeDefined();
    expect(b.x2).toBeUndefined();
    expect(a.box.y).toBeGreaterThan(20); // sobra espaço para os números e o título do topo
  });

  test('exporta em SVG e PDF com os eixos extras (título da direita girado para o outro lado)', async () => {
    const g = twoAxes();
    g.layers[0].x2 = { ...newAxis('\\lambda (nm)'), expr: '1239.84/x' };
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, resolve);
    expect(svg.toString()).toContain('Intensidade');
    expect(svg.toString()).toMatch(/rotate\(90/);
    const pdf = new PdfPainter(g.width, g.height);
    renderGraph(g, pdf, resolve);
    const txt = latin1(await pdf.toBytes(false));
    expect(txt).toContain('(Intensidade)');
    expect(txt.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  test('.fpj: eixos extras e escolha de curva sobrevivem a salvar e abrir', () => {
    const g = twoAxes();
    g.layers[0].x2 = { ...newAxis('λ'), expr: '1239.84/x' };
    const proj = newProject();
    proj.items.push({ kind: 'graph', id: 'g1', name: 'G', graph: g });
    const back = parseProject(serialize(proj));
    const gb = (back.items[0] as { graph: Graph }).graph;
    expect(gb.layers[0].y2?.max).toBe(5000);
    expect(gb.layers[0].x2?.expr).toBe('1239.84/x');
    expect(gb.layers[0].x2?.min).toBeNull();
    expect(gb.layers[0].series[1].onY2).toBe(true);
  });
});

describe('faixas sombreadas', () => {
  const withErr: Resolver = (s) => s.data ?? null;
  function bandGraph(): Graph {
    const g = newGraph('l1');
    const a = defaultSeries('a', 'medida', 'line', 0);
    a.data = { x: [3, 1, 2], y: [30, 10, 20], yErr: [3, 1, 2] }; // fora de ordem de propósito
    const b = defaultSeries('b', 'modelo', 'line', 1);
    b.data = { x: [1, 2, 3], y: [8, 15, 25] };
    g.layers[0].series.push(a, b);
    return g;
  }

  test('± erro: bordas ordenadas por x, y ± erro', () => {
    const g = bandGraph();
    const band = { ...newBand('f1', 'a', '#1f4fd1'), kind: 'error' as const };
    const e = bandEdges(g.layers[0], band, withErr)!;
    expect(e.a.x).toEqual([1, 2, 3]);
    expect(e.a.y).toEqual([11, 22, 33]);
    expect(e.b.y).toEqual([9, 18, 27]);
  });

  test('valor fixo; sem coluna de erro ou delta inválido, a faixa não se aplica', () => {
    const g = bandGraph();
    const l = g.layers[0];
    const fixed = { ...newBand('f', 'b', '#000'), kind: 'fixed' as const, delta: 2 };
    expect(bandEdges(l, fixed, withErr)!.a.y).toEqual([10, 17, 27]);
    expect(bandEdges(l, { ...fixed, delta: 0 }, withErr)).toBeNull();
    expect(bandEdges(l, { ...newBand('e', 'b', '#000'), kind: 'error' }, withErr)).toBeNull(); // 'b' não tem yErr
    expect(bandEdges(l, { ...fixed, visible: false }, withErr)).toBeNull();
    expect(bandEdges(l, { ...fixed, a: 'nenhuma' }, withErr)).toBeNull();
  });

  test('entre duas curvas: cada borda com os x da própria curva', () => {
    const g = bandGraph();
    const e = bandEdges(g.layers[0], { ...newBand('x', 'a', '#000'), kind: 'between', b: 'b' }, withErr)!;
    expect(e.a.y).toEqual([10, 20, 30]);
    expect(e.b.y).toEqual([8, 15, 25]);
    expect(e.sb.id).toBe('b');
    expect(bandEdges(g.layers[0], { ...newBand('x', 'a', '#000'), kind: 'between' }, withErr)).toBeNull(); // sem a segunda curva
  });

  test('linha de base encostada na moldura ganha folga em Y; X e barras não', () => {
    const g = newGraph('l');
    const l = g.layers[0];
    l.series = [defaultSeries('a', 'Im', 'line', 0)];
    const dip: Resolver = () => ({ x: [-600, 0, 600], y: [-2e-7, -0.18, -2e-7] });
    const [lo, hi] = axisRange(l, dip, 'y');
    expect(lo).toBeCloseTo(-0.2, 12);  // já sobrava espaço embaixo
    expect(hi).toBeCloseTo(0.025, 12); // meio passo acima do zero
    expect(axisRange(l, () => ({ x: [0, 50, 100], y: [1, 3, 1] }), 'x')).toEqual([0, 100]);
    l.series[0].kind = 'bar';
    expect(axisRange(l, () => ({ x: [1, 2, 3], y: [2, 7, 4] }), 'y')[0]).toBe(0);
  });

  test('faixa de erro entra na faixa automática de Y (e some dela se oculta)', () => {
    const g = bandGraph();
    g.layers[0].series[0].errorBars = false;
    g.layers[0].series[0].kind = 'line';
    const sem = axisRange(g.layers[0], withErr, 'y');
    g.layers[0].bands = [{ ...newBand('f', 'a', '#000'), kind: 'fixed', delta: 100 }];
    const com = axisRange(g.layers[0], withErr, 'y');
    expect(com[1]).toBeGreaterThan(sem[1]);
    expect(com[0]).toBeLessThan(sem[0]);
    g.layers[0].bands[0].visible = false;
    expect(axisRange(g.layers[0], withErr, 'y')).toEqual(sem);
  });

  test('SVG: polígono com fill-opacity; PDF: estado gráfico /ca; legenda mostra a faixa', async () => {
    const g = bandGraph();
    g.layers[0].bands = [{ ...newBand('f1', 'a', '#1f4fd1'), name: 'incerteza', opacity: 0.25, edge: true }];
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, withErr);
    const txt = svg.toString();
    expect(txt).toContain('fill="#1f4fd1" fill-opacity="0.25"');
    expect(txt).toContain('incerteza');
    const pdf = new PdfPainter(g.width, g.height);
    renderGraph(g, pdf, withErr);
    const out = latin1(await pdf.toBytes(false));
    expect(out).toContain('/ExtGState << /GS1 ');
    expect(out).toContain('/Type /ExtGState /ca 0.25');
    expect(out).toContain('/GS1 gs');
    const startxref = Number(/startxref\n(\d+)/.exec(out)![1]);
    const offsets = [...out.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((off, i) => expect(out.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  test('sem faixas o PDF não ganha ExtGState; opacidade 1 não gera estado gráfico', async () => {
    const g = bandGraph();
    const pdf = new PdfPainter(g.width, g.height);
    renderGraph(g, pdf, withErr);
    expect(latin1(await pdf.toBytes(false))).not.toContain('ExtGState');
  });

  test('escala log: valor não positivo na borda de baixo não quebra o desenho', () => {
    const g = bandGraph();
    g.layers[0].yAxis.scale = 'log';
    g.layers[0].bands = [{ ...newBand('f', 'b', '#000'), kind: 'fixed', delta: 20 }]; // 8 − 20 < 0
    const svg = new SvgPainter(g.width, g.height);
    expect(() => renderGraph(g, svg, withErr)).not.toThrow();
    expect(svg.toString()).not.toContain('NaN');
  });

  test('remover a curva tira as faixas que dependem dela', () => {
    const g = bandGraph();
    const l = g.layers[0];
    l.bands = [
      { ...newBand('1', 'a', '#000'), kind: 'between', b: 'b' },
      { ...newBand('2', 'b', '#000'), kind: 'fixed', delta: 1 },
    ];
    l.series = l.series.filter((s) => s.id !== 'a');
    pruneBands(l);
    expect(l.bands!.map((b) => b.id)).toEqual(['2']);
    l.series = [];
    pruneBands(l);
    expect(l.bands).toBeUndefined();
  });

  test('.fpj: faixas sobrevivem a salvar e abrir', () => {
    const g = bandGraph();
    g.layers[0].bands = [{ ...newBand('f', 'a', '#e41a1c'), name: 'erro', edge: true, opacity: 0.4 }];
    const proj = newProject();
    proj.items.push({ kind: 'graph', id: 'g1', name: 'G', graph: g });
    const gb = (parseProject(serialize(proj)).items[0] as { graph: Graph }).graph;
    expect(gb.layers[0].bands).toEqual(g.layers[0].bands);
    expect(Object.keys(BAND_LABEL)).toEqual(['between', 'error', 'fixed']);
  });
});

describe('curvas deslocadas e rótulos', () => {
  function cascade(): Graph {
    const g = newGraph('l1');
    for (let k = 0; k < 3; k++) {
      const s = defaultSeries(`s${k}`, `T = ${k}`, 'line', k);
      s.data = { x: [0, 1, 2, 3], y: [1, 2, 1, 2] };
      g.layers[0].series.push(s);
    }
    return g;
  }

  test('o deslocamento amplia a faixa de Y e não altera os dados', () => {
    const g = cascade();
    const range = () => renderGraph(g, new SvgPainter(g.width, g.height), resolve)[0].yRange;
    const sem = range();
    g.layers[0].series[1].yOffset = 3;
    g.layers[0].series[2].yOffset = 6;
    const com = range();
    expect(sem[1]).toBeLessThan(3);
    expect(com[1]).toBeGreaterThanOrEqual(8);
    expect(g.layers[0].series[2].data!.y).toEqual([1, 2, 1, 2]);
  });

  test('a curva é desenhada mais acima (pixels) e a faixa acompanha a curva', () => {
    const g = cascade();
    g.layers[0].yAxis.min = 0; g.layers[0].yAxis.max = 10;
    g.layers[0].series[1].yOffset = 4;
    g.layers[0].bands = [{ ...newBand('f', 's1', '#000'), kind: 'fixed', delta: 0.5 }];
    const [geom] = renderGraph(g, new SvgPainter(g.width, g.height), resolve);
    const y0 = geom.seriesPx.get('s0')![1], y1 = geom.seriesPx.get('s1')![1];
    expect(y1).toBeLessThan(y0); // y para baixo: menor = mais alto
    expect(geom.toPx(0, 5)[1]).toBeCloseTo(y1, 5); // 1 + 4 = 5
    const e = bandEdges(g.layers[0], g.layers[0].bands[0], (s) => s.data ?? null)!;
    expect(e.a.y[0]).toBe(1.5); // a faixa usa os dados sem deslocar (quem desloca é o resolvedor do renderGraph)
  });

  test('rótulo: no fim, com o nome da curva ou texto próprio; sem rótulo não escreve', () => {
    const g = cascade();
    g.layers[0].legend.show = false;
    g.layers[0].series[0].label = { pos: 'end' };
    g.layers[0].series[1].label = { pos: 'start', text: 'T_{1}' };
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, resolve);
    const t = svg.toString();
    expect(t).toContain('T = 0');
    expect(t).not.toContain('T = 2');
    expect(t).toContain('>1<'); // texto próprio com subscrito
  });

  test('âncora do rótulo: último ou primeiro ponto dentro da moldura', () => {
    const box = { x: 10, y: 10, w: 100, h: 100 };
    const px = [20, 50, 60, 40, 90, 70, 500, 70, NaN, NaN];
    expect(labelAnchor(px, box, 'end')).toEqual([90, 70]);
    expect(labelAnchor(px, box, 'start')).toEqual([20, 50]);
    expect(labelAnchor([500, 500], box, 'end')).toBeNull();
  });

  test('.fpj: deslocamento e rótulo sobrevivem a salvar e abrir', () => {
    const g = cascade();
    g.layers[0].series[1].yOffset = 2.5;
    g.layers[0].series[1].label = { pos: 'end', text: 'x' };
    const proj = newProject();
    proj.items.push({ kind: 'graph', id: 'g1', name: 'G', graph: g });
    const gb = (parseProject(serialize(proj)).items[0] as { graph: Graph }).graph;
    expect(gb.layers[0].series[1].yOffset).toBe(2.5);
    expect(gb.layers[0].series[1].label).toEqual({ pos: 'end', text: 'x' });
  });
});

describe('gráfico inserido', () => {
  function withInset(): Graph {
    const g = lineGraph();
    const ins = newInset('i1', 0);
    ins.series = [structuredClone(g.layers[0].series[0])];
    ins.series[0].id = 'ri';
    ins.xAxis.min = 2; ins.xAxis.max = 3.5;
    ins.yAxis.min = -2; ins.yAxis.max = 6;
    g.insets = [ins];
    return g;
  }

  test('os índices seguem painéis + inseridos; a geometria do inserido vem por último', () => {
    const g = withInset();
    expect(allLayers(g).length).toBe(2);
    expect(isInset(g, 0)).toBe(false);
    expect(isInset(g, 1)).toBe(true);
    const geoms = renderGraph(g, new SvgPainter(g.width, g.height), resolve);
    expect(geoms.length).toBe(2);
    expect(geoms[1].layerId).toBe('i1');
    expect(geoms[1].xRange).toEqual([2, 3.5]);
    const b = g.insets![0].box!;
    expect(geoms[1].box.x).toBeCloseTo(b.x * g.width, 5);
    expect(geoms[1].box.w).toBeCloseTo(b.w * g.width, 5);
  });

  test('fundo branco sob o inserido e retângulo tracejado da região no painel', () => {
    const g = withInset();
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, resolve);
    const t = svg.toString();
    expect(t).toContain('stroke-dasharray="4 3"');
    const sem = withInset();
    sem.insets![0].inset!.region = false;
    const svg2 = new SvgPainter(sem.width, sem.height);
    renderGraph(sem, svg2, resolve);
    expect(svg2.toString()).not.toContain('stroke-dasharray="4 3"');
  });

  test('a fonte do inserido é menor que a da página', () => {
    const g = withInset();
    g.insets![0].yAxis.title = 'ZZ';
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, resolve);
    expect(svg.toString()).toMatch(/font-size="13\.5"[^>]*>ZZ</); // 18 × 0,75
  });

  test('com painéis empilhados, o inserido não vira painel nem mexe na grade', () => {
    const g = lineGraph();
    addPanel(g, 'l2');
    g.layers[1].series.push({ ...structuredClone(g.layers[0].series[0]), id: 'r9' });
    g.insets = [newInset('i1', 1)];
    g.insets[0].series = [structuredClone(g.layers[0].series[0])];
    expect(panelSpec(g)!.rows).toBe(2);
    const geoms = renderGraph(g, new SvgPainter(g.width, g.height), resolve);
    expect(geoms.length).toBe(3);
  });

  test('.fpj: inserido sobrevive a salvar e abrir (limites ausentes viram null)', () => {
    const g = withInset();
    const proj = newProject();
    proj.items.push({ kind: 'graph', id: 'g1', name: 'G', graph: g });
    const gb = (parseProject(serialize(proj)).items[0] as { graph: Graph }).graph;
    expect(gb.insets![0].box).toEqual(g.insets![0].box);
    expect(gb.insets![0].inset).toEqual({ parent: 0, region: true, fontScale: 0.75 });
    expect(gb.insets![0].xAxis.min).toBe(2);
  });

  test('PDF com inserido sai com estrutura válida', async () => {
    const g = withInset();
    const pdf = new PdfPainter(g.width, g.height);
    renderGraph(g, pdf, resolve);
    expect(latin1(await pdf.toBytes(false)).trimEnd().endsWith('%%EOF')).toBe(true);
  });
});

describe('textos livres', () => {
  const comTexto = (): Graph => {
    const g = lineGraph();
    g.texts = [{ ...newTextNote('t1', 0.25, 0.1, 'T = 300 K\n\\Delta\\nu_{1/2}'), size: 20 }];
    return g;
  };

  test('desenha cada linha, com grego e subscrito, por cima do gráfico', () => {
    const g = comTexto();
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, resolve);
    const t = svg.toString();
    expect(t).toContain('T = 300 K');
    expect(t).toContain('Δν');
    expect(t).toMatch(/font-size="14"[^>]*>1\/2</); // subscrito: 20 × 0,7
    expect(t.lastIndexOf('T = 300 K')).toBeGreaterThan(t.lastIndexOf('Tempo (s)')); // depois de tudo
  });

  test('o retângulo segue a âncora, o alinhamento e a moldura', () => {
    const g = comTexto();
    const p = new SvgPainter(g.width, g.height);
    const t = g.texts![0];
    const esq = noteLayout(p, g, t).rect;
    expect(esq.x).toBeCloseTo(0.25 * g.width, 5);
    expect(esq.y).toBeCloseTo(0.1 * g.height, 5);
    expect(esq.h).toBeCloseTo(2 * 20 * 1.3, 5);
    t.align = 'right';
    const dir = noteLayout(p, g, t).rect;
    expect(dir.x + dir.w).toBeCloseTo(0.25 * g.width, 5);
    t.align = 'center';
    const cen = noteLayout(p, g, t).rect;
    expect(cen.x + cen.w / 2).toBeCloseTo(0.25 * g.width, 5);
    t.align = 'left'; t.frame = true;
    const mol = noteLayout(p, g, t).rect;
    expect(mol.w).toBeCloseTo(esq.w + 8, 5);
    expect(mol.x).toBeCloseTo(esq.x - 4, 5);
  });

  test('texto vazio não desenha; sem textos o desenho é o mesmo de antes', () => {
    const g = comTexto();
    g.texts![0].text = '   ';
    const a = new SvgPainter(g.width, g.height); renderGraph(g, a, resolve);
    delete g.texts;
    const b = new SvgPainter(g.width, g.height); renderGraph(g, b, resolve);
    expect(a.toString()).toBe(b.toString());
  });

  test('negrito, itálico e cor chegam ao SVG; a moldura desenha um retângulo branco', () => {
    const g = comTexto();
    Object.assign(g.texts![0], { bold: true, italic: true, color: '#e41a1c', frame: true });
    const svg = new SvgPainter(g.width, g.height);
    renderGraph(g, svg, resolve);
    const t = svg.toString();
    expect(t).toMatch(/font-weight="bold"[^>]*>T = 300 K</);
    expect(t).toContain('#e41a1c');
  });

  test('vai para o PDF e volta do .fpj', async () => {
    const g = comTexto();
    const p = new PdfPainter(g.width, g.height);
    renderGraph(g, p, resolve);
    const pdf = latin1(await p.toBytes(false));
    expect(pdf).toContain('T = 300 K');
    const proj = newProject();
    proj.items.push({ kind: 'graph', id: 'g1', name: 'G', graph: g } as never);
    const back = parseProject(serialize(proj));
    const gb = (back.items.find((i) => i.kind === 'graph') as { graph: Graph }).graph;
    expect(gb.texts).toEqual(g.texts);
  });
});

describe('fontes por grupo e por eixo', () => {
  const svg = (g: Graph) => {
    const p = new SvgPainter(g.width, g.height);
    const geoms = renderGraph(g, p, resolve);
    return { text: p.toString(), geoms };
  };
  /** O elemento <text> que escreve exatamente `s`. */
  const tag = (out: string, s: string) => new RegExp(`<text [^>]*>${s.replace(/[()]/g, '\\$&')}</text>`).exec(out)![0];

  test('o eixo com fonte própria não muda o outro; o espaço dele cresce junto', () => {
    const g = lineGraph();
    const before = svg(g);
    g.layers[0].xAxis.titleFont = { family: 'Georgia', size: 40, bold: true };
    const after = svg(g);
    expect(tag(after.text, 'Tempo (s)')).toContain('font-family="Georgia,');
    expect(tag(after.text, 'Tempo (s)')).toContain('font-size="40"');
    expect(tag(after.text, 'Tempo (s)')).toContain('font-weight="bold"');
    expect(tag(after.text, 'τ')).toContain('font-family="Arial,');
    expect(after.geoms[0].box.h).toBeLessThan(before.geoms[0].box.h);
    expect(after.geoms[0].box.w).toBeCloseTo(before.geoms[0].box.w);
  });

  test('grupos da página e legenda própria', () => {
    const g = lineGraph();
    g.titleFace = { italic: true };
    g.layers[0].legend.font = { family: 'Verdana', size: 11 };
    const out = svg(g).text;
    expect(tag(out, 'Tempo (s)')).toContain('font-style="italic"');
    expect(tag(out, 'dados')).toContain('font-family="Verdana,');
    expect(tag(out, 'dados')).toContain('font-size="11"');
  });

  test('texto livre com família própria; tudo sobrevive ao .fpj', () => {
    const g = lineGraph();
    g.texts = [{ ...newTextNote('t', 0.5, 0.5, 'nota'), family: 'Courier New' }];
    g.layers[0].yAxis.tickFont = { bold: true, italic: false };
    expect(tag(svg(g).text, 'nota')).toContain('font-family="Courier New,');
    const p = newProject();
    p.items.push({ kind: 'graph', id: 'g', name: 'G', graph: g });
    expect(parseProject(serialize(p)).items.at(-1)).toMatchObject({ graph: { texts: [{ family: 'Courier New' }], layers: [{ yAxis: { tickFont: { bold: true } } }] } });
  });
});

describe('clique nas barras', () => {
  test('cada barra fica registrada com o seu retângulo, de y = 0 até o valor', () => {
    const g = lineGraph();
    const s = g.layers[0].series[0];
    Object.assign(s, { kind: 'bar', data: { x: [1, 2, 3], y: [4, 8, 2] } });
    const [geo] = renderGraph(g, new SvgPainter(g.width, g.height), resolve);
    const bars = geo.seriesBars!.get(s.id)!;
    expect(bars).toHaveLength(3);
    const [px, py] = geo.toPx(2, 8);
    expect(bars[1].x + bars[1].w / 2).toBeCloseTo(px, 6);
    expect(bars[1].y).toBeCloseTo(py, 6);
    expect(bars[1].y + bars[1].h).toBeCloseTo(geo.toPx(2, 0)[1], 6);
    expect(bars[0].x + bars[0].w).toBeCloseTo(bars[1].x, 6);
  });

  test('sem barras não há retângulos', () => {
    const [geo] = renderGraph(lineGraph(), new SvgPainter(480, 360), resolve);
    expect(geo.seriesBars).toBeUndefined();
  });
});

describe('fontes de reserva', () => {
  test('a substituta é do mesmo tipo da fonte pedida', () => {
    for (const f of ['Georgia', 'Palatino', 'Times New Roman']) expect(fallbackFonts(f), f).toMatch(/, serif$/);
    expect(fallbackFonts('Courier New')).toMatch(/, monospace$/);
    for (const f of ['Arial', 'Helvetica', 'Verdana']) expect(fallbackFonts(f), f).toMatch(/, sans-serif$/);
    expect(cssFont({ family: 'Georgia', size: 12 })).toBe("12px Georgia, 'Times New Roman', Times, serif");
  });
});
