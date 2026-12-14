# Fourier

Análise de dados e gráficos científicos no estilo dos programas clássicos de laboratório: planilha
de colunas com X, Y e erros, gráficos com qualidade de publicação, ajustes de curvas, estatística e
FFT. Em português ou inglês (segue o idioma do sistema; muda em Editar › Idioma), leve e sem internet. É um app para macOS, feito também para rodar no Windows e no Linux ([docs/linux.md](docs/linux.md)).

## O que faz

**Planilhas**

- Colunas com papel (X, Y, erro em X, erro em Y, rótulo), nome longo e unidade.
- Importa `.txt`, `.dat` e `.csv`, reconhecendo o separador, a vírgula ou o ponto decimal e o
  cabeçalho. Também se pode arrastar o arquivo para a janela ou colar de uma planilha.
- Valores de uma coluna por fórmula, como `sin(A)*2`.
- Números com ponto ou vírgula decimal, à escolha, em **Editar › Separador decimal**. Ao digitar,
  colar e importar, os dois são aceitos; nas fórmulas usa-se sempre o ponto.
- Casas decimais ou algarismos significativos à escolha em cada coluna (botão direito na coluna);
  muda só o que a planilha mostra.
- Minigráficos (sparklines) no alto das colunas, para ver a forma dos dados sem fazer um gráfico.
  Podem ser removidos de cada planilha, no menu **Planilha** ou com o botão direito numa coluna.

**Gráficos**

- Dispersão, linha e linha com símbolo, com barras de erro e escalas lineares ou logarítmicas.
- Vários painéis com rótulos (a), (b), (c); eixo Y à direita e eixo X no topo; gráfico inserido;
  curvas deslocadas; faixas sombreadas; textos com letras gregas, subscritos e sobrescritos.
- Mapas de cor, com barra de cores linear ou logarítmica.
- Trajetórias em 2D e em 3D, coloridas pelo tempo.
- Modelos de gráfico, para repetir a mesma aparência.
- Cor das curvas e tamanho da fonte direto na barra de ferramentas; seletor com grade, disco de
  cores e códigos HEX, RGB, HSL, HSV e CMYK.

**Análise**

- Ajuste linear e polinomial, com pesos pelos erros.
- Ajuste não linear: gaussiana, lorentziana, Voigt, exponencial, seno (puro ou amortecido), lei de
  potência ou uma função sua, como `y0 + A*exp(-x/t)` ou `exp(-a*x)*sin(b*x)`, com os valores
  iniciais procurados automaticamente; parâmetros com erro e painel de resíduos.
- Estatística descritiva, histograma (por número de intervalos ou pela largura, e alterável com
  duplo clique nas barras), correlação de Pearson, correlação cruzada, autocorrelação e FFT.

**Saída**

- Figuras em PNG, SVG e PDF (os dois últimos vetoriais), ou copiadas como imagem.
- Projetos salvos em `.fpj`, um arquivo de texto (JSON).

## Projetos de outro programa (.opj, .opju)

O Fourier abre projetos `.opj` e `.opju` de outro programa de análise de dados: planilhas e
gráficos viram um projeto do Fourier, que pode ser editado e salvo em `.fpj`. Ele não grava nesses
formatos.

A importação não é completa. Matrizes e parte da aparência dos gráficos ficam de fora, e o formato
`.opju` não tem descrição publicada. Cada importação traz um relatório do que não veio; confira o
resultado com o original antes de confiar nele.

No Mac, use **Arquivo › Abrir projeto de outro programa**, arraste o arquivo para a janela ou, no
Finder, escolha **Abrir com › Fourier**.

## Como instalar

Ainda não há instalador publicado: por ora o app é gerado a partir do código. É preciso ter
[Node.js](https://nodejs.org) 22.12 ou mais novo, [Rust](https://www.rust-lang.org/tools/install) e
os [pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/) do seu sistema.

```bash
git clone https://github.com/marcopolomoreno/fourier.git
cd fourier
npm install
npx tauri build --bundles app
```

No Mac, que precisa ser o macOS 12.3 ou mais novo, o app fica em
`src-tauri/target/release/bundle/macos/Fourier.app`. A versão para Windows ainda não foi conferida
numa máquina real.

## Primeiros passos

1. Abra um dos exemplos, feitos com dados inventados:
   [massa-mola.fpj](exemplos/massa-mola.fpj) (ajuste de reta com pesos e resíduos) ou
   [ressonancia.fpj](exemplos/ressonancia.fpj) (ajuste de lorentzianas).
2. Para os seus dados: **Arquivo › Importar dados**.
3. Selecione as colunas e escolha um tipo no menu **Gráfico**. Duplo clique no gráfico edita os
   eixos, as curvas e a legenda.
4. Ajuste a curva pelo menu **Análise**.
5. Exporte a figura pelo menu **Arquivo**.

Para experimentar mapas de cor e trajetórias, importe
[mapa-exemplo.txt](exemplos/mapa-exemplo.txt),
[trajetoria-exemplo.txt](exemplos/trajetoria-exemplo.txt) ou
[trajetoria3d-exemplo.txt](exemplos/trajetoria3d-exemplo.txt).

Nos textos dos gráficos, `x^{2}` faz sobrescrito, `I_{0}` faz subscrito e `\Delta\nu` escreve Δν.

## Desenvolvimento

```bash
npx tauri dev     # o app, em desenvolvimento
npx vite          # só a interface, no navegador (http://localhost:1420)
npm run build:web # o site, em dist-web/ (ver docs/versao-web.md)
npm test          # testes
npm run check     # tipos
```

O `.dmg` universal para distribuição (assinado com Developer ID e notarizado pela Apple) é gerado
por [scripts/release-mac.sh](scripts/release-mac.sh), que explica no começo o que é preciso ter.

O Fourier também roda no navegador, como site estático: ainda não está publicado, e
[docs/versao-web.md](docs/versao-web.md) conta como gerar e o que muda em relação ao app.

A interface e a numérica são em TypeScript, com motor de gráficos próprio; o
[Tauri](https://tauri.app) cuida da janela e dos arquivos. O plano do projeto está no
[roteiro](docs/ROADMAP.md).

## Licença

© 2026 Marco Polo Moreno de Souza. Desenvolvido com o Claude, da Anthropic.

O Fourier é software livre: pode ser redistribuído e modificado sob os termos da GNU General Public
License, versão 3 ou posterior (arquivo [LICENSE](LICENSE)). É distribuído sem nenhuma garantia.

Os leitores de projetos de outro programa se apoiam em trabalhos livres de outras pessoas,
creditados no começo de [opj.ts](src/core/opj.ts) e [opju.ts](src/core/opju.ts).
