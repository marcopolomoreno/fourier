import { describe, expect, it } from 'vitest';
import {
  BRIGHT_COLORS, cmykToRgb, codeCopy, codeText, COLOR_GRID, hexToRgb, hslToRgb, hsvToRgb, parseCode,
  rgbToCmyk, rgbToHex, rgbToHsl, rgbToHsv, type CodeKind,
} from '../../src/core/color';
import type { RGB } from '../../src/core/colormap';

describe('conversões de cor', () => {
  it('HEX com três ou seis dígitos', () => {
    expect(hexToRgb('#1F4fd1')).toEqual([31, 79, 209]);
    expect(hexToRgb('f80')).toEqual([255, 136, 0]);
    expect(hexToRgb('#12345')).toBeNull();
    expect(hexToRgb('red')).toBeNull();
    expect(rgbToHex([31, 79, 209])).toBe('#1f4fd1');
  });

  it('valores conhecidos', () => {
    expect(rgbToHsv([255, 0, 0])).toEqual([0, 1, 1]);
    expect(rgbToHsl([0, 0, 255])).toEqual([240, 1, 0.5]);
    expect(rgbToCmyk([255, 255, 0])).toEqual([0, 0, 1, 0]);
    expect(rgbToCmyk([0, 0, 0])).toEqual([0, 0, 0, 1]);
    expect(hsvToRgb([120, 1, 0.5])).toEqual([0, 128, 0]);
    expect(hslToRgb([-120, 1, 0.5])).toEqual([0, 0, 255]);
  });

  it('ida e volta em todas as cores da grade', () => {
    for (const hex of [...BRIGHT_COLORS, ...COLOR_GRID.flat()]) {
      const rgb = hexToRgb(hex)!;
      expect(hsvToRgb(rgbToHsv(rgb))).toEqual(rgb);
      expect(hslToRgb(rgbToHsl(rgb))).toEqual(rgb);
      expect(cmykToRgb(rgbToCmyk(rgb))).toEqual(rgb);
    }
  });

  it('a grade tem doze colunas', () => {
    expect(BRIGHT_COLORS).toHaveLength(12);
    expect(COLOR_GRID).toHaveLength(10);
    for (const row of COLOR_GRID) expect(row).toHaveLength(12);
  });
});

describe('códigos escritos', () => {
  const blue: RGB = [31, 79, 209];

  it('como aparecem e como são copiados', () => {
    expect(codeText('hex', blue)).toBe('#1F4FD1');
    expect(codeText('rgb', blue)).toBe('31, 79, 209');
    expect(codeText('unit', blue)).toBe('0.122, 0.310, 0.820');
    expect(codeText('hsl', blue)).toBe('224°, 74%, 47%');
    expect(codeText('hsv', blue)).toBe('224°, 85%, 82%');
    expect(codeText('cmyk', blue)).toBe('85%, 62%, 0%, 18%');
    expect(codeCopy('rgb', blue)).toBe('rgb(31, 79, 209)');
    expect(codeCopy('hsl', blue)).toBe('hsl(224, 74%, 47%)');
    expect(codeCopy('hex', blue)).toBe('#1F4FD1');
  });

  it('o que se mostra e o que se copia são lidos de volta (a menos do arredondamento)', () => {
    for (const kind of ['hex', 'rgb', 'unit', 'hsl', 'hsv', 'cmyk'] as CodeKind[]) {
      for (const text of [codeText(kind, blue), codeCopy(kind, blue)]) {
        parseCode(kind, text)!.forEach((v, i) => expect(Math.abs(v - blue[i])).toBeLessThanOrEqual(2));
      }
    }
  });

  it('aceita separadores variados, e vírgula decimal quando separa com ponto e vírgula', () => {
    expect(parseCode('rgb', '31 79 209')).toEqual(blue);
    expect(parseCode('rgb', 'RGB(31,79,209)')).toEqual(blue);
    expect(parseCode('unit', '0,5; 0; 1')).toEqual([128, 0, 255]);
  });

  it('recusa o que está fora da faixa ou incompleto', () => {
    expect(parseCode('rgb', '256, 0, 0')).toBeNull();
    expect(parseCode('rgb', '1, 2')).toBeNull();
    expect(parseCode('unit', '31, 79, 209')).toBeNull();
    expect(parseCode('cmyk', '0, 0, 0')).toBeNull();
    expect(parseCode('hsv', 'a, b, c')).toBeNull();
    expect(parseCode('hex', '')).toBeNull();
  });
});
