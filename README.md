# ws_web_emulator

A WonderSwan emulator that runs in the web browser, as an add-on for [ws_online](https://github.com/SourceK78/ws_online). It takes the place of a console and its serial cable: a game in the browser is linked to the opponent in the same room, who may use a real WonderSwan or the emulator.

It does not run on its own: the page, the server and the connection to the opponent are part of ws_online.

- The game runs in the player's browser. The ROM and the save data are not sent to the server or to the opponent.
- No ROMs are included, and no BIOS is needed. Please use ROMs you dumped from your own cartridges.

## Install

1. Build the emulator into the `static/` folder of ws_online (see [Build](#build)), so that `static/emulator/emulator.js` exists.
2. Reload the page. `Play with Emulator (choose ROM)` appears next to the serial port button.

ws_online needs a version that supports the emulator. To remove the emulator, delete `static/emulator/`.

The page must be opened over HTTPS or on `localhost`.

## Play

1. Enter a Client ID, press `Play with Emulator (choose ROM)` and choose a `.ws` or `.wsc` file.
2. Create a room, or join one.
3. Start link play in the game on both sides.

In GunPey, one player chooses `2 PLAYER` first, and the other one two or three seconds later. If both choose it at almost the same time, the game stays on the waiting screen.

| Control | |
|---|---|
| Keyboard | The keys are shown below the picture |
| Phone | Buttons are shown on the screen. `Full Screen` enlarges the picture, and ✕ at the top right goes back |
| beatmania | `5-Key Mode` shows five keys and a turntable on the screen, for `SET A` of the game's `KEY SET` option: Y1, Y2, Y3, X2, X3, and B for the turntable. It is remembered for the game |
| Controller | Connect it and press a button. If the buttons do not fit, use `Assign Buttons`; the assignment is kept in the browser |

Limits:

- The emulation may slow down in a hidden tab.
- After reloading the page, the ROM has to be chosen again.
- Save data is kept in the browser (IndexedDB), separately for each ROM, and is lost if the site's data is deleted. `Export Save` writes it to a `.sav` file, and `Import Save` reads one and restarts the game. Use them for backups and to move to another device. The file is the plain contents of the cartridge's save memory (SRAM or EEPROM), as cartridge dumpers and other emulators use it, for example RetroArch's `.srm` with this core. `Import Save` also accepts longer files if the rest is blank or repeats the data, and 32 KB files for games with 8 KB (save type 1), of which it uses the first 8 KB.
- Tested with Edge on Windows and with an Android phone. iPhones have not been tested.

## Build

You need [Emscripten](https://emscripten.org/) (built with 7.0.5) and Python.

```
git clone --recursive https://github.com/SourceK78/ws_web_emulator
cd ws_web_emulator
EMSDK=/path/to/emsdk ./build.sh
```

This makes `dist/emulator/`. To build straight into ws_online, name the folder: `./build.sh /path/to/ws_online/static/emulator`. On Windows, use Git Bash.

GitHub's "Download ZIP" lacks `core/`, so please clone as above. `./release.sh VERSION` makes two archives in `dist/`: the built files, and the complete source including `core/`.

## Contents

| Path | |
|---|---|
| `core/` | [beetle-wswan-libretro](https://github.com/libretro/beetle-wswan-libretro) as a submodule, unmodified |
| `bridge/bridge.c` | Runs the core in real time and joins its link port to the browser |
| `web/` | Emulation thread, picture, sound, input and save data |

The buttons and the picture area belong to ws_online (`static/index.html`, `static/styles.css`). `EmulatorPort` in `web/emulator.js` has the parts of the Web Serial `SerialPort` that ws_online uses. The emulation shares memory between threads, so the server has to send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.

If the core ever has to be changed, put the changes into `patches/` and let `build.sh` apply them, so that `core/` stays the original.

## License

GNU General Public License, version 2 (see [LICENSE](LICENSE)). The core is Beetle WonderSwan, a libretro port of Mednafen, which is based on Cygne; see the notices in its source files. Emscripten's runtime in the built files is under the MIT license.

If you run a site with this emulator, you distribute it: offer its complete source, including any changes, and keep the license notice.

This project was created using Claude Code. It comes without any warranty.
