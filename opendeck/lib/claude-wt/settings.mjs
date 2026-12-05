export const DEFAULT_MANAGER_URL = 'http://127.0.0.1:9722';
/** Numbers of the answer keys: the whole top row. */
export const ANSWER_KEYS = [1, 2, 3, 4, 5];
/**
 * The keys every manager sends. One older than the fifth key sends only these,
 * and key 5 then stays blank.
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
