/**
 * Estilo das células de uma planilha de projeto `.opj` (cor do texto e negrito).
 *
 * Cada aba guarda, na anotação `__LayerGridStyle`, a grade serializada pela biblioteca gráfica
 * do programa de origem (MFC): nomes de classes (`CGXStylesMap`, `CGXStyle`…) e, depois do
 * `CGXSpanCellPool`, um número de registros seguido dos registros de estilo por faixa de células.
 * Um registro tem:
 *
 *   4 × uint32  linha0, coluna0, linha1, coluna1 (faixa; a linha 0 e a coluna 0 são os cabeçalhos)
 *   uint16      versão (6)
 *   uint32      máscara dos campos presentes
 *   [0x01] uint32 e [0x02] uint32   (sem significado conhecido; só são pulados)
 *   [0x20] uint32   cor do texto, COLORREF (R no byte baixo)
 *   [0x200] objeto  fonte: etiqueta da classe (0xFFFF + nome na 1ª vez, 0x8000|n depois),
 *                   uint16 versão, uint32 máscara; com 0x40, uint16 com o peso (700 = negrito)
 *   8 bytes     zeros
 *
 * A 1ª linha de dados da grade (4 ou 5, conforme as linhas de cabeçalho da aba) fica numa
 * sequência de uint32 `4, N, 4, 1` perto do fim do bloco.
 *
 * As faixas se aplicam na ordem em que estão no arquivo (a última vence). Os registros foram
 * conferidos contra um PDF exportado pelo próprio programa; máscaras ou fontes que não se
 * conhecem interrompem a leitura (o que veio antes vale), sem erro. Sem DOM.
 */

/** Estilo de uma célula, na forma do Fourier. */
export interface OpjCellStyle { color?: string; bold?: boolean }

/** Faixa de células (linhas e colunas da grade, inclusive) e o que ela muda; `null` desfaz. */
export interface GridRange { r0: number; c0: number; r1: number; c1: number; color?: string | null; bold?: boolean }

/** Estilos de uma aba: as faixas e a linha da grade em que começam os dados (null se não deu para achar). */
export interface GridStyles { ranges: GridRange[]; firstRow: number | null }

const KNOWN = 0x01 | 0x02 | 0x20 | 0x200;
const POOL = 'CGXSpanCellPool';
const MAX_RECORDS = 5000;

/** Cor COLORREF em `#rrggbb`; preto e cores automáticas (byte alto diferente de zero) viram `null`. */
function colorOf(v: number): string | null {
  if (v >>> 24 !== 0 || (v & 0xffffff) === 0) return null;
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(v & 0xff)}${h((v >>> 8) & 0xff)}${h((v >>> 16) & 0xff)}`;
}

function indexOf(b: Uint8Array, text: string): number {
  outer: for (let i = 0; i + text.length <= b.length; i++) {
    for (let k = 0; k < text.length; k++) if (b[i + k] !== text.charCodeAt(k)) continue outer;
    return i;
  }
  return -1;
}

/** Um registro a partir de `p`; null se não parece um (ou tem partes desconhecidas). */
function record(v: DataView, p: number): { end: number; range: GridRange } | null {
  const n = v.byteLength;
  if (p + 22 > n) return null;
  const r0 = v.getUint32(p, true), c0 = v.getUint32(p + 4, true), r1 = v.getUint32(p + 8, true), c1 = v.getUint32(p + 12, true);
  if (!(r0 <= r1 && r1 < 100000 && c0 <= c1 && c1 < 10000)) return null;
  if (v.getUint16(p + 16, true) !== 6) return null;
  const mask = v.getUint32(p + 18, true);
  if (mask & ~KNOWN) return null;
  let o = p + 22;
  const range: GridRange = { r0, c0, r1, c1 };
  if (mask & 0x01) o += 4;
  if (mask & 0x02) o += 4;
  if (mask & 0x20) {
    if (o + 4 > n) return null;
    range.color = colorOf(v.getUint32(o, true));
    o += 4;
  }
  if (mask & 0x200) {
    if (o + 2 > n) return null;
    const tag = v.getUint16(o, true);
    o += 2;
    if (tag === 0xffff) {
      if (o + 4 > n) return null;
      o += 2; // versão do esquema
      o += 2 + v.getUint16(o, true); // nome da classe
    } else if (!(tag & 0x8000)) return null;
    if (o + 6 > n) return null;
    o += 2; // versão da fonte
    const fm = v.getUint32(o, true);
    o += 4;
    if (fm & ~0x40) return null;
    if (fm & 0x40) {
      if (o + 2 > n) return null;
      range.bold = v.getUint16(o, true) >= 600;
      o += 2;
    }
  }
  o += 8;
  return o <= n ? { end: o, range } : null;
}

/** A linha da grade onde começam os dados: o `N` da sequência `4, N, 4, 1` (de uint32) no fim do bloco. */
function firstDataRow(v: DataView): number | null {
  let found: number | null = null;
  for (let o = Math.max(0, v.byteLength - 96); o + 16 <= v.byteLength; o++) {
    const n = v.getUint32(o + 4, true);
    if (v.getUint32(o, true) === 4 && v.getUint32(o + 8, true) === 4 && v.getUint32(o + 12, true) === 1 && n >= 4 && n <= 12) found = n;
  }
  return found;
}

/** As faixas de estilo de uma aba (nenhuma se o bloco não as tem). */
export function gridStyles(b: Uint8Array): GridStyles {
  const pool = indexOf(b, POOL);
  if (pool < 0) return { ranges: [], firstRow: null };
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // o número de registros vem logo antes do primeiro; procura-se a posição em que a cadeia fecha
  for (let p = pool + POOL.length; p + 4 < b.length; p++) {
    const count = v.getUint32(p, true);
    if (count < 1 || count > MAX_RECORDS) continue;
    const out: GridRange[] = [];
    let q = p + 4;
    for (let k = 0; k < count; k++) {
      const r = record(v, q);
      if (!r) break;
      out.push(r.range);
      q = r.end;
    }
    if (out.length === count) return { ranges: out, firstRow: firstDataRow(v) };
  }
  return { ranges: [], firstRow: null };
}

/**
 * Estilos das células de uma coluna (`col` é a posição na grade, 1 = a primeira coluna) para as
 * `rows` linhas de dados. Só ficam as células com cor ou negrito.
 */
export function columnStyles(grid: GridStyles, col: number, rows: number): Record<number, OpjCellStyle> | undefined {
  const out: Record<number, OpjCellStyle> = {};
  const first = grid.firstRow;
  if (first === null) return undefined;
  for (const g of grid.ranges) {
    if (col < g.c0 || col > g.c1) continue;
    for (let r = Math.max(g.r0, first); r <= g.r1 && r - first < rows; r++) {
      const i = r - first;
      const st: OpjCellStyle = { ...out[i] };
      if (g.color !== undefined) { if (g.color) st.color = g.color; else delete st.color; }
      if (g.bold !== undefined) { if (g.bold) st.bold = true; else delete st.bold; }
      if (st.color || st.bold) out[i] = st;
      else delete out[i];
    }
  }
  return Object.keys(out).length ? out : undefined;
}
