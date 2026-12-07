import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseProject } from '../../src/core/fpj';
import { findItem, type GraphItem } from '../../src/core/project';
import { EmfPainter, windowsFont } from '../../src/plot/emf';
import { renderGraph, type Resolver } from '../../src/plot/render';

interface Rec { type: number; size: number; off: number; v: DataView }

/** Lê os registros e confere a moldura do arquivo: tamanhos múltiplos de 4, total e contagem do cabeçalho, EOF no fim. */
function records(bytes: Uint8Array): Rec[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Rec[] = [];
  for (let off = 0; off < bytes.length;) {
    const type = v.getUint32(off, true), size = v.getUint32(off + 4, true);
    expect(size % 4).toBe(0);
    expect(size).toBeGreaterThanOrEqual(8);
    expect(off + size).toBeLessThanOrEqual(bytes.length);
    out.push({ type, size, off, v: new DataView(bytes.buffer, bytes.byteOffset + off, size) });
    off += size;
  }
  const head = out[0];
  expect(head.type).toBe(1);
  expect(head.v.getUint32(40, true)).toBe(0x464d4520); // " EMF"
  expect(head.v.getUint32(48, true)).toBe(bytes.length);
  expect(head.v.getUint32(52, true)).toBe(out.length);
  expect(out[out.length - 1].type).toBe(14);
  return out;
}

const utf16 = (r: Rec, off: number, n: number) => String.fromCharCode(...Array.from({ length: n }, (_, i) => r.v.getUint16(off + 2 * i, true)));

describe('EMF', () => {
  test('cabeçalho: moldura em 0,01 mm a 96 dpi e um índice para cada objeto criado', () => {
    const p = new EmfPainter(400, 300);
    p.rect(0, 0, 400, 300, '#fff', null);
    p.polyline([0, 0, 10, 10], { color: '#f00', width: 1 });
    p.polyline([0, 0, 10, 10], { color: '#f00', width: 1 }); // mesma caneta: não cria outra
    const recs = records(p.toBytes());
    const h = recs[0].v;
    expect([h.getInt32(24, true), h.getInt32(28, true), h.getInt32(32, true), h.getInt32(36, true)]).toEqual([0, 0, 10583, 7938]);
    expect(recs.filter((r) => r.type === 95)).toHaveLength(1); // EXTCREATEPEN
    expect(recs.filter((r) => r.type === 39)).toHaveLength(1); // CREATEBRUSHINDIRECT
    expect(h.getUint16(56, true)).toBe(3); // 2 objetos + o índice 0
  });

  test('linha quebrada por NaN vira POLYPOLYLINE em unidades lógicas (20 por px)', () => {
    const p = new EmfPainter(100, 100);
    p.polyline([1, 2, 3, 4, NaN, NaN, 5, 6, 7, 8, 9, 10], { color: '#000', width: 1.5, dash: [6, 4], cap: 'round' });
    const recs = records(p.toBytes());
    const pen = recs.find((r) => r.type === 95)!.v;
    expect(pen.getUint32(28, true)).toBe(0x10000 | 7); // geométrica, ponta redonda, tracejado próprio
    expect(pen.getUint32(32, true)).toBe(30);
    expect([pen.getUint32(48, true), pen.getUint32(52, true), pen.getUint32(56, true)]).toEqual([2, 120, 80]);
    const pp = recs.find((r) => r.type === 7)!.v;
    expect([pp.getUint32(24, true), pp.getUint32(28, true), pp.getUint32(32, true), pp.getUint32(36, true)]).toEqual([2, 5, 2, 3]);
    expect([pp.getInt32(40, true), pp.getInt32(44, true)]).toEqual([20, 40]);
  });

  test('push gira os pontos e a fonte; o texto vai em UTF-16 com as larguras', () => {
    const p = new EmfPainter(200, 200);
    p.push(100, 50, -Math.PI / 2);
    p.circle(10, 0, 2, '#00f', null);
    p.pop();
    p.text('Δν (MHz)', 10, 20, { family: 'Helvetica', size: 12 }, '#000');
    p.push(50, 150, -Math.PI / 2);
    p.text('ab', 0, 0, { family: 'Times New Roman', size: 10, italic: true }, '#333');
    p.pop();
    const recs = records(p.toBytes());
    // centro (10, 0) girado −90° em torno de (100, 50) → (100, 40)
    const el = recs.find((r) => r.type === 42)!.v;
    expect([el.getInt32(8, true), el.getInt32(12, true), el.getInt32(16, true), el.getInt32(20, true)]).toEqual([1960, 760, 2040, 840]);
    const fonts = recs.filter((r) => r.type === 82);
    expect(utf16(fonts[0], 40, 5)).toBe('Arial');
    expect(fonts[0].v.getInt32(12, true)).toBe(-240);
    expect(fonts[1].v.getInt32(20, true)).toBe(900); // escapamento de 90°, anti-horário
    expect(fonts[1].v.getUint8(32)).toBe(1); // itálico
    const texts = recs.filter((r) => r.type === 84);
    expect(texts).toHaveLength(3); // a frase inteira + "a" e "b" girados, um por vez
    const t = texts[0];
    const n = t.v.getUint32(44, true), offString = t.v.getUint32(48, true), offDx = t.v.getUint32(72, true);
    expect(utf16(t, offString, n)).toBe('Δν (MHz)');
    expect([t.v.getInt32(36, true), t.v.getInt32(40, true)]).toEqual([200, 400]);
    const dx = Array.from({ length: n }, (_, i) => t.v.getInt32(offDx + 4 * i, true));
    expect(dx.reduce((a, b) => a + b, 0)).toBe(Math.round(p.measure('Δν (MHz)', { family: 'Helvetica', size: 12 }) * 20));
  });

  test('preenchimento translúcido vira a cor misturada com o branco; imagem indexada em DIB de 8 bits', () => {
    const p = new EmfPainter(100, 100);
    p.polygon([0, 0, 10, 0, 10, 10], '#000000', null, 0.25);
    p.image(10, 10, 30, 20, { width: 3, height: 2, pixels: new Uint8Array([0, 1, 2, 2, 1, 0]), palette: [[255, 0, 0], [0, 255, 0], [0, 0, 255]] });
    const recs = records(p.toBytes());
    const brush = recs.find((r) => r.type === 39)!.v;
    expect(brush.getUint32(16, true)).toBe(0xbfbfbf);
    const dib = recs.find((r) => r.type === 81)!;
    const offBmi = dib.v.getUint32(48, true), offBits = dib.v.getUint32(56, true);
    expect(dib.v.getInt32(offBmi + 4, true)).toBe(3);
    expect(dib.v.getUint16(offBmi + 14, true)).toBe(8);
    expect(dib.v.getUint8(offBmi + 40 + 2)).toBe(255); // 1ª cor da paleta em B, G, R: vermelho
    // de baixo para cima, linhas de 4 bytes
    expect(Array.from({ length: 8 }, (_, i) => dib.v.getUint8(offBits + i))).toEqual([2, 1, 0, 0, 0, 1, 2, 0]);
    expect([dib.v.getInt32(72, true), dib.v.getInt32(76, true)]).toEqual([600, 400]);
  });

  test('recorte abre e fecha com SaveDC/RestoreDC, e os objetos são escolhidos de novo depois', () => {
    const p = new EmfPainter(100, 100);
    p.clip(10, 10, 50, 50);
    p.rect(0, 0, 5, 5, '#f00', null);
    p.unclip();
    p.rect(0, 0, 5, 5, '#f00', null);
    const types = records(p.toBytes()).map((r) => r.type);
    expect(types.filter((t) => t === 33)).toHaveLength(1);
    expect(types.filter((t) => t === 34)).toHaveLength(1);
    expect(types.filter((t) => t === 37).length).toBe(4); // caneta nula e pincel, antes e depois do recorte
  });

  test('fontes do Windows', () => {
    expect(windowsFont('Helvetica')).toBe('Arial');
    expect(windowsFont('"Times New Roman", serif')).toBe('Times New Roman');
    expect(windowsFont('Menlo')).toBe('Courier New');
    expect(windowsFont('Calibri')).toBe('Calibri');
  });

  test('um gráfico inteiro do exemplo', () => {
    const project = parseProject(readFileSync('exemplos/ressonancia.fpj', 'utf8'));
    const g = project.items.find((i): i is GraphItem => i.kind === 'graph')!;
    const resolve: Resolver = (s) => {
      if (s.data) return s.data;
      const sheet = s.ref && findItem(project, s.ref.sheet, 'sheet');
      const col = (id?: string | null) => (id ? sheet?.columns.find((c) => c.id === id) : undefined);
      const y = col(s.ref?.y);
      if (!y) return null;
      return { x: col(s.ref?.x)?.values ?? y.values.map((_, i) => i + 1), y: y.values, yErr: null, xErr: null };
    };
    const p = new EmfPainter(g.graph.width, g.graph.height);
    renderGraph(g.graph, p, resolve);
    const recs = records(p.toBytes());
    expect(recs.filter((r) => r.type === 42).length).toBeGreaterThan(100); // os pontos
    const words = recs.filter((r) => r.type === 84).map((t) => utf16(t, t.v.getUint32(48, true), t.v.getUint32(44, true)));
    expect(words).toContain('Dessintonia (MHz)');
  });
});
