import { describe, expect, test } from 'vitest';
import { columnStyles, gridStyles } from '../../src/core/opjgrid';
import { opjToProject, type OpjFile } from '../../src/core/opj';
import type { Sheet } from '../../src/core/project';

// bytes de um bloco de grade: nome da classe, número de registros, registros e o rodapé com a 1ª linha de dados
const u16 = (n: number) => [n & 255, (n >> 8) & 255];
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** Registro: faixa, máscara e campos (cor COLORREF, peso da fonte). */
function rec(r0: number, c0: number, r1: number, c1: number, o: { flag?: boolean; color?: number; weight?: number; newClass?: boolean } = {}): number[] {
  const mask = (o.flag ? 1 : 0) | (o.color !== undefined ? 0x20 : 0) | (o.weight !== undefined ? 0x200 : 0);
  const out = [...u32(r0), ...u32(c0), ...u32(r1), ...u32(c1), ...u16(6), ...u32(mask)];
  if (o.flag) out.push(...u32(1));
  if (o.color !== undefined) out.push(...u32(o.color));
  if (o.weight !== undefined) {
    out.push(...(o.newClass ? [0xff, 0xff, 0, 0, ...u16(7), ...ascii('CGXFont')] : u16(0x800a)));
    out.push(...u16(2), ...u32(0x40), ...u16(o.weight));
  }
  return [...out, ...new Array(8).fill(0)];
}
function grid(records: number[][], firstRow = 5): Uint8Array {
  const tail = [...u32(0), ...u32(7), ...u32(4), ...u32(0), ...u32(4), ...u32(firstRow), ...u32(4), ...u32(1), ...u32(0), ...u32(8), ...new Array(44).fill(0)];
  return new Uint8Array([
    ...ascii('\0\0CGXStylesMap'), ...new Array(30).fill(7), ...ascii('CGXSpanCellPool'), 1, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff,
    ...u32(records.length), ...records.flat(), ...tail,
  ]);
}
const BLUE = 0x00ff0000, RED = 0x000000ff; // COLORREF: R no byte baixo

describe('estilo das células do .opj', () => {
  test('lê faixas com cor e negrito, e a 1ª linha de dados', () => {
    const g = gridStyles(grid([
      rec(5, 3, 5, 3, { flag: true, color: BLUE }),
      rec(5, 8, 5, 9, { flag: true, color: BLUE, weight: 700, newClass: true }),
      rec(6, 4, 9, 4, { color: RED }),
      rec(6, 5, 9, 5, { weight: 400 }),
    ]));
    expect(g.firstRow).toBe(5);
    expect(g.ranges).toEqual([
      { r0: 5, c0: 3, r1: 5, c1: 3, color: '#0000ff' },
      { r0: 5, c0: 8, r1: 5, c1: 9, color: '#0000ff', bold: true },
      { r0: 6, c0: 4, r1: 9, c1: 4, color: '#ff0000' },
      { r0: 6, c0: 5, r1: 9, c1: 5, bold: false },
    ]);
  });

  test('a linha da grade vira a linha de dados pela 1ª linha de dados do arquivo', () => {
    const ranges = [{ r0: 4, c0: 2, r1: 5, c1: 2, color: '#ff0000' }];
    expect(columnStyles({ ranges, firstRow: 4 }, 2, 10)).toEqual({ 0: { color: '#ff0000' }, 1: { color: '#ff0000' } });
    expect(columnStyles({ ranges, firstRow: 5 }, 2, 10)).toEqual({ 0: { color: '#ff0000' } });
    expect(columnStyles({ ranges, firstRow: 4 }, 3, 10)).toBeUndefined();
    expect(columnStyles({ ranges, firstRow: null }, 2, 10)).toBeUndefined();
  });

  test('a última faixa vence, e preto ou peso normal desfazem', () => {
    const g = gridStyles(grid([
      rec(5, 1, 9, 1, { color: RED, weight: 700 }),
      rec(7, 1, 8, 1, { color: 0, weight: 400 }),
    ]));
    const s = columnStyles(g, 1, 5)!;
    expect(s[0]).toEqual({ color: '#ff0000', bold: true });
    expect(s[2]).toBeUndefined();
    expect(s[3]).toBeUndefined();
    expect(s[4]).toEqual({ color: '#ff0000', bold: true });
  });

  test('linhas além dos dados e blocos sem registros ficam de fora', () => {
    expect(columnStyles(gridStyles(grid([rec(5, 1, 500, 1, { color: BLUE })])), 1, 3)).toEqual({ 0: { color: '#0000ff' }, 1: { color: '#0000ff' }, 2: { color: '#0000ff' } });
    expect(gridStyles(grid([]))).toEqual({ ranges: [], firstRow: null });
    expect(gridStyles(new Uint8Array([1, 2, 3]))).toEqual({ ranges: [], firstRow: null });
  });

  test('registro desconhecido (máscara que não se conhece) não gera estilo nem erro', () => {
    const bad = rec(5, 1, 5, 1, { color: BLUE });
    bad[18] = 0x44; // máscara com bit desconhecido
    expect(gridStyles(grid([bad])).ranges).toEqual([]);
  });

  test('as cores e o negrito chegam à coluna do projeto', () => {
    const f: OpjFile = {
      versionLine: 'CPYA 4.2946 161#', graphs: [], matrices: [], warnings: [],
      sheets: [{
        book: 'Book1', bookLabel: '', sheetName: '', columns: [
          { name: 'A', dataset: 'Book1_A', role: 'X', values: [1, 2], longName: 'x', units: '', comment: '' },
          { name: 'B', dataset: 'Book1_B', role: 'Y', values: [3, 4], longName: 'y', units: '', comment: '', styles: { 1: { color: '#ff0000', bold: true } } },
        ],
      }],
    };
    const sheet = opjToProject(f, 'a.opj').items.find((i): i is Sheet => i.kind === 'sheet')!;
    expect(sheet.columns[0].styles).toBeUndefined();
    expect(sheet.columns[1].styles).toEqual({ 1: { color: '#ff0000', bold: true } });
  });
});
