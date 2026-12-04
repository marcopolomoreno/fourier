# Versão web do Fourier

Os mesmos arquivos do app, como site estático: tudo roda no navegador de cada pessoa, sem servidor
de cálculo, e os arquivos dela não saem do computador. É feita para computador, com mouse e
teclado; em celular e tablet aparece um aviso.

## Gerar

```bash
npm run build:web
```

Gera `dist-web/`, com caminhos relativos: a pasta inteira pode ir para qualquer endereço (a raiz de
um site, uma subpasta, o GitHub Pages). Para ver o resultado antes de publicar:

```bash
npm run preview:web
```

## O que o servidor precisa

- **Endereço com `https`.** Sem ele, o navegador não deixa gravar direto no arquivo nem separar os
  rascunhos de abas diferentes. (`localhost` também vale, para testar.)
- Compressão (brotli ou gzip) para `.js` e `.css`, se der.
- Cache longo para `assets/` (os nomes mudam a cada versão); `index.html` sem cache longo.
- Abrir o `index.html` direto do disco não funciona: o navegador não carrega os programas assim.

A política de segurança de conteúdo vai dentro do `index.html` (`WEB_CSP` em `vite.config.ts`): a
página só carrega o que vem da própria pasta. A cópia da licença é `LICENSE.txt`, e o endereço do
código-fonte está em Ajuda › Sobre o Fourier.

## Diferenças em relação ao app

- **Salvar** (`webfiles.ts`): no Chrome e no Edge, grava no próprio arquivo (o navegador pode pedir
  permissão). No Safari e no Firefox vira um download: o programa pergunta o nome, o navegador
  escolhe a pasta, e salvar de novo baixa outra cópia. Figuras e modelos exportados são sempre
  downloads. Um arquivo solto na janela é só lido: o primeiro Salvar pergunta onde.
- **Rascunho automático** (`webdraft.ts`, IndexedDB): o projeto com alterações não salvas volta na
  próxima visita, como “nome (rascunho)”. Por isso o navegador só pergunta ao fechar a página se o
  rascunho ainda não foi gravado. O rascunho não substitui o arquivo: limpar os dados do site o
  apaga, e o Safari pode apagar os de um site que passa uma semana sem visita.
- **Atalhos**: o navegador toma ⌘N, ⇧⌘N e ⌘W; valem `⌥⇧N` (novo projeto), `⌥⇧P` (nova planilha) e
  `⌥⇧W` (fechar janela) — Alt+Shift no Windows e no Linux. Os demais são os mesmos do app.
- **Modelos de gráfico**: ficam guardados no navegador.
- Sem menu nativo (a barra fica na página) e sem abrir pelo Finder.

## Roteiro de teste (Safari, Chrome e Firefox)

Falta conferir em navegadores de verdade. Com `npm run build:web` e `npm run preview:web`, abra
<http://localhost:4173> e:

1. Abra `exemplos/massa-mola.fpj` (⌘O). Devem aparecer a planilha e o gráfico com resíduos.
2. Mude um valor, espere um instante e recarregue a página pelo botão do navegador: o projeto
   volta como “(rascunho)”.
3. Salve (⌘S). No Chrome, salvar de novo deve gravar no mesmo arquivo, sem perguntar o nome; no
   Safari e no Firefox, baixa outra cópia.
4. Dê duplo clique numa célula e aperte ⌘R e ⌘S: a página não pode recarregar nem abrir a janela de
   salvar página.
5. Experimente `⌥⇧N`, `⌥⇧P`, `⌥⇧W`, ⌘O, ⌘I, ⌘E, ⌘L, ⇧⌘L, ⇧⌘C, ⇧⌘F e ⇧⌘K, e anote os que o
   navegador tomar.
6. Exporte o gráfico em PNG, SVG e PDF, e confira os três arquivos.
7. Gráfico › Copiar imagem do gráfico, e cole em outro programa.
8. Arraste um `.txt` de `exemplos/` para a janela.
9. Abra uma segunda aba, mude algo nas duas, feche as duas e abra de novo duas vezes: cada
   rascunho deve voltar numa aba.

## Ainda não feito

Publicar; uso sem internet (service worker); gravar direto num arquivo solto na janela.
