import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Association { ext: string[]; name: string; role?: string; rank?: string }

const read = (file: string): Association[] =>
  JSON.parse(readFileSync(new URL(`../../src-tauri/${file}`, import.meta.url), 'utf-8')).bundle.fileAssociations;

const FOREIGN = ['opj', 'opju'];
const base = read('tauri.conf.json');
const mac = read('tauri.macos.conf.json');

describe('tipos de arquivo declarados', () => {
  // no Mac, a lista de tauri.macos.conf.json substitui a de tauri.conf.json inteira
  it('o Mac mantém tudo o que a configuração comum declara', () => {
    for (const a of base) expect(mac).toContainEqual(a);
  });

  it('no Mac o Fourier só se oferece para abrir os projetos de outro programa', () => {
    for (const ext of FOREIGN) {
      const found = mac.filter((a) => a.ext.includes(ext));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ role: 'Viewer', rank: 'Alternate' });
    }
  });

  // o instalador do Windows tomaria a extensão de quem já a abre
  it('fora do Mac não há associação com os projetos de outro programa', () => {
    expect(base.flatMap((a) => a.ext).filter((e) => FOREIGN.includes(e))).toEqual([]);
  });
});
