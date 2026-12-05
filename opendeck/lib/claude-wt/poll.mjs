// What the slot and the answer controllers share: the timing of the polls, the
// stale rule and drawing a picture on a key.
import { toImageDataUrl } from '../image.mjs';

export const POLL_INTERVAL_MS = 2000;
// Shorter than the poll interval: a poll is over before the next one starts.
export const POLL_TIMEOUT_MS = 1500;
// A bit under 10 s: polls come every 2 s, so an exact 10 s would often be
// missed by a few milliseconds and the mark would come at 12 s.
export const STALE_AFTER_MS = 9000;
// A press raises a window, which takes longer than reading a snapshot.
export const PRESS_TIMEOUT_MS = 10000;

const encoder = new TextEncoder();

export const errorText = (error) => (error instanceof Error ? error.message : String(error));

/** Reads and drops the body so the connection can be reused. */
export const drain = async (response) => {
  try {
    await response.arrayBuffer();
  } catch {
    // nothing to do: the status is what matters
  }
};

/**
 * Sends the picture if the key does not show it already: OpenDeck rewrites the
 * profile and re-sends the picture to the board on every setImage.
 *
 * @param {string | null} picture null = nothing is known yet, the key is left as it is
 * @returns {boolean} whether the key was redrawn
 */
export const drawSvg = (send, context, key, picture) => {
  if (picture === null || picture === key.lastPicture) return false;
  key.lastPicture = picture;
  const image = toImageDataUrl(encoder.encode(picture), 'image/svg+xml');
  send({ event: 'setImage', context, payload: { image, target: 0 } });
  return true;
};

/**
 * The manager answered: the stale mark is off.
 *
 * @param {string} back the log line when the mark goes
 */
export const markAnswered = (manager, { now, log }, back) => {
  if (manager.stale) log(`${manager.url}: ${back}`);
  manager.lastAnswerAt = now();
  manager.lastError = null;
  manager.stale = false;
};

/**
 * A poll failed. One log line per distinct failure: a dead manager must not
 * fill the log. The stale mark is checked only after a failure, never by the
 * clock alone: after the laptop slept the last answer is hours old and the
 * manager is fine.
 *
 * @param {{ failed: string, stale: string }} lines the start of the failure line and the line when the mark comes
 */
export const markFailed = (manager, error, { now, log, draw }, lines) => {
  const message = errorText(error);
  if (message !== manager.lastError) log(`${manager.url}: ${lines.failed}: ${message}`);
  manager.lastError = message;
  if (!manager.stale && now() - manager.lastAnswerAt >= STALE_AFTER_MS) {
    manager.stale = true;
    log(`${manager.url}: ${lines.stale}`);
    draw(manager);
  }
};
