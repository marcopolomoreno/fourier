/**
 * Tela do gráfico: desenha num canvas (ajustado à área disponível) e trata o mouse: zoom por
 * retângulo, arrastar a legenda, duplo clique para editar eixos, curvas e legenda.
 */
import { CanvasPainter } from '../plot/canvas';
import type { Graph } from '../plot/model';
import { renderGraph, type LayerGeom, type Rect, type Resolver } from '../plot/render';

export type GraphHit =
  | { kind: 'series'; layer: number; seriesId: string }
  | { kind: 'axis'; layer: number; axis: 'x' | 'y' }
  | { kind: 'legend'; layer: number }
  | { kind: 'plot'; layer: number }
  | { kind: 'none' };

export interface GraphViewHost {
  zoom(layer: number, x: [number, number], y: [number, number]): void;
  moveLegend(layer: number, fx: number, fy: number): void;
  edit(hit: GraphHit): void;
  menu(x: number, y: number, hit: GraphHit): void;
  status(msg: string): void;
}

const inside = (r: Rect, x: number, y: number, m = 0) => x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m;

export class GraphView {
  private page: HTMLElement;
  private canvas: HTMLCanvasElement;
  private band: HTMLElement;
  private graph: Graph | null = null;
  private resolve: Resolver | null = null;
  private geoms: LayerGeom[] = [];
  private scale = 1;
  private drag: null | { kind: 'zoom' | 'legend'; layer: number; x0: number; y0: number; ox?: number; oy?: number } = null;

  constructor(private root: HTMLElement, private host: GraphViewHost) {
    root.classList.add('graph-view');
    this.page = document.createElement('div');
    this.page.className = 'graph-page';
    this.canvas = document.createElement('canvas');
    this.band = document.createElement('div');
    this.band.className = 'zoom-band';
    this.band.hidden = true;
    this.page.append(this.canvas, this.band);
    root.append(this.page);
    new ResizeObserver(() => this.draw()).observe(root);
    this.canvas.addEventListener('mousedown', (e) => this.onDown(e));
    window.addEventListener('mousemove', (e) => this.onMove(e));
    window.addEventListener('mouseup', (e) => this.onUp(e));
    this.canvas.addEventListener('dblclick', (e) => { const [x, y] = this.local(e); this.host.edit(this.hitTest(x, y)); });
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const [x, y] = this.local(e);
      this.host.menu(e.clientX, e.clientY, this.hitTest(x, y));
    });
    this.canvas.addEventListener('mouseleave', () => this.host.status(''));
  }

  show(graph: Graph, resolve: Resolver): void {
    this.graph = graph;
    this.resolve = resolve;
    this.draw();
  }

  draw(): void {
    const g = this.graph;
    if (!g || !this.resolve || !this.root.isConnected || this.root.offsetParent === null) return;
    const availW = this.root.clientWidth - 40, availH = this.root.clientHeight - 40;
    this.scale = Math.max(0.2, Math.min(1.6, availW / g.width, availH / g.height));
    const cssW = g.width * this.scale, cssH = g.height * this.scale;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    const ctx = this.canvas.getContext('2d')!;
    const p = new CanvasPainter(ctx, g.width, g.height, dpr * this.scale);
    this.geoms = renderGraph(g, p, this.resolve);
  }

  /** Coordenadas do mouse no sistema do gráfico (px da página). */
  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / this.scale, (e.clientY - r.top) / this.scale];
  }

  hitTest(x: number, y: number): GraphHit {
    for (let li = this.geoms.length - 1; li >= 0; li--) {
      const g = this.geoms[li];
      if (g.legendRect && inside(g.legendRect, x, y)) return { kind: 'legend', layer: li };
      if (inside(g.box, x, y)) {
        let best: string | null = null, bestD = 7;
        for (const [id, pts] of g.seriesPx) {
          const d = distance(pts, x, y);
          if (d < bestD) { bestD = d; best = id; }
        }
        if (best) return { kind: 'series', layer: li, seriesId: best };
      }
      if (inside(g.xAxisRect, x, y) && y > g.box.y + g.box.h - 3) return { kind: 'axis', layer: li, axis: 'x' };
      if (inside(g.yAxisRect, x, y) && x < g.box.x + 3) return { kind: 'axis', layer: li, axis: 'y' };
      if (inside(g.box, x, y)) return { kind: 'plot', layer: li };
    }
    return { kind: 'none' };
  }

  private onDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    const [x, y] = this.local(e);
    const hit = this.hitTest(x, y);
    if (hit.kind === 'legend') {
      const r = this.geoms[hit.layer].legendRect!;
      this.drag = { kind: 'legend', layer: hit.layer, x0: x, y0: y, ox: r.x, oy: r.y };
      e.preventDefault();
    } else if (hit.kind === 'plot' || hit.kind === 'series') {
      this.drag = { kind: 'zoom', layer: hit.layer, x0: x, y0: y };
      e.preventDefault();
    }
  }

  private onMove(e: MouseEvent): void {
    if (!this.graph) return;
    const [x, y] = this.local(e);
    if (this.drag?.kind === 'zoom') {
      const b = this.geoms[this.drag.layer].box;
      const cx = Math.max(b.x, Math.min(b.x + b.w, x)), cy = Math.max(b.y, Math.min(b.y + b.h, y));
      const x0 = Math.min(this.drag.x0, cx), y0 = Math.min(this.drag.y0, cy);
      Object.assign(this.band.style, {
        left: `${x0 * this.scale}px`, top: `${y0 * this.scale}px`,
        width: `${Math.abs(cx - this.drag.x0) * this.scale}px`, height: `${Math.abs(cy - this.drag.y0) * this.scale}px`,
      });
      this.band.hidden = false;
    } else if (this.drag?.kind === 'legend') {
      this.canvas.style.cursor = 'move';
      const lr = this.geoms[this.drag.layer].legendRect;
      if (lr) {
        Object.assign(this.band.style, {
          left: `${(this.drag.ox! + x - this.drag.x0) * this.scale}px`, top: `${(this.drag.oy! + y - this.drag.y0) * this.scale}px`,
          width: `${lr.w * this.scale}px`, height: `${lr.h * this.scale}px`,
        });
        this.band.hidden = false;
      }
    } else if (e.target === this.canvas) {
      const g = this.geoms.find((gg) => inside(gg.box, x, y));
      if (g) {
        const [dx, dy] = g.fromPx(x, y);
        this.host.status(`x = ${fmt(dx)}   y = ${fmt(dy)}`);
      } else this.host.status('');
      const hit = this.hitTest(x, y);
      this.canvas.style.cursor = hit.kind === 'legend' ? 'move' : hit.kind === 'axis' || hit.kind === 'series' ? 'pointer' : hit.kind === 'plot' ? 'crosshair' : 'default';
    }
  }

  private onUp(e: MouseEvent): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.band.hidden = true;
    this.canvas.style.cursor = '';
    const [x, y] = this.local(e);
    const geo = this.geoms[d.layer];
    if (!geo) return;
    if (d.kind === 'zoom') {
      if (Math.abs(x - d.x0) < 6 || Math.abs(y - d.y0) < 6) return;
      const b = geo.box;
      const cx = Math.max(b.x, Math.min(b.x + b.w, x)), cy = Math.max(b.y, Math.min(b.y + b.h, y));
      const [ax, ay] = geo.fromPx(d.x0, d.y0), [bx, by] = geo.fromPx(cx, cy);
      this.host.zoom(d.layer, [Math.min(ax, bx), Math.max(ax, bx)], [Math.min(ay, by), Math.max(ay, by)]);
    } else if (Math.abs(x - d.x0) > 2 || Math.abs(y - d.y0) > 2) {
      const b = geo.box;
      this.host.moveLegend(d.layer, (d.ox! + x - d.x0 - b.x) / b.w, (d.oy! + y - d.y0 - b.y) / b.h);
    }
  }
}

function distance(pts: Float64Array, x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const ax = pts[i], ay = pts[i + 1];
    if (!Number.isFinite(ax)) continue;
    best = Math.min(best, Math.hypot(ax - x, ay - y));
    if (i + 3 < pts.length) {
      const bx = pts[i + 2], by = pts[i + 3];
      if (!Number.isFinite(bx)) continue;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      if (L > 0) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
        best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
      }
    }
  }
  return best;
}

const fmt = (v: number) => (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(4) : Number(v.toPrecision(6)).toString());
