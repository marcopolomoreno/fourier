/**
 * Diálogos HTML (modais) montados a partir de uma lista de campos, e menus de contexto.
 */

import { recallFields, rememberValues } from './prefs';

export type Field =
  | { kind: 'text'; key: string; label: string; value: string; placeholder?: string; hint?: string; mono?: boolean }
  | { kind: 'area'; key: string; label: string; value: string; rows?: number; hint?: string }
  | { kind: 'number'; key: string; label: string; value: number | null; placeholder?: string; hint?: string }
  | { kind: 'select'; key: string; label: string; value: string; options: [string, string][] }
  | { kind: 'check'; key: string; label: string; value: boolean }
  | { kind: 'color'; key: string; label: string; value: string }
  | { kind: 'heading'; label: string }
  | { kind: 'note'; label: string };

export type Values = Record<string, string | number | boolean | null>;

/** Campos que o diálogo lembra de uma vez para outra (ver prefs.ts): `id` do diálogo e as chaves. */
export interface Remember { id: string; keys: string[] }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface ModalButton { label: string; value: string; primary?: boolean }

/** Abre um modal; resolve com o `value` do botão (ou 'cancel' com Esc). */
export function modal(title: string, body: HTMLElement, buttons: ModalButton[], onKey?: (b: string) => boolean): Promise<string> {
  return new Promise((resolve) => {
    const back = el('div', 'modal-back');
    const box = el('div', 'modal');
    box.setAttribute('role', 'dialog');
    box.append(el('h2', 'modal-title', title), body);
    const bar = el('div', 'modal-buttons');
    const close = (v: string) => {
      if (onKey && !onKey(v)) return;
      back.remove();
      document.removeEventListener('keydown', key, true);
      resolve(v);
    };
    for (const b of buttons) {
      const btn = el('button', b.primary ? 'primary' : '', b.label);
      btn.type = 'button';
      btn.addEventListener('click', () => close(b.value));
      bar.append(btn);
    }
    box.append(bar);
    back.append(box);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close('cancel'); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
        const p = buttons.find((b) => b.primary);
        if (p) { e.preventDefault(); e.stopPropagation(); close(p.value); }
      }
      e.stopPropagation(); // atalhos do app não valem com o diálogo aberto
    };
    document.addEventListener('keydown', key, true);
    document.body.append(back);
    const first = box.querySelector<HTMLElement>('input:not([type=checkbox]), select, textarea');
    (first ?? box.querySelector('button.primary'))?.focus();
    if (first instanceof HTMLInputElement) first.select();
  });
}

/** Lê um número digitado aceitando vírgula decimal; vazio = null. */
export function readNumber(s: string): number | null {
  const t = s.trim().replace(/\s/g, '').replace('−', '-');
  if (t === '' || /^auto/i.test(t)) return null;
  const v = Number(t.includes(',') && !t.includes('.') ? t.replace(',', '.') : t);
  return Number.isFinite(v) ? v : NaN;
}

export function buildFields(fields: Field[]): { root: HTMLElement; values: () => Values; inputs: Map<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> } {
  const root = el('div', 'form');
  const inputs = new Map<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>();
  for (const f of fields) {
    if (f.kind === 'heading') { root.append(el('h3', 'form-heading', f.label)); continue; }
    if (f.kind === 'note') { root.append(el('p', 'form-note', f.label)); continue; }
    const row = el('label', 'form-row');
    if (f.kind === 'check') {
      const i = el('input');
      i.type = 'checkbox';
      i.checked = f.value;
      row.classList.add('check');
      row.append(i, el('span', '', f.label));
      inputs.set(f.key, i);
    } else {
      row.append(el('span', 'form-label', f.label));
      let input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (f.kind === 'area') {
        const ta = el('textarea', 'form-area');
        ta.rows = f.rows ?? 3;
        ta.value = f.value;
        ta.spellcheck = false;
        input = ta;
      } else if (f.kind === 'select') {
        input = el('select');
        for (const [v, l] of f.options) { const o = el('option', '', l); o.value = v; input.append(o); }
        input.value = f.value;
      } else {
        input = el('input');
        if (f.kind === 'color') { input.type = 'color'; input.value = f.value; }
        else {
          input.type = 'text';
          input.value = f.kind === 'number' ? (f.value === null ? '' : String(f.value)) : f.value;
          input.placeholder = f.placeholder ?? (f.kind === 'number' ? 'automático' : '');
          input.spellcheck = false;
          input.autocomplete = 'off';
          if (f.kind === 'text' && f.mono) input.classList.add('mono');
        }
      }
      row.append(input);
      if ((f.kind === 'text' || f.kind === 'number' || f.kind === 'area') && f.hint) row.append(el('span', 'form-hint', f.hint));
      inputs.set(f.key, input);
    }
    root.append(row);
  }
  const values = () => {
    const v: Values = {};
    for (const f of fields) {
      if (!('key' in f)) continue;
      const i = inputs.get(f.key)!;
      if (f.kind === 'check') v[f.key] = (i as HTMLInputElement).checked;
      else if (f.kind === 'number') v[f.key] = readNumber(i.value);
      else v[f.key] = i.value;
    }
    return v;
  };
  return { root, values, inputs };
}

/**
 * Formulário modal. `validate` devolve uma mensagem de erro (o diálogo continua aberto) ou null.
 */
export async function formDialog(title: string, fields: Field[], opts: { ok?: string; validate?: (v: Values) => string | null; extra?: HTMLElement; remember?: Remember } = {}): Promise<Values | null> {
  const rem = opts.remember;
  const { root, values } = buildFields(rem ? recallFields(rem.id, fields, rem.keys) : fields);
  const err = el('p', 'form-error');
  if (opts.extra) root.append(opts.extra);
  root.append(err);
  const r = await modal(title, root, [{ label: 'Cancelar', value: 'cancel' }, { label: opts.ok ?? 'OK', value: 'ok', primary: true }], (b) => {
    if (b !== 'ok') return true;
    const v = values();
    for (const f of fields) if (f.kind === 'number' && Number.isNaN(v[f.key])) { err.textContent = `“${f.label}” não é um número.`; return false; }
    const msg = opts.validate?.(v) ?? null;
    err.textContent = msg ?? '';
    return msg === null;
  });
  if (r !== 'ok') return null;
  const v = values();
  if (rem) rememberValues(rem.id, v, rem.keys);
  return v;
}

export async function alertDialog(title: string, message: string): Promise<void> {
  await modal(title, el('p', 'form-note', message), [{ label: 'OK', value: 'ok', primary: true }]);
}

// ---------------------------------------------------------------- menu de contexto

export interface MenuItem { label: string; action?: () => void; disabled?: boolean; separator?: boolean; checked?: boolean }

export function contextMenu(x: number, y: number, items: MenuItem[]): void {
  document.querySelector('.ctx-menu')?.remove();
  const m = el('div', 'ctx-menu');
  for (const it of items) {
    if (it.separator) { m.append(el('div', 'ctx-sep')); continue; }
    const b = el('button', 'ctx-item', (it.checked ? '✓ ' : '') + it.label);
    b.disabled = !!it.disabled;
    b.addEventListener('click', () => { m.remove(); it.action?.(); });
    m.append(b);
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(x, window.innerWidth - r.width - 4)}px`;
  m.style.top = `${Math.min(y, window.innerHeight - r.height - 4)}px`;
  const off = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
    if (e.target instanceof Node && m.contains(e.target)) return;
    m.remove();
    window.removeEventListener('mousedown', off, true);
    window.removeEventListener('keydown', off, true);
    window.removeEventListener('blur', off);
  };
  window.addEventListener('mousedown', off, true);
  window.addEventListener('keydown', off, true);
  window.addEventListener('blur', off);
}
