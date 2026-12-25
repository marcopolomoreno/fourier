/**
 * Colunas selecionadas na planilha: a faixa c0..c1 (clique, Shift+clique, arrasto) mais as somadas
 * com Ctrl/⌘+clique (`more`). Sem DOM, para os testes.
 */
export interface ColumnSpan { c0: number; c1: number; more?: number[] }

/** Índices das colunas selecionadas, em ordem, sem repetir e dentro de 0..n-1. */
export function columnList(sel: ColumnSpan, n: number): number[] {
  const set = new Set(sel.more);
  for (let c = Math.min(sel.c0, sel.c1); c <= Math.max(sel.c0, sel.c1); c++) set.add(c);
  return [...set].filter((c) => c >= 0 && c < n).sort((a, b) => a - b);
}

/**
 * Ctrl/⌘+clique na coluna `c`: soma à seleção (e a nova faixa começa nela, para Shift e arrasto) ou,
 * se já estava, tira. null = não sobrou nenhuma.
 */
export function toggleColumn(sel: ColumnSpan, c: number, n: number): Required<ColumnSpan> | null {
  const list = columnList(sel, n);
  if (!list.includes(c)) return { c0: c, c1: c, more: list };
  const rest = list.filter((k) => k !== c);
  const last = rest.pop();
  return last === undefined ? null : { c0: last, c1: last, more: rest };
}
