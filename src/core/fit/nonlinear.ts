/**
 * Ajuste não linear por Levenberg–Marquardt. Cada passo resolve o problema linearizado
 * aumentado [J; √λ·D] δ ≈ [r; 0] por QR, o que é estável mesmo com o jacobiano mal condicionado.
 * Jacobiano por diferenças centrais.
 */
import { leastSquares, SingularError } from '../linalg';
import { cleanData, goodness, type FitResult } from './result';
import { _t } from '../i18n';

export type ModelFn = (x: number, p: ArrayLike<number>) => number;

export interface NonlinearOptions {
  yErr?: ArrayLike<number> | null;
  scaleErrors?: boolean;
  /** Parâmetros mantidos fixos no valor inicial. */
  fixed?: boolean[];
  maxIter?: number;
  /** Tolerância relativa na variação do χ² (padrão 1e-10). */
  tol?: number;
}

export interface NonlinearSpec {
  model: string;
  formula: string;
  names: string[];
  f: ModelFn;
  derived?: (p: number[], cov: number[][]) => { name: string; value: number; error: number }[];
}

export function nonlinearFit(spec: NonlinearSpec, xIn: ArrayLike<number>, yIn: ArrayLike<number>, p0: number[], opts: NonlinearOptions = {}): FitResult {
  const { x, y, w } = cleanData(xIn, yIn, opts.yErr);
  const np = p0.length;
  const fixed = opts.fixed ?? new Array(np).fill(false);
  const free = p0.map((_, i) => i).filter((i) => !fixed[i]);
  const nf = free.length;
  const n = x.length;
  if (nf === 0) throw new Error(_t('todos os parâmetros estão fixos'));
  if (n < nf) throw new Error(_t('são necessários pelo menos {0} pontos válidos (há {1})', nf, n));
  const sw = w ? w.map(Math.sqrt) : null;
  const maxIter = opts.maxIter ?? 400;
  const tol = opts.tol ?? 1e-10;

  const p = p0.slice();
  const resid = (pp: number[], out: Float64Array) => {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const r = (y[i] - spec.f(x[i], pp)) * (sw ? sw[i] : 1);
      out[i] = r;
      s += r * r;
    }
    return s;
  };
  const r = new Float64Array(n);
  let chi2 = resid(p, r);
  if (!Number.isFinite(chi2)) throw new Error(_t('o modelo não pode ser calculado com os valores iniciais (resultado infinito ou indefinido)'));

  const jacobian = (pp: number[]) => {
    const J: Float64Array[] = [];
    const q = pp.slice();
    for (const j of free) {
      const h = Math.max(Math.abs(pp[j]) * 1e-6, 1e-10);
      const col = new Float64Array(n);
      q[j] = pp[j] + h;
      const fp = x.map((xi) => spec.f(xi, q));
      q[j] = pp[j] - h;
      const fm = x.map((xi) => spec.f(xi, q));
      q[j] = pp[j];
      for (let i = 0; i < n; i++) col[i] = ((fp[i] - fm[i]) / (2 * h)) * (sw ? sw[i] : 1);
      J.push(col);
    }
    return J;
  };

  let lambda = 1e-3;
  let iter = 0;
  let converged = false;
  let message = '';
  const rTry = new Float64Array(n);
  for (; iter < maxIter; iter++) {
    const J = jacobian(p);
    // escala de Marquardt: D = ‖coluna de J‖
    const D = J.map((c) => Math.sqrt(c.reduce((s, v) => s + v * v, 0)) || 1);
    let improved = false;
    for (let k = 0; k < 30; k++) {
      const cols = J.map((c, j) => {
        const a = new Float64Array(n + nf);
        a.set(c);
        a[n + j] = Math.sqrt(lambda) * D[j];
        return a;
      });
      const rhs = new Float64Array(n + nf);
      rhs.set(r);
      let delta: Float64Array;
      try {
        delta = leastSquares(cols, rhs).coef;
      } catch (e) {
        if (e instanceof SingularError) { lambda *= 10; continue; }
        throw e;
      }
      const pt = p.slice();
      free.forEach((j, k2) => { pt[j] += delta[k2]; });
      const chi2t = resid(pt, rTry);
      if (Number.isFinite(chi2t) && chi2t <= chi2) {
        const rel = (chi2 - chi2t) / Math.max(chi2, 1e-300);
        const stepSmall = free.every((j, k2) => Math.abs(delta[k2]) <= 1e-9 * (Math.abs(p[j]) + 1e-9));
        for (let j = 0; j < np; j++) p[j] = pt[j];
        r.set(rTry);
        chi2 = chi2t;
        lambda = Math.max(lambda / 10, 1e-12);
        improved = true;
        if (rel < tol || stepSmall || chi2 === 0) converged = true;
        break;
      }
      lambda *= 10;
      if (lambda > 1e16) break;
    }
    if (!improved) { converged = true; message = _t('o χ² não diminui mais (mínimo local)'); break; }
    if (converged) break;
  }
  if (!converged) message = _t('não convergiu em {0} iterações; tente outros valores iniciais', maxIter);

  // covariância a partir do jacobiano no mínimo
  const J = jacobian(p);
  let covFree: Float64Array[];
  try {
    covFree = leastSquares(J, new Float64Array(n)).covUnscaled;
  } catch {
    covFree = J.map(() => new Float64Array(nf).fill(NaN));
    message = (message ? message + '; ' : '') + _t('parâmetros dependentes entre si: erros indefinidos');
  }
  const fitted = x.map((xi) => spec.f(xi, p));
  const g = goodness(y, fitted, w, nf);
  const scaleErrors = opts.scaleErrors ?? true;
  const s2 = scaleErrors ? (g.dof > 0 ? g.chi2red : NaN) : 1;
  const cov: number[][] = Array.from({ length: np }, () => new Array(np).fill(0));
  free.forEach((a, i) => free.forEach((b, k) => { cov[a][b] = covFree[i][k] * s2; }));
  const params = spec.names.map((name, j) => ({ name, value: p[j], error: fixed[j] ? 0 : Math.sqrt(cov[j][j]), fixed: !!fixed[j] }));
  return {
    model: spec.model,
    formula: spec.formula,
    params,
    derived: spec.derived ? spec.derived(p, cov) : [],
    n,
    dof: g.dof,
    chi2: g.chi2,
    chi2red: g.chi2red,
    r2: g.r2,
    adjR2: g.adjR2,
    weighted: !!w,
    scaledErrors: scaleErrors,
    cov,
    x, y, fitted,
    residuals: g.residuals,
    iterations: iter + 1,
    message: message || undefined,
    evaluate: (xv: number) => spec.f(xv, p),
  };
}

/** Propagação de erro de g(p) por gradiente numérico: σ² = ∇gᵀ C ∇g. */
export function propagate(g: (p: number[]) => number, p: number[], cov: number[][]): { value: number; error: number } {
  const value = g(p);
  const grad = p.map((pj, j) => {
    const h = Math.max(Math.abs(pj) * 1e-6, 1e-10);
    const a = p.slice(), b = p.slice();
    a[j] += h; b[j] -= h;
    return (g(a) - g(b)) / (2 * h);
  });
  let v = 0;
  for (let i = 0; i < p.length; i++) for (let k = 0; k < p.length; k++) v += grad[i] * cov[i][k] * grad[k];
  return { value, error: Math.sqrt(Math.max(v, 0)) };
}
