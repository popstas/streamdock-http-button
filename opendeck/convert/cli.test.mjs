// script/streamdock-to-opendeck.mjs end to end, on neutral fixtures in a temp dir.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '../../script/streamdock-to-opendeck.mjs');

/** A PNG header with the given size: all the converter reads. */
const png = (width, height) => {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};

describe('streamdock-to-opendeck.mjs', () => {
  let dir, out;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sd2od-'));
    out = join(dir, 'out');
    mkdirSync(join(dir, 'images', 'main'), { recursive: true });
    mkdirSync(join(dir, 'images', 'side'), { recursive: true });
    writeFileSync(join(dir, 'images', 'main', 'GO.png'), png(128, 128));
    writeFileSync(join(dir, 'images', 'side', 'LOGO.png'), png(200, 40));
    writeFileSync(
      join(dir, 'main.manifest.json'),
      JSON.stringify({
        Name: 'Main',
        AppIdentifier: '*',
        DeviceSerialNumber: 'TESTSERIAL01',
        Pages: { Current: 'AAA.sdProfile', Pages: ['AAA.sdProfile'] },
        Actions: {
          '0,0': { UUID: 'com.hotspot.streamdock.profile.rotate', Name: 'Scene Shift', Settings: { ProfileUUID: 'BBB.sdProfile' }, States: [{ Image: 'GO.png' }] },
          '1,0': { UUID: 'com.hotspot.streamdock.weather.action1', Name: 'Weather', Settings: {}, States: [{}] }
        }
      })
    );
    writeFileSync(
      join(dir, 'side.manifest.json'),
      JSON.stringify({
        Name: 'Side',
        AppIdentifier: 'None',
        DeviceSerialNumber: 'TESTSERIAL01',
        Pages: { Current: 'BBB.sdProfile', Pages: ['BBB.sdProfile'] },
        Actions: {
          '2,1': { UUID: 'com.hotspot.streamdock.system.website', Name: 'Website', Settings: { path: 'https://example.test' }, States: [{ Image: 'LOGO.png', Title: 'Logo' }] }
        }
      })
    );
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (...extra) =>
    execFileSync(process.execPath, [script, '--out', out, ...extra, join(dir, 'main.manifest.json'), join(dir, 'side.manifest.json')], { encoding: 'utf8' });
  const read = (...parts) => JSON.parse(readFileSync(join(out, ...parts), 'utf8'));

  it('writes the profiles, the selected one, applications, images and the report in the OpenDeck layout', () => {
    run();
    const device = '99-TESTSERIAL01';

    const main = read('profiles', device, 'Main.json');
    expect(main.keys).toHaveLength(18);
    expect(main.keys[0].settings).toEqual({ profile: 'Side' });
    expect(main.keys[0].states[0].image).toBe('0.png');
    expect(read('profiles', device, 'Side.json').keys[8].settings.down).toBe('https://example.test');

    expect(read('profiles', `${device}.json`)).toEqual({ selected_profile: 'Main' });
    expect(read('applications.json')).toEqual({ opendeck_default: { [device]: 'Main' } });

    expect(readFileSync(join(out, 'images', device, 'Main', 'Keypad.0.0', '0.png'))).toEqual(png(128, 128));
    const svg = readFileSync(join(out, 'images', device, 'Side', 'Keypad.8.0', '0.svg'), 'utf8');
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(svg).toContain('data:image/png;base64,');

    const report = readFileSync(join(out, 'report.txt'), 'utf8');
    expect(report).toContain('Main | 1,0 -> 1 | com.hotspot.streamdock.weather.action1');
  });

  it('takes the device id from --device when given', () => {
    run('--device', '99-OTHER');
    expect(existsSync(join(out, 'profiles', '99-OTHER', 'Main.json'))).toBe(true);
  });

  it('takes a media key table', () => {
    writeFileSync(
      join(dir, 'main.manifest.json'),
      JSON.stringify({
        Name: 'Main',
        AppIdentifier: '*',
        DeviceSerialNumber: 'TESTSERIAL01',
        Pages: { Current: 'AAA.sdProfile' },
        Actions: { '0,0': { UUID: 'com.hotspot.streamdock.system.multimedia', Settings: { actionIdx: 3 }, States: [{}] } }
      })
    );
    run('--multimedia-map', '3=MediaStop,4=VolumeMute');
    expect(read('profiles', '99-TESTSERIAL01', 'Main.json').keys[0].settings.down).toBe('[Key(MediaStop, Click)]');
  });

  it('refuses to run without --out or manifests', () => {
    expect(() => execFileSync(process.execPath, [script], { stdio: 'pipe' })).toThrow();
  });
});
