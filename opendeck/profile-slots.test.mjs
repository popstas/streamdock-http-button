// Moving claude-wt slot keys of a profile from imageButton to the claude-wt plugin.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProfile, migrateSlotKeys, slotKeySettings, slotSettings } from './profile.mjs';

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
