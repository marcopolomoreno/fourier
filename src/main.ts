import './styles.css';
import { App } from './app';
import { commandById, installMenus } from './menu';
import { inTauri, isMac, onCloseRequested, onDropFiles, onOpenFiles, showError, WHERE } from './platform';
import { withShortcut } from './ui/shortcuts';
import { loadTemplates } from './ui/templatestore';
import { startWeb } from './web';

const $ = (id: string) => document.getElementById(id)!;
document.body.classList.toggle('mac', isMac);

const app = new App($('explorer'), $('content'), $('empty-view'), $('status'));

for (const btn of document.querySelectorAll<HTMLButtonElement>('#toolbar [data-cmd]')) {
  const accel = commandById(btn.dataset.cmd!)?.accel;
  if (accel) btn.title = withShortcut(btn.title, accel, WHERE);
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // não rouba o foco da planilha
  btn.addEventListener('click', () => commandById(btn.dataset.cmd!)?.run(app));
}

app.attachGraphBar($('graph-bar'));
void installMenus(app);
// lidos logo: o modelo padrão vale já para o primeiro gráfico
void loadTemplates().catch((e: Error) => showError(`Modelos de gráfico: ${e.message}`));
// no navegador, o projeto não salvo fica guardado; só pergunta ao fechar se isso ainda não deu certo
const web = inTauri ? null : startWeb(app);
void onCloseRequested(() => app.confirmDiscard(), () => app.dirty && !web?.draftSafe());
void onOpenFiles((paths) => void app.openMany(paths));
void onDropFiles((paths) => void app.openMany(paths));

// para depurar no console do navegador
(window as unknown as { fourier: App }).fourier = app;
