import { describe, expect, test } from 'vitest';
import { opjToProject } from '../../src/core/opj';
import { lz4, readForeign, readOpju } from '../../src/core/opju';
import type { GraphItem, MatrixItem, ReportItem, Sheet } from '../../src/core/project';

// ---------------------------------------------------------------- codificadores sintéticos
// Escrevem o formato como o outro programa escreve, para os testes não dependerem de arquivos
// de usuários.

const enc = new TextEncoder();

function leb(n: number): number[] {
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
}

/** Fichas: 01–7f = bytes literais; 80–bf = 3+ zeros; c0–ff = 3+ cópias do byte seguinte. */
function tokens(data: number[]): number[] {
  const out: number[] = [];
  let lit: number[] = [];
  const flush = () => { while (lit.length) { const k = lit.splice(0, 0x7f); out.push(k.length, ...k); } };
  for (let i = 0; i < data.length;) {
    let j = i;
    while (j < data.length && data[j] === data[i] && j - i < 66) j++;
    const run = j - i;
    if (run >= 3) {
      flush();
      if (data[i] === 0) out.push(0x80 + run - 3);
      else out.push(0xc0 + run - 3, data[i]);
      i = j;
    } else lit.push(data[i++]);
  }
  flush();
  return out;
}

/** Registro `80 <tamanho> <fichas>` seguido do texto final (zero sozinho se vazio; nada se null). */
function record(data: Uint8Array, tail: string | null = ''): number[] {
  const t = tokens([...data]);
  const end = tail === null ? [] : tail ? tokens([...enc.encode(tail), 0]) : [0];
  return [0x80, ...leb(t.length), ...t, ...end];
}

function bytes(size: number, fill: (v: DataView, b: Uint8Array) => void): Uint8Array {
  const b = new Uint8Array(size);
  fill(new DataView(b.buffer), b);
  return b;
}
const putStr = (b: Uint8Array, o: number, s: string) => b.set(enc.encode(s), o);

/** FPC (Burtscher 2007) com tabelas de 4096 entradas, como o decodificador espera. */
function fpcEncode(values: number[]): number[] {
  const M = (1n << 64n) - 1n;
  const fcm = new Array<bigint>(4096).fill(0n), dfcm = new Array<bigint>(4096).fill(0n);
  let h = 0, d = 0, last = 0n;
  const out: number[] = [];
  let pairAt = -1;
  const dv = new DataView(new ArrayBuffer(8));
  values.forEach((x, j) => {
    dv.setFloat64(0, x, true);
    const bits = dv.getBigUint64(0, true);
    const r1 = bits ^ fcm[h], r2 = bits ^ ((last + dfcm[d]) & M);
    const useD = r2 < r1;
    const r = useD ? r2 : r1;
    let size = 0;
    while (size < 8 && r >> BigInt(8 * size) !== 0n) size++;
    if (size === 4) size = 5;
    const code = (size >= 5 ? size - 1 : size) | (useD ? 8 : 0);
    if ((j & 1) === 0) { pairAt = out.length; out.push(code); } else out[pairAt] |= code << 4;
    for (let k = 0; k < size; k++) out.push(Number((r >> BigInt(8 * k)) & 0xffn));
    fcm[h] = bits;
    h = Number((BigInt(h << 6) ^ (bits >> 48n)) & 0xfffn);
    const delta = (bits - last) & M;
    dfcm[d] = delta;
    d = Number((BigInt(d << 2) ^ (delta >> 40n)) & 0xfffn);
    last = bits;
  });
  return out;
}

/** Double só com os `k` bytes altos: marcador 8 + 9k e os bytes (do menos ao mais alto). */
function compact(x: number, k: number): number[] {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x, true);
  return [8 + 9 * k, ...Array.from({ length: k }, (_, i) => dv.getUint8(8 - k + i))];
}

/** LZ4 só com literais (um bloco válido). */
function lz4Literal(data: number[]): number[] {
  const n = data.length;
  const out = [Math.min(15, n) << 4];
  if (n >= 15) { let rest = n - 15; while (rest >= 255) { out.push(255); rest -= 255; } out.push(rest); }
  return [...out, ...data];
}

/** Parte comprimida: `05 01 <tamanho> <método> <u32 tamanho aberto> <LZ4>`. */
function chunk(data: number[]): number[] {
  const z = lz4Literal(data);
  const n = data.length;
  return [0x05, 0x01, ...leb(4 + z.length), 0x00, n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24, ...z];
}

/** Cabeçalho de um conjunto de dados (147 bytes, como no .opj); o zero final do registro separa os valores. */
function datasetHeader(name: string, rows: number, width: number): Uint8Array {
  return bytes(0x93, (v, b) => {
    v.setUint16(0x16, 0x6001, true);
    v.setInt32(0x19, rows, true);
    v.setInt32(0x1d, 0, true);
    v.setInt32(0x21, rows, true);
    b[0x3d] = width;
    putStr(b, 0x58, name);
  });
}

/** Coluna numérica: um trecho FPC com todos os valores. */
function numericDataset(name: string, values: number[]): number[] {
  const n = values.length;
  return [...record(datasetHeader(name, n, 8)), 0x05, ...leb(n), ...leb(2 * n - 1), 0x0c, ...fpcEncode(values), 0, 0, 0, 0];
}

/** Coluna numérica com um valor repetido em todas as linhas. */
function constantDataset(name: string, x: number, n: number): number[] {
  return [...record(datasetHeader(name, n, 8)), 0x05, ...leb(n), ...leb(2 * n), ...compact(x, 2), 0, 0, 0, 0];
}

/** Coluna de texto e número no formato de 2018: "abc", 2.5, "xy". */
function textNumericDataset(name: string): number[] {
  const text = (s: string) => [0xff, 0xff, 1, 1, 1, s.length, ...enc.encode(s)];
  return [...record(datasetHeader(name, 3, 10)), 0x05, 3,
    ...text('abc'), 0x00, 0x00, ...compact(2.5, 2), ...text('xy'), 0xce, 0xfa, 0, 0, 0, 0];
}

/** Cabeçalho de janela: nome em 0x02, tamanho da página em 0x23/0x25, modelo em 0x45. */
function windowHeader(name: string, template: string, label = ''): number[] {
  return record(bytes(0xc3, (v, b) => {
    putStr(b, 0x02, name);
    v.setInt16(0x23, 6432, true);
    v.setInt16(0x25, 4923, true);
    putStr(b, 0x45, template);
  }), label);
}

const sheetHeader = (name: string) => record(bytes(0x169, (_, b) => { b[0x02] = 0x5e; b[0x20] = 1; }), name);

/**
 * Coluna da planilha (papel em 0x11, nome em 0x12) e o campo que a fecha: metadados (`01 00 0a`,
 * como em 2018) e o nome longo; sem nome longo, `00 00` (como nas versões mais novas).
 */
function columnRecord(name: string, role: number, longName = '', imported = false): number[] {
  const out = record(bytes(0x203, (_, b) => { b[0x11] = role; putStr(b, 0x12, name); b[0x40] = 7; }), null);
  if (!longName) return [...out, 0x00, 0x00];
  const t = tokens([...enc.encode(longName), 0]);
  const field = [0x0a, t.length, ...t, 0x0a, 0x00];
  if (!imported) return [...out, 0x01, 0x00, ...field];
  // coluna importada: XML do arquivo de origem, com um tamanho declarado menor que o real
  const xml = [0x01, 0x07, ...enc.encode('TREE<OriginStorage><ImportFile>C:\\dados.txt</ImportFile></OriginStorage>'), 0, 0];
  return [...out, ...leb(xml.length - 17), ...xml, ...field];
}

function layerRecord(): number[] {
  return record(bytes(0x169, (v) => {
    v.setFloat64(0x0f, 0, true); v.setFloat64(0x17, 10, true); v.setFloat64(0x1f, 2, true);
    v.setFloat64(0x3a, -1, true); v.setFloat64(0x42, 1, true); v.setFloat64(0x4a, 0.5, true);
    v.setInt16(0x71, 1000, true); v.setInt16(0x73, 500, true); v.setInt16(0x75, 6000, true); v.setInt16(0x77, 4000, true);
  }));
}

function curveRecord(y: number, x: number, type = 200): number[] {
  return record(bytes(0x1e0, (v, b) => {
    v.setUint16(0x04, y, true);
    v.setUint16(0x23, x, true);
    b[0x4c] = type;
    b[0x11] = 1;
    v.setUint16(0x15, 1000, true);
  }));
}

function sample(compressGraph = false): Uint8Array {
  const pre = [...enc.encode('CPYUA 4.3268 195\n'), 1, 2, 3, 4, 5, 6, 7, ...enc.encode('PrvwOPJU'), 0, 0, 0, 0, 0, 0, 0, 0];
  const global = [4, 0, 0, 0, 0x0a, 9, 9, 9, 9, 0x0a, 0, 0, 0, 0, 0x0a];
  const xs = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5];
  const data = [
    ...numericDataset('Book1_A', xs),
    ...numericDataset('Book1_B', xs.map((x) => Math.sin(x) * 1e-3 + 1 / 3)),
    ...constantDataset('Book1_C', 2.5, 10),
    ...textNumericDataset('Book1_D'),
    0x0a, 0x00,
  ];
  const graph = [...windowHeader('Graph1', 'LINE'), ...layerRecord(), ...curveRecord(2, 1)];
  const windows = [
    ...windowHeader('Book1', 'ORIGIN', 'Medidas\r\ndados.txt'),
    ...sheetHeader('Ensaio'),
    // gráfico embutido na aba antes das colunas (como as sparklines): não vira gráfico do projeto
    ...windowHeader('sparkline1', 'Sparkline'), ...layerRecord(), ...curveRecord(1, 0),
    ...columnRecord('A', 3, 'Tempo\r\ns'),
    ...columnRecord('B', 0, 'Sinal\r\nmV\r\nfiltro ligado', true),
    ...columnRecord('C', 2),
    ...columnRecord('D', 4),
    ...(compressGraph ? chunk(graph) : graph),
  ];
  return Uint8Array.from([...pre, ...global, ...data, ...windows]);
}

// ---------------------------------------------------------------- testes

describe('leitor de .opju', () => {
  test('LZ4: literais e cópia que se sobrepõe', () => {
    const src = Uint8Array.from([0x44, ...enc.encode('abcd'), 4, 0, 0x10, ...enc.encode('e')]);
    expect(new TextDecoder().decode(lz4(src, 0, src.length, 13)!)).toBe('abcdabcdabcde');
    expect(lz4(src, 0, src.length, 99)).toBeNull();
  });

  test('lê valores (FPC, constantes, texto e número), papéis e nomes longos', () => {
    const f = readOpju(sample());
    expect(f.warnings).toEqual([]);
    expect(f.sheets).toHaveLength(1);
    const s = f.sheets[0];
    expect(s).toMatchObject({ book: 'Book1', bookLabel: 'Medidas', sheetName: 'Ensaio' });
    const [a, b, c, d] = s.columns;
    expect(a).toMatchObject({ name: 'A', role: 'X', longName: 'Tempo', units: 's', values: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5] });
    expect(b).toMatchObject({ role: 'Y', longName: 'Sinal', units: 'mV', comment: 'filtro ligado' });
    b.values.forEach((y, i) => expect(y).toBe(Math.sin(a.values[i]) * 1e-3 + 1 / 3));
    expect(c).toMatchObject({ role: 'yErr', values: new Array(10).fill(2.5) });
    expect(d.role).toBe('L');
    expect(d.values).toEqual([NaN, 2.5, NaN]);
    expect(d.text).toEqual(['abc', '', 'xy']);
  });

  test('gráfico: camada, eixos e curva; o gráfico embutido na aba fica de fora', () => {
    for (const compressed of [false, true]) {
      const f = readOpju(sample(compressed));
      expect(f.graphs.map((g) => g.name)).toEqual(['Graph1']);
      const [layer] = f.graphs[0].layers;
      expect(layer.rect).toEqual({ left: 1000, top: 500, right: 6000, bottom: 4000 });
      expect([layer.x.min, layer.x.max, layer.x.step, layer.y.min, layer.y.max]).toEqual([0, 10, 2, -1, 1]);
      expect(layer.curves.map((c) => [c.type, c.y, c.x])).toEqual([[200, 'Book1_B', 'Book1_A']]);
    }
  });

  test('vira projeto do Fourier, com aviso de formato novo no relatório', () => {
    const p = opjToProject(readForeign(sample()), 'ensaio.opju');
    const sheet = p.items.find((i) => i.kind === 'sheet') as Sheet;
    expect(sheet.columns.map((c) => c.role)).toEqual(['X', 'Y', 'yErr', 'L']);
    const graph = p.items.find((i) => i.kind === 'graph') as GraphItem;
    expect(graph.graph.layers[0].series).toHaveLength(1);
    const report = p.items.find((i) => i.kind === 'report') as ReportItem;
    expect(report.notes.join(' ')).toMatch(/formato novo/);
  });

  test('arquivo cortado ou estranho: erro claro ou aviso, sem travar', () => {
    expect(() => readOpju(enc.encode('CPYUA 4.3268 195\nnada aqui'))).toThrow(/cabeçalho/);
    const full = sample();
    const f = readOpju(full.subarray(0, full.length - 30));
    expect(f.sheets[0].columns.length).toBe(4);
    expect(() => readForeign(enc.encode('x y\n1 2\n'))).toThrow();
  });
});

// ---------------------------------------------------------------- matrizes

/** Camada da janela de matriz (colunas em 0x2b, linhas em 0x52, aba em 0xd2) e as anotações X1…Y2 (número no texto do 2º registro). */
function matrixLayerRecords(rows: number, cols: number, name: string, c: Record<'X1' | 'X2' | 'Y1' | 'Y2', number>): number[] {
  const out = record(bytes(0x169, (v, b) => { v.setUint16(0x2b, cols, true); v.setUint16(0x52, rows, true); putStr(b, 0xd2, name); }));
  for (const [k, x] of Object.entries(c)) out.push(...record(bytes(0x70, (_, b) => putStr(b, 0x46, k))), ...record(bytes(0x30, (_, b) => { b[0x04] = 24; }), String(x)));
  return out;
}

function matrixSample(): Uint8Array {
  const pre = [...enc.encode('CPYUA 4.3268 195\n'), 1, 2, 3, 4, 5, 6, 7, ...enc.encode('PrvwOPJU'), 0, 0, 0, 0, 0, 0, 0, 0];
  const global = [4, 0, 0, 0, 0x0a, 9, 9, 9, 9, 0x0a, 0, 0, 0, 0, 0x0a];
  const data = [...numericDataset('MBook1', [1, 2, 3, 4, 5, 6]), 0x0a, 0x00];
  const windows = [
    ...windowHeader('MBook1', 'Matrix', 'Feixe'),
    ...matrixLayerRecords(2, 3, 'Intensidade', { X1: 0, X2: 10, Y1: -1, Y2: 1 }),
    ...windowHeader('Graph1', 'Contour'), ...layerRecord(), ...curveRecord(1, 0, 226),
  ];
  return Uint8Array.from([...pre, ...global, ...data, ...windows]);
}

describe('matrizes de .opju', () => {
  test('lê valores, linhas, colunas e coordenadas; o contorno vira o mapa da matriz', () => {
    const f = readOpju(matrixSample());
    expect(f.warnings).toEqual([]);
    expect(f.matrices[0]).toMatchObject({ name: 'MBook1', label: 'Feixe' });
    expect(f.matrices[0].sheets[0]).toEqual({ name: 'Intensidade', values: [1, 2, 3, 4, 5, 6], rows: 2, cols: 3, x1: 0, x2: 10, y1: -1, y2: 1 });
    expect(f.graphs[0].layers[0].curves.map((c) => [c.type, c.y])).toEqual([[226, 'MBook1']]);
    const p = opjToProject(f, 'm.opju');
    const mx = p.items.find((i): i is MatrixItem => i.kind === 'matrix')!;
    expect([...mx.sheets[0].values]).toEqual([4, 5, 6, 1, 2, 3]);
    const l = p.items.find((i): i is GraphItem => i.kind === 'graph')!.graph.layers[0];
    expect(l.map).toMatchObject({ ref: { sheet: mx.id }, matrix: { sheet: mx.sheets[0].id } });
  });
});
