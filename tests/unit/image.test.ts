import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nonlinearFit } from '../../src/core/fit/nonlinear';
import { modelById } from '../../src/core/fit/models';
import {
  autoBin, bin, decodeImage, decodePng, decodeTiff, FALSE_COLOR, fromRgba, gridPeak, gridProfile, imageKind,
  intensity, looksFalseColor, lzwDecode, paletteInverse, saturatedCount, type Raster,
} from '../../src/core/image';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

// ---------------------------------------------------------------- codificadores só para os testes

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  new DataView(out.buffer).setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out; // o leitor não confere o CRC
}

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/**
 * PNG com as linhas dadas (bytes já empacotados, sem o byte de filtro): cada linha recebe o filtro
 * `filter(r)` (0–4), aplicado aqui de verdade.
 */
async function png(w: number, h: number, bits: number, type: number, rows: Uint8Array[], filter: (r: number) => number, extra: Uint8Array[] = [], interlace = 0): Promise<Uint8Array> {
  const head = new Uint8Array(13);
  const v = new DataView(head.buffer);
  v.setUint32(0, w); v.setUint32(4, h);
  head.set([bits, type, 0, 0, interlace], 8);
  const spp = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  const bpp = Math.max(1, (spp * bits) >> 3);
  const filtered = rows.map((row, r) => {
    const f = filter(r), prev = r > 0 ? rows[r - 1] : new Uint8Array(row.length);
    const out = new Uint8Array(row.length + 1);
    out[0] = f;
    for (let i = 0; i < row.length; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      out[i + 1] = (row[i] - pred) & 255;
    }
    return out;
  });
  return concat([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...extra, chunk('IDAT', await zlib(concat(filtered))), chunk('IEND', new Uint8Array(0))]);
}

/** TIFF com uma lista de etiquetas (SHORT ou LONG) e os blocos de dados. */
function tiff(le: boolean, tags: [number, number[], (3 | 4)?][], blocks: Uint8Array[], offsetsTag: number, countsTag: number): Uint8Array {
  const all: [number, number[], number][] = tags.map(([t, v, ty]) => [t, v, ty ?? 3]);
  // os dados vão depois do cabeçalho; os valores longos das etiquetas, depois dos dados
  let at = 8;
  const offs: number[] = [];
  for (const b of blocks) { offs.push(at); at += b.length; }
  all.push([offsetsTag, offs, 4], [countsTag, blocks.map((b) => b.length), 4]);
  all.sort((a, b) => a[0] - b[0]);
  const ifd = at + (at & 1);
  const extraAt = ifd + 2 + 12 * all.length + 4;
  let ex = extraAt;
  const out = new Uint8Array(extraAt + all.reduce((n, [, v, ty]) => n + (v.length * (ty === 3 ? 2 : 4) > 4 ? v.length * (ty === 3 ? 2 : 4) : 0), 0));
  const dv = new DataView(out.buffer);
  out.set(le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
  dv.setUint32(4, ifd, le);
  blocks.forEach((b, i) => out.set(b, offs[i]));
  dv.setUint16(ifd, all.length, le);
  all.forEach(([t, v, ty], k) => {
    const o = ifd + 2 + 12 * k, size = ty === 3 ? 2 : 4;
    dv.setUint16(o, t, le); dv.setUint16(o + 2, ty, le); dv.setUint32(o + 4, v.length, le);
    let p = o + 8;
    if (v.length * size > 4) { dv.setUint32(o + 8, ex, le); p = ex; ex += v.length * size; }
    v.forEach((x, i) => (size === 2 ? dv.setUint16(p + 2 * i, x, le) : dv.setUint32(p + 4 * i, x, le)));
  });
  return out;
}

const u16be = (vals: number[]) => { const b = new Uint8Array(2 * vals.length); vals.forEach((x, i) => { b[2 * i] = x >> 8; b[2 * i + 1] = x & 255; }); return b; };
const u16le = (vals: number[]) => { const b = new Uint8Array(2 * vals.length); vals.forEach((x, i) => { b[2 * i] = x & 255; b[2 * i + 1] = x >> 8; }); return b; };

/** Codificador LZW do TIFF (só para conferir o decodificador). */
function lzwEncode(data: Uint8Array): Uint8Array {
  const bits: number[] = [];
  let width = 9;
  const put = (c: number) => { for (let k = width - 1; k >= 0; k--) bits.push((c >> k) & 1); };
  let dict = new Map<string, number>(), next = 258;
  const reset = () => { dict = new Map(); for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i); next = 258; width = 9; };
  reset();
  put(256);
  let w = '';
  for (const byte of data) {
    const c = String.fromCharCode(byte), wc = w + c;
    if (dict.has(wc)) { w = wc; continue; }
    put(dict.get(w)!);
    dict.set(wc, next++);
    // o decodificador está uma entrada atrás: ele cresce o código em 2^n − 1, o codificador em 2^n
    if (next >= 1 << width && width < 12) width++;
    if (next >= 4094) { put(256); reset(); }
    w = c;
  }
  if (w) put(dict.get(w)!);
  put(257);
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((b, i) => { if (b) out[i >> 3] |= 0x80 >> (i & 7); });
  return out;
}

// ---------------------------------------------------------------- leitura

describe('formato pela assinatura', () => {
  it('reconhece PNG, JPEG, TIFF, BMP e recusa texto', () => {
    expect(imageKind(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe('png');
    expect(imageKind(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(imageKind(Uint8Array.from([0x49, 0x49, 42, 0]))).toBe('tiff');
    expect(imageKind(Uint8Array.from([0x4d, 0x4d, 0, 42]))).toBe('tiff');
    expect(imageKind(new Uint8Array([0x42, 0x4d, ...new Array(30).fill(0)]))).toBe('bmp');
    expect(imageKind(new TextEncoder().encode('x y\n1 2\n'))).toBeNull();
  });
});

describe('PNG', () => {
  it('lê 16 bits em cinza sem perder bits, com os cinco filtros', async () => {
    const w = 7, h = 5;
    const vals = Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => (r * 9973 + c * 6151 + 12345) % 65536));
    const bytes = await png(w, h, 16, 0, vals.map(u16be), (r) => r % 5);
    const img = await decodePng(bytes);
    expect([img.width, img.height, img.channels, img.bits, img.max]).toEqual([w, h, 1, 16, 65535]);
    expect(Array.from(img.data)).toEqual(vals.flat());
  });

  it('lê RGBA de 8 bits (descarta o alfa) e cinza de 4 bits', async () => {
    const rgba = [Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 0]), Uint8Array.from([70, 80, 90, 9, 100, 110, 120, 1])];
    const a = await decodePng(await png(2, 2, 8, 6, rgba, (r) => r + 3));
    expect(a.channels).toBe(3);
    expect(Array.from(a.data)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    const g = await decodePng(await png(3, 1, 4, 0, [Uint8Array.from([0x1f, 0xa0])], () => 0));
    expect([g.max, ...g.data]).toEqual([15, 1, 15, 10]);
  });

  it('lê cores indexadas (paleta cinzenta vira um canal)', async () => {
    const plte = chunk('PLTE', Uint8Array.from([0, 0, 0, 128, 128, 128, 255, 255, 255]));
    const img = await decodePng(await png(3, 1, 2, 3, [Uint8Array.from([0b00011000])], () => 0, [plte]));
    expect(img.channels).toBe(1);
    expect(Array.from(img.data)).toEqual([0, 128, 255]);
  });

  it('lê imagem entrelaçada (Adam7)', async () => {
    const w = 10, h = 9;
    const val = (x: number, y: number) => (x * 17 + y * 29) % 256;
    const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
    const raw: number[] = [];
    for (const [x0, y0, dx, dy] of passes) {
      for (let y = y0; y < h; y += dy) {
        if (x0 >= w) break;
        raw.push(0);
        for (let x = x0; x < w; x += dx) raw.push(val(x, y));
      }
    }
    const head = new Uint8Array(13);
    new DataView(head.buffer).setUint32(0, w);
    new DataView(head.buffer).setUint32(4, h);
    head.set([8, 0, 0, 0, 1], 8);
    const bytes = concat([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', await zlib(Uint8Array.from(raw))), chunk('IEND', new Uint8Array(0))]);
    const img = await decodePng(bytes);
    expect(Array.from(img.data)).toEqual(Array.from({ length: w * h }, (_, i) => val(i % w, Math.floor(i / w))));
  });
});

describe('TIFF', () => {
  it('lê 16 bits em cinza, little-endian, sem compressão, em duas faixas', async () => {
    const vals = [0, 1, 65535, 300, 40000, 7, 8, 9, 1000];
    const img = await decodeTiff(tiff(true, [[256, [3]], [257, [3]], [258, [16]], [259, [1]], [262, [1]], [277, [1]], [278, [2]]],
      [u16le(vals.slice(0, 6)), u16le(vals.slice(6))], 273, 279));
    expect([img.width, img.height, img.channels, img.max]).toEqual([3, 3, 1, 65535]);
    expect(Array.from(img.data)).toEqual(vals);
  });

  it('desfaz o preditor horizontal e o PackBits (big-endian)', async () => {
    // linha 10, 12, 15, 15, 15 → diferenças 10, 2, 3, 0, 0; em PackBits: literal de 3 e repetição de 2
    const pb = Uint8Array.from([2, 10, 2, 3, 0xff, 0]);
    const img = await decodeTiff(tiff(false, [[256, [5]], [257, [1]], [258, [8]], [259, [32773]], [262, [1]], [317, [2]]], [pb], 273, 279));
    expect(Array.from(img.data)).toEqual([10, 12, 15, 15, 15]);
  });

  it('lê ladrilhos e “branco é zero”', async () => {
    // imagem 3×2 em ladrilhos de 2×2 (o da direita sobra para fora)
    const t1 = Uint8Array.from([0, 1, 3, 4]), t2 = Uint8Array.from([2, 99, 5, 99]);
    const img = await decodeTiff(tiff(true, [[256, [3]], [257, [2]], [258, [8]], [262, [0]], [322, [2]], [323, [2]]], [t1, t2], 324, 325));
    expect(Array.from(img.data)).toEqual([255, 254, 253, 252, 251, 250]);
  });

  it('LZW: o decodificador desfaz o codificador, também com troca de tamanho de código', () => {
    const data = Uint8Array.from({ length: 20000 }, (_, i) => (i * i + (i >> 3)) % 251);
    expect(Array.from(lzwDecode(lzwEncode(data)))).toEqual(Array.from(data));
  });

  it('lê o TIFF LZW gravado pelo macOS igual ao PNG da mesma imagem', async () => {
    const t = await decodeImage(fixture('feixe-sint-lzw.tif'));
    const p = await decodeImage(fixture('feixe-sint.png'));
    expect(t && p).toBeTruthy();
    expect([t!.width, t!.height, t!.channels]).toEqual([40, 30, 3]);
    expect([p!.width, p!.height, p!.channels]).toEqual([40, 30, 3]);
    expect(Array.from(t!.data)).toEqual(Array.from(p!.data));
    // o centro do feixe é o topo da paleta (rosa); o canto, preto
    const at = (x: number, y: number) => Array.from(t!.data.slice((y * 40 + x) * 3, (y * 40 + x) * 3 + 3));
    expect(at(21, 13)).toEqual([255, 0, 140]);
    expect(at(0, 0)).toEqual([0, 0, 0]);
  });

  it('avisa da compressão JPEG', async () => {
    await expect(decodeTiff(tiff(true, [[256, [1]], [257, [1]], [258, [8]], [259, [7]], [262, [1]]], [Uint8Array.of(0)], 273, 279)))
      .rejects.toThrow(/JPEG/);
  });
});

// ---------------------------------------------------------------- intensidade

const raster = (w: number, h: number, channels: 1 | 3, vals: number[], max = 255): Raster =>
  ({ width: w, height: h, channels, data: Float32Array.from(vals), max, bits: 8, format: 'teste' });

describe('intensidade', () => {
  it('canais, média e luminância', () => {
    const img = raster(2, 1, 3, [255, 0, 0, 0, 0, 255]);
    expect(Array.from(intensity(img, { mode: 'r' }).values)).toEqual([255, 0]);
    expect(Array.from(intensity(img, { mode: 'b' }).values)).toEqual([0, 255]);
    const lum = intensity(img, { mode: 'lum' }).values;
    expect(lum[0]).toBeCloseTo(0.299 * 255, 3);
    expect(lum[1]).toBeCloseTo(0.114 * 255, 3);
    expect(intensity(img, { mode: 'mean' }).values[0]).toBeCloseTo(85, 4);
  });

  it('desfaz o gama do sRGB', () => {
    const v = intensity(raster(3, 1, 1, [0, 128, 255]), { mode: 'lum', linear: true }).values;
    expect(v[0]).toBe(0);
    expect(v[1] / 255).toBeCloseTo(0.2158605, 5);
    expect(v[2]).toBeCloseTo(255, 4);
  });

  it('RGB cinzento do navegador vira um canal; JPEG tolera ruído', () => {
    expect(fromRgba([9, 9, 9, 255, 200, 200, 200, 255], 2, 1, 'PNG').channels).toBe(1);
    expect(fromRgba([9, 10, 8, 255], 1, 1, 'PNG').channels).toBe(3);
    expect(fromRgba([9, 10, 8, 255], 1, 1, 'JPEG').channels).toBe(1);
  });

  it('inverte a paleta: cada cor das paradas volta à sua posição', () => {
    for (const [name, p] of Object.entries(FALSE_COLOR)) {
      const inv = paletteInverse(p.stops);
      p.stops.forEach((c, k) => {
        const r = inv(c[0], c[1], c[2]);
        expect(r.t, `${name} ${k}`).toBeCloseTo(k / (p.stops.length - 1), 6);
        expect(r.dist).toBeCloseTo(0, 6);
      });
    }
  });

  it('reconhece falsa cor e conta pixels saturados', () => {
    const t = fixture('feixe-sint.png');
    return decodePng(t).then((img) => {
      expect(looksFalseColor(img)).toBe(true);
      expect(looksFalseColor(raster(2, 1, 3, [200, 190, 180, 90, 100, 95]))).toBe(false);
      expect(saturatedCount(raster(3, 1, 1, [255, 254, 255]))).toBe(2);
    });
  });

  it('feixe em falsa cor: a intensidade recuperada dá o raio w do feixe', async () => {
    const img = await decodePng(fixture('feixe-sint.png'));
    const { values, misfit } = intensity(img, { mode: 'palette', palette: 'beam' });
    expect(misfit).toBeLessThan(2);
    // linha do centro (y = 13): I = exp(−2(x − 21)²/9²)
    const x = Float64Array.from({ length: 40 }, (_, i) => i);
    const y = Float64Array.from(x, (i) => values[13 * 40 + i]);
    for (let i = 0; i < 40; i++) expect(y[i]).toBeCloseTo(Math.exp((-2 * (i - 21) ** 2) / 81), 2);
    const beam = modelById('beam')!;
    const fit = nonlinearFit(beam, x, y, beam.guess(x, y));
    expect(fit.params[2].value).toBeCloseTo(21, 2);
    expect(Math.abs(fit.params[3].value)).toBeCloseTo(9, 1);
    expect(fit.derived?.find((d) => d.name === "Diâmetro 2w")?.value).toBeCloseTo(18, 1);
  });
});

// ---------------------------------------------------------------- matriz e perfil

describe('redução e matriz', () => {
  const m = { width: 4, height: 3, values: Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) };

  it('média por blocos, com os da borda menores', () => {
    const b = bin(m, 2);
    expect([b.width, b.height]).toEqual([2, 2]);
    expect(Array.from(b.values)).toEqual([3.5, 5.5, 9.5, 11.5]);
    expect(bin(m, 1)).toBe(m);
  });

  it('escolhe o menor bloco que cabe no limite', () => {
    expect(autoBin(1000, 1000, 1_000_000)).toBe(1);
    expect(autoBin(1000, 1000, 300_000)).toBe(2);
    expect(autoBin(2000, 1500, 300_000)).toBe(4);
  });
});

describe('perfil e máximo', () => {
  // gaussiana centrada em (12, 7) numa grade 30 × 20, com um pixel quente isolado
  const nx = 30, ny = 20;
  const x = Float64Array.from({ length: nx }, (_, i) => i), y = Float64Array.from({ length: ny }, (_, j) => j);
  const z = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = 100 * Math.exp((-2 * ((i - 12) ** 2 + (j - 7) ** 2)) / 25);
  z[3 * nx + 25] = 500;
  const g = { x, y, z };

  it('acha o máximo sem cair no pixel quente', () => {
    const p = gridPeak(g);
    expect([p.x, p.y]).toEqual([12, 7]);
    expect(gridPeak(g, 0)).toMatchObject({ x: 25, y: 3 });
  });

  it('corte horizontal e vertical pela linha mais próxima', () => {
    const h = gridProfile(g, 'h', 7.2);
    expect(h.at).toBe(7);
    expect(h.pos).toEqual(Array.from(x));
    expect(h.val[12]).toBeCloseTo(100, 10);
    const v = gridProfile(g, 'v', 12);
    expect(v.pos).toEqual(Array.from(y));
    expect(v.val[7]).toBeCloseTo(100, 10);
    expect(v.val[5]).toBeCloseTo(100 * Math.exp(-8 / 25), 10);
  });

  it('média de linhas vizinhas', () => {
    const b = gridProfile(g, 'h', 7, 3);
    const expected = (100 * (1 + 2 * Math.exp(-2 / 25))) / 3;
    expect(b.val[12]).toBeCloseTo(expected, 10);
    // na borda a faixa fica dentro da grade
    expect(gridProfile(g, 'h', 0, 5).val.every(Number.isFinite)).toBe(true);
  });
});
