/**
 * Ajustes lineares nos parâmetros: reta e polinômio, com pesos opcionais (1/σ² dos erros em Y).
 */
import { leastSquares } from '../linalg';
import { cleanData, goodness, type FitResult } from './result';
import { _t } from '../i18n';

export interface LinearOptions {
  /** Erros em Y (σ): ajuste ponderado com w = 1/σ². */
  yErr?: ArrayLike<number> | null;
  /** Multiplica os erros por √χ²red (padrão: true). */
  scaleErrors?: boolean;
  /** Fixa o intercepto em zero (reta pela origem). */
  throughOrigin?: boolean;
}

const sup = (k: number) => String(k).split('').map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d]).join('');

/** Polinômio y = b0 + b1·x + … + bk·x^k. A reta é o caso k = 1. */
export function polyFit(xIn: ArrayLike<number>, yIn: ArrayLike<number>, order: number, opts: LinearOptions = {}): FitResult {
  if (!(order >= 1 && order <= 12 && Number.isInteger(order))) throw new Error(_t('a ordem do polinômio deve ser um inteiro de 1 a 12'));
  const { x, y, w } = cleanData(xIn, yIn, opts.yErr);
  const powers: number[] = [];
  for (let k = opts.throughOrigin ? 1 : 0; k <= order; k++) powers.push(k);
  const p = powers.length;
  if (x.length < p) throw new Error(_t('são necessários pelo menos {0} pontos válidos (há {1})', p, x.length));
  // linhas multiplicadas por √w; com n = p o ajuste é exato e os erros ficam indefinidos (NaN)
  const cols = powers.map((k) => {
    const c = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) c[i] = (k === 0 ? 1 : Math.pow(x[i], k)) * (w ? Math.sqrt(w[i]) : 1);
    return c;
  });
  const rhs = new Float64Array(y.length);
  for (let i = 0; i < y.length; i++) rhs[i] = y[i] * (w ? Math.sqrt(w[i]) : 1);
  const { coef, covUnscaled } = leastSquares(cols, rhs);
  const evaluate = (xv: number) => {
    let s = 0;
    for (let j = p - 1; j >= 0; j--) s += coef[j] * Math.pow(xv, powers[j]);
    return s;
  };
  const fitted = x.map(evaluate);
  const g = goodness(y, fitted, w, p, !opts.throughOrigin);
  const scaleErrors = opts.scaleErrors ?? true;
  const s2 = scaleErrors ? (g.dof > 0 ? g.chi2red : NaN) : 1;
  const cov = covUnscaled.map((row) => Array.from(row, (v) => v * s2));
  const names = powers.map((k) => (order === 1 ? (k === 0 ? _t('Intercepto') : _t('Inclinação')) : `b${k}`));
  const params = powers.map((_, j) => ({ name: names[j], value: coef[j], error: Math.sqrt(cov[j][j]) }));
  const formula = order === 1
    ? opts.throughOrigin ? 'y = b·x' : 'y = a + b·x'
    : 'y = ' + powers.map((k) => (k === 0 ? 'b0' : k === 1 ? 'b1·x' : `b${k}·x${sup(k)}`)).join(' + ');
  let pearsonR: number | undefined;
  if (order === 1 && !opts.throughOrigin) {
    const slope = coef[1];
    pearsonR = Math.sign(slope) * Math.sqrt(Math.max(0, g.r2));
  }
  return {
    model: order === 1 ? _t('Reta##fit') : _t('Polinômio de ordem {0}', order),
    formula,
    params,
    derived: [],
    n: x.length,
    dof: g.dof,
    chi2: g.chi2,
    chi2red: g.chi2red,
    r2: g.r2,
    adjR2: g.adjR2,
    pearsonR,
    fValue: g.fValue,
    pValue: g.pValue,
    weighted: !!w,
    scaledErrors: scaleErrors,
    cov,
    x, y, fitted,
    residuals: g.residuals,
    evaluate,
  };
}

export function linearFit(x: ArrayLike<number>, y: ArrayLike<number>, opts: LinearOptions = {}): FitResult {
  return polyFit(x, y, 1, opts);
}
