import { describe, expect, test } from 'vitest';
import { COMMANDS, commandById, MENUS } from '../../src/menu';
import { shortcutText, withShortcut } from '../../src/ui/shortcuts';

const mac = { mac: true, browser: false };
const windows = { mac: false, browser: false };
const macBrowser = { mac: true, browser: true };

describe('atalhos escritos', () => {
  test('cada sistema com os seus símbolos', () => {
    expect(shortcutText('CmdOrCtrl+Shift+N', mac)).toBe('⇧⌘N');
    expect(shortcutText('CmdOrCtrl+Shift+N', windows)).toBe('Ctrl+Shift+N');
    expect(shortcutText('CmdOrCtrl+S', macBrowser)).toBe('⌘S');
  });

  test('no navegador, os atalhos que ele toma não são anunciados', () => {
    expect(shortcutText('CmdOrCtrl+W', macBrowser)).toBe('');
    expect(shortcutText('CmdOrCtrl+N', { mac: false, browser: true })).toBe('');
    expect(shortcutText('CmdOrCtrl+N', windows)).toBe('Ctrl+N');
  });

  test('dica de botão: troca o atalho que estava escrito', () => {
    expect(withShortcut('Novo projeto (⌘N)', 'CmdOrCtrl+N', windows)).toBe('Novo projeto (Ctrl+N)');
    expect(withShortcut('Novo projeto (⌘N)', 'CmdOrCtrl+N', macBrowser)).toBe('Novo projeto');
    expect(withShortcut('Importar dados .txt/.csv (⌘I)', 'CmdOrCtrl+I', mac)).toBe('Importar dados .txt/.csv (⌘I)');
    expect(withShortcut('Fechar janela', 'CmdOrCtrl+W', windows)).toBe('Fechar janela (Ctrl+W)');
  });
});

describe('menus', () => {
  const listed = MENUS.flatMap((m) => m.ids).filter((id) => id !== '-');

  test('todo item de menu é um comando', () => {
    expect(listed.filter((id) => !commandById(id))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  test('todo comando está num menu', () => {
    // "tpl" é o botão da barra de ferramentas, que escolhe entre criar e aplicar (ambos no menu)
    const all = Object.values(COMMANDS).flat().map((c) => c.id);
    expect(all.filter((id) => !listed.includes(id))).toEqual(['tpl']);
  });
});
