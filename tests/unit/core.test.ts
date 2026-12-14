import { describe, expect, test } from 'vitest';
import { compile, ExprError } from '../../src/core/expr';
import { parseProject, serialize } from '../../src/core/fpj';
import { fft, spectrum } from '../../src/core/fft';
import { linearFit, polyFit } from '../../src/core/fit/linear';
import { modelById, userModel } from '../../src/core/fit/models';
import { nonlinearFit } from '../../src/core/fit/nonlinear';
import { searchStart } from '../../src/core/fit/start';
import { importText, splitUnits } from '../../src/core/importer';
import { evaluateFormula, explorerRows, graphSource, newProject, newSheet, bookTitle, refreshFormulas, sheetsInBook, type GraphItem, type ReportItem } from '../../src/core/project';
import { defaultSeries, newGraph, newInset } from '../../src/plot/model';
import { erf, erfc, faddeeva, lgamma, studentTwoTailed, voigtProfile } from '../../src/core/special';
import { autocorrelation, binsByWidth, crossCorrelation, descriptive, descriptiveTables, histogram, pearson } from '../../src/core/stats';
import { joinTables, tableTsv } from '../../src/ui/report';

/** Ruído pseudoaleatório reprodutível (gaussiano aproximado). */
function noise(seed: number) {
  let s = seed >>> 0;
  const u = () => { s = (s * 1664525 + 1013904223) >>> 0; return (s + 0.5) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

describe('expressões', () => {
  const ev = (s: string, env: Record<string, number> = {}) => compile(s).eval(env);
  test('precedência e associatividade', () => {
    expect(ev('1 + 2*3')).toBe(7);
    expect(ev('2^3^2')).toBe(512);
    expect(ev('-2^2')).toBe(-4);
    expect(ev('2^-1')).toBe(0.5);
    expect(ev('(1+2)*3')).toBe(9);
    expect(ev('10/4/5')).toBeCloseTo(0.5);
  });
  test('funções, constantes e multiplicação implícita', () => {
    expect(ev('sin(pi/2)')).toBeCloseTo(1);
    expect(ev('2x + 1', { x: 3 })).toBe(7);
    expect(ev('ln(exp(2))')).toBeCloseTo(2);
    expect(ev('log(1000)')).toBeCloseTo(3);
    expect(ev('max(1, 5, 3)')).toBe(5);
    expect(ev('A*exp(-x/t)', { A: 2, x: 0, t: 1 })).toBe(2);
  });
  test('variáveis na ordem em que aparecem', () => {
    expect(compile('y0 + A*exp(-(x-xc)^2/(2*w^2))').vars).toEqual(['y0', 'A', 'x', 'xc', 'w']);
    expect(compile('2*pi*f').vars).toEqual(['f']);
  });
  test('erros em português', () => {
    expect(() => compile('sin(')).toThrow(ExprError);
    expect(() => compile('foo(2)')).toThrow(/função desconhecida/);
    expect(() => compile('2 $ 3')).toThrow(/caractere inesperado/);
    expect(() => compile('atan2(1)')).toThrow(/2 argumento/);
  });
});

describe('funções especiais', () => {
  test('gama, erf, t de Student', () => {
    expect(lgamma(5)).toBeCloseTo(Math.log(24), 12);
    expect(lgamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 12);
    expect(erf(0.5)).toBeCloseTo(0.5204998778130465, 14);
    expect(erfc(3)).toBeCloseTo(2.209049699858544e-5, 18);
    // t = 2,228 com 10 g.l. → p = 0,05
    expect(studentTwoTailed(2.228138851986, 10)).toBeCloseTo(0.05, 8);
  });
  test('Faddeeva: valores conhecidos', () => {
    const [re, im] = faddeeva(1, 0);
    expect(re).toBeCloseTo(Math.exp(-1), 12);
    expect(im).toBeCloseTo((2 / Math.sqrt(Math.PI)) * 0.5380795069127684, 12); // função de Dawson
    expect(faddeeva(0, 1 / Math.SQRT2)[0]).toBeCloseTo(Math.exp(0.5) * erfc(1 / Math.SQRT2), 12);
  });
  test('Voigt: convolução numérica, área 1 e limites', () => {
    const wG = 1.3, wL = 0.7;
    const s = wG / (2 * Math.sqrt(2 * Math.LN2)), g = wL / 2;
    for (const x of [0, 0.5, 2, 5]) {
      let sum = 0;
      const h = 2e-3;
      for (let u = -60; u <= 60; u += h) {
        sum += (Math.exp(-(u * u) / (2 * s * s)) / (s * Math.sqrt(2 * Math.PI))) * (g / (Math.PI * ((x - u) ** 2 + g * g))) * h;
      }
      expect(voigtProfile(x, wG, wL)).toBeCloseTo(sum, 4);
    }
    let area = 0;
    for (let x = -2000; x <= 2000; x += 0.01) area += voigtProfile(x, wG, wL) * 0.01;
    expect(area).toBeCloseTo(1, 3);
    expect(voigtProfile(0.3, 1, 1e-14)).toBeCloseTo(voigtProfile(0.3, 1, 0), 10);
  });
});

describe('FFT', () => {
  test('igual à DFT direta, potência de 2 e N qualquer', () => {
    for (const n of [8, 12, 17, 64, 100]) {
      const x = Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3 * i);
      const F = fft(x, null);
      for (let k = 0; k < n; k++) {
        let re = 0, im = 0;
        for (let j = 0; j < n; j++) { re += x[j] * Math.cos((-2 * Math.PI * j * k) / n); im += x[j] * Math.sin((-2 * Math.PI * j * k) / n); }
        expect(F.re[k]).toBeCloseTo(re, 9);
        expect(F.im[k]).toBeCloseTo(im, 9);
      }
      const back = fft(F.re, F.im, true);
      for (let j = 0; j < n; j++) expect(back.re[j]).toBeCloseTo(x[j], 10);
    }
  });
  test('espectro: amplitude e frequência de um cosseno', () => {
    const dt = 0.01, n = 1000, f0 = 5, A = 2.5;
    const t = Array.from({ length: n }, (_, i) => i * dt);
    const y = t.map((ti) => 1 + A * Math.cos(2 * Math.PI * f0 * ti));
    const s = spectrum(t, y);
    let k = 1;
    for (let i = 1; i < s.freq.length; i++) if (s.amplitude[i] > s.amplitude[k]) k = i;
    expect(s.freq[k]).toBeCloseTo(f0, 10);
    expect(s.amplitude[k]).toBeCloseTo(A, 8);
    expect(s.amplitude[0]).toBeCloseTo(1, 8);
    expect(spectrum(t, y, { window: 'hann' }).amplitude[k]).toBeCloseTo(A, 2);
  });
  test('passo não uniforme é recusado', () => {
    expect(() => spectrum([0, 1, 2.5, 3], [1, 2, 3, 4])).toThrow(/igualmente espaçados/);
  });
});

describe('ajustes lineares', () => {
  test('reta: fórmulas fechadas', () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8], y = [2.1, 3.9, 6.2, 7.8, 10.1, 12.2, 13.8, 16.1];
    const f = linearFit(x, y);
    const n = x.length, mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
    let sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); }
    const b = sxy / sxx, a = my - b * mx;
    let ss = 0;
    for (let i = 0; i < n; i++) ss += (y[i] - a - b * x[i]) ** 2;
    const s = Math.sqrt(ss / (n - 2));
    expect(f.params[1].value).toBeCloseTo(b, 12);
    expect(f.params[0].value).toBeCloseTo(a, 12);
    expect(f.params[1].error).toBeCloseTo(s / Math.sqrt(sxx), 12);
    expect(f.params[0].error).toBeCloseTo(s * Math.sqrt(1 / n + (mx * mx) / sxx), 12);
    expect(f.pearsonR).toBeCloseTo(pearson(x, y).r, 12);
    expect(f.dof).toBe(6);
  });
  test('reta ponderada sem escalar os erros: σ_b = 1/√Σw(x − x̄w)²', () => {
    const x = [0, 1, 2, 3, 4], y = [1.1, 2.9, 5.2, 6.8, 9.1], e = [0.1, 0.2, 0.1, 0.3, 0.2];
    const f = linearFit(x, y, { yErr: e, scaleErrors: false });
    const w = e.map((v) => 1 / v ** 2);
    const sw = w.reduce((a, b) => a + b), xw = w.reduce((s, wi, i) => s + wi * x[i], 0) / sw;
    const sxx = w.reduce((s, wi, i) => s + wi * (x[i] - xw) ** 2, 0);
    expect(f.params[1].error).toBeCloseTo(1 / Math.sqrt(sxx), 12);
    expect(f.weighted).toBe(true);
  });
  test('NIST Wampler1: polinômio de grau 5 exato', () => {
    const x = Array.from({ length: 21 }, (_, i) => i);
    const y = x.map((v) => 1 + v + v ** 2 + v ** 3 + v ** 4 + v ** 5);
    const f = polyFit(x, y, 5);
    for (const p of f.params) expect(p.value).toBeCloseTo(1, 7);
  });
  test('pontos com NaN são ignorados', () => {
    const f = linearFit([0, 1, NaN, 3], [1, 3, 5, 7]);
    expect(f.n).toBe(3);
    expect(f.params[1].value).toBeCloseTo(2, 12);
  });
});

describe('ajuste não linear', () => {
  test('NIST Misra1a (valores certificados)', () => {
    const x = [77.6, 114.9, 141.1, 190.8, 239.9, 289.0, 332.8, 378.4, 434.8, 477.3, 536.8, 593.1, 689.1, 760.0];
    const y = [10.07, 14.73, 17.94, 23.93, 29.61, 35.18, 40.02, 44.82, 50.76, 55.05, 61.01, 66.40, 75.47, 81.78];
    const spec = { model: 'Misra1a', formula: '', names: ['b1', 'b2'], f: (xv: number, p: ArrayLike<number>) => p[0] * (1 - Math.exp(-p[1] * xv)) };
    const f = nonlinearFit(spec, x, y, [500, 1e-4]);
    expect(f.params[0].value / 2.3894212918e2).toBeCloseTo(1, 7);
    expect(f.params[1].value / 5.5015643181e-4).toBeCloseTo(1, 7);
    expect(f.params[0].error / 2.7070075241).toBeCloseTo(1, 5);
    expect(f.params[1].error / 7.2668688436e-6).toBeCloseTo(1, 5);
    expect(f.chi2 / 1.2455138894e-1).toBeCloseTo(1, 7);
  });
  test('gaussiana com ruído: recupera os parâmetros com estimativa automática', () => {
    const rnd = noise(7);
    const x = Array.from({ length: 200 }, (_, i) => -10 + i * 0.1);
    const y = x.map((v) => 0.5 + 3 * Math.exp(-((v - 1.2) ** 2) / (2 * 0.8 ** 2)) + 0.05 * rnd());
    const m = modelById('gauss')!;
    const f = nonlinearFit(m, x, y, m.guess(Float64Array.from(x), Float64Array.from(y)));
    const [y0, A, xc, s] = f.params;
    for (const [p, v] of [[y0, 0.5], [A, 3], [xc, 1.2], [s, 0.8]] as const) {
      expect(Math.abs(p.value - v)).toBeLessThan(4 * p.error);
    }
    expect(f.derived.find((d) => d.name === 'FWHM')!.value).toBeCloseTo(0.8 * 2.3548, 1);
    expect(f.r2).toBeGreaterThan(0.99);
  });
  test('Voigt, Lorentz, exponencial e seno amortecido convergem', () => {
    const rnd = noise(3);
    const x = Array.from({ length: 300 }, (_, i) => i * 0.05);
    const cases: [string, number[]][] = [
      ['voigt', [0.1, 5, 7, 1.0, 0.6]],
      ['lorentz', [0.2, 2, 6, 1.5]],
      ['expdec', [1, 4, 3]],
      ['dampedsine', [0, 2, 6, 0.8, 0.5]],
    ];
    for (const [id, truth] of cases) {
      const m = modelById(id)!;
      const y = x.map((v) => m.f(v, truth) + 0.01 * rnd());
      const f = nonlinearFit(m, x, y, m.guess(Float64Array.from(x), Float64Array.from(y)));
      f.params.forEach((p, j) => expect(Math.abs(p.value - truth[j]), `${id} ${p.name}`).toBeLessThan(Math.max(5 * p.error, 1e-6)));
    }
  });
  test('função do usuário e parâmetro fixo', () => {
    const m = userModel('a + b*x^2');
    expect(m.names).toEqual(['a', 'b']);
    const x = [0, 1, 2, 3, 4], y = x.map((v) => 2 + 0.5 * v * v);
    const f = nonlinearFit(m, x, y, [1, 1]);
    expect(f.params[0].value).toBeCloseTo(2, 8);
    expect(f.params[1].value).toBeCloseTo(0.5, 8);
    const g = nonlinearFit(m, x, y, [2, 1], { fixed: [true, false] });
    expect(g.params[0]).toMatchObject({ value: 2, error: 0, fixed: true });
    expect(g.dof).toBe(4);
    expect(() => userModel('a + b')).toThrow(/variável x/);
  });
});

describe('função do usuário: expressão', () => {
  test('a letra da coluna X vale como variável quando não há x', () => {
    const m = userModel('exp(-a*A)*sin(b*A)', ['A', 'tempo']);
    expect(m.variable).toBe('A');
    expect(m.names).toEqual(['a', 'b']);
    expect(userModel('a*tempo + b', ['A', 'tempo']).variable).toBe('tempo');
    expect(userModel('a*X + b', ['A']).variable).toBe('X');
  });
  test('com x na expressão, a letra da coluna é um parâmetro', () => {
    const m = userModel('A*exp(-k*x)*sin(w*x)', ['A']);
    expect(m.variable).toBe('x');
    expect(m.names).toEqual(['A', 'k', 'w']);
  });
  test('“y =” na frente é ignorado e sen é seno', () => {
    for (const e of ['y = a*sen(b*x)', 'f(x) = a*sen(b*x)', 'B=a*sin(b*x)']) {
      const m = userModel(e);
      expect(m.names, e).toEqual(['a', 'b']);
      expect(m.f(Math.PI / 2, [2, 1]), e).toBeCloseTo(2, 12);
    }
  });
  test('mensagens para os enganos comuns', () => {
    expect(() => userModel('exp(-a*A)*sin(b*A)')).toThrow(/variável x/);
    expect(() => userModel('exp(-a*t)', ['A'])).toThrow(/x \(ou A, da coluna X\)/);
    expect(() => userModel('exp(-0.2*x)*sin(3*x)')).toThrow(/troque por letras/);
    expect(() => userModel('exp(-0.2*A)*sin(3*A)', ['A'])).toThrow(/exp\(-a\*A\)/);
    expect(() => userModel('a*e^(-k*x)')).toThrow(/escreva exp/);
    expect(() => userModel('a*sin x')).toThrow(/parênteses/);
    expect(() => userModel('a*exp(-0,2*x)')).toThrow(/separador decimal é o ponto/);
  });
});

describe('função do usuário: valores iniciais automáticos', () => {
  const range = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  const damped = (k: number, w: number) => (x: number) => Math.exp(-k * x) * Math.sin(w * x);
  const solve = (expr: string, x: number[], y: number[], init?: (number | null)[]) => {
    const m = userModel(expr, ['A']);
    return nonlinearFit(m, x, y, searchStart(m, x, y, init ?? m.names.map(() => null)));
  };
  const check = (f: ReturnType<typeof solve>, truth: number[]) => f.params.forEach((p, j) => expect(p.value, p.name).toBeCloseTo(truth[j], 6));

  test('seno amortecido em vários intervalos e frequências', () => {
    for (const [a, b, n, k, w] of [[0, 10, 101, 0.2, 3], [-5, 5, 101, 0.2, 3], [1, 100, 100, 0.2, 3], [0, 10, 201, 0.2, 10], [0, 10, 25, 0.2, 3]]) {
      const x = range(a, b, n);
      check(solve('exp(-a*A)*sin(b*A)', x, x.map(damped(k, w))), [k, w]);
    }
  }, 60_000); // a busca de valores iniciais passa dos 5 s em máquinas modestas
  test('com amplitude, linha de base e fase, na forma mais simples', () => {
    const x = range(-5, 5, 101);
    check(solve('A*exp(-k*x)*sin(w*x)', x, x.map(damped(0.2, 3))), [1, 0.2, 3]);
    check(solve('y0 + A*exp(-x/t)*sin(w*x+p)', x, x.map(damped(0.2, 3))), [0, 1, 5, 3, 0]);
  }, 60_000);
  test('escala de microssegundos', () => {
    const x = range(0, 1e-5, 501);
    const f = solve('A*exp(-k*x)*sin(w*x)', x, x.map(damped(2e5, 3e6)));
    expect(f.params[1].value / 2e5).toBeCloseTo(1, 6);
    expect(f.params[2].value / 3e6).toBeCloseTo(1, 6);
  });
  test('com ruído', () => {
    const rnd = noise(11);
    const x = range(0, 10, 101);
    const y = x.map((v) => damped(0.2, 3)(v) + 0.05 * rnd());
    const f = solve('A*exp(-k*x)*sin(w*x)', x, y);
    f.params.forEach((p, j) => expect(Math.abs(p.value - [1, 0.2, 3][j]), p.name).toBeLessThan(4 * p.error));
  });
  test('o que foi informado é respeitado', () => {
    const x = range(0, 10, 101), y = x.map(damped(0.2, 3));
    const m = userModel('A*exp(-k*x)*sin(w*x)');
    expect(searchStart(m, x, y, [2, 0.5, 2.9])).toEqual([2, 0.5, 2.9]);
    const p = searchStart(m, x, y, [1, null, null], { fixed: [true, false, false] });
    expect(p[0]).toBe(1);
    expect(p[2]).toBeCloseTo(3, 6);
    expect(() => searchStart(m, x, y, [null, 1, 1], { fixed: [true, false, false] })).toThrow(/valor de A/);
  });
});

describe('estatística', () => {
  test('descritiva', () => {
    const d = descriptive([2, 4, 4, 4, 5, 5, 7, 9, NaN]);
    expect(d.n).toBe(8);
    expect(d.missing).toBe(1);
    expect(d.mean).toBe(5);
    expect(d.sd).toBeCloseTo(Math.sqrt(32 / 7), 12);
    expect(d.median).toBe(4.5);
    expect(d.q1).toBe(4);
    expect(d.q3).toBeCloseTo(5.5);
    expect(d.skewness).toBeCloseTo(0.8184875533567997, 10); // DISTORÇÃO do Excel
  });
  test('relatório descritivo: dois blocos, medidas nas linhas, copiados como uma tabela', () => {
    const cols = [{ name: 'A', values: [1, 2, 3, 4, NaN] }, { name: 'B', values: [10, 20, 30, 40, 50] }];
    const t = descriptiveTables(cols);
    expect(t.map((b) => b.title)).toEqual(['Posição', 'Média e dispersão']);
    for (const b of t) {
      expect(b.header).toEqual(['Medida', 'A', 'B']);
      expect(b.rows.length).toBe(7);
    }
    const all = joinTables(t);
    const row = (label: string) => all.rows.find((r) => r[0] === label)!.slice(1);
    expect(row('N')).toEqual([4, 5]);
    expect(row('Vazias')).toEqual([1, 0]);
    expect(row('Média')).toEqual([2.5, 30]);
    expect(row('Máximo')).toEqual([4, 50]);
    expect(tableTsv(all).trimEnd().split('\n').length).toBe(15); // cabeçalho + 14 medidas
    // o campo opcional sobrevive ao .fpj
    const p = newProject();
    p.items.push({ kind: 'report', id: 'p1', name: 'Estatística', title: 't', notes: [], tables: t, sideBySide: true });
    const back = parseProject(serialize(p)).items.at(-1) as ReportItem;
    expect(back.sideBySide).toBe(true);
    expect(back.tables).toEqual(t);
  });
  test('Pearson com valor-p', () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const y = [2, 1, 4, 3, 7, 5, 6, 9, 8, 10];
    const p = pearson(x, y);
    expect(p.r).toBeCloseTo(1 - 72 / 990, 12); // permutação de 1…10: igual ao de Spearman
    const t = p.r * Math.sqrt(8 / (1 - p.r ** 2));
    expect(p.t).toBeCloseTo(t, 10);
    expect(p.p).toBeCloseTo(studentTwoTailed(t, 8), 12);
    expect(p.p).toBeLessThan(0.001);
  });
  test('correlação cruzada: igual à soma direta e acha o atraso', () => {
    const rnd = noise(11);
    const b = Array.from({ length: 200 }, () => rnd());
    const a = b.map((_, i) => (i >= 7 ? b[i - 7] : 0)); // a = b atrasado de 7 amostras
    const c = crossCorrelation(a, b, { removeMean: false, normalization: 'nenhuma' });
    for (const m of [-5, 0, 3, 7, 20]) {
      let s = 0;
      for (let n = 0; n < b.length; n++) if (n + m >= 0 && n + m < a.length) s += a[n + m] * b[n];
      expect(c.values[c.lags.indexOf(m)]).toBeCloseTo(s, 9);
    }
    const k = c.values.indexOf(Math.max(...c.values));
    expect(c.lags[k]).toBe(7);
  });
  test('autocorrelação normalizada vale 1 no atraso zero e é simétrica', () => {
    const x = Array.from({ length: 64 }, (_, i) => Math.sin(i / 3) + i / 50);
    const c = autocorrelation(x, { maxLag: 10 });
    expect(c.lags.length).toBe(21);
    expect(c.values[10]).toBeCloseTo(1, 12);
    expect(c.values[7]).toBeCloseTo(c.values[13], 12);
  });
  test('histograma', () => {
    const h = histogram([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.9], 4);
    expect(Array.from(h.counts)).toEqual([2, 2, 2, 2]);
    expect(h.binWidth).toBeCloseTo(0.975);
  });
  test('histograma pela largura: começa num múltiplo e o último intervalo fica inteiro', () => {
    const data = [3, 480, 500, 990, 1700, 2100];
    const p = binsByWidth(data, 500);
    expect(p).toEqual({ bins: 5, range: [0, 2500] });
    const h = histogram(data, p.bins, p.range);
    expect(h.binWidth).toBe(500);
    expect(Array.from(h.counts)).toEqual([2, 2, 0, 1, 1]);
    // “De” e “Até” dados: o fim passa de “Até” para o intervalo não ficar pela metade
    expect(binsByWidth(data, 1000, 0, 2500)).toEqual({ bins: 3, range: [0, 3000] });
    expect(binsByWidth(data, 500, 0, 2000).bins).toBe(4);
    expect(binsByWidth([-7, 12], 5)).toEqual({ bins: 5, range: [-10, 15] });
    expect(binsByWidth([4, 4, 4], 2)).toEqual({ bins: 1, range: [4, 6] });
  });
  test('histograma pela largura: valores nas bordas não escorregam de intervalo', () => {
    const data = [0.3, 0.4, 0.5, 0.6, 0.7];
    const p = binsByWidth(data, 0.1);
    expect(p.bins).toBe(4);
    const h = histogram(data, p.bins, p.range);
    expect(Array.from(h.counts)).toEqual([1, 1, 1, 2]);
    expect(binsByWidth([0, 2.1], 0.7).bins).toBe(3);
  });
  test('histograma pela largura: pedidos impossíveis', () => {
    expect(() => binsByWidth([1, 2], 0)).toThrow('maior que zero');
    expect(() => binsByWidth([0, 1e6], 1)).toThrow('pequena demais');
    expect(() => binsByWidth([1, 2], 1, 5)).toThrow('não há faixa');
    expect(() => binsByWidth([], 1)).toThrow('não tem valores');
  });
});

describe('importação', () => {
  test('recusa arquivo binário, mas tolera um nulo perdido no fim', () => {
    expect(() => importText('PK\x03\x04' + '\0'.repeat(40) + 'xl/workbook.xml')).toThrow('não é de texto');
    expect(importText('1 2\n3 4\n\0\0').columns[0].values.slice(0, 2)).toEqual([1, 3]);
  });
  test('txt do SimuFísica (espaço, ponto, cabeçalho)', () => {
    const txt = 't theta1 theta2 omega1\n0.0000 1.0000 0.5000 0.0000\n0.0100 0.9995 0.5003 -0.0981\n0.0200 0.9980 0.5012 -0.1960\n';
    const r = importText(txt);
    expect(r.delimiter).toBe('espacos');
    expect(r.decimal).toBe('.');
    expect(r.headerLines).toBe(1);
    expect(r.columns.map((c) => c.name)).toEqual(['t', 'theta1', 'theta2', 'omega1']);
    expect(r.columns[3].values).toEqual([0, -0.0981, -0.196]);
  });
  test('csv do SimuFísica (ponto e vírgula, vírgula decimal)', () => {
    const csv = 't;x1;y1\r\n0;1,5;-0,25\r\n0,01;1,4999;-0,2512\r\n';
    const r = importText(csv);
    expect(r.delimiter).toBe(';');
    expect(r.decimal).toBe(',');
    expect(r.columns[1].values).toEqual([1.5, 1.4999]);
  });
  test('vírgula decimal separada por espaços não confunde o separador', () => {
    const r = importText('1,5 2,25\n3,5 4,75\n');
    expect(r.delimiter).toBe('espacos');
    expect(r.columns[1].values).toEqual([2.25, 4.75]);
  });
  test('csv americano com aspas, tabulação, unidades e comentários', () => {
    const r = importText('# comentário\n"time","signal, a.u."\n"s","V"\n1,2.5\n2,3e-3\n');
    expect(r.delimiter).toBe(',');
    expect(r.headerLines).toBe(2);
    expect(r.columns[1]).toMatchObject({ name: 'signal, a.u.', units: 'V', values: [2.5, 0.003] });
    const t = importText('a\tb\n1\t\n3\t4\n');
    expect(t.columns[1].values).toEqual([NaN, 4]);
  });
  test('coluna de texto vira rótulos; nome com unidade', () => {
    const r = importText('amostra valor\nA 1.5\nB 2.5\n');
    expect(r.columns[0].text).toEqual(['A', 'B']);
    expect(splitUnits('t (s)')).toEqual({ name: 't', units: 's' });
    expect(splitUnits('I [mW/cm²]')).toEqual({ name: 'I', units: 'mW/cm²' });
  });
});

describe('fórmula com i', () => {
  test('i^2 numa planilha vazia preenche 1, 4, 9…; com dados, segue as linhas da planilha', () => {
    const s = newSheet(newProject(), 'P', 2);
    const v = evaluateFormula(s, 'i^2');
    expect(v.slice(0, 4)).toEqual([1, 4, 9, 16]);
    expect(v).toHaveLength(100);
    s.columns[0].values = [7, 8, 9];
    expect(evaluateFormula(s, 'i^2')).toEqual([1, 4, 9]);
  });
});

describe('recálculo automático', () => {
  test('refaz colunas dependentes e preserva fórmulas só com i ou autorreferentes', () => {
    const s = newSheet(newProject(), 'P', 4);
    s.columns[0].values = [1, 2, 3];
    s.columns[1].formula = '2*A + 1';
    s.columns[1].values = evaluateFormula(s, '2*A + 1');
    s.columns[2].formula = 'i/10';
    s.columns[2].values = evaluateFormula(s, 'i/10', 5);
    s.columns[3].formula = 'D*2';
    s.columns[3].values = [1, 1];
    s.columns[0].values = [1, 5, 3, 4];
    expect(refreshFormulas(s)).toBe(true);
    expect(s.columns[1].values).toEqual([3, 11, 7, 9]);
    expect(s.columns[2].values).toHaveLength(5);
    expect(s.columns[3].values).toEqual([1, 1]);
    expect(refreshFormulas(s)).toBe(false);
  });
});

const grafico = (id: string, sheet: string | null): GraphItem => {
  const g = newGraph('l' + id);
  const se = defaultSeries('r' + id, 'y', 'scatter', 0);
  if (sheet) se.ref = { sheet, x: null, y: 'c' };
  else se.data = { x: [1, 2], y: [1, 2] };
  g.layers[0].series.push(se);
  return { kind: 'graph', id, name: 'G' + id, graph: g };
};

describe('explorador: gráficos sob a planilha de origem', () => {

  test('cada planilha vem seguida dos seus gráficos, na ordem do projeto', () => {
    const p = newProject();
    const a = newSheet(p, 'A'), b = newSheet(p, 'B');
    p.items.push(a, grafico('g1', b.id), b, grafico('g2', a.id), grafico('g3', b.id));
    const r = explorerRows(p).map((x) => `${x.id}${x.parent ? '<' + x.parent : ''}`);
    expect(r).toEqual([a.id, `g2<${a.id}`, b.id, `g1<${b.id}`, `g3<${b.id}`]);
    expect(explorerRows(p).map((x) => x.children)).toEqual([1, 0, 2, 0, 0]);
  });

  test('gráfico sem planilha (dados próprios) e relatório ficam soltos, onde estão', () => {
    const p = newProject();
    const a = newSheet(p, 'A');
    const rel: ReportItem = { kind: 'report', id: 'rp', name: 'R', title: 'R', notes: [], tables: [] };
    p.items.push(a, grafico('g1', null), rel, grafico('g2', a.id));
    expect(explorerRows(p).map((x) => x.id)).toEqual([a.id, 'g2', 'g1', 'rp']);
  });

  test('relatórios e planilhas de resultados ficam sob o item de origem, em qualquer profundidade', () => {
    const p = newProject();
    const a = newSheet(p, 'A'), res = newSheet(p, 'FFT');
    res.source = a.id;
    const g = grafico('g1', res.id);
    const rel: ReportItem = { kind: 'report', id: 'rp', name: 'R', title: 'R', notes: [], tables: [], source: 'g1' };
    const solto: ReportItem = { kind: 'report', id: 'rs', name: 'S', title: 'S', notes: [], tables: [], source: 'sumiu' };
    p.items.push(rel, a, solto, g, res);
    const rows = explorerRows(p);
    expect(rows.map((x) => x.id)).toEqual([a.id, res.id, 'g1', 'rp', 'rs']);
    expect(rows.map((x) => x.depth)).toEqual([0, 1, 2, 3, 0]);
    expect(rows.find((x) => x.id === 'rp')!.ancestors).toEqual([a.id, res.id, 'g1']);
    expect(rows.map((x) => x.children)).toEqual([1, 1, 1, 0, 0]);
  });

  test('origem em ciclo (arquivo adulterado) não trava o explorador', () => {
    const p = newProject();
    const a = newSheet(p, 'A'), b = newSheet(p, 'B');
    a.source = b.id;
    b.source = a.id;
    p.items.push(a, b);
    expect(explorerRows(p).map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
  });

  test('referência a planilha que não existe mais não prende o gráfico', () => {
    const p = newProject();
    const a = newSheet(p, 'A');
    const g = grafico('g1', 'sumiu');
    p.items.push(a, g);
    expect(graphSource(p, g)).toBeNull();
    expect(explorerRows(p).map((x) => x.parent)).toEqual([null, null]);
  });

  test('vale também a curva de um gráfico inserido e a primeira planilha manda', () => {
    const p = newProject();
    const a = newSheet(p, 'A'), b = newSheet(p, 'B');
    const g = grafico('g1', null);
    const ins = newInset('i1', 0);
    ins.series.push({ ...defaultSeries('ri', 'y', 'scatter', 0), ref: { sheet: b.id, x: null, y: 'c' } });
    g.graph.insets = [ins];
    p.items.push(a, b, g);
    expect(graphSource(p, g)).toBe(b.id);
    const g2 = grafico('g2', a.id);
    g2.graph.layers[0].series.push({ ...defaultSeries('rz', 'z', 'scatter', 1), ref: { sheet: b.id, x: null, y: 'c' } });
    expect(graphSource(p, g2)).toBe(a.id);
  });
});

describe('pastas de planilhas', () => {
  test('sem `book`, cada planilha é uma pasta de uma aba; com `book`, dividem a pasta', () => {
    const p = newProject();
    const a = newSheet(p, 'A');
    p.items.push(a);
    const b = newSheet(p, 'B');
    p.items.push(b);
    expect(sheetsInBook(p, a)).toEqual([a]);
    b.book = a.id;
    a.book = a.id;
    expect(sheetsInBook(p, a)).toEqual([a, b]);
    expect(sheetsInBook(p, b)).toEqual([a, b]);
    const c = newSheet(p, 'C');
    p.items.push(c);
    expect(sheetsInBook(p, c)).toEqual([c]);
  });
});

describe('pastas no explorador', () => {
  test('pasta com duas planilhas vira um nó que as contém; planilha avulsa não ganha pasta', () => {
    const p = newProject();
    const a = newSheet(p, 'A'), b = newSheet(p, 'B'), c = newSheet(p, 'C');
    const g = grafico('g1', b.id);
    p.items.push(a, c, b, g);
    a.book = b.book = a.id;
    const rows = explorerRows(p);
    // a pasta entra onde está a primeira planilha dela (A), antes de C
    expect(rows.map((x) => x.id)).toEqual([`pasta:${a.id}`, a.id, b.id, 'g1', c.id]);
    expect(rows.map((x) => x.depth)).toEqual([0, 1, 1, 2, 0]);
    expect(rows[0].item).toBeNull();
    expect(rows[0].folder?.members).toEqual([a.id, b.id]);
    expect(rows[0].children).toBe(2);
    expect(rows.find((x) => x.id === 'g1')!.ancestors).toEqual([`pasta:${a.id}`, b.id]);
  });

  test('nome da pasta: o escolhido ou "Pasta de <primeira>"', () => {
    const p = newProject();
    const a = newSheet(p, 'A'), b = newSheet(p, 'B');
    p.items.push(a, b);
    a.book = b.book = a.id;
    expect(bookTitle(p, b)).toBe('Pasta de A');
    b.bookName = 'Abril';
    expect(bookTitle(p, a)).toBe('Abril');
    expect(explorerRows(p)[0].folder?.name).toBe('Abril');
  });

  test('planilha de pasta com `source` fica na pasta; pasta que perdeu membros deixa de existir', () => {
    const p = newProject();
    const a = newSheet(p, 'A'), b = newSheet(p, 'B');
    b.source = a.id;
    p.items.push(a, b);
    a.book = b.book = a.id;
    expect(explorerRows(p).map((x) => x.depth)).toEqual([0, 1, 1]);
    p.items.pop(); // sobra uma só: sem pasta
    expect(explorerRows(p).map((x) => x.id)).toEqual([a.id]);
  });
});
