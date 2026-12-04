/** Como os atalhos aparecem escritos em cada sistema. Sem DOM. */
export interface Where { mac: boolean; browser: boolean }

/** O navegador toma para si nova janela e fechar aba: lá valem estes no lugar. */
const IN_BROWSER: Record<string, string> = {
  'CmdOrCtrl+N': 'Alt+Shift+N',       // novo projeto
  'CmdOrCtrl+Shift+N': 'Alt+Shift+P', // nova planilha
  'CmdOrCtrl+W': 'Alt+Shift+W',       // fechar janela
};

function parse(accel: string, where: Where) {
  const parts = ((where.browser && IN_BROWSER[accel]) || accel).split('+');
  const key = parts.pop()!;
  return { key, mod: parts.includes('CmdOrCtrl'), alt: parts.includes('Alt'), shift: parts.includes('Shift') };
}

/** "CmdOrCtrl+Shift+N" vira "⇧⌘N" no Mac e "Ctrl+Shift+N" nos outros (no navegador, o substituto). */
export function shortcutText(accel: string, where: Where): string {
  const { key, mod, alt, shift } = parse(accel, where);
  if (where.mac) return `${alt ? '⌥' : ''}${shift ? '⇧' : ''}${mod ? '⌘' : ''}${key}`;
  return [mod && 'Ctrl', alt && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
}

export interface KeyPress { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

/** A tecla pressionada é este atalho, neste sistema? */
export function matchesShortcut(e: KeyPress, accel: string, where: Where): boolean {
  const { key, mod, alt, shift } = parse(accel, where);
  if ((where.mac ? e.metaKey : e.ctrlKey) !== mod || e.altKey !== alt || e.shiftKey !== shift) return false;
  // com Alt (Option no Mac) a tecla escreve outro caractere: vale a posição dela no teclado
  if (alt) return !(e.metaKey || e.ctrlKey) && e.code === `Key${key}`;
  return e.key.toUpperCase() === key.toUpperCase();
}

/** Dica de um botão com o atalho no fim, entre parênteses; troca o que já estiver escrito ali. */
export function withShortcut(title: string, accel: string, where: Where): string {
  const base = title.replace(/\s*\([^()]*⌘[^()]*\)$/, '');
  const keys = shortcutText(accel, where);
  return `${base} (${keys})`;
}
