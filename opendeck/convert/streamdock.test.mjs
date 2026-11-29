import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLUGIN_DIR } from '../lib/ids.mjs';
import { KEY_COUNT } from '../profile.mjs';
import { convertProfiles, formatReport, positionFromKey, profileNames, STARTERPACK_DIR } from './streamdock.mjs';

const starterpackManifest = JSON.parse(readFileSync(join(import.meta.dirname, '../vendor/starterpack-2.14.3.manifest.json'), 'utf8'));
const DEVICE = 'zz-TEST';

// Neutral stand-ins: no real URLs, ids or titles.
const action = (UUID, Settings = {}, extra = {}) => ({ UUID, Name: UUID.split('.').pop(), Settings, States: [{}], ...extra });
const slot = (n) => ({ imageUrl: `http://host.test/slot/${n}.svg`, actionUrl: `http://host.test/slot/${n}/press`, imageName: `slot${n}`, title: '', updateInterval: 60000 });
const pcManifest = (name, pageId, Actions, extra = {}) => ({ Name: name, Pages: { Current: `${pageId}.sdProfile`, Pages: [`${pageId}.sdProfile`] }, Actions, ...extra });

const convert = (sources, extra = {}) => convertProfiles({ sources, starterpackManifest, device: DEVICE, ...extra });
const only = (result, name = result.profiles[0].name) => result.profiles.find((p) => p.name === name).profile.keys;

describe('positionFromKey', () => {
  it.each([['0,0', 0], ['4,0', 4], ['0,1', 6], ['5,1', 11], ['3,2', 15], ['5,2', 17]])('%s -> %i (row * 6 + column)', (key, index) => {
    expect(positionFromKey(key)).toBe(index);
  });

  it.each(['6,0', '0,3', 'x,y', '-1,0'])('rejects %s', (key) => expect(() => positionFromKey(key)).toThrow());
});

describe('profileNames', () => {
  it('maps the current page id of each manifest to its name', () => {
    expect(profileNames([pcManifest('One', 'AAA'), pcManifest('Two', 'BBB')])).toEqual({ AAA: 'One', BBB: 'Two' });
  });
});

describe('imageButton on a claude-wt slot', () => {
  const base = 'http://host.test:9722/claude-wt/slot/2';
  const settings = { imageUrl: `${base}.svg`, actionUrl: `${base}/press`, imageName: 'slot2', title: '', updateInterval: 60000 };
  const [key] = only(
    convert([{ manifest: pcManifest('Main', 'AAA', { '0,0': action('pro.popstas.httpbutton.imageButton', settings) }) }])
  );

  it('becomes a key of the claude-wt plugin', () => {
    expect(key.action.plugin).toBe('pro.popstas.claude-wt.sdPlugin');
    expect(key.action.uuid).toBe('pro.popstas.claude-wt.slot');
    expect(key.settings).toEqual({ slot: 2, managerUrl: 'http://host.test:9722' });
  });
});

describe('imageButton', () => {
  const result = convert([
    {
      manifest: pcManifest('Main', 'AAA', {
        '3,2': action('pro.popstas.httpbutton.imageButton', slot(1), { Controller: 'Keypad' }),
        '5,2': action('pro.popstas.httpbutton.imageButton', { imageUrl: 'http://host.test/usage.svg', imageName: 'usage', title: ' ', updateInterval: 3600000 }, { Controller: 'Information' })
      })
    }
  ]);
  const keys = only(result);

  it('goes to this plugin on the slot given by col,row', () => {
    expect(keys[15].action.plugin).toBe(PLUGIN_DIR);
    expect(keys[15].action.uuid).toBe('pro.popstas.httpbutton.imageButton');
    expect(keys[15].context).toBe('Keypad.15.0');
  });

  it('keeps imageUrl, actionUrl, title and updateInterval and drops imageName', () => {
    expect(keys[15].settings).toEqual({ imageUrl: 'http://host.test/slot/1.svg', actionUrl: 'http://host.test/slot/1/press', title: '', updateInterval: 60000 });
  });

  it('turns an info screen into key 17 and says its picture is smaller', () => {
    expect(keys[17].context).toBe('Keypad.17.0');
    expect(keys[17].settings.actionUrl).toBe('');
    expect(keys[17].settings.title).toBe('');
    expect(keys[17].settings.updateInterval).toBe(3600000);
    expect(result.notes.some((n) => n.key === '5,2' && n.text.includes('82x82'))).toBe(true);
  });

  it('fills an 18-slot profile and leaves the rest empty', () => {
    expect(keys).toHaveLength(KEY_COUNT);
    expect(keys.filter(Boolean)).toHaveLength(2);
  });
});

describe('website -> starter pack Open URL', () => {
  const manifest = pcManifest('Web', 'BBB', {
    '1,1': action('com.hotspot.streamdock.system.website', { openInBrowser: true, path: 'https://example.test/a' }, { States: [{ Image: 'ICON1.png', Title: 'Site A' }] }),
    '2,2': action('com.hotspot.streamdock.system.website', { openInBrowser: true, browser: 'chrome', path: 'https://example.test/b' }, { States: [{ Image: 'ICON2.png', Title: '' }] }),
    '3,0': action('com.hotspot.streamdock.system.website', { path: '  ' })
  });
  const result = convert([{ manifest, imagesFrom: '/pc/Images', imageFiles: ['ICON1.png', 'ICON2.png'], imageSizes: { 'ICON1.png': [200, 50], 'ICON2.png': [144, 144] } }]);
  const keys = only(result);

  it('stores the URL as the key-down URL of the starter pack action, copy of its manifest action', () => {
    expect(keys[7].action.uuid).toBe('com.amansprojects.starterpack.openurl');
    expect(keys[7].action.plugin).toBe(STARTERPACK_DIR);
    expect(keys[7].action.icon).toBe(`plugins/${STARTERPACK_DIR}/icons/openUrl.png`);
    expect(keys[7].settings).toEqual({ down: 'https://example.test/a', up: '', anticlockwise: '', clockwise: '' });
    expect(keys[7].action.controllers).toEqual(['Keypad', 'Encoder']);
  });

  it('keeps the title as the state text', () => {
    expect(keys[7].states[0].text).toBe('Site A');
    expect(keys[14].states[0].text).toBe('');
  });

  it('plans the icon into the key image folder; a non-square one is wrapped into a square svg', () => {
    expect(keys[7].states[0].image).toBe('0.svg');
    expect(keys[14].states[0].image).toBe('0.png');
    const images = result.profiles[0].images;
    expect(images).toContainEqual({ from: '/pc/Images/ICON1.png', to: `images/${DEVICE}/Web/Keypad.7.0/0.svg`, kind: 'square-svg' });
    expect(images).toContainEqual({ from: '/pc/Images/ICON2.png', to: `images/${DEVICE}/Web/Keypad.14.0/0.png`, kind: 'copy' });
  });

  it('notes a chosen browser and skips a website without an address', () => {
    expect(result.notes.some((n) => n.key === '2,2' && n.text.includes('chrome'))).toBe(true);
    expect(result.skipped).toContainEqual(expect.objectContaining({ key: '3,0', reason: 'пустой адрес' }));
    expect(keys[3]).toBeNull();
  });

  it('falls back to the action icon when the icon file is missing', () => {
    const missing = convert([{ manifest: pcManifest('Web', 'BBB', { '0,0': action('com.hotspot.streamdock.system.website', { path: 'https://example.test' }, { States: [{ Image: 'GONE.png' }] }) }), imageFiles: [] }]);
    expect(only(missing)[0].states[0].image).toBe(`plugins/${STARTERPACK_DIR}/icons/openUrl.png`);
    expect(missing.notes.some((n) => n.text.includes('GONE.png'))).toBe(true);
  });
});

describe('hotkey, open, multimedia, brightness', () => {
  const manifest = pcManifest('Tools', 'CCC', {
    '0,0': action('com.hotspot.streamdock.system.hotkey', { Coalesce: true, Hotkeys: [{ KeyCtrl: true, VKeyCode: 67 }, { VKeyCode: -1 }, { VKeyCode: -1 }] }),
    '1,0': action('com.hotspot.streamdock.system.hotkey', { Hotkeys: [{ VKeyCode: -1 }] }),
    '2,0': action('com.hotspot.streamdock.system.open', { path: 'C:/Tools/app.exe' }),
    '3,0': action('com.hotspot.streamdock.system.open', { path: 'https://example.test/x' }),
    '4,0': action('com.hotspot.streamdock.system.open', { path: '' }),
    '0,1': action('com.hotspot.streamdock.system.multimedia', { actionIdx: 2 }),
    '1,1': action('com.hotspot.streamdock.system.multimedia', { actionIdx: 5 }),
    '2,1': action('com.hotspot.streamdock.device.brightness', {}),
    '3,1': action('com.hotspot.streamdock.device.brightness', { actionIdx: 1 })
  });
  const result = convert([{ manifest }], { multimediaMap: { 2: 'MediaNextTrack' } });
  const keys = only(result);

  it('turns a hotkey into a Simulate Input token list', () => {
    expect(keys[0].action.uuid).toBe('com.amansprojects.starterpack.inputsimulation');
    expect(keys[0].settings.down).toBe("[Key(Control, Press), Key(Unicode('c'), Click), Key(Control, Release)]");
  });

  it('skips a hotkey that has no key', () => {
    expect(keys[1]).toBeNull();
    expect(result.skipped).toContainEqual(expect.objectContaining({ key: '1,0', reason: expect.stringContaining('пустая') }));
  });

  it('turns an Open action into a Run Command with a start call', () => {
    expect(keys[2].action.uuid).toBe('com.amansprojects.starterpack.runcommand');
    expect(keys[2].settings).toEqual({ down: 'start "" "C:\\Tools\\app.exe"', up: '', rotate: '', file: '', show: false });
    expect(keys[3].settings.down).toBe('start "" "https://example.test/x"');
    expect(keys[4]).toBeNull();
  });

  it('maps a Multimedia key only for an index in the table', () => {
    expect(keys[6].settings.down).toBe('[Key(MediaNextTrack, Click)]');
    expect(keys[7]).toBeNull();
    expect(result.skipped).toContainEqual(expect.objectContaining({ key: '1,1', reason: expect.stringContaining('actionIdx=5') }));
  });

  it('maps brightness {} to increase and actionIdx 1 to decrease, and notes the inference', () => {
    expect(keys[8].action.uuid).toBe('com.amansprojects.starterpack.devicebrightness');
    expect(keys[8].settings).toEqual({ action: 'increase', value: 10 });
    expect(keys[9].settings).toEqual({ action: 'decrease', value: 10 });
    expect(result.notes.filter((n) => n.text.startsWith('Brightness'))).toHaveLength(2);
  });
});

describe('Scene Shift -> Switch Profile', () => {
  const main = pcManifest('Main', 'AAA', {
    '4,2': action('com.hotspot.streamdock.profile.rotate', { DeviceUUID: '', ProfileUUID: 'BBB' }),
    '2,0': action('com.hotspot.streamdock.profile.rotate', { DeviceUUID: '', ProfileUUID: '' }),
    '1,0': action('com.hotspot.streamdock.profile.rotate', { DeviceUUID: '', ProfileUUID: 'ZZZ.sdProfile' })
  });
  const other = pcManifest('Other', 'BBB', {});
  const result = convert([{ manifest: main }, { manifest: other }]);
  const keys = only(result, 'Main');

  it('names the target profile instead of the PC id', () => {
    expect(keys[16].action.uuid).toBe('com.amansprojects.starterpack.switchprofile');
    expect(keys[16].settings).toEqual({ profile: 'Other' });
  });

  it('skips an empty target (next page of the same profile) and an unknown one', () => {
    expect(keys[2]).toBeNull();
    expect(keys[1]).toBeNull();
    expect(result.skipped).toContainEqual(expect.objectContaining({ key: '2,0', reason: expect.stringContaining('следующая страница') }));
    expect(result.skipped).toContainEqual(expect.objectContaining({ key: '1,0', reason: expect.stringContaining('ZZZ') }));
  });
});

describe('not carried over', () => {
  const uuids = {
    '0,0': ['com.hotspot.streamdock.device.devsleep', 'sleep_timeout_minutes'],
    '1,0': ['com.hotspot.streamdock.weather.action1', 'погода'],
    '2,0': ['com.mirabox.streamdock.calendar.action', 'календарь'],
    '3,0': ['com.dahnandpartners.btcticker.action', 'BTC'],
    '4,0': ['pro.popstas.mqtt.publish', 'mqtt'],
    '0,1': ['com.hotspot.streamdock.memo.action', 'memo'],
    '1,1': ['com.gabilan.obs.studio.action1', 'OBS'],
    '2,1': ['de.perdoctus.streamdeck.homeassistant.toggle', 'Home Assistant'],
    '3,1': ['pro.popstas.activitytable.action', 'activityTable'],
    '4,1': ['pro.popstas.httpbutton.httpButton', 'httpButton'],
    '0,2': ['com.example.unknown.action', 'нет соответствия']
  };
  const manifest = pcManifest('Rest', 'DDD', Object.fromEntries(Object.entries(uuids).map(([key, [uuid]]) => [key, action(uuid)])));
  const result = convert([{ manifest }]);

  it.each(Object.entries(uuids))('%s %s is listed as skipped with its reason', (key, [uuid, reason]) => {
    expect(result.skipped).toContainEqual({ profile: 'Rest', key, index: positionFromKey(key), uuid, name: uuid.split('.').pop(), reason: expect.stringContaining(reason) });
  });

  it('puts nothing on the keys', () => expect(only(result).filter(Boolean)).toHaveLength(0));
});

describe('profile selection and applications', () => {
  it('makes the profile with AppIdentifier "*" the selected one and the default for every application', () => {
    const result = convert([{ manifest: pcManifest('Side', 'BBB', {}, { AppIdentifier: 'None' }) }, { manifest: pcManifest('Main', 'AAA', {}, { AppIdentifier: '*' }) }]);
    expect(result.selectedProfile).toBe('Main');
    expect(result.applications).toEqual({ opendeck_default: { [DEVICE]: 'Main' } });
  });

  it('selects the first profile and writes no applications when none is the default', () => {
    const result = convert([{ manifest: pcManifest('Side', 'BBB', {}, { AppIdentifier: 'None' }) }]);
    expect(result.selectedProfile).toBe('Side');
    expect(result.applications).toEqual({});
  });
});

describe('formatReport', () => {
  it('lists counts, skipped lines and notes', () => {
    const result = convert([{ manifest: pcManifest('Rest', 'DDD', { '1,0': action('com.hotspot.streamdock.weather.action1') }) }]);
    const text = formatReport(result);
    expect(text).toContain('# Rest: перенесено клавиш 0');
    expect(text).toContain('Rest | 1,0 -> 1 | com.hotspot.streamdock.weather.action1 | погода');
  });
});
