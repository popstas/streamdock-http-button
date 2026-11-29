import { toImageDataUrl } from './image.mjs';
import { isHttpUrl, normalizeSettings } from './settings.mjs';

const REQUEST_TIMEOUT_MS = 10000;

/** Reads and drops the body so the connection can be reused. */
const drain = async (response) => {
  try {
    await response.arrayBuffer?.();
  } catch {
    // nothing to do: the status is what matters
  }
};

/**
 * One controller serves every imageButton key of the plugin: each key is a
 * "context" with its own settings and refresh timer.
 *
 * Everything with side effects is injected (`send`, `fetch`, timers, `log`),
 * so the whole behaviour is testable without a board or a socket.
 *
 * @param {{
 *   actionUuid: string,
 *   send: (message: object) => void,
 *   fetch?: typeof fetch,
 *   setInterval?: typeof setInterval,
 *   clearInterval?: typeof clearInterval,
 *   log?: (...args: unknown[]) => void,
 * }} deps
 */
export function createImageButtonController({
  actionUuid,
  send,
  fetch: fetchFn = globalThis.fetch,
  setInterval: setIntervalFn = globalThis.setInterval,
  clearInterval: clearIntervalFn = globalThis.clearInterval,
  log = () => {}
}) {
  /** @type {Map<string, { settings: ReturnType<typeof normalizeSettings>, timer: any, lastImage: string | null, lastTitle: string | null, lastError: string | null, seq: number }>} */
  const keys = new Map();

  const signal = () => AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  const stop = (context) => {
    const key = keys.get(context);
    if (!key) return;
    if (key.timer) clearIntervalFn(key.timer);
    keys.delete(context);
  };

  const applyTitle = (context) => {
    const key = keys.get(context);
    if (!key || key.settings.title === key.lastTitle) return;
    // A title was never set and none is configured: leave the default alone.
    if (key.lastTitle === null && key.settings.title === '') {
      key.lastTitle = '';
      return;
    }
    key.lastTitle = key.settings.title;
    send({ event: 'setTitle', context, payload: { title: key.settings.title, target: 0 } });
  };

  /**
   * Fetches the image and puts it on the key. A result is dropped when the
   * key went away or a newer refresh was started meanwhile: after a press the
   * refresh must show the state the press produced, never an older reply.
   */
  const refresh = async (context) => {
    const key = keys.get(context);
    if (!key) return;
    const { imageUrl } = key.settings;
    if (!imageUrl) return;
    if (!isHttpUrl(imageUrl)) {
      log(`[${context}] imageUrl is not an http(s) URL`);
      return;
    }

    const seq = ++key.seq;
    try {
      const response = await fetchFn(imageUrl, { signal: signal(), cache: 'no-store' });
      if (!response.ok) {
        await drain(response);
        throw new Error(`image URL answered ${response.status}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const image = toImageDataUrl(bytes, response.headers?.get?.('content-type'));

      const current = keys.get(context);
      if (!current || current.seq !== seq) return;
      current.lastError = null;
      // No change, no setImage: OpenDeck rewrites the profile and re-sends
      // the picture to the board on every call.
      if (image === current.lastImage) return;
      current.lastImage = image;
      send({ event: 'setImage', context, payload: { image, target: 0 } });
    } catch (error) {
      const current = keys.get(context);
      if (!current || current.seq !== seq) return;
      const message = error instanceof Error ? error.message : String(error);
      // One line per distinct failure: a dead server must not fill the log
      // every few seconds.
      if (message !== current.lastError) log(`[${context}] image refresh failed: ${message}`);
      current.lastError = message;
    }
  };

  const startTimer = (context) => {
    const key = keys.get(context);
    if (!key) return;
    if (key.timer) clearIntervalFn(key.timer);
    key.timer = setIntervalFn(() => refresh(context), key.settings.updateInterval);
  };

  const press = async (context) => {
    const key = keys.get(context);
    if (!key) return;
    const { actionUrl } = key.settings;
    if (actionUrl) {
      if (!isHttpUrl(actionUrl)) {
        log(`[${context}] actionUrl is not an http(s) URL`);
        send({ event: 'showAlert', context });
      } else {
        try {
          const response = await fetchFn(actionUrl, { method: 'POST', signal: signal() });
          await drain(response);
          // 429 is the server dropping a repeated press: nothing to flag.
          if (!response.ok && response.status !== 429) {
            log(`[${context}] action URL answered ${response.status}`);
            send({ event: 'showAlert', context });
          }
        } catch (error) {
          log(`[${context}] action request failed: ${error instanceof Error ? error.message : error}`);
          send({ event: 'showAlert', context });
        }
      }
    }
    await refresh(context);
  };

  const appear = (context, rawSettings) => {
    stop(context);
    keys.set(context, {
      settings: normalizeSettings(rawSettings),
      timer: null,
      lastImage: null,
      lastTitle: null,
      lastError: null,
      seq: 0
    });
    applyTitle(context);
    startTimer(context);
    return refresh(context);
  };

  /**
   * @param {{ event?: string, action?: string, context?: string, payload?: { settings?: unknown } }} message
   * @returns {Promise<void> | void} resolves when the handler's own work is done (for tests)
   */
  const handle = (message) => {
    if (!message || message.action !== actionUuid || !message.context) return;
    const { event, context } = message;

    switch (event) {
      case 'willAppear':
        return appear(context, message.payload?.settings);
      case 'willDisappear':
        return stop(context);
      case 'didReceiveSettings': {
        const key = keys.get(context);
        if (!key) return appear(context, message.payload?.settings);
        key.settings = normalizeSettings(message.payload?.settings);
        applyTitle(context);
        startTimer(context);
        return refresh(context);
      }
      case 'keyUp':
        return press(context);
      default:
    }
  };

  return { handle, size: () => keys.size, stopAll: () => [...keys.keys()].forEach(stop) };
}
