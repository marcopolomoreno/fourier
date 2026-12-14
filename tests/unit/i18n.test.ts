import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, test } from 'vitest';
import { histogramInfo } from '../../src/core/histogram';
import { detectLang, setLang, variants, _t } from '../../src/core/i18n';
import { EN } from '../../src/core/i18n-en';
import { newColumn, newProject, newSheet } from '../../src/core/project';

const root = join(__dirname, '../..');
const sources = (readdirSync(join(root, 'src'), { recursive: true }) as string[])
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !f.endsWith('i18n-en.ts'))
  .map((f) => ({ file: f.replace(/\\/g, '/'), ast: ts.createSourceFile(f, readFileSync(join(root, 'src', f), 'utf8'), ts.ScriptTarget.Latest, true) }));

/** Os textos do código, com a indicação de que são a chave de `_t` ou `variants`. */
const literals: { file: string; text: string; asKey: boolean }[] = [];
for (const { file, ast } of sources) {
  const isKey = (n: ts.Node): boolean => {
    const p = n.parent;
    if (ts.isConditionalExpression(p) && p.condition !== n) return isKey(p);
    return ts.isCallExpression(p) && p.arguments[0] === n && ['_t', 'variants'].includes(p.expression.getText());
  };
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) literals.push({ file, text: n.text, asKey: isKey(n) });
    else if (ts.isTemplateExpression(n)) literals.push({ file, text: n.head.text + n.templateSpans.map((s) => s.literal.text).join(' '), asKey: false });
    ts.forEachChild(n, visit);
  };
  visit(ast);
}

/** O que o `index.html` traz escrito e `translatePage` traduz. */
const html = readFileSync(join(root, 'index.html'), 'utf8');
const pageTexts = [
  ...[...html.matchAll(/ title="([^"]*)"/g)].map((m) => m[1]),
  ...[...html.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]),
  ...[...html.matchAll(/class="pane-title">([^<]+)</g)].map((m) => m[1]),
];
/** Iguais nos dois idiomas: não precisam de entrada. */
const SAME = new Set(['FFT', 'PNG', 'SVG', 'PDF', 'Σ']);

/** Rótulos iguais nos dois idiomas. */
const SAME_EVERYWHERE = new Set<string>(['x^{2}, I_{0}, \\Delta\\nu, \\mu{}s']);

describe('tradução', () => {
  test('toda chave usada no código tem o inglês', () => {
    const missing = literals.filter((l) => l.asKey && !(l.text in EN));
    expect(missing.map((l) => `${l.file}: ${l.text}`)).toEqual([]);
  });

  test('os textos do index.html têm o inglês', () => {
    expect(pageTexts.filter((s) => !SAME.has(s) && !(s in EN))).toEqual([]);
  });

  test('não há texto em português fora de `_t`', () => {
    // vale a chave passada depois a `_t` (listas de mensagens); o resto é o nome do idioma, o PDF e o
    // valor interno 'célula' de `maskedCount`
    const allowed = (s: string) => s in EN || s === 'Português' || s === 'célula' || s.startsWith('%PDF');
    const loose = literals.filter((l) => !l.asKey && /[ãõáéíóúâêôçÁÉÍÓÚÃÕÂÊÔÇ]/.test(l.text) && !allowed(l.text));
    expect(loose.map((l) => `${l.file}: ${l.text}`)).toEqual([]);
  });

  // sem acento o teste acima não pega: dicas e rótulos com palavras passam sempre por `_t`
  test('dicas e rótulos não são escritos direto', () => {
    const raw = sources.flatMap(({ file, ast }) => {
      const found: string[] = [];
      const visit = (n: ts.Node): void => {
        if (ts.isPropertyAssignment(n) && ['label', 'hint', 'placeholder'].includes(n.name.getText())
          && ts.isStringLiteral(n.initializer) && /[a-z]{3}/.test(n.initializer.text)
          && !SAME_EVERYWHERE.has(n.initializer.text)) found.push(`${file}: ${n.initializer.text}`);
        ts.forEachChild(n, visit);
      };
      visit(ast);
      return found;
    });
    expect(raw).toEqual([]);
  });

  test('não sobra entrada sem uso', () => {
    const used = new Set([...literals.map((l) => l.text), ...pageTexts]);
    expect(Object.keys(EN).filter((k) => !used.has(k))).toEqual([]);
  });

  test('o inglês usa as mesmas partes variáveis do português', () => {
    const slots = (s: string) => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort().join();
    expect(Object.entries(EN).filter(([pt, en]) => slots(pt) !== slots(en)).map(([pt]) => pt)).toEqual([]);
  });
});

describe('idioma', () => {
  afterEach(() => setLang('pt'));

  test('português para qualquer português; inglês para os outros', () => {
    expect(detectLang(['pt-BR', 'en'])).toBe('pt');
    expect(detectLang(['pt'])).toBe('pt');
    expect(detectLang(['en-US', 'pt-BR'])).toBe('en');
    expect(detectLang(['es-ES'])).toBe('en');
    expect(detectLang([])).toBe('en');
  });

  test('troca o texto, preenche as partes e tira o contexto', () => {
    expect(_t('Linha##row')).toBe('Linha');
    expect(_t('Salvo em {0}', 'a.fpj')).toBe('Salvo em a.fpj');
    setLang('en');
    expect(_t('Linha##row')).toBe('Row');
    expect(_t('Salvo em {0}', 'a.fpj')).toBe('Saved to a.fpj');
    expect(variants('Contagem')).toEqual(['Contagem', 'Count']);
  });

  // um projeto salvo com o app num idioma continua reconhecido no outro
  test.each([['pt', 'en'], ['en', 'pt']] as const)('histograma feito em %s é reconhecido em %s', (made, read) => {
    setLang(made);
    const p = newProject();
    const source = newSheet(p, 'dados');
    source.columns[1].values = [0, 1, 1, 2, 2, 2, 3, 3, 4];
    const out = newSheet(p, _t('Histograma {0}', source.columns[1].name));
    out.source = source.id;
    out.columns = [
      { ...newColumn(p, out, 'X'), longName: _t('Centro do intervalo'), values: [1, 3] },
      { ...newColumn(p, out, 'Y'), longName: _t('Contagem'), values: [3, 6] },
      { ...newColumn(p, out, 'N'), longName: _t('Contagem'), values: [3, 6] },
    ];
    p.items.push(source, out);
    setLang(read);
    expect(histogramInfo(p, out)).toMatchObject({ sheet: source.id, column: source.columns[1].id, norm: 'count' });
  });
});
