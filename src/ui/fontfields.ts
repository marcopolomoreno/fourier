/**
 * Campos de fonte das janelas de opções (família, tamanho e estilo de um grupo de textos). Sem DOM.
 */
import { FONT_FAMILIES, STYLE_LABEL, styleName, textStyle, type TextStyle } from '../plot/model';
import type { Field, Values } from './dialogs';

/** Famílias oferecidas, com a atual mesmo que não esteja na lista; `blank`: opção de não ter própria. */
export function familyOptions(current: string | undefined, blank?: string): [string, string][] {
  const list = current && !FONT_FAMILIES.includes(current) ? [...FONT_FAMILIES, current] : FONT_FAMILIES;
  return [...(blank === undefined ? [] : [['', blank] as [string, string]]), ...list.map((f): [string, string] => [f, f])];
}

/**
 * Os três campos de um grupo, com as chaves `<prefix>Family`, `<prefix>Size` e `<prefix>Style`.
 * `inherit` é o texto de “não ter fonte própria”; com `page`, o estilo não tem essa opção (na
 * página, não escolher é o normal).
 */
export function fontFields(prefix: string, heading: string, s: TextStyle | undefined, o: { inherit: string; size: string; page?: boolean }): Field[] {
  const styles = Object.entries(STYLE_LABEL);
  return [
    { kind: 'heading', label: heading },
    { kind: 'select', key: `${prefix}Family`, label: 'Fonte', value: s?.family ?? '', options: familyOptions(s?.family, o.inherit) },
    { kind: 'number', key: `${prefix}Size`, label: 'Tamanho (px)', value: s?.size ?? null, placeholder: o.size },
    { kind: 'select', key: `${prefix}Style`, label: 'Estilo', value: styleName(s) || (o.page ? 'normal' : ''), options: o.page ? styles : [['', o.inherit], ...styles] },
  ];
}

/** A fonte escolhida nos campos de `prefix`; undefined se nada foi escolhido. */
export function fontFrom(prefix: string, v: Values, page = false): TextStyle | undefined {
  const style = String(v[`${prefix}Style`]);
  return textStyle(String(v[`${prefix}Family`]), v[`${prefix}Size`] as number | null, page && style === 'normal' ? '' : style);
}

/** Mensagem se algum dos tamanhos de `prefixes` está fora de 4 a 72. */
export function fontProblem(v: Values, prefixes: Record<string, string>): string | null {
  for (const [prefix, name] of Object.entries(prefixes)) {
    const t = v[`${prefix}Size`] as number | null;
    if (t !== null && !(t >= 4 && t <= 72)) return `Tamanho de fonte ${name} entre 4 e 72.`;
  }
  return null;
}
