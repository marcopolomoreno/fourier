/**
 * Janelas dos modelos de gráfico: salvar, criar um gráfico a partir de um, aplicar a um gráfico
 * pronto e gerenciar a biblioteca (padrão, nome, apagar, arquivos .fpt). A lógica está em
 * plot/template.ts.
 */
import type { App } from '../app';
import { buildGrid } from '../core/colormap';
import { findItem, selectedY, trajectoryColumns, trajectoryColumns3, uid, uniqueName, xFor, type Column, type GraphItem, type Sheet } from '../core/project';
import {
  applyTemplate, findTemplate, graphFromTemplate, makeTemplate, parseTemplate, putTemplate, removeTemplate, renameTemplate, serializeTemplate,
  templateMaps, templateSlots, uniqueTemplateName, type CurvePick, type Fill, type GraphTemplate, type TemplateLibrary,
} from '../plot/template';
import { askYesNo, baseName, pickOpenTemplate, pickSaveTemplate, readBytes, showError, writeText } from '../platform';
import { buildFields, dialogWindow, editDialog, formDialog, type Field, type Values } from './dialogs';
import { recallFields, rememberValues } from './prefs';
import { changeTemplates, loadTemplates, templateLibrary } from './templatestore';
import { _t } from '../core/i18n';

const HOW_TO = _t('Para criar um modelo, clique com o botão direito num gráfico e escolha “Salvar como modelo…”.');

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A biblioteca, já lida; null (com o aviso na tela) se não deu para ler. */
async function library(): Promise<TemplateLibrary | null> {
  try { await loadTemplates(); } catch (e) { await showError(_t('Modelos de gráfico: {0}', message(e))); return null; }
  return templateLibrary();
}

/** Com um gráfico em foco, aplica um modelo a ele; numa planilha, cria um gráfico a partir de um. */
export function templateCommand(app: App): Promise<void> {
  return app.graphItem ? applyTemplateCommand(app) : newFromTemplateCommand(app);
}

// ---------------------------------------------------------------- salvar

export async function saveTemplateCommand(app: App): Promise<void> {
  const gi = app.graphItem;
  if (!gi) { void showError(_t('Escolha um gráfico para salvar como modelo.')); return; }
  const lib = await library();
  if (!lib) return;
  const v = await formDialog(_t('Salvar como modelo'), [
    { kind: 'text', key: 'name', label: _t('Nome'), value: uniqueTemplateName(lib, gi.name) },
    { kind: 'heading', label: _t('Guardar também') },
    { kind: 'check', key: 'titles', label: _t('Títulos dos eixos (senão, vêm das colunas)'), value: false },
    { kind: 'check', key: 'limits', label: _t('Limites e passo (senão, automáticos)'), value: false },
    ...(gi.graph.texts?.length ? [{ kind: 'check', key: 'texts', label: _t('Textos livres'), value: true } as Field] : []),
    { kind: 'heading', label: _t('Uso') },
    { kind: 'check', key: 'standard', label: _t('Usar como padrão dos gráficos novos'), value: false },
    { kind: 'note', label: _t('O modelo guarda a aparência. Os dados, os nomes das curvas, as curvas de ajuste e os painéis de resíduos não vão.') },
  ], {
    ok: _t('Salvar'),
    remember: { id: 'template-save', keys: ['titles', 'limits', 'texts'] },
    validate: (vv) => (String(vv.name).trim() ? null : _t('Dê um nome ao modelo.')),
  });
  const now = findItem(app.project, gi.id, 'graph');
  if (!v || !now) return;
  const name = String(v.name).trim();
  if (findTemplate(templateLibrary(), name) && !(await askYesNo(_t('Já há um modelo chamado “{0}”. Substituir?', name)))) return;
  const t = makeTemplate(now.graph, name, { titles: !!v.titles, limits: !!v.limits, texts: !!v.texts });
  try {
    await changeTemplates((l) => ({ ...putTemplate(l, t), ...(v.standard ? { default: name } : {}) }));
    app.status(_t('Modelo “{0}” salvo{1}', name, v.standard ? _t(' como padrão dos gráficos novos') : ''));
  } catch (e) {
    await showError(_t('Não foi possível salvar o modelo:\n{0}', message(e)));
  }
}

// ---------------------------------------------------------------- gráfico novo

const columnOptions = (s: Sheet): [string, string][] => s.columns.map((c) => [c.id, c.longName ? `${c.name} (${c.longName})` : c.name]);

/** Quantas colunas a planilha precisa ter para o modelo. */
const columnsNeeded = (t: GraphTemplate): number =>
  Math.max(1, templateMaps(t).length ? 3 : 0, ...templateSlots(t).map((s) => (s.kind === 'trajectory3d' ? 3 : s.kind === 'trajectory' ? 2 : 1)));

/** As colunas Y que passam dos lugares de curva do modelo (num modelo só de mapas, nenhuma). */
function leftOver(t: GraphTemplate, ys: Column[]): Column[] {
  const places = templateSlots(t).filter((s) => s.kind === 'curve').length;
  return places === 0 && (t.slots.length || templateMaps(t).length) ? [] : ys.slice(places);
}

function fillFields(t: GraphTemplate, sheet: Sheet, picked: Column[]): Field[] {
  const need = columnsNeeded(t);
  if (sheet.columns.length < need) return [{ kind: 'note', label: _t('Este modelo pede uma planilha com pelo menos {0} colunas.', need) }];
  const columns = columnOptions(sheet);
  const select = (key: string, label: string, value: string, none?: string): Field =>
    ({ kind: 'select', key, label, value, options: none === undefined ? columns : [['', none], ...columns] });
  const fields: Field[] = [];
  const ys = selectedY(sheet, picked);
  let next = 0;
  templateSlots(t).forEach((slot, k) => {
    if (slot.kind === 'curve') { fields.push(select(`y${k}`, slot.label, ys[next++]?.id ?? '', _t('Nenhuma'))); return; }
    const three = slot.kind === 'trajectory3d';
    const dims = three ? 3 : 2;
    const chosen = picked.length >= dims ? picked : [];
    const start = three ? trajectoryColumns3(sheet, chosen) : { ...trajectoryColumns(sheet, chosen), z: undefined };
    fields.push({ kind: 'heading', label: slot.label }, select(`x${k}`, 'x', start.x.id), select(`y${k}`, 'y', start.y.id));
    if (start.z) fields.push(select(`z${k}`, 'z', start.z.id));
    fields.push(select(`t${k}`, _t('Tempo (t)'), start.t?.id ?? '', _t('Número da linha')));
  });
  const filled = sheet.columns.filter((c) => c.values.some(Number.isFinite));
  const three = picked.length >= 3 ? picked : filled.length >= 3 ? filled : sheet.columns;
  templateMaps(t).forEach((label, i) => {
    fields.push({ kind: 'heading', label }, select(`mx${i}`, 'X', three[0].id), select(`my${i}`, 'Y', three[1].id), select(`mz${i}`, _t('Z (cor)'), three[2].id));
  });
  const extra = leftOver(t, ys);
  if (extra.length) fields.push({ kind: 'note', label: _t('Colunas a mais ({0}) entram como curvas novas, com o estilo da última.', extra.map((c) => c.longName || c.name).join(', ')) });
  return fields;
}

function fillFrom(t: GraphTemplate, sheet: Sheet, picked: Column[], v: Values): Fill {
  const x = (id: string) => { const c = sheet.columns.find((q) => q.id === id); return c ? xFor(sheet, c)?.id ?? null : null; };
  const curves = templateSlots(t).map((slot, k): CurvePick | null => {
    const y = String(v[`y${k}`] ?? '');
    if (!y) return null;
    if (slot.kind === 'curve') return { x: x(y), y };
    return { x: String(v[`x${k}`]), y, ...(slot.kind === 'trajectory3d' ? { z: String(v[`z${k}`]) } : {}), t: String(v[`t${k}`]) || null };
  });
  const used = new Set(curves.map((c) => c?.y));
  const extra = leftOver(t, selectedY(sheet, picked)).filter((c) => !used.has(c.id)).map((c): CurvePick => ({ x: x(c.id), y: c.id }));
  const maps = templateMaps(t).map((_, i) => ({ x: String(v[`mx${i}`]), y: String(v[`my${i}`]), z: String(v[`mz${i}`]) }));
  return { curves, extra, maps };
}

function fillProblem(t: GraphTemplate, sheet: Sheet, picked: Column[], v: Values): string | null {
  if (sheet.columns.length < columnsNeeded(t)) return _t('A planilha não tem colunas bastantes para este modelo.');
  const fill = fillFrom(t, sheet, picked, v);
  for (const c of fill.curves) {
    if (c?.z !== undefined && new Set([c.x, c.y, c.z]).size < 3) return _t('Escolha colunas diferentes para x, y e z.');
    if (c?.t !== undefined && c.x === c.y) return _t('Escolha colunas diferentes para x e y.');
  }
  const values = (id: string) => sheet.columns.find((c) => c.id === id)?.values ?? [];
  for (const m of fill.maps) {
    if (new Set([m.x, m.y, m.z]).size < 3) return _t('Escolha três colunas diferentes para o mapa.');
    try { buildGrid(values(m.x), values(m.y), values(m.z)); } catch (e) { return _t('Não dá para montar o mapa: {0}.', message(e)); }
  }
  if (t.slots.length && !fill.maps.length && !fill.extra.length && fill.curves.every((c) => !c)) return _t('Escolha ao menos uma coluna.');
  return null;
}

export async function newFromTemplateCommand(app: App): Promise<void> {
  const sheet = app.sheet;
  if (!sheet) { void showError(_t('Escolha uma planilha e selecione as colunas do gráfico.')); return; }
  // o que vale é a seleção de agora: com a janela de opções aberta dá para clicar em outro lugar
  const picked = app.grid.selectedColumns();
  const lib = await library();
  if (!lib) return;
  if (!lib.templates.length) return manageTemplatesCommand(app);

  const chooser = (value: string): Field => ({ kind: 'select', key: 'template', label: _t('Modelo'), value, options: lib.templates.map((t) => [t.name, t.name]) });
  const [recalled] = recallFields('template-new', [chooser(lib.default ?? lib.templates[0].name)], ['template']);
  let t = findTemplate(lib, (recalled as { value: string }).value)!;
  const root = document.createElement('div');
  const err = document.createElement('p');
  err.className = 'form-error';
  const build = () => buildFields([chooser(t.name), ...fillFields(t, sheet, picked)]);
  let form = build();
  root.append(form.root, err);
  // trocar de modelo troca os lugares a preencher
  root.addEventListener('change', (e) => {
    if (e.target !== form.inputs.get('template')) return;
    t = findTemplate(lib, String(form.values().template))!;
    const next = build();
    form.root.replaceWith(next.root);
    form = next;
    err.textContent = '';
    form.inputs.get('template')!.focus();
  });
  const r = await dialogWindow(_t('Novo gráfico a partir de modelo'), root, [
    { label: _t('Modelos…'), value: 'manage' }, { label: _t('Cancelar'), value: 'cancel' }, { label: _t('Criar'), value: 'ok', primary: true },
  ], {
    onButton: (b) => {
      if (b !== 'ok') return true;
      const msg = fillProblem(t, sheet, picked, form.values());
      err.textContent = msg ?? '';
      return msg === null;
    },
  });
  if (r === 'manage') return manageTemplatesCommand(app);
  if (r !== 'ok') return;
  rememberValues('template-new', { template: t.name }, ['template']);
  const graph = graphFromTemplate(t, sheet, fillFrom(t, sheet, picked, form.values()), (p) => uid(app.project, p));
  app.useChosenDecimal(graph);
  app.beginChange();
  const item: GraphItem = { kind: 'graph', id: uid(app.project, 'g'), name: uniqueName(app.project, _t('Gráfico')), graph };
  app.project.items.push(item);
  app.current = item.id;
  app.changed();
}

// ---------------------------------------------------------------- aplicar

export async function applyTemplateCommand(app: App): Promise<void> {
  const gi = app.graphItem;
  if (!gi) { void showError(_t('Escolha um gráfico para aplicar um modelo.')); return; }
  const lib = await library();
  if (!lib) return;
  if (!lib.templates.length) return manageTemplatesCommand(app);
  const keys = ['template', 'page', 'axes', 'series', 'legend'];
  const initial: Field[] = [
    { kind: 'select', key: 'template', label: _t('Modelo'), value: lib.default ?? lib.templates[0].name, options: lib.templates.map((t) => [t.name, t.name]) },
    { kind: 'heading', label: _t('Copiar do modelo') },
    { kind: 'check', key: 'page', label: _t('Página, fontes e disposição'), value: true },
    { kind: 'check', key: 'axes', label: _t('Eixos: escala, ticks e grade'), value: true },
    { kind: 'check', key: 'series', label: _t('Aparência das curvas e cores do mapa'), value: true },
    { kind: 'check', key: 'legend', label: _t('Legenda'), value: true },
    { kind: 'note', label: _t('Não cria nem apaga curvas ou painéis. Títulos e limites só são copiados se o modelo os guardou.') },
  ];
  await editDialog({
    title: _t('Aplicar modelo'), owner: gi.id, creating: true, repeatable: true,
    fields: () => (findItem(app.project, gi.id, 'graph') ? recallFields('template-apply', initial, keys) : null),
    validate: (v) => (v.page || v.axes || v.series || v.legend ? null : _t('Escolha o que copiar.')),
    apply: (v) => {
      rememberValues('template-apply', v, keys);
      const t = findTemplate(templateLibrary(), String(v.template));
      const item = findItem(app.project, gi.id, 'graph');
      if (!t || !item) throw new Error(_t('o modelo não existe mais'));
      const next = structuredClone(item.graph);
      applyTemplate(next, t, { page: !!v.page, axes: !!v.axes, series: !!v.series, legend: !!v.legend });
      // aplicar de novo o que já está aplicado não gasta um passo de desfazer
      if (JSON.stringify(next) === JSON.stringify(item.graph)) return;
      app.beginChange();
      item.graph = next;
      app.changed();
    },
  });
}

// ---------------------------------------------------------------- arquivos e biblioteca

/** Traz para a biblioteca os modelos de arquivos .fpt (nomes repetidos ganham um número). */
export async function importTemplates(app: App, paths: string[]): Promise<void> {
  for (const path of paths) {
    try {
      const t = parseTemplate(new TextDecoder().decode(await readBytes(path)));
      let name = t.name;
      await changeTemplates((l) => { name = uniqueTemplateName(l, t.name); return putTemplate(l, { ...t, name }); });
      app.status(_t('Modelo “{0}” importado', name));
    } catch (e) {
      await showError(_t('Não foi possível importar {0}:\n{1}', baseName(path), message(e)));
    }
  }
}

async function exportTemplate(app: App, name: string): Promise<void> {
  const t = findTemplate(templateLibrary(), name);
  if (!t) return;
  const path = await pickSaveTemplate(`${name.replace(/[\\/:]/g, '-')}.fpt`);
  if (!path) return;
  await writeText(path, serializeTemplate(t));
  app.status(_t('Exportado: {0}', baseName(path)));
}

export async function manageTemplatesCommand(app: App): Promise<void> {
  if (!(await library())) return;
  const root = document.createElement('div');
  root.className = 'tpl';
  const note = (text: string, cls = 'form-note') => {
    const p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    return p;
  };
  const err = note('', 'form-error');
  /** Faz algo com a biblioteca e redesenha a lista; o erro aparece na janela. */
  const run = async (action: () => Promise<unknown>) => {
    err.textContent = '';
    try { await action(); } catch (e) { err.textContent = message(e); }
    render();
  };
  const button = (text: string, title: string, action: () => Promise<unknown>) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.addEventListener('click', () => void run(action));
    return b;
  };
  const render = () => {
    const lib = templateLibrary();
    const rows = lib.templates.map((t) => {
      const row = document.createElement('div');
      row.className = 'tpl-row';
      const name = document.createElement('input');
      name.type = 'text';
      name.value = t.name;
      name.spellcheck = false;
      name.title = _t('Nome do modelo (mude aqui para renomear)');
      name.setAttribute('aria-label', _t('Nome do modelo'));
      name.addEventListener('change', () => void run(() => changeTemplates((l) => renameTemplate(l, t.name, name.value.trim()))));
      // Enter confirma o nome, sem fechar a janela
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); name.blur(); } });
      const standard = lib.default === t.name;
      const star = button(standard ? _t('★ Padrão') : _t('☆ Padrão'), standard ? _t('Deixar de ser o padrão') : _t('Usar como padrão dos gráficos novos'),
        () => changeTemplates((l) => ({ ...l, default: l.default === t.name ? null : t.name })));
      star.classList.toggle('on', standard);
      row.append(
        name, star,
        button(_t('Exportar…'), _t('Salvar num arquivo .fpt, para outro computador'), () => exportTemplate(app, t.name)),
        button(_t('Apagar'), _t('Apagar o modelo'), async () => {
          if (await askYesNo(_t('Apagar o modelo “{0}”?', t.name))) await changeTemplates((l) => removeTemplate(l, t.name));
        }),
      );
      return row;
    });
    root.replaceChildren(
      ...(rows.length ? rows : [note(_t('Ainda não há modelos. {0} Um arquivo .fpt entra por “Importar…”.', HOW_TO))]),
      ...(rows.length ? [note(_t('O padrão dá página, fontes, eixos e ticks aos gráficos novos; o tipo das curvas é o do botão usado.'))] : []),
      err,
    );
  };
  render();
  await dialogWindow(_t('Modelos de gráfico'), root, [{ label: _t('Importar…'), value: 'import' }, { label: _t('Fechar'), value: 'cancel', primary: true }], {
    // não depende do projeto
    sync: () => true,
    focusButtons: true,
    onButton: (b) => {
      if (b !== 'import') return true;
      void run(async () => { const path = await pickOpenTemplate(); if (path) await importTemplates(app, [path]); });
      return false;
    },
  });
}
