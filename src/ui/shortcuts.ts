/** Como os atalhos aparecem escritos em cada sistema. Sem DOM. */
export interface Where { mac: boolean; browser: boolean }

/** Atalhos que o navegador toma para si (nova janela, fechar aba): lá não são anunciados. */
const TAKEN_BY_BROWSER = new Set(['CmdOrCtrl+N', 'CmdOrCtrl+Shift+N', 'CmdOrCtrl+W']);

/** "CmdOrCtrl+Shift+N" vira "⇧⌘N" no Mac e "Ctrl+Shift+N" nos outros; vazio se o atalho não vale ali. */
export function shortcutText(accel: string, where: Where): string {
  if (where.browser && TAKEN_BY_BROWSER.has(accel)) return '';
  const parts = accel.split('+');
  const key = parts.pop()!;
  const shift = parts.includes('Shift');
  if (where.mac) return `${shift ? '⇧' : ''}⌘${key}`;
  return ['Ctrl', ...(shift ? ['Shift'] : []), key].join('+');
}

/** Dica de um botão com o atalho no fim, entre parênteses; troca o que já estiver escrito ali. */
export function withShortcut(title: string, accel: string, where: Where): string {
  const base = title.replace(/\s*\([^()]*⌘[^()]*\)$/, '');
  const keys = shortcutText(accel, where);
  return keys ? `${base} (${keys})` : base;
}
