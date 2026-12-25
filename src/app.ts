/**
 * O app: projeto aberto, explorador (planilhas, matrizes, gráficos, relatórios), vista do item escolhido,
 * arquivos, desfazer/refazer e os comandos de planilha e gráfico.
 */
import { buildGrid, MAX_LEVELS, PALETTE_LABEL, type PaletteName } from './core/colormap';
import { compile } from './core/expr';
import { parseProject, serialize } from './core/fpj';
import { opjKind, opjToProject } from './core/opj';
import { readForeign } from './core/opju';
import { decodeText, importText, splitUnits } from './core/importer';
import { DIGIT_RANGE, type NumberFormat } from './core/numformat';
import {
  coordsProblem, flipMatrix, matrixColumns as columnsOfMatrix, matrixTab, matrixTitle, matrixFromColumns, matrixToGrid, matrixToXYZ, resizeMatrix, transposeMatrix, MAX_MATRIX_CELLS,
  type MatrixItem, type MatrixSheet,
} from './core/matrix';
import {
  bookOf, bookTitle, clearCellStyles, columnTitle, errFor, evaluateFormula, explorerRows, findItem, FOLDER_PREFIX, newColumn, newMatrix, newNote, newProject, newSheet, refreshFormulas, ROLE_LABEL, selectedY, sheetsInBook, showsSparklines, sameUnits, styleCells, trajectoryColumns, trajectoryColumns3, uid, uniqueName, xFor,
  type Column, type GraphItem, type Item, type Project, type ReportItem, type Role, type Sheet, type WindowState,
} from './core/project';
import { fitState, linkedFits, recalculateFits, type FitState } from './core/fit/link';
import { histogramState, linkedHistograms, recalculateHistograms } from './core/histogram';
import { fitButton, setFitButton } from './ui/fitbutton';
import { maskCells, maskedCount, maskWouldChange, rowMask } from './core/mask';
import { CanvasPainter } from './plot/canvas';
import {
  addPanel, allLayers, recolorSeries, resizeFonts, MIN_FONT, MAX_FONT, BAND_LABEL, defaultSeries, KIND_LABEL, LINE_LABEL, lighten, newAxis, newBand, DEFAULT_VIEW, newColorMap, setLayer3d, newGraph, newInset, newTextNote, isInset, PALETTE, panelSpec, pruneBands, setLayerMap, SYMBOL_LABEL, usesX2, usesY2, xOwner,
  textFont, type Axis, type Band, type BandKind, type ColorMap, type Graph, type Layer, type PanelLabelPos, type PanelLabelStyle, type Series, type SeriesKind, type TextNote, type TimeColor, type Trajectory,
} from './plot/model';
import { FRONT_VIEW, normalizeView, SIDE_VIEW, TOP_VIEW } from './plot/projection';
import { renderGraph, type MapData, type Resolver } from './plot/render';
import { PdfPainter } from './plot/pdf';
import { EmfPainter } from './plot/emf';
import { DEFAULT_SHEET_PDF, sheetToPdf } from './plot/sheetpdf';
import { SvgPainter } from './plot/svg';
import { applyDefaults, defaultTemplate } from './plot/template';
import {
  APP_NAME, askYesNo, baseName, canSaveTo, closeWindow, copiesVector, copyImage, inTauri, isMac, pickExport, pickImage, pickImport, pickOpenForeign, pickOpenProject, shortcut,
  pickSaveProject, readBytes, setTitle, showError, writeBytes, writeText,
} from './platform';
import { closeDialog, contextMenu, editDialog, formDialog, setDialogGuard, syncDialog, unsavedDialog, type EditSpec, type Field, type MenuItem, type Values } from './ui/dialogs';
import { currentHistogram, editHistogramCommand, histNotes } from './ui/analysis';
import { importImage, profileCommand } from './ui/imageimport';
import { convolutionCommand, derivativeCommand, integralCommand } from './ui/operations';
import { errorBarsCommand } from './ui/errorbars';
import { selectionStyle, setSelectionColor, setSelectionSize, stepSelectionSize, toggleSelectionBold, type Selection, type SelectionStyle } from './plot/selection';
import { errorsOf, relinkErrors } from './core/errorbars';
import { imageKind } from './core/image';
import { familyOptions, fontFields, fontFrom, fontProblem } from './ui/fontfields';
import { chooseDecimal, chooseLang, chosenDecimal, chosenLang, resetPrefs, type Decimal } from './ui/prefs';
import { Grid, formatValue, type GridView } from './ui/grid';
import { MatrixView } from './ui/matrixview';
import { NoteView } from './ui/noteview';
import { GraphBar } from './ui/graphbar';
import { GraphView, type GraphHit } from './ui/graphview';
import { renderReport } from './ui/report';
import { applyTemplateCommand, importTemplates, manageTemplatesCommand, newFromTemplateCommand, saveTemplateCommand } from './ui/templates';
import { templateLibrary } from './ui/templatestore';
import { Workspace } from './ui/workspace';
import { currentLang, detectLang, _t } from './core/i18n';

const UNDO_LIMIT = 40;
/** Guarda, só durante a recarga, o projeto a reabrir. */
export const REOPEN_KEY = 'fourier.reabrir';
const AXIS_NAME = { x: 'X', y: 'Y', z: 'Z', x2: _t('X do topo'), y2: _t('Y da direita') } as const;
/** Escolhas do diálogo de trajetória; `z` e `shadows` valem na vista 3D. */
interface TrajectoryChoice { x: string; y: string; z?: string; equal: boolean; shadows: boolean; width: number; trajectory: Trajectory }

/** Conteúdo de uma janela: a vista do item. */
type View =
  | { kind: 'sheet'; grid: Grid; tabs: HTMLElement }
  | { kind: 'graph'; view: GraphView }
  | { kind: 'report'; el: HTMLElement }
  | { kind: 'matrix'; view: MatrixView }
  | { kind: 'note'; view: NoteView };

/** Os ajustes e histogramas ligados a dados que um item mostra. */
type Links = { fits: ReturnType<typeof linkedFits>; histograms: Sheet[] };

export class App {
  project: Project = newProject();
  path: string | null = null;
  /** Arquivo de outro programa de onde veio o projeto (ainda não salvo como .fpj). */
  private importedFrom: string | null = null;
  /** Nome do rascunho recuperado no navegador, ainda sem arquivo. */
  private draftName: string | null = null;
  dirty = false;
  /** Avisado quando o projeto muda, é salvo ou trocado (o rascunho do navegador escuta). */
  onState: (() => void) | null = null;
  /** Item da janela ativa (a da frente). */
  current: string | null = null;
  private undoStack: { project: Project; current: string | null }[] = [];
  private redoStack: { project: Project; current: string | null }[] = [];
  readonly workspace: Workspace;
  private views = new Map<string, View>();
  /** Planilha sem janela, para os comandos não quebrarem quando a ativa não é planilha. */
  private idleGrid: Grid | null = null;

  constructor(
    private explorer: HTMLElement,
    workspaceEl: HTMLElement,
    private emptyEl: HTMLElement,
    private statusEl: HTMLElement,
  ) {
    this.workspace = new Workspace(workspaceEl, {
      activate: (id) => this.activate(id),
      close: (id) => this.closeWindow(id),
      titleMenu: (id, x, y) => {
        contextMenu(x, y, [
          { label: _t('Renomear…'), action: () => void this.renameItem(id) },
          { label: _t('Maximizar / restaurar'), action: () => this.toggleMaximize() },
          { separator: true, label: '' },
          { label: _t('Fechar janela'), action: () => this.closeWindow(id) },
        ]);
      },
    });
    explorer.addEventListener('keydown', (e) => {
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.current) { e.preventDefault(); void this.deleteItem(this.current); }
      if (e.key === 'Enter' && this.current) { e.preventDefault(); this.select(this.current); }
    });
    setDialogGuard(() => this.keepsEverything());
    this.newProject(true);
  }

  // ============================================================ estado

  get item(): Item | undefined { return this.current ? this.project.items.find((i) => i.id === this.current) : undefined; }
  get sheet(): Sheet | undefined { const i = this.item; return i?.kind === 'sheet' ? i : undefined; }
  get graphItem(): GraphItem | undefined { const i = this.item; return i?.kind === 'graph' ? i : undefined; }
  get matrix(): MatrixItem | undefined { const i = this.item; return i?.kind === 'matrix' ? i : undefined; }
  /** Vista da matriz da janela ativa (a aba mostrada e a seleção estão nela). */
  get matrixView(): MatrixView | undefined { const v = this.current ? this.views.get(this.current) : undefined; return v?.kind === 'matrix' ? v.view : undefined; }
  /** Aba mostrada da matriz ativa. */
  get matrixSheet(): MatrixSheet | undefined { return this.matrixView?.sheet ?? this.matrix?.sheets[0]; }

  /** Planilha da janela ativa (ou uma vazia, sem janela, se a ativa não for planilha). */
  get grid(): Grid {
    const v = this.current ? this.views.get(this.current) : undefined;
    if (v?.kind === 'sheet') return v.grid;
    return (this.idleGrid ??= new Grid(document.createElement('div'), this.gridHost()));
  }

  status(msg: string): void { this.statusEl.textContent = msg; }

  beginChange(): void {
    this.undoStack.push({ project: structuredClone(this.project), current: this.current });
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  changed(): void {
    for (const it of this.project.items) if (it.kind === 'sheet') refreshFormulas(it);
    const errors = this.recalculateLinked();
    this.dirty = true;
    this.refresh();
    if (errors.length) this.status(_t('Não recalculado — {0}', errors[0]));
  }

  /** Refaz o que está ligado aos dados e tem recálculo automático; devolve o que falhou. */
  private recalculateLinked(): string[] {
    // os ajustes vêm antes e depois: um histograma pode ser de resíduos, e ter a própria gaussiana
    const before = recalculateFits(this.project);
    const histograms = recalculateHistograms(this.project, histNotes);
    if (histograms.done) for (const it of this.project.items) if (it.kind === 'sheet') refreshFormulas(it);
    const after = recalculateFits(this.project);
    return [...histograms.errors, ...before.errors, ...after.errors];
  }

  undo(): void {
    const s = this.undoStack.pop();
    if (!s) return this.status(_t('Nada para desfazer'));
    this.redoStack.push({ project: this.project, current: this.current });
    this.project = s.project;
    this.current = s.current && findItem(this.project, s.current) ? s.current : null;
    this.dirty = true;
    this.refresh();
  }

  redo(): void {
    const s = this.redoStack.pop();
    if (!s) return this.status(_t('Nada para refazer'));
    this.undoStack.push({ project: this.project, current: this.current });
    this.project = s.project;
    this.current = s.current && findItem(this.project, s.current) ? s.current : null;
    this.dirty = true;
    this.refresh();
  }

  /**
   * Põe as janelas de acordo com o projeto e redesenha todas: fecha as de itens que sumiram, abre
   * (ou traz à frente) a do item atual e atualiza títulos, explorador e título da janela do app.
   */
  refresh(): void {
    const ws = this.workspace;
    for (const id of ws.ids()) if (!findItem(this.project, id)) this.dropWindow(id);
    if (this.current && !findItem(this.project, this.current)) this.current = null;
    if (this.current) {
      if (!ws.has(this.current)) {
        // planilha de uma pasta já aberta: troca a aba daquela janela em vez de abrir outra
        const cur = findItem(this.project, this.current);
        const open = cur?.kind === 'sheet' ? sheetsInBook(this.project, cur).find((o) => ws.has(o.id)) : undefined;
        if (open) this.swapWindow(open.id, this.current);
        else this.openWindow(this.current);
      }
      if (ws.top() !== this.current) ws.raise(this.current);
    } else this.current = ws.top();
    for (const id of ws.ids()) {
      const it = findItem(this.project, id)!;
      const v = this.views.get(id)!;
      ws.setTitle(id, it.name);
      if (v.kind === 'sheet' && it.kind === 'sheet') { v.grid.setSheet(it); this.renderTabs(id, v.tabs); }
      else if (v.kind === 'graph' && it.kind === 'graph') {
        v.view.show(it.graph, this.resolver());
        const links = this.linksOf(it);
        v.view.setFitState(this.linkState(links), links.histograms.length ? _t('Histograma') : _t('Ajuste'));
      }
      else if (v.kind === 'report' && it.kind === 'report') { renderReport(v.el, it); const icon = this.fitIcon(it.id); if (icon) v.el.firstElementChild?.prepend(icon); }
      else if (v.kind === 'matrix' && it.kind === 'matrix') v.view.setMatrix(it);
      else if (v.kind === 'note' && it.kind === 'note') v.view.setText(it.text);
    }
    this.updateChrome();
    syncDialog();
  }

  /** Explorador, aviso de área vazia, barra de ferramentas e título (sem redesenhar as vistas). */
  private updateChrome(): void {
    this.renderExplorer();
    const it = this.item;
    const none = this.workspace.ids().length === 0;
    this.emptyEl.hidden = !none;
    if (none) {
      this.emptyEl.innerHTML = this.project.items.length
        ? _t('<p>Nenhuma janela aberta.</p><p>Clique num item do projeto, à esquerda, para abri-lo.</p>')
        : _t('<p>Projeto vazio.</p><p>Importe um arquivo de dados ({0}) ou crie uma planilha.</p>', shortcut('CmdOrCtrl+I'));
    }
    document.body.dataset.view = it?.kind ?? 'none';
    document.querySelector('#toolbar [data-cmd="mask"]')?.classList.toggle('on', this.masking && it?.kind === 'graph');
    this.graphBar?.sync();
    const name = this.path ? baseName(this.path) : this.importedFrom ? _t('{0} (importado)', baseName(this.importedFrom)) : this.draftName ? _t('{0} (rascunho)', this.draftName) : _t('Sem título');
    void setTitle(`${name}${this.dirty ? _t(' — editado') : ''} — ${APP_NAME}`);
    this.onState?.();
  }

  /** Abre (ou traz à frente) a janela do item e a ativa. */
  select(id: string | null): void {
    this.current = id;
    this.refresh();
    if (id) this.workspace.reveal(id);
    if (this.item?.kind === 'sheet') this.grid.focus();
    else if (this.item?.kind === 'note') this.noteView?.focus();
    else this.matrixView?.focus();
  }

  /** Clique numa janela: só muda a ativa, sem redesenhar o conteúdo. */
  activate(id: string): void {
    if (!findItem(this.project, id)) return;
    this.current = id;
    this.workspace.raise(id);
    this.updateChrome();
  }

  /** Dá a um gráfico recém-criado a aparência do modelo padrão, se houver um, e o separador escolhido. */
  styleNewGraph(g: Graph): void {
    const t = defaultTemplate(templateLibrary());
    if (t) applyDefaults(g, t);
    this.useChosenDecimal(g);
  }

  /** Num gráfico novo, o separador escolhido vale mais que o do modelo. */
  useChosenDecimal(g: Graph): void {
    const sep = chosenDecimal();
    if (sep) g.decimalComma = sep === ',';
  }

  add(item: Item, select = true): void {
    this.project.items.push(item);
    if (select) this.current = item.id;
  }

  // ============================================================ janelas

  private gridHost() {
    return {
      project: () => this.project,
      beginChange: () => this.beginChange(),
      changed: () => this.changed(),
      columnMenu: (x: number, y: number) => this.columnMenu(x, y),
      cellMenu: (x: number, y: number) => this.cellMenu(x, y),
      plotColumns: () => this.plot('line'),
      error: (m: string) => void showError(m),
      status: (m: string) => this.status(m),
      selection: () => this.graphBar?.sync(),
    };
  }

  /** Rolagem e seleção das planilhas fora da tela (trocar de aba não perde o lugar; não vai no arquivo). */
  private sheetViews = new Map<string, GridView>();

  private sheetGrid(id: string, el: HTMLElement): Grid {
    const grid = new Grid(el, this.gridHost());
    const view = this.sheetViews.get(id);
    if (view) grid.restoreView(view);
    return grid;
  }

  private openWindow(id: string, at?: WindowState): void {
    const it = findItem(this.project, id);
    if (!it || this.workspace.has(id)) return;
    const size = it.kind === 'graph'
      ? { w: Math.round(it.graph.width * 1.1 + 40), h: Math.round(it.graph.height * 1.1 + 40) }
      : it.kind === 'sheet' ? { w: 600, h: 420 }
      : it.kind === 'matrix' ? { w: 640, h: 460 }
      : it.kind === 'note' ? { w: 420, h: 320 }
      : this.reportSize(it, it.sideBySide ? 700 : 640);
    const body = this.workspace.open(id, it.kind, it.name, size, at);
    if (it.kind === 'sheet') {
      // planilha + faixa de abas embaixo (uma aba por planilha do projeto, como numa pasta de trabalho)
      body.classList.add('sheet-win');
      const gridEl = document.createElement('div');
      const tabs = document.createElement('div');
      tabs.className = 'sheet-tabs';
      body.append(gridEl, tabs);
      this.views.set(id, { kind: 'sheet', grid: this.sheetGrid(id, gridEl), tabs });
    }
    else if (it.kind === 'graph') {
      this.views.set(id, {
        kind: 'graph',
        view: new GraphView(body, {
          zoom: (li, xr, yr, y2, x2) => this.zoom(li, xr, yr, y2, x2),
          moveLegend: (li, fx, fy) => this.moveLegend(li, fx, fy),
          resizeLegend: (li, fx, fy, size) => this.resizeLegend(li, fx, fy, size),
          moveInset: (li, box) => this.moveInset(li, box),
          moveText: (id, fx, fy) => this.moveText(id, fx, fy),
          rotate: (li, az, el) => this.rotateView(li, az, el),
          edit: (hit) => this.editHit(hit),
          maskRect: (li, hits, unmask) => this.maskRect(li, hits, unmask),
          maskPoint: (li, near) => this.maskPoint(li, near),
          fitMenu: (x, y) => this.fitMenu(this.linksOf(findItem(this.project, id)), x, y),
          select: (sel) => this.selectInGraph(id, sel),
          menu: (x, y, hit, at) => this.graphMenu(x, y, hit, at),
          status: (m) => this.status(m),
        }),
      });
      const v = this.views.get(id);
      if (v?.kind === 'graph') { v.view.setReader(this.dataReader); v.view.setMasking(this.masking); v.view.setSelection(this.selections.get(id) ?? null); }
    } else if (it.kind === 'matrix') {
      this.views.set(id, {
        kind: 'matrix',
        view: new MatrixView(body, {
          change: (fn) => { this.beginChange(); fn(); this.changed(); },
          menu: (x, y) => this.matrixMenu(x, y),
          newId: () => uid(this.project, 'n'),
          status: (m) => this.status(m),
          error: (m) => void showError(m),
        }),
      });
    } else if (it.kind === 'note') {
      const view = new NoteView(body, { type: (text) => this.typeNote(id, text), leave: () => { this.noteStep = undefined; } });
      view.setText(it.text);
      this.views.set(id, { kind: 'note', view });
    } else {
      body.classList.add('report-view');
      this.views.set(id, { kind: 'report', el: body });
    }
  }

  /** Tamanho da janela de um relatório sem barra de rolagem: a largura padrão (ou a da tabela mais larga) e a altura do conteúdo. */
  private reportSize(r: ReportItem, w0: number): { w: number; h: number } {
    const probe = document.createElement('div');
    probe.className = 'report-view';
    probe.style.cssText = `position:fixed;left:0;top:0;visibility:hidden;overflow:visible;width:${w0}px`;
    renderReport(probe, r);
    document.body.append(probe);
    const page = probe.firstElementChild as HTMLElement;
    const w = Math.max(w0, Math.ceil(page.getBoundingClientRect().width) + 36); // + o recuo cinza dos dois lados
    probe.style.width = `${w}px`;
    const h = Math.ceil(probe.getBoundingClientRect().height) + 2; // + a borda da janela
    probe.remove();
    return { w: w + 2, h: Math.max(160, h) };
  }

  /** Faixa de abas da janela de uma planilha: todas as planilhas do projeto; a da janela fica em destaque. */
  private renderTabs(winId: string, bar: HTMLElement): void {
    const frag = document.createDocumentFragment();
    const shown = findItem(this.project, winId);
    const tabs = shown?.kind === 'sheet' ? sheetsInBook(this.project, shown) : [];
    for (const it of tabs) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `sheet-tab${it.id === winId ? ' on' : ''}`;
      tab.textContent = it.name;
      if (tabs.length > 1) {
        const x = document.createElement('span');
        x.className = 'tab-x';
        x.textContent = '×';
        x.title = _t('Apagar esta aba');
        x.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); if (e.button === 0) void this.deleteItem(it.id); });
        tab.append(x);
      }
      tab.title = it.id === winId ? _t('Duplo clique para renomear') : _t('Mostrar nesta janela');
      tab.tabIndex = -1;
      tab.dataset.id = it.id;
      // mousedown (não click): o clique não tira o foco da planilha antes da troca
      tab.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (e.button === 0 && !e.ctrlKey && it.id !== winId) this.showSheetIn(winId, it.id);
      });
      tab.addEventListener('dblclick', () => this.renameTab(winId, it.id, bar));
      tab.addEventListener('contextmenu', (e) => { e.preventDefault(); this.itemMenu(it.id, e.clientX, e.clientY, true); });
      frag.append(tab);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'sheet-tab add';
    add.textContent = '+';
    add.title = _t('Nova aba nesta janela');
    add.tabIndex = -1;
    add.addEventListener('mousedown', (e) => { e.preventDefault(); if (e.button === 0) this.newSheetCmd(winId); });
    frag.append(add);
    bar.replaceChildren(frag);
    const on = bar.querySelector<HTMLElement>('.on');
    if (on) { // deixa a aba da janela à vista, sem rolar mais nada
      const l = on.offsetLeft, r = l + on.offsetWidth;
      if (l < bar.scrollLeft) bar.scrollLeft = Math.max(0, l - 8);
      else if (r > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = r - bar.clientWidth + 8;
    }
  }

  /** Aba clicada: a janela passa a mostrar outra planilha da pasta, no mesmo lugar e do mesmo tamanho. */
  private showSheetIn(winId: string, sheetId: string): void {
    this.swapWindow(winId, sheetId);
    this.select(sheetId);
  }

  /** Troca a planilha mostrada na janela `winId` por `sheetId`, mantendo posição e tamanho. */
  private swapWindow(winId: string, sheetId: string): void {
    const at = this.workspace.layout().windows.find((w) => w.id === winId);
    this.dropWindow(winId);
    this.openWindow(sheetId, at);
  }

  /** Tira a janela e solta a vista dela (o item continua no projeto). */
  private dropWindow(id: string): void {
    const v = this.views.get(id);
    if (v?.kind === 'sheet') {
      // a rolagem só se lê com a janela ainda na tela
      this.sheetViews.set(id, v.grid.viewState());
      v.grid.dispose();
    }
    else if (v?.kind === 'graph' || v?.kind === 'matrix') v.view.dispose();
    this.views.delete(id);
    this.workspace.close(id);
  }

  /** Fecha a janela (o item fica no explorador; um clique nele reabre). */
  closeWindow(id: string | null = this.current): void {
    if (!id || !this.workspace.has(id)) return;
    closeDialog(id);
    this.dropWindow(id);
    if (this.current === id) this.current = this.workspace.top();
    this.updateChrome();
    if (this.item?.kind === 'sheet') this.grid.focus();
  }

  /** Fecha todas; `forget` (ao trocar de projeto) esquece também posições e maximização. */
  closeAllWindows(forget = false): void {
    closeDialog();
    for (const id of this.workspace.ids()) this.dropWindow(id);
    if (forget) { this.workspace.closeAll(true); this.sheetViews.clear(); }
    this.current = null;
    this.updateChrome();
  }

  /** Ordem do explorador, para lado a lado e cascata ficarem previsíveis. */
  private windowsInProjectOrder(): string[] {
    const open = new Set(this.workspace.ids());
    return this.project.items.map((i) => i.id).filter((id) => open.has(id));
  }

  tileWindows(): void { this.workspace.tile(this.windowsInProjectOrder()); }
  /** Janelas abertas agrupadas como no explorador: cada planilha raiz com o que veio dela. */
  private windowGroups(): string[][] {
    const groups: string[][] = [];
    for (const r of explorerRows(this.project)) {
      if (r.depth === 0) groups.push([]);
      if (r.item && this.workspace.has(r.id)) groups[groups.length - 1].push(r.id);
    }
    return groups.filter((g) => g.length);
  }

  cascadeWindows(): void { this.workspace.cascade(this.windowGroups()); }
  toggleMaximize(): void { this.workspace.toggleMax(); }

  /** Reabre as janelas salvas no projeto; sem elas, abre o primeiro item. */
  private restoreLayout(): void {
    this.closeAllWindows(true);
    const l = this.project.layout;
    delete this.project.layout;
    const wins = l?.windows.filter((w) => findItem(this.project, w.id)) ?? [];
    if (wins.length) {
      for (const w of wins) this.openWindow(w.id, w);
      this.workspace.toggleMax(!!l?.maximized);
      this.current = wins[wins.length - 1].id;
    } else this.current = this.project.items[0]?.id ?? null;
    this.refresh();
  }

  // ============================================================ barra do gráfico

  /** Curva escolhida na barra, por gráfico (só da tela; não vai para o arquivo). */
  private pickedCurve = new Map<string, string>();
  /** Passo de desfazer da escolha de cor em andamento no seletor do sistema. */
  private colorStep: object | undefined;
  private graphBar: GraphBar | null = null;

  /** Liga os controles de cor e fonte da barra de ferramentas ao gráfico ativo. */
  attachGraphBar(root: HTMLElement): void {
    this.graphBar = new GraphBar(root, {
      graph: () => this.graphItem?.graph ?? null,
      curve: () => this.currentCurve()?.id ?? null,
      pick: (id) => this.pickCurve(id),
      color: (color, merge) => (this.currentSelection() ? this.editSelection((g, sel) => setSelectionColor(g, sel, color), merge) : this.setCurveColor(color, merge)),
      fontSize: (size) => this.setFontSize(size),
      selection: () => {
        const c = this.currentSelection();
        return c && { ...c.style, key: JSON.stringify(c.sel), seriesId: c.sel.kind === 'series' ? c.sel.seriesId : null };
      },
      selectionSize: (size) => this.editSelection((g, sel) => setSelectionSize(g, sel, size)),
      selectionStep: (by) => this.editSelection((g, sel) => stepSelectionSize(g, sel, by)),
      selectionBold: () => this.editSelection(toggleSelectionBold),
      status: (m) => this.status(m),
      sheet: () => !!this.sheet,
      cells: () => this.cellsState(),
      cellColor: (color, merge) => this.setCellColor(color, merge),
      toggleBold: () => this.cellBold(),
    });
    this.graphBar.sync();
  }

  /** A curva a que os controles da barra se aplicam: a escolhida ou, sem escolha, a primeira. */
  private currentCurve(): Series | null {
    const gi = this.graphItem;
    if (!gi) return null;
    const all = allLayers(gi.graph).flatMap((l) => l.series);
    return all.find((s) => s.id === this.pickedCurve.get(gi.id)) ?? all[0] ?? null;
  }

  pickCurve(seriesId: string): void {
    const gi = this.graphItem;
    if (!gi) return;
    const layer = allLayers(gi.graph).findIndex((l) => l.series.some((s) => s.id === seriesId));
    if (layer >= 0) this.selectInGraph(gi.id, { kind: 'series', layer, seriesId });
  }

  /** O que está selecionado em cada gráfico (só da tela; não vai para o arquivo). */
  private selections = new Map<string, Selection>();

  /** Um clique no gráfico `gid`: passa a valer na barra de ferramentas; null = nada selecionado. */
  private selectInGraph(gid: string, sel: Selection | null): void {
    const g = this.graphById(gid);
    if (!g) return;
    const style = sel && selectionStyle(g, sel);
    if (sel && style) {
      this.selections.set(gid, sel);
      if (sel.kind === 'series') this.pickedCurve.set(gid, sel.seriesId);
    } else this.selections.delete(gid);
    const v = this.views.get(gid);
    if (v?.kind === 'graph') v.view.setSelection(this.selections.get(gid) ?? null);
    this.graphBar?.sync();
    if (style) this.status(_t('Selecionado: {0}. Mude na barra de ferramentas; duplo clique abre as opções; Esc tira a seleção.', style.label));
  }

  /** A seleção do gráfico ativo, se o que foi selecionado ainda existe. */
  private currentSelection(): { sel: Selection; style: SelectionStyle } | null {
    const gi = this.graphItem;
    const sel = gi && this.selections.get(gi.id);
    const style = sel && selectionStyle(gi.graph, sel);
    return sel && style ? { sel, style } : null;
  }

  /** Muda o que está selecionado, num passo de desfazer (`merge`: continua o passo da cor). */
  private editSelection(change: (g: Graph, sel: Selection) => void, merge = false): void {
    const gi = this.graphItem, c = this.currentSelection();
    if (!gi || !c) return;
    // ensaio numa cópia: sem mudança (limite de tamanho, mesma cor), não há o que desfazer
    const trial = structuredClone(gi.graph);
    change(trial, c.sel);
    if (JSON.stringify(trial) === JSON.stringify(gi.graph)) { this.graphBar?.sync(); return; }
    if (!merge || !this.colorStep || this.undoStack[this.undoStack.length - 1] !== this.colorStep) {
      this.beginChange();
      this.colorStep = merge ? this.undoStack[this.undoStack.length - 1] : undefined;
    }
    change(gi.graph, c.sel);
    this.changed();
  }

  /** `merge`: continua a mesma escolha (o seletor do sistema muda a cor várias vezes). */
  setCurveColor(color: string, merge = false): void {
    const s = this.currentCurve();
    if (!s || s.color.toLowerCase() === color.toLowerCase()) return;
    if (!merge || !this.colorStep || this.undoStack[this.undoStack.length - 1] !== this.colorStep) {
      this.beginChange();
      this.colorStep = this.undoStack[this.undoStack.length - 1];
    }
    recolorSeries(s, color);
    this.changed();
    if (s.trajectory?.color) this.status(_t('Esta trajetória é colorida pelo tempo; a cor da curva quase não aparece'));
  }

  setFontSize(size: number): void {
    const gi = this.graphItem;
    if (!gi || !Number.isFinite(size)) return;
    if (Math.max(MIN_FONT, Math.min(MAX_FONT, size)) === gi.graph.fontSize) { this.graphBar?.sync(); return; }
    this.beginChange();
    resizeFonts(gi.graph, size);
    this.changed();
  }

  // ============================================================ janelas de opções

  /** Janela de edição: cada gravação (Aplicar ou OK) é um passo de desfazer. */
  private edit(spec: EditSpec): Promise<void> {
    return editDialog({ ...spec, apply: (v, touched) => { this.beginChange(); spec.apply(v, touched); this.changed(); } });
  }

  /**
   * Para as janelas que criam ou calculam algo: continuam valendo enquanto o que havia ao abri-las
   * continuar no projeto (apagar, desfazer ou trocar de projeto as fecha; acrescentar, não).
   */
  private keepsEverything(): () => boolean {
    const project = this.project;
    const parts = () => new Set<object>(this.project.items.flatMap((it): object[] => {
      if (it.kind === 'sheet') return [it, ...it.columns];
      if (it.kind === 'graph') return [it, ...allLayers(it.graph).flatMap((l): object[] => [l, ...l.series])];
      return [it];
    }));
    const had = parts();
    return () => {
      if (this.project !== project) return false;
      const now = parts();
      return [...had].every((o) => now.has(o));
    };
  }

  // As janelas de edição guardam ids e procuram de novo a cada leitura: o desfazer troca os objetos.

  private graphById(gid: string): Graph | undefined { return findItem(this.project, gid, 'graph')?.graph; }

  private findLayer(gid: string, layerId: string): { g: Graph; l: Layer; li: number } | null {
    const g = this.graphById(gid);
    if (!g) return null;
    const li = allLayers(g).findIndex((l) => l.id === layerId);
    return li < 0 ? null : { g, l: allLayers(g)[li], li };
  }

  private findSeries(gid: string, seriesId: string): { g: Graph; l: Layer; li: number; s: Series } | null {
    const g = this.graphById(gid);
    if (!g) return null;
    for (const [li, l] of allLayers(g).entries()) {
      const s = l.series.find((q) => q.id === seriesId);
      if (s) return { g, l, li, s };
    }
    return null;
  }

  // ============================================================ explorador

  /** Itens recolhidos no explorador, com tudo o que depende deles (só da tela; não vai para o arquivo). */
  private collapsed = new Set<string>();
  /** Último item ativo cujos ancestrais foram reabertos (só reabre quando o ativo muda, para a seta sempre funcionar). */
  private revealed: string | null = null;

  private renderExplorer(): void {
    const frag = document.createDocumentFragment();
    const icon = { sheet: '▦', matrix: '▩', graph: '◢', report: '≣', note: '✎' } as const;
    const rows = explorerRows(this.project);
    // ao passar a outro item ativo, ele não fica escondido dentro de um item recolhido; recolher
    // depois, com ele ativo, é escolha do usuário e vale
    if (this.current !== this.revealed) {
      this.revealed = this.current;
      for (const a of rows.find((r) => r.id === this.current)?.ancestors ?? []) this.collapsed.delete(a);
    }
    for (const { id, item: it, folder, ancestors, depth, children } of rows) {
      if (ancestors.some((a) => this.collapsed.has(a))) continue;
      const row = document.createElement('div');
      const opened = folder ? folder.members.some((m) => this.workspace.has(m)) : this.workspace.has(id);
      const kind = folder ? 'folder' : it!.kind;
      row.className = `ex-item ex-${kind}${depth ? ' ex-child' : ''}${id === this.current ? ' active' : ''}${opened ? '' : ' closed'}`;
      row.style.paddingLeft = `${6 + depth * 18}px`;
      row.dataset.id = id;
      const caret = document.createElement('span');
      caret.className = 'ex-caret';
      if (children > 0) {
        const shut = this.collapsed.has(id);
        caret.classList.add('has', shut ? 'shut' : 'open');
        caret.title = shut ? _t('Mostrar o que depende deste item') : _t('Esconder o que depende deste item');
        caret.addEventListener('mousedown', (e) => {
          e.stopPropagation(); // só recolhe/expande; não abre a janela
          e.preventDefault();
          if (this.collapsed.has(id)) this.collapsed.delete(id); else this.collapsed.add(id);
          this.renderExplorer();
        });
      }
      const ic = document.createElement('span');
      ic.className = 'ex-icon';
      ic.textContent = it ? icon[it.kind] : '';
      const nm = document.createElement('span');
      nm.className = 'ex-name';
      nm.textContent = folder ? folder.name : it!.name;
      row.append(caret, ic, nm);
      row.title = folder
        ? _t('Pasta de planilhas: as abas de uma janela{0}', opened ? '' : _t(' (janela fechada: clique para abrir)'))
        : `${{ sheet: _t('Planilha'), matrix: _t('Matriz'), graph: _t('Gráfico'), report: _t('Relatório'), note: _t('Anotações') }[it!.kind]}${opened ? '' : _t(' (janela fechada: clique para abrir)')}`;
      // pasta: abre a aba que já está na janela (ou a primeira); item: ele mesmo
      const target = () => (folder ? folder.members.find((m) => this.workspace.has(m)) ?? folder.members[0] : id);
      row.addEventListener('mousedown', (e) => {
        // botão direito (ou ctrl+clique no Mac) só abre o menu: não abre nem traz a janela
        if (e.button !== 0 || e.ctrlKey) return;
        const t = target();
        if (this.current !== t) this.select(t);
        this.explorer.focus();
        if (it?.kind === 'sheet') this.dragSheet(e, id);
      });
      row.addEventListener('dblclick', () => this.renameInline(id));
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        // janela aberta: traz à frente como antes; fechada: continua fechada
        const t = target();
        if (this.workspace.has(t) && this.current !== t) this.select(t);
        this.explorer.focus();
        row.classList.add('ctx');
        const clear = () => row.classList.remove('ctx');
        window.addEventListener('mousedown', clear, { once: true, capture: true });
        window.addEventListener('keydown', clear, { once: true, capture: true });
        if (folder) this.folderMenu(folder.book, folder.members, e.clientX, e.clientY);
        else this.itemMenu(id, e.clientX, e.clientY);
      });
      frag.append(row);
    }
    this.explorer.replaceChildren(frag);
  }

  /** Menu de uma pasta de planilhas. */
  private folderMenu(book: string, members: string[], x: number, y: number): void {
    const open = members.some((m) => this.workspace.has(m));
    contextMenu(x, y, [
      { label: _t('Renomear pasta'), action: () => this.renameInline(FOLDER_PREFIX + book) },
      open
        ? { label: _t('Fechar janela'), action: () => { for (const m of members) this.closeWindow(m); } }
        : { label: _t('Abrir janela'), action: () => this.select(members[0]) },
      { separator: true, label: '' },
      { label: _t('Desfazer a pasta (cada planilha volta a ter janela própria)'), action: () => this.ungroupBook(book) },
    ]);
  }

  private ungroupBook(book: string): void {
    this.beginChange();
    for (const it of this.project.items) if (it.kind === 'sheet' && bookOf(it) === book) { delete it.book; delete it.bookName; }
    this.changed();
  }

  /**
   * Tira a planilha da sua pasta (`target` nulo) ou a põe na pasta de `target` (uma pasta do
   * explorador ou outra planilha, que passa a formar uma pasta com ela). Vira aba da janela da pasta.
   */
  moveSheet(id: string, target: string | null): void {
    const s = findItem(this.project, id);
    if (s?.kind !== 'sheet') return;
    let book: string | null = null;
    if (target) {
      const t = target.startsWith(FOLDER_PREFIX)
        ? this.project.items.find((i): i is Sheet => i.kind === 'sheet' && bookOf(i) === target.slice(FOLDER_PREFIX.length))
        : findItem(this.project, target);
      if (t?.kind !== 'sheet' || bookOf(t) === bookOf(s)) return;
      book = bookOf(t);
    } else if (sheetsInBook(this.project, s).length < 2) return;
    this.beginChange();
    if (book) for (const t of this.project.items) if (t.kind === 'sheet' && bookOf(t) === book) t.book = book;
    // sai da pasta de antes: as outras passam a se identificar pela primeira delas
    const others = sheetsInBook(this.project, s).filter((o) => o !== s);
    for (const o of others) o.book = others[0].id;
    delete s.book;
    delete s.bookName;
    if (book) {
      s.book = book;
      // a pasta tem uma janela só: se a de destino já está aberta, a da planilha cede o lugar
      if (this.workspace.has(s.id) && sheetsInBook(this.project, s).some((m) => m !== s && this.workspace.has(m.id))) this.dropWindow(s.id);
    }
    this.current = s.id;
    this.changed();
  }

  /** Arrastar uma planilha no explorador: solta numa pasta ou noutra planilha para juntar; no vazio, para sair da pasta. */
  private dragSheet(down: MouseEvent, id: string): void {
    let moving = false;
    let over: HTMLElement | null = null;
    let ghost: HTMLElement | null = null;
    const pick = (e: MouseEvent): { el: HTMLElement | null; empty: boolean } => {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const el = hit?.closest<HTMLElement>('.ex-item') ?? null;
      const ok = el && el.dataset.id !== id && (el.dataset.id!.startsWith(FOLDER_PREFIX) || findItem(this.project, el.dataset.id!)?.kind === 'sheet');
      return { el: ok ? el : null, empty: !el && !!hit?.closest('#explorer') };
    };
    const move = (e: MouseEvent) => {
      if (!moving && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 6) return;
      if (!moving) { // começou a arrastar: a linha de origem apaga e uma sombra segue o mouse
        moving = true;
        this.explorer.querySelector(`.ex-item[data-id="${id}"]`)?.classList.add('dragsrc');
        ghost = document.createElement('div');
        ghost.className = 'ex-ghost';
        const gi = document.createElement('span');
        gi.className = 'ex-icon';
        gi.textContent = '▦';
        const gn = document.createElement('span');
        gn.textContent = findItem(this.project, id)?.name ?? '';
        ghost.append(gi, gn);
        document.body.append(ghost);
      }
      if (ghost) { ghost.style.left = `${e.clientX + 12}px`; ghost.style.top = `${e.clientY + 8}px`; }
      const { el, empty } = pick(e);
      if (el !== over) { over?.classList.remove('drop'); over = el; over?.classList.add('drop'); }
      this.explorer.classList.add('dragging');
      // no espaço vazio, soltar tira a planilha da pasta (só se ela estiver numa)
      this.explorer.classList.toggle('leave', empty && this.inFolder(id));
    };
    const up = (e: MouseEvent) => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      over?.classList.remove('drop');
      ghost?.remove();
      this.explorer.querySelector('.dragsrc')?.classList.remove('dragsrc');
      this.explorer.classList.remove('dragging', 'leave');
      if (!moving) return;
      const { el, empty } = pick(e);
      if (el) this.moveSheet(id, el.dataset.id!);
      else if (empty) this.moveSheet(id, null);
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  }

  /** Menu de contexto de um item (explorador e abas das planilhas). */
  private inFolder(id: string): boolean {
    const it = findItem(this.project, id);
    return it?.kind === 'sheet' && sheetsInBook(this.project, it).length > 1;
  }

  /** Menu de um item; `fromTab`: veio de uma aba da janela (duplicar vira, antes de tudo, duplicar a aba). */
  private itemMenu(id: string, x: number, y: number, fromTab = false): void {
    const kind = findItem(this.project, id)?.kind;
    const sheet = kind === 'sheet';
    const dupWindow = { label: sheet ? _t('Duplicar planilha (nova janela)') : _t('Duplicar'), action: () => this.duplicateItem(id) };
    const dupTab = { label: fromTab ? _t('Duplicar aba') : _t('Duplicar como aba'), action: () => this.duplicateItem(id, 'tab') };
    contextMenu(x, y, [
      { label: _t('Renomear'), action: () => this.renameInline(id) },
      ...(sheet ? (fromTab ? [dupTab, dupWindow] : [dupWindow, dupTab]) : [dupWindow]),
      ...(this.inFolder(id) ? [{ label: _t('Tirar da pasta'), action: () => this.moveSheet(id, null) }] : []),
      ...(this.workspace.has(id) ? [{ label: _t('Fechar janela'), action: () => this.closeWindow(id) }] : [{ label: _t('Abrir janela'), action: () => this.select(id) }]),
      ...(sheet ? [{ separator: true, label: '' }, { label: _t('Converter em matriz'), action: () => { this.select(id); this.sheetToMatrix(); } }, { label: _t('Exportar como PDF…'), action: () => void this.exportSheetPdf(id) }] : []),
      ...(kind === 'matrix' ? [
        { separator: true, label: '' },
        { label: _t('Dimensões e coordenadas…'), action: () => { this.select(id); void this.matrixDims(); } },
        { label: _t('Mapa de cor…'), action: () => { this.select(id); void this.plotMap(); } },
      ] : []),
      ...(kind === 'graph' ? [
        { separator: true, label: '' },
        { label: _t('Salvar como modelo…'), action: () => { this.select(id); void saveTemplateCommand(this); } },
        { label: _t('Aplicar modelo…'), action: () => { this.select(id); void applyTemplateCommand(this); } },
      ] : []),
      { separator: true, label: '' },
      { label: fromTab ? _t('Apagar aba') : sheet ? _t('Apagar planilha') : _t('Apagar'), action: () => void this.deleteItem(id) },
    ]);
  }

  /**
   * Campo de texto no lugar de um nome, para renomear ali mesmo. Enter ou sair do campo confirma;
   * Esc cancela. `put` põe o campo na tela, `restore` redesenha a tela sem ele e `commit` grava
   * (só chamado com nome novo, não vazio).
   */
  private editName(old: string, cls: string, put: (input: HTMLInputElement) => void, restore: () => void, commit: (name: string) => void): void {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = cls;
    input.value = old;
    let finished = false;
    const finish = (save: boolean) => {
      if (finished) return;
      finished = true;
      const name = input.value.trim();
      if (save && name && name !== old && input.isConnected) commit(name); else restore();
    };
    // o campo cuida dos próprios cliques e teclas: nada disso chega ao item (abrir, arrastar, apagar…)
    for (const t of ['mousedown', 'dblclick', 'click', 'contextmenu'] as const) input.addEventListener(t, (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(input.isConnected));
    put(input);
    input.focus();
    input.select();
  }

  /** Renomeia direto no explorador: o nome vira um campo de texto na própria linha (item ou pasta). */
  renameInline(id: string): void {
    const row = [...this.explorer.children].find((r): r is HTMLElement => r instanceof HTMLElement && r.dataset.id === id);
    const nm = row?.querySelector<HTMLElement>('.ex-name');
    if (!nm) return;
    const book = id.startsWith(FOLDER_PREFIX) ? id.slice(FOLDER_PREFIX.length) : null;
    const members = book === null ? [] : this.project.items.filter((i): i is Sheet => i.kind === 'sheet' && bookOf(i) === book);
    const it = book === null ? findItem(this.project, id) : null;
    const old = book !== null ? (members.length ? bookTitle(this.project, members[0]) : '') : it?.name ?? '';
    if (!old) return;
    const back = () => { this.renderExplorer(); this.explorer.focus(); };
    this.editName(old, 'ex-edit', (input) => nm.replaceChildren(input), back, (name) => {
      this.beginChange();
      if (book !== null) for (const m of members) m.bookName = name; else it!.name = name;
      this.changed();
      this.explorer.focus();
    });
  }

  /** Renomeia uma aba direto nela: o botão da aba vira um campo de texto. */
  private renameTab(winId: string, sheetId: string, bar: HTMLElement): void {
    const it = findItem(this.project, sheetId);
    const tab = [...bar.querySelectorAll<HTMLElement>('.sheet-tab')].find((t) => t.dataset.id === sheetId);
    if (!it || !tab) return;
    this.editName(it.name, 'tab-edit', (input) => {
      input.style.width = `${Math.max(8, it.name.length + 2)}ch`;
      tab.replaceWith(input);
    }, () => this.renderTabs(winId, bar), (name) => {
      this.beginChange();
      it.name = name;
      this.changed();
    });
  }

  async renameItem(id: string): Promise<void> {
    await this.edit({
      title: _t('Renomear'), owner: id,
      fields: () => { const it = findItem(this.project, id); return it ? [{ kind: 'text', key: 'name', label: _t('Nome'), value: it.name }] : null; },
      validate: (v) => (String(v.name).trim() ? null : _t('O nome não pode ficar vazio.')),
      apply: (v) => { findItem(this.project, id)!.name = String(v.name).trim(); },
    });
  }

  /**
   * Duplica um item. Planilha: `'window'` (padrão) cria uma planilha independente, com janela
   * própria; `'tab'` cria outra aba na pasta (e na janela) da original.
   */
  duplicateItem(id: string, as: 'window' | 'tab' = 'window'): void {
    const it = findItem(this.project, id);
    if (!it) return;
    this.beginChange();
    const copy = structuredClone(it);
    copy.id = uid(this.project, it.kind[0]);
    copy.name = uniqueName(this.project, it.name);
    // os ajustes da cópia se refazem só nela: o relatório e a planilha de resultados são do original
    if (copy.kind === 'graph') for (const s of linkedFits(copy)) { delete s.fit.report; delete s.fit.resultSheet; }
    if (copy.kind === 'sheet' && it.kind === 'sheet') {
      if (as === 'tab') it.book = copy.book = bookOf(it);
      else { delete copy.book; delete copy.bookName; }
    }
    this.project.items.splice(this.project.items.indexOf(it) + 1, 0, copy);
    this.current = copy.id;
    this.changed();
  }

  async deleteItem(id: string): Promise<void> {
    const it = findItem(this.project, id);
    if (!it) return;
    const used = (it.kind === 'sheet' || it.kind === 'matrix') && this.project.items.some((g) => g.kind === 'graph' && allLayers(g.graph).some((l) => l.map?.ref.sheet === id || l.series.some((s) => s.ref?.sheet === id)));
    if (used && !(await askYesNo(_t('“{0}” é usada em gráficos; as curvas e os mapas dela vão sumir. Apagar mesmo assim?', it.name)))) return;
    this.beginChange();
    // aba aberta com outras na pasta: a janela passa a mostrar a vizinha em vez de fechar
    if (it.kind === 'sheet' && this.workspace.has(id)) {
      const tabs = sheetsInBook(this.project, it);
      const sib = tabs[tabs.indexOf(it) + 1] ?? tabs[tabs.indexOf(it) - 1];
      if (sib && sib !== it) { this.swapWindow(id, sib.id); if (this.current === id) this.current = sib.id; }
    }
    this.project.items.splice(this.project.items.indexOf(it), 1);
    if (it.kind === 'sheet' || it.kind === 'matrix') for (const g of this.project.items) if (g.kind === 'graph') for (const l of allLayers(g.graph)) { l.series = l.series.filter((s) => s.ref?.sheet !== id); pruneBands(l); if (l.map?.ref.sheet === id) delete l.map; }
    if (this.current === id) this.current = null; // a janela da frente que sobrar vira a ativa
    this.changed();
  }

  // ============================================================ arquivos

  newProject(initial = false): void {
    this.closeAllWindows(true);
    this.project = newProject();
    this.path = null;
    this.importedFrom = null;
    this.draftName = null;
    this.undoStack = [];
    this.redoStack = [];
    this.add(newSheet(this.project, _t('Planilha##name')));
    this.dirty = false;
    this.refresh();
    if (!initial) this.grid.focus();
  }

  async confirmDiscard(): Promise<boolean> {
    if (!this.dirty) return true;
    const r = await unsavedDialog(this.fileName || _t('Sem título'));
    if (r === 'cancel') return false;
    if (r === 'save') return this.save();
    return true;
  }

  async newProjectCmd(): Promise<void> {
    if (await this.confirmDiscard()) this.newProject();
  }

  async open(): Promise<void> {
    if (!(await this.confirmDiscard())) return;
    const path = await pickOpenProject();
    if (path && /\.opju?$/i.test(path)) await this.openForeignPath(path);
    else if (path) await this.openPath(path, true);
  }

  /** Abre um projeto de outro programa de análise de dados (.opj) como projeto novo. */
  async openForeign(): Promise<void> {
    if (!(await this.confirmDiscard())) return;
    const path = await pickOpenForeign();
    if (path) await this.openForeignPath(path);
  }

  /** Abre arquivos vindos do Finder, arrastados ou do Importar: .fpj ou .opj abre o projeto; o resto é importado. */
  async openMany(paths: string[]): Promise<void> {
    const isProject = (p: string) => /\.(fpj|opju?)$/i.test(p);
    const projects = paths.filter(isProject);
    const isTemplate = (p: string) => /\.fpt$/i.test(p);
    const data = paths.filter((p) => !isProject(p) && !isTemplate(p));
    const templates = paths.filter(isTemplate);
    if (templates.length) await importTemplates(this, templates);
    if (projects.length) {
      if (!(await this.confirmDiscard())) return;
      if (/\.fpj$/i.test(projects[0])) await this.openPath(projects[0], true);
      else await this.openForeignPath(projects[0]);
    }
    if (data.length) await this.importPaths(data);
  }

  /** Lê o .opj e o troca pelo projeto atual (já confirmado); abre a primeira planilha e o relatório. */
  private async openForeignPath(path: string): Promise<void> {
    try {
      const p = opjToProject(readForeign(await readBytes(path)), baseName(path));
      this.project = p;
      this.path = null;
      this.importedFrom = path;
      this.draftName = null;
      this.dirty = false;
      this.undoStack = [];
      this.redoStack = [];
      this.restoreLayout();
      // o relatório fica atrás; na frente, o primeiro gráfico (ou a primeira planilha)
      const first = p.items.find((i) => i.kind === 'graph') ?? p.items.find((i) => i.kind === 'sheet');
      const report = p.items.find((i) => i.kind === 'report');
      if (report) this.select(report.id);
      if (first) this.select(first.id);
      this.status(_t('{0} importado; salve como projeto do Fourier (.fpj) para guardar as alterações', baseName(path)));
    } catch (e) {
      await showError(_t('Não foi possível abrir {0}:\n{1}', baseName(path), (e as Error).message));
    }
  }

  private async openPath(path: string, confirmed: boolean): Promise<void> {
    if (!confirmed && !(await this.confirmDiscard())) return;
    try {
      const p = parseProject(decodeText(await readBytes(path)));
      this.project = p;
      this.path = path;
      this.importedFrom = null;
      this.draftName = null;
      this.dirty = false;
      this.undoStack = [];
      this.redoStack = [];
      this.restoreLayout();
    } catch (e) {
      await showError(_t('Não foi possível abrir {0}:\n{1}', baseName(path), (e as Error).message));
    }
  }

  /** Nome do arquivo de onde o projeto veio ou onde foi salvo; vazio num projeto novo. */
  private get fileName(): string {
    const path = this.path ?? this.importedFrom;
    return path ? baseName(path) : this.draftName ?? '';
  }

  /** O projeto como vai para o arquivo .fpj, com as janelas abertas. */
  private projectText(): string {
    return serialize({ ...this.project, layout: this.workspace.layout() });
  }

  draftSnapshot(): { name: string; text: string } {
    return { name: this.fileName, text: this.projectText() };
  }

  /** Volta um rascunho guardado pelo navegador: projeto sem arquivo, com alterações a salvar. */
  restoreDraft(name: string, text: string): void {
    const p = parseProject(text);
    this.project = p;
    this.path = null;
    this.importedFrom = null;
    this.draftName = name || null;
    this.dirty = true;
    this.undoStack = [];
    this.redoStack = [];
    this.restoreLayout();
  }

  async save(): Promise<boolean> {
    if (!this.path || !canSaveTo(this.path)) return this.saveAs();
    return this.writeTo(this.path);
  }

  async saveAs(): Promise<boolean> {
    const path = await pickSaveProject(this.path ?? (this.fileName ? this.fileName.replace(/\.[^.]+$/, '.fpj') : _t('Projeto.fpj')));
    if (!path) return false;
    return this.writeTo(path);
  }

  private async writeTo(path: string): Promise<boolean> {
    try {
      await writeText(path, this.projectText());
      this.path = path;
      this.importedFrom = null;
      this.draftName = null;
      this.dirty = false;
      this.refresh();
      this.status(_t('Salvo em {0}', baseName(path)));
      return true;
    } catch (e) {
      await showError(_t('Não foi possível salvar:\n{0}', (e as Error).message));
      return false;
    }
  }

  /** Arquivo ▸ Importar imagem: a foto vira matriz de intensidade, mapa de cor e perfis. */
  async importImageCmd(): Promise<void> {
    const path = await pickImage();
    if (path) await this.importImagePath(path, await readBytes(path).catch(async (e) => { await showError(_t('Não foi possível ler {0}:\n{1}', baseName(path), (e as Error).message)); return null; }));
  }

  private async importImagePath(path: string, bytes: Uint8Array | null): Promise<void> {
    if (!bytes) return;
    try {
      await importImage(this, baseName(path), bytes);
    } catch (e) {
      await showError(_t('Não foi possível importar a imagem {0}:\n{1}', baseName(path), (e as Error).message));
    }
  }

  async importData(): Promise<void> {
    const paths = await pickImport();
    // um projeto ou um modelo escolhido aqui é aberto, como se fosse arrastado para a janela
    if (paths.length) await this.openMany(paths);
  }

  /**
   * Importa cada arquivo numa planilha nova (ou na atual, se estiver vazia). Um projeto de outro
   * programa (.opj, reconhecido pelo conteúdo) não é texto: abre como projeto.
   */
  async importPaths(paths: string[]): Promise<void> {
    const texts: { path: string; bytes: Uint8Array }[] = [];
    let foreign: string | null = null;
    const images: { path: string; bytes: Uint8Array }[] = [];
    // em ordem de nome, com os números contando como números (2 antes de 10)
    for (const path of [...paths].sort((a, b) => baseName(a).localeCompare(baseName(b), currentLang(), { numeric: true }))) {
      try {
        const bytes = await readBytes(path);
        if (opjKind(bytes)) foreign ??= path;
        else if (imageKind(bytes)) images.push({ path, bytes });
        else texts.push({ path, bytes });
      } catch (e) {
        await showError(_t('Não foi possível importar {0}:\n{1}', baseName(path), (e as Error).message));
      }
    }
    if (texts.length) await this.importTexts(texts);
    for (const im of images) await this.importImagePath(im.path, im.bytes);
    if (foreign && (await this.confirmDiscard())) await this.openForeignPath(foreign);
  }

  private async importTexts(files: { path: string; bytes: Uint8Array }[]): Promise<void> {
    this.beginChange();
    let last: Sheet | null = null;
    for (const { path, bytes } of files) {
      try {
        const r = importText(decodeText(bytes));
        const name = baseName(path).replace(/\.[^.]+$/, '');
        const cur = this.sheet;
        const empty = cur && cur.columns.every((c) => c.values.length === 0 && !c.longName);
        let sheet: Sheet;
        if (empty && !last) {
          sheet = cur;
          sheet.name = uniqueName({ ...this.project, items: this.project.items.filter((i) => i !== cur) }, name);
          sheet.columns = [];
        } else {
          sheet = { kind: 'sheet', id: uid(this.project, 's'), name: uniqueName(this.project, name), columns: [] };
          this.add(sheet);
        }
        r.columns.forEach((c, j) => {
          const col = newColumn(this.project, sheet, j === 0 ? 'X' : 'Y', c.values);
          const nu = splitUnits(c.name);
          col.longName = nu.name;
          col.units = c.units || nu.units;
          if (c.text && c.values.every((v) => Number.isNaN(v))) { col.text = c.text; col.role = 'L'; }
          else if (c.text) col.text = c.text.map((t, i) => (Number.isNaN(c.values[i]) ? t : ''));
          sheet.columns.push(col);
        });
        if (sheet.columns.length && sheet.columns[0].role === 'L' && sheet.columns.length > 1) sheet.columns[1].role = 'X';
        last = sheet;
        this.status(_t('{0}: {1} linhas × {2} colunas (separador {3}, decimal “{4}”)', baseName(path), r.rows, r.columns.length, sepName(r.delimiter), r.decimal));
      } catch (e) {
        await showError(_t('Não foi possível importar {0}:\n{1}', baseName(path), (e as Error).message));
      }
    }
    if (last) { this.current = last.id; this.changed(); this.grid.focus(); }
    else this.undoStack.pop();
  }

  /** Esquece as escolhas lembradas pelos diálogos (FFT, ajuste, histograma…). */
  resetDialogPrefs(): void {
    resetPrefs();
    this.status(_t('Os diálogos voltaram às escolhas padrão'));
  }

  /** Escolha do separador decimal, que fica guardada para as próximas vezes. */
  async decimalDialog(): Promise<void> {
    const v = await formDialog(_t('Separador decimal'), [
      { kind: 'select', key: 'sep', label: _t('Escrever os números com'), value: chosenDecimal() ?? '.', options: [['.', _t('ponto (3.14)')], [',', _t('vírgula (3,14)')]] },
      { kind: 'check', key: 'graphs', label: _t('Mudar também os eixos dos gráficos deste projeto'), value: true },
      { kind: 'note', label: _t('Vale para planilhas, relatórios, leituras e gráficos novos. Ao digitar, colar e importar dados, ponto e vírgula são aceitos. Nas fórmulas o decimal é sempre o ponto, porque a vírgula separa os argumentos.') },
    ]);
    if (v) this.setDecimal(v.sep as Decimal, !!v.graphs);
  }

  setDecimal(sep: Decimal, graphs: boolean): void {
    chooseDecimal(sep);
    const comma = sep === ',';
    const stale = graphs ? this.project.items.filter((i): i is GraphItem => i.kind === 'graph' && i.graph.decimalComma !== comma) : [];
    if (stale.length) {
      this.beginChange();
      for (const i of this.project.items) if (i.kind === 'graph') i.graph.decimalComma = comma;
      this.changed();
    } else this.refresh();
    this.status(_t('Números escritos com {0} decimal', comma ? _t('vírgula') : _t('ponto')));
  }

  /** A troca de idioma recarrega a janela: há textos montados só quando o programa abre. */
  async languageDialog(): Promise<void> {
    const v = await formDialog('Idioma / Language', [
      { kind: 'select', key: 'lang', label: _t('Idioma da interface'), value: chosenLang() ?? 'auto', options: [['auto', _t('Automático (do sistema)')], ['pt', 'Português'], ['en', 'English']] },
      { kind: 'note', label: _t('Para trocar de idioma, a janela é recarregada. Os nomes já criados no projeto não mudam.') },
    ]);
    if (!v) return;
    const choice = v.lang === 'pt' || v.lang === 'en' ? v.lang : null;
    const next = choice ?? detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]);
    if (next === currentLang()) { chooseLang(choice); return; }
    if (!(await this.confirmDiscard())) return;
    chooseLang(choice);
    this.dirty = false;
    this.onState?.();
    // no app o projeto salvo volta depois da recarga (ver `main.ts`)
    if (inTauri && this.path) sessionStorage.setItem(REOPEN_KEY, this.path);
    location.reload();
  }

  async quit(): Promise<void> {
    if (await this.confirmDiscard()) await closeWindow();
  }

  // ============================================================ planilha

  /**
   * Planilha nova, independente: ganha janela própria e pasta própria. `inWindow` (botão + das abas):
   * ela entra como nova aba da pasta dessa janela e ocupa o lugar dela.
   */
  newSheetCmd(inWindow?: string): void {
    this.beginChange();
    const s = newSheet(this.project, _t('Planilha##name'));
    this.add(s);
    const from = inWindow && this.workspace.has(inWindow) ? findItem(this.project, inWindow) : null;
    if (inWindow && from?.kind === 'sheet') {
      s.book = from.book = bookOf(from);
      const at = this.workspace.layout().windows.find((w) => w.id === inWindow);
      this.dropWindow(inWindow);
      this.openWindow(s.id, at);
    }
    this.changed();
    this.grid.focus();
  }

  addColumn(): void {
    const s = this.sheet;
    if (!s) return;
    this.beginChange();
    s.columns.push(newColumn(this.project, s, 'Y'));
    this.changed();
    this.grid.selectColumns(s.columns.length - 1);
  }

  insertColumn(): void {
    const s = this.sheet;
    if (!s) return;
    const at = s.columns.indexOf(this.grid.selectedColumns()[0]);
    this.beginChange();
    s.columns.splice(Math.max(0, at), 0, newColumn(this.project, s, 'Y'));
    this.changed();
    this.grid.selectColumns(Math.max(0, at));
  }

  async deleteColumns(): Promise<void> {
    const s = this.sheet;
    const cols = this.grid.selectedColumns();
    if (!s || cols.length === 0) return;
    const ids = new Set(cols.map((c) => c.id));
    const mapUses = (l: Layer) => l.map?.ref.sheet === s.id && [l.map.ref.x, l.map.ref.y, l.map.ref.z].some((c) => ids.has(c));
    const used = this.project.items.some((g) => g.kind === 'graph' && allLayers(g.graph).some((l) => mapUses(l) || l.series.some((x) => x.ref?.sheet === s.id && [x.ref.x, x.ref.y, x.ref.z].some((c) => c && ids.has(c)))));
    if (used && !(await askYesNo(_t('Há gráficos usando essas colunas; as curvas e os mapas delas vão sumir. Apagar mesmo assim?')))) return;
    this.beginChange();
    s.columns = s.columns.filter((c) => !ids.has(c.id));
    for (const g of this.project.items) {
      if (g.kind !== 'graph') continue;
      for (const l of allLayers(g.graph)) {
        l.series = l.series.filter((x) => !(x.ref?.sheet === s.id && [x.ref.x, x.ref.y, x.ref.z].some((c) => c && ids.has(c))));
        pruneBands(l);
        if (mapUses(l)) delete l.map;
        for (const x of l.series) {
          const tr = x.trajectory;
          if (x.ref?.sheet !== s.id || !tr?.t || !ids.has(tr.t)) continue;
          tr.t = null;
          if (tr.color) Object.assign(tr.color, { min: null, max: null, title: _t('Linha##row') });
        }
        for (const x of l.series) if (x.ref?.sheet === s.id) { if (x.ref.yErr && ids.has(x.ref.yErr)) x.ref.yErr = null; if (x.ref.xErr && ids.has(x.ref.xErr)) x.ref.xErr = null; }
      }
    }
    if (s.columns.length === 0) s.columns.push(newColumn(this.project, s, 'X'));
    this.changed();
  }

  setRole(role: Role): void {
    const cols = this.grid.selectedColumns();
    if (cols.length === 0) return;
    this.beginChange();
    const sheet = this.sheet!, errors = errorsOf(sheet);
    for (const c of cols) c.role = role;
    relinkErrors(this.project, sheet, errors);
    this.changed();
  }

  /** Liga ou desliga a linha de minigráficos no cabeçalho da planilha (salvo no projeto). */
  toggleSparklines(): void {
    const s = this.sheet;
    if (!s) return this.status(_t('Escolha uma planilha para mostrar os minigráficos'));
    this.beginChange();
    if (showsSparklines(s)) s.sparklines = false;
    else delete s.sparklines;
    this.changed();
    this.status(showsSparklines(s) ? _t('Minigráficos ligados: duplo clique num deles faz o gráfico') : _t('Minigráficos removidos desta planilha'));
  }

  /** A coluna selecionada, achada de novo a cada chamada. */
  private pickedColumn(): { sid: string; find(): { s: Sheet; col: Column } | null } | null {
    const sid = this.sheet?.id, cid = this.grid.selectedColumns()[0]?.id;
    if (!sid || !cid) return null;
    return {
      sid,
      find: () => {
        const s = findItem(this.project, sid, 'sheet');
        const col = s?.columns.find((c) => c.id === cid);
        return s && col ? { s, col } : null;
      },
    };
  }

  async columnProperties(): Promise<void> {
    const at = this.pickedColumn();
    if (!at) return;
    await this.edit({
      title: _t('Propriedades da coluna'), owner: at.sid,
      fields: () => {
        const col = at.find()?.col;
        return col ? [
          { kind: 'text', key: 'name', label: _t('Nome curto'), value: col.name, hint: _t('usado nas fórmulas') },
          { kind: 'text', key: 'longName', label: _t('Nome longo'), value: col.longName, hint: _t('aceita ^{ } _{ } e \\alpha') },
          { kind: 'text', key: 'units', label: _t('Unidade'), value: col.units },
          { kind: 'select', key: 'role', label: _t('Papel'), value: col.role, options: (Object.keys(ROLE_LABEL) as Role[]).map((r) => [r, r === 'N' ? _t('Desconsiderar') : ROLE_LABEL[r]]) },
          { kind: 'text', key: 'comment', label: _t('Comentário'), value: col.comment },
        ] : null;
      },
      validate: (v) => {
        const t = at.find()!, n = String(v.name).trim();
        if (!/^[A-Za-z_]\w*$/.test(n)) return _t('O nome curto deve começar com letra e ter só letras, números e _.');
        if (n !== t.col.name && t.s.columns.some((c) => c.name === n)) return _t('Já há uma coluna com esse nome.');
        return null;
      },
      apply: (v) => {
        const { s, col } = at.find()!;
        const errors = errorsOf(s);
        col.name = String(v.name).trim();
        col.longName = String(v.longName).trim();
        col.units = String(v.units).trim();
        col.role = v.role as Role;
        col.comment = String(v.comment).trim();
        relinkErrors(this.project, s, errors);
      },
    });
  }

  /** Casas decimais ou algarismos significativos das colunas selecionadas (só o que a planilha mostra). */
  async columnFormat(): Promise<void> {
    const sid = this.sheet?.id, ids = this.grid.selectedColumns().map((c) => c.id);
    if (!sid || !ids.length) return this.status(_t('Selecione uma ou mais colunas'));
    const find = (): Column[] => findItem(this.project, sid, 'sheet')?.columns.filter((c) => ids.includes(c.id)) ?? [];
    const names = find().map((c) => c.name).join(', ');
    await this.edit({
      title: ids.length > 1 ? _t('Números das colunas {0}', names) : _t('Números da coluna {0}', names), owner: sid,
      fields: () => {
        const col = find()[0];
        return col ? [
          { kind: 'select', key: 'kind', label: _t('Mostrar'), value: col.format?.kind ?? 'auto', options: [['auto', _t('Automático')], ['decimals', _t('Casas decimais')], ['significant', _t('Algarismos significativos')]] },
          { kind: 'number', key: 'digits', label: _t('Quantos'), value: col.format?.digits ?? 2, hideWhen: { key: 'kind', is: 'auto' } },
          { kind: 'note', label: _t('Muda só o que a planilha mostra: contas, gráficos, cópia e o arquivo usam o número inteiro.') },
        ] : null;
      },
      validate: (v) => {
        if (v.kind === 'auto') return null;
        const [lo, hi] = DIGIT_RANGE[v.kind as NumberFormat['kind']], n = v.digits as number | null;
        return n !== null && Number.isInteger(n) && n >= lo && n <= hi ? null : _t('Escolha um número inteiro de {0} a {1}.', lo, hi);
      },
      apply: (v) => {
        const kind = v.kind as 'auto' | NumberFormat['kind'];
        for (const col of find()) {
          if (kind === 'auto') delete col.format;
          else col.format = { kind, digits: v.digits as number };
        }
      },
    });
  }

  async columnFormula(): Promise<void> {
    const at = this.pickedColumn();
    if (!at) return;
    let values: number[] = [];
    await this.edit({
      title: _t('Valores da coluna {0}', at.find()!.col.name), owner: at.sid,
      // OK sem mexer em nada recalcula
      creating: true,
      fields: () => {
        const t = at.find();
        if (!t) return null;
        const names = t.s.columns.map((c) => c.name + (c.longName && /^[A-Za-z_]\w*$/.test(c.longName) ? ` (${c.longName})` : '')).join(', ');
        return [
          { kind: 'text', key: 'f', label: `${t.col.name} =`, value: t.col.formula ?? '', mono: true, placeholder: _t('ex.: 3*i - sqrt(A)') },
          { kind: 'number', key: 'rows', label: _t('Linhas'), value: null, placeholder: _t('as das colunas usadas'), hint: _t('para fórmulas só com i') },
          { kind: 'note', label: _t('Colunas: {0}\ni: número da linha (1, 2, 3…)\nFunções: sin, cos, tan, exp, ln, log, sqrt, abs, atan2, gauss(x,xc,σ), lorentz(x,xc,w), voigt(x,xc,wG,wL)…', names) },
        ];
      },
      validate: (v) => {
        try { values = evaluateFormula(at.find()!.s, String(v.f), (v.rows as number | null) ?? undefined); return null; }
        catch (e) { return (e as Error).message; }
      },
      apply: (v) => {
        const col = at.find()!.col;
        col.formula = String(v.f).trim();
        col.values = values;
        delete col.text;
      },
    });
  }

  /** Recalcula as colunas com fórmula, na ordem da planilha. */
  recalculate(): void {
    const s = this.sheet;
    if (!s) return;
    import('./core/project').then(({ evaluateFormula }) => {
      this.beginChange();
      for (const c of s.columns) {
        if (!c.formula) continue;
        try { c.values = evaluateFormula(s, c.formula); } catch (e) { void showError(_t('Coluna {0}: {1}', c.name, (e as Error).message)); }
      }
      this.changed();
    });
  }

  /** Última cor escolhida para as células (a barra de ferramentas a mostra). */
  private lastCellColor = '#d00000';

  /** O que a barra de ferramentas mostra das células selecionadas: se há seleção, se estão todas em negrito e a cor. */
  private cellsState(): { selected: boolean; bold: boolean; color: string } {
    const sel = this.grid.selectedCells();
    if (!sel) return { selected: false, bold: false, color: this.lastCellColor };
    let bold = true;
    for (const c of sel.cols) for (let r = sel.r0; r <= sel.r1 && bold; r++) if (!c.styles?.[r]?.bold) bold = false;
    return { selected: true, bold, color: this.lastCellColor };
  }

  /** Negrito nas células selecionadas: se todas já estão em negrito, tira; senão, põe em todas. */
  cellBold(): void {
    const sel = this.grid.selectedCells();
    if (!sel) return this.status(_t('Selecione células'));
    const all = this.cellsState().bold;
    this.beginChange();
    for (const c of sel.cols) styleCells(c, sel.r0, sel.r1, { bold: !all });
    this.changed();
  }

  /** Cor do texto das células selecionadas; `merge`: continua a mesma escolha (um só passo de desfazer). */
  setCellColor(color: string, merge = false): void {
    const sel = this.grid.selectedCells();
    if (!sel) return this.status(_t('Selecione células'));
    this.lastCellColor = color;
    if (!merge || !this.colorStep || this.undoStack[this.undoStack.length - 1] !== this.colorStep) {
      this.beginChange();
      this.colorStep = this.undoStack[this.undoStack.length - 1];
    }
    for (const c of sel.cols) styleCells(c, sel.r0, sel.r1, { color });
    this.changed();
  }

  /** Cor das células pela janela (menu): a mesma ação do botão da barra. */
  async cellColor(): Promise<void> {
    if (!this.grid.selectedCells()) return this.status(_t('Selecione células'));
    const v = await formDialog(_t('Cor das células'), [
      { kind: 'color', key: 'color', label: _t('Cor do texto'), value: this.lastCellColor },
      { kind: 'note', label: _t('Vale para as células selecionadas e vai para o PDF da planilha. Cada célula pode ter a sua cor.') },
    ]);
    if (v) this.setCellColor(String(v.color));
  }

  /** Volta as células selecionadas ao estilo normal (cor e negrito). */
  clearCellStyle(): void {
    const sel = this.grid.selectedCells();
    if (!sel) return this.status(_t('Selecione células'));
    this.beginChange();
    for (const c of sel.cols) clearCellStyles(c, sel.r0, sel.r1);
    this.changed();
  }

  // ============================================================ anotações

  /** Passo de desfazer da digitação em andamento: um por vez que se escreve, não um por letra. */
  private noteStep: object | undefined;

  private get noteView(): NoteView | undefined { const v = this.current ? this.views.get(this.current) : undefined; return v?.kind === 'note' ? v.view : undefined; }

  /** Abre um bloco de notas novo, pronto para escrever. */
  newNoteCmd(): void {
    this.beginChange();
    this.add(newNote(this.project));
    this.changed();
    this.noteView?.focus();
  }

  private typeNote(id: string, text: string): void {
    const note = findItem(this.project, id, 'note');
    if (!note || note.text === text) return;
    if (!this.noteStep || this.undoStack[this.undoStack.length - 1] !== this.noteStep) {
      this.beginChange();
      this.noteStep = this.undoStack[this.undoStack.length - 1];
    }
    note.text = text;
    this.dirty = true;
    this.updateChrome(); // título e rascunho; as outras janelas não dependem do texto
  }

  // ============================================================ recálculo dos ajustes e histogramas

  /** O que um gráfico ou um relatório mostra e está ligado aos dados. */
  private linksOf(it: Item | undefined): Links {
    if (it?.kind === 'graph') return { fits: linkedFits(it), histograms: linkedHistograms(this.project, it) };
    if (it?.kind !== 'report') return { fits: [], histograms: [] };
    return {
      fits: this.project.items.flatMap((g) => (g.kind === 'graph' ? linkedFits(g).filter((s) => s.fit.report === it.id) : [])),
      histograms: this.project.items.filter((s): s is Sheet => s.kind === 'sheet' && s.histogram?.fitReport === it.id),
    };
  }

  /** O estado do ícone: o que mais pede atenção entre os ajustes e os histogramas. */
  private linkState({ fits, histograms }: Links): FitState | null {
    const states = [histogramState(this.project, histograms), fitState(this.project, fits)];
    return (['error', 'stale', 'manual', 'auto'] as const).find((s) => states.includes(s)) ?? null;
  }

  /** Refaz agora os ajustes e os histogramas do gráfico ou do relatório ativo. */
  recalculateNow(links = this.linksOf(this.item)): void {
    const { fits, histograms } = links;
    if (!fits.length && !histograms.length) return this.status(_t('Aqui não há ajuste nem histograma ligado a dados. Faça de novo para ligá-lo.'));
    this.beginChange();
    // o histograma primeiro: a gaussiana dele é ajustada às barras novas
    const redone = recalculateHistograms(this.project, histNotes, new Set(histograms));
    const refitted = recalculateFits(this.project, new Set<Series>(fits));
    this.changed();
    const errors = [...redone.errors, ...refitted.errors];
    this.status(errors.length ? _t('Não recalculado — {0}', errors[0])
      : histograms.length ? _t('Histograma recalculado')
      : refitted.done === 1 ? _t('Ajuste recalculado') : _t('{0} ajustes recalculados', refitted.done));
  }

  private setAutoFit({ fits, histograms }: Links, auto: boolean): void {
    this.beginChange();
    for (const s of fits) s.fit.auto = auto;
    for (const s of histograms) s.histogram!.auto = auto;
    this.changed();
    this.status(auto ? _t('Recálculo automático ligado') : _t('Recálculo automático desligado'));
  }

  /** Menu do ícone de recálculo (no gráfico e no relatório). */
  private fitMenu(links: Links, x: number, y: number): void {
    const { fits, histograms } = links;
    if (!fits.length && !histograms.length) return;
    const auto = fits.every((s) => s.fit.auto) && histograms.every((s) => s.histogram!.auto !== false);
    const failedFit = fits.find((s) => s.fit.error), failedHist = histograms.find((s) => s.histogram!.error);
    const failed = failedHist ? { name: failedHist.name, error: failedHist.histogram!.error! } : failedFit ? { name: failedFit.name, error: failedFit.fit.error! } : null;
    contextMenu(x, y, [
      ...(failed ? [{ label: _t('Último erro: {0}', failed.error), action: () => this.status(`${failed.name}: ${failed.error}`) }, { separator: true, label: '' }] : []),
      { label: _t('Recalcular agora'), action: () => this.recalculateNow(links) },
      { label: _t('Recalcular automaticamente'), checked: auto, action: () => this.setAutoFit(links, !auto) },
    ]);
  }

  /** O ícone de recálculo de um relatório de ajuste, o mesmo do gráfico; null se ele não está ligado a dados. */
  fitIcon(report: string): HTMLButtonElement | null {
    const links = () => this.linksOf(findItem(this.project, report));
    const state = this.linkState(links());
    if (!state) return null;
    const b = fitButton();
    setFitButton(b, state, links().histograms.length ? _t('Histograma') : _t('Ajuste'));
    b.addEventListener('click', () => { const box = b.getBoundingClientRect(); this.fitMenu(links(), box.left, box.bottom); });
    return b;
  }

  // ============================================================ máscara

  /** Ferramenta de máscara dos gráficos: ligada, o retângulo e o clique marcam pontos. */
  private masking = false;

  /** O botão Máscara: na planilha, mascara ou desmascara as células; no gráfico, liga a ferramenta. */
  maskCommand(): void {
    if (this.graphItem) return this.toggleMaskTool();
    if (!this.sheet) return this.status(_t('A máscara vale para planilhas e gráficos'));
    const sel = this.grid.selectedCells();
    if (!sel) return this.status(_t('Selecione as células a mascarar'));
    this.maskSelection(sel.cols.some((c) => maskWouldChange(c, sel.r0, sel.r1, true)));
  }

  private toggleMaskTool(): void {
    this.masking = !this.masking;
    for (const v of this.views.values()) if (v.kind === 'graph') v.view.setMasking(this.masking);
    this.updateChrome();
    this.status(this.masking ? _t('Máscara ligada: arraste um retângulo sobre os pontos (com Shift, desmascara) ou clique num ponto') : _t('Máscara desligada'));
  }

  /** Mascara (`on`) ou desmascara as células selecionadas da planilha. */
  maskSelection(on: boolean): void {
    const sel = this.sheet ? this.grid.selectedCells() : null;
    if (!sel) return this.status(_t('Selecione células'));
    if (!sel.cols.some((c) => maskWouldChange(c, sel.r0, sel.r1, on))) return this.status(on ? _t('As células selecionadas já estão mascaradas') : _t('Não há células mascaradas na seleção'));
    this.beginChange();
    for (const c of sel.cols) maskCells(c, sel.r0, sel.r1, on);
    this.changed();
    // sem tirar a seleção, um ajuste em seguida usaria só as linhas que acabaram de sair da conta
    if (on) this.grid.deselect();
    this.status(on ? _t('Células mascaradas: ficam fora dos ajustes e da estatística') : _t('Células desmascaradas'));
  }

  /** As colunas de uma curva ligada a uma planilha: a Y e todas as que definem o ponto. */
  private curveColumns(s: Series): { y: Column; all: Column[] } | null {
    const r = s.ref;
    const sheet = r && findItem(this.project, r.sheet, 'sheet');
    if (!r || !sheet) return null;
    const col = (id: string | null | undefined) => sheet.columns.find((c) => c.id === id);
    const y = col(r.y);
    if (!y) return null;
    return { y, all: [col(r.x), y, col(r.xErr), col(r.yErr)].filter((c): c is Column => !!c) };
  }

  /** Mascara (na coluna Y) ou desmascara (em todas as da curva) os pontos `points`. */
  private maskCurve(s: Series, points: number[], on: boolean): void {
    const cols = this.curveColumns(s);
    if (!cols) return;
    const rows = points.filter((i) => cols.all.some((c) => c.masked?.[i]) !== on);
    if (!rows.length) return this.status(on ? _t('Nenhum ponto novo para mascarar') : _t('Nenhum ponto mascarado ali'));
    this.beginChange();
    for (const i of rows) for (const c of on ? [cols.y] : cols.all) maskCells(c, i, i, on);
    this.pickCurve(s.id);
    this.changed();
    const n = rows.length;
    this.status(on ? _t('{0} em “{1}”', maskedCount(n, 'ponto'), s.name) : _t('{0} {1} em “{2}”', n, n === 1 ? _t('ponto desmascarado') : _t('pontos desmascarados'), s.name));
  }

  private maskableCurves(li: number): Series[] {
    const curves = this.layerOf(li)?.series.filter((s) => s.visible && this.curveColumns(s)) ?? [];
    if (!curves.length) this.status(_t('Estas curvas não vêm de uma planilha; mascare os dados de origem'));
    return curves;
  }

  /** Retângulo: vale a curva escolhida na barra (ou a primeira do painel que venha de uma planilha). */
  private maskRect(li: number, hits: Map<string, number[]>, unmask: boolean): void {
    const curves = this.maskableCurves(li);
    const picked = this.currentCurve()?.id;
    const s = curves.find((c) => c.id === picked) ?? curves[0];
    if (s) this.maskCurve(s, hits.get(s.id) ?? [], !unmask);
  }

  /** Clique: o ponto mais próximo alterna. */
  private maskPoint(li: number, near: { seriesId: string; index: number }[]): void {
    const curves = this.maskableCurves(li);
    for (const hit of near) {
      const s = curves.find((c) => c.id === hit.seriesId);
      if (!s) continue;
      const on = !this.curveColumns(s)!.all.some((c) => c.masked?.[hit.index]);
      return this.maskCurve(s, [hit.index], on);
    }
  }

  /** Desmascara a planilha ativa ou todos os dados das curvas do gráfico ativo. */
  unmaskAll(): void {
    const g = this.graphItem?.graph;
    const cols = g ? allLayers(g).flatMap((l) => l.series).flatMap((s) => this.curveColumns(s)?.all ?? []) : this.sheet?.columns ?? [];
    if (!cols.some((c) => c.masked)) return this.status(_t('Não há dados mascarados aqui'));
    this.beginChange();
    for (const c of cols) delete c.masked;
    this.changed();
    this.status(_t('Máscara retirada'));
  }

  /** Pontos mascarados no gráfico: em cinza ou escondidos (vale também na figura exportada). */
  toggleShowMasked(): void {
    const g = this.graphItem?.graph;
    if (!g) return this.status(_t('Abra um gráfico'));
    this.beginChange();
    if (g.hideMasked) delete g.hideMasked;
    else g.hideMasked = true;
    this.changed();
    this.status(g.hideMasked ? _t('Pontos mascarados escondidos neste gráfico') : _t('Pontos mascarados em cinza'));
  }

  private columnMenu(x: number, y: number): void {
    const items: MenuItem[] = [
      { label: _t('Definir como X'), action: () => this.setRole('X') },
      { label: _t('Definir como Y'), action: () => this.setRole('Y') },
      { label: _t('Definir como erro em Y (yErr)'), action: () => this.setRole('yErr') },
      { label: _t('Definir como erro em X (xErr)'), action: () => this.setRole('xErr') },
      { label: _t('Definir como rótulo'), action: () => this.setRole('L') },
      { label: _t('Desconsiderar'), action: () => this.setRole('N') },
      { label: _t('Barras de erro…'), action: () => void errorBarsCommand(this) },
      { separator: true, label: '' },
      { label: _t('Valores por fórmula…'), action: () => void this.columnFormula() },
      { label: _t('Derivada…'), action: () => void derivativeCommand(this) },
      { label: _t('Integral…'), action: () => void integralCommand(this) },
      { label: _t('Convolução…'), action: () => void convolutionCommand(this) },
      { label: _t('Propriedades da coluna…'), action: () => void this.columnProperties() },
      { label: _t('Casas decimais e algarismos…'), action: () => void this.columnFormat() },
      { label: _t('Negrito'), action: () => this.cellBold() },
      { label: _t('Cor das células…'), action: () => void this.cellColor() },
      { label: _t('Remover cor e negrito'), action: () => this.clearCellStyle() },
      { label: _t('Mascarar'), action: () => this.maskSelection(true) },
      { label: _t('Desmascarar'), action: () => this.maskSelection(false) },
      { label: this.sheet && showsSparklines(this.sheet) ? _t('Remover minigráficos') : _t('Mostrar minigráficos'), action: () => this.toggleSparklines() },
      { label: _t('Separador decimal…'), action: () => void this.decimalDialog() },
      { separator: true, label: '' },
      { label: _t('Inserir coluna antes'), action: () => this.insertColumn() },
      { label: _t('Adicionar coluna no fim'), action: () => this.addColumn() },
      { label: _t('Apagar coluna(s)'), action: () => void this.deleteColumns() },
      { separator: true, label: '' },
      { label: _t('Gráfico de dispersão'), action: () => this.plot('scatter') },
      { label: _t('Gráfico de linha'), action: () => this.plot('line') },
      { label: _t('Linha + símbolo'), action: () => this.plot('linesymbol') },
      { label: _t('Mapa de cor (X, Y, Z)…'), action: () => void this.plotMap() },
      { label: _t('Trajetória 2D (t, x, y)…'), action: () => void this.plotTrajectory() },
      { label: _t('Trajetória 3D (t, x, y, z)…'), action: () => void this.plotTrajectory(true) },
      { label: _t('Gráfico a partir de modelo…'), action: () => void newFromTemplateCommand(this) },
    ];
    contextMenu(x, y, items);
  }

  private cellMenu(x: number, y: number): void {
    contextMenu(x, y, [
      { label: _t('Recortar'), action: () => document.execCommand('cut') },
      { label: _t('Copiar'), action: () => document.execCommand('copy') },
      { label: _t('Colar'), action: () => void this.pasteFromClipboard() },
      { label: _t('Limpar'), action: () => this.grid.clearSelection() },
      { separator: true, label: '' },
      { label: _t('Mascarar'), action: () => this.maskSelection(true) },
      { label: _t('Desmascarar'), action: () => this.maskSelection(false) },
      { separator: true, label: '' },
      { label: _t('Negrito'), action: () => this.cellBold() },
      { label: _t('Cor das células…'), action: () => void this.cellColor() },
      { label: _t('Remover cor e negrito'), action: () => this.clearCellStyle() },
      { separator: true, label: '' },
      { label: _t('Casas decimais e algarismos…'), action: () => void this.columnFormat() },
    ]);
  }

  private async pasteFromClipboard(): Promise<void> {
    try {
      const t = await navigator.clipboard.readText();
      if (t) this.grid.pasteText(t);
    } catch {
      this.status(_t('Use {0} para colar', shortcut('CmdOrCtrl+V')));
    }
  }

  // ============================================================ gráficos

  /** Dados de uma curva (colunas da planilha ou dados próprios). */
  resolver(): Resolver {
    const series: Resolver = (s) => {
      if (s.data) return s.data;
      const r = s.ref;
      if (!r) return null;
      const sheet = findItem(this.project, r.sheet, 'sheet');
      const col = (id: string | null | undefined) => (id ? sheet?.columns.find((c) => c.id === id) : undefined);
      const y = col(r.y);
      if (!sheet || !y) return null;
      const xc = col(r.x);
      const x = xc ? xc.values : y.values.map((_, i) => i + 1);
      const masked = rowMask(y.values.length, xc, y, col(r.xErr), col(r.yErr));
      return { x, y: y.values, yErr: col(r.yErr)?.values ?? null, xErr: col(r.xErr)?.values ?? null, t: col(s.trajectory?.t)?.values ?? null, z: col(r.z)?.values ?? null, masked };
    };
    // o mesmo objeto para o mesmo mapa: o desenho monta a grade uma vez só
    const maps = new Map<string, MapData | null>();
    series.map = ({ ref, matrix }) => {
      const key = [ref.sheet, ref.x, ref.y, ref.z, matrix?.sheet ?? ''].join(' ');
      let d = maps.get(key);
      if (d === undefined) {
        if (matrix) {
          // matriz do projeto: a grade sai direto da aba, com as coordenadas dela
          const m = matrixTab(findItem(this.project, ref.sheet, 'matrix'), matrix.sheet);
          try { d = m ? { x: [], y: [], z: [], grid: matrixToGrid(m) } : null; } catch { d = null; }
        } else {
          const sheet = findItem(this.project, ref.sheet, 'sheet');
          const [x, y, z] = [ref.x, ref.y, ref.z].map((id) => sheet?.columns.find((c) => c.id === id)?.values);
          d = x && y && z ? { x, y, z } : null;
        }
        maps.set(key, d);
      }
      return d;
    };
    return series;
  }

  // ============================================================ mapas de cor

  /** Com um gráfico de mapa em foco, abre as cores dele; numa planilha ou matriz, cria um mapa. */
  async plotMap(): Promise<void> {
    const gi = this.graphItem;
    if (gi) {
      const li = allLayers(gi.graph).findIndex((l) => l.map);
      if (li >= 0) return this.mapDialog(li);
      void showError(_t('Este gráfico não é um mapa. Escolha uma planilha com colunas X, Y e Z, ou uma matriz.'));
      return;
    }
    const mx = this.matrix;
    if (mx) return this.plotMatrixMap(mx, this.matrixSheet ?? mx.sheets[0]);
    const s = this.sheet;
    if (!s || s.columns.length < 3) { void showError(_t('O mapa precisa de uma planilha com três colunas (X, Y e Z) ou de uma matriz (Matriz ▸ Converter planilha em matriz).')); return; }
    // três ou mais colunas selecionadas: as três primeiras; senão, as três primeiras com dados
    const picked = this.grid.selectedColumns();
    const filled = s.columns.filter((c) => c.values.some(Number.isFinite));
    const cols = picked.length >= 3 ? picked : filled.length >= 3 ? filled : s.columns;
    const start = newColorMap({ sheet: s.id, x: cols[0].id, y: cols[1].id, z: cols[2].id });
    const map = await this.askMap(_t('Mapa de cor'), s, start);
    if (!map) return;
    const col = (id: string) => s.columns.find((c) => c.id === id)!;
    this.beginChange();
    const g = newGraph(uid(this.project, 'l'));
    Object.assign(g, { width: 600, height: 480 });
    const layer = g.layers[0];
    if (!map.bar.title) map.bar.title = columnTitle(col(map.ref.z));
    setLayerMap(layer, map);
    layer.xAxis.title = columnTitle(col(map.ref.x));
    layer.yAxis.title = columnTitle(col(map.ref.y));
    this.styleNewGraph(g);
    this.add({ kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, _t('Mapa')), graph: g });
    this.changed();
  }

  /** Mapa de cor de uma aba da matriz, com as coordenadas dela; uma célula por ponto. */
  private async plotMatrixMap(mx: MatrixItem, tab: MatrixSheet): Promise<void> {
    const start: ColorMap = { ...newColorMap({ sheet: mx.id, x: '', y: '', z: '' }), matrix: { sheet: tab.id }, smooth: false };
    const map = await this.askMap(_t('Mapa de cor da matriz'), mx, start);
    if (!map) return;
    this.beginChange();
    this.add(this.matrixMapGraph(mx, matrixTab(mx, map.matrix!.sheet)!, map));
    this.changed();
  }

  async mapDialog(li: number): Promise<void> {
    const gid = this.graphItem?.id, first = this.layerOf(li);
    if (!gid || !first?.map) return;
    if (!this.mapSource(first.map)) { void showError(_t('{0} dos dados deste mapa não existe mais.', first.map.matrix ? _t('A matriz') : _t('A planilha'))); return; }
    const at = () => {
      const l = this.findLayer(gid, first.id)?.l;
      const m = l?.map, s = m && this.mapSource(m);
      return l && m && s ? { l, m, s } : null;
    };
    await this.edit({
      title: _t('Cores do mapa'), owner: gid,
      fields: () => { const t = at(); return t && this.mapFields(t.s, t.m, false); },
      validate: (v) => this.mapProblem(at()!.s, v),
      apply: (v) => {
        const { l, m: old, s } = at()!;
        const map = this.mapFrom(s, v);
        if (s.kind === 'matrix') {
          // outra aba: o título da barra que era o da aba antiga acompanha
          const name = (id?: string) => { const t = matrixTab(s, id); return t ? matrixTitle(t) : ''; };
          if (map.bar.title === name(old.matrix?.sheet)) map.bar.title = name(map.matrix?.sheet);
          l.map = map;
          return;
        }
        // colunas trocadas: os títulos que ainda eram os das colunas antigas acompanham
        const title = (id: string) => { const c = s.columns.find((q) => q.id === id); return c ? columnTitle(c) : ''; };
        if (l.xAxis.title === title(old.ref.x)) l.xAxis.title = title(map.ref.x);
        if (l.yAxis.title === title(old.ref.y)) l.yAxis.title = title(map.ref.y);
        if (map.bar.title === title(old.ref.z)) map.bar.title = title(map.ref.z);
        l.map = map;
      },
    });
  }

  /** Planilha ou matriz de onde vêm os dados do mapa. */
  private mapSource(m: ColorMap): Sheet | MatrixItem | undefined {
    return m.matrix ? findItem(this.project, m.ref.sheet, 'matrix') : findItem(this.project, m.ref.sheet, 'sheet');
  }

  /** Pergunta as colunas (ou a aba da matriz) e as cores de um mapa novo. */
  private async askMap(heading: string, s: Sheet | MatrixItem, m: ColorMap): Promise<ColorMap | null> {
    const v = await formDialog(heading, this.mapFields(s, m, true), {
      remember: { id: 'map', keys: ['palette', 'reverse', 'scale', 'levels', 'smooth', 'bar'] },
      validate: (vv) => this.mapProblem(s, vv),
    });
    return v && this.mapFrom(s, v);
  }

  private mapFields(s: Sheet | MatrixItem, m: ColorMap, creating: boolean): Field[] {
    const data: Field[] = s.kind === 'matrix' ? [
      { kind: 'select', key: 'tab', label: _t('Aba da matriz'), value: matrixTab(s, m.matrix?.sheet)?.id ?? s.sheets[0].id, options: s.sheets.map((t) => [t.id, `${t.name} (${t.rows} × ${t.cols})`]) },
      { kind: 'note', label: _t('As coordenadas x e y são as da matriz: mude-as em Matriz ▸ Dimensões e coordenadas.') },
    ] : (() => {
      const columns = s.columns.map((c): [string, string] => [c.id, c.longName ? `${c.name} (${c.longName})` : c.name]);
      return [
        { kind: 'select', key: 'x', label: 'X', value: m.ref.x, options: columns },
        { kind: 'select', key: 'y', label: 'Y', value: m.ref.y, options: columns },
        { kind: 'select', key: 'z', label: _t('Z (cor)'), value: m.ref.z, options: columns },
      ] as Field[];
    })();
    return [
      ...data,
      { kind: 'heading', label: _t('Cores') },
      { kind: 'select', key: 'palette', label: _t('Paleta'), value: m.palette, options: Object.entries(PALETTE_LABEL) },
      { kind: 'check', key: 'reverse', label: _t('Inverter a paleta'), value: !!m.reverse },
      { kind: 'select', key: 'scale', label: _t('Escala'), value: m.scale, options: [['linear', _t('Linear')], ['log', _t('Logarítmica')]] },
      { kind: 'number', key: 'min', label: _t('Z de'), value: m.min },
      { kind: 'number', key: 'max', label: _t('Z até'), value: m.max },
      { kind: 'number', key: 'levels', label: _t('Faixas de cor'), value: m.levels || null, placeholder: _t('contínuo') },
      { kind: 'select', key: 'smooth', label: _t('Entre os pontos'), value: m.smooth ? 'smooth' : 'cells', options: [['smooth', _t('Cores interpoladas')], ['cells', _t('Uma célula por ponto')]] },
      { kind: 'heading', label: _t('Barra de cores') },
      { kind: 'check', key: 'bar', label: _t('Mostrar a barra de cores'), value: m.bar.show },
      { kind: 'text', key: 'barTitle', label: _t('Título da barra'), value: m.bar.title, hint: creating ? (s.kind === 'matrix' ? _t('vazio = o nome da aba') : _t('vazio = o nome da coluna Z')) : _t('vazio = sem título') },
    ];
  }

  private mapProblem(s: Sheet | MatrixItem, v: Values): string | null {
    if (s.kind === 'sheet' && new Set([v.x, v.y, v.z]).size < 3) return _t('Escolha três colunas diferentes.');
    const min = v.min as number | null, max = v.max as number | null, n = v.levels as number | null;
    if (min !== null && max !== null && !(max > min)) return _t('“Z até” deve ser maior que “Z de”.');
    if (v.scale === 'log' && ((min !== null && min <= 0) || (max !== null && max <= 0))) return _t('Na escala logarítmica os limites devem ser positivos.');
    if (n !== null && n !== 0 && !(Number.isInteger(n) && n >= 2 && n <= MAX_LEVELS)) return _t('Faixas de cor: de 2 a {0}, ou vazio para contínuo.', MAX_LEVELS);
    try {
      if (s.kind === 'matrix') matrixToGrid(matrixTab(s, String(v.tab))!);
      else {
        const values = (id: string) => s.columns.find((c) => c.id === id)?.values ?? [];
        buildGrid(values(String(v.x)), values(String(v.y)), values(String(v.z)));
      }
    } catch (e) { return _t('Não dá para montar o mapa: {0}.', (e as Error).message); }
    return null;
  }

  private mapFrom(s: Sheet | MatrixItem, v: Values): ColorMap {
    const matrix = s.kind === 'matrix';
    return {
      ref: matrix ? { sheet: s.id, x: '', y: '', z: '' } : { sheet: s.id, x: String(v.x), y: String(v.y), z: String(v.z) },
      ...(matrix ? { matrix: { sheet: String(v.tab) } } : {}),
      palette: v.palette as PaletteName,
      ...(v.reverse ? { reverse: true } : {}),
      min: v.min as number | null, max: v.max as number | null,
      scale: v.scale as ColorMap['scale'],
      levels: (v.levels as number | null) ?? 0,
      smooth: v.smooth === 'smooth',
      bar: { show: !!v.bar, title: String(v.barTitle).trim() },
    };
  }

  // ============================================================ matrizes

  /**
   * Gráfico do mapa de cor de uma aba de matriz: mesma escala em x e y (como uma imagem), títulos dos
   * eixos com a unidade da matriz e o da barra com o que os valores são.
   */
  matrixMapGraph(mx: MatrixItem, m: MatrixSheet, map: ColorMap): GraphItem {
    const g = newGraph(uid(this.project, 'l'));
    const aspect = Math.abs(m.x2 - m.x1) / Math.max(1e-300, Math.abs(m.y2 - m.y1)) || m.cols / m.rows;
    const h = Math.round(Math.min(760, Math.max(320, 130 + 470 / Math.max(0.3, aspect))));
    Object.assign(g, { width: 640, height: h });
    if (!map.bar.title) map.bar.title = matrixTitle(m);
    const layer = g.layers[0];
    setLayerMap(layer, map);
    layer.equalScale = true;
    const u = m.xyUnits ? ` (${m.xyUnits})` : '';
    layer.xAxis.title = `x${u}`;
    layer.yAxis.title = `y${u}`;
    this.styleNewGraph(g);
    return { kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, mx.sheets.length > 1 ? _t('Mapa {0} {1}', mx.name, m.name) : _t('Mapa {0}', mx.name)), graph: g };
  }

  /** Matriz ▸ Nova matriz: pergunta o tamanho e cria uma, vazia. */
  async newMatrixCmd(): Promise<void> {
    const v = await formDialog(_t('Nova matriz'), [
      { kind: 'number', key: 'rows', label: _t('Linhas'), value: 32 },
      { kind: 'number', key: 'cols', label: _t('Colunas'), value: 32 },
    ], { remember: { id: 'new-matrix', keys: ['rows', 'cols'] }, validate: (q) => sizeProblem(q.rows, q.cols) });
    if (!v) return;
    this.beginChange();
    this.add(newMatrix(this.project, _t('Matriz'), v.rows as number, v.cols as number));
    this.changed();
  }

  /** A matriz ativa e a aba mostrada; sem matriz, avisa. */
  private activeMatrix(): { mx: MatrixItem; m: MatrixSheet } | null {
    const mx = this.matrix, m = this.matrixSheet;
    if (!mx || !m) { void showError(_t('Escolha uma matriz (por exemplo, de uma imagem importada).')); return null; }
    return { mx, m };
  }

  /** Matriz ▸ Dimensões e coordenadas: linhas, colunas, x e y das bordas, nomes e unidades da aba. */
  async matrixDims(): Promise<void> {
    const a = this.activeMatrix();
    if (!a) return;
    const { mx } = a;
    const tab = a.m.id;
    const cur = () => matrixTab(findItem(this.project, mx.id, 'matrix'), tab);
    await this.edit({
      title: _t('Dimensões e coordenadas'), owner: mx.id,
      fields: () => {
        const m = cur();
        return m ? [
          { kind: 'note', label: _t('Aba {0}. A linha 1 é a de cima; no mapa de cor ela fica no alto.', m.name) },
          { kind: 'number', key: 'rows', label: _t('Linhas'), value: m.rows },
          { kind: 'number', key: 'cols', label: _t('Colunas'), value: m.cols },
          { kind: 'heading', label: _t('Coordenadas') },
          { kind: 'number', key: 'x1', label: _t('x da primeira coluna'), value: m.x1 },
          { kind: 'number', key: 'x2', label: _t('x da última coluna'), value: m.x2 },
          { kind: 'number', key: 'y1', label: _t('y da linha de baixo (a última)'), value: m.y1 },
          { kind: 'number', key: 'y2', label: _t('y da linha de cima (a primeira)'), value: m.y2 },
          { kind: 'text', key: 'xyUnits', label: _t('Unidade de x e y'), value: m.xyUnits },
          { kind: 'heading', label: _t('Valores') },
          { kind: 'text', key: 'longName', label: _t('O que são'), value: m.longName, hint: _t('título da barra de cores') },
          { kind: 'text', key: 'units', label: _t('Unidade'), value: m.units },
          { kind: 'text', key: 'comment', label: _t('Comentário'), value: m.comment },
        ] as Field[] : null;
      },
      validate: (v) => sizeProblem(v.rows, v.cols) ?? coordsProblem({ x1: v.x1 as number, x2: v.x2 as number, y1: v.y1 as number, y2: v.y2 as number }, v.rows as number, v.cols as number),
      apply: (v) => {
        const m = cur()!;
        const axis = (c: string, u: string) => `${c}${u ? ` (${u})` : ''}`;
        const before = { x: axis('x', m.xyUnits), y: axis('y', m.xyUnits), bar: matrixTitle(m) };
        if (v.rows !== m.rows || v.cols !== m.cols) resizeMatrix(m, v.rows as number, v.cols as number);
        Object.assign(m, { x1: v.x1, x2: v.x2, y1: v.y1, y2: v.y2 });
        for (const k of ['xyUnits', 'longName', 'units', 'comment'] as const) m[k] = String(v[k]).trim();
        // nos mapas desta aba, os títulos que ainda eram os automáticos acompanham a unidade e o nome
        for (const g of this.project.items) {
          if (g.kind !== 'graph') continue;
          for (const l of allLayers(g.graph)) {
            if (l.map?.ref.sheet !== mx.id || matrixTab(findItem(this.project, mx.id, 'matrix'), l.map.matrix?.sheet) !== m) continue;
            if (l.xAxis.title === before.x) l.xAxis.title = axis('x', m.xyUnits);
            if (l.yAxis.title === before.y) l.yAxis.title = axis('y', m.xyUnits);
            if (l.map.bar.title === before.bar) l.map.bar.title = matrixTitle(m);
          }
        }
      },
    });
  }

  /** Transpõe ou espelha a aba mostrada da matriz. */
  matrixReshape(op: 'transpose' | 'flip-v' | 'flip-h'): void {
    const a = this.activeMatrix();
    if (!a) return;
    this.beginChange();
    const m = matrixTab(this.matrix, a.m.id)!;
    if (op === 'transpose') transposeMatrix(m); else flipMatrix(m, op === 'flip-v' ? 'v' : 'h');
    this.changed();
  }

  /** A aba mostrada da matriz numa planilha nova: as colunas como estão, ou três colunas X, Y, Z. */
  matrixToSheet(xyz: boolean): void {
    const a = this.activeMatrix();
    if (!a) return;
    const { mx, m } = a;
    this.beginChange();
    const s: Sheet = { kind: 'sheet', id: uid(this.project, 's'), name: uniqueName(this.project, `${mx.name} ${m.name}${xyz ? ' XYZ' : ''}`), columns: [], source: mx.id };
    const u = m.xyUnits;
    if (xyz) {
      const d = matrixToXYZ(m);
      const add = (role: Role, values: number[], longName: string, units: string) => { const c = newColumn(this.project, s, role, values); Object.assign(c, { longName, units }); s.columns.push(c); };
      add('X', d.x, 'x', u);
      add('Y', d.y, 'y', u);
      add('Y', d.z, m.longName || 'z', m.units);
    } else {
      for (const values of columnsOfMatrix(m)) s.columns.push(newColumn(this.project, s, 'Y', values));
      s.sparklines = false;
      s.columns[0].comment = _t('Aba {0} da matriz {1}: cada coluna da matriz é uma coluna; a linha 1 é a de cima.', m.name, mx.name);
    }
    this.add(s);
    this.changed();
    this.status(xyz ? _t('{0} pontos (x, y, z) em {1}', s.columns[0].values.length, s.name) : _t('{0} colunas em {1}', m.cols, s.name));
  }

  /** A planilha ativa vira uma matriz: as colunas selecionadas (duas ou mais) ou todas, menos as de rótulo. */
  sheetToMatrix(): void {
    const s = this.sheet;
    if (!s) { void showError(_t('Escolha uma planilha para converter em matriz.')); return; }
    const picked = this.grid.selectedColumns().filter((c) => c.role !== 'L');
    const cols = (picked.length >= 2 ? picked : s.columns.filter((c) => c.role !== 'L')).map((c) => c.values);
    const rows = Math.max(0, ...cols.map((c) => c.length));
    if (!cols.length || !rows) { void showError(_t('A planilha não tem valores para virar matriz.')); return; }
    if (rows * cols.length > MAX_MATRIX_CELLS) { void showError(_t('A matriz teria {0} × {1} células; o limite é de 4 milhões.', rows, cols.length)); return; }
    this.beginChange();
    const mx = newMatrix(this.project, s.name);
    mx.sheets = [matrixFromColumns(uid(this.project, 'n'), 'M1', cols)];
    mx.source = s.id;
    this.add(mx);
    this.changed();
  }

  /** Menu das células de uma matriz. */
  private matrixMenu(x: number, y: number): void {
    const v = this.matrixView;
    const image = v?.mode === 'image';
    contextMenu(x, y, [
      ...(!image ? [
        { label: _t('Copiar'), action: () => void navigator.clipboard.writeText(v?.selectionText() ?? '') },
        { label: _t('Colar'), action: () => void navigator.clipboard.readText().then((t) => t && v?.pasteText(t)) },
        { label: _t('Esvaziar células'), action: () => v?.clear() },
        { separator: true, label: '' },
      ] : []),
      { label: _t('Dimensões e coordenadas…'), action: () => void this.matrixDims() },
      { label: _t('Mapa de cor…'), action: () => void this.plotMap() },
      { label: image ? _t('Ver os números') : _t('Ver como imagem'), action: () => v?.setMode(image ? 'numbers' : 'image') },
      { separator: true, label: '' },
      { label: _t('Transpor'), action: () => this.matrixReshape('transpose') },
      { label: _t('Espelhar de cima para baixo'), action: () => this.matrixReshape('flip-v') },
      { label: _t('Espelhar da esquerda para a direita'), action: () => this.matrixReshape('flip-h') },
      { separator: true, label: '' },
      { label: _t('Converter em planilha (colunas)'), action: () => this.matrixToSheet(false) },
      { label: _t('Converter em planilha X, Y, Z'), action: () => this.matrixToSheet(true) },
    ]);
  }

  // ============================================================ trajetórias

  /** Com um gráfico em foco, abre a trajetória dele; numa planilha, cria uma (no plano ou em 3D). */
  async plotTrajectory(three = false): Promise<void> {
    const gi = this.graphItem;
    if (gi) {
      const layers = allLayers(gi.graph);
      const li = layers.findIndex((l) => !!l.view3d === three && l.series.some((s) => s.trajectory));
      if (li >= 0) return this.trajectoryDialog(li, layers[li].series.find((s) => s.trajectory)!.id);
      void showError(three
        ? _t('Este gráfico não tem trajetória 3D. Escolha uma planilha com as colunas x, y e z.')
        : _t('Este gráfico não tem trajetória 2D. Escolha uma planilha, ou clique com o botão direito numa curva e escolha “Trajetória…”.'));
      return;
    }
    const s = this.sheet;
    if (!s || s.columns.length < (three ? 3 : 2)) {
      void showError(three
        ? _t('A trajetória 3D precisa de uma planilha com as colunas x, y e z (e, de preferência, o tempo).')
        : _t('A trajetória precisa de uma planilha com as colunas x e y (e, de preferência, o tempo).'));
      return;
    }
    // colunas selecionadas: uma a mais que as coordenadas = t primeiro; senão, o tempo é sugerido
    const picked = this.grid.selectedColumns();
    const chosen = picked.length >= (three ? 3 : 2) ? picked : [];
    const start = three ? trajectoryColumns3(s, chosen) : { ...trajectoryColumns(s, chosen), z: undefined };
    const r = await this.askTrajectory(three ? _t('Trajetória 3D') : _t('Trajetória'), s, {
      x: start.x.id, y: start.y.id, z: start.z?.id, equal: !start.z || sameUnits([start.x, start.y, start.z]), shadows: false, width: 2,
      trajectory: { t: start.t?.id ?? null, color: { palette: 'viridis', min: null, max: null, bar: true, title: '' }, ends: true, arrows: 3 },
    });
    if (!r) return;
    const col = (id: string) => s.columns.find((c) => c.id === id)!;
    this.beginChange();
    const g = newGraph(uid(this.project, 'l'));
    Object.assign(g, three ? { width: 640, height: 520 } : { width: 600, height: 480 });
    const layer = g.layers[0];
    const se = defaultSeries(uid(this.project, 'r'), three ? s.name : col(r.y).longName || col(r.y).name, 'line', 0);
    Object.assign(se, { ref: { sheet: s.id, x: r.x, y: r.y, ...(r.z ? { z: r.z } : {}) }, lineWidth: r.width, symbolSize: 9, trajectory: r.trajectory });
    layer.series = [se];
    layer.xAxis.title = columnTitle(col(r.x));
    layer.yAxis.title = columnTitle(col(r.y));
    layer.legend.show = false;
    if (r.z) setLayer3d(layer, columnTitle(col(r.z)));
    if (r.equal) layer.equalScale = true;
    if (r.shadows) layer.view3d!.shadows = true;
    this.styleNewGraph(g);
    this.add({ kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, three ? _t('Trajetória 3D') : _t('Trajetória')), graph: g });
    this.changed();
  }

  /** Trajetória de uma curva que já está no gráfico (cria, se ela ainda não é uma). */
  async trajectoryDialog(li: number, id: string): Promise<void> {
    const gid = this.graphItem?.id;
    const ref = this.layerOf(li)?.series.find((q) => q.id === id)?.ref;
    if (!gid || !ref) { void showError(_t('Só curvas ligadas a uma planilha podem virar trajetória.')); return; }
    if (!findItem(this.project, ref.sheet, 'sheet')) { void showError(_t('A planilha dos dados desta curva não existe mais.')); return; }
    const at = () => {
      const t = this.findSeries(gid, id);
      const r = t?.s.ref, sheet = r && findItem(this.project, r.sheet, 'sheet');
      return t && r && sheet ? { l: t.l, se: t.s, ref: r, sheet } : null;
    };
    /** O que a janela mostra: a trajetória da curva ou, se ainda não é uma, a sugerida. */
    const choice = ({ l, se, ref: r, sheet: s }: NonNullable<ReturnType<typeof at>>): TrajectoryChoice => {
      const three = !!l.view3d;
      const old = se.trajectory;
      let start = { x: r.x ?? s.columns[0].id, y: r.y, z: three ? r.z : undefined, t: old?.t ?? null };
      if (!old && s.columns.length >= 2) {
        // curva comum virando trajetória: se o X dela é a primeira coluna (e sobram outras), é o tempo
        const filled = s.columns.filter((c) => c.values.some(Number.isFinite));
        const own = [r.x, r.y, ...(three ? [r.z] : [])].map((cid) => s.columns.find((c) => c.id === cid));
        const preferred = own.filter((c, i): c is Column => !!c && !(i === 0 && filled.length > own.length && c === filled[0]));
        const g = three ? trajectoryColumns3(s, preferred, true) : { ...trajectoryColumns(s, preferred, true), z: undefined };
        start = { x: g.x.id, y: g.y.id, z: g.z?.id, t: g.t?.id ?? null };
      }
      return {
        x: start.x, y: start.y, z: start.z, equal: old || three ? !!l.equalScale : true, shadows: !!l.view3d?.shadows, width: se.lineWidth,
        trajectory: old ?? { t: start.t, color: { palette: 'viridis', min: null, max: null, bar: true, title: '' }, ends: true, arrows: 3 },
      };
    };
    const first = at()!;
    await this.edit({
      title: first.l.view3d ? _t('Trajetória 3D') : _t('Trajetória'), owner: gid,
      creating: !first.se.trajectory,
      fields: () => { const t = at(); return t && this.trajectoryFields(t.sheet, choice(t), !t.se.trajectory); },
      validate: (v) => this.trajectoryProblem(!!at()!.l.view3d, v),
      apply: (v) => {
        const t = at()!;
        const { l, se, ref: dref, sheet: s } = t;
        const r = this.trajectoryFrom(s, choice(t), v, !se.trajectory);
        // colunas trocadas: os títulos que ainda eram os das colunas antigas acompanham
        const title = (cid: string | null | undefined) => { const c = s.columns.find((q) => q.id === cid); return c ? columnTitle(c) : ''; };
        if (l.xAxis.title === title(dref.x)) l.xAxis.title = title(r.x);
        if (l.yAxis.title === title(dref.y)) l.yAxis.title = title(r.y);
        if (l.view3d && l.view3d.zAxis.title === title(dref.z)) l.view3d.zAxis.title = title(r.z);
        if (r.x !== dref.x) dref.xErr = null;
        if (r.y !== dref.y) dref.yErr = null;
        Object.assign(dref, { x: r.x, y: r.y, ...(r.z ? { z: r.z } : {}) });
        se.trajectory = r.trajectory;
        se.lineWidth = r.width;
        if (se.kind === 'bar') se.kind = 'line';
        if (r.equal) l.equalScale = true; else delete l.equalScale;
        if (l.view3d) { if (r.shadows) l.view3d.shadows = true; else delete l.view3d.shadows; }
      },
    });
  }

  /** Nova vista (graus) da camada 3D. */
  rotateView(li: number, azimuth: number, elevation: number): void {
    const v = this.layerOf(li)?.view3d;
    if (!v) return;
    this.beginChange();
    Object.assign(v, { azimuth, elevation });
    this.changed();
  }

  /** Ângulos da vista digitados, mesma escala e sombras. */
  async viewDialog(li: number): Promise<void> {
    const gid = this.graphItem?.id, first = this.layerOf(li);
    if (!gid || !first?.view3d) return;
    const at = () => { const l = this.findLayer(gid, first.id)?.l; return l?.view3d ? { l, view: l.view3d } : null; };
    await this.edit({
      title: _t('Vista 3D'), owner: gid,
      fields: () => {
        const t = at();
        return t && [
          { kind: 'number', key: 'azimuth', label: _t('Azimute (°)'), value: Math.round(t.view.azimuth * 10) / 10, hint: _t('giro em torno de z; 0 = de frente') },
          { kind: 'number', key: 'elevation', label: _t('Elevação (°)'), value: Math.round(t.view.elevation * 10) / 10, hint: _t('0 = de lado; 90 = de cima; −90 = de baixo') },
          { kind: 'check', key: 'equal', label: _t('Mesma escala nos três eixos'), value: !!t.l.equalScale },
          { kind: 'check', key: 'shadows', label: _t('Sombras da curva nas faces do fundo'), value: !!t.view.shadows },
        ];
      },
      validate: (v) => {
        if (v.azimuth === null || v.elevation === null) return _t('Informe o azimute e a elevação.');
        if (Math.abs(v.elevation as number) > 90) return _t('A elevação vai de −90 a 90.');
        return null;
      },
      apply: (v, touched) => {
        const { l, view } = at()!;
        if (touched.has('azimuth') || touched.has('elevation')) Object.assign(view, normalizeView(v.azimuth as number, v.elevation as number));
        if (v.equal) l.equalScale = true; else delete l.equalScale;
        if (v.shadows) view.shadows = true; else delete view.shadows;
      },
    });
  }

  toggleShadows(li: number): void {
    const v = this.layerOf(li)?.view3d;
    if (!v) return;
    this.beginChange();
    if (v.shadows) delete v.shadows; else v.shadows = true;
    this.changed();
  }

  /** Há uma vista 3D no gráfico em foco? Se há, avisa que `what` não vale nela. */
  private refuse3d(what: string): boolean {
    if (!this.graphItem?.graph.layers.some((l) => l.view3d)) return false;
    void showError(_t('{0} não vale num gráfico 3D.', what));
    return true;
  }

  /** Acrescenta ao gráfico 3D `gi` uma trajetória com as colunas da planilha em foco. */
  private addTrajectory3d(gi: GraphItem, kind: SeriesKind, from: { sheet: Sheet | undefined; picked: Column[] }): void {
    const s = from.sheet;
    const layer = gi.graph.layers[0];
    if (!s || s.columns.length < 3) { void showError(_t('A trajetória 3D precisa de uma planilha com as colunas x, y e z.')); return; }
    const { t, x, y, z } = trajectoryColumns3(s, from.picked.length >= 3 ? from.picked : []);
    this.beginChange();
    const se = defaultSeries(uid(this.project, 'r'), s.name, kind === 'bar' ? 'line' : kind, layer.series.length);
    // cor própria (sem a escala do tempo), para distinguir das que já estão na caixa
    Object.assign(se, { ref: { sheet: s.id, x: x.id, y: y.id, z: z.id }, lineWidth: 2, trajectory: { t: t?.id ?? null, ends: true, arrows: 3 } });
    if (se.color === '#000000') se.color = PALETTE[1];
    layer.series.push(se);
    layer.legend.show = true;
    this.current = gi.id;
    this.changed();
  }

  removeTrajectory(li: number, id: string): void {
    const se = this.layerOf(li)?.series.find((q) => q.id === id);
    if (!se?.trajectory) return;
    this.beginChange();
    delete se.trajectory;
    this.changed();
  }

  toggleEqualScale(li: number): void {
    const l = this.layerOf(li);
    if (!l) return;
    this.beginChange();
    if (l.equalScale) delete l.equalScale; else l.equalScale = true;
    this.changed();
    const g = this.graphItem!.graph;
    if (l.equalScale && (l.xAxis.scale === 'log' || l.yAxis.scale === 'log' || (li < g.layers.length && panelSpec(g)?.shareX))) {
      this.status(_t('A mesma escala não vale com eixo logarítmico nem em painéis com o eixo X comum'));
    }
  }

  /** Pergunta as colunas e o aspecto de uma trajetória nova. */
  private async askTrajectory(heading: string, s: Sheet, init: TrajectoryChoice): Promise<TrajectoryChoice | null> {
    const three = init.z !== undefined;
    const v = await formDialog(heading, this.trajectoryFields(s, init, true), {
      remember: { id: three ? 'trajectory3d' : 'trajectory', keys: [three ? 'shadows' : 'equal', 'width', 'ends', 'arrows', 'color', 'palette', 'reverse', 'bar'] },
      validate: (vv) => this.trajectoryProblem(three, vv),
    });
    return v && this.trajectoryFrom(s, init, v, true);
  }

  private trajectoryFields(s: Sheet, init: TrajectoryChoice, creating: boolean): Field[] {
    const three = init.z !== undefined;
    const columns = s.columns.map((c): [string, string] => [c.id, c.longName ? `${c.name} (${c.longName})` : c.name]);
    const tr = init.trajectory;
    const c: TimeColor = tr.color ?? { palette: 'viridis', min: null, max: null, bar: true, title: '' };
    return [
      { kind: 'select', key: 'x', label: 'x', value: init.x, options: columns },
      { kind: 'select', key: 'y', label: 'y', value: init.y, options: columns },
      ...(three ? [{ kind: 'select', key: 'z', label: 'z', value: init.z!, options: columns } as Field] : []),
      { kind: 'select', key: 't', label: _t('Tempo (t)'), value: tr.t ?? '', options: [['', _t('Número da linha')], ...columns] },
      { kind: 'note', label: _t('Os pontos são ligados na ordem das linhas; uma linha vazia separa trechos.') },
      { kind: 'check', key: 'equal', label: three ? _t('Mesma escala nos três eixos') : _t('Mesma escala em x e y'), value: init.equal },
      ...(three ? [{ kind: 'check', key: 'shadows', label: _t('Sombras da curva nas faces do fundo'), value: init.shadows } as Field] : []),
      { kind: 'number', key: 'width', label: _t('Espessura da linha'), value: init.width },
      { kind: 'heading', label: _t('Sentido') },
      { kind: 'check', key: 'ends', label: _t('Marcar o começo (círculo) e o fim (quadrado)'), value: tr.ends },
      { kind: 'number', key: 'arrows', label: _t('Setas de sentido'), value: tr.arrows || null, placeholder: _t('nenhuma') },
      { kind: 'heading', label: _t('Cor segundo o tempo') },
      { kind: 'check', key: 'color', label: _t('Colorir a curva segundo t'), value: !!tr.color },
      { kind: 'select', key: 'palette', label: _t('Paleta'), value: c.palette, options: Object.entries(PALETTE_LABEL) },
      { kind: 'check', key: 'reverse', label: _t('Inverter a paleta'), value: !!c.reverse },
      { kind: 'number', key: 'min', label: _t('t de'), value: c.min },
      { kind: 'number', key: 'max', label: _t('t até'), value: c.max },
      { kind: 'check', key: 'bar', label: _t('Mostrar a barra de cores'), value: c.bar },
      { kind: 'text', key: 'barTitle', label: _t('Título da barra'), value: c.title, hint: creating || !tr.color ? _t('vazio = o nome da coluna do tempo') : _t('vazio = sem título') },
    ];
  }

  private trajectoryProblem(three: boolean, v: Values): string | null {
    if (v.x === v.y || (three && (v.z === v.x || v.z === v.y))) return three ? _t('Escolha colunas diferentes para x, y e z.') : _t('Escolha colunas diferentes para x e y.');
    const w = v.width as number | null, n = v.arrows as number | null;
    const min = v.min as number | null, max = v.max as number | null;
    if (w === null || !(w > 0)) return _t('A espessura da linha deve ser positiva.');
    if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 50)) return _t('Setas de sentido: de 0 a 50.');
    if (min !== null && max !== null && !(max > min)) return _t('“t até” deve ser maior que “t de”.');
    return null;
  }

  private trajectoryFrom(s: Sheet, init: TrajectoryChoice, v: Values, creating: boolean): TrajectoryChoice {
    const three = init.z !== undefined;
    const tr = init.trajectory;
    const t = String(v.t) || null;
    const timeName = (id: string | null) => { const q = id ? s.columns.find((c) => c.id === id) : undefined; return q ? columnTitle(q) : _t('Linha##row'); };
    let barTitle = String(v.barTitle).trim();
    // título automático: na criação, ou se ainda era o da coluna antiga
    if ((!barTitle && (creating || !tr.color)) || (tr.color && barTitle === timeName(tr.t))) barTitle = timeName(t);
    return {
      x: String(v.x), y: String(v.y), ...(three ? { z: String(v.z) } : {}), equal: !!v.equal, shadows: !!v.shadows, width: v.width as number,
      trajectory: {
        t, ends: !!v.ends, arrows: (v.arrows as number | null) ?? 0,
        ...(v.color ? { color: {
          palette: v.palette as PaletteName, ...(v.reverse ? { reverse: true } : {}),
          min: v.min as number | null, max: v.max as number | null, bar: !!v.bar, title: barTitle,
        } } : {}),
      },
    };
  }

  /** A planilha em foco e as colunas selecionadas nela. */
  private selection(): { sheet: Sheet | undefined; picked: Column[] } {
    return { sheet: this.sheet, picked: this.grid.selectedColumns() };
  }

  /** Curvas para as colunas Y selecionadas (com X e erros associados). */
  private seriesFromSelection(kind: SeriesKind, start: number, from = this.selection()): { series: Series[]; xCol: Column | null } | null {
    const s = from.sheet;
    if (!s) return null;
    const ys = selectedY(s, from.picked);
    if (ys.length === 0) { void showError(_t('Selecione uma ou mais colunas Y para fazer o gráfico.')); return null; }
    const series = ys.map((y, k) => {
      const x = xFor(s, y);
      const se = defaultSeries(uid(this.project, 'r'), y.longName || y.name, kind, start + k);
      se.ref = { sheet: s.id, x: x?.id ?? null, y: y.id, yErr: errFor(s, y, 'yErr')?.id ?? null, xErr: errFor(s, y, 'xErr')?.id ?? null };
      return se;
    });
    return { series, xCol: xFor(s, ys[0]) };
  }

  /** Com um gráfico em foco, troca o tipo das curvas dele (as de dados; curvas de ajuste ficam como estão). */
  private setGraphKind(g: GraphItem, kind: SeriesKind): void {
    const all = allLayers(g.graph).flatMap((l) => l.series).filter((s) => s.ref);
    if (all.length === 0) { this.status(_t('Este gráfico não tem curvas de dados para mudar o tipo')); return; }
    if (all.every((s) => s.kind === kind)) { this.status(_t('As curvas já são “{0}”', KIND_LABEL[kind])); return; }
    this.beginChange();
    for (const s of all) s.kind = kind;
    this.changed();
    this.status(_t('Tipo das curvas: {0}', KIND_LABEL[kind]));
  }

  plot(kind: SeriesKind): void {
    // gráfico em foco: o botão muda o tipo das curvas dele em vez de criar outro gráfico
    const open = this.graphItem;
    if (open) { this.setGraphKind(open, kind); return; }
    const s = this.sheet;
    if (!s) { void showError(_t('Escolha uma planilha e selecione as colunas para o gráfico.')); return; }
    const r = this.seriesFromSelection(kind, 0);
    if (!r) return;
    this.beginChange();
    const g = newGraph(uid(this.project, 'l'));
    const layer = g.layers[0];
    layer.series = r.series;
    layer.xAxis.title = r.xCol ? columnTitle(r.xCol) : _t('Linha##row');
    const firstY = s.columns.find((c) => c.id === r.series[0].ref!.y)!;
    layer.yAxis.title = columnTitle(firstY);
    layer.legend.show = r.series.length > 1;
    this.styleNewGraph(g);
    const item: GraphItem = { kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, _t('Gráfico')), graph: g };
    this.add(item);
    this.changed();
  }

  /** Acrescenta as colunas selecionadas a um gráfico existente. */
  async addToGraph(): Promise<void> {
    const graphs = this.project.items.filter((i): i is GraphItem => i.kind === 'graph');
    if (!this.sheet || graphs.length === 0) { void showError(_t('Selecione colunas numa planilha; é preciso já haver um gráfico.')); return; }
    // o que vale é a seleção de agora: com a janela de opções aberta dá para clicar em outro lugar
    const from = this.selection();
    const maxPanels = Math.max(...graphs.map((g) => g.graph.layers.length));
    const v = await formDialog(_t('Adicionar ao gráfico'), [
      { kind: 'select', key: 'g', label: _t('Gráfico'), value: graphs[graphs.length - 1].id, options: graphs.map((g) => [g.id, g.name]) },
      // num gráfico 3D o que se acrescenta é uma trajetória: linha
      { kind: 'select', key: 'kind', label: _t('Tipo'), value: graphs[graphs.length - 1].graph.layers.some((l) => l.view3d) ? 'line' : 'scatter', options: Object.entries(KIND_LABEL) },
      { kind: 'select', key: 'panel', label: _t('Painel'), value: '0', options: [...Array.from({ length: maxPanels }, (_, i): [string, string] => [String(i), i === 0 ? _t('Painel 1 (o primeiro)') : _t('Painel {0}', i + 1)]), ['new', _t('Novo painel')]] },
      { kind: 'note', label: _t('Painéis só existem em gráficos que já os têm; um painel que não existe no gráfico escolhido cai no primeiro.') },
    ]);
    if (!v) return;
    const gi = graphs.find((g) => g.id === v.g)!;
    const g = gi.graph;
    if (g.layers.some((l) => l.view3d)) {
      if (v.panel === 'new') { void showError(_t('Um gráfico 3D tem um painel só: a nova trajetória entra na mesma caixa (escolha “Painel 1”).')); return; }
      this.addTrajectory3d(gi, v.kind as SeriesKind, from);
      return;
    }
    const idx = v.panel === 'new' ? -1 : Number(v.panel);
    const existing = idx >= 0 && idx < g.layers.length ? g.layers[idx] : g.layers[0];
    const r = this.seriesFromSelection(v.kind as SeriesKind, v.panel === 'new' ? 0 : existing.series.length, from);
    if (!r) return;
    this.beginChange();
    let layer = existing;
    if (v.panel === 'new') {
      layer = addPanel(g, uid(this.project, 'l'));
      const firstY = from.sheet?.columns.find((c) => c.id === r.series[0].ref!.y);
      if (firstY) layer.yAxis.title = columnTitle(firstY);
      if (r.xCol && !layer.xAxis.title) layer.xAxis.title = columnTitle(r.xCol);
    }
    layer.series.push(...r.series);
    layer.legend.show = layer.series.length > 1;
    this.current = gi.id;
    this.changed();
  }

  private layerOf(li: number): Layer | undefined { const g = this.graphItem?.graph; return g ? allLayers(g)[li] : undefined; }

  /** Camada cujo eixo X vale para a camada `li` (a de baixo, se os painéis estiverem empilhados). */
  private xLayerOf(li: number): Layer | undefined {
    const g = this.graphItem?.graph;
    return g ? allLayers(g)[xOwner(g, li)] : undefined;
  }

  zoom(li: number, xr: [number, number], yr: [number, number], y2?: [number, number], x2?: [number, number]): void {
    const l = this.layerOf(li);
    if (!l) return;
    this.beginChange();
    Object.assign(this.xLayerOf(li)!.xAxis, { min: xr[0], max: xr[1], step: null });
    Object.assign(l.yAxis, { min: yr[0], max: yr[1], step: null });
    if (y2 && l.y2) Object.assign(l.y2, { min: y2[0], max: y2[1], step: null });
    if (x2 && l.x2 && !l.x2.expr.trim()) Object.assign(l.x2, { min: x2[0], max: x2[1], step: null });
    this.changed();
  }

  /** Leitor de dados ligado: a bolinha gruda nos pontos das curvas e mostra as coordenadas deles. */
  private dataReader = false;

  toggleDataReader(): void {
    this.dataReader = !this.dataReader;
    for (const v of this.views.values()) if (v.kind === 'graph') v.view.setReader(this.dataReader);
    document.querySelector('#toolbar [data-cmd="reader"]')?.classList.toggle('on', this.dataReader);
    this.status(this.dataReader ? _t('Leitor de dados ligado: passe o mouse perto de uma curva') : _t('Leitor de dados desligado'));
  }

  rescale(): void {
    const g = this.graphItem;
    if (!g) return;
    this.beginChange();
    for (const l of allLayers(g.graph)) for (const a of [l.xAxis, l.yAxis, ...(l.y2 ? [l.y2] : []), ...(l.x2 ? [l.x2] : []), ...(l.view3d ? [l.view3d.zAxis] : [])]) { a.min = null; a.max = null; a.step = null; }
    this.changed();
  }

  moveLegend(li: number, fx: number, fy: number): void {
    const l = this.layerOf(li);
    if (!l) return;
    this.beginChange();
    l.legend.x = fx;
    l.legend.y = fy;
    this.changed();
  }

  /** Legenda redimensionada pelos cantos: muda a fonte dela (o bloco acompanha) e o canto de cima à esquerda. */
  resizeLegend(li: number, fx: number, fy: number, size: number): void {
    const l = this.layerOf(li);
    if (!l) return;
    this.beginChange();
    l.legend.x = fx;
    l.legend.y = fy;
    l.legend.font = { ...l.legend.font, size };
    this.changed();
  }

  private editHit(hit: GraphHit): void {
    if (hit.kind === 'text') void this.textDialog(hit.id);
    else if (hit.kind === 'axis') void this.axisDialog(hit.layer, hit.axis);
    else if (hit.kind === 'series') {
      const hist = this.histogramOfBars(hit.layer, hit.seriesId);
      if (hist) void editHistogramCommand(this, hist.id);
      else void this.seriesDialog(hit.layer, hit.seriesId);
    }
    else if (hit.kind === 'legend') void this.legendDialog(hit.layer);
    else if (hit.kind === 'colorbar') void this.mapDialog(hit.layer);
    else if (hit.kind === 'timebar') void this.trajectoryDialog(hit.layer, hit.seriesId);
    else if (hit.kind === 'plot') this.rescale();
    else void this.graphDialog();
  }

  /** A planilha do histograma desenhado pela curva em barras `seriesId`; null se ela não é isso. */
  private histogramOfBars(li: number, seriesId: string): Sheet | null {
    const s = this.layerOf(li)?.series.find((q) => q.id === seriesId);
    if (s?.kind !== 'bar' || !s.ref) return null;
    const sheet = currentHistogram(this, s.ref.sheet);
    return sheet && sheet.columns[1].id === s.ref.y ? sheet : null;
  }

  private graphMenu(x: number, y: number, hit: GraphHit, at: { fx: number; fy: number; data?: { x: number; y: number } | null }): void {
    const items: MenuItem[] = [];
    if (hit.kind === 'text') {
      const id = hit.id;
      items.push(
        { label: _t('Editar texto…'), action: () => void this.textDialog(id) },
        { label: _t('Duplicar texto'), action: () => this.duplicateText(id) },
        { label: _t('Remover texto'), action: () => this.removeText(id) },
        { separator: true, label: '' },
      );
    }
    // sobre as barras de um histograma, ele; em outro ponto, o primeiro do gráfico
    const hist = (hit.kind === 'series' ? this.histogramOfBars(hit.layer, hit.seriesId) : null) ?? currentHistogram(this);
    if (hist) items.push({ label: _t('Alterar histograma…'), action: () => void editHistogramCommand(this, hist.id) }, { separator: true, label: '' });
    items.push({ label: _t('Adicionar texto aqui…'), action: () => void this.textDialog(null, at.fx, at.fy) }, { separator: true, label: '' });
    if (hit.kind === 'series' || hit.kind === 'timebar') {
      items.push({ label: _t('Propriedades da curva…'), action: () => void this.seriesDialog(hit.layer, hit.seriesId) });
      const se = this.layerOf(hit.layer)?.series.find((q) => q.id === hit.seriesId);
      if (se?.ref && !this.layerOf(hit.layer)?.view3d) items.push({ label: _t('Barras de erro…'), action: () => void errorBarsCommand(this, hit.seriesId) });
      if (se?.ref) items.push({ label: _t('Trajetória…'), action: () => void this.trajectoryDialog(hit.layer, hit.seriesId) });
      if (se?.trajectory && !this.layerOf(hit.layer)?.view3d) items.push({ label: _t('Tirar a trajetória'), action: () => this.removeTrajectory(hit.layer, hit.seriesId) });
      items.push({ label: _t('Remover curva'), action: () => this.removeSeries(hit.layer, hit.seriesId) });
      items.push({ separator: true, label: '' });
    }
    if ('layer' in hit && this.layerOf(hit.layer)?.map) {
      const li = hit.layer;
      const pt = at.data;
      items.push(
        { label: _t('Cores do mapa…'), action: () => void this.mapDialog(li) },
        { label: pt ? _t('Perfil por este ponto…') : _t('Perfil do mapa…'), action: () => void profileCommand(this, li, pt ?? undefined) },
        { separator: true, label: '' },
      );
    }
    if (hit.kind === 'axis') items.push({ label: _t('Eixo {0}…', AXIS_NAME[hit.axis]), action: () => void this.axisDialog(hit.layer, hit.axis) }, { separator: true, label: '' });
    if ('layer' in hit && this.graphItem && isInset(this.graphItem.graph, hit.layer)) {
      const li = hit.layer;
      items.push({ label: _t('Propriedades do inserido…'), action: () => void this.insetDialog(li) }, { label: _t('Remover o inserido'), action: () => this.removeInset(li) }, { separator: true, label: '' });
    } else if ('layer' in hit && (this.graphItem?.graph.layers.length ?? 0) > 1) {
      const li = hit.layer;
      items.push({ label: this.layerOf(li)?.role === 'residuals' ? _t('Remover painel de resíduos') : _t('Remover o painel {0}', li + 1), action: () => this.removePanel(li) }, { separator: true, label: '' });
    }
    const at3d = 'layer' in hit ? hit.layer : 0;
    if (this.layerOf(at3d)?.view3d) {
      items.push(
        { label: _t('Reescalar (automático)'), action: () => this.rescale() },
        { separator: true, label: '' },
        ...([[_t('Vista inicial'), DEFAULT_VIEW], [_t('Vista de cima (x–y)'), TOP_VIEW], [_t('Vista de frente (x–z)'), FRONT_VIEW], [_t('Vista de lado (y–z)'), SIDE_VIEW]] as const)
          .map(([label, v]) => ({ label, action: () => this.rotateView(at3d, v.azimuth, v.elevation) })),
        { label: _t('Vista 3D (ângulos)…'), action: () => void this.viewDialog(at3d) },
        { separator: true, label: '' },
        { label: _t('Mesma escala nos três eixos'), checked: !!this.layerOf(at3d)!.equalScale, action: () => this.toggleEqualScale(at3d) },
        { label: _t('Sombras nas faces do fundo'), checked: !!this.layerOf(at3d)!.view3d!.shadows, action: () => this.toggleShadows(at3d) },
        { separator: true, label: '' },
        { label: _t('Eixo X…'), action: () => void this.axisDialog(at3d, 'x') },
        { label: _t('Eixo Y…'), action: () => void this.axisDialog(at3d, 'y') },
        { label: _t('Eixo Z…'), action: () => void this.axisDialog(at3d, 'z') },
        { label: _t('Legenda…'), action: () => void this.legendDialog(at3d) },
        { label: _t('Página e fontes…'), action: () => void this.graphDialog() },
        { separator: true, label: '' },
        ...this.templateItems(),
        { separator: true, label: '' },
        ...this.exportItems(),
      );
      contextMenu(x, y, items);
      return;
    }
    const links = this.linksOf(this.graphItem ?? undefined);
    if (links.fits.length || links.histograms.length) {
      items.push(
        { label: links.histograms.length ? _t('Recalcular histograma') : _t('Recalcular ajustes'), action: () => this.recalculateNow() },
        { separator: true, label: '' },
      );
    }
    if (this.graphItem && allLayers(this.graphItem.graph).some((l) => l.series.some((s) => this.curveColumns(s)))) {
      items.push(
        { label: _t('Máscara de pontos'), checked: this.masking, action: () => this.toggleMaskTool() },
        { label: _t('Mostrar pontos mascarados'), checked: !this.graphItem.graph.hideMasked, action: () => this.toggleShowMasked() },
        { label: _t('Desmascarar tudo'), action: () => this.unmaskAll() },
        { separator: true, label: '' },
      );
    }
    items.push(
      { label: _t('Reescalar (automático)'), action: () => this.rescale() },
      { label: _t('Mesma escala em X e Y'), checked: !!this.layerOf('layer' in hit ? hit.layer : 0)?.equalScale, action: () => this.toggleEqualScale('layer' in hit ? hit.layer : 0) },
      { label: _t('Eixo X…'), action: () => void this.axisDialog(Math.max(0, 'layer' in hit ? hit.layer : 0), 'x') },
      { label: _t('Eixo Y…'), action: () => void this.axisDialog(Math.max(0, 'layer' in hit ? hit.layer : 0), 'y') },
      { label: _t('Eixo Y direito e X do topo…'), action: () => void this.extraAxesDialog(Math.max(0, 'layer' in hit ? hit.layer : 0)) },
      { label: _t('Gráfico inserido…'), action: () => void this.insetDialog(-1, Math.max(0, 'layer' in hit && !isInset(this.graphItem!.graph, hit.layer) ? hit.layer : 0)) },
      { label: _t('Curvas deslocadas…'), action: () => void this.shiftDialog(Math.max(0, 'layer' in hit ? hit.layer : 0)) },
      { label: _t('Faixas sombreadas…'), action: () => void this.bandsDialog(Math.max(0, 'layer' in hit ? hit.layer : 0)) },
      { label: _t('Legenda…'), action: () => void this.legendDialog('layer' in hit ? hit.layer : 0) },
      { label: _t('Página e fontes…'), action: () => void this.graphDialog() },
      { label: _t('Painéis e rótulos…'), action: () => void this.panelsDialog() },
      { separator: true, label: '' },
      ...this.templateItems(),
      { separator: true, label: '' },
      ...this.exportItems(),
    );
    contextMenu(x, y, items);
  }

  private templateItems(): MenuItem[] {
    return [
      { label: _t('Salvar como modelo…'), action: () => void saveTemplateCommand(this) },
      { label: _t('Aplicar modelo…'), action: () => void applyTemplateCommand(this) },
      { label: _t('Modelos de gráfico…'), action: () => void manageTemplatesCommand(this) },
    ];
  }

  private exportItems(): MenuItem[] {
    return [
      { label: _t('Copiar gráfico'), action: () => void this.copyGraphImage() },
      { label: _t('Exportar PNG…'), action: () => void this.exportGraph('png') },
      { label: _t('Exportar SVG…'), action: () => void this.exportGraph('svg') },
      { label: _t('Exportar PDF…'), action: () => void this.exportGraph('pdf') },
    ];
  }

  /**
   * Tira o painel `li`. Se ele era o de baixo da coluna, o eixo X dele (o que valia para a coluna)
   * passa ao painel de cima, para a coluna não perder título nem faixa.
   */
  removePanel(li: number): void {
    const g = this.graphItem?.graph;
    if (!g || g.layers.length < 2 || !g.layers[li]) return;
    this.beginChange();
    const spec = panelSpec(g);
    const wasOwner = xOwner(g, li) === li;
    const [gone] = g.layers.splice(li, 1);
    if (spec && wasOwner && spec.shareX && li - spec.cols >= 0) g.layers[li - spec.cols].xAxis = gone.xAxis;
    if (g.stack) g.stack.weights.splice(li, 1);
    if (g.layers.length < 2) { g.stack = null; g.grid = null; }
    this.changed();
  }

  /** Disposição dos painéis (pilha ou grade) e rótulos (a), (b)… */
  async panelsDialog(): Promise<void> {
    if (this.refuse3d(_t('A divisão em painéis'))) return;
    const gid = this.graphItem?.id;
    if (!gid) { void showError(_t('Escolha um gráfico.')); return; }
    const weights = (t: unknown, k: number): number[] | null => {
      const w = String(t).trim().split(/[\s;]+/).filter(Boolean).map((x) => Number(x.replace(',', '.')));
      return w.length >= 1 && w.length <= k + 20 && w.every((x) => Number.isFinite(x) && x > 0) ? w : null;
    };
    await this.edit({
      title: _t('Painéis e rótulos'), owner: gid,
      fields: () => {
        const g = this.graphById(gid);
        if (!g) return null;
        const spec = panelSpec(g);
        const pl = g.panelLabels ?? { style: 'none' as PanelLabelStyle, pos: 'tl' as PanelLabelPos };
        const layout: Field[] = spec ? [
          { kind: 'heading', label: _t('Disposição dos {0} painéis', g.layers.length) },
          { kind: 'number', key: 'cols', label: _t('Colunas'), value: spec.cols, hint: _t('1 = empilhados') },
          { kind: 'number', key: 'gapY', label: _t('Espaço entre linhas (px)'), value: spec.gapY },
          { kind: 'number', key: 'gapX', label: _t('Espaço entre colunas (px)'), value: spec.cols === 1 && spec.gapX === 0 ? 12 : spec.gapX },
          { kind: 'text', key: 'rows', label: _t('Alturas relativas'), value: spec.rowWeights.join(' '), hint: _t('ex.: 3 1') },
          { kind: 'text', key: 'colw', label: _t('Larguras relativas'), value: spec.colWeights.join(' ') },
          { kind: 'check', key: 'share', label: _t('Eixo X compartilhado em cada coluna'), value: spec.shareX },
        ] : [{ kind: 'note', label: _t('Com um painel só não há disposição a escolher. Para ter vários, use “Adicionar colunas a um gráfico…” e escolha “Novo painel”.') }];
        return [
          ...layout,
          { kind: 'heading', label: _t('Rótulos dos painéis') },
          { kind: 'select', key: 'style', label: _t('Estilo'), value: pl.style, options: [['none', _t('Sem rótulos')], ['(a)', '(a), (b), (c)'], ['a)', 'a), b), c)'], ['a', 'a, b, c'], ['(A)', '(A), (B), (C)'], ['A', 'A, B, C']] },
          { kind: 'select', key: 'pos', label: _t('Posição'), value: pl.pos, options: [['tl', _t('Alto à esquerda')], ['tr', _t('Alto à direita')], ['bl', _t('Embaixo à esquerda')], ['br', _t('Embaixo à direita')]] },
          { kind: 'number', key: 'size', label: _t('Tamanho (px)'), value: pl.size ?? null, placeholder: _t('1,1 × a base') },
          { kind: 'check', key: 'bold', label: _t('Negrito'), value: !!pl.bold },
        ];
      },
      validate: (v) => {
        const g = this.graphById(gid)!;
        if (panelSpec(g)) {
          const c = v.cols as number | null;
          if (c === null || !Number.isInteger(c) || c < 1 || c > g.layers.length) return _t('Colunas: um inteiro de 1 a {0}.', g.layers.length);
          if (!weights(v.rows, g.layers.length) || !weights(v.colw, g.layers.length)) return _t('As alturas e larguras relativas são números positivos separados por espaço.');
          if (((v.gapX as number) ?? 0) < 0 || ((v.gapY as number) ?? 0) < 0) return _t('Os espaços não podem ser negativos.');
        }
        return v.size !== null && (v.size as number) < 4 ? _t('O tamanho do rótulo deve ser pelo menos 4.') : null;
      },
      apply: (v, touched) => {
        const g = this.graphById(gid)!;
        // mexer só nos rótulos não reescreve a disposição
        if (panelSpec(g) && ['cols', 'gapY', 'gapX', 'rows', 'colw', 'share'].some((k) => touched.has(k))) {
          const cols = v.cols as number, rw = weights(v.rows, g.layers.length)!, cw = weights(v.colw, g.layers.length)!;
          const gapX = (v.gapX as number | null) ?? 0, gapY = (v.gapY as number | null) ?? 0;
          if (cols === 1) { g.stack = { weights: rw, gap: gapY, shareX: !!v.share }; g.grid = null; }
          else { g.grid = { cols, gapX, gapY, rowWeights: rw, colWeights: cw, shareX: !!v.share }; g.stack = null; }
        }
        g.panelLabels = { style: v.style as PanelLabelStyle, pos: v.pos as PanelLabelPos, bold: !!v.bold, ...(v.size !== null ? { size: v.size as number } : {}) };
      },
    });
  }

  removeSeries(li: number, id: string): void {
    const l = this.layerOf(li);
    if (!l) return;
    this.beginChange();
    l.series = l.series.filter((s) => s.id !== id);
    pruneBands(l);
    this.changed();
  }

  /** Move e redimensiona o inserido `li` (fração da página). */
  moveInset(li: number, box: { x: number; y: number; w: number; h: number }): void {
    const l = this.layerOf(li);
    if (!l || !isInset(this.graphItem!.graph, li)) return;
    this.beginChange();
    l.box = box;
    this.changed();
  }

  /** Texto livre: `id` nulo = novo, na posição (`fx`, `fy`) da página. */
  async textDialog(id: string | null, fx = 0.1, fy = 0.08): Promise<void> {
    const gid = this.graphItem?.id;
    if (!gid) { void showError(_t('Escolha um gráfico.')); return; }
    let tid = id;
    const draft = newTextNote('', fx, fy, '');
    const at = () => {
      const g = this.graphById(gid);
      const t = tid ? g?.texts?.find((n) => n.id === tid) : draft;
      return g && t ? { g, t } : null;
    };
    await this.edit({
      title: id ? _t('Editar texto') : _t('Novo texto'), owner: gid, creating: !id,
      fields: () => {
        const a = at();
        if (!a) return null;
        const { g, t } = a;
        return [
          { kind: 'area', key: 'text', label: _t('Texto'), value: t.text, rows: 4, hint: _t('Enter começa uma nova linha.') },
          { kind: 'note', label: _t('Letras gregas: \\alpha \\beta \\Delta \\mu \\omega … · Subscrito: I_0 ou I_{max} · Sobrescrito: x^2 ou 10^{-3} · Símbolos: \\pm \\times \\deg \\AA') },
          { kind: 'select', key: 'family', label: _t('Fonte'), value: t.family ?? '', options: familyOptions(t.family, _t('Como no gráfico')) },
          { kind: 'number', key: 'size', label: _t('Tamanho (px)'), value: t.size ?? null, placeholder: _t('{0} (padrão)', g.fontSize) },
          { kind: 'color', key: 'color', label: _t('Cor'), value: t.color },
          { kind: 'select', key: 'align', label: _t('Alinhamento'), value: t.align, options: [['left', _t('À esquerda')], ['center', _t('Centralizado')], ['right', _t('À direita')]] },
          { kind: 'check', key: 'bold', label: _t('Negrito'), value: !!t.bold },
          { kind: 'check', key: 'italic', label: _t('Itálico'), value: !!t.italic },
          { kind: 'check', key: 'frame', label: _t('Moldura com fundo branco'), value: !!t.frame },
          ...(tid ? [{ kind: 'check', key: 'remove', label: _t('Remover este texto'), value: false } as Field] : []),
        ];
      },
      validate: (v) => {
        if (v.remove) return null;
        if (!String(v.text).trim()) return _t('Escreva o texto.');
        const sz = v.size as number | null;
        return sz !== null && !(sz >= 4 && sz <= 200) ? _t('O tamanho vai de 4 a 200 px.') : null;
      },
      apply: (v) => {
        const { g, t } = at()!;
        if (v.remove) {
          g.texts = g.texts!.filter((n) => n !== t);
          if (g.texts.length === 0) delete g.texts;
          return;
        }
        const note: TextNote = tid ? t : { ...t, id: uid(this.project, 't') };
        Object.assign(note, { text: String(v.text), color: String(v.color), align: v.align as TextNote['align'] });
        for (const k of ['bold', 'italic', 'frame'] as const) { if (v[k]) note[k] = true; else delete note[k]; }
        if (v.size === null) delete note.size; else note.size = v.size as number;
        if (v.family) note.family = String(v.family); else delete note.family;
        if (!tid) { (g.texts ??= []).push(note); tid = note.id; }
      },
    });
  }

  moveText(id: string, fx: number, fy: number): void {
    const t = this.graphItem?.graph.texts?.find((n) => n.id === id);
    if (!t) return;
    this.beginChange();
    t.x = fx;
    t.y = fy;
    this.changed();
  }

  duplicateText(id: string): void {
    const g = this.graphItem?.graph, t = g?.texts?.find((n) => n.id === id);
    if (!g || !t) return;
    this.beginChange();
    g.texts!.push({ ...t, id: uid(this.project, 't'), x: Math.min(0.95, t.x + 0.03), y: Math.min(0.95, t.y + 0.04) });
    this.changed();
  }

  removeText(id: string): void {
    const g = this.graphItem?.graph;
    if (!g?.texts?.some((n) => n.id === id)) return;
    this.beginChange();
    g.texts = g.texts.filter((n) => n.id !== id);
    if (g.texts.length === 0) delete g.texts;
    this.changed();
  }

  removeInset(li: number): void {
    const g = this.graphItem?.graph;
    if (!g || !isInset(g, li)) return;
    this.beginChange();
    g.insets!.splice(li - g.layers.length, 1);
    if (g.insets!.length === 0) delete g.insets;
    this.changed();
  }

  /**
   * Gráfico inserido. `li` < 0: cria um novo no painel `parent`, com cópias das curvas dele
   * ampliadas na região dada; senão, edita o inserido `li` (índice de `allLayers`).
   */
  async insetDialog(li: number, parent = 0): Promise<void> {
    if (this.refuse3d(_t('O gráfico inserido'))) return;
    const gi = this.graphItem;
    if (!gi) { void showError(_t('Escolha um gráfico.')); return; }
    const gid = gi.id, g = gi.graph;
    if (li === 0) {
      // vindo do menu: novo, ou escolhe um dos que já existem
      li = -1;
      if (g.insets?.length) {
        const pick = await formDialog(_t('Gráfico inserido'), [
          { kind: 'select', key: 'which', label: _t('Inserido'), value: '-1', options: [['-1', _t('Novo inserido')], ...g.insets.map((_, i): [string, string] => [String(g.layers.length + i), _t('Inserido {0}', i + 1)])] },
        ], { ok: _t('Continuar') });
        if (!pick) return;
        li = Number(pick.which);
      }
    }
    const editing = li >= g.layers.length;
    let lid = editing ? allLayers(g)[li]?.id ?? null : null;
    const from = editing ? g.layers[allLayers(g)[li]?.inset?.parent ?? 0] : g.layers[parent];
    if (!from) return;
    if (!editing && from.series.length === 0) { void showError(_t('O painel ainda não tem curvas para ampliar.')); return; }
    /** O inserido (nulo antes de ser criado) e o painel de onde vêm as curvas. */
    const at = () => {
      const gr = this.graphById(gid);
      if (!gr) return null;
      const l = lid ? gr.insets?.find((x) => x.id === lid) : null;
      if (lid && !l) return null;
      const src = l ? gr.layers[l.inset?.parent ?? 0] : gr.layers.find((x) => x.id === from.id);
      return src ? { g: gr, l: l ?? null, src } : null;
    };
    const pct = (x: number) => Math.round(x * 1000) / 10;
    await this.edit({
      title: editing ? _t('Gráfico inserido') : _t('Novo gráfico inserido'), owner: gid, creating: !editing,
      fields: () => {
        const t = at();
        if (!t) return null;
        const l = t.l;
        const box = l?.box ?? newInset('', 0).box!;
        return [
          { kind: 'heading', label: _t('Região mostrada') },
          { kind: 'number', key: 'x0', label: _t('X de'), value: l?.xAxis.min ?? null, placeholder: _t('automático') },
          { kind: 'number', key: 'x1', label: _t('X até'), value: l?.xAxis.max ?? null, placeholder: _t('automático') },
          { kind: 'number', key: 'y0', label: _t('Y de'), value: l?.yAxis.min ?? null, placeholder: _t('automático') },
          { kind: 'number', key: 'y1', label: _t('Y até'), value: l?.yAxis.max ?? null, placeholder: _t('automático') },
          ...(l ? [] : [{ kind: 'note', label: _t('Y em branco: o programa usa a faixa das curvas dentro do X escolhido. X em branco mostra tudo.') } as Field]),
          { kind: 'check', key: 'region', label: _t('Marcar a região no gráfico principal'), value: l?.inset?.region ?? true },
          { kind: 'heading', label: _t('Posição e tamanho (% da página)') },
          { kind: 'number', key: 'bx', label: _t('Esquerda'), value: pct(box.x) },
          { kind: 'number', key: 'by', label: _t('Topo'), value: pct(box.y) },
          { kind: 'number', key: 'bw', label: _t('Largura'), value: pct(box.w) },
          { kind: 'number', key: 'bh', label: _t('Altura'), value: pct(box.h) },
          { kind: 'number', key: 'scale', label: _t('Tamanho da fonte (% da página)'), value: Math.round((l?.inset?.fontScale ?? 0.75) * 100) },
          { kind: 'note', label: _t('Com o mouse: arraste a borda do inserido para mover e o canto de baixo à direita para redimensionar.') },
          ...(l ? [{ kind: 'check', key: 'remove', label: _t('Remover este inserido'), value: false } as Field] : []),
        ];
      },
      validate: (v) => {
        if (v.remove) return null;
        const n = (k: string) => v[k] as number | null;
        if (n('x0') !== null && n('x1') !== null && n('x0') === n('x1')) return _t('“X de” e “X até” não podem ser iguais.');
        if (n('y0') !== null && n('y1') !== null && n('y0') === n('y1')) return _t('“Y de” e “Y até” não podem ser iguais.');
        if ((n('x0') === null) !== (n('x1') === null) || (n('y0') === null) !== (n('y1') === null)) return _t('Preencha os dois limites de cada eixo, ou deixe os dois em branco.');
        if (!(n('bw')! >= 5 && n('bh')! >= 5 && n('bw')! <= 100 && n('bh')! <= 100)) return _t('Largura e altura de 5 a 100%.');
        if (!(n('scale')! >= 30 && n('scale')! <= 200)) return _t('Fonte entre 30 e 200%.');
        return null;
      },
      apply: (v) => {
        const { g: gr, l, src } = at()!;
        if (l && v.remove) {
          gr.insets = gr.insets!.filter((x) => x !== l);
          if (gr.insets.length === 0) delete gr.insets;
          return;
        }
        const index = gr.layers.indexOf(src);
        const ins = l ?? newInset(uid(this.project, 'l'), index);
        const num = (k: string) => v[k] as number | null;
        ins.box = { x: num('bx')! / 100, y: num('by')! / 100, w: num('bw')! / 100, h: num('bh')! / 100 };
        ins.inset = { parent: ins.inset?.parent ?? index, region: !!v.region, fontScale: num('scale')! / 100 };
        if (!l) {
          // cópias das curvas do painel (mesmos dados), sem barras de erro pesadas na legenda
          ins.series = src.series.map((s) => ({ ...structuredClone(s), id: uid(this.project, 'r') }));
          ins.xAxis = { ...newAxis(), scale: src.xAxis.scale };
          ins.yAxis = { ...newAxis(), scale: src.yAxis.scale };
          (gr.insets ??= []).push(ins);
          lid = ins.id;
        }
        const hasX = num('x0') !== null;
        ins.xAxis.min = hasX ? num('x0') : null; ins.xAxis.max = hasX ? num('x1') : null;
        if (num('y0') !== null) { ins.yAxis.min = num('y0'); ins.yAxis.max = num('y1'); }
        else if (hasX) {
          // Y automático dentro da região X (senão a faixa seria a de todos os dados)
          const [lo, hi] = this.yExtentIn(ins, Math.min(num('x0')!, num('x1')!), Math.max(num('x0')!, num('x1')!));
          ins.yAxis.min = lo; ins.yAxis.max = hi;
        } else { ins.yAxis.min = null; ins.yAxis.max = null; }
      },
    });
  }

  /** Faixa de Y (com 6% de folga) das curvas da camada com x em [x0, x1]; null, null se não há pontos. */
  private yExtentIn(l: Layer, x0: number, x1: number): [number | null, number | null] {
    const resolve = this.resolver();
    let lo = Infinity, hi = -Infinity;
    for (const s of l.series) {
      if (!s.visible || usesY2(l, s)) continue;
      const d = resolve(s);
      if (!d) continue;
      const off = s.yOffset ?? 0;
      for (let i = 0; i < Math.min(d.x.length, d.y.length); i++) {
        const x = d.x[i], y = d.y[i] + off;
        if (x < x0 || x > x1 || !Number.isFinite(y)) continue;
        lo = Math.min(lo, y); hi = Math.max(hi, y);
      }
    }
    if (!(lo <= hi)) return [null, null];
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.06;
    return [lo - pad, hi + pad];
  }

  /** Curvas deslocadas verticalmente (cascata) com o rótulo junto a cada uma. */
  async shiftDialog(li: number): Promise<void> {
    if (this.refuse3d(_t('O deslocamento de curvas'))) return;
    const gid = this.graphItem?.id, first = this.layerOf(li);
    if (!gid || !first || first.series.length === 0) { void showError(_t('Este painel ainda não tem curvas.')); return; }
    const at = () => {
      const l = this.findLayer(gid, first.id)?.l;
      return l?.series.length ? { l, shown: l.series.filter((s) => s.visible) } : null;
    };
    await this.edit({
      // OK sem mexer em nada reaplica o deslocamento (a curvas acrescentadas depois, por exemplo)
      title: _t('Curvas deslocadas'), owner: gid, creating: true,
      fields: () => {
        const t = at();
        if (!t) return null;
        const { l, shown } = t;
        const cur = shown.length > 1 ? (shown[1].yOffset ?? 0) - (shown[0].yOffset ?? 0) : 0;
        return [
          { kind: 'number', key: 'step', label: _t('Deslocamento entre curvas'), value: cur || null, hint: _t('a 1ª fica onde está, a 2ª sobe este tanto, a 3ª o dobro… (negativo desce)') },
          { kind: 'check', key: 'clear', label: _t('Remover todos os deslocamentos'), value: false },
          { kind: 'select', key: 'lbl', label: _t('Rótulo de cada curva'), value: shown[0]?.label?.pos ?? 'none', options: [['none', _t('Sem rótulo')], ['end', _t('No fim da curva (nome da curva)')], ['start', _t('No começo da curva (nome da curva)')]] },
          { kind: 'check', key: 'hideLegend', label: _t('Esconder a legenda'), value: !l.legend.show },
          { kind: 'note', label: _t('O rótulo usa o nome da curva; para outro texto, use o diálogo de cada curva. Em escala logarítmica o deslocamento é somado a Y (valores não positivos somem).') },
        ];
      },
      apply: (v, touched) => {
        const { l, shown } = at()!;
        const changed = (k: string) => touched.size === 0 || touched.has(k);
        if (v.clear) for (const s of l.series) delete s.yOffset;
        else if (changed('step') && v.step !== null && v.step !== 0) shown.forEach((s, k) => { const o = (v.step as number) * k + (shown[0].yOffset ?? 0); if (o) s.yOffset = o; else delete s.yOffset; });
        if (changed('lbl')) for (const s of shown) {
          if (v.lbl === 'none') delete s.label;
          else s.label = { pos: v.lbl as 'end' | 'start', ...(s.label?.text ? { text: s.label.text } : {}) };
        }
        l.legend.show = !v.hideLegend;
      },
    });
  }

  /** Faixas sombreadas do painel: entre duas curvas, curva ± erro, curva ± valor fixo. */
  async bandsDialog(li: number): Promise<void> {
    if (this.refuse3d(_t('A faixa sombreada'))) return;
    const gid = this.graphItem?.id, l = this.layerOf(li);
    if (!gid || !l) { void showError(_t('Escolha um gráfico.')); return; }
    if (l.series.length === 0) { void showError(_t('Este painel ainda não tem curvas.')); return; }
    let bid: string | null = null;
    const bands = l.bands ?? [];
    if (bands.length > 0) {
      const pick = await formDialog(_t('Faixas sombreadas'), [
        { kind: 'select', key: 'band', label: _t('Faixa'), value: '+', options: [['+', _t('Nova faixa')], ...bands.map((b, i): [string, string] => [b.id, b.name || _t('Faixa {0} ({1})', i + 1, BAND_LABEL[b.kind])])] },
      ], { ok: _t('Continuar') });
      if (!pick) return;
      bid = bands.find((b) => b.id === pick.band)?.id ?? null;
    }
    const editing = !!bid;
    const draft = newBand('', l.series[0].id, l.series[0].color);
    const at = () => {
      const la = this.findLayer(gid, l.id)?.l;
      const b = bid ? la?.bands?.find((x) => x.id === bid) : draft;
      return la?.series.length && b ? { l: la, b } : null;
    };
    await this.edit({
      title: editing ? _t('Editar faixa') : _t('Nova faixa'), owner: gid, creating: !editing,
      fields: () => {
        const t = at();
        if (!t) return null;
        const { l: la, b } = t;
        const serOpts = la.series.map((s, i): [string, string] => [s.id, s.name || _t('Curva {0}', i + 1)]);
        return [
          { kind: 'select', key: 'kind', label: _t('Tipo'), value: b.kind, options: Object.entries(BAND_LABEL) },
          { kind: 'select', key: 'a', label: _t('Curva'), value: b.a, options: serOpts },
          { kind: 'select', key: 'b', label: _t('Até a curva'), value: b.b ?? la.series[1]?.id ?? la.series[0].id, options: serOpts },
          { kind: 'number', key: 'delta', label: _t('± valor fixo (em Y)'), value: b.delta ?? null, hint: _t('só no tipo “± valor fixo”') },
          { kind: 'note', label: _t('“Entre duas curvas” usa a curva e a “Até a curva”; “± erro” usa a coluna de erro em Y da curva.') },
          { kind: 'color', key: 'color', label: _t('Cor'), value: b.color },
          { kind: 'number', key: 'opacity', label: _t('Opacidade (%)'), value: Math.round(b.opacity * 100) },
          { kind: 'check', key: 'edge', label: _t('Contorno fino nas bordas'), value: !!b.edge },
          { kind: 'text', key: 'name', label: _t('Nome (legenda)'), value: b.name, hint: _t('vazio = fora da legenda') },
          { kind: 'check', key: 'visible', label: _t('Visível'), value: b.visible },
          ...(bid ? [{ kind: 'check', key: 'remove', label: _t('Remover esta faixa'), value: false } as Field] : []),
        ];
      },
      validate: (v) => {
        if (v.remove) return null;
        if (!v.a) return _t('Escolha a curva.');
        if (v.kind === 'between' && v.a === v.b) return _t('Escolha duas curvas diferentes.');
        if (v.kind === 'fixed' && !((v.delta as number | null) !== null && (v.delta as number) > 0)) return _t('Informe um valor fixo positivo.');
        const op = v.opacity as number | null;
        return op !== null && op >= 0 && op <= 100 ? null : _t('A opacidade vai de 0 a 100%.');
      },
      apply: (v) => {
        const { l: la, b } = at()!;
        if (v.remove) {
          la.bands = (la.bands ?? []).filter((x) => x !== b);
          if (la.bands.length === 0) delete la.bands;
          return;
        }
        const band: Band = bid ? b : { ...b, id: uid(this.project, 'b') };
        const kind = v.kind as BandKind;
        Object.assign(band, {
          kind, a: String(v.a), color: String(v.color), opacity: (v.opacity as number) / 100, edge: !!v.edge || undefined,
          name: String(v.name), visible: !!v.visible,
        });
        if (kind === 'between') band.b = String(v.b); else delete band.b;
        if (kind === 'fixed') band.delta = v.delta as number; else delete band.delta;
        if (!bid) { (la.bands ??= []).push(band); bid = band.id; }
      },
    });
  }

  /** Eixo Y da direita (duplo eixo) e eixo X do topo (função do X de baixo, ou independente). */
  async extraAxesDialog(li: number): Promise<void> {
    if (this.refuse3d(_t('O eixo extra'))) return;
    const gid = this.graphItem?.id, first = this.layerOf(li);
    if (!gid || !first) { void showError(_t('Escolha um gráfico.')); return; }
    const at = () => this.findLayer(gid, first.id)?.l;
    await this.edit({
      title: _t('Eixo Y direito e X do topo'), owner: gid,
      fields: () => {
        const l = at();
        if (!l) return null;
        const mode = !l.x2 ? 'none' : l.x2.expr.trim() ? 'link' : 'own';
        return [
          { kind: 'heading', label: _t('Eixo Y da direita') },
          { kind: 'check', key: 'y2on', label: _t('Duplo eixo Y'), value: !!l.y2 },
          { kind: 'text', key: 'y2title', label: _t('Título'), value: l.y2?.title ?? '' },
          { kind: 'note', label: _t('As curvas que usam o eixo da direita são escolhidas no diálogo da curva (campo “Eixo Y”).') },
          { kind: 'heading', label: _t('Eixo X do topo') },
          { kind: 'select', key: 'x2mode', label: _t('Escala'), value: mode, options: [['none', _t('Sem eixo extra')], ['link', _t('Função do X de baixo (mesma grandeza em outra unidade)')], ['own', _t('Independente (curvas escolhidas no diálogo da curva)')]] },
          { kind: 'text', key: 'expr', label: _t('Função em x'), value: l.x2?.expr ?? '', hint: _t('ex.: 1239.84/x  (ponto decimal)') },
          { kind: 'text', key: 'x2title', label: _t('Título'), value: l.x2?.title ?? '' },
        ];
      },
      validate: (v) => {
        if (v.x2mode !== 'link') return null;
        try {
          const c = compile(String(v.expr));
          const bad = c.vars.filter((n) => n !== 'x');
          return bad.length ? _t('A função só pode usar a variável x (achei: {0}).', bad.join(', ')) : null;
        } catch (e) { return _t('Função inválida: {0}', (e as Error).message); }
      },
      apply: (v) => {
        const l = at()!;
        if (v.y2on) l.y2 = Object.assign(l.y2 ?? newAxis(), { title: String(v.y2title) });
        else { l.y2 = null; for (const s of l.series) delete s.onY2; }
        if (v.x2mode === 'none') { l.x2 = null; for (const s of l.series) delete s.onX2; }
        else l.x2 = Object.assign(l.x2 ?? { ...newAxis(), expr: '' }, { title: String(v.x2title), expr: v.x2mode === 'link' ? String(v.expr).trim() : '' });
      },
    });
  }

  async axisDialog(li: number, which: 'x' | 'y' | 'z' | 'x2' | 'y2'): Promise<void> {
    const gid = this.graphItem?.id, first = this.layerOf(li);
    if (!gid || !first) return;
    const at = () => {
      const t = this.findLayer(gid, first.id);
      // o X de painéis empilhados é o do painel de baixo
      const l = !t ? null : which === 'x' ? allLayers(t.g)[xOwner(t.g, t.li)] : t.l;
      const ax: Axis | null | undefined = !l ? null : which === 'x' ? l.xAxis : which === 'y' ? l.yAxis : which === 'z' ? l.view3d?.zAxis : which === 'x2' ? l.x2 : l.y2;
      return l && ax ? { g: t!.g, l, ax } : null;
    };
    // eixo do topo definido por função: faixa e posição dos ticks vêm do X de baixo
    const linked = () => which === 'x2' && !!at()?.l.x2?.expr.trim();
    await this.edit({
      title: _t('Eixo {0}', AXIS_NAME[which]), owner: gid,
      fields: () => {
        const t = at();
        if (!t) return null;
        const { g, l, ax } = t;
        return [
          { kind: 'text', key: 'title', label: _t('Título'), value: ax.title, hint: 'x^{2}, I_{0}, \\Delta\\nu, \\mu{}s' },
          ...(linked() ? [{ kind: 'note', label: _t('Este eixo é função do X de baixo: os limites seguem o eixo de baixo.') } as Field] : [
            { kind: 'number', key: 'min', label: _t('De'), value: ax.min } as Field,
            { kind: 'number', key: 'max', label: _t('Até'), value: ax.max } as Field,
          ]),
          // na vista 3D os eixos são lineares
          ...(l.view3d ? [] : [{ kind: 'select', key: 'scale', label: _t('Escala'), value: ax.scale, options: [['linear', _t('Linear')], ['log', _t('Logarítmica')]] } as Field]),
          { kind: 'number', key: 'step', label: _t('Passo dos ticks'), value: ax.step },
          { kind: 'select', key: 'minor', label: _t('Ticks secundários'), value: String(ax.minor), options: ['0', '1', '2', '3', '4', '9', ...([0, 1, 2, 3, 4, 9].includes(ax.minor) ? [] : [String(ax.minor)])].map((n) => [n, n]) },
          { kind: 'select', key: 'ticks', label: _t('Ticks'), value: ax.ticks, options: [['in', _t('Para dentro')], ['out', _t('Para fora')], ['both', _t('Cruzando')]] },
          { kind: 'check', key: 'grid', label: _t('Linhas de grade'), value: ax.grid },
          ...fontFields('title', _t('Fonte do título'), ax.titleFont, { inherit: _t('Como na página'), size: _t('{0} (da página)', textFont(g, 'title').size) }),
          ...fontFields('tick', _t('Fonte dos números'), ax.tickFont, { inherit: _t('Como na página'), size: _t('{0} (da página)', textFont(g, 'ticks').size) }),
        ];
      },
      validate: (v) => {
        if (v.min !== undefined && v.min !== null && v.max !== null && v.min === v.max) return _t('“De” e “Até” não podem ser iguais.');
        if (v.scale === 'log' && ((v.min !== null && (v.min as number) <= 0) || (v.max !== null && (v.max as number) <= 0))) return _t('Na escala logarítmica os limites devem ser positivos.');
        if (v.step !== null && (v.step as number) <= 0) return _t('O passo deve ser positivo.');
        return fontProblem(v, { title: _t('do título'), tick: _t('dos números') });
      },
      apply: (v) => {
        const { ax } = at()!;
        Object.assign(ax, {
          title: String(v.title), ...(linked() ? {} : { min: v.min, max: v.max }), scale: v.scale ?? ax.scale, step: v.step,
          minor: Number(v.minor), ticks: v.ticks, grid: v.grid,
        });
        const title = fontFrom('title', v), tick = fontFrom('tick', v);
        if (title) ax.titleFont = title; else delete ax.titleFont;
        if (tick) ax.tickFont = tick; else delete ax.tickFont;
      },
    });
  }

  async seriesDialog(li: number, id: string): Promise<void> {
    const gid = this.graphItem?.id;
    if (!gid || !this.layerOf(li)?.series.some((x) => x.id === id)) return;
    const at = () => this.findSeries(gid, id);
    await this.edit({
      title: _t('Curva'), owner: gid,
      fields: () => {
        const t = at();
        if (!t) return null;
        const { g, l, s } = t;
        const colors = PALETTE.map((c) => c);
        const three = !!l.view3d;
        // numa vista 3D não há painéis, eixos extras, deslocamento, rótulo, erros nem barras
        const flat = ['panel', 'yax', 'xax', 'yOffset', 'lblPos', 'lblText', 'errorBars', 'errorWidth', 'errorCap', 'errorColor', 'fill'];
        const fields: Field[] = [
          { kind: 'text', key: 'name', label: _t('Nome (legenda)'), value: s.name },
          ...(allLayers(g).length > 1 ? [{ kind: 'select', key: 'panel', label: _t('Painel'), value: String(t.li), options: allLayers(g).map((_, i): [string, string] => [String(i), isInset(g, i) ? _t('Inserido {0}', i - g.layers.length + 1) : _t('Painel {0}', i + 1)]) } as Field] : []),
          { kind: 'select', key: 'yax', label: _t('Eixo Y'), value: usesY2(l, s) ? 'right' : 'left', options: [['left', _t('Esquerdo')], ['right', l.y2 ? _t('Direito') : _t('Direito (cria o eixo)')]] },
          ...(l.x2?.expr.trim() ? [] : [{ kind: 'select', key: 'xax', label: _t('Eixo X'), value: usesX2(l, s) ? 'top' : 'bottom', options: [['bottom', _t('Embaixo')], ['top', l.x2 ? _t('Topo') : _t('Topo (cria o eixo)')]] } as Field]),
          { kind: 'select', key: 'kind', label: _t('Tipo'), value: s.kind, options: Object.entries(KIND_LABEL).filter(([k]) => !three || k !== 'bar') },
          { kind: 'number', key: 'yOffset', label: _t('Deslocamento em Y'), value: s.yOffset ?? null, placeholder: '0', hint: _t('soma a Y só no desenho; os dados não mudam') },
          { kind: 'select', key: 'lblPos', label: _t('Rótulo junto à curva'), value: s.label?.pos ?? 'none', options: [['none', _t('Sem rótulo')], ['end', _t('No fim da curva')], ['start', _t('No começo da curva')]] },
          { kind: 'text', key: 'lblText', label: _t('Texto do rótulo'), value: s.label?.text ?? '', hint: _t('vazio = o nome da curva') },
          { kind: 'color', key: 'color', label: _t('Cor'), value: colors.includes(s.color) || /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#000000' },
          { kind: 'heading', label: _t('Linha') },
          { kind: 'select', key: 'lineStyle', label: _t('Estilo'), value: s.lineStyle, options: Object.entries(LINE_LABEL) },
          { kind: 'number', key: 'lineWidth', label: _t('Espessura'), value: s.lineWidth },
          { kind: 'heading', label: _t('Símbolo') },
          { kind: 'select', key: 'symbol', label: _t('Forma'), value: s.symbol, options: Object.entries(SYMBOL_LABEL) },
          { kind: 'number', key: 'symbolSize', label: _t('Tamanho'), value: s.symbolSize },
          { kind: 'select', key: 'symbolFill', label: _t('Preenchimento'), value: s.symbolFill, options: [['solid', _t('Cheio')], ['hollow', _t('Vazado')]] },
          { kind: 'heading', label: _t('Barras de erro') },
          { kind: 'check', key: 'errorBars', label: _t('Mostrar barras de erro'), value: s.errorBars },
          { kind: 'number', key: 'errorWidth', label: _t('Espessura'), value: s.errorWidth ?? null, placeholder: _t('automática') },
          { kind: 'number', key: 'errorCap', label: _t('Meia largura da tampa'), value: s.errorCap ?? null, placeholder: _t('automática'), hint: _t('0 = sem tampas') },
          { kind: 'color', key: 'errorColor', label: _t('Cor'), value: s.errorColor ?? (/^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#000000') },
          { kind: 'heading', label: _t('Colunas (barras)') },
          { kind: 'color', key: 'fill', label: _t('Preenchimento'), value: s.fillColor ?? lighten(s.color) },
          ...(s.ref && currentHistogram(this, s.ref.sheet) ? [{ kind: 'note', label: _t('Largura e número de intervalos: duplo clique nas barras (ou botão direito › Alterar histograma…).') } as Field] : []),
        ];
        return !three ? fields : fields.filter((f) => !('key' in f && flat.includes(f.key)) && !(f.kind === 'heading' && (f.label === _t('Colunas (barras)') || f.label === _t('Barras de erro'))));
      },
      validate: (v) => {
        if (!((v.lineWidth as number) > 0 && (v.symbolSize as number) > 0)) return _t('Espessura e tamanho devem ser positivos.');
        if (v.errorWidth !== undefined && v.errorWidth !== null && !((v.errorWidth as number) > 0)) return _t('A espessura das barras de erro deve ser positiva.');
        return v.errorCap !== undefined && v.errorCap !== null && (v.errorCap as number) < 0 ? _t('A largura da tampa não pode ser negativa.') : null;
      },
      apply: (answer, touched) => {
        const { g, l, li: now, s } = at()!;
        // os campos escondidos ficam como estavam
        const v: Values = l.view3d ? { yax: 'left', yOffset: s.yOffset ?? null, lblPos: 'none', lblText: '', errorBars: s.errorBars, fill: s.fillColor ?? lighten(s.color), ...answer } : answer;
        // preenchimento que segue a cor da curva até o usuário escolher outro
        if (touched.has('fill')) s.fillColor = String(v.fill);
        // uma cor que o seletor não representa só muda se o usuário escolher outra
        if (touched.has('color')) s.color = String(v.color);
        Object.assign(s, {
          name: String(v.name), kind: v.kind, lineStyle: v.lineStyle, lineWidth: v.lineWidth,
          symbol: v.symbol, symbolSize: v.symbolSize, symbolFill: v.symbolFill, errorBars: v.errorBars,
        });
        // campos vazios (ou escondidos, na vista 3D): automático
        if (v.errorWidth !== undefined) { if (v.errorWidth === null) delete s.errorWidth; else s.errorWidth = v.errorWidth as number; }
        if (v.errorCap !== undefined) { if (v.errorCap === null) delete s.errorCap; else s.errorCap = v.errorCap as number; }
        if (touched.has('errorColor')) { if (v.errorColor === s.color) delete s.errorColor; else s.errorColor = String(v.errorColor); }
        if (v.yOffset) s.yOffset = v.yOffset as number; else delete s.yOffset;
        if (v.lblPos === 'none') delete s.label;
        else s.label = { pos: v.lblPos as 'end' | 'start', ...(String(v.lblText).trim() ? { text: String(v.lblText).trim() } : {}) };
        // outro painel: a curva muda de camada (a legenda de cada painel só mostra o que é dele)
        const dest = allLayers(g)[Number(v.panel ?? now)] ?? l;
        if (dest !== l) {
          l.series = l.series.filter((x) => x !== s);
          pruneBands(l);
          dest.series.push(s);
        }
        // eixos extras: escolher o da direita (ou o do topo) cria o eixo, se ainda não houver
        if (v.yax === 'right') { s.onY2 = true; dest.y2 ??= newAxis(s.name); } else delete s.onY2;
        if (v.xax !== undefined) { if (v.xax === 'top') { s.onX2 = true; dest.x2 ??= { ...newAxis(), expr: '' }; } else delete s.onX2; }
      },
    });
  }

  async legendDialog(li: number): Promise<void> {
    const gid = this.graphItem?.id, first = this.layerOf(li);
    if (!gid || !first) return;
    const at = () => this.findLayer(gid, first.id);
    await this.edit({
      title: _t('Legenda'), owner: gid,
      fields: () => {
        const t = at();
        if (!t) return null;
        const { g, l } = t;
        return [
          { kind: 'check', key: 'show', label: _t('Mostrar legenda'), value: l.legend.show },
          { kind: 'check', key: 'auto', label: _t('Posição automática (alto à direita)'), value: l.legend.x === null },
          ...l.series.map((s, i): Field => ({ kind: 'text', key: `n:${s.id}`, label: _t('Curva {0}', i + 1), value: s.name })),
          ...fontFields('legend', _t('Fonte'), l.legend.font, { inherit: _t('Como na página'), size: _t('{0} (da página)', Math.round(textFont(g, 'legend').size * 10) / 10) }),
        ];
      },
      validate: (v) => fontProblem(v, { legend: _t('da legenda') }),
      apply: (v) => {
        const { l } = at()!;
        l.legend.show = !!v.show;
        if (v.auto) { l.legend.x = null; l.legend.y = null; }
        for (const s of l.series) s.name = String(v[`n:${s.id}`]);
        const font = fontFrom('legend', v);
        if (font) l.legend.font = font; else delete l.legend.font;
      },
    });
  }

  async graphDialog(): Promise<void> {
    const gid = this.graphItem?.id;
    if (!gid) return;
    const group = (g: Graph, prefix: 'tick' | 'title' | 'legend', heading: string, size: string) =>
      fontFields(prefix, heading, { ...g[`${prefix}Face`], size: g[`${prefix}Size`] }, { inherit: _t('Igual à do gráfico'), size, page: true });
    await this.edit({
      title: _t('Página e fontes'), owner: gid,
      fields: () => {
        const g = this.graphById(gid);
        if (!g) return null;
        return [
          { kind: 'number', key: 'width', label: _t('Largura (px)'), value: g.width },
          { kind: 'number', key: 'height', label: _t('Altura (px)'), value: g.height },
          { kind: 'heading', label: _t('Texto do gráfico') },
          { kind: 'select', key: 'font', label: _t('Fonte'), value: g.fontFamily, options: familyOptions(g.fontFamily) },
          { kind: 'number', key: 'fontSize', label: _t('Tamanho base (px)'), value: g.fontSize },
          ...group(g, 'tick', _t('Números dos eixos'), _t('igual à base')),
          ...group(g, 'title', _t('Títulos dos eixos'), _t('igual à base')),
          ...group(g, 'legend', _t('Legenda'), _t('80% da base')),
          { kind: 'heading', label: _t('Linhas##lines') },
          { kind: 'number', key: 'axisWidth', label: _t('Espessura dos eixos'), value: g.axisWidth },
          { kind: 'check', key: 'comma', label: _t('Vírgula decimal nos eixos'), value: g.decimalComma },
          { kind: 'note', label: _t('Um eixo ou uma legenda pode ter fonte própria na janela dele (duplo clique). 1 px = 0,75 pt na exportação; uma coluna de artigo (8,6 cm) tem ~325 px.') },
        ];
      },
      validate: (v) => {
        if (!((v.width as number) >= 100 && (v.height as number) >= 80)) return _t('A página deve ter pelo menos 100 × 80 px.');
        const base = v.fontSize as number | null;
        if (base === null || !(base >= 4 && base <= 72)) return _t('Tamanho de fonte base entre 4 e 72.');
        return fontProblem(v, { tick: _t('dos números'), title: _t('dos títulos'), legend: _t('da legenda') }) ?? ((v.axisWidth as number) > 0 ? null : _t('A espessura dos eixos deve ser positiva.'));
      },
      apply: (v) => {
        const g = this.graphById(gid)!;
        Object.assign(g, { width: v.width, height: v.height, fontFamily: v.font, fontSize: v.fontSize, axisWidth: v.axisWidth, decimalComma: v.comma });
        // o que fica em branco volta a seguir a base (campo ausente no .fpj)
        for (const prefix of ['tick', 'title', 'legend'] as const) {
          const { size, ...face } = fontFrom(prefix, v, true) ?? {};
          if (size === undefined) delete g[`${prefix}Size`]; else g[`${prefix}Size`] = size;
          if (Object.keys(face).length) g[`${prefix}Face`] = face; else delete g[`${prefix}Face`];
        }
      },
    });
  }

  // ============================================================ exportação

  private renderCanvas(g: Graph, scale: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.round(g.width * scale);
    c.height = Math.round(g.height * scale);
    renderGraph(g, new CanvasPainter(c.getContext('2d')!, g.width, g.height, scale), this.resolver());
    return c;
  }

  private renderPng(g: Graph, scale: number): Promise<Blob> {
    return pngOf(this.renderCanvas(g, scale));
  }

  async exportGraph(fmt: 'png' | 'svg' | 'pdf'): Promise<void> {
    const gi = this.graphItem;
    if (!gi) { void showError(_t('Escolha um gráfico para exportar.')); return; }
    let scale = 4;
    if (fmt === 'png') {
      const v = await formDialog(_t('Exportar PNG'), [
        { kind: 'select', key: 'scale', label: _t('Resolução'), value: '4', options: [['2', _t('2× (tela)')], ['4', _t('4× (~300 dpi em 8 cm de largura)')], ['6', _t('6× (~600 dpi)')]] },
      ], { remember: { id: 'png', keys: ['scale'] } });
      if (!v) return;
      scale = Number(v.scale);
    }
    const path = await pickExport(`${gi.name}.${fmt}`, fmt);
    if (!path) return;
    try {
      if (fmt === 'svg') {
        const p = new SvgPainter(gi.graph.width, gi.graph.height);
        renderGraph(gi.graph, p, this.resolver());
        await writeText(path, p.toString());
      } else if (fmt === 'pdf') {
        const p = new PdfPainter(gi.graph.width, gi.graph.height);
        renderGraph(gi.graph, p, this.resolver());
        await writeBytes(path, await p.toBytes());
      } else {
        const blob = await this.renderPng(gi.graph, scale);
        await writeBytes(path, new Uint8Array(await blob.arrayBuffer()));
      }
      this.status(_t('Exportado: {0}', baseName(path)));
    } catch (e) {
      await showError(_t('Não foi possível exportar:\n{0}', (e as Error).message));
    }
  }

  /** Planilha em PDF: uma tabela em páginas A4, com os números como aparecem na planilha. */
  async exportSheetPdf(id?: string): Promise<void> {
    const it = id ? findItem(this.project, id) : this.item;
    if (it?.kind !== 'sheet') { void showError(_t('Escolha uma planilha para exportar.')); return; }
    const v = await formDialog(_t('Exportar planilha como PDF'), [
      { kind: 'select', key: 'orientation', label: _t('Folha'), value: DEFAULT_SHEET_PDF.orientation, options: [['auto', _t('Automática (paisagem se as colunas não couberem)')], ['portrait', _t('Retrato')], ['landscape', _t('Paisagem')]] },
      { kind: 'check', key: 'grid', label: _t('Linhas de grade'), value: DEFAULT_SHEET_PDF.grid },
      { kind: 'check', key: 'rowNumbers', label: _t('Números das linhas'), value: DEFAULT_SHEET_PDF.rowNumbers },
      { kind: 'note', label: _t('Os números saem como a planilha os mostra (casas decimais e separador decimal). Se as colunas não couberem na largura da folha, elas seguem em páginas separadas.') },
    ], { remember: { id: 'sheet-pdf', keys: ['orientation', 'grid', 'rowNumbers'] } });
    if (!v) return;
    const path = await pickExport(`${it.name}.pdf`, 'pdf');
    if (!path) return;
    try {
      const p = sheetToPdf(it, {
        grid: !!v.grid, rowNumbers: !!v.rowNumbers, orientation: v.orientation as 'auto' | 'portrait' | 'landscape',
        format: formatValue,
      });
      await writeBytes(path, await p.toBytes());
      this.status(_t('Exportado: {0}', baseName(path)));
    } catch (e) {
      await showError(_t('Não foi possível exportar:\n{0}', (e as Error).message));
    }
  }

  /**
   * Copia o gráfico ativo. No Mac vai em PDF (vetor: o Word, o PowerPoint e o Keynote colam sem
   * perder resolução) e em PNG; no Windows, em EMF e PNG; no Linux e no navegador, só em PNG.
   */
  async copyGraphImage(): Promise<void> {
    const gi = this.graphItem;
    if (!gi) return;
    try {
      if (copiesVector) {
        const canvas = this.renderCanvas(gi.graph, 3);
        const png = new Uint8Array(await (await pngOf(canvas)).arrayBuffer());
        if (isMac) {
          const pdf = new PdfPainter(gi.graph.width, gi.graph.height);
          renderGraph(gi.graph, pdf, this.resolver());
          await copyImage(await pdf.toBytes(), png);
          this.status(_t('Gráfico copiado (vetor): cole no Word, no PowerPoint ou no Keynote'));
        } else {
          const emf = new EmfPainter(gi.graph.width, gi.graph.height);
          renderGraph(gi.graph, emf, this.resolver());
          await copyImage(emf.toBytes(), png, dibOf(this.renderCanvas(gi.graph, 2)));
          this.status(_t('Gráfico copiado (vetor): cole no Word ou no PowerPoint'));
        }
        return;
      }
      // a imagem vai como promessa: o Safari só aceita se o item for criado no próprio clique
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': this.renderPng(gi.graph, 3) })]);
      this.status(_t('Gráfico copiado (imagem)'));
    } catch (e) {
      await showError(_t('Não foi possível copiar o gráfico:\n{0}', (e as Error).message));
    }
  }

  // ============================================================ relatórios e resultados

  addReport(report: Omit<ReportItem, 'kind' | 'id' | 'name'>, name: string, select = false): ReportItem {
    const r: ReportItem = { kind: 'report', id: uid(this.project, 'p'), name: uniqueName(this.project, name), ...report };
    this.add(r, select);
    return r;
  }

  /** `source`: item analisado (planilha ou gráfico); a planilha de resultados aparece sob ele no explorador. */
  addResultSheet(name: string, cols: { longName: string; units?: string; role: Role; values: number[] }[], source?: string): Sheet {
    const s: Sheet = { kind: 'sheet', id: uid(this.project, 's'), name: uniqueName(this.project, name), columns: [] };
    if (source) s.source = source;
    for (const c of cols) {
      const col = newColumn(this.project, s, c.role, c.values);
      col.longName = c.longName;
      col.units = c.units ?? '';
      s.columns.push(col);
    }
    this.add(s, false);
    return s;
  }

  /** Gráfico de linha de colunas de uma planilha de resultados. */
  addLineGraph(name: string, sheet: Sheet, xi: number, yis: number[], opts: { ylog?: boolean } = {}): GraphItem {
    const g = newGraph(uid(this.project, 'l'));
    const l = g.layers[0];
    const x = sheet.columns[xi];
    l.xAxis.title = columnTitle(x);
    l.yAxis.title = columnTitle(sheet.columns[yis[0]]);
    if (opts.ylog) l.yAxis.scale = 'log';
    l.series = yis.map((yi, k) => {
      const y = sheet.columns[yi];
      const s = defaultSeries(uid(this.project, 'r'), y.longName || y.name, 'line', k);
      s.ref = { sheet: sheet.id, x: x.id, y: y.id };
      return s;
    });
    l.legend.show = yis.length > 1;
    this.styleNewGraph(g);
    const item: GraphItem = { kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, name), graph: g };
    this.add(item);
    return item;
  }
}

/** Problema no tamanho de uma matriz, ou null. */
function sizeProblem(rows: unknown, cols: unknown): string | null {
  const r = rows as number | null, c = cols as number | null;
  if (r === null || c === null || !Number.isInteger(r) || !Number.isInteger(c) || r < 1 || c < 1) return _t('Linhas e colunas: inteiros, 1 ou mais.');
  if (r * c > MAX_MATRIX_CELLS) return _t('São {0} × {1} células; o limite é de 4 milhões.', r, c);
  return null;
}

function sepName(d: string): string {
  return d === '\t' ? _t('tabulação') : d === ';' ? _t('ponto e vírgula') : d === ',' ? _t('vírgula') : _t('espaços');
}

function pngOf(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error(_t('falha ao gerar a imagem')))), 'image/png'));
}

/** Bitmap do Windows (CF_DIB): cabeçalho BITMAPINFOHEADER e pixels BGRA de 32 bits, de baixo para cima. */
function dibOf(c: HTMLCanvasElement): Uint8Array {
  const { width: w, height: h } = c;
  const rgba = c.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(40 + w * h * 4);
  const v = new DataView(out.buffer);
  v.setUint32(0, 40, true);
  v.setInt32(4, w, true);
  v.setInt32(8, h, true);
  v.setUint16(12, 1, true);
  v.setUint16(14, 32, true);
  v.setUint32(20, w * h * 4, true);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4, dst = 40 + y * w * 4;
    for (let x = 0; x < w * 4; x += 4) {
      out[dst + x] = rgba[src + x + 2];
      out[dst + x + 1] = rgba[src + x + 1];
      out[dst + x + 2] = rgba[src + x];
      out[dst + x + 3] = 255;
    }
  }
  return out;
}
