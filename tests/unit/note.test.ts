import { describe, expect, test } from 'vitest';
import { parseProject, serialize } from '../../src/core/fpj';
import { explorerRows, findItem, newNote, newProject, newSheet } from '../../src/core/project';

describe('anotações', () => {
  test('cada janela nova ganha um nome diferente e fica na raiz do explorador', () => {
    const p = newProject();
    p.items.push(newSheet(p, 'Planilha'));
    p.items.push(newNote(p));
    p.items.push(newNote(p));
    const rows = explorerRows(p).filter((r) => r.item?.kind === 'note');
    expect(rows.map((r) => r.item!.name)).toEqual(['Anotações', 'Anotações2']);
    expect(rows.every((r) => r.depth === 0)).toBe(true);
  });

  test('o texto é salvo no .fpj, com acentos e quebras de linha', () => {
    const p = newProject();
    const note = newNote(p);
    note.text = 'Medida 3: λ = 780 nm\n\t"atenção": laser instável\n';
    p.items.push(note);
    expect(findItem(parseProject(serialize(p)), note.id, 'note')?.text).toBe(note.text);
  });

  test('anotações sem texto no arquivo abrem vazias', () => {
    const p = parseProject('{"format":"fourier-project","version":1,"items":[{"kind":"note","id":"a1","name":"N"}],"nextId":2}');
    expect(findItem(p, 'a1', 'note')?.text).toBe('');
  });
});
