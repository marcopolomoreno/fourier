/** Vista de relatório: título, notas e tabelas (com botão para copiar cada uma). */
import type { ReportItem, ReportTable } from '../core/project';
import { localNumber } from './prefs';
import { _t } from '../core/i18n';

export function fmtNum(v: number | string): string {
  if (typeof v === 'string') return v;
  if (!Number.isFinite(v)) return Number.isNaN(v) ? '—' : v > 0 ? '∞' : '−∞';
  if (Number.isInteger(v) && Math.abs(v) < 1e12) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-4 || a >= 1e7)) return localNumber(v.toExponential(6));
  return localNumber(String(Number(v.toPrecision(8))));
}

export function tableTsv(t: ReportTable): string {
  return [t.header, ...t.rows.map((r) => r.map((c) => (typeof c === 'number' ? localNumber(String(c)) : c)))].map((r) => r.join('\t')).join('\n') + '\n';
}

/** Blocos de uma mesma tabela (mesmo cabeçalho) juntos de novo, para copiar de uma vez. */
export function joinTables(tables: ReportTable[]): ReportTable {
  return { header: tables[0]?.header ?? [], rows: tables.flatMap((t) => t.rows) };
}

function copyButton(t: ReportTable): HTMLButtonElement {
  const copy = document.createElement('button');
  copy.className = 'rep-copy';
  copy.textContent = _t('Copiar');
  copy.title = _t('Copiar a tabela (cola no Excel ou numa planilha)');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(tableTsv(t)); copy.textContent = _t('Copiado'); setTimeout(() => (copy.textContent = _t('Copiar')), 1200); }
    catch { copy.textContent = _t('Falhou'); }
  });
  return copy;
}

export function tableElement(t: ReportTable, withCopy = true): HTMLElement {
  const wrap = document.createElement('section');
  wrap.className = 'rep-section';
  const head = document.createElement('div');
  head.className = 'rep-head';
  if (t.title) { const h = document.createElement('h3'); h.textContent = t.title; head.append(h); }
  if (withCopy) head.append(copyButton(t));
  const table = document.createElement('table');
  const tr = document.createElement('tr');
  for (const h of t.header) { const th = document.createElement('th'); th.textContent = h; tr.append(th); }
  const thead = document.createElement('thead');
  thead.append(tr);
  const tbody = document.createElement('tbody');
  for (const row of t.rows) {
    const r = document.createElement('tr');
    row.forEach((c) => {
      const td = document.createElement('td');
      td.textContent = fmtNum(c);
      if (typeof c === 'number') { td.className = 'num'; td.title = localNumber(String(c)); }
      r.append(td);
    });
    tbody.append(r);
  }
  table.append(thead, tbody);
  wrap.append(head, table);
  return wrap;
}

export function renderReport(host: HTMLElement, r: ReportItem): void {
  const frag = document.createDocumentFragment();
  const h = document.createElement('h2');
  h.textContent = r.title;
  frag.append(h);
  for (const n of r.notes) { const p = document.createElement('p'); p.className = 'rep-note'; p.textContent = n; frag.append(p); }
  if (r.sideBySide) {
    const bar = document.createElement('div');
    bar.className = 'rep-head rep-bar';
    bar.append(copyButton(joinTables(r.tables)));
    const blocks = document.createElement('div');
    blocks.className = 'rep-blocks';
    for (const t of r.tables) blocks.append(tableElement(t, false));
    frag.append(bar, blocks);
  } else {
    for (const t of r.tables) frag.append(tableElement(t));
  }
  const page = document.createElement('div');
  page.className = r.sideBySide ? 'rep-page side' : 'rep-page';
  page.append(frag);
  host.replaceChildren(page);
}
