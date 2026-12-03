// Builds the key entries of an OpenDeck profile file.
//
// OpenDeck keeps profiles in %APPDATA%\opendeck\profiles\<device>\<profile>.json
// as `DiskProfile` (src-tauri/src/store/simplified_profile.rs). Every key
// carries a full copy of its action, with paths relative to the OpenDeck
// config dir and slash-separated. Hand-writing that is error-prone, so this
// module produces it and the tests pin the shape.
import { ANSWER_ACTION, buildClaudeWtManifest, MORE_ACTION, SLOT_ACTION } from './claude-wt-manifest.mjs';
import { PLUGIN_DIR as CLAUDE_WT_DIR } from './lib/claude-wt/ids.mjs';
import {
  ANSWER_KEYS,
  normalizeAnswerSettings,
  normalizeMoreSettings,
  normalizeSettings as normalizeSlotSettings
} from './lib/claude-wt/settings.mjs';
import { PLUGIN_DIR } from './lib/ids.mjs';
import { DEFAULT_UPDATE_INTERVAL, normalizeSettings } from './lib/settings.mjs';
import { buildManifest, IMAGE_BUTTON_ACTION } from './manifest.mjs';

/** The Mirabox HSV293S registers with OpenDeck as 3 rows x 6 columns. */
export const COLUMNS = 6;
export const ROWS = 3;
export const KEY_COUNT = COLUMNS * ROWS;

/** Position of a key: index = row * 6 + column. */
export const position = (row, column) => row * COLUMNS + column;

/** Path inside a plugin folder as OpenDeck stores it: relative to its config dir, slashes. */
const pluginPath = (pluginDir, file) => `plugins/${pluginDir}/${file}`;

/** OpenDeck appends the extension to manifest image paths itself (convert_icon); the profile stores the result. */
const withPng = (file) => `${file}.png`;

const toSize = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Disk form of an action state (ActionState in src-tauri/src/shared.rs), defaults
 * taken from OpenDeck's Default impl, manifest keys mapped as its serde aliases do.
 *
 * @param {string} pluginDir
 * @param {string} iconPath already converted action icon, used for "actionDefaultImage"
 * @param {Record<string, unknown>} [manifestState]
 * @param {{ image?: string, text?: string }} [override] per-key image (file name inside the key's image folder) and title
 */
export function diskState(pluginDir, iconPath, manifestState = {}, override = {}) {
  const manifestImage = typeof manifestState.Image === 'string' ? manifestState.Image : 'actionDefaultImage';
  return {
    image:
      override.image ?? (manifestImage === 'actionDefaultImage' ? iconPath : pluginPath(pluginDir, withPng(manifestImage))),
    image_override: null,
    image_scale: 100,
    background_colour: '#000000',
    name: manifestState.Name ?? '',
    text: override.text ?? manifestState.Title ?? '',
    text_override: null,
    show: manifestState.ShowTitle ?? true,
    colour: manifestState.TitleColor ?? '#FFFFFF',
    stroke_colour: '#000000',
    alignment: manifestState.TitleAlignment ?? 'middle',
    family: manifestState.FontFamily ?? 'Liberation Sans',
    style: manifestState.FontStyle ?? 'Regular',
    size: toSize(manifestState.FontSize, 16),
    stroke_size: 3,
    underline: manifestState.FontUnderline ?? false
  };
}

/**
 * One key entry (`DiskActionInstance`) for any plugin action, built from that
 * plugin's own manifest.json so the stored copy of the action matches what
 * OpenDeck loaded.
 *
 * @param {object} args
 * @param {number} args.position 0..17, see {@link position}
 * @param {string} args.pluginDir folder name of the plugin, e.g. `pro.popstas.httpbutton.sdPlugin`
 * @param {Record<string, any>} args.pluginManifest parsed manifest.json of that plugin
 * @param {string} args.actionUuid
 * @param {Record<string, unknown>} [args.settings] stored as is
 * @param {{ image?: string, text?: string }} [args.state] per-key image file name and title
 */
export function buildActionInstance({ position: keyPosition, pluginDir, pluginManifest, actionUuid, settings = {}, state = {} }) {
  if (!Number.isInteger(keyPosition) || keyPosition < 0 || keyPosition >= KEY_COUNT) {
    throw new Error(`key position out of range: ${keyPosition}`);
  }
  const action = pluginManifest.Actions?.find((candidate) => candidate.UUID === actionUuid);
  if (!action) throw new Error(`plugin ${pluginDir} has no action ${actionUuid}`);

  const iconPath = pluginPath(pluginDir, withPng(action.Icon ?? ''));
  const manifestStates = action.States?.length ? action.States : [{}];
  const inspector = action.PropertyInspectorPath ?? pluginManifest.PropertyInspectorPath;

  return {
    action: {
      name: action.Name,
      uuid: action.UUID,
      plugin: pluginDir,
      tooltip: action.Tooltip ?? '',
      icon: iconPath,
      disable_automatic_states: action.DisableAutomaticStates ?? false,
      visible_in_action_list: action.VisibleInActionsList ?? true,
      supported_in_multi_actions: action.SupportedInMultiActions ?? true,
      property_inspector: inspector ? pluginPath(pluginDir, inspector) : '',
      controllers: action.Controllers ?? ['Keypad'],
      encoder: null,
      states: manifestStates.map((manifestState) => diskState(pluginDir, iconPath, manifestState))
    },
    context: `Keypad.${keyPosition}.0`,
    states: manifestStates.map((manifestState) => diskState(pluginDir, iconPath, manifestState, state)),
    current_state: 0,
    settings,
    children: null
  };
}

/**
 * imageButton key of this plugin.
 *
 * @param {number} keyPosition 0..17, see {@link position}
 * @param {Record<string, unknown>} settings action settings (normalised here)
 */
export function buildKey(keyPosition, settings) {
  return buildActionInstance({
    position: keyPosition,
    pluginDir: PLUGIN_DIR,
    pluginManifest: buildManifest(),
    actionUuid: IMAGE_BUTTON_ACTION.UUID,
    settings: normalizeSettings(settings)
  });
}

/**
 * "Claude session slot" key of the claude-wt plugin.
 *
 * @param {number} keyPosition 0..17, see {@link position}
 * @param {{ slot: number, managerUrl: string }} settings
 * @param {{ image?: string, text?: string }} [state]
 */
export function buildSlotKey(keyPosition, settings, state) {
  return buildActionInstance({
    position: keyPosition,
    pluginDir: CLAUDE_WT_DIR,
    pluginManifest: buildClaudeWtManifest(),
    actionUuid: SLOT_ACTION.UUID,
    settings: normalizeSlotSettings(settings),
    state
  });
}

/**
 * imageButton settings -> settings of the claude-wt action, or null when the
 * key is not a claude-wt slot. Both URLs must be of the same slot: a key with
 * the slot's picture but another press (or none) is somebody's own idea.
 *
 * @param {{ imageUrl?: unknown, actionUrl?: unknown } | undefined} settings
 */
export function slotKeySettings(settings) {
  const match = /^(https?:\/\/[^/]+)\/claude-wt\/slot\/([1-9]\d*)\.svg$/.exec(String(settings?.imageUrl ?? ''));
  if (!match) return null;
  const [, managerUrl, slot] = match;
  if (settings.actionUrl !== `${managerUrl}/claude-wt/slot/${slot}/press`) return null;
  return { slot: Number(slot), managerUrl };
}

/**
 * Moves the claude-wt slot keys of a profile from imageButton to the claude-wt
 * plugin. They are built anew: the old `states` point to files of httpbutton
 * and to the picture it drew last. Everything else stays as it was.
 *
 * @template {{ keys?: any[] }} T
 * @param {T} profile
 * @returns {{ profile: T, migrated: { position: number, slot: number }[] }}
 */
export function migrateSlotKeys(profile) {
  const migrated = [];
  const keys = (profile.keys ?? []).map((key, keyPosition) => {
    const settings = key?.action?.uuid === IMAGE_BUTTON_ACTION.UUID ? slotKeySettings(key.settings) : null;
    if (!settings) return key;
    migrated.push({ position: keyPosition, slot: settings.slot });
    return buildSlotKey(keyPosition, settings);
  });
  return { profile: { ...profile, keys }, migrated };
}

/**
 * "Claude answer" key of the claude-wt plugin.
 *
 * @param {number} keyPosition 0..17, see {@link position}
 * @param {{ key: number, managerUrl?: string }} settings
 */
export function buildAnswerKey(keyPosition, settings) {
  return buildActionInstance({
    position: keyPosition,
    pluginDir: CLAUDE_WT_DIR,
    pluginManifest: buildClaudeWtManifest(),
    actionUuid: ANSWER_ACTION.UUID,
    settings: normalizeAnswerSettings(settings)
  });
}

/** The top row. */
export const DEFAULT_ANSWER_POSITIONS = [0, 1, 2, 3, 4];

/**
 * Puts answer keys 1-5 on five empty positions, in this order. A key that is
 * already there stays as it is, with its own settings; anything else on a
 * position is an error. Everything is checked before anything is built, so a
 * board with keys 1-4 from before gets only key 5.
 *
 * @template {{ keys: any[] }} T
 * @param {T} profile
 * @param {number[]} [positions]
 * @returns {{ profile: T, added: { position: number, key: number }[] }}
 */
export function addAnswerKeys(profile, positions = DEFAULT_ANSWER_POSITIONS) {
  const valid = positions.every((p) => Number.isInteger(p) && p >= 0 && p < KEY_COUNT);
  if (!valid || positions.length !== ANSWER_KEYS.length || new Set(positions).size !== positions.length) {
    throw new Error(
      `answer keys ${ANSWER_KEYS[0]}-${ANSWER_KEYS.at(-1)} need ${ANSWER_KEYS.length} different positions 0..${KEY_COUNT - 1}, ` +
        `one per key in this order, got ${positions.length}: ${positions.join(', ')}`
    );
  }

  // E.g. profiles/<device>.json, which only names the selected profile.
  if (!Array.isArray(profile?.keys)) throw new Error('not an OpenDeck profile: it has no list of keys');

  const keys = [...profile.keys];
  const added = [];
  positions.forEach((keyPosition, i) => {
    const key = ANSWER_KEYS[i];
    const current = keys[keyPosition];
    if (!current) added.push({ position: keyPosition, key });
    else if (current.action?.uuid !== ANSWER_ACTION.UUID || normalizeAnswerSettings(current.settings).key !== key) {
      throw new Error(`position ${keyPosition} is occupied, no answer keys added`);
    }
  });
  if (added.length === 0) return { profile, added };

  while (keys.length < KEY_COUNT) keys.push(null);
  for (const { position: keyPosition, key } of added) keys[keyPosition] = buildAnswerKey(keyPosition, { key });
  return { profile: { ...profile, keys }, added };
}

/**
 * "Claude more" key of the claude-wt plugin.
 *
 * @param {number} keyPosition 0..17, see {@link position}
 * @param {{ managerUrl?: string }} [settings]
 */
export function buildMoreKey(keyPosition, settings = {}) {
  return buildActionInstance({
    position: keyPosition,
    pluginDir: CLAUDE_WT_DIR,
    pluginManifest: buildClaudeWtManifest(),
    actionUuid: MORE_ACTION.UUID,
    settings: normalizeMoreSettings(settings)
  });
}

/** What a key is, for messages: its action and settings. */
const describeKey = (key) => `${key.action?.uuid ?? 'unknown action'} ${JSON.stringify(key.settings ?? {})}`;

/**
 * Puts the "more" key on one position. A "more" key that is there already
 * stays as it is. Another key is replaced only with `replace`, and is returned
 * so the caller can say what went away.
 *
 * @template {{ keys: any[] }} T
 * @param {T} profile
 * @param {number} keyPosition
 * @param {{ replace?: boolean }} [options]
 * @returns {{ profile: T, added: boolean, replaced: string | null }}
 */
export function putMoreKey(profile, keyPosition, { replace = false } = {}) {
  if (!Number.isInteger(keyPosition) || keyPosition < 0 || keyPosition >= KEY_COUNT) {
    throw new Error(`the "more" key needs a position 0..${KEY_COUNT - 1}, got: ${keyPosition}`);
  }
  if (!Array.isArray(profile?.keys)) throw new Error('not an OpenDeck profile: it has no list of keys');

  const current = profile.keys[keyPosition];
  if (current?.action?.uuid === MORE_ACTION.UUID) return { profile, added: false, replaced: null };
  if (current && !replace) {
    throw new Error(`position ${keyPosition} is occupied by ${describeKey(current)}, pass --replace to put the "more" key there`);
  }

  const keys = [...profile.keys];
  while (keys.length < KEY_COUNT) keys.push(null);
  keys[keyPosition] = buildMoreKey(keyPosition);
  return { profile: { ...profile, keys }, added: true, replaced: current ? describeKey(current) : null };
}

/**
 * Settings of a claude-wt session slot served by windows11-manager.
 *
 * @param {number} slot 1-based slot number
 * @param {{ host?: string, port?: number, updateInterval?: number }} [options]
 */
export function slotSettings(slot, { host = '127.0.0.1', port = 9722, updateInterval = DEFAULT_UPDATE_INTERVAL } = {}) {
  const base = `http://${host}:${port}/claude-wt/slot/${slot}`;
  return { imageUrl: `${base}.svg`, actionUrl: `${base}/press`, updateInterval };
}

/**
 * Profile file contents: puts `keys` (position -> settings) into `base`,
 * keeping every other key of an existing profile as it was.
 *
 * @param {Record<number, Record<string, unknown>>} keys
 * @param {{ keys?: unknown[], sliders?: unknown[], infobars?: unknown[] }} [base]
 */
export function buildProfile(keys, base = {}) {
  const slots = Array.from({ length: KEY_COUNT }, (_, i) => base.keys?.[i] ?? null);
  for (const [pos, settings] of Object.entries(keys)) {
    slots[Number(pos)] = buildKey(Number(pos), settings);
  }
  return { infobars: base.infobars ?? [], keys: slots, sliders: base.sliders ?? [] };
}
