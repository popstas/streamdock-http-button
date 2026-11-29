import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTION_UUID, PLUGIN_DIR, PLUGIN_UUID } from './lib/ids.mjs';
import { buildManifest, CODE_PATH, PI_PATH } from './manifest.mjs';

const require = createRequire(import.meta.url);
const mirabox = require('../src/manifest.cjs');
const root = join(import.meta.dirname, '..');

describe('OpenDeck manifest', () => {
  const manifest = buildManifest();

  it('has every field OpenDeck requires (PluginManifest in src-tauri/src/plugins/manifest.rs)', () => {
    for (const field of ['Name', 'Author', 'Version', 'Icon', 'Actions', 'OS']) {
      expect(manifest[field], field).toBeTruthy();
    }
    expect(manifest.OS.map((os) => os.Platform)).toContain('windows');
    expect(manifest.Version).toMatch(/^\d+\.\d+\.\d+$/); // OpenDeck parses it as semver
  });

  it('runs the plugin under node: CodePath is a .mjs file that exists', () => {
    expect(manifest.CodePath).toBe(CODE_PATH);
    expect(CODE_PATH).toMatch(/\.(mjs|cjs|js)$/);
    expect(existsSync(join(root, 'opendeck', CODE_PATH))).toBe(true);
  });

  it('declares only the imageButton action, with the required Name, UUID and States', () => {
    expect(manifest.Actions).toHaveLength(1);
    const [action] = manifest.Actions;
    expect(action.UUID).toBe(ACTION_UUID);
    expect(action.Name).toBeTruthy();
    expect(action.States.length).toBeGreaterThan(0);
    expect(action.Controllers).toEqual(['Keypad']);
    expect(existsSync(join(root, 'opendeck', action.PropertyInspectorPath))).toBe(true);
    expect(action.PropertyInspectorPath).toBe(PI_PATH);
  });

  it('writes image paths without an extension: OpenDeck appends .png itself', () => {
    const paths = [manifest.Icon, manifest.CategoryIcon, manifest.Actions[0].Icon, manifest.Actions[0].States[0].Image];
    for (const path of paths) {
      expect(path).not.toMatch(/\.(png|svg)$/);
      expect(existsSync(join(root, 'public', `${path}.png`)), path).toBe(true);
    }
  });

  it('stays in step with the Mirabox manifest', () => {
    expect(PLUGIN_UUID).toBe(mirabox.PUUID);
    expect(ACTION_UUID).toBe(`${mirabox.PUUID}.imageButton`);
    expect(PLUGIN_DIR).toBe(`${mirabox.PUUID}.sdPlugin`);
    expect(manifest.Version).toBe(mirabox.Version);
  });

  it('is the same JSON that the build writes', () => {
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest);
    expect(readFileSync(join(root, 'opendeck', 'plugin.mjs'), 'utf8')).toContain('ACTION_UUID');
  });
});
