export const DEFAULT_UPDATE_INTERVAL = 60000;
export const MIN_UPDATE_INTERVAL = 1000;

const str = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Action settings as stored in an OpenDeck profile (`settings` of the key
 * instance). The keys are the same as the Mirabox build uses, so a settings
 * object can move between the two.
 *
 * @param {unknown} raw
 */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const interval = Number(source.updateInterval);
  return {
    imageUrl: str(source.imageUrl),
    actionUrl: str(source.actionUrl),
    title: typeof source.title === 'string' ? source.title : '',
    updateInterval:
      Number.isFinite(interval) && interval > 0 ? Math.max(MIN_UPDATE_INTERVAL, Math.round(interval)) : DEFAULT_UPDATE_INTERVAL
  };
}

/** @param {string} url */
export function isHttpUrl(url) {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
