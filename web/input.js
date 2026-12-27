// Turns the keyboard, game controllers and the buttons on the screen into the
// console's buttons: X1-X4, Y1-Y4 (up, right, down, left when held level), A, B, START.

const BUTTON_NAMES = ['X1', 'X2', 'X3', 'X4', 'Y1', 'Y2', 'Y3', 'Y4', 'A', 'B', 'START'];

const KEYS = {
    horizontal: {
        ArrowUp: 'X1', ArrowRight: 'X2', ArrowDown: 'X3', ArrowLeft: 'X4',
        KeyW: 'Y1', KeyD: 'Y2', KeyS: 'Y3', KeyA: 'Y4', KeyX: 'A', KeyZ: 'B', Enter: 'START'
    },
    // Held upright: turned a quarter to the left
    vertical: {
        ArrowLeft: 'Y1', ArrowUp: 'Y2', ArrowRight: 'Y3', ArrowDown: 'Y4',
        KeyA: 'X1', KeyS: 'X2', KeyX: 'X3', KeyZ: 'X4', KeyQ: 'B', KeyW: 'A', Enter: 'START'
    }
};

// Up, right, down, left of the pads on the screen
const PADS = {
    horizontal: { main: ['X1', 'X2', 'X3', 'X4'], extra: ['Y1', 'Y2', 'Y3', 'Y4'] },
    vertical: { main: ['Y2', 'Y3', 'Y4', 'Y1'], extra: ['X2', 'X3', 'X4', 'X1'] }
};

// Where the buttons are on a controller with the standard layout, or one taken for it
const STANDARD = {
    horizontal: { X1: 12, X2: 15, X3: 13, X4: 14, A: 1, B: 0, Y1: 3, Y2: 5, Y3: 2, Y4: 4, START: 9 },
    vertical: { Y2: 12, Y3: 15, Y4: 13, Y1: 14, X3: 1, X4: 0, X2: 3, X1: 2, B: 4, A: 5, START: 9 }
};

/**
 * A control of a game controller is described by
 * { button }, { axis, sign } or { hat, step }: an axis that gives one of eight
 * directions, as a value from -1 (up) to 1 (up left), and more than 1 at rest.
 */
function controlHeld(pad, control) {
    if ('button' in control) {
        const button = pad.buttons[control.button];
        return !!button && (button.pressed || button.value > 0.5);
    }
    if ('hat' in control) {
        const value = pad.axes[control.hat];
        if (value === undefined || Math.abs(value) > 1.05) return false;
        const apart = Math.abs(Math.round((value + 1) * 3.5) - control.step) % 8;
        return Math.min(apart, 8 - apart) <= 1;
    }
    return pad.axes[control.axis] * control.sign > 0.5;
}

class EmulatorInput {
    /** onChange receives the set of names of the held buttons. */
    constructor(elements, onChange, log) {
        Object.assign(this, { elements, onChange, log });
        this.keys = new Set();
        this.touched = new Map();       // names by pointer
        this.controller = [];
        this.known = undefined;         // description of the connected controller
        this.vertical = false;
        this.listeners = new AbortController();
        this.listenToKeys();
        this.listenToTouch();
    }

    get layout() { return this.vertical ? 'vertical' : 'horizontal'; }

    setOrientation(vertical) {
        this.vertical = vertical;
        this.keys.clear();
        this.touched.clear();
        const { main, extra } = PADS[this.layout];
        for (const [pad, names] of [['main', main], ['extra', extra]]) {
            this.elements.stage.querySelectorAll(`[data-pad="${pad}"] span`)
                .forEach((label, i) => { label.textContent = names[i % 4]; });
        }
        this.update();
    }

    update() {
        const names = new Set(this.controller);
        for (const code of this.keys) if (KEYS[this.layout][code]) names.add(KEYS[this.layout][code]);
        for (const touched of this.touched.values()) touched.forEach(name => names.add(name));
        this.onChange(names);
        this.elements.stage.querySelectorAll('[data-button], .touch-pad span').forEach(element => {
            element.classList.toggle('held', names.has(element.dataset.button || element.textContent));
        });
    }

    // ----- Keyboard -----

    listenToKeys() {
        const options = { signal: this.listeners.signal };
        const key = (event, down) => {
            const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName) && event.target.type !== 'range';
            if (!KEYS.horizontal[event.code] && !KEYS.vertical[event.code]) return;
            if (down && (typing || event.ctrlKey || event.altKey || event.metaKey)) return;
            if (!typing) event.preventDefault();
            if (event.repeat) return;
            this.keys[down ? 'add' : 'delete'](event.code);
            this.update();
        };
        window.addEventListener('keydown', event => key(event, true), options);
        window.addEventListener('keyup', event => key(event, false), options);
        window.addEventListener('blur', () => {
            this.keys.clear();
            this.touched.clear();
            this.update();
        }, options);
    }

    // ----- Buttons on the screen -----

    listenToTouch() {
        const { stage } = this.elements;
        const options = { signal: this.listeners.signal };
        const areas = new Map();        // the pad a pointer began on
        const held = event => {
            const pad = areas.get(event.pointerId);
            if (!pad) {
                // A finger may slide from one button to the next
                const button = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-button]');
                return button ? [button.dataset.button] : [];
            }
            const box = pad.getBoundingClientRect();
            const x = event.clientX - box.left - box.width / 2;
            const y = event.clientY - box.top - box.height / 2;
            const length = Math.hypot(x, y);
            if (length < box.width * 0.1) return [];
            const names = PADS[this.layout][pad.dataset.pad];
            const directions = [-y, x, y, -x];          // up, right, down, left
            return names.filter((_, i) => directions[i] > length * 0.42);
        };
        const press = event => {
            const target = event.target.closest('.touch-pad, [data-button]');
            if (!target) return;
            event.preventDefault();
            event.target.releasePointerCapture?.(event.pointerId);
            if (target.matches('.touch-pad')) areas.set(event.pointerId, target);
            this.touched.set(event.pointerId, held(event));
            this.update();
        };
        const move = event => {
            if (!this.touched.has(event.pointerId)) return;
            this.touched.set(event.pointerId, held(event));
            this.update();
        };
        const release = event => {
            areas.delete(event.pointerId);
            if (this.touched.delete(event.pointerId)) this.update();
        };
        stage.addEventListener('pointerdown', press, options);
        window.addEventListener('pointermove', move, options);
        window.addEventListener('pointerup', release, options);
        window.addEventListener('pointercancel', release, options);
        stage.addEventListener('contextmenu', event => event.preventDefault(), options);
    }

    // ----- Game controller -----

    storageKey(pad) { return `wonderswan_controller_${this.layout}_${pad.id}`; }

    assigned(pad) {
        try { return JSON.parse(localStorage.getItem(this.storageKey(pad))); } catch (e) { return null; }
    }

    /** Called for every frame: a page has to ask for the state of controllers. */
    poll() {
        const pads = [...navigator.getGamepads()].filter(pad => pad && pad.connected);
        // Phones may list other devices too, so take the one last used
        const active = pads.find(pad => pad.buttons.some(button => button.pressed));
        if (active) this.padIndex = active.index;
        const pad = pads.find(p => p.index === this.padIndex) || pads[0];
        const known = pad ? `${pad.index} ${pad.id} ${this.layout}` : null;
        if (known !== this.known) {
            this.known = known;
            this.assignment = pad && this.assigned(pad);
            this.showController(pad);
        }
        if (this.setup) {
            this.controller = [];
            this.pollSetup(pad);
        } else {
            this.controller = pad ? this.read(pad) : [];
        }
        this.update();
    }

    read(pad) {
        if (this.assignment) {
            return BUTTON_NAMES.filter(name => this.assignment[name] && controlHeld(pad, this.assignment[name]));
        }
        const names = BUTTON_NAMES.filter(name => controlHeld(pad, { button: STANDARD[this.layout][name] }));
        const directions = PADS[this.layout].main;
        [[1, -1], [0, 1], [1, 1], [0, -1]].forEach(([axis, sign], i) => {
            if (controlHeld(pad, { axis, sign })) names.push(directions[i]);
        });
        return names;
    }

    showController(pad) {
        const { controllerText, controllerButton } = this.elements;
        controllerButton.style.display = pad ? '' : 'none';
        controllerText.textContent = !pad ? 'Controller: none found (connect it, then press one of its buttons)'
            : `Controller: ${pad.id.replace(/\s*\(.*$/, '')}` +
              (this.assignment ? ' (assigned)' : pad.mapping === 'standard' ? '' : ' (unknown layout: use Assign Buttons)');
    }

    /** Asks for the controls one after another. */
    startSetup() {
        this.setup = { step: 0, controls: {}, rest: null, wait: true };
        this.elements.assignPanel.style.display = 'block';
        this.showSetup();
    }

    showSetup() {
        const name = BUTTON_NAMES[this.setup.step];
        const place = ['main', 'extra'].flatMap(pad => {
            const i = PADS[this.layout][pad].indexOf(name);
            return i < 0 ? [] : [['up', 'right', 'down', 'left'][i]];
        })[0];
        this.elements.assignText.textContent = `Press ${name}${place ? ` (${place})` : ''} on the controller`;
    }

    pollSetup(pad) {
        const { setup } = this;
        if (!pad) return;
        const state = pad.axes.slice();
        const pressed = pad.buttons.findIndex(button => button.pressed || button.value > 0.5);
        if (!setup.rest) {
            if (pressed < 0) setup.rest = state;
            return;
        }
        const axis = state.findIndex((value, i) => Math.abs(value - setup.rest[i]) > 0.6);
        if (setup.wait) {       // until everything is let go
            if (pressed < 0 && axis < 0) setup.wait = false;
            return;
        }
        if (pressed < 0 && axis < 0) return;
        const control = pressed >= 0 ? { button: pressed }
            : Math.abs(setup.rest[axis]) > 1.05 ? { hat: axis, step: Math.round((state[axis] + 1) * 3.5) }
            : { axis, sign: Math.sign(state[axis] - setup.rest[axis]) };
        this.nextSetup(control);
    }

    nextSetup(control) {
        const { setup } = this;
        if (!setup) return;
        if (control) setup.controls[BUTTON_NAMES[setup.step]] = control;
        setup.wait = true;
        if (++setup.step < BUTTON_NAMES.length) this.showSetup();
        else this.endSetup(true);
    }

    endSetup(keep) {
        const pad = navigator.getGamepads()[this.padIndex] || [...navigator.getGamepads()].find(p => p);
        if (keep && pad && this.setup) {
            const empty = !Object.keys(this.setup.controls).length;
            if (empty) localStorage.removeItem(this.storageKey(pad));
            else localStorage.setItem(this.storageKey(pad), JSON.stringify(this.setup.controls));
        }
        this.setup = null;
        this.known = null;      // read the assignment again
        this.elements.assignPanel.style.display = 'none';
    }

    close() {
        this.listeners.abort();
        if (this.setup) this.endSetup(false);
    }
}
