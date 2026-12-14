/**
 * Idiomas da interface: português (o do código) e inglês. A chave de cada texto é o próprio texto
 * em português; o inglês está em `i18n-en.ts`. O idioma é escolhido uma vez, antes de o resto do
 * programa carregar (`src/lang.ts`), e trocar de idioma recarrega a janela; por isso `_t` pode ser
 * usado em constantes de módulo. Sem DOM.
 */
import { EN } from './i18n-en';

export type Lang = 'pt' | 'en';

let lang: Lang = 'pt';

export const currentLang = (): Lang => lang;
export function setLang(l: Lang): void { lang = l; }

/** O idioma do sistema: português para qualquer português; inglês para os demais. */
export function detectLang(preferred: readonly string[]): Lang {
  return /^pt(?![a-z])/i.test(preferred.find(Boolean) ?? '') ? 'pt' : 'en';
}

const fill = (text: string, args: unknown[]): string =>
  (args.length ? text.replace(/\{(\d+)\}/g, (all, i) => (+i < args.length ? String(args[+i]) : all)) : text);

/** `##contexto` separa textos iguais em português que o inglês distingue; não aparece na tela. */
const portuguese = (key: string): string => key.replace(/##\w+$/, '');

/** O texto no idioma atual; `{0}`, `{1}`… recebem os demais argumentos. */
export function _t(key: string, ...args: unknown[]): string {
  return fill((lang === 'en' ? EN[key] : undefined) ?? portuguese(key), args);
}

/**
 * O texto em todos os idiomas. Para reconhecer o que o próprio programa escreveu num projeto (nome
 * de coluna, nota de relatório), que pode ter sido salvo com o app em outro idioma.
 */
export function variants(key: string, ...args: unknown[]): string[] {
  const pt = fill(portuguese(key), args), en = key in EN ? fill(EN[key], args) : pt;
  return pt === en ? [pt] : [pt, en];
}
