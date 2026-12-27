#!/bin/sh
# Builds the files for ws_online's static/emulator/ folder. Needs Emscripten and Python.
#   ./build.sh [OUTPUT_FOLDER]        (default: dist/emulator)
# EMSDK is the folder of the Emscripten SDK.
set -e
cd "$(dirname "$0")"
OUT=${1:-dist/emulator}
EMSDK=$(cd "${EMSDK:-../../emsdk}" && { pwd -W 2>/dev/null || pwd; })   # pwd -W: Git Bash on Windows
export EM_CONFIG="$EMSDK/.emscripten"
PYTHON=${PYTHON:-python}
C=core; W=$C/mednafen/wswan
CORE_VERSION=77d2650
[ -f $C/libretro.c ] || { echo "core/ is empty. Run: git submodule update --init"; exit 1; }
mkdir -p "$OUT"
"$PYTHON" "$EMSDK/upstream/emscripten/emcc.py" -O3 -DNDEBUG -DINLINE=inline -DFRONTEND_SUPPORTS_RGB565 \
  -DMEDNAFEN_VERSION_NUMERIC=931 -D__LIBRETRO__ -DGIT_VERSION="\"$CORE_VERSION\"" \
  -Wno-deprecated-non-prototype \
  -I$C -I$C/mednafen -I$C/mednafen/include -I$C/libretro-common/include \
  bridge/bridge.c $C/libretro.c $W/sound.c $W/interrupt.c $W/comm.c $W/rtc.c $W/gfx.c \
  $W/wswan-memory.c $W/v30mz.c $W/eeprom.c $C/mednafen/sound/Blip_Buffer.c \
  $C/mednafen/state.c $C/mednafen/settings.c \
  -sMODULARIZE -sEXPORT_NAME=createCore -sENVIRONMENT=worker,node -sINITIAL_MEMORY=64MB \
  -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16,HEAPU16 \
  -o "$OUT/core.js"
cp web/*.js "$OUT/"
cp LICENSE "$OUT/LICENSE.txt"
ls -l "$OUT"
