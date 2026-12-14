# Fourier

App desktop para macOS (e Windows, para os alunos) de **análise de dados e gráficos científicos**
no estilo dos programas clássicos de laboratório: planilha de colunas X/Y/erro, gráficos com
qualidade de publicação, ajustes de curvas, estatística básica e FFT. Leve, offline, em português.
Fale com o usuário em português; documentação, comentários e mensagens de commit também.

**Marca**: nunca usar o nome, o logo, os ícones nem a identidade visual do Origin (marca da
OriginLab) em código visível ao usuário, interface, ícone, nome do bundle ou documentação de
usuário. Falar em "no estilo dos programas clássicos de análise de dados" é aceitável. O nome da
pasta do projeto (`origin/`) é só local.

**Nome**: Fourier (Joseph Fourier), escolhido pelo usuário em 2026-12-02. Projetos salvam em
`.fpj` (Fourier ProJect).

## Público e uso

- O usuário é físico experimental (óptica atômica, espectroscopia) e professor. Os artigos dele
  estão em `artigos/` (fora do git) e mostram os gráficos que ele faz: painéis empilhados com eixo X
  comum e rótulos (a), (b); curvas deslocadas com rótulos; mapas de cor 2D com barra de cores (até
  em log); duplo eixo Y e eixo X extra no topo; gráficos inseridos; faixas sombreadas; histograma
  com ajuste gaussiano; ajuste com painel de resíduos; ajuste de Voigt; FFT em semilog; pontos com
  barras de erro por categoria.
- Vai compartilhar com alunos: interface simples, em português (ou inglês, pelo idioma do sistema
  ou pelo menu Editar ▸ Idioma), que roda também no Windows.
- Dados de entrada: sobretudo `.txt` em colunas (como o download do SimuFísica: separado por
  espaço, ponto decimal, cabeçalho na 1ª linha) e `.csv` (o do SimuFísica usa `;` e vírgula decimal).

## Decisões

| # | Decisão | Por quê | Alternativa guardada |
|---|---|---|---|
| D1 | **Tauri 2** + TypeScript/Vite, sem framework de UI | Mesma linha do Vieta, do Pincel e do Bloco de Notas; `.app` pequeno, abre rápido, roda no Windows | — |
| D2 | **Motor de gráficos próprio**: o gráfico é um modelo (JSON) desenhado por um `Painter` com duas implementações, **Canvas 2D** (tela e PNG) e **SVG** (vetor) | Controle total do visual de publicação (ticks para dentro, caixa fechada, fontes serifadas) e exportação vetorial idêntica à tela | Plotly (pesado, cara de dashboard) |
| D3 | **Numérica própria em TypeScript** (`src/core/`, sem DOM): mínimos quadrados por QR, Levenberg–Marquardt com erros dos parâmetros pela covariância, FFT radix-2 + Bluestein, estatística | Sem dependência pesada; testável em Node contra valores certificados (NIST StRD) | math.js / ml-levenberg-marquardt |
| D4 | **Parser de expressões próprio** (`core/expr.ts`) que compila para função JS, sem `eval` | Fórmulas de coluna (`sin(A)*2`) e funções de ajuste do usuário (`y0 + A*exp(-x/t)`) com mensagens de erro em português | — |
| D5 | Formato `.fpj` = **JSON versionado** (`{"format":"fourier-project","version":1,...}`): planilhas (colunas com papel X/Y/xErr/yErr/Rótulo, nome longo, unidade, comentário, fórmula), matrizes (item `matrix`: abas com linhas × colunas de valores e as coordenadas x, y das bordas; pedido do usuário em 2026-12-07, para imagens), anotações (item `note`: texto simples; pedido do usuário em 2026-12-13) e gráficos (modelo do D2) | Texto, fácil de migrar e de comparar | — |
| D6 | **Explorador do projeto** à esquerda e, à direita, uma **área de trabalho com janelas internas** (`ui/workspace.ts`): cada item abre numa janela que se move, redimensiona, maximiza e fecha; lado a lado e cascata; as janelas abertas são salvas no `.fpj` (campo opcional `layout`). Pedido do usuário em 2026-12-02 | Ver várias planilhas e gráficos ao mesmo tempo, como nos programas clássicos | Um item por vez (versão anterior); tela dividida |
| D7 | Licença **GPL-3.0-or-later** (arquivo `LICENSE`), escolhida pelo usuário em 2026-12-03 | O leitor de `.opj` (`core/opj.ts`) segue a liborigin (GPL-3), que documenta o formato | Implementação própria por engenharia reversa (mais lenta, menos completa) |

Modelos de gráfico ficam fora do projeto, em JSON versionado próprio: a biblioteca do usuário
(`modelos.json`, na pasta de dados do app) e o arquivo avulso `.fpt`.

Mudar D2, D3 ou D5 é decisão grande: **perguntar antes**.

## Arquitetura

```
src/
  lang.ts (escolhe o idioma; é o primeiro import do main.ts)
  main.ts  app.ts (projeto, explorador, vistas)  menu.ts (comandos e menus)  platform.ts (ponte Tauri)  styles.css
  web.ts (só no navegador, ao abrir)  webfiles.ts (arquivos virtuais)  webdraft.ts (rascunho automático)
  core/      sem DOM, roda em Node (testes):
             i18n.ts + i18n-en.ts (idioma da interface)
             expr.ts (expressões)  importer.ts (txt/csv)  stats.ts  fft.ts  linalg.ts
             mask.ts (máscara: células fora dos ajustes e da estatística, sem apagar)
             histogram.ts (histograma ligado aos dados: refeito quando eles mudam)
             calculus.ts (derivada, integral e convolução)  errorbars.ts (colunas de erro calculadas)
             colormap.ts (mapas de cor: grade, paletas, amostragem)
             matrix.ts (matrizes: abas, coordenadas, grade do mapa, transpor, conversões)
             image.ts (imagens: leitores de PNG e TIFF, intensidade, falsa cor, perfis)
             fit/linear.ts  fit/nonlinear.ts (LM)  fit/models.ts (funções prontas)
             fit/link.ts (ajuste ligado aos dados: refeito quando eles mudam)
             project.ts (modelo)  fpj.ts (salvar/abrir)
             opj.ts (projetos .opj de outro programa: leitor de blocos, planilhas, matrizes, gráficos, texto rico)
             opju.ts (projetos .opju: fichas, FPC, LZ4; reaproveita o opj.ts)
  plot/      model.ts (modelo do gráfico)  scale.ts (ticks)  render.ts (desenha com um Painter)
             painter.ts + canvas.ts + svg.ts + pdf.ts (PDF vetorial, fontes padrão sem embutir)
             emf.ts (EMF vetorial: o gráfico copiado no Windows, para colar no Office)
             png.ts (imagem dos mapas de cor no SVG)  trajectory.ts (trajetórias)
             projection.ts + render3d.ts (vista 3D)  draw.ts (texto rico e símbolos)
             selection.ts (seleção com um clique: eixos, números, títulos, curvas, legenda e textos)
             template.ts (modelos de gráfico: extrair, preencher, aplicar; arquivo .fpt)
  ui/        workspace.ts (janelas internas)  grid.ts (planilha virtualizada)  graphview.ts
             noteview.ts (janela de anotações)  operations.ts (janelas de derivada, integral e convolução)
             errorbars.ts (janela das barras de erro)
             matrixview.ts (janela da matriz: números ou imagem)  imageimport.ts (imagem → matriz, perfis)
             dialogs.ts (janelas de opções móveis, com Aplicar)  formstate.ts e fontfields.ts (sem DOM)
             templates.ts (janelas dos modelos)  templatestore.ts (biblioteca do usuário)
             menubar.ts (barra de menus no Windows e na web)  shortcuts.ts (atalhos escritos; sem DOM)
src-tauri/   Rust fino: ler/gravar arquivos, arquivos abertos pelo Finder
tests/unit/  Vitest
```

## Convenções

- Identificadores no código em inglês; textos da interface em português e inglês (pedido do
  usuário em 2026-12-13). Todo texto visível é escrito em português dentro de `_t('…', partes)`
  (`core/i18n.ts`), e o inglês entra em `core/i18n-en.ts`; o teste `i18n.test.ts` acusa o que
  faltar. Texto gravado no projeto que o programa reconhece depois se compara com `variants`.
- Commits pequenos, um assunto por commit, com testes junto quando houver lógica.
- Testes com **Vitest**. Obrigatórios para tudo em `src/core/` (ajustes conferidos contra
  valores certificados do NIST StRD sempre que houver).
- `src/core/` e `src/plot/` (exceto `canvas.ts`) não tocam no DOM.
- Código só do Mac fica atrás de `isMac` ou `#[cfg(target_os = "macos")]`; não quebrar o Windows.
- `@tauri-apps/cli` fica em devDependencies; nada de `npm` global.

## Comandos

```bash
npm install
npx tauri dev                       # desenvolvimento
npx tauri build --bundles app,dmg   # .app/.dmg sem assinatura
scripts/release-mac.sh tudo         # .dmg universal assinado e notarizado (envia o app à Apple)
npm run build:web                   # o site, em dist-web/ (docs/versao-web.md)
npx tauri build                     # no Linux: .deb e AppImage (docs/linux.md)
powershell -ExecutionPolicy Bypass -File scripts\msix.ps1   # pacote da Microsoft Store (docs/loja-microsoft.md)
npm test                            # testes
npm run check                       # tipos
```

`npx vite` sozinho abre a interface no navegador (com a barra de menus da página, como no
Windows), útil para mexer no visual;
configuração em `.claude/launch.json`.
