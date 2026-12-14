/**
 * Máscara de dados: células que continuam na planilha, mas ficam fora dos ajustes e da estatística
 * (e saem em cinza nos gráficos). Um ponto de uma curva está mascarado se qualquer célula dele
 * (X, Y ou erro) estiver. Sem DOM.
 */
import { _t } from './i18n';
import type { Column } from './project';

type MaybeColumn = Column | null | undefined;

const rows = (c: Column) => Math.max(c.values.length, c.text?.length ?? 0);

/** Alguma das linhas `r0`–`r1` de `c` mudaria ao mascarar (`on`) ou desmascarar? */
export function maskWouldChange(c: Column, r0: number, r1: number, on: boolean): boolean {
  for (let r = Math.max(0, r0); r <= Math.min(r1, rows(c) - 1); r++) if (!!c.masked?.[r] !== on) return true;
  return false;
}

/** Mascara (`on`) ou desmascara as linhas `r0`–`r1` de `c`; só as que existem na coluna são marcadas. */
export function maskCells(c: Column, r0: number, r1: number, on: boolean): void {
  if (on) {
    for (let r = Math.max(0, r0); r <= Math.min(r1, rows(c) - 1); r++) (c.masked ??= {})[r] = true;
    return;
  }
  if (!c.masked) return;
  for (const key of Object.keys(c.masked)) if (Number(key) >= r0 && Number(key) <= r1) delete c.masked[Number(key)];
  if (!Object.keys(c.masked).length) delete c.masked;
}

export const hasMask = (...cols: MaybeColumn[]): boolean => cols.some((c) => !!c?.masked);

/** Quais das `n` linhas estão mascaradas em alguma das colunas; null se nenhuma coluna tem máscara. */
export function rowMask(n: number, ...cols: MaybeColumn[]): boolean[] | null {
  if (!hasMask(...cols)) return null;
  return Array.from({ length: n }, (_, r) => cols.some((c) => !!c?.masked?.[r]));
}

/** Os valores com NaN nas linhas mascaradas, sem mudar o tamanho (os ajustes ignoram os NaN). */
export function hideRows(values: ArrayLike<number>, mask: ArrayLike<boolean> | null | undefined): ArrayLike<number> {
  return mask ? Array.from(values, (v, r) => (mask[r] ? NaN : v)) : values;
}

/** Os valores da coluna sem as linhas mascaradas (para a estatística, que conta as vazias). */
export const keptValues = (c: Column): number[] => (c.masked ? c.values.filter((_, r) => !c.masked![r]) : c.values);

/** “1 ponto mascarado”, “3 células mascaradas”… */
export const maskedCount = (n: number, noun: 'ponto' | 'célula'): string =>
  (noun === 'ponto'
    ? _t(n === 1 ? '{0} ponto mascarado' : '{0} pontos mascarados', n)
    : _t(n === 1 ? '{0} célula mascarada' : '{0} células mascaradas', n));
