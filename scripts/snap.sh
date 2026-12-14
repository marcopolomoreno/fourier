#!/bin/sh
# Constrói o snap a partir de uma cópia limpa do projeto: sem o que o git ignora (node_modules e
# target pesam vários GB e seriam copiados para dentro do ambiente de construção). O .snap volta
# para a raiz do projeto. Argumentos vão para o snapcraft (ex.: scripts/snap.sh --verbose).
set -eu
cd "$(dirname "$0")/.."
project=$(pwd)
# a mesma pasta sempre: o snapcraft reaproveita o ambiente de construção dela
stage="${XDG_CACHE_HOME:-$HOME/.cache}/fourier-snap"
mkdir -p "$stage"
find "$stage" -mindepth 1 -delete
git ls-files --cached --others --exclude-standard -z | tar --null -T - -cf - | tar -xf - -C "$stage"
cd "$stage"
snapcraft pack "$@"
mv ./*.snap "$project/"
