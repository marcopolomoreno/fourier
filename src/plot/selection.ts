/**
 * Seleção com um clique no gráfico: o que há sob o mouse, onde desenhar o destaque e o que a barra de
 * ferramentas pode mudar em cada coisa (cor, tamanho e negrito). Sem DOM.
 */
import { allLayers, MAX_FONT, MIN_FONT, recolorSeries, textFont, type Axis, type Graph, type Layer, type Series, type TextNote } from './model';
import type { AxisPart, LayerGeom, Rect } from './render';
import { parseRich } from './richtext';
import { _t } from '../core/i18n';

type AxisName = AxisPart['axis'];

export type Selection =
  | { kind: 'series'; layer: number; seriesId: string }
  | { kind: AxisPart['kind']; layer: number; axis: AxisName }
  | { kind: 'legend'; layer: number }
  | { kind: 'text'; id: string };

/** O título, os números ou a linha de um eixo em (x, y), nessa ordem de preferência. */
export function axisPartAt(geoms: LayerGeom[], x: number, y: number): Selection | null {
  const inside = (r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  for (let layer = geoms.length - 1; layer >= 0; layer--) {
    for (const kind of ['title', 'ticks', 'axis'] as const) {
      const found = geoms[layer].parts?.find((q) => q.kind === kind && inside(q.rect));
      if (found) return { kind, layer, axis: found.axis };
    }
  }
  return null;
}

export interface Marks { boxes: Rect[]; handles: [number, number][] }

const MAX_HANDLES = 9;
const PAD = 3;
const corners = (r: Rect): [number, number][] => [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];

/** Contornos e alças do destaque, em px da página. `note`: o retângulo do texto livre selecionado. */
export function selectionMarks(geoms: LayerGeom[], sel: Selection, note: Rect | null): Marks {
  const none: Marks = { boxes: [], handles: [] };
  if (sel.kind === 'text') return note ? { boxes: [note], handles: corners(note) } : none;
  const geo = geoms[sel.layer];
  if (!geo) return none;
  if (sel.kind === 'legend') return geo.legendRect ? { boxes: [geo.legendRect], handles: corners(geo.legendRect) } : none;
  if (sel.kind === 'series') {
    // alguns pontos da curva, igualmente espaçados entre os que aparecem
    const pts = geo.seriesPx.get(sel.seriesId), b = geo.box;
    const seen: [number, number][] = [];
    for (let i = 0; pts && i + 1 < pts.length; i += 2) {
      if (pts[i] >= b.x - 1 && pts[i] <= b.x + b.w + 1 && pts[i + 1] >= b.y - 1 && pts[i + 1] <= b.y + b.h + 1) seen.push([pts[i], pts[i + 1]]);
    }
    const n = Math.min(seen.length, MAX_HANDLES);
    return { boxes: [], handles: Array.from({ length: n }, (_, k) => seen[n === 1 ? 0 : Math.round((k * (seen.length - 1)) / (n - 1))]) };
  }
  const rects = (geo.parts ?? []).filter((q) => q.kind === sel.kind && q.axis === sel.axis).map((q) => q.rect);
  if (sel.kind !== 'axis') {
    // uma folga, para o contorno não passar por cima das letras
    const around = rects.map((r) => ({ x: r.x - PAD, y: r.y - PAD, w: r.w + 2 * PAD, h: r.h + 2 * PAD }));
    return { boxes: around, handles: around.flatMap(corners) };
  }
  // a linha do eixo: alças nas pontas e no meio
  const handles = rects.flatMap((r): [number, number][] => (r.w > r.h
    ? [0, 0.5, 1].map((t) => [r.x + t * r.w, r.y + r.h / 2])
    : [0, 0.5, 1].map((t) => [r.x + r.w / 2, r.y + t * r.h])));
  return { boxes: [], handles };
}

/** O que a barra mostra e deixa mudar na coisa selecionada; null = não se aplica. */
export interface SelectionStyle {
  label: string;
  color: string | null;
  size: number | null;
  /** O que o tamanho muda, para as dicas. */
  sizeName: string;
  /** O tamanho é de fonte (botões A− e A+) ou de linha e símbolo (− e +). */
  font: boolean;
  min: number;
  max: number;
  bold: boolean | null;
}

const AXIS_LABEL: Record<AxisName, string> = { x: _t('Eixo X'), y: _t('Eixo Y'), x2: _t('Eixo X do topo'), y2: _t('Eixo Y da direita') };
const BLACK = '#000000';
const plain = (s: string) => parseRich(s).map((r) => r.text).join('');

interface Found { layer?: Layer; series?: Series; axis?: Axis; text?: TextNote }

/** Os objetos do modelo por trás da seleção; null se já não existem. */
function find(g: Graph, sel: Selection): Found | null {
  if (sel.kind === 'text') {
    const text = g.texts?.find((t) => t.id === sel.id);
    return text ? { text } : null;
  }
  const layer = allLayers(g)[sel.layer];
  if (!layer) return null;
  if (sel.kind === 'legend') return layer.legend.show ? { layer } : null;
  if (sel.kind === 'series') {
    const series = layer.series.find((s) => s.id === sel.seriesId);
    return series ? { layer, series } : null;
  }
  const axis = sel.axis === 'x' ? layer.xAxis : sel.axis === 'y' ? layer.yAxis : sel.axis === 'x2' ? layer.x2 : layer.y2;
  return axis ? { layer, axis } : null;
}

export function selectionStyle(g: Graph, sel: Selection): SelectionStyle | null {
  const f = find(g, sel);
  if (!f) return null;
  const font = { font: true, sizeName: _t('a fonte'), min: MIN_FONT, max: MAX_FONT };
  if (f.text) return { ...font, label: _t('Texto'), color: f.text.color, size: f.text.size ?? g.fontSize, bold: !!f.text.bold };
  const where = 'layer' in sel && allLayers(g).length > 1 ? `${sel.layer + 1} · ` : '';
  if (sel.kind === 'legend') {
    const t = textFont(g, 'legend', f.layer!.legend.font);
    return { ...font, label: _t('{0}Legenda', where), color: null, size: t.size, bold: !!t.bold };
  }
  if (sel.kind === 'series') {
    const s = f.series!;
    const line = s.kind === 'line';
    return {
      label: `${where}${plain(s.name) || _t('sem nome')}`, color: s.color, bold: null, font: false,
      size: s.kind === 'bar' ? null : line ? s.lineWidth : s.symbolSize,
      sizeName: line ? _t('a espessura da linha') : s.kind === 'linesymbol' ? _t('o símbolo e a linha') : _t('o tamanho do símbolo'),
      min: line ? 0.25 : 1, max: line ? 20 : 60,
    };
  }
  if (sel.kind === 'text') return null;
  const a = f.axis!, name = `${where}${AXIS_LABEL[sel.axis]}`;
  if (sel.kind === 'axis') return { label: _t('{0}: linha', name), color: a.color ?? BLACK, size: g.axisWidth, sizeName: _t('a espessura das linhas dos eixos (todos)'), font: false, min: 0.25, max: 10, bold: null };
  const group = sel.kind === 'ticks' ? 'ticks' : 'title';
  const t = textFont(g, group, group === 'ticks' ? a.tickFont : a.titleFont);
  return { ...font, label: `${name}: ${group === 'ticks' ? _t('números') : _t('título')}`, color: (group === 'ticks' ? a.tickColor : a.titleColor) ?? BLACK, size: t.size, bold: !!t.bold };
}

export function setSelectionColor(g: Graph, sel: Selection, color: string): void {
  const f = find(g, sel);
  if (!f) return;
  if (f.text) f.text.color = color;
  else if (f.series) recolorSeries(f.series, color);
  else if (f.axis && (sel.kind === 'axis' || sel.kind === 'ticks' || sel.kind === 'title')) {
    const key = sel.kind === 'axis' ? 'color' : sel.kind === 'ticks' ? 'tickColor' : 'titleColor';
    // preto é o padrão: não fica escrito
    if (color.toLowerCase() === BLACK) delete f.axis[key];
    else f.axis[key] = color;
  }
}

export function setSelectionSize(g: Graph, sel: Selection, size: number): void {
  const f = find(g, sel), style = selectionStyle(g, sel);
  if (!f || !style || style.size === null || !Number.isFinite(size)) return;
  const v = Math.max(style.min, Math.min(style.max, size));
  if (f.text) f.text.size = v;
  else if (f.series) { if (f.series.kind === 'line') f.series.lineWidth = v; else f.series.symbolSize = v; }
  else if (sel.kind === 'legend') f.layer!.legend.font = { ...f.layer!.legend.font, size: v };
  else if (sel.kind === 'ticks') f.axis!.tickFont = { ...f.axis!.tickFont, size: v };
  else if (sel.kind === 'title') f.axis!.titleFont = { ...f.axis!.titleFont, size: v };
  else g.axisWidth = v;
}

/** Um passo para menos (-1) ou para mais (+1). */
export function stepSelectionSize(g: Graph, sel: Selection, by: -1 | 1): void {
  const f = find(g, sel), style = selectionStyle(g, sel);
  if (!f || !style || style.size === null) return;
  const s = f.series;
  // linha + símbolo: os dois crescem juntos
  if (s?.kind === 'linesymbol') s.lineWidth = Math.max(0.25, Math.min(20, s.lineWidth + by * 0.25));
  const step = style.font || (s && s.kind !== 'line') ? 1 : sel.kind === 'axis' ? 0.25 : 0.5;
  setSelectionSize(g, sel, (style.font ? Math.round(style.size) : style.size) + by * step);
}

export function toggleSelectionBold(g: Graph, sel: Selection): void {
  const f = find(g, sel), bold = selectionStyle(g, sel)?.bold;
  if (!f || bold === null || bold === undefined) return;
  if (f.text) f.text.bold = !bold;
  else if (sel.kind === 'legend') f.layer!.legend.font = { ...f.layer!.legend.font, bold: !bold };
  else if (sel.kind === 'ticks') f.axis!.tickFont = { ...f.axis!.tickFont, bold: !bold };
  else if (sel.kind === 'title') f.axis!.titleFont = { ...f.axis!.titleFont, bold: !bold };
}
