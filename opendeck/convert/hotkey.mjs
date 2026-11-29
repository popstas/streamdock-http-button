// StreamDock "Hotkey" settings -> the text the OpenDeck starter pack's
// "Simulate Input" action stores: a RON list of enigo tokens (see the details
// block of its property inspector), e.g.
//   [Key(Control, Press), Key(Unicode('c'), Click), Key(Control, Release)]

/** Windows virtual-key code -> enigo key. Letters and digits are generated below. */
const NAMED_KEYS = {
  8: 'Backspace', 9: 'Tab', 13: 'Return', 19: 'Pause', 20: 'CapsLock', 27: 'Escape', 32: 'Space',
  33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home',
  37: 'LeftArrow', 38: 'UpArrow', 39: 'RightArrow', 40: 'DownArrow',
  44: 'PrintScr', 45: 'Insert', 46: 'Delete',
  106: 'Multiply', 107: 'Add', 109: 'Subtract', 111: 'Divide'
};

/** OEM punctuation (US layout) typed as characters. */
const OEM_CHARS = { 186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'" };

/** @param {number} vk @returns {string | null} an enigo `Key` as RON, or null when unknown */
export function vkToKey(vk) {
  if (NAMED_KEYS[vk]) return NAMED_KEYS[vk];
  if (vk >= 65 && vk <= 90) return `Unicode('${String.fromCharCode(vk).toLowerCase()}')`;
  if (vk >= 48 && vk <= 57) return `Unicode('${String.fromCharCode(vk)}')`;
  if (vk >= 112 && vk <= 135) return `F${vk - 111}`;
  if (vk >= 96 && vk <= 105) return `Numpad${vk - 96}`;
  if (OEM_CHARS[vk]) return `Unicode('${OEM_CHARS[vk].replace(/[\\']/g, '\\$&')}')`;
  return null;
}

/**
 * Modifier flags of a StreamDock hotkey step, in the order they are pressed.
 * KeyCmd is the Windows key there (the Command key of the Mac build).
 */
const MODIFIERS = [
  ['KeyCtrl', 'Control'],
  ['RKeyCtrl', 'RControl'],
  ['KeyShift', 'Shift'],
  ['RKeyShift', 'RShift'],
  ['KeyOption', 'Alt'],
  ['RKeyOption', 'RMenu'],
  ['KeyCmd', 'Meta'],
  ['RKeyCmd', 'RWin']
];

/**
 * The step of a Hotkey action that a key press runs. StreamDock stores three
 * steps in `Hotkeys` (for a dial: rotate left, rotate right, press; a key uses
 * the first), older profiles keep one step flat in `Settings`.
 *
 * @param {Record<string, any>} settings
 */
export function hotkeyStep(settings) {
  if (Array.isArray(settings.Hotkeys) && settings.Hotkeys.length) return settings.Hotkeys[0];
  return settings;
}

/**
 * @param {Record<string, any>} step one hotkey step (VKeyCode, Key* flags)
 * @returns {{ ron: string } | { skip: string }}
 */
export function hotkeyToRon(step) {
  const vk = Number(step?.VKeyCode);
  if (!Number.isFinite(vk) || vk < 0) return { skip: 'пустая комбинация (клавиша не назначена)' };
  const key = vkToKey(vk);
  if (!key) return { skip: `код клавиши ${vk} не сопоставлен` };

  const modifiers = MODIFIERS.filter(([flag]) => step[flag]).map(([, enigo]) => enigo);
  const tokens = [
    ...modifiers.map((modifier) => `Key(${modifier}, Press)`),
    `Key(${key}, Click)`,
    ...[...modifiers].reverse().map((modifier) => `Key(${modifier}, Release)`)
  ];
  return { ron: `[${tokens.join(', ')}]` };
}

/** A single enigo key as a one-token action, for media keys. */
export const keyClickRon = (key) => `[Key(${key}, Click)]`;
