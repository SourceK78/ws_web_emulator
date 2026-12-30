// Memory shared by the page, the emulation worker and the audio worklet.
const WIDTH = 224, HEIGHT = 144;
const LINK_SIZE = 4096;         // bytes received but not yet on the wire
const SOUND_SIZE = 8192;        // stereo frames

const C = {
    LINK_WRITE: 0, LINK_READ: 1, BUTTONS: 2, STOP: 3, RESET: 4,
    PICTURE: 5,                 // frames drawn; the lowest bit tells which buffer is complete
    SOUND_WRITE: 6, SOUND_READ: 7,
    SLEEP: 8,                   // always 0; the worker sleeps on it
    LAG: 9,                     // ms the emulation fell behind and gave up
    SAVE: 10                    // asks for the save data (1), or to replace it and restart (2)
};
const CONTROL_BYTES = 64;
const SHARED_BYTES = CONTROL_BYTES + LINK_SIZE + SOUND_SIZE * 4 + WIDTH * HEIGHT * 2 * 2;

function openShared(memory) {
    let at = 0;
    const next = (Type, bytes) => new Type(memory, (at += bytes) - bytes, bytes / Type.BYTES_PER_ELEMENT);
    return {
        control: next(Int32Array, CONTROL_BYTES),
        link: next(Uint8Array, LINK_SIZE),
        sound: next(Int16Array, SOUND_SIZE * 4),
        picture: next(Uint16Array, WIDTH * HEIGHT * 4)
    };
}
