import { describe, expect, test } from 'vitest';
import { COMMANDS, commandById, MENUS } from '../../src/menu';
import { matchesShortcut, shortcutText, withShortcut, type KeyPress } from '../../src/ui/shortcuts';

const mac = { mac: true, browser: false };
const windows = { mac: false, browser: false };
const macBrowser = { mac: true, browser: true };

describe('atalhos escritos', () => {
  test('cada sistema com os seus símbolos', () => {
    expect(shortcutText('CmdOrCtrl+Shift+N', mac)).toBe('⇧⌘N');
    expect(shortcutText('CmdOrCtrl+Shift+N', windows)).toBe('Ctrl+Shift+N');
    expect(shortcutText('CmdOrCtrl+S', macBrowser)).toBe('⌘S');
  });

  test('no navegador, os atalhos que ele toma têm substitutos', () => {
    expect(shortcutText('CmdOrCtrl+W', macBrowser)).toBe('⌥⇧W');
    expect(shortcutText('CmdOrCtrl+Shift+N', macBrowser)).toBe('⌥⇧P');
    expect(shortcutText('CmdOrCtrl+N', { mac: false, browser: true })).toBe('Alt+Shift+N');
    expect(shortcutText('CmdOrCtrl+N', windows)).toBe('Ctrl+N');
  });

  test('dica de botão: troca o atalho que estava escrito', () => {
    expect(withShortcut('Novo projeto (⌘N)', 'CmdOrCtrl+N', windows)).toBe('Novo projeto (Ctrl+N)');
    expect(withShortcut('Novo projeto (⌘N)', 'CmdOrCtrl+N', macBrowser)).toBe('Novo projeto (⌥⇧N)');
    expect(withShortcut('Importar dados .txt/.csv (⌘I)', 'CmdOrCtrl+I', mac)).toBe('Importar dados .txt/.csv (⌘I)');
    expect(withShortcut('Fechar janela', 'CmdOrCtrl+W', windows)).toBe('Fechar janela (Ctrl+W)');
  });
});

describe('teclas', () => {
  const press = (key: string, code: string, mods: Partial<KeyPress> = {}): KeyPress =>
    ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

  test('⌘ no Mac, Ctrl nos outros', () => {
    expect(matchesShortcut(press('s', 'KeyS', { metaKey: true }), 'CmdOrCtrl+S', mac)).toBe(true);
    expect(matchesShortcut(press('s', 'KeyS', { ctrlKey: true }), 'CmdOrCtrl+S', windows)).toBe(true);
    expect(matchesShortcut(press('s', 'KeyS', { ctrlKey: true }), 'CmdOrCtrl+S', mac)).toBe(false);
    expect(matchesShortcut(press('S', 'KeyS', { metaKey: true, shiftKey: true }), 'CmdOrCtrl+S', mac)).toBe(false);
  });

  test('no navegador vale o substituto, pela posição da tecla', () => {
    const optionW = press('„', 'KeyW', { altKey: true, shiftKey: true }); // Option troca o caractere
    expect(matchesShortcut(optionW, 'CmdOrCtrl+W', macBrowser)).toBe(true);
    expect(matchesShortcut(optionW, 'CmdOrCtrl+W', mac)).toBe(false);
    expect(matchesShortcut(press('w', 'KeyW', { metaKey: true }), 'CmdOrCtrl+W', macBrowser)).toBe(false);
  });

  test('AltGr (Ctrl+Alt no Windows) não é atalho', () => {
    const altGr = press('W', 'KeyW', { ctrlKey: true, altKey: true, shiftKey: true });
    expect(matchesShortcut(altGr, 'CmdOrCtrl+W', { mac: false, browser: true })).toBe(false);
  });

  test('os substitutos não repetem outro atalho', () => {
    const accels = Object.values(COMMANDS).flat().flatMap((c) => (c.accel ? [c.accel] : []));
    for (const where of [macBrowser, { mac: false, browser: true }]) {
      const written = accels.map((a) => shortcutText(a, where));
      expect(new Set(written).size).toBe(written.length);
    }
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
