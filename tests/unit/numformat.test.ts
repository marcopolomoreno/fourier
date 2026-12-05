import { describe, expect, test } from 'vitest';
import { parseProject, serialize } from '../../src/core/fpj';
import { writeNumber } from '../../src/core/numformat';
import { newProject, newSheet, type Sheet } from '../../src/core/project';

describe('formato dos números da coluna', () => {
  const dec = (v: number, digits: number) => writeNumber(v, { kind: 'decimals', digits });
  const sig = (v: number, digits: number) => writeNumber(v, { kind: 'significant', digits });

  test('casas decimais', () => {
    expect(dec(-4.800000000000001, 1)).toBe('-4.8');
    expect(dec(3.14159, 2)).toBe('3.14');
    expect(dec(5, 2)).toBe('5.00');
    expect(dec(2.6, 0)).toBe('3');
    expect(dec(0.0001, 2)).toBe('0.00');
    expect(dec(-0.0001, 2)).toBe('0.00');
    expect(dec(-0.4, 0)).toBe('0');
    expect(dec(1.5e15, 1)).toBe('1.5e+15');
  });

  test('algarismos significativos', () => {
    expect(sig(3.14159, 2)).toBe('3.1');
    expect(sig(1234, 2)).toBe('1200');
    expect(sig(1, 2)).toBe('1.0');
    expect(sig(9.96, 2)).toBe('10');
    expect(sig(-0.000123456, 2)).toBe('-0.00012');
    expect(sig(0.0000123456, 2)).toBe('1.2e-5');
    expect(sig(6.022e23, 3)).toBe('6.02e+23');
    expect(sig(0, 3)).toBe('0.00');
  });

  test('dígitos fora da faixa (arquivo editado à mão) não dão erro', () => {
    expect(sig(3.14159, 0)).toBe('3');
    expect(dec(1, 500)).toBe('1.000000000000000');
    expect(dec(1.4, Number.NaN)).toBe('1');
  });

  test('o formato é guardado no .fpj, e o valor continua inteiro', () => {
    const p = newProject();
    const s = newSheet(p, 'S');
    s.columns[0].values = [1 / 3];
    s.columns[0].format = { kind: 'decimals', digits: 2 };
    p.items.push(s);
    const col = (parseProject(serialize(p)).items[0] as Sheet).columns[0];
    expect(col.format).toEqual({ kind: 'decimals', digits: 2 });
    expect(col.values).toEqual([1 / 3]);
  });
});
