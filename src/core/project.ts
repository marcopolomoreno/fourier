/**
 * Modelo do projeto: planilhas (colunas com papel X, Y, erros, rótulos), gráficos e relatórios.
 * Sem DOM: a interface lê e altera este modelo.
 */
import { compile } from './expr';
import type { HistInfo } from './histogram';
import type { NumberFormat } from './numformat';
import type { Graph } from '../plot/model';
import { newMatrixSheet, NEW_MATRIX_SIZE, type MatrixItem } from './matrix';
import { _t } from './i18n';

/** Papel da coluna: X, Y, erro em X, erro em Y, rótulo ou desconsiderada. */
export type Role = 'X' | 'Y' | 'xErr' | 'yErr' | 'L' | 'N';

export const ROLE_LABEL: Record<Role, string> = { X: 'X', Y: 'Y', xErr: 'xErr', yErr: 'yErr', L: _t('Rótulo'), N: '—' };

export interface Column {
  id: string;
  /** Nome curto (A, B, C…), usado nas fórmulas. */
  name: string;
  longName: string;
  units: string;
  comment: string;
  role: Role;
  values: number[];
  /** Texto das células (colunas de rótulo). */
  text?: string[];
  /** Fórmula que gerou a coluna (refazer com "Recalcular"). */
  formula?: string;
  /** Como a planilha escreve os números; sem ele, automático. */
  format?: NumberFormat;
  /** Estilo de células soltas, pelo índice da linha (só as que têm algum); vai para o PDF. */
  styles?: Record<number, CellStyle>;
  /** Células mascaradas, pelo índice da linha: ficam na planilha, mas fora das análises (ver mask.ts). */
  masked?: Record<number, boolean>;
}

/** Estilo de uma célula: cor do texto (#rrggbb) e negrito. */
export interface CellStyle { color?: string; bold?: boolean }

/** Muda o estilo das linhas `r0`–`r1` de `c`: `null` tira a propriedade; sem nenhuma, a célula volta ao normal. */
export function styleCells(c: Column, r0: number, r1: number, patch: { color?: string | null; bold?: boolean | null }): void {
  for (let r = Math.max(0, r0); r <= r1; r++) {
    const st: CellStyle = { ...c.styles?.[r] };
    if (patch.color !== undefined) { if (patch.color === null) delete st.color; else st.color = patch.color; }
    if (patch.bold !== undefined) { if (patch.bold) st.bold = true; else delete st.bold; }
    if (st.color || st.bold) (c.styles ??= {})[r] = st;
    else if (c.styles) delete c.styles[r];
  }
  if (c.styles && !Object.keys(c.styles).length) delete c.styles;
}

/** Tira o estilo das linhas `r0`–`r1` de `c`. */
export function clearCellStyles(c: Column, r0: number, r1: number): void {
  styleCells(c, r0, r1, { color: null, bold: null });
}

/** `source`: item de onde veio (planilha de resultados de uma FFT, histograma…); o explorador a põe sob ele. */
/**
 * `book`: pasta de planilhas (as abas de uma janela); sem ela, a planilha é uma pasta de uma aba só.
 * `bookName`: nome da pasta (guardado em todas as planilhas dela; vale o primeiro que existir).
 */
export interface Sheet {
  kind: 'sheet'; id: string; name: string; columns: Column[]; source?: string; book?: string; bookName?: string; sparklines?: boolean;
  /** Planilha de resultados de um histograma: o necessário para alterá-lo (ver histogram.ts). */
  histogram?: HistInfo;
}

/** Minigráficos no cabeçalho: ligados, a não ser que o usuário os tenha desligado nesta planilha. */
export const showsSparklines = (s: Sheet): boolean => s.sparklines !== false;

export interface GraphItem { kind: 'graph'; id: string; name: string; graph: Graph }

export interface ReportTable { title?: string; header: string[]; rows: (string | number)[][] }
/**
 * `source`: planilha ou gráfico analisado; o explorador põe o relatório sob ele.
 * `sideBySide`: as tabelas são blocos de uma só (mesmo cabeçalho), mostrados lado a lado.
 */
export interface ReportItem { kind: 'report'; id: string; name: string; title: string; notes: string[]; tables: ReportTable[]; source?: string; sideBySide?: boolean }

/** Anotações: um bloco de notas de texto simples, numa janela como as outras. */
export interface NoteItem { kind: 'note'; id: string; name: string; text: string; source?: string }

export type { MatrixItem } from './matrix';
export type Item = Sheet | GraphItem | ReportItem | MatrixItem | NoteItem;

/** Janela interna aberta: item e geometria (px, na área de trabalho). */
export interface WindowState { id: string; x: number; y: number; w: number; h: number }
/** Janelas abertas, de baixo para cima (a última é a ativa), e se estão maximizadas. */
export interface Layout { windows: WindowState[]; maximized: boolean }

/** `layout` só aparece no arquivo salvo (e ao abrir); durante o uso as janelas vivem na interface. */
export interface Project { items: Item[]; nextId: number; layout?: Layout }

export function newProject(): Project {
  return { items: [], nextId: 1 };
}

export function uid(p: Project, prefix: string): string {
  return `${prefix}${p.nextId++}`;
}

/** A, B, …, Z, AA, AB, … */
export function columnLetter(i: number): string {
  let s = '';
  i += 1;
  while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

export function nextColumnName(sheet: Sheet): string {
  const used = new Set(sheet.columns.map((c) => c.name));
  for (let i = 0; ; i++) { const n = columnLetter(i); if (!used.has(n)) return n; }
}

export function uniqueName(p: Project, base: string): string {
  const used = new Set(p.items.map((i) => i.name));
  if (!used.has(base)) return base;
  for (let k = 2; ; k++) if (!used.has(`${base}${k}`)) return `${base}${k}`;
}

export function newColumn(p: Project, sheet: Sheet, role: Role = 'Y', values: number[] = []): Column {
  return { id: uid(p, 'c'), name: nextColumnName(sheet), longName: '', units: '', comment: '', role, values };
}

export function newSheet(p: Project, name = _t('Planilha##name'), ncols = 2): Sheet {
  const s: Sheet = { kind: 'sheet', id: uid(p, 's'), name: uniqueName(p, name), columns: [] };
  for (let i = 0; i < ncols; i++) s.columns.push(newColumn(p, s, i === 0 ? 'X' : 'Y'));
  return s;
}

export function newNote(p: Project, name = _t('Anotações')): NoteItem {
  return { kind: 'note', id: uid(p, 'a'), name: uniqueName(p, name), text: '' };
}

/** Matriz nova, com uma aba vazia. */
export function newMatrix(p: Project, name = _t('Matriz'), rows = NEW_MATRIX_SIZE, cols = NEW_MATRIX_SIZE): MatrixItem {
  return { kind: 'matrix', id: uid(p, 'm'), name: uniqueName(p, name), sheets: [newMatrixSheet(uid(p, 'n'), 'M1', rows, cols)] };
}

/** Pasta da planilha: as que têm o mesmo valor dividem a mesma janela, cada uma numa aba. */
export const bookOf = (s: Sheet): string => s.book ?? s.id;

/** Planilhas da mesma pasta de `s` (inclusive ela), na ordem do projeto. */
export function sheetsInBook(p: Project, s: Sheet): Sheet[] {
  const b = bookOf(s);
  return p.items.filter((it): it is Sheet => it.kind === 'sheet' && bookOf(it) === b);
}

/** Nome da pasta de `s`: o escolhido pelo usuário ou "Pasta de <primeira planilha>". */
export function bookTitle(p: Project, s: Sheet): string {
  const m = sheetsInBook(p, s);
  return m.find((x) => x.bookName)?.bookName ?? _t('Pasta de {0}', m[0].name);
}

export function rowCount(sheet: Sheet): number {
  return Math.max(0, ...sheet.columns.map((c) => Math.max(c.values.length, c.text?.length ?? 0)));
}

/** Título de uma coluna para eixos e legendas: nome longo (unidade) ou o nome curto. */
export function columnTitle(c: Column, withUnits = true): string {
  const base = c.longName || c.name;
  return withUnits && c.units ? `${base} (${c.units})` : base;
}

/** Coluna X associada a uma coluna: a X mais próxima à esquerda (ou nenhuma = número da linha). */
export function xFor(sheet: Sheet, col: Column): Column | null {
  const i = sheet.columns.indexOf(col);
  for (let k = i - 1; k >= 0; k--) if (sheet.columns[k].role === 'X') return sheet.columns[k];
  return sheet.columns.find((c) => c.role === 'X' && c !== col) ?? null;
}

const TIME_NAME = /^(t|tempo|time)(?![\p{L}\p{N}])/iu;
const isTime = (c: Column) => TIME_NAME.test(c.longName.trim() || c.name);

/** Coluna cujo nome longo é x, y ou z (com ou sem a unidade junto): 0, 1 ou 2; -1 = outro nome. */
function axisNamed(c: Column): number {
  const m = /^([xyz])\s*(?:$|[([/])/i.exec(c.longName.trim());
  return m ? 'xyz'.indexOf(m[1].toLowerCase()) : -1;
}

/** As colunas chamadas x, y(, z) primeiro; no resto, a ordem dada. */
function namedFirst(cols: Column[], dims: number): Column[] {
  const other = (c: Column) => Number(axisNamed(c) < 0 || axisNamed(c) >= dims);
  return [...cols].sort((a, b) => other(a) - other(b));
}

/**
 * Coordenadas postas nos lugares que os nomes pedem. Todas com nomes diferentes entre x, y e z:
 * nessa ordem. Senão, cada uma que tem nome vai para o seu lugar e as outras ocupam o que sobra.
 * Se o tempo faz papel de coordenada (não sobrou coluna), a ordem não muda: x contra t.
 */
function byName(coords: Column[]): Column[] {
  if (coords.some(isTime)) return coords;
  const ranks = coords.map(axisNamed);
  if (ranks.every((r) => r >= 0) && new Set(ranks).size === ranks.length) return [...coords].sort((a, b) => axisNamed(a) - axisNamed(b));
  const out: (Column | undefined)[] = coords.map(() => undefined);
  const rest: Column[] = [];
  coords.forEach((c, i) => {
    const r = ranks[i];
    if (r >= 0 && r < coords.length && !out[r]) out[r] = c;
    else rest.push(c);
  });
  return out.map((c) => c ?? rest.shift()!);
}

/**
 * Tempo e `dims` coordenadas sugeridos para uma trajetória. O tempo é a coluna chamada t, tempo ou
 * time ou, sobrando uma com dados, a primeira (a não ser que ela tenha sido escolhida como
 * coordenada ou se chame x, y ou z). As coordenadas são as preferidas (selecionadas) e, faltando,
 * as outras com dados, vindo antes as chamadas x, y, z; os nomes dizem o lugar de cada uma. Com
 * mais preferidas que coordenadas, o tempo sai delas. `ordered`: a ordem das preferidas já diz o
 * lugar (vêm de uma curva desenhada) e, estando todas, é mantida. t nulo = número da linha.
 */
function suggestColumns(sheet: Sheet, preferred: Column[], dims: number, ordered: boolean): { t: Column | null; coords: Column[] } {
  if (preferred.length > dims) {
    const t = preferred.find(isTime) ?? preferred.find((c) => axisNamed(c) < 0) ?? preferred[0];
    const picked = namedFirst(preferred.filter((c) => c !== t), dims).slice(0, dims);
    return { t, coords: byName(preferred.filter((c) => picked.includes(c))) };
  }
  const filled = sheet.columns.filter((c) => c.values.some(Number.isFinite));
  const data = filled.length >= dims ? filled : sheet.columns;
  const chosen = preferred.length === dims;
  let t: Column | null = data.find(isTime) ?? null;
  if (!t && data.length > dims && axisNamed(data[0]) < 0 && !(chosen && preferred.includes(data[0]))) t = data[0];
  if (data.filter((c) => c !== t).length < dims) t = null;
  const coords = preferred.filter((c) => c !== t);
  if (coords.length === dims) return { t, coords: ordered ? coords : byName(coords) };
  coords.push(...namedFirst(data.filter((c) => c !== t && !coords.includes(c)), dims).slice(0, dims - coords.length));
  coords.sort((a, b) => sheet.columns.indexOf(a) - sheet.columns.indexOf(b));
  return { t, coords: byName(coords) };
}

/** Colunas sugeridas para uma trajetória no plano (`ordered`: ver `suggestColumns`). */
export function trajectoryColumns(sheet: Sheet, preferred: Column[], ordered = false): { t: Column | null; x: Column; y: Column } {
  const { t, coords: [x, y] } = suggestColumns(sheet, preferred, 2, ordered);
  return { t, x, y };
}

/** Colunas sugeridas para uma trajetória no espaço (a planilha precisa de pelo menos três). */
export function trajectoryColumns3(sheet: Sheet, preferred: Column[], ordered = false): { t: Column | null; x: Column; y: Column; z: Column } {
  const { t, coords: [x, y, z] } = suggestColumns(sheet, preferred, 3, ordered);
  return { t, x, y, z };
}

/** Todas com a mesma unidade, escrita: sugere a mesma escala nos eixos. */
export function sameUnits(cols: Column[]): boolean {
  const u = cols.map((c) => c.units.trim());
  return !!u[0] && u.every((v) => v === u[0]);
}

/**
 * Colunas Y de um gráfico feito com as colunas `picked` de uma planilha: as Y escolhidas, uma única
 * coluna escolhida que não seja X ou, sem nada que sirva, todas as Y com dados.
 */
export function selectedY(sheet: Sheet, picked: Column[]): Column[] {
  const ys = picked.filter((c) => c.role === 'Y');
  if (ys.length) return ys;
  if (picked.length === 1 && picked[0].role !== 'X') return picked;
  return sheet.columns.filter((c) => c.role === 'Y' && c.values.length);
}

/** Coluna de erro associada a uma Y: a primeira yErr (ou xErr) logo depois, antes da próxima Y/X. */
export function errFor(sheet: Sheet, col: Column, kind: 'yErr' | 'xErr'): Column | null {
  const i = sheet.columns.indexOf(col);
  for (let k = i + 1; k < sheet.columns.length; k++) {
    const c = sheet.columns[k];
    if (c.role === 'Y' || c.role === 'X') return null;
    if (c.role === kind) return c;
  }
  return null;
}

/** Valor numérico da célula (NaN se vazia). */
export function cell(c: Column, row: number): number {
  const v = c.values[row];
  return v === undefined ? NaN : v;
}

/** Linhas de uma fórmula que não cita colunas (só `i`) numa planilha vazia. */
export const FORMULA_ROWS = 100;

/**
 * Calcula uma fórmula de coluna. Variáveis: nomes curtos das colunas (A, B…), `i` (número da
 * linha, a partir de 1) e, se forem nomes válidos, os nomes longos.
 */
export function evaluateFormula(sheet: Sheet, formula: string, rows?: number): number[] {
  const c = compile(formula);
  const byName = new Map<string, Column>();
  for (const col of sheet.columns) {
    byName.set(col.name, col);
    if (col.longName && /^[A-Za-z_]\w*$/.test(col.longName) && !byName.has(col.longName)) byName.set(col.longName, col);
  }
  const cols = c.vars.map((v) => {
    if (v === 'i') return 'i' as const;
    const col = byName.get(v);
    if (!col) throw new Error(_t('não há coluna chamada {0}', v));
    return col;
  });
  const referenced = cols.filter((x): x is Column => x !== 'i');
  // sem colunas citadas (ex.: i^2): as linhas da planilha, ou FORMULA_ROWS se ela estiver vazia
  const n = rows ?? (referenced.length ? Math.max(...referenced.map((x) => x.values.length)) : rowCount(sheet) || FORMULA_ROWS);
  const f = c.bind();
  const buf = new Float64Array(cols.length);
  const out: number[] = new Array(n);
  for (let r = 0; r < n; r++) {
    cols.forEach((x, k) => { buf[k] = x === 'i' ? r + 1 : cell(x, r); });
    const v = f(buf);
    out[r] = Number.isFinite(v) ? v : NaN;
  }
  return out;
}

/**
 * Atualiza as colunas com fórmula que dependem de outras colunas (recálculo automático), na ordem
 * da planilha. Fórmulas só com `i` mantêm o número de linhas escolhido; fórmulas que citam a
 * própria coluna não são refeitas (cresceriam a cada edição). Fórmulas inválidas ficam como estão.
 * Devolve true se algum valor mudou.
 */
export function refreshFormulas(sheet: Sheet): boolean {
  let changed = false;
  for (const col of sheet.columns) {
    if (!col.formula) continue;
    let vars: string[];
    try { vars = compile(col.formula).vars; } catch { continue; }
    const refs = vars.filter((v) => v !== 'i');
    if (!refs.length || refs.includes(col.name) || (col.longName && refs.includes(col.longName))) continue;
    let values: number[];
    try { values = evaluateFormula(sheet, col.formula); } catch { continue; }
    if (values.length !== col.values.length || values.some((v, k) => !Object.is(v, col.values[k]))) {
      col.values = values;
      changed = true;
    }
  }
  return changed;
}

export function findItem<T extends Item['kind']>(p: Project, id: string, kind?: T): Extract<Item, { kind: T }> | undefined {
  const it = p.items.find((i) => i.id === id);
  if (!it || (kind && it.kind !== kind)) return undefined;
  return it as Extract<Item, { kind: T }>;
}

export function findColumn(p: Project, sheetId: string, colId: string): Column | undefined {
  return findItem(p, sheetId, 'sheet')?.columns.find((c) => c.id === colId);
}

/** Planilha (ou matriz) de onde vêm os dados do gráfico: a do primeiro mapa ou curva ligado a uma que existe. */
export function graphSource(p: Project, g: GraphItem): string | null {
  for (const l of [...g.graph.layers, ...(g.graph.insets ?? [])]) {
    if (l.map && findItem(p, l.map.ref.sheet, l.map.matrix ? 'matrix' : 'sheet')) return l.map.ref.sheet;
    for (const s of l.series) {
      if (s.ref && findItem(p, s.ref.sheet, 'sheet')) return s.ref.sheet;
    }
  }
  return null;
}

/** Prefixo do id das linhas de pasta no explorador (não é id de item). */
export const FOLDER_PREFIX = 'pasta:';

/**
 * Linha do explorador: um item ou uma pasta de planilhas (`item` nulo, `folder` preenchido), o pai
 * direto, os ancestrais (do topo ao pai) e quantos filhos diretos tem. `id` é o do item ou da pasta.
 */
export interface ExplorerRow {
  id: string;
  item: Item | null;
  folder?: { book: string; name: string; members: string[] };
  parent: string | null;
  ancestors: string[];
  depth: number;
  children: number;
}

/**
 * Ordem do explorador, em árvore: cada item vem seguido dos que dependem dele (gráficos feitos com
 * a planilha, relatórios de ajuste do gráfico, resultados de uma FFT…), na ordem do projeto.
 * Pastas com duas ou mais planilhas (abas de uma janela) aparecem como um nó que as contém, na
 * posição da primeira; planilhas de pasta ficam nela mesmo que tenham `source`.
 * Itens sem origem (ou de origem que sumiu) ficam na raiz.
 */
export function explorerRows(p: Project): ExplorerRow[] {
  const books = new Map<string, Sheet[]>();
  for (const it of p.items) if (it.kind === 'sheet') books.set(bookOf(it), [...(books.get(bookOf(it)) ?? []), it]);
  const folderOf = (it: Item): string | null => {
    if (it.kind !== 'sheet') return null;
    return (books.get(bookOf(it))?.length ?? 0) > 1 ? FOLDER_PREFIX + bookOf(it) : null;
  };
  const parent = new Map<string, string | null>();
  for (const it of p.items) {
    // origem (gráfico → planilha, resultado → fonte) só vale se existir; a pasta tem prioridade
    const src = it.kind === 'graph' ? graphSource(p, it) : it.source && it.source !== it.id && findItem(p, it.source) ? it.source : null;
    parent.set(it.id, folderOf(it) ?? src);
  }
  // desfaz ciclos (arquivo adulterado): o item que fecharia o ciclo vai para a raiz
  for (const it of p.items) {
    const seen = new Set<string>([it.id]);
    for (let q = parent.get(it.id) ?? null; q; q = parent.get(q) ?? null) {
      if (seen.has(q)) { parent.set(it.id, null); break; }
      seen.add(q);
    }
  }
  const kids = new Map<string, Item[]>();
  for (const it of p.items) {
    const q = parent.get(it.id);
    if (q) kids.set(q, [...(kids.get(q) ?? []), it]);
  }
  const rows: ExplorerRow[] = [];
  const walk = (it: Item, ancestors: string[]) => {
    const ch = kids.get(it.id) ?? [];
    rows.push({ id: it.id, item: it, parent: ancestors[ancestors.length - 1] ?? null, ancestors, depth: ancestors.length, children: ch.length });
    for (const c of ch) walk(c, [...ancestors, it.id]);
  };
  const emitted = new Set<string>();
  for (const it of p.items) {
    const f = folderOf(it);
    if (f && parent.get(it.id) === f) { // primeira planilha da pasta: a pasta entra aqui, com todas
      if (emitted.has(f)) continue;
      emitted.add(f);
      const members = (books.get(bookOf(it as Sheet)) ?? []).filter((m) => parent.get(m.id) === f);
      rows.push({
        id: f, item: null, parent: null, ancestors: [], depth: 0, children: members.length,
        folder: { book: bookOf(it as Sheet), name: bookTitle(p, it as Sheet), members: members.map((m) => m.id) },
      });
      for (const m of members) walk(m, [f]);
    } else if (!parent.get(it.id)) walk(it, []);
  }
  return rows;
}
