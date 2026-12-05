import { ACTION_UUID, ANSWER_ACTION_UUID, MORE_ACTION_UUID, VERSION } from './lib/claude-wt/ids.mjs';
import { keypadAction, pluginManifest } from './manifest.mjs';

// Files keep their source names in the build, so relative imports are the same
// in both. Image paths carry no extension: OpenDeck appends .png itself; the
// build copies the same icon and default picture into both plugins.

/** The "Claude session slot" action. */
export const SLOT_ACTION = keypadAction({
  Name: 'Claude session slot',
  UUID: ACTION_UUID,
  Tooltip: 'claude-wt session slot of windows11-manager; press raises the window drawn on the key',
  PropertyInspectorPath: 'claude-wt-pi.html'
});

/** The "Claude answer" action: one of the five answer keys. */
export const ANSWER_ACTION = keypadAction({
  Name: 'Claude answer',
  UUID: ANSWER_ACTION_UUID,
  Tooltip: 'Answer to a question of the agent in the active window; press types the option drawn on the key',
  PropertyInspectorPath: 'claude-answer-pi.html'
});

/** The "Claude more" action: the "more" menu on the answer keys. */
export const MORE_ACTION = keypadAction({
  Name: 'Claude more',
  UUID: MORE_ACTION_UUID,
  Tooltip: 'Shows the "more" menu (terminal, zed, explorer, codex, pr) on the answer keys for the active window; press again to go back',
  PropertyInspectorPath: 'claude-more-pi.html'
});

/** manifest.json of the claude-wt plugin. */
export function buildClaudeWtManifest() {
  return pluginManifest({
    Name: 'claude-wt',
    Version: VERSION,
    Description: 'Claude Code sessions of claude-wt on keys: state at a glance, press raises the window; answers to questions of the agent; the "more" menu',
    Category: 'claude-wt',
    CodePath: 'claude-wt-plugin.mjs',
    Actions: [SLOT_ACTION, ANSWER_ACTION, MORE_ACTION]
  });
}
