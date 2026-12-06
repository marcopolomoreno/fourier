/**
 * Controles do gráfico ativo na barra de ferramentas: a curva escolhida, a cor dela e o tamanho da
 * fonte do gráfico. Sem gráfico na janela ativa, ficam apagados (sem sumir, para a barra não pular).
 */
import { allLayers, MAX_FONT, MIN_FONT, type Graph, type Series } from '../plot/model';
import { parseRich } from '../plot/richtext';
import { closeColorPicker, openColorPicker, openColorPickerFor, type ColorPicker } from './colorpicker';
import { readNumber } from './dialogs';
import { WHERE } from '../platform';
import { localNumber } from './prefs';
import { withShortcut } from './shortcuts';

export interface GraphBarHost {
  graph(): Graph | null;
  /** id da curva a que a cor se aplica; null sem curvas. */
  curve(): string | null;
  pick(seriesId: string): void;
  /** `merge`: continua a mesma escolha (um só passo de desfazer). */
  color(color: string, merge: boolean): void;
  fontSize(size: number): void;
  status(msg: string): void;
  /** A janela ativa é uma planilha: a cor e o negrito valem para as células selecionadas. */
  sheet(): boolean;
  cells(): { selected: boolean; bold: boolean; color: string };
  cellColor(color: string, merge: boolean): void;
  toggleBold(): void;
}

/** Valor de `picked` quando o seletor de cor foi aberto para as células. */
const CELLS = '#cells';

const plain = (s: string) => parseRich(s).map((r) => r.text).join('');

export class GraphBar {
  private curves = document.createElement('select');
  private swatch = button('swatch', 'Cor da curva');
  private chip = document.createElement('i');
  private boldBtn = button('bold-btn', withShortcut('Negrito nas células selecionadas', 'CmdOrCtrl+B', WHERE), 'N');
  private smaller = button('font-step', 'Diminuir a fonte do gráfico', 'A−');
  private bigger = button('font-step', 'Aumentar a fonte do gráfico', 'A+');
  private size = document.createElement('input');
  private picker: ColorPicker | null = null;
  /** Curva para a qual o seletor foi aberto. */
  private picked: string | null = null;

  constructor(root: HTMLElement, private host: GraphBarHost) {
    this.curves.title = 'Curva a colorir (também se escolhe clicando nela no gráfico)';
    this.curves.addEventListener('change', () => { host.pick(this.curves.value); this.curves.blur(); });
    const letter = document.createElement('span');
    letter.textContent = 'A';
    this.swatch.append(letter, this.chip);
    this.swatch.addEventListener('click', () => (openColorPickerFor(this.swatch) ? closeColorPicker() : this.open()));
    this.boldBtn.addEventListener('click', () => this.host.toggleBold());

    this.size.type = 'text';
    this.size.className = 'font-size';
    this.size.title = 'Tamanho base da fonte do gráfico, em px (os outros textos acompanham)';
    this.size.setAttribute('aria-label', 'Tamanho da fonte');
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
      l.series.map((s: Series) => ({ id: s.id, label: `${layers.length > 1 ? `${li + 1} · ` : ''}${plain(s.name) || 'sem nome'}` })));
    const shown = JSON.stringify(options);
    if (this.curves.dataset.shown !== shown) {
      this.curves.dataset.shown = shown;
      this.curves.replaceChildren(...(options.length ? options : [{ id: '', label: 'sem curvas' }]).map((o) => new Option(o.label, o.id)));
    }
    const s = layers.flatMap((l) => l.series).find((q) => q.id === id);
    const sheet = this.host.sheet();
    const cells = this.host.cells();
    if (sheet) {
      // planilha: a cor e o negrito valem para as células selecionadas
      this.curves.dataset.shown = '';
      this.curves.replaceChildren(new Option('células selecionadas', ''));
      this.curves.value = '';
      this.curves.disabled = true;
      this.swatch.title = 'Cor do texto das células selecionadas';
      this.chip.style.background = cells.color;
    } else {
      this.curves.value = id ?? '';
      this.curves.disabled = !s;
      this.swatch.title = 'Cor da curva';
      this.chip.style.background = s ? s.color : 'transparent';
    }
    this.swatch.setAttribute('aria-label', this.swatch.title);
    this.swatch.disabled = sheet ? !cells.selected : !s;
    this.boldBtn.disabled = !sheet || !cells.selected;
    this.boldBtn.classList.toggle('on', sheet && cells.bold);
    this.boldBtn.setAttribute('aria-pressed', String(sheet && cells.bold));
    this.size.disabled = this.smaller.disabled = this.bigger.disabled = !g;
    // não troca o que está sendo digitado
    if (document.activeElement !== this.size || !this.size.value || !g) this.size.value = g ? localNumber(String(Math.round(g.fontSize * 10) / 10)) : '';
    if (this.picker && openColorPickerFor(this.swatch) === this.picker) {
      if (sheet && this.picked === CELLS && cells.selected) this.picker.setValue(cells.color);
      else if (!sheet && s && s.id === this.picked) this.picker.setValue(s.color);
      else this.picker.close();
    }
  }

  private typed(): void {
    const g = this.host.graph();
    if (!g) return;
    const v = readNumber(this.size.value);
    const ok = v !== null && v >= MIN_FONT && v <= MAX_FONT;
    if (!ok) this.host.status(`Tamanho de fonte entre ${MIN_FONT} e ${MAX_FONT}.`);
    // Enter seguido de “change”: o texto mostrado (arredondado) não conta como mudança
    this.size.value = '';
    if (ok && v !== Math.round(g.fontSize * 10) / 10) this.host.fontSize(v);
    this.sync();
  }

  private step(by: number): void {
    const g = this.host.graph();
    if (!g) return;
    this.size.value = '';
    this.host.fontSize(Math.round(g.fontSize) + by);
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
    const s = g && allLayers(g).flatMap((l) => l.series).find((q) => q.id === this.host.curve());
    if (!s) return;
    this.picked = s.id;
    this.picker = openColorPicker(this.swatch, { value: s.color, onChange: (c, merge) => this.host.color(c, merge) });
  }
}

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
