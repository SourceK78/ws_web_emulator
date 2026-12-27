// Plays the emulator's sound. The speed is bent slightly to keep the buffer filled,
// as the sound card's clock and the emulation's clock are never quite equal.
const TARGET = 0.045;           // seconds to keep buffered

registerProcessor('wonderswan-sound', class extends AudioWorkletProcessor {
    constructor({ processorOptions: { shared, rate } }) {
        super();
        Object.assign(this, shared);
        this.target = Math.round(rate * TARGET);
        this.step = rate / sampleRate;
        this.fraction = 0;
        this.playing = false;
    }

    process(_inputs, [[left, right]]) {
        const { control, sound, target } = this;
        const size = sound.length / 2;
        let read = control[7];
        let filled = (Atomics.load(control, 6) - read + size) % size;
        if (!this.playing && filled < target) return true;
        this.playing = true;
        if (filled > target * 3) {      // after a hiccup
            read = (read + filled - target) % size;
            filled = target;
        }
        const step = this.step * (1 + Math.max(-0.01, Math.min(0.01, (filled - target) / target * 0.01)));
        for (let i = 0; i < left.length; i++) {
            if (filled < 2) { this.playing = false; break; }
            const next = (read + 1) % size, f = this.fraction;
            left[i] = (sound[read * 2] * (1 - f) + sound[next * 2] * f) / 32768;
            if (right) right[i] = (sound[read * 2 + 1] * (1 - f) + sound[next * 2 + 1] * f) / 32768;
            this.fraction += step;
            const whole = Math.floor(this.fraction);
            this.fraction -= whole;
            read = (read + whole) % size;
            filled -= whole;
        }
        Atomics.store(control, 7, read);
        return true;
    }
});
