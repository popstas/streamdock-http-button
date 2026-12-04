import { describe, expect, it } from 'vitest';
import { ANSWER_ACTION, buildClaudeWtManifest, MORE_ACTION, SLOT_ACTION } from './claude-wt-manifest.mjs';
import { ACTION_UUID, ANSWER_ACTION_UUID, MORE_ACTION_UUID, PLUGIN_DIR, PLUGIN_UUID } from './lib/claude-wt/ids.mjs';
import * as httpbutton from './lib/ids.mjs';

describe('claude-wt manifest', () => {
  const manifest = buildClaudeWtManifest();

  // Literal on purpose: the profile on the machine refers to these ids.
  it('pins the ids, which differ from those of httpbutton', () => {
    expect(PLUGIN_UUID).toBe('pro.popstas.claude-wt');
    expect(ACTION_UUID).toBe('pro.popstas.claude-wt.slot');
    expect(ANSWER_ACTION_UUID).toBe('pro.popstas.claude-wt.answer');
    expect(MORE_ACTION_UUID).toBe('pro.popstas.claude-wt.more');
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

  it('declares three key actions, the slot first', () => {
    expect(manifest.Version).toBe('1.4.0');
    expect(manifest.Actions).toEqual([SLOT_ACTION, ANSWER_ACTION, MORE_ACTION]);
    expect(SLOT_ACTION.Name).toBe('Claude session slot');
    expect(SLOT_ACTION.UUID).toBe(ACTION_UUID);
    expect(SLOT_ACTION.Controllers).toEqual(['Keypad']);
    expect(SLOT_ACTION.PropertyInspectorPath).toBe('claude-wt-pi.html');
    expect(ANSWER_ACTION.Name).toBe('Claude answer');
    expect(ANSWER_ACTION.UUID).toBe(ANSWER_ACTION_UUID);
    expect(ANSWER_ACTION.Controllers).toEqual(['Keypad']);
    expect(ANSWER_ACTION.PropertyInspectorPath).toBe('claude-answer-pi.html');
    expect(MORE_ACTION.Name).toBe('Claude more');
    expect(MORE_ACTION.UUID).toBe(MORE_ACTION_UUID);
    expect(MORE_ACTION.Controllers).toEqual(['Keypad']);
    expect(MORE_ACTION.PropertyInspectorPath).toBe('claude-more-pi.html');
  });

  it('writes image paths without an extension: OpenDeck appends .png itself', () => {
    const images = manifest.Actions.flatMap((action) => [action.Icon, action.States[0].Image]);
    for (const path of [manifest.Icon, manifest.CategoryIcon, ...images]) {
      expect(path).not.toMatch(/\.(png|svg)$/);
    }
  });
});
