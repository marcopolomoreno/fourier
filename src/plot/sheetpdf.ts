/**
 * Planilha em PDF: uma tabela em páginas A4 (retrato ou paisagem), com o cabeçalho repetido em cada
 * página. Os números saem como a planilha os mostra (casas decimais, algarismos significativos,
 * separador decimal). Se as colunas não cabem na largura da folha, elas se repartem em faixas de
 * colunas: primeiro todas as linhas da faixa da esquerda, depois as da próxima. Sem DOM.
 */
import { cell, rowCount, type Sheet } from '../core/project';
import type { NumberFormat } from '../core/numformat';
import { richWidth, drawRich } from './draw';
import type { Font } from './painter';
import { PdfPainter } from './pdf';
import { _t } from '../core/i18n';

export interface SheetPdfOptions {
  /** Linhas de grade entre as células; sem elas, só o filete sob o cabeçalho e a moldura. */
  grid: boolean;
  /** Coluna com o número de cada linha, como na planilha. */
  rowNumbers: boolean;
  orientation: 'auto' | 'portrait' | 'landscape';
  /** Como um número é escrito (o da planilha na tela). */
  format: (v: number, f?: NumberFormat) => string;
}

export const DEFAULT_SHEET_PDF: Pick<SheetPdfOptions, 'grid' | 'rowNumbers' | 'orientation'> = { grid: true, rowNumbers: false, orientation: 'auto' };

// A4 em px do painter (1 px = 0,75 pt)
const A4_W = 595.28 / 0.75, A4_H = 841.89 / 0.75;
const MARGIN = 48, FOOT = 28;
const FS = 12, ROW_H = 20, PAD = 8, MIN_COL = 44;
const FONT: Font = { family: 'Arial', size: FS };
const BOLD: Font = { ...FONT, bold: true };
const SMALL: Font = { family: 'Arial', size: 10 };
const HEAD_FILL = '#f9f9c5', LINE = '#9a9a9a', FRAME = '#000000', TEXT = '#000000', DIM = '#666666';

interface Cell { t: string; color?: string; bold?: boolean }
interface Col { head: string[]; cells: Cell[]; left: boolean; w: number }

/** Colunas já com o texto de cada célula e a largura que o conteúdo pede. */
function layoutColumns(sheet: Sheet, o: SheetPdfOptions, rows: number): { cols: Col[]; headLines: number } {
  const probe = new PdfPainter(10, 10); // só para medir
  const cols: Col[] = sheet.columns.map((c) => {
    // o nome curto (A, B…) só aparece quando a coluna não tem nome longo nem unidade
    const head = [c.longName.trim(), c.units.trim()].filter(Boolean);
    if (!head.length) head.push(c.name);
    const cells: Cell[] = [];
    let left = false;
    for (let r = 0; r < rows; r++) {
      const v = cell(c, r);
      const st = c.styles?.[r];
      const t = c.text?.[r] && Number.isNaN(v) ? c.text[r] : Number.isNaN(v) ? '' : o.format(v, c.format);
      if (c.text?.[r] && Number.isNaN(v)) left = true;
      cells.push({ t, ...(st?.color ? { color: st.color } : {}), ...(st?.bold ? { bold: true } : {}) });
    }
    const w = Math.max(...head.map((h) => richWidth(probe, h, BOLD)), ...cells.map((x) => probe.measure(x.t, x.bold ? BOLD : FONT)), 0);
    return { head, cells, left, w: Math.max(MIN_COL, Math.ceil(w) + 2 * PAD) };
  });
  return { cols, headLines: Math.max(1, ...cols.map((c) => c.head.length)) };
}

/** Quebra as colunas em faixas que cabem em `avail` px (uma coluna mais larga que a folha fica sozinha). */
function bands(widths: number[], avail: number): number[][] {
  const out: number[][] = [];
  let cur: number[] = [], used = 0;
  widths.forEach((w, i) => {
    if (cur.length && used + w > avail) { out.push(cur); cur = []; used = 0; }
    cur.push(i);
    used += w;
  });
  if (cur.length || !out.length) out.push(cur);
  return out;
}

/** O PDF da planilha, pronto para `toBytes()`. */
export function sheetToPdf(sheet: Sheet, o: SheetPdfOptions): PdfPainter {
  const rows = rowCount(sheet);
  const { cols, headLines } = layoutColumns(sheet, o, rows);
  const rowNoW = o.rowNumbers ? Math.max(MIN_COL, String(rows).length * FS * 0.62 + 2 * PAD) : 0;
  const total = rowNoW + cols.reduce((s, c) => s + c.w, 0);
  const portraitAvail = A4_W - 2 * MARGIN;
  const landscape = o.orientation === 'landscape' || (o.orientation === 'auto' && total > portraitAvail);
  const W = landscape ? A4_H : A4_W, H = landscape ? A4_W : A4_H;
  const avail = W - 2 * MARGIN;

  const headH = headLines * ROW_H;
  const perPage = Math.max(1, Math.floor((H - 2 * MARGIN - FOOT - headH) / ROW_H));
  const groups = bands(cols.map((c) => c.w), avail - rowNoW);
  const rowPages = Math.max(1, Math.ceil(rows / perPage));
  const pages = groups.length * rowPages;

  const p = new PdfPainter(W, H);
  const stroke = (color: string, width: number) => ({ color, width });
  let n = 0;
  for (const group of groups) {
    for (let rp = 0; rp < rowPages; rp++) {
      if (n++ > 0) p.newPage();
      const r0 = rp * perPage, r1 = Math.min(rows, r0 + perPage);
      const widths = group.map((i) => Math.min(cols[i].w, avail - rowNoW));
      const tw = rowNoW + widths.reduce((s, w) => s + w, 0);
      const x0 = MARGIN, y0 = MARGIN;
      const bodyH = (r1 - r0) * ROW_H;
      const xs: number[] = [];
      let x = x0 + rowNoW;
      for (const w of widths) { xs.push(x); x += w; }

      // cabeçalho
      p.rect(x0, y0, tw, headH, HEAD_FILL, null);
      const baseline = (top: number) => top + ROW_H / 2 + FS * 0.35;
      group.forEach((ci, k) => {
        const lines = cols[ci].head;
        const off = ((headLines - lines.length) * ROW_H) / 2; // centrada na altura do cabeçalho
        lines.forEach((h, li) => {
          const font = li === 0 ? BOLD : { ...BOLD, bold: false };
          const by = baseline(y0 + off + li * ROW_H);
          if (richWidth(p, h, font) > widths[k] - 2) { p.clip(xs[k], y0, widths[k], headH); drawRich(p, h, xs[k] + 2, by, font, TEXT); p.unclip(); }
          else drawRich(p, h, xs[k] + widths[k] / 2, by, font, li === 0 ? TEXT : DIM, 'center');
        });
      });

      // células
      for (let r = r0; r < r1; r++) {
        const top = y0 + headH + (r - r0) * ROW_H;
        if (o.rowNumbers) p.text(String(r + 1), x0 + rowNoW - PAD - p.measure(String(r + 1), FONT), baseline(top), FONT, DIM);
        group.forEach((ci, k) => {
          const { t, color, bold } = cols[ci].cells[r];
          if (!t) return;
          const font = bold ? BOLD : FONT;
          const tw = p.measure(t, font);
          const fits = tw <= widths[k] - 2 * PAD;
          if (!fits) p.clip(xs[k], top, widths[k], ROW_H);
          const tx = cols[ci].left || !fits ? xs[k] + PAD : xs[k] + widths[k] - PAD - tw;
          p.text(t, tx, baseline(top), font, color ?? TEXT);
          if (!fits) p.unclip();
        });
      }

      // linhas
      const bottom = y0 + headH + bodyH;
      if (o.grid) {
        const g = stroke(LINE, 0.5);
        for (let r = 1; r < r1 - r0; r++) p.polyline([x0, y0 + headH + r * ROW_H, x0 + tw, y0 + headH + r * ROW_H], g);
        for (let k = 1; k < group.length; k++) p.polyline([xs[k], y0, xs[k], bottom], g);
        if (o.rowNumbers) p.polyline([x0 + rowNoW, y0, x0 + rowNoW, bottom], g);
      }
      p.polyline([x0, y0 + headH, x0 + tw, y0 + headH], stroke(FRAME, 0.8));
      p.rect(x0, y0, tw, headH + bodyH, null, stroke(FRAME, 1));

      // rodapé
      const fy = H - MARGIN + 6;
      p.text(sheet.name, x0, fy, SMALL, DIM);
      const label = _t('Página {0} de {1}', n, pages);
      p.text(label, x0 + avail - p.measure(label, SMALL), fy, SMALL, DIM);
    }
  }
  return p;
}
