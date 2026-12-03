# Roteiro

Cada fase termina com algo que se usa, com testes passando e commits pequenos. Escopo combinado
com o usuário em 2026-12-02: gráficos básicos (os que aparecem nos artigos dele), ajustes básicos,
estatística (descritiva, Pearson, correlação cruzada e autocorrelação), FFT; dados em `.txt` e
`.csv`; começar do zero (sem abrir `.opju`); vai ser usado também por alunos.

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
- A seta de recolher do explorador funciona sempre; o item ativo só é reaberto quando muda.
- Escolhas dos diálogos lembradas (`ui/prefs.ts`, armazenamento local da janela): FFT, ajuste,
  correlações, histograma e PNG; Arquivo › Restaurar escolhas padrão dos diálogos apaga tudo.
- Estatística descritiva em dois blocos lado a lado (“Posição” e “Média e dispersão”): medidas nas
  linhas, uma coluna de valores por coluna de dados; em janela estreita o segundo bloco desce. Um só
  “Copiar” leva os dois blocos como uma tabela (`descriptiveTables` em `core/stats.ts`; campo
  opcional `ReportItem.sideBySide`). Relatórios já salvos ficam como estavam.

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

## Fase 5: distribuição

1. `.app` assinado e `.dmg` notarizado (como o `release-mac.sh` do Vieta).
2. Build para Windows para os alunos.
3. Versão web (talvez, como a do Vieta).
