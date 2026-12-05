import { describe, expect, test } from 'vitest';
import { parseProject, serialize } from '../../src/core/fpj';
import { newProject, newSheet, showsSparklines, type Sheet } from '../../src/core/project';
import { sparkline } from '../../src/plot/sparkline';

/** Pontos do caminho, como pares [x, y]. */
const points = (d: string) => [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe('minigráfico', () => {
  test('ocupa a caixa, com o y para cima', () => {
    const s = sparkline([0, 1, 2], [10, 30, 20], 100, 50, 5)!;
    expect(points(s.line)).toEqual([[5, 45], [50, 5], [95, 25]]);
    expect(s).toMatchObject({ count: 3, yMin: 10, yMax: 30, dots: '' });
  });

  test('sem x, vale o número da linha', () => {
    expect(points(sparkline(null, [1, 2, 3], 100, 50, 0)!.line)).toEqual([[0, 50], [50, 25], [100, 0]]);
  });

  test('célula sem número interrompe o traço; ponto sozinho vira marca', () => {
    const s = sparkline(null, [1, 2, NaN, 3, NaN, 4, 5], 100, 50)!;
    expect(s.line.match(/M/g)).toHaveLength(2);
    expect(s.dots.match(/M/g)).toHaveLength(1);
    expect(s.count).toBe(5);
  });

  test('nada a desenhar', () => {
    expect(sparkline(null, [], 100, 50)).toBeNull();
    expect(sparkline(null, [NaN, NaN], 100, 50)).toBeNull();
    expect(sparkline([NaN], [1], 100, 50)).toBeNull();
    expect(sparkline([1], [1, 2], 100, 50)!.count).toBe(1);
  });

  test('coluna constante e ponto único ficam no meio', () => {
    expect(points(sparkline(null, [7, 7], 100, 50, 0)!.line)).toEqual([[0, 25], [100, 25]]);
    expect(sparkline(null, [7], 100, 50)!.dots).toBe('M50 25h0');
  });

  test('coluna longa é reduzida sem perder o pico', () => {
    const y = Array.from({ length: 200_000 }, (_, i) => (i === 123_457 ? 100 : Math.sin(i / 1000)));
    const s = sparkline(null, y, 115, 47)!;
    const p = points(s.line);
    expect(p.length).toBeLessThanOrEqual(4 * 115);
    expect(Math.min(...p.map((q) => q[1]))).toBe(3);
    expect(s.yMax).toBe(100);
  });

  test('x fora de ordem e falhas demais não incham o caminho', () => {
    const n = 100_000;
    const x = Array.from({ length: n }, (_, i) => (i * 7919) % n);
    const s = sparkline(x, x.map((v, i) => (i % 3 ? v : NaN)), 115, 47)!;
    expect(points(s.line).length).toBeLessThanOrEqual(2001);
    expect(s.dots).toBe('');
  });
});

describe('minigráficos na planilha', () => {
  test('vêm ligados, e desligar fica salvo no projeto', () => {
    const p = newProject();
    const a = newSheet(p), b = newSheet(p);
    b.sparklines = false;
    p.items.push(a, b);
    expect((parseProject(serialize(p)).items as Sheet[]).map(showsSparklines)).toEqual([true, false]);
  });
});
