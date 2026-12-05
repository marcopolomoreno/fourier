import { beforeEach, describe, expect, test } from 'vitest';
import { parseNumber } from '../../src/core/importer';
import { readNumber } from '../../src/ui/dialogs';
import { rawValue } from '../../src/ui/formstate';
import { formatValue } from '../../src/ui/grid';
import { chooseDecimal, chosenDecimal, localNumber, resetPrefs } from '../../src/ui/prefs';
import { fmtNum, tableTsv } from '../../src/ui/report';

// Node não tem localStorage: um de mentira basta
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};

describe('separador decimal', () => {
  // primeiro: antes de qualquer escolha
  test('sem escolha, os números saem com ponto', () => {
    expect(chosenDecimal()).toBeNull();
    expect(localNumber('3.14')).toBe('3.14');
  });

  describe('vírgula', () => {
    beforeEach(() => chooseDecimal(','));

    test('a escolha fica guardada e sobrevive a restaurar os diálogos', () => {
      resetPrefs();
      expect(mem.get('fourier.decimal')).toBe(',');
      expect(chosenDecimal()).toBe(',');
    });

    test('planilha, relatórios e campos numéricos', () => {
      expect(formatValue(3.5)).toBe('3,5');
      expect(formatValue(1.5e-7)).toBe('1,5e-7');
      expect(formatValue(12)).toBe('12');
      expect(formatValue(NaN)).toBe('');
      expect(fmtNum(0.25)).toBe('0,25');
      expect(fmtNum('v1.2')).toBe('v1.2'); // texto não é mexido
      expect(tableTsv({ header: ['a.u.', 'b'], rows: [[1.5, 'x.y']] })).toBe('a.u.\tb\n1,5\tx.y\n');
      expect(rawValue({ kind: 'number', key: 'k', label: 'K', value: -0.5 })).toBe('-0,5');
    });

    test('o que é escrito com vírgula é lido de volta', () => {
      for (const v of [3.5, -0.125, 1.5e-7, 12]) {
        expect(readNumber(formatValue(v))).toBe(v);
        expect(parseNumber(localNumber(String(v)), ',')).toBe(v);
      }
    });
  });

  test('de volta ao ponto', () => {
    chooseDecimal('.');
    expect(formatValue(3.5)).toBe('3.5');
    expect(readNumber('3,5')).toBe(3.5);
  });
});
