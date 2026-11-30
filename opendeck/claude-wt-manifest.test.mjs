import { describe, expect, it } from 'vitest';
import { buildClaudeWtManifest, SLOT_ACTION } from './claude-wt-manifest.mjs';
import { ACTION_UUID, PLUGIN_DIR, PLUGIN_UUID } from './lib/claude-wt/ids.mjs';
import * as httpbutton from './lib/ids.mjs';

describe('claude-wt manifest', () => {
  const manifest = buildClaudeWtManifest();

  // Literal on purpose: the profile on the machine refers to these ids.
  it('pins the ids, which differ from those of httpbutton', () => {
    expect(PLUGIN_UUID).toBe('pro.popstas.claude-wt');
    expect(ACTION_UUID).toBe('pro.popstas.claude-wt.slot');
    expect(PLUGIN_DIR).toBe('pro.popstas.claude-wt.sdPlugin');
    expect(PLUGIN_DIR).not.toBe(httpbutton.PLUGIN_DIR);
  });

  it('has every field OpenDeck requires (PluginManifest in src-tauri/src/plugins/manifest.rs)', () => {
    for (const field of ['Name', 'Author', 'Version', 'Icon', 'Actions', 'OS']) {
      expect(manifest[field], field).toBeTruthy();
    }
    expect(manifest.OS.map((os) => os.Platform)).toContain('windows');
    expect(manifest.Version).toMatch(/^\d+\.\d+\.\d+$/); // OpenDeck parses it as semver
    expect(manifest.CodePath).toMatch(/\.mjs$/); // started under node
  });

  it('declares the "Claude session slot" key action', () => {
    expect(manifest.Actions).toEqual([SLOT_ACTION]);
    expect(SLOT_ACTION.Name).toBe('Claude session slot');
    expect(SLOT_ACTION.UUID).toBe(ACTION_UUID);
    expect(SLOT_ACTION.Controllers).toEqual(['Keypad']);
  });

  it('writes image paths without an extension: OpenDeck appends .png itself', () => {
    for (const path of [manifest.Icon, manifest.CategoryIcon, SLOT_ACTION.Icon, SLOT_ACTION.States[0].Image]) {
      expect(path).not.toMatch(/\.(png|svg)$/);
    }
  });
});
