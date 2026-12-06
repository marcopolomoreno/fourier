import { describe, expect, test } from 'vitest';
import { clearCellStyles, newProject, newSheet, styleCells } from '../../src/core/project';
import { parseProject, serialize } from '../../src/core/fpj';
import { sheetToPdf } from '../../src/plot/sheetpdf';

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

function sheet() {
  const p = newProject();
  const s = newSheet(p, 'Notas', 2);
  p.items.push(s);
  s.columns[0].values = [6.3, 5.8, 9.6];
  s.columns[1].values = [1, 2, 3];
  return { p, s };
}

describe('estilo de célula', () => {
  test('cada célula da mesma coluna tem a sua cor; negrito é separado da cor', () => {
    const { s } = sheet();
    const c = s.columns[0];
    styleCells(c, 0, 0, { color: '#0000ff' });
    styleCells(c, 1, 1, { color: '#ff0000' });
    styleCells(c, 1, 2, { bold: true });
    expect(c.styles).toEqual({ 0: { color: '#0000ff' }, 1: { color: '#ff0000', bold: true }, 2: { bold: true } });
    styleCells(c, 1, 1, { bold: false });
    expect(c.styles![1]).toEqual({ color: '#ff0000' });
  });

  test('tirar tudo apaga a entrada e, sem nenhuma, o campo', () => {
    const { s } = sheet();
    const c = s.columns[0];
    styleCells(c, 0, 2, { color: '#ff0000', bold: true });
    clearCellStyles(c, 0, 1);
    expect(Object.keys(c.styles!)).toEqual(['2']);
    clearCellStyles(c, 2, 2);
    expect(c.styles).toBeUndefined();
    styleCells(c, 0, 1, { color: null }); // nada a tirar
    expect(c.styles).toBeUndefined();
  });

  test('vai e volta no .fpj; projetos sem estilo continuam iguais', () => {
    const { p, s } = sheet();
    expect(serialize(p)).not.toContain('styles');
    styleCells(s.columns[0], 1, 1, { color: '#ff0000', bold: true });
    const back = parseProject(serialize(p)).items[0] as typeof s;
    expect(back.columns[0].styles?.[1]).toEqual({ color: '#ff0000', bold: true });
    expect(back.columns[1].styles).toBeUndefined();
  });

  test('desfazer (cópia profunda) não compartilha o estilo', () => {
    const { s } = sheet();
    styleCells(s.columns[0], 0, 0, { bold: true });
    const copy = structuredClone(s);
    styleCells(s.columns[0], 0, 0, { bold: false });
    expect(copy.columns[0].styles?.[0]).toEqual({ bold: true });
  });

  test('PDF: cor e negrito de cada célula', async () => {
    const { s } = sheet();
    styleCells(s.columns[0], 0, 0, { color: '#0000ff' });
    styleCells(s.columns[0], 1, 1, { color: '#ff0000' });
    styleCells(s.columns[1], 2, 2, { bold: true });
    const out = latin1(await sheetToPdf(s, { grid: true, rowNumbers: false, orientation: 'auto', format: (v) => String(v) }).toBytes(false));
    expect(out).toMatch(/0 0 1 rg \(6\.3\) Tj/); // azul
    expect(out).toMatch(/1 0 0 rg \(5\.8\) Tj/); // vermelho
    expect(out).toMatch(/0 0 0 rg \(9\.6\) Tj/); // sem estilo: preto
    // a fonte de cada texto: /Fn do operador de texto → objeto da fonte
    const fontOf = (txt: string) => {
      const ref = new RegExp(`/(F\\d+) [\\d.]+ Tf [^\\n]*\\(${txt}\\) Tj`).exec(out)![1];
      const obj = new RegExp(`/${ref} (\\d+) 0 R`).exec(out)![1];
      return new RegExp(`\\n${obj} 0 obj\\n<< /Type /Font /Subtype /Type1 /BaseFont /([\\w-]+)`).exec(out)![1];
    };
    expect(fontOf('3')).toBe('Helvetica-Bold');
    expect(fontOf('2')).toBe('Helvetica');
  });
});
