import { describe, expect, it } from 'vitest';
import { hotkeyStep, hotkeyToRon, keyClickRon, vkToKey } from './hotkey.mjs';

describe('vkToKey', () => {
  it.each([
    [65, "Unicode('a')"], [90, "Unicode('z')"], [48, "Unicode('0')"], [57, "Unicode('9')"],
    [112, 'F1'], [116, 'F5'], [135, 'F24'], [96, 'Numpad0'], [105, 'Numpad9'],
    [27, 'Escape'], [32, 'Space'], [37, 'LeftArrow'], [40, 'DownArrow'], [13, 'Return'],
    [107, 'Add'], [109, 'Subtract'], [187, "Unicode('=')"], [189, "Unicode('-')"], [219, "Unicode('[')"],
    [222, "Unicode('\\'')"], [220, "Unicode('\\\\')"]
  ])('%i -> %s', (vk, expected) => expect(vkToKey(vk)).toBe(expected));

  it('returns null for codes it does not know', () => {
    expect(vkToKey(254)).toBeNull();
    expect(vkToKey(-1)).toBeNull();
  });
});

describe('hotkeyToRon', () => {
  it('presses modifiers, clicks the key, releases modifiers in reverse', () => {
    expect(hotkeyToRon({ KeyCtrl: true, KeyShift: true, VKeyCode: 116 })).toEqual({
      ron: '[Key(Control, Press), Key(Shift, Press), Key(F5, Click), Key(Shift, Release), Key(Control, Release)]'
    });
  });

  it('maps Cmd to the Windows key and Option to Alt', () => {
    expect(hotkeyToRon({ KeyCmd: true, VKeyCode: 68 }).ron).toBe("[Key(Meta, Press), Key(Unicode('d'), Click), Key(Meta, Release)]");
    expect(hotkeyToRon({ KeyOption: true, VKeyCode: 37 }).ron).toBe('[Key(Alt, Press), Key(LeftArrow, Click), Key(Alt, Release)]');
  });

  it('keeps right-hand modifiers apart', () => {
    expect(hotkeyToRon({ RKeyCtrl: true, VKeyCode: 67 }).ron).toContain('Key(RControl, Press)');
  });

  it('is a bare click without modifiers', () => {
    expect(hotkeyToRon({ VKeyCode: 27 })).toEqual({ ron: '[Key(Escape, Click)]' });
  });

  it('skips an empty step and an unknown code, saying why', () => {
    expect(hotkeyToRon({ VKeyCode: -1 })).toEqual({ skip: expect.stringContaining('пустая') });
    expect(hotkeyToRon({ VKeyCode: 254 })).toEqual({ skip: expect.stringContaining('254') });
    expect(hotkeyToRon(undefined)).toEqual({ skip: expect.any(String) });
  });
});

describe('hotkeyStep', () => {
  it('takes the first of the three steps a key stores', () => {
    const first = { VKeyCode: 65 };
    expect(hotkeyStep({ Hotkeys: [first, { VKeyCode: 66 }, { VKeyCode: 67 }] })).toBe(first);
  });

  it('reads an older profile that keeps the step flat', () => {
    const flat = { VKeyCode: 68, KeyCmd: true };
    expect(hotkeyStep(flat)).toBe(flat);
  });
});

describe('keyClickRon', () => {
  it('wraps one key', () => expect(keyClickRon('MediaPlayPause')).toBe('[Key(MediaPlayPause, Click)]'));
});
