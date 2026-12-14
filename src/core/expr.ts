/**
 * Expressões matemáticas: fórmulas de coluna (`sin(A)*2`) e funções de ajuste do usuário
 * (`y0 + A*exp(-x/t)`). Analisa o texto e compila para uma função JS, sem `eval`.
 *
 * Sintaxe: números (`1.5`, `2e-3`), + − * / ^ (potência, associa à direita), parênteses,
 * funções (`sin(x)`, `atan2(y, x)`), constantes `pi`, e variáveis (qualquer outro nome).
 */
import { voigtProfile } from './special';
import { _t } from './i18n';

export class ExprError extends Error {}

type Node =
  | { k: 'num'; v: number }
  | { k: 'var'; name: string }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
  | { k: 'call'; name: string; args: Node[] };

const FUNCS: Record<string, { n: number | [number, number]; f: (...a: number[]) => number }> = {
  sin: { n: 1, f: Math.sin }, sen: { n: 1, f: Math.sin }, senh: { n: 1, f: Math.sinh }, cos: { n: 1, f: Math.cos }, tan: { n: 1, f: Math.tan },
  asin: { n: 1, f: Math.asin }, acos: { n: 1, f: Math.acos }, atan: { n: 1, f: Math.atan },
  atan2: { n: 2, f: Math.atan2 },
  sinh: { n: 1, f: Math.sinh }, cosh: { n: 1, f: Math.cosh }, tanh: { n: 1, f: Math.tanh },
  exp: { n: 1, f: Math.exp }, ln: { n: 1, f: Math.log }, log: { n: 1, f: Math.log10 }, log10: { n: 1, f: Math.log10 },
  log2: { n: 1, f: Math.log2 },
  sqrt: { n: 1, f: Math.sqrt }, abs: { n: 1, f: Math.abs }, sign: { n: 1, f: Math.sign },
  floor: { n: 1, f: Math.floor }, ceil: { n: 1, f: Math.ceil }, round: { n: 1, f: Math.round },
  min: { n: [2, 99], f: Math.min }, max: { n: [2, 99], f: Math.max },
  pow: { n: 2, f: Math.pow }, mod: { n: 2, f: (a, b) => a - b * Math.floor(a / b) },
  sinc: { n: 1, f: (x) => (x === 0 ? 1 : Math.sin(x) / x) },
  gauss: { n: 3, f: (x, xc, s) => Math.exp(-((x - xc) ** 2) / (2 * s * s)) },
  lorentz: { n: 3, f: (x, xc, w) => 1 / (1 + 4 * ((x - xc) / w) ** 2) },
  voigt: { n: 4, f: (x, xc, wG, wL) => voigtProfile(x - xc, wG, wL) },
};
const CONSTS: Record<string, number> = { pi: Math.PI };

/** Nomes de funções conhecidas (para não tratá-las como parâmetros). */
export const FUNCTION_NAMES = new Set(Object.keys(FUNCS));

interface Token { t: 'num' | 'id' | 'op' | 'end'; v: string; pos: number }

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { out.push({ t: 'num', v: num[0], pos: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_À-ɏͰ-Ͽ][\wÀ-ɏͰ-Ͽ]*/.exec(src.slice(i));
    if (id) { out.push({ t: 'id', v: id[0], pos: i }); i += id[0].length; continue; }
    if ('+-*/^(),'.includes(c)) { out.push({ t: 'op', v: c, pos: i }); i++; continue; }
    if (c === '×' || c === '·') { out.push({ t: 'op', v: '*', pos: i }); i++; continue; }
    if (c === '−') { out.push({ t: 'op', v: '-', pos: i }); i++; continue; }
    throw new ExprError(_t('caractere inesperado "{0}" na posição {1}', c, i + 1));
  }
  out.push({ t: 'end', v: '', pos: src.length });
  return out;
}

class Parser {
  private i = 0;
  constructor(private toks: Token[]) {}
  private peek() { return this.toks[this.i]; }
  private next() { return this.toks[this.i++]; }
  private expect(v: string) {
    const t = this.next();
    if (t.v !== v) throw new ExprError(t.t === 'end' ? _t('falta "{0}" no fim', v) : _t('esperava "{0}" na posição {1}', v, t.pos + 1));
  }
  parse(): Node {
    const n = this.expr();
    const t = this.peek();
    if (t.t !== 'end') throw new ExprError(_t('"{0}" inesperado na posição {1}', t.v, t.pos + 1));
    return n;
  }
  private expr(): Node {
    let a = this.term();
    for (;;) {
      const t = this.peek();
      if (t.v !== '+' && t.v !== '-') return a;
      this.next();
      a = { k: 'bin', op: t.v, a, b: this.term() };
    }
  }
  private term(): Node {
    let a = this.unary();
    for (;;) {
      const t = this.peek();
      if (t.v === '*' || t.v === '/') {
        this.next();
        a = { k: 'bin', op: t.v, a, b: this.unary() };
      } else if (t.t === 'num' || t.t === 'id' || t.v === '(') {
        // multiplicação implícita: 2x, 2(x+1), (a)(b)
        a = { k: 'bin', op: '*', a, b: this.unary() };
      } else return a;
    }
  }
  private unary(): Node {
    const t = this.peek();
    if (t.v === '-') { this.next(); return { k: 'neg', a: this.unary() }; }
    if (t.v === '+') { this.next(); return this.unary(); }
    return this.power();
  }
  private power(): Node {
    const base = this.atom();
    if (this.peek().v === '^') {
      this.next();
      return { k: 'bin', op: '^', a: base, b: this.unary() }; // -2^2 = -4; 2^-1 = 0.5; associa à direita
    }
    return base;
  }
  private atom(): Node {
    const t = this.next();
    if (t.t === 'num') return { k: 'num', v: parseFloat(t.v) };
    if (t.t === 'id') {
      if (this.peek().v === '(') {
        this.next();
        const args: Node[] = [];
        if (this.peek().v !== ')') {
          args.push(this.expr());
          while (this.peek().v === ',') { this.next(); args.push(this.expr()); }
        }
        this.expect(')');
        const name = t.v.toLowerCase();
        const fn = FUNCS[name];
        if (!fn) throw new ExprError(_t('função desconhecida: {0}', t.v));
        const [lo, hi] = typeof fn.n === 'number' ? [fn.n, fn.n] : fn.n;
        if (args.length < lo || args.length > hi) {
          const comma = hi === 1 && args.length > 1 ? _t(' (nas fórmulas, o separador decimal é o ponto: 0.5)') : '';
          throw new ExprError(_t('{0} pede {1} argumento(s){2}', name, lo === hi ? lo : _t('de {0} a {1}', lo, hi), comma));
        }
        return { k: 'call', name, args };
      }
      return { k: 'var', name: t.v };
    }
    if (t.v === '(') { const e = this.expr(); this.expect(')'); return e; }
    throw new ExprError(t.t === 'end' ? _t('expressão incompleta') : _t('"{0}" inesperado na posição {1}', t.v, t.pos + 1));
  }
}

type Fn = (v: ArrayLike<number>) => number;

function binary(op: '+' | '-' | '*' | '/' | '^', a: Fn, b: Fn): Fn {
  switch (op) {
    case '+': return (v) => a(v) + b(v);
    case '-': return (v) => a(v) - b(v);
    case '*': return (v) => a(v) * b(v);
    case '/': return (v) => a(v) / b(v);
    case '^': return (v) => Math.pow(a(v), b(v));
  }
}

export interface Compiled {
  /** Variáveis livres, na ordem em que aparecem (sem constantes nem funções). */
  vars: string[];
  /** Avalia com os valores das variáveis (variável sem valor → NaN). */
  eval(env: Record<string, number>): number;
  /** Versão rápida: valores na ordem de `order` (padrão: `vars`). */
  bind(order?: string[]): (vals: ArrayLike<number>) => number;
}

export function compile(src: string): Compiled {
  if (!src.trim()) throw new ExprError(_t('expressão vazia'));
  const ast = new Parser(tokenize(src)).parse();
  const vars: string[] = [];
  const visit = (n: Node) => {
    if (n.k === 'var' && !(n.name in CONSTS) && !vars.includes(n.name)) vars.push(n.name);
    if (n.k === 'neg') visit(n.a);
    if (n.k === 'bin') { visit(n.a); visit(n.b); }
    if (n.k === 'call') n.args.forEach(visit);
  };
  visit(ast);
  const build = (order: string[]) => {
    const gen = (n: Node): ((v: ArrayLike<number>) => number) => {
      switch (n.k) {
        case 'num': { const c = n.v; return () => c; }
        case 'var': {
          if (n.name in CONSTS) { const c = CONSTS[n.name]; return () => c; }
          const idx = order.indexOf(n.name);
          return idx < 0 ? () => NaN : (v) => v[idx];
        }
        case 'neg': { const a = gen(n.a); return (v) => -a(v); }
        case 'bin': return binary(n.op, gen(n.a), gen(n.b));
        case 'call': {
          const f = FUNCS[n.name].f;
          const args = n.args.map(gen);
          if (args.length === 1) { const a = args[0]; return (v) => f(a(v)); }
          if (args.length === 2) { const [a, b] = args; return (v) => f(a(v), b(v)); }
          return (v) => f(...args.map((g) => g(v)));
        }
      }
    };
    return gen(ast);
  };
  const main = build(vars);
  return {
    vars,
    eval: (env) => main(vars.map((k) => (k in env ? env[k] : NaN))),
    bind: (order = vars) => build(order),
  };
}
