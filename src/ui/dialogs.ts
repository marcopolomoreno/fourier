/**
 * Janelas de opções, montadas a partir de uma lista de campos, e menus de contexto. Elas flutuam
 * na área de trabalho sem bloquear o app: arrastam-se pela barra de título e há uma de cada vez
 * (abrir outra fecha a anterior, sem aplicar). A janela não rola por dentro: passando da borda, é a
 * área de trabalho que ganha a rolagem, como com as janelas internas.
 */

import { closeColorPicker, colorWell } from './colorpicker';
import { rawValue, formShape, rawValues, touchedKeys, type Raw } from './formstate';
import { recallFields, recallPosition, rememberPosition, rememberValues } from './prefs';
import { holdScrollArea } from './workspace';
import { _t } from '../core/i18n';

export type Field =
  | { kind: 'text'; key: string; label: string; value: string; placeholder?: string; hint?: string; mono?: boolean }
  | { kind: 'area'; key: string; label: string; value: string; rows?: number; hint?: string }
  | { kind: 'number'; key: string; label: string; value: number | null; placeholder?: string; hint?: string; hideWhen?: Condition }
  | { kind: 'select'; key: string; label: string; value: string; options: [string, string][]; hideWhen?: Condition }
  | { kind: 'check'; key: string; label: string; value: boolean }
  | { kind: 'color'; key: string; label: string; value: string }
  | { kind: 'heading'; label: string }
  | { kind: 'note'; label: string };

export type Values = Record<string, string | number | boolean | null>;

/** O campo some enquanto o campo `key` vale `is` (a quantidade, quando a escolha dispensa uma). */
export interface Condition { key: string; is: string | string[] }

const isHidden = (f: Field, v: Values): boolean => 'hideWhen' in f && !!f.hideWhen && [f.hideWhen.is].flat().includes(String(v[f.hideWhen.key]));

/** Campos que o diálogo lembra de uma vez para outra (ver prefs.ts): `id` do diálogo e as chaves. */
export interface Remember { id: string; keys: string[] }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

// ---------------------------------------------------------------- janela flutuante

export interface WindowButton { label: string; value: string; primary?: boolean }

export interface WindowOptions {
  /** Chamado a cada botão (e ao fechar com Esc ou ×); falso mantém a janela aberta. */
  onButton?(value: string): boolean;
  /** Chamado quando o projeto muda; falso fecha a janela (o que ela usava não existe mais). */
  sync?(): boolean;
  /** Item do projeto que a janela edita: fechar a janela dele fecha esta. */
  owner?: string;
  /** O foco começa no botão principal, não no primeiro campo (listas, onde digitar renomearia). */
  focusButtons?: boolean;
}

interface OpenWindow { box: HTMLElement; owner?: string; sync?(): boolean; cancel(): void }

let current: OpenWindow | null = null;
/** Para as janelas sem `sync` próprio: no momento da abertura, devolve o teste de “ainda vale”. */
let guard: (() => () => boolean) | null = null;

export function setDialogGuard(g: () => () => boolean): void { guard = g; }

/** Fecha a janela de opções aberta (como Cancelar); `owner`: só se ela editar esse item. */
export function closeDialog(owner?: string): void {
  if (current && (owner === undefined || current.owner === owner)) current.cancel();
}

/** O projeto mudou: a janela aberta se atualiza, ou fecha. */
export function syncDialog(): void {
  const w = current;
  if (w?.sync && !w.sync() && current === w) w.cancel();
}

/** Quanto fica à vista para o lado e para baixo ao arrastar. */
const EDGE = 80, TITLE = 40;

const between = (v: number, min: number, max: number): number => Math.round(Math.max(min, Math.min(v, max)));

/**
 * Põe a janela no último lugar em que o usuário a deixou (ou no alto, ao centro) do que está à
 * vista na área de trabalho. O lugar lembrado é em relação à parte visível, não à rolada.
 */
function place(box: HTMLElement, area: HTMLElement): void {
  const w = box.offsetWidth, h = box.offsetHeight, W = area.clientWidth, H = area.clientHeight;
  const at = recallPosition() ?? { x: (W - w) / 2, y: 12 };
  box.style.left = `${area.scrollLeft + between(at.x, 0, W - w)}px`;
  box.style.top = `${area.scrollTop + between(at.y, 0, H - h)}px`;
}

/** Leva a janela a (x, y), sem deixar o título sair do que está à vista. */
function moveTo(box: HTMLElement, area: HTMLElement, x: number, y: number): void {
  box.style.left = `${between(x, EDGE - box.offsetWidth, area.scrollLeft + area.clientWidth - EDGE)}px`;
  box.style.top = `${between(y, 0, area.scrollTop + area.clientHeight - TITLE)}px`;
}

function draggable(box: HTMLElement, handle: HTMLElement, area: HTMLElement): void {
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.ctrlKey || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault(); // o foco continua no campo
    handle.setPointerCapture(e.pointerId);
    const dx = e.clientX - box.offsetLeft, dy = e.clientY - box.offsetTop;
    const release = holdScrollArea(area);
    const move = (ev: PointerEvent) => moveTo(box, area, ev.clientX - dx, ev.clientY - dy);
    const up = () => {
      release();
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      rememberPosition({ x: box.offsetLeft - area.scrollLeft, y: box.offsetTop - area.scrollTop });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
}

/** Abre uma janela de opções; resolve com o `value` do botão que a fechou ('cancel' com Esc ou ×). */
export function dialogWindow(title: string, body: HTMLElement, buttons: WindowButton[], opts: WindowOptions = {}): Promise<string> {
  current?.cancel();
  return new Promise((resolve) => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = el('div', 'dlg');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title);
    box.tabIndex = -1;
    const head = el('div', 'dlg-title');
    const x = el('button', 'dlg-close', '×');
    x.type = 'button';
    x.title = _t('Fechar (Esc)');
    x.tabIndex = -1;
    head.append(el('h2', '', title), x);
    const main = el('div', 'dlg-body');
    main.append(body);
    const bar = el('div', 'dlg-buttons');
    const life = new AbortController();
    const finish = (v: string) => {
      if (current !== win) return;
      current = null;
      life.abort();
      closeColorPicker(box);
      const had = box.contains(document.activeElement);
      box.remove();
      if (had && before?.isConnected) before.focus({ preventScroll: true });
      resolve(v);
    };
    const press = (v: string) => { if (!opts.onButton || opts.onButton(v)) finish(v); };
    // cancelar por fora (outra janela, projeto trocado) não pergunta nada a ninguém
    const win: OpenWindow = { box, owner: opts.owner, sync: opts.sync, cancel: () => finish('cancel') };
    if (!win.sync && guard) win.sync = guard();
    x.addEventListener('click', () => press('cancel'));
    for (const b of buttons) {
      const btn = el('button', b.primary ? 'primary' : '', b.label);
      btn.type = 'button';
      btn.dataset.value = b.value;
      btn.addEventListener('click', () => press(b.value));
      bar.append(btn);
    }
    box.append(head, main, bar);
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); press('cancel'); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
        const p = buttons.find((b) => b.primary);
        if (p) { e.preventDefault(); press(p.value); }
      }
      // teclas soltas ficam na janela; os atalhos do app (⌘…) continuam valendo
      if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
    });
    // Esc com o foco em lugar nenhum (depois de um clique no gráfico) também fecha
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target === document.body) press('cancel'); }, { signal: life.signal });
    const area = document.querySelector<HTMLElement>('.workspace') ?? document.body;
    window.addEventListener('resize', () => moveTo(box, area, box.offsetLeft, box.offsetTop), { signal: life.signal });
    current = win;
    area.append(box);
    place(box, area);
    draggable(box, head, area);
    const first = opts.focusButtons ? null : main.querySelector<HTMLElement>('input:not([type=checkbox]), select, textarea');
    (first ?? bar.querySelector<HTMLElement>('button.primary') ?? box).focus({ preventScroll: true });
    if (first instanceof HTMLInputElement) first.select();
  });
}

// ---------------------------------------------------------------- pergunta antes de descartar

export type Unsaved = 'save' | 'discard' | 'cancel';

let asking: Promise<Unsaved> | null = null;

/**
 * Alterações não salvas: Salvar (padrão; Enter), Não salvar ou Cancelar (Esc). Ao contrário das
 * janelas de opções, esta bloqueia o app até a resposta, e não fecha a que estiver aberta.
 */
export function unsavedDialog(name: string): Promise<Unsaved> {
  if (asking) return Promise.resolve('cancel'); // já há uma pergunta na tela
  asking = new Promise<Unsaved>((resolve) => {
    const box = el('dialog', 'ask');
    const text = el('div', 'ask-text');
    const title = el('h2', '', _t('Salvar as alterações?'));
    title.id = 'ask-title';
    box.setAttribute('aria-labelledby', title.id);
    text.append(title, el('p', '', _t('“{0}” tem alterações que ainda não foram salvas. Se não salvar, elas serão perdidas.', name)));
    const icon = el('span', 'ask-icon', '!');
    icon.setAttribute('aria-hidden', 'true');
    const main = el('div', 'ask-main');
    main.append(icon, text);
    const bar = el('div', 'ask-buttons');
    const finish = (v: Unsaved) => {
      asking = null;
      box.close();
      box.remove();
      resolve(v);
    };
    const button = (label: string, value: Unsaved, cls: string) => {
      const b = el('button', cls, label);
      b.type = 'button';
      b.addEventListener('click', () => finish(value));
      bar.append(b);
      return b;
    };
    button(_t('Não salvar'), 'discard', 'discard');
    button(_t('Cancelar'), 'cancel', '');
    const save = button(_t('Salvar'), 'save', 'primary');
    box.addEventListener('cancel', (e) => { e.preventDefault(); finish('cancel'); }); // Esc
    box.addEventListener('keydown', (e) => e.stopPropagation()); // os atalhos do app esperam a resposta
    box.append(main, bar);
    document.body.append(box);
    box.showModal();
    save.focus();
  });
  return asking;
}

// ---------------------------------------------------------------- formulários

/** Lê um número digitado aceitando vírgula decimal; vazio = null. */
export function readNumber(s: string): number | null {
  const t = s.trim().replace(/\s/g, '').replace('−', '-');
  if (t === '' || /^auto/i.test(t)) return null;
  const v = Number(t.includes(',') && !t.includes('.') ? t.replace(',', '.') : t);
  return Number.isFinite(v) ? v : NaN;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;

export function buildFields(fields: Field[]): { root: HTMLElement; values: () => Values; inputs: Map<string, Control>; refresh: () => void } {
  const root = el('div', 'form');
  const inputs = new Map<string, Control>();
  const rows = new Map<Field, HTMLElement>();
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
      let input: Control;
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
      } else if (f.kind === 'color') {
        input = colorWell(f.value);
      } else {
        input = el('input');
        input.type = 'text';
        input.value = f.kind === 'number' ? String(rawValue(f)) : f.value;
        input.placeholder = f.placeholder ?? (f.kind === 'number' ? _t('automático') : '');
        input.spellcheck = false;
        input.autocomplete = 'off';
        if (f.kind === 'text' && f.mono) input.classList.add('mono');
      }
      row.append(input);
      if ((f.kind === 'text' || f.kind === 'number' || f.kind === 'area') && f.hint) row.append(el('span', 'form-hint', f.hint));
      inputs.set(f.key, input);
    }
    rows.set(f, row);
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
  /** Mostra ou esconde os campos que dependem de outro; chamar quando os valores mudam por código. */
  const refresh = () => {
    const v = values();
    // só os que têm `hideWhen`: os outros são escondidos por quem montou o formulário
    for (const [f, row] of rows) if ('hideWhen' in f && f.hideWhen) row.hidden = isHidden(f, v);
  };
  root.addEventListener('change', refresh);
  refresh();
  return { root, values, inputs, refresh };
}

const isCheck = (i: Control): i is HTMLInputElement => i instanceof HTMLInputElement && i.type === 'checkbox';
const shownIn = (inputs: Map<string, Control>): Record<string, Raw> =>
  Object.fromEntries([...inputs].map(([k, i]) => [k, isCheck(i) ? i.checked : i.value]));
const show = (i: Control, v: Raw): void => { if (isCheck(i)) i.checked = v === true; else if (i.value !== v) i.value = String(v); };

/** Mensagem para o primeiro campo numérico que não é número, ou o que `validate` disser. */
function problem(fields: Field[], v: Values, validate?: (v: Values) => string | null): string | null {
  for (const f of fields) if (f.kind === 'number' && !isHidden(f, v) && Number.isNaN(v[f.key])) return _t('“{0}” não é um número.', f.label);
  return validate?.(v) ?? null;
}

/**
 * Formulário que decide uma ação (criar, calcular, exportar): Cancelar ou OK. `validate` devolve
 * uma mensagem de erro (a janela continua aberta) ou null.
 */
export async function formDialog(title: string, fields: Field[], opts: { ok?: string; validate?: (v: Values) => string | null; extra?: HTMLElement; remember?: Remember; onChange?: (v: Values) => void } = {}): Promise<Values | null> {
  const rem = opts.remember;
  const { root, values } = buildFields(rem ? recallFields(rem.id, fields, rem.keys) : fields);
  const err = el('p', 'form-error');
  if (opts.extra) root.append(opts.extra);
  root.append(err);
  // `onChange`: a cada mudança de campo (e uma vez no começo), para quem mostra uma prévia
  const onChange = opts.onChange;
  if (onChange) {
    const tell = () => onChange(values());
    root.addEventListener('input', tell);
    root.addEventListener('change', tell);
    tell();
  }
  const r = await dialogWindow(title, root, [{ label: _t('Cancelar'), value: 'cancel' }, { label: opts.ok ?? 'OK', value: 'ok', primary: true }], {
    onButton: (b) => {
      if (b !== 'ok') return true;
      const msg = problem(fields, values(), opts.validate);
      err.textContent = msg ?? '';
      return msg === null;
    },
  });
  if (r !== 'ok') return null;
  const v = values();
  if (rem) rememberValues(rem.id, v, rem.keys);
  return v;
}

export interface EditSpec {
  title: string;
  /** Item do projeto editado (fechar a janela dele fecha esta). */
  owner?: string;
  /** Campos com os valores atuais do que se edita; null = não existe mais (a janela fecha). */
  fields(): Field[] | null;
  validate?(v: Values): string | null;
  /** Grava no projeto. `touched`: campos que o usuário mudou desde a última leitura. */
  apply(v: Values, touched: Set<string>): void;
  /** A janela cria algo: o primeiro Aplicar (ou OK) vale mesmo sem nada mexido. */
  creating?: boolean;
  /** A janela faz uma ação (aplicar um modelo): Aplicar vale sempre, mesmo repetido. */
  repeatable?: boolean;
}

/**
 * Janela de opções de algo que já está no projeto: Aplicar grava e a mantém aberta, OK grava e
 * fecha, Cancelar fecha sem gravar (o que já foi aplicado fica; ⌘Z desfaz).
 */
export function editDialog(spec: EditSpec): Promise<void> {
  const first = spec.fields();
  if (!first) return Promise.resolve();
  let fields = first;
  let pending = !!spec.creating;
  let busy = false;
  const root = el('div');
  const err = el('p', 'form-error');
  let form = buildFields(fields);
  let base = shownIn(form.inputs);
  root.append(form.root, err);

  /** Relê os campos; `keep`: o que o usuário mexeu continua como ele deixou. */
  const reload = (keep: boolean): boolean => {
    const next = spec.fields();
    if (!next) return false;
    const shown = shownIn(form.inputs);
    const touched = keep ? touchedKeys(shown, base) : new Set<string>();
    const rebuild = formShape(next) !== formShape(fields);
    fields = next;
    if (rebuild) {
      const active = [...form.inputs].find(([, i]) => i === document.activeElement)?.[0];
      closeColorPicker(form.root);
      const fresh = buildFields(fields);
      form.root.replaceWith(fresh.root);
      form = fresh;
      base = shownIn(form.inputs);
      if (active) form.inputs.get(active)?.focus({ preventScroll: true });
    } else {
      const raw = rawValues(fields);
      for (const [k, i] of form.inputs) if (!touched.has(k)) { show(i, raw[k]); base[k] = isCheck(i) ? i.checked : i.value; }
    }
    for (const k of touched) { const i = form.inputs.get(k); if (i) show(i, shown[k]); }
    form.refresh();
    return true;
  };

  /** Valida e grava; falso se há erro (a janela continua aberta, com a mensagem). */
  const commit = (force: boolean): boolean => {
    const touched = touchedKeys(shownIn(form.inputs), base);
    if (!force && !pending && touched.size === 0) { err.textContent = ''; return true; }
    const v = form.values();
    const msg = problem(fields, v, spec.validate);
    err.textContent = msg ?? '';
    if (msg !== null) return false;
    busy = true; // a mudança no projeto chama o sync no meio da gravação
    try { spec.apply(v, touched); }
    catch (e) { err.textContent = (e as Error).message; return false; }
    finally { busy = false; }
    pending = false;
    return true;
  };

  return dialogWindow(spec.title, root, [
    { label: _t('Cancelar'), value: 'cancel' }, { label: _t('Aplicar'), value: 'apply' }, { label: 'OK', value: 'ok', primary: true },
  ], {
    owner: spec.owner,
    sync: () => busy || reload(true),
    onButton: (b) => {
      if (b === 'cancel') return true;
      if (!commit(b === 'apply' && !!spec.repeatable)) return false;
      if (b === 'ok') return true;
      return !reload(false); // aplicado: a janela fica, a não ser que o editado tenha sido removido
    },
  }).then(() => undefined);
}

export async function alertDialog(title: string, message: string): Promise<void> {
  await dialogWindow(title, el('p', 'form-note', message), [{ label: 'OK', value: 'ok', primary: true }]);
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
