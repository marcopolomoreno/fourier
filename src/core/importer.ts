/**
 * Importação de dados em colunas (.txt, .dat, .csv): detecta codificação, separador, separador
 * decimal e linhas de cabeçalho (nomes e, se houver, unidades).
 *
 * Exemplos reais: o .txt do SimuFísica (espaço, ponto decimal, nomes na 1ª linha) e o .csv dele
 * (ponto e vírgula, vírgula decimal).
 */
import { _t } from './i18n';


export type Delimiter = '\t' | ';' | ',' | ' ' | 'espacos';

export interface ImportOptions {
  delimiter?: Delimiter;      // padrão: detectar
  decimal?: '.' | ',';        // padrão: detectar
  headerLines?: number;       // padrão: detectar
}

export interface ImportedColumn {
  name: string;
  units: string;
  values: number[];
  /** Texto das células que não são números (coluna de rótulos). */
  text?: string[];
}

export interface ImportResult {
  columns: ImportedColumn[];
  delimiter: Delimiter;
  decimal: '.' | ',';
  headerLines: number;
  /** Linhas de dados (sem cabeçalho e sem comentários). */
  rows: number;
}

/** Decodifica bytes: UTF-8 (com ou sem BOM), UTF-16 com BOM ou Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function splitLine(line: string, d: Delimiter): string[] {
  if (d === 'espacos') return line.trim().split(/\s+/);
  if (d === ' ') return line.trim().split(/ +/);
  // aspas no estilo CSV
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const NUM_DOT = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const NUM_COMMA = /^[+-]?(\d+,?\d*|,\d+)([eE][+-]?\d+)?$/;
const SPECIAL = /^([+-]?(inf|infinity|∞)|nan|--|-)$/i;

export function parseNumber(s: string, decimal: '.' | ','): number {
  const t = s.trim();
  if (t === '') return NaN;
  if (decimal === '.' ? NUM_DOT.test(t) : NUM_COMMA.test(t)) return parseFloat(decimal === ',' ? t.replace(',', '.') : t);
  if (/^[+-]?(inf|infinity|∞)$/i.test(t)) return t.startsWith('-') ? -Infinity : Infinity;
  return NaN;
}

const isNumeric = (s: string, decimal: '.' | ',') => {
  const t = s.trim();
  return (decimal === '.' ? NUM_DOT : NUM_COMMA).test(t) || SPECIAL.test(t);
};

const isComment = (l: string) => /^\s*(#|%|\/\/|!)/.test(l);

export function importText(text: string, opts: ImportOptions = {}): ImportResult {
  // um ou outro caractere nulo passa (há aparelhos que os deixam no fim); muitos são de arquivo binário
  if (text.split('\0').length - 1 > Math.max(8, text.length / 100)) {
    throw new Error(_t('o arquivo não é de texto (planilhas .xlsx, imagens e PDFs não são importados)'));
  }
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim() !== '' && !isComment(l));
  if (lines.length === 0) throw new Error(_t('o arquivo não tem dados'));
  const sample = lines.slice(-Math.min(lines.length, 200));

  // pontua cada combinação separador × decimal pela consistência do número de campos numéricos
  const delims: Delimiter[] = opts.delimiter ? [opts.delimiter] : ['\t', ';', ',', 'espacos'];
  const decimals: ('.' | ',')[] = opts.decimal ? [opts.decimal] : ['.', ','];
  let best = { score: -1, d: 'espacos' as Delimiter, dec: '.' as '.' | ',', fields: 1 };
  for (const d of delims) {
    for (const dec of decimals) {
      if (d === ',' && dec === ',') continue;
      const counts = new Map<number, number>();
      let numericCells = 0, otherCells = 0, used = 0;
      for (const l of sample) {
        const f = splitLine(l, d);
        const num = f.filter((c) => isNumeric(c, dec)).length;
        if (num === 0) continue; // linha de cabeçalho (ou ilegível nesta combinação)
        used++;
        counts.set(f.length, (counts.get(f.length) ?? 0) + 1);
        numericCells += num;
        otherCells += f.filter((c) => c !== '' && !isNumeric(c, dec)).length;
      }
      if (used === 0) continue;
      const [fields, freq] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      // preferência: mais campos numéricos, colunas consistentes; vírgula decimal só se necessária
      const score = (freq / used) * (numericCells - 2 * otherCells) * (fields > 1 ? 1 : 0.5) - (dec === ',' ? 0.001 : 0);
      if (score > best.score) best = { score, d, dec, fields };
    }
  }
  const { d, dec } = best;
  let nf = best.fields;
  const rows = lines.map((l) => splitLine(l, d));

  // cabeçalho: linhas iniciais com menos da metade dos campos numéricos
  let header = opts.headerLines;
  if (header === undefined) {
    header = 0;
    while (header < Math.min(rows.length - 1, 5)) {
      const r = rows[header];
      const num = r.filter((c) => isNumeric(c, dec)).length;
      if (num >= Math.max(1, r.length / 2)) break;
      header++;
    }
  }
  for (let i = header; i < rows.length; i++) nf = Math.max(nf, rows[i].length);

  const columns: ImportedColumn[] = [];
  for (let j = 0; j < nf; j++) {
    const values: number[] = [];
    const text: string[] = [];
    let hasText = false;
    for (let i = header; i < rows.length; i++) {
      const cell = rows[i][j] ?? '';
      const v = parseNumber(cell, dec);
      values.push(v);
      text.push(cell);
      if (Number.isNaN(v) && cell !== '' && !SPECIAL.test(cell)) hasText = true;
    }
    const name = header > 0 ? (rows[0][j] ?? '') : '';
    const units = header > 1 ? (rows[1][j] ?? '') : '';
    columns.push({ name, units, values, ...(hasText ? { text } : {}) });
  }
  return { columns, delimiter: d, decimal: dec, headerLines: header, rows: rows.length - header };
}

/** Separa o nome e a unidade em "t (s)" ou "theta1 [rad]". */
export function splitUnits(name: string): { name: string; units: string } {
  const m = /^(.*?)\s*[([]([^()[\]]+)[)\]]\s*$/.exec(name);
  return m && m[1] ? { name: m[1], units: m[2] } : { name, units: '' };
}
