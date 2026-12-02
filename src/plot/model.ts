/**
 * Modelo do gráfico (vai para o .fpj). Um gráfico é uma página com uma ou mais camadas; cada
 * camada tem um par de eixos e curvas. Medidas em pixels CSS (1 px = 0,75 pt na exportação).
 */

export type ScaleType = 'linear' | 'log';
export type TickDir = 'in' | 'out' | 'both';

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
}

export type SeriesKind = 'scatter' | 'line' | 'linesymbol';
export type SymbolShape = 'square' | 'circle' | 'triangle' | 'triangleDown' | 'diamond' | 'cross' | 'plus' | 'star';
export type LineStyle = 'solid' | 'dash' | 'dot' | 'dashdot';

/** Referência a colunas de uma planilha (ids). `x` null = número da linha. */
export interface DataRef {
  sheet: string;
  x: string | null;
  y: string;
  xErr?: string | null;
  yErr?: string | null;
}

export interface Series {
  id: string;
  name: string;
  /** Dados vindos da planilha… */
  ref?: DataRef;
  /** …ou guardados no próprio gráfico (curva de ajuste, por exemplo). */
  data?: { x: number[]; y: number[] };
  kind: SeriesKind;
  color: string;
  lineWidth: number;
  lineStyle: LineStyle;
  symbol: SymbolShape;
  symbolSize: number;
  symbolFill: 'solid' | 'hollow';
  errorBars: boolean;
  visible: boolean;
}

export interface Legend {
  show: boolean;
  /** Canto superior esquerdo em fração do retângulo dos eixos; null = automático (alto à direita). */
  x: number | null;
  y: number | null;
}

export interface Layer {
  id: string;
  /** Retângulo dos eixos em fração da página; null = margens automáticas. */
  box: { x: number; y: number; w: number; h: number } | null;
  xAxis: Axis;
  yAxis: Axis;
  series: Series[];
  legend: Legend;
}

export interface Graph {
  width: number;
  height: number;
  fontFamily: string;
  fontSize: number;
  /** Espessura das linhas dos eixos. */
  axisWidth: number;
  /** Vírgula como separador decimal nos números dos eixos. */
  decimalComma: boolean;
  layers: Layer[];
}

/** Cores padrão das curvas, na ordem (boas para impressão). */
export const PALETTE = ['#000000', '#e41a1c', '#1f4fd1', '#1a8a1a', '#c71fc7', '#d98200', '#0aa5b5', '#7b3fb8', '#8b4513', '#808000'];
export const SYMBOLS: SymbolShape[] = ['square', 'circle', 'triangle', 'triangleDown', 'diamond', 'star', 'cross', 'plus'];

export const SYMBOL_LABEL: Record<SymbolShape, string> = {
  square: '■ Quadrado', circle: '● Círculo', triangle: '▲ Triângulo', triangleDown: '▼ Triângulo invertido',
  diamond: '◆ Losango', cross: '✕ Xis', plus: '+ Mais', star: '★ Estrela',
};
export const KIND_LABEL: Record<SeriesKind, string> = { scatter: 'Dispersão', line: 'Linha', linesymbol: 'Linha + símbolo' };
export const LINE_LABEL: Record<LineStyle, string> = { solid: 'Contínua', dash: 'Tracejada', dot: 'Pontilhada', dashdot: 'Traço-ponto' };

export function newAxis(title = ''): Axis {
  return { title, min: null, max: null, scale: 'linear', step: null, minor: 1, ticks: 'in', grid: false };
}

export function newLayer(id: string): Layer {
  return { id, box: null, xAxis: newAxis(), yAxis: newAxis(), series: [], legend: { show: true, x: null, y: null } };
}

export function newGraph(layerId: string): Graph {
  return { width: 640, height: 480, fontFamily: 'Arial', fontSize: 18, axisWidth: 1.5, decimalComma: false, layers: [newLayer(layerId)] };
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
