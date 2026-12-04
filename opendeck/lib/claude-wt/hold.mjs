// Held this long, a key does its long press instead of the short one: a slot
// key opens the "more" menu for its session, an answer key sends its press with
// `hold=1`. Fires while held, not on release.
export const LONG_PRESS_MS = 500;

/**
 * Long press of a key, shared by the slot and the answer keys. The state lives
 * in `key.hold`: the timer while the key is held down, then `fired` once the
 * long press went off, so the release that follows does nothing.
 *
 * @param {{ setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }} timers
 */
export function createLongPress({ setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn }) {
  /**
   * Forgets a key held down, and its timer.
   *
   * @param {{ hold?: { timer: any } | { fired: true } | null } | undefined} key
   * @returns {{ timer: any } | { fired: true } | null | undefined} what the key had: `fired` on the release after a long press
   */
  const release = (key) => {
    const hold = key?.hold;
    if (key) key.hold = null;
    if (hold && 'timer' in hold) clearTimeoutFn(hold.timer);
    return hold;
  };

  /**
   * keyDown: `fire` runs once after LONG_PRESS_MS if the key is still held
   * then. Its result is returned by the timer (a promise, for tests).
   *
   * @param {{ hold?: { timer: any } | { fired: true } | null }} key
   * @param {() => unknown} fire
   */
  const arm = (key, fire) => {
    release(key);
    const hold = { timer: null };
    hold.timer = setTimeoutFn(() => {
      // Released or held again meanwhile.
      if (key.hold !== hold) return;
      key.hold = { fired: true };
      return fire();
    }, LONG_PRESS_MS);
    key.hold = hold;
  };

  return { arm, release };
}
