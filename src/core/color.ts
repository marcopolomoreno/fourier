/**
 * Cores: conversões entre HEX, RGB, HSL, HSV e CMYK, leitura e escrita dos códigos e a grade de
 * cores do seletor. A cor guardada no projeto é sempre `#rrggbb`. Sem DOM.
 */
import type { RGB } from './colormap';

/** Matiz em graus (0–360); os outros de 0 a 1. */
export type Hsv = [number, number, number];
export type Hsl = [number, number, number];
export type Cmyk = [number, number, number, number];

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

export function rgbToHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
}

/** `#rgb` ou `#rrggbb` (o `#` é opcional); null se não for isso. */
export function hexToRgb(hex: string): RGB | null {
  const m = /^\s*#?([0-9a-f]{3}|[0-9a-f]{6})\s*$/i.exec(hex);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

function hue(r: number, g: number, b: number, max: number, d: number): number {
  if (d === 0) return 0;
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

export function rgbToHsv([R, G, B]: RGB): Hsv {
  const r = R / 255, g = G / 255, b = B / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  return [hue(r, g, b, max, d), max === 0 ? 0 : d / max, max];
}

export function hsvToRgb([h, s, v]: Hsv): RGB {
  const f = (n: number) => {
    const k = (n + (((h % 360) + 360) % 360) / 60) % 6;
    return Math.round(255 * (v - v * s * clamp(Math.min(k, 4 - k))));
  };
  return [f(5), f(3), f(1)];
}

export function rgbToHsl([R, G, B]: RGB): Hsl {
  const r = R / 255, g = G / 255, b = B / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  return [hue(r, g, b, max, d), d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)), l];
}

export function hslToRgb([h, s, l]: Hsl): RGB {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) + 0; // sem -0
  };
  return [f(0), f(8), f(4)];
}

/** Conversão simples, sem perfil de cor da impressora. */
export function rgbToCmyk([R, G, B]: RGB): Cmyk {
  const k = 1 - Math.max(R, G, B) / 255;
  if (k >= 1) return [0, 0, 0, 1];
  const f = (v: number) => (1 - v / 255 - k) / (1 - k);
  return [f(R), f(G), f(B), k];
}

export function cmykToRgb([c, m, y, k]: Cmyk): RGB {
  const f = (v: number) => Math.round(255 * (1 - v) * (1 - k));
  return [f(c), f(m), f(y)];
}

// ------------------------------------------------------------ códigos escritos

export type CodeKind = 'hex' | 'rgb' | 'unit' | 'hsl' | 'hsv' | 'cmyk';
export const CODE_LABEL: Record<CodeKind, string> = { hex: 'HEX', rgb: 'RGB', unit: 'RGB 0–1', hsl: 'HSL', hsv: 'HSV', cmyk: 'CMYK' };

const pct = (v: number) => `${Math.round(v * 100)}%`;
const deg = (v: number) => `${Math.round(v) % 360}°`;

/** O código como aparece no campo. */
export function codeText(kind: CodeKind, rgb: RGB): string {
  switch (kind) {
    case 'hex': return rgbToHex(rgb).toUpperCase();
    case 'rgb': return rgb.join(', ');
    case 'unit': return rgb.map((v) => (v / 255).toFixed(3)).join(', ');
    case 'hsl': { const [h, s, l] = rgbToHsl(rgb); return `${deg(h)}, ${pct(s)}, ${pct(l)}`; }
    case 'hsv': { const [h, s, v] = rgbToHsv(rgb); return `${deg(h)}, ${pct(s)}, ${pct(v)}`; }
    case 'cmyk': return rgbToCmyk(rgb).map(pct).join(', ');
  }
}

/** O código para colar em outro lugar: `rgb(…)`, `hsl(…)`; o HEX e o RGB 0–1 vão como estão. */
export function codeCopy(kind: CodeKind, rgb: RGB): string {
  const t = codeText(kind, rgb);
  return kind === 'hex' || kind === 'unit' ? t : `${kind}(${t.replace(/°/g, '')})`;
}

/** Os `n` números de um código, com ou sem `nome(…)`, `%` e `°`; null se não houver exatamente `n`. */
function numbers(text: string, n: number): number[] | null {
  let t = text.trim().replace(/^[a-z]+\s*\(/i, '').replace(/\)$/, '').replace(/[%°]/g, ' ');
  // com ponto e vírgula separando, a vírgula é decimal
  if (t.includes(';')) t = t.replace(/,/g, '.').replace(/;/g, ' ');
  const parts = t.split(/[\s,]+/).filter(Boolean);
  if (parts.length !== n) return null;
  const v = parts.map(Number);
  return v.every(Number.isFinite) ? v : null;
}

const within = (v: number[], max: number[]) => v.every((x, i) => x >= 0 && x <= max[i]);

/** Lê o que foi escrito num campo do tipo `kind`; null se não é uma cor válida. */
export function parseCode(kind: CodeKind, text: string): RGB | null {
  if (kind === 'hex') return hexToRgb(text);
  const v = numbers(text, kind === 'cmyk' ? 4 : 3);
  if (!v) return null;
  switch (kind) {
    case 'rgb': return within(v, [255, 255, 255]) ? (v.map(Math.round) as RGB) : null;
    case 'unit': return within(v, [1, 1, 1]) ? (v.map((x) => Math.round(x * 255)) as RGB) : null;
    case 'hsl': return within(v, [360, 100, 100]) ? hslToRgb([v[0], v[1] / 100, v[2] / 100]) : null;
    case 'hsv': return within(v, [360, 100, 100]) ? hsvToRgb([v[0], v[1] / 100, v[2] / 100]) : null;
    case 'cmyk': return within(v, [100, 100, 100, 100]) ? cmykToRgb(v.map((x) => x / 100) as Cmyk) : null;
  }
}

// ------------------------------------------------------------ grade do seletor

/** Cores vivas da primeira fileira. */
export const BRIGHT_COLORS = ['#ea3f25', '#f19937', '#ffff54', '#75f94c', '#73fbfd', '#1431f5', '#ea48f8', '#7f2b8c', '#a07b4b', '#ffffff', '#919191', '#000000'];

const GRAYS = ['#ffffff', '#ebebeb', '#d6d6d6', '#c2c2c2', '#adadad', '#999999', '#858585', '#707070', '#5c5c5c', '#444444', '#232323', '#000000'];

/** Cinzas e, abaixo, doze matizes (um por coluna) do mais escuro ao mais claro. */
export const COLOR_GRID: string[][] = [GRAYS, ...[
  '00374a 011d57 11053b 2e063d 3c071b 5c0701 5a1c00 583300 563d00 666100 4f5504 263e0f',
  '004d65 012f7b 1a0a52 450d59 551029 831100 7b2900 7a4a00 785800 8d8602 6f760a 38571a',
  '016e8f 0042a9 2c0977 61187c 791a3d b51a00 ad3e00 a96800 a67b01 c4bc00 9ba50e 4e7a27',
  '008cb4 0056d6 371a94 7a219e 99244f e22400 da5100 d38301 d19d01 f5ec00 c3d117 669d34',
  '00a1d8 0061fd 4d22b2 982abc b92d5d ff4015 ff6a00 ffab01 fcc700 fefb41 d9ec37 76bb40',
  '01c7fc 3a87fd 5e30eb be38f3 e63b7a fe6250 fe8648 feb43f fecb3e fff76b e4ef65 96d35f',
  '52d6fc 74a7ff 864ffd d357fe ee719e ff8c82 ffa57d ffc777 ffd977 fff994 eaf28f b1dd8b',
  '93e3fc a7c6ff b18cfe e292fe f4a4c0 ffb5af ffc5ab ffd9a8 fde4a8 fffbb9 f1f7b7 cde8b5',
  'cbf0ff d2e2fe d8c9fe efcafe f9d3e0 ffdad8 ffe2d6 ffecd4 fff2d5 fefcdd f7fadb dfeed4',
].map((row) => row.split(' ').map((c) => `#${c}`))];
