/**
 * Comandos, menus (o nativo do macOS no Tauri; a barra na página no Windows e no navegador) e
 * atalhos de teclado.
 */
import type { App } from './app';
import { inTauri, isMac, shortcut, WHERE } from './platform';
import { dialogWindow } from './ui/dialogs';
import { menuBar, type BarMenu } from './ui/menubar';
import { matchesShortcut } from './ui/shortcuts';
import { correlationCommand, descriptiveCommand, editHistogramCommand, fftCommand, fitCommand, histogramCommand, pearsonCommand } from './ui/analysis';
import { errorBarsCommand } from './ui/errorbars';
import { convolutionCommand, derivativeCommand, integralCommand } from './ui/operations';
import { profileCommand } from './ui/imageimport';
import { applyTemplateCommand, manageTemplatesCommand, newFromTemplateCommand, saveTemplateCommand, templateCommand } from './ui/templates';
import { _t } from './core/i18n';

export interface Command { id: string; text: string; accel?: string; run(app: App): void }

const C = (id: string, text: string, run: (a: App) => void, accel?: string): Command => ({ id, text, run, accel });

export const COMMANDS: Record<string, Command[]> = {
  file: [
    C('new', _t('Novo projeto'), (a) => void a.newProjectCmd(), 'CmdOrCtrl+N'),
    C('new-note', _t('Nova janela de anotações'), (a) => a.newNoteCmd()),
    C('open', _t('Abrir projeto…'), (a) => void a.open(), 'CmdOrCtrl+O'),
    C('open-foreign', _t('Abrir projeto de outro programa (.opj, .opju)…'), (a) => void a.openForeign()),
    C('import', _t('Importar dados (.txt, .csv)…'), (a) => void a.importData(), 'CmdOrCtrl+I'),
    C('import-image', _t('Importar imagem como matriz (PNG, JPG, TIFF, BMP)…'), (a) => void a.importImageCmd()),
    C('save', _t('Salvar'), (a) => void a.save(), 'CmdOrCtrl+S'),
    C('saveas', _t('Salvar como…'), (a) => void a.saveAs(), 'CmdOrCtrl+Shift+S'),
    C('export-png', _t('Exportar gráfico como PNG…'), (a) => void a.exportGraph('png'), 'CmdOrCtrl+E'),
    C('export-svg', _t('Exportar gráfico como SVG…'), (a) => void a.exportGraph('svg')),
    C('export-pdf', _t('Exportar gráfico como PDF…'), (a) => void a.exportGraph('pdf')),
    C('export-sheet-pdf', _t('Exportar planilha como PDF…'), (a) => void a.exportSheetPdf()),
    C('reset-prefs', _t('Restaurar escolhas padrão dos diálogos'), (a) => a.resetDialogPrefs()),
  ],
  edit: [
    C('undo', _t('Desfazer'), (a) => a.undo(), 'CmdOrCtrl+Z'),
    C('redo', _t('Refazer'), (a) => a.redo(), 'CmdOrCtrl+Shift+Z'),
    C('decimal', _t('Separador decimal (ponto ou vírgula)…'), (a) => void a.decimalDialog()),
    C('language', 'Idioma / Language…', (a) => void a.languageDialog()), // nos dois: quem não lê um, acha
  ],
  sheet: [
    C('new-sheet', _t('Nova planilha'), (a) => a.newSheetCmd(), 'CmdOrCtrl+Shift+N'),
    C('dup-sheet', _t('Duplicar planilha (nova janela)'), (a) => { if (a.sheet) a.duplicateItem(a.sheet.id); }),
    C('dup-tab', _t('Duplicar aba (nesta janela)'), (a) => { if (a.sheet) a.duplicateItem(a.sheet.id, 'tab'); }),
    C('del-sheet', _t('Apagar planilha (aba)'), (a) => { if (a.sheet) void a.deleteItem(a.sheet.id); }),
    C('add-col', _t('Adicionar coluna'), (a) => a.addColumn(), 'CmdOrCtrl+Shift+C'),
    C('ins-col', _t('Inserir coluna antes'), (a) => a.insertColumn()),
    C('del-col', _t('Apagar coluna(s)'), (a) => void a.deleteColumns()),
    C('role-x', _t('Definir como X'), (a) => a.setRole('X')),
    C('role-y', _t('Definir como Y'), (a) => a.setRole('Y')),
    C('role-yerr', _t('Definir como erro em Y'), (a) => a.setRole('yErr')),
    C('role-xerr', _t('Definir como erro em X'), (a) => a.setRole('xErr')),
    C('err-calc', _t('Calcular barras de erro…'), (a) => void errorBarsCommand(a)),
    C('role-l', _t('Definir como rótulo'), (a) => a.setRole('L')),
    C('formula', _t('Valores por fórmula…'), (a) => void a.columnFormula(), 'CmdOrCtrl+Shift+F'),
    C('recalc', _t('Recalcular fórmulas'), (a) => a.recalculate()),
    C('col-props', _t('Propriedades da coluna…'), (a) => void a.columnProperties()),
    C('col-format', _t('Casas decimais e algarismos…'), (a) => void a.columnFormat()),
    C('cell-bold', _t('Negrito nas células'), (a) => a.cellBold(), 'CmdOrCtrl+B'),
    C('cell-color', _t('Cor das células…'), (a) => void a.cellColor()),
    C('cell-clear-style', _t('Remover cor e negrito das células'), (a) => a.clearCellStyle()),
    C('sparklines', _t('Minigráficos nas colunas (liga/desliga)'), (a) => a.toggleSparklines()),
  ],
  matrix: [
    C('new-matrix', _t('Nova matriz…'), (a) => void a.newMatrixCmd()),
    C('matrix-dims', _t('Dimensões e coordenadas…'), (a) => void a.matrixDims()),
    C('matrix-view', _t('Ver como imagem / ver os números'), (a) => { const v = a.matrixView; if (v) v.setMode(v.mode === 'image' ? 'numbers' : 'image'); }),
    C('matrix-transpose', _t('Transpor'), (a) => a.matrixReshape('transpose')),
    C('matrix-flip-v', _t('Espelhar de cima para baixo'), (a) => a.matrixReshape('flip-v')),
    C('matrix-flip-h', _t('Espelhar da esquerda para a direita'), (a) => a.matrixReshape('flip-h')),
    C('matrix-to-sheet', _t('Converter matriz em planilha (colunas)'), (a) => a.matrixToSheet(false)),
    C('matrix-to-xyz', _t('Converter matriz em planilha X, Y, Z'), (a) => a.matrixToSheet(true)),
    C('sheet-to-matrix', _t('Converter planilha em matriz'), (a) => a.sheetToMatrix()),
  ],
  plot: [
    C('plot-scatter', _t('Dispersão'), (a) => a.plot('scatter')),
    C('plot-line', _t('Linha'), (a) => a.plot('line')),
    C('plot-ls', _t('Linha + símbolo'), (a) => a.plot('linesymbol')),
    C('plot-map', _t('Mapa de cor…'), (a) => void a.plotMap()),
    C('plot-traj', _t('Trajetória 2D…'), (a) => void a.plotTrajectory()),
    C('plot-traj3', _t('Trajetória 3D…'), (a) => void a.plotTrajectory(true)),
    C('add-to-graph', _t('Adicionar colunas a um gráfico…'), (a) => void a.addToGraph()),
    C('tpl', _t('Modelo de gráfico…'), (a) => void templateCommand(a)),
    C('tpl-new', _t('Novo gráfico a partir de modelo…'), (a) => void newFromTemplateCommand(a)),
    C('tpl-apply', _t('Aplicar modelo…'), (a) => void applyTemplateCommand(a)),
    C('tpl-save', _t('Salvar como modelo…'), (a) => void saveTemplateCommand(a)),
    C('tpl-manage', _t('Modelos de gráfico…'), (a) => void manageTemplatesCommand(a)),
    C('reader', _t('Leitor de dados (liga/desliga)'), (a) => a.toggleDataReader()),
    C('rescale', _t('Reescalar (automático)'), (a) => a.rescale(), 'CmdOrCtrl+R'),
    C('axis-x', _t('Eixo X…'), (a) => void a.axisDialog(0, 'x')),
    C('axis-y', _t('Eixo Y…'), (a) => void a.axisDialog(0, 'y')),
    C('extra-axes', _t('Eixo Y direito e X do topo…'), (a) => void a.extraAxesDialog(0)),
    C('inset', _t('Gráfico inserido…'), (a) => void a.insetDialog(0)),
    C('text', _t('Adicionar texto…'), (a) => void a.textDialog(null)),
    C('shift', _t('Curvas deslocadas…'), (a) => void a.shiftDialog(0)),
    C('bands', _t('Faixas sombreadas…'), (a) => void a.bandsDialog(0)),
    C('legend', _t('Legenda…'), (a) => void a.legendDialog(0)),
    C('page', _t('Página e fontes…'), (a) => void a.graphDialog()),
    C('panels', _t('Painéis e rótulos…'), (a) => void a.panelsDialog()),
    C('copy-image', _t('Copiar gráfico'), (a) => void a.copyGraphImage(), 'CmdOrCtrl+Shift+K'),
  ],
  analysis: [
    C('fit-line', _t('Ajuste linear…'), (a) => void fitCommand(a, 'line'), 'CmdOrCtrl+L'),
    C('fit-poly', _t('Ajuste polinomial…'), (a) => void fitCommand(a, 'poly')),
    C('fit-nl', _t('Ajuste não linear…'), (a) => void fitCommand(a, 'gauss'), 'CmdOrCtrl+Shift+L'),
    C('fit-recalc', _t('Recalcular ajustes e histogramas'), (a) => a.recalculateNow()),
    C('err-bars', _t('Barras de erro…'), (a) => void errorBarsCommand(a)),
    C('deriv', _t('Derivada…'), (a) => void derivativeCommand(a)),
    C('integ', _t('Integral…'), (a) => void integralCommand(a)),
    C('conv', _t('Convolução…'), (a) => void convolutionCommand(a)),
    C('stats', _t('Estatística descritiva'), (a) => descriptiveCommand(a)),
    C('hist', _t('Histograma…'), (a) => void histogramCommand(a)),
    C('hist-edit', _t('Alterar histograma…'), (a) => void editHistogramCommand(a)),
    C('pearson', _t('Correlação de Pearson'), (a) => pearsonCommand(a)),
    C('xcorr', _t('Correlação cruzada…'), (a) => void correlationCommand(a, false)),
    C('acorr', _t('Autocorrelação…'), (a) => void correlationCommand(a, true)),
    C('fft', 'FFT…', (a) => void fftCommand(a)),
    C('profile', _t('Perfil (corte) do mapa de cor…'), (a) => void profileCommand(a)),
    C('mask', _t('Máscara (deixar dados fora das análises)'), (a) => a.maskCommand()),
    C('unmask-all', _t('Desmascarar tudo'), (a) => a.unmaskAll()),
    C('mask-show', _t('Mostrar ou esconder os pontos mascarados do gráfico'), (a) => a.toggleShowMasked()),
  ],
  window: [
    C('win-tile', _t('Lado a lado'), (a) => a.tileWindows()),
    C('win-cascade', _t('Cascata por planilha'), (a) => a.cascadeWindows()),
    C('win-max', _t('Maximizar / restaurar janelas'), (a) => a.toggleMaximize()),
    C('win-rename', _t('Renomear janela…'), (a) => { if (a.current) void a.renameItem(a.current); }),
    C('win-close', _t('Fechar janela'),(a) => a.closeWindow(), 'CmdOrCtrl+W'),
    C('win-close-all', _t('Fechar todas as janelas'), (a) => a.closeAllWindows()),
  ],
};

const ALL = Object.values(COMMANDS).flat();
export const commandById = (id: string) => ALL.find((c) => c.id === id);

/**
 * A ordem dos menus, a mesma no menu nativo do macOS e na barra da página; `-` é um separador.
 */
export const MENUS: { title: string; ids: string[] }[] = [
  { title: _t('Arquivo'), ids: ['new', 'new-note', '-', 'open', 'open-foreign', '-', 'import', 'import-image', '-', 'save', 'saveas', '-', 'export-png', 'export-svg', 'export-pdf', 'export-sheet-pdf', '-', 'reset-prefs'] },
  { title: _t('Editar'), ids: ['undo', 'redo', '-', 'decimal', 'language'] },
  { title: _t('Planilha'), ids: ['new-sheet', 'dup-sheet', 'dup-tab', 'del-sheet', '-', 'add-col', 'ins-col', 'del-col', '-', 'role-x', 'role-y', 'role-yerr', 'role-xerr', 'role-l', 'err-calc', '-', 'formula', 'recalc', 'col-props', 'col-format', '-', 'cell-bold', 'cell-color', 'cell-clear-style', '-', 'sparklines'] },
  { title: _t('Matriz'), ids: ['new-matrix', '-', 'matrix-dims', 'matrix-view', '-', 'matrix-transpose', 'matrix-flip-v', 'matrix-flip-h', '-', 'matrix-to-sheet', 'matrix-to-xyz', 'sheet-to-matrix'] },
  { title: _t('Gráfico'), ids: ['plot-scatter', 'plot-line', 'plot-ls', 'plot-map', 'plot-traj', 'plot-traj3', 'add-to-graph', 'err-bars', '-', 'tpl-new', 'tpl-apply', 'tpl-save', 'tpl-manage', '-', 'reader', 'rescale', 'axis-x', 'axis-y', 'extra-axes', 'inset', 'shift', 'bands', 'text', 'legend', 'page', 'panels', '-', 'copy-image'] },
  { title: _t('Análise'), ids: ['fit-line', 'fit-poly', 'fit-nl', 'fit-recalc', '-', 'deriv', 'integ', 'conv', '-', 'stats', 'hist', 'hist-edit', 'pearson', 'xcorr', 'acorr', '-', 'fft', '-', 'profile', '-', 'mask', 'unmask-all', 'mask-show'] },
  { title: _t('Janela'), ids: ['win-tile', 'win-cascade', 'win-max', '-', 'win-rename', 'win-close', 'win-close-all'] },
];

const aboutCredits = (web: boolean) => [
  web
    ? _t('Análise de dados e gráficos científicos, no navegador.\nOs seus arquivos não saem do computador.')
    : _t('Análise de dados e gráficos científicos, sem internet.'),
  _t('Desenvolvido por Marco Polo Moreno de Souza\ncom o Claude, da Anthropic.'),
  _t('© 2026 Marco Polo Moreno de Souza.\nSoftware livre, sem garantia,\nsob a licença GPL 3 ou posterior.'),
  _t('Código-fonte e licença:\nhttps://github.com/marcopolomoreno/fourier'),
  ...(web ? [] : [_t('Feito com Tauri.')]),
].join('\n\n');

const SYSTEM_ITEMS = {
  Hide: _t('Ocultar Fourier'), HideOthers: _t('Ocultar outros'), ShowAll: _t('Mostrar tudo'),
  Cut: _t('Recortar'), Copy: _t('Copiar'), Paste: _t('Colar'), SelectAll: _t('Selecionar tudo'),
  Minimize: _t('Minimizar'), Fullscreen: _t('Tela cheia'),
} as const;

export async function installMenus(app: App): Promise<void> {
  if (inTauri && isMac) await installNativeMenu(app);
  else installPageMenu(app);
  installKeyboard(app);
  installGraphCopy(app);
}

/**
 * ⌘C (Ctrl+C) com um gráfico na frente copia o gráfico, como nos programas clássicos. Fica de
 * fora quando há um campo em foco ou texto selecionado: aí ⌘C copia o texto, como sempre.
 */
function installGraphCopy(app: App): void {
  const takes = () => {
    if (!app.graphItem) return false;
    const a = document.activeElement;
    if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement || (a as HTMLElement | null)?.isContentEditable) return false;
    const sel = window.getSelection();
    return !sel || sel.isCollapsed;
  };
  // o WebKit só habilita Editar ▸ Copiar sem texto selecionado se o beforecopy for cancelado
  document.addEventListener('beforecopy', (e) => { if (takes()) e.preventDefault(); });
  document.addEventListener('copy', (e) => {
    if (!takes()) return;
    e.preventDefault();
    void app.copyGraphImage();
  });
}

/** No Windows e no navegador, os menus ficam numa barra no alto da página. */
function installPageMenu(app: App): void {
  const entry = (id: string) => {
    if (id === '-') return null;
    const c = commandById(id)!;
    return { label: c.text, shortcut: c.accel && shortcut(c.accel), action: () => runGuarded(app, c) };
  };
  const menus: BarMenu[] = MENUS.map((m) => ({ title: m.title, entries: m.ids.map(entry) }));
  if (inTauri) menus[0].entries.push(null, { label: _t('Sair'), action: () => void app.quit() });
  menus.push({ title: _t('Ajuda'), entries: [{ label: _t('Sobre o Fourier'), action: () => void aboutDialog() }] });
  document.body.prepend(menuBar(menus));
}

async function aboutDialog(): Promise<void> {
  const body = document.createElement('p');
  body.className = 'form-note about';
  body.textContent = `Fourier ${__APP_VERSION__}\n\n${aboutCredits(!inTauri)}`;
  await dialogWindow(_t('Sobre o Fourier'), body, [{ label: 'OK', value: 'ok', primary: true }]);
}

async function installNativeMenu(app: App): Promise<void> {
  const { Menu, MenuItem, PredefinedMenuItem, Submenu } = await import('@tauri-apps/api/menu');
  const item = (c: Command) => MenuItem.new({ id: c.id, text: c.text, accelerator: c.accel, action: () => runGuarded(app, c) });
  const sep = () => PredefinedMenuItem.new({ item: 'Separator' });
  const pre = (it: keyof typeof SYSTEM_ITEMS) => PredefinedMenuItem.new({ item: it, text: SYSTEM_ITEMS[it] });
  /** Itens que o sistema acrescenta ao fim de um menu. */
  const extra: Record<string, (keyof typeof SYSTEM_ITEMS)[]> = { [_t('Editar')]: ['Cut', 'Copy', 'Paste', 'SelectAll'], [_t('Janela')]: ['Minimize', 'Fullscreen'] };
  const submenu = async (m: (typeof MENUS)[number]) => {
    const items = await Promise.all(m.ids.map((id) => (id === '-' ? sep() : item(commandById(id)!))));
    const system = extra[m.title] ? [await sep(), ...(await Promise.all(extra[m.title].map(pre)))] : [];
    return Submenu.new({ text: m.title, items: [...items, ...system] });
  };
  const { getVersion } = await import('@tauri-apps/api/app');
  const about = await PredefinedMenuItem.new({
    text: _t('Sobre o Fourier'),
    item: { About: { name: 'Fourier', version: await getVersion(), shortVersion: '', credits: aboutCredits(false) } },
  });
  const menu = await Menu.new({
    items: [
      await Submenu.new({
        text: 'Fourier',
        items: [about, await sep(), await pre('Hide'), await pre('HideOthers'), await pre('ShowAll'), await sep(),
          await MenuItem.new({ id: 'quit', text: _t('Encerrar Fourier'), accelerator: 'CmdOrCtrl+Q', action: () => void app.quit() })],
      }),
      ...(await Promise.all(MENUS.map(submenu))),
    ],
  });
  await menu.setAsAppMenu();
}

/** Com um campo de texto em foco, desfazer/refazer são do campo. */
function runGuarded(app: App, c: Command): void {
  const a = document.activeElement;
  const typing = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement;
  if (typing && (c.id === 'undo' || c.id === 'redo')) { document.execCommand(c.id); return; }
  c.run(app);
}

/**
 * Atalhos tratados pela página: no navegador e no Windows todos; no Mac com menu nativo, só os
 * que o WebKit não repassa ao menu quando o foco está num campo de texto (desfazer fica nativo).
 */
function installKeyboard(app: App): void {
  if (inTauri && isMac) return; // o menu nativo recebe os atalhos
  const find = (e: KeyboardEvent) => ALL.find((c) => c.accel && matchesShortcut(e, c.accel, WHERE));
  const typing = (e: KeyboardEvent) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  /** Num campo, desfazer é do campo, e Alt+Shift+letra escreve um caractere. */
  const ofTheField = (e: KeyboardEvent, c: Command) => typing(e) && (e.altKey || c.id === 'undo' || c.id === 'redo');
  // na descida, antes de qualquer campo reter a tecla: o navegador não pode recarregar (⌘R) nem
  // salvar a própria página (⌘S) no meio da edição de uma célula
  window.addEventListener('keydown', (e) => {
    const cmd = find(e);
    if (cmd && !ofTheField(e, cmd)) e.preventDefault();
  }, { capture: true });
  window.addEventListener('keydown', (e) => {
    const cmd = find(e);
    if (cmd && !ofTheField(e, cmd)) runGuarded(app, cmd);
  });
}
