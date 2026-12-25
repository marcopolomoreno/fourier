import { describe, expect, it } from 'vitest';
import { columnList, toggleColumn } from '../../src/ui/colselect';

describe('seleção de colunas salteadas', () => {
  it('a faixa vale nos dois sentidos e não passa da planilha', () => {
    expect(columnList({ c0: 3, c1: 1 }, 10)).toEqual([1, 2, 3]);
    expect(columnList({ c0: 0, c1: 1, more: [7, 1, 20] }, 10)).toEqual([0, 1, 7]);
  });

  it('Ctrl+clique soma colunas, e Shift estende a partir da última somada', () => {
    const a = toggleColumn({ c0: 0, c1: 0 }, 3, 10)!;
    expect(columnList(a, 10)).toEqual([0, 3]);
    expect(columnList({ ...a, c1: 5 }, 10)).toEqual([0, 3, 4, 5]);
  });

  it('Ctrl+clique numa selecionada tira; sem nenhuma, devolve null', () => {
    const a = toggleColumn({ c0: 1, c1: 3 }, 2, 10)!;
    expect(columnList(a, 10)).toEqual([1, 3]);
    expect(toggleColumn({ c0: 2, c1: 2 }, 2, 10)).toBeNull();
  });
});
