/**
 * Escolhe o idioma antes de tudo: `main.ts` importa este módulo primeiro, porque há textos em
 * constantes, avaliadas quando cada módulo carrega.
 */
import { detectLang, setLang, _t, currentLang } from './core/i18n';
import { chosenLang } from './ui/prefs';

const systemLang = () => detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]);

setLang(chosenLang() ?? systemLang());

/** Traduz o que já vem escrito no `index.html`: dicas dos botões, rótulos e títulos. */
export function translatePage(): void {
  document.documentElement.lang = currentLang() === 'pt' ? 'pt-BR' : 'en';
  if (currentLang() === 'pt') return;
  for (const el of document.querySelectorAll<HTMLElement>('#toolbar [title]')) el.title = _t(el.title);
  for (const el of document.querySelectorAll<HTMLElement>('#toolbar button > span:not(.glyph), .pane-title')) el.textContent = _t(el.textContent!);
}
