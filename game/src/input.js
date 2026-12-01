// Keyboard and pointer input for WILD WEST HUNT. Held keys give a movement
// vector; one-shot presses (confirm, pause, eat, craft 1-6) are queued as bit
// flags and taken once by the loop, so a press between two frames is never
// lost and never counted twice. Holding Space or the mouse button draws the
// bow; releasing it looses the arrow toward the pointer. Shift sneaks.

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_EAT = 4;
export const ACTION_MUTE = 8;

const UP = new Set(['ArrowUp', 'KeyW']);
const DOWN = new Set(['ArrowDown', 'KeyS']);
const LEFT = new Set(['ArrowLeft', 'KeyA']);
const RIGHT = new Set(['ArrowRight', 'KeyD']);
const CONFIRM = new Set(['Enter']);
const DRAW = new Set(['Space']);
const PAUSE = new Set(['KeyP', 'Escape']);
const EAT = new Set(['KeyQ']);
const GATHER = new Set(['KeyE']);
const SNEAK = new Set(['ShiftLeft', 'ShiftRight', 'KeyC']);
const MUTE = new Set(['KeyM']);
const CRAFT_KEYS = new Map([
  ['Digit1', 1], ['Digit2', 2], ['Digit3', 3], ['Digit4', 4], ['Digit5', 5], ['Digit6', 6],
  ['Numpad1', 1], ['Numpad2', 2], ['Numpad3', 3], ['Numpad4', 4], ['Numpad5', 5], ['Numpad6', 6],
]);

export function createInput(target) {
  const held = new Set();
  let actions = 0;
  let craftKey = 0;
  let pointer = null;
  let pointerHeld = false;
  let released = false;

  window.addEventListener('keydown', (event) => {
    if (UP.has(event.code) || DOWN.has(event.code) || LEFT.has(event.code) || RIGHT.has(event.code)
      || GATHER.has(event.code) || SNEAK.has(event.code) || DRAW.has(event.code)) {
      held.add(event.code);
    } else if (CONFIRM.has(event.code)) {
      if (!event.repeat) actions |= ACTION_CONFIRM;
    } else if (PAUSE.has(event.code)) {
      if (!event.repeat) actions |= ACTION_PAUSE;
    } else if (EAT.has(event.code)) {
      if (!event.repeat) actions |= ACTION_EAT;
    } else if (MUTE.has(event.code)) {
      if (!event.repeat) actions |= ACTION_MUTE;
    } else if (CRAFT_KEYS.has(event.code)) {
      if (!event.repeat) craftKey = CRAFT_KEYS.get(event.code);
    } else {
      return;
    }
    event.preventDefault();
  });
  window.addEventListener('keyup', (event) => {
    held.delete(event.code);
    if (DRAW.has(event.code)) released = true;
  });
  window.addEventListener('blur', () => {
    held.clear();
    pointerHeld = false;
  });
  target.addEventListener('pointerdown', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    pointerHeld = true;
    actions |= ACTION_CONFIRM;
  });
  target.addEventListener('pointermove', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
  });
  target.addEventListener('pointerup', () => {
    pointerHeld = false;
    released = true;
  });

  function has(codeSet) {
    for (const code of codeSet) if (held.has(code)) return true;
    return false;
  }

  return {
    /** Movement vector, each component -1, 0 or 1. */
    move() {
      return {
        x: (has(RIGHT) ? 1 : 0) - (has(LEFT) ? 1 : 0),
        y: (has(DOWN) ? 1 : 0) - (has(UP) ? 1 : 0),
      };
    },
    /** Whether the bow is being drawn right now (Space or mouse held). */
    drawHeld() {
      return has(DRAW) || pointerHeld;
    },
    /** Whether the draw was released since the last call (consumed once). */
    takeRelease() {
      const taken = released;
      released = false;
      return taken;
    },
    /** One-shot presses since the last call, as ACTION_* flags. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
    /** The craft key (1-6) pressed since the last call, or 0. */
    takeCraft() {
      const taken = craftKey;
      craftKey = 0;
      return taken;
    },
    /** Whether the gather key (E) is held down. */
    gatherHeld() {
      return held.has('KeyE');
    },
    /** Whether the sneak key (Shift/C) is held down. */
    sneakHeld() {
      return has(SNEAK);
    },
    /** The last pointer position (mouse aim), or null. */
    pointerPos() {
      return pointer;
    },
    /** The last pointer-down position, consumed once. */
    takePointer() {
      const taken = pointer;
      pointer = null;
      return taken;
    },
  };
}
