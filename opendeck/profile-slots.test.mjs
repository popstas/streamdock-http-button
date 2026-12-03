// claude-wt keys of a profile: moving slots from imageButton, adding answer keys.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addAnswerKeys, buildMoreKey, buildProfile, migrateSlotKeys, putMoreKey, slotKeySettings, slotSettings } from './profile.mjs';

const script = join(import.meta.dirname, '../script/opendeck-profile.mjs');

// The layout of "Windows Controller": slots on 15/12/8/4/1, a usage picture
// (imageButton too) on 17 and a key of another plugin on 16.
const POSITIONS = { 15: 1, 12: 2, 8: 3, 4: 4, 1: 5 };
const liveProfile = () => {
  const keys = Object.fromEntries(Object.entries(POSITIONS).map(([position, slot]) => [position, slotSettings(slot)]));
  const profile = buildProfile({ ...keys, 17: { imageUrl: 'https://host.test/usage.png' } });
  profile.keys[16] = { action: { uuid: 'com.amansprojects.starterpack.switchprofile' }, settings: { profile: 'Browser' } };
  profile.keys[15].states[0].image = '0.svg'; // what OpenDeck stores after setImage
  return profile;
};

describe('slotKeySettings', () => {
  it('reads the slot and the manager from imageButton settings', () => {
    expect(slotKeySettings(slotSettings(3, { host: 'nb', port: 1 }))).toEqual({ slot: 3, managerUrl: 'http://nb:1' });
  });

  it.each([
    ['another picture', { imageUrl: 'https://host.test/usage.png', actionUrl: '' }],
    ['a slot picture with another press', { ...slotSettings(1), actionUrl: 'http://127.0.0.1:9722/other' }],
    ['a slot picture without a press', { ...slotSettings(1), actionUrl: '' }],
    ['the press of another slot', { ...slotSettings(1), actionUrl: slotSettings(2).actionUrl }],
    ['slot 0', slotSettings(0)],
    ['no settings', undefined]
  ])('leaves %s alone', (_name, settings) => expect(slotKeySettings(settings)).toBeNull());
});

describe('migrateSlotKeys', () => {
  it('moves exactly the slot keys and keeps every other key as it was', () => {
    const before = liveProfile();
    const { profile, migrated } = migrateSlotKeys(before);

    expect(Object.fromEntries(migrated.map(({ position, slot }) => [position, slot]))).toEqual(POSITIONS);
    profile.keys.forEach((key, position) => {
      if (position in POSITIONS) {
        expect(key.settings).toEqual({ slot: POSITIONS[position], managerUrl: 'http://127.0.0.1:9722' });
        expect(key.action.uuid).toBe('pro.popstas.claude-wt.slot');
        expect(key.action.plugin).toBe('pro.popstas.claude-wt.sdPlugin');
        expect(key.context).toBe(`Keypad.${position}.0`);
      } else expect(key).toEqual(before.keys[position]);
    });
  });

  it('leaves no trace of httpbutton in a moved key', () => {
    const { profile } = migrateSlotKeys(liveProfile());
    expect(JSON.stringify(profile.keys[15])).not.toContain('httpbutton');
    expect(profile.keys[15].states[0].image).toBe('plugins/pro.popstas.claude-wt.sdPlugin/images/default.png');
    expect(profile.keys[15].action.property_inspector).toBe('plugins/pro.popstas.claude-wt.sdPlugin/claude-wt-pi.html');
  });

  it('keeps other fields of the profile, does not touch its input and is done after one run', () => {
    const before = { ...liveProfile(), sliders: ['s'], future: 1 };
    const copy = structuredClone(before);
    const { profile } = migrateSlotKeys(before);
    expect(before).toEqual(copy);
    expect(profile).toMatchObject({ sliders: ['s'], infobars: [], future: 1 });
    expect(migrateSlotKeys(profile)).toEqual({ profile, migrated: [] });
  });
});

describe('opendeck-profile.mjs --migrate-slots', () => {
  let dir, base, out;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'opendeck-profile-'));
    base = join(dir, 'base.json');
    out = join(dir, 'out.json');
    writeFileSync(base, '﻿' + JSON.stringify(liveProfile())); // PowerShell likes a BOM
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes the moved profile to --out and lists the keys', () => {
    const { status, stderr } = spawnSync(process.execPath, [script, '--migrate-slots', '--base', base, '--out', out], { encoding: 'utf8' });
    expect(status).toBe(0);
    expect(stderr).toContain('5 keys');
    expect(stderr).toContain('15 -> slot 1');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(migrateSlotKeys(liveProfile()).profile);
  });

  it('needs a profile to work on', () => {
    expect(spawnSync(process.execPath, [script, '--migrate-slots']).status).toBe(2);
  });

  it('fails and writes nothing when there is no slot key to move', () => {
    writeFileSync(base, JSON.stringify(buildProfile({})));
    expect(spawnSync(process.execPath, [script, '--migrate-slots', '--base', base, '--out', out]).status).toBe(1);
    expect(() => readFileSync(out)).toThrow();
  });

  it('still prints imageButton keys without the flag', () => {
    const profile = JSON.parse(execFileSync(process.execPath, [script, '--positions', '2'], { encoding: 'utf8' }));
    expect(profile).toEqual(buildProfile({ 2: slotSettings(1) }));
  });
});

/** Slots already moved to 6-10, 0-4 are empty: the layout answer keys are made for. */
const slotProfile = () => {
  const profile = buildProfile({ 5: { imageUrl: 'https://host.test/usage.png' }, 11: { imageUrl: 'https://host.test/other.png' } });
  profile.keys[16] = { action: { uuid: 'com.amansprojects.starterpack.switchprofile' }, settings: { profile: 'Browser' } };
  return { ...profile, sliders: ['s'], future: 1 };
};

describe('addAnswerKeys', () => {
  it('puts keys 1-5 on positions 0-4 and keeps everything else as it was', () => {
    const before = slotProfile();
    const copy = structuredClone(before);
    const { profile, added } = addAnswerKeys(before);

    expect(before).toEqual(copy);
    expect(added).toEqual([0, 1, 2, 3, 4].map((position) => ({ position, key: position + 1 })));
    added.forEach(({ position, key }) => {
      const instance = profile.keys[position];
      expect(instance.action.uuid).toBe('pro.popstas.claude-wt.answer');
      expect(instance.action.plugin).toBe('pro.popstas.claude-wt.sdPlugin');
      expect(instance.action.property_inspector).toBe('plugins/pro.popstas.claude-wt.sdPlugin/claude-answer-pi.html');
      expect(instance.context).toBe(`Keypad.${position}.0`);
      expect(instance.settings).toEqual({ key, managerUrl: 'http://127.0.0.1:9722' });
    });
    expect(profile.keys.slice(5)).toEqual(before.keys.slice(5));
    expect({ ...profile, keys: null }).toEqual({ ...before, keys: null });
  });

  it('takes other positions, in the order of the keys', () => {
    const { profile, added } = addAnswerKeys(slotProfile(), [17, 12, 13, 14, 15]);
    expect(added.map(({ position, key }) => [position, key])).toEqual([[17, 1], [12, 2], [13, 3], [14, 4], [15, 5]]);
    expect(profile.keys[17].settings.key).toBe(1);
    expect(profile.keys[0]).toBeNull();
  });

  it('fills up a profile with fewer keys than the board has', () => {
    const { profile } = addAnswerKeys({ keys: [] });
    expect(profile.keys).toHaveLength(18);
    expect(profile.keys[5]).toBeNull();
  });

  it('refuses an occupied position by its number and changes nothing', () => {
    const before = slotProfile();
    const copy = structuredClone(before);
    expect(() => addAnswerKeys(before, [0, 1, 2, 3, 16])).toThrow(/\b16\b/);
    expect(before).toEqual(copy);
  });

  // First in the list: foreign settings would pass for those of key 1.
  it('refuses a key of another plugin on the place of key 1', () => {
    expect(() => addAnswerKeys(slotProfile(), [16, 1, 2, 3, 4])).toThrow(/\b16\b/);
  });

  it.each([[{ selected_profile: 'Windows Controller' }], [{ keys: {} }], [null]])('refuses %j, which is not a profile', (profile) => {
    expect(() => addAnswerKeys(profile)).toThrow('not an OpenDeck profile');
  });

  it('refuses a position held by an answer key with another number', () => {
    const { profile } = addAnswerKeys(slotProfile());
    expect(() => addAnswerKeys(profile, [1, 0, 2, 3, 4])).toThrow(/\b1\b/);
  });

  // The board as it was with four answer keys.
  it('adds only key 5 next to keys 1-4 that are there already', () => {
    const { profile: four } = addAnswerKeys(slotProfile());
    four.keys[4] = null;
    four.keys[2].settings.managerUrl = 'http://localhost:9722';
    const copy = structuredClone(four);
    const { profile, added } = addAnswerKeys(four);
    expect(four).toEqual(copy);
    expect(added).toEqual([{ position: 4, key: 5 }]);
    expect(profile.keys[4].settings).toEqual({ key: 5, managerUrl: 'http://127.0.0.1:9722' });
    expect(profile.keys.filter((_, i) => i !== 4)).toEqual(copy.keys.filter((_, i) => i !== 4));
  });

  it('says how many positions it needs when it gets the four of the old layout', () => {
    expect(() => addAnswerKeys(slotProfile(), [0, 1, 2, 3])).toThrow(
      'answer keys 1-5 need 5 different positions 0..17, one per key in this order, got 4: 0, 1, 2, 3'
    );
  });

  it('changes nothing when the keys are already there, with their own settings too', () => {
    const { profile } = addAnswerKeys(slotProfile());
    profile.keys[2].settings.managerUrl = 'http://localhost:9722';
    const copy = structuredClone(profile);
    expect(addAnswerKeys(profile)).toEqual({ profile: copy, added: [] });
  });

  it.each([
    ['four positions', [0, 1, 2, 3]],
    ['six positions', [0, 1, 2, 3, 4, 5]],
    ['a repeated one', [0, 1, 2, 3, 3]],
    ['one below 0', [-1, 1, 2, 3, 4]],
    ['one above 17', [0, 1, 2, 3, 18]],
    ['a fraction', [0, 1, 2, 3, 4.5]],
    ['not a number', [0, 1, 2, 3, NaN]]
  ])('refuses %s', (_name, positions) => {
    expect(() => addAnswerKeys(slotProfile(), positions)).toThrow(/position/);
  });
});

describe('opendeck-profile.mjs --add-answers', () => {
  let dir, base, out, baseText;
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'opendeck-answers-'));
    base = join(dir, 'base.json');
    out = join(dir, 'out.json');
    baseText = '\uFEFF' + JSON.stringify(slotProfile());
    writeFileSync(base, baseText);
  });
  afterEach(() => {
    expect(readFileSync(base, 'utf8')).toBe(baseText); // whatever happened
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes the keys to --out and lists them', () => {
    const { status, stderr } = run('--add-answers', '--base', base, '--out', out);
    expect(stderr).toContain('0 -> key 1, 1 -> key 2, 2 -> key 3, 3 -> key 4, 4 -> key 5');
    expect(status).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(addAnswerKeys(slotProfile()).profile);
  });

  it('takes --answer-positions', () => {
    expect(run('--add-answers', '--base', base, '--out', out, '--answer-positions', '12, 13,14,15,17').status).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(addAnswerKeys(slotProfile(), [12, 13, 14, 15, 17]).profile);
  });

  it('adds key 5 to a profile with keys 1-4 on 0-3', () => {
    const four = addAnswerKeys(slotProfile()).profile;
    four.keys[4] = null;
    baseText = JSON.stringify(four);
    writeFileSync(base, baseText);
    const { status, stderr } = run('--add-answers', '--base', base, '--out', out);
    expect(stderr).toContain('added 1 answer keys: 4 -> key 5');
    expect(status).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(addAnswerKeys(slotProfile()).profile);
  });

  it('succeeds with the same profile when the keys are already there', () => {
    const done = addAnswerKeys(slotProfile()).profile;
    baseText = JSON.stringify(done);
    writeFileSync(base, baseText);
    const { status, stderr } = run('--add-answers', '--base', base, '--out', out);
    expect(status).toBe(0);
    expect(stderr).toContain('already');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(done);
  });

  it.each([
    ['an occupied position', ['--answer-positions', '0,1,2,3,16'], '16'],
    ['a missing number, which is not position 0', ['--answer-positions', '1,2,3,4,'], 'position'],
    ['the four positions of the old layout', ['--answer-positions', '0,1,2,3'], 'need 5 different positions 0..17, one per key in this order, got 4'],
    ['--migrate-slots next to it', ['--migrate-slots'], '--migrate-slots'],
    ['--positions, which belongs to another mode', ['--positions', '12,13,14,15'], '--answer-positions'],
    ['a folder for --out that does not exist', ['--out', join(tmpdir(), 'no-such-folder-opendeck', 'out.json')], 'ENOENT']
  ])('fails and writes nothing on %s', (_name, args, message) => {
    const { status, stderr } = run('--add-answers', '--base', base, '--out', out, ...args);
    expect(status).toBeGreaterThan(0);
    expect(stderr).toContain(message);
    expect(stderr).not.toContain('    at '); // a message, not a stack
    expect(existsSync(out)).toBe(false);
  });

  it.each([[[]], [['--migrate-slots']]])('is needed for --answer-positions (with %j)', (args) => {
    const { status, stderr } = run('--base', base, '--out', out, '--answer-positions', '0,1,2,3,4', ...args);
    expect(status).toBe(2);
    expect(stderr).toContain('--add-answers');
    expect(existsSync(out)).toBe(false);
  });

  it('says in one line that --base is missing, also when --out exists', () => {
    writeFileSync(out, 'old');
    const { status, stderr } = run('--add-answers', '--base', join(dir, 'none.json'), '--out', out);
    expect(status).toBe(1);
    expect(stderr).toContain('ENOENT');
    expect(stderr).not.toContain('    at ');
    expect(readFileSync(out, 'utf8')).toBe('old');
  });

  it('refuses to write over --base through a hard link', () => {
    linkSync(base, out);
    expect(run('--add-answers', '--base', base, '--out', out).status).toBe(2);
  });

  it('needs --base and refuses to write over it, by a link too', () => {
    expect(run('--add-answers', '--out', out).status).toBe(2);
    expect(existsSync(out)).toBe(false);
    expect(run('--add-answers', '--base', base, '--out', base).status).toBe(2);
    symlinkSync(base, out);
    expect(run('--add-answers', '--base', base, '--out', out).status).toBe(2);
  });
});

/** The bottom row of "Windows Controller": a bare Enter of another plugin on 13. */
const enterProfile = () => {
  const profile = addAnswerKeys(slotProfile()).profile;
  profile.keys[13] = { action: { uuid: 'com.amansprojects.starterpack.inputsimulation' }, settings: { down: '[k(Return)]' } };
  return profile;
};

describe('putMoreKey', () => {
  it('puts the "more" key on an empty position and keeps everything else', () => {
    const before = slotProfile();
    const { profile, added, replaced } = putMoreKey(before, 13);
    expect([added, replaced]).toEqual([true, null]);
    expect(profile.keys[13]).toEqual(buildMoreKey(13));
    expect(profile.keys[13].action.uuid).toBe('pro.popstas.claude-wt.more');
    expect(profile.keys[13].action.property_inspector).toBe('plugins/pro.popstas.claude-wt.sdPlugin/claude-more-pi.html');
    expect(profile.keys[13].settings).toEqual({ managerUrl: 'http://127.0.0.1:9722' });
    expect(profile.keys.filter((_, i) => i !== 13)).toEqual(before.keys.filter((_, i) => i !== 13));
    expect([profile.sliders, profile.future]).toEqual([['s'], 1]);
    expect(before.keys[13]).toBeNull();
  });

  it('refuses an occupied position without replace, naming what is there', () => {
    expect(() => putMoreKey(enterProfile(), 13)).toThrow(
      'position 13 is occupied by com.amansprojects.starterpack.inputsimulation {"down":"[k(Return)]"}, pass --replace'
    );
  });

  it('replaces the key with replace and says which one', () => {
    const { profile, replaced } = putMoreKey(enterProfile(), 13, { replace: true });
    expect(replaced).toBe('com.amansprojects.starterpack.inputsimulation {"down":"[k(Return)]"}');
    expect(profile.keys[13]).toEqual(buildMoreKey(13));
    expect(profile.keys[0].action.uuid).toBe('pro.popstas.claude-wt.answer');
  });

  it('changes nothing when the "more" key is there already, with its own settings too', () => {
    const done = putMoreKey(enterProfile(), 13, { replace: true }).profile;
    done.keys[13].settings = { managerUrl: 'http://other:1' };
    const again = putMoreKey(done, 13, { replace: true });
    expect([again.added, again.replaced, again.profile]).toEqual([false, null, done]);
  });

  it.each([-1, 18, 1.5, NaN])('refuses position %s', (at) => {
    expect(() => putMoreKey(slotProfile(), at)).toThrow('position 0..17');
  });

  it('refuses a file that is not a profile', () => {
    expect(() => putMoreKey({ selected_profile: 'x' }, 13)).toThrow('not an OpenDeck profile');
  });
});

describe('opendeck-profile.mjs --add-more', () => {
  let dir, base, out, baseText;
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'opendeck-more-'));
    base = join(dir, 'base.json');
    out = join(dir, 'out.json');
    baseText = '\uFEFF' + JSON.stringify(enterProfile());
    writeFileSync(base, baseText);
  });
  afterEach(() => {
    expect(readFileSync(base, 'utf8')).toBe(baseText);
    rmSync(dir, { recursive: true, force: true });
  });

  it('replaces the key with --replace and says what went away', () => {
    const { status, stderr } = run('--add-more', '--more-position', '13', '--replace', '--base', base, '--out', out);
    expect(stderr).toContain('put the "more" key on 13, replaced: com.amansprojects.starterpack.inputsimulation {"down":"[k(Return)]"}');
    expect(status).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(putMoreKey(enterProfile(), 13, { replace: true }).profile);
  });

  it('succeeds with the same profile on a second run', () => {
    const done = putMoreKey(enterProfile(), 13, { replace: true }).profile;
    baseText = JSON.stringify(done);
    writeFileSync(base, baseText);
    const { status, stderr } = run('--add-more', '--more-position', '13', '--replace', '--base', base, '--out', out);
    expect(status).toBe(0);
    expect(stderr).toContain('already');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(done);
  });

  it.each([
    ['an occupied position without --replace', ['--more-position', '13'], '--replace', 1],
    ['no --more-position', [], '--more-position', 2],
    ['a position off the board', ['--more-position', '18'], '0..17', 1],
    ['--add-answers next to it', ['--more-position', '13', '--add-answers'], 'separate step', 2],
    ['--positions, which belongs to another mode', ['--more-position', '13', '--positions', '13'], '--more-position', 2]
  ])('fails and writes nothing on %s', (_name, args, message, code) => {
    const { status, stderr } = run('--add-more', '--base', base, '--out', out, ...args);
    expect(status).toBe(code);
    expect(stderr).toContain(message);
    expect(stderr).not.toContain('    at ');
    expect(existsSync(out)).toBe(false);
  });

  it('is needed for --more-position and --replace', () => {
    expect(run('--base', base, '--out', out, '--more-position', '13').status).toBe(2);
    expect(run('--base', base, '--out', out, '--replace').status).toBe(2);
    expect(existsSync(out)).toBe(false);
  });

  it('needs --base and refuses to write over it', () => {
    expect(run('--add-more', '--more-position', '13', '--out', out).status).toBe(2);
    expect(run('--add-more', '--more-position', '13', '--replace', '--base', base, '--out', base).status).toBe(2);
  });
});
