// Identifiers of the claude-wt plugin. It has no Mirabox twin, so the version
// lives here too, not in src/manifest.cjs.
export const PLUGIN_UUID = 'pro.popstas.claude-wt';
export const ACTION_UUID = `${PLUGIN_UUID}.slot`;
export const ANSWER_ACTION_UUID = `${PLUGIN_UUID}.answer`;
export const MORE_ACTION_UUID = `${PLUGIN_UUID}.more`;
export const VERSION = '1.6.0';

// OpenDeck names a plugin by its folder, extension included.
export const PLUGIN_DIR = `${PLUGIN_UUID}.sdPlugin`;
