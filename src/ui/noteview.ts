/** Janela de anotações: um bloco de notas de texto simples. */
import { _t } from '../core/i18n';

export interface NoteHost {
  /** O texto mudou. */
  type(text: string): void;
  /** O campo perdeu o foco: a digitação seguinte é outro passo de desfazer. */
  leave(): void;
}

export class NoteView {
  private area = document.createElement('textarea');

  constructor(body: HTMLElement, host: NoteHost) {
    this.area.className = 'note-text';
    this.area.placeholder = _t('Escreva aqui. As anotações são salvas junto com o projeto.');
    this.area.setAttribute('aria-label', _t('Anotações'));
    this.area.addEventListener('input', () => host.type(this.area.value));
    this.area.addEventListener('blur', () => host.leave());
    body.append(this.area);
  }

  /** Só troca o que está no campo se for diferente, para o cursor não pular. */
  setText(text: string): void {
    if (this.area.value !== text) this.area.value = text;
  }

  focus(): void { this.area.focus({ preventScroll: true }); }
}
