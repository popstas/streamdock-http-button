import { describe, expect, it } from 'vitest';
import { PLUGIN_DIR } from './lib/ids.mjs';
import { buildKey, buildProfile, KEY_COUNT, position, slotSettings } from './profile.mjs';

describe('layout', () => {
  it('numbers keys row by row over 6 columns', () => {
    expect(KEY_COUNT).toBe(18);
    expect(position(0, 0)).toBe(0);
    expect(position(0, 4)).toBe(4);
    expect(position(1, 0)).toBe(6);
    expect(position(2, 4)).toBe(16);
  });
});

describe('slotSettings', () => {
  it('points at the windows11-manager slot routes', () => {
    expect(slotSettings(3)).toEqual({
      imageUrl: 'http://127.0.0.1:9722/claude-wt/slot/3.svg',
      actionUrl: 'http://127.0.0.1:9722/claude-wt/slot/3/press',
      updateInterval: 60000
    });
  });

  it('takes host, port and interval', () => {
    expect(slotSettings(1, { host: 'nb', port: 1, updateInterval: 5000 })).toEqual({
      imageUrl: 'http://nb:1/claude-wt/slot/1.svg',
      actionUrl: 'http://nb:1/claude-wt/slot/1/press',
      updateInterval: 5000
    });
  });
});

describe('buildKey (DiskActionInstance)', () => {
  const key = buildKey(2, slotSettings(3));

  it('has the fields OpenDeck deserialises', () => {
    expect(Object.keys(key).sort()).toEqual(['action', 'children', 'context', 'current_state', 'settings', 'states']);
    expect(key.context).toBe('Keypad.2.0');
    expect(key.current_state).toBe(0);
    expect(key.children).toBeNull();
  });

  it('carries the settings the plugin reads', () => {
    expect(key.settings).toEqual({
      imageUrl: 'http://127.0.0.1:9722/claude-wt/slot/3.svg',
      actionUrl: 'http://127.0.0.1:9722/claude-wt/slot/3/press',
      title: '',
      updateInterval: 60000
    });
  });

  it('routes events to the plugin folder and the manifest action', () => {
    expect(key.action.plugin).toBe(PLUGIN_DIR);
    expect(key.action.uuid).toBe('pro.popstas.httpbutton.imageButton');
    expect(key.action.controllers).toEqual(['Keypad']);
  });

  it('writes paths relative to the OpenDeck config dir, with slashes and extensions', () => {
    const paths = [key.action.icon, key.action.property_inspector, key.action.states[0].image, key.states[0].image];
    for (const path of paths) {
      expect(path.startsWith(`plugins/${PLUGIN_DIR}/`)).toBe(true);
      expect(path).not.toContain('\\');
    }
    expect(key.action.icon).toMatch(/\.png$/);
    expect(key.states[0].image).toMatch(/\.png$/);
    // A leading digit would make OpenDeck look for the file in its per-key images dir.
    expect(/^\d/.test(key.states[0].image)).toBe(false);
  });

  it('gives the state every field of ActionState', () => {
    expect(Object.keys(key.states[0]).sort()).toEqual(
      [
        'alignment', 'background_colour', 'colour', 'family', 'image', 'image_override', 'image_scale', 'name', 'show',
        'size', 'stroke_colour', 'stroke_size', 'style', 'text', 'text_override', 'underline'
      ].sort()
    );
  });

  it('rejects positions outside the 18 keys', () => {
    expect(() => buildKey(18, {})).toThrow(/out of range/);
    expect(() => buildKey(-1, {})).toThrow(/out of range/);
    expect(() => buildKey(1.5, {})).toThrow(/out of range/);
  });
});

describe('buildProfile', () => {
  it('makes 18 key slots and fills the requested ones', () => {
    const profile = buildProfile({ 0: slotSettings(1), 4: slotSettings(5) });
    expect(profile.keys).toHaveLength(18);
    expect(profile.keys[0].context).toBe('Keypad.0.0');
    expect(profile.keys[4].settings.imageUrl).toContain('/slot/5.svg');
    expect(profile.keys.filter(Boolean)).toHaveLength(2);
    expect(profile.sliders).toEqual([]);
    expect(profile.infobars).toEqual([]);
  });

  it('keeps the keys of an existing profile that it does not touch', () => {
    const existing = { context: 'Keypad.9.0', marker: 'keep me' };
    const base = { keys: Array.from({ length: 18 }, (_, i) => (i === 9 ? existing : null)), sliders: [], infobars: [] };
    const profile = buildProfile({ 0: slotSettings(1) }, base);
    expect(profile.keys[9]).toBe(existing);
    expect(profile.keys[0].context).toBe('Keypad.0.0');
  });

  it('is plain JSON', () => {
    const profile = buildProfile({ 0: slotSettings(1) });
    expect(JSON.parse(JSON.stringify(profile))).toEqual(profile);
  });
});
