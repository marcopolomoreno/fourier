/**
 * Modelo do gráfico (vai para o .fpj). Um gráfico é uma página com uma ou mais camadas; cada
 * camada tem um par de eixos e curvas. Medidas em pixels CSS (1 px = 0,75 pt na exportação).
 */

import type { PaletteName } from '../core/colormap';
import type { FitLink } from '../core/fit/link';
import type { Font } from './painter';
import { _t } from '../core/i18n';

export type ScaleType = 'linear' | 'log';
export type TickDir = 'in' | 'out' | 'both';

/** Família e estilo de um grupo de textos; campo ausente = o do nível de cima. */
export interface TextFace { family?: string; bold?: boolean; italic?: boolean }
/** Fonte própria de um eixo ou de uma legenda: também o tamanho, em px. */
export interface TextStyle extends TextFace { size?: number }
export type TextGroup = 'ticks' | 'title' | 'legend';

export interface Axis {
  title: string;
  /** Limites; null = automático. */
  min: number | null;
  max: number | null;
  scale: ScaleType;
  /** Passo entre ticks principais; null = automático. */
  step: number | null;
  /** Ticks secundários entre dois principais. */
  minor: number;
  ticks: TickDir;
  grid: boolean;
  /** Fonte própria dos números e do título deste eixo (ausente = a da página). */
  tickFont?: TextStyle;
  titleFont?: TextStyle;
  /** Cores da linha com os ticks, dos números e do título (ausente = preto). */
  color?: string;
  tickColor?: string;
  titleColor?: string;
}

export type SeriesKind = 'scatter' | 'line' | 'linesymbol' | 'bar';
export type SymbolShape = 'square' | 'circle' | 'triangle' | 'triangleDown' | 'diamond' | 'cross' | 'plus' | 'star';
export type LineStyle = 'solid' | 'dash' | 'dot' | 'dashdot';

/** Referência a colunas de uma planilha (ids). `x` null = número da linha. */
export interface DataRef {
  sheet: string;
  x: string | null;
  y: string;
  xErr?: string | null;
  yErr?: string | null;
  /** Coluna z (curvas de uma vista 3D). */
  z?: string;
}

export interface CurveLabel { text?: string; pos: 'end' | 'start' }

export interface Series {
  id: string;
  name: string;
  /** Dados vindos da planilha… */
  ref?: DataRef;
  /** …ou guardados no próprio gráfico (curva de ajuste, por exemplo). */
  data?: { x: number[]; y: number[]; yErr?: number[] | null };
  kind: SeriesKind;
  color: string;
  lineWidth: number;
  lineStyle: LineStyle;
  symbol: SymbolShape;
  symbolSize: number;
  symbolFill: 'solid' | 'hollow';
  errorBars: boolean;
  /** Aparência das barras de erro; ausentes = automáticas, na cor da curva. `errorCap`: meia largura da tampa. */
  errorWidth?: number;
  errorCap?: number;
  errorColor?: string;
  visible: boolean;
  /** Preenchimento das barras; ausente = a cor da curva clareada. */
  fillColor?: string;
  /** Deslocamento vertical, somado a Y ao desenhar (curvas empilhadas, “cascata”); os dados não mudam. */
  yOffset?: number;
  /** Rótulo junto à curva (no fim ou no começo dela); sem `text`, usa o nome da curva. */
  label?: CurveLabel;
  /** Curva no eixo Y da direita (vale se a camada tem `y2`). */
  onY2?: boolean;
  /** Curva no eixo X do topo (vale se a camada tem `x2` independente, sem `expr`). */
  onX2?: boolean;
  /** Curva desenhada como trajetória (x(t), y(t)), ligada na ordem das linhas. */
  trajectory?: Trajectory;
  /** Curva de ajuste ligada aos dados: é refeita quando eles mudam. */
  fit?: FitLink;
}

/** Cor ao longo de uma trajetória segundo o tempo. */
export interface TimeColor {
  palette: PaletteName;
  reverse?: boolean;
  /** Faixa do tempo nas cores; null = automática. */
  min: number | null;
  max: number | null;
  /** Barra de cores à direita, com este título. */
  bar: boolean;
  title: string;
}

export interface Trajectory {
  /** Coluna do tempo, na planilha da curva; null = número da linha. */
  t: string | null;
  /** Cor segundo o tempo; ausente = a cor da curva. */
  color?: TimeColor;
  /** Marca o começo (círculo) e o fim (quadrado). */
  ends: boolean;
  /** Número de setas de sentido ao longo da curva; 0 = nenhuma. */
  arrows: number;
}

/**
 * Vista 3D: a camada vira uma caixa com os eixos x, y e z (`Layer.xAxis`, `Layer.yAxis` e
 * `zAxis`), vista em projeção ortográfica. Só as curvas com coluna z aparecem.
 */
export interface View3D {
  /** Giro do observador em torno de z, em graus. */
  azimuth: number;
  /** Altura do olhar, em graus: 0 = de lado, 90 = de cima. */
  elevation: number;
  zAxis: Axis;
  /** A curva projetada em cinza nas três faces do fundo. */
  shadows?: boolean;
}

export const DEFAULT_VIEW = { azimuth: -40, elevation: 25 };

/**
 * Eixo X do topo. Com `expr` (em `x`, o X de baixo) é a mesma grandeza em outra unidade, por
 * exemplo `1239.84/x`: faixa e posição dos ticks vêm do X de baixo (a função deve ser monótona) e
 * `min`/`max` não valem. Sem `expr` é um eixo independente, para as curvas marcadas com `onX2`.
 */
export interface TopAxis extends Axis { expr: string }

/**
 * Faixa sombreada atrás das curvas: entre duas curvas (`between`), em torno de uma curva com o
 * erro dela (`error`, a coluna de erro em Y) ou com um valor fixo (`fixed`, `delta`). Usa os eixos
 * da curva `a` (e da `b`, em `between`).
 */
export type BandKind = 'between' | 'error' | 'fixed';
export interface Band {
  id: string;
  /** Nome na legenda; vazio = fora da legenda. */
  name: string;
  kind: BandKind;
  /** id da curva (a de cima, ou a central). */
  a: string;
  /** id da outra curva (só em `between`). */
  b?: string;
  /** Meia-largura em unidades de Y (só em `fixed`). */
  delta?: number;
  color: string;
  /** 0–1. */
  opacity: number;
  /** Contorno fino (as duas bordas) na cor da faixa. */
  edge?: boolean;
  visible: boolean;
}

export const BAND_LABEL: Record<BandKind, string> = { between: _t('Entre duas curvas'), error: _t('Curva ± erro da curva'), fixed: _t('Curva ± valor fixo') };

export interface Legend {
  show: boolean;
  /** Canto superior esquerdo em fração do retângulo dos eixos; null = automático (alto à direita). */
  x: number | null;
  y: number | null;
  /** Fonte própria desta legenda e dos rótulos junto às curvas (ausente = a da página). */
  font?: TextStyle;
}

/** Gráfico inserido: uma camada com `box` (fração da página) desenhada sobre os painéis. */
export interface InsetInfo {
  /** Painel onde ele fica (para marcar a região). */
  parent: number;
  /** Marca no painel o retângulo que o inserido mostra (as faixas dos eixos dele). */
  region: boolean;
  /** Fonte do inserido = fonte da página × este fator. */
  fontScale: number;
}

/**
 * Mapa de cor que preenche a camada: três colunas (X, Y, Z) de uma planilha, em grade (ver
 * `core/colormap.ts`). Os eixos da camada são os do mapa; curvas na mesma camada vão por cima.
 */
export interface ColorMap {
  /** Colunas X, Y, Z da planilha; num mapa de matriz, `sheet` é o id da matriz (x, y e z vazios). */
  ref: { sheet: string; x: string; y: string; z: string };
  /** Mapa de uma matriz do projeto: a aba (id) dela; as coordenadas vêm da própria matriz. */
  matrix?: { sheet: string };
  palette: PaletteName;
  reverse?: boolean;
  /** Faixa das cores; null = automática. */
  min: number | null;
  max: number | null;
  scale: ScaleType;
  /** Número de faixas de cor; 0 = contínuo. */
  levels: number;
  /** Interpola as cores entre os pontos; falso = uma célula de cor única por ponto. */
  smooth: boolean;
  /** Barra de cores à direita. */
  bar: { show: boolean; title: string };
}

export interface Layer {
  id: string;
  /** Retângulo dos eixos em fração da página; null = margens automáticas. */
  box: { x: number; y: number; w: number; h: number } | null;
  xAxis: Axis;
  yAxis: Axis;
  /** Eixo Y da direita (duplo eixo): as curvas com `onY2` usam este. Ausente = a direita repete o da esquerda. */
  y2?: Axis | null;
  /** Eixo X do topo com outra escala. Ausente = o do topo repete o de baixo. */
  x2?: TopAxis | null;
  series: Series[];
  /** Faixas sombreadas (desenhadas atrás das curvas). */
  bands?: Band[];
  /** Mapa de cor no fundo da camada. */
  map?: ColorMap;
  /** Caixa 3D no lugar da moldura plana (trajetórias 3D). */
  view3d?: View3D;
  /**
   * Mesma escala nos eixos (um círculo sai redondo). No plano, só com eixos lineares e X próprio;
   * na vista 3D vale para os três, e os lados da caixa ficam proporcionais às faixas.
   */
  equalScale?: boolean;
  legend: Legend;
  /** Painel de resíduos de um ajuste (fica embaixo do painel dos dados). */
  role?: 'residuals';
  /** Só nos gráficos inseridos (`Graph.insets`). */
  inset?: InsetInfo;
  /** Rótulo do painel (“a”, “(b)”…); ausente = o do estilo escolhido em `Graph.panelLabels`. */
  label?: string;
}

export type PanelLabelStyle = 'none' | 'a' | '(a)' | 'a)' | 'A' | '(A)';
export type PanelLabelPos = 'tl' | 'tr' | 'bl' | 'br';

/** Rótulos dos painéis, dentro da moldura de cada um. */
export interface PanelLabels {
  style: PanelLabelStyle;
  pos: PanelLabelPos;
  /** Tamanho em px; ausente = 1,1 × o tamanho base. */
  size?: number;
  bold?: boolean;
}

/** Grade de painéis: as camadas ocupam as células linha por linha, `cols` por linha. */
export interface PanelGrid {
  cols: number;
  /** Espaço entre colunas e entre linhas, em px. */
  gapX: number;
  gapY: number;
  /** Alturas relativas das linhas e larguras relativas das colunas (ausente = todas iguais). */
  rowWeights?: number[];
  colWeights?: number[];
  /** Cada coluna divide o eixo X (o da camada de baixo); falso = cada painel tem o seu. Padrão: sim. */
  shareX?: boolean;
}

export interface Graph {
  width: number;
  height: number;
  fontFamily: string;
  /** Tamanho base; os três abaixo, quando ausentes, derivam dele (ver `fontSizes`). */
  fontSize: number;
  /** Números dos eixos (ausente = o tamanho base). */
  tickSize?: number;
  /** Títulos dos eixos (ausente = o tamanho base). */
  titleSize?: number;
  /** Texto da legenda (ausente = 80% do tamanho base). */
  legendSize?: number;
  /** Família e estilo dos números dos eixos, dos títulos e da legenda (ausente = `fontFamily`, normal). */
  tickFace?: TextFace;
  titleFace?: TextFace;
  legendFace?: TextFace;
  /** Espessura das linhas dos eixos. */
  axisWidth: number;
  /** Vírgula como separador decimal nos números dos eixos. */
  decimalComma: boolean;
  /** Os pontos mascarados na planilha somem do gráfico, em vez de saírem em cinza. */
  hideMasked?: boolean;
  layers: Layer[];
  /** Gráficos inseridos, desenhados por cima dos painéis; o índice deles segue o dos painéis (`allLayers`). */
  insets?: Layer[];
  /** Textos livres, desenhados por último (por cima de tudo). */
  texts?: TextNote[];
  /**
   * Camadas empilhadas de cima para baixo com o eixo X comum (o da última camada manda), em vez
   * de cada uma com seu `box`. `weights`: altura relativa de cada painel; `gap` em px.
   */
  stack?: { weights: number[]; gap: number; shareX?: boolean } | null;
  /** Grade de painéis (mais de uma coluna); com `stack` ausente ou nulo. */
  grid?: PanelGrid | null;
  /** Rótulos (a), (b)… nos painéis. */
  panelLabels?: PanelLabels | null;
}

/**
 * Texto livre sobre a página (anotações, “T = 300 K”, setas de texto). `text` é texto rico
 * (`\alpha`, `x^{2}`, `I_0`), com várias linhas separadas por quebra de linha.
 */
export interface TextNote {
  id: string;
  text: string;
  /** Âncora, em fração da página: canto de cima do bloco, do lado do `align`. */
  x: number;
  y: number;
  /** Tamanho em px (ausente = o tamanho base do gráfico). */
  size?: number;
  /** Família (ausente = a do gráfico). */
  family?: string;
  color: string;
  align: 'left' | 'center' | 'right';
  bold?: boolean;
  italic?: boolean;
  /** Moldura com fundo branco. */
  frame?: boolean;
}

export function newTextNote(id: string, x: number, y: number, text = _t('Texto')): TextNote {
  return { id, text, x, y, color: '#000000', align: 'left' };
}

/** Tamanhos de fonte de cada elemento do gráfico, em px. */
export function fontSizes(g: Graph): { base: number; ticks: number; title: number; legend: number } {
  return { base: g.fontSize, ticks: g.tickSize ?? g.fontSize, title: g.titleSize ?? g.fontSize, legend: g.legendSize ?? g.fontSize * 0.8 };
}

export const MIN_FONT = 4, MAX_FONT = 72;

/**
 * Muda o tamanho base da fonte e leva junto, na mesma proporção, todos os tamanhos próprios do
 * gráfico (grupos, eixos, legendas, rótulos dos painéis e textos livres), mantendo a hierarquia.
 */
export function resizeFonts(g: Graph, size: number): void {
  const base = Math.max(MIN_FONT, Math.min(MAX_FONT, size));
  const k = base / g.fontSize;
  const scaled = (v: number) => Math.max(MIN_FONT, Math.min(MAX_FONT, Math.round(v * k * 100) / 100));
  // um objeto novo a cada vez: o mesmo `TextStyle` em dois eixos não é escalado duas vezes
  const own = (s: TextStyle | undefined) => (s?.size === undefined ? s : { ...s, size: scaled(s.size) });
  g.fontSize = base;
  for (const key of ['tickSize', 'titleSize', 'legendSize'] as const) if (g[key] !== undefined) g[key] = scaled(g[key]);
  for (const l of allLayers(g)) {
    for (const a of [l.xAxis, l.yAxis, l.y2, l.x2, l.view3d?.zAxis]) {
      if (a?.tickFont) a.tickFont = own(a.tickFont);
      if (a?.titleFont) a.titleFont = own(a.titleFont);
    }
    if (l.legend.font) l.legend.font = own(l.legend.font);
  }
  if (g.panelLabels?.size !== undefined) g.panelLabels.size = scaled(g.panelLabels.size);
  for (const t of g.texts ?? []) if (t.size !== undefined) t.size = scaled(t.size);
}

/** Troca a cor de uma curva; nas barras, o preenchimento volta a acompanhar a cor. */
export function recolorSeries(s: Series, color: string): void {
  s.color = color;
  if (s.kind === 'bar') delete s.fillColor;
}

/** Fonte de um grupo de textos: o que o eixo ou a legenda tem de próprio (`own`) sobre o da página. */
export function textFont(g: Graph, group: TextGroup, own?: TextStyle): Font {
  const face = group === 'ticks' ? g.tickFace : group === 'title' ? g.titleFace : g.legendFace;
  const f: Font = { family: own?.family ?? face?.family ?? g.fontFamily, size: own?.size ?? fontSizes(g)[group] };
  if (own?.bold ?? face?.bold) f.bold = true;
  if (own?.italic ?? face?.italic) f.italic = true;
  return f;
}

export const FONT_FAMILIES = ['Arial', 'Helvetica', 'Times New Roman', 'Georgia', 'Palatino', 'Verdana', 'Courier New'];

export type StyleName = 'normal' | 'bold' | 'italic' | 'bolditalic';
export const STYLE_LABEL: Record<StyleName, string> = { normal: _t('Normal'), bold: _t('Negrito'), italic: _t('Itálico'), bolditalic: _t('Negrito itálico') };

/** Nome do estilo de uma fonte; vazio = sem estilo próprio. */
export function styleName(s?: TextFace): StyleName | '' {
  if (!s || (s.bold === undefined && s.italic === undefined)) return '';
  return s.bold ? (s.italic ? 'bolditalic' : 'bold') : s.italic ? 'italic' : 'normal';
}

/** Fonte própria a partir das escolhas (vazio ou null = não mexe nisso); sem nenhuma, undefined. */
export function textStyle(family: string, size: number | null, style: string): TextStyle | undefined {
  const s: TextStyle = {};
  if (family) s.family = family;
  if (size !== null) s.size = size;
  if (style) { s.bold = style.startsWith('bold'); s.italic = style.endsWith('italic'); }
  return Object.keys(s).length ? s : undefined;
}

/** Painéis seguidos dos inseridos: o índice `li` das telas e diálogos vale para esta lista. */
export const allLayers = (g: Graph): Layer[] => (g.insets?.length ? [...g.layers, ...g.insets] : g.layers);
/** A camada `li` (de `allLayers`) é um inserido? */
export const isInset = (g: Graph, li: number): boolean => li >= g.layers.length;

/** Inserido novo, no canto de baixo à direita do painel `parent`. */
export function newInset(id: string, parent: number): Layer {
  const l = newLayer(id);
  l.box = { x: 0.55, y: 0.45, w: 0.33, h: 0.3 };
  l.legend.show = false;
  l.inset = { parent, region: true, fontScale: 0.75 };
  return l;
}

/** As camadas estão empilhadas com X comum? */
export const isStacked = (g: Graph): boolean => !!g.stack && g.layers.length > 1;

/** Disposição normalizada dos painéis (pilha = grade de uma coluna). */
export interface PanelSpec {
  cols: number;
  rows: number;
  gapX: number;
  gapY: number;
  rowWeights: number[];
  colWeights: number[];
  shareX: boolean;
}

/** Disposição em painéis, ou null se o gráfico é uma camada só ou tem camadas livres (`box`). */
export function panelSpec(g: Graph): PanelSpec | null {
  const n = g.layers.length;
  if (n < 2) return null;
  const w = (a: number[] | undefined, k: number) => Array.from({ length: k }, (_, i) => Math.max(0.05, a?.[i] ?? 1));
  if (g.grid && g.grid.cols >= 1) {
    const cols = Math.min(Math.floor(g.grid.cols), n), rows = Math.ceil(n / cols);
    return {
      cols, rows, gapX: Math.max(0, g.grid.gapX), gapY: Math.max(0, g.grid.gapY),
      rowWeights: w(g.grid.rowWeights, rows), colWeights: w(g.grid.colWeights, cols), shareX: g.grid.shareX !== false,
    };
  }
  if (g.stack) {
    return { cols: 1, rows: n, gapX: 0, gapY: Math.max(0, g.stack.gap), rowWeights: w(g.stack.weights, n), colWeights: [1], shareX: g.stack.shareX !== false };
  }
  return null;
}

/** Linha e coluna do painel `li`. */
export const cellOf = (spec: PanelSpec, li: number): { row: number; col: number } => ({ row: Math.floor(li / spec.cols), col: li % spec.cols });

/** Índice da camada cujo eixo X vale para a camada `li` (a de baixo da coluna, com X compartilhado). */
export function xOwner(g: Graph, li: number): number {
  const spec = panelSpec(g);
  if (!spec || !spec.shareX) return li;
  let last = li;
  for (let k = li + spec.cols; k < g.layers.length; k += spec.cols) last = k;
  return last;
}

/** Rótulo do painel `li` (“a”, “(b)”…); vazio se não há rótulos. */
export function panelLabel(g: Graph, li: number): string {
  const l = g.layers[li];
  const pl = g.panelLabels;
  if (!l || !pl || pl.style === 'none') return '';
  if (l.label !== undefined) return l.label;
  let n = li, letters = '';
  do { letters = String.fromCharCode(97 + (n % 26)) + letters; n = Math.floor(n / 26) - 1; } while (n >= 0);
  const t = pl.style.includes('A') ? letters.toUpperCase() : letters;
  return pl.style.startsWith('(') ? `(${t})` : pl.style.endsWith(')') ? `${t})` : t;
}

/** A curva usa o eixo Y da direita? */
export const usesY2 = (l: Layer, s: Series): boolean => !!l.y2 && !!s.onY2;
/** A curva usa o eixo X (independente) do topo? */
export const usesX2 = (l: Layer, s: Series): boolean => !!l.x2 && !l.x2.expr.trim() && !!s.onX2;

export function newBand(id: string, a: string, color: string): Band {
  return { id, name: '', kind: 'error', a, color, opacity: 0.3, visible: true };
}

/** Tira as faixas cujas curvas não estão mais na camada (curva removida ou movida de painel). */
export function pruneBands(l: Layer): void {
  if (!l.bands) return;
  const ids = new Set(l.series.map((s) => s.id));
  l.bands = l.bands.filter((b) => ids.has(b.a) && (b.kind !== 'between' || (!!b.b && ids.has(b.b))));
  if (l.bands.length === 0) delete l.bands;
}

/** Cor clara para o preenchimento de barras: a cor misturada com branco. */
export function lighten(hex: string, amount = 0.6): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#cccccc';
  let h = m[1];
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return '#' + c.map((v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')).join('');
}

/** Cores padrão das curvas, na ordem (boas para impressão). */
export const PALETTE = ['#000000', '#e41a1c', '#1f4fd1', '#1a8a1a', '#c71fc7', '#d98200', '#0aa5b5', '#7b3fb8', '#8b4513', '#808000'];
export const SYMBOLS: SymbolShape[] = ['square', 'circle', 'triangle', 'triangleDown', 'diamond', 'star', 'cross', 'plus'];

export const SYMBOL_LABEL: Record<SymbolShape, string> = {
  square: _t('■ Quadrado'), circle: _t('● Círculo'), triangle: _t('▲ Triângulo'), triangleDown: _t('▼ Triângulo invertido'),
  diamond: _t('◆ Losango'), cross: _t('✕ Xis'), plus: _t('+ Mais'), star: _t('★ Estrela'),
};
export const KIND_LABEL: Record<SeriesKind, string> = { scatter: _t('Dispersão'), line: _t('Linha'), linesymbol: _t('Linha + símbolo'), bar: _t('Colunas (barras)') };
export const LINE_LABEL: Record<LineStyle, string> = { solid: _t('Contínua'), dash: _t('Tracejada'), dot: _t('Pontilhada'), dashdot: _t('Traço-ponto') };

export function newAxis(title = ''): Axis {
  return { title, min: null, max: null, scale: 'linear', step: null, minor: 1, ticks: 'in', grid: false };
}

export function newLayer(id: string): Layer {
  return { id, box: null, xAxis: newAxis(), yAxis: newAxis(), series: [], legend: { show: true, x: null, y: null } };
}

/** Transforma a camada numa vista 3D: grade nas faces do fundo e ticks para fora. */
export function setLayer3d(l: Layer, zTitle = ''): void {
  l.view3d = { ...DEFAULT_VIEW, zAxis: newAxis(zTitle) };
  for (const a of [l.xAxis, l.yAxis, l.view3d.zAxis]) { a.grid = true; a.ticks = 'out'; }
}

export function newColorMap(ref: ColorMap['ref']): ColorMap {
  return { ref, palette: 'fire', min: null, max: null, scale: 'linear', levels: 0, smooth: true, bar: { show: true, title: '' } };
}

/** Transforma a camada num mapa: eixos com ticks para fora (os de dentro somem nas cores) e sem legenda. */
export function setLayerMap(l: Layer, map: ColorMap): void {
  l.map = map;
  l.xAxis.ticks = l.yAxis.ticks = 'out';
  l.legend.show = false;
}

export function newGraph(layerId: string): Graph {
  return { width: 640, height: 480, fontFamily: 'Arial', fontSize: 18, axisWidth: 1.5, decimalComma: false, layers: [newLayer(layerId)] };
}

/**
 * Acrescenta um painel (camada) ao fim. Um gráfico de uma camada só passa a ter painéis
 * empilhados com X comum; o eixo X da camada de baixo vale para a coluna, então o novo painel
 * herda o do anterior (título, escala, limites). Empilhados, a página cresce para os painéis
 * não ficarem espremidos.
 */
export function addPanel(g: Graph, id: string): Layer {
  const prev = g.layers[g.layers.length - 1];
  const l = newLayer(id);
  l.xAxis = structuredClone(prev.xAxis);
  const before = g.layers.length;
  g.layers.push(l);
  if (!g.grid && !g.stack) g.stack = { weights: g.layers.map(() => 1), gap: 8 };
  else if (g.stack) g.stack.weights.push(1);
  if (g.stack) g.height = Math.round((g.height * (before + 2)) / (before + 1));
  return l;
}

/** Estilo padrão da k-ésima curva de um gráfico. */
export function defaultSeries(id: string, name: string, kind: SeriesKind, k: number): Series {
  return {
    id, name, kind,
    color: PALETTE[k % PALETTE.length],
    lineWidth: 1.5,
    lineStyle: 'solid',
    symbol: SYMBOLS[k % SYMBOLS.length],
    symbolSize: 8,
    symbolFill: 'solid',
    errorBars: true,
    visible: true,
  };
}
