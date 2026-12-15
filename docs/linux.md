# Fourier no Linux

Três formas de distribuir: `.deb`, AppImage e snap (Snap Store). O Flathub fica para depois: a
política dele não aceita manifesto com conteúdo gerado por IA, então não há manifesto aqui.

Ambiente usado: Linux Mint 21.3 (base Ubuntu 22.04) numa máquina virtual, 2026-12-14.

## Preparar a máquina

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev librsvg2-dev
```

Node 22 (nvm) e Rust (rustup). Depois, na pasta do projeto: `npm install`.

```bash
npm run check
npm test
npx tauri dev
```

## Gerar o .deb e o AppImage

```bash
npx tauri build
```

Saem em `src-tauri/target/release/bundle/deb/` e `.../appimage/`. Na primeira vez, o Tauri baixa
do GitHub as ferramentas do AppImage (`linuxdeploy` e outras).

O que é só do Linux está em `src-tauri/tauri.linux.conf.json` (o Tauri o junta ao
`tauri.conf.json` só no Linux) e em `src-tauri/linux/mime.xml`, que ensina ao sistema que `*.fpj`
é um projeto do Fourier. Sem ele o duplo clique não funciona.

- Os pacotes gerados no 22.04 precisam de um sistema desse ano ou mais novo (Ubuntu 22.04+,
  Mint 21+).
- O `.deb` é pequeno e usa o WebKitGTK do sistema; instala com `sudo apt install ./Fourier_….deb`.
- O AppImage leva as bibliotecas junto (cerca de 88 MB). Precisa de `chmod +x` e do `libfuse2`. Ele
  não registra o `.fpj` sozinho.

### Para distribuir fora da loja (GitHub)

Copiar os dois pacotes para `dist-linux/` (fora do git) com a soma de verificação, e anexá-los a uma
versão no GitHub:

```bash
mkdir -p dist-linux && cp src-tauri/target/release/bundle/deb/*.deb src-tauri/target/release/bundle/appimage/*.AppImage dist-linux/
(cd dist-linux && sha256sum *.deb *.AppImage > SHA256SUMS)
```

- Gerar numa máquina com o sistema mais antigo que se quer atender: os pacotes pedem pelo menos o
  Ubuntu 22.04 / Mint 21 / Debian 12 (glibc 2.35).
- O `.deb` é o que faz o duplo clique em `.fpj` funcionar sem passo extra. O AppImage serve a outras
  distribuições e a quem não tem permissão de administrador, mas não registra o tipo de arquivo.
- Nenhum dos dois se atualiza sozinho. Só há pacotes `amd64`.

## Diferenças no Linux

| Assunto | Como é |
|---|---|
| Menus e atalhos | A barra de menus da página, como no Windows, com Ctrl |
| Fontes dos gráficos | Arial, Times New Roman e Courier New caem nas Liberation, de mesmas medidas; Helvetica e Palatino, nas equivalentes livres; Georgia e Verdana não existem e são trocadas por uma do mesmo tipo |
| Fonte da interface | Ubuntu, se houver; senão a sem serifa do sistema |
| Diálogo de abrir | Diferencia maiúsculas; por isso os filtros levam as duas formas (`csv` e `CSV`) |
| Copiar gráfico | Só como imagem PNG (a cópia em vetor é do Mac e do Windows) |
| Idioma | Segue o do sistema (`LANG`), ou o menu Editar ▸ Idioma |

O WebKitGTK não resolve a fonte CSS `system-ui` nem aceita a substituta que o `fontconfig` indica
para a Georgia; por isso a lista de reserva de cada fonte está no código (`fallbackFonts`, em
`src/plot/painter.ts`).

## Testes feitos (2026-12-14)

No app de desenvolvimento ou no AppImage, dentro de um Xephyr (servidor X numa janela):

- importar `.csv` com `;` e vírgula decimal, nome com acentos e extensão em maiúsculas;
- arrastar um `.fpj` para a janela; abrir um `.fpj` passado na linha de comando;
- salvar `.fpj`; exportar PNG, SVG e PDF; copiar o gráfico com Ctrl+C;
- fontes dos gráficos; menus; sistema em inglês; fechar com alterações não salvas;
- `.deb` instalado: `.fpj` reconhecido e aberto pelo Fourier (`gio open`, como no duplo clique),
  com espaços no nome.

Na máquina virtual, a janela demora alguns segundos para desenhar (renderização por software,
sem aceleração 3D). Os avisos `libEGL warning` no terminal vêm disso.

## Snap

**Publicado na Snap Store em 2026-12-14** (versão 1.0.0, canal `stable`):
<https://snapcraft.io/fourier>. Instala com `sudo snap install fourier`; para salvar em pen drive,
o usuário roda `sudo snap connect fourier:removable-media`. A configuração está em `snap/`.

Falta registrar o teste do snap instalado (abrir e salvar arquivos na pasta pessoal).

O WebKit não vai dentro do pacote: vem da extensão `gnome` (snap `gnome-42-2204`), que traz a mesma
versão e a atualiza. Com a cópia junto o snap tinha 124 MB; sem ela, 1,8 MB.

### Preparar as ferramentas

O Mint bloqueia o `snapd` por padrão:

```bash
sudo rm /etc/apt/preferences.d/nosnap.pref
sudo apt update && sudo apt install snapd
sudo snap install snapcraft --classic
sudo snap install lxd
sudo /snap/bin/lxd init --auto
sudo usermod -aG lxd $USER
```

Se aparecer “too early for operation”, esperar um minuto e repetir. No fim, reiniciar (ou, sem
reiniciar, rodar a construção com `sg lxd -c scripts/snap.sh`).

### Construir e testar

```bash
scripts/snap.sh
sudo snap install ./fourier_*.snap --dangerous
sudo snap connect fourier:removable-media
```

A testar: salvar na pasta pessoal (a gravação cria um `.tmp-fourier` ao lado do arquivo e o
renomeia) e, se for o caso, num pen drive.

Pontos de atenção:

- `scripts/snap.sh` constrói a partir de uma cópia limpa: o `source: .` do `snapcraft` levaria
  junto `node_modules` e `src-tauri/target` (vários GB).
- **Duplo clique num `.fpj`.** Um snap não consegue registrar tipos de arquivo no sistema
  ([pedido aberto no snapd](https://bugs.launchpad.net/snapd/+bug/1849094)). Confirmado em
  2026-12-15 num Ubuntu só com o snap: o `.fpj` abre no editor de texto, porque o sistema não sabe
  que é um projeto do Fourier. O `.deb` registra o tipo e funciona. Quem instalou o snap resolve
  uma vez, por usuário:

  ```bash
  mkdir -p ~/.local/share/mime/packages
  cp /snap/fourier/current/usr/share/mime/packages/com.marcopolomoreno.fourier.xml ~/.local/share/mime/packages/
  update-mime-database ~/.local/share/mime
  ```

  Tornar isso automático exigiria que o snap escrevesse em `~/.local/share/mime` (interface
  `personal-files`, que só a loja aprova, a pedido no fórum) e deixaria o arquivo para trás ao
  desinstalar. Não foi feito.

### Publicar uma versão nova

Aumentar a versão em `tauri.conf.json`, `package.json`, `Cargo.toml` e `snap/snapcraft.yaml`, e:

```bash
scripts/snap.sh
snapcraft login
snapcraft upload --release=stable fourier_*.snap
```

Página da loja (descrição e capturas, que estão em `docs/loja/`):
<https://snapcraft.io/fourier/listing>.
