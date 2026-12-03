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
    ['pro.popstas.httpbutton', ['imageButton']],
    ['pro.popstas.claude-wt', ['slot', 'answer', 'more']]
  ])('%s declares only its own actions and ships every file the manifest names', (uuid, actions) => {
    const dir = join(out, `${uuid}.sdPlugin`);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    expect(manifest.Actions.map((item) => item.UUID)).toEqual(actions.map((action) => `${uuid}.${action}`));

    // Image paths carry no extension: OpenDeck appends .png itself.
    const images = [manifest, ...manifest.Actions].flatMap(({ Icon, CategoryIcon, States }) => [Icon, CategoryIcon, States?.[0].Image]);
    const inspectors = manifest.Actions.map((action) => action.PropertyInspectorPath);
    for (const file of [manifest.CodePath, ...inspectors, ...images.filter(Boolean).map((path) => `${path}.png`)]) {
      expect(existsSync(join(dir, file)), file).toBe(true);
    }
  });

  it('ships what the claude-wt inspectors and the answer keys load', () => {
    const dir = join(out, 'pro.popstas.claude-wt.sdPlugin');
    for (const file of ['claude-wt-pi.mjs', 'claude-answer-pi.mjs', 'claude-more-pi.mjs', 'lib/claude-wt/answers.mjs']) {
      expect(existsSync(join(dir, file)), file).toBe(true);
    }
  });

  it('keeps the plugins apart and ships no tests', () => {
    const files = (uuid) => readdirSync(join(out, `${uuid}.sdPlugin`), { recursive: true });
    expect(files('pro.popstas.httpbutton').filter((file) => file.includes('claude-'))).toEqual([]);
    expect(files('pro.popstas.claude-wt')).not.toContain('plugin.mjs');
    for (const uuid of ['pro.popstas.httpbutton', 'pro.popstas.claude-wt']) {
      expect(files(uuid).filter((file) => file.includes('.test.'))).toEqual([]);
    }
  });
});
