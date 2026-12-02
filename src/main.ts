import './styles.css';
import { App } from './app';
import { commandById, installMenus } from './menu';
import { isMac, onCloseRequested, onDropFiles, onOpenFiles } from './platform';

const $ = (id: string) => document.getElementById(id)!;
document.body.classList.toggle('mac', isMac);

const app = new App($('explorer'), $('sheet-view'), $('graph-view'), $('report-view'), $('empty-view'), $('status'));

for (const btn of document.querySelectorAll<HTMLButtonElement>('#toolbar [data-cmd]')) {
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // não rouba o foco da planilha
  btn.addEventListener('click', () => commandById(btn.dataset.cmd!)?.run(app));
}

void installMenus(app);
void onCloseRequested(() => app.confirmDiscard(), () => app.dirty);
void onOpenFiles((paths) => void app.openMany(paths));
void onDropFiles((paths) => void app.openMany(paths));

// para depurar no console do navegador
(window as unknown as { fourier: App }).fourier = app;
