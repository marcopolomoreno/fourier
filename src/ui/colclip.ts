/**
 * Nome longo e unidade das colunas inteiras copiadas. Vão por fora da área de transferência: nela
 * ficam só os valores (para outros programas nada muda), e o cabeçalho volta se o texto colado for
 * o mesmo que a planilha copiou. Sem DOM, para os testes.
 */
export interface ColumnHead { longName: string; units: string }

let last: { text: string; heads: ColumnHead[] } | null = null;

// a área de transferência do Windows pode devolver as quebras de linha como \r\n
const same = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');

/** A cada cópia; `heads` = null se não foram colunas inteiras. */
export function rememberCopy(text: string, heads: ColumnHead[] | null): void {
  last = heads ? { text: same(text), heads: heads.map(({ longName, units }) => ({ longName, units })) } : null;
}

/** Os cabeçalhos do texto que está sendo colado, se ele veio de colunas inteiras. */
export function copiedHeads(text: string): ColumnHead[] | null {
  return last && last.text === same(text) ? last.heads : null;
}
