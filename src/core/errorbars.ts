/**
 * Barras de erro: colunas de erro calculadas a partir dos dados e a ligação delas com as curvas. Sem DOM.
 */
import { allLayers } from '../plot/model';
import { keptValues } from './mask';
import { errFor, newColumn, xFor, type Column, type Project, type Sheet } from './project';
import { descriptive } from './stats';
import { _t, variants } from './i18n';

export type ErrorRole = 'yErr' | 'xErr';
/** Como calcular o erro: % de cada valor, um valor fixo, √|v| (contagens), DP ou erro padrão da coluna. */
export type ErrorKind = 'percent' | 'constant' | 'sqrt' | 'sd' | 'se';

/** Começo do comentário das colunas criadas aqui: só elas são reescritas num novo cálculo. */
const GENERATED = _t('Barra de erro calculada');

/** O erro de cada linha (vazio onde não há valor). `sample`: os valores que entram no DP e no EP. */
export function errorValues(values: ArrayLike<number>, kind: ErrorKind, amount = 0, sample: ArrayLike<number> = values): number[] {
  let fixed = amount;
  if (kind === 'sd' || kind === 'se') {
    const d = descriptive(Array.from(sample));
    if (d.n < 2) throw new Error(_t('o desvio padrão precisa de pelo menos 2 valores'));
    fixed = kind === 'sd' ? d.sd : d.se;
  }
  return Array.from(values, (v) => {
    if (!Number.isFinite(v)) return NaN;
    if (kind === 'percent') return (Math.abs(v) * amount) / 100;
    if (kind === 'sqrt') return Math.sqrt(Math.abs(v));
    return fixed;
  });
}

/** Fórmula que mantém o erro em dia com os dados; null para os que são um número só. */
function errorFormula(name: string, kind: ErrorKind, amount: number): string | null {
  if (kind === 'percent') return `abs(${name})*${amount}/100`;
  if (kind === 'sqrt') return `sqrt(abs(${name}))`;
  return null;
}

/**
 * Calcula o erro da coluna `y` (ou do X dela) e o grava numa coluna de erro logo depois da Y. Uma
 * coluna de erro digitada ou importada não é reescrita: a calculada entra antes dela.
 */
export function addErrorColumn(p: Project, sheet: Sheet, y: Column, role: ErrorRole, kind: ErrorKind, amount = 0): Column {
  const of = role === 'yErr' ? y : xFor(sheet, y);
  if (!of && kind !== 'constant') throw new Error(_t('não há coluna X: só o valor constante vale para o número da linha'));
  const base = of ?? y;
  const values = errorValues(base.values, kind, amount, kind === 'sd' || kind === 'se' ? keptValues(base) : base.values);
  const old = errFor(sheet, y, role);
  let col: Column;
  if (old && variants('Barra de erro calculada').some((v) => old.comment.startsWith(v))) col = old;
  else {
    col = newColumn(p, sheet, role);
    // depois do erro da outra direção, se houver: as colunas ficam na ordem em que foram criadas
    let at = sheet.columns.indexOf(y) + 1;
    while (sheet.columns[at]?.role === (role === 'yErr' ? 'xErr' : 'yErr')) at++;
    sheet.columns.splice(at, 0, col);
  }
  col.values = values;
  col.units = of?.units ?? '';
  col.longName = _t('Erro de {0}', of ? of.longName || of.name : _t('Linha##row'));
  const how = { percent: `${amount}%`, constant: _t('valor constante'), sqrt: _t('raiz do valor'), sd: _t('desvio padrão'), se: _t('erro padrão') }[kind];
  col.comment = `${GENERATED}: ${how}`;
  const formula = errorFormula(base.name, kind, amount);
  if (formula) col.formula = formula;
  else delete col.formula;
  delete col.text;
  return col;
}

/** Liga (ou, com `null`, desliga) a coluna de erro nas curvas da coluna `yId`; `only`: só nessas curvas. */
export function setCurveErrors(p: Project, sheet: Sheet, yId: string, role: ErrorRole, errId: string | null, only?: Set<string>): number {
  let n = 0;
  for (const item of p.items) {
    if (item.kind !== 'graph') continue;
    for (const s of allLayers(item.graph).flatMap((l) => l.series)) {
      if (s.ref?.sheet !== sheet.id || s.ref.y !== yId || (only && !only.has(s.id))) continue;
      s.ref[role] = errId;
      if (errId) s.errorBars = true;
      n++;
    }
  }
  return n;
}

type Errors = Map<string, Record<ErrorRole, string | null>>;

/** As colunas de erro que valem para cada coluna, pela posição e pelo papel. */
export function errorsOf(sheet: Sheet): Errors {
  return new Map(sheet.columns.map((c) => [c.id, { yErr: errFor(sheet, c, 'yErr')?.id ?? null, xErr: errFor(sheet, c, 'xErr')?.id ?? null }]));
}

/**
 * Depois de uma mudança de papéis: as curvas que seguiam a coluna de erro de antes passam a seguir a
 * de agora. Assim, marcar uma coluna como erro põe as barras nos gráficos já feitos.
 */
export function relinkErrors(p: Project, sheet: Sheet, before: Errors): void {
  const now = errorsOf(sheet);
  for (const item of p.items) {
    if (item.kind !== 'graph') continue;
    for (const s of allLayers(item.graph).flatMap((l) => l.series)) {
      if (s.ref?.sheet !== sheet.id) continue;
      const old = before.get(s.ref.y), cur = now.get(s.ref.y);
      if (!old || !cur) continue;
      for (const role of ['yErr', 'xErr'] as const) {
        if (old[role] === cur[role] || (s.ref[role] ?? null) !== old[role]) continue;
        s.ref[role] = cur[role];
        if (cur[role]) s.errorBars = true;
      }
    }
  }
}
