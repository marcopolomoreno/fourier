/**
 * Painter que gera PDF vetorial (uma página do tamanho do gráfico; 1 px = 0,75 pt). Usa as fontes
 * padrão do PDF, sem embutir nada: Helvetica (Arial e afins), Times e Courier em WinAnsi, e a
 * Symbol para letras gregas, o sinal de menos e alguns símbolos matemáticos. As larguras vêm de
 * `measureText` (as mesmas da tela), então o posicionamento é o mesmo do Canvas e do SVG.
 */
import { measureText, type Font, type IndexedImage, type Painter, type Stroke } from './painter';

const num = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

/** Cor CSS simples (#rgb, #rrggbb, rgb(), alguns nomes) em componentes 0–1. */
export function parseColor(c: string): [number, number, number] {
  const s = c.trim().toLowerCase();
  const names: Record<string, string> = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080' };
  const hex = names[s] ?? s;
  let m = /^#([0-9a-f]{3})$/.exec(hex);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1][i] + m![1][i], 16) / 255) as [number, number, number];
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(hex);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16) / 255) as [number, number, number];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(s);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  return [0, 0, 0];
}

// ---------------------------------------------------------------- codificação do texto

/** Caracteres de 0x80–0x9F da WinAnsiEncoding (o resto coincide com o Latin-1). */
const WIN_ANSI_EXTRA: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89,
  'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95,
  '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};

/** Unicode → código na fonte Symbol. */
const SYMBOL: Record<string, number> = (() => {
  const t: Record<string, number> = {};
  const up = 'ΑΒΧΔΕΦΓΗΙ ΚΛΜΝΟΠΘΡΣΤΥ ΩΞΨΖ';
  const lo = 'αβχδεφγηι κλμνοπθρστυ ωξψζ';
  for (let i = 0; i < up.length; i++) {
    if (up[i] !== ' ') t[up[i]] = 0x41 + i;
    if (lo[i] !== ' ') t[lo[i]] = 0x61 + i;
  }
  Object.assign(t, {
    'ϑ': 0x4a, 'ς': 0x56, 'ϕ': 0x6a, 'ϖ': 0x76, 'ϵ': 0x65,
    '−': 0x2d, '′': 0xa2, '≤': 0xa3, '∞': 0xa5, '←': 0xac, '↑': 0xad, '→': 0xae, '↓': 0xaf, '″': 0xb2,
    '≥': 0xb3, '∝': 0xb5, '∂': 0xb6, '≠': 0xb9, '≡': 0xba, '≈': 0xbb, '∇': 0xd1, '√': 0xd6, '∑': 0xe5,
    '∫': 0xf2, '⟨': 0xe1, '⟩': 0xf1, '∈': 0xce, '∀': 0x22, '∃': 0x24,
  });
  return t;
})();

function winAnsi(ch: string): number | null {
  const c = ch.codePointAt(0)!;
  if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) return c;
  return WIN_ANSI_EXTRA[ch] ?? null;
}

/** Divide um texto em trechos da fonte principal (WinAnsi) e da Symbol. */
export function encodeRuns(s: string): { symbol: boolean; text: string; codes: number[] }[] {
  const runs: { symbol: boolean; text: string; codes: number[] }[] = [];
  for (const ch of s) {
    let code = winAnsi(ch);
    let symbol = false;
    if (code === null) {
      const sc = SYMBOL[ch];
      if (sc !== undefined) { code = sc; symbol = true; } else code = 0x3f; // '?'
    }
    const last = runs[runs.length - 1];
    if (last && last.symbol === symbol) { last.text += ch; last.codes.push(code); }
    else runs.push({ symbol, text: ch, codes: [code] });
  }
  return runs;
}

function pdfString(codes: number[]): string {
  let out = '(';
  for (const c of codes) {
    if (c === 0x28 || c === 0x29 || c === 0x5c) out += '\\' + String.fromCharCode(c);
    else if (c < 0x20 || c > 0x7e) out += '\\' + c.toString(8).padStart(3, '0');
    else out += String.fromCharCode(c);
  }
  return out + ')';
}

/** Nome da fonte padrão do PDF mais próxima da família pedida. */
export function baseFont(f: Font): string {
  const fam = f.family.toLowerCase();
  const b = !!f.bold, i = !!f.italic;
  if (/times|georgia|palatino|serif|garamond|cambria|book/.test(fam) && !/sans/.test(fam)) {
    return b && i ? 'Times-BoldItalic' : b ? 'Times-Bold' : i ? 'Times-Italic' : 'Times-Roman';
  }
  const base = /courier|mono|menlo|consolas/.test(fam) ? 'Courier' : 'Helvetica';
  return b && i ? `${base}-BoldOblique` : b ? `${base}-Bold` : i ? `${base}-Oblique` : base;
}

// ---------------------------------------------------------------- pintor

const K = 0.5522847498; // controle das Béziers de um quarto de círculo

export class PdfPainter implements Painter {
  private ops: string[] = [];
  /** Páginas já fechadas (`newPage`); a página em andamento é `ops`. */
  private done: string[][] = [];
  private fonts = new Map<string, string>(); // nome da fonte → /F1, /F2…
  private alphas = new Map<string, number>(); // opacidade (texto) → número do /GSn
  private images: IndexedImage[] = []; // /Im1, /Im2… na ordem

  constructor(readonly width: number, readonly height: number) {
    this.ops = this.pageStart();
  }

  /** Sistema em px com y para baixo, como o Canvas. */
  private pageStart(): string[] {
    return [`0.75 0 0 -0.75 0 ${num(this.height * 0.75)} cm`, '1 j'];
  }

  /** Fecha a página atual e começa outra, do mesmo tamanho (relatórios e tabelas de várias páginas). */
  newPage(): void {
    this.done.push(this.ops);
    this.ops = this.pageStart();
  }

  get pageCount(): number { return this.done.length + 1; }

  measure(text: string, font: Font): number { return measureText(text, font); }

  private strokeOps(s: Stroke): void {
    const [r, g, b] = parseColor(s.color);
    const cap = s.cap === 'round' ? 1 : s.cap === 'square' ? 2 : 0;
    this.ops.push(`${num(r)} ${num(g)} ${num(b)} RG ${num(s.width)} w ${cap} J [${(s.dash ?? []).map(num).join(' ')}] 0 d`);
  }

  private fillOps(c: string): void {
    const [r, g, b] = parseColor(c);
    this.ops.push(`${num(r)} ${num(g)} ${num(b)} rg`);
  }

  private path(pts: ArrayLike<number>, close: boolean): boolean {
    let pen = false, any = false;
    const parts: string[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        if (pen && close) parts.push('h');
        pen = false;
        continue;
      }
      parts.push(`${num(x)} ${num(y)} ${pen ? 'l' : 'm'}`);
      pen = any = true;
    }
    if (pen && close) parts.push('h');
    if (any) this.ops.push(parts.join('\n'));
    return any;
  }

  private paint(fill: string | null, stroke: Stroke | null): void {
    if (fill && fill !== 'none') this.fillOps(fill);
    if (stroke) this.strokeOps(stroke);
    const f = !!fill && fill !== 'none';
    this.ops.push(f && stroke ? 'B' : f ? 'f' : stroke ? 'S' : 'n');
  }

  polyline(pts: ArrayLike<number>, stroke: Stroke): void {
    // traço em pedaços: muitos pontos num só caminho deixam alguns leitores lentos
    const CH = 4000;
    for (let i = 0; i < pts.length; i += CH - 2) {
      const part = Array.prototype.slice.call(pts, i, Math.min(pts.length, i + CH)) as number[];
      if (this.path(part, false)) this.paint(null, stroke);
      if (i + CH >= pts.length) break;
    }
  }

  polygon(pts: ArrayLike<number>, fill: string | null, stroke: Stroke | null, opacity = 1): void {
    if (!(fill && opacity < 1)) { if (this.path(pts, true)) this.paint(fill, stroke); return; }
    // preenchimento translúcido: estado gráfico com /ca; o contorno (se houver) sai opaco depois
    const key = num(Math.min(1, Math.max(0, opacity)));
    if (!this.alphas.has(key)) this.alphas.set(key, this.alphas.size + 1);
    this.ops.push(`q /GS${this.alphas.get(key)} gs`);
    if (this.path(pts, true)) this.paint(fill, null);
    this.ops.push('Q');
    if (stroke && this.path(pts, true)) this.paint(null, stroke);
  }

  circle(cx: number, cy: number, r: number, fill: string | null, stroke: Stroke | null): void {
    const k = K * r;
    this.ops.push([
      `${num(cx + r)} ${num(cy)} m`,
      `${num(cx + r)} ${num(cy + k)} ${num(cx + k)} ${num(cy + r)} ${num(cx)} ${num(cy + r)} c`,
      `${num(cx - k)} ${num(cy + r)} ${num(cx - r)} ${num(cy + k)} ${num(cx - r)} ${num(cy)} c`,
      `${num(cx - r)} ${num(cy - k)} ${num(cx - k)} ${num(cy - r)} ${num(cx)} ${num(cy - r)} c`,
      `${num(cx + k)} ${num(cy - r)} ${num(cx + r)} ${num(cy - k)} ${num(cx + r)} ${num(cy)} c h`,
    ].join('\n'));
    this.paint(fill, stroke);
  }

  rect(x: number, y: number, w: number, h: number, fill: string | null, stroke: Stroke | null): void {
    this.ops.push(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re`);
    this.paint(fill, stroke);
  }

  image(x: number, y: number, w: number, h: number, img: IndexedImage): void {
    this.images.push(img);
    // a imagem do PDF ocupa o quadrado unitário com a 1ª linha em cima; aqui o y cresce para baixo
    this.ops.push(`q ${num(w)} 0 0 ${num(-h)} ${num(x)} ${num(y + h)} cm /Im${this.images.length} Do Q`);
  }

  private fontRef(name: string): string {
    let ref = this.fonts.get(name);
    if (!ref) { ref = `F${this.fonts.size + 1}`; this.fonts.set(name, ref); }
    return ref;
  }

  text(s: string, x: number, y: number, font: Font, color: string): void {
    const [r, g, b] = parseColor(color);
    let cx = x;
    for (const run of encodeRuns(s)) {
      const ref = this.fontRef(run.symbol ? 'Symbol' : baseFont(font));
      this.ops.push(`BT /${ref} ${num(font.size)} Tf 1 0 0 -1 ${num(cx)} ${num(y)} Tm ${num(r)} ${num(g)} ${num(b)} rg ${pdfString(run.codes)} Tj ET`);
      cx += this.measure(run.text, font);
    }
  }

  push(tx: number, ty: number, rot = 0): void {
    this.ops.push(`q 1 0 0 1 ${num(tx)} ${num(ty)} cm`);
    if (rot) {
      const c = Math.cos(rot), s = Math.sin(rot);
      this.ops.push(`${num(c)} ${num(s)} ${num(-s)} ${num(c)} 0 0 cm`);
    }
  }

  pop(): void { this.ops.push('Q'); }

  clip(x: number, y: number, w: number, h: number): void {
    this.ops.push(`q ${num(x)} ${num(y)} ${num(w)} ${num(h)} re W n`);
  }

  unclip(): void { this.ops.push('Q'); }

  /** O conteúdo da página (para testes). */
  content(): string { return this.ops.join('\n'); }

  /** O arquivo PDF. Comprime a página (FlateDecode) quando o ambiente tem `CompressionStream`. */
  async toBytes(compress = typeof CompressionStream !== 'undefined'): Promise<Uint8Array> {
    const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
    const deflate = async (data: Uint8Array): Promise<Uint8Array> => {
      if (!compress) return data;
      const cs = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
      return new Uint8Array(await new Response(cs).arrayBuffer());
    };
    const pageOps = [...this.done, this.ops];
    const streams = await Promise.all(pageOps.map((o) => deflate(latin1(o.join('\n')))));
    const filter = compress ? ' /Filter /FlateDecode' : '';
    const hex = (v: number) => v.toString(16).padStart(2, '0');
    const images = await Promise.all(this.images.map(async (img) => {
      const data = await deflate(img.pixels);
      const table = img.palette.map((c) => c.map(hex).join('')).join('');
      return [latin1(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace [/Indexed /DeviceRGB ${img.palette.length - 1} <${table}>] /BitsPerComponent 8 /Interpolate false /Length ${data.length}${filter} >>\nstream\n`), data, latin1('\nendstream')];
    }));
    const W = num(this.width * 0.75), H = num(this.height * 0.75);
    const fontEntries = [...this.fonts.entries()];
    const firstFont = 6;
    const alphaEntries = [...this.alphas.entries()];
    const firstAlpha = firstFont + fontEntries.length;
    const firstImage = firstAlpha + alphaEntries.length;
    // páginas além da primeira vêm depois de tudo (página, conteúdo), para a numeração de uma página não mudar
    const firstExtra = firstImage + images.length;
    const pageRef = (k: number) => (k === 0 ? 3 : firstExtra + 2 * (k - 1));
    const contentRef = (k: number) => (k === 0 ? 4 : firstExtra + 2 * (k - 1) + 1);
    const resources = `/Resources << /Font << ${fontEntries.map(([, ref], i) => `/${ref} ${firstFont + i} 0 R`).join(' ')} >>${alphaEntries.length ? ` /ExtGState << ${alphaEntries.map(([, n], i) => `/GS${n} ${firstAlpha + i} 0 R`).join(' ')} >>` : ''}${images.length ? ` /XObject << ${images.map((_, i) => `/Im${i + 1} ${firstImage + i} 0 R`).join(' ')} >>` : ''} >>`;
    const pageObj = (k: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] ${resources} /Contents ${contentRef(k)} 0 R >>`;
    const streamObj = (k: number): Uint8Array[] => [latin1(`<< /Length ${streams[k].length}${filter} >>\nstream\n`), streams[k], latin1('\nendstream')];
    const objs: (string | Uint8Array[])[] = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      `<< /Type /Pages /Kids [${pageOps.map((_, k) => `${pageRef(k)} 0 R`).join(' ')}] /Count ${pageOps.length} >>`,
      pageObj(0),
      streamObj(0),
      '<< /Producer (Fourier) >>',
      ...fontEntries.map(([name]) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name}${name === 'Symbol' ? '' : ' /Encoding /WinAnsiEncoding'} >>`),
      ...alphaEntries.map(([a]) => `<< /Type /ExtGState /ca ${a} >>`),
      ...images,
      ...pageOps.slice(1).flatMap((_, i) => [pageObj(i + 1), streamObj(i + 1)]),
    ];
    const chunks: Uint8Array[] = [];
    let size = 0;
    const put = (b: Uint8Array) => { chunks.push(b); size += b.length; };
    put(latin1('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'));
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(size);
      put(latin1(`${i + 1} 0 obj\n`));
      if (typeof o === 'string') put(latin1(o));
      else o.forEach(put);
      put(latin1('\nendobj\n'));
    });
    const xref = size;
    let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) tail += `${String(off).padStart(10, '0')} 00000 n \n`;
    tail += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    put(latin1(tail));
    const out = new Uint8Array(size);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }
}
