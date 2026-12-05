/**
 * Formato dos números de uma coluna: casas decimais ou algarismos significativos. Muda só como o
 * número é escrito; o valor guardado continua inteiro. Sem DOM.
 */

export interface NumberFormat { kind: 'decimals' | 'significant'; digits: number }

/** Menor e maior número de dígitos de cada tipo. */
export const DIGIT_RANGE: Record<NumberFormat['kind'], [number, number]> = { decimals: [0, 15], significant: [1, 15] };

/** Fora desta faixa de expoentes, o número vai em notação científica. */
const SCI_BELOW = -4, SCI_FROM = 12;

/** `v` finito, escrito com ponto decimal. Dígitos fora da faixa são trazidos para ela. */
export function writeNumber(v: number, f: NumberFormat): string {
  const [lo, hi] = DIGIT_RANGE[f.kind];
  const n = Math.max(lo, Math.min(hi, Math.round(f.digits) || 0));
  if (f.kind === 'decimals') {
    const s = Math.abs(v) >= 10 ** SCI_FROM ? v.toExponential(n) : v.toFixed(n);
    return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s; // sem "-0.00"
  }
  if (v === 0) return (0).toFixed(n - 1);
  // o expoente é o do número já arredondado (9,96 com dois algarismos é 10)
  const sci = v.toExponential(n - 1);
  const exp = Number(sci.slice(sci.indexOf('e') + 1));
  if (exp < SCI_BELOW || exp >= SCI_FROM) return sci;
  return Number(sci).toFixed(Math.max(0, n - 1 - exp));
}
