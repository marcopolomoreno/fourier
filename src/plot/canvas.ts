/** Painter sobre um Canvas 2D (tela e PNG). */
import { cssFont, measureText, type Font, type IndexedImage, type Painter, type Stroke } from './painter';

export class CanvasPainter implements Painter {
  readonly resolution: number;

  constructor(private ctx: CanvasRenderingContext2D, readonly width: number, readonly height: number, scale = 1) {
    this.resolution = scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.lineJoin = 'round';
  }

  measure(text: string, font: Font): number { return measureText(text, font); }

  private stroke(s: Stroke) {
    const c = this.ctx;
    c.strokeStyle = s.color;
    c.lineWidth = s.width;
    c.lineCap = s.cap ?? 'butt';
    c.setLineDash(s.dash ?? []);
    c.stroke();
  }

  private trace(pts: ArrayLike<number>, close: boolean) {
    const c = this.ctx;
    c.beginPath();
    let pen = false;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) { pen = false; continue; }
      if (pen) c.lineTo(x, y); else { c.moveTo(x, y); pen = true; }
    }
    if (close) c.closePath();
  }

  polyline(pts: ArrayLike<number>, stroke: Stroke): void {
    this.trace(pts, false);
    this.stroke(stroke);
  }

  polygon(pts: ArrayLike<number>, fill: string | null, stroke: Stroke | null, opacity = 1): void {
    this.trace(pts, true);
    if (fill) {
      const c = this.ctx, a = c.globalAlpha;
      c.globalAlpha = a * opacity;
      c.fillStyle = fill;
      c.fill();
      c.globalAlpha = a;
    }
    if (stroke) this.stroke(stroke);
  }

  circle(cx: number, cy: number, r: number, fill: string | null, stroke: Stroke | null): void {
    const c = this.ctx;
    c.beginPath();
    c.arc(cx, cy, r, 0, 2 * Math.PI);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) this.stroke(stroke);
  }

  rect(x: number, y: number, w: number, h: number, fill: string | null, stroke: Stroke | null): void {
    const c = this.ctx;
    c.beginPath();
    c.rect(x, y, w, h);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) this.stroke(stroke);
  }

  image(x: number, y: number, w: number, h: number, img: IndexedImage): void {
    // putImageData ignora a transformação: a imagem vai para um canvas à parte e dele é esticada
    const off = document.createElement('canvas');
    off.width = img.width;
    off.height = img.height;
    const o = off.getContext('2d')!;
    const data = o.createImageData(img.width, img.height);
    for (let i = 0; i < img.pixels.length; i++) {
      const c = img.palette[img.pixels[i]];
      data.data.set([c[0], c[1], c[2], 255], 4 * i);
    }
    o.putImageData(data, 0, 0);
    const c = this.ctx, smoothing = c.imageSmoothingEnabled;
    c.imageSmoothingEnabled = false;
    c.drawImage(off, x, y, w, h);
    c.imageSmoothingEnabled = smoothing;
  }

  text(s: string, x: number, y: number, font: Font, color: string): void {
    const c = this.ctx;
    c.font = cssFont(font);
    c.fillStyle = color;
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    c.fillText(s, x, y);
  }

  push(tx: number, ty: number, rot = 0): void {
    this.ctx.save();
    this.ctx.translate(tx, ty);
    if (rot) this.ctx.rotate(rot);
  }

  pop(): void { this.ctx.restore(); }

  clip(x: number, y: number, w: number, h: number): void {
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(x, y, w, h);
    this.ctx.clip();
  }

  unclip(): void { this.ctx.restore(); }
}
