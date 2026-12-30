// A WonderSwan emulator that takes the place of a serial port in app.js.
// The ROM and the save data stay in this browser.

const EMULATOR_PATH = '/static/emulator/';

// Bits of the core's joypad
const PAD = { B: 0, START: 3, X1: 4, X3: 5, X4: 6, X2: 7, A: 8, Y4: 10, Y2: 11, Y3: 12, Y1: 13 };

const MAX_SAVE_FILE = 1024 * 1024;

/** Save data by ROM, in IndexedDB */
const saveStore = {
    async run(mode, action) {
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('wonderswan-emulator', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('saves');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        try {
            return await new Promise((resolve, reject) => {
                const request = action(db.transaction('saves', mode).objectStore('saves'));
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    },
    load(key) { return this.run('readonly', store => store.get(key)); },
    store(key, data) { return this.run('readwrite', store => store.put(data, key)); }
};

/** Has the parts of the Web Serial SerialPort that app.js uses. */
class EmulatorPort {
    constructor(name, rom, elements, log) {
        Object.assign(this, { name, rom, elements, log });
        // The footer tells how the console is held
        this.vertical = (rom[rom.length - 4] & 1) === 1;
        this.readable = this.writable = null;
    }

    static async fromFile(file, elements, log) {
        if (!window.crossOriginIsolated) {
            throw new Error('The emulator needs HTTPS (or localhost) and an up-to-date browser');
        }
        if (file.size < 65536 || file.size > 16 * 1024 * 1024) {
            throw new Error(`${file.name} is not a WonderSwan ROM`);
        }
        const rom = new Uint8Array(await file.arrayBuffer());
        // The console starts at a far jump, 16 bytes before the end
        if (rom[rom.length - 16] !== 0xEA) {
            throw new Error(`${file.name} is not a WonderSwan ROM`);
        }
        return new EmulatorPort(file.name, rom, elements, log);
    }

    getInfo() { return { usbVendorId: 'Emulator' }; }

    async open() {
        const digest = await crypto.subtle.digest('SHA-1', this.rom);
        this.saveKey = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        const save = await saveStore.load(this.saveKey).catch(() => null);

        const memory = new SharedArrayBuffer(SHARED_BYTES);
        this.shared = openShared(memory);
        this.worker = new Worker(EMULATOR_PATH + 'worker.js');
        const rate = await new Promise((resolve, reject) => {
            this.worker.onerror = event => reject(new Error(event.message || 'The emulator did not start'));
            this.worker.onmessage = ({ data }) => {
                if (data.type === 'ready') {
                    this.newSave = data.newSave;
                    resolve(data.rate);
                }
                else if (data.type === 'error') reject(new Error(data.message));
                else this.receive(data);
            };
            this.readable = new ReadableStream({ start: controller => { this.output = controller; } });
            this.writable = new WritableStream({ write: bytes => this.toConsole(bytes) });
            this.worker.postMessage({ memory, rom: this.rom, save });
        }).catch(error => {
            this.worker.terminate();
            this.readable = this.writable = null;
            throw error;
        });
        this.startScreen();
        await this.startSound(rate).catch(error => this.log(`No sound: ${error.message}`, 'warning'));
    }

    receive(message) {
        if (message.type === 'link') {
            try { this.output.enqueue(new Uint8Array([message.value])); } catch (e) { /* closed */ }
        } else if (message.type === 'save') {
            const kept = saveStore.store(this.saveKey, message.data);
            if (!this.asked) {      // so that the browser does not delete it when space runs out
                this.asked = true;
                navigator.storage?.persist?.().catch(() => { });
            }
            kept.catch(error => this.log(`Could not keep the save data: ${error.message}`, 'warning'));
            this.saveReceived?.(kept.then(() => message.data));
        } else if (message.type === 'stopped') {
            this.stopped?.();
        }
    }

    toConsole(bytes) {
        const { control, link } = this.shared;
        let at = control[C.LINK_WRITE];
        for (const value of bytes) {
            const next = (at + 1) % LINK_SIZE;
            if (next === Atomics.load(control, C.LINK_READ)) break;
            link[at] = value;
            Atomics.store(control, C.LINK_WRITE, at = next);
        }
    }

    // ----- Save data as a file -----

    /** Resolves with the save data once it is stored in the browser. */
    requestSave(request) {
        if (!this.newSave.length) throw new Error('This game has no save data');
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('The emulator did not answer')), 5000);
            this.saveReceived = kept => {
                clearTimeout(timer);
                this.saveReceived = null;
                resolve(kept);
            };
            Atomics.store(this.shared.control, C.SAVE, request);
        });
    }

    /** Offers the save data as a file, in the format of other emulators (.sav, .srm). */
    async exportSave() {
        const data = await this.requestSave(1);
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
        link.download = this.name.replace(/\.[^.]*$/, '') + '.sav';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        return link.download;
    }

    /**
     * Reads save data of cartridge dumpers and other emulators. All hold the plain contents of the
     * cartridge's memory, but some files are longer than the memory:
     * - Save type 1 is 8 KB here and in Mednafen, and 32 KB in ares and in the chips of real cartridges.
     * - The rest may be blank, or repeat the memory.
     * Throws if the file cannot be save data of this game. `dropped` tells that the rest held other data.
     */
    async readSave(file) {
        const size = this.newSave.length;
        if (!size) throw new Error('This game has no save data');
        const wrong = () => new Error(
            `${file.name} is not save data of this game: it has ${file.size} bytes instead of ${size}`);
        if (file.size < size || file.size % size || file.size > MAX_SAVE_FILE) throw wrong();

        const bytes = new Uint8Array(await file.arrayBuffer());
        const data = bytes.slice(0, size);
        const rest = bytes.subarray(size);
        const dropped = !rest.every(value => value === rest[0])
            && !rest.every((value, i) => value === data[i % size]);
        if (dropped && !(size === 8192 && file.size === 32768)) throw wrong();
        return { data, dropped };
    }

    /** Replaces the save data and restarts the game. */
    async importSave(data) {
        this.newSave.set(data);
        await this.requestSave(2);
    }

    // ----- Screen -----

    startScreen() {
        const { canvas, panel, stage } = this.elements;
        panel.style.display = 'block';
        const context = canvas.getContext('2d', { alpha: false });
        const image = new ImageData(WIDTH, HEIGHT);
        const pixels = new Uint32Array(image.data.buffer);
        const colors = new Uint32Array(65536);
        for (let c = 0; c < 65536; c++) {
            const r = c >> 11, g = c >> 5 & 63, b = c & 31;
            colors[c] = 0xFF000000 | (b << 3 | b >> 2) << 16 | (g << 2 | g >> 4) << 8 | (r << 3 | r >> 2);
        }
        this.input = new EmulatorInput(this.elements, names => this.press(names), this.log);
        this.resizer = new ResizeObserver(() => this.fit());
        this.resizer.observe(canvas.parentElement);
        document.addEventListener('fullscreenchange', () => {
            if (!document.fullscreenElement) this.setFull(false);
        }, { signal: this.input.listeners.signal });
        stage.classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
        let fiveKeys = false;
        try { fiveKeys = !!localStorage.getItem(this.fiveKeysKey); } catch (e) { /* not remembered */ }
        stage.classList.toggle('five-keys', fiveKeys);
        this.showOrientation();
        const { control, picture } = this.shared;
        let shown = 0;
        const draw = () => {
            this.animation = requestAnimationFrame(draw);
            this.input.poll();
            const drawn = Atomics.load(control, C.PICTURE);
            if (drawn === shown) return;
            shown = drawn;
            const from = (drawn & 1) * WIDTH * HEIGHT;
            for (let i = 0; i < pixels.length; i++) pixels[i] = colors[picture[from + i]];
            context.putImageData(image, 0, 0);
        };
        draw();
    }

    showOrientation() {
        this.elements.panel.classList.toggle('vertical', this.vertical);
        this.input.setOrientation(this.vertical);
        this.fit();
    }

    /** Make the picture as large as its box allows. */
    fit() {
        const { canvas } = this.elements;
        const { clientWidth, clientHeight } = canvas.parentElement;
        const [width, height] = this.vertical ? [HEIGHT, WIDTH] : [WIDTH, HEIGHT];
        const scale = Math.min(clientWidth / width, clientHeight / height);
        canvas.style.width = `${WIDTH * scale}px`;
        canvas.style.height = `${HEIGHT * scale}px`;
    }

    rotate() {
        this.vertical = !this.vertical;
        this.showOrientation();
    }

    /** Fill the display. iPhones cannot show elements in full screen, but can fill the page. */
    setFull(full) {
        const { stage } = this.elements;
        stage.classList.toggle('full', full);
        document.body.classList.toggle('emulator-full', full);
        if (full) stage.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => { });
        else if (document.fullscreenElement) document.exitFullscreen();
    }

    toggleTouch() { this.elements.stage.classList.toggle('touch'); }

    /** Five keys and a turntable for beatmania instead of the usual touch buttons, remembered by game */
    toggleFiveKeys() {
        const { stage } = this.elements;
        const on = stage.classList.toggle('five-keys');
        if (on) stage.classList.add('touch');
        try {
            if (on) localStorage.setItem(this.fiveKeysKey, '1');
            else localStorage.removeItem(this.fiveKeysKey);
        } catch (e) { /* not remembered */ }
    }

    get fiveKeysKey() { return `wonderswan_five_keys_${this.saveKey}`; }

    // ----- Buttons -----

    press(names) {
        let bits = 0;
        for (const name of names) bits |= 1 << PAD[name];
        Atomics.store(this.shared.control, C.BUTTONS, bits);
    }

    reset() { Atomics.store(this.shared.control, C.RESET, 1); }

    // ----- Sound -----

    async startSound(rate) {
        this.audio = new AudioContext({ latencyHint: 'interactive' });
        await this.audio.audioWorklet.addModule(EMULATOR_PATH + 'audio.js');
        const { control, sound } = this.shared;
        this.volume = new GainNode(this.audio, { gain: Number(this.elements.volume.value) });
        const node = new AudioWorkletNode(this.audio, 'wonderswan-sound', {
            numberOfInputs: 0, outputChannelCount: [2],
            processorOptions: { shared: { control, sound }, rate }
        });
        node.connect(this.volume).connect(this.audio.destination);
        this.elements.volume.oninput = event => { this.volume.gain.value = Number(event.target.value); };
        this.audio.resume();    // may have to wait for a click, so not awaited
        window.addEventListener('pointerdown', () => this.audio.resume(), { signal: this.input.listeners.signal });
    }

    // ----- End -----

    async close() {
        if (!this.worker) return;
        const stopped = new Promise(resolve => { this.stopped = resolve; });
        Atomics.store(this.shared.control, C.STOP, 1);
        await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 1000))]);
        this.worker.terminate();
        this.worker = this.readable = this.writable = null;
        cancelAnimationFrame(this.animation);
        this.resizer.disconnect();
        this.input.close();
        this.setFull(false);
        this.audio?.close();
        this.elements.panel.style.display = 'none';
    }
}
