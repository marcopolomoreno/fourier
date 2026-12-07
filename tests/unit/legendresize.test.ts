import { describe, expect, test } from 'vitest';
import { legendResize } from '../../src/plot/render';

const r = { x: 100, y: 50, w: 120, h: 60 };

describe('redimensionar a legenda', () => {
  test('canto de baixo à direita: o de cima à esquerda fica no lugar', () => {
    // arrasto ao longo da diagonal, metade do bloco: fator 1,5
    expect(legendResize(r, 'se', 60, 30, 12)).toEqual({ x: 100, y: 50, size: 18 });
  });

  test('canto de cima à esquerda: o de baixo à direita fica no lugar', () => {
    expect(legendResize(r, 'nw', 60, 30, 12)).toEqual({ x: 160, y: 80, size: 6 });
  });

  test('cantos de cima à direita e de baixo à esquerda', () => {
    expect(legendResize(r, 'ne', 60, -30, 10)).toEqual({ x: 100, y: 20, size: 15 });
    expect(legendResize(r, 'sw', -60, 30, 10)).toEqual({ x: 40, y: 50, size: 15 });
  });

  test('arrasto atravessado à diagonal conta só a parte ao longo dela', () => {
    expect(legendResize(r, 'se', 30, -60, 12).size).toBe(12);
  });

  test('fonte entre 4 e 72 px, de meio em meio', () => {
    expect(legendResize(r, 'se', -500, -500, 12).size).toBe(4);
    expect(legendResize(r, 'se', 5000, 5000, 12).size).toBe(72);
    expect(legendResize(r, 'se', 7, 0, 12).size % 0.5).toBe(0);
  });
});
