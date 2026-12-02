/**
 * Texto rico dos gráficos: `x^{2}`, `G^{(2)}(\tau)`, `\omega_{1}`, `\Delta\nu`, `I_0`.
 * Comandos com barra invertida viram letras gregas e símbolos; `^`/`_` fazem sobrescrito e
 * subscrito de um caractere ou de um grupo entre chaves.
 */

export interface Run { text: string; script: 0 | 1 | -1 }

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
  rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  pm: '±', times: '×', cdot: '·', infty: '∞', deg: '°', AA: 'Å', hbar: 'ħ', partial: '∂',
  approx: '≈', leq: '≤', geq: '≥', neq: '≠', propto: '∝', langle: '⟨', rangle: '⟩', to: '→',
  prime: '′', minus: '−', ell: 'ℓ', nabla: '∇', sqrt: '√',
};

/** Troca os comandos `\nome` pelos símbolos (`\\` vira barra; `\{`, `\}`, `\^`, `\_` literais). */
function symbols(s: string): string {
  return s.replace(/\\([A-Za-z]+|[{}^_\\ ])/g, (m, name: string) => {
    if (name.length === 1 && '{}^_\\ '.includes(name)) return '\u0000' + name; // marcado como literal
    return SYMBOLS[name] ?? m;
  });
}

export function parseRich(src: string): Run[] {
  const s = symbols(src);
  const runs: Run[] = [];
  let cur = '';
  const push = (text: string, script: 0 | 1 | -1) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last.script === script) last.text += text;
    else runs.push({ text, script });
  };
  const unmark = (t: string) => t.replace(/\u0000(.)/g, '$1');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\u0000') { cur += s[i + 1] ?? ''; i++; continue; }
    if ((c === '^' || c === '_') && i + 1 < s.length) {
      push(unmark(cur), 0); cur = '';
      const script = c === '^' ? 1 : -1;
      let body: string;
      if (s[i + 1] === '{') {
        let depth = 0, j = i + 1;
        for (; j < s.length; j++) {
          if (s[j] === '\u0000') { j++; continue; }
          if (s[j] === '{') depth++;
          else if (s[j] === '}' && --depth === 0) break;
        }
        body = s.slice(i + 2, j);
        i = j;
      } else {
        body = s[i + 1] === '\u0000' ? s.slice(i + 1, i + 3) : s[i + 1];
        i += body.length;
      }
      push(unmark(body.replace(/[{}]/g, '')), script);
      continue;
    }
    if (c === '{' || c === '}') continue;
    cur += c;
  }
  push(unmark(cur), 0);
  return runs;
}

export const SCRIPT_SCALE = 0.7;
/** Deslocamento da linha de base, em frações do tamanho da fonte. */
export const SCRIPT_SHIFT = { 1: -0.38, [-1]: 0.2 } as const;
