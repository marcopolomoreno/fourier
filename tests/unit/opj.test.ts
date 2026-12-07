import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { OpjError, opjKind, opjToProject, readOpj, richFromOpj, splitComment } from '../../src/core/opj';
import { readForeign } from '../../src/core/opju';
import { matrixToGrid } from '../../src/core/matrix';
import type { GraphItem, MatrixItem, ReportItem, Sheet } from '../../src/core/project';

// ---------------------------------------------------------------- arquivo sintético

const enc = new TextEncoder();

/** Bloco: tamanho uint32 LE, '\n', dados e '\n' (sem dados, só o tamanho zero). */
function block(data: Uint8Array): number[] {
  const n = data.length;
  const out = [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255, 10];
  if (n) out.push(...data, 10);
  return out;
}
const END = block(new Uint8Array(0));

function header(size: number, fill: (v: DataView, b: Uint8Array) => void): Uint8Array {
  const b = new Uint8Array(size);
  fill(new DataView(b.buffer), b);
  return b;
}
const putStr = (b: Uint8Array, o: number, s: string) => b.set(enc.encode(s), o);

/** Coluna numérica (`valuesize` 8) com as linhas `first`…`last` usadas. */
function numericColumn(dataset: string, values: number[], first = 0, last = values.length): number[] {
  const h = header(0x80, (v, b) => {
    v.setUint16(0x16, 0x6001, true);
    v.setInt32(0x19, values.length, true);
    v.setInt32(0x1d, first, true);
    v.setInt32(0x21, last, true);
    b[0x3d] = 8;
    putStr(b, 0x58, dataset);
  });
  const d = new Uint8Array(values.length * 8);
  const dv = new DataView(d.buffer);
  values.forEach((x, i) => dv.setFloat64(i * 8, x, true));
  return [...block(h), ...block(d), ...END];
}

/** Coluna de texto e número (`valuesize` 10): célula de texto começa com 1. */
function mixedColumn(dataset: string, cells: (number | string)[]): number[] {
  const size = 10;
  const h = header(0x80, (v, b) => {
    v.setUint16(0x16, 0x6101, true);
    v.setInt32(0x19, cells.length, true);
    v.setInt32(0x21, cells.length, true);
    b[0x3d] = size;
    putStr(b, 0x58, dataset);
  });
  const d = new Uint8Array(cells.length * size);
  const dv = new DataView(d.buffer);
  cells.forEach((c, i) => {
    if (typeof c === 'number') dv.setFloat64(i * size + 2, c, true);
    else { d[i * size] = 1; putStr(d, i * size + 2, c); }
  });
  return [...block(h), ...block(d), ...END];
}

/** Coluna de um tipo qualquer: tipo (0x16), largura, byte de sinal (0x3f) e como gravar cada célula. */
function typedColumn(dataset: string, type: number, width: number, flags: number, rows: number, put: (v: DataView, o: number, row: number) => void): number[] {
  const h = header(0x80, (v, b) => {
    v.setUint16(0x16, type, true);
    v.setInt32(0x19, rows, true);
    v.setInt32(0x21, rows, true);
    b[0x3d] = width;
    b[0x3f] = flags;
    putStr(b, 0x58, dataset);
  });
  const d = new Uint8Array(rows * width);
  const dv = new DataView(d.buffer);
  for (let i = 0; i < rows; i++) put(dv, i * width, i);
  return [...block(h), ...block(d), ...END];
}

/** Coluna na janela da planilha: papel (código do arquivo), nome e "nome longo\r\nunidade\r\ncomentário". */
function curve(name: string, roleCode: number, comment: string): number[] {
  const h = header(0x50, (_v, b) => { b[0x11] = roleCode; putStr(b, 0x12, name); });
  return [...block(h), ...block(enc.encode(comment))];
}

function windowBlock(name: string, label: string, layers: number[][]): number[] {
  const h = header(0xc3 + enc.encode(label).length + 1, (_v, b) => { putStr(b, 0x02, name); putStr(b, 0xc3, label); });
  const out = [...block(h)];
  for (const curves of layers) {
    out.push(...block(header(0xe0, () => {})), ...END, ...curves, ...END, ...END, ...END, ...END, ...END);
  }
  out.push(...END);
  return out;
}

// ---------------------------------------------------------------- gráficos sintéticos

interface Rect4 { l: number; t: number; r: number; b: number }

/** Anotação de camada: nome, tipo (0 = texto, 0x22 = linha), retângulo na página, texto, tamanho e giro. */
function annot(name: string, text: string, r: Rect4, o: { kind?: number; size?: number; rot?: number; color?: number } = {}): number[] {
  const h = header(0x46 + 42, (v, b) => {
    b[0x02] = o.kind ?? 0;
    v.setInt16(0x03, r.l, true); v.setInt16(0x05, r.t, true); v.setInt16(0x07, r.r, true); v.setInt16(0x09, r.b, true);
    b[0x33] = o.color ?? 0;
    putStr(b, 0x46, name);
  });
  const d1 = header(78, (v, b) => { v.setInt16(0x02, (o.rot ?? 0) * 10, true); b[0x04] = o.size ?? 24; });
  return [...block(h), ...block(d1), ...block(enc.encode(text)), ...END];
}

/** Curva de gráfico: tipo, conjuntos de Y e X (posição 1, 2…), cor (índice fixo), símbolo e tamanho. */
function graphCurve(type: number, y: number, x: number, o: { color?: number; symbol?: number; hollow?: boolean; size?: number; width?: number } = {}): number[] {
  const h = header(0x170, (v, b) => {
    v.setUint16(0x04, y, true);
    v.setUint16(0x23, x, true);
    b[0x4c] = type;
    b[0x11] = 1;
    v.setUint16(0x15, (o.width ?? 1) * 500, true);
    b[0x17] = o.symbol ?? 0;
    b[0x18] = o.hollow ? 1 : 0;
    v.setUint16(0x19, (o.size ?? 9) * 500, true);
    b[0x16a] = o.color ?? 0;
    b[0x132] = 0xf7; b[0x135] = 0xff; // símbolo: cor automática
  });
  return [...block(h), ...END];
}

/** Parâmetros de um eixo (6 blocos): ticks principais de baixo/esquerda `major` (1 fora, 2 dentro), números de `font` pt. */
function axisPars(major: number, font: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 6; i++) {
    out.push(...block(header(0x50, (v, b) => {
      if (i === 2) { v.setUint16(0x15, font, true); b[0x26] = 0x40; }
      if (i === 3) { b[0x25] = major << 4; b[0x26] = 0x40; v.setUint16(0x15, 1.5 * 500, true); }
    })));
  }
  return [...out, ...END];
}

interface LayerSpec { rect: Rect4; x: [number, number, number]; y: [number, number, number]; annots?: number[][]; curves?: number[][] }

function graphWindow(name: string, layers: LayerSpec[], page = { w: 6400, h: 4800 }): number[] {
  const h = header(0xc3 + name.length + 1, (v, b) => {
    putStr(b, 0x02, name);
    v.setInt16(0x23, page.w, true); v.setInt16(0x25, page.h, true);
    putStr(b, 0xc3, name);
  });
  const out = [...block(h)];
  for (const l of layers) {
    const lh = header(0xe0, (v, b) => {
      [v.setFloat64(0x0f, l.x[0], true), v.setFloat64(0x17, l.x[1], true), v.setFloat64(0x1f, l.x[2], true)];
      [v.setFloat64(0x3a, l.y[0], true), v.setFloat64(0x42, l.y[1], true), v.setFloat64(0x4a, l.y[2], true)];
      b[0x37] = 1; b[0x62] = 1;
      v.setInt16(0x71, l.rect.l, true); v.setInt16(0x73, l.rect.t, true); v.setInt16(0x75, l.rect.r, true); v.setInt16(0x77, l.rect.b, true);
    });
    out.push(...block(lh), ...(l.annots ?? []).flat(), ...END, ...(l.curves ?? []).flat(), ...END, ...END, ...axisPars(2, 30), ...axisPars(2, 30), ...END);
  }
  out.push(...END);
  return out;
}

function opj(datasets: number[][], windows: number[][]): Uint8Array {
  const gh = header(0x30, (v) => v.setFloat64(0x1b, 8.0, true));
  return new Uint8Array([...enc.encode('CPYA 4.2946 161#\n'), ...block(gh), ...END, ...datasets.flat(), ...END, ...windows.flat(), ...END]);
}

const MISSING = -1.23456789e-300;

const sample = () => opj(
  [
    numericColumn('Book1_B', [10, 20, MISSING, 40, MISSING, MISSING]),
    numericColumn('Book1_A', [1, 2, 3, 4, 0, 0], 0, 4),
    mixedColumn('Book1_C', ['amostra', 2.5, 'fim']),
  ],
  [
    windowBlock('Book1', 'Medidas\r\nC:\\dados\\medidas.dat', [[
      ...curve('A', 3, '\\g(D)\\-(21)\r\nMHz\r\n'),
      ...curve('B', 0, 'Sinal\r\nmV\r\nfiltro ligado'),
      ...curve('C', 4, ''),
    ]]),
    windowBlock('Graph1', 'Graph1', [[]]),
  ],
);

describe('leitor de .opj', () => {
  test('reconhece o tipo pelo cabeçalho', () => {
    expect(opjKind(enc.encode('CPYA 4.2946 161#\n'))).toBe('opj');
    expect(opjKind(enc.encode('CPYUA 4.3268 195\n'))).toBe('opju');
    expect(opjKind(enc.encode('x\ty\n1\t2\n'))).toBeNull();
    expect(() => readOpj(enc.encode('CPYUA 4.3268 195\n'))).toThrow(/\.opju/);
    expect(() => readOpj(enc.encode('1 2 3'))).toThrow(OpjError);
  });

  test('lê colunas, papéis, nomes longos e unidades, na ordem da planilha', () => {
    const f = readOpj(sample());
    const book = f.sheets.find((s) => s.book === 'Book1')!;
    expect(book.bookLabel).toBe('Medidas');
    expect(book.columns.map((c) => c.name)).toEqual(['A', 'B', 'C']);
    const [a, b, c] = book.columns;
    expect(a).toMatchObject({ role: 'X', longName: '\\g(D)\\-(21)', units: 'MHz', values: [1, 2, 3, 4] });
    expect(b).toMatchObject({ role: 'Y', longName: 'Sinal', units: 'mV', comment: 'filtro ligado' });
    // vazio no meio fica NaN; vazios do fim saem
    expect(b.values).toEqual([10, 20, NaN, 40]);
    expect(c.role).toBe('L');
    expect(c.values).toEqual([NaN, 2.5, NaN]);
    expect(c.text).toEqual(['amostra', '', 'fim']);
    expect(f.graphs.map((g) => [g.name, g.label, g.layout])).toEqual([['Graph1', '', false]]);
  });

  test('lê colunas float32 e inteiras de 1, 2 e 4 bytes, com e sem sinal', () => {
    const cases: [string, number, number, number, number[], (v: DataView, o: number, x: number) => void][] = [
      ['A', 0x6003, 4, 0, [1.5, -10000], (v, o, x) => v.setFloat32(o, x, true)],
      ['B', 0x6801, 4, 0, [-1, 2147483647], (v, o, x) => v.setInt32(o, x, true)],
      ['C', 0x6801, 4, 8, [1, 4294967295], (v, o, x) => v.setUint32(o, x, true)],
      ['D', 0x6803, 2, 0, [-32768, 32767], (v, o, x) => v.setInt16(o, x, true)],
      ['E', 0x6803, 2, 8, [1, 65535], (v, o, x) => v.setUint16(o, x, true)],
      ['F', 0x6821, 1, 0, [-1, 127], (v, o, x) => v.setInt8(o, x)],
      ['G', 0x6821, 1, 8, [1, 255], (v, o, x) => v.setUint8(o, x)],
      // os outros bits do byte de sinal não tornam o inteiro sem sinal
      ['H', 0x6803, 2, 0x30, [-2, 3], (v, o, x) => v.setInt16(o, x, true)],
    ];
    const f = readOpj(opj(cases.map(([n, type, width, flags, xs, put]) => typedColumn(`Book1_${n}`, type, width, flags, xs.length, (v, o, i) => put(v, o, xs[i]))), []));
    expect(f.sheets[0].columns.map((c) => [c.name, c.values])).toEqual(cases.map((c) => [c[0], c[4]]));
    expect(f.warnings).toEqual([]);
  });

  test('coluna complexa vira parte real e parte imaginária, lado a lado', () => {
    const re = [1.5, MISSING, -1.5], im = [0.5, 0, 3.5];
    const f = readOpj(opj(
      [typedColumn('Book1_A', 0x6201, 16, 0, 3, (v, o, i) => { v.setFloat64(o, re[i], true); v.setFloat64(o + 8, im[i], true); }), numericColumn('Book1_B', [7, 8, 9])],
      [],
    ));
    expect(f.sheets[0].columns.map((c) => [c.name, c.longName, c.values])).toEqual([
      ['A', '', [1.5, NaN, -1.5]], ['Aim', 'A (imag.)', [0.5, NaN, 3.5]], ['B', '', [7, 8, 9]],
    ]);
    const sheet = opjToProject(f, 'x.opj').items.find((i): i is Sheet => i.kind === 'sheet')!;
    expect(sheet.columns.map((c) => c.name)).toEqual(['A', 'Aim', 'B']);
  });

  test('tipo de dados desconhecido não vira número errado: coluna vazia e aviso', () => {
    const f = readOpj(opj([typedColumn('Book1_A', 0x6001, 4, 0, 2, (v, o) => v.setUint32(o, 12345, true))], []));
    expect(f.sheets[0].columns[0].values).toEqual([]);
    expect(f.warnings[0]).toMatch(/coluna A de Book1/);
  });

  test('arquivo cortado no meio das janelas mantém os dados', () => {
    const full = sample();
    const cut = full.subarray(0, full.length - 40);
    const f = readOpj(cut);
    expect(f.sheets[0].columns.length).toBeGreaterThan(0);
    expect(f.warnings.length).toBe(1);
  });
});

describe('texto e projeto', () => {
  test('formatação de texto vira o texto rico do Fourier', () => {
    expect(richFromOpj('\\g(d)\\-(21)/2\\g(p)')).toBe('δ_{21}/2π');
    expect(richFromOpj('Temperatura (\\+(o)C)')).toBe('Temperatura (^{o}C)');
    expect(richFromOpj('\\b(I)\\-(\\i(cw))')).toBe('I_{cw}');
    expect(richFromOpj('\\l(1) curva \\f:Arial(a(b))')).toBe(' curva a(b)');
    expect(richFromOpj('sem nada')).toBe('sem nada');
  });

  test('comentário separa nome longo, unidade e comentário', () => {
    expect(splitComment('Tempo\r\ns\r\nlinha 1\r\nlinha 2')).toEqual({ longName: 'Tempo', units: 's', comment: 'linha 1\nlinha 2' });
    expect(splitComment('Só nome')).toEqual({ longName: 'Só nome', units: '', comment: '' });
  });

  test('projeto do Fourier com planilhas e relatório da importação', () => {
    const p = opjToProject(readOpj(sample()), 'medidas.opj');
    const sheets = p.items.filter((i): i is Sheet => i.kind === 'sheet');
    const s = sheets.find((x) => x.name === 'Medidas')!;
    expect(s.columns.map((c) => [c.name, c.role, c.longName, c.units])).toEqual([
      ['A', 'X', 'Δ_{21}', 'MHz'], ['B', 'Y', 'Sinal', 'mV'], ['C', 'L', '', ''],
    ]);
    const ids = new Set(p.items.map((i) => i.id));
    expect(ids.size).toBe(p.items.length);
    const r = p.items.find((i): i is ReportItem => i.kind === 'report')!;
    expect(r.title).toBe('Importação de medidas.opj');
    expect(r.tables.map((t) => t.title)).toEqual(['Planilhas importadas', 'Gráficos importados']);
    expect(p.items.filter((i) => i.kind === 'graph').map((i) => i.name)).toEqual(['Graph1']);
  });

  test('pasta com várias abas vira uma pasta do Fourier', () => {
    const f = readOpj(opj(
      [numericColumn('Book2_A', [1, 2]), numericColumn('Book2_A@2', [3, 4])],
      [windowBlock('Book2', 'Book2', [[...curve('A', 3, '')], [...curve('A', 3, '')]])],
    ));
    expect(f.sheets.map((s) => s.columns[0].values)).toEqual([[1, 2], [3, 4]]);
    const sheets = opjToProject(f, 'x.opj').items.filter((i): i is Sheet => i.kind === 'sheet');
    expect(sheets).toHaveLength(2);
    expect(sheets[1].book).toBe(sheets[0].id);
    expect(sheets[0].bookName).toBe('Book2');
  });
});

// ---------------------------------------------------------------- gráficos

const FRAME = { l: 1000, t: 500, r: 5000, b: 3500 };

/** Planilha Book1 (A = X, B = Y, C = Y, D = erro) e o gráfico `windows`. */
const withGraph = (...windows: number[][]) => opj(
  [
    numericColumn('Book1_A', [1, 2, 3]),
    numericColumn('Book1_B', [10, 20, 30]),
    numericColumn('Book1_C', [5, 6, 7]),
    numericColumn('Book1_D', [0.5, 0.5, 0.5]),
  ],
  [
    windowBlock('Book1', 'Book1', [[
      ...curve('A', 3, 'Tempo\r\ns\r\n'), ...curve('B', 0, 'Sinal\r\nmV\r\n'), ...curve('C', 0, 'Ruido'), ...curve('D', 2, ''),
    ]]),
    ...windows,
  ],
);

const graphOf = (bytes: Uint8Array) => {
  const p = opjToProject(readOpj(bytes), 'g.opj');
  return { p, g: p.items.find((i): i is GraphItem => i.kind === 'graph')!.graph };
};

describe('gráficos de .opj', () => {
  const single = () => withGraph(graphWindow('Graph1', [{
    rect: FRAME, x: [0, 4, 1], y: [0, 40, 10],
    annots: [
      annot('XB', '%(?X)', { l: 2500, t: 4000, r: 3500, b: 4300 }, { size: 30 }),
      annot('YL', 'Sinal \\g(m)V', { l: 300, t: 2000, r: 500, b: 3000 }, { rot: 90 }),
      annot('Legend', '\\l(1) %(1)\r\n\\l(2) segunda', { l: 1400, t: 800, r: 2500, b: 1200 }, { size: 20 }),
      annot('Text', 'T = 300 K', { l: 3200, t: 1000, r: 4000, b: 1300 }, { color: 1 }),
      annot('Line', '', { l: 0, t: 0, r: 10, b: 10 }, { kind: 0x22 }),
    ],
    curves: [graphCurve(202, 2, 1, { color: 3, symbol: 2, size: 12 }), graphCurve(201, 3, 1, { symbol: 1, hollow: true }), graphCurve(231, 4, 1)],
  }]));

  test('lê camada, eixos, curvas, legenda e textos', () => {
    const g = readOpj(single()).graphs[0];
    expect([g.width, g.height]).toEqual([6400, 4800]);
    const l = g.layers[0];
    expect(l.rect).toEqual({ left: 1000, top: 500, right: 5000, bottom: 3500 });
    expect([l.x.min, l.x.max, l.x.step, l.y.max]).toEqual([0, 4, 1, 40]);
    expect(l.x.sides[0]).toMatchObject({ title: '%(?X)', titleSize: 30, major: 2, fontSize: 30, thickness: 1.5 });
    expect(l.curves.map((c) => [c.type, c.y, c.x])).toEqual([[202, 'Book1_B', 'Book1_A'], [201, 'Book1_C', 'Book1_A'], [231, 'Book1_D', 'Book1_A']]);
    expect(l.curves[0]).toMatchObject({ lineColor: '#0000ff', symbolColor: null, symbol: 2, symbolSize: 12 });
    expect(l.legend?.text).toMatch(/^\\l\(1\)/);
    expect(l.texts.map((t) => [t.text, t.color])).toEqual([['T = 300 K', '#ff0000']]);
    expect(l.shapes).toBe(1);
  });

  test('vira gráfico do Fourier ligado às colunas da planilha', () => {
    const { p, g } = graphOf(single());
    const sheet = p.items.find((i): i is Sheet => i.kind === 'sheet')!;
    const id = (n: string) => sheet.columns.find((c) => c.name === n)!.id;
    expect(g.layers).toHaveLength(1);
    const l = g.layers[0];
    expect(l.xAxis).toMatchObject({ title: 'Tempo (s)', min: 0, max: 4, step: 1, ticks: 'in' });
    expect(l.yAxis.title).toBe('Sinal μV');
    const [a, b] = l.series;
    expect(a.ref).toEqual({ sheet: sheet.id, x: id('A'), y: id('B') });
    expect(a).toMatchObject({ kind: 'linesymbol', name: 'Sinal', color: '#0000ff', symbol: 'circle', symbolSize: 16, errorBars: false });
    // a curva de barras de erro vira o erro da curva anterior
    expect(b.ref).toEqual({ sheet: sheet.id, x: id('A'), y: id('C'), yErr: id('D') });
    expect(b).toMatchObject({ kind: 'scatter', name: 'segunda', symbol: 'square', symbolFill: 'hollow', errorBars: true });
    expect(l.legend.show).toBe(true);
    expect(l.legend.x).toBeCloseTo(0.1);
    // fontes em px do Fourier (1 px = 0,75 pt)
    expect([g.tickSize, g.titleSize, g.legendSize]).toEqual([40, 40, 80 / 3]);
    expect(g.texts?.map((t) => [t.text, t.color, t.size])).toEqual([['T = 300 K', '#ff0000', 32]]);
    // a página cresce se os títulos não cabem nas margens do original; a moldura não muda de tamanho
    const box = l.box!;
    expect(box.w * g.width).toBeCloseTo(4000 * 0.16);
    expect(box.h * g.height).toBeCloseTo(3000 * 0.16);
    const r = p.items.find((i): i is ReportItem => i.kind === 'report')!;
    expect(r.notes.join(' ')).toMatch(/setas.*\(1\)/);
  });

  test('duas camadas no mesmo retângulo com o X ligado viram duplo eixo Y', () => {
    const { g } = graphOf(withGraph(graphWindow('Graph1', [
      { rect: FRAME, x: [0, 4, 1], y: [0, 40, 10], curves: [graphCurve(200, 2, 1)] },
      { rect: FRAME, x: [0, 9, 1], y: [0, 8, 2], annots: [annot('X1', '', FRAME, { kind: 6 }), annot('YR', 'Erro', FRAME, { rot: 90 })], curves: [graphCurve(200, 3, 1, { color: 1 })] },
    ])));
    expect(g.layers).toHaveLength(1);
    const l = g.layers[0];
    expect(l.y2).toMatchObject({ title: 'Erro', min: 0, max: 8 });
    expect(l.series.map((s) => [s.kind, !!s.onY2, s.color])).toEqual([['line', false, '#000000'], ['line', true, '#ff0000']]);
  });

  test('painéis um embaixo do outro viram painéis empilhados; texto vertical vira título do Y', () => {
    const { g } = graphOf(withGraph(graphWindow('Graph1', [
      { rect: { l: 1000, t: 500, r: 5000, b: 2000 }, x: [0, 4, 1], y: [0, 40, 10], curves: [graphCurve(200, 2, 1)] },
      { rect: { l: 1000, t: 2000, r: 5000, b: 3500 }, x: [0, 4, 1], y: [0, 8, 2], curves: [graphCurve(200, 3, 1)],
        annots: [annot('Text', 'Sinal (mV)', { l: 300, t: 2600, r: 500, b: 3000 }, { rot: 90 })] },
    ])));
    expect(g.layers).toHaveLength(2);
    expect(g.stack).toMatchObject({ weights: [1, 1], gap: 0, shareX: true });
    expect(g.layers.every((l) => l.box === null)).toBe(true);
    expect(g.layers.map((l) => l.yAxis.title)).toEqual(['', 'Sinal (mV)']);
    expect(g.texts).toBeUndefined();
  });
});

// ---------------------------------------------------------------- arquivos reais (opcional)

// ---------------------------------------------------------------- matrizes sintéticas

/** Camada de uma janela de matriz: colunas em 0x2b, linhas em 0x52, nome da aba em 0xd2 e as coordenadas (anotações X1…Y2, em texto). */
function matrixLayer(rows: number, cols: number, name: string, c: { x1: number; x2: number; y1: number; y2: number }): number[] {
  const h = header(0x100, (v, b) => { v.setUint16(0x2b, cols, true); v.setUint16(0x52, rows, true); putStr(b, 0xd2, name); });
  const coord = (n: string, x: number) => {
    const ah = header(0x46 + 42, (_v, b) => putStr(b, 0x46, n));
    return [...block(ah), ...block(enc.encode(`${x}\0`)), ...END, ...END];
  };
  return [...block(h), ...coord('X1', c.x1), ...coord('X2', c.x2), ...coord('Y1', c.y1), ...coord('Y2', c.y2), ...END, ...END, ...END, ...END, ...END, ...END];
}

function matrixWindow(name: string, label: string, layers: number[][]): number[] {
  const h = header(0xc3 + enc.encode(label).length + 1, (_v, b) => { putStr(b, 0x02, name); putStr(b, 0xc3, label); });
  return [...block(h), ...layers.flat(), ...END];
}

/**
 * Matriz MBook1 com duas abas de 2 × 3. Aba 1: linha 1 = 1 2 3 em y = −1, linha 2 = 4 5 6 em y = 1,
 * x de 0 a 10. Aba 2 (inteiros): coordenadas ao contrário (Y1 = 5 > Y2 = 1, X1 = 3 > X2 = 1).
 */
const matrixSample = (graph: number[] = [], dims = { r: 2, c: 3 }) => opj(
  [
    numericColumn('MBook1', [1, 2, 3, 4, 5, 6]),
    typedColumn('MBook1@2', 0x6801, 4, 0, 6, (v, o, i) => v.setInt32(o, 10 * (i + 1), true)),
  ],
  [
    matrixWindow('MBook1', 'Feixe', [
      matrixLayer(dims.r, dims.c, 'Intensidade', { x1: 0, x2: 10, y1: -1, y2: 1 }),
      matrixLayer(2, 3, 'Fundo', { x1: 3, x2: 1, y1: 5, y2: 1 }),
    ]),
    graph,
  ],
);

describe('matrizes de .opj', () => {
  test('lê valores, linhas, colunas, nome das abas e coordenadas', () => {
    const f = readOpj(matrixSample());
    expect(f.warnings).toEqual([]);
    expect(f.matrices).toHaveLength(1);
    const m = f.matrices[0];
    expect([m.name, m.label]).toEqual(['MBook1', 'Feixe']);
    expect(m.sheets[0]).toEqual({ name: 'Intensidade', values: [1, 2, 3, 4, 5, 6], rows: 2, cols: 3, x1: 0, x2: 10, y1: -1, y2: 1 });
    expect(m.sheets[1]).toMatchObject({ name: 'Fundo', values: [10, 20, 30, 40, 50, 60], rows: 2, cols: 3, x1: 3, x2: 1, y1: 5, y2: 1 });
  });

  test('vira matriz do Fourier: a linha de maior y em cima, x crescente', () => {
    const p = opjToProject(readOpj(matrixSample()), 'm.opj');
    const mx = p.items.find((i): i is MatrixItem => i.kind === 'matrix')!;
    expect(mx.name).toBe('Feixe');
    const [a, b] = mx.sheets;
    // Y1 < Y2: a linha 1 do arquivo (y = −1) fica embaixo
    expect(a).toMatchObject({ name: 'Intensidade', rows: 2, cols: 3, x1: 0, x2: 10, y1: -1, y2: 1 });
    expect([...a.values]).toEqual([4, 5, 6, 1, 2, 3]);
    // cada valor continua no mesmo (x, y): no mapa, y = −1 tem 1 2 3
    const g = matrixToGrid(a);
    expect([...g.y]).toEqual([-1, 1]);
    expect([...g.z]).toEqual([1, 2, 3, 4, 5, 6]);
    // Y1 > Y2: a linha 1 (y = 5) já é a de cima; X1 > X2: as colunas se invertem
    expect(b).toMatchObject({ name: 'Fundo', x1: 1, x2: 3, y1: 1, y2: 5 });
    expect([...b.values]).toEqual([30, 20, 10, 60, 50, 40]);
    const r = p.items.find((i): i is ReportItem => i.kind === 'report')!;
    expect(r.tables.find((t) => t.title === 'Matrizes importadas')?.rows).toEqual([['Feixe › Intensidade', 2, 3], ['Feixe › Fundo', 2, 3]]);
    expect(r.notes.join(' ')).not.toMatch(/não importadas/);
  });

  test('dimensões que não batem com os valores: um quadrado ou uma coluna, com aviso', () => {
    const f = readOpj(matrixSample([], { r: 4, c: 4 }));
    expect(f.matrices[0].sheets[0].rows).toBe(0);
    const p = opjToProject(f, 'm.opj');
    const mx = p.items.find((i): i is MatrixItem => i.kind === 'matrix')!;
    expect([mx.sheets[0].rows, mx.sheets[0].cols]).toEqual([6, 1]);
    expect(p.items.find((i): i is ReportItem => i.kind === 'report')!.notes.join(' ')).toMatch(/linhas e colunas de Feixe Intensidade/);
  });

  test('imagem e contorno de uma matriz viram o mapa de cor da camada, ligado à aba', () => {
    const graph = graphWindow('Graph1', [{ rect: FRAME, x: [0, 10, 2], y: [-1, 1, 0.5], curves: [graphCurve(226, 1, 0)] }]);
    const p = opjToProject(readOpj(matrixSample(graph)), 'm.opj');
    const mx = p.items.find((i): i is MatrixItem => i.kind === 'matrix')!;
    const l = p.items.find((i): i is GraphItem => i.kind === 'graph')!.graph.layers[0];
    expect(l.series).toEqual([]);
    expect(l.map).toMatchObject({ ref: { sheet: mx.id, x: '', y: '', z: '' }, matrix: { sheet: mx.sheets[0].id }, levels: 10 });
    expect(l.xAxis).toMatchObject({ min: 0, max: 10 });
    const image = graphWindow('Graph1', [{ rect: FRAME, x: [1, 3, 1], y: [1, 5, 1], curves: [graphCurve(220, 2, 0)] }]);
    const p2 = opjToProject(readOpj(matrixSample(image)), 'm.opj');
    const mx2 = p2.items.find((i): i is MatrixItem => i.kind === 'matrix')!;
    const l2 = p2.items.find((i): i is GraphItem => i.kind === 'graph')!.graph.layers[0];
    expect(l2.map).toMatchObject({ matrix: { sheet: mx2.sheets[1].id }, levels: 0, smooth: false });
    expect(p2.items.find((i): i is ReportItem => i.kind === 'report')!.notes.join(' ')).not.toMatch(/ficaram de fora/);
  });
});

/**
 * Arquivos de teste do Altaxo com matrizes (fora do git; só para conferência local):
 * `OPJ_ALTAXO=/caminho/TestFiles npm test`. Os valores esperados são os dos testes do Altaxo.
 */
const altaxo = process.env.OPJ_ALTAXO;

describe.skipIf(!altaxo)('matrizes de arquivos reais (acervo do Altaxo)', () => {
  const read = (n: string) => readForeign(new Uint8Array(readFileSync(join(altaxo!, n))));
  test.each(['opj', 'opju'])('Matrix137x179.%s: dimensões, coordenadas e valores', (ext) => {
    const f = read(`Matrix137x179.${ext}`);
    expect(f.warnings).toEqual([]);
    const s = f.matrices[0].sheets[0];
    expect([f.matrices[0].name, s.cols, s.rows, s.x1, s.x2, s.y1, s.y2]).toEqual(['MBook1', 137, 179, 13, 21, 17, 37]);
    const at = (r: number, c: number) => s.values[r * s.cols + c];
    expect([at(0, 0), at(0, 1), at(0, 3), at(1, 0), at(3, 0)]).toEqual([0, 1, 3, 10, 30]);
    // no Fourier a linha 1 do arquivo (y = 17) fica embaixo
    const mx = opjToProject(f, 'm').items.find((i): i is MatrixItem => i.kind === 'matrix')!.sheets[0];
    expect([mx.name, mx.y1, mx.y2]).toEqual(['MSheet1', 17, 37]);
    expect(mx.values[(mx.rows - 1) * mx.cols + 1]).toBe(1);
  });

  test.each(['opj', 'opju'])('Matrix2x3OfDifferentTypes.%s: todos os tipos de número', (ext) => {
    const f = read(`Matrix2x3OfDifferentTypes.${ext}`);
    expect(f.matrices.map((m) => m.name).sort()).toEqual(['MByte', 'MChar', 'MComplex', 'MDouble', 'MLong', 'MReal', 'MShort', 'MULong', 'MUShort']);
    for (const m of f.matrices) expect([m.sheets[0].rows, m.sheets[0].cols, ...m.sheets[0].values]).toEqual([3, 2, 11, 12, 21, 22, 31, 32]);
  });

  test.each(['opj', 'opju'])('Matrix71x29.%s e OneWorksheetOneMatrix.%s', (ext) => {
    const a = read(`Matrix71x29.${ext}`).matrices[0].sheets[0];
    expect([a.cols, a.rows, a.values[0], a.values[2], a.values[71], a.values[3 * 71]]).toEqual([71, 29, 1, 3, 10, 30]);
    const f = read(`OneWorksheetOneMatrix.${ext}`);
    const b = f.matrices[0].sheets[0];
    expect([b.cols, b.rows, b.x1, b.x2, b.y1, b.y2]).toEqual([3, 5, 1, 3, 1, 5]);
    expect(b.values).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(f.sheets).toHaveLength(1);
  });
});

/** Pasta com projetos .opj de verdade (fora do git): `OPJ_AMOSTRAS=/caminho npm test`. */
const dir = process.env.OPJ_AMOSTRAS;

function findOpj(d: string, out: string[] = []): string[] {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) findOpj(p, out);
    else if (/\.opj$/i.test(n)) out.push(p);
  }
  return out;
}

describe.skipIf(!dir)('arquivos reais', () => {
  test('todos os .opj da pasta abrem e viram projeto', () => {
    const files = findOpj(dir!);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const r = readOpj(new Uint8Array(readFileSync(f)));
      expect(r.warnings, f).toEqual([]);
      opjToProject(r, f);
    }
  });
});
