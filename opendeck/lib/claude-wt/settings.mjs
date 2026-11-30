export const DEFAULT_MANAGER_URL = 'http://127.0.0.1:9722';

/**
 * Settings of a "Claude session slot" key. Also turns the inspector's form
 * (all strings) into what is stored.
 *
 * @param {unknown} raw
 * @returns {{ slot: number, managerUrl: string }}
 */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const slot = Number(source.slot);
  const url = typeof source.managerUrl === 'string' ? source.managerUrl.trim().replace(/\/+$/, '') : '';
  return {
    slot: Number.isInteger(slot) && slot > 0 ? slot : 1,
    managerUrl: url || DEFAULT_MANAGER_URL
  };
}
