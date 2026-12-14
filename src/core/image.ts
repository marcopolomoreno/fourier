/**
 * Imagens como dados: leitura de PNG (de 1 a 16 bits) e TIFF (8, 16 e 32 bits; sem compressão,
 * LZW, Deflate ou PackBits) sem perder bits, conversão dos pixels em intensidade (um canal,
 * luminância ou a posição da cor numa paleta de falsa cor), redução por blocos, máximo e cortes
 * (perfis) de um mapa. Sem DOM: os outros formatos (JPEG, BMP…) a interface decodifica pelo navegador
 * e entrega em RGBA a `fromRgba`.
 *
 * Aplicação principal: perfil de intensidade de feixes fotografados.
 */

import type { MapGrid } from './colormap';
import { _t } from './i18n';

/** Imagem decodificada: amostras intercaladas (1 canal = cinza, 3 = RGB), linha a linha, de cima. */
export interface Raster {
  width: number;
  height: number;
  channels: 1 | 3;
  data: Float32Array;
  /** Valor de saturação nominal (255, 4095, 65535…); nas imagens em ponto flutuante, o maior valor. */
  max: number;
  /** Bits por amostra no arquivo. */
  bits: number;
  format: string;
}

export type ImageKind = 'png' | 'jpeg' | 'tiff' | 'bmp' | 'gif' | 'webp';

/** O formato pela assinatura dos bytes; null se não é imagem conhecida. */
export function imageKind(b: Uint8Array): ImageKind | null {
  const at = (...s: number[]) => s.every((v, i) => b[i] === v);
  if (at(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (at(0xff, 0xd8, 0xff)) return 'jpeg';
  if (at(0x49, 0x49, 0x2a, 0x00) || at(0x4d, 0x4d, 0x00, 0x2a)) return 'tiff';
  if (at(0x42, 0x4d) && b.length > 26) return 'bmp';
  if (at(0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (at(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}

/** Descompacta zlib (o “deflate” do PNG e do TIFF). */
export async function inflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error(_t('este sistema não descompacta imagens'));
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  void writer.write(data as BufferSource).catch(() => {});
  void writer.close().catch(() => {});
  const parts: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
  } catch {
    // dados truncados: vale o que saiu
    if (!parts.length) throw new Error(_t('os dados comprimidos da imagem estão danificados'));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Uma imagem RGB em que todo pixel é cinzento (com a tolerância do JPEG) vira de um canal só. */
function grayIfNeutral(r: Raster, tol: number): Raster {
  if (r.channels === 1) return r;
  const d = r.data, n = r.width * r.height;
  for (let i = 0; i < n; i++) {
    const a = d[3 * i], g = d[3 * i + 1], b = d[3 * i + 2];
    if (Math.abs(a - g) > tol || Math.abs(a - b) > tol || Math.abs(g - b) > tol) return r;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (d[3 * i] + d[3 * i + 1] + d[3 * i + 2]) / 3;
  return { ...r, channels: 1, data: out };
}

/** Pixels RGBA de 8 bits (de um canvas), sem o alfa. */
export function fromRgba(rgba: ArrayLike<number>, width: number, height: number, format: string): Raster {
  const n = width * height;
  const data = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    data[3 * i] = rgba[4 * i];
    data[3 * i + 1] = rgba[4 * i + 1];
    data[3 * i + 2] = rgba[4 * i + 2];
  }
  // JPEG em tons de cinza volta do navegador como RGB com ruído de ±2 nos canais
  return grayIfNeutral({ width, height, channels: 3, data, max: 255, bits: 8, format }, format === 'JPEG' ? 3 : 0);
}

// ---------------------------------------------------------------- PNG

const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Desfaz os filtros das linhas de uma imagem (ou de uma passagem do entrelaçamento). */
function unfilter(src: Uint8Array, at: number, rows: number, rowBytes: number, bpp: number): { out: Uint8Array; next: number } {
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    if (at >= src.length) throw new Error(_t('a imagem PNG está incompleta'));
    const type = src[at++];
    const o = r * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const x = src[at + i] ?? 0;
      const a = i >= bpp ? out[o + i - bpp] : 0;
      const b = r > 0 ? out[o - rowBytes + i] : 0;
      const c = r > 0 && i >= bpp ? out[o - rowBytes + i - bpp] : 0;
      let v: number;
      switch (type) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: v = x + paeth(a, b, c); break;
        default: throw new Error(_t('filtro PNG desconhecido ({0})', type));
      }
      out[o + i] = v & 255;
    }
    at += rowBytes;
  }
  return { out, next: at };
}

/** Amostra `k` de uma linha com `bits` por amostra. */
function sampleOf(row: Uint8Array, o: number, k: number, bits: number): number {
  if (bits === 8) return row[o + k];
  if (bits === 16) return (row[o + 2 * k] << 8) | row[o + 2 * k + 1];
  const bit = k * bits;
  return (row[o + (bit >> 3)] >> (8 - bits - (bit & 7))) & ((1 << bits) - 1);
}

/** PNG em qualquer profundidade (1–16 bits), paleta e entrelaçamento; o alfa é descartado. */
export async function decodePng(bytes: Uint8Array): Promise<Raster> {
  if (imageKind(bytes) !== 'png') throw new Error(_t('não é um arquivo PNG'));
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8, w = 0, h = 0, bits = 8, type = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (at + 8 <= bytes.length) {
    const len = v.getUint32(at), name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + len);
    if (name === 'IHDR') {
      w = v.getUint32(at + 8); h = v.getUint32(at + 12);
      bits = body[8]; type = body[9]; interlace = body[12];
    } else if (name === 'PLTE') palette = body;
    else if (name === 'IDAT') idat.push(body);
    else if (name === 'IEND') break;
    at += 12 + len;
  }
  const spp = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!w || !h || !spp) throw new Error(_t('cabeçalho PNG inválido'));
  if (type === 3 && !palette) throw new Error(_t('PNG de cores indexadas sem paleta'));
  const all = new Uint8Array(idat.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of idat) { all.set(p, o); o += p.length; }
  const raw = await inflate(all);
  const colors = type === 2 || type === 6 || (type === 3) ? 3 : 1;
  const data = new Float32Array(w * h * colors);
  const bpp = Math.max(1, (spp * bits) >> 3);
  const put = (row: Uint8Array, ro: number, c: number, x: number, y: number) => {
    const d = (y * w + x) * colors;
    if (type === 3) {
      const k = sampleOf(row, ro, c, bits);
      data[d] = palette![3 * k] ?? 0; data[d + 1] = palette![3 * k + 1] ?? 0; data[d + 2] = palette![3 * k + 2] ?? 0;
    } else for (let ch = 0; ch < colors; ch++) data[d + ch] = sampleOf(row, ro, c * spp + ch, bits);
  };
  const passes = interlace ? ADAM7 : [[0, 0, 1, 1]];
  let next = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const rowBytes = Math.ceil((pw * spp * bits) / 8);
    const u = unfilter(raw, next, ph, rowBytes, bpp);
    next = u.next;
    for (let r = 0; r < ph; r++) for (let c = 0; c < pw; c++) put(u.out, r * rowBytes, c, x0 + c * dx, y0 + r * dy);
  }
  const img: Raster = { width: w, height: h, channels: colors as 1 | 3, data, max: type === 3 ? 255 : 2 ** bits - 1, bits, format: 'PNG' };
  return type === 3 ? grayIfNeutral(img, 0) : img;
}

// ---------------------------------------------------------------- TIFF

/** Descompressão LZW do TIFF (códigos de 9 a 12 bits, “early change”). */
export function lzwDecode(src: Uint8Array, expected = 0): Uint8Array {
  let out = new Uint8Array(Math.max(expected, 1024));
  let n = 0;
  const push = (s: Uint8Array) => {
    if (n + s.length > out.length) { const o = new Uint8Array(Math.max(out.length * 2, n + s.length)); o.set(out); out = o; }
    out.set(s, n); n += s.length;
  };
  const table: Uint8Array[] = [];
  for (let i = 0; i < 256; i++) table[i] = Uint8Array.of(i);
  let next = 258, width = 9, bit = 0;
  const total = src.length * 8;
  const read = (): number => {
    if (bit + width > total) return 257;
    let c = 0;
    for (let k = 0; k < width; k++, bit++) c = (c << 1) | ((src[bit >> 3] >> (7 - (bit & 7))) & 1);
    return c;
  };
  let prev: Uint8Array | null = null;
  for (;;) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { next = 258; width = 9; prev = null; continue; }
    let entry: Uint8Array;
    if (code < next && table[code]) entry = table[code];
    else if (code === next && prev) { entry = new Uint8Array(prev.length + 1); entry.set(prev); entry[prev.length] = prev[0]; }
    else throw new Error(_t('dados LZW inválidos no TIFF'));
    push(entry);
    if (prev && next < 4096) {
      const e = new Uint8Array(prev.length + 1);
      e.set(prev); e[prev.length] = entry[0];
      table[next++] = e;
    }
    if (next >= (1 << width) - 1 && width < 12) width++;
    prev = entry;
  }
  return out.slice(0, n);
}

function packBits(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let i = 0, n = 0;
  while (i < src.length && n < expected) {
    const h = (src[i++] << 24) >> 24;
    if (h >= 0) { for (let k = 0; k <= h && n < expected; k++) out[n++] = src[i++]; }
    else if (h !== -128) { const b = src[i++]; for (let k = 0; k < 1 - h && n < expected; k++) out[n++] = b; }
  }
  return out;
}

/** TIFF: a primeira imagem do arquivo. Cinza, RGB ou paleta; 1, 8, 16 ou 32 bits (inteiro ou real). */
export async function decodeTiff(bytes: Uint8Array): Promise<Raster> {
  if (imageKind(bytes) !== 'tiff') throw new Error(_t('não é um arquivo TIFF'));
  const le = bytes[0] === 0x49;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => v.getUint16(o, le), u32 = (o: number) => v.getUint32(o, le);
  const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  const ifd = u32(4);
  if (ifd + 2 > bytes.length) throw new Error(_t('TIFF inválido'));
  const tags = new Map<number, number[]>();
  const count = u16(ifd);
  for (let e = 0; e < count; e++) {
    const o = ifd + 2 + 12 * e;
    const tag = u16(o), type = u16(o + 2), cnt = u32(o + 4);
    const size = SIZE[type] ?? 1;
    const at = size * cnt <= 4 ? o + 8 : u32(o + 8);
    const vals: number[] = [];
    for (let k = 0; k < cnt && at + (k + 1) * size <= bytes.length; k++) {
      const p = at + k * size;
      switch (type) {
        case 3: vals.push(u16(p)); break;
        case 4: vals.push(u32(p)); break;
        case 8: vals.push(v.getInt16(p, le)); break;
        case 9: vals.push(v.getInt32(p, le)); break;
        case 5: vals.push(u32(p) / (u32(p + 4) || 1)); break;
        case 11: vals.push(v.getFloat32(p, le)); break;
        case 12: vals.push(v.getFloat64(p, le)); break;
        default: vals.push(bytes[p]);
      }
    }
    tags.set(tag, vals);
  }
  const one = (t: number, d?: number): number => {
    const x = tags.get(t)?.[0] ?? d;
    if (x === undefined) throw new Error(_t('TIFF sem a etiqueta {0}', t));
    return x;
  };
  const w = one(256), h = one(257);
  const spp = one(277, 1), bits = one(258, 1), comp = one(259, 1), photo = one(262, 1);
  const planar = one(284, 1), predictor = one(317, 1), fmt = one(339, 1);
  if (!w || !h) throw new Error(_t('TIFF sem tamanho'));
  if (![1, 8, 16, 32].includes(bits) || (bits === 32 && fmt === 2)) throw new Error(_t('TIFF de {0} bits por amostra ainda não é lido', bits));
  if (![0, 1, 2, 3].includes(photo)) throw new Error(_t('TIFF em CMYK, YCbCr ou Lab ainda não é lido'));
  if (![1, 5, 8, 32946, 32773].includes(comp)) throw new Error(_t('TIFF com compressão {0} ainda não é lido', comp === 7 ? 'JPEG' : comp));
  if (predictor === 3) throw new Error(_t('TIFF com preditor de ponto flutuante ainda não é lido'));
  const tiled = tags.has(322);
  const cw = tiled ? one(322) : w, ch = tiled ? one(323) : Math.min(h, one(278, h));
  const offsets = tags.get(tiled ? 324 : 273) ?? [], sizes = tags.get(tiled ? 325 : 279) ?? [];
  const across = Math.ceil(w / cw), down = Math.ceil(h / ch), perPlane = across * down;
  const chunkSpp = planar === 2 ? 1 : spp;
  const colors = photo === 2 && spp >= 3 ? 3 : photo === 3 ? 3 : 1;
  const used = photo === 2 ? Math.min(3, spp) : 1;
  const data = new Float32Array(w * h * colors);
  const map = photo === 3 ? tags.get(320) : null;
  if (photo === 3 && (!map || map.length < 3 << bits)) throw new Error(_t('TIFF de paleta sem a tabela de cores'));
  for (let k = 0; k < offsets.length && k < (planar === 2 ? perPlane * spp : perPlane); k++) {
    const plane = planar === 2 ? Math.floor(k / perPlane) : 0;
    if (planar === 2 && plane >= used) continue;
    const idx = k % perPlane, tx = (idx % across) * cw, ty = Math.floor(idx / across) * ch;
    const rows = tiled ? ch : Math.min(ch, h - ty);
    const rowBytes = Math.ceil((cw * chunkSpp * bits) / 8), need = rowBytes * rows;
    const src = bytes.subarray(offsets[k], offsets[k] + (sizes[k] ?? need));
    let buf = comp === 1 ? src : comp === 5 ? lzwDecode(src, need) : comp === 32773 ? packBits(src, need) : await inflate(src);
    if (buf.length < need) { const b = new Uint8Array(need); b.set(buf); buf = b; }
    const bv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const get = (o: number, s: number): number => {
      if (bits === 8) return fmt === 2 ? (buf[o + s] << 24) >> 24 : buf[o + s];
      if (bits === 16) return fmt === 2 ? bv.getInt16(o + 2 * s, le) : bv.getUint16(o + 2 * s, le);
      if (bits === 32) return fmt === 3 ? bv.getFloat32(o + 4 * s, le) : bv.getUint32(o + 4 * s, le);
      return (buf[o + (s >> 3)] >> (7 - (s & 7))) & 1;
    };
    const line = new Float64Array(cw * chunkSpp);
    for (let r = 0; r < rows; r++) {
      const y = ty + r;
      if (y >= h) break;
      const o = r * rowBytes;
      for (let s = 0; s < line.length; s++) line[s] = get(o, s);
      if (predictor === 2 && bits >= 8) {
        const mod = 2 ** bits;
        for (let s = chunkSpp; s < line.length; s++) line[s] = (line[s] + line[s - chunkSpp]) % mod;
        if (fmt === 2) for (let s = 0; s < line.length; s++) if (line[s] >= mod / 2) line[s] -= mod;
      }
      for (let c = 0; c < cw; c++) {
        const x = tx + c;
        if (x >= w) break;
        const d = (y * w + x) * colors;
        if (planar === 2) data[d + plane] = line[c];
        else if (photo === 3) {
          const i = line[c * spp], n = 1 << bits;
          for (let q = 0; q < 3; q++) data[d + q] = map![q * n + i] / 257;
        } else for (let q = 0; q < used; q++) data[d + q] = line[c * spp + q];
      }
    }
  }
  let max = photo === 3 ? 255 : bits === 32 && fmt === 3 ? 0 : 2 ** bits - 1;
  if (fmt === 3) { for (const x of data) if (x > max) max = x; if (!(max > 0)) max = 1; }
  if (photo === 0) for (let i = 0; i < data.length; i++) data[i] = max - data[i];
  const img: Raster = { width: w, height: h, channels: colors as 1 | 3, data, max, bits, format: 'TIFF' };
  return photo === 3 ? grayIfNeutral(img, 0) : img;
}

/** PNG e TIFF lidos aqui (com todos os bits); null para os formatos que ficam com o navegador. */
export async function decodeImage(bytes: Uint8Array): Promise<Raster | null> {
  const k = imageKind(bytes);
  if (k === 'png') return decodePng(bytes);
  if (k === 'tiff') return decodeTiff(bytes);
  return null;
}

// ---------------------------------------------------------------- intensidade

/** Paletas de falsa cor que se sabe desfazer: as cores de baixo para cima, em passos iguais. */
export const FALSE_COLOR: Record<string, { label: string; stops: [number, number, number][] }> = {
  beam: {
    label: _t('Câmera de feixe (preto → azul → verde → amarelo → vermelho → rosa)'),
    stops: [[0, 0, 0], [20, 0, 50], [10, 0, 110], [0, 0, 160], [0, 50, 200], [0, 125, 240], [0, 240, 250], [0, 255, 130],
      [0, 255, 0], [130, 255, 0], [255, 240, 0], [255, 125, 0], [255, 0, 0], [255, 0, 140]],
  },
  jet: {
    label: _t('Jet (azul-escuro → ciano → amarelo → vermelho-escuro)'),
    stops: [[0, 0, 128], [0, 0, 255], [0, 128, 255], [0, 255, 255], [128, 255, 128], [255, 255, 0], [255, 128, 0], [255, 0, 0], [128, 0, 0]],
  },
  rainbow: {
    label: _t('Arco-íris (azul → verde → vermelho)'),
    stops: [[0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0]],
  },
  hot: {
    label: _t('Calor (preto → vermelho → amarelo → branco)'),
    stops: [[0, 0, 0], [255, 0, 0], [255, 255, 0], [255, 255, 255]],
  },
  viridis: {
    label: _t('Viridis (roxo → amarelo)'),
    stops: [[68, 1, 84], [72, 40, 120], [62, 73, 137], [49, 104, 142], [38, 130, 142], [31, 158, 137], [53, 183, 121], [110, 206, 88], [181, 222, 43], [253, 231, 37]],
  },
};

/**
 * Posição (0–1) da cor mais próxima ao longo da paleta (a linha que liga as cores, em RGB) e a
 * distância da cor até ela (0–255).
 */
export function paletteInverse(stops: [number, number, number][]): (r: number, g: number, b: number) => { t: number; dist: number } {
  const segs = stops.length - 1;
  return (r, g, b) => {
    let best = Infinity, bt = 0;
    for (let s = 0; s < segs; s++) {
      const [ar, ag, ab] = stops[s], [br, bg, bb] = stops[s + 1];
      const dr = br - ar, dg = bg - ag, db = bb - ab;
      const len2 = dr * dr + dg * dg + db * db;
      let u = len2 ? ((r - ar) * dr + (g - ag) * dg + (b - ab) * db) / len2 : 0;
      u = Math.min(1, Math.max(0, u));
      const er = ar + u * dr - r, eg = ag + u * dg - g, eb = ab + u * db - b;
      const d2 = er * er + eg * eg + eb * eb;
      if (d2 < best) { best = d2; bt = (s + u) / segs; }
    }
    return { t: bt, dist: Math.sqrt(best) };
  };
}

export type IntensityMode = 'lum' | 'mean' | 'r' | 'g' | 'b' | 'palette';

export interface IntensityOptions {
  mode: IntensityMode;
  /** Paleta de falsa cor (`FALSE_COLOR`), no modo 'palette'. */
  palette?: string;
  /** Desfazer a correção gama do sRGB (valores proporcionais à luz). */
  linear?: boolean;
}

/** Valor proporcional à luz a partir de um valor sRGB (0–1). */
const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Intensidade de cada pixel (`width * height`, de cima para baixo). Escala: a da imagem (0 até
 * `max`); com `linear`, de 0 a `max` também; na falsa cor, de 0 a 1. `misfit`: distância média
 * das cores até a paleta (0–255), para avisar se a paleta escolhida não é a da imagem.
 */
export function intensity(img: Raster, o: IntensityOptions): { values: Float32Array; misfit: number } {
  const n = img.width * img.height, d = img.data, out = new Float32Array(n);
  const lin = o.linear ? (v: number) => srgbToLinear(Math.min(1, Math.max(0, v / img.max))) * img.max : (v: number) => v;
  if (img.channels === 1) {
    for (let i = 0; i < n; i++) out[i] = lin(d[i]);
    return { values: out, misfit: 0 };
  }
  if (o.mode === 'palette') {
    const p = FALSE_COLOR[o.palette ?? 'beam'] ?? FALSE_COLOR.beam;
    const inv = paletteInverse(p.stops);
    const cache = new Map<number, number>();
    const k = 255 / img.max;
    let dist = 0;
    for (let i = 0; i < n; i++) {
      const r = Math.round(d[3 * i] * k), g = Math.round(d[3 * i + 1] * k), b = Math.round(d[3 * i + 2] * k);
      const key = (r << 16) | (g << 8) | b;
      let enc = cache.get(key);
      if (enc === undefined) {
        const q = inv(r, g, b);
        enc = Math.round(q.t * 1e6) + Math.min(255, Math.round(q.dist)) * 2e6;
        cache.set(key, enc);
      }
      out[i] = (enc % 2e6) / 1e6;
      dist += Math.floor(enc / 2e6);
    }
    return { values: out, misfit: dist / n };
  }
  const W: Record<string, [number, number, number]> = { lum: [0.299, 0.587, 0.114], mean: [1 / 3, 1 / 3, 1 / 3], r: [1, 0, 0], g: [0, 1, 0], b: [0, 0, 1] };
  const [wr, wg, wb] = W[o.mode] ?? W.lum;
  for (let i = 0; i < n; i++) out[i] = wr * lin(d[3 * i]) + wg * lin(d[3 * i + 1]) + wb * lin(d[3 * i + 2]);
  return { values: out, misfit: 0 };
}

/** A imagem parece de falsa cor? (Muitos pixels claros e bem saturados.) */
export function looksFalseColor(img: Raster): boolean {
  if (img.channels === 1) return false;
  const n = img.width * img.height, d = img.data, step = Math.max(1, Math.floor(n / 50000));
  let bright = 0, vivid = 0;
  for (let i = 0; i < n; i += step) {
    const r = d[3 * i], g = d[3 * i + 1], b = d[3 * i + 2];
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    if (hi < img.max * 0.25) continue;
    bright++;
    if ((hi - lo) / hi > 0.6) vivid++;
  }
  return bright > 0 && vivid / bright > 0.5;
}

/** Quantos pixels estão no valor de saturação (algum canal). */
export function saturatedCount(img: Raster): number {
  const per = img.channels, d = img.data, n = img.width * img.height;
  let c = 0;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < per; k++) if (d[i * per + k] >= img.max) { c++; break; }
  }
  return c;
}

// ---------------------------------------------------------------- redução

/** Uma matriz de valores: `values[row * width + col]`, linha 0 em cima. */
export interface Matrix { width: number; height: number; values: Float32Array }

/** Média de blocos `k × k` (os da borda direita e de baixo podem ser menores). */
export function bin(m: Matrix, k: number): Matrix {
  k = Math.max(1, Math.round(k));
  if (k === 1) return m;
  const w = Math.ceil(m.width / k), h = Math.ceil(m.height / k);
  const sum = new Float64Array(w * h), cnt = new Uint32Array(w * h);
  for (let r = 0; r < m.height; r++) {
    const br = Math.floor(r / k) * w;
    for (let c = 0; c < m.width; c++) {
      const at = br + Math.floor(c / k);
      sum[at] += m.values[r * m.width + c];
      cnt[at]++;
    }
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = sum[i] / cnt[i];
  return { width: w, height: h, values: out };
}

/** Menor bloco que deixa a matriz com no máximo `limit` pontos. */
export function autoBin(width: number, height: number, limit: number): number {
  let k = 1;
  while (Math.ceil(width / k) * Math.ceil(height / k) > limit) k++;
  return k;
}

// ---------------------------------------------------------------- perfil

/**
 * Ponto mais intenso da grade, depois de suavizar com a média de uma janela `(2·r + 1)²` (um pixel
 * quente isolado não engana). Devolve as coordenadas da grade.
 */
export function gridPeak(g: MapGrid, r = 2): { x: number; y: number; z: number } {
  const nx = g.x.length, ny = g.y.length;
  // somas acumuladas para a média em janela, ignorando células sem valor
  const S = new Float64Array((nx + 1) * (ny + 1)), N = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = g.z[j * nx + i], ok = Number.isFinite(v);
      const a = (j + 1) * (nx + 1) + i + 1;
      S[a] = (ok ? v : 0) + S[a - 1] + S[a - nx - 1] - S[a - nx - 2];
      N[a] = (ok ? 1 : 0) + N[a - 1] + N[a - nx - 1] - N[a - nx - 2];
    }
  }
  const box = (A: Float64Array, i0: number, j0: number, i1: number, j1: number) =>
    A[j1 * (nx + 1) + i1] - A[j0 * (nx + 1) + i1] - A[j1 * (nx + 1) + i0] + A[j0 * (nx + 1) + i0];
  let best = -Infinity, bi = 0, bj = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const i0 = Math.max(0, i - r), j0 = Math.max(0, j - r), i1 = Math.min(nx, i + r + 1), j1 = Math.min(ny, j + r + 1);
      const c = box(N, i0, j0, i1, j1);
      if (!c) continue;
      const m = box(S, i0, j0, i1, j1) / c;
      if (m > best) { best = m; bi = i; bj = j; }
    }
  }
  return { x: g.x[bi], y: g.y[bj], z: best };
}

/** Índice do valor de `c` (crescente) mais próximo de `v`. */
function nearestIndex(c: Float64Array, v: number): number {
  let k = 0;
  for (let i = 1; i < c.length; i++) if (Math.abs(c[i] - v) < Math.abs(c[k] - v)) k = i;
  return k;
}

/**
 * Corte da grade por uma linha horizontal (`dir` 'h': Z ao longo de X, na linha de Y mais próxima
 * de `at`) ou vertical ('v': Z ao longo de Y). `band` linhas vizinhas (centradas) entram na média,
 * o que reduz o ruído. `at` devolve a coordenada da linha central usada.
 */
export function gridProfile(g: MapGrid, dir: 'h' | 'v', at: number, band = 1): { pos: number[]; val: number[]; at: number } {
  const nx = g.x.length;
  const across = dir === 'h' ? g.y : g.x, along = dir === 'h' ? g.x : g.y;
  const k = nearestIndex(across, at);
  const b = Math.max(1, Math.round(band));
  const k0 = Math.max(0, k - Math.floor((b - 1) / 2)), k1 = Math.min(across.length - 1, k0 + b - 1);
  const pos: number[] = [], val: number[] = [];
  for (let i = 0; i < along.length; i++) {
    let s = 0, c = 0;
    for (let q = k0; q <= k1; q++) {
      const v = dir === 'h' ? g.z[q * nx + i] : g.z[i * nx + q];
      if (Number.isFinite(v)) { s += v; c++; }
    }
    pos.push(along[i]);
    val.push(c ? s / c : NaN);
  }
  return { pos, val, at: across[k] };
}
