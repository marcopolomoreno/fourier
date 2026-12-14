/**
 * Formato .fpj: JSON versionado do projeto. Células vazias (NaN) viram null no JSON.
 */
import { matrixSheetFromJson, matrixValuesToJson } from './matrix';
import type { Layout, Project, WindowState } from './project';
import { _t } from './i18n';

export const FORMAT = 'fourier-project';
export const VERSION = 1;

export function serialize(p: Project): string {
  // os valores das matrizes (Float64Array) vão como lista, com null nas vazias
  return JSON.stringify({ format: FORMAT, version: VERSION, ...p }, (_k, v) => (
    typeof v === 'number' && !Number.isFinite(v) ? null : v instanceof Float64Array ? matrixValuesToJson(v) : v));
}

export function parseProject(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(_t('o arquivo não é um projeto do Fourier (JSON inválido)'));
  }
  const d = data as { format?: string; version?: number; items?: unknown[]; nextId?: number; layout?: Layout };
  if (d.format !== FORMAT || !Array.isArray(d.items)) throw new Error(_t('o arquivo não é um projeto do Fourier'));
  if ((d.version ?? 0) > VERSION) throw new Error(_t('o projeto foi salvo por uma versão mais nova do Fourier'));
  const p = { items: d.items, nextId: d.nextId ?? 1 } as Project;
  // janelas abertas (opcional: arquivos antigos não têm)
  const l = d.layout;
  if (l && Array.isArray(l.windows)) {
    const ok = (w: WindowState) => typeof w?.id === 'string' && [w.x, w.y, w.w, w.h].every((v) => typeof v === 'number' && Number.isFinite(v));
    p.layout = { windows: l.windows.filter(ok), maximized: !!l.maximized };
  }
  for (const [i, it] of p.items.entries()) {
    if (it.kind === 'matrix') {
      const raw = (Array.isArray(it.sheets) ? it.sheets : []) as unknown as Record<string, unknown>[];
      it.sheets = raw.map((m, k) => matrixSheetFromJson(m, `${it.id}.${k}`));
      if (!it.sheets.length) throw new Error(_t('a matriz {0} do projeto está vazia', it.name ?? i + 1));
    }
    if (it.kind === 'note' && typeof it.text !== 'string') it.text = '';
    if (it.kind === 'sheet') for (const c of it.columns) c.values = c.values.map((v) => (v === null ? NaN : v));
    if (it.kind === 'graph') {
      for (const l of [...it.graph.layers, ...(it.graph.insets ?? [])]) {
        for (const ax of [l.xAxis, l.yAxis, ...(l.y2 ? [l.y2] : []), ...(l.x2 ? [l.x2] : []), ...(l.view3d ? [l.view3d.zAxis] : [])]) for (const k of ['min', 'max', 'step'] as const) if (ax[k] === undefined) ax[k] = null;
        for (const s of l.series) {
          if (!s.data) continue;
          const back = (a: (number | null)[]) => a.map((v) => v ?? NaN);
          s.data.x = back(s.data.x);
          s.data.y = back(s.data.y);
          if (s.data.yErr) s.data.yErr = back(s.data.yErr);
        }
      }
    }
  }
  return p;
}
