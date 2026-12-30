// Runs the emulation. It never returns to the event loop while a game is running:
// everything it needs from the page comes through shared memory.
importScripts('shared.js', 'core.js');

const CLOCK = 3072000;          // ticks per second
const SLACK = 0.5;              // ms the emulation may run ahead of the clock
const MAX_LAG = 50;             // ms; after a longer hiccup, do not try to catch up
const SAVE_INTERVAL = 150;      // frames

onmessage = async ({ data: { memory, rom, save } }) => {
    try {
        const shared = openShared(memory);
        const { control, link, sound, picture } = shared;
        const core = await createCore();

        let epoch = null;           // time of tick 0
        const timeOf = t => epoch + t * 1000 / CLOCK;

        core.hostWait = t => {
            const now = performance.now();
            if (epoch === null) epoch = now - t * 1000 / CLOCK;
            let ahead = timeOf(t) - now;
            if (ahead < -MAX_LAG) {
                epoch -= ahead;
                Atomics.add(control, C.LAG, Math.round(-ahead));
            }
            while (ahead > SLACK) {
                Atomics.wait(control, C.SLEEP, 0, ahead);
                ahead = timeOf(t) - performance.now();
            }
        };
        core.hostReceive = () => {
            const at = control[C.LINK_READ];
            if (at === Atomics.load(control, C.LINK_WRITE)) return -1;
            const value = link[at];
            Atomics.store(control, C.LINK_READ, (at + 1) % LINK_SIZE);
            return value;
        };
        core.hostSend = value => postMessage({ type: 'link', value });

        const address = core._malloc(rom.length);
        core.HEAPU8.set(rom, address);
        const rate = core._ws_load(address, rom.length);
        if (!rate) throw new Error('This file is not a WonderSwan ROM the emulator can run');
        const saveSize = core._ws_save_size();
        const saved = () => core.HEAPU8.subarray(core._ws_save_data(), core._ws_save_data() + saveSize);
        if (save && saveSize) saved().set(save.subarray(0, saveSize));
        let lastSave = saveSize ? saved().slice() : null;
        const newSave = new Uint8Array(new SharedArrayBuffer(saveSize));    // written by the page
        const keepSave = (always = false) => {
            const now = saveSize ? saved() : null;
            if (now && (always || now.some((value, i) => value !== lastSave[i]))) {
                lastSave = now.slice();
                postMessage({ type: 'save', data: lastSave });
            }
        };
        postMessage({ type: 'ready', rate, newSave });

        for (let frame = 1; !Atomics.load(control, C.STOP); frame++) {
            const request = Atomics.exchange(control, C.SAVE, 0);
            if (request === 2) {
                saved().set(newSave);
                core._ws_reset();
            }
            if (request) keepSave(true);
            if (Atomics.exchange(control, C.RESET, 0)) core._ws_reset();
            core._ws_run(Atomics.load(control, C.BUTTONS));

            const next = control[C.PICTURE] + 1;
            const from = core._ws_picture() >> 1;
            picture.set(core.HEAPU16.subarray(from, from + WIDTH * HEIGHT), (next & 1) * WIDTH * HEIGHT);
            Atomics.store(control, C.PICTURE, next);

            const count = core._ws_sound_frames();
            const samples = core._ws_sound() >> 1;
            let write = control[C.SOUND_WRITE];
            const room = (Atomics.load(control, C.SOUND_READ) - write - 1 + SOUND_SIZE) % SOUND_SIZE;
            for (let i = 0; i < Math.min(count, room); i++) {
                sound[write * 2] = core.HEAP16[samples + i * 2];
                sound[write * 2 + 1] = core.HEAP16[samples + i * 2 + 1];
                write = (write + 1) % SOUND_SIZE;
            }
            Atomics.store(control, C.SOUND_WRITE, write);

            if (frame % SAVE_INTERVAL === 0) keepSave();
        }
        keepSave();
        postMessage({ type: 'stopped' });
    } catch (error) {
        postMessage({ type: 'error', message: error.message });
    }
};
