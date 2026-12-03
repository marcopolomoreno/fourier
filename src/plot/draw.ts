/** Desenhos usados pela camada plana e pela 3D: texto rico e símbolos. Sem DOM. */
import type { SymbolShape } from './model';
import type { Font, Painter, Stroke } from './painter';
import { parseRich, SCRIPT_SCALE, SCRIPT_SHIFT } from './richtext';

export function richWidth(p: Painter, src: string, font: Font): number {
  let w = 0;
  for (const r of parseRich(src)) w += p.measure(r.text, r.script ? { ...font, size: font.size * SCRIPT_SCALE } : font);
  return w;
}

/**
 * Desenha texto rico. `align` no eixo do texto; `vAlign`: 'baseline', 'middle' (centro das
 * maiúsculas) ou 'top'. `rot` em radianos, em torno de (x, y).
 */
export function drawRich(p: Painter, src: string, x: number, y: number, font: Font, color: string,
  align: 'left' | 'center' | 'right' = 'left', vAlign: 'baseline' | 'middle' | 'top' = 'baseline', rot = 0): number {
  const runs = parseRich(src);
  const w = richWidth(p, src, font);
  let cx = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
  const base = vAlign === 'middle' ? font.size * 0.35 : vAlign === 'top' ? font.size * 0.75 : 0;
  p.push(x, y, rot);
  for (const r of runs) {
    const f = r.script ? { ...font, size: font.size * SCRIPT_SCALE } : font;
    const dy = r.script ? SCRIPT_SHIFT[r.script] * font.size : 0;
    p.text(r.text, cx, base + dy, f, color);
    cx += p.measure(r.text, f);
  }
  p.pop();
  return w;
}

export function drawSymbol(p: Painter, shape: SymbolShape, x: number, y: number, size: number, color: string, solid: boolean): void {
  const r = size / 2;
  const fill = solid ? color : '#fff';
  const stroke: Stroke = { color, width: Math.max(1, size / 8) };
  switch (shape) {
    case 'circle': p.circle(x, y, r, fill, stroke); break;
    case 'square': p.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, fill, stroke); break;
    case 'diamond': p.polygon([x, y - r * 1.15, x + r * 1.15, y, x, y + r * 1.15, x - r * 1.15, y], fill, stroke); break;
    case 'triangle': p.polygon([x, y - r * 1.15, x + r, y + r * 0.6, x - r, y + r * 0.6], fill, stroke); break;
    case 'triangleDown': p.polygon([x, y + r * 1.15, x + r, y - r * 0.6, x - r, y - r * 0.6], fill, stroke); break;
    case 'star': {
      const pts: number[] = [];
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const rr = k % 2 ? r * 0.5 : r * 1.2;
        pts.push(x + rr * Math.cos(a), y + rr * Math.sin(a));
      }
      p.polygon(pts, fill, stroke);
      break;
    }
    case 'cross': p.polyline([x - r, y - r, x + r, y + r, NaN, NaN, x - r, y + r, x + r, y - r], { ...stroke, width: Math.max(1.2, size / 6) }); break;
    case 'plus': p.polyline([x - r, y, x + r, y, NaN, NaN, x, y - r, x, y + r], { ...stroke, width: Math.max(1.2, size / 6) }); break;
  }
}
