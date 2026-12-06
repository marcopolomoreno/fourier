import { describe, expect, test } from 'vitest';
import { inflateSync } from 'node:zlib';
import { newProject, newSheet } from '../../src/core/project';
import { writeNumber } from '../../src/core/numformat';
import { sheetToPdf, type SheetPdfOptions } from '../../src/plot/sheetpdf';
import { PdfPainter } from '../../src/plot/pdf';

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const opts: SheetPdfOptions = {
  grid: true, rowNumbers: false, orientation: 'auto',
  format: (v, f) => (f ? writeNumber(v, f) : String(v)).replace('.', ','),
};

function sheetWith(rows: number, ncols = 2) {
  const p = newProject();
  const s = newSheet(p, 'Notas', ncols);
  s.columns.forEach((c, k) => { c.values = Array.from({ length: rows }, (_, r) => r + 1 + k / 10); });
  return s;
}

/** Confere que o xref aponta para cada objeto. */
function checkXref(s: string) {
  const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
  const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((off, i) => expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  return offsets.length;
}

describe('planilha em PDF', () => {
  test('uma página A4 em retrato, com nomes longos, unidades e números com a vírgula', async () => {
    const s = sheetWith(3);
    s.columns[0].longName = 'Tempo';
    s.columns[0].units = 's';
    s.columns[1].format = { kind: 'decimals', digits: 2 };
    const p = sheetToPdf(s, opts);
    const out = latin1(await p.toBytes(false));
    expect(p.pageCount).toBe(1);
    expect(out).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(out).toContain('(Tempo) Tj');
    expect(out).toContain('(s) Tj'); // unidade sem parênteses
    expect(out).not.toContain('(A) Tj'); // sem o nome curto
    expect(out).toContain('/Helvetica-Bold');
    expect(out).toContain('0.976 0.976 0.773 rg'); // fundo amarelo claro do cabeçalho
    expect(out).toContain('(1,10) Tj'); // coluna B com 2 casas
    expect(out).toContain('(P\\341gina 1 de 1) Tj');
    checkXref(out);
  });

  test('sem nome longo nem unidade, o cabeçalho cai para o nome curto; só unidade vira o título', async () => {
    const s = sheetWith(1);
    s.columns[1].units = 'RA';
    const out = latin1(await sheetToPdf(s, opts).toBytes(false));
    expect(out).toContain('(A) Tj');
    expect(out).toContain('(RA) Tj');
    expect(out).not.toContain('(B) Tj');
  });

  test('colunas de rótulo saem como texto, células vazias ficam em branco', async () => {
    const p0 = newProject();
    const s = newSheet(p0, 'Turma', 2);
    s.columns[0].role = 'L';
    s.columns[0].values = [NaN, NaN];
    s.columns[0].text = ['Ana', 'Beto'];
    s.columns[1].values = [7.5];
    const out = latin1(await sheetToPdf(s, opts).toBytes(false));
    expect(out).toContain('(Ana) Tj');
    expect(out).toContain('(Beto) Tj');
    expect(out).toContain('(7,5) Tj');
  });

  test('muitas linhas: várias páginas, cabeçalho repetido, xref válido', async () => {
    const s = sheetWith(120);
    s.columns[0].longName = 'Medida';
    const p = sheetToPdf(s, opts);
    expect(p.pageCount).toBeGreaterThan(2);
    const out = latin1(await p.toBytes(false));
    expect(out).toContain(`/Count ${p.pageCount}`);
    expect(out.match(/\(Medida\) Tj/g)!.length).toBe(p.pageCount);
    expect(out).toContain(`(P\\341gina ${p.pageCount} de ${p.pageCount}) Tj`);
    expect(out).toContain('(120) Tj');
    // 5 objetos fixos + fontes + (página, conteúdo) de cada página além da primeira
    const fonts = (out.match(/\/Type \/Font /g) ?? []).length;
    expect(checkXref(out)).toBe(5 + fonts + 2 * (p.pageCount - 1));
  });

  test('colunas demais para a folha: paisagem e, se ainda não couber, faixas de colunas', async () => {
    const wide = sheetWith(5, 6);
    wide.columns.forEach((c) => { c.longName = 'Coluna comprida de teste'; });
    const land = sheetToPdf(wide, opts);
    expect(latin1(await land.toBytes(false))).toContain('/MediaBox [0 0 841.89 595.28]');
    const huge = sheetWith(5, 14);
    huge.columns.forEach((c) => { c.longName = 'Coluna comprida de teste'; });
    const p = sheetToPdf(huge, opts);
    expect(p.pageCount).toBeGreaterThan(1);
    checkXref(latin1(await p.toBytes(false)));
  });

  test('orientação escolhida vale mesmo quando cabe, e números das linhas são opcionais', async () => {
    const s = sheetWith(3);
    const out = latin1(await sheetToPdf(s, { ...opts, orientation: 'landscape', rowNumbers: true }).toBytes(false));
    expect(out).toContain('/MediaBox [0 0 841.89 595.28]');
    expect(out).toContain('(3) Tj');
    expect(latin1(await sheetToPdf(s, { ...opts, grid: false }).toBytes(false))).not.toContain(' 0.5 w');
  });

  test('planilha vazia gera uma página válida; compressão preserva o conteúdo', async () => {
    const p = sheetToPdf(sheetWith(0), opts);
    expect(p.pageCount).toBe(1);
    const z = latin1(await p.toBytes(true));
    expect(z).toContain('/Filter /FlateDecode');
    const len = Number(/\/Length (\d+) \/Filter/.exec(z)![1]);
    const start = z.indexOf('stream\n') + 7;
    const raw = Uint8Array.from(z.slice(start, start + len), (c) => c.charCodeAt(0));
    expect(inflateSync(raw).toString('latin1')).toBe(p.content());
  });

  test('PdfPainter: uma página só continua com 5 objetos fixos', async () => {
    const p = new PdfPainter(100, 100);
    expect(p.pageCount).toBe(1);
    p.newPage();
    expect(p.pageCount).toBe(2);
    const out = latin1(await p.toBytes(false));
    expect(out).toContain('/Kids [3 0 R 6 0 R] /Count 2');
    checkXref(out);
  });
});
