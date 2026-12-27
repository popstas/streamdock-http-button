export const DEFAULT_MANAGER_URL = 'http://127.0.0.1:9722';
/** The answer keys of the top row, the ones `--add-answers` puts on a profile. */
export const TOP_ANSWER_KEYS = [1, 2, 3, 4, 5];
/** Numbers of the answer keys: the top row and two keys of the bottom row, 6 and 7. */
export const ANSWER_KEYS = [...TOP_ANSWER_KEYS, 6, 7];
/**
 * The keys every manager sends. An older one sends only these, or five: a key
 * it does not send stays blank.
 */
export const REQUIRED_ANSWER_KEYS = [1, 2, 3, 4];

const asObject = (raw) => (raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {});

const normalizeManagerUrl = (raw) => (typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '') || DEFAULT_MANAGER_URL;

/**
 * Settings of a "Claude session slot" key. Also turns the inspector's form
 * (all strings) into what is stored.
 *
 * @param {unknown} raw
 * @returns {{ slot: number, managerUrl: string }}
 */
export function normalizeSlotSettings(raw) {
  const source = asObject(raw);
  const slot = Number(source.slot);
  return {
    slot: Number.isInteger(slot) && slot > 0 ? slot : 1,
    managerUrl: normalizeManagerUrl(source.managerUrl)
  };
}

/**
 * The same for a "Claude answer" key.
 *
 * @param {unknown} raw
 * @returns {{ key: number, managerUrl: string }}
 */
export function normalizeAnswerSettings(raw) {
  const source = asObject(raw);
  const key = Number(source.key);
  return {
    key: ANSWER_KEYS.includes(key) ? key : 1,
    managerUrl: normalizeManagerUrl(source.managerUrl)
  };
}

/**
 * The same for the "Claude more" key: it only needs its manager.
 *
 * @param {unknown} raw
 * @returns {{ managerUrl: string }}
 */
export function normalizeMoreSettings(raw) {
  return { managerUrl: normalizeManagerUrl(asObject(raw).managerUrl) };
}
