import { describe, expect, test } from 'vitest';
import { newAxis, newGraph, styleName, textFont, textStyle } from '../../src/plot/model';
import type { Field, Values } from '../../src/ui/dialogs';
import { familyOptions, fontFields, fontFrom, fontProblem } from '../../src/ui/fontfields';
import { formShape, rawValues, touchedKeys } from '../../src/ui/formstate';

const axisFields = (min: number | null, title: string): Field[] => [
  { kind: 'text', key: 'title', label: 'Título', value: title },
  { kind: 'number', key: 'min', label: 'De', value: min },
  { kind: 'check', key: 'grid', label: 'Grade', value: false },
  { kind: 'note', label: 'nota' },
];

describe('janela aberta enquanto o projeto muda', () => {
  test('o controle mostra texto; número vazio é automático', () => {
    expect(rawValues(axisFields(null, 'B'))).toEqual({ title: 'B', min: '', grid: false });
    expect(rawValues(axisFields(2.5, 'B')).min).toBe('2.5');
  });

  test('mexido é o que difere do que foi mostrado', () => {
    const base = rawValues(axisFields(null, 'B'));
    expect([...touchedKeys({ ...base }, base)]).toEqual([]);
    expect([...touchedKeys({ ...base, min: '3', grid: true }, base)]).toEqual(['min', 'grid']);
  });

  test('só os valores mudando, os controles não são remontados', () => {
    expect(formShape(axisFields(1, 'a'))).toBe(formShape(axisFields(9, 'b')));
    expect(formShape(axisFields(1, 'a').slice(1))).not.toBe(formShape(axisFields(1, 'a')));
    const select = (options: [string, string][]): Field[] => [{ kind: 'select', key: 's', label: 'S', value: 'a', options }];
    expect(formShape(select([['a', 'A']]))).not.toBe(formShape(select([['a', 'A'], ['b', 'B']])));
  });
});

describe('campos de fonte', () => {
  const values = (family: string, size: number | null, style: string): Values => ({ tickFamily: family, tickSize: size, tickStyle: style });

  test('nada escolhido não cria fonte própria', () => {
    expect(fontFrom('tick', values('', null, ''))).toBeUndefined();
    expect(fontFrom('tick', values('', null, 'normal'), true)).toBeUndefined();
  });

  test('no eixo, “normal” desfaz o negrito da página; na página, é o padrão', () => {
    expect(fontFrom('tick', values('Georgia', 12, 'normal'))).toEqual({ family: 'Georgia', size: 12, bold: false, italic: false });
    expect(fontFrom('tick', values('', null, 'bolditalic'), true)).toEqual({ bold: true, italic: true });
  });

  test('os valores mostrados voltam iguais', () => {
    for (const s of [undefined, { size: 10 }, { family: 'Verdana', bold: true, italic: false }, { bold: false, italic: false }]) {
      const f = fontFields('tick', 'Números', s, { inherit: 'Como na página', size: '18' });
      expect(fontFrom('tick', Object.fromEntries(f.flatMap((x) => ('key' in x ? [[x.key, x.value]] : []))) as Values)).toEqual(s);
    }
  });

  test('família fora da lista continua escolhível; tamanho fora da faixa é recusado', () => {
    expect(familyOptions('Garamond').map(([v]) => v)).toContain('Garamond');
    expect(familyOptions('Arial', 'Como na página')[0]).toEqual(['', 'Como na página']);
    expect(fontProblem(values('', 200, ''), { tick: 'dos números' })).toBe('Tamanho de fonte dos números entre 4 e 72.');
    expect(fontProblem(values('', null, ''), { tick: 'dos números' })).toBeNull();
  });

  test('o eixo manda sobre o grupo, que manda sobre a página', () => {
    const g = newGraph('l');
    expect(textFont(g, 'ticks')).toEqual({ family: 'Arial', size: 18 });
    g.tickFace = { family: 'Georgia', bold: true };
    g.tickSize = 14;
    expect(textFont(g, 'ticks')).toEqual({ family: 'Georgia', size: 14, bold: true });
    expect(textFont(g, 'title')).toEqual({ family: 'Arial', size: 18 });
    const a = { ...newAxis(), tickFont: textStyle('', 9, 'italic') };
    expect(textFont(g, 'ticks', a.tickFont)).toEqual({ family: 'Georgia', size: 9, italic: true });
    expect([styleName(undefined), styleName({ family: 'x' }), styleName(a.tickFont)]).toEqual(['', '', 'italic']);
  });
});
