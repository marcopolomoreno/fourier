/**
 * O app: projeto aberto, explorador (planilhas, gráficos, relatórios), vista do item escolhido,
 * arquivos, desfazer/refazer e os comandos de planilha e gráfico.
 */
import { parseProject, serialize } from './core/fpj';
import { decodeText, importText, splitUnits } from './core/importer';
import {
  columnTitle, errFor, findItem, newColumn, newProject, newSheet, refreshFormulas, ROLE_LABEL, uid, uniqueName, xFor,
  type Column, type GraphItem, type Item, type Project, type ReportItem, type Role, type Sheet,
} from './core/project';
import { CanvasPainter } from './plot/canvas';
import {
  defaultSeries, KIND_LABEL, LINE_LABEL, newGraph, PALETTE, SYMBOL_LABEL,
  type Axis, type Graph, type Layer, type Series, type SeriesKind,
} from './plot/model';
import { renderGraph, type Resolver, type SeriesData } from './plot/render';
import { SvgPainter } from './plot/svg';
import {
  APP_NAME, askUnsaved, askYesNo, baseName, closeWindow, inTauri, pickExport, pickImport, pickOpenProject,
  pickSaveProject, readBytes, setTitle, showError, writeBytes, writeText,
} from './platform';
import { contextMenu, formDialog, type Field, type MenuItem } from './ui/dialogs';
import { Grid } from './ui/grid';
import { GraphView, type GraphHit } from './ui/graphview';
import { renderReport } from './ui/report';

const UNDO_LIMIT = 40;

export class App {
  project: Project = newProject();
  path: string | null = null;
  dirty = false;
  current: string | null = null;
  private undoStack: { project: Project; current: string | null }[] = [];
  private redoStack: { project: Project; current: string | null }[] = [];
  readonly grid: Grid;
  readonly graphView: GraphView;

  constructor(
    private explorer: HTMLElement,
    private sheetEl: HTMLElement,
    private graphEl: HTMLElement,
    private reportEl: HTMLElement,
    private emptyEl: HTMLElement,
    private statusEl: HTMLElement,
  ) {
    this.grid = new Grid(sheetEl, {
      project: () => this.project,
      beginChange: () => this.beginChange(),
      changed: () => this.changed(),
      columnMenu: (x, y) => this.columnMenu(x, y),
      cellMenu: (x, y) => this.cellMenu(x, y),
      error: (m) => void showError(m),
      status: (m) => this.status(m),
    });
    this.graphView = new GraphView(graphEl, {
      zoom: (li, xr, yr) => this.zoom(li, xr, yr),
      moveLegend: (li, fx, fy) => this.moveLegend(li, fx, fy),
      edit: (hit) => this.editHit(hit),
      menu: (x, y, hit) => this.graphMenu(x, y, hit),
      status: (m) => this.status(m),
    });
    explorer.addEventListener('keydown', (e) => {
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.current) { e.preventDefault(); void this.deleteItem(this.current); }
    });
    this.newProject(true);
  }

  // ============================================================ estado

  get item(): Item | undefined { return this.current ? this.project.items.find((i) => i.id === this.current) : undefined; }
  get sheet(): Sheet | undefined { const i = this.item; return i?.kind === 'sheet' ? i : undefined; }
  get graphItem(): GraphItem | undefined { const i = this.item; return i?.kind === 'graph' ? i : undefined; }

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
    this.select(s.current && findItem(this.project, s.current) ? s.current : this.project.items[0]?.id ?? null);
    this.dirty = true;
    this.refresh();
  }

  redo(): void {
    const s = this.redoStack.pop();
    if (!s) return this.status('Nada para refazer');
    this.undoStack.push({ project: this.project, current: this.current });
    this.project = s.project;
    this.select(s.current && findItem(this.project, s.current) ? s.current : this.project.items[0]?.id ?? null);
    this.dirty = true;
    this.refresh();
  }

  /** Redesenha a vista atual, o explorador e o título. */
  refresh(): void {
    this.renderExplorer();
    const it = this.item;
    this.sheetEl.hidden = it?.kind !== 'sheet';
    this.graphEl.hidden = it?.kind !== 'graph';
    this.reportEl.hidden = it?.kind !== 'report';
    this.emptyEl.hidden = !!it;
    if (it?.kind === 'sheet') this.grid.setSheet(it);
    else if (it?.kind === 'graph') this.graphView.show(it.graph, this.resolver());
    else if (it?.kind === 'report') renderReport(this.reportEl, it);
    document.body.dataset.view = it?.kind ?? 'none';
    const name = this.path ? baseName(this.path) : 'Sem título';
    void setTitle(`${name}${this.dirty ? ' — editado' : ''} — ${APP_NAME}`);
  }

  select(id: string | null): void {
    this.current = id;
    this.refresh();
    if (this.item?.kind === 'sheet') this.grid.focus();
  }

  private add(item: Item, select = true): void {
    this.project.items.push(item);
    if (select) this.current = item.id;
  }

  // ============================================================ explorador

  private renderExplorer(): void {
    const frag = document.createDocumentFragment();
    const icon = { sheet: '▦', graph: '◢', report: '≣' } as const;
    for (const it of this.project.items) {
      const row = document.createElement('div');
      row.className = `ex-item ex-${it.kind}${it.id === this.current ? ' active' : ''}`;
      row.dataset.id = it.id;
      const ic = document.createElement('span');
      ic.className = 'ex-icon';
      ic.textContent = icon[it.kind];
      const nm = document.createElement('span');
      nm.className = 'ex-name';
      nm.textContent = it.name;
      row.append(ic, nm);
      row.title = it.kind === 'sheet' ? 'Planilha' : it.kind === 'graph' ? 'Gráfico' : 'Relatório';
      row.addEventListener('mousedown', () => { if (this.current !== it.id) this.select(it.id); this.explorer.focus(); });
      row.addEventListener('dblclick', () => void this.renameItem(it.id));
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.select(it.id);
        contextMenu(e.clientX, e.clientY, [
          { label: 'Renomear…', action: () => void this.renameItem(it.id) },
          { label: 'Duplicar', action: () => this.duplicateItem(it.id) },
          { separator: true, label: '' },
          { label: 'Apagar', action: () => void this.deleteItem(it.id) },
        ]);
      });
      frag.append(row);
    }
    this.explorer.replaceChildren(frag);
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

  duplicateItem(id: string): void {
    const it = findItem(this.project, id);
    if (!it) return;
    this.beginChange();
    const copy = structuredClone(it);
    copy.id = uid(this.project, it.kind[0]);
    copy.name = uniqueName(this.project, it.name);
    this.project.items.splice(this.project.items.indexOf(it) + 1, 0, copy);
    this.current = copy.id;
    this.changed();
  }

  async deleteItem(id: string): Promise<void> {
    const it = findItem(this.project, id);
    if (!it) return;
    const used = it.kind === 'sheet' && this.project.items.some((g) => g.kind === 'graph' && g.graph.layers.some((l) => l.series.some((s) => s.ref?.sheet === id)));
    if (used && !(await askYesNo(`“${it.name}” é usada em gráficos; as curvas dela vão sumir. Apagar mesmo assim?`))) return;
    this.beginChange();
    const idx = this.project.items.indexOf(it);
    this.project.items.splice(idx, 1);
    if (it.kind === 'sheet') for (const g of this.project.items) if (g.kind === 'graph') for (const l of g.graph.layers) l.series = l.series.filter((s) => s.ref?.sheet !== id);
    this.current = this.project.items[Math.min(idx, this.project.items.length - 1)]?.id ?? null;
    this.changed();
  }

  // ============================================================ arquivos

  newProject(initial = false): void {
    this.project = newProject();
    this.path = null;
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
    if (path) await this.openPath(path, true);
  }

  /** Abre arquivos vindos do Finder ou arrastados: .fpj abre o projeto; o resto é importado. */
  async openMany(paths: string[]): Promise<void> {
    const projects = paths.filter((p) => /\.fpj$/i.test(p));
    const data = paths.filter((p) => !/\.fpj$/i.test(p));
    if (projects.length) {
      if (!(await this.confirmDiscard())) return;
      await this.openPath(projects[0], true);
    }
    if (data.length) await this.importPaths(data);
  }

  private async openPath(path: string, confirmed: boolean): Promise<void> {
    if (!confirmed && !(await this.confirmDiscard())) return;
    try {
      const p = parseProject(decodeText(await readBytes(path)));
      this.project = p;
      this.path = path;
      this.dirty = false;
      this.undoStack = [];
      this.redoStack = [];
      this.current = p.items[0]?.id ?? null;
      this.refresh();
    } catch (e) {
      await showError(`Não foi possível abrir ${baseName(path)}:\n${(e as Error).message}`);
    }
  }

  async save(): Promise<boolean> {
    if (!this.path || !inTauri) return this.saveAs();
    return this.writeTo(this.path);
  }

  async saveAs(): Promise<boolean> {
    const path = await pickSaveProject(this.path ?? 'Projeto.fpj');
    if (!path) return false;
    return this.writeTo(path);
  }

  private async writeTo(path: string): Promise<boolean> {
    try {
      await writeText(path, serialize(this.project));
      this.path = path;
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

  /** Importa cada arquivo numa planilha nova (ou na atual, se estiver vazia). */
  async importPaths(paths: string[]): Promise<void> {
    this.beginChange();
    let last: Sheet | null = null;
    for (const path of paths) {
      try {
        const r = importText(decodeText(await readBytes(path)));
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

  async quit(): Promise<void> {
    if (await this.confirmDiscard()) await closeWindow();
  }

  // ============================================================ planilha

  newSheetCmd(): void {
    this.beginChange();
    this.add(newSheet(this.project, 'Planilha'));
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
    const used = this.project.items.some((g) => g.kind === 'graph' && g.graph.layers.some((l) => l.series.some((x) => x.ref?.sheet === s.id && [x.ref.x, x.ref.y].some((c) => c && ids.has(c)))));
    if (used && !(await askYesNo('Há gráficos usando essas colunas; as curvas vão sumir. Apagar mesmo assim?'))) return;
    this.beginChange();
    s.columns = s.columns.filter((c) => !ids.has(c.id));
    for (const g of this.project.items) {
      if (g.kind !== 'graph') continue;
      for (const l of g.graph.layers) {
        l.series = l.series.filter((x) => !(x.ref?.sheet === s.id && [x.ref.x, x.ref.y].some((c) => c && ids.has(c))));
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
        try { values = evaluateFormula(s, String(vv.f), (vv.rows as number | null) ?? (/(^|\W)i(\W|$)/.test(String(vv.f)) && !s.columns.some((c) => c.values.length) ? 100 : undefined)); return null; }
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
    return (s: Series): SeriesData | null => {
      if (s.data) return s.data;
      const r = s.ref;
      if (!r) return null;
      const sheet = findItem(this.project, r.sheet, 'sheet');
      const col = (id: string | null | undefined) => (id ? sheet?.columns.find((c) => c.id === id) : undefined);
      const y = col(r.y);
      if (!sheet || !y) return null;
      const xc = col(r.x);
      const x = xc ? xc.values : y.values.map((_, i) => i + 1);
      return { x, y: y.values, yErr: col(r.yErr)?.values ?? null, xErr: col(r.xErr)?.values ?? null };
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

  plot(kind: SeriesKind): void {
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
    const v = await formDialog('Adicionar ao gráfico', [
      { kind: 'select', key: 'g', label: 'Gráfico', value: graphs[graphs.length - 1].id, options: graphs.map((g) => [g.id, g.name]) },
      { kind: 'select', key: 'kind', label: 'Tipo', value: 'scatter', options: Object.entries(KIND_LABEL) },
    ]);
    if (!v) return;
    const gi = graphs.find((g) => g.id === v.g)!;
    const layer = gi.graph.layers[0];
    const r = this.seriesFromSelection(v.kind as SeriesKind, layer.series.length);
    if (!r) return;
    this.beginChange();
    layer.series.push(...r.series);
    layer.legend.show = layer.series.length > 1;
    this.current = gi.id;
    this.changed();
  }

  private layerOf(li: number): Layer | undefined { return this.graphItem?.graph.layers[li]; }

  zoom(li: number, xr: [number, number], yr: [number, number]): void {
    const l = this.layerOf(li);
    if (!l) return;
    this.beginChange();
    Object.assign(l.xAxis, { min: xr[0], max: xr[1], step: null });
    Object.assign(l.yAxis, { min: yr[0], max: yr[1], step: null });
    this.changed();
  }

  rescale(): void {
    const g = this.graphItem;
    if (!g) return;
    this.beginChange();
    for (const l of g.graph.layers) for (const a of [l.xAxis, l.yAxis]) { a.min = null; a.max = null; a.step = null; }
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
    if (hit.kind === 'axis') void this.axisDialog(hit.layer, hit.axis);
    else if (hit.kind === 'series') void this.seriesDialog(hit.layer, hit.seriesId);
    else if (hit.kind === 'legend') void this.legendDialog(hit.layer);
    else if (hit.kind === 'plot') this.rescale();
    else void this.graphDialog();
  }

  private graphMenu(x: number, y: number, hit: GraphHit): void {
    const items: MenuItem[] = [];
    if (hit.kind === 'series') {
      items.push({ label: 'Propriedades da curva…', action: () => void this.seriesDialog(hit.layer, hit.seriesId) });
      items.push({ label: 'Remover curva', action: () => this.removeSeries(hit.layer, hit.seriesId) });
      items.push({ separator: true, label: '' });
    }
    if (hit.kind === 'axis') items.push({ label: `Eixo ${hit.axis.toUpperCase()}…`, action: () => void this.axisDialog(hit.layer, hit.axis) }, { separator: true, label: '' });
    items.push(
      { label: 'Reescalar (automático)', action: () => this.rescale() },
      { label: 'Eixo X…', action: () => void this.axisDialog(Math.max(0, 'layer' in hit ? hit.layer : 0), 'x') },
      { label: 'Eixo Y…', action: () => void this.axisDialog(Math.max(0, 'layer' in hit ? hit.layer : 0), 'y') },
      { label: 'Legenda…', action: () => void this.legendDialog('layer' in hit ? hit.layer : 0) },
      { label: 'Página e fontes…', action: () => void this.graphDialog() },
      { separator: true, label: '' },
      { label: 'Copiar imagem', action: () => void this.copyGraphImage() },
      { label: 'Exportar PNG…', action: () => void this.exportGraph('png') },
      { label: 'Exportar SVG…', action: () => void this.exportGraph('svg') },
    );
    contextMenu(x, y, items);
  }

  removeSeries(li: number, id: string): void {
    const l = this.layerOf(li);
    if (!l) return;
    this.beginChange();
    l.series = l.series.filter((s) => s.id !== id);
    this.changed();
  }

  async axisDialog(li: number, which: 'x' | 'y'): Promise<void> {
    const l = this.layerOf(li);
    if (!l) return;
    const ax: Axis = which === 'x' ? l.xAxis : l.yAxis;
    const v = await formDialog(`Eixo ${which.toUpperCase()}`, [
      { kind: 'text', key: 'title', label: 'Título', value: ax.title, hint: 'x^{2}, I_{0}, \\Delta\\nu, \\mu{}s' },
      { kind: 'number', key: 'min', label: 'De', value: ax.min },
      { kind: 'number', key: 'max', label: 'Até', value: ax.max },
      { kind: 'select', key: 'scale', label: 'Escala', value: ax.scale, options: [['linear', 'Linear'], ['log', 'Logarítmica']] },
      { kind: 'number', key: 'step', label: 'Passo dos ticks', value: ax.step },
      { kind: 'select', key: 'minor', label: 'Ticks secundários', value: String(ax.minor), options: ['0', '1', '2', '3', '4', '9'].map((n) => [n, n]) },
      { kind: 'select', key: 'ticks', label: 'Ticks', value: ax.ticks, options: [['in', 'Para dentro'], ['out', 'Para fora'], ['both', 'Cruzando']] },
      { kind: 'check', key: 'grid', label: 'Linhas de grade', value: ax.grid },
    ], {
      validate: (vv) => {
        if (vv.min !== null && vv.max !== null && vv.min === vv.max) return '“De” e “Até” não podem ser iguais.';
        if (vv.scale === 'log' && ((vv.min !== null && (vv.min as number) <= 0) || (vv.max !== null && (vv.max as number) <= 0))) return 'Na escala logarítmica os limites devem ser positivos.';
        if (vv.step !== null && (vv.step as number) <= 0) return 'O passo deve ser positivo.';
        return null;
      },
    });
    if (!v) return;
    this.beginChange();
    Object.assign(ax, {
      title: String(v.title), min: v.min, max: v.max, scale: v.scale, step: v.step,
      minor: Number(v.minor), ticks: v.ticks, grid: v.grid,
    });
    this.changed();
  }

  async seriesDialog(li: number, id: string): Promise<void> {
    const l = this.layerOf(li);
    const s = l?.series.find((x) => x.id === id);
    if (!l || !s) return;
    const colors = PALETTE.map((c) => c);
    const v = await formDialog('Curva', [
      { kind: 'text', key: 'name', label: 'Nome (legenda)', value: s.name },
      { kind: 'select', key: 'kind', label: 'Tipo', value: s.kind, options: Object.entries(KIND_LABEL) },
      { kind: 'color', key: 'color', label: 'Cor', value: colors.includes(s.color) || /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#000000' },
      { kind: 'heading', label: 'Linha' },
      { kind: 'select', key: 'lineStyle', label: 'Estilo', value: s.lineStyle, options: Object.entries(LINE_LABEL) },
      { kind: 'number', key: 'lineWidth', label: 'Espessura', value: s.lineWidth },
      { kind: 'heading', label: 'Símbolo' },
      { kind: 'select', key: 'symbol', label: 'Forma', value: s.symbol, options: Object.entries(SYMBOL_LABEL) },
      { kind: 'number', key: 'symbolSize', label: 'Tamanho', value: s.symbolSize },
      { kind: 'select', key: 'symbolFill', label: 'Preenchimento', value: s.symbolFill, options: [['solid', 'Cheio'], ['hollow', 'Vazado']] },
      { kind: 'check', key: 'errorBars', label: 'Mostrar barras de erro', value: s.errorBars },
    ], {
      validate: (vv) => ((vv.lineWidth as number) > 0 && (vv.symbolSize as number) > 0 ? null : 'Espessura e tamanho devem ser positivos.'),
    });
    if (!v) return;
    this.beginChange();
    Object.assign(s, {
      name: String(v.name), kind: v.kind, color: v.color, lineStyle: v.lineStyle, lineWidth: v.lineWidth,
      symbol: v.symbol, symbolSize: v.symbolSize, symbolFill: v.symbolFill, errorBars: v.errorBars,
    });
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
      { kind: 'number', key: 'fontSize', label: 'Tamanho da fonte', value: g.fontSize },
      { kind: 'number', key: 'axisWidth', label: 'Espessura dos eixos', value: g.axisWidth },
      { kind: 'check', key: 'comma', label: 'Vírgula decimal nos eixos', value: g.decimalComma },
      { kind: 'note', label: '1 px = 0,75 pt na exportação. Uma coluna de artigo (8,6 cm) tem ~325 px.' },
    ], {
      validate: (vv) => {
        if (!((vv.width as number) >= 100 && (vv.height as number) >= 80)) return 'A página deve ter pelo menos 100 × 80 px.';
        if (!((vv.fontSize as number) >= 4 && (vv.fontSize as number) <= 72)) return 'Tamanho de fonte entre 4 e 72.';
        return (vv.axisWidth as number) > 0 ? null : 'A espessura dos eixos deve ser positiva.';
      },
    });
    if (!v) return;
    this.beginChange();
    Object.assign(g, { width: v.width, height: v.height, fontFamily: v.font, fontSize: v.fontSize, axisWidth: v.axisWidth, decimalComma: v.comma });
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

  async exportGraph(fmt: 'png' | 'svg'): Promise<void> {
    const gi = this.graphItem;
    if (!gi) { void showError('Escolha um gráfico para exportar.'); return; }
    let scale = 4;
    if (fmt === 'png') {
      const v = await formDialog('Exportar PNG', [
        { kind: 'select', key: 'scale', label: 'Resolução', value: '4', options: [['2', '2× (tela)'], ['4', '4× (~300 dpi em 8 cm de largura)'], ['6', '6× (~600 dpi)']] },
      ]);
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

  addResultSheet(name: string, cols: { longName: string; units?: string; role: Role; values: number[] }[]): Sheet {
    const s: Sheet = { kind: 'sheet', id: uid(this.project, 's'), name: uniqueName(this.project, name), columns: [] };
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
