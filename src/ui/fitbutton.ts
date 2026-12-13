/** Ícone de recálculo dos ajustes ligados, usado no gráfico e no relatório. */
import type { FitState } from '../core/fit/link';

const TITLES: Record<FitState, string> = {
  auto: 'Ajuste ligado aos dados: recalcula sozinho',
  manual: 'Ajuste ligado aos dados: recálculo manual',
  stale: 'Os dados mudaram: o ajuste está desatualizado',
  error: 'Não foi possível recalcular o ajuste',
};

export function fitButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.innerHTML = '<svg viewBox="0 0 16 16"><path d="M13 7a5 5 0 0 0-9-2 M3 9a5 5 0 0 0 9 2 M4 2v3h3 M12 14v-3h-3"/></svg>';
  b.addEventListener('mousedown', (e) => e.stopPropagation());
  return b;
}

export function setFitButton(b: HTMLButtonElement, state: FitState): void {
  b.className = `fit-state ${state}`;
  b.title = TITLES[state];
  b.setAttribute('aria-label', b.title);
}
