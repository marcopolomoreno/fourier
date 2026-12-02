/** Resultado comum dos ajustes (lineares e não lineares). */
import { fTail, studentQuantile } from '../special';

export interface FitParam {
  name: string;
  value: number;
  error: number;
  fixed?: boolean;
}

export interface FitResult {
  model: string;           // nome do modelo
  formula: string;         // fórmula legível
  params: FitParam[];
  derived: FitParam[];     // grandezas derivadas (FWHM, área…)
  n: number;               // pontos usados
  dof: number;             // graus de liberdade
  chi2: number;            // soma dos quadrados (ponderada) dos resíduos
  chi2red: number;         // chi2 / dof
  r2: number;              // coeficiente de determinação
  adjR2: number;
  /** Para a reta: coeficiente de correlação de Pearson. */
  pearsonR?: number;
  /** ANOVA: estatística F do modelo e o valor-p. */
  fValue?: number;
  pValue?: number;
  weighted: boolean;
  /** Erros multiplicados por √χ²red (padrão, como nos programas clássicos). */
  scaledErrors: boolean;
  cov: number[][];
  x: Float64Array;
  y: Float64Array;
  fitted: Float64Array;
  residuals: Float64Array;
  iterations?: number;
  message?: string;
  /** Avalia o modelo ajustado (para desenhar a curva). */
  evaluate(x: number): number;
}

/** Remove pontos com NaN (e, com pesos, erro ≤ 0 ou inválido). */
export function cleanData(x: ArrayLike<number>, y: ArrayLike<number>, err?: ArrayLike<number> | null) {
  const xs: number[] = [], ys: number[] = [], ws: number[] = [];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const xi = x[i], yi = y[i];
    if (!Number.isFinite(xi) || !Number.isFinite(yi)) continue;
    if (err) {
      const e = err[i];
      if (!(e > 0) || !Number.isFinite(e)) continue;
      ws.push(1 / (e * e));
    }
    xs.push(xi); ys.push(yi);
  }
  return { x: Float64Array.from(xs), y: Float64Array.from(ys), w: err ? Float64Array.from(ws) : null };
}

/** Estatísticas de qualidade do ajuste a partir dos valores ajustados. */
export function goodness(y: Float64Array, fitted: Float64Array, w: Float64Array | null, nFree: number, hasIntercept = true) {
  const n = y.length;
  let sw = 0, swy = 0;
  for (let i = 0; i < n; i++) { const wi = w ? w[i] : 1; sw += wi; swy += wi * y[i]; }
  const ybar = swy / sw;
  let ssRes = 0, ssTot = 0;
  const residuals = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const wi = w ? w[i] : 1;
    residuals[i] = y[i] - fitted[i];
    ssRes += wi * residuals[i] ** 2;
    ssTot += wi * (hasIntercept ? (y[i] - ybar) ** 2 : y[i] ** 2);
  }
  const dof = n - nFree;
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : NaN;
  const dfTot = hasIntercept ? n - 1 : n;
  const adjR2 = dof > 0 ? 1 - (1 - r2) * (dfTot / dof) : NaN;
  const dfModel = hasIntercept ? nFree - 1 : nFree;
  let fValue: number | undefined, pValue: number | undefined;
  if (dfModel > 0 && dof > 0 && ssRes > 0) {
    fValue = ((ssTot - ssRes) / dfModel) / (ssRes / dof);
    pValue = fTail(fValue, dfModel, dof);
  }
  return { residuals, chi2: ssRes, dof, chi2red: dof > 0 ? ssRes / dof : NaN, r2, adjR2, fValue, pValue };
}

/** Meia largura do intervalo de confiança (ex.: 95%) de um parâmetro. */
export function confidenceHalfWidth(error: number, dof: number, level = 0.95): number {
  if (!(dof > 0)) return NaN;
  return error * studentQuantile(1 - level, dof);
}
