# Roteiro

Cada fase termina com algo que se usa, com testes passando e commits pequenos. Escopo combinado
com o usuário em 2026-12-02: gráficos básicos (os que aparecem nos artigos dele), ajustes básicos,
estatística (descritiva, Pearson, correlação cruzada e autocorrelação), FFT; dados em `.txt` e
`.csv`; começar do zero (sem abrir `.opju`); vai ser usado também por alunos. Em 2026-12-03 o
usuário pediu para abrir os projetos do outro programa (ver “Projetos de outro programa”).

## Fase 1: o essencial do dia a dia

1. Esqueleto (Tauri + Vite + Vitest), menu nativo em português, explorador do projeto.
2. Planilha: colunas com papel (X, Y, xErr, yErr, Rótulo), nome longo, unidade; editar células;
   colar do Excel; inserir/apagar colunas; fórmula por coluna.
3. Importar `.txt`/`.csv` (detecta separador, vírgula ou ponto decimal, cabeçalho) e arrastar
   arquivo para a janela.
4. Gráfico de dispersão, linha e linha + símbolo, com barras de erro; escala log; zoom com o
   mouse; diálogo de eixos (títulos, limites, escala), de curvas (cor, símbolo, espessura) e legenda.
5. Ajuste linear e polinomial (com pesos pelos erros), com parâmetros ± erro, R², χ² reduzido.
6. Estatística descritiva das colunas.
7. Exportar PNG (alta resolução) e SVG; salvar e abrir `.fpj`.

**Pronto quando**: abro o txt do SimuFísica, faço o gráfico, ajusto uma reta e exporto a figura.

## Fase 2: análise (feita em 2026-12-02)

1. Ajuste não linear (Levenberg–Marquardt): Gauss, Lorentz, Voigt, exponencial, seno amortecido
   e função do usuário; painel de resíduos (painéis empilhados com X comum, `Graph.stack`, que
   a Fase 3 reaproveita para as figuras com vários painéis).
2. FFT (amplitude, potência, fase; janelas), com resultado numa planilha nova.
3. Correlação de Pearson (com valor-p), correlação cruzada e autocorrelação.
4. Histograma com ajuste gaussiano.
5. Exportar PDF (vetorial, Helvetica/Times/Courier + Symbol para gregos; sem fontes embutidas).

## Fase 3: figuras de artigo

1. Vários painéis numa figura (empilhados com X comum, grade), rótulos (a), (b), (c). **Feito**
   (`Graph.grid`, `Graph.panelLabels`, `panelSpec` em `plot/model.ts`, `renderGrid` em
   `plot/render.ts`; menu Gráfico › Painéis e rótulos…, “Novo painel” em Adicionar colunas a um
   gráfico, escolha do painel no diálogo da curva).
2. Duplo eixo Y; eixo X extra no topo com outra escala. **Feito** (`Layer.y2`, `Layer.x2` com
   `expr` opcional, `Series.onY2`/`onX2`; menu Gráfico › Eixo Y direito e X do topo…, campos
   “Eixo Y” e “Eixo X” no diálogo da curva; em grade, o topo só vale na primeira linha).
3. Gráfico inserido. **Feito** (`Graph.insets`: camadas com `box` e `Layer.inset`, desenhadas por
   cima dos painéis; `allLayers`/`isInset` em `plot/model.ts`; menu Gráfico › Gráfico inserido…;
   arrastar a borda move, o canto de baixo à direita redimensiona; marca a região no painel).
4. Curvas deslocadas verticalmente com rótulo junto à curva. **Feito** (`Series.yOffset` e
   `Series.label`; o deslocamento é aplicado ao desenhar, os dados não mudam; menu Gráfico ›
   Curvas deslocadas…, campos “Deslocamento em Y” e “Rótulo” no diálogo da curva).
5. Faixa sombreada (entre duas curvas ou ± erro). **Feito** (`Layer.bands` com `Band` em
   `plot/model.ts`: `between`, `error` e `fixed`; desenhada atrás das curvas com opacidade, que o
   `Painter.polygon` ganhou como parâmetro opcional; menu Gráfico › Faixas sombreadas…, entra na
   legenda e na faixa automática de Y).
6. Texto com subscrito, sobrescrito e letras gregas; editar clicando no gráfico. **Feito**
   (`Graph.texts` com `TextNote` em `plot/model.ts`, desenhados por último; várias linhas, tamanho,
   cor, alinhamento, negrito, itálico e moldura; clique duplo edita, arrastar move, botão direito
   adiciona “aqui”, duplica ou remove; menu Gráfico › Adicionar texto…). O texto rico em si
   (`plot/richtext.ts`) já valia para títulos e legendas.

## Ajustes de uso (2026-12-02)

- Explorador em árvore: relatórios (ajuste, estatística, Pearson) e planilhas de resultados (FFT,
  histograma, correlação) ficam sob a planilha ou o gráfico de onde vieram, em qualquer profundidade
  (`ReportItem.source` e `Sheet.source`, opcionais; `explorerRows` em `core/project.ts`).
- Abas nas planilhas: cada janela de planilha é uma “pasta” (`Sheet.book`, opcional; sem ele a
  planilha é uma pasta de uma aba só) e mostra, embaixo, só as abas da sua pasta e um “+”. O “+”
  acrescenta uma aba à pasta da janela; Nova planilha (menu, barra, ⇧⌘N) cria uma planilha
  independente, com janela própria. Clicar no explorador numa planilha de uma pasta já aberta troca a
  aba daquela janela. Campo opcional: a versão do `.fpj` continua 1.
- Pastas no explorador: pasta com duas ou mais planilhas aparece como um nó que as contém (ícone de
  pasta, na posição da primeira); planilha avulsa não ganha pasta. Nome: `Sheet.bookName`
  (opcional; padrão “Pasta de <primeira planilha>”), duplo clique renomeia no próprio nome. Arrastar uma planilha
  sobre outra planilha ou sobre uma pasta junta; arrastar para o espaço vazio (ou “Tirar da pasta”
  no menu) separa; “Desfazer a pasta” no menu da pasta. Pastas livres (com gráficos e relatórios)
  ficaram de fora: exigiriam um item novo no `.fpj`.
- Duplicar planilha: “Duplicar planilha (nova janela)” (menu Planilha, menu do explorador e da aba) cria uma
  planilha independente, com janela própria; “Duplicar aba” (ou “Duplicar como aba”) cria outra aba na
  pasta e na janela da original.
- Cascata por planilha: cada planilha (ou pasta) raiz do explorador, com o que veio dela, forma um
  grupo; cada grupo ganha uma região da área (as regiões seguem o “lado a lado”) e as janelas dele
  ficam em cascata ali dentro. Um grupo só = cascata de sempre (`cascadeRects` em `ui/workspace.ts`).
- Apagar aba: “×” em cada aba (quando a pasta tem mais de uma), “Apagar aba” no menu da aba e
  Planilha › Apagar planilha (aba). Se a aba apagada era a da janela, a janela passa a mostrar a
  vizinha (não fecha); desfazer traz a aba de volta.
- Renomear no explorador é direto no nome: duplo clique (ou “Renomear” no menu) transforma o nome num
  campo de texto na própria linha; Enter ou sair do campo confirma, Esc cancela. Vale para planilhas,
  gráficos, relatórios e pastas. As abas da janela renomeiam do mesmo jeito (duplo clique na aba); a caixa de diálogo só resta em Janela › Renomear janela e no menu do título.
- (2026-12-05) Barra do gráfico ativo (`ui/graphbar.ts`): lista das curvas (um clique numa curva
  também a escolhe), cor (paleta ou seletor do sistema; nas barras, o preenchimento acompanha) e
  tamanho base da fonte (A−, A+ ou digitado), que leva junto, na mesma proporção, os tamanhos
  próprios de grupos, eixos, legendas, rótulos e textos (`resizeFonts` em `plot/model.ts`).
- (2026-12-05) Seletor de cor próprio (`ui/colorpicker.ts`, contas em `core/color.ts`), na barra e
  nos campos de cor das janelas, igual em todos os sistemas: grade com o código HEX e, em “Mostrar
  cores…”, disco, brilho, vinte cores guardadas (começam com as cores das curvas) e os códigos HEX,
  RGB, RGB 0–1, HSL, HSV e CMYK (conversão simples), que se digitam e copiam. Conta-gotas onde o
  navegador tem; no app do Mac, o botão “Sistema…” abre o seletor do macOS.
- (2026-12-05) **Importar** também abre projetos e modelos (`.fpj` ficava cinza na janela de
  arquivos); no Mac ela vai sem filtro, para dados com qualquer extensão, e arquivo binário é
  recusado. Erros vindos do Rust aparecem com o texto (antes, “undefined”), e arrastar uma pasta
  ou um `.app` diz que não é um arquivo.
- A seta de recolher do explorador funciona sempre; o item ativo só é reaberto quando muda.
- Escolhas dos diálogos lembradas (`ui/prefs.ts`, armazenamento local da janela): FFT, ajuste,
  correlações, histograma e PNG; Arquivo › Restaurar escolhas padrão dos diálogos apaga tudo.
- Estatística descritiva em dois blocos lado a lado (“Posição” e “Média e dispersão”): medidas nas
  linhas, uma coluna de valores por coluna de dados; em janela estreita o segundo bloco desce. Um só
  “Copiar” leva os dois blocos como uma tabela (`descriptiveTables` em `core/stats.ts`; campo
  opcional `ReportItem.sideBySide`). Relatórios já salvos ficam como estavam.
- (2026-12-03) Janelas de opções móveis (`ui/dialogs.ts`): todas flutuam sobre o app sem
  bloqueá-lo, arrastam-se pela barra de título e lembram a posição; há uma de cada vez. As que
  editam o que já existe (eixos, curva, legenda, página e fontes, cores do mapa, trajetória, vista
  3D, painéis, texto, gráfico inserido, faixas, deslocamentos, eixos extras, coluna) têm Cancelar,
  Aplicar e OK: cada Aplicar é um passo do desfazer, e Cancelar não desfaz o que já foi aplicado.
  Os campos que o usuário não mexeu acompanham o gráfico (zoom, desfazer; `ui/formstate.ts`), e a
  janela fecha se o que ela edita deixa de existir. Elas movem-se dentro da janela do app (não são
  janelas separadas do sistema). Avisos de erro continuam bloqueando.
- (2026-12-03) Fontes: “Página e fontes” escolhe família, tamanho e estilo dos números dos eixos,
  dos títulos e da legenda; cada eixo e a legenda podem ter fonte própria (em branco, segue a
  página); textos livres escolhem a família (`ui/fontfields.ts`, `textFont` em `plot/model.ts`).
  Campos opcionais: a versão do `.fpj` continua 1. No PDF, sem fontes embutidas, Georgia e Palatino
  saem como Times, e Verdana e Arial como Helvetica; PNG e SVG mantêm o nome escolhido.
- (2026-12-03) Modelos de gráfico (`plot/template.ts`): um gráfico sem os dados (página, fontes,
  painéis, rótulos, inseridos, eixos, aparência das curvas, legenda, faixas, cores do mapa, vista
  3D). “Salvar como modelo” (títulos, limites e textos livres são opcionais), “Novo gráfico a partir
  de modelo” (as colunas preenchem os lugares; as que sobram copiam o estilo da última curva),
  “Aplicar modelo” (aparência, sem criar nem apagar curvas ou painéis), modelo padrão (página,
  fontes e ticks dos gráficos novos) e “Modelos de gráfico” (renomear, apagar, exportar e importar
  `.fpt`). A biblioteca é do usuário, em `modelos.json` na pasta de dados do app. Curvas de ajuste e
  painéis de resíduos não entram. Sem modelos prontos de fábrica (ficou para decidir depois).
- (2026-12-05) Minigráficos (sparklines): linha no fim do cabeçalho da planilha, ligada por padrão
  (pedido do usuário). Remover vale para todas as colunas da planilha e tira a linha inteira
  (pedido do usuário; campo opcional `Sheet.sparklines: false`, a versão do `.fpj` continua 1).
  Cada coluna é desenhada contra o X dela, e as colunas X contra o número da linha; duplo clique faz
  o gráfico de linha. O traço é calculado em `plot/sparkline.ts` e posto em SVG por `ui/grid.ts`.
  Os sparklines de projetos `.opj`/`.opju` continuam de fora da importação.
- (2026-12-05) Histograma pela largura do intervalo (pedido do usuário; `binsByWidth` em
  `core/stats.ts`): sem “De”, os intervalos começam num múltiplo da largura; o último fica inteiro,
  mesmo que passe de “Até”.
- (2026-12-05) Alterar um histograma já criado (pedido do usuário): **Análise › Alterar
  histograma…** ou botão direito no gráfico refaz no lugar a planilha, as barras e a gaussiana
  (`core/histogram.ts`; campo opcional `Sheet.histogram`, a versão do `.fpj` continua 1). Os
  criados antes são reconhecidos pelas colunas da planilha de resultados. Outros ajustes feitos
  sobre o histograma não são refeitos.
- (2026-12-05) **Duplo clique nas barras** de um histograma abre **Alterar histograma…** (pedido do
  usuário). O clique em qualquer ponto de uma barra passa a ser reconhecido como a curva
  (`seriesBars` em `plot/render.ts`); as propriedades da curva ficam no botão direito.
- (2026-12-05) Formato dos números por coluna (pedido do usuário): casas decimais ou algarismos
  significativos, para uma ou várias colunas (`core/numformat.ts`; campo opcional `Column.format`, a
  versão do `.fpj` continua 1). Muda só o que a planilha mostra: edição, cópia, contas e gráficos
  usam o número inteiro.
- (2026-12-05) Separador decimal à escolha (pedido do usuário), em **Editar › Separador decimal**,
  guardado no armazenamento local (`fourier.decimal`, fora das escolhas dos diálogos); sem escolha,
  ponto. Muda o que o app escreve: planilha, cópia, relatórios, leituras do gráfico, campos
  numéricos dos diálogos e gráficos novos, inclusive os criados de um modelo (**Aplicar modelo** num
  gráfico que já existe continua copiando o do modelo). Os gráficos do projeto aberto mudam junto se
  a caixa da janela ficar marcada; o `.fpj` não muda (`decimalComma` continua por gráfico). Fórmulas
  e funções de ajuste ficam com ponto, porque a vírgula separa argumentos.

## Fase 4: mapas

Plano aprovado em 2026-12-03, inclusive a operação de imagem no desenhador (D2): só a área colorida
vira imagem; eixos, barra e textos continuam vetoriais.

1. Mapa de cor de três colunas X, Y, Z. **Feito** (`core/colormap.ts`: grade, faixa, paletas e
   amostragem; campo opcional `Layer.map`, a versão do `.fpj` continua 1; `Painter.image`, com
   `plot/png.ts` para o SVG; menu Gráfico › Mapa de cor…; paletas fogo, cinza, viridis e
   azul-branco-vermelho; linear ou log; contínuo ou em faixas; cores interpoladas ou por célula;
   barra de cores vertical; duplo clique na barra abre as cores; o z aparece na barra de estado).
2. Importar matriz (arquivo em grade).
3. Barra de cores horizontal dentro do gráfico, arrastável.
4. Linhas de contorno.
5. Cortes: clicar no mapa extrai uma curva horizontal ou vertical e marca a linha.

Para depois: figura composta (mapa com cortes ao lado; falta ligar o eixo Y entre painéis
vizinhos). Cascata 3D ficou de fora.

## Trajetórias

- 2D (t, x, y). **Feito** em 2026-12-03 (`plot/trajectory.ts`; campos opcionais `Series.trajectory`
  e `Layer.equalScale`, a versão do `.fpj` continua 1): menu Gráfico › Trajetória…; pontos ligados
  na ordem das linhas; mesma escala em x e y (a moldura encolhe, centrada; não vale com eixo log nem
  com X comum entre painéis); cor segundo t com barra de cores vertical; marcas de começo (círculo) e
  fim (quadrado); setas de sentido; o t do ponto aparece na barra de estado. Qualquer curva ligada a
  uma planilha vira trajetória pelo botão direito.
  O tempo vem sugerido: a coluna t, tempo ou time, ou a primeira de três (`trajectoryColumns` em
  `core/project.ts`); “Número da linha” só quando não sobra coluna ou se escolhido. Colunas com nome
  longo x, y ou z (com ou sem a unidade) são reconhecidas em qualquer ordem, no plano e em 3D; ao
  converter uma curva já desenhada, a ordem dela é mantida.
- 3D (t, x, y, z). Plano aprovado em 2026-12-03, inclusive a ampliação do motor gráfico (D2):
  projeção ortográfica própria, sem mudar o `Painter`; campos opcionais `DataRef.z` e
  `Layer.view3d`, a versão do `.fpj` continua 1.
  1. **Feito** (`plot/projection.ts`, `plot/render3d.ts`, texto e símbolos em `plot/draw.ts`): menu
     Gráfico › Trajetória 3D…; caixa com grade nas faces do fundo e três eixos; curva ordenada por
     profundidade, com cor segundo t, setas, começo e fim; arrastar gira (com desfazer); botão
     direito tem “Vista inicial” e os eixos; limites cortam a curva na caixa; “Adicionar colunas a
     um gráfico” põe outra trajetória na mesma caixa; exportação vetorial.
  2. **Feito** em 2026-12-03: mesma escala nos três eixos (`Layer.equalScale`; os lados da caixa
     ficam proporcionais às faixas; vem marcada quando as três colunas têm a mesma unidade); sombras
     nas faces do fundo (campo opcional `View3D.shadows`); no botão direito, vistas de cima, de
     frente e de lado e “Vista 3D (ângulos)…”; t, x, y e z na barra de estado junto à curva.
  Fora: eixos log, barras de erro, ajustes, faixas, gráfico inserido e vários painéis em 3D.
  Para depois, se pedido: estilo com três eixos saindo da origem.

## Projetos de outro programa (.opj, .opju)

Pedido em 2026-12-03: a dor principal é não poder ver no Mac os gráficos que colaboradores mandam
do Windows. Licença do Fourier passou a GPL-3 (D7) para seguir a liborigin, que lê o `.opj`.
O arquivo vira um projeto do Fourier comum (editável, salvo em `.fpj`); gravar de volta no formato
do outro programa está fora. Na interface, “projeto de outro programa”, sem citar a marca.

1. Planilhas do `.opj`. **Feito** (`core/opj.ts`: `readOpj` lê blocos, colunas, papéis, valores
   numéricos e de texto, nome longo, unidade, comentário e a ordem das colunas na planilha;
   `richFromOpj` converte `\g(d)\-(21)` em `δ_{21}`; `opjToProject` monta as planilhas, pastas
   com várias abas e um relatório “Importação” com o que ficou de fora). Arquivo › Abrir projeto de
   outro programa (.opj)…, ou arrastar o arquivo para a janela. Conferido nos 30 `.opj` do usuário;
   `OPJ_AMOSTRAS=<pasta> npm test` roda o teste sobre uma pasta de arquivos reais (fora do git).
2. Gráficos do `.opj`. **Feito**: `readOpj` lê página, camadas (retângulo, faixas e escala dos
   eixos, ticks, grade, tamanhos de fonte), curvas (colunas pela posição do conjunto de dados,
   tipo, cor, espessura, traço, símbolo), títulos dos eixos, legenda e textos; `opjToProject` monta
   os gráficos ligados às colunas das planilhas, com o mesmo tamanho de página (unidade = 1/600 pol.,
   conferido com um EPS exportado pelo outro programa). Duas camadas no mesmo retângulo com o X
   ligado viram o eixo Y da direita; camadas uma embaixo da outra viram painéis empilhados; texto
   vertical à esquerda vira título do Y; curva de barras de erro vira o erro da curva anterior;
   `%(?X)`, `%(1)`, `\l(2.1)` são resolvidos. A página cresce um pouco quando os títulos não cabem
   (o Fourier espaça números e títulos mais que o original). Ao abrir, o primeiro gráfico fica na
   frente. Conferido nos 25 `.opj` do usuário (Seminários, Pesquisa), sem curvas perdidas.
   Fica de fora, por falta no motor de gráficos (pedir antes, D2): cor dos eixos, legenda sem
   moldura e transparente (a do Fourier é branca e cobre pontos), textos girados fora do Y,
   linhas, setas e figuras desenhadas, eixo escondido de um lado, ticks “nenhum”.
3. `.opju`. **Feito** (`core/opju.ts`: `readForeign` escolhe o leitor pelo cabeçalho; `readOpju`
   devolve o mesmo resultado do `readOpj`, e o resto do caminho é o mesmo). O formato não tem
   descrição pública; o que se sabe: os registros são os blocos do `.opj` com fichas que encurtam
   zeros e repetições; os números das colunas vêm comprimidos com FPC (Burtscher 2007) e os
   valores repetidos só com os bytes altos; partes do arquivo (XML, às vezes um gráfico inteiro)
   vêm em LZ4. A seção das colunas é lida em sequência; a das janelas é varrida registro a
   registro, reconhecendo pastas, abas, colunas (papel, nome longo, unidade, comentário), gráficos,
   camadas, curvas, eixos e anotações pelos mesmos offsets do `.opj`. Sparklines e gráficos e
   tabelas de relatório de ajuste, guardados dentro das abas, ficam de fora. O relatório de
   importação avisa que o formato é novo e pede para conferir com o original. Conferido nos 29
   `.opju` do usuário (versão 4.3268) e nos 282 do acervo de testes do Altaxo (4.3380 e 4.3683,
   só para conferência local, fora do repositório): os 14 pares `.opj`/`.opju` dão
   as mesmas planilhas (conferido em 2026-12-04, depois de corrigir no leitor de `.opj` as colunas
   Single, inteiras e complexas; `valueKind` em `core/opj.ts`). Uma coluna complexa vira duas, a
   parte real e a “(imag.)”; um tipo desconhecido vem como coluna vazia, com aviso. Testes com um `.opju`
   sintético gerado no próprio teste (`tests/unit/opju.test.ts`).
   Falta: conferir gráficos de versões mais novas (o acervo só tem planilhas).
4. Matrizes (feito em 2026-12-07, sem conferência em arquivo real): cada matriz do `.opj`/`.opju`
   vira um item `matrix` do Fourier, uma aba por conjunto de dados (MBook1, MBook1@2…), com os
   valores, as linhas e colunas (cabeçalho da camada: colunas em 0x2b, linhas em 0x52, como na
   liborigin; só valem se baterem com o número de valores) e as coordenadas (anotações X1, X2, Y1,
   Y2 da camada, em texto). No arquivo a linha 1 vem primeiro e fica em Y1; no Fourier a linha de
   cima é a de maior y, então as linhas se invertem quando Y1 < Y2 (e as colunas quando X1 > X2),
   cada valor no mesmo (x, y). Curvas de imagem (220) e contorno (226) de uma matriz viram o mapa
   de cor da camada, apontando para a aba. Nenhum dos 137 projetos do usuário tem matriz; conferido
   com os arquivos de matriz do acervo do Altaxo (Matrix137x179, Matrix71x29, Matrix2x3OfDifferentTypes
   com todos os tipos de número, OneWorksheetOneMatrix; `.opj` e `.opju`, valores esperados dos
   testes do Altaxo; `OPJ_ALTAXO=/pasta npm test`) e com o `origin8_test_tree_import.opj` do LabPlot
   (duas matrizes, uma com duas abas). A janela do outro programa confirma: a linha 1 vai para Y1
   (“Zeile in y abbilden: von 1 bis 5”). No `.opju`, o registro da camada é reconhecido por
   linhas × colunas = número de valores, e o nome da aba não vem (fica MSheet1, MSheet2…).

## Fase 5: distribuição

Em 2026-12-04 o usuário disse que quer publicar em breve, na web e como app para baixar. Plano, na
ordem; matrizes e o resto da Fase 4 ficam para depois do lançamento.

1. Leitor de `.opj` (colunas Single, inteiras e complexas) e menu na própria página para a web e o
   Windows. **Feito** em 2026-12-04 (`MENUS` em `menu.ts`, a mesma ordem no menu nativo do Mac e na
   barra; `ui/menubar.ts`, `ui/shortcuts.ts`; Ajuda › Sobre o Fourier; atalhos escritos como em
   cada sistema; F10 abre a barra pelo teclado).
2. Preparar a publicação. **Feito** em 2026-12-04: exemplos com dados inventados
   (`exemplos/massa-mola.fpj` e `ressonancia.fpj`; os projetos `.opj`/`.opju` que havia na pasta
   saíram também do histórico do git); `README.md`; licença e endereço do código em Sobre o Fourier
   (`aboutCredits` em `menu.ts`) e cópia do `LICENSE` dentro do app; no Mac, o Fourier aparece em
   “Abrir com” para `.opj`/`.opju`, como leitor secundário (`src-tauri/tauri.macos.conf.json`, que
   substitui a lista de tipos de `tauri.conf.json`; no Windows não há associação, para o instalador
   não tomar a extensão de quem já a abre).
3. Mac: `.dmg` universal assinado e notarizado. **Feito** em 2026-12-04
   (`scripts/release-mac.sh tudo`, adaptado do Vieta; a versão 0.1.0 foi aceita pela notarização).
   O macOS mínimo subiu para o 12.3 (`structuredClone` pede o Safari 15.4) e o app ganhou política
   de segurança de conteúdo (`app.security.csp` em `tauri.conf.json`). Falta conferir num Mac Intel
   e num macOS 12.3, e publicar o `.dmg` (só quando o usuário pedir; depois, atualizar o “Como
   instalar” do `README.md`).
4. Web (como a do Vieta). **Feito** em 2026-12-04, conferido só no navegador interno (família do
   Chrome): `npm run build:web` (caminhos relativos e política de conteúdo), gravação no próprio
   arquivo no Chrome e no Edge, rascunho automático, atalhos substitutos (`⌥⇧N`, `⌥⇧P`, `⌥⇧W`),
   aviso em tela de toque; detalhes em `docs/versao-web.md`. Falta o roteiro de teste de lá no
   Safari, no Chrome e no Firefox de verdade, e publicar (só quando o usuário pedir).
5. Windows: instalador (GitHub Actions ou um PC), abrir `.fpj` com duplo clique (os argumentos de
   linha de comando ainda não são lidos), impedir que F5 recarregue a página e perca o projeto,
   conferir numa máquina real.
