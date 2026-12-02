/**
 * Formato .fpj: JSON versionado do projeto. Células vazias (NaN) viram null no JSON.
 */
import type { Project } from './project';

export const FORMAT = 'fourier-project';
export const VERSION = 1;

export function serialize(p: Project): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, ...p }, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v));
}

export function parseProject(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('o arquivo não é um projeto do Fourier (JSON inválido)');
  }
  const d = data as { format?: string; version?: number; items?: unknown[]; nextId?: number };
  if (d.format !== FORMAT || !Array.isArray(d.items)) throw new Error('o arquivo não é um projeto do Fourier');
  if ((d.version ?? 0) > VERSION) throw new Error('o projeto foi salvo por uma versão mais nova do Fourier');
  const p = { items: d.items, nextId: d.nextId ?? 1 } as Project;
  for (const it of p.items) {
    if (it.kind === 'sheet') for (const c of it.columns) c.values = c.values.map((v) => (v === null ? NaN : v));
    if (it.kind === 'graph') {
      for (const l of it.graph.layers) {
        for (const ax of [l.xAxis, l.yAxis]) for (const k of ['min', 'max', 'step'] as const) if (ax[k] === undefined) ax[k] = null;
        for (const s of l.series) if (s.data) { s.data.x = s.data.x.map((v) => v ?? NaN); s.data.y = s.data.y.map((v) => v ?? NaN); }
      }
    }
  }
  return p;
}
