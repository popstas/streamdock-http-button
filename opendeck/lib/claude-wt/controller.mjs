import { toImageDataUrl } from '../image.mjs';
import { createLongPress } from './hold.mjs';
import { keyPicture, slotSvg } from './picture.mjs';
import { normalizeSettings } from './settings.mjs';

export const POLL_INTERVAL_MS = 2000;
// Shorter than the poll interval: a poll is over before the next one starts.
export const POLL_TIMEOUT_MS = 1500;
// A bit under 10 s: polls come every 2 s, so an exact 10 s would often be
// missed by a few milliseconds and the mark would come at 12 s.
export const STALE_AFTER_MS = 9000;
// A press raises a window, which takes longer than reading a snapshot.
export const PRESS_TIMEOUT_MS = 10000;

const encoder = new TextEncoder();
const errorText = (error) => (error instanceof Error ? error.message : String(error));

/** Reads and drops the body so the connection can be reused. */
const drain = async (response) => {
  try {
    await response.arrayBuffer();
  } catch {
    // nothing to do: the status is what matters
  }
};

/** @returns {import('./picture.mjs').Snapshot} */
const parseSnapshot = (body) => {
  if (typeof body?.version !== 'string' || !body.version || !Number.isInteger(body.count) || !Array.isArray(body.slots)) {
    throw new Error('unexpected answer of /claude-wt/slots');
  }
  return {
    version: body.version,
    count: body.count,
    slots: new Map(body.slots.filter((item) => typeof item?.svg === 'string').map((item) => [item.slot, item.svg]))
  };
};

/**
 * One controller serves every "Claude session slot" key. The keys of one
 * manager share one poll, and after anything that can change a picture
 * `draw` compares what each key should show with what it shows.
 *
 * Everything with side effects is injected, so the whole behaviour is testable
 * without a board, a socket or real time.
 *
 * @param {{
 *   actionUuid: string,
 *   send: (message: object) => void,
 *   fetch?: typeof fetch,
 *   setInterval?: typeof setInterval,
 *   clearInterval?: typeof clearInterval,
 *   setTimeout?: typeof setTimeout,
 *   clearTimeout?: typeof clearTimeout,
 *   now?: () => number,
 *   log?: (line: string) => void,
 *   openMore?: (press: { managerUrl: string, context: string, slot: number, version: string }) => Promise<number | null>,
 * }} deps `openMore` (the answers controller's) turns on the long press; without it keyDown means nothing
 */
export function createSlotController({
  actionUuid,
  send,
  fetch: fetchFn = globalThis.fetch,
  setInterval: setIntervalFn = globalThis.setInterval,
  clearInterval: clearIntervalFn = globalThis.clearInterval,
  setTimeout: setTimeoutFn = globalThis.setTimeout,
  clearTimeout: clearTimeoutFn = globalThis.clearTimeout,
  now = Date.now,
  log = () => {},
  openMore
}) {
  /**
   * Visible keys. `hold` belongs to the long press (hold.mjs): held long
   * enough, a slot key opens the "more" menu for its session and the release
   * raises nothing.
   *
   * @type {Map<string, { settings: ReturnType<typeof normalizeSettings>, lastPicture: string | null, hold?: { timer: any } | { fired: true } | null }>}
   */
  const keys = new Map();

  /**
   * Managers by address. One outlives its keys: a key that comes back (profile
   * switch) is drawn from memory, because the manager will only answer 304.
   *
   * @type {Map<string, { url: string, timer: any, snapshot: import('./picture.mjs').Snapshot | null, etag: string | null, lastAnswerAt: number, stale: boolean, lastError: string | null, seq: number }>}
   */
  const managers = new Map();

  const managerOf = (key) => {
    const url = key.settings.managerUrl;
    let manager = managers.get(url);
    if (!manager) {
      manager = { url, timer: null, snapshot: null, etag: null, lastAnswerAt: 0, stale: false, lastError: null, seq: 0 };
      managers.set(url, manager);
    }
    return manager;
  };

  /**
   * No change, no setImage: OpenDeck rewrites the profile and re-sends the
   * picture to the board on every call.
   *
   * @returns {number[]} slots that were redrawn
   */
  const draw = (manager) => {
    const redrawn = [];
    for (const [context, key] of keys) {
      if (key.settings.managerUrl !== manager.url) continue;
      const picture = keyPicture(manager, key.settings);
      if (picture === null || picture === key.lastPicture) continue;
      key.lastPicture = picture;
      const image = toImageDataUrl(encoder.encode(picture), 'image/svg+xml');
      send({ event: 'setImage', context, payload: { image, target: 0 } });
      redrawn.push(key.settings.slot);
    }
    return redrawn;
  };

  /** Returns the new snapshot and its ETag, or null for "not modified". */
  const fetchSnapshot = async (manager, unconditional) => {
    const conditional = !unconditional && manager.snapshot && manager.etag;
    const response = await fetchFn(`${manager.url}/claude-wt/slots`, {
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
      cache: 'no-store',
      headers: conditional ? { 'If-None-Match': manager.etag } : {}
    });
    if (response.status === 304 && conditional) return null;
    if (!response.ok) {
      await drain(response);
      throw new Error(`/claude-wt/slots answered ${response.status}`);
    }
    return { snapshot: parseSnapshot(await response.json()), etag: response.headers.get('etag') };
  };

  /**
   * An outcome is dropped when a newer poll was started meanwhile or polling
   * stopped: after a 409 the keys must never fall back to an older answer.
   */
  const poll = async (manager, { unconditional = false } = {}) => {
    const seq = ++manager.seq;
    try {
      const fresh = await fetchSnapshot(manager, unconditional);
      if (manager.seq !== seq) return;

      const changed = fresh && fresh.snapshot.version !== manager.snapshot?.version;
      if (fresh) Object.assign(manager, fresh);
      if (manager.stale) log(`${manager.url}: answers again, stale mark off`);
      manager.lastAnswerAt = now();
      manager.lastError = null;
      manager.stale = false;

      const redrawn = draw(manager);
      if (changed) log(`${manager.url}: version ${manager.snapshot.version}, setImage for slots: ${redrawn.join(', ') || 'none'}`);
    } catch (error) {
      if (manager.seq !== seq) return;
      const message = errorText(error);
      // One line per distinct failure: a dead manager must not fill the log.
      if (message !== manager.lastError) log(`${manager.url}: poll failed: ${message}`);
      manager.lastError = message;
      // Checked only after a failure, never by the clock alone: after the
      // laptop slept the last answer is hours old and the manager is fine.
      if (!manager.stale && now() - manager.lastAnswerAt >= STALE_AFTER_MS) {
        manager.stale = true;
        log(`${manager.url}: no answer, stale mark on`);
        draw(manager);
      }
    }
  };

  /**
   * Starts polling the managers that have visible keys and stops the rest.
   *
   * @returns {Promise<unknown>} settles with the first polls of the started ones
   */
  const updatePolling = () => {
    const used = new Set([...keys.values()].map(managerOf));
    const started = [];
    for (const manager of managers.values()) {
      if (used.has(manager) && manager.timer === null) {
        // The silence while nobody asked does not count.
        manager.lastAnswerAt = now();
        manager.timer = setIntervalFn(() => poll(manager), POLL_INTERVAL_MS);
        started.push(poll(manager));
      } else if (!used.has(manager) && manager.timer !== null) {
        clearIntervalFn(manager.timer);
        manager.timer = null;
        manager.seq++;
      }
    }
    return Promise.all(started);
  };

  const show = (context, key) => {
    keys.set(context, key);
    draw(managerOf(key));
    return updatePolling();
  };

  const longPress = createLongPress({ setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn });
  const releaseHold = longPress.release;

  /**
   * keyDown: the slot and the version it shows now are what a long press
   * means. Nothing is armed for a blank key or before the first snapshot.
   */
  const holdDown = (context) => {
    const key = keys.get(context);
    if (!key || !openMore) return;
    releaseHold(key);
    const manager = managerOf(key);
    const { slot, managerUrl } = key.settings;
    if (slotSvg(manager.snapshot, slot) === null) return;
    const { version } = manager.snapshot;
    longPress.arm(key, () => openSlotMore(context, key, { slot, managerUrl, version }));
  };

  /** @returns {Promise<void> | undefined} for tests */
  const openSlotMore = (context, key, { slot, managerUrl, version }) => {
    // Gone meanwhile.
    if (keys.get(context) !== key) return;
    const manager = managerOf(key);
    // Settings changed or the slots changed under the finger: the key may show
    // another session now, so nothing is sent.
    if (key.settings.slot !== slot || key.settings.managerUrl !== managerUrl || manager.snapshot?.version !== version) {
      log(`${manager.url}: long press of slot ${slot} dropped: the slots changed while it was held down`);
      return;
    }
    log(`${manager.url}: long press of slot ${slot}, opening the more menu`);
    return (async () => {
      const status = await openMore({ managerUrl, context, slot, version });
      if (status === 409) {
        log(`${manager.url}: long press of slot ${slot} answered 409, re-reading the slots`);
        if (manager.timer !== null) await poll(manager, { unconditional: true });
      } else if (status === 200 && manager.timer !== null) {
        // The middle row shows the children of the session now. Also when the
        // menu was open already for another slot: then the menu state does not
        // change and onMenuChange of the answers says nothing.
        await poll(manager);
      }
    })();
  };

  const press = async (context) => {
    const key = keys.get(context);
    if (!key) return;
    // The long press has done its work, the release raises nothing.
    if (releaseHold(key)?.fired) return;
    const { slot } = key.settings;
    const manager = managerOf(key);
    // Without a version the manager would raise whatever is in the slot now,
    // not what the key shows, so such a press is not sent at all.
    if (slotSvg(manager.snapshot, slot) === null) return;

    const version = encodeURIComponent(manager.snapshot.version);
    try {
      const response = await fetchFn(`${manager.url}/claude-wt/slot/${slot}/press?v=${version}`, {
        method: 'POST',
        signal: AbortSignal.timeout(PRESS_TIMEOUT_MS)
      });
      await drain(response);
      if (response.status === 409) {
        // The manager no longer knows the drawn version and raised nothing.
        log(`${manager.url}: press of slot ${slot} answered 409, re-reading the slots`);
        if (manager.timer !== null) await poll(manager, { unconditional: true });
      } else if (!response.ok && response.status !== 429) {
        // 429 is the manager dropping a repeated press: nothing to flag.
        throw new Error(`answered ${response.status}`);
      }
    } catch (error) {
      log(`${manager.url}: press of slot ${slot} failed: ${errorText(error)}`);
      send({ event: 'showAlert', context });
    }
  };

  /**
   * @param {{ event?: string, action?: string, context?: string, payload?: { settings?: unknown } }} message
   * @returns {Promise<unknown> | void} resolves when the handler's own work is done (for tests)
   */
  const handle = (message) => {
    if (!message || message.action !== actionUuid || !message.context) return;
    const { event, context } = message;

    switch (event) {
      case 'willAppear':
        return show(context, { settings: normalizeSettings(message.payload?.settings), lastPicture: null });
      case 'didReceiveSettings': {
        const key = keys.get(context);
        if (!key) return;
        // A key held down while its settings change means nothing any more.
        releaseHold(key);
        return show(context, { ...key, hold: null, settings: normalizeSettings(message.payload?.settings) });
      }
      case 'willDisappear':
        releaseHold(keys.get(context));
        keys.delete(context);
        updatePolling();
        return;
      case 'keyDown':
        return holdDown(context);
      case 'keyUp':
        return press(context);
      default:
    }
  };

  /**
   * Polls out of turn, for the menu of the answer keys opening or closing:
   * the middle row changes with it. An ordinary poll: the ETag cuts off what
   * did not change, and `seq` drops the poll it overtakes. Nothing without
   * visible keys of that manager.
   *
   * @returns {Promise<void> | undefined} for tests
   */
  const refresh = (managerUrl) => {
    const manager = managers.get(managerUrl);
    if (manager && manager.timer !== null) return poll(manager);
  };

  const stopAll = () => {
    for (const key of keys.values()) releaseHold(key);
    keys.clear();
    updatePolling();
  };

  return { handle, refresh, size: () => keys.size, stopAll };
}
