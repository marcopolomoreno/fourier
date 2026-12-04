/** O que só a versão no navegador faz ao abrir: aviso para telas de toque e rascunho automático. */
import type { App } from './app';
import { browserClaim, browserStore, DraftKeeper } from './webdraft';

const TAB_KEY = 'fourier.aba';

export function startWeb(app: App): { draftSafe(): boolean } {
  warnTouchScreen();
  const keeper = new DraftKeeper(browserStore, browserClaim);
  let ready = false;
  void (async () => {
    try {
      const { id, draft } = await keeper.open(sessionStorage.getItem(TAB_KEY));
      sessionStorage.setItem(TAB_KEY, id);
      if (draft) {
        // quem já começou a trabalhar não perde o que fez: o rascunho fica para a próxima visita
        if (app.dirty) sessionStorage.setItem(TAB_KEY, await keeper.abandon());
        else {
          try {
            app.restoreDraft(draft.name, draft.text);
            app.status('Rascunho recuperado: havia alterações não salvas. Para começar do zero, use Arquivo › Novo projeto.');
          } catch (e) {
            sessionStorage.setItem(TAB_KEY, await keeper.abandon());
            app.status(`Há um rascunho que não pôde ser aberto: ${(e as Error).message}`);
          }
        }
      }
    } catch {
      return; // sem armazenamento (modo privado de alguns navegadores): fica o aviso ao fechar
    }
    ready = true;
    app.onState = () => keeper.update(app.dirty, () => app.draftSnapshot());
    app.onState();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void keeper.flush(); });
  })();
  return { draftSafe: () => ready && keeper.safe };
}

/** Celular e tablet: a interface foi feita para mouse e teclado. */
function warnTouchScreen(): void {
  if (!window.matchMedia('(pointer: coarse) and (hover: none)').matches) return;
  const bar = document.createElement('div');
  bar.id = 'touch-warning';
  bar.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.textContent = 'O Fourier foi feito para computador, com mouse e teclado. No celular ou no tablet, várias funções não vão funcionar.';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = 'Entendi';
  ok.addEventListener('click', () => bar.remove());
  bar.append(text, ok);
  document.body.prepend(bar);
}
