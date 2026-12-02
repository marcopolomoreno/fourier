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

## Fase 2: análise

1. Ajuste não linear (Levenberg–Marquardt): Gauss, Lorentz, Voigt, exponencial, seno amortecido
   e função do usuário; painel de resíduos.
2. FFT (amplitude, potência, fase; janelas), com resultado numa planilha nova.
3. Correlação de Pearson (com valor-p), correlação cruzada e autocorrelação.
4. Histograma com ajuste gaussiano.
5. Exportar PDF.

## Fase 3: figuras de artigo

1. Vários painéis numa figura (empilhados com X comum, grade), rótulos (a), (b), (c).
2. Duplo eixo Y; eixo X extra no topo com outra escala.
3. Gráfico inserido.
4. Curvas deslocadas verticalmente com rótulo junto à curva.
5. Faixa sombreada (entre duas curvas ou ± erro).
6. Texto com subscrito, sobrescrito e letras gregas; editar clicando no gráfico.

## Fase 4: mapas

1. Matriz de dados (de três colunas X, Y, Z ou importada como grade).
2. Mapa de cor com barra de cores (linear e log) e contorno.
3. Cascata 3D de curvas (talvez).

## Fase 5: distribuição

1. `.app` assinado e `.dmg` notarizado (como o `release-mac.sh` do Vieta).
2. Build para Windows para os alunos.
3. Versão web (talvez, como a do Vieta).
