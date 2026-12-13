import { describe, expect, test } from 'vitest';
import { centered, convolve, derivative, integrate, signal } from '../../src/core/calculus';

const close = (got: ArrayLike<number>, want: number[], digits = 10) => {
  expect(got.length).toBe(want.length);
  want.forEach((v, i) => (Number.isNaN(v) ? expect(got[i]).toBeNaN() : expect(got[i]).toBeCloseTo(v, digits)));
};

describe('derivada', () => {
  // passo variável: a parábola é exata em todos os pontos, inclusive nas pontas
  const x = [0, 0.5, 2, 2.25, 4, 7];
  const y = x.map((v) => 3 * v * v - 2 * v + 1);

  test('primeira e segunda ordem de uma parábola', () => {
    close(derivative(x, y), x.map((v) => 6 * v - 2));
    close(derivative(x, y, 2), x.map(() => 6));
  });

  test('x decrescente dá a mesma derivada', () => {
    close(derivative([...x].reverse(), [...y].reverse()), [...x].reverse().map((v) => 6 * v - 2));
  });

  test('célula vazia fica vazia e não estraga as vizinhas', () => {
    const holed = y.map((v, i) => (i === 2 ? NaN : v));
    close(derivative(x, holed), x.map((v, i) => (i === 2 ? NaN : 6 * v - 2)));
  });

  test('x repetido ou fora de ordem é erro', () => {
    expect(() => derivative([0, 1, 1, 2], [1, 2, 3, 4])).toThrow(/linha 3/);
    expect(() => derivative([0, 2, 1], [1, 2, 3])).toThrow(/crescente/);
  });
});

describe('integral', () => {
  test('uma reta: trapézios exatos, com o acumulado em cada linha', () => {
    const r = integrate([0, 1, 3, 4], [1, 3, 7, 9]);
    expect(r.area).toBeCloseTo(20, 12);
    close(r.cumulative, [0, 2, 12, 20]);
    expect([r.from, r.to, r.n]).toEqual([0, 4, 4]);
  });

  test('área com sinal e área absoluta quando a curva cruza o zero', () => {
    const r = integrate([0, 2], [-1, 1]);
    expect(r.area).toBeCloseTo(0, 12);
    expect(r.absArea).toBeCloseTo(1, 12);
  });

  test('limites em x e linha de base entre os extremos', () => {
    const x = [0, 1, 2, 3, 4];
    const fundo = x.map((v) => 2 + 0.5 * v);
    const pico = fundo.map((v, i) => v + (i === 2 ? 4 : 0));
    expect(integrate(x, pico, { baseline: 'line' }).area).toBeCloseTo(4, 12);
    const r = integrate(x, pico, { from: 1, to: 3, baseline: 'line' });
    expect(r.area).toBeCloseTo(4, 12);
    close(r.cumulative, [NaN, 0, 2, 4, NaN]);
  });

  test('intervalo sem pontos é erro', () => {
    expect(() => integrate([0, 1, 2], [1, 1, 1], { from: 1.5 })).toThrow(/2 pontos/);
  });
});

describe('convolução', () => {
  test('completa e o trecho centrado', () => {
    const full = convolve([1, 2, 3], [0, 1, 0.5]);
    close(full, [0, 1, 2.5, 4, 1.5]);
    close(centered(full, 3, 3), [1, 2.5, 4]);
  });

  test('a FFT, para sinais grandes, concorda com a soma direta', () => {
    const a = Array.from({ length: 2500 }, (_, i) => Math.sin(i / 7));
    const b = Array.from({ length: 2000 }, (_, i) => Math.exp(-i / 50));
    const got = convolve(a, b);
    for (const n of [0, 1, 999, 2500, 4498]) {
      let sum = 0;
      for (let k = Math.max(0, n - b.length + 1); k <= Math.min(n, a.length - 1); k++) sum += a[k] * b[n - k];
      expect(got[n]).toBeCloseTo(sum, 8);
    }
  });

  test('células vazias só no fim', () => {
    expect(signal([1, 2, NaN, NaN])).toEqual([1, 2]);
    expect(() => signal([1, NaN, 2])).toThrow(/linha 2/);
  });
});
