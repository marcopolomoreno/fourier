/** Painter que gera SVG (exportação vetorial). */
import { fallbackFonts, measureText, type Font, type IndexedImage, type Painter, type Stroke } from './painter';
import { base64, encodePng } from './png';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v: number) => (Math.round(v * 100) / 100).toString();

export class SvgPainter implements Painter {
  private out: string[] = [];
  private clips = 0;
  private open: string[] = [];

  constructor(readonly width: number, readonly height: number) {}

  measure(text: string, font: Font): number { return measureText(text, font); }

  private strokeAttrs(s: Stroke | null): string {
    if (!s) return ' stroke="none"';
    let a = ` stroke="${s.color}" stroke-width="${num(s.width)}" stroke-linejoin="round"`;
    if (s.cap && s.cap !== 'butt') a += ` stroke-linecap="${s.cap}"`;
    if (s.dash?.length) a += ` stroke-dasharray="${s.dash.map(num).join(' ')}"`;
    return a;
  }

  private pathData(pts: ArrayLike<number>, close: boolean): string {
    let d = '';
    let pen = false;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${num(x)} ${num(y)}`;
      pen = true;
    }
    return close && d ? d + 'Z' : d;
  }

  polyline(pts: ArrayLike<number>, stroke: Stroke): void {
    const d = this.pathData(pts, false);
    if (d) this.out.push(`<path d="${d}" fill="none"${this.strokeAttrs(stroke)}/>`);
  }

  polygon(pts: ArrayLike<number>, fill: string | null, stroke: Stroke | null, opacity = 1): void {
    const d = this.pathData(pts, true);
    const fo = fill && opacity < 1 ? ` fill-opacity="${num(opacity)}"` : '';
    if (d) this.out.push(`<path d="${d}" fill="${fill ?? 'none'}"${fo}${this.strokeAttrs(stroke)}/>`);
  }

  circle(cx: number, cy: number, r: number, fill: string | null, stroke: Stroke | null): void {
    this.out.push(`<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="${fill ?? 'none'}"${this.strokeAttrs(stroke)}/>`);
  }

  rect(x: number, y: number, w: number, h: number, fill: string | null, stroke: Stroke | null): void {
    this.out.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="${fill ?? 'none'}"${this.strokeAttrs(stroke)}/>`);
  }

  image(x: number, y: number, w: number, h: number, img: IndexedImage): void {
    this.out.push(`<image x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" preserveAspectRatio="none" image-rendering="optimizeSpeed" style="image-rendering:pixelated" xlink:href="data:image/png;base64,${base64(encodePng(img))}"/>`);
  }

  text(s: string, x: number, y: number, font: Font, color: string): void {
    const style = `${font.italic ? ' font-style="italic"' : ''}${font.bold ? ' font-weight="bold"' : ''}`;
    this.out.push(`<text x="${num(x)}" y="${num(y)}" font-family="${esc(font.family)}, ${fallbackFonts(font.family)}" font-size="${num(font.size)}" fill="${color}"${style} xml:space="preserve">${esc(s)}</text>`);
  }

  push(tx: number, ty: number, rot = 0): void {
    const r = rot ? ` rotate(${num((rot * 180) / Math.PI)})` : '';
    this.out.push(`<g transform="translate(${num(tx)} ${num(ty)})${r}">`);
    this.open.push('</g>');
  }

  pop(): void { this.out.push(this.open.pop() ?? ''); }

  clip(x: number, y: number, w: number, h: number): void {
    const id = `clip${++this.clips}`;
    this.out.push(`<clipPath id="${id}"><rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"/></clipPath><g clip-path="url(#${id})">`);
    this.open.push('</g>');
  }

  unclip(): void { this.out.push(this.open.pop() ?? ''); }

  toString(): string {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${num(this.width * 0.75)}pt" height="${num(this.height * 0.75)}pt" viewBox="0 0 ${num(this.width)} ${num(this.height)}">\n${this.out.join('\n')}\n</svg>\n`;
  }
}
