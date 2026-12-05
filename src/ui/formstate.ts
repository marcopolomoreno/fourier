/**
 * Estado de um formulário que fica aberto enquanto o projeto muda: o que o usuário mexeu fica como
 * ele deixou; o resto acompanha o que se está editando (um zoom com a janela do eixo aberta atualiza
 * “De” e “Até”). Sem DOM.
 */
import type { Field } from './dialogs';
import { localNumber } from './prefs';

/** O que um campo mostra: o texto do controle ou, nas caixas de marcar, ligado/desligado. */
export type Raw = string | boolean;

export function rawValue(f: Field): Raw {
  switch (f.kind) {
    case 'check': return f.value;
    case 'number': return f.value === null ? '' : localNumber(String(f.value));
    case 'heading': case 'note': return '';
    default: return f.value;
  }
}

/** Valores mostrados pelos campos de um formulário recém-montado. */
export function rawValues(fields: Field[]): Record<string, Raw> {
  const out: Record<string, Raw> = {};
  for (const f of fields) if ('key' in f) out[f.key] = rawValue(f);
  return out;
}

/** Chaves em que o que está na tela difere do que foi mostrado (`base`). */
export function touchedKeys(shown: Record<string, Raw>, base: Record<string, Raw>): Set<string> {
  return new Set(Object.keys(shown).filter((k) => k in base && shown[k] !== base[k]));
}

/**
 * Tudo do formulário menos os valores: se muda (um campo a mais, uma opção nova, outro texto de
 * ajuda), os controles precisam ser montados de novo; senão basta trocar os valores.
 */
export function formShape(fields: Field[]): string {
  return JSON.stringify(fields.map((f) => ('value' in f ? { ...f, value: undefined } : f)));
}
