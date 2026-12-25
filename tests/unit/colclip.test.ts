import { describe, expect, it } from 'vitest';
import { copiedHeads, rememberCopy } from '../../src/ui/colclip';

const heads = [{ longName: 'Re', units: 'σ12' }, { longName: 'Im', units: 'σ12' }];

describe('cabeçalhos das colunas copiadas', () => {
  it('voltam com o mesmo texto, também com \\r\\n', () => {
    rememberCopy('1\t2\n3\t4\n', heads);
    expect(copiedHeads('1\t2\r\n3\t4\r\n')).toEqual(heads);
  });

  it('não voltam com outro texto nem depois de copiar só células', () => {
    rememberCopy('1\t2\n', heads);
    expect(copiedHeads('5\t6\n')).toBeNull();
    rememberCopy('1\t2\n', null);
    expect(copiedHeads('1\t2\n')).toBeNull();
  });

  it('são os do momento da cópia', () => {
    const col = { longName: 'ρ66', units: '' };
    rememberCopy('1\n', [col]);
    col.longName = 'outro';
    expect(copiedHeads('1\n')).toEqual([{ longName: 'ρ66', units: '' }]);
  });
});
