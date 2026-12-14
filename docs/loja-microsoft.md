# Publicar na Microsoft Store

O Fourier vai como pacote **MSIX** (arquivo `.appx`): a loja assina o pacote, sem certificado pago.

## 1. Reservar o nome (uma vez)

**Feito em 2026-12-14**: nome “Fourier” reservado e identidade preenchida. Store ID `9N56RP55XJMW`
(página, depois de publicado: <https://apps.microsoft.com/detail/9N56RP55XJMW>).

No [Partner Center](https://partner.microsoft.com/dashboard): **Apps e jogos ▸ Novo produto ▸
Aplicativo MSIX ou PWA**, e reserve o nome **Fourier**. Se estiver ocupado, escolha outro e troque
o `DisplayName` (duas vezes) em `src-tauri/msix/AppxManifest.xml`: ele precisa ser igual a um nome
reservado.

Depois, em **Gerenciamento do produto ▸ Identidade do produto**, copie o valor de
**Package/Identity/Name** para o campo `name` de `src-tauri/msix/identidade.json`. Os outros dois
campos (`publisher` e `publisherDisplayName`) são da conta, iguais aos do SimuFísica, e já estão
preenchidos.

## 2. Gerar o pacote

```powershell
powershell -ExecutionPolicy Bypass -File scripts\msix.ps1
```

Sai em `src-tauri\target\msix\Fourier_<versão>.0_x64.appx` (é o formato MSIX). Precisa de Node, Rust e do Windows SDK.
A versão vem do `tauri.conf.json`; **cada envio precisa de uma versão maior** (mude também no
`package.json` e no `Cargo.toml`).

## 3. Testar antes de enviar

```powershell
powershell -ExecutionPolicy Bypass -File scripts\msix.ps1 -Sign
```

Além do pacote da loja, sai `Fourier_<versão>.<n>_x64_teste.appx`, assinado: instale com dois cliques
(ou `Add-AppxPackage -Path <arquivo>`). O `<n>` sobe a cada teste, e o novo instala por cima do
anterior.

O teste é um app à parte, **Fourier (teste)** (`Fourier.Teste`): convive com o que for baixado da
loja. No pacote da loja o 4º número fica sempre **0** (exigência dela); para publicar uma
atualização, suba um dos três primeiros (1.0.1, 1.1.0…). Para remover: `Get-AppxPackage *Fourier* | Remove-AppxPackage`.
Envie à loja o arquivo **sem** `_teste`.

O script assina com o certificado de assinatura de código do seu usuário que tem o mesmo nome do
`publisher`. **Uma vez só**, importe o que você criou para o SimuFísica (o Windows pede a senha do
`.pfx`):

```powershell
Import-PfxCertificate -FilePath "D:\xampp\htdocs\simufisica\certificados\Certificado_APPX.pfx" -CertStoreLocation Cert:\CurrentUser\My -Password (Read-Host "Senha do .pfx" -AsSecureString)
```

A parte pública desse certificado já está marcada como confiável neste computador. Em outro
computador, crie um certificado no PowerShell:

```powershell
New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=116A41D1-280F-4443-8FE6-08119E2C86EE" -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddYears(3)
```

e, num PowerShell **como administrador**, marque só a parte pública como confiável para pacotes:

```powershell
$c = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object Subject -eq "CN=116A41D1-280F-4443-8FE6-08119E2C86EE" | Select-Object -Last 1
Export-Certificate -Cert $c -FilePath "$env:TEMP\teste.cer"
Import-Certificate -FilePath "$env:TEMP\teste.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople
```

### Ícone sem a placa azul

O Windows põe o ícone sobre uma placa na cor de destaque quando falta a variante do tema. O pacote
leva os ícones `targetsize` nas formas `unplated` (tema escuro) e `lightunplated` (tema claro), e
`BackgroundColor="#FFFFFF"` no manifesto (`transparent` vira a cor de destaque).

## 4. Preencher o envio

- **Pacotes**: enviar o `.appx` (o sem `_teste`).
- **Preço**: gratuito.
- **Propriedades**: categoria *Educação*. À pergunta sobre informações pessoais, **Não**.
  - Política de privacidade:
    `https://github.com/marcopolomoreno/fourier/blob/master/docs/privacidade.md`
  - Site: `https://github.com/marcopolomoreno/fourier`
  - Suporte: `https://github.com/marcopolomoreno/fourier/issues`
- **Classificação etária**: responder o questionário (não há conteúdo sensível, compras,
  comunicação entre usuários nem acesso à internet).
- **Opções de envio**: justificar a capacidade restrita `runFullTrust` com o texto abaixo.

> Fourier is a Win32 desktop application (Rust and WebView2, built with Tauri) packaged as MSIX.
> runFullTrust is required to run its Win32 executable. It is used to open and save the files the
> user chooses (projects, data files, exported figures) and to copy graphs to the clipboard as
> vector images. The app does not require elevation, does not install drivers or services and does
> not access the network.

- **Capturas de tela**: pelo menos 1 (melhor 4 ou mais), PNG de 1366 × 768 ou maior, por idioma.
  Sugestão: ajuste com resíduos, painéis empilhados, mapa de cor e a planilha. Usar os exemplos ou
  dados inventados, não dados de artigos.

## 5. Textos da página

**Cuidado**: não citar nomes de outros programas (nem “Origin”) no título, na descrição, nos termos
de busca ou nas capturas. A descrição não aceita endereços da internet.

### Português (Brasil)

Descrição curta:

> Análise de dados e gráficos científicos: planilha, ajustes de curvas, estatística e FFT. Leve,
> sem internet e gratuito.

Descrição:

> O Fourier é um programa de análise de dados e gráficos científicos para laboratório, pesquisa e
> ensino. Os dados ficam numa planilha de colunas X, Y e erros e viram gráficos com qualidade de
> publicação.
>
> Importa arquivos de texto (.txt, .dat, .csv), com ponto ou vírgula decimal. Calcula colunas por
> fórmulas, faz ajustes lineares, polinomiais e não lineares (gaussiana, lorentziana, Voigt,
> exponencial, seno, lei de potência ou uma função sua), com erros dos parâmetros e painel de
> resíduos. Tem estatística descritiva, histograma, correlações e transformada de Fourier.
>
> Os gráficos podem ter vários painéis, dois eixos Y, gráfico inserido, mapas de cor e trajetórias
> em 2D e 3D. A figura sai em PNG, SVG ou PDF, ou é copiada como vetor para colar em outros
> programas.
>
> Abre também projetos .opj e .opju de outro programa de análise de dados (importação parcial).
>
> Em português e inglês. Funciona sem internet e não coleta dados. Software livre (GPL-3.0).

Recursos do produto (um por linha):

- Planilha com colunas X, Y e erros, e fórmulas
- Gráficos com qualidade de publicação
- Ajustes lineares e não lineares, com função própria
- Estatística, histograma, correlações e FFT
- Mapas de cor e trajetórias em 2D e 3D
- Exporta em PNG, SVG e PDF
- Funciona sem internet

Termos de busca (no máximo 7): `gráficos científicos`, `análise de dados`, `ajuste de curvas`,
`FFT`, `planilha`, `física`, `laboratório`.

### English (United States)

Short description:

> Scientific data analysis and graphing: worksheet, curve fitting, statistics and FFT.
> Lightweight, offline and free.

Description:

> Fourier is a data analysis and scientific graphing program for the lab, research and teaching.
> Your data sits in a worksheet of X, Y and error columns and becomes publication-quality graphs.
>
> It imports text files (.txt, .dat, .csv) with a decimal point or comma. It computes columns from
> formulas and performs linear, polynomial and nonlinear fits (Gaussian, Lorentzian, Voigt,
> exponential, sine, power law or your own function), with parameter errors and a residual panel.
> It includes descriptive statistics, histograms, correlations and the Fourier transform.
>
> Graphs can have several panels, two Y axes, insets, color maps and 2D and 3D trajectories.
> Figures are exported as PNG, SVG or PDF, or copied as vectors to paste into other programs.
>
> It also opens .opj and .opju projects from another data analysis program (partial import).
>
> Available in English and Portuguese. Works offline and collects no data. Free software
> (GPL-3.0).

Product features:

- Worksheet with X, Y and error columns, and formulas
- Publication-quality graphs
- Linear and nonlinear fits, including your own function
- Statistics, histograms, correlations and FFT
- Color maps and 2D and 3D trajectories
- Exports PNG, SVG and PDF
- Works offline

Search terms (at most 7): `scientific graphing`, `data analysis`, `curve fitting`, `FFT`,
`plotting`, `physics`, `laboratory`.

## Antes de enviar

- O código da mesma versão do pacote precisa estar no GitHub (exigência da GPL). Vale marcar a
  versão com uma etiqueta, como `v1.0.0`.
- O endereço da política de privacidade só funciona depois que `docs/privacidade.md` estiver no
  GitHub.
