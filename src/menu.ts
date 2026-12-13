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

export interface Command { id: string; text: string; accel?: string; run(app: App): void }

const C = (id: string, text: string, run: (a: App) => void, accel?: string): Command => ({ id, text, run, accel });

export const COMMANDS: Record<string, Command[]> = {
  file: [
    C('new', 'Novo projeto', (a) => void a.newProjectCmd(), 'CmdOrCtrl+N'),
    C('new-note', 'Nova janela de anotações', (a) => a.newNoteCmd()),
    C('open', 'Abrir projeto…', (a) => void a.open(), 'CmdOrCtrl+O'),
    C('open-foreign', 'Abrir projeto de outro programa (.opj, .opju)…', (a) => void a.openForeign()),
    C('import', 'Importar dados (.txt, .csv)…', (a) => void a.importData(), 'CmdOrCtrl+I'),
    C('import-image', 'Importar imagem como matriz (PNG, JPG, TIFF, BMP)…', (a) => void a.importImageCmd()),
    C('save', 'Salvar', (a) => void a.save(), 'CmdOrCtrl+S'),
    C('saveas', 'Salvar como…', (a) => void a.saveAs(), 'CmdOrCtrl+Shift+S'),
    C('export-png', 'Exportar gráfico como PNG…', (a) => void a.exportGraph('png'), 'CmdOrCtrl+E'),
    C('export-svg', 'Exportar gráfico como SVG…', (a) => void a.exportGraph('svg')),
    C('export-pdf', 'Exportar gráfico como PDF…', (a) => void a.exportGraph('pdf')),
    C('export-sheet-pdf', 'Exportar planilha como PDF…', (a) => void a.exportSheetPdf()),
    C('reset-prefs', 'Restaurar escolhas padrão dos diálogos', (a) => a.resetDialogPrefs()),
  ],
  edit: [
    C('undo', 'Desfazer', (a) => a.undo(), 'CmdOrCtrl+Z'),
    C('redo', 'Refazer', (a) => a.redo(), 'CmdOrCtrl+Shift+Z'),
    C('decimal', 'Separador decimal (ponto ou vírgula)…', (a) => void a.decimalDialog()),
  ],
  sheet: [
    C('new-sheet', 'Nova planilha', (a) => a.newSheetCmd(), 'CmdOrCtrl+Shift+N'),
    C('dup-sheet', 'Duplicar planilha (nova janela)', (a) => { if (a.sheet) a.duplicateItem(a.sheet.id); }),
    C('dup-tab', 'Duplicar aba (nesta janela)', (a) => { if (a.sheet) a.duplicateItem(a.sheet.id, 'tab'); }),
    C('del-sheet', 'Apagar planilha (aba)', (a) => { if (a.sheet) void a.deleteItem(a.sheet.id); }),
    C('add-col', 'Adicionar coluna', (a) => a.addColumn(), 'CmdOrCtrl+Shift+C'),
    C('ins-col', 'Inserir coluna antes', (a) => a.insertColumn()),
    C('del-col', 'Apagar coluna(s)', (a) => void a.deleteColumns()),
    C('role-x', 'Definir como X', (a) => a.setRole('X')),
    C('role-y', 'Definir como Y', (a) => a.setRole('Y')),
    C('role-yerr', 'Definir como erro em Y', (a) => a.setRole('yErr')),
    C('role-xerr', 'Definir como erro em X', (a) => a.setRole('xErr')),
    C('err-calc', 'Calcular barras de erro…', (a) => void errorBarsCommand(a)),
    C('role-l', 'Definir como rótulo', (a) => a.setRole('L')),
    C('formula', 'Valores por fórmula…', (a) => void a.columnFormula(), 'CmdOrCtrl+Shift+F'),
    C('recalc', 'Recalcular fórmulas', (a) => a.recalculate()),
    C('col-props', 'Propriedades da coluna…', (a) => void a.columnProperties()),
    C('col-format', 'Casas decimais e algarismos…', (a) => void a.columnFormat()),
    C('cell-bold', 'Negrito nas células', (a) => a.cellBold(), 'CmdOrCtrl+B'),
    C('cell-color', 'Cor das células…', (a) => void a.cellColor()),
    C('cell-clear-style', 'Remover cor e negrito das células', (a) => a.clearCellStyle()),
    C('sparklines', 'Minigráficos nas colunas (liga/desliga)', (a) => a.toggleSparklines()),
  ],
  matrix: [
    C('new-matrix', 'Nova matriz…', (a) => void a.newMatrixCmd()),
    C('matrix-dims', 'Dimensões e coordenadas…', (a) => void a.matrixDims()),
    C('matrix-view', 'Ver como imagem / ver os números', (a) => { const v = a.matrixView; if (v) v.setMode(v.mode === 'image' ? 'numbers' : 'image'); }),
    C('matrix-transpose', 'Transpor', (a) => a.matrixReshape('transpose')),
    C('matrix-flip-v', 'Espelhar de cima para baixo', (a) => a.matrixReshape('flip-v')),
    C('matrix-flip-h', 'Espelhar da esquerda para a direita', (a) => a.matrixReshape('flip-h')),
    C('matrix-to-sheet', 'Converter matriz em planilha (colunas)', (a) => a.matrixToSheet(false)),
    C('matrix-to-xyz', 'Converter matriz em planilha X, Y, Z', (a) => a.matrixToSheet(true)),
    C('sheet-to-matrix', 'Converter planilha em matriz', (a) => a.sheetToMatrix()),
  ],
  plot: [
    C('plot-scatter', 'Dispersão', (a) => a.plot('scatter')),
    C('plot-line', 'Linha', (a) => a.plot('line')),
    C('plot-ls', 'Linha + símbolo', (a) => a.plot('linesymbol')),
    C('plot-map', 'Mapa de cor…', (a) => void a.plotMap()),
    C('plot-traj', 'Trajetória 2D…', (a) => void a.plotTrajectory()),
    C('plot-traj3', 'Trajetória 3D…', (a) => void a.plotTrajectory(true)),
    C('add-to-graph', 'Adicionar colunas a um gráfico…', (a) => void a.addToGraph()),
    C('tpl', 'Modelo de gráfico…', (a) => void templateCommand(a)),
    C('tpl-new', 'Novo gráfico a partir de modelo…', (a) => void newFromTemplateCommand(a)),
    C('tpl-apply', 'Aplicar modelo…', (a) => void applyTemplateCommand(a)),
    C('tpl-save', 'Salvar como modelo…', (a) => void saveTemplateCommand(a)),
    C('tpl-manage', 'Modelos de gráfico…', (a) => void manageTemplatesCommand(a)),
    C('reader', 'Leitor de dados (liga/desliga)', (a) => a.toggleDataReader()),
    C('rescale', 'Reescalar (automático)', (a) => a.rescale(), 'CmdOrCtrl+R'),
    C('axis-x', 'Eixo X…', (a) => void a.axisDialog(0, 'x')),
    C('axis-y', 'Eixo Y…', (a) => void a.axisDialog(0, 'y')),
    C('extra-axes', 'Eixo Y direito e X do topo…', (a) => void a.extraAxesDialog(0)),
    C('inset', 'Gráfico inserido…', (a) => void a.insetDialog(0)),
    C('text', 'Adicionar texto…', (a) => void a.textDialog(null)),
    C('shift', 'Curvas deslocadas…', (a) => void a.shiftDialog(0)),
    C('bands', 'Faixas sombreadas…', (a) => void a.bandsDialog(0)),
    C('legend', 'Legenda…', (a) => void a.legendDialog(0)),
    C('page', 'Página e fontes…', (a) => void a.graphDialog()),
    C('panels', 'Painéis e rótulos…', (a) => void a.panelsDialog()),
    C('copy-image', 'Copiar gráfico', (a) => void a.copyGraphImage(), 'CmdOrCtrl+Shift+K'),
  ],
  analysis: [
    C('fit-line', 'Ajuste linear…', (a) => void fitCommand(a, 'line'), 'CmdOrCtrl+L'),
    C('fit-poly', 'Ajuste polinomial…', (a) => void fitCommand(a, 'poly')),
    C('fit-nl', 'Ajuste não linear…', (a) => void fitCommand(a, 'gauss'), 'CmdOrCtrl+Shift+L'),
    C('fit-recalc', 'Recalcular ajustes e histogramas', (a) => a.recalculateNow()),
    C('err-bars', 'Barras de erro…', (a) => void errorBarsCommand(a)),
    C('deriv', 'Derivada…', (a) => void derivativeCommand(a)),
    C('integ', 'Integral…', (a) => void integralCommand(a)),
    C('conv', 'Convolução…', (a) => void convolutionCommand(a)),
    C('stats', 'Estatística descritiva', (a) => descriptiveCommand(a)),
    C('hist', 'Histograma…', (a) => void histogramCommand(a)),
    C('hist-edit', 'Alterar histograma…', (a) => void editHistogramCommand(a)),
    C('pearson', 'Correlação de Pearson', (a) => pearsonCommand(a)),
    C('xcorr', 'Correlação cruzada…', (a) => void correlationCommand(a, false)),
    C('acorr', 'Autocorrelação…', (a) => void correlationCommand(a, true)),
    C('fft', 'FFT…', (a) => void fftCommand(a)),
    C('profile', 'Perfil (corte) do mapa de cor…', (a) => void profileCommand(a)),
    C('mask', 'Máscara (deixar dados fora das análises)', (a) => a.maskCommand()),
    C('unmask-all', 'Desmascarar tudo', (a) => a.unmaskAll()),
    C('mask-show', 'Mostrar ou esconder os pontos mascarados do gráfico', (a) => a.toggleShowMasked()),
  ],
  window: [
    C('win-tile', 'Lado a lado', (a) => a.tileWindows()),
    C('win-cascade', 'Cascata por planilha', (a) => a.cascadeWindows()),
    C('win-max', 'Maximizar / restaurar janelas', (a) => a.toggleMaximize()),
    C('win-rename', 'Renomear janela…', (a) => { if (a.current) void a.renameItem(a.current); }),
    C('win-close', 'Fechar janela',(a) => a.closeWindow(), 'CmdOrCtrl+W'),
    C('win-close-all', 'Fechar todas as janelas', (a) => a.closeAllWindows()),
  ],
};

const ALL = Object.values(COMMANDS).flat();
export const commandById = (id: string) => ALL.find((c) => c.id === id);

/**
 * A ordem dos menus, a mesma no menu nativo do macOS e na barra da página; `-` é um separador.
 */
export const MENUS: { title: string; ids: string[] }[] = [
  { title: 'Arquivo', ids: ['new', 'new-note', '-', 'open', 'open-foreign', '-', 'import', 'import-image', '-', 'save', 'saveas', '-', 'export-png', 'export-svg', 'export-pdf', 'export-sheet-pdf', '-', 'reset-prefs'] },
  { title: 'Editar', ids: ['undo', 'redo', '-', 'decimal'] },
  { title: 'Planilha', ids: ['new-sheet', 'dup-sheet', 'dup-tab', 'del-sheet', '-', 'add-col', 'ins-col', 'del-col', '-', 'role-x', 'role-y', 'role-yerr', 'role-xerr', 'role-l', 'err-calc', '-', 'formula', 'recalc', 'col-props', 'col-format', '-', 'cell-bold', 'cell-color', 'cell-clear-style', '-', 'sparklines'] },
  { title: 'Matriz', ids: ['new-matrix', '-', 'matrix-dims', 'matrix-view', '-', 'matrix-transpose', 'matrix-flip-v', 'matrix-flip-h', '-', 'matrix-to-sheet', 'matrix-to-xyz', 'sheet-to-matrix'] },
  { title: 'Gráfico', ids: ['plot-scatter', 'plot-line', 'plot-ls', 'plot-map', 'plot-traj', 'plot-traj3', 'add-to-graph', 'err-bars', '-', 'tpl-new', 'tpl-apply', 'tpl-save', 'tpl-manage', '-', 'reader', 'rescale', 'axis-x', 'axis-y', 'extra-axes', 'inset', 'shift', 'bands', 'text', 'legend', 'page', 'panels', '-', 'copy-image'] },
  { title: 'Análise', ids: ['fit-line', 'fit-poly', 'fit-nl', 'fit-recalc', '-', 'deriv', 'integ', 'conv', '-', 'stats', 'hist', 'hist-edit', 'pearson', 'xcorr', 'acorr', '-', 'fft', '-', 'profile', '-', 'mask', 'unmask-all', 'mask-show'] },
  { title: 'Janela', ids: ['win-tile', 'win-cascade', 'win-max', '-', 'win-rename', 'win-close', 'win-close-all'] },
];

const aboutCredits = (web: boolean) => [
  web
    ? 'Análise de dados e gráficos científicos, no navegador.\nOs seus arquivos não saem do computador.'
    : 'Análise de dados e gráficos científicos, sem internet.',
  'Desenvolvido por Marco Polo Moreno de Souza\ncom o Claude, da Anthropic.',
  '© 2026 Marco Polo Moreno de Souza.\nSoftware livre, sem garantia,\nsob a licença GPL 3 ou posterior.',
  'Código-fonte e licença:\nhttps://github.com/marcopolomoreno/fourier',
  ...(web ? [] : ['Feito com Tauri.']),
].join('\n\n');

const SYSTEM_ITEMS = {
  Hide: 'Ocultar Fourier', HideOthers: 'Ocultar outros', ShowAll: 'Mostrar tudo',
  Cut: 'Recortar', Copy: 'Copiar', Paste: 'Colar', SelectAll: 'Selecionar tudo',
  Minimize: 'Minimizar', Fullscreen: 'Tela cheia',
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
  if (inTauri) menus[0].entries.push(null, { label: 'Sair', action: () => void app.quit() });
  menus.push({ title: 'Ajuda', entries: [{ label: 'Sobre o Fourier', action: () => void aboutDialog() }] });
  document.body.prepend(menuBar(menus));
}

async function aboutDialog(): Promise<void> {
  const body = document.createElement('p');
  body.className = 'form-note about';
  body.textContent = `Fourier ${__APP_VERSION__}\n\n${aboutCredits(!inTauri)}`;
  await dialogWindow('Sobre o Fourier', body, [{ label: 'OK', value: 'ok', primary: true }]);
}

async function installNativeMenu(app: App): Promise<void> {
  const { Menu, MenuItem, PredefinedMenuItem, Submenu } = await import('@tauri-apps/api/menu');
  const item = (c: Command) => MenuItem.new({ id: c.id, text: c.text, accelerator: c.accel, action: () => runGuarded(app, c) });
  const sep = () => PredefinedMenuItem.new({ item: 'Separator' });
  const pre = (it: keyof typeof SYSTEM_ITEMS) => PredefinedMenuItem.new({ item: it, text: SYSTEM_ITEMS[it] });
  /** Itens que o sistema acrescenta ao fim de um menu. */
  const extra: Record<string, (keyof typeof SYSTEM_ITEMS)[]> = { Editar: ['Cut', 'Copy', 'Paste', 'SelectAll'], Janela: ['Minimize', 'Fullscreen'] };
  const submenu = async (m: (typeof MENUS)[number]) => {
    const items = await Promise.all(m.ids.map((id) => (id === '-' ? sep() : item(commandById(id)!))));
    const system = extra[m.title] ? [await sep(), ...(await Promise.all(extra[m.title].map(pre)))] : [];
    return Submenu.new({ text: m.title, items: [...items, ...system] });
  };
  const { getVersion } = await import('@tauri-apps/api/app');
  const about = await PredefinedMenuItem.new({
    text: 'Sobre o Fourier',
    item: { About: { name: 'Fourier', version: await getVersion(), shortVersion: '', credits: aboutCredits(false) } },
  });
  const menu = await Menu.new({
    items: [
      await Submenu.new({
        text: 'Fourier',
        items: [about, await sep(), await pre('Hide'), await pre('HideOthers'), await pre('ShowAll'), await sep(),
          await MenuItem.new({ id: 'quit', text: 'Encerrar Fourier', accelerator: 'CmdOrCtrl+Q', action: () => void app.quit() })],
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
