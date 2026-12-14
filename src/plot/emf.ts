/**
 * Painter que gera EMF (Enhanced Metafile), o formato vetorial que o Office do Windows cola e
 * guarda sem perder resolução. Uma "página" do tamanho do gráfico, a 96 px por polegada, como o PDF.
 *
 * As coordenadas lógicas são os px do gráfico vezes `S` (inteiros do EMF com folga de precisão),
 * levadas ao dispositivo por MM_ANISOTROPIC. As translações e rotações (`push`) são aplicadas aqui
 * mesmo, ponto a ponto, em vez de transformações do EMF, que nem todo leitor trata igual; o texto
 * girado sai letra a letra, com a fonte girada (escapamento). O texto vai em Unicode (UTF-16),
 * com as larguras de `measureText`, as mesmas da tela, e as fontes do Windows mais próximas.
 * O EMF não tem transparência: um preenchimento translúcido vira a cor misturada com o branco.
 */
import { _t } from '../core/i18n';
import { parseColor } from './pdf';
import { measureText, type Font, type IndexedImage, type Painter, type Stroke } from './painter';

/** Unidades lógicas por px do gráfico. */
const S = 20;
/** Dispositivo de referência: uma tela de 96 dpi. */
const DEVICE = { w: 1920, h: 1080 };
const MM = { w: 508, h: 286 };

const enum R {
  Header = 1, Polygon = 3, Polyline = 4, PolyPolyline = 7, PolyPolygon = 8,
  SetWindowExtEx = 9, SetWindowOrgEx = 10, SetViewportExtEx = 11, SetViewportOrgEx = 12, Eof = 14,
  SetMapMode = 17, SetBkMode = 18, SetPolyFillMode = 19, SetStretchBltMode = 21, SetTextAlign = 22, SetTextColor = 24,
  IntersectClipRect = 30, SaveDC = 33, RestoreDC = 34, SelectObject = 37, CreateBrushIndirect = 39,
  Ellipse = 42, StretchDIBits = 81, ExtCreateFontIndirectW = 82, ExtTextOutW = 84, ExtCreatePen = 95,
}

const NULL_BRUSH = 0x80000005;
const NULL_PEN = 0x80000008;

/** Cor CSS → COLORREF (0x00BBGGRR); `alpha` < 1 mistura com o branco. */
function colorRef(c: string, alpha = 1): number {
  const [r, g, b] = parseColor(c).map((v) => Math.round(255 * (alpha * v + (1 - alpha))));
  return (b << 16) | (g << 8) | r;
}

/** A fonte do Windows mais parecida com a família pedida (a que existir lá com esse nome fica). */
export function windowsFont(family: string): string {
  const first = family.split(',')[0].trim().replace(/^["']|["']$/g, '');
  const f = first.toLowerCase();
  if (/^(helvetica|helvetica neue|sans-serif|system-ui|-apple-system|arial)$/.test(f) || f === '') return 'Arial';
  if (/^(times|times new roman|serif|georgia)$/.test(f) || (/serif/.test(f) && !/sans/.test(f))) return f === 'georgia' ? 'Georgia' : 'Times New Roman';
  if (/^(courier|courier new|monospace|menlo|monaco)$/.test(f)) return 'Courier New';
  return first;
}

type Matrix = [number, number, number, number, number, number]; // a b c d e f: x' = a x + c y + e

/** Escreve os registros: inteiros de 32 bits em little-endian, cada registro com tamanho múltiplo de 4. */
class Writer {
  private chunks: Uint8Array[] = [];
  size = 0;
  count = 0;

  /** Um registro: tipo e os campos depois do tamanho (o tamanho é calculado). */
  record(type: number, body: Uint8Array): void {
    const pad = (4 - (body.length % 4)) % 4;
    const rec = new Uint8Array(8 + body.length + pad);
    const v = new DataView(rec.buffer);
    v.setUint32(0, type, true);
    v.setUint32(4, rec.length, true);
    rec.set(body, 8);
    this.chunks.push(rec);
    this.size += rec.length;
    this.count++;
  }

  bytes(): Uint8Array[] { return this.chunks; }
}

/** Monta o corpo de um registro com inteiros e bytes. */
class Body {
  private buf: number[] = [];
  private parts: (number[] | Uint8Array)[] = [];
  i32(...vs: number[]): this { for (const v of vs) { const x = Math.round(v) | 0; this.buf.push(x & 0xff, (x >> 8) & 0xff, (x >> 16) & 0xff, (x >>> 24) & 0xff); } return this; }
  u32(...vs: number[]): this { for (const v of vs) { const x = v >>> 0; this.buf.push(x & 0xff, (x >> 8) & 0xff, (x >> 16) & 0xff, (x >>> 24) & 0xff); } return this; }
  u16(...vs: number[]): this { for (const v of vs) this.buf.push(v & 0xff, (v >> 8) & 0xff); return this; }
  u8(...vs: number[]): this { this.buf.push(...vs.map((v) => v & 0xff)); return this; }
  f32(v: number): this { const b = new Uint8Array(new Float32Array([v]).buffer); this.buf.push(...b); return this; }
  bytes(b: Uint8Array): this { this.flush(); this.parts.push(b); return this; }
  get length(): number { return this.parts.reduce((n, p) => n + p.length, 0) + this.buf.length; }
  private flush(): void { if (this.buf.length) { this.parts.push(this.buf); this.buf = []; } }
  done(): Uint8Array {
    this.flush();
    const out = new Uint8Array(this.parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    return out;
  }
}

export class EmfPainter implements Painter {
  private w = new Writer();
  private stack: Matrix[] = [];
  private m: Matrix = [1, 0, 0, 1, 0, 0];
  /** Objetos já criados (canetas, pincéis, fontes), pela descrição; o índice 0 é reservado. */
  private handles = new Map<string, number>();
  private selected = { pen: '', brush: '', font: '' };
  private textColor = -1;
  /** Profundidade dos recortes abertos (SaveDC). */
  private clips = 0;

  constructor(readonly width: number, readonly height: number) {
    const b = () => new Body();
    this.w.record(R.SetMapMode, b().u32(8).done()); // MM_ANISOTROPIC
    this.w.record(R.SetWindowOrgEx, b().i32(0, 0).done());
    this.w.record(R.SetWindowExtEx, b().i32(width * S, height * S).done());
    this.w.record(R.SetViewportOrgEx, b().i32(0, 0).done());
    this.w.record(R.SetViewportExtEx, b().i32(width, height).done());
    this.w.record(R.SetBkMode, b().u32(1).done()); // TRANSPARENT
    this.w.record(R.SetPolyFillMode, b().u32(2).done()); // WINDING, como o "f" do PDF
    this.w.record(R.SetTextAlign, b().u32(24).done()); // TA_BASELINE | TA_LEFT
    this.w.record(R.SetStretchBltMode, b().u32(3).done()); // COLORONCOLOR: mapas de cor sem suavizar
  }

  measure(text: string, font: Font): number { return measureText(text, font); }

  // ---------------------------------------------------------------- coordenadas

  /** px do gráfico (no sistema atual) → unidades lógicas. */
  private pt(x: number, y: number): [number, number] {
    const [a, b, c, d, e, f] = this.m;
    return [Math.round((a * x + c * y + e) * S), Math.round((b * x + d * y + f) * S)];
  }

  /** Retângulo de limites em unidades do dispositivo (px). */
  private bounds(xs: number[], ys: number[]): number[] {
    if (!xs.length) return [0, 0, -1, -1];
    return [Math.floor(Math.min(...xs) / S), Math.floor(Math.min(...ys) / S), Math.ceil(Math.max(...xs) / S), Math.ceil(Math.max(...ys) / S)];
  }

  /** Pedaços contínuos (NaN separa) já em unidades lógicas. */
  private runs(pts: ArrayLike<number>): number[][] {
    const out: number[][] = [];
    let cur: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) { if (cur.length) out.push(cur); cur = []; continue; }
      cur.push(...this.pt(x, y));
    }
    if (cur.length) out.push(cur);
    return out;
  }

  // ---------------------------------------------------------------- objetos

  private object(key: string, create: (ih: number) => void): number {
    let ih = this.handles.get(key);
    if (ih === undefined) { ih = this.handles.size + 1; this.handles.set(key, ih); create(ih); }
    return ih;
  }

  private select(kind: 'pen' | 'brush' | 'font', key: string, ih: number): void {
    if (this.selected[kind] === key) return;
    this.w.record(R.SelectObject, new Body().u32(ih).done());
    this.selected[kind] = key;
  }

  private usePen(s: Stroke | null): void {
    if (!s) { this.select('pen', 'null', NULL_PEN); return; }
    const width = Math.max(1, Math.round(s.width * S));
    const dash = (s.dash ?? []).filter((v) => v > 0).map((v) => Math.max(1, Math.round(v * S)));
    const color = colorRef(s.color);
    const key = `pen ${width} ${color} ${s.cap ?? 'butt'} ${dash.join(',')}`;
    const ih = this.object(key, (ih) => {
      // PS_GEOMETRIC, ponta (redonda 0, quadrada 0x100, reta 0x200), junção redonda (0), tracejado do usuário (7)
      const cap = s.cap === 'round' ? 0 : s.cap === 'square' ? 0x100 : 0x200;
      const style = 0x10000 | cap | (dash.length ? 7 : 0);
      const body = new Body().u32(ih, 0, 0, 0, 0) // sem bitmap de pincel
        .u32(style).u32(width).u32(0 /* BS_SOLID */).u32(color).u32(0 /* hatch */).u32(dash.length).u32(...dash);
      this.w.record(R.ExtCreatePen, body.done());
    });
    this.select('pen', key, ih);
  }

  private useBrush(fill: string | null, alpha = 1): void {
    if (!fill || fill === 'none') { this.select('brush', 'null', NULL_BRUSH); return; }
    const color = colorRef(fill, alpha);
    const key = `brush ${color}`;
    const ih = this.object(key, (ih) => this.w.record(R.CreateBrushIndirect, new Body().u32(ih, 0 /* BS_SOLID */, color, 0).done()));
    this.select('brush', key, ih);
  }

  private useFont(font: Font, family: string, escapement: number): void {
    const height = -Math.max(1, Math.round(font.size * S));
    const key = `font ${family} ${height} ${font.bold ? 1 : 0} ${font.italic ? 1 : 0} ${escapement}`;
    const ih = this.object(key, (ih) => {
      const face = new Uint8Array(64);
      for (let i = 0; i < Math.min(31, family.length); i++) { const c = family.charCodeAt(i); face[2 * i] = c & 0xff; face[2 * i + 1] = c >> 8; }
      const body = new Body().u32(ih)
        .i32(height, 0, escapement, escapement, font.bold ? 700 : 400)
        .u8(font.italic ? 1 : 0, 0, 0, 1 /* DEFAULT_CHARSET */, 4 /* OUT_TT_PRECIS */, 0, 4 /* ANTIALIASED_QUALITY */, 0)
        .bytes(face);
      this.w.record(R.ExtCreateFontIndirectW, body.done());
    });
    this.select('font', key, ih);
  }

  // ---------------------------------------------------------------- desenho

  polyline(pts: ArrayLike<number>, stroke: Stroke): void {
    const runs = this.runs(pts).filter((r) => r.length >= 4);
    if (!runs.length) return;
    this.usePen(stroke);
    this.polyRecord(R.Polyline, R.PolyPolyline, runs);
  }

  polygon(pts: ArrayLike<number>, fill: string | null, stroke: Stroke | null, opacity = 1): void {
    const runs = this.runs(pts).filter((r) => r.length >= 4);
    if (!runs.length || (!fill && !stroke)) return;
    this.usePen(stroke);
    this.useBrush(fill, Math.min(1, Math.max(0, opacity)));
    this.polyRecord(R.Polygon, R.PolyPolygon, runs);
  }

  /** Um só pedaço: POLYLINE/POLYGON; vários: a versão POLYPOLY. */
  private polyRecord(single: number, multi: number, runs: number[][]): void {
    const all = runs.flat();
    const xs = all.filter((_, i) => i % 2 === 0), ys = all.filter((_, i) => i % 2 === 1);
    const b = new Body().i32(...this.bounds(xs, ys));
    if (runs.length === 1) b.u32(all.length / 2);
    else b.u32(runs.length, all.length / 2).u32(...runs.map((r) => r.length / 2));
    b.i32(...all);
    this.w.record(runs.length === 1 ? single : multi, b.done());
  }

  circle(cx: number, cy: number, r: number, fill: string | null, stroke: Stroke | null): void {
    if (!fill && !stroke) return;
    this.usePen(stroke);
    this.useBrush(fill);
    // girar não muda um círculo: basta levar o centro
    const [x, y] = this.pt(cx, cy);
    const rr = Math.round(r * S);
    this.w.record(R.Ellipse, new Body().i32(x - rr, y - rr, x + rr, y + rr).done());
  }

  rect(x: number, y: number, w: number, h: number, fill: string | null, stroke: Stroke | null): void {
    this.polygon([x, y, x + w, y, x + w, y + h, x, y + h], fill, stroke);
  }

  image(x: number, y: number, w: number, h: number, img: IndexedImage): void {
    // girar uma imagem não acontece nos gráficos: vale o retângulo que contém os cantos levados
    const corners = [this.pt(x, y), this.pt(x + w, y), this.pt(x, y + h), this.pt(x + w, y + h)];
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    const n = img.palette.length;
    const stride = (img.width + 3) & ~3;
    const bits = new Uint8Array(stride * img.height);
    // DIB de baixo para cima
    for (let row = 0; row < img.height; row++) bits.set(img.pixels.subarray(row * img.width, (row + 1) * img.width), (img.height - 1 - row) * stride);
    const bmi = new Body().u32(40).i32(img.width, img.height).u16(1, 8).u32(0, bits.length).i32(0, 0).u32(n, 0);
    for (const [r, g, b] of img.palette) bmi.u8(b, g, r, 0);
    const info = bmi.done();
    const head = 8 + 72; // tipo e tamanho + campos fixos
    const body = new Body()
      .i32(...this.bounds(xs, ys))
      .i32(x0, y0, 0, 0, img.width, img.height)
      .u32(head, info.length, head + info.length, bits.length)
      .u32(0 /* DIB_RGB_COLORS */, 0x00cc0020 /* SRCCOPY */)
      .i32(x1 - x0, y1 - y0)
      .bytes(info).bytes(bits);
    this.w.record(R.StretchDIBits, body.done());
  }

  text(s: string, x: number, y: number, font: Font, color: string): void {
    if (!s) return;
    const c = colorRef(color);
    if (c !== this.textColor) { this.w.record(R.SetTextColor, new Body().u32(c).done()); this.textColor = c; }
    const [a, b] = this.m;
    // ângulo do eixo x atual, na tela (y para baixo): o escapamento do GDI é anti-horário
    const angle = Math.atan2(b, a);
    const escapement = Math.round((-angle * 180) / Math.PI * 10);
    this.useFont(font, windowsFont(font.family), escapement);
    if (escapement === 0) { this.textRecord(s, x, y, font); return; }
    // girado: uma letra por vez, cada uma no seu lugar ao longo da linha de base
    let pos = 0;
    for (const ch of s) {
      const start = this.measure(s.slice(0, pos), font);
      this.textRecord(ch, x + start, y, font);
      pos += ch.length;
    }
  }

  /** EMR_EXTTEXTOUTW com as larguras de cada caractere (as mesmas da tela). */
  private textRecord(s: string, x: number, y: number, font: Font): void {
    const [rx, ry] = this.pt(x, y);
    const units = Array.from(s, (ch) => ch); // pontos de código
    const dx: number[] = [];
    let prev = 0, acc = '';
    for (const ch of units) {
      acc += ch;
      const end = Math.round(this.measure(acc, font) * S);
      dx.push(end - prev);
      if (ch.length === 2) dx.push(0); // par substituto: a 2ª metade não avança
      prev = end;
    }
    const n = s.length; // unidades UTF-16
    const str = new Uint8Array(((2 * n + 3) & ~3));
    for (let i = 0; i < n; i++) { const c = s.charCodeAt(i); str[2 * i] = c & 0xff; str[2 * i + 1] = c >> 8; }
    const offString = 8 + 68;
    const offDx = offString + str.length;
    const scale = (2540 / 96) / S; // 0,01 mm por unidade lógica
    const w = Math.round(this.measure(s, font) * S);
    const body = new Body()
      .i32(...this.bounds([rx, rx + w], [ry - font.size * S, ry]))
      .u32(1 /* GM_COMPATIBLE */).f32(scale).f32(scale)
      .i32(rx, ry).u32(n, offString, 0).i32(0, 0, -1, -1).u32(offDx)
      .bytes(str).i32(...dx);
    this.w.record(R.ExtTextOutW, body.done());
  }

  push(tx: number, ty: number, rot = 0): void {
    this.stack.push(this.m);
    const [a, b, c, d, e, f] = this.m;
    // translada e depois gira, como no Canvas
    const e2 = a * tx + c * ty + e, f2 = b * tx + d * ty + f;
    const cs = Math.cos(rot), sn = Math.sin(rot);
    this.m = [a * cs + c * sn, b * cs + d * sn, -a * sn + c * cs, -b * sn + d * cs, e2, f2];
  }

  pop(): void { this.m = this.stack.pop() ?? [1, 0, 0, 1, 0, 0]; }

  clip(x: number, y: number, w: number, h: number): void {
    const corners = [this.pt(x, y), this.pt(x + w, y), this.pt(x, y + h), this.pt(x + w, y + h)];
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    this.w.record(R.SaveDC, new Uint8Array(0));
    this.w.record(R.IntersectClipRect, new Body().i32(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)).done());
    this.clips++;
  }

  unclip(): void {
    if (!this.clips) return;
    this.clips--;
    this.w.record(R.RestoreDC, new Body().i32(-1).done());
    // o RestoreDC devolve os objetos e a cor de antes: escolher de novo no próximo uso
    this.selected = { pen: '', brush: '', font: '' };
    this.textColor = -1;
  }

  /** O arquivo .emf. */
  toBytes(): Uint8Array {
    while (this.clips) this.unclip();
    const W = this.width, H = this.height;
    const desc = `Fourier\0${_t('Gráfico')}\0\0`;
    const descBytes = new Uint8Array(((desc.length * 2) + 3) & ~3);
    for (let i = 0; i < desc.length; i++) { const c = desc.charCodeAt(i); descBytes[2 * i] = c & 0xff; descBytes[2 * i + 1] = c >> 8; }
    const headerSize = 108 + descBytes.length;
    const eofSize = 20;
    const total = headerSize + this.w.size + eofSize;
    const records = this.w.count + 2;
    const header = new Body()
      .u32(R.Header, headerSize)
      .i32(0, 0, Math.ceil(W) - 1, Math.ceil(H) - 1) // limites, px
      .i32(0, 0, Math.round((W * 2540) / 96), Math.round((H * 2540) / 96)) // moldura, 0,01 mm
      .u32(0x464d4520, 0x10000, total, records)
      .u16(this.handles.size + 1, 0)
      .u32(desc.length, 108, 0)
      .i32(DEVICE.w, DEVICE.h, MM.w, MM.h)
      .u32(0, 0, 0)
      .u32(MM.w * 1000, MM.h * 1000)
      .bytes(descBytes)
      .done();
    const eof = new Body().u32(R.Eof, eofSize, 0, 16, eofSize).done();
    const out = new Uint8Array(total);
    let p = 0;
    for (const c of [header, ...this.w.bytes(), eof]) { out.set(c, p); p += c.length; }
    return out;
  }
}
