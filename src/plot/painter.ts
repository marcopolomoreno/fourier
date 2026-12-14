/**
 * Superfície de desenho abstrata. O mesmo código de `render.ts` desenha na tela (Canvas 2D),
 * em PNG (Canvas em escala maior) e em SVG, então a figura exportada é idêntica à da tela.
 */

export interface Font { family: string; size: number; bold?: boolean; italic?: boolean }
export interface Stroke { color: string; width: number; dash?: number[]; cap?: 'butt' | 'round' | 'square' }

/** Imagem de cores indexadas: um índice da paleta (até 256 cores) por pixel, linha a linha de cima para baixo. */
export interface IndexedImage {
  width: number;
  height: number;
  pixels: Uint8Array;
  palette: [number, number, number][];
}

export interface Painter {
  readonly width: number;
  readonly height: number;
  /** Pixels de imagem por px do gráfico que valem a pena (a escala da tela ou do PNG). */
  readonly resolution?: number;
  measure(text: string, font: Font): number;
  /** Linha poligonal; `pts` = [x0, y0, x1, y1, …]; NaN quebra a linha. */
  polyline(pts: ArrayLike<number>, stroke: Stroke): void;
  /** `opacity` (0–1, padrão 1) vale só para o preenchimento. */
  polygon(pts: ArrayLike<number>, fill: string | null, stroke: Stroke | null, opacity?: number): void;
  circle(cx: number, cy: number, r: number, fill: string | null, stroke: Stroke | null): void;
  rect(x: number, y: number, w: number, h: number, fill: string | null, stroke: Stroke | null): void;
  /** Imagem esticada no retângulo, sem suavizar os pixels (mapas de cor). */
  image(x: number, y: number, w: number, h: number, img: IndexedImage): void;
  /** Texto com a linha de base em y, alinhado à esquerda em x. */
  text(s: string, x: number, y: number, font: Font, color: string): void;
  /** Translada e gira (radianos) o sistema de coordenadas até `pop`. */
  push(tx: number, ty: number, rot?: number): void;
  pop(): void;
  clip(x: number, y: number, w: number, h: number): void;
  unclip(): void;
}

/** Se a fonte pedida não existe (no Linux, a Georgia), a substituta é do mesmo tipo. */
export function fallbackFonts(family: string): string {
  if (/courier|mono/i.test(family)) return 'Courier, monospace';
  if (/georgia|times|palatino|cambria|garamond/i.test(family)) return "'Times New Roman', Times, serif";
  return 'Helvetica, Arial, sans-serif';
}

export function cssFont(f: Font): string {
  const fam = /[\s,]/.test(f.family) && !/["']/.test(f.family) && !f.family.includes(',') ? `"${f.family}"` : f.family;
  return `${f.italic ? 'italic ' : ''}${f.bold ? 'bold ' : ''}${f.size}px ${fam}, ${fallbackFonts(f.family)}`;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Largura de um texto; fora do navegador (testes), uma estimativa. */
export function measureText(text: string, font: Font): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  }
  if (!measureCtx) return text.length * font.size * 0.55;
  measureCtx.font = cssFont(font);
  return measureCtx.measureText(text).width;
}

export function dashFor(style: string, width: number): number[] | undefined {
  const w = Math.max(1, width);
  switch (style) {
    case 'dash': return [6 * w, 4 * w];
    case 'dot': return [1.2 * w, 2.5 * w];
    case 'dashdot': return [6 * w, 3 * w, 1.2 * w, 3 * w];
    default: return undefined;
  }
}
