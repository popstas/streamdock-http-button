import { ACTION_UUID, ANSWER_ACTION_UUID, MORE_ACTION_UUID, VERSION } from './lib/claude-wt/ids.mjs';

// Files keep their source names in the build, so relative imports are the same
// in both. Image paths carry no extension: OpenDeck appends .png itself.
const ICON = 'images/icon';

/** The "Claude session slot" action, in the form OpenDeck reads it. */
export const SLOT_ACTION = {
  Name: 'Claude session slot',
  UUID: ACTION_UUID,
  Tooltip: 'claude-wt session slot of windows11-manager; press raises the window drawn on the key',
  Icon: ICON,
  PropertyInspectorPath: 'claude-wt-pi.html',
  Controllers: ['Keypad'],
  SupportedInMultiActions: false,
  States: [{ Image: 'images/default', FontSize: 10, TitleAlignment: 'top', ShowTitle: true }]
};

/** The "Claude answer" action: one of the four answer keys. */
export const ANSWER_ACTION = {
  Name: 'Claude answer',
  UUID: ANSWER_ACTION_UUID,
  Tooltip: 'Answer to a question of the agent in the active window; press types the option drawn on the key',
  Icon: ICON,
  PropertyInspectorPath: 'claude-answer-pi.html',
  Controllers: ['Keypad'],
  SupportedInMultiActions: false,
  States: [{ Image: 'images/default', FontSize: 10, TitleAlignment: 'top', ShowTitle: true }]
};

/** The "Claude more" action: the "more" menu on the answer keys. */
export const MORE_ACTION = {
  Name: 'Claude more',
  UUID: MORE_ACTION_UUID,
  Tooltip: 'Shows the "more" menu (terminal, zed, explorer, codex, pr) on the answer keys for the active window; press again to go back',
  Icon: ICON,
  PropertyInspectorPath: 'claude-more-pi.html',
  Controllers: ['Keypad'],
  SupportedInMultiActions: false,
  States: [{ Image: 'images/default', FontSize: 10, TitleAlignment: 'top', ShowTitle: true }]
};

/** manifest.json of the claude-wt plugin. */
export function buildClaudeWtManifest() {
  return {
    Name: 'claude-wt',
    Author: 'popstas',
    Version: VERSION,
    Description: 'Claude Code sessions of claude-wt on keys: state at a glance, press raises the window; answers to questions of the agent; the "more" menu',
    Icon: ICON,
    CategoryIcon: ICON,
    Category: 'claude-wt',
    CodePath: 'claude-wt-plugin.mjs',
    OS: [{ Platform: 'windows' }, { Platform: 'linux' }, { Platform: 'mac' }],
    SDKVersion: 2,
    Actions: [SLOT_ACTION, ANSWER_ACTION, MORE_ACTION]
  };
}
