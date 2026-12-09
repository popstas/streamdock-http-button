import { createLongPress } from './hold.mjs';
import { keyPicture, slotSvg } from './picture.mjs';
import {
  LONG_POLL_WAIT_MS,
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
  PRESS_TIMEOUT_MS,
  QUICK_ANSWER_MS,
  drain,
  drawSvg,
  errorText,
  markAnswered,
  markFailed
} from './poll.mjs';
import { normalizeSlotSettings } from './settings.mjs';

/** The sign of a manager that can hold the request: any answer about the slots carries it. */
const WAIT_HEADER = 'x-slots-wait';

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
   * @type {Map<string, { settings: ReturnType<typeof normalizeSlotSettings>, lastPicture: string | null, hold?: { timer: any } | { fired: true } | null }>}
   */
  const keys = new Map();

  /**
   * Managers by address. One outlives its keys: a key that comes back (profile
   * switch) is drawn from memory, because the manager will only answer 304.
   * `timer` is the poll every 2 s (an older manager), `loop` the token of the
   * running long poll (a newer one, `X-Slots-Wait`); at most one of them is
   * set. `abort` stops the request the loop holds, `pause` is its wait after a
   * failure. The same machine as the answer keys (answers.mjs).
   *
   * @type {Map<string, { url: string, timer: any, loop: object | null, abort: AbortController | null, pause: { timer: any, resolve: () => void } | null, snapshot: import('./picture.mjs').Snapshot | null, etag: string | null, lastAnswerAt: number, stale: boolean, lastError: string | null, seq: number }>}
   */
  const managers = new Map();

  const managerOf = (key) => {
    const url = key.settings.managerUrl;
    let manager = managers.get(url);
    if (!manager) {
      manager = {
        url,
        timer: null,
        loop: null,
        abort: null,
        pause: null,
        snapshot: null,
        etag: null,
        lastAnswerAt: 0,
        stale: false,
        lastError: null,
        seq: 0
      };
      managers.set(url, manager);
    }
    return manager;
  };

  /** @returns {number[]} slots that were redrawn */
  const draw = (manager) => {
    const redrawn = [];
    for (const [context, key] of keys) {
      if (key.settings.managerUrl !== manager.url) continue;
      if (drawSvg(send, context, key, keyPicture(manager, key.settings))) redrawn.push(key.settings.slot);
    }
    return redrawn;
  };

  /**
   * A timeout that `abort` of the manager can cut short. Without
   * AbortSignal.any: one controller, the timeout passes its reason on.
   */
  const abortable = (manager, ms) => {
    // One request per manager: a newer one (a refresh next to the 2 s poll)
    // cuts the older short, whose outcome `seq` drops anyway.
    manager.abort?.abort();
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(ms);
    timeout.addEventListener('abort', () => controller.abort(timeout.reason), { once: true });
    manager.abort = controller;
    return controller.signal;
  };

  /**
   * Returns the new snapshot and its ETag (`fresh`, null for "not modified")
   * and whether the manager can hold the request (`long`). With `wait` the
   * request may be held that long, and the loop can abort it.
   */
  const fetchSnapshot = async (manager, { unconditional = false, wait = 0 } = {}) => {
    const conditional = !unconditional && manager.snapshot && manager.etag;
    const response = await fetchFn(`${manager.url}/claude-wt/slots${wait ? `?wait=${wait}` : ''}`, {
      // Every request can be cut short, the retry without `wait` too: a refresh or
      // a key that comes back must never leave one hanging next to a new one.
      signal: abortable(manager, wait + POLL_TIMEOUT_MS),
      cache: 'no-store',
      headers: conditional ? { 'If-None-Match': manager.etag } : {}
    });
    const long = response.headers.get(WAIT_HEADER) !== null;
    if (response.status === 304 && conditional) return { fresh: null, long, conditional };
    if (!response.ok) {
      await drain(response);
      throw new Error(`/claude-wt/slots answered ${response.status}`);
    }
    return { fresh: { snapshot: parseSnapshot(await response.json()), etag: response.headers.get('etag') }, long, conditional };
  };

  /**
   * An outcome is dropped when a newer poll was started meanwhile or polling
   * stopped: after a 409 the keys must never fall back to an older answer.
   *
   * @returns {Promise<'long' | 'short' | 'unchanged' | 'error' | 'dropped'>} `long`/`short` — an answer from a
   *   manager with or without the sign; `unchanged` — a 304 from one with the sign
   */
  const poll = async (manager, options) => {
    const seq = ++manager.seq;
    try {
      const { fresh, long, conditional } = await fetchSnapshot(manager, options);
      if (manager.seq !== seq) return 'dropped';

      const changed = fresh && fresh.snapshot.version !== manager.snapshot?.version;
      if (fresh) Object.assign(manager, fresh);
      markAnswered(manager, { now, log }, 'answers again, stale mark off');

      const redrawn = draw(manager);
      if (changed) log(`${manager.url}: version ${manager.snapshot.version}, setImage for slots: ${redrawn.join(', ') || 'none'}`);
      // Without an ETag the next request cannot be held, and the loop would spin.
      if (!long || !manager.etag) return 'short';
      // The same version to If-None-Match (lost on the way) counts as a 304: a quick one pauses.
      // Not after a 409: it drops the ETag, and the same version then is the expected answer.
      return changed || !conditional ? 'long' : 'unchanged';
    } catch (error) {
      if (manager.seq !== seq) return 'dropped';
      markFailed(manager, error, { now, log, draw }, { failed: 'poll failed', stale: 'no answer, stale mark on' });
      return 'error';
    }
  };

  /** Waits `ms`, unless the loop is restarted or stopped meanwhile. */
  const pauseLoop = (manager, ms) =>
    new Promise((resolve) => {
      manager.pause = {
        resolve,
        timer: setTimeoutFn(() => {
          manager.pause = null;
          resolve();
        }, ms)
      };
    });

  /** Cuts the held request and the pause short; the poll it was in is dropped. */
  const interruptLoop = (manager) => {
    manager.seq++;
    manager.abort?.abort();
    manager.abort = null;
    if (manager.pause) {
      clearTimeoutFn(manager.pause.timer);
      manager.pause.resolve();
      manager.pause = null;
    }
  };

  /**
   * The long poll of a newer manager: one request at a time, the next one as
   * soon as the answer is drawn. After a failure, a pause of 2 s as before, and
   * the next request does not wait, so the keys come back at once. An answer
   * without the sign (the manager was rolled back) goes back to the poll every
   * 2 s. Ends when `loop` is no longer its token: keys gone, or another loop.
   */
  const runLoop = async (manager, token) => {
    let wait = LONG_POLL_WAIT_MS;
    while (manager.loop === token) {
      const startedAt = now();
      const seq = manager.seq + 1;
      const outcome = await poll(manager, { wait });
      if (manager.loop !== token) return;
      manager.abort = null;
      if (outcome === 'short') {
        manager.loop = null;
        startTimer(manager);
        // A refresh that came meanwhile is not left to the next tick.
        if (manager.seq !== seq) pollEvery(manager);
        return;
      }
      const quick = outcome === 'unchanged' && wait && now() - startedAt < QUICK_ANSWER_MS;
      // A dropped request keeps its `wait`: a retry after a failure cut short is still not held.
      if (outcome !== 'dropped') wait = outcome === 'error' ? 0 : LONG_POLL_WAIT_MS;
      // A refresh came after the answer but before this step: ask at once, no pause.
      if (manager.seq !== seq) continue;
      if (outcome === 'error' || quick) await pauseLoop(manager, POLL_INTERVAL_MS);
    }
  };

  /** The poll every 2 s: an older manager, or a newer one before its first answer. */
  const startTimer = (manager) => {
    manager.timer = setIntervalFn(() => pollEvery(manager), POLL_INTERVAL_MS);
  };

  const startLoop = (manager) => {
    const token = {};
    manager.loop = token;
    runLoop(manager, token);
  };

  /**
   * One poll of the 2 s timer, and the first poll of every manager: it never
   * waits. An answer with the sign moves the manager to the long poll.
   */
  const pollEvery = async (manager, options) => {
    const outcome = await poll(manager, options);
    if ((outcome === 'long' || outcome === 'unchanged') && manager.timer !== null) {
      clearIntervalFn(manager.timer);
      manager.timer = null;
      startLoop(manager);
    }
  };

  const isPolled = (manager) => manager.timer !== null || manager.loop !== null;

  const stopPolling = (manager) => {
    if (manager.timer !== null) clearIntervalFn(manager.timer);
    manager.timer = null;
    manager.loop = null;
    interruptLoop(manager);
  };

  /**
   * Re-reads the slots out of turn, only while the manager is polled. The long
   * poll asks again itself: the held request is aborted, not left hanging next
   * to a new one; `unconditional` drops the ETag, so the next request is not
   * held and brings the snapshot whatever its version.
   *
   * @returns {Promise<void> | undefined} the poll of the 2 s timer, for tests
   */
  const pollIfPolled = (manager, options = {}) => {
    if (!manager || !isPolled(manager)) return undefined;
    // Dropped in both modes: a 2 s tick that overtakes the re-read is unconditional too.
    if (options.unconditional) manager.etag = null;
    if (manager.loop === null) return pollEvery(manager);
    interruptLoop(manager);
    return undefined;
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
      if (used.has(manager) && !isPolled(manager)) {
        // The silence while nobody asked does not count.
        manager.lastAnswerAt = now();
        startTimer(manager);
        started.push(pollEvery(manager));
      } else if (!used.has(manager) && isPolled(manager)) {
        stopPolling(manager);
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

  /**
   * keyDown: the slot and the version it shows now are what a long press
   * means. Nothing is armed for a blank key or before the first snapshot.
   */
  const holdDown = (context) => {
    const key = keys.get(context);
    if (!key || !openMore) return;
    longPress.release(key);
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
        await pollIfPolled(manager, { unconditional: true });
      } else if (status === 200) {
        // The middle row shows the children of the session now. Also when the
        // menu was open already for another slot: then the menu state does not
        // change and onMenuChange of the answers says nothing.
        await pollIfPolled(manager);
      }
    })();
  };

  const press = async (context) => {
    const key = keys.get(context);
    if (!key) return;
    // The long press has done its work, the release raises nothing.
    if (longPress.release(key)?.fired) return;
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
        await pollIfPolled(manager, { unconditional: true });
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
        return show(context, { settings: normalizeSlotSettings(message.payload?.settings), lastPicture: null });
      case 'didReceiveSettings': {
        const key = keys.get(context);
        if (!key) return;
        // A key held down while its settings change means nothing any more.
        longPress.release(key);
        return show(context, { ...key, hold: null, settings: normalizeSlotSettings(message.payload?.settings) });
      }
      case 'willDisappear':
        longPress.release(keys.get(context));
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
  const refresh = (managerUrl) => pollIfPolled(managers.get(managerUrl));

  const stopAll = () => {
    for (const key of keys.values()) longPress.release(key);
    keys.clear();
    updatePolling();
  };

  return { handle, refresh, size: () => keys.size, stopAll };
}
