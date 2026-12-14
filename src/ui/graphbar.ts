/**
 * Controles do gráfico ativo na barra de ferramentas: o que está selecionado (ou a curva escolhida),
 * a cor, o tamanho e o negrito. Sem nada selecionado, o tamanho é o da fonte do gráfico inteiro.
 * Sem gráfico na janela ativa, ficam apagados (sem sumir, para a barra não pular).
 */
import { allLayers, MAX_FONT, MIN_FONT, type Graph, type Series } from '../plot/model';
import { parseRich } from '../plot/richtext';
import type { SelectionStyle } from '../plot/selection';
import { closeColorPicker, openColorPicker, openColorPickerFor, type ColorPicker } from './colorpicker';
import { readNumber } from './dialogs';
import { WHERE } from '../platform';
import { localNumber } from './prefs';
import { withShortcut } from './shortcuts';
import { _t } from '../core/i18n';

export interface GraphBarHost {
  graph(): Graph | null;
  /** id da curva a que a cor se aplica; null sem curvas. */
  curve(): string | null;
  pick(seriesId: string): void;
  /** `merge`: continua a mesma escolha (um só passo de desfazer). */
  color(color: string, merge: boolean): void;
  fontSize(size: number): void;
  /** A coisa selecionada no gráfico com um clique; null = nada. */
  selection(): (SelectionStyle & { key: string; seriesId: string | null }) | null;
  selectionSize(size: number): void;
  selectionStep(by: -1 | 1): void;
  selectionBold(): void;
  status(msg: string): void;
  /** A janela ativa é uma planilha: a cor e o negrito valem para as células selecionadas. */
  sheet(): boolean;
  cells(): { selected: boolean; bold: boolean; color: string };
  cellColor(color: string, merge: boolean): void;
  toggleBold(): void;
}

/** Valor de `picked` quando o seletor de cor foi aberto para as células. */
const CELLS = '#cells';
/** Opção da lista que mostra a seleção que não é uma curva. */
const SELECTED = '#selected';

const plain = (s: string) => parseRich(s).map((r) => r.text).join('');

export class GraphBar {
  private curves = document.createElement('select');
  private swatch = button('swatch', _t('Cor da curva'));
  private chip = document.createElement('i');
  private boldBtn = button('bold-btn', withShortcut(_t('Negrito nas células selecionadas'), 'CmdOrCtrl+B', WHERE), 'N');
  private smaller = button('font-step', _t('Diminuir a fonte do gráfico'), 'A−');
  private bigger = button('font-step', _t('Aumentar a fonte do gráfico'), 'A+');
  private size = document.createElement('input');
  private picker: ColorPicker | null = null;
  /** Curva (ou seleção) para a qual o seletor foi aberto. */
  private picked: string | null = null;

  constructor(root: HTMLElement, private host: GraphBarHost) {
    this.curves.title = _t('O que está selecionado (clique no gráfico) ou a curva a colorir');
    this.curves.addEventListener('change', () => { if (this.curves.value !== SELECTED) host.pick(this.curves.value); this.curves.blur(); });
    const letter = document.createElement('span');
    letter.textContent = 'A';
    this.swatch.append(letter, this.chip);
    this.swatch.addEventListener('click', () => (openColorPickerFor(this.swatch) ? closeColorPicker() : this.open()));
    this.boldBtn.addEventListener('click', () => (this.host.sheet() ? this.host.toggleBold() : this.host.selectionBold()));

    this.size.type = 'text';
    this.size.className = 'font-size';
    this.size.title = _t('Tamanho base da fonte do gráfico, em px (os outros textos acompanham)');
    this.size.setAttribute('aria-label', _t('Tamanho da fonte'));
    this.size.addEventListener('change', () => this.typed());
    this.size.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.typed(); this.size.select(); }
      else if (e.key === 'Escape') { this.size.value = ''; this.sync(); this.size.blur(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); this.step(e.key === 'ArrowUp' ? 1 : -1); }
    });
    this.smaller.addEventListener('click', () => this.step(-1));
    this.bigger.addEventListener('click', () => this.step(1));

    root.append(this.curves, this.swatch, this.boldBtn, this.smaller, this.size, this.bigger);
  }

  /** Põe os controles de acordo com o gráfico ativo. */
  sync(): void {
    const g = this.host.graph();
    const id = this.host.curve();
    const layers = g ? allLayers(g) : [];
    const options: { id: string; label: string }[] = layers.flatMap((l, li) =>
      l.series.map((s: Series) => ({ id: s.id, label: `${layers.length > 1 ? `${li + 1} · ` : ''}${plain(s.name) || _t('sem nome')}` })));
    const shown = JSON.stringify(options);
    if (this.curves.dataset.shown !== shown) {
      this.curves.dataset.shown = shown;
      this.curves.replaceChildren(...(options.length ? options : [{ id: '', label: _t('sem curvas') }]).map((o) => new Option(o.label, o.id)));
    }
    const s = layers.flatMap((l) => l.series).find((q) => q.id === id);
    const sheet = this.host.sheet();
    const cells = this.host.cells();
    const sel = g && !sheet ? this.host.selection() : null;
    // a seleção que não é curva aparece na lista, acima das curvas
    const extra = this.curves.querySelector(`option[value="${SELECTED}"]`);
    extra?.remove();
    if (sel && !sel.seriesId) this.curves.prepend(new Option(sel.label, SELECTED));
    if (sheet) {
      // planilha: a cor e o negrito valem para as células selecionadas
      this.curves.dataset.shown = '';
      this.curves.replaceChildren(new Option(_t('células selecionadas'), ''));
      this.curves.value = '';
      this.curves.disabled = true;
      this.swatch.title = _t('Cor do texto das células selecionadas');
      this.chip.style.background = cells.color;
    } else if (sel) {
      this.curves.value = sel.seriesId ?? SELECTED;
      this.curves.disabled = false;
      this.swatch.title = sel.color === null ? _t('Sem cor própria') : _t('Cor de: {0}', sel.label);
      this.chip.style.background = sel.color ?? 'transparent';
    } else {
      this.curves.value = id ?? '';
      this.curves.disabled = !s;
      this.swatch.title = _t('Cor da curva');
      this.chip.style.background = s ? s.color : 'transparent';
    }
    this.swatch.setAttribute('aria-label', this.swatch.title);
    this.swatch.disabled = sheet ? !cells.selected : sel ? sel.color === null : !s;
    const bold = sheet ? cells.selected && cells.bold : !!sel?.bold;
    this.boldBtn.disabled = sheet ? !cells.selected : !sel || sel.bold === null;
    this.boldBtn.title = sheet ? withShortcut(_t('Negrito nas células selecionadas'), 'CmdOrCtrl+B', WHERE) : _t('Negrito no que está selecionado');
    this.boldBtn.classList.toggle('on', bold);
    this.boldBtn.setAttribute('aria-pressed', String(bold));
    this.size.disabled = this.smaller.disabled = this.bigger.disabled = !g || (!!sel && sel.size === null);
    const what = sel ? sel.sizeName : _t('a fonte do gráfico');
    const font = !sel || sel.font;
    for (const [b, text, verb] of [[this.smaller, font ? 'A−' : '−', _t('Diminuir')], [this.bigger, font ? 'A+' : '+', _t('Aumentar')]] as const) {
      b.textContent = text;
      b.title = `${verb} ${what}`;
      b.setAttribute('aria-label', b.title);
    }
    this.size.title = sel ? _t('Tamanho: {0}', what) : _t('Tamanho base da fonte do gráfico, em px (os outros textos acompanham)');
    // não troca o que está sendo digitado
    const shownSize = !g ? null : sel ? sel.size : g.fontSize;
    if (document.activeElement !== this.size || !this.size.value || !g) this.size.value = shownSize === null ? '' : localNumber(String(rounded(shownSize)));
    if (this.picker && openColorPickerFor(this.swatch) === this.picker) {
      if (sheet && this.picked === CELLS && cells.selected) this.picker.setValue(cells.color);
      else if (sel && sel.color !== null && sel.key === this.picked) this.picker.setValue(sel.color);
      else if (!sheet && !sel && s && s.id === this.picked) this.picker.setValue(s.color);
      else this.picker.close();
    }
  }

  private typed(): void {
    const g = this.host.graph();
    if (!g) return;
    const v = readNumber(this.size.value);
    const sel = this.host.selection();
    const min = sel?.min ?? MIN_FONT, max = sel?.max ?? MAX_FONT;
    const ok = v !== null && v >= min && v <= max;
    if (!ok) this.host.status(_t('Tamanho entre {0} e {1}.', localNumber(String(min)), localNumber(String(max))));
    // Enter seguido de “change”: o texto mostrado (arredondado) não conta como mudança
    this.size.value = '';
    if (ok && v !== rounded(sel ? sel.size ?? v : g.fontSize)) {
      if (sel) this.host.selectionSize(v);
      else this.host.fontSize(v);
    }
    this.sync();
  }

  private step(by: -1 | 1): void {
    const g = this.host.graph();
    if (!g) return;
    this.size.value = '';
    if (this.host.selection()) this.host.selectionStep(by);
    else this.host.fontSize(Math.round(g.fontSize) + by);
    this.sync();
  }

  private open(): void {
    if (this.host.sheet()) {
      const c = this.host.cells();
      if (!c.selected) return;
      this.picked = CELLS;
      this.picker = openColorPicker(this.swatch, { value: c.color, onChange: (color, merge) => this.host.cellColor(color, merge) });
      return;
    }
    const g = this.host.graph();
    const sel = g ? this.host.selection() : null;
    const s = g && allLayers(g).flatMap((l) => l.series).find((q) => q.id === this.host.curve());
    const color = sel ? sel.color : s?.color;
    if (color === null || color === undefined) return;
    this.picked = sel ? sel.key : s!.id;
    this.picker = openColorPicker(this.swatch, { value: color, onChange: (c, merge) => this.host.color(c, merge) });
  }
}

const rounded = (v: number) => Math.round(v * 100) / 100;

function button(cls: string, title: string, text = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.textContent = text;
  // não rouba o foco da planilha nem do gráfico
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
}
