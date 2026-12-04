import { toImageDataUrl } from '../image.mjs';
import { POLL_INTERVAL_MS, POLL_TIMEOUT_MS, PRESS_TIMEOUT_MS, STALE_AFTER_MS } from './controller.mjs';
import { createLongPress } from './hold.mjs';
import { BLANK_SVG, moreSvg } from './picture.mjs';
import { ANSWER_KEYS, REQUIRED_ANSWER_KEYS, normalizeAnswerSettings, normalizeMoreSettings } from './settings.mjs';

/**
 * @typedef {{ version: string, pictures: Map<number, string>, mode: string | null }} Frame what the manager shows on
 *   the answer keys; `mode` is 'menu' while they show the "more" menu
 */

/** What may become of an accepted press. */
const RESULTS = ['sent', 'refused', 'unclear', 'dropped'];

/**
 * How long a newer manager holds a request for the keys (`?wait=`): exactly
 * 8 s, under the stale mark (STALE_AFTER_MS, 9 s), so a quiet manager answers
 * 304 before the keys could go blank (Stas's decision of 04.12).
 */
export const LONG_POLL_WAIT_MS = 8000;
/** The sign of a manager that can hold the request: any answer about the keys carries it. */
const WAIT_HEADER = 'x-answers-wait';
/** A 304 to a held request sooner than this means the manager did not wait: pause, do not spin. */
const QUICK_ANSWER_MS = 1000;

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

/**
 * The answer is taken whole or not at all: a half of it could leave a letter
 * of one question next to a letter of another. Only a manager older than key 5
 * leaves it out, and then key 5 is blank, not left with its last picture.
 *
 * @returns {Frame}
 */
const parseFrame = (body) => {
  const pictures = new Map(Array.isArray(body?.keys) ? body.keys.map((item) => [item?.key, item?.svg]) : []);
  const readable = (key) => typeof pictures.get(key) === 'string' && pictures.get(key);
  const complete = ANSWER_KEYS.every((key) => readable(key) || (!REQUIRED_ANSWER_KEYS.includes(key) && !pictures.has(key)));
  if (typeof body?.version !== 'string' || !body.version || !complete) {
    throw new Error('unexpected answer about the answer keys');
  }
  for (const key of ANSWER_KEYS) if (!pictures.has(key)) pictures.set(key, BLANK_SVG);
  return { version: body.version, pictures, mode: typeof body.mode === 'string' ? body.mode : null };
};

/** The manager leaves the keys that mean nothing now without a label. */
const isBlank = (svg) => !svg.includes('<text');

/**
 * Picture of a key, or null when nothing is known yet: the key is left as it is.
 * A silent manager means blank keys, not a mark over the last picture as on
 * slots: an old question must not look like one that can be answered.
 */
const keyPicture = ({ frame, stale }, { key }) => (stale ? BLANK_SVG : (frame?.pictures.get(key) ?? null));

/** The "more" key is lit only by a live manager that says the menu is open. */
const isMenuOpen = ({ frame, stale }) => !stale && frame?.mode === 'menu';

/**
 * One controller serves every "Claude answer" key. It is built like
 * createSlotController (one poll per manager, `draw` sends what changed), but
 * the answer to a press carries the next keys, so they are drawn without
 * waiting for a poll. The manager types the answer later, and a separate
 * request in the background brings the result.
 *
 * Held long enough (hold.mjs, as a slot key), an answer key sends its press
 * with `hold=1` at once, and the release sends nothing. What a long press
 * means is the manager's business; an older one ignores the flag and takes it
 * for a short press.
 *
 * It serves the "more" keys too (`moreActionUuid`): they share the managers of
 * the answer keys, because the answer to their press is a frame of the answer
 * keys, and their picture follows its `mode`. `openMore` is the same press for
 * the long press on a slot key.
 *
 * @param {Parameters<typeof import('./controller.mjs').createSlotController>[0] & { moreActionUuid?: string }} deps
 */
export function createAnswersController({
  actionUuid,
  moreActionUuid,
  send,
  fetch: fetchFn = globalThis.fetch,
  setInterval: setIntervalFn = globalThis.setInterval,
  clearInterval: clearIntervalFn = globalThis.clearInterval,
  setTimeout: setTimeoutFn = globalThis.setTimeout,
  clearTimeout: clearTimeoutFn = globalThis.clearTimeout,
  now = Date.now,
  log = () => {},
  onMenuChange = () => {}
}) {
  /**
   * Visible keys. `pushed` is what the key meant when it went down, `hold`
   * belongs to the long press.
   *
   * @type {Map<string, { settings: ReturnType<typeof normalizeAnswerSettings>, lastPicture: string | null, pushed?: { picture: string | null, version?: string } | null, hold?: { timer: any } | { fired: true } | null }>}
   */
  const keys = new Map();

  const longPress = createLongPress({ setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn });

  /** Visible "more" keys. @type {Map<string, { settings: ReturnType<typeof normalizeMoreSettings>, lastPicture: string | null }>} */
  const moreKeys = new Map();

  /**
   * Managers by address. One outlives its keys, so a key that comes back
   * (profile switch) is drawn from memory. `refresh` is a poll owed after the
   * press that waits for its answer now.
   *
   * `timer` is the poll every 2 s (an older manager), `loop` the token of the
   * running long poll (a newer one); at most one of them is set. `abort` stops
   * the request the loop holds, `pause` is its wait after a failure.
   *
   * @type {Map<string, { url: string, timer: any, loop: object | null, abort: AbortController | null, pause: { timer: any, resolve: () => void } | null, frame: Frame | null, etag: string | null, lastAnswerAt: number, stale: boolean, lastError: string | null, seq: number, pressing: boolean, refresh: boolean }>}
   */
  const managers = new Map();

  const managerAt = (url) => {
    let manager = managers.get(url);
    if (!manager) {
      manager = {
        url,
        timer: null,
        loop: null,
        abort: null,
        pause: null,
        frame: null,
        etag: null,
        lastAnswerAt: 0,
        stale: false,
        lastError: null,
        seq: 0,
        pressing: false,
        refresh: false
      };
      managers.set(url, manager);
    }
    return manager;
  };
  const managerOf = (key) => managerAt(key.settings.managerUrl);

  /** Sends the picture if the key does not show it already. */
  const drawKey = (context, key, picture) => {
    if (picture === null || picture === key.lastPicture) return false;
    key.lastPicture = picture;
    const image = toImageDataUrl(encoder.encode(picture), 'image/svg+xml');
    send({ event: 'setImage', context, payload: { image, target: 0 } });
    return true;
  };

  /**
   * No change, no setImage, for the same reason as on slots.
   *
   * @returns {(number | 'more')[]} numbers of the redrawn keys, 'more' for a "more" key
   */
  const draw = (manager) => {
    const redrawn = [];
    for (const [context, key] of keys) {
      if (key.settings.managerUrl !== manager.url) continue;
      if (drawKey(context, key, keyPicture(manager, key.settings))) redrawn.push(key.settings.key);
    }
    for (const [context, key] of moreKeys) {
      if (key.settings.managerUrl !== manager.url) continue;
      if (drawKey(context, key, moreSvg(isMenuOpen(manager)))) redrawn.push('more');
    }
    return redrawn;
  };

  /**
   * The manager answered.
   *
   * @param {{ frame: Frame, etag: string | null } | null} fresh null = the known keys are still right
   * @returns {(number | 'more')[]} numbers of the redrawn keys
   */
  const accept = (manager, fresh) => {
    // By the frame alone: the stale mark darkens the "more" key, but the menu
    // of a silent manager has not closed, and its slots have not changed.
    const wasOpen = manager.frame?.mode === 'menu';
    if (fresh) Object.assign(manager, fresh);
    const open = manager.frame?.mode === 'menu';
    if (open !== wasOpen) {
      try {
        onMenuChange(manager.url, open);
      } catch (error) {
        log(`${manager.url}: menu change handler failed: ${errorText(error)}`);
      }
    }
    if (manager.stale) log(`${manager.url}: answers again, answer keys are back`);
    manager.lastAnswerAt = now();
    manager.lastError = null;
    manager.stale = false;
    return draw(manager);
  };

  /**
   * A timeout that `abort` of the manager can cut short. Without
   * AbortSignal.any: one controller, the timeout passes its reason on.
   */
  const abortable = (manager, ms) => {
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(ms);
    timeout.addEventListener('abort', () => controller.abort(timeout.reason), { once: true });
    manager.abort = controller;
    return controller.signal;
  };

  /**
   * Returns the new frame and its ETag (`fresh`, null for "not modified") and
   * whether the manager can hold the request (`long`). With `wait` the request
   * may be held that long, and the loop can abort it.
   */
  const fetchFrame = async (manager, wait) => {
    const conditional = manager.frame && manager.etag;
    const response = await fetchFn(`${manager.url}/claude-wt/answers${wait ? `?wait=${wait}` : ''}`, {
      signal: wait ? abortable(manager, wait + POLL_TIMEOUT_MS) : AbortSignal.timeout(POLL_TIMEOUT_MS),
      cache: 'no-store',
      headers: conditional ? { 'If-None-Match': manager.etag } : {}
    });
    const long = response.headers.get(WAIT_HEADER) !== null;
    if (response.status === 304 && conditional) return { fresh: null, long };
    if (!response.ok) {
      await drain(response);
      throw new Error(`/claude-wt/answers answered ${response.status}`);
    }
    return { fresh: { frame: parseFrame(await response.json()), etag: response.headers.get('etag') }, long };
  };

  /**
   * An outcome is dropped, errors included, when something newer came
   * meanwhile or polling stopped.
   *
   * @returns {Promise<'long' | 'short' | 'unchanged' | 'error' | 'dropped'>} `long`/`short` — an answer from a
   *   manager with or without the sign; `unchanged` — a 304 from one with the sign
   */
  const poll = async (manager, wait = 0) => {
    const seq = ++manager.seq;
    try {
      const { fresh, long } = await fetchFrame(manager, wait);
      if (manager.seq !== seq) return 'dropped';

      const changed = fresh && fresh.frame.version !== manager.frame?.version;
      const redrawn = accept(manager, fresh);
      if (changed) log(`${manager.url}: answers version ${fresh.frame.version}, setImage for keys: ${redrawn.join(', ') || 'none'}`);
      if (!long) return 'short';
      return fresh ? 'long' : 'unchanged';
    } catch (error) {
      if (manager.seq !== seq) return 'dropped';
      const message = errorText(error);
      // One line per distinct failure: a dead manager must not fill the log.
      if (message !== manager.lastError) log(`${manager.url}: answers poll failed: ${message}`);
      manager.lastError = message;
      // Only after a failure, never by the clock alone, as on slots.
      if (!manager.stale && now() - manager.lastAnswerAt >= STALE_AFTER_MS) {
        manager.stale = true;
        log(`${manager.url}: no answer, answer keys are blank`);
        draw(manager);
      }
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
      const waited = wait;
      const outcome = await poll(manager, wait);
      if (manager.loop !== token) return;
      manager.abort = null;
      wait = LONG_POLL_WAIT_MS;
      if (outcome === 'short') {
        manager.loop = null;
        manager.timer = setIntervalFn(() => pollEvery(manager), POLL_INTERVAL_MS);
        return;
      }
      if (outcome === 'error') {
        wait = 0;
        await pauseLoop(manager, POLL_INTERVAL_MS);
      } else if (outcome === 'unchanged' && waited && now() - startedAt < QUICK_ANSWER_MS) {
        await pauseLoop(manager, POLL_INTERVAL_MS);
      }
    }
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
  const pollEvery = async (manager) => {
    const outcome = await poll(manager);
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
   * Starts polling the managers that have visible keys and stops the rest.
   *
   * @returns {Promise<unknown>} settles with the first polls of the started ones
   */
  const updatePolling = () => {
    const used = new Set([...keys.values(), ...moreKeys.values()].map(managerOf));
    const started = [];
    for (const manager of managers.values()) {
      if (used.has(manager) && !isPolled(manager)) {
        // The silence while nobody asked does not count.
        manager.lastAnswerAt = now();
        manager.timer = setIntervalFn(() => pollEvery(manager), POLL_INTERVAL_MS);
        started.push(pollEvery(manager));
      } else if (!used.has(manager) && isPolled(manager)) {
        stopPolling(manager);
      }
    }
    return Promise.all(started);
  };

  const show = (context, key, into = keys) => {
    into.set(context, key);
    draw(managerOf(key));
    return updatePolling();
  };

  /** The version too: the same "1a" may belong to another question. */
  const meaning = (key) => {
    const manager = managerOf(key);
    return { picture: keyPicture(manager, key.settings), version: manager.frame?.version };
  };

  /**
   * Polls out of turn. The answer to a press under way may be older than the
   * rollback, and it drops the polls started before it, so the poll comes after.
   * Keys that are gone now may be back by then, so only the poll itself needs
   * visible keys.
   */
  const refresh = (manager) => {
    if (manager.pressing) manager.refresh = true;
    // The long poll asks again itself: the held request is aborted, not left
    // hanging next to a new one.
    else if (manager.loop !== null) interruptLoop(manager);
    else if (manager.timer !== null) poll(manager);
  };

  /** Answers when the press is typed or given up. Throws when that stays unknown. */
  const fetchResult = async (manager, version) => {
    const response = await fetchFn(`${manager.url}/claude-wt/answers/result?v=${encodeURIComponent(version)}`, {
      signal: AbortSignal.timeout(PRESS_TIMEOUT_MS),
      cache: 'no-store'
    });
    if (response.status !== 200) {
      await drain(response);
      throw new Error(response.status === 404 ? 'unknown press' : `answered ${response.status}`);
    }
    const body = await response.json();
    if (!RESULTS.includes(body?.result)) throw new Error('unexpected answer about the press');
    return { result: body.result, reason: typeof body.reason === 'string' ? body.reason : '' };
  };

  /**
   * Waits for the result of an accepted press in the background, so it never
   * rejects. Keys come only from a poll: a result may be older than what is
   * shown now.
   *
   * @param {{ version: string, context: string, what: string, startedAt: number }} press `version` is the one it
   *   was sent with, `what` names the press in the log
   * @returns {Promise<void>}
   */
  const watchResult = async (manager, { version, context, what, startedAt }) => {
    const { result, reason } = await fetchResult(manager, version).catch((error) => ({
      result: 'no result',
      reason: errorText(error)
    }));
    const took = `${now() - startedAt} ms`;
    if (result === 'sent') {
      log(`${manager.url}: ${what} sent in ${took}`);
      return;
    }
    log(`${manager.url}: ${what} rolled back in ${took}: ${result}${reason ? ` (${reason})` : ''}`);
    // Dropped because of an earlier press, and the alert is on the key of that one.
    if (result !== 'dropped' && keys.has(context)) send({ event: 'showAlert', context });
    refresh(manager);
  };

  /**
   * Sends a press: on keyUp, or for a long press while the key is still held
   * (`hold`, from the timer). Either way by what the key showed on keyDown.
   */
  const press = async (context, { hold = false } = {}) => {
    const pressed = keys.get(context);
    if (!pressed) return;
    // The long press has done its work, the release sends nothing.
    if (!hold && longPress.release(pressed)?.fired) return;
    const { pushed } = pressed;
    pressed.pushed = null;
    const { key } = pressed.settings;
    const what = `${hold ? 'long press' : 'press'} of key ${key}`;
    const manager = managerOf(pressed);
    const { picture, version } = meaning(pressed);
    if (picture === null || isBlank(picture)) return;
    // Pushed on "1a" and released on Enter must not send Enter. The manager
    // does not see keyDown, so its pause after a step does not help here.
    if (!pushed || pushed.picture !== picture || pushed.version !== version) {
      log(`${manager.url}: ${what} dropped: ${pushed ? 'the key changed while it was held down' : 'no keyDown before it'}`);
      return;
    }
    // Dropped, not queued: by the time of the answer the keys mean something
    // else. Set before any await, on the manager: any of its keys counts.
    if (manager.pressing) {
      log(`${manager.url}: ${what} dropped: the previous press is not answered yet`);
      return;
    }
    manager.pressing = true;

    const startedAt = now();
    const query = `v=${encodeURIComponent(version)}${hold ? '&hold=1' : ''}`;
    try {
      const response = await fetchFn(`${manager.url}/claude-wt/answers/${key}/press?${query}`, {
        method: 'POST',
        signal: AbortSignal.timeout(PRESS_TIMEOUT_MS)
      });
      // Refusals carry the current keys too, so the body matters at any status.
      const body = await response.json().catch(() => null);
      let frame;
      try {
        frame = parseFrame(body);
      } catch (error) {
        throw new Error(`answered ${response.status}: ${errorText(error)}`);
      }
      // Polls started before this moment, during the press too, may know less
      // than this answer. They are dropped, and their ETag goes with them. If a
      // rollback came after this answer was made, a result brings another poll.
      manager.seq++;
      const redrawn = accept(manager, { frame, etag: null }).join(', ') || 'none';
      const took = `${now() - startedAt} ms`;
      if (response.status === 200 && body.queued === true) {
        log(`${manager.url}: ${what} shown in ${took}, setImage for keys: ${redrawn}`);
        // Not awaited: the next press must not wait for it.
        watchResult(manager, { version, context, what, startedAt });
        return;
      }
      // Not accepted, or an older manager that has typed it already and knows no results.
      const reason = body.reason ? ` (${body.reason})` : '';
      log(
        `${manager.url}: ${what} answered ${response.status}${reason}, ` +
          `setImage for keys: ${redrawn} in ${took}`
      );
      // A 409 without a reason is an outdated or a repeated press: the new keys say it all.
      if (reason || (!response.ok && response.status !== 409)) send({ event: 'showAlert', context });
    } catch (error) {
      log(`${manager.url}: ${what} failed in ${now() - startedAt} ms: ${errorText(error)}`);
      send({ event: 'showAlert', context });
    } finally {
      manager.pressing = false;
      if (manager.refresh) {
        manager.refresh = false;
        refresh(manager);
      }
    }
  };

  /**
   * Opens or closes the "more" menu on the answer keys of a manager: the
   * "more" key itself, or a long press on a slot key (then for the session of
   * that slot, by the version of the slots the key showed). The answer is a
   * frame of the answer keys and is drawn at once, as after a press.
   *
   * @param {{ managerUrl: string, context: string, slot?: number, version?: string }} press
   *   `context` is the pressed key, for the alert
   * @returns {Promise<number | null>} status of the answer, null when nothing was sent or nothing came
   */
  const openMore = async ({ managerUrl, context, slot, version }) => {
    const manager = managerAt(managerUrl);
    const what = slot === undefined ? 'more' : `more for slot ${slot}`;
    // The menu is a toggle, and an answer press that lands on a menu item
    // would do something else than its key showed.
    if (manager.pressing) {
      log(`${manager.url}: ${what} dropped: the previous press is not answered yet`);
      return null;
    }
    manager.pressing = true;

    const query = slot === undefined ? '' : `?slot=${slot}&v=${encodeURIComponent(version ?? '')}`;
    const startedAt = now();
    try {
      const response = await fetchFn(`${manager.url}/claude-wt/answers/more${query}`, {
        method: 'POST',
        signal: AbortSignal.timeout(PRESS_TIMEOUT_MS)
      });
      const took = `${now() - startedAt} ms`;
      if (response.status === 409 && slot !== undefined) {
        // The slots changed under the key: the slot controller re-reads them.
        await drain(response);
        log(`${manager.url}: ${what} answered 409 in ${took}`);
        return 409;
      }
      if (response.status !== 200) {
        await drain(response);
        const hint = response.status === 404 ? ' (the manager has no "more" menu)' : '';
        log(`${manager.url}: ${what} answered ${response.status}${hint} in ${took}`);
        send({ event: 'showAlert', context });
        return response.status;
      }
      const frame = parseFrame(await response.json());
      // As after a press: polls started before may know less than this answer.
      manager.seq++;
      const redrawn = accept(manager, { frame, etag: null }).join(', ') || 'none';
      log(`${manager.url}: ${what} shown in ${took}, menu ${frame.mode === 'menu' ? 'open' : 'closed'}, setImage for keys: ${redrawn}`);
      return 200;
    } catch (error) {
      log(`${manager.url}: ${what} failed in ${now() - startedAt} ms: ${errorText(error)}`);
      send({ event: 'showAlert', context });
      return null;
    } finally {
      manager.pressing = false;
      if (manager.refresh) {
        manager.refresh = false;
        refresh(manager);
      }
    }
  };

  /** Messages of the "more" keys. */
  const handleMore = (message) => {
    const { event, context } = message;
    switch (event) {
      case 'willAppear':
        return show(context, { settings: normalizeMoreSettings(message.payload?.settings), lastPicture: null }, moreKeys);
      case 'didReceiveSettings': {
        const key = moreKeys.get(context);
        if (!key) return;
        return show(context, { ...key, settings: normalizeMoreSettings(message.payload?.settings) }, moreKeys);
      }
      case 'willDisappear':
        moreKeys.delete(context);
        updatePolling();
        return;
      case 'keyUp': {
        const key = moreKeys.get(context);
        if (!key) return;
        return openMore({ managerUrl: key.settings.managerUrl, context });
      }
      default:
    }
  };

  /**
   * @param {{ event?: string, action?: string, context?: string, payload?: { settings?: unknown } }} message
   * @returns {Promise<unknown> | void} resolves when the handler's own work is done (for tests)
   */
  const handle = (message) => {
    if (!message || !message.context) return;
    if (moreActionUuid && message.action === moreActionUuid) return handleMore(message);
    if (message.action !== actionUuid) return;
    const { event, context } = message;

    switch (event) {
      case 'willAppear':
        return show(context, { settings: normalizeAnswerSettings(message.payload?.settings), lastPicture: null });
      case 'didReceiveSettings': {
        const key = keys.get(context);
        if (!key) return;
        // A key held down while its settings change means nothing any more.
        longPress.release(key);
        return show(context, { ...key, pushed: null, hold: null, settings: normalizeAnswerSettings(message.payload?.settings) });
      }
      case 'willDisappear':
        longPress.release(keys.get(context));
        keys.delete(context);
        updatePolling();
        return;
      case 'keyDown': {
        const key = keys.get(context);
        if (!key) return;
        key.pushed = meaning(key);
        const { picture } = key.pushed;
        // A blank key or one with nothing known yet sends nothing, held or not.
        if (picture === null || isBlank(picture)) longPress.release(key);
        // The key may come back as another one meanwhile (willAppear): then it is not held.
        else longPress.arm(key, () => (keys.get(context) === key ? press(context, { hold: true }) : undefined));
        return;
      }
      case 'keyUp':
        return press(context);
      default:
    }
  };

  const stopAll = () => {
    for (const key of keys.values()) longPress.release(key);
    keys.clear();
    moreKeys.clear();
    updatePolling();
  };

  return { handle, openMore, size: () => keys.size + moreKeys.size, stopAll };
}
