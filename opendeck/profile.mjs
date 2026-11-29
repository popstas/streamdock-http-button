// Builds the key entries of an OpenDeck profile file.
//
// OpenDeck keeps profiles in %APPDATA%\opendeck\profiles\<device>\<profile>.json
// as `DiskProfile` (src-tauri/src/store/simplified_profile.rs). Every key
// carries a full copy of its action, with paths relative to the OpenDeck
// config dir and slash-separated. Hand-writing that is error-prone, so this
// module produces it and the tests pin the shape.
import { PLUGIN_DIR } from './lib/ids.mjs';
import { DEFAULT_UPDATE_INTERVAL, normalizeSettings } from './lib/settings.mjs';
import { DEFAULT_IMAGE, ICON, IMAGE_BUTTON_ACTION, PI_PATH } from './manifest.mjs';

/** The Mirabox HSV293S registers with OpenDeck as 3 rows x 6 columns. */
export const COLUMNS = 6;
export const ROWS = 3;
export const KEY_COUNT = COLUMNS * ROWS;

/** Position of a key: index = row * 6 + column. */
export const position = (row, column) => row * COLUMNS + column;

const pluginPath = (file) => `plugins/${PLUGIN_DIR}/${file}`;

/** Disk form of the action's single state, defaults taken from OpenDeck's ActionState. */
function diskState() {
  const manifestState = IMAGE_BUTTON_ACTION.States[0];
  return {
    image: pluginPath(`${DEFAULT_IMAGE}.png`),
    image_override: null,
    image_scale: 100,
    background_colour: '#000000',
    name: '',
    text: '',
    text_override: null,
    show: manifestState.ShowTitle,
    colour: '#FFFFFF',
    stroke_colour: '#000000',
    alignment: manifestState.TitleAlignment,
    family: 'Liberation Sans',
    style: 'Regular',
    size: manifestState.FontSize,
    stroke_size: 3,
    underline: false
  };
}

/**
 * One key entry (`DiskActionInstance`).
 *
 * @param {number} keyPosition 0..17, see {@link position}
 * @param {Record<string, unknown>} settings action settings (normalised here)
 */
export function buildKey(keyPosition, settings) {
  if (!Number.isInteger(keyPosition) || keyPosition < 0 || keyPosition >= KEY_COUNT) {
    throw new Error(`key position out of range: ${keyPosition}`);
  }
  return {
    action: {
      name: IMAGE_BUTTON_ACTION.Name,
      uuid: IMAGE_BUTTON_ACTION.UUID,
      plugin: PLUGIN_DIR,
      tooltip: IMAGE_BUTTON_ACTION.Tooltip,
      icon: pluginPath(`${ICON}.png`),
      disable_automatic_states: false,
      visible_in_action_list: true,
      supported_in_multi_actions: IMAGE_BUTTON_ACTION.SupportedInMultiActions,
      property_inspector: pluginPath(PI_PATH),
      controllers: IMAGE_BUTTON_ACTION.Controllers,
      encoder: null,
      states: [diskState()]
    },
    context: `Keypad.${keyPosition}.0`,
    states: [diskState()],
    current_state: 0,
    settings: normalizeSettings(settings),
    children: null
  };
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
