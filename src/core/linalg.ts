/**
 * Mínimos quadrados lineares por QR (Householder), com colunas normalizadas para melhorar o
 * condicionamento (ajustes polinomiais de ordem alta, dados com escalas muito diferentes).
 */
import { _t } from './i18n';


export class SingularError extends Error {}

export interface LstsqResult {
  coef: Float64Array;
  /** (AᵀA)⁻¹: multiplicada pela variância dos resíduos dá a covariância dos coeficientes. */
  covUnscaled: Float64Array[];
}

/**
 * Resolve min ‖A c − b‖ com A dada por colunas (`cols[j][i]` = A_ij). Não altera as entradas.
 * Lança `SingularError` se as colunas forem linearmente dependentes.
 */
export function leastSquares(cols: ArrayLike<number>[], b: ArrayLike<number>): LstsqResult {
  const p = cols.length;
  const n = b.length;
  if (p === 0) return { coef: new Float64Array(0), covUnscaled: [] };
  if (n < p) throw new SingularError(_t('pontos insuficientes: {0} para {1} parâmetros', n, p));
  const A = cols.map((c) => Float64Array.from(c));
  const rhs = Float64Array.from(b);
  const scale = new Float64Array(p);
  for (let j = 0; j < p; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += A[j][i] * A[j][i];
    s = Math.sqrt(s);
    if (!(s > 0) || !Number.isFinite(s)) throw new SingularError(_t('a coluna {0} da matriz do ajuste é nula ou inválida', j + 1));
    scale[j] = s;
    for (let i = 0; i < n; i++) A[j][i] /= s;
  }
  const diag = new Float64Array(p);
  const v = new Float64Array(n);
  for (let j = 0; j < p; j++) {
    let norm = 0;
    for (let i = j; i < n; i++) norm += A[j][i] * A[j][i];
    norm = Math.sqrt(norm);
    const alpha = A[j][j] > 0 ? -norm : norm;
    diag[j] = alpha;
    if (norm === 0) throw new SingularError(_t('parâmetros linearmente dependentes'));
    let vn = 0;
    for (let i = j; i < n; i++) { v[i] = A[j][i]; }
    v[j] -= alpha;
    for (let i = j; i < n; i++) vn += v[i] * v[i];
    if (vn === 0) continue;
    const apply = (col: Float64Array) => {
      let d = 0;
      for (let i = j; i < n; i++) d += v[i] * col[i];
      const f = (2 * d) / vn;
      for (let i = j; i < n; i++) col[i] -= f * v[i];
    };
    for (let k = j + 1; k < p; k++) apply(A[k]);
    apply(rhs);
  }
  const maxDiag = Math.max(...Array.from(diag, Math.abs));
  for (let j = 0; j < p; j++) {
    if (Math.abs(diag[j]) <= maxDiag * 1e-13) throw new SingularError(_t('parâmetros linearmente dependentes (ou quase): o ajuste não tem solução única'));
  }
  // R: diagonal em diag, acima da diagonal em A[k][j] (k > j)
  const R = (i: number, k: number) => (i === k ? diag[i] : A[k][i]);
  const coef = new Float64Array(p);
  for (let i = p - 1; i >= 0; i--) {
    let s = rhs[i];
    for (let k = i + 1; k < p; k++) s -= R(i, k) * coef[k];
    coef[i] = s / R(i, i);
  }
  // R⁻¹ (triangular superior)
  const Rinv: Float64Array[] = Array.from({ length: p }, () => new Float64Array(p));
  for (let c = 0; c < p; c++) {
    for (let i = c; i >= 0; i--) {
      let s = i === c ? 1 : 0;
      for (let k = i + 1; k <= c; k++) s -= R(i, k) * Rinv[k][c];
      Rinv[i][c] = s / R(i, i);
    }
  }
  const cov: Float64Array[] = Array.from({ length: p }, () => new Float64Array(p));
  for (let i = 0; i < p; i++) {
    for (let k = i; k < p; k++) {
      let s = 0;
      for (let m = k; m < p; m++) s += Rinv[i][m] * Rinv[k][m];
      cov[i][k] = cov[k][i] = s / (scale[i] * scale[k]);
    }
  }
  for (let j = 0; j < p; j++) coef[j] /= scale[j];
  return { coef, covUnscaled: cov };
}
