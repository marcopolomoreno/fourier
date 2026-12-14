/**
 * Matrizes: uma tabela de números em linhas e colunas, como uma imagem, com as coordenadas x de
 * cada coluna e y de cada linha. Uma matriz do projeto tem uma ou mais abas (por exemplo, a
 * luminância e os canais R, G e B de uma foto). Sem DOM.
 *
 * Linha 0 é a de cima (como na imagem e na tela); no mapa de cor ela fica no alto, porque o y
 * cresce de baixo para cima: a linha de baixo está em `y1` e a de cima em `y2`.
 */
import { MAX_CELLS, type MapGrid } from './colormap';
import { _t } from './i18n';

export interface MatrixSheet {
  /** Identificador estável da aba (o mapa de cor aponta para ela). */
  id: string;
  name: string;
  rows: number;
  cols: number;
  /** Valores por linhas, a de cima primeiro (`rows × cols`); NaN = célula vazia. */
  values: Float64Array;
  /** x da primeira e da última coluna. */
  x1: number;
  x2: number;
  /** y da linha de baixo (a última) e da de cima (a primeira). */
  y1: number;
  y2: number;
  /** O que os valores são (vai para o título da barra de cores) e a unidade deles. */
  longName: string;
  units: string;
  /** Unidade de x e de y (a mesma nos dois, como numa imagem). */
  xyUnits: string;
  comment: string;
}

/** Matriz do projeto: uma janela com uma aba por `MatrixSheet`. */
export interface MatrixItem { kind: 'matrix'; id: string; name: string; sheets: MatrixSheet[]; source?: string }

/** Aba `id` da matriz, ou a primeira se ela não existir mais. */
export function matrixTab(mx: MatrixItem | undefined, id?: string): MatrixSheet | undefined {
  return mx && (mx.sheets.find((t) => t.id === id) ?? mx.sheets[0]);
}

/** Título do que a aba guarda: o nome longo com a unidade, ou o nome da aba. */
export function matrixTitle(m: MatrixSheet): string {
  const base = m.longName || m.name;
  return m.units ? `${base} (${m.units})` : base;
}

/** Linhas e colunas de uma matriz nova vazia. */
export const NEW_MATRIX_SIZE = 32;
/** Limite de células de uma aba (o mesmo dos mapas de cor). */
export const MAX_MATRIX_CELLS = MAX_CELLS;

/** Aba nova: coordenadas 1…cols em x e 1…rows em y (a linha de cima em y = rows). */
export function newMatrixSheet(id: string, name: string, rows: number, cols: number, values?: ArrayLike<number>): MatrixSheet {
  checkSize(rows, cols);
  const v = new Float64Array(rows * cols).fill(NaN);
  if (values) v.set(Array.prototype.slice.call(values, 0, rows * cols));
  return { id, name, rows, cols, values: v, x1: 1, x2: Math.max(1, cols), y1: 1, y2: Math.max(1, rows), longName: '', units: '', xyUnits: '', comment: '' };
}

function checkSize(rows: number, cols: number): void {
  if (!(Number.isInteger(rows) && Number.isInteger(cols) && rows >= 1 && cols >= 1)) throw new Error(_t('a matriz precisa de pelo menos uma linha e uma coluna'));
  if (rows * cols > MAX_MATRIX_CELLS) throw new Error(_t('a matriz teria {0} × {1} células; o limite é de 4 milhões', rows, cols));
}

export const matrixAt = (m: MatrixSheet, r: number, c: number): number => (r >= 0 && r < m.rows && c >= 0 && c < m.cols ? m.values[r * m.cols + c] : NaN);

/** Passo entre colunas e entre linhas (0 com uma só). */
export const stepX = (m: MatrixSheet): number => (m.cols > 1 ? (m.x2 - m.x1) / (m.cols - 1) : 0);
export const stepY = (m: MatrixSheet): number => (m.rows > 1 ? (m.y2 - m.y1) / (m.rows - 1) : 0);
/** x da coluna `c` e y da linha `r` (contada de cima). */
export const xOf = (m: MatrixSheet, c: number): number => m.x1 + c * stepX(m);
export const yOf = (m: MatrixSheet, r: number): number => m.y2 - r * stepY(m);

/** Mínimo e máximo dos valores (NaN nos dois se não houver nenhum). */
export function matrixRange(m: MatrixSheet): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const v of m.values) if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return lo <= hi ? [lo, hi] : [NaN, NaN];
}

/** Problema nas coordenadas, ou null. */
export function coordsProblem(c: { x1: number; x2: number; y1: number; y2: number }, rows: number, cols: number): string | null {
  if (![c.x1, c.x2, c.y1, c.y2].every(Number.isFinite)) return _t('Informe as coordenadas x e y.');
  if (cols > 1 && !(c.x2 > c.x1)) return _t('O x da última coluna deve ser maior que o da primeira.');
  if (rows > 1 && !(c.y2 > c.y1)) return _t('O y da linha de cima deve ser maior que o da linha de baixo.');
  return null;
}

/** Grade do mapa de cor de uma aba: x e y crescentes, a linha de cima da matriz no alto. */
export function matrixToGrid(m: MatrixSheet): MapGrid {
  const nx = m.cols, ny = m.rows;
  if (nx < 2 || ny < 2) throw new Error(_t('a matriz precisa de pelo menos duas linhas e duas colunas'));
  const bad = coordsProblem(m, ny, nx);
  if (bad) throw new Error(bad.replace(/\.$/, '').toLowerCase());
  const z = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) z.set(m.values.subarray((ny - 1 - j) * nx, (ny - j) * nx), j * nx);
  const dx = stepX(m), dy = stepY(m);
  return {
    x: Float64Array.from({ length: nx }, (_, i) => m.x1 + i * dx),
    y: Float64Array.from({ length: ny }, (_, j) => m.y1 + j * dy),
    z,
  };
}

/**
 * Muda o tamanho: o que cabe fica no mesmo lugar (a partir do canto de cima à esquerda), o novo
 * vem vazio. O passo de x e de y continua o mesmo; com uma só coluna (ou linha) antes, passo 1.
 */
export function resizeMatrix(m: MatrixSheet, rows: number, cols: number): void {
  checkSize(rows, cols);
  const dx = stepX(m) || 1, dy = stepY(m) || 1;
  const v = new Float64Array(rows * cols).fill(NaN);
  for (let r = 0; r < Math.min(rows, m.rows); r++) v.set(m.values.subarray(r * m.cols, r * m.cols + Math.min(cols, m.cols)), r * cols);
  // a linha de cima continua no mesmo y; o y da de baixo acompanha o número de linhas
  m.x2 = m.x1 + (cols - 1) * dx;
  m.y1 = m.y2 - (rows - 1) * dy;
  Object.assign(m, { rows, cols, values: v });
}

/** Troca linhas por colunas (a coluna da esquerda vira a linha de cima); x e y trocam de faixa. */
export function transposeMatrix(m: MatrixSheet): void {
  const { rows, cols, values } = m;
  const v = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) v[c * rows + r] = values[r * cols + c];
  const [x1, x2, y1, y2] = [m.y1, m.y2, m.x1, m.x2];
  Object.assign(m, { rows: cols, cols: rows, values: v, x1, x2, y1, y2 });
}

/** Espelha: `'v'` troca a linha de cima pela de baixo; `'h'`, a coluna da esquerda pela da direita. */
export function flipMatrix(m: MatrixSheet, dir: 'h' | 'v'): void {
  const { rows, cols, values } = m;
  const v = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const src = dir === 'v' ? rows - 1 - r : r;
    for (let c = 0; c < cols; c++) v[r * cols + c] = values[src * cols + (dir === 'h' ? cols - 1 - c : c)];
  }
  m.values = v;
}

/** Matriz feita de colunas (de uma planilha): coluna i da planilha = coluna i da matriz. */
export function matrixFromColumns(id: string, name: string, columns: ArrayLike<number>[]): MatrixSheet {
  const cols = columns.length, rows = Math.max(0, ...Array.from(columns, (c) => c.length));
  const m = newMatrixSheet(id, name, Math.max(1, rows), Math.max(1, cols));
  columns.forEach((col, c) => { for (let r = 0; r < col.length; r++) m.values[r * m.cols + c] = Number.isFinite(col[r]) ? col[r] : NaN; });
  return m;
}

/** As colunas da matriz, para uma planilha. */
export function matrixColumns(m: MatrixSheet): number[][] {
  return Array.from({ length: m.cols }, (_, c) => Array.from({ length: m.rows }, (_, r) => m.values[r * m.cols + c]));
}

/** A matriz como três colunas X, Y, Z (linha por linha, de cima para baixo), sem as células vazias. */
export function matrixToXYZ(m: MatrixSheet): { x: number[]; y: number[]; z: number[] } {
  const x: number[] = [], y: number[] = [], z: number[] = [];
  for (let r = 0; r < m.rows; r++) {
    const yr = yOf(m, r);
    for (let c = 0; c < m.cols; c++) {
      const v = m.values[r * m.cols + c];
      if (v !== v) continue;
      x.push(xOf(m, c)); y.push(yr); z.push(v);
    }
  }
  return { x, y, z };
}

/**
 * Cola um bloco de valores (linhas de texto já convertidas) a partir da linha `r0`, coluna `c0`;
 * a matriz cresce se o bloco passar da borda. Devolve se cresceu.
 */
export function pasteBlock(m: MatrixSheet, r0: number, c0: number, block: number[][]): boolean {
  const rows = Math.max(m.rows, r0 + block.length), cols = Math.max(m.cols, c0 + Math.max(0, ...block.map((b) => b.length)));
  const grew = rows !== m.rows || cols !== m.cols;
  if (grew) resizeMatrix(m, rows, cols);
  block.forEach((line, i) => line.forEach((v, j) => { m.values[(r0 + i) * m.cols + c0 + j] = v; }));
  return grew;
}

/** Valores para o .fpj: NaN vira null. */
export function matrixValuesToJson(v: Float64Array): (number | null)[] {
  return Array.from(v, (x) => (Number.isFinite(x) ? x : null));
}

/** Confere e conserta uma aba lida de um arquivo (valores como lista, campos faltando). */
export function matrixSheetFromJson(raw: Record<string, unknown>, fallbackId: string): MatrixSheet {
  const rows = Number(raw.rows), cols = Number(raw.cols);
  checkSize(rows, cols);
  const list = Array.isArray(raw.values) ? (raw.values as unknown[]) : [];
  const v = new Float64Array(rows * cols).fill(NaN);
  for (let i = 0; i < Math.min(list.length, v.length); i++) { const x = list[i]; if (typeof x === 'number') v[i] = x; }
  const num = (k: string, d: number) => (typeof raw[k] === 'number' && Number.isFinite(raw[k]) ? (raw[k] as number) : d);
  const str = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string) : '');
  return {
    id: str('id') || fallbackId, name: str('name') || _t('Matriz'), rows, cols, values: v,
    x1: num('x1', 1), x2: num('x2', cols), y1: num('y1', 1), y2: num('y2', rows),
    longName: str('longName'), units: str('units'), xyUnits: str('xyUnits'), comment: str('comment'),
  };
}
