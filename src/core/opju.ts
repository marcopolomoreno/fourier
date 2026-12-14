/**
 * Leitor de projetos `.opju` (formato novo, a partir de ~2018) de outro programa de análise de
 * dados. Entrega a mesma estrutura do leitor do `.opj` (`OpjFile`), de modo que a conversão para
 * o projeto do Fourier é a mesma.
 *
 * O formato não é publicado. O que está aqui saiu da comparação com o `.opj` (os blocos têm o
 * mesmo leiaute, só gravados de outro jeito) e das notas e do código do Altaxo (OriginParser,
 * de Dirk Lellinger, GPL-2.0-or-later), que documentam a seção de colunas e os valores.
 *
 * Três camadas de codificação:
 * - **registros**: `80 <tamanho LEB128> <fichas>`. Ficha `01`–`7f`: n bytes literais; `80`–`bf`:
 *   (b & 0x3f) + 3 zeros; `c0`–`ff`: o byte seguinte repetido (b & 0x3f) + 3 vezes. O tamanho cobre
 *   a parte fixa, que decodificada tem o leiaute do bloco do `.opj`; logo depois vem um texto
 *   terminado em zero (nome longo da janela, texto da anotação) ou um `00`.
 * - **valores numéricos**: em trechos (controle LEB128: par = um valor repetido, ímpar = valores
 *   diferentes). Os diferentes vêm com o FPC (Burtscher e Ratanaworabhan, 2007), com tabelas de
 *   4096 entradas; os repetidos, só com os bytes altos do double.
 * - **partes compactadas**: `<04|05> 01 <tamanho LEB128> <método> <u32 tamanho final> <LZ4>`,
 *   usadas para configurações em XML e, às vezes, para a janela inteira de um gráfico.
 *
 * A seção de colunas é lida em sequência. As janelas (planilhas, gráficos) ainda não têm a ordem
 * dos blocos mapeada: o resto do arquivo, com as partes LZ4 abertas no lugar, é varrido atrás de
 * registros válidos (cabeçalhos de janela, de aba e de camada, curvas, eixos, anotações, colunas).
 * Numa pasta, cada aba começa com um cabeçalho (0x5e em 0x02, nome no texto final); janelas que
 * aparecem entre ele e as colunas da aba são partes dela (sparklines, gráficos e tabelas de
 * relatório) e ficam de fora.
 *
 * Sem DOM: roda em Node (testes).
 */
import {
  assembleSheets, axisParameter, Block, clean, firstLine, graphAnnotation, graphCurve, graphLayer,
  isUnsigned, matrixAnnotation, matrixLayer, matrixSheetOf, opjKind, OpjError, placeDataset, readOpj,
  ROLE_CODE, same, stripStorage, trimEnd, type OpjFile, type OpjGraph, type OpjMatrix, type RawBook, type RawColumn,
} from './opj';
import { _t } from './i18n';

const utf8 = new TextDecoder('utf-8');

/** Lê um projeto do outro programa, no formato antigo (`.opj`) ou no novo (`.opju`). */
export function readForeign(bytes: Uint8Array): OpjFile {
  return opjKind(bytes) === 'opju' ? readOpju(bytes) : readOpj(bytes);
}

/** Lê um projeto `.opju`. Lança `OpjError` (mensagem em português) se o arquivo não servir. */
export function readOpju(bytes: Uint8Array): OpjFile {
  if (opjKind(bytes) !== 'opju') throw new OpjError(_t('o arquivo não é um projeto no formato novo (.opju)'));
  return new OpjuParser(bytes).parse();
}

// ---------------------------------------------------------------- primitivas

/** Inteiro LEB128 (7 bits por byte, menos significativo primeiro). */
function leb(b: Uint8Array, p: number): [number, number] {
  let v = 0, mul = 1;
  for (let k = 0; k < 5; k++) {
    if (p >= b.length) throw new OpjError(_t('o arquivo terminou antes do esperado'));
    const x = b[p++];
    v += (x & 0x7f) * mul;
    if (x < 0x80) return [v, p];
    mul *= 128;
  }
  throw new OpjError(_t('número mal formado na posição {0}', p));
}

/**
 * Bloco LZ4 cru de `src[start, end)` que deve dar exatamente `dlen` bytes; null se não der.
 * Primeiro só confere a estrutura (sem alocar), porque a busca testa muitas posições falsas.
 */
export function lz4(src: Uint8Array, start: number, end: number, dlen: number): Uint8Array | null {
  const run = (out: Uint8Array | null): number => {
    let p = start, o = 0;
    while (p < end) {
      const t = src[p++];
      let lit = t >> 4;
      if (lit === 15) { let x; do { if (p >= end) return -1; x = src[p++]; lit += x; } while (x === 255); }
      if (p + lit > end || o + lit > dlen) return -1;
      if (out) out.set(src.subarray(p, p + lit), o);
      o += lit; p += lit;
      if (p === end) break;
      if (p + 2 > end) return -1;
      const off = src[p] | (src[p + 1] << 8);
      p += 2;
      if (off === 0 || off > o) return -1;
      let m = t & 15;
      if (m === 15) { let x; do { if (p >= end) return -1; x = src[p++]; m += x; } while (x === 255); }
      m += 4;
      if (o + m > dlen) return -1;
      if (out) for (let k = 0; k < m; k++, o++) out[o] = out[o - off];
      else o += m;
    }
    return o;
  };
  if (run(null) !== dlen) return null;
  const out = new Uint8Array(dlen);
  run(out);
  return out;
}

/** Cursor sobre os bytes, com as leituras dos valores. */
class Cur {
  constructor(readonly b: Uint8Array, public p: number) {}
  need(n: number): void { if (this.p + n > this.b.length) throw new OpjError(_t('o arquivo terminou antes do esperado')); }
  u8(): number { this.need(1); return this.b[this.p++]; }
  leb(): number { const [v, p] = leb(this.b, this.p); this.p = p; return v; }
}

const f64 = new DataView(new ArrayBuffer(8));
const fromBits = (lo: number, hi: number): number => { f64.setUint32(0, lo, true); f64.setUint32(4, hi, true); return f64.getFloat64(0, true); };

/** Double guardado só com os `n` bytes mais altos (marcador = 8 + 9n). */
function compactDouble(c: Cur, marker: number): number {
  const n = (marker - 8) / 9;
  if (!Number.isInteger(n) || n < 1 || n > 8) throw new OpjError(_t('valor compacto inválido ({0}) na posição {1}', marker, c.p));
  c.need(n);
  let lo = 0, hi = 0;
  for (let i = 0; i < n; i++) {
    const bit = 8 * (8 - n + i);
    const v = c.b[c.p + i];
    if (bit >= 32) hi |= v << (bit - 32); else lo |= v << bit;
  }
  c.p += n;
  return fromBits(lo >>> 0, hi >>> 0);
}

/**
 * `count` doubles comprimidos com o FPC: dois códigos de 4 bits por byte (o baixo primeiro);
 * 3 bits dão quantos bytes tem a diferença (0–3, 5–8) e o 4º escolhe o preditor (último valor com
 * o mesmo histórico, ou o anterior mais o último passo com o mesmo histórico de passos).
 */
export function fpc(c: Cur, count: number, out: number[]): void {
  const fl = new Uint32Array(4096), fh = new Uint32Array(4096), dl = new Uint32Array(4096), dh = new Uint32Array(4096);
  let h = 0, d = 0, lastL = 0, lastH = 0, pair = 0;
  const b = c.b;
  for (let j = 0; j < count; j++) {
    if ((j & 1) === 0) pair = c.u8();
    const code = (j & 1) === 0 ? pair & 15 : pair >> 4;
    let size = code & 7;
    if (size >= 4) size++;
    c.need(size);
    let xl = 0, xh = 0;
    for (let k = 0; k < size; k++) {
      const v = b[c.p + k];
      if (k < 4) xl |= v << (8 * k); else xh |= v << (8 * (k - 4));
    }
    c.p += size;
    let pl: number, ph: number;
    if ((code & 8) === 0) { pl = fl[h]; ph = fh[h]; }
    else {
      const sum = lastL + dl[d];
      pl = sum >>> 0;
      ph = (lastH + dh[d] + (sum > 0xffffffff ? 1 : 0)) >>> 0;
    }
    const vl = (pl ^ xl) >>> 0, vh = (ph ^ xh) >>> 0;
    fl[h] = vl; fh[h] = vh;
    h = ((h << 6) ^ (vh >>> 16)) & 0xfff;
    const sl = (vl - lastL) >>> 0, sh = (vh - lastH - (vl < lastL ? 1 : 0)) >>> 0;
    dl[d] = sl; dh[d] = sh;
    d = ((d << 2) ^ (sh >>> 8)) & 0xfff;
    lastL = vl; lastH = vh;
    out.push(clean(fromBits(vl, vh)));
  }
}

/** Controle de um trecho: quantos valores e se vêm todos guardados (ímpar) ou um só repetido (par). */
function runControl(c: Cur, left: number): [number, boolean] {
  const control = c.leb();
  const literal = control % 2 === 1;
  const n = Math.floor(control / 2) + (literal ? 1 : 0);
  if (n === 0 || n > left) throw new OpjError(_t('trecho de valores inválido na posição {0}', c.p));
  return [n, literal];
}

/** `count` doubles em trechos. */
function doubleRows(c: Cur, count: number, out: number[]): void {
  for (let rows = 0; rows < count;) {
    const [n] = runControl(c, count - rows);
    const marker = c.u8();
    if (marker === 0x0c) fpc(c, n, out);
    else {
      // 0x65: o resto da coluna está vazio; 0x64: zero
      const v = marker === 0x65 ? NaN : marker === 0x64 ? 0 : clean(compactDouble(c, marker));
      for (let i = 0; i < n; i++) out.push(v);
    }
    rows += n;
  }
}

/** Conjunto de strings comprimido (`_MSER_STRINGS_PSET`) atrás de uma coluna de texto e número. */
function stringPool(pool: Uint8Array): Map<number, string> {
  const strings = new Map<number, string>();
  const body = pool.subarray(1);
  if (body.length < 33 || body[0] !== 0x01 || body[1] !== 0x23) return strings;
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const dlen = dv.getUint32(24, true);
  const dec = lz4(body, 28, body.length - 1, dlen);
  if (!dec || dec.length < 28) return strings;
  const ddv = new DataView(dec.buffer);
  const len = ddv.getUint32(16, true);
  const region = dec.subarray(24, 24 + Math.min(len, dec.length - 24));
  for (let p = 0; p < region.length;) {
    let e = p;
    while (e < region.length && region[e] !== 0) e++;
    if (e === p) break;
    strings.set(p + 1, utf8.decode(region.subarray(p, e)));
    p = e + 1;
  }
  return strings;
}

const PSET = new TextEncoder().encode('_MSER_STRINGS_PSET');

/**
 * Trecho de textos no formato de 2018: grupos (controle como nos números) de textos com o
 * tamanho na frente. Devolve null, sem avançar, se o trecho não tiver essa forma.
 */
function inlineTexts(c: Cur, n: number): string[] | null {
  const b = c.b;
  const out: string[] = [];
  let p = c.p;
  const take = (): string | null => {
    const len = b[p];
    if (len === undefined || len >= 0x80 || p + 1 + len > b.length) return null;
    const bytes = b.subarray(p + 1, p + 1 + len);
    if (bytes.some((x) => x < 0x20 && x !== 9 && x !== 10 && x !== 13)) return null;
    p += 1 + len;
    return utf8.decode(bytes);
  };
  while (out.length < n) {
    let k: number, literal: boolean;
    const t = new Cur(b, p);
    try { [k, literal] = runControl(t, n - out.length); } catch { return null; }
    p = t.p;
    if (literal) for (let j = 0; j < k; j++) { const t = take(); if (t === null) return null; out.push(t); }
    else { const t = take(); if (t === null) return null; for (let j = 0; j < k; j++) out.push(t); }
  }
  // depois vem outro trecho ou o fim da coluna
  const next = (b[p] === 0xff && b[p + 1] === 0xff) || (b[p] === 0xce && b[p + 1] === 0xfa) || (b[p + 1] === 0 && b[p] <= 1);
  if (!next || !out.some((t) => t !== '')) return null;
  c.p = p;
  return out;
}

/** Colunas de texto e número: trechos `ff ff`, números soltos `00 00`, textos soltos `01 00`; fecha com `ce fa`. */
function textNumeric(c: Cur, count: number, values: number[], text: string[]): void {
  const refs: [number, number][] = [];
  const b = c.b;
  for (let rows = 0; rows < count;) {
    c.need(3);
    if (b[c.p] === 0xff && b[c.p + 1] === 0xff) {
      c.p += 2;
      const n = c.leb();
      if (n === 0 || rows + n > count) throw new OpjError(_t('trecho de linhas inválido na posição {0}', c.p));
      const kind = c.u8();
      if (kind === 0) {
        doubleRows(c, n, values);
        for (let i = 0; i < n; i++) text.push('');
      } else if (kind === 1) {
        // versões de 2018: textos com tamanho na frente; mais novas: índices no conjunto de textos
        const inline = inlineTexts(c, n);
        if (inline) {
          for (const t of inline) { values.push(NaN); text.push(t); }
          rows += n;
          continue;
        }
        for (let r = 0; r < n;) {
          // índices em LEB128: um por linha (ímpar) ou um só repetido (par)
          const [k, literal] = runControl(c, n - r);
          let ref = literal ? 0 : c.leb();
          for (let j = 0; j < k; j++) {
            if (literal) ref = c.leb();
            if (ref) refs.push([values.length, ref]);
            values.push(NaN);
            text.push('');
          }
          r += k;
        }
      } else throw new OpjError(_t('trecho de tipo {0} desconhecido na posição {1}', kind, c.p));
      rows += n;
    } else if (b[c.p] === 0 && b[c.p + 1] === 0) {
      c.p += 2;
      values.push(clean(compactDouble(c, c.u8())));
      text.push('');
      rows++;
    } else if (b[c.p] === 1 && b[c.p + 1] === 0) {
      const ref = b[c.p + 2];
      c.p += 3;
      if (ref) refs.push([values.length, ref]);
      values.push(NaN);
      text.push('');
      rows++;
    } else throw new OpjError(_t('valor inesperado na posição {0}', c.p));
  }
  if (b[c.p] !== 0xce || b[c.p + 1] !== 0xfa) throw new OpjError(_t('coluna sem o fim esperado na posição {0}', c.p));
  c.p += 2;
  // os textos ficam num conjunto comprimido logo depois (nas versões mais novas)
  const L = b[c.p];
  if (refs.length && L > 0 && b[c.p + 1] === 0x01 && b[c.p + 2] === 0x23 && PSET.every((x, i) => b[c.p + 3 + i] === x)) {
    const pool = stringPool(b.subarray(c.p, c.p + 1 + L));
    for (const [row, ref] of refs) text[row] = pool.get(ref) ?? '';
  }
}

/** Trechos de valores de largura fixa (float de 4 bytes, inteiros). */
function fixedRows(c: Cur, count: number, read: () => number, out: number[]): void {
  for (let rows = 0; rows < count;) {
    const [n, literal] = runControl(c, count - rows);
    const stored = literal ? n : 1;
    const vals: number[] = [];
    for (let i = 0; i < stored; i++) vals.push(read());
    for (let j = 0; j < n; j++) out.push(vals[literal ? j : 0]);
    rows += n;
  }
}

// ---------------------------------------------------------------- registros

interface Rec {
  /** Parte fixa decodificada (leiaute do bloco do `.opj`). */
  data: Uint8Array;
  /** Posição logo depois da parte fixa (onde começa o texto do fim, ou um envelope). */
  fixedEnd: number;
}

/** Decodifica fichas de `b[p, end)`; null se não fecharem exatamente em `end`. */
function tokens(b: Uint8Array, p: number, end: number, out: number[]): boolean {
  while (p < end) {
    const t = b[p++];
    if (t < 0x80) {
      if (p + t > end) return false;
      for (let k = 0; k < t; k++) out.push(b[p + k]);
      p += t;
    } else if (t < 0xc0) {
      for (let k = (t & 0x3f) + 3; k > 0; k--) out.push(0);
    } else {
      if (p >= end) return false;
      const v = b[p++];
      for (let k = (t & 0x3f) + 3; k > 0; k--) out.push(v);
    }
  }
  return p === end;
}

/** Registro `80 <tamanho> <fichas>` em `p`; null se não for bem formado. */
function record(b: Uint8Array, p: number): Rec | null {
  if (b[p] !== 0x80 || p + 2 >= b.length) return null;
  let n: number, c: number;
  try { [n, c] = leb(b, p + 1); } catch { return null; }
  if (n < 2 || n > 0x4000 || c + n >= b.length || c - p > 3) return null;
  const out: number[] = [];
  if (!tokens(b, c, c + n, out)) return null;
  return { data: Uint8Array.from(out), fixedEnd: c + n };
}

/**
 * Texto que fecha um registro: fichas até aparecer o zero final (um `00` sozinho é texto vazio).
 * Devolve o texto e a posição seguinte.
 */
function recordTail(b: Uint8Array, p: number): [string, number] {
  if (b[p] === 0) return ['', p + 1];
  const out: number[] = [];
  while (p < b.length && out.length < 65536) {
    const t = b[p++];
    if (t < 0x80) { for (let k = 0; k < t && p + k < b.length; k++) out.push(b[p + k]); p += t; }
    else if (t < 0xc0) for (let k = (t & 0x3f) + 3; k > 0; k--) out.push(0);
    else { const v = b[p++]; for (let k = (t & 0x3f) + 3; k > 0; k--) out.push(v); }
    const z = out.indexOf(0);
    if (z >= 0) return [utf8.decode(Uint8Array.from(out.slice(0, z))), p];
  }
  return [utf8.decode(Uint8Array.from(out)), p];
}

/**
 * Abre as partes compactadas com LZ4 no lugar em que estão (também as que estão dentro de
 * outras), para que a varredura das janelas as enxergue como o resto do arquivo.
 */
function expand(b: Uint8Array, depth = 0): Uint8Array {
  const parts: Uint8Array[] = [];
  let last = 0;
  for (let i = 0; i + 8 < b.length; i++) {
    if ((b[i] !== 4 && b[i] !== 5) || b[i + 1] !== 1) continue;
    let clen: number, q: number;
    try { [clen, q] = leb(b, i + 2); } catch { continue; }
    const end = q + 1 + clen;
    if (clen < 5 || end > b.length || q - i > 6) continue;
    const dlen = b[q + 1] | (b[q + 2] << 8) | (b[q + 3] << 16) | (b[q + 4] << 24);
    if (dlen <= 0 || dlen > 255 * clen || dlen > 1 << 27) continue;
    const out = lz4(b, q + 5, end, dlen);
    if (!out) continue;
    parts.push(b.subarray(last, i), depth < 3 ? expand(out, depth + 1) : out);
    last = end;
    i = end - 1;
  }
  if (!parts.length) return b;
  parts.push(b.subarray(last));
  const total = parts.reduce((n, x) => n + x.length, 0);
  const v = new Uint8Array(total);
  let o = 0;
  for (const x of parts) { v.set(x, o); o += x.length; }
  return v;
}

const STORAGE_END = new TextEncoder().encode('</OriginStorage>');

/**
 * Campo que fecha o registro de uma coluna: `<tamanho> <metadados> 0a` (só `00` sem metadados) e
 * depois `<tamanho> <fichas: nome longo, unidade e comentário com zero final> 0a 00`. Os
 * metadados de colunas importadas trazem um XML (`TREE<OriginStorage>…`) cujo tamanho declarado
 * não fecha; aí o campo é procurado logo depois do fim do XML. Devolve o texto (vazio se não
 * houver) e a posição seguinte, ou null se o campo não tiver essa forma.
 */
function columnField(b: Uint8Array, p: number): [string, number] | null {
  let m: number, q: number;
  try { [m, q] = leb(b, p); } catch { return null; }
  let f: number;
  if (m === 0) f = q;
  else if (b[q + m] === 0x0a) f = q + m + 1;
  else if (b[q] === 1 && b[q + 1] === 7 && b[q + 2] === 0x54 /* T */) {
    let e = -1;
    for (let k = q; k < Math.min(b.length, q + m + 65536) && e < 0; k++) if (STORAGE_END.every((x, j) => b[k + j] === x)) e = k + STORAGE_END.length;
    if (e < 0) return null;
    while (b[e] === 0 && e < q + m + 65536) e++;
    if (b[e] !== 0x0a) return null;
    f = e + 1;
  } else return null;
  const n = b[f];
  if (n === 0) return ['', f + 1];
  if (n === undefined || n >= 0x80 || f + 2 + n >= b.length) return null;
  const out: number[] = [];
  if (!tokens(b, f + 1, f + 1 + n, out)) return null;
  if (out[out.length - 1] !== 0 || b[f + 1 + n] !== 0x0a || b[f + 2 + n] !== 0) return null;
  const s = utf8.decode(Uint8Array.from(out.slice(0, -1)));
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s) ? null : [s, f + 3 + n];
}

const printableName = (s: string, max: number) => s.length > 0 && s.length <= max && /^[\x21-\x7e][\x20-\x7e]*$/.test(s);
const plausibleRect = (h: Block, o: number) => {
  const [l, t, r, bt] = [h.i16(o), h.i16(o + 2), h.i16(o + 4), h.i16(o + 6)];
  return r > l && bt > t && Math.abs(l) < 60000 && Math.abs(bt) < 60000;
};
const finiteAt = (h: Block, ...os: number[]) => os.every((o) => Number.isFinite(h.f64(o)));

/** Tipos de curva conhecidos (linhas, símbolos, barras, erros…). */
const CURVE_TYPE = (t: number) => t >= 200 && t <= 255;
/** A pasta da janela atual (ela mesma ou a que a contém). */
const bookOf = (w: Win | null): Win | undefined => (w?.kind === 'book' ? w : w?.parent);

// ---------------------------------------------------------------- leitura

interface Win {
  kind: 'book' | 'matrix' | 'graph' | 'skip';
  book?: RawBook;
  graph?: OpjGraph;
  matrix?: OpjMatrix;
  /** Aba (planilha) ou camada (gráfico) em leitura; numa matriz, as abas já vistas. */
  layer: number;
  /** Blocos de parâmetros de eixo já lidos na camada. */
  axis: number;
  /** Pasta que contém esta janela (sparklines, gráficos e tabelas de relatório embutidos numa aba). */
  parent?: Win;
  /** Pasta: abas vistas, colunas que ainda não apareceram e colunas vistas na aba atual. */
  sheets?: number;
  pending?: Set<RawColumn>;
  seen?: number;
}

class OpjuParser {
  private readonly b: Uint8Array;
  private books: RawBook[] = [];
  private matrices: OpjMatrix[] = [];
  private graphs: OpjGraph[] = [];
  private warnings: string[] = [];
  /** Nomes dos conjuntos de dados na ordem do arquivo; null = função. */
  private datasets: (string | null)[] = [];

  constructor(bytes: Uint8Array) { this.b = bytes; }

  parse(): OpjFile {
    const b = this.b;
    let nl = b.indexOf(0x0a);
    if (nl < 0 || nl > 200) nl = 0;
    const versionLine = utf8.decode(b.subarray(0, nl));
    const start = this.header();
    let windows = start;
    try {
      windows = this.dataSection(start);
    } catch (e) {
      this.warnings.push(_t('parte das colunas não pôde ser lida ({0})', (e as Error).message));
    }
    try {
      this.windowSection(windows);
    } catch (e) {
      this.warnings.push(_t('parte das janelas não pôde ser lida ({0})', (e as Error).message));
    }
    // abas sem nenhum valor (tabelas de relatório) ficam de fora
    const sheets = assembleSheets(this.books).filter((s) => s.columns.some((c) => c.values.length || c.text?.some((t) => t)));
    return { versionLine, sheets, graphs: this.graphs.filter((g) => g.layers.some((l) => l.curves.length)), matrices: this.matrices, warnings: this.warnings };
  }

  /** Linha de versão, prévia (`PrvwOPJU` + posição das imagens) e cabeçalho global no estilo do `.opj`. */
  private header(): number {
    const b = this.b;
    const mark = new TextEncoder().encode('PrvwOPJU');
    let k = -1;
    for (let i = 0; i < Math.min(b.length, 4096) && k < 0; i++) if (mark.every((x, j) => b[i + j] === x)) k = i;
    if (k < 0) throw new OpjError(_t('projeto .opju sem o cabeçalho esperado'));
    let p = k + 16;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let i = 0; i < 2; i++) {
      if (p + 5 > b.length || b[p + 4] !== 0x0a) throw new OpjError(_t('cabeçalho do projeto .opju inválido'));
      const n = dv.getUint32(p, true);
      p += 5 + (n > 0 ? n + 1 : 0);
    }
    return p;
  }

  // ------------------------------------------------------------ colunas

  private dataSection(p: number): number {
    const b = this.b;
    for (;;) {
      while (p < b.length && b[p] === 0) p++;
      if (p >= b.length) throw new OpjError(_t('a seção de colunas não termina'));
      if (b[p] === 0x0a) return p + 2;
      p = this.dataSet(p);
    }
  }

  private dataSet(p: number): number {
    const b = this.b;
    const r = record(b, p);
    if (!r) throw new OpjError(_t('coluna ilegível na posição {0}', p));
    const h = new Block(r.data, utf8);
    p = r.fixedEnd;
    // 00 (versões de 2018) ou envelope com o tamanho dos valores (versões mais novas)
    if (b[p] === 0) p++;
    else p += 2 + b[p + 1];
    if (b[p] === 0x0a) p++;
    const c = new Cur(b, p);
    const kind = c.u8();
    if (kind !== 4 && kind !== 5) throw new OpjError(_t('bloco de valores inesperado na posição {0}', p));
    const count = c.leb();
    const values: number[] = [];
    const text: string[] = [];
    const base = h.u8(0x16);
    const width = h.u8(0x3d) || 8;
    const unsigned = isUnsigned(h.u8(0x3f));
    let imag: number[] | undefined;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    // colunas de texto também podem vir no formato de texto e número (trechos `ff ff`)
    if (width === 10 || (width > 16 && b[c.p] === 0xff && b[c.p + 1] === 0xff)) textNumeric(c, count, values, text);
    else if (width === 8) doubleRows(c, count, values);
    else if (width > 16) {
      for (let i = 0; i < count; i++) {
        const n = c.u8();
        c.need(n);
        text.push(utf8.decode(b.subarray(c.p, c.p + n)));
        values.push(NaN);
        c.p += n;
      }
    } else if (width === 16) {
      // complexo: partes real e imaginária intercaladas
      const both: number[] = [];
      for (let rows = 0; rows < count;) {
        const [n] = runControl(c, count - rows);
        const marker = c.u8();
        if (marker === 0x0c) fpc(c, 2 * n, both);
        else if (marker === 0x65) { c.u8(); for (let i = 0; i < 2 * n; i++) both.push(NaN); }
        else { const re = compactDouble(c, marker), im = compactDouble(c, c.u8()); for (let i = 0; i < n; i++) both.push(re, im); }
        rows += n;
      }
      imag = [];
      for (let i = 0; i < both.length; i += 2) {
        values.push(clean(both[i]));
        imag.push(Number.isNaN(clean(both[i])) ? NaN : clean(both[i + 1]));
      }
    } else if (width === 4 && base === 3) {
      fixedRows(c, count, () => { c.need(4); const v = dv.getFloat32(c.p, true); c.p += 4; return v; }, values);
    } else if (width === 4) {
      fixedRows(c, count, () => { const u = c.leb(); return unsigned ? u : (u % 2 ? -(u + 1) / 2 : u / 2); }, values);
    } else if (width === 2) {
      fixedRows(c, count, () => { c.need(2); const v = unsigned ? dv.getUint16(c.p, true) : dv.getInt16(c.p, true); c.p += 2; return v; }, values);
    } else if (width === 1) {
      fixedRows(c, count, () => { const v = c.u8(); return unsigned ? v : (v << 24) >> 24; }, values);
    } else throw new OpjError(_t('coluna de tipo desconhecido (largura {0}) na posição {1}', width, p));
    p = c.p;
    // sequência atrás dos valores: <tamanho> <conteúdo> <separador>
    // (o tamanho é LEB128: as propriedades da coluna podem passar de 127 bytes)
    try {
      const [n, q] = leb(b, p);
      if (n > 0 && q - p <= 3 && q + n < b.length && (b[q + n] === 0x0a || b[q + n] === 0)) p = q + n + 1;
    } catch { /* sem sequência */ }
    this.datasets.push(this.column(h, values, text, imag));
    return p;
  }

  /** Guarda os valores de uma coluna ou de uma aba de matriz; devolve o nome do conjunto de dados (null = função). */
  private column(h: Block, values: number[], text: string[], imag?: number[]): string | null {
    const dataset = h.str(0x58, 25);
    const place = placeDataset(this.books, this.matrices, dataset, h.u16(0x16));
    if (!place) {
      const ms = matrixSheetOf(this.matrices, dataset);
      if (!ms) return null;
      ms.values = values;
      return dataset;
    }
    const { book, colName, sheet } = place;
    const firstRow = h.i32(0x1d), lastRow = h.i32(0x21);
    const n = values.length;
    const lo = Math.max(0, Math.min(firstRow, n));
    const hi = lastRow > lo && lastRow <= n ? lastRow : n;
    const used = (v: number[]) => (lo > 0 ? new Array(lo).fill(NaN).concat(v.slice(lo, hi)) : v.slice(0, hi));
    const col: RawColumn = { dataset, name: colName, sheet, role: 'Y', comment: '', values: used(values) };
    if (imag) col.imag = used(imag);
    if (text.some((t) => t !== '')) col.text = lo > 0 ? new Array(lo).fill('').concat(text.slice(lo, hi)) : text.slice(0, hi);
    trimEnd(col);
    book.columns.push(col);
    return dataset;
  }

  // ------------------------------------------------------------ janelas

  private windowSection(start: number): void {
    const v = expand(this.b.subarray(start));
    let win: Win | null = null;
    let pendingAnn: Block | null = null;
    const ds = (i: number) => this.datasets[i - 1] ?? null;
    for (let i = 0; i < v.length;) {
      const r = v[i] === 0x80 ? record(v, i) : null;
      if (!r) { i++; continue; }
      const h = new Block(r.data, utf8);
      const len = r.data.length;
      const [tail, next] = recordTail(v, r.fixedEnd);

      // texto da anotação anterior (o 1º bloco dela; o texto vem no fim)
      if (pendingAnn) {
        const layer = win?.graph?.layers[win.layer];
        if (layer) graphAnnotation(layer, pendingAnn, h, new Block(new TextEncoder().encode(tail + '\0'), utf8));
        pendingAnn = null;
        i = next;
        continue;
      }

      // cabeçalho de janela: nome em 0x02, página em 0x23, modelo em 0x45
      const name = h.str(0x02, 25);
      if (len >= 0x60 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && h.u8(0x02 + name.length) === 0 && printableName(h.str(0x45, 20), 20)
        && h.i16(0x23) > 0 && h.i16(0x25) > 0) {
        // janela entre o cabeçalho de uma aba e as colunas dela: é parte da aba (sparkline, relatório)
        const bw = bookOf(win);
        const own = this.books.some((x) => same(x.name, name)) || this.matrices.some((x) => same(x.name, name));
        win = bw && bw.sheets! > 0 && bw.seen === 0 && !own ? { kind: 'skip', layer: 0, axis: 0, parent: bw } : this.window(name, h, tail);
        i = next;
        continue;
      }

      // pasta (ou janela embutida nela): abas e colunas
      const bw = bookOf(win);
      if (bw) {
        const book = bw.book!;
        // cabeçalho de aba: 0x5e em 0x02 e o nome da aba no texto final
        if (len >= 0x100 && len < 0x1a0 && h.u8(0x02) === 0x5e && tail && tail.length <= 64 && !/[\u0000-\u001f\ufffd]/.test(tail)) {
          bw.layer = bw.sheets!++;
          bw.seen = 0;
          book.sheetNames[bw.layer] = tail;
          win = bw;
          i = next;
          continue;
        }
        // coluna: papel em 0x11, nome em 0x12
        const colName = h.str(0x12, 25);
        if (len >= 0x40 && /^[A-Za-z][\w.]*$/.test(colName) && h.u8(0x11) < 16) {
          const col = [...bw.pending!].find((c) => c.name === colName && c.sheet === bw.layer)
            ?? [...bw.pending!].find((c) => c.name === colName);
          // uma coluna da pasta encerra a janela embutida que vinha antes dela
          if (col || win === bw) bw.seen!++;
          if (col) {
            win = bw;
            bw.pending!.delete(col);
            (book.order[col.sheet] ??= []).push(col);
            col.role = ROLE_CODE[h.u8(0x11)] ?? 'N';
            // nome longo, unidade e comentário logo depois (o registro não tem texto final)
            const f = columnField(v, r.fixedEnd);
            if (f) col.comment = stripStorage(f[0]);
            i = f ? f[1] : r.fixedEnd;
            continue;
          }
        }
        if (win === bw) {
          // anotações da planilha (fórmulas): pula o bloco seguinte junto
          if (len >= 0x60 && len < 0x100 && printableName(h.str(0x46, 41), 41)) {
            const r2 = record(v, next);
            i = r2 ? recordTail(v, r2.fixedEnd)[1] : next;
            continue;
          }
          i++;
          continue;
        }
      }
      if (win?.kind === 'matrix') {
        const m = win.matrix!;
        // cabeçalho de camada (uma por aba): só vale se linhas × colunas bater com os valores
        if (len >= 0x100 && len < 0x1a0 && win.layer < m.sheets.length && m.sheets[win.layer].values.length && matrixLayer(m, win.layer, h)) {
          win.layer++;
          i = next;
          continue;
        }
        // coordenadas: anotações X1, X2, Y1 e Y2 da aba; o número vem no registro seguinte
        const an = h.str(0x46, 41);
        const r2 = len >= 0x60 && len < 0x100 && /^[XY][12]$/.test(an) ? record(v, next) : null;
        if (r2) {
          const [t2, n2] = recordTail(v, r2.fixedEnd);
          const s = m.sheets[Math.max(0, win.layer - 1)];
          if (matrixAnnotation(s, an, new Block(r2.data, utf8).str(0)) || matrixAnnotation(s, an, t2)) { i = n2; continue; }
        }
        i++;
        continue;
      }
      if (!win || win.kind === 'skip') { i++; continue; }

      if (win.kind === 'graph') {
        const g = win.graph!;
        const layer = g.layers[win.layer];
        // curva: tipo em 0x4c e conjuntos de dados de Y (e X) válidos
        if (layer && len >= 0x1a0 && CURVE_TYPE(h.u8(0x4c))) {
          const y = h.u16(0x04), x = h.u16(0x23);
          if (y >= 1 && y <= this.datasets.length && x <= this.datasets.length) {
            layer.curves.push(graphCurve(h, ds));
            i = next;
            continue;
          }
          if (y === 0 && x === 0 && (h.u8(0x4c) === 200 || h.u8(0x4c) === 232)) {
            // parâmetros dos eixos: seis blocos para o X, seis para o Y (e o Z, ignorado)
            if (win.axis < 12) axisParameter(win.axis < 6 ? layer.x : layer.y, win.axis % 6, h);
            win.axis++;
            i = next;
            continue;
          }
        }
        // cabeçalho de camada: faixas dos eixos e retângulo plausíveis
        if (len >= 0x100 && len < 0x1a0 && plausibleRect(h, 0x71) && finiteAt(h, 0x0f, 0x17, 0x3a, 0x42)) {
          g.layers.push(graphLayer(h));
          win.layer = g.layers.length - 1;
          win.axis = 0;
          i = next;
          continue;
        }
        // anotação: nome em 0x46; o bloco seguinte traz o texto
        if (layer && len >= 0x60 && len < 0x100 && printableName(h.str(0x46, 41), 41)) {
          pendingAnn = h;
          i = next;
          continue;
        }
      }
      i++;
    }
  }

  /** Janela nova: pasta de planilhas, matriz ou gráfico (pelo nome, como no `.opj`). */
  private window(name: string, h: Block, tail: string): Win {
    const label = stripStorage(tail);
    const shortLabel = same(firstLine(label), name) ? '' : firstLine(label);
    const book = this.books.find((b) => same(b.name, name));
    if (book) {
      if (!book.label) book.label = shortLabel;
      return { kind: 'book', book, layer: 0, axis: 0, sheets: 0, seen: 0, pending: new Set(book.columns) };
    }
    const matrix = this.matrices.find((m) => same(m.name, name));
    if (matrix) {
      if (!matrix.label) matrix.label = shortLabel;
      return { kind: 'matrix', matrix, layer: 0, axis: 0 };
    }
    // a mesma janela aparece de novo (cópias guardadas dentro de outras partes): fica a primeira
    if (this.graphs.some((g) => same(g.name, name))) return { kind: 'skip', layer: 0, axis: 0 };
    const graph: OpjGraph = { name, label: shortLabel, width: h.i16(0x23), height: h.i16(0x25), layers: [], layout: h.str(0x45, 20) === 'LAYOUT' };
    this.graphs.push(graph);
    return { kind: 'graph', graph, layer: 0, axis: 0 };
  }
}

