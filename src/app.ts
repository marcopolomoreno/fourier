/**
 * O app: projeto aberto, explorador (planilhas, gráficos, relatórios), vista do item escolhido,
 * arquivos, desfazer/refazer e os comandos de planilha e gráfico.
 */
import { buildGrid, MAX_LEVELS, PALETTE_LABEL, type PaletteName } from './core/colormap';
import { compile } from './core/expr';
import { parseProject, serialize } from './core/fpj';
import { opjKind, opjToProject } from './core/opj';
import { readForeign } from './core/opju';
import { decodeText, importText, splitUnits } from './core/importer';
import {
  bookOf, bookTitle, columnTitle, errFor, explorerRows, findItem, FOLDER_PREFIX, newColumn, newProject, newSheet, refreshFormulas, ROLE_LABEL, sheetsInBook, sameUnits, trajectoryColumns, trajectoryColumns3, uid, uniqueName, xFor,
  type Column, type GraphItem, type Item, type Project, type ReportItem, type Role, type Sheet, type WindowState,
} from './core/project';
import { CanvasPainter } from './plot/canvas';
import {
  addPanel, allLayers, BAND_LABEL, defaultSeries, KIND_LABEL, LINE_LABEL, lighten, newAxis, newBand, DEFAULT_VIEW, newColorMap, setLayer3d, newGraph, newInset, newTextNote, isInset, PALETTE, panelSpec, pruneBands, setLayerMap, SYMBOL_LABEL, usesX2, usesY2, xOwner,
  type Axis, type Band, type BandKind, type ColorMap, type Graph, type Layer, type PanelLabelPos, type PanelLabelStyle, type Series, type SeriesKind, type TextNote, type TimeColor, type Trajectory,
} from './plot/model';
import { FRONT_VIEW, normalizeView, SIDE_VIEW, TOP_VIEW } from './plot/projection';
import { renderGraph, type MapData, type Resolver } from './plot/render';
import { PdfPainter } from './plot/pdf';
import { SvgPainter } from './plot/svg';
import {
  APP_NAME, askUnsaved, askYesNo, baseName, closeWindow, inTauri, pickExport, pickImport, pickOpenForeign, pickOpenProject,
  pickSaveProject, readBytes, setTitle, showError, writeBytes, writeText,
} from './platform';
import { contextMenu, formDialog, type Field, type MenuItem } from './ui/dialogs';
import { resetPrefs } from './ui/prefs';
import { Grid } from './ui/grid';
import { GraphView, type GraphHit } from './ui/graphview';
import { renderReport } from './ui/report';
import { Workspace } from './ui/workspace';

const UNDO_LIMIT = 40;
const AXIS_NAME = { x: 'X', y: 'Y', z: 'Z', x2: 'X do topo', y2: 'Y da direita' } as const;
/** Escolhas do diálogo de trajetória; `z` e `shadows` valem na vista 3D. */
interface TrajectoryChoice { x: string; y: string; z?: string; equal: boolean; shadows: boolean; width: number; trajectory: Trajectory }

/** Conteúdo de uma janela: a vista do item. */
type View =
  | { kind: 'sheet'; grid: Grid; tabs: HTMLElement }
  | { kind: 'graph'; view: GraphView }
  | { kind: 'report'; el: HTMLElement };

export class App {
  project: Project = newProject();
  path: string | null = null;
  /** Arquivo de outro programa de onde veio o projeto (ainda não salvo como .fpj). */
  private importedFrom: string | null = null;
  dirty = false;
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
          { label: 'Renomear…', action: () => void this.renameItem(id) },
          { label: 'Maximizar / restaurar', action: () => this.toggleMaximize() },
          { separator: true, label: '' },
          { label: 'Fechar janela', action: () => this.closeWindow(id) },
        ]);
      },
    });
    explorer.addEventListener('keydown', (e) => {
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.current) { e.preventDefault(); void this.deleteItem(this.current); }
      if (e.key === 'Enter' && this.current) { e.preventDefault(); this.select(this.current); }
    });
    this.newProject(true);
  }

  // ============================================================ estado

  get item(): Item | undefined { return this.current ? this.project.items.find((i) => i.id === this.current) : undefined; }
  get sheet(): Sheet | undefined { const i = this.item; return i?.kind === 'sheet' ? i : undefined; }
  get graphItem(): GraphItem | undefined { const i = this.item; return i?.kind === 'graph' ? i : undefined; }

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
    this.dirty = true;
    this.refresh();
  }

  undo(): void {
    const s = this.undoStack.pop();
    if (!s) return this.status('Nada para desfazer');
    this.redoStack.push({ project: this.project, current: this.current });
    this.project = s.project;
    this.current = s.current && findItem(this.project, s.current) ? s.current : null;
    this.dirty = true;
    this.refresh();
  }

  redo(): void {
    const s = this.redoStack.pop();
    if (!s) return this.status('Nada para refazer');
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
      else if (v.kind === 'graph' && it.kind === 'graph') v.view.show(it.graph, this.resolver());
      else if (v.kind === 'report' && it.kind === 'report') renderReport(v.el, it);
    }
    this.updateChrome();
  }

  /** Explorador, aviso de área vazia, barra de ferramentas e título (sem redesenhar as vistas). */
  private updateChrome(): void {
    this.renderExplorer();
    const it = this.item;
    const none = this.workspace.ids().length === 0;
    this.emptyEl.hidden = !none;
    if (none) {
      this.emptyEl.innerHTML = this.project.items.length
        ? '<p>Nenhuma janela aberta.</p><p>Clique num item do projeto, à esquerda, para abri-lo.</p>'
        : '<p>Projeto vazio.</p><p>Importe um arquivo de dados (⌘I) ou crie uma planilha.</p>';
    }
    document.body.dataset.view = it?.kind ?? 'none';
    const name = this.path ? baseName(this.path) : this.importedFrom ? `${baseName(this.importedFrom)} (importado)` : 'Sem título';
    void setTitle(`${name}${this.dirty ? ' — editado' : ''} — ${APP_NAME}`);
  }

  /** Abre (ou traz à frente) a janela do item e a ativa. */
  select(id: string | null): void {
    this.current = id;
    this.refresh();
    if (this.item?.kind === 'sheet') this.grid.focus();
  }

  /** Clique numa janela: só muda a ativa, sem redesenhar o conteúdo. */
  activate(id: string): void {
    if (!findItem(this.project, id)) return;
    this.current = id;
    this.workspace.raise(id);
    this.updateChrome();
  }

  private add(item: Item, select = true): void {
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
      error: (m: string) => void showError(m),
      status: (m: string) => this.status(m),
    };
  }

  private openWindow(id: string, at?: WindowState): void {
    const it = findItem(this.project, id);
    if (!it || this.workspace.has(id)) return;
    const size = it.kind === 'graph'
      ? { w: Math.round(it.graph.width * 1.1 + 40), h: Math.round(it.graph.height * 1.1 + 40) }
      : it.kind === 'sheet' ? { w: 600, h: 420 }
      : { w: it.kind === 'report' && it.sideBySide ? 700 : 640, h: 460 };
    const body = this.workspace.open(id, it.kind, it.name, size, at);
    if (it.kind === 'sheet') {
      // planilha + faixa de abas embaixo (uma aba por planilha do projeto, como numa pasta de trabalho)
      body.classList.add('sheet-win');
      const gridEl = document.createElement('div');
      const tabs = document.createElement('div');
      tabs.className = 'sheet-tabs';
      body.append(gridEl, tabs);
      this.views.set(id, { kind: 'sheet', grid: new Grid(gridEl, this.gridHost()), tabs });
    }
    else if (it.kind === 'graph') {
      this.views.set(id, {
        kind: 'graph',
        view: new GraphView(body, {
          zoom: (li, xr, yr, y2, x2) => this.zoom(li, xr, yr, y2, x2),
          moveLegend: (li, fx, fy) => this.moveLegend(li, fx, fy),
          moveInset: (li, box) => this.moveInset(li, box),
          moveText: (id, fx, fy) => this.moveText(id, fx, fy),
          rotate: (li, az, el) => this.rotateView(li, az, el),
          edit: (hit) => this.editHit(hit),
          menu: (x, y, hit, at) => this.graphMenu(x, y, hit, at),
          status: (m) => this.status(m),
        }),
      });
      const v = this.views.get(id);
      if (v?.kind === 'graph') v.view.setReader(this.dataReader);
    } else {
      body.classList.add('report-view');
      this.views.set(id, { kind: 'report', el: body });
    }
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
        x.title = 'Apagar esta aba';
        x.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); if (e.button === 0) void this.deleteItem(it.id); });
        tab.append(x);
      }
      tab.title = it.id === winId ? 'Duplo clique para renomear' : 'Mostrar nesta janela';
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
    add.title = 'Nova aba nesta janela';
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
    if (v?.kind === 'sheet') v.grid.dispose();
    else if (v?.kind === 'graph') v.view.dispose();
    this.views.delete(id);
    this.workspace.close(id);
  }

  /** Fecha a janela (o item fica no explorador; um clique nele reabre). */
  closeWindow(id: string | null = this.current): void {
    if (!id || !this.workspace.has(id)) return;
    this.dropWindow(id);
    if (this.current === id) this.current = this.workspace.top();
    this.updateChrome();
    if (this.item?.kind === 'sheet') this.grid.focus();
  }

  /** Fecha todas; `forget` (ao trocar de projeto) esquece também posições e maximização. */
  closeAllWindows(forget = false): void {
    for (const id of this.workspace.ids()) this.dropWindow(id);
    if (forget) this.workspace.closeAll(true);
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

  // ============================================================ explorador

  /** Itens recolhidos no explorador, com tudo o que depende deles (só da tela; não vai para o arquivo). */
  private collapsed = new Set<string>();
  /** Último item ativo cujos ancestrais foram reabertos (só reabre quando o ativo muda, para a seta sempre funcionar). */
  private revealed: string | null = null;

  private renderExplorer(): void {
    const frag = document.createDocumentFragment();
    const icon = { sheet: '▦', graph: '◢', report: '≣' } as const;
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
        caret.title = shut ? 'Mostrar o que depende deste item' : 'Esconder o que depende deste item';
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
        ? `Pasta de planilhas: as abas de uma janela${opened ? '' : ' (janela fechada: clique para abrir)'}`
        : `${it!.kind === 'sheet' ? 'Planilha' : it!.kind === 'graph' ? 'Gráfico' : 'Relatório'}${opened ? '' : ' (janela fechada: clique para abrir)'}`;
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
      { label: 'Renomear pasta', action: () => this.renameInline(FOLDER_PREFIX + book) },
      open
        ? { label: 'Fechar janela', action: () => { for (const m of members) this.closeWindow(m); } }
        : { label: 'Abrir janela', action: () => this.select(members[0]) },
      { separator: true, label: '' },
      { label: 'Desfazer a pasta (cada planilha volta a ter janela própria)', action: () => this.ungroupBook(book) },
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
    const sheet = findItem(this.project, id)?.kind === 'sheet';
    const dupWindow = { label: sheet ? 'Duplicar planilha (nova janela)' : 'Duplicar', action: () => this.duplicateItem(id) };
    const dupTab = { label: fromTab ? 'Duplicar aba' : 'Duplicar como aba', action: () => this.duplicateItem(id, 'tab') };
    contextMenu(x, y, [
      { label: 'Renomear', action: () => this.renameInline(id) },
      ...(sheet ? (fromTab ? [dupTab, dupWindow] : [dupWindow, dupTab]) : [dupWindow]),
      ...(this.inFolder(id) ? [{ label: 'Tirar da pasta', action: () => this.moveSheet(id, null) }] : []),
      ...(this.workspace.has(id) ? [{ label: 'Fechar janela', action: () => this.closeWindow(id) }] : [{ label: 'Abrir janela', action: () => this.select(id) }]),
      { separator: true, label: '' },
      { label: fromTab ? 'Apagar aba' : sheet ? 'Apagar planilha' : 'Apagar', action: () => void this.deleteItem(id) },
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
    const it = findItem(this.project, id);
    if (!it) return;
    const v = await formDialog('Renomear', [{ kind: 'text', key: 'name', label: 'Nome', value: it.name }], {
      validate: (v) => (String(v.name).trim() ? null : 'O nome não pode ficar vazio.'),
    });
    if (!v || String(v.name).trim() === it.name) return;
    this.beginChange();
    it.name = String(v.name).trim();
    this.changed();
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
    const used = it.kind === 'sheet' && this.project.items.some((g) => g.kind === 'graph' && allLayers(g.graph).some((l) => l.map?.ref.sheet === id || l.series.some((s) => s.ref?.sheet === id)));
    if (used && !(await askYesNo(`“${it.name}” é usada em gráficos; as curvas e os mapas dela vão sumir. Apagar mesmo assim?`))) return;
    this.beginChange();
    // aba aberta com outras na pasta: a janela passa a mostrar a vizinha em vez de fechar
    if (it.kind === 'sheet' && this.workspace.has(id)) {
      const tabs = sheetsInBook(this.project, it);
      const sib = tabs[tabs.indexOf(it) + 1] ?? tabs[tabs.indexOf(it) - 1];
      if (sib && sib !== it) { this.swapWindow(id, sib.id); if (this.current === id) this.current = sib.id; }
    }
    this.project.items.splice(this.project.items.indexOf(it), 1);
    if (it.kind === 'sheet') for (const g of this.project.items) if (g.kind === 'graph') for (const l of allLayers(g.graph)) { l.series = l.series.filter((s) => s.ref?.sheet !== id); pruneBands(l); if (l.map?.ref.sheet === id) delete l.map; }
    if (this.current === id) this.current = null; // a janela da frente que sobrar vira a ativa
    this.changed();
  }

  // ============================================================ arquivos

  newProject(initial = false): void {
    this.closeAllWindows(true);
    this.project = newProject();
    this.path = null;
    this.importedFrom = null;
    this.undoStack = [];
    this.redoStack = [];
    this.add(newSheet(this.project, 'Planilha'));
    this.dirty = false;
    this.refresh();
    if (!initial) this.grid.focus();
  }

  async confirmDiscard(): Promise<boolean> {
    if (!this.dirty) return true;
    const r = await askUnsaved(`Salvar as alterações em “${this.path ? baseName(this.path) : 'Sem título'}”?`);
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

  /** Abre arquivos vindos do Finder ou arrastados: .fpj ou .opj abre o projeto; o resto é importado. */
  async openMany(paths: string[]): Promise<void> {
    const isProject = (p: string) => /\.(fpj|opju?)$/i.test(p);
    const projects = paths.filter(isProject);
    const data = paths.filter((p) => !isProject(p));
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
      this.dirty = false;
      this.undoStack = [];
      this.redoStack = [];
      this.restoreLayout();
      // o relatório fica atrás; na frente, o primeiro gráfico (ou a primeira planilha)
      const first = p.items.find((i) => i.kind === 'graph') ?? p.items.find((i) => i.kind === 'sheet');
      const report = p.items.find((i) => i.kind === 'report');
      if (report) this.select(report.id);
      if (first) this.select(first.id);
      this.status(`${baseName(path)} importado; salve como projeto do Fourier (.fpj) para guardar as alterações`);
    } catch (e) {
      await showError(`Não foi possível abrir ${baseName(path)}:\n${(e as Error).message}`);
    }
  }

  private async openPath(path: string, confirmed: boolean): Promise<void> {
    if (!confirmed && !(await this.confirmDiscard())) return;
    try {
      const p = parseProject(decodeText(await readBytes(path)));
      this.project = p;
      this.path = path;
      this.importedFrom = null;
      this.dirty = false;
      this.undoStack = [];
      this.redoStack = [];
      this.restoreLayout();
    } catch (e) {
      await showError(`Não foi possível abrir ${baseName(path)}:\n${(e as Error).message}`);
    }
  }

  async save(): Promise<boolean> {
    if (!this.path || !inTauri) return this.saveAs();
    return this.writeTo(this.path);
  }

  async saveAs(): Promise<boolean> {
    const path = await pickSaveProject(this.path ?? (this.importedFrom ? baseName(this.importedFrom).replace(/\.[^.]+$/, '.fpj') : 'Projeto.fpj'));
    if (!path) return false;
    return this.writeTo(path);
  }

  private async writeTo(path: string): Promise<boolean> {
    try {
      await writeText(path, serialize({ ...this.project, layout: this.workspace.layout() }));
      this.path = path;
      this.importedFrom = null;
      this.dirty = false;
      this.refresh();
      this.status(`Salvo em ${baseName(path)}`);
      return true;
    } catch (e) {
      await showError(`Não foi possível salvar:\n${(e as Error).message}`);
      return false;
    }
  }

  async importData(): Promise<void> {
    const paths = await pickImport();
    if (paths.length) await this.importPaths(paths);
  }

  /**
   * Importa cada arquivo numa planilha nova (ou na atual, se estiver vazia). Um projeto de outro
   * programa (.opj, reconhecido pelo conteúdo) não é texto: abre como projeto.
   */
  async importPaths(paths: string[]): Promise<void> {
    const texts: { path: string; bytes: Uint8Array }[] = [];
    let foreign: string | null = null;
    for (const path of paths) {
      try {
        const bytes = await readBytes(path);
        if (opjKind(bytes)) foreign ??= path;
        else texts.push({ path, bytes });
      } catch (e) {
        await showError(`Não foi possível importar ${baseName(path)}:\n${(e as Error).message}`);
      }
    }
    if (texts.length) await this.importTexts(texts);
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
        this.status(`${baseName(path)}: ${r.rows} linhas × ${r.columns.length} colunas (separador ${sepName(r.delimiter)}, decimal “${r.decimal}”)`);
      } catch (e) {
        await showError(`Não foi possível importar ${baseName(path)}:\n${(e as Error).message}`);
      }
    }
    if (last) { this.current = last.id; this.changed(); this.grid.focus(); }
    else this.undoStack.pop();
  }

  /** Esquece as escolhas lembradas pelos diálogos (FFT, ajuste, histograma…). */
  resetDialogPrefs(): void {
    resetPrefs();
    this.status('Os diálogos voltaram às escolhas padrão');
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
    const s = newSheet(this.project, 'Planilha');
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
    if (used && !(await askYesNo('Há gráficos usando essas colunas; as curvas e os mapas delas vão sumir. Apagar mesmo assim?'))) return;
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
          if (tr.color) Object.assign(tr.color, { min: null, max: null, title: 'Linha' });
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
    for (const c of cols) c.role = role;
    this.changed();
  }

  async columnProperties(): Promise<void> {
    const col = this.grid.selectedColumns()[0];
    if (!col) return;
    const v = await formDialog(`Coluna ${col.name}`, [
      { kind: 'text', key: 'name', label: 'Nome curto', value: col.name, hint: 'usado nas fórmulas' },
      { kind: 'text', key: 'longName', label: 'Nome longo', value: col.longName, hint: 'aceita ^{ } _{ } e \\alpha' },
      { kind: 'text', key: 'units', label: 'Unidade', value: col.units },
      { kind: 'select', key: 'role', label: 'Papel', value: col.role, options: (Object.keys(ROLE_LABEL) as Role[]).map((r) => [r, r === 'N' ? 'Desconsiderar' : ROLE_LABEL[r]]) },
      { kind: 'text', key: 'comment', label: 'Comentário', value: col.comment },
    ], {
      validate: (v) => {
        const n = String(v.name).trim();
        if (!/^[A-Za-z_]\w*$/.test(n)) return 'O nome curto deve começar com letra e ter só letras, números e _.';
        if (n !== col.name && this.sheet?.columns.some((c) => c.name === n)) return 'Já há uma coluna com esse nome.';
        return null;
      },
    });
    if (!v) return;
    this.beginChange();
    col.name = String(v.name).trim();
    col.longName = String(v.longName).trim();
    col.units = String(v.units).trim();
    col.role = v.role as Role;
    col.comment = String(v.comment).trim();
    this.changed();
  }

  async columnFormula(): Promise<void> {
    const s = this.sheet;
    const col = this.grid.selectedColumns()[0];
    if (!s || !col) return;
    const { evaluateFormula } = await import('./core/project');
    const names = s.columns.map((c) => c.name + (c.longName && /^[A-Za-z_]\w*$/.test(c.longName) ? ` (${c.longName})` : '')).join(', ');
    let values: number[] = [];
    const v = await formDialog(`Valores da coluna ${col.name}`, [
      { kind: 'text', key: 'f', label: `${col.name} =`, value: col.formula ?? '', mono: true, placeholder: 'ex.: 2*A + sin(B), i/10' },
      { kind: 'number', key: 'rows', label: 'Linhas', value: null, placeholder: 'as das colunas usadas', hint: 'para fórmulas só com i' },
      { kind: 'note', label: `Colunas: ${names}. A variável i é o número da linha. Funções: sin, cos, tan, exp, ln, log, sqrt, abs, atan2, gauss(x,xc,σ), lorentz(x,xc,w), voigt(x,xc,wG,wL)…` },
    ], {
      validate: (vv) => {
        try { values = evaluateFormula(s, String(vv.f), (vv.rows as number | null) ?? undefined); return null; }
        catch (e) { return (e as Error).message; }
      },
    });
    if (!v) return;
    this.beginChange();
    col.formula = String(v.f).trim();
    col.values = values;
    delete col.text;
    this.changed();
  }

  /** Recalcula as colunas com fórmula, na ordem da planilha. */
  recalculate(): void {
    const s = this.sheet;
    if (!s) return;
    import('./core/project').then(({ evaluateFormula }) => {
      this.beginChange();
      for (const c of s.columns) {
        if (!c.formula) continue;
        try { c.values = evaluateFormula(s, c.formula); } catch (e) { void showError(`Coluna ${c.name}: ${(e as Error).message}`); }
      }
      this.changed();
    });
  }

  private columnMenu(x: number, y: number): void {
    const items: MenuItem[] = [
      { label: 'Definir como X', action: () => this.setRole('X') },
      { label: 'Definir como Y', action: () => this.setRole('Y') },
      { label: 'Definir como erro em Y (yErr)', action: () => this.setRole('yErr') },
      { label: 'Definir como erro em X (xErr)', action: () => this.setRole('xErr') },
      { label: 'Definir como rótulo', action: () => this.setRole('L') },
      { label: 'Desconsiderar', action: () => this.setRole('N') },
      { separator: true, label: '' },
      { label: 'Valores por fórmula…', action: () => void this.columnFormula() },
      { label: 'Propriedades da coluna…', action: () => void this.columnProperties() },
      { separator: true, label: '' },
      { label: 'Inserir coluna antes', action: () => this.insertColumn() },
      { label: 'Adicionar coluna no fim', action: () => this.addColumn() },
      { label: 'Apagar coluna(s)', action: () => void this.deleteColumns() },
      { separator: true, label: '' },
      { label: 'Gráfico de dispersão', action: () => this.plot('scatter') },
      { label: 'Gráfico de linha', action: () => this.plot('line') },
      { label: 'Linha + símbolo', action: () => this.plot('linesymbol') },
      { label: 'Mapa de cor (X, Y, Z)…', action: () => void this.plotMap() },
      { label: 'Trajetória 2D (t, x, y)…', action: () => void this.plotTrajectory() },
      { label: 'Trajetória 3D (t, x, y, z)…', action: () => void this.plotTrajectory(true) },
    ];
    contextMenu(x, y, items);
  }

  private cellMenu(x: number, y: number): void {
    contextMenu(x, y, [
      { label: 'Recortar', action: () => document.execCommand('cut') },
      { label: 'Copiar', action: () => document.execCommand('copy') },
      { label: 'Colar', action: () => void this.pasteFromClipboard() },
      { label: 'Limpar', action: () => this.grid.clearSelection() },
    ]);
  }

  private async pasteFromClipboard(): Promise<void> {
    try {
      const t = await navigator.clipboard.readText();
      if (t) this.grid.pasteText(t);
    } catch {
      this.status('Use ⌘V para colar');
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
      return { x, y: y.values, yErr: col(r.yErr)?.values ?? null, xErr: col(r.xErr)?.values ?? null, t: col(s.trajectory?.t)?.values ?? null, z: col(r.z)?.values ?? null };
    };
    // o mesmo objeto para o mesmo mapa: o desenho monta a grade uma vez só
    const maps = new Map<string, MapData | null>();
    series.map = ({ ref }) => {
      const key = [ref.sheet, ref.x, ref.y, ref.z].join(' ');
      let d = maps.get(key);
      if (d === undefined) {
        const sheet = findItem(this.project, ref.sheet, 'sheet');
        const [x, y, z] = [ref.x, ref.y, ref.z].map((id) => sheet?.columns.find((c) => c.id === id)?.values);
        d = x && y && z ? { x, y, z } : null;
        maps.set(key, d);
      }
      return d;
    };
    return series;
  }

  // ============================================================ mapas de cor

  /** Com um gráfico de mapa em foco, abre as cores dele; numa planilha, cria um mapa. */
  async plotMap(): Promise<void> {
    const gi = this.graphItem;
    if (gi) {
      const li = allLayers(gi.graph).findIndex((l) => l.map);
      if (li >= 0) return this.mapDialog(li);
      void showError('Este gráfico não é um mapa. Escolha uma planilha com colunas X, Y e Z.');
      return;
    }
    const s = this.sheet;
    if (!s || s.columns.length < 3) { void showError('O mapa precisa de uma planilha com três colunas: X, Y e Z.'); return; }
    // três ou mais colunas selecionadas: as três primeiras; senão, as três primeiras com dados
    const picked = this.grid.selectedColumns();
    const filled = s.columns.filter((c) => c.values.some(Number.isFinite));
    const cols = picked.length >= 3 ? picked : filled.length >= 3 ? filled : s.columns;
    const start = newColorMap({ sheet: s.id, x: cols[0].id, y: cols[1].id, z: cols[2].id });
    const map = await this.askMap('Mapa de cor', s, start, true);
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
    this.add({ kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, 'Mapa'), graph: g });
    this.changed();
  }

  async mapDialog(li: number): Promise<void> {
    const l = this.layerOf(li);
    const old = l?.map;
    if (!l || !old) return;
    const s = findItem(this.project, old.ref.sheet, 'sheet');
    if (!s) { void showError('A planilha dos dados deste mapa não existe mais.'); return; }
    const map = await this.askMap('Cores do mapa', s, old, false);
    if (!map) return;
    this.beginChange();
    // colunas trocadas: os títulos que ainda eram os das colunas antigas acompanham
    const title = (id: string) => { const c = s.columns.find((q) => q.id === id); return c ? columnTitle(c) : ''; };
    if (l.xAxis.title === title(old.ref.x)) l.xAxis.title = title(map.ref.x);
    if (l.yAxis.title === title(old.ref.y)) l.yAxis.title = title(map.ref.y);
    if (map.bar.title === title(old.ref.z)) map.bar.title = title(map.ref.z);
    l.map = map;
    this.changed();
  }

  private async askMap(heading: string, s: Sheet, m: ColorMap, creating: boolean): Promise<ColorMap | null> {
    const columns = s.columns.map((c): [string, string] => [c.id, c.longName ? `${c.name} (${c.longName})` : c.name]);
    const values = (id: string) => s.columns.find((c) => c.id === id)?.values ?? [];
    const v = await formDialog(heading, [
      { kind: 'select', key: 'x', label: 'X', value: m.ref.x, options: columns },
      { kind: 'select', key: 'y', label: 'Y', value: m.ref.y, options: columns },
      { kind: 'select', key: 'z', label: 'Z (cor)', value: m.ref.z, options: columns },
      { kind: 'heading', label: 'Cores' },
      { kind: 'select', key: 'palette', label: 'Paleta', value: m.palette, options: Object.entries(PALETTE_LABEL) },
      { kind: 'check', key: 'reverse', label: 'Inverter a paleta', value: !!m.reverse },
      { kind: 'select', key: 'scale', label: 'Escala', value: m.scale, options: [['linear', 'Linear'], ['log', 'Logarítmica']] },
      { kind: 'number', key: 'min', label: 'Z de', value: m.min },
      { kind: 'number', key: 'max', label: 'Z até', value: m.max },
      { kind: 'number', key: 'levels', label: 'Faixas de cor', value: m.levels || null, placeholder: 'contínuo' },
      { kind: 'select', key: 'smooth', label: 'Entre os pontos', value: m.smooth ? 'smooth' : 'cells', options: [['smooth', 'Cores interpoladas'], ['cells', 'Uma célula por ponto']] },
      { kind: 'heading', label: 'Barra de cores' },
      { kind: 'check', key: 'bar', label: 'Mostrar a barra de cores', value: m.bar.show },
      { kind: 'text', key: 'barTitle', label: 'Título da barra', value: m.bar.title, hint: creating ? 'vazio = o nome da coluna Z' : 'vazio = sem título' },
    ], {
      ...(creating ? { remember: { id: 'map', keys: ['palette', 'reverse', 'scale', 'levels', 'smooth', 'bar'] } } : {}),
      validate: (vv) => {
        if (new Set([vv.x, vv.y, vv.z]).size < 3) return 'Escolha três colunas diferentes.';
        const min = vv.min as number | null, max = vv.max as number | null, n = vv.levels as number | null;
        if (min !== null && max !== null && !(max > min)) return '“Z até” deve ser maior que “Z de”.';
        if (vv.scale === 'log' && ((min !== null && min <= 0) || (max !== null && max <= 0))) return 'Na escala logarítmica os limites devem ser positivos.';
        if (n !== null && n !== 0 && !(Number.isInteger(n) && n >= 2 && n <= MAX_LEVELS)) return `Faixas de cor: de 2 a ${MAX_LEVELS}, ou vazio para contínuo.`;
        try { buildGrid(values(String(vv.x)), values(String(vv.y)), values(String(vv.z))); } catch (e) { return `Não dá para montar o mapa: ${(e as Error).message}.`; }
        return null;
      },
    });
    if (!v) return null;
    return {
      ref: { sheet: s.id, x: String(v.x), y: String(v.y), z: String(v.z) },
      palette: v.palette as PaletteName,
      ...(v.reverse ? { reverse: true } : {}),
      min: v.min as number | null, max: v.max as number | null,
      scale: v.scale as ColorMap['scale'],
      levels: (v.levels as number | null) ?? 0,
      smooth: v.smooth === 'smooth',
      bar: { show: !!v.bar, title: String(v.barTitle).trim() },
    };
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
        ? 'Este gráfico não tem trajetória 3D. Escolha uma planilha com as colunas x, y e z.'
        : 'Este gráfico não tem trajetória 2D. Escolha uma planilha, ou clique com o botão direito numa curva e escolha “Trajetória…”.');
      return;
    }
    const s = this.sheet;
    if (!s || s.columns.length < (three ? 3 : 2)) {
      void showError(three
        ? 'A trajetória 3D precisa de uma planilha com as colunas x, y e z (e, de preferência, o tempo).'
        : 'A trajetória precisa de uma planilha com as colunas x e y (e, de preferência, o tempo).');
      return;
    }
    // colunas selecionadas: uma a mais que as coordenadas = t primeiro; senão, o tempo é sugerido
    const picked = this.grid.selectedColumns();
    const chosen = picked.length >= (three ? 3 : 2) ? picked : [];
    const start = three ? trajectoryColumns3(s, chosen) : { ...trajectoryColumns(s, chosen), z: undefined };
    const r = await this.askTrajectory(three ? 'Trajetória 3D' : 'Trajetória', s, {
      x: start.x.id, y: start.y.id, z: start.z?.id, equal: !start.z || sameUnits([start.x, start.y, start.z]), shadows: false, width: 2,
      trajectory: { t: start.t?.id ?? null, color: { palette: 'viridis', min: null, max: null, bar: true, title: '' }, ends: true, arrows: 3 },
    }, true);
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
    this.add({ kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, three ? 'Trajetória 3D' : 'Trajetória'), graph: g });
    this.changed();
  }

  /** Trajetória de uma curva que já está no gráfico (cria, se ela ainda não é uma). */
  async trajectoryDialog(li: number, id: string): Promise<void> {
    const l = this.layerOf(li);
    const se = l?.series.find((q) => q.id === id);
    const ref = se?.ref;
    if (!l || !se || !ref) { void showError('Só curvas ligadas a uma planilha podem virar trajetória.'); return; }
    const s = findItem(this.project, ref.sheet, 'sheet');
    if (!s) { void showError('A planilha dos dados desta curva não existe mais.'); return; }
    const three = !!l.view3d;
    const old = se.trajectory;
    let start = { x: ref.x ?? s.columns[0].id, y: ref.y, z: three ? ref.z : undefined, t: old?.t ?? null };
    if (!old && s.columns.length >= 2) {
      // curva comum virando trajetória: se o X dela é a primeira coluna (e sobram outras), é o tempo
      const filled = s.columns.filter((c) => c.values.some(Number.isFinite));
      const own = [ref.x, ref.y, ...(three ? [ref.z] : [])].map((cid) => s.columns.find((c) => c.id === cid));
      const preferred = own.filter((c, i): c is Column => !!c && !(i === 0 && filled.length > own.length && c === filled[0]));
      const g = three ? trajectoryColumns3(s, preferred, true) : { ...trajectoryColumns(s, preferred, true), z: undefined };
      start = { x: g.x.id, y: g.y.id, z: g.z?.id, t: g.t?.id ?? null };
    }
    const r = await this.askTrajectory(three ? 'Trajetória 3D' : 'Trajetória', s, {
      x: start.x, y: start.y, z: start.z, equal: old || three ? !!l.equalScale : true, shadows: !!l.view3d?.shadows, width: se.lineWidth,
      trajectory: old ?? { t: start.t, color: { palette: 'viridis', min: null, max: null, bar: true, title: '' }, ends: true, arrows: 3 },
    }, !old);
    if (!r) return;
    this.beginChange();
    // colunas trocadas: os títulos que ainda eram os das colunas antigas acompanham
    const title = (cid: string | null | undefined) => { const c = s.columns.find((q) => q.id === cid); return c ? columnTitle(c) : ''; };
    if (l.xAxis.title === title(ref.x)) l.xAxis.title = title(r.x);
    if (l.yAxis.title === title(ref.y)) l.yAxis.title = title(r.y);
    if (l.view3d && l.view3d.zAxis.title === title(ref.z)) l.view3d.zAxis.title = title(r.z);
    if (r.x !== ref.x) ref.xErr = null;
    if (r.y !== ref.y) ref.yErr = null;
    Object.assign(ref, { x: r.x, y: r.y, ...(r.z ? { z: r.z } : {}) });
    se.trajectory = r.trajectory;
    se.lineWidth = r.width;
    if (se.kind === 'bar') se.kind = 'line';
    if (r.equal) l.equalScale = true; else delete l.equalScale;
    if (l.view3d) { if (r.shadows) l.view3d.shadows = true; else delete l.view3d.shadows; }
    this.changed();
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
    const l = this.layerOf(li);
    const view = l?.view3d;
    if (!l || !view) return;
    const v = await formDialog('Vista 3D', [
      { kind: 'number', key: 'azimuth', label: 'Azimute (°)', value: view.azimuth, hint: 'giro em torno de z; 0 = de frente' },
      { kind: 'number', key: 'elevation', label: 'Elevação (°)', value: view.elevation, hint: '0 = de lado; 90 = de cima; −90 = de baixo' },
      { kind: 'check', key: 'equal', label: 'Mesma escala nos três eixos', value: !!l.equalScale },
      { kind: 'check', key: 'shadows', label: 'Sombras da curva nas faces do fundo', value: !!view.shadows },
    ], {
      validate: (vv) => {
        if (vv.azimuth === null || vv.elevation === null) return 'Informe o azimute e a elevação.';
        if (Math.abs(vv.elevation as number) > 90) return 'A elevação vai de −90 a 90.';
        return null;
      },
    });
    if (!v) return;
    this.beginChange();
    Object.assign(view, normalizeView(v.azimuth as number, v.elevation as number));
    if (v.equal) l.equalScale = true; else delete l.equalScale;
    if (v.shadows) view.shadows = true; else delete view.shadows;
    this.changed();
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
    void showError(`${what} não vale num gráfico 3D.`);
    return true;
  }

  /** Acrescenta ao gráfico 3D `gi` uma trajetória com as colunas da planilha em foco. */
  private addTrajectory3d(gi: GraphItem, kind: SeriesKind): void {
    const s = this.sheet;
    const layer = gi.graph.layers[0];
    if (!s || s.columns.length < 3) { void showError('A trajetória 3D precisa de uma planilha com as colunas x, y e z.'); return; }
    const picked = this.grid.selectedColumns();
    const { t, x, y, z } = trajectoryColumns3(s, picked.length >= 3 ? picked : []);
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
      this.status('A mesma escala não vale com eixo logarítmico nem em painéis com o eixo X comum');
    }
  }

  private async askTrajectory(heading: string, s: Sheet, init: TrajectoryChoice, creating: boolean): Promise<TrajectoryChoice | null> {
    const three = init.z !== undefined;
    const columns = s.columns.map((c): [string, string] => [c.id, c.longName ? `${c.name} (${c.longName})` : c.name]);
    const column = (id: string) => s.columns.find((c) => c.id === id);
    const tr = init.trajectory;
    const c: TimeColor = tr.color ?? { palette: 'viridis', min: null, max: null, bar: true, title: '' };
    const v = await formDialog(heading, [
      { kind: 'select', key: 'x', label: 'x', value: init.x, options: columns },
      { kind: 'select', key: 'y', label: 'y', value: init.y, options: columns },
      ...(three ? [{ kind: 'select', key: 'z', label: 'z', value: init.z!, options: columns } as Field] : []),
      { kind: 'select', key: 't', label: 'Tempo (t)', value: tr.t ?? '', options: [['', 'Número da linha'], ...columns] },
      { kind: 'note', label: 'Os pontos são ligados na ordem das linhas; uma linha vazia separa trechos.' },
      { kind: 'check', key: 'equal', label: three ? 'Mesma escala nos três eixos' : 'Mesma escala em x e y', value: init.equal },
      ...(three ? [{ kind: 'check', key: 'shadows', label: 'Sombras da curva nas faces do fundo', value: init.shadows } as Field] : []),
      { kind: 'number', key: 'width', label: 'Espessura da linha', value: init.width },
      { kind: 'heading', label: 'Sentido' },
      { kind: 'check', key: 'ends', label: 'Marcar o começo (círculo) e o fim (quadrado)', value: tr.ends },
      { kind: 'number', key: 'arrows', label: 'Setas de sentido', value: tr.arrows || null, placeholder: 'nenhuma' },
      { kind: 'heading', label: 'Cor segundo o tempo' },
      { kind: 'check', key: 'color', label: 'Colorir a curva segundo t', value: !!tr.color },
      { kind: 'select', key: 'palette', label: 'Paleta', value: c.palette, options: Object.entries(PALETTE_LABEL) },
      { kind: 'check', key: 'reverse', label: 'Inverter a paleta', value: !!c.reverse },
      { kind: 'number', key: 'min', label: 't de', value: c.min },
      { kind: 'number', key: 'max', label: 't até', value: c.max },
      { kind: 'check', key: 'bar', label: 'Mostrar a barra de cores', value: c.bar },
      { kind: 'text', key: 'barTitle', label: 'Título da barra', value: c.title, hint: creating || !tr.color ? 'vazio = o nome da coluna do tempo' : 'vazio = sem título' },
    ], {
      ...(creating ? { remember: { id: three ? 'trajectory3d' : 'trajectory', keys: [three ? 'shadows' : 'equal', 'width', 'ends', 'arrows', 'color', 'palette', 'reverse', 'bar'] } } : {}),
      validate: (vv) => {
        if (vv.x === vv.y || (three && (vv.z === vv.x || vv.z === vv.y))) return three ? 'Escolha colunas diferentes para x, y e z.' : 'Escolha colunas diferentes para x e y.';
        const w = vv.width as number | null, n = vv.arrows as number | null;
        const min = vv.min as number | null, max = vv.max as number | null;
        if (w === null || !(w > 0)) return 'A espessura da linha deve ser positiva.';
        if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 50)) return 'Setas de sentido: de 0 a 50.';
        if (min !== null && max !== null && !(max > min)) return '“t até” deve ser maior que “t de”.';
        return null;
      },
    });
    if (!v) return null;
    const t = String(v.t) || null;
    const timeName = (id: string | null) => { const q = id ? column(id) : undefined; return q ? columnTitle(q) : 'Linha'; };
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

  /** Curvas para as colunas Y selecionadas (com X e erros associados). */
  private seriesFromSelection(kind: SeriesKind, start: number): { series: Series[]; xCol: Column | null } | null {
    const s = this.sheet;
    if (!s) return null;
    let cols = this.grid.selectedColumns();
    let ys = cols.filter((c) => c.role === 'Y');
    if (ys.length === 0 && cols.length === 1 && cols[0].role !== 'X') ys = cols;
    if (ys.length === 0) {
      // nada selecionado: todas as Y da planilha
      cols = s.columns;
      ys = s.columns.filter((c) => c.role === 'Y' && c.values.length);
    }
    if (ys.length === 0) { void showError('Selecione uma ou mais colunas Y para fazer o gráfico.'); return null; }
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
    if (all.length === 0) { this.status('Este gráfico não tem curvas de dados para mudar o tipo'); return; }
    if (all.every((s) => s.kind === kind)) { this.status(`As curvas já são “${KIND_LABEL[kind]}”`); return; }
    this.beginChange();
    for (const s of all) s.kind = kind;
    this.changed();
    this.status(`Tipo das curvas: ${KIND_LABEL[kind]}`);
  }

  plot(kind: SeriesKind): void {
    // gráfico em foco: o botão muda o tipo das curvas dele em vez de criar outro gráfico
    const open = this.graphItem;
    if (open) { this.setGraphKind(open, kind); return; }
    const s = this.sheet;
    if (!s) { void showError('Escolha uma planilha e selecione as colunas para o gráfico.'); return; }
    const r = this.seriesFromSelection(kind, 0);
    if (!r) return;
    this.beginChange();
    const g = newGraph(uid(this.project, 'l'));
    const layer = g.layers[0];
    layer.series = r.series;
    layer.xAxis.title = r.xCol ? columnTitle(r.xCol) : 'Linha';
    const firstY = s.columns.find((c) => c.id === r.series[0].ref!.y)!;
    layer.yAxis.title = columnTitle(firstY);
    layer.legend.show = r.series.length > 1;
    const item: GraphItem = { kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, 'Gráfico'), graph: g };
    this.add(item);
    this.changed();
  }

  /** Acrescenta as colunas selecionadas a um gráfico existente. */
  async addToGraph(): Promise<void> {
    const graphs = this.project.items.filter((i): i is GraphItem => i.kind === 'graph');
    if (!this.sheet || graphs.length === 0) { void showError('Selecione colunas numa planilha; é preciso já haver um gráfico.'); return; }
    const maxPanels = Math.max(...graphs.map((g) => g.graph.layers.length));
    const v = await formDialog('Adicionar ao gráfico', [
      { kind: 'select', key: 'g', label: 'Gráfico', value: graphs[graphs.length - 1].id, options: graphs.map((g) => [g.id, g.name]) },
      // num gráfico 3D o que se acrescenta é uma trajetória: linha
      { kind: 'select', key: 'kind', label: 'Tipo', value: graphs[graphs.length - 1].graph.layers.some((l) => l.view3d) ? 'line' : 'scatter', options: Object.entries(KIND_LABEL) },
      { kind: 'select', key: 'panel', label: 'Painel', value: '0', options: [...Array.from({ length: maxPanels }, (_, i): [string, string] => [String(i), i === 0 ? 'Painel 1 (o primeiro)' : `Painel ${i + 1}`]), ['new', 'Novo painel']] },
      { kind: 'note', label: 'Painéis só existem em gráficos que já os têm; um painel que não existe no gráfico escolhido cai no primeiro.' },
    ]);
    if (!v) return;
    const gi = graphs.find((g) => g.id === v.g)!;
    const g = gi.graph;
    if (g.layers.some((l) => l.view3d)) {
      if (v.panel === 'new') { void showError('Um gráfico 3D tem um painel só: a nova trajetória entra na mesma caixa (escolha “Painel 1”).'); return; }
      this.addTrajectory3d(gi, v.kind as SeriesKind);
      return;
    }
    const idx = v.panel === 'new' ? -1 : Number(v.panel);
    const existing = idx >= 0 && idx < g.layers.length ? g.layers[idx] : g.layers[0];
    const r = this.seriesFromSelection(v.kind as SeriesKind, v.panel === 'new' ? 0 : existing.series.length);
    if (!r) return;
    this.beginChange();
    let layer = existing;
    if (v.panel === 'new') {
      layer = addPanel(g, uid(this.project, 'l'));
      const firstY = this.sheet?.columns.find((c) => c.id === r.series[0].ref!.y);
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
    this.status(this.dataReader ? 'Leitor de dados ligado: passe o mouse perto de uma curva' : 'Leitor de dados desligado');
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

  private editHit(hit: GraphHit): void {
    if (hit.kind === 'text') void this.textDialog(hit.id);
    else if (hit.kind === 'axis') void this.axisDialog(hit.layer, hit.axis);
    else if (hit.kind === 'series') void this.seriesDialog(hit.layer, hit.seriesId);
    else if (hit.kind === 'legend') void this.legendDialog(hit.layer);
    else if (hit.kind === 'colorbar') void this.mapDialog(hit.layer);
    else if (hit.kind === 'timebar') void this.trajectoryDialog(hit.layer, hit.seriesId);
    else if (hit.kind === 'plot') this.rescale();
    else void this.graphDialog();
  }

  private graphMenu(x: number, y: number, hit: GraphHit, at: { fx: number; fy: number }): void {
    const items: MenuItem[] = [];
    if (hit.kind === 'text') {
      const id = hit.id;
      items.push(
        { label: 'Editar texto…', action: () => void this.textDialog(id) },
        { label: 'Duplicar texto', action: () => this.duplicateText(id) },
        { label: 'Remover texto', action: () => this.removeText(id) },
        { separator: true, label: '' },
      );
    }
    items.push({ label: 'Adicionar texto aqui…', action: () => void this.textDialog(null, at.fx, at.fy) }, { separator: true, label: '' });
    if (hit.kind === 'series' || hit.kind === 'timebar') {
      items.push({ label: 'Propriedades da curva…', action: () => void this.seriesDialog(hit.layer, hit.seriesId) });
      const se = this.layerOf(hit.layer)?.series.find((q) => q.id === hit.seriesId);
      if (se?.ref) items.push({ label: 'Trajetória…', action: () => void this.trajectoryDialog(hit.layer, hit.seriesId) });
      if (se?.trajectory && !this.layerOf(hit.layer)?.view3d) items.push({ label: 'Tirar a trajetória', action: () => this.removeTrajectory(hit.layer, hit.seriesId) });
      items.push({ label: 'Remover curva', action: () => this.removeSeries(hit.layer, hit.seriesId) });
      items.push({ separator: true, label: '' });
    }
    if ('layer' in hit && this.layerOf(hit.layer)?.map) {
      const li = hit.layer;
      items.push({ label: 'Cores do mapa…', action: () => void this.mapDialog(li) }, { separator: true, label: '' });
    }
    if (hit.kind === 'axis') items.push({ label: `Eixo ${AXIS_NAME[hit.axis]}…`, action: () => void this.axisDialog(hit.layer, hit.axis) }, { separator: true, label: '' });
    if ('layer' in hit && this.graphItem && isInset(this.graphItem.graph, hit.layer)) {
      const li = hit.layer;
      items.push({ label: 'Propriedades do inserido…', action: () => void this.insetDialog(li) }, { label: 'Remover o inserido', action: () => this.removeInset(li) }, { separator: true, label: '' });
    } else if ('layer' in hit && (this.graphItem?.graph.layers.length ?? 0) > 1) {
      const li = hit.layer;
      items.push({ label: this.layerOf(li)?.role === 'residuals' ? 'Remover painel de resíduos' : `Remover o painel ${li + 1}`, action: () => this.removePanel(li) }, { separator: true, label: '' });
    }
    const at3d = 'layer' in hit ? hit.layer : 0;
    if (this.layerOf(at3d)?.view3d) {
      items.push(
        { label: 'Reescalar (automático)', action: () => this.rescale() },
        { separator: true, label: '' },
        ...([['Vista inicial', DEFAULT_VIEW], ['Vista de cima (x–y)', TOP_VIEW], ['Vista de frente (x–z)', FRONT_VIEW], ['Vista de lado (y–z)', SIDE_VIEW]] as const)
          .map(([label, v]) => ({ label, action: () => this.rotateView(at3d, v.azimuth, v.elevation) })),
        { label: 'Vista 3D (ângulos)…', action: () => void this.viewDialog(at3d) },
        { separator: true, label: '' },
        { label: 'Mesma escala nos três eixos', checked: !!this.layerOf(at3d)!.equalScale, action: () => this.toggleEqualScale(at3d) },
        { label: 'Sombras nas faces do fundo', checked: !!this.layerOf(at3d)!.view3d!.shadows, action: () => this.toggleShadows(at3d) },
        { separator: true, label: '' },
        { label: 'Eixo X…', action: () => void this.axisDialog(at3d, 'x') },
        { label: 'Eixo Y…', action: () => void this.axisDialog(at3d, 'y') },
        { label: 'Eixo Z…', action: () => void this.axisDialog(at3d, 'z') },
        { label: 'Legenda…', action: () => void this.legendDialog(at3d) },
        { label: 'Página e fontes…', action: () => void this.graphDialog() },
        { separator: true, label: '' },
        ...this.exportItems(),
      );
      contextMenu(x, y, items);
      return;
    }
    items.push(
      { label: 'Reescalar (automático)', action: () => this.rescale() },
      { label: 'Mesma escala em X e Y', checked: !!this.layerOf('layer' in hit ? hit.layer : 0)?.equalScale, action: () => this.toggleEqualScale('layer' in hit ? hit.layer : 0) },
      { label: 'Eixo X…', action: () => void this.axisDialog(Math.max(0, 'layer' in hit ? hit.layer : 0), 'x') },
      { label: 'Eixo Y…', action: () => void this.axisDialog(Math.max(0, 'layer' in hit ? hit.layer : 0), 'y') },
      { label: 'Eixo Y direito e X do topo…', action: () => void this.extraAxesDialog(Math.max(0, 'layer' in hit ? hit.layer : 0)) },
      { label: 'Gráfico inserido…', action: () => void this.insetDialog(-1, Math.max(0, 'layer' in hit && !isInset(this.graphItem!.graph, hit.layer) ? hit.layer : 0)) },
      { label: 'Curvas deslocadas…', action: () => void this.shiftDialog(Math.max(0, 'layer' in hit ? hit.layer : 0)) },
      { label: 'Faixas sombreadas…', action: () => void this.bandsDialog(Math.max(0, 'layer' in hit ? hit.layer : 0)) },
      { label: 'Legenda…', action: () => void this.legendDialog('layer' in hit ? hit.layer : 0) },
      { label: 'Página e fontes…', action: () => void this.graphDialog() },
      { label: 'Painéis e rótulos…', action: () => void this.panelsDialog() },
      { separator: true, label: '' },
      ...this.exportItems(),
    );
    contextMenu(x, y, items);
  }

  private exportItems(): MenuItem[] {
    return [
      { label: 'Copiar imagem', action: () => void this.copyGraphImage() },
      { label: 'Exportar PNG…', action: () => void this.exportGraph('png') },
      { label: 'Exportar SVG…', action: () => void this.exportGraph('svg') },
      { label: 'Exportar PDF…', action: () => void this.exportGraph('pdf') },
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
    if (this.refuse3d('A divisão em painéis')) return;
    const g = this.graphItem?.graph;
    if (!g) { void showError('Escolha um gráfico.'); return; }
    const spec = panelSpec(g);
    const pl = g.panelLabels ?? { style: 'none' as PanelLabelStyle, pos: 'tl' as PanelLabelPos };
    const fields: Field[] = [];
    if (spec) {
      fields.push(
        { kind: 'heading', label: `Disposição dos ${g.layers.length} painéis` },
        { kind: 'number', key: 'cols', label: 'Colunas', value: spec.cols, hint: '1 = empilhados' },
        { kind: 'number', key: 'gapY', label: 'Espaço entre linhas (px)', value: spec.gapY },
        { kind: 'number', key: 'gapX', label: 'Espaço entre colunas (px)', value: spec.cols === 1 && spec.gapX === 0 ? 12 : spec.gapX },
        { kind: 'text', key: 'rows', label: 'Alturas relativas', value: spec.rowWeights.join(' '), hint: 'ex.: 3 1' },
        { kind: 'text', key: 'colw', label: 'Larguras relativas', value: spec.colWeights.join(' ') },
        { kind: 'check', key: 'share', label: 'Eixo X compartilhado em cada coluna', value: spec.shareX },
      );
    } else fields.push({ kind: 'note', label: 'Com um painel só não há disposição a escolher. Para ter vários, use “Adicionar colunas a um gráfico…” e escolha “Novo painel”.' });
    fields.push(
      { kind: 'heading', label: 'Rótulos dos painéis' },
      { kind: 'select', key: 'style', label: 'Estilo', value: pl.style, options: [['none', 'Sem rótulos'], ['(a)', '(a), (b), (c)'], ['a)', 'a), b), c)'], ['a', 'a, b, c'], ['(A)', '(A), (B), (C)'], ['A', 'A, B, C']] },
      { kind: 'select', key: 'pos', label: 'Posição', value: pl.pos, options: [['tl', 'Alto à esquerda'], ['tr', 'Alto à direita'], ['bl', 'Embaixo à esquerda'], ['br', 'Embaixo à direita']] },
      { kind: 'number', key: 'size', label: 'Tamanho (px)', value: pl.size ?? null, placeholder: '1,1 × a base' },
      { kind: 'check', key: 'bold', label: 'Negrito', value: !!pl.bold },
    );
    const weights = (t: unknown, k: number): number[] | null => {
      const w = String(t).trim().split(/[\s;]+/).filter(Boolean).map((x) => Number(x.replace(',', '.')));
      return w.length >= 1 && w.length <= k + 20 && w.every((x) => Number.isFinite(x) && x > 0) ? w : null;
    };
    const v = await formDialog('Painéis e rótulos', fields, {
      validate: (vv) => {
        if (spec) {
          const c = vv.cols as number | null;
          if (c === null || !Number.isInteger(c) || c < 1 || c > g.layers.length) return `Colunas: um inteiro de 1 a ${g.layers.length}.`;
          if (!weights(vv.rows, g.layers.length) || !weights(vv.colw, g.layers.length)) return 'As alturas e larguras relativas são números positivos separados por espaço.';
          if (((vv.gapX as number) ?? 0) < 0 || ((vv.gapY as number) ?? 0) < 0) return 'Os espaços não podem ser negativos.';
        }
        return vv.size !== null && (vv.size as number) < 4 ? 'O tamanho do rótulo deve ser pelo menos 4.' : null;
      },
    });
    if (!v) return;
    this.beginChange();
    if (spec) {
      const cols = v.cols as number, rw = weights(v.rows, g.layers.length)!, cw = weights(v.colw, g.layers.length)!;
      const gapX = (v.gapX as number | null) ?? 0, gapY = (v.gapY as number | null) ?? 0;
      if (cols === 1) { g.stack = { weights: rw, gap: gapY, shareX: !!v.share }; g.grid = null; }
      else { g.grid = { cols, gapX, gapY, rowWeights: rw, colWeights: cw, shareX: !!v.share }; g.stack = null; }
    }
    g.panelLabels = { style: v.style as PanelLabelStyle, pos: v.pos as PanelLabelPos, bold: !!v.bold, ...(v.size !== null ? { size: v.size as number } : {}) };
    this.changed();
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
    const g = this.graphItem?.graph;
    if (!g) { void showError('Escolha um gráfico.'); return; }
    const old = id ? g.texts?.find((t) => t.id === id) : undefined;
    if (id && !old) return;
    const t: TextNote = old ?? newTextNote(uid(this.project, 't'), fx, fy, '');
    const v = await formDialog(old ? 'Editar texto' : 'Novo texto', [
      { kind: 'area', key: 'text', label: 'Texto', value: t.text, rows: 4, hint: 'Enter começa uma nova linha.' },
      { kind: 'note', label: 'Letras gregas: \\alpha \\beta \\Delta \\mu \\omega … · Subscrito: I_0 ou I_{max} · Sobrescrito: x^2 ou 10^{-3} · Símbolos: \\pm \\times \\deg \\AA' },
      { kind: 'number', key: 'size', label: 'Tamanho (px)', value: t.size ?? null, placeholder: `${g.fontSize} (padrão)` },
      { kind: 'color', key: 'color', label: 'Cor', value: t.color },
      { kind: 'select', key: 'align', label: 'Alinhamento', value: t.align, options: [['left', 'À esquerda'], ['center', 'Centralizado'], ['right', 'À direita']] },
      { kind: 'check', key: 'bold', label: 'Negrito', value: !!t.bold },
      { kind: 'check', key: 'italic', label: 'Itálico', value: !!t.italic },
      { kind: 'check', key: 'frame', label: 'Moldura com fundo branco', value: !!t.frame },
      ...(old ? [{ kind: 'check', key: 'remove', label: 'Remover este texto', value: false } as Field] : []),
    ], {
      validate: (vv) => {
        if (vv.remove) return null;
        if (!String(vv.text).trim()) return 'Escreva o texto.';
        const sz = vv.size as number | null;
        return sz !== null && !(sz >= 4 && sz <= 200) ? 'O tamanho vai de 4 a 200 px.' : null;
      },
    });
    if (!v) return;
    if (v.remove) { this.removeText(t.id); return; }
    this.beginChange();
    Object.assign(t, { text: String(v.text), color: String(v.color), align: v.align as TextNote['align'] });
    for (const k of ['bold', 'italic', 'frame'] as const) { if (v[k]) t[k] = true; else delete t[k]; }
    if (v.size === null) delete t.size; else t.size = v.size as number;
    if (!old) (g.texts ??= []).push(t);
    this.changed();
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
    if (this.refuse3d('O gráfico inserido')) return;
    const gi = this.graphItem;
    if (!gi) { void showError('Escolha um gráfico.'); return; }
    const g = gi.graph;
    if (li === 0) {
      // vindo do menu: novo, ou escolhe um dos que já existem
      li = -1;
      if (g.insets?.length) {
        const pick = await formDialog('Gráfico inserido', [
          { kind: 'select', key: 'which', label: 'Inserido', value: '-1', options: [['-1', 'Novo inserido'], ...g.insets.map((_, i): [string, string] => [String(g.layers.length + i), `Inserido ${i + 1}`])] },
        ], { ok: 'Continuar' });
        if (!pick) return;
        li = Number(pick.which);
      }
    }
    const editing = li >= g.layers.length;
    const l = editing ? allLayers(g)[li] : null;
    const src = editing ? g.layers[l!.inset?.parent ?? 0] : g.layers[parent];
    if (!src) return;
    if (!editing && src.series.length === 0) { void showError('O painel ainda não tem curvas para ampliar.'); return; }
    const box = l?.box ?? newInset('', 0).box!;
    const pct = (x: number) => Math.round(x * 1000) / 10;
    const fields: Field[] = [
      { kind: 'heading', label: 'Região mostrada' },
      { kind: 'number', key: 'x0', label: 'X de', value: l?.xAxis.min ?? null, placeholder: 'automático' },
      { kind: 'number', key: 'x1', label: 'X até', value: l?.xAxis.max ?? null, placeholder: 'automático' },
      { kind: 'number', key: 'y0', label: 'Y de', value: l?.yAxis.min ?? null, placeholder: 'automático' },
      { kind: 'number', key: 'y1', label: 'Y até', value: l?.yAxis.max ?? null, placeholder: 'automático' },
      ...(editing ? [] : [{ kind: 'note', label: 'Y em branco: o programa usa a faixa das curvas dentro do X escolhido. X em branco mostra tudo.' } as Field]),
      { kind: 'check', key: 'region', label: 'Marcar a região no gráfico principal', value: l?.inset?.region ?? true },
      { kind: 'heading', label: 'Posição e tamanho (% da página)' },
      { kind: 'number', key: 'bx', label: 'Esquerda', value: pct(box.x) },
      { kind: 'number', key: 'by', label: 'Topo', value: pct(box.y) },
      { kind: 'number', key: 'bw', label: 'Largura', value: pct(box.w) },
      { kind: 'number', key: 'bh', label: 'Altura', value: pct(box.h) },
      { kind: 'number', key: 'scale', label: 'Tamanho da fonte (% da página)', value: Math.round((l?.inset?.fontScale ?? 0.75) * 100) },
      { kind: 'note', label: 'Com o mouse: arraste a borda do inserido para mover e o canto de baixo à direita para redimensionar.' },
      ...(editing ? [{ kind: 'check', key: 'remove', label: 'Remover este inserido', value: false } as Field] : []),
    ];
    const v = await formDialog(editing ? 'Gráfico inserido' : 'Novo gráfico inserido', fields, {
      validate: (vv) => {
        if (vv.remove) return null;
        const n = (k: string) => vv[k] as number | null;
        if (n('x0') !== null && n('x1') !== null && n('x0') === n('x1')) return '“X de” e “X até” não podem ser iguais.';
        if (n('y0') !== null && n('y1') !== null && n('y0') === n('y1')) return '“Y de” e “Y até” não podem ser iguais.';
        if ((n('x0') === null) !== (n('x1') === null) || (n('y0') === null) !== (n('y1') === null)) return 'Preencha os dois limites de cada eixo, ou deixe os dois em branco.';
        if (!(n('bw')! >= 5 && n('bh')! >= 5 && n('bw')! <= 100 && n('bh')! <= 100)) return 'Largura e altura de 5 a 100%.';
        if (!(n('scale')! >= 30 && n('scale')! <= 200)) return 'Fonte entre 30 e 200%.';
        return null;
      },
    });
    if (!v) return;
    this.beginChange();
    if (editing && v.remove) {
      g.insets!.splice(li - g.layers.length, 1);
      if (g.insets!.length === 0) delete g.insets;
      this.changed();
      return;
    }
    const ins = l ?? newInset(uid(this.project, 'l'), parent);
    const num = (k: string) => v[k] as number | null;
    ins.box = { x: num('bx')! / 100, y: num('by')! / 100, w: num('bw')! / 100, h: num('bh')! / 100 };
    ins.inset = { parent: ins.inset?.parent ?? parent, region: !!v.region, fontScale: num('scale')! / 100 };
    if (!editing) {
      // cópias das curvas do painel (mesmos dados), sem barras de erro pesadas na legenda
      ins.series = src.series.map((s) => ({ ...structuredClone(s), id: uid(this.project, 'r') }));
      ins.xAxis = { ...newAxis(), scale: src.xAxis.scale };
      ins.yAxis = { ...newAxis(), scale: src.yAxis.scale };
      (g.insets ??= []).push(ins);
    }
    const hasX = num('x0') !== null;
    ins.xAxis.min = hasX ? num('x0') : null; ins.xAxis.max = hasX ? num('x1') : null;
    if (num('y0') !== null) { ins.yAxis.min = num('y0'); ins.yAxis.max = num('y1'); }
    else if (hasX) {
      // Y automático dentro da região X (senão a faixa seria a de todos os dados)
      const [lo, hi] = this.yExtentIn(ins, Math.min(num('x0')!, num('x1')!), Math.max(num('x0')!, num('x1')!));
      ins.yAxis.min = lo; ins.yAxis.max = hi;
    } else { ins.yAxis.min = null; ins.yAxis.max = null; }
    this.changed();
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
    if (this.refuse3d('O deslocamento de curvas')) return;
    const l = this.layerOf(li);
    if (!l || l.series.length === 0) { void showError('Este painel ainda não tem curvas.'); return; }
    const shown = l.series.filter((s) => s.visible);
    const cur = shown.length > 1 ? (shown[1].yOffset ?? 0) - (shown[0].yOffset ?? 0) : 0;
    const v = await formDialog('Curvas deslocadas', [
      { kind: 'number', key: 'step', label: 'Deslocamento entre curvas', value: cur || null, hint: 'a 1ª fica onde está, a 2ª sobe este tanto, a 3ª o dobro… (negativo desce)' },
      { kind: 'check', key: 'clear', label: 'Remover todos os deslocamentos', value: false },
      { kind: 'select', key: 'lbl', label: 'Rótulo de cada curva', value: shown[0]?.label?.pos ?? 'none', options: [['none', 'Sem rótulo'], ['end', 'No fim da curva (nome da curva)'], ['start', 'No começo da curva (nome da curva)']] },
      { kind: 'check', key: 'hideLegend', label: 'Esconder a legenda', value: !l.legend.show },
      { kind: 'note', label: 'O rótulo usa o nome da curva; para outro texto, use o diálogo de cada curva. Em escala logarítmica o deslocamento é somado a Y (valores não positivos somem).' },
    ]);
    if (!v) return;
    this.beginChange();
    if (v.clear) for (const s of l.series) delete s.yOffset;
    else if (v.step !== null && v.step !== 0) shown.forEach((s, k) => { const o = (v.step as number) * k + (shown[0].yOffset ?? 0); if (o) s.yOffset = o; else delete s.yOffset; });
    for (const s of shown) {
      if (v.lbl === 'none') delete s.label;
      else s.label = { pos: v.lbl as 'end' | 'start', ...(s.label?.text ? { text: s.label.text } : {}) };
    }
    l.legend.show = !v.hideLegend;
    this.changed();
  }

  /** Faixas sombreadas do painel: entre duas curvas, curva ± erro, curva ± valor fixo. */
  async bandsDialog(li: number): Promise<void> {
    if (this.refuse3d('A faixa sombreada')) return;
    const l = this.layerOf(li);
    if (!l) { void showError('Escolha um gráfico.'); return; }
    if (l.series.length === 0) { void showError('Este painel ainda não tem curvas.'); return; }
    const serOpts = l.series.map((s, i): [string, string] => [s.id, s.name || `Curva ${i + 1}`]);
    let target: Band | null = null;
    const bands = l.bands ?? [];
    if (bands.length > 0) {
      const pick = await formDialog('Faixas sombreadas', [
        { kind: 'select', key: 'band', label: 'Faixa', value: '+', options: [['+', 'Nova faixa'], ...bands.map((b, i): [string, string] => [b.id, b.name || `Faixa ${i + 1} (${BAND_LABEL[b.kind]})`])] },
      ], { ok: 'Continuar' });
      if (!pick) return;
      target = bands.find((b) => b.id === pick.band) ?? null;
    }
    const editing = !!target;
    const b: Band = target ?? newBand(uid(this.project, 'b'), l.series[0].id, l.series[0].color);
    const v = await formDialog(editing ? 'Editar faixa' : 'Nova faixa', [
      { kind: 'select', key: 'kind', label: 'Tipo', value: b.kind, options: Object.entries(BAND_LABEL) },
      { kind: 'select', key: 'a', label: 'Curva', value: b.a, options: serOpts },
      { kind: 'select', key: 'b', label: 'Até a curva', value: b.b ?? l.series[1]?.id ?? l.series[0].id, options: serOpts },
      { kind: 'number', key: 'delta', label: '± valor fixo (em Y)', value: b.delta ?? null, hint: 'só no tipo “± valor fixo”' },
      { kind: 'note', label: '“Entre duas curvas” usa a curva e a “Até a curva”; “± erro” usa a coluna de erro em Y da curva.' },
      { kind: 'color', key: 'color', label: 'Cor', value: b.color },
      { kind: 'number', key: 'opacity', label: 'Opacidade (%)', value: Math.round(b.opacity * 100) },
      { kind: 'check', key: 'edge', label: 'Contorno fino nas bordas', value: !!b.edge },
      { kind: 'text', key: 'name', label: 'Nome (legenda)', value: b.name, hint: 'vazio = fora da legenda' },
      { kind: 'check', key: 'visible', label: 'Visível', value: b.visible },
      ...(editing ? [{ kind: 'check', key: 'remove', label: 'Remover esta faixa', value: false } as Field] : []),
    ], {
      validate: (vv) => {
        if (vv.remove) return null;
        if (vv.kind === 'between' && vv.a === vv.b) return 'Escolha duas curvas diferentes.';
        if (vv.kind === 'fixed' && !((vv.delta as number | null) !== null && (vv.delta as number) > 0)) return 'Informe um valor fixo positivo.';
        const op = vv.opacity as number | null;
        return op !== null && op >= 0 && op <= 100 ? null : 'A opacidade vai de 0 a 100%.';
      },
    });
    if (!v) return;
    this.beginChange();
    if (v.remove) {
      l.bands = (l.bands ?? []).filter((x) => x !== target);
      if (l.bands.length === 0) delete l.bands;
    } else {
      const kind = v.kind as BandKind;
      Object.assign(b, {
        kind, a: String(v.a), color: String(v.color), opacity: (v.opacity as number) / 100, edge: !!v.edge || undefined,
        name: String(v.name), visible: !!v.visible,
      });
      if (kind === 'between') b.b = String(v.b); else delete b.b;
      if (kind === 'fixed') b.delta = v.delta as number; else delete b.delta;
      if (!editing) (l.bands ??= []).push(b);
    }
    this.changed();
  }

  /** Eixo Y da direita (duplo eixo) e eixo X do topo (função do X de baixo, ou independente). */
  async extraAxesDialog(li: number): Promise<void> {
    if (this.refuse3d('O eixo extra')) return;
    const l = this.layerOf(li);
    if (!l) { void showError('Escolha um gráfico.'); return; }
    const mode = !l.x2 ? 'none' : l.x2.expr.trim() ? 'link' : 'own';
    const v = await formDialog('Eixo Y direito e X do topo', [
      { kind: 'heading', label: 'Eixo Y da direita' },
      { kind: 'check', key: 'y2on', label: 'Duplo eixo Y', value: !!l.y2 },
      { kind: 'text', key: 'y2title', label: 'Título', value: l.y2?.title ?? '' },
      { kind: 'note', label: 'As curvas que usam o eixo da direita são escolhidas no diálogo da curva (campo “Eixo Y”).' },
      { kind: 'heading', label: 'Eixo X do topo' },
      { kind: 'select', key: 'x2mode', label: 'Escala', value: mode, options: [['none', 'Sem eixo extra'], ['link', 'Função do X de baixo (mesma grandeza em outra unidade)'], ['own', 'Independente (curvas escolhidas no diálogo da curva)']] },
      { kind: 'text', key: 'expr', label: 'Função em x', value: l.x2?.expr ?? '', hint: 'ex.: 1239.84/x  (ponto decimal)' },
      { kind: 'text', key: 'x2title', label: 'Título', value: l.x2?.title ?? '' },
    ], {
      validate: (vv) => {
        if (vv.x2mode !== 'link') return null;
        try {
          const c = compile(String(vv.expr));
          const bad = c.vars.filter((n) => n !== 'x');
          return bad.length ? `A função só pode usar a variável x (achei: ${bad.join(', ')}).` : null;
        } catch (e) { return `Função inválida: ${(e as Error).message}`; }
      },
    });
    if (!v) return;
    this.beginChange();
    if (v.y2on) l.y2 = Object.assign(l.y2 ?? newAxis(), { title: String(v.y2title) });
    else { l.y2 = null; for (const s of l.series) delete s.onY2; }
    if (v.x2mode === 'none') { l.x2 = null; for (const s of l.series) delete s.onX2; }
    else l.x2 = Object.assign(l.x2 ?? { ...newAxis(), expr: '' }, { title: String(v.x2title), expr: v.x2mode === 'link' ? String(v.expr).trim() : '' });
    this.changed();
  }

  async axisDialog(li: number, which: 'x' | 'y' | 'z' | 'x2' | 'y2'): Promise<void> {
    const l = which === 'x' ? this.xLayerOf(li) : this.layerOf(li);
    const ax: Axis | null | undefined = !l ? null : which === 'x' ? l.xAxis : which === 'y' ? l.yAxis : which === 'z' ? l.view3d?.zAxis : which === 'x2' ? l.x2 : l.y2;
    if (!l || !ax) return;
    // eixo do topo definido por função: faixa e posição dos ticks vêm do X de baixo
    const linked = which === 'x2' && !!l.x2?.expr.trim();
    const v = await formDialog(`Eixo ${AXIS_NAME[which]}`, [
      { kind: 'text', key: 'title', label: 'Título', value: ax.title, hint: 'x^{2}, I_{0}, \\Delta\\nu, \\mu{}s' },
      ...(linked ? [{ kind: 'note', label: 'Este eixo é função do X de baixo: os limites seguem o eixo de baixo.' } as Field] : [
        { kind: 'number', key: 'min', label: 'De', value: ax.min } as Field,
        { kind: 'number', key: 'max', label: 'Até', value: ax.max } as Field,
      ]),
      // na vista 3D os eixos são lineares
      ...(l.view3d ? [] : [{ kind: 'select', key: 'scale', label: 'Escala', value: ax.scale, options: [['linear', 'Linear'], ['log', 'Logarítmica']] } as Field]),
      { kind: 'number', key: 'step', label: 'Passo dos ticks', value: ax.step },
      { kind: 'select', key: 'minor', label: 'Ticks secundários', value: String(ax.minor), options: ['0', '1', '2', '3', '4', '9'].map((n) => [n, n]) },
      { kind: 'select', key: 'ticks', label: 'Ticks', value: ax.ticks, options: [['in', 'Para dentro'], ['out', 'Para fora'], ['both', 'Cruzando']] },
      { kind: 'check', key: 'grid', label: 'Linhas de grade', value: ax.grid },
    ], {
      validate: (vv) => {
        if (vv.min !== undefined && vv.min !== null && vv.max !== null && vv.min === vv.max) return '“De” e “Até” não podem ser iguais.';
        if (vv.scale === 'log' && ((vv.min !== null && (vv.min as number) <= 0) || (vv.max !== null && (vv.max as number) <= 0))) return 'Na escala logarítmica os limites devem ser positivos.';
        if (vv.step !== null && (vv.step as number) <= 0) return 'O passo deve ser positivo.';
        return null;
      },
    });
    if (!v) return;
    this.beginChange();
    Object.assign(ax, {
      title: String(v.title), ...(linked ? {} : { min: v.min, max: v.max }), scale: v.scale ?? ax.scale, step: v.step,
      minor: Number(v.minor), ticks: v.ticks, grid: v.grid,
    });
    this.changed();
  }

  async seriesDialog(li: number, id: string): Promise<void> {
    const l = this.layerOf(li);
    const s = l?.series.find((x) => x.id === id);
    if (!l || !s) return;
    const colors = PALETTE.map((c) => c);
    const g = this.graphItem!.graph;
    const three = !!l.view3d;
    // numa vista 3D não há painéis, eixos extras, deslocamento, rótulo, erros nem barras
    const flat = ['panel', 'yax', 'xax', 'yOffset', 'lblPos', 'lblText', 'errorBars', 'fill'];
    const fields: Field[] = [
      { kind: 'text', key: 'name', label: 'Nome (legenda)', value: s.name },
      ...(allLayers(g).length > 1 ? [{ kind: 'select', key: 'panel', label: 'Painel', value: String(li), options: allLayers(g).map((_, i): [string, string] => [String(i), isInset(g, i) ? `Inserido ${i - g.layers.length + 1}` : `Painel ${i + 1}`]) } as Field] : []),
      { kind: 'select', key: 'yax', label: 'Eixo Y', value: usesY2(l, s) ? 'right' : 'left', options: [['left', 'Esquerdo'], ['right', l.y2 ? 'Direito' : 'Direito (cria o eixo)']] },
      ...(l.x2?.expr.trim() ? [] : [{ kind: 'select', key: 'xax', label: 'Eixo X', value: usesX2(l, s) ? 'top' : 'bottom', options: [['bottom', 'Embaixo'], ['top', l.x2 ? 'Topo' : 'Topo (cria o eixo)']] } as Field]),
      { kind: 'select', key: 'kind', label: 'Tipo', value: s.kind, options: Object.entries(KIND_LABEL).filter(([k]) => !three || k !== 'bar') },
      { kind: 'number', key: 'yOffset', label: 'Deslocamento em Y', value: s.yOffset ?? null, placeholder: '0', hint: 'soma a Y só no desenho; os dados não mudam' },
      { kind: 'select', key: 'lblPos', label: 'Rótulo junto à curva', value: s.label?.pos ?? 'none', options: [['none', 'Sem rótulo'], ['end', 'No fim da curva'], ['start', 'No começo da curva']] },
      { kind: 'text', key: 'lblText', label: 'Texto do rótulo', value: s.label?.text ?? '', hint: 'vazio = o nome da curva' },
      { kind: 'color', key: 'color', label: 'Cor', value: colors.includes(s.color) || /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#000000' },
      { kind: 'heading', label: 'Linha' },
      { kind: 'select', key: 'lineStyle', label: 'Estilo', value: s.lineStyle, options: Object.entries(LINE_LABEL) },
      { kind: 'number', key: 'lineWidth', label: 'Espessura', value: s.lineWidth },
      { kind: 'heading', label: 'Símbolo' },
      { kind: 'select', key: 'symbol', label: 'Forma', value: s.symbol, options: Object.entries(SYMBOL_LABEL) },
      { kind: 'number', key: 'symbolSize', label: 'Tamanho', value: s.symbolSize },
      { kind: 'select', key: 'symbolFill', label: 'Preenchimento', value: s.symbolFill, options: [['solid', 'Cheio'], ['hollow', 'Vazado']] },
      { kind: 'check', key: 'errorBars', label: 'Mostrar barras de erro', value: s.errorBars },
      { kind: 'heading', label: 'Colunas (barras)' },
      { kind: 'color', key: 'fill', label: 'Preenchimento', value: s.fillColor ?? lighten(s.color) },
    ];
    const shown = !three ? fields : fields.filter((f) => !('key' in f && flat.includes(f.key)) && !(f.kind === 'heading' && f.label === 'Colunas (barras)'));
    const answer = await formDialog('Curva', shown, {
      validate: (vv) => ((vv.lineWidth as number) > 0 && (vv.symbolSize as number) > 0 ? null : 'Espessura e tamanho devem ser positivos.'),
    });
    if (!answer) return;
    // os campos escondidos ficam como estavam
    const v: typeof answer = three ? { yax: 'left', yOffset: s.yOffset ?? null, lblPos: 'none', lblText: '', errorBars: s.errorBars, fill: s.fillColor ?? lighten(s.color), ...answer } : answer;
    this.beginChange();
    // preenchimento que segue a cor da curva até o usuário escolher outro
    s.fillColor = v.fill === (s.fillColor ?? lighten(s.color)) && !s.fillColor ? undefined : String(v.fill);
    Object.assign(s, {
      name: String(v.name), kind: v.kind, color: v.color, lineStyle: v.lineStyle, lineWidth: v.lineWidth,
      symbol: v.symbol, symbolSize: v.symbolSize, symbolFill: v.symbolFill, errorBars: v.errorBars,
    });
    if (v.yOffset) s.yOffset = v.yOffset as number; else delete s.yOffset;
    if (v.lblPos === 'none') delete s.label;
    else s.label = { pos: v.lblPos as 'end' | 'start', ...(String(v.lblText).trim() ? { text: String(v.lblText).trim() } : {}) };
    // outro painel: a curva muda de camada (a legenda de cada painel só mostra o que é dele)
    const dest = allLayers(g)[Number(v.panel ?? li)] ?? l;
    if (dest !== l) {
      l.series = l.series.filter((x) => x !== s);
      pruneBands(l);
      dest.series.push(s);
    }
    // eixos extras: escolher o da direita (ou o do topo) cria o eixo, se ainda não houver
    if (v.yax === 'right') { s.onY2 = true; dest.y2 ??= newAxis(s.name); } else delete s.onY2;
    if (v.xax !== undefined) { if (v.xax === 'top') { s.onX2 = true; dest.x2 ??= { ...newAxis(), expr: '' }; } else delete s.onX2; }
    this.changed();
  }

  async legendDialog(li: number): Promise<void> {
    const l = this.layerOf(li);
    if (!l) return;
    const fields: Field[] = [{ kind: 'check', key: 'show', label: 'Mostrar legenda', value: l.legend.show }, { kind: 'check', key: 'auto', label: 'Posição automática (alto à direita)', value: l.legend.x === null }];
    l.series.forEach((s, i) => fields.push({ kind: 'text', key: `n${i}`, label: `Curva ${i + 1}`, value: s.name }));
    const v = await formDialog('Legenda', fields);
    if (!v) return;
    this.beginChange();
    l.legend.show = !!v.show;
    if (v.auto) { l.legend.x = null; l.legend.y = null; }
    l.series.forEach((s, i) => { s.name = String(v[`n${i}`]); });
    this.changed();
  }

  async graphDialog(): Promise<void> {
    const gi = this.graphItem;
    if (!gi) return;
    const g = gi.graph;
    const v = await formDialog('Página e fontes', [
      { kind: 'number', key: 'width', label: 'Largura (px)', value: g.width },
      { kind: 'number', key: 'height', label: 'Altura (px)', value: g.height },
      { kind: 'select', key: 'font', label: 'Fonte', value: g.fontFamily, options: ['Arial', 'Helvetica', 'Times New Roman', 'Georgia', 'Palatino', 'Verdana', 'Courier New'].map((f) => [f, f]) },
      { kind: 'heading', label: 'Tamanho do texto (px)' },
      { kind: 'number', key: 'fontSize', label: 'Base', value: g.fontSize },
      { kind: 'number', key: 'tickSize', label: 'Números dos eixos', value: g.tickSize ?? null, placeholder: 'igual à base' },
      { kind: 'number', key: 'titleSize', label: 'Títulos dos eixos', value: g.titleSize ?? null, placeholder: 'igual à base' },
      { kind: 'number', key: 'legendSize', label: 'Legenda', value: g.legendSize ?? null, placeholder: '80% da base' },
      { kind: 'heading', label: 'Linhas' },
      { kind: 'number', key: 'axisWidth', label: 'Espessura dos eixos', value: g.axisWidth },
      { kind: 'check', key: 'comma', label: 'Vírgula decimal nos eixos', value: g.decimalComma },
      { kind: 'note', label: '1 px = 0,75 pt na exportação. Uma coluna de artigo (8,6 cm) tem ~325 px.' },
    ], {
      validate: (vv) => {
        if (!((vv.width as number) >= 100 && (vv.height as number) >= 80)) return 'A página deve ter pelo menos 100 × 80 px.';
        for (const [k, nome] of [['fontSize', 'base'], ['tickSize', 'dos números'], ['titleSize', 'dos títulos'], ['legendSize', 'da legenda']] as const) {
          const t = vv[k] as number | null;
          if ((t === null && k === 'fontSize') || (t !== null && !(t >= 4 && t <= 72))) return `Tamanho de fonte ${nome} entre 4 e 72.`;
        }
        return (vv.axisWidth as number) > 0 ? null : 'A espessura dos eixos deve ser positiva.';
      },
    });
    if (!v) return;
    this.beginChange();
    Object.assign(g, { width: v.width, height: v.height, fontFamily: v.font, fontSize: v.fontSize, axisWidth: v.axisWidth, decimalComma: v.comma });
    // tamanhos em branco voltam a seguir o tamanho base (campo ausente no .fpj)
    for (const k of ['tickSize', 'titleSize', 'legendSize'] as const) {
      if (v[k] === null) delete g[k]; else g[k] = v[k] as number;
    }
    this.changed();
  }

  // ============================================================ exportação

  private renderPng(g: Graph, scale: number): Promise<Blob> {
    const c = document.createElement('canvas');
    c.width = Math.round(g.width * scale);
    c.height = Math.round(g.height * scale);
    renderGraph(g, new CanvasPainter(c.getContext('2d')!, g.width, g.height, scale), this.resolver());
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('falha ao gerar a imagem'))), 'image/png'));
  }

  async exportGraph(fmt: 'png' | 'svg' | 'pdf'): Promise<void> {
    const gi = this.graphItem;
    if (!gi) { void showError('Escolha um gráfico para exportar.'); return; }
    let scale = 4;
    if (fmt === 'png') {
      const v = await formDialog('Exportar PNG', [
        { kind: 'select', key: 'scale', label: 'Resolução', value: '4', options: [['2', '2× (tela)'], ['4', '4× (~300 dpi em 8 cm de largura)'], ['6', '6× (~600 dpi)']] },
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
      this.status(`Exportado: ${baseName(path)}`);
    } catch (e) {
      await showError(`Não foi possível exportar:\n${(e as Error).message}`);
    }
  }

  async copyGraphImage(): Promise<void> {
    const gi = this.graphItem;
    if (!gi) return;
    try {
      const blob = await this.renderPng(gi.graph, 3);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this.status('Imagem copiada');
    } catch (e) {
      await showError(`Não foi possível copiar a imagem:\n${(e as Error).message}`);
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
    const item: GraphItem = { kind: 'graph', id: uid(this.project, 'g'), name: uniqueName(this.project, name), graph: g };
    this.add(item);
    return item;
  }
}

function sepName(d: string): string {
  return d === '\t' ? 'tabulação' : d === ';' ? 'ponto e vírgula' : d === ',' ? 'vírgula' : 'espaços';
}
