/**
 * Modelos de gráfico: um gráfico sem os dados (página, fontes, painéis, eixos, aparência das
 * curvas, legenda), para fazer outros iguais com colunas novas ou para repetir a aparência num
 * gráfico pronto. Vivem fora dos projetos, numa biblioteca do usuário; um modelo sozinho vai para
 * um arquivo .fpt. Sem DOM.
 */
import { columnTitle, errFor, type Column, type Sheet } from '../core/project';
import { allLayers, defaultSeries, PALETTE, pruneBands, type Axis, type Graph, type Layer, type Series, type TopAxis } from './model';
import { currentLang, _t } from '../core/i18n';

/** O que foi guardado além da aparência (e, por isso, também é aplicado). */
export interface TemplateKeep {
  /** Títulos dos eixos e das barras de cor; sem eles, vêm das colunas. */
  titles: boolean;
  /** Limites e passo dos eixos e faixas das cores; sem eles, automáticos. */
  limits: boolean;
  /** Textos livres. */
  texts: boolean;
}

export interface GraphTemplate {
  name: string;
  keep: TemplateKeep;
  /** O gráfico sem dados: curvas sem planilha e sem nome, mapas sem colunas. */
  graph: Graph;
  /**
   * Lugares a preencher com dados, em ordem: cada um lista os ids das curvas que mostram os mesmos
   * dados (a curva do painel e a cópia dela num inserido, por exemplo).
   */
  slots: string[][];
}

export interface TemplateLibrary {
  templates: GraphTemplate[];
  /** Nome do modelo cuja aparência os gráficos novos recebem. */
  default: string | null;
}

export const TEMPLATE_FORMAT = 'fourier-graph-template';
export const LIBRARY_FORMAT = 'fourier-graph-templates';
export const TEMPLATE_VERSION = 1;

const axesOf = (l: Layer): Axis[] => [l.xAxis, l.yAxis, ...(l.y2 ? [l.y2] : []), ...(l.x2 ? [l.x2] : []), ...(l.view3d ? [l.view3d.zAxis] : [])];

/** Copia o campo opcional `k`; ausente na origem, some no destino. */
function carry<T extends object, K extends keyof T>(to: T, from: T, k: K): void {
  if (from[k] === undefined) delete to[k]; else to[k] = structuredClone(from[k]);
}

// ---------------------------------------------------------------- fazer um modelo

/** Painel de resíduos é resultado de um ajuste: não faz parte do modelo. */
function dropResiduals(g: Graph): void {
  for (let li = g.layers.length - 1; li >= 0 && g.layers.length > 1; li--) {
    if (g.layers[li].role !== 'residuals') continue;
    g.layers.splice(li, 1);
    if (g.stack) { g.stack.weights.splice(li, 1); g.height = Math.round(g.height / 1.25); }
    g.insets = g.insets?.filter((l) => l.inset?.parent !== li);
    for (const l of g.insets ?? []) if (l.inset && l.inset.parent > li) l.inset.parent--;
    if (g.layers.length < 2) { g.stack = null; g.grid = null; }
  }
  if (!g.insets?.length) delete g.insets;
}

/** O gráfico `g` sem os dados. Curvas de ajuste (com dados próprios) ficam de fora. */
export function makeTemplate(g: Graph, name: string, keep: TemplateKeep): GraphTemplate {
  const c = structuredClone(g);
  dropResiduals(c);
  const slots = new Map<string, string[]>();
  for (const l of allLayers(c)) {
    l.series = l.series.filter((s) => s.ref);
    for (const s of l.series) {
      const r = s.ref!;
      const key = JSON.stringify([r.sheet, r.x, r.y, r.z ?? null]);
      const slot = slots.get(key);
      if (slot) slot.push(s.id); else slots.set(key, [s.id]);
      delete s.ref;
      delete s.data;
      s.name = '';
      if (s.label) s.label = { pos: s.label.pos };
      if (s.trajectory) {
        s.trajectory.t = null;
        const color = s.trajectory.color;
        if (color && !keep.titles) color.title = '';
        if (color && !keep.limits) color.min = color.max = null;
      }
    }
    pruneBands(l);
    if (l.map) {
      l.map.ref = { sheet: '', x: '', y: '', z: '' };
      delete l.map.matrix;
      if (!keep.titles) l.map.bar.title = '';
      if (!keep.limits) l.map.min = l.map.max = null;
    }
    // o título de um eixo do topo com fórmula descreve a conversão, não os dados
    if (!keep.titles) for (const a of axesOf(l)) if (!(a === l.x2 && l.x2.expr.trim())) a.title = '';
    if (!keep.limits) for (const a of axesOf(l)) a.min = a.max = a.step = null;
  }
  if (!keep.texts) delete c.texts;
  return { name, keep: { ...keep }, graph: c, slots: [...slots.values()] };
}

// ---------------------------------------------------------------- o que preencher

export type SlotKind = 'curve' | 'trajectory' | 'trajectory3d';
export interface SlotInfo { label: string; kind: SlotKind }

function layerName(g: Graph, li: number): string {
  if (li >= g.layers.length) return (g.insets?.length ?? 0) > 1 ? _t('Inserido {0}', li - g.layers.length + 1) : _t('Inserido');
  return g.layers.length > 1 ? _t('Painel {0}', li + 1) : '';
}

const place = (g: Graph, li: number, what: string): string => {
  const p = layerName(g, li);
  return p ? `${p}, ${what.toLowerCase()}` : what;
};

/** Onde está a primeira curva de um lugar: camada (de `allLayers`) e posição nela. */
function findSlot(t: GraphTemplate, k: number): { li: number; i: number; l: Layer; s: Series } | null {
  for (const [li, l] of allLayers(t.graph).entries()) {
    const i = l.series.findIndex((s) => s.id === t.slots[k][0]);
    if (i >= 0) return { li, i, l, s: l.series[i] };
  }
  return null;
}

export function templateSlots(t: GraphTemplate): SlotInfo[] {
  return t.slots.map((_, k) => {
    const at = findSlot(t, k)!;
    const kind: SlotKind = at.l.view3d ? 'trajectory3d' : at.s.trajectory ? 'trajectory' : 'curve';
    return { label: place(t.graph, at.li, _t('Curva {0}', at.i + 1)), kind };
  });
}

/** Um rótulo para cada mapa de cor do modelo, na ordem das camadas. */
export function templateMaps(t: GraphTemplate): string[] {
  return allLayers(t.graph).flatMap((l, li) => (l.map ? [place(t.graph, li, _t('Mapa'))] : []));
}

// ---------------------------------------------------------------- gráfico novo

/** Colunas de uma curva: `x` null = número da linha; `z` na vista 3D; `t` nas trajetórias. */
export interface CurvePick { x: string | null; y: string; z?: string; t?: string | null }
export interface MapPick { x: string; y: string; z: string }

export interface Fill {
  /** Um por lugar do modelo; null = o lugar fica vazio. */
  curves: (CurvePick | null)[];
  /** Curvas além dos lugares: seguem o estilo da última, com outra cor. */
  extra: CurvePick[];
  /** Um por mapa do modelo. */
  maps: MapPick[];
}

export function graphFromTemplate(t: GraphTemplate, sheet: Sheet, fill: Fill, nextId: (prefix: string) => string): Graph {
  const g = structuredClone(t.graph);
  const col = (id: string | null | undefined): Column | undefined => (id ? sheet.columns.find((c) => c.id === id) : undefined);
  const timeName = (id: string | null | undefined) => { const c = col(id); return c ? columnTitle(c) : _t('Linha##row'); };
  const bind = (s: Series, p: CurvePick): void => {
    const y = col(p.y);
    if (!y) throw new Error(_t('a coluna escolhida não existe mais'));
    // uma trajetória no espaço leva o nome da planilha, como quando é criada pelo botão
    s.name = s.trajectory && p.z ? sheet.name : y.longName || y.name;
    s.ref = { sheet: sheet.id, x: p.x, y: p.y, yErr: errFor(sheet, y, 'yErr')?.id ?? null, xErr: errFor(sheet, y, 'xErr')?.id ?? null, ...(p.z ? { z: p.z } : {}) };
    if (s.trajectory) {
      s.trajectory.t = p.t ?? null;
      if (s.trajectory.color && !t.keep.titles) s.trajectory.color.title = timeName(p.t);
    }
  };

  const picks = new Map<string, CurvePick>();
  t.slots.forEach((ids, k) => { const p = fill.curves[k]; if (p) for (const id of ids) picks.set(id, p); });
  for (const l of allLayers(g)) {
    l.id = nextId('l');
    const renamed = new Map<string, string>();
    l.series = l.series.filter((s) => picks.has(s.id));
    for (const s of l.series) {
      bind(s, picks.get(s.id)!);
      const id = nextId('r');
      renamed.set(s.id, id);
      s.id = id;
    }
    for (const b of l.bands ?? []) {
      b.id = nextId('b');
      b.a = renamed.get(b.a) ?? '';
      if (b.b) b.b = renamed.get(b.b) ?? '';
    }
    pruneBands(l);
  }

  if (fill.extra.length) {
    // o lugar de que as sobras copiam o estilo: o último que está num painel (não num inserido)
    const places = t.slots.map((_, k) => findSlot(t, k)!);
    const last = [...places].reverse().find((p) => p.li < t.graph.layers.length) ?? places[places.length - 1];
    const layer = allLayers(g)[last?.li ?? 0];
    const offsets = last ? last.l.series.map((s) => s.yOffset ?? 0) : [];
    const stepY = offsets.length > 1 ? offsets[offsets.length - 1] - offsets[offsets.length - 2] : 0;
    const used = new Set(layer.series.map((s) => s.color.toLowerCase()));
    fill.extra.forEach((p, k) => {
      const n = layer.series.length;
      const s: Series = last ? structuredClone(last.s) : defaultSeries('', '', 'line', n);
      s.id = nextId('r');
      s.color = PALETTE.find((c) => !used.has(c)) ?? PALETTE[n % PALETTE.length];
      used.add(s.color);
      delete s.fillColor;
      if (stepY) s.yOffset = (last!.s.yOffset ?? 0) + stepY * (k + 1);
      bind(s, p);
      layer.series.push(s);
    });
    if (layer.series.length > 1) layer.legend.show = true;
  }

  let m = 0;
  for (const l of allLayers(g)) {
    if (!l.map) continue;
    const p = fill.maps[m++];
    const [x, y, z] = [col(p?.x), col(p?.y), col(p?.z)];
    if (!x || !y || !z) throw new Error(_t('escolha as colunas do mapa'));
    l.map.ref = { sheet: sheet.id, x: x.id, y: y.id, z: z.id };
    if (!t.keep.titles) {
      l.xAxis.title = columnTitle(x);
      l.yAxis.title = columnTitle(y);
      l.map.bar.title = columnTitle(z);
    }
  }

  if (!t.keep.titles) {
    for (const l of allLayers(g)) {
      if (l.map) continue;
      const bottom = l.series.find((s) => !(l.x2 && s.onX2)) ?? l.series[0];
      const left = l.series.find((s) => !(l.y2 && s.onY2)) ?? l.series[0];
      if (!bottom?.ref || !left?.ref) continue;
      const xTitle = (s: Series) => { const c = col(s.ref!.x); return c ? columnTitle(c) : _t('Linha##row'); };
      const yTitle = (s: Series) => columnTitle(col(s.ref!.y)!);
      l.xAxis.title = xTitle(bottom);
      l.yAxis.title = yTitle(left);
      const right = l.y2 && l.series.find((s) => s.onY2);
      if (l.y2 && right) l.y2.title = yTitle(right);
      const top = l.x2 && !l.x2.expr.trim() && l.series.find((s) => s.onX2);
      if (l.x2 && top) l.x2.title = xTitle(top);
      const z = col(left.ref.z);
      if (l.view3d && z) l.view3d.zAxis.title = columnTitle(z);
    }
  }
  for (const n of g.texts ?? []) n.id = nextId('t');
  return g;
}

// ---------------------------------------------------------------- aplicar a um gráfico pronto

export interface ApplyParts { page: boolean; axes: boolean; series: boolean; legend: boolean }

const PAGE_OPTIONAL = ['tickSize', 'titleSize', 'legendSize', 'tickFace', 'titleFace', 'legendFace'] as const;

function copyPage(g: Graph, from: Graph): void {
  Object.assign(g, { width: from.width, height: from.height, fontFamily: from.fontFamily, fontSize: from.fontSize, axisWidth: from.axisWidth, decimalComma: from.decimalComma });
  for (const k of PAGE_OPTIONAL) carry(g, from, k);
}

/** Disposição dos painéis, rótulos e lugar dos inseridos; a divisão só vale com o mesmo número de painéis. */
function copyLayout(g: Graph, from: Graph): void {
  if (from.panelLabels) g.panelLabels = structuredClone(from.panelLabels);
  if (g.layers.length === from.layers.length) {
    if (g.layers.length > 1) { g.stack = structuredClone(from.stack ?? null); g.grid = structuredClone(from.grid ?? null); }
    g.layers.forEach((l, i) => { l.box = structuredClone(from.layers[i].box); });
  }
  g.insets?.forEach((l, i) => {
    const src = from.insets?.[Math.min(i, from.insets.length - 1)];
    if (!src?.inset || !l.inset) return;
    l.box = structuredClone(src.box);
    l.inset.fontScale = src.inset.fontScale;
    l.inset.region = src.inset.region;
  });
}

function copyAxisFonts(to: Axis, from: Axis): void {
  carry(to, from, 'tickFont');
  carry(to, from, 'titleFont');
}

function copyAxis(to: Axis, from: Axis, keep: TemplateKeep): void {
  const rescaled = to.scale !== from.scale;
  Object.assign(to, { scale: from.scale, ticks: from.ticks, minor: from.minor, grid: from.grid });
  for (const key of ['color', 'tickColor', 'titleColor'] as const) carry(to, from, key);
  copyAxisFonts(to, from);
  if (keep.titles && from.title) to.title = from.title;
  if (keep.limits) Object.assign(to, { min: from.min, max: from.max, step: from.step });
  else if (rescaled) {
    to.step = null;
    // limites que não cabem na escala nova voltam ao automático
    if (to.scale === 'log' && ((to.min !== null && to.min <= 0) || (to.max !== null && to.max <= 0))) to.min = to.max = null;
  }
}

function copyAxes(l: Layer, from: Layer, keep: TemplateKeep): void {
  if (!!l.view3d !== !!from.view3d) return; // a caixa 3D e a moldura plana não trocam de eixos
  copyAxis(l.xAxis, from.xAxis, keep);
  copyAxis(l.yAxis, from.yAxis, keep);
  if (l.y2 && from.y2) copyAxis(l.y2, from.y2, keep);
  if (from.x2?.expr.trim()) {
    if (!l.x2) l.x2 = structuredClone(from.x2);
    else {
      copyAxis(l.x2, from.x2, keep);
      l.x2.expr = from.x2.expr;
      if (from.x2.title) l.x2.title = from.x2.title;
    }
  } else if (l.x2 && from.x2) copyAxis(l.x2, from.x2, keep);
  if (l.view3d && from.view3d) {
    copyAxis(l.view3d.zAxis, from.view3d.zAxis, keep);
    Object.assign(l.view3d, { azimuth: from.view3d.azimuth, elevation: from.view3d.elevation });
    carry(l.view3d, from.view3d, 'shadows');
  }
  carry(l, from, 'equalScale');
}

function copyStyle(s: Series, from: Series, sameColor: boolean): void {
  Object.assign(s, {
    kind: from.kind, lineWidth: from.lineWidth, lineStyle: from.lineStyle,
    symbol: from.symbol, symbolSize: from.symbolSize, symbolFill: from.symbolFill, errorBars: from.errorBars, errorWidth: from.errorWidth, errorCap: from.errorCap, errorColor: from.errorColor,
  });
  if (sameColor) { s.color = from.color; carry(s, from, 'fillColor'); }
  carry(s, from, 'yOffset');
  if (from.label) s.label = { ...(s.label?.text !== undefined ? { text: s.label.text } : {}), pos: from.label.pos };
  else delete s.label;
  if (s.trajectory && from.trajectory) {
    const { t, color } = s.trajectory;
    const next = structuredClone(from.trajectory);
    next.t = t;
    // o título da barra continua o do gráfico, a menos que o modelo traga um
    if (next.color && !next.color.title) next.color.title = color?.title ?? '';
    s.trajectory = next;
  }
}

function copyCurves(l: Layer, from: Layer, keep: TemplateKeep): void {
  if (l.map && from.map) {
    const old = l.map;
    const next = structuredClone(from.map);
    next.ref = old.ref;
    if (old.matrix) next.matrix = old.matrix; else delete next.matrix;
    if (!keep.limits) { next.min = old.min; next.max = old.max; if (next.scale === 'log' && ((next.min ?? 1) <= 0 || (next.max ?? 1) <= 0)) next.min = next.max = null; }
    if (!next.bar.title) next.bar.title = old.bar.title;
    l.map = next;
  }
  if (!from.series.length) return;
  l.series.filter((s) => s.ref).forEach((s, k) => {
    const src = from.series[Math.min(k, from.series.length - 1)];
    // curvas além das do modelo copiam o estilo da última, mas cada uma fica com a sua cor
    copyStyle(s, src, k < from.series.length);
    for (const [flag, axis] of [['onY2', 'y2'], ['onX2', 'x2']] as const) {
      if (!src[flag]) { delete s[flag]; continue; }
      const template = from[axis];
      if (!template) continue;
      s[flag] = true;
      if (!l[axis]) {
        const a = structuredClone(template);
        if (!a.title) a.title = axis === 'y2' ? s.name : '';
        if (axis === 'y2') l.y2 = a; else l.x2 = a as TopAxis;
      }
    }
  });
}

/**
 * Repete em `g` a aparência do modelo, sem criar nem apagar curvas ou painéis: o k-ésimo painel
 * (ou inserido) copia o k-ésimo do modelo, e o que passar disso copia o último. Curvas de ajuste e
 * painéis de resíduos ficam como estão.
 */
export function applyTemplate(g: Graph, t: GraphTemplate, parts: ApplyParts): void {
  const from = t.graph;
  if (parts.page) { copyPage(g, from); copyLayout(g, from); }
  const pair = (list: Layer[], src: Layer[] | undefined) => list.map((l, i): [Layer, Layer | undefined] => [l, src?.[Math.min(i, src.length - 1)]]);
  for (const [l, src] of [...pair(g.layers, from.layers), ...pair(g.insets ?? [], from.insets)]) {
    if (!src || l.role === 'residuals') continue;
    if (parts.series) copyCurves(l, src, t.keep);
    if (parts.axes) copyAxes(l, src, t.keep);
    if (parts.legend) l.legend = structuredClone(src.legend);
  }
}

/**
 * O que um gráfico recém-criado recebe do modelo padrão: página, fontes e o jeito dos eixos (ticks
 * e grade). Escalas, limites, títulos e curvas são do gráfico novo.
 */
export function applyDefaults(g: Graph, t: GraphTemplate): void {
  copyPage(g, t.graph);
  const base = t.graph.layers[0];
  for (const l of allLayers(g)) {
    const pairs: [Axis, Axis][] = [[l.xAxis, base.xAxis], [l.yAxis, base.yAxis]];
    if (l.y2) pairs.push([l.y2, base.y2 ?? base.yAxis]);
    if (l.x2) pairs.push([l.x2, base.x2 ?? base.xAxis]);
    if (l.view3d) pairs.push([l.view3d.zAxis, base.view3d?.zAxis ?? base.yAxis]);
    // 3D e mapas têm convenções próprias de ticks e grade: só um modelo do mesmo tipo as muda
    const frame = !!l.view3d === !!base.view3d && (!l.map || !!base.map);
    for (const [to, from] of pairs) {
      copyAxisFonts(to, from);
      if (frame) Object.assign(to, { ticks: from.ticks, minor: from.minor, grid: from.grid });
    }
    carry(l.legend, base.legend, 'font');
  }
}

// ---------------------------------------------------------------- biblioteca

export const emptyLibrary = (): TemplateLibrary => ({ templates: [], default: null });
export const findTemplate = (lib: TemplateLibrary, name: string): GraphTemplate | undefined => lib.templates.find((t) => t.name === name);
export const defaultTemplate = (lib: TemplateLibrary): GraphTemplate | undefined => (lib.default === null ? undefined : findTemplate(lib, lib.default));

export function uniqueTemplateName(lib: TemplateLibrary, base: string): string {
  if (!findTemplate(lib, base)) return base;
  for (let k = 2; ; k++) if (!findTemplate(lib, `${base} ${k}`)) return `${base} ${k}`;
}

const byName = (a: GraphTemplate, b: GraphTemplate) => a.name.localeCompare(b.name, currentLang());

/** Biblioteca com `t` no lugar do modelo de mesmo nome (ou a mais), em ordem alfabética. */
export function putTemplate(lib: TemplateLibrary, t: GraphTemplate): TemplateLibrary {
  return { ...lib, templates: [...lib.templates.filter((o) => o.name !== t.name), t].sort(byName) };
}

export function removeTemplate(lib: TemplateLibrary, name: string): TemplateLibrary {
  return { templates: lib.templates.filter((t) => t.name !== name), default: lib.default === name ? null : lib.default };
}

export function renameTemplate(lib: TemplateLibrary, old: string, name: string): TemplateLibrary {
  const t = findTemplate(lib, old);
  if (!t || old === name) return lib;
  if (!name) throw new Error(_t('o modelo precisa de um nome'));
  if (findTemplate(lib, name)) throw new Error(_t('já há um modelo chamado “{0}”', name));
  return { templates: lib.templates.map((o) => (o === t ? { ...t, name } : o)).sort(byName), default: lib.default === old ? name : lib.default };
}

// ---------------------------------------------------------------- arquivos

export function serializeTemplate(t: GraphTemplate): string {
  return JSON.stringify({ format: TEMPLATE_FORMAT, version: TEMPLATE_VERSION, ...t }, null, 1);
}

export function serializeLibrary(lib: TemplateLibrary): string {
  return JSON.stringify({ format: LIBRARY_FORMAT, version: TEMPLATE_VERSION, ...lib }, null, 1);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Confere o bastante para o modelo não quebrar o desenho, e completa o que o JSON omite. */
function checkTemplate(d: unknown): GraphTemplate {
  const bad = () => new Error(_t('o modelo está incompleto ou estragado'));
  if (!isObject(d) || typeof d.name !== 'string' || !d.name.trim() || !isObject(d.graph) || !Array.isArray(d.slots)) throw bad();
  const g = d.graph as unknown as Graph;
  if (![g.width, g.height, g.fontSize, g.axisWidth].every((v) => Number.isFinite(v)) || typeof g.fontFamily !== 'string') throw bad();
  if (!Array.isArray(g.layers) || !g.layers.length || (g.insets !== undefined && !Array.isArray(g.insets))) throw bad();
  const ids = new Set<string>();
  for (const l of allLayers(g)) {
    if (!isObject(l) || !isObject(l.xAxis) || !isObject(l.yAxis) || !isObject(l.legend) || !Array.isArray(l.series)) throw bad();
    for (const a of axesOf(l)) for (const k of ['min', 'max', 'step'] as const) a[k] ??= null;
    for (const s of l.series) {
      if (!isObject(s) || typeof s.id !== 'string' || typeof s.color !== 'string') throw bad();
      ids.add(s.id);
    }
  }
  if (!d.slots.every((s) => Array.isArray(s) && s.length > 0 && s.every((id) => ids.has(id as string)))) throw bad();
  const k = isObject(d.keep) ? d.keep : {};
  return { name: d.name.trim(), keep: { titles: !!k.titles, limits: !!k.limits, texts: !!k.texts }, graph: g, slots: d.slots as string[][] };
}

function readJson(text: string, format: string, what: string): Record<string, unknown> {
  let d: unknown;
  try { d = JSON.parse(text); } catch { throw new Error(_t('o arquivo não é {0} (JSON inválido)', what)); }
  if (!isObject(d) || d.format !== format) throw new Error(_t('o arquivo não é {0}', what));
  if (typeof d.version !== 'number' || d.version > TEMPLATE_VERSION) throw new Error(_t('o arquivo foi salvo por uma versão mais nova do Fourier'));
  return d;
}

export function parseTemplate(text: string): GraphTemplate {
  return checkTemplate(readJson(text, TEMPLATE_FORMAT, _t('um modelo de gráfico do Fourier')));
}

export function parseLibrary(text: string): TemplateLibrary {
  const d = readJson(text, LIBRARY_FORMAT, _t('a biblioteca de modelos do Fourier'));
  if (!Array.isArray(d.templates)) throw new Error(_t('a biblioteca de modelos está estragada'));
  const templates = d.templates.map(checkTemplate);
  const def = typeof d.default === 'string' && templates.some((t) => t.name === d.default) ? d.default : null;
  return { templates, default: def };
}
