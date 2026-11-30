// script/build-opendeck.mjs: both plugins, side by side, each with its own ids.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '../script/build-opendeck.mjs');

describe('build-opendeck.mjs', () => {
  let out;

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'opendeck-build-'));
    execFileSync(process.execPath, [script, '--out', out]);
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('builds exactly the two plugins', () => {
    expect(readdirSync(out).sort()).toEqual(['pro.popstas.claude-wt.sdPlugin', 'pro.popstas.httpbutton.sdPlugin']);
  });

  // Literal ids on purpose: profiles on the machine refer to them.
  it.each([
    ['pro.popstas.httpbutton', 'imageButton'],
    ['pro.popstas.claude-wt', 'slot']
  ])('%s declares only its own action and ships every file the manifest names', (uuid, action) => {
    const dir = join(out, `${uuid}.sdPlugin`);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    expect(manifest.Actions.map((item) => item.UUID)).toEqual([`${uuid}.${action}`]);

    const [{ Icon, PropertyInspectorPath, States }] = manifest.Actions;
    // Image paths carry no extension: OpenDeck appends .png itself.
    const images = [manifest.Icon, manifest.CategoryIcon, Icon, States[0].Image].map((path) => `${path}.png`);
    for (const file of [manifest.CodePath, PropertyInspectorPath, ...images]) {
      expect(existsSync(join(dir, file)), file).toBe(true);
    }
  });

  it('keeps the plugins apart and ships no tests', () => {
    const files = (uuid) => readdirSync(join(out, `${uuid}.sdPlugin`), { recursive: true });
    expect(files('pro.popstas.httpbutton').filter((file) => file.includes('claude-wt'))).toEqual([]);
    expect(files('pro.popstas.claude-wt')).not.toContain('plugin.mjs');
    for (const uuid of ['pro.popstas.httpbutton', 'pro.popstas.claude-wt']) {
      expect(files(uuid).filter((file) => file.includes('.test.'))).toEqual([]);
    }
  });
});
