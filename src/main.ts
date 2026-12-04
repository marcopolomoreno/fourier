import './styles.css';
import { App } from './app';
import { commandById, installMenus } from './menu';
import { isMac, onCloseRequested, onDropFiles, onOpenFiles, showError, WHERE } from './platform';
import { withShortcut } from './ui/shortcuts';
import { loadTemplates } from './ui/templatestore';

const $ = (id: string) => document.getElementById(id)!;
document.body.classList.toggle('mac', isMac);

const app = new App($('explorer'), $('content'), $('empty-view'), $('status'));

for (const btn of document.querySelectorAll<HTMLButtonElement>('#toolbar [data-cmd]')) {
  const accel = commandById(btn.dataset.cmd!)?.accel;
  if (accel) btn.title = withShortcut(btn.title, accel, WHERE);
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // não rouba o foco da planilha
  btn.addEventListener('click', () => commandById(btn.dataset.cmd!)?.run(app));
}

void installMenus(app);
// lidos logo: o modelo padrão vale já para o primeiro gráfico
void loadTemplates().catch((e: Error) => showError(`Modelos de gráfico: ${e.message}`));
void onCloseRequested(() => app.confirmDiscard(), () => app.dirty);
void onOpenFiles((paths) => void app.openMany(paths));
void onDropFiles((paths) => void app.openMany(paths));

// para depurar no console do navegador
(window as unknown as { fourier: App }).fourier = app;
