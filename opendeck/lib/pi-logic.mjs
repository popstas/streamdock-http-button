import { DEFAULT_UPDATE_INTERVAL, MIN_UPDATE_INTERVAL } from './settings.mjs';

/**
 * The 5th argument of connectElgatoStreamDeckSocket is a JSON string:
 * { action, context, device, payload: { settings, coordinates, ... } }.
 *
 * @param {string | object | undefined} actionInfo
 */
export function parseActionInfo(actionInfo) {
  let info = actionInfo;
  if (typeof info === 'string') {
    try {
      info = JSON.parse(info);
    } catch {
      info = {};
    }
  }
  const settings = info?.payload?.settings;
  return {
    action: info?.action ?? '',
    settings: settings && typeof settings === 'object' ? settings : {}
  };
}

/**
 * Turns the form into the settings object that goes to `setSettings`.
 * Keys the form does not own (e.g. `imageName` left over from the Mirabox
 * build) survive untouched.
 *
 * @param {Record<string, unknown>} previous settings the key had
 * @param {{ imageUrl: string, actionUrl: string, title: string, updateInterval: string }} form
 */
export function settingsFromForm(previous, form) {
  const interval = Number(form.updateInterval);
  return {
    ...previous,
    imageUrl: form.imageUrl.trim(),
    actionUrl: form.actionUrl.trim(),
    title: form.title,
    updateInterval:
      Number.isFinite(interval) && interval > 0 ? Math.max(MIN_UPDATE_INTERVAL, Math.round(interval)) : DEFAULT_UPDATE_INTERVAL
  };
}

/** @param {Record<string, unknown>} settings */
export function formFromSettings(settings) {
  return {
    imageUrl: typeof settings.imageUrl === 'string' ? settings.imageUrl : '',
    actionUrl: typeof settings.actionUrl === 'string' ? settings.actionUrl : '',
    title: typeof settings.title === 'string' ? settings.title : '',
    updateInterval: String(Number(settings.updateInterval) > 0 ? settings.updateInterval : DEFAULT_UPDATE_INTERVAL)
  };
}
