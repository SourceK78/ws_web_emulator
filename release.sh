#!/bin/sh
# Makes two archives in dist/:
#   ws_web_emulator-VERSION.zip          the emulator/ folder to put into ws_online's static/
#   ws_web_emulator-VERSION-source.zip   the complete source, including core/
# GitHub's own "Source code" archives lack core/, which is a submodule.
set -e
VERSION=${1:?usage: ./release.sh VERSION}
cd "$(dirname "$0")"
PYTHON=${PYTHON:-python}
if [ -n "$(git diff --name-only; git ls-files -o --exclude-standard)" ]; then
  echo "There are changes that are not in git yet. Add them first."; exit 1
fi
rm -rf dist
./build.sh
NAME=ws_web_emulator-$VERSION
mkdir "dist/$NAME"
git archive "$(git write-tree)" | tar -x -C "dist/$NAME"
git -C core archive "$(git rev-parse :core)" | tar -x -C "dist/$NAME/core"
"$PYTHON" - "$NAME" <<'PY'
import shutil, sys
name = sys.argv[1]
shutil.make_archive(f"dist/{name}", "zip", "dist", "emulator")
shutil.make_archive(f"dist/{name}-source", "zip", "dist", name)
PY
rm -r "dist/$NAME"
ls -l dist/*.zip
