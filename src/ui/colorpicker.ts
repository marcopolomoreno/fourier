/**
 * Seletor de cor. Abre como uma grade de cores (com o código HEX) junto do botão; “Mostrar
 * cores…” troca para o painel com o disco de matiz e saturação, o brilho, os códigos (HEX, RGB,
 * HSL, HSV, CMYK) e as cores guardadas. Há um de cada vez.
 */
import {
  BRIGHT_COLORS, CODE_LABEL, codeCopy, codeText, COLOR_GRID, hexToRgb, hsvToRgb, parseCode, rgbToHex, rgbToHsv,
  type CodeKind, type Hsv,
} from '../core/color';
import type { RGB } from '../core/colormap';
import { PALETTE } from '../plot/model';
import { saveColors, savedColors } from './prefs';
import { _t } from '../core/i18n';

export interface ColorPickerOptions {
  value: string;
  /** `merge`: não é a primeira cor desde que o seletor abriu (um só passo de desfazer). */
  onChange(color: string, merge: boolean): void;
}

export interface ColorPicker {
  anchor: HTMLElement;
  /** A cor mudou por fora (desfazer): mostra a nova, sem avisar. */
  setValue(color: string): void;
  close(): void;
}

const WHEEL = 190, SLOTS = 20;

let open: ColorPicker | null = null;

/** Fecha o seletor aberto; `inside`: só se o botão dele estiver nesse elemento. */
export function closeColorPicker(inside?: HTMLElement): void {
  if (open && (!inside || inside.contains(open.anchor))) open.close();
}

export const openColorPickerFor = (anchor: HTMLElement): ColorPicker | null => (open?.anchor === anchor ? open : null);

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

function btn(cls: string, text: string, title: string, action: () => void): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', action);
  return b;
}

/** Arrasto com o ponteiro preso ao elemento; `at` recebe a posição dentro dele. */
function track(target: HTMLElement, at: (x: number, y: number) => void): void {
  const send = (e: PointerEvent) => { const r = target.getBoundingClientRect(); at(e.clientX - r.left, e.clientY - r.top); };
  target.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    target.focus({ preventScroll: true });
    target.setPointerCapture(e.pointerId);
    send(e);
  });
  target.addEventListener('pointermove', (e) => { if (target.hasPointerCapture(e.pointerId)) send(e); });
}

export function openColorPicker(anchor: HTMLElement, opts: ColorPickerOptions): ColorPicker {
  open?.close();
  const life = new AbortController();
  const box = el('div', 'cp');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', _t('Cor'));

  let rgb: RGB = hexToRgb(opts.value) ?? [0, 0, 0];
  // o matiz e a saturação ficam guardados à parte: no preto e no cinza o RGB não os diz
  let hsv: Hsv = rgbToHsv(rgb);
  let sent = false, frame = 0, pending: string | null = null;
  const views: (() => void)[] = [];

  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (pending === null) return;
    const c = pending;
    pending = null;
    opts.onChange(c, sent);
    sent = true;
  };
  const paint = () => { for (const v of views) v(); };
  const emit = () => {
    pending = rgbToHex(rgb);
    // no máximo uma mudança por quadro: arrastar no disco redesenha o gráfico inteiro
    if (!frame) frame = requestAnimationFrame(flush);
  };
  const setRgb = (next: RGB) => { rgb = next; hsv = rgbToHsv(next); paint(); emit(); };
  const setHsv = (next: Hsv) => { hsv = next; rgb = hsvToRgb(next); paint(); emit(); };

  const close = () => {
    if (open !== picker) return;
    // um código digitado e não confirmado vale (o campo sai da tela junto com o seletor)
    const typing = document.activeElement;
    if (typing instanceof HTMLInputElement && typing.dataset.code && box.contains(typing)) typing.blur();
    flush();
    open = null;
    life.abort();
    box.remove();
  };
  const picker: ColorPicker = {
    anchor,
    close,
    setValue(color) {
      const next = hexToRgb(color);
      if (!next || pending !== null || rgbToHex(next) === rgbToHex(rgb)) return;
      rgb = next;
      hsv = rgbToHsv(next);
      paint();
    },
  };

  /** Quadradinho de cor; `title` mostra o código. */
  const cell = (color: string, action: () => void) => {
    const b = btn('cp-cell', '', color.toUpperCase(), action);
    b.style.background = color;
    b.dataset.color = color;
    return b;
  };
  const marks = (root: HTMLElement) => views.push(() => {
    const now = rgbToHex(rgb);
    for (const b of root.querySelectorAll<HTMLElement>('[data-color]')) b.classList.toggle('on', b.dataset.color!.toLowerCase() === now);
  });

  /** Campo de um código: Enter ou sair do campo aplica; o que não é cor fica marcado. */
  const codeField = (kind: CodeKind) => {
    const row = el('div', 'cp-code');
    const input = el('input');
    input.type = 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', CODE_LABEL[kind]);
    input.dataset.code = kind;
    let shown = '';
    const show = () => { input.value = shown = codeText(kind, rgb); input.classList.remove('bad'); };
    const take = () => {
      if (input.value === shown) return;
      const next = parseCode(kind, input.value);
      if (!next) { input.classList.add('bad'); return; }
      setRgb(next);
      show();
    };
    input.addEventListener('change', take);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); take(); flush(); input.select(); } });
    views.push(() => { if (document.activeElement !== input || input.value === shown) show(); });
    const copy = btn('cp-copy', '⧉', _t('Copiar {0}', CODE_LABEL[kind]), () => {
      void navigator.clipboard.writeText(codeCopy(kind, rgb)).then(
        () => { copy.textContent = '✓'; setTimeout(() => (copy.textContent = '⧉'), 1200); },
        () => { input.focus(); input.select(); },
      );
    });
    row.append(el('span', '', CODE_LABEL[kind]), input, copy);
    return row;
  };

  // ---------------------------------------------------------------- grade

  const gridView = () => {
    const root = el('div', 'cp-simple');
    const pick = (c: string) => () => { setRgb(hexToRgb(c)!); close(); };
    const bright = el('div', 'cp-bright');
    bright.append(...BRIGHT_COLORS.map((c) => cell(c, pick(c))));
    const grid = el('div', 'cp-grid');
    grid.append(...COLOR_GRID.flat().map((c) => cell(c, pick(c))));
    root.append(bright, grid, codeField('hex'), btn('cp-more', _t('Mostrar cores…'), _t('Disco de cores e códigos'), () => show(panelView)));
    marks(root);
    return root;
  };

  // ---------------------------------------------------------------- painel

  const panelView = () => {
    const root = el('div', 'cp-panel');
    const head = el('div', 'cp-title');
    head.append(el('span', '', _t('Cores')), btn('cp-x', '×', _t('Fechar (Esc)'), close));
    let drag: { dx: number; dy: number } | null = null;
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      head.setPointerCapture(e.pointerId);
      drag = { dx: e.clientX - box.offsetLeft, dy: e.clientY - box.offsetTop };
    });
    head.addEventListener('pointermove', (e) => { if (drag && head.hasPointerCapture(e.pointerId)) moveTo(e.clientX - drag.dx, e.clientY - drag.dy); });

    const wheel = el('div', 'cp-wheel');
    wheel.title = _t('Matiz (em volta) e saturação (do centro para a borda)');
    const disc = drawWheel();
    const shade = el('div', 'cp-shade');
    const cross = el('div', 'cp-cross');
    wheel.append(disc, shade, cross);
    track(wheel, (x, y) => {
      const R = wheel.clientWidth / 2, dx = x - R, dy = R - y;
      const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      // no preto, escolher no disco devolve o brilho
      setHsv([h, Math.min(1, Math.hypot(dx, dy) / R), hsv[2] < 0.02 ? 1 : hsv[2]]);
    });

    const bright = el('div', 'cp-value');
    bright.title = _t('Brilho');
    bright.tabIndex = 0;
    bright.setAttribute('role', 'slider');
    bright.setAttribute('aria-label', _t('Brilho'));
    const knob = el('div', 'cp-knob');
    bright.append(knob);
    const KNOB = 18;
    track(bright, (x) => setHsv([hsv[0], hsv[1], 1 - Math.max(0, Math.min(1, (x - KNOB / 2) / (bright.clientWidth - KNOB)))]));
    bright.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowLeft' ? 0.01 : e.key === 'ArrowRight' ? -0.01 : 0;
      if (!by) return;
      e.preventDefault();
      setHsv([hsv[0], hsv[1], Math.max(0, Math.min(1, hsv[2] + by))]);
    });

    views.push(() => {
      const [h, s, v] = hsv, a = (h * Math.PI) / 180;
      shade.style.opacity = String(1 - v);
      cross.style.left = `${50 + 50 * s * Math.cos(a)}%`;
      cross.style.top = `${50 - 50 * s * Math.sin(a)}%`;
      bright.style.background = `linear-gradient(to right, ${rgbToHex(hsvToRgb([h, s, 1]))}, #000)`;
      knob.style.left = `calc((100% - ${KNOB}px) * ${1 - v})`;
      knob.style.background = rgbToHex(rgb);
      bright.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    });

    // cor atual, conta-gotas e cores guardadas
    const kept = el('div', 'cp-kept');
    const left = el('div', 'cp-current');
    const now = el('div', 'cp-now');
    views.push(() => { now.style.background = rgbToHex(rgb); });
    left.append(now, eyedropper());
    const slots = el('div', 'cp-slots');
    const fill = () => {
      const list = savedColors(SLOTS, PALETTE);
      slots.replaceChildren(...list.map((c, i) => {
        const put = (v: string) => { list[i] = v; saveColors(list); fill(); paint(); };
        if (!c) return btn('cp-cell empty', '', _t('Guardar a cor atual aqui'), () => put(rgbToHex(rgb)));
        const b = cell(c, () => setRgb(hexToRgb(c)!));
        b.title = _t('{0} (botão direito esvazia)', c.toUpperCase());
        b.addEventListener('contextmenu', (e) => { e.preventDefault(); put(''); });
        return b;
      }));
    };
    fill();
    marks(slots);
    kept.append(left, slots);

    const codes = el('div', 'cp-codes');
    codes.append(...(Object.keys(CODE_LABEL) as CodeKind[]).map(codeField));
    codes.title = _t('O CMYK é uma conversão simples, sem perfil de impressora');

    root.append(head, wheel, bright, kept, codes, btn('cp-more', _t('Mostrar grade'), _t('Voltar à grade de cores'), () => show(gridView)));
    return root;
  };

  /** O conta-gotas do navegador, onde existe; senão (app no Mac), o seletor do sistema, que tem um. */
  const eyedropper = (): HTMLElement => {
    const Dropper = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (Dropper) {
      return btn('cp-tool', _t('Conta-gotas'), _t('Copiar uma cor da tela'), () => {
        void new Dropper().open().then((r) => { const c = hexToRgb(r.sRGBHex); if (c && open === picker) setRgb(c); }, () => { /* desistiu */ });
      });
    }
    const label = el('label', 'cp-tool', _t('Sistema…'));
    label.title = _t('Seletor de cores do sistema (tem conta-gotas)');
    const input = el('input');
    input.type = 'color';
    input.setAttribute('aria-label', label.title);
    views.push(() => { if (document.activeElement !== input) input.value = rgbToHex(rgb); });
    const take = () => { const c = hexToRgb(input.value); if (c && rgbToHex(c) !== rgbToHex(rgb)) setRgb(c); };
    input.addEventListener('input', take);
    input.addEventListener('change', take);
    label.append(input);
    return label;
  };

  // ---------------------------------------------------------------- janela

  const moveTo = (x: number, y: number) => {
    box.style.left = `${Math.round(Math.max(4, Math.min(x, window.innerWidth - box.offsetWidth - 4)))}px`;
    box.style.top = `${Math.round(Math.max(4, Math.min(y, window.innerHeight - box.offsetHeight - 4)))}px`;
  };
  /** Junto do botão: embaixo se couber, senão em cima (ou o mais alto que der). */
  const place = () => {
    const r = anchor.getBoundingClientRect(), h = box.offsetHeight;
    const below = r.bottom + 4;
    moveTo(r.left, below + h <= window.innerHeight - 4 ? below : r.top - h - 4);
  };
  const show = (build: () => HTMLElement) => {
    views.length = 0; // as atualizações da vista anterior saem junto com ela
    box.replaceChildren(build());
    paint();
    place();
  };

  window.addEventListener('mousedown', (e) => {
    const t = e.target as Node;
    if (!box.contains(t) && !anchor.contains(t)) close();
  }, { capture: true, signal: life.signal });
  // na descida: o Esc fecha só o seletor, não a janela de opções por baixo
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus({ preventScroll: true }); }
  }, { capture: true, signal: life.signal });
  window.addEventListener('resize', () => moveTo(box.offsetLeft, box.offsetTop), { signal: life.signal });

  open = picker;
  document.body.append(box);
  show(gridView);
  return picker;
}

/** O disco com o brilho no máximo; escurecer é uma camada preta por cima. */
function drawWheel(): HTMLCanvasElement {
  const dpr = window.devicePixelRatio || 1;
  const n = Math.round(WHEEL * dpr), R = n / 2;
  const c = el('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = x + 0.5 - R, dy = R - y - 0.5, d = Math.hypot(dx, dy);
      if (d > R + 1) continue;
      const [r, g, b] = hsvToRgb([(Math.atan2(dy, dx) * 180) / Math.PI, Math.min(1, d / R), 1]);
      img.data.set([r, g, b, 255 * Math.max(0, Math.min(1, R - d + 0.5))], 4 * (y * n + x));
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Botão de cor para os formulários: mostra a cor, abre o seletor e se comporta como um campo
 * (`value` lê e escreve a cor).
 */
export function colorWell(value: string): HTMLButtonElement {
  const b = el('button', 'color-well');
  b.type = 'button';
  const chip = el('i');
  b.append(chip);
  let color = '';
  const set = (v: string) => { color = v; chip.style.background = v; b.title = v.toUpperCase(); openColorPickerFor(b)?.setValue(v); };
  Object.defineProperty(b, 'value', { get: () => color, set: (v: unknown) => set(String(v)) });
  set(value);
  b.addEventListener('click', () => {
    if (openColorPickerFor(b)) return closeColorPicker();
    openColorPicker(b, { value: color, onChange: (c) => { set(c); b.dispatchEvent(new Event('input', { bubbles: true })); } });
  });
  return b;
}
