/**
 * Modelo do projeto: planilhas (colunas com papel X, Y, erros, rótulos), gráficos e relatórios.
 * Sem DOM: a interface lê e altera este modelo.
 */
import { compile } from './expr';
import type { Graph } from '../plot/model';

/** Papel da coluna: X, Y, erro em X, erro em Y, rótulo ou desconsiderada. */
export type Role = 'X' | 'Y' | 'xErr' | 'yErr' | 'L' | 'N';

export const ROLE_LABEL: Record<Role, string> = { X: 'X', Y: 'Y', xErr: 'xErr', yErr: 'yErr', L: 'Rótulo', N: '—' };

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
}

export interface Sheet { kind: 'sheet'; id: string; name: string; columns: Column[] }

export interface GraphItem { kind: 'graph'; id: string; name: string; graph: Graph }

export interface ReportTable { title?: string; header: string[]; rows: (string | number)[][] }
export interface ReportItem { kind: 'report'; id: string; name: string; title: string; notes: string[]; tables: ReportTable[] }

export type Item = Sheet | GraphItem | ReportItem;

export interface Project { items: Item[]; nextId: number }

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

export function newSheet(p: Project, name = 'Planilha', ncols = 2): Sheet {
  const s: Sheet = { kind: 'sheet', id: uid(p, 's'), name: uniqueName(p, name), columns: [] };
  for (let i = 0; i < ncols; i++) s.columns.push(newColumn(p, s, i === 0 ? 'X' : 'Y'));
  return s;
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
    if (!col) throw new Error(`não há coluna chamada ${v}`);
    return col;
  });
  const referenced = cols.filter((x): x is Column => x !== 'i');
  const n = rows ?? (referenced.length ? Math.max(...referenced.map((x) => x.values.length)) : rowCount(sheet));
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
