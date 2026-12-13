/** Ícone de recálculo do que está ligado aos dados (ajustes e histogramas), no gráfico e no relatório. */
import type { FitState } from '../core/fit/link';

const TITLES: Record<FitState, (what: string) => string> = {
  auto: (what) => `${what} ligado aos dados: recalcula sozinho`,
  manual: (what) => `${what} ligado aos dados: recálculo manual`,
  stale: (what) => `Os dados mudaram: ${what.toLowerCase()} desatualizado`,
  error: (what) => `Não foi possível recalcular o ${what.toLowerCase()}`,
};

export function fitButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.innerHTML = '<svg viewBox="0 0 16 16"><path d="M13 7a5 5 0 0 0-9-2 M3 9a5 5 0 0 0 9 2 M4 2v3h3 M12 14v-3h-3"/></svg>';
  b.addEventListener('mousedown', (e) => e.stopPropagation());
  return b;
}

export function setFitButton(b: HTMLButtonElement, state: FitState, what = 'Ajuste'): void {
  b.className = `fit-state ${state}`;
  b.title = TITLES[state](what);
  b.setAttribute('aria-label', b.title);
}
