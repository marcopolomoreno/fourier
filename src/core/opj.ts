/**
 * Leitor de projetos `.opj` de outro programa de análise de dados (formato binário antigo,
 * até ~2017). Lê as planilhas (colunas, papéis X/Y/erros/rótulo, valores numéricos e de texto,
 * nome longo, unidade e comentário) e os gráficos (camadas, eixos, curvas, legenda e textos).
 * Matrizes: valores, linhas, colunas e coordenadas de cada aba.
 *
 * A estrutura do arquivo segue a da liborigin (OriginAnyParser.cpp, de Miquel Garriga e outros,
 * GPL-3): uma sequência de blocos `[tamanho uint32 LE]\n[dados]\n`, em listas terminadas por um
 * bloco de tamanho zero: cabeçalho global, conjuntos de dados (colunas), janelas (planilhas,
 * matrizes, gráficos) com camadas, anotações, curvas e parâmetros de eixos.
 *
 * Sem DOM: roda em Node (testes).
 */
import { defaultSeries, newAxis, newColorMap, newGraph, newLayer, setLayerMap, type Axis, type Graph, type Layer, type LineStyle, type Series, type SeriesKind, type SymbolShape, type TextNote } from '../plot/model';
import { MAX_MATRIX_CELLS, matrixTitle, type MatrixItem, type MatrixSheet } from './matrix';
import { columnStyles, gridStyles, type GridStyles, type OpjCellStyle } from './opjgrid';
import { nextColumnName, uid, uniqueName, type Column, type GraphItem, type Project, type ReportItem, type Role, type Sheet } from './project';
import { _t } from './i18n';

/** Papel da coluna no arquivo de origem. */
export type OpjRole = 'X' | 'Y' | 'Z' | 'xErr' | 'yErr' | 'L' | 'N';

export interface OpjColumn {
  /** Nome curto (A, B, …). */
  name: string;
  /** Nome do conjunto de dados (Book1_A, Book1_A@2): é por ele que as curvas dos gráficos se referem à coluna. */
  dataset: string;
  role: OpjRole;
  /** Valores numéricos (NaN onde a célula é texto ou está vazia). */
  values: number[];
  /** Texto das células, quando a coluna tem texto. */
  text?: string[];
  longName: string;
  units: string;
  comment: string;
  /** Fórmula da coluna, na sintaxe do outro programa (só informativa). */
  formula?: string;
  /** Cor e negrito de células, pela linha de dados (só as que têm). */
  styles?: Record<number, OpjCellStyle>;
}

export interface OpjSheet {
  /** Nome curto da pasta (Book1). */
  book: string;
  /** Nome longo da pasta, se houver. */
  bookLabel: string;
  /** Nome da aba (Sheet1), quando a pasta tem várias. */
  sheetName: string;
  columns: OpjColumn[];
}

export interface OpjWindow { name: string; label: string }

/**
 * Aba de uma matriz como o arquivo guarda: valores por linhas, a linha 1 primeiro; a linha 1 fica
 * em `y1` e a coluna 1 em `x1` (as coordenadas X1, X2, Y1, Y2 da matriz). Linhas e colunas 0 e
 * coordenadas NaN = não encontradas.
 */
export interface OpjMatrixSheet { name: string; values: number[]; rows: number; cols: number; x1: number; x2: number; y1: number; y2: number }

/** Matriz: uma janela com uma aba por conjunto de dados (MBook1, MBook1@2…). */
export interface OpjMatrix extends OpjWindow { sheets: OpjMatrixSheet[] }

/** Retângulo em unidades da página do gráfico (1/600 de polegada). */
export interface OpjRect { left: number; top: number; right: number; bottom: number }

/** Texto de uma camada: título de eixo, legenda ou texto livre. `size` em pontos; `color` null = automática. */
export interface OpjText { name: string; text: string; rect: OpjRect; size: number; color: string | null; rotation: number }

/** Um lado do eixo: 0 = embaixo/à esquerda, 1 = em cima/à direita. */
export interface OpjAxisSide {
  /** Linha do eixo visível. */
  shown: boolean;
  /** Números visíveis. */
  labels: boolean;
  /** Ticks principais e secundários: 0 = nenhum, 1 = para fora, 2 = para dentro, 3 = os dois. */
  major: number;
  minor: number;
  /** Espessura da linha, em pontos. */
  thickness: number;
  /** Tamanho dos números, em pontos. */
  fontSize: number;
  /** Título (texto do outro programa, sem conversão). */
  title: string;
  titleSize: number;
}

export interface OpjAxis {
  min: number;
  max: number;
  step: number;
  /** 0 = linear, 1 = log10, 7 = ln, 8 = log2 (outros: escalas que o Fourier não tem). */
  scale: number;
  /** Ticks secundários entre dois principais. */
  minorCount: number;
  grid: boolean;
  sides: [OpjAxisSide, OpjAxisSide];
}

export interface OpjCurve {
  /** Tipo do gráfico: 200 linha, 201 dispersão, 202 linha + símbolo, 203 colunas, 231/254 barras de erro… */
  type: number;
  /** Conjuntos de dados de Y e de X (o nome da matriz, se a curva usa uma; null se usa uma função). */
  y: string | null;
  x: string | null;
  hidden: boolean;
  /** Ligação dos pontos: 0 = sem linha. */
  connect: number;
  lineStyle: number;
  /** Em pontos. */
  lineWidth: number;
  /** Forma do símbolo (0 = nenhum, 1 quadrado, 2 círculo…) e interior (0 = cheio). */
  symbol: number;
  interior: number;
  symbolSize: number;
  /** Cores; null = automática (a do Fourier, que avança a cada curva). */
  lineColor: string | null;
  symbolColor: string | null;
}

export interface OpjLayer {
  rect: OpjRect;
  x: OpjAxis;
  y: OpjAxis;
  curves: OpjCurve[];
  legend: OpjText | null;
  texts: OpjText[];
  /** Eixo X ligado ao da primeira camada (duplo eixo Y). */
  linkedX: boolean;
  /** Linhas, setas, figuras e imagens (não importadas). */
  shapes: number;
}

export interface OpjGraph {
  name: string;
  label: string;
  /** Tamanho da página, em 1/600 de polegada. */
  width: number;
  height: number;
  layers: OpjLayer[];
  /** Página de montagem (com imagens de outros gráficos): não é importada. */
  layout: boolean;
}

export interface OpjFile {
  /** Linha de versão, por exemplo "CPYA 4.2946 161#". */
  versionLine: string;
  sheets: OpjSheet[];
  graphs: OpjGraph[];
  matrices: OpjMatrix[];
  /** Avisos de leitura (partes ignoradas ou danificadas). */
  warnings: string[];
}

/** Valor que o outro programa grava nas células vazias. */
export const MISSING = -1.23456789e-300;

const decoder = new TextDecoder('windows-1252');

/** Erro de formato com mensagem em português. */
export class OpjError extends Error {}

/** Diz se os bytes parecem um projeto do outro programa e de qual tipo. */
export function opjKind(bytes: Uint8Array): 'opj' | 'opju' | null {
  const head = decoder.decode(bytes.subarray(0, 5));
  if (head.startsWith('CPYUA')) return 'opju';
  if (head.startsWith('CPYA')) return 'opj';
  return null;
}

// ---------------------------------------------------------------- leitura de blocos

class Reader {
  pos = 0;
  readonly view: DataView;
  constructor(readonly b: Uint8Array) { this.view = new DataView(b.buffer, b.byteOffset, b.byteLength); }

  get size(): number { return this.b.length; }
  get atEnd(): boolean { return this.pos >= this.b.length; }

  line(): string {
    let i = this.pos;
    while (i < this.b.length && this.b[i] !== 0x0a) i++;
    const s = decoder.decode(this.b.subarray(this.pos, i));
    this.pos = Math.min(i + 1, this.b.length);
    return s;
  }

  /** Tamanho de um bloco: uint32 little-endian seguido de '\n'. */
  objectSize(): number {
    if (this.pos + 5 > this.b.length) throw new OpjError(_t('o arquivo terminou antes do esperado'));
    const n = this.view.getUint32(this.pos, true);
    if (this.b[this.pos + 4] !== 0x0a) throw new OpjError(_t('separador inválido na posição {0}', this.pos + 4));
    this.pos += 5;
    return n;
  }

  /** Bloco de `size` bytes seguido de '\n' (nada é lido quando `size` é zero). */
  object(size: number): Uint8Array {
    if (size === 0) return new Uint8Array(0);
    if (this.pos + size + 1 > this.b.length) throw new OpjError(_t('bloco maior que o arquivo'));
    const d = this.b.subarray(this.pos, this.pos + size);
    if (this.b[this.pos + size] !== 0x0a) throw new OpjError(_t('separador inválido na posição {0}', this.pos + size));
    this.pos += size + 1;
    return d;
  }
}

/** Leitura de campos dentro de um bloco (offsets fixos, little-endian). Textos em windows-1252, salvo outro `dec`. */
export class Block {
  readonly view: DataView;
  constructor(readonly b: Uint8Array, private readonly dec: TextDecoder = decoder) { this.view = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  get length(): number { return this.b.length; }
  u8(o: number): number { return o < this.b.length ? this.b[o] : 0; }
  i16(o: number): number { return o + 2 <= this.b.length ? this.view.getInt16(o, true) : 0; }
  u16(o: number): number { return o + 2 <= this.b.length ? this.view.getUint16(o, true) : 0; }
  i32(o: number): number { return o + 4 <= this.b.length ? this.view.getInt32(o, true) : 0; }
  f64(o: number): number { return o + 8 <= this.b.length ? this.view.getFloat64(o, true) : NaN; }
  /** Texto terminado em zero a partir de `o`, com no máximo `max` bytes. */
  str(o: number, max = Infinity): string {
    if (o >= this.b.length) return '';
    let e = o;
    const lim = Math.min(this.b.length, o + max);
    while (e < lim && this.b[e] !== 0) e++;
    return this.dec.decode(this.b.subarray(o, e));
  }
}

// ---------------------------------------------------------------- estrutura intermediária
// (usada também pelo leitor do formato novo, opju.ts)

export interface RawColumn {
  /** Nome completo do conjunto de dados: Book1_A ou Book1_A@2. */
  dataset: string;
  name: string;
  sheet: number;
  values: number[];
  /** Parte imaginária, nas colunas complexas (`values` é a parte real). */
  imag?: number[];
  text?: string[];
  role: OpjRole;
  comment: string;
  formula?: string;
}

/** `order`: ordem das colunas em cada aba, como a planilha as mostra (vem da janela). */
export interface RawBook {
  name: string; label: string; columns: RawColumn[]; sheetNames: string[]; order: RawColumn[][];
  /** Faixas de estilo das células, por aba. */
  grids?: GridStyles[];
}

export const ROLE_CODE: Record<number, OpjRole> = { 3: 'X', 0: 'Y', 5: 'Z', 6: 'xErr', 2: 'yErr', 4: 'L' };

export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type ValueKind = 'double' | 'single' | 'int' | 'complex' | 'textNumber' | 'text' | 'unknown';

/**
 * Como os valores de um conjunto de dados são gravados, pelo tipo (0x16) e pela largura (0x3d).
 * Bits do tipo: 0x800 inteiro; 0x002 simples (float32) ou, nos inteiros, curto; 0x020 texto ou,
 * nos inteiros, byte; 0x100 texto e número; 0x200 complexo.
 */
export function valueKind(dataType: number, width: number): ValueKind {
  if (dataType & 0x800) return width === 1 || width === 2 || width === 4 ? 'int' : 'unknown';
  if ((dataType & 0x120) === 0x20) return 'text';
  if (width === 8) return 'double';
  if (width === 4 && dataType & 0x002) return 'single';
  if (width < 8) return 'unknown';
  if (dataType & 0x100) return 'textNumber';
  return width === 16 && dataType & 0x200 ? 'complex' : 'text';
}

/** Inteiros sem sinal: bit 8 do byte 0x3f (os outros bits dele têm outros usos). */
export const isUnsigned = (flags: number) => (flags & 0x08) !== 0;

/** Valor inteiro de `width` bytes (1, 2 ou 4) a partir de `o`. */
function integer(v: DataView, o: number, width: number, unsigned: boolean): number {
  if (width === 1) return unsigned ? v.getUint8(o) : v.getInt8(o);
  if (width === 2) return unsigned ? v.getUint16(o, true) : v.getInt16(o, true);
  return unsigned ? v.getUint32(o, true) : v.getInt32(o, true);
}

class Parser {
  private r: Reader;
  private fileVersion = 0;
  private books: RawBook[] = [];
  private matrices: OpjMatrix[] = [];
  private graphs: OpjGraph[] = [];
  private warnings: string[] = [];
  /** Nomes dos conjuntos de dados na ordem do arquivo (as curvas se referem a eles pela posição); null = função. */
  private datasets: (string | null)[] = [];
  /** Janela em leitura: pasta de planilhas, matriz ou gráfico. */
  private curBook: RawBook | null = null;
  private curMatrix: OpjMatrix | null = null;
  private curGraph: OpjGraph | null = null;
  private curLayer = 0;

  constructor(bytes: Uint8Array) { this.r = new Reader(bytes); }

  parse(): OpjFile {
    const versionLine = this.r.line();
    if (!versionLine.startsWith('CPYA')) throw new OpjError(_t('o arquivo não é um projeto no formato antigo (.opj)'));
    this.globalHeader();
    while (this.dataSet()) { /* colunas e matrizes */ }
    try {
      while (this.window()) { /* janelas */ }
    } catch (e) {
      // as janelas só completam nomes e papéis; os dados já foram lidos
      this.warnings.push(_t('parte das janelas não pôde ser lida ({0})', (e as Error).message));
    }
    return { versionLine, sheets: this.sheets(), graphs: this.graphs, matrices: this.matrices, warnings: this.warnings };
  }

  private globalHeader(): void {
    const size = this.r.objectSize();
    const h = new Block(this.r.object(size));
    if (size > 0x1b) {
      const v = h.f64(0x1b);
      this.fileVersion = v > 8.5 ? Math.trunc(v * 100) : 10 * Math.trunc(v * 10);
    }
    if (this.r.objectSize() !== 0) throw new OpjError(_t('fim do cabeçalho inválido'));
  }

  // ------------------------------------------------------------ conjuntos de dados

  private dataSet(): boolean {
    const hsize = this.r.objectSize();
    if (hsize === 0) return false;
    const h = new Block(this.r.object(hsize));
    const dsize = this.r.objectSize();
    const data = this.r.object(dsize);
    const msize = this.r.objectSize();
    this.r.object(msize); // máscara: ignorada
    this.datasets.push(this.column(h, data));
    return true;
  }

  /** Lê um conjunto de dados (coluna ou aba de matriz) e devolve o nome dele (null = função). */
  private column(h: Block, data: Uint8Array): string | null {
    const dataType = h.u16(0x16);
    let valueSize = this.fileVersion === 350 ? h.u8(0x36) : h.u8(0x3d);
    if (valueSize === 0) valueSize = 8;
    const dataset = h.str(this.fileVersion === 350 ? 0x57 : 0x58, 25);
    const firstRow = h.i32(0x1d);
    const lastRow = h.i32(0x21);
    const place = placeDataset(this.books, this.matrices, dataset, dataType);
    if (!place) {
      const ms = matrixSheetOf(this.matrices, dataset);
      if (!ms) return null;
      const kind = valueKind(dataType, valueSize);
      const d = new Block(data), n = Math.floor(data.length / valueSize);
      const unsigned = isUnsigned(h.u8(0x3f));
      ms.values = Array.from({ length: n }, (_, i) =>
        kind === 'double' || kind === 'complex' ? clean(d.f64(i * valueSize))
          : kind === 'single' ? clean(d.view.getFloat32(i * valueSize, true))
            : kind === 'int' ? integer(d.view, i * valueSize, valueSize, unsigned) : NaN);
      if (kind !== 'double' && kind !== 'single' && kind !== 'int' && kind !== 'complex') this.warnings.push(_t('a matriz {0} tem um tipo de dados desconhecido e veio vazia', dataset));
      return dataset;
    }
    const { book, colName, sheet } = place;

    const n = Math.floor(data.length / valueSize);
    const d = new Block(data);
    const values: number[] = new Array(n);
    let text: string[] | undefined;
    let imag: number[] | undefined;
    const kind = valueKind(dataType, valueSize);
    if (kind === 'double') {
      for (let i = 0; i < n; i++) values[i] = clean(d.f64(i * valueSize));
    } else if (kind === 'single') {
      for (let i = 0; i < n; i++) values[i] = clean(d.view.getFloat32(i * valueSize, true));
    } else if (kind === 'int') {
      const unsigned = isUnsigned(h.u8(0x3f));
      for (let i = 0; i < n; i++) values[i] = integer(d.view, i * valueSize, valueSize, unsigned);
    } else if (kind === 'complex') {
      imag = new Array(n);
      for (let i = 0; i < n; i++) {
        values[i] = clean(d.f64(i * valueSize));
        imag[i] = Number.isNaN(values[i]) ? NaN : clean(d.f64(i * valueSize + 8));
      }
    } else if (kind === 'textNumber') {
      // texto e número: 1º byte diz se a célula é texto (1) ou número
      text = new Array(n).fill('');
      for (let i = 0; i < n; i++) {
        const o = i * valueSize;
        if (d.u8(o) !== 1) values[i] = clean(d.f64(o + 2));
        else { values[i] = NaN; text[i] = printable(d.str(o + 2, valueSize - 2)); }
      }
    } else if (kind === 'text') {
      text = new Array(n);
      for (let i = 0; i < n; i++) { values[i] = NaN; text[i] = printable(d.str(i * valueSize, valueSize)); }
    } else {
      // melhor uma coluna vazia e avisada do que números errados
      values.fill(NaN);
      this.warnings.push(_t('a coluna {0} de {1} tem um tipo de dados desconhecido e veio vazia', colName, book.name));
    }
    // só as linhas usadas (o resto do bloco é espaço reservado)
    const lo = Math.max(0, Math.min(firstRow, n));
    const hi = lastRow > lo && lastRow <= n ? lastRow : n;
    const used = (v: number[]) => (lo > 0 ? new Array(lo).fill(NaN).concat(v.slice(lo, hi)) : v.slice(0, hi));
    const col: RawColumn = { dataset, name: colName, sheet, role: 'Y', comment: '', values: used(values) };
    if (imag) col.imag = used(imag);
    if (text) col.text = lo > 0 ? new Array(lo).fill('').concat(text.slice(lo, hi)) : text.slice(0, hi);
    if (col.text && col.text.every((t) => t === '')) delete col.text;
    trimEnd(col);
    book.columns.push(col);
    return dataset;
  }

  // ------------------------------------------------------------ janelas

  private window(): boolean {
    const hsize = this.r.objectSize();
    if (hsize === 0) return false;
    const h = new Block(this.r.object(hsize));
    const name = h.str(0x02, 25);
    const label = hsize > 0xc3 ? stripStorage(h.str(0xc3)) : '';
    this.curBook = this.books.find((b) => same(b.name, name)) ?? null;
    this.curMatrix = this.curBook ? null : this.matrices.find((m) => same(m.name, name)) ?? null;
    const shortLabel = same(firstLine(label), name) ? '' : firstLine(label);
    if (this.curBook) this.curBook.label = shortLabel;
    else if (this.curMatrix) this.curMatrix.label = shortLabel;
    else {
      this.curGraph = {
        name, label: shortLabel, width: h.i16(0x23), height: h.i16(0x25), layers: [],
        layout: h.str(0x45, 20) === 'LAYOUT',
      };
      this.graphs.push(this.curGraph);
    }
    this.curLayer = 0;
    while (this.layer()) this.curLayer++;
    this.curBook = null;
    this.curMatrix = null;
    this.curGraph = null;
    return true;
  }

  private layer(): boolean {
    const hsize = this.r.objectSize();
    if (hsize === 0) return false;
    const h = new Block(this.r.object(hsize));
    if (this.curBook && hsize > 0xd2) this.curBook.sheetNames[this.curLayer] = h.str(0xd2, 32);
    if (this.curGraph) this.curGraph.layers.push(graphLayer(h));
    if (this.curMatrix) matrixLayer(this.curMatrix, this.curLayer, h);
    this.annotationList();
    while (this.curve()) { /* curvas (colunas, numa planilha) */ }
    for (let k = 0; k < 4; k++) {
      // quebras de eixo e parâmetros dos eixos x, y, z: listas de blocos simples
      for (let i = 0; ; i++) {
        const s = this.r.objectSize();
        if (s === 0) break;
        const d = new Block(this.r.object(s));
        const layer = this.curGraph?.layers[this.curLayer];
        if (layer && (k === 1 || k === 2)) axisParameter(k === 1 ? layer.x : layer.y, i, d);
      }
    }
    return true;
  }

  private annotationList(): void {
    while (this.annotation()) { /* anotações */ }
  }

  private annotation(): boolean {
    const hsize = this.r.objectSize();
    if (hsize === 0) return false;
    const start = this.r.pos;
    const h = new Block(this.r.object(hsize));
    this.r.pos = start + hsize + 1;
    // 1º bloco (o leitor original sempre pula o '\n', mesmo vazio)
    const s1 = this.r.objectSize();
    const p1 = this.r.pos;
    const d1 = new Block(this.r.b.subarray(p1, p1 + s1));
    this.r.pos = p1 + s1 + 1;
    // 2º bloco, ou um grupo de anotações
    const s2 = this.r.objectSize();
    let d2 = new Block(new Uint8Array(0));
    if ((s1 === 0x5e || s1 === 0x0a) && s2 === 0x04) this.annotationList();
    else d2 = new Block(this.r.object(s2));
    // 3º bloco
    const s3 = this.r.objectSize();
    this.r.object(s3);
    const layer = this.curGraph?.layers[this.curLayer];
    if (layer) graphAnnotation(layer, h, d1, d2);
    if (this.curMatrix) {
      const ms = this.curMatrix.sheets[this.curLayer], an = h.str(0x46, 41);
      if (!matrixAnnotation(ms, an, d1.str(0))) matrixAnnotation(ms, an, d2.str(0));
    }
    if (this.curBook && d2.length && h.str(0x46, 41) === '__LayerGridStyle') {
      const g = gridStyles(d2.b);
      (this.curBook.grids ??= [])[this.curLayer] = g;
      if (g.ranges.some((r) => r.color || r.bold) && g.firstRow === null) this.warnings.push(_t('as cores e o negrito das células de {0} não foram reconhecidos', this.curBook.name));
    }
    if (this.curBook) {
      // numa planilha, a anotação com o nome de uma coluna guarda a fórmula dela
      const col = this.findColumn(this.curBook, h.str(0x46, 41));
      if (col && d1.length) col.formula = d1.str(0) || undefined;
    }
    return true;
  }

  private curve(): boolean {
    const hsize = this.r.objectSize();
    if (hsize === 0) return false;
    const h = new Block(this.r.object(hsize));
    const dsize = this.r.objectSize();
    const d = new Block(this.r.object(dsize));
    const layer = this.curGraph?.layers[this.curLayer];
    if (layer) layer.curves.push(this.graphCurve(h));
    if (this.curBook) {
      const col = this.findColumn(this.curBook, h.str(0x12));
      if (col) {
        (this.curBook.order[this.curLayer] ??= []).push(col);
        col.role = ROLE_CODE[h.u8(0x11)] ?? 'N';
        if (dsize > 0) col.comment = stripStorage(d.str(0));
      }
    }
    return true;
  }

  /** Curva de um gráfico: colunas (pela posição do conjunto de dados), tipo, linha, símbolo e cores. */
  private graphCurve(h: Block): OpjCurve {
    return graphCurve(h, (i) => this.datasets[i - 1] ?? null);
  }

  /** Coluna da aba em leitura pelo nome (o arquivo guarda até 11 caracteres). */
  private findColumn(book: RawBook, name: string): RawColumn | undefined {
    return findColumn(book, this.curLayer, name);
  }

  // ------------------------------------------------------------ resultado

  private sheets(): OpjSheet[] {
    return assembleSheets(this.books);
  }
}

/**
 * Pasta, nome da coluna e aba de um conjunto de dados (Book1_A, Book1_A@2). Sem `_` é uma matriz
 * (anotada em `matrices`, com a aba que o conjunto de dados preenche) ou uma função: devolve null.
 */
export function placeDataset(books: RawBook[], matrices: OpjMatrix[], dataset: string, dataType: number): { book: RawBook; colName: string; sheet: number } | null {
  const us = dataset.lastIndexOf('_');
  if (us < 0) {
    // matriz (a função não tem dados para importar)
    if (dataType !== 0x6081) {
      const [base, at] = dataset.split('@');
      const k = Math.max(0, parseInt(at ?? '1', 10) - 1 || 0);
      let m = matrices.find((x) => same(x.name, base));
      if (base && !m) matrices.push(m = { name: base, label: '', sheets: [] });
      if (m && k < 64) while (m.sheets.length <= k) m.sheets.push(newMatrixSheet());
    }
    return null;
  }
  const bookName = dataset.slice(0, us);
  let colName = dataset.slice(us + 1);
  let sheet = 0;
  const at = colName.lastIndexOf('@');
  if (at >= 0) {
    sheet = Math.max(0, parseInt(colName.slice(at + 1), 10) - 1 || 0);
    colName = colName.slice(0, at);
  }
  let book = books.find((b) => same(b.name, bookName));
  if (!book) { book = { name: bookName, label: '', columns: [], sheetNames: [], order: [] }; books.push(book); }
  return { book, colName, sheet };
}

const newMatrixSheet = (): OpjMatrixSheet => ({ name: '', values: [], rows: 0, cols: 0, x1: NaN, x2: NaN, y1: NaN, y2: NaN });

/** Aba da matriz que um conjunto de dados preenche (MBook1 = 1ª aba, MBook1@2 = 2ª), se houver. */
export function matrixSheetOf(matrices: OpjMatrix[], dataset: string): OpjMatrixSheet | undefined {
  const [base, at] = dataset.split('@');
  return matrices.find((x) => same(x.name, base))?.sheets[Math.max(0, parseInt(at ?? '1', 10) - 1 || 0)];
}

/**
 * Cabeçalho da camada de uma janela de matriz (uma camada por aba): colunas em 0x2b, linhas em
 * 0x52 e nome da aba em 0xd2 (como na liborigin). As dimensões só valem se baterem com o número
 * de valores, quando já se sabe.
 */
export function matrixLayer(m: OpjMatrix, layer: number, h: Block): boolean {
  const s = m.sheets[layer];
  if (!s) return false;
  const cols = h.u16(0x2b), rows = h.u16(0x52);
  const fits = rows > 0 && cols > 0 && (!s.values.length || rows * cols === s.values.length);
  if (fits) { s.rows = rows; s.cols = cols; }
  if (h.length > 0xd2 && !s.name) s.name = printable(h.str(0xd2, 32)).trim();
  return fits;
}

/** Anotações X1, X2, Y1 e Y2 de uma matriz: as coordenadas, em texto. */
export function matrixAnnotation(s: OpjMatrixSheet | undefined, name: string, text: string): boolean {
  if (!s || !/^[XY][12]$/.test(name)) return false;
  const v = Number(text.trim().replace(',', '.'));
  if (!text.trim() || !Number.isFinite(v)) return false;
  s[name.toLowerCase() as 'x1' | 'x2' | 'y1' | 'y2'] = v;
  return true;
}

/** Coluna de uma aba pelo nome (o arquivo antigo guarda até 11 caracteres). */
export function findColumn(book: RawBook, sheet: number, name: string): RawColumn | undefined {
  if (!name) return undefined;
  return book.columns.find((c) => c.sheet === sheet && c.name.slice(0, 11) === name.slice(0, 11))
    ?? book.columns.find((c) => c.name.slice(0, 11) === name.slice(0, 11));
}

/** Abas na ordem do arquivo, com as colunas na ordem em que a planilha as mostra. */
export function assembleSheets(books: RawBook[]): OpjSheet[] {
  const out: OpjSheet[] = [];
  for (const b of books) {
    const nSheets = Math.max(1, ...b.columns.map((c) => c.sheet + 1));
    for (let s = 0; s < nSheets; s++) {
      const inSheet = b.columns.filter((c) => c.sheet === s);
      if (!inSheet.length) continue;
      const shown = (b.order[s] ?? []).filter((c, i, a) => c.sheet === s && a.indexOf(c) === i);
      const cols = [...shown, ...inSheet.filter((c) => !shown.includes(c))];
      out.push({
        book: b.name,
        bookLabel: b.label,
        sheetName: b.sheetNames[s] ?? (nSheets > 1 ? `Sheet${s + 1}` : ''),
        columns: cols.flatMap((c, i) => {
          const grid = b.grids?.[s];
          const styles = grid?.ranges.length ? columnStyles(grid, i + 1, c.values.length) : undefined;
          const col: OpjColumn = { name: c.name, dataset: c.dataset, role: c.role, values: c.values, ...(c.text ? { text: c.text } : {}), ...splitComment(c.comment), ...(c.formula ? { formula: c.formula } : {}), ...(styles ? { styles } : {}) };
          return c.imag ? [col, imaginaryColumn(col, c.imag)] : [col];
        }),
      });
    }
  }
  return out;
}

/** A parte imaginária de uma coluna complexa vira uma coluna ao lado da parte real. */
function imaginaryColumn(real: OpjColumn, values: number[]): OpjColumn {
  return {
    name: `${real.name}im`, dataset: `${real.dataset} (imag.)`, role: real.role === 'X' ? 'Y' : real.role,
    values, longName: `${real.longName || real.name} (imag.)`, units: real.units, comment: '',
  };
}

// ---------------------------------------------------------------- gráficos

/** As 24 cores fixas do outro programa, na ordem dos índices do arquivo. */
const REGULAR_COLORS = [
  '#000000', '#ff0000', '#00ff00', '#0000ff', '#00ffff', '#ff00ff', '#ffff00', '#808000',
  '#000080', '#800080', '#800000', '#008000', '#008080', '#0000a0', '#ff8000', '#8000ff',
  '#ff0080', '#ffffff', '#c0c0c0', '#808080', '#ffff80', '#80ffff', '#ff80ff', '#404040',
];

const hex2 = (n: number) => n.toString(16).padStart(2, '0');

/** Cor de 4 bytes: índice fixo, RGB próprio ou automática (null). */
function color(b: Block, o: number): string | null {
  const [c0, c1, c2, kind] = [b.u8(o), b.u8(o + 1), b.u8(o + 2), b.u8(o + 3)];
  if (kind === 1) return `#${hex2(c0)}${hex2(c1)}${hex2(c2)}`;
  // 0x20: cor que avança a cada curva; 0xff com 0xfc/0xf7: nenhuma/automática; 0 com ≥ 0x64: cor tirada de uma coluna
  if (kind === 0x20 || (kind === 0xff && (c0 === 0xfc || c0 === 0xf7)) || (kind === 0 && c0 >= 0x64)) return null;
  return REGULAR_COLORS[c0] ?? null;
}

const rect = (b: Block, o: number): OpjRect => ({ left: b.i16(o), top: b.i16(o + 2), right: b.i16(o + 4), bottom: b.i16(o + 6) });

const newSide = (): OpjAxisSide => ({ shown: true, labels: true, major: 1, minor: 1, thickness: 1.5, fontSize: 0, title: '', titleSize: 0 });

function axisFrom(h: Block, o: number, minor: number, scale: number): OpjAxis {
  return { min: h.f64(o), max: h.f64(o + 8), step: h.f64(o + 16), scale: h.u8(scale), minorCount: h.u8(minor), grid: false, sides: [newSide(), newSide()] };
}

/** Cabeçalho da camada de um gráfico: faixas dos eixos e retângulo na página. */
export function graphLayer(h: Block): OpjLayer {
  return {
    rect: rect(h, 0x71),
    x: axisFrom(h, 0x0f, 0x37, 0x38),
    y: axisFrom(h, 0x3a, 0x62, 0x63),
    curves: [], legend: null, texts: [], linkedX: false, shapes: 0,
  };
}

/**
 * Parâmetros de um eixo, em seis blocos: grade secundária, grade principal, números de baixo
 * (ou da esquerda), linha de baixo, números de cima, linha de cima.
 */
export function axisParameter(a: OpjAxis, i: number, d: Block): void {
  const shown = d.u8(0x26) !== 0;
  if (i === 1) a.grid = shown;
  else if (i === 2 || i === 4) {
    const s = a.sides[i === 2 ? 0 : 1];
    s.labels = (d.u8(0x26) & 0x40) !== 0;
    s.fontSize = d.u16(0x15);
  } else if (i === 3 || i === 5) {
    const s = a.sides[i === 3 ? 0 : 1];
    const t = d.u8(0x25);
    s.shown = shown;
    s.thickness = d.u16(0x15) / 500;
    s.major = (t >> 4) & 3;
    s.minor = t >> 6;
  }
}

/** Curva de um gráfico; `ds` dá o nome do conjunto de dados pela posição (1, 2, …) no arquivo. */
export function graphCurve(h: Block, ds: (i: number) => string | null): OpjCurve {
  const big = h.length > 0x143;
  return {
    type: h.u8(0x4c),
    y: ds(h.u16(0x04)),
    x: ds(h.u16(0x23)),
    hidden: h.u8(0x26) === 33,
    connect: h.u8(0x11),
    lineStyle: h.u8(0x12),
    lineWidth: h.u16(0x15) / 500,
    symbol: h.u8(0x17),
    interior: h.u8(0x18),
    symbolSize: h.u16(0x19) / 500,
    lineColor: big ? color(h, 0x16a) : null,
    symbolColor: big ? color(h, 0x132) : null,
  };
}

/** Nomes de anotações internas (fórmulas de eixos, informações guardadas, rótulos de caixa…). */
const INTERNAL = /^(_|3D$|DelData$|[PSO][LRBT]$|[XY][12]T?$|VLine$|HLine$|vline$|hline$|ZCOLORS$|SPECTRUM|&0$|PIE)/;

/** Anotação de uma camada de gráfico: título de eixo, legenda, texto livre ou figura. */
export function graphAnnotation(layer: OpjLayer, h: Block, d1: Block, d2: Block): void {
  const name = h.str(0x46, 41);
  const kind = h.u8(0x02);
  if (name === 'X1' || name === 'X2') { layer.linkedX = true; return; }
  if (INTERNAL.test(name)) return;
  if (kind !== 0) {
    // 0x21 retângulo/círculo, 0x22 linha/seta, 0x23 polígono; bloco de 40 bytes começando com 4: imagem
    if (kind === 0x21 || kind === 0x22 || kind === 0x23 || (d1.length === 40 && d1.u8(0) === 4)) layer.shapes++;
    return;
  }
  const t: OpjText = { name, text: d2.str(0), rect: rect(h, 0x03), size: d1.u8(0x04), color: color(h, 0x33), rotation: d1.i16(0x02) / 10 };
  const side = { XB: [layer.x, 0], XT: [layer.x, 1], YL: [layer.y, 0], YR: [layer.y, 1] }[name] as [OpjAxis, number] | undefined;
  if (side) {
    const s = side[0].sides[side[1]];
    s.title = t.text;
    s.titleSize = t.size;
  } else if (name === 'Legend') layer.legend = t;
  else if (!/^Z[FB]$/.test(name)) layer.texts.push(t);
}

/** Tira os metadados internos (`@${…}<OriginStorage>…`) que vêm depois de nomes e comentários. */
export function stripStorage(s: string): string {
  const k = s.indexOf('@${');
  // só espaços no começo: as quebras de linha separam nome longo, unidade e comentário
  return (k >= 0 ? s.slice(0, k) : s).replace(/^[ \t]+/, '').trimEnd();
}

/** Primeira linha (o nome longo de uma janela traz, nas linhas seguintes, os arquivos importados). */
export const firstLine = (s: string) => s.split(/\r?\n/)[0].trim();

/** Tira as linhas vazias do fim (o arquivo guarda as colunas com o mesmo número de linhas). */
export function trimEnd(c: RawColumn): void {
  let n = c.values.length;
  while (n > 0 && Number.isNaN(c.values[n - 1]) && !c.text?.[n - 1]) n--;
  c.values.length = n;
  if (c.imag) c.imag.length = n;
  if (c.text) c.text.length = n;
}

/** Célula de texto com caracteres de controle não é texto (ex.: números complexos): fica vazia. */
export const printable = (t: string) => (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t) ? '' : t);

export function clean(v: number): number {
  return v === MISSING || !Number.isFinite(v) ? NaN : v;
}

/**
 * O comentário da coluna traz, separados por quebra de linha, o nome longo, a unidade e o
 * comentário (nas versões mais novas). Nas antigas, é só o nome longo.
 */
export function splitComment(raw: string): { longName: string; units: string; comment: string } {
  const parts = raw.replace(/\r\n?/g, '\n').split('\n');
  return { longName: (parts[0] ?? '').trim(), units: (parts[1] ?? '').trim(), comment: parts.slice(2).join('\n').trim() };
}

/** Lê um projeto `.opj`. Lança `OpjError` (mensagem em português) se o arquivo não servir. */
export function readOpj(bytes: Uint8Array): OpjFile {
  const kind = opjKind(bytes);
  if (kind === 'opju') throw new OpjError(_t('projetos no formato novo (.opju) ainda não são lidos; peça ao autor que salve no formato antigo (.opj)'));
  if (kind !== 'opj') throw new OpjError(_t('o arquivo não é um projeto de outro programa de análise de dados (.opj)'));
  return new Parser(bytes).parse();
}

// ---------------------------------------------------------------- texto rico

/** Letras da fonte Symbol (usada pelo `\g(…)`) e as gregas correspondentes. */
const GREEK_FROM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GREEK_TO = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';

const greek = (s: string) => s.replace(/[A-Za-z]/g, (c) => GREEK_TO[GREEK_FROM.indexOf(c)]);

/**
 * Converte a formatação de texto do outro programa para o texto rico do Fourier:
 * `\g(d)` → δ, `\+(2)` → `^{2}`, `\-(21)` → `_{21}`; negrito, itálico, fonte, cor e tamanho
 * ficam só com o conteúdo; o símbolo de legenda `\l(1)` sai.
 */
export function richFromOpj(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const m = src[i] === '\\' ? /^\\([A-Za-z]+|[+-])(?::[^(]*)?\d*\(/.exec(src.slice(i)) : null;
    if (!m) { out += src[i]; continue; }
    // conteúdo entre parênteses balanceados
    let depth = 0, j = i + m[0].length - 1;
    for (; j < src.length; j++) {
      if (src[j] === '(') depth++;
      else if (src[j] === ')' && --depth === 0) break;
    }
    const inner = richFromOpj(src.slice(i + m[0].length, j));
    const cmd = m[1].toLowerCase();
    if (cmd === 'g') out += greek(inner);
    else if (cmd === '+') out += `^{${inner}}`;
    else if (cmd === '-') out += `_{${inner}}`;
    else if (cmd !== 'l') out += inner;
    i = j;
  }
  return out;
}

// ---------------------------------------------------------------- projeto do Fourier

const ROLE_MAP: Record<OpjRole, Role> = { X: 'X', Y: 'Y', Z: 'Y', xErr: 'xErr', yErr: 'yErr', L: 'L', N: 'N' };

/**
 * Monta um projeto do Fourier com as planilhas lidas e um relatório da importação (o que veio e
 * o que ficou de fora). Pastas com várias abas viram pastas do Fourier (`Sheet.book`).
 */
export function opjToProject(f: OpjFile, fileName: string): Project {
  const p: Project = { items: [], nextId: 1 };
  const rows: (string | number)[][] = [];
  const byDataset = new Map<string, DataCol>();
  const byBook = new Map<string, OpjSheet[]>();
  for (const s of f.sheets) byBook.set(s.book, [...(byBook.get(s.book) ?? []), s]);
  for (const [bookName, sheets] of byBook) {
    const multi = sheets.length > 1;
    const label = sheets[0].bookLabel || bookName;
    let book: string | undefined;
    for (const os of sheets) {
      // nome longo repetido (vários arquivos "dados.txt") ganha o nome curto da pasta junto
      let base = multi ? os.sheetName || label : label;
      if (!multi && base !== bookName && p.items.some((i) => i.name === base)) base = `${base} (${bookName})`;
      const sheet: Sheet = { kind: 'sheet', id: uid(p, 's'), name: uniqueName(p, base), columns: [] };
      if (multi) {
        book ??= sheet.id;
        sheet.book = book;
        if (book === sheet.id) sheet.bookName = label;
      }
      for (const oc of os.columns) {
        const col = toColumn(p, sheet, oc);
        sheet.columns.push(col);
        byDataset.set(oc.dataset, { sheet, col, raw: oc });
      }
      // como na importação de texto: a primeira coluna de rótulos cede o X à seguinte
      if (!sheet.columns.some((c) => c.role === 'X')) {
        const first = sheet.columns.find((c) => c.role === 'Y');
        if (first) first.role = 'X';
      }
      p.items.push(sheet);
      rows.push([multi ? `${label} › ${sheet.name}` : sheet.name, sheet.columns.length, Math.max(0, ...sheet.columns.map((c) => c.values.length))]);
    }
  }

  // matrizes: uma aba por conjunto de dados; os mapas dos gráficos apontam para elas
  const matrixRows: (string | number)[][] = [];
  const byMatrix = new Map<string, MatrixData>();
  const badMatrices: string[] = [];
  for (const om of f.matrices) {
    // nome longo repetido em várias matrizes ("MBook") ganha o nome curto junto
    const twin = om.label && f.matrices.some((o) => o !== om && o.label === om.label);
    const mx: MatrixItem = { kind: 'matrix', id: uid(p, 'm'), name: uniqueName(p, twin ? `${om.label} (${om.name})` : om.label || om.name), sheets: [] };
    om.sheets.forEach((os, k) => {
      const tab = toMatrixSheet(uid(p, 'n'), os, k);
      if (!tab) return;
      mx.sheets.push(tab);
      byMatrix.set(k ? `${om.name}@${k + 1}`.toLowerCase() : om.name.toLowerCase(), { mx, tab });
      if (!os.rows) badMatrices.push(mx.sheets.length > 1 || om.sheets.length > 1 ? `${mx.name} ${tab.name}` : mx.name);
    });
    if (!mx.sheets.length) continue;
    p.items.push(mx);
    for (const t of mx.sheets) matrixRows.push([om.sheets.length > 1 ? `${mx.name} › ${t.name}` : mx.name, t.rows, t.cols]);
  }

  const graphRows: (string | number)[][] = [];
  let shapes = 0, lost = 0, turned = 0;
  const layouts: string[] = [];
  for (const og of f.graphs) {
    if (og.layout || og.layers.length === 0) { layouts.push(og.label || og.name); continue; }
    const r = toGraph(p, og, byDataset, byMatrix);
    shapes += r.shapes;
    lost += r.lost;
    turned += r.turned;
    const item: GraphItem = { kind: 'graph', id: uid(p, 'g'), name: uniqueName(p, og.label || og.name), graph: r.graph };
    p.items.push(item);
    const all = [...r.graph.layers];
    graphRows.push([item.name, all.length, all.reduce((n, l) => n + l.series.length + (l.map ? 1 : 0), 0)]);
  }

  const notes = [_t('Arquivo: {0}.', fileName)];
  if (f.versionLine.startsWith('CPYUA')) notes.push(_t('Projeto no formato novo (.opju), que não tem descrição pública: a leitura foi feita por partes conhecidas do formato. Confira os gráficos com o original.'));
  if (graphRows.length) notes.push(_t('Os gráficos seguem o original (eixos, curvas, cores, legenda e textos); fontes, espessuras e detalhes de estilo podem diferir um pouco.'));
  if (layouts.length) notes.push(_t('Páginas de montagem não importadas ({0}): {1}.', layouts.length, layouts.join(', ')));
  if (shapes) notes.push(_t('Linhas, setas, figuras e imagens desenhadas sobre os gráficos não foram importadas ({0}).', shapes));
  if (turned) notes.push(_t('Textos girados, que o Fourier ainda não desenha, ficaram de fora ({0}).', turned));
  if (lost) notes.push(_t('Curvas que usam funções, matrizes em 3D ou tipos de gráfico que o Fourier não tem ficaram de fora ({0}).', lost));
  if (matrixRows.length) notes.push(_t('As matrizes vieram com os valores e as coordenadas x e y; a linha de cima da matriz é a de maior y.'));
  if (badMatrices.length) notes.push(_t('Não foi possível ler as linhas e colunas de {0}: os valores vieram numa coluna só (ou num quadrado, se couberem); ajuste em Matriz ▸ Dimensões.', badMatrices.join(', ')));
  if (f.sheets.some((s) => s.columns.some((c) => c.formula))) notes.push(_t('Colunas calculadas por fórmula vieram só com os valores.'));
  for (const w of f.warnings) notes.push(_t('Aviso: {0}.', w));
  if (!f.sheets.length) notes.push(_t('Nenhuma planilha com dados foi encontrada.'));
  const tables = [];
  if (rows.length) tables.push({ title: _t('Planilhas importadas'), header: [_t('Planilha'), _t('Colunas'), _t('Linhas')], rows });
  if (matrixRows.length) tables.push({ title: _t('Matrizes importadas'), header: [_t('Matriz'), _t('Linhas'), _t('Colunas')], rows: matrixRows });
  if (graphRows.length) tables.push({ title: _t('Gráficos importados'), header: [_t('Gráfico'), _t('Painéis'), _t('Curvas')], rows: graphRows });
  const report: ReportItem = { kind: 'report', id: uid(p, 'r'), name: uniqueName(p, _t('Importação')), title: _t('Importação de {0}', fileName), notes, tables };
  p.items.push(report);
  return p;
}

interface DataCol { sheet: Sheet; col: Column; raw: OpjColumn }
interface MatrixData { mx: MatrixItem; tab: MatrixSheet }

/**
 * Aba de matriz do Fourier a partir da do arquivo. No arquivo a linha 1 vem primeiro e fica em Y1;
 * no Fourier a linha de cima (a primeira) é a de maior y: com Y1 < Y2 as linhas se invertem. Do
 * mesmo jeito, as colunas ficam com x crescente. Sem linhas e colunas conhecidas, uma coluna só
 * (ou um quadrado, se o número de valores for um quadrado perfeito). null se não houver valores.
 */
export function toMatrixSheet(id: string, os: OpjMatrixSheet, k: number): MatrixSheet | null {
  const n = Math.min(os.values.length, MAX_MATRIX_CELLS);
  if (!n) return null;
  let rows = os.rows, cols = os.cols;
  if (!(rows > 0 && cols > 0 && rows * cols <= n)) {
    const q = Math.round(Math.sqrt(n));
    [rows, cols] = q * q === n && q > 1 ? [q, q] : [n, 1];
  }
  const num = (v: number, d: number) => (Number.isFinite(v) ? v : d);
  const X1 = num(os.x1, 1), X2 = num(os.x2, cols), Y1 = num(os.y1, 1), Y2 = num(os.y2, rows);
  const flipRows = Y2 > Y1, flipCols = X1 > X2;
  const values = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const src = flipRows ? rows - 1 - r : r;
    for (let c = 0; c < cols; c++) values[r * cols + c] = os.values[src * cols + (flipCols ? cols - 1 - c : c)];
  }
  // uma linha (ou coluna) só: a coordenada não tem faixa, fica a do arquivo
  return {
    id, name: os.name || `MSheet${k + 1}`, rows, cols, values,
    x1: Math.min(X1, X2), x2: cols > 1 ? Math.max(X1, X2) : Math.min(X1, X2),
    y1: Math.min(Y1, Y2), y2: rows > 1 ? Math.max(Y1, Y2) : Math.min(Y1, Y2),
    longName: '', units: '', xyUnits: '', comment: '',
  };
}

/** Tipos de curva de matriz que viram o mapa de cor da camada: imagem e contorno (com faixas). */
const MAP_TYPES: Record<number, number> = { 220: 0, 226: 10 };

/** Pixels do Fourier (1 px = 0,75 pt) por unidade da página do outro programa (1/600 de polegada). */
const PX = 72 / 600 / 0.75;
const ptPx = (pt: number) => pt / 0.75;

const LINE_STYLES: LineStyle[] = ['solid', 'dash', 'dot', 'dashdot', 'dashdot', 'dash', 'dot', 'dashdot'];
const SYMBOL_SHAPES: Record<number, SymbolShape> = {
  1: 'square', 2: 'circle', 3: 'triangle', 4: 'triangleDown', 5: 'diamond', 6: 'plus', 7: 'cross', 8: 'star',
  9: 'plus', 10: 'plus', 13: 'triangle', 14: 'triangle', 15: 'circle', 16: 'star', 17: 'diamond', 18: 'circle',
};
/** Tipos de curva que viram barras de erro da curva anterior. */
const ERROR_TYPES: Record<number, 'y' | 'x' | 'xy'> = { 231: 'y', 254: 'y', 233: 'x', 255: 'xy' };
const KIND_OF: Record<number, SeriesKind> = { 200: 'line', 201: 'scatter', 202: 'linesymbol', 203: 'bar', 207: 'bar', 213: 'bar', 215: 'bar', 216: 'bar', 219: 'bar' };

const finite = (v: number) => Number.isFinite(v) && Math.abs(v) < 1e300;

function sameRect(a: OpjRect, b: OpjRect, tol: number): boolean {
  return Math.abs(a.left - b.left) <= tol && Math.abs(a.top - b.top) <= tol && Math.abs(a.right - b.right) <= tol && Math.abs(a.bottom - b.bottom) <= tol;
}

/** Eixo do Fourier a partir de um eixo do outro programa, com o título do lado `side`. */
function toAxis(a: OpjAxis, side: 0 | 1, title: string): Axis {
  const ax = newAxis(title);
  // 12 algarismos: tira o ruído de ponto flutuante (-0.6000000000000001)
  if (finite(a.min) && finite(a.max) && a.max > a.min) { ax.min = +a.min.toPrecision(12); ax.max = +a.max.toPrecision(12); }
  if (a.scale === 1 || a.scale === 7 || a.scale === 8) ax.scale = 'log';
  if (ax.scale === 'linear' && finite(a.step) && a.step > 0 && ax.min !== null && (ax.max! - ax.min) / a.step <= 50) ax.step = +a.step.toPrecision(12);
  const s = a.sides[side];
  ax.ticks = s.major === 2 ? 'in' : s.major === 3 ? 'both' : 'out';
  ax.minor = s.minor === 0 ? 0 : Math.max(0, Math.min(9, a.minorCount));
  ax.grid = a.grid;
  return ax;
}

/**
 * Texto do outro programa para o texto rico do Fourier, trocando as referências às curvas:
 * `%(?X)`/`%(?Y)` = nome longo e unidade das colunas da 1ª curva; `%(2)` e `%(1.2)` = nome da curva.
 */
function substitute(src: string, layer: OpjLayer, li: number, curveName: (layer: number, curve: number) => string, cols: Map<string, DataCol>): string {
  const first = layer.curves.find((c) => c.y && cols.has(c.y));
  const axisName = (ds: string | null | undefined) => {
    const d = ds ? cols.get(ds) : undefined;
    if (!d) return '';
    const n = d.raw.longName || d.raw.name;
    return d.raw.units ? `${n} (${d.raw.units})` : n;
  };
  const out = src.replace(/%\(([^)]*)\)/g, (_m, arg: string) => {
    const a = arg.trim();
    if (/^\?X$/i.test(a)) return axisName(first?.x);
    if (/^\?Y$/i.test(a)) return axisName(first?.y);
    const m = /^(\d+)(?:\.(\d+))?/.exec(a);
    if (m) return m[2] ? curveName(+m[1] - 1, +m[2] - 1) : curveName(li, +m[1] - 1);
    return '';
  });
  return richFromOpj(out.replace(/\r\n?/g, '\n').replace(/\t/g, '    ')).trim();
}

interface Target { layer: Layer; rect: OpjRect; li: number }

/** Monta um gráfico do Fourier: camadas no mesmo retângulo com o X ligado viram o eixo Y da direita. */
function toGraph(p: Project, og: OpjGraph, cols: Map<string, DataCol>, matrices: Map<string, MatrixData> = new Map()): { graph: Graph; shapes: number; lost: number; turned: number } {
  const pw = og.width > 0 ? og.width : 6400, ph = og.height > 0 ? og.height : 4800;
  const g: Graph = newGraph('');
  g.layers = [];
  g.width = Math.round(pw * PX);
  g.height = Math.round(ph * PX);
  const l0 = og.layers[0];
  const tick = l0.x.sides[0].fontSize || l0.y.sides[0].fontSize;
  if (tick > 0) g.fontSize = g.tickSize = ptPx(tick);
  const title = l0.x.sides[0].titleSize || l0.y.sides[0].titleSize;
  if (title > 0) g.titleSize = ptPx(title);
  const legendText = og.layers.find((l) => l.legend)?.legend;
  if (legendText && legendText.size > 0) g.legendSize = ptPx(legendText.size);
  if (l0.x.sides[0].thickness > 0) g.axisWidth = Math.max(0.5, ptPx(l0.x.sides[0].thickness));

  // curvas de cada camada original, para a legenda (`\l(2.1)`) e os nomes (`%(1)`)
  const seriesOf: (Series | null)[][] = og.layers.map(() => []);
  const curveName = (li: number, ci: number) => {
    const c = og.layers[li]?.curves[ci];
    const d = c?.y ? cols.get(c.y) : undefined;
    return d ? d.raw.longName || d.raw.name : '';
  };
  const targets: Target[] = [];
  const texts: TextNote[] = [];
  const turned: { text: string; rect: OpjRect }[] = [];
  let shapes = 0, lost = 0, k = 0;

  og.layers.forEach((ol, li) => {
    shapes += ol.shapes;
    const tol = Math.max(pw, ph) * 0.01;
    const base = li > 0 ? targets.find((t) => !t.layer.y2 && sameRect(t.rect, ol.rect, tol)
      && (ol.linkedX || (Math.abs(og.layers[t.li].x.min - ol.x.min) < 1e-12 && Math.abs(og.layers[t.li].x.max - ol.x.max) < 1e-12))) : undefined;
    let layer: Layer;
    let onY2 = false;
    if (base) {
      layer = base.layer;
      onY2 = true;
      const side = ol.y.sides[1].title.trim() ? 1 : 0;
      layer.y2 = toAxis(ol.y, side, substitute(ol.y.sides[side].title, ol, li, curveName, cols));
    } else {
      layer = newLayer(uid(p, 'l'));
      const { left, top, right, bottom } = ol.rect;
      if (right > left && bottom > top) layer.box = { x: left / pw, y: top / ph, w: (right - left) / pw, h: (bottom - top) / ph };
      const xs = ol.x.sides[0].title.trim() ? 0 : ol.x.sides[1].title.trim() ? 1 : 0;
      layer.xAxis = toAxis(ol.x, xs as 0 | 1, substitute(ol.x.sides[xs].title, ol, li, curveName, cols));
      layer.yAxis = toAxis(ol.y, 0, substitute(ol.y.sides[0].title, ol, li, curveName, cols));
      layer.legend.show = false;
      g.layers.push(layer);
      targets.push({ layer, rect: ol.rect, li });
    }
    let prev: Series | null = null;
    for (const c of ol.curves) {
      const err = ERROR_TYPES[c.type];
      const yd = c.y ? cols.get(c.y) : undefined;
      if (err) {
        // barras de erro: a coluna da curva é o erro da curva anterior
        if (prev?.ref && yd && yd.sheet.id === prev.ref.sheet) {
          if (err !== 'x') prev.ref.yErr = yd.col.id;
          if (err !== 'y') prev.ref.xErr = yd.col.id;
          prev.errorBars = true;
        }
        seriesOf[li].push(prev);
        continue;
      }
      const md = c.y ? matrices.get(c.y.toLowerCase()) : undefined;
      if (md && c.type in MAP_TYPES && !layer.map && !onY2) {
        // imagem ou contorno de uma matriz: o mapa de cor da camada
        const map = { ...newColorMap({ sheet: md.mx.id, x: '', y: '', z: '' }), matrix: { sheet: md.tab.id }, palette: 'viridis' as const };
        map.levels = MAP_TYPES[c.type];
        map.smooth = c.type !== 220;
        if (md.tab.longName) map.bar.title = matrixTitle(md.tab);
        setLayerMap(layer, map);
        seriesOf[li].push(null);
        continue;
      }
      const kind = KIND_OF[c.type];
      if (!yd || !kind) { lost++; seriesOf[li].push(null); continue; }
      const xd = c.x ? cols.get(c.x) : undefined;
      const s = defaultSeries(uid(p, 'r'), curveName(li, ol.curves.indexOf(c)), kind, k++);
      if (!xd || xd.sheet === yd.sheet) s.ref = { sheet: yd.sheet.id, x: xd ? xd.col.id : null, y: yd.col.id };
      else {
        // X de outra planilha: os pontos vão no gráfico
        const n = Math.min(xd.col.values.length, yd.col.values.length);
        s.data = { x: xd.col.values.slice(0, n), y: yd.col.values.slice(0, n) };
      }
      if (c.connect === 0 && kind !== 'bar') s.kind = 'scatter';
      if (s.kind === 'linesymbol' && c.symbol === 0) s.kind = 'line';
      const col = (s.kind === 'scatter' ? c.symbolColor ?? c.lineColor : c.lineColor ?? c.symbolColor);
      if (col) s.color = col;
      if (c.lineWidth > 0) s.lineWidth = Math.max(0.5, ptPx(c.lineWidth));
      s.lineStyle = LINE_STYLES[c.lineStyle] ?? 'solid';
      s.symbol = SYMBOL_SHAPES[c.symbol] ?? s.symbol;
      if (c.symbolSize > 0) s.symbolSize = Math.max(2, ptPx(c.symbolSize));
      s.symbolFill = c.interior === 0 ? 'solid' : 'hollow';
      s.errorBars = false;
      s.visible = !c.hidden;
      if (onY2) s.onY2 = true;
      layer.series.push(s);
      seriesOf[li].push(s);
      prev = s;
    }
    for (const t of ol.texts) {
      const text = substitute(t.text, ol, li, curveName, cols);
      const { left, top } = t.rect;
      if (!text || left < 0 || top < 0 || left > pw || top > ph) continue;
      if (Math.round(t.rotation) % 180 !== 0) { turned.push({ text, rect: t.rect }); continue; }
      const note: TextNote = { id: uid(p, 't'), text, x: left / pw, y: top / ph, color: t.color ?? '#000000', align: 'left' };
      if (t.size > 0) note.size = ptPx(t.size);
      texts.push(note);
    }
  });

  // legenda: o texto de cada linha dá o nome da curva; as curvas fora dela ficam sem nome
  og.layers.forEach((ol, li) => {
    if (!ol.legend) return;
    const target = targets.find((t) => t.layer.series.some((s) => seriesOf[li].includes(s))) ?? targets.find((t) => t.li === li);
    if (!target) return;
    const named = new Set<Series>();
    for (const line of ol.legend.text.split(/\r?\n/)) {
      const m = /\\l\((\d+)(?:\.(\d+))?\)(.*)$/.exec(line);
      if (!m) continue;
      const [li2, ci] = m[2] ? [+m[1] - 1, +m[2] - 1] : [li, +m[1] - 1];
      const s = seriesOf[li2]?.[ci];
      if (!s || named.has(s)) continue;
      s.name = substitute(m[3], og.layers[li2], li2, curveName, cols) || s.name;
      named.add(s);
    }
    if (!named.size) return;
    for (const s of target.layer.series) if (!named.has(s)) s.name = '';
    const r = ol.legend.rect, box = target.rect;
    const w = box.right - box.left, h = box.bottom - box.top;
    target.layer.legend = {
      show: true,
      x: w > 0 ? Math.max(0, Math.min(0.95, (r.left - box.left) / w)) : null,
      y: h > 0 ? Math.max(0, Math.min(0.95, (r.top - box.top) / h)) : null,
    };
  });
  if (texts.length) g.texts = texts;
  // texto vertical à esquerda das molduras (comum em painéis empilhados): título do Y do painel na altura dele
  let skipped = 0;
  for (const t of turned) {
    const left = targets.filter((u) => t.rect.right <= u.rect.left + (u.rect.right - u.rect.left) * 0.05 && !u.layer.yAxis.title);
    const dist = (u: Target) => (t.rect.top < u.rect.top ? u.rect.top - t.rect.top : t.rect.top > u.rect.bottom ? t.rect.top - u.rect.bottom : 0);
    const u = left.sort((a, b) => dist(a) - dist(b))[0];
    if (u) u.layer.yAxis.title = t.text;
    else skipped++;
  }
  stackPanels(g, og, targets, ph);
  fitPage(g);
  return { graph: g, shapes, lost, turned: skipped };
}

/** Largura aproximada dos números de um eixo, em “em” (algarismos ≈ 0,56 em). */
function labelEm(a: Axis): number {
  if (a.min === null || a.max === null) return 2.5;
  const dec = a.step ? Math.max(0, -Math.floor(Math.log10(a.step) + 1e-9)) : 2;
  const chars = Math.max(...[a.min, a.max].map((v) => (a.scale === 'log' ? 3 : v.toFixed(Math.min(dec, 6)).length)));
  return chars * 0.56;
}

/** Comprimento aproximado de um texto rico, em “em” (índices e expoentes contam menos). */
function textEm(t: string): number {
  const plain = t.replace(/[_^]\{([^}]*)\}/g, (_m, x: string) => x.slice(0, Math.ceil(x.length * 0.7))).replace(/[{}\\]/g, '');
  return plain.length * 0.52;
}

/**
 * O Fourier põe números e títulos dos eixos um pouco mais longe da moldura que o outro programa;
 * com as margens do original, o título sairia da página. Alarga a página o necessário (a mesma
 * conta das margens automáticas do desenho), sem mudar o tamanho dos painéis nem dos textos.
 */
function fitPage(g: Graph): void {
  const tick = g.tickSize ?? g.fontSize, title = g.titleSize ?? g.fontSize;
  const gap = tick * 0.45, pad = g.fontSize * 0.5, TICK = 8;
  let L = 0, R = 0, T = 0, B = 0;
  for (const l of g.layers) {
    if (!l.box) continue;
    const x = l.box.x * g.width, y = l.box.y * g.height, w = l.box.w * g.width, h = l.box.h * g.height;
    const out = (a: Axis) => (a.ticks !== 'in' ? TICK : 0);
    const needL = pad + (l.yAxis.title ? title * 1.25 + gap : 0) + labelEm(l.yAxis) * tick + gap + out(l.yAxis);
    const needB = pad + (l.xAxis.title ? title * 1.25 + gap : 0) + tick * 1.05 + gap + out(l.xAxis);
    const needR = l.y2 ? pad + (l.y2.title ? title * 1.25 + gap : 0) + labelEm(l.y2) * tick + gap + out(l.y2) : pad * 1.5;
    let needT = Math.max(pad, tick * 0.7) - y, needB2 = 0;
    // títulos verticais mais longos que a moldura (centrados nela)
    for (const a of [l.yAxis, l.y2]) {
      if (!a?.title) continue;
      const half = textEm(a.title) * title / 2 + pad, cy = y + h / 2;
      needT = Math.max(needT, half - cy);
      needB2 = Math.max(needB2, half - (g.height - cy));
    }
    L = Math.max(L, needL - x);
    B = Math.max(B, needB - (g.height - y - h), needB2);
    R = Math.max(R, needR - (g.width - x - w));
    T = Math.max(T, needT);
  }
  [L, R, T, B] = [L, R, T, B].map((v) => Math.ceil(Math.max(0, v)));
  if (!L && !R && !T && !B) return;
  const W = g.width + L + R, H = g.height + T + B;
  for (const l of g.layers) {
    if (l.box) l.box = { x: (l.box.x * g.width + L) / W, y: (l.box.y * g.height + T) / H, w: (l.box.w * g.width) / W, h: (l.box.h * g.height) / H };
  }
  for (const t of g.texts ?? []) { t.x = (t.x * g.width + L) / W; t.y = (t.y * g.height + T) / H; }
  g.width = W;
  g.height = H;
}

/**
 * Painéis um embaixo do outro, com as mesmas margens e a mesma faixa de X, viram painéis
 * empilhados do Fourier (só o de baixo mostra o eixo X, como no original).
 */
function stackPanels(g: Graph, og: OpjGraph, targets: Target[], ph: number): void {
  if (targets.length < 2) return;
  const tol = ph * 0.01;
  const t = [...targets].sort((a, b) => a.rect.top - b.rect.top);
  const xr = (u: Target) => og.layers[u.li].x;
  for (let i = 1; i < t.length; i++) {
    const a = t[i - 1], b = t[i];
    const gap = b.rect.top - a.rect.bottom;
    if (Math.abs(a.rect.left - b.rect.left) > tol || Math.abs(a.rect.right - b.rect.right) > tol) return;
    if (gap < -tol || gap > ph * 0.05) return;
    if (xr(a).min !== xr(b).min || xr(a).max !== xr(b).max) return;
  }
  const gaps = t.slice(1).map((b, i) => Math.max(0, b.rect.top - t[i].rect.bottom));
  g.layers = t.map((u) => u.layer);
  g.stack = {
    weights: t.map((u) => Math.max(1, u.rect.bottom - u.rect.top) / Math.max(1, t[0].rect.bottom - t[0].rect.top)),
    gap: Math.round((gaps.reduce((x, y) => x + y, 0) / gaps.length) * PX),
    shareX: true,
  };
  for (const l of g.layers) l.box = null;
}

function toColumn(p: Project, sheet: Sheet, oc: OpjColumn): Column {
  const used = new Set(sheet.columns.map((c) => c.name));
  const name = /^[A-Za-z][A-Za-z0-9]*$/.test(oc.name) && !used.has(oc.name) ? oc.name : nextColumnName(sheet);
  const col: Column = {
    id: uid(p, 'c'), name, role: ROLE_MAP[oc.role], values: oc.values,
    longName: richFromOpj(oc.longName), units: richFromOpj(oc.units), comment: oc.comment,
  };
  if (oc.text) {
    if (oc.values.every((v) => Number.isNaN(v))) { col.text = oc.text; col.role = 'L'; }
    else col.text = oc.text.map((t, i) => (Number.isNaN(oc.values[i]) ? t : ''));
  }
  if (oc.styles) col.styles = structuredClone(oc.styles);
  return col;
}
