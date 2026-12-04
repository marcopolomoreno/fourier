#!/usr/bin/env bash
# Gera o Fourier.app universal (Apple Silicon e Intel), assinado com Developer ID, e o .dmg
# notarizado, para distribuir fora da App Store.
#
#   scripts/release-mac.sh build      testa, compila e assina o .app (não envia nada)
#   scripts/release-mac.sh notarizar  notariza o .app, grampeia, monta o .dmg, assina, notariza e grampeia
#   scripts/release-mac.sh tudo       os dois, em sequência
#
# Precisa dos dois alvos do Rust (rustup target add aarch64-apple-darwin x86_64-apple-darwin) e de
# um certificado "Developer ID Application" no Chaveiro. Se houver mais de um, escolha com
# APPLE_SIGNING_IDENTITY="Developer ID Application: Nome (TIME)".
#
# A notarização envia o app à Apple, com o perfil do Chaveiro "simufisica-notarizacao" (outro:
# NOTARY_PROFILE=...). Um perfil novo se cria uma vez, com a senha de app digitada por você:
#   xcrun notarytool store-credentials NOME --apple-id SEU_ID --team-id SEU_TIME
set -euo pipefail
cd "$(dirname "$0")/.."

PROFILE="${NOTARY_PROFILE:-simufisica-notarizacao}"
ALVO=universal-apple-darwin
BUNDLE="src-tauri/target/$ALVO/release/bundle"
APP="$BUNDLE/macos/Fourier.app"
VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
DMG="$BUNDLE/dmg/Fourier_${VERSION}_universal.dmg"

identidade() {
  if [ -n "${APPLE_SIGNING_IDENTITY:-}" ]; then
    echo "$APPLE_SIGNING_IDENTITY"
    return
  fi
  local achadas
  achadas="$(security find-identity -v -p codesigning \
    | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | sort -u)"
  if [ -z "$achadas" ] || [ "$(wc -l <<<"$achadas")" -ne 1 ]; then
    echo "Esperava um certificado 'Developer ID Application' no Chaveiro; defina APPLE_SIGNING_IDENTITY." >&2
    exit 1
  fi
  echo "$achadas"
}

construir() {
  # Nunca mexer num Fourier aberto a partir desta pasta: a compilação troca o .app em uso.
  if pgrep -f "$PWD/$APP/Contents/MacOS/" >/dev/null; then
    echo "O Fourier gerado por este script está aberto. Feche-o antes de compilar." >&2
    exit 1
  fi
  local id
  id="$(identidade)"
  echo "== Conferindo tipos e testes"
  npm run check
  npm test
  echo "== Compilando e assinando"
  rm -rf "$APP" "$BUNDLE/dmg"
  APPLE_SIGNING_IDENTITY="$id" npx tauri build --target "$ALVO" --bundles app
  echo "== Conferindo a assinatura e as arquiteturas"
  codesign --verify --deep --strict --verbose=2 "$APP"
  codesign -dvv "$APP" 2>&1 | grep -E "Authority|TeamIdentifier|flags|Timestamp"
  local arqs
  arqs="$(lipo -archs "$APP/Contents/MacOS/fourier")"
  echo "Arquiteturas: $arqs"
  [[ "$arqs" == *arm64* && "$arqs" == *x86_64* ]] || { echo "O app não saiu universal." >&2; exit 1; }
}

# Envia, espera o veredito e mostra o log se não for aceito.
notarizar_arquivo() {
  local arquivo="$1" saida id
  saida="$(xcrun notarytool submit "$arquivo" --keychain-profile "$PROFILE" --wait 2>&1)" || true
  echo "$saida"
  if ! grep -q "status: Accepted" <<<"$saida"; then
    id="$(grep -m1 -E "^\s*id:" <<<"$saida" | awk '{print $2}')" || true
    [ -n "$id" ] && xcrun notarytool log "$id" --keychain-profile "$PROFILE" || true
    echo "Notarização recusada ou interrompida: $arquivo" >&2
    exit 1
  fi
}

notarizar() {
  [ -d "$APP" ] || { echo "Rode antes: scripts/release-mac.sh build" >&2; exit 1; }
  local id
  id="$(identidade)"
  tmp="$(mktemp -d)"
  trap 'rm -rf "${tmp:-}"' EXIT

  echo "== Notarizando o .app"
  ditto -c -k --keepParent "$APP" "$tmp/Fourier.zip"
  notarizar_arquivo "$tmp/Fourier.zip"
  xcrun stapler staple "$APP"

  echo "== Montando o .dmg com o .app já grampeado"
  mkdir -p "$tmp/disco" "$BUNDLE/dmg"
  ditto "$APP" "$tmp/disco/Fourier.app"
  ln -s /Applications "$tmp/disco/Applications"
  rm -f "$DMG"
  hdiutil create -volname "Fourier" -srcfolder "$tmp/disco" -fs HFS+ -format UDZO -ov "$DMG"
  codesign --force --sign "$id" --timestamp "$DMG"

  echo "== Notarizando o .dmg"
  notarizar_arquivo "$DMG"
  xcrun stapler staple "$DMG"

  echo "== Verificação final"
  xcrun stapler validate "$APP"
  xcrun stapler validate "$DMG"
  spctl -a -vvv -t exec "$APP"
  spctl -a -vvv -t open --context context:primary-signature "$DMG"
  shasum -a 256 "$DMG"
  echo "Pronto: $DMG"
}

case "${1:-}" in
  build) construir ;;
  notarizar) notarizar ;;
  tudo) construir; notarizar ;;
  *) sed -n 2,14p "$0"; exit 1 ;;
esac
