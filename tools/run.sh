#!/bin/sh
# `tools/run.sh <file.ts|file.mjs|bin> [args…]`: Bun when it is installed, Node otherwise (`vpx` for a file, `vp exec`
# for a package bin). ECO_RUNTIME=node forces Node, to tell a Bun difference from a bug.
# Only for commands checked on both (README.md, Working on the code): `vp dev`/`vp test` and tools/audit.ts fail on Bun.
set -e
target=$1
shift
if [ "${ECO_RUNTIME:-}" != node ] && command -v bun >/dev/null 2>&1; then
  case $target in
    *.ts | *.mts | *.js | *.mjs) exec bun "$target" "$@" ;;
    *) exec bun --bun "node_modules/.bin/$target" "$@" ;;
  esac
fi
case $target in
  *.ts | *.mts | *.js | *.mjs) exec vpx "$target" "$@" ;;
  *) exec vp exec "$target" "$@" ;;
esac
