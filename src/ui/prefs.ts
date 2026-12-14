/**
 * Escolhas dos diálogos que o usuário quer manter de uma vez para outra (ex.: nunca remover a
 * componente DC na FFT). Ficam no armazenamento local da janela, por diálogo; só os campos que
 * cada diálogo declara são lembrados, e um valor guardado que não vale mais (opção que sumiu) é
 * ignorado.
 */
import type { Field, Values } from './dialogs';

const KEY = 'fourier.prefs';
type Store = Record<string, Record<string, string | number | boolean | null>>;

function read(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

function write(s: Store): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* sem armazenamento: só não lembra */ }
}

/** Cópia dos campos com os valores guardados no lugar dos padrões (só para as chaves dadas). */
export function recallFields(id: string, fields: Field[], keys: string[]): Field[] {
  const saved = read()[id];
  if (!saved) return fields;
  return fields.map((f): Field => {
    if (!('key' in f) || !keys.includes(f.key) || !(f.key in saved)) return f;
    const v = saved[f.key];
    switch (f.kind) {
      case 'check': return typeof v === 'boolean' ? { ...f, value: v } : f;
      case 'select': return typeof v === 'string' && f.options.some(([o]) => o === v) ? { ...f, value: v } : f;
      case 'number': return v === null || typeof v === 'number' ? { ...f, value: v } : f;
      case 'text': case 'area': case 'color': return typeof v === 'string' ? { ...f, value: v } : f;
      default: return f;
    }
  });
}

/** Guarda os valores escolhidos (só as chaves dadas). */
export function rememberValues(id: string, v: Values, keys: string[]): void {
  const s = read();
  const o: Store[string] = {};
  for (const k of keys) if (k in v) o[k] = v[k];
  s[id] = { ...s[id], ...o };
  write(s);
}

// ------------------------------------------------------------ separador decimal

export type Decimal = '.' | ',';

/** Chave própria: restaurar as escolhas dos diálogos não mexe no separador. */
const DECIMAL = 'fourier.decimal';
let decimal: Decimal | null | undefined; // undefined: ainda não lido

/** O separador que o usuário escolheu; null se nunca escolheu. */
export function chosenDecimal(): Decimal | null {
  if (decimal === undefined) {
    let v: string | null = null;
    try { v = localStorage.getItem(DECIMAL); } catch { /* sem armazenamento: vale o ponto */ }
    decimal = v === '.' || v === ',' ? v : null;
  }
  return decimal;
}

export function chooseDecimal(d: Decimal): void {
  decimal = d;
  try { localStorage.setItem(DECIMAL, d); } catch { /* sem armazenamento: vale até fechar */ }
}

/** Um número já escrito com ponto, no separador escolhido (na entrada, os dois valem sempre). */
export const localNumber = (s: string): string => (chosenDecimal() === ',' ? s.replace('.', ',') : s);

// ------------------------------------------------------------ idioma

/** Chave própria: restaurar as escolhas dos diálogos não mexe no idioma. */
const LANG = 'fourier.lang';

/** O idioma escolhido no menu; null = o do sistema. */
export function chosenLang(): 'pt' | 'en' | null {
  let v: string | null = null;
  try { v = localStorage.getItem(LANG); } catch { /* sem armazenamento: vale o do sistema */ }
  return v === 'pt' || v === 'en' ? v : null;
}

export function chooseLang(l: 'pt' | 'en' | null): void {
  try {
    if (l) localStorage.setItem(LANG, l);
    else localStorage.removeItem(LANG);
  } catch { /* sem armazenamento: não há como guardar */ }
}

// ------------------------------------------------------------ cores guardadas

/** Chave própria: são cores do usuário, que “restaurar escolhas padrão” não apaga. */
const COLORS = 'fourier.colors';

/** Os lugares de cores guardadas do seletor (`''` = vazio); `initial`: o que vem antes de guardar algo. */
export function savedColors(n: number, initial: string[] = []): string[] {
  let v: unknown;
  try { v = JSON.parse(localStorage.getItem(COLORS) ?? 'null'); } catch { v = null; }
  const list: unknown[] = Array.isArray(v) ? v : initial;
  return Array.from({ length: n }, (_, i) => (typeof list[i] === 'string' && /^#[0-9a-f]{6}$/i.test(list[i] as string) ? (list[i] as string) : ''));
}

export function saveColors(list: string[]): void {
  try { localStorage.setItem(COLORS, JSON.stringify(list)); } catch { /* sem armazenamento: não guarda */ }
}

// ------------------------------------------------------------ posição das janelas

const PLACE = '_janela';

/** Onde o usuário deixou a última janela de opções que arrastou (px), se arrastou alguma. */
export function recallPosition(): { x: number; y: number } | null {
  const s = read()[PLACE];
  return typeof s?.x === 'number' && typeof s?.y === 'number' ? { x: s.x, y: s.y } : null;
}

export function rememberPosition(at: { x: number; y: number }): void {
  rememberValues(PLACE, at, ['x', 'y']);
}

/** Esquece tudo: os diálogos voltam aos padrões. */
export function resetPrefs(): void {
  try { localStorage.removeItem(KEY); } catch { /* nada */ }
}
