import { beforeEach, describe, expect, test } from 'vitest';
import type { Field } from '../../src/ui/dialogs';
import { recallFields, rememberValues, resetPrefs } from '../../src/ui/prefs';

// Node não tem localStorage: um de mentira basta
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};

const fields = (): Field[] => [
  { kind: 'select', key: 'win', label: 'Janela', value: 'retangular', options: [['retangular', 'R'], ['hann', 'H']] },
  { kind: 'check', key: 'mean', label: 'DC', value: true },
  { kind: 'number', key: 'lag', label: 'Atraso', value: null },
];

describe('escolhas lembradas dos diálogos', () => {
  beforeEach(() => mem.clear());

  test('sem nada guardado, valem os padrões', () => {
    expect(recallFields('fft', fields(), ['win', 'mean'])).toEqual(fields());
  });

  test('o que foi escolhido volta na vez seguinte, só para as chaves declaradas', () => {
    rememberValues('fft', { win: 'hann', mean: false, lag: 5 }, ['win', 'mean']);
    const f = recallFields('fft', fields(), ['win', 'mean', 'lag']);
    expect(f.map((x) => ('value' in x ? x.value : null))).toEqual(['hann', false, null]);
  });

  test('cada diálogo tem as suas; valor que não existe mais é ignorado', () => {
    rememberValues('fft', { win: 'hann' }, ['win']);
    expect(recallFields('hist', fields(), ['win'])).toEqual(fields());
    rememberValues('fft', { win: 'sumiu' }, ['win']);
    expect((recallFields('fft', fields(), ['win'])[0] as { value: string }).value).toBe('retangular');
  });

  test('restaurar apaga tudo', () => {
    rememberValues('fft', { mean: false }, ['mean']);
    resetPrefs();
    expect(recallFields('fft', fields(), ['mean'])).toEqual(fields());
  });
});
