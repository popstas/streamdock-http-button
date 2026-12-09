import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSlotController } from './controller.mjs';
import { LONG_PRESS_MS } from './hold.mjs';
import { ACTION_UUID } from './ids.mjs';
import { LONG_POLL_WAIT_MS, POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from './poll.mjs';

const BASE = 'http://127.0.0.1:9722';
const SLOTS_URL = `${BASE}/claude-wt/slots`;
const ctx = (n) => `zz-ABC.Default.Keypad.${n}.0`;
const svg = (label) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><text>${label}</text></svg>`;
const event = (name, n, settings) => ({ event: name, action: ACTION_UUID, context: ctx(n), payload: { settings } });
const decode = (message) => Buffer.from(message.payload.image.split(',')[1], 'base64').toString('utf8');

/** The sign of a manager that holds `?wait=` requests for the slots. */
const LONG = { 'x-slots-wait': '10000' };

/**
 * windows11-manager as the spec describes it; `labels` are the pictures of
 * slots 1..n. With `long` it is the newer one: every answer about the slots
 * carries the sign, and a request with `?wait=` and the current version is held
 * (`held`) until `change` or `expire`.
 */
function fakeManager() {
  const snapshotResponse = (headers = {}) => {
    const slots = manager.labels.map((label, i) => ({ slot: i + 1, svg: svg(label) }));
    return Response.json({ version: manager.version, count: slots.length, slots }, { headers: { etag: `"${manager.version}"`, ...headers } });
  };
  const manager = {
    version: 'v1',
    labels: ['a', 'b'],
    down: false,
    long: false,
    /** Held requests: { url, resolve, reject }. */
    held: [],
    /** Requests about the slots under way now, and the most at once. */
    active: 0,
    maxActive: 0,
    pressStatus: 200,
    /** New slots: held requests get them at once. */
    change: (version, labels) => {
      Object.assign(manager, { version, labels });
      for (const entry of manager.held.splice(0)) entry.resolve(snapshotResponse(LONG));
    },
    /** `wait` is over: held requests get 304. */
    expire: () => {
      const etag = `"${manager.version}"`;
      for (const entry of manager.held.splice(0)) entry.resolve(new Response(null, { status: 304, headers: { etag, ...LONG } }));
    },
    calls: [],
    fetch: vi.fn(async (url, init = {}) => {
      if (manager.down) throw new Error('connect ECONNREFUSED');
      if (init.method === 'POST') return new Response('{}', { status: manager.pressStatus });
      const etag = `"${manager.version}"`;
      const sign = manager.long ? LONG : {};
      const same = init.headers?.['If-None-Match'] === etag;
      if (manager.long && same && url.includes('?wait=')) {
        return new Promise((resolve, reject) => {
          const entry = { url, resolve, reject };
          manager.held.push(entry);
          init.signal?.addEventListener('abort', () => {
            manager.held = manager.held.filter((other) => other !== entry);
            reject(init.signal.reason);
          });
        });
      }
      if (same) return new Response(null, { status: 304, headers: { etag, ...sign } });
      return snapshotResponse(sign);
    }),
    gets: () => manager.calls.filter((call) => call.method === 'GET'),
    posts: () => manager.calls.filter((call) => call.method === 'POST')
  };
  return manager;
}

describe('claude-wt slot controller', () => {
  let manager, sent, timers, timeouts, clock, log, controller;

  beforeEach(() => {
    manager = fakeManager();
    sent = [];
    timers = new Map();
    timeouts = new Map();
    clock = 1_000_000;
    log = vi.fn();
    let nextTimer = 1;
    controller = createSlotController({
      actionUuid: ACTION_UUID,
      send: (message) => sent.push(message),
      fetch: (url, init = {}) => {
        manager.calls.push({ method: init.method ?? 'GET', url, ifNoneMatch: init.headers?.['If-None-Match'] });
        if (init.method === 'POST') return manager.fetch(url, init);
        manager.active++;
        manager.maxActive = Math.max(manager.maxActive, manager.active);
        return Promise.resolve(manager.fetch(url, init)).finally(() => manager.active--);
      },
      setInterval: (fn, delay) => {
        timers.set(nextTimer, { fn, delay });
        return nextTimer++;
      },
      clearInterval: (id) => timers.delete(id),
      setTimeout: (fn, delay) => {
        timeouts.set(nextTimer, { fn, delay });
        return nextTimer++;
      },
      clearTimeout: (id) => timeouts.delete(id),
      now: () => clock,
      log
    });
  });

  const images = () => sent.filter((message) => message.event === 'setImage');
  const drawn = () =>
    images().map((message) => [message.context, decode(message).match(/<text>(\w+)</)?.[1] ?? 'blank']);
  const isStale = (message) => decode(message).includes('устарело');
  const appear = (n, settings = { slot: n }) => controller.handle(event('willAppear', n, settings));
  const tick = async (times = 1) => {
    for (let i = 0; i < times; i++) {
      clock += POLL_INTERVAL_MS;
      await Promise.all([...timers.values()].map(({ fn }) => fn()));
    }
  };

  describe('one poll for the whole plugin', () => {
    it('serves every key from a single request every 2 s', async () => {
      await Promise.all([appear(1), appear(2)]);
      expect(manager.calls).toEqual([{ method: 'GET', url: SLOTS_URL, ifNoneMatch: undefined }]);
      expect([...timers.values()].map(({ delay }) => delay)).toEqual([2000]);
      expect(drawn()).toEqual([
        [ctx(1), 'a'],
        [ctx(2), 'b']
      ]);

      await tick();
      expect(manager.gets()).toHaveLength(2);
    });

    it('asks with If-None-Match and redraws nothing on 304', async () => {
      await appear(1);
      await tick(3);
      expect(manager.gets().map((call) => call.ifNoneMatch)).toEqual([undefined, '"v1"', '"v1"', '"v1"']);
      expect(images()).toHaveLength(1);
    });

    it('sends the ETag back exactly as received', async () => {
      manager.fetch.mockImplementationOnce(async () =>
        Response.json(
          { version: 'v1', count: 1, slots: [{ slot: 1, svg: svg('a') }] },
          { headers: { etag: 'W/"other"' } }
        )
      );
      await appear(1);
      await tick();
      expect(manager.gets().at(-1).ifNoneMatch).toBe('W/"other"');
    });

    it('calls setImage only for the keys whose picture changed', async () => {
      await Promise.all([appear(1), appear(2)]);
      sent.length = 0;
      manager.version = 'v2';
      manager.labels = ['a', 'B'];
      await tick();
      expect(drawn()).toEqual([[ctx(2), 'B']]);
    });

    it('draws a key that appears later from what is already known', async () => {
      await appear(1);
      const requests = manager.calls.length;
      await appear(2);
      expect(drawn().at(-1)).toEqual([ctx(2), 'b']);
      expect(manager.calls).toHaveLength(requests);
    });

    it('polls only while a key is visible, and redraws a key that comes back', async () => {
      await Promise.all([appear(1), appear(2)]);
      controller.handle(event('willDisappear', 1));
      expect(timers.size).toBe(1);
      controller.handle(event('willDisappear', 2));
      expect(timers.size).toBe(0);
      expect(controller.size()).toBe(0);

      sent.length = 0;
      await appear(1); // the manager answers 304: the picture comes from memory
      expect(timers.size).toBe(1);
      expect(manager.gets().at(-1).ifNoneMatch).toBe('"v1"');
      expect(drawn()).toEqual([[ctx(1), 'a']]);
    });

    it('does not double the poll when a key appears twice, and draws it again', async () => {
      await appear(1);
      await appear(1);
      expect(timers.size).toBe(1);
      expect(images()).toHaveLength(2);
    });

    it('ignores a late answer for keys that are gone', async () => {
      let release;
      manager.fetch.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
      const pending = appear(1);
      controller.handle(event('willDisappear', 1));
      release(Response.json({ version: 'v1', count: 1, slots: [{ slot: 1, svg: svg('late') }] }));
      await pending;
      expect(sent).toEqual([]);
      expect(log).not.toHaveBeenCalled();
    });

    it('polls every manager address once', async () => {
      await Promise.all([appear(1), appear(2, { slot: 2, managerUrl: 'http://other:1/' }), appear(3, { slot: 1 })]);
      expect(manager.gets().map((call) => call.url)).toEqual([SLOTS_URL, 'http://other:1/claude-wt/slots']);
      expect(timers.size).toBe(2);
    });

    it('ignores other actions and messages without a context', async () => {
      await controller.handle({ ...event('willAppear', 1, {}), action: 'other.action' });
      await controller.handle({ event: 'deviceDidConnect' });
      expect(manager.calls).toEqual([]);
    });

    it('stopAll leaves no timers', async () => {
      await appear(1);
      controller.stopAll();
      expect(timers.size).toBe(0);
      expect(controller.size()).toBe(0);
    });
  });

  describe('settings', () => {
    it('redraws at once when the slot number changes', async () => {
      await appear(1);
      sent.length = 0;
      await controller.handle(event('didReceiveSettings', 1, { slot: 2 }));
      expect(drawn()).toEqual([[ctx(1), 'b']]);
    });

    it('moves the poll when the manager address changes', async () => {
      await appear(1);
      await controller.handle(event('didReceiveSettings', 1, { slot: 1, managerUrl: 'http://other:1' }));
      expect(timers.size).toBe(1);
      expect(manager.gets().at(-1).url).toBe('http://other:1/claude-wt/slots');
    });

    it('does not start polling for a key that is not on screen', async () => {
      await controller.handle(event('didReceiveSettings', 1, { slot: 1 }));
      expect(timers.size).toBe(0);
      expect(manager.calls).toEqual([]);
    });
  });

  describe('stale mark', () => {
    it('appears about 10 s after the last answer, once, over the last picture', async () => {
      await appear(1);
      manager.down = true;
      await tick(4);
      expect(images()).toHaveLength(1);

      await tick(3);
      expect(images()).toHaveLength(2);
      expect(isStale(images()[1])).toBe(true);
      expect(decode(images()[1])).toContain('<text>a</text>');
    });

    it('is removed by the first answer, even a 304', async () => {
      await appear(1);
      manager.down = true;
      await tick(5);
      manager.down = false;
      await tick();
      expect(manager.gets().at(-1).ifNoneMatch).toBe('"v1"');
      expect(images()).toHaveLength(3);
      expect(decode(images()[2])).toBe(svg('a'));
    });

    it('counts 304 answers as life', async () => {
      await appear(1);
      await tick(10);
      manager.down = true;
      await tick(4);
      expect(images().some(isStale)).toBe(false);
    });

    it('shows on a blank key when the manager was never there', async () => {
      manager.down = true;
      await appear(1);
      expect(images()).toHaveLength(0);
      await tick(5);
      expect(images()).toHaveLength(1);
      expect(isStale(images()[0])).toBe(true);
    });

    it('treats error statuses and unreadable answers as no answer', async () => {
      await appear(1);
      const bad = [
        () => new Response('nope', { status: 500 }),
        () => new Response('not json'),
        () => Response.json({ count: 1, slots: [] }),
        () => Response.json({ version: 'v2', slots: [] }),
        () => Response.json({ version: 'v2', count: 1 })
      ];
      for (const answer of bad) manager.fetch.mockImplementationOnce(async () => answer());
      await tick(bad.length);
      expect(isStale(images().at(-1))).toBe(true);
      expect(decode(images().at(-1))).toContain('<text>a</text>');
    });

    it('starts counting anew when polling resumes', async () => {
      await appear(1);
      controller.handle(event('willDisappear', 1));
      clock += 3_600_000;
      manager.down = true;
      await appear(1);
      expect(images().some(isStale)).toBe(false);
      await tick(5);
      expect(isStale(images().at(-1))).toBe(true);
    });

    it('stays on a stale key that comes back until the manager answers', async () => {
      await appear(1);
      manager.down = true;
      await tick(5);
      controller.handle(event('willDisappear', 1));
      sent.length = 0;
      await appear(1);
      expect(images().map(isStale)).toEqual([true]);
    });

    it('does not flash after the laptop slept: the mark needs a failed request', async () => {
      await appear(1);
      clock += 3_600_000;
      await tick();
      expect(images()).toHaveLength(1);
    });

    it('logs a repeated failure once, and the mark going on and off', async () => {
      await appear(1);
      log.mockClear();
      manager.down = true;
      await tick(8);
      manager.down = false;
      await tick();
      const lines = log.mock.calls.map(([line]) => line);
      expect(lines.filter((line) => line.includes('ECONNREFUSED'))).toHaveLength(1);
      expect(lines.filter((line) => line.includes('stale'))).toHaveLength(2);
    });
  });

  it('logs the version with the slots it redrew (latency is measured by this line)', async () => {
    await Promise.all([appear(1), appear(2)]);
    log.mockClear();
    manager.version = 'v2';
    manager.labels = ['a', 'B'];
    await tick();
    expect(log.mock.calls).toEqual([[`${BASE}: version v2, setImage for slots: 2`]]);
  });

  describe('refresh (the menu of the answer keys opened or closed)', () => {
    const press = (n) => controller.handle(event('keyUp', n));

    it('polls at once, with If-None-Match, and draws the new row', async () => {
      await Promise.all([appear(1), appear(2)]);
      manager.version = 'kids';
      manager.labels = ['child1', 'child2'];
      await controller.refresh(BASE);
      expect(manager.calls.at(-1)).toEqual({ method: 'GET', url: SLOTS_URL, ifNoneMatch: '"v1"' });
      expect(drawn().slice(-2)).toEqual([
        [ctx(1), 'child1'],
        [ctx(2), 'child2']
      ]);
    });

    it('costs a 304 when the slots did not change (an older manager)', async () => {
      await appear(1);
      const before = sent.length;
      await controller.refresh(BASE);
      expect(manager.gets()).toHaveLength(2);
      expect(sent).toHaveLength(before);
    });

    it('does not start a poll of its own: the 2 s timer stays the only one', async () => {
      await appear(1);
      await controller.refresh(BASE);
      expect([...timers.values()].map(({ delay }) => delay)).toEqual([2000]);
    });

    it('asks nothing without visible keys of that manager', async () => {
      await controller.refresh(BASE);
      await appear(1);
      controller.handle(event('willDisappear', 1));
      const gets = manager.gets().length;
      await controller.refresh(BASE);
      await controller.refresh('http://other:1');
      expect(manager.gets()).toHaveLength(gets);
    });

    it('wins over a poll under way, and a second refresh over the first', async () => {
      await appear(1);
      let releaseTick, releaseFirst;
      manager.fetch.mockImplementationOnce(() => new Promise((resolve) => (releaseTick = resolve)));
      const slow = tick();
      manager.fetch.mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)));
      const first = controller.refresh(BASE);
      manager.version = 'v3';
      manager.labels = ['closed'];
      await controller.refresh(BASE);
      releaseFirst(Response.json({ version: 'v2', count: 1, slots: [{ slot: 1, svg: svg('open') }] }));
      releaseTick(Response.json({ version: 'v1', count: 1, slots: [{ slot: 1, svg: svg('old') }] }));
      await Promise.all([first, slow]);
      expect(drawn().at(-1)).toEqual([ctx(1), 'closed']);
    });

    it('the next press of a slot carries the version of the new row', async () => {
      await appear(1);
      manager.version = 'kids 1';
      manager.labels = ['child'];
      await controller.refresh(BASE);
      await press(1);
      expect(manager.posts().map((call) => call.url)).toEqual([`${BASE}/claude-wt/slot/1/press?v=kids%201`]);
    });
  });

  describe('press (keyUp)', () => {
    const press = (n) => controller.handle(event('keyUp', n));
    const alerts = () => sent.filter((message) => message.event === 'showAlert');

    it('carries the version of the last received poll', async () => {
      await Promise.all([appear(1), appear(2)]);
      await press(2);
      manager.version = 'v 2&x';
      await tick();
      await press(1);
      expect(manager.posts().map((call) => call.url)).toEqual([
        `${BASE}/claude-wt/slot/2/press?v=v1`,
        `${BASE}/claude-wt/slot/1/press?v=v%202%26x`
      ]);
      expect(alerts()).toEqual([]);
    });

    it('does not react to keyDown', async () => {
      await appear(1);
      await controller.handle(event('keyDown', 1));
      expect(manager.posts()).toEqual([]);
    });

    it('is never sent without a version', async () => {
      manager.down = true;
      await appear(1);
      await press(1);
      expect(manager.posts()).toEqual([]);
    });

    it('does nothing on a slot above count, which is drawn blank', async () => {
      await appear(3);
      expect(drawn()).toEqual([[ctx(3), 'blank']]);
      await press(3);
      expect(manager.posts()).toEqual([]);
      expect(alerts()).toEqual([]);
    });

    it('re-reads the slots at once on 409, unconditionally and without an alert', async () => {
      await appear(1);
      manager.pressStatus = 409;
      manager.labels = ['fresh'];
      await press(1);
      expect(manager.calls.slice(-2)).toEqual([
        { method: 'POST', url: `${BASE}/claude-wt/slot/1/press?v=v1`, ifNoneMatch: undefined },
        { method: 'GET', url: SLOTS_URL, ifNoneMatch: undefined }
      ]);
      expect(drawn().at(-1)).toEqual([ctx(1), 'fresh']);
      expect(alerts()).toEqual([]);
    });

    it('a 409 drops the ETag: a 2 s tick that overtakes the re-read is unconditional too', async () => {
      await appear(1);
      manager.pressStatus = 409;
      let release;
      manager.fetch
        .mockImplementationOnce(async () => new Response('{}', { status: 409 }))
        .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
      const pending = press(1);
      await new Promise((resolve) => setImmediate(resolve));
      await tick();
      expect(manager.gets().at(-1).ifNoneMatch).toBeUndefined();
      release(new Response(null, { status: 500 }));
      await pending;
    });

    it('drops a poll that the 409 re-read overtook', async () => {
      await appear(1);
      let release;
      manager.fetch.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
      const slow = tick();
      manager.pressStatus = 409;
      manager.version = 'v3';
      manager.labels = ['new'];
      await press(1);
      release(Response.json({ version: 'v2', count: 1, slots: [{ slot: 1, svg: svg('old') }] }));
      await slow;
      expect(drawn().at(-1)).toEqual([ctx(1), 'new']);

      manager.pressStatus = 200;
      await press(1);
      expect(manager.posts().at(-1).url).toContain('?v=v3');
    });

    it('does not poll after a 409 when the key has gone meanwhile', async () => {
      await appear(1);
      manager.pressStatus = 409;
      const pending = press(1);
      controller.handle(event('willDisappear', 1));
      const gets = manager.gets().length;
      await pending;
      expect(manager.gets()).toHaveLength(gets);
    });

    it('stays quiet on 429: the manager dropped a repeated press', async () => {
      await appear(1);
      manager.pressStatus = 429;
      await press(1);
      expect(alerts()).toEqual([]);
    });

    it('alerts when the press fails', async () => {
      await appear(1);
      manager.pressStatus = 500;
      await press(1);
      manager.down = true;
      await press(1);
      expect(alerts()).toEqual([
        { event: 'showAlert', context: ctx(1) },
        { event: 'showAlert', context: ctx(1) }
      ]);
    });
  });
  describe('long poll (a manager with X-Slots-Wait)', () => {
    const WAIT_URL = `${SLOTS_URL}?wait=8000`;
    const press = (n) => controller.handle(event('keyUp', n));
    const settle = async () => {
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    };
    const runTimeout = () => {
      const [[id, { fn }]] = [...timeouts.entries()];
      timeouts.delete(id);
      fn();
    };

    beforeEach(() => {
      manager.long = true;
    });

    it('asks once without wait, then holds one request with wait=8000 and no interval', async () => {
      await Promise.all([appear(1), appear(2)]);
      await settle();
      expect(manager.gets().map(({ url, ifNoneMatch }) => [url, ifNoneMatch])).toEqual([
        [SLOTS_URL, undefined],
        [WAIT_URL, '"v1"']
      ]);
      expect(manager.held).toHaveLength(1);
      expect(timers.size).toBe(0);
    });

    it('draws new slots as soon as they come and asks again at once', async () => {
      await Promise.all([appear(1), appear(2)]);
      await settle();
      sent.length = 0;
      manager.change('v2', ['a', 'B']);
      await settle();
      expect(drawn()).toEqual([[ctx(2), 'B']]);
      expect(manager.gets().at(-1)).toMatchObject({ url: WAIT_URL, ifNoneMatch: '"v2"' });
      expect(manager.held).toHaveLength(1);
      expect(log).toHaveBeenCalledWith(`${BASE}: version v2, setImage for slots: 2`);
    });

    it('asks again with the same version after 304, drawing nothing; a quick 304 pauses 2 s', async () => {
      await appear(1);
      await settle();
      sent.length = 0;
      clock += LONG_POLL_WAIT_MS;
      manager.expire();
      await settle();
      expect(sent).toEqual([]);
      expect(manager.gets().slice(-2).map((call) => call.ifNoneMatch)).toEqual(['"v1"', '"v1"']);
      expect(manager.held).toHaveLength(1);
      const gets = manager.gets().length;
      manager.expire(); // the clock has not moved: the manager did not wait
      await settle();
      expect(manager.gets()).toHaveLength(gets);
      expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
      runTimeout();
      await settle();
      expect(manager.gets()).toHaveLength(gets + 1);
    });

    it('gives the request 8 s of wait plus the usual 1.5 s', async () => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      await appear(1);
      await settle();
      expect(timeout.mock.calls).toEqual([[POLL_TIMEOUT_MS], [LONG_POLL_WAIT_MS + POLL_TIMEOUT_MS]]);
      timeout.mockRestore();
    });

    it('after a failure waits 2 s, asks without wait, and goes stale only after 9 s, as before', async () => {
      await appear(1);
      await settle();
      manager.down = true;
      manager.held.splice(0).forEach((entry) => entry.reject(new Error('connect ECONNRESET')));
      await settle();
      expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
      for (let i = 0; i < 4; i++) {
        clock += POLL_INTERVAL_MS;
        runTimeout();
        await settle();
      }
      expect(images().some(isStale)).toBe(false);
      clock += POLL_INTERVAL_MS;
      runTimeout();
      await settle();
      expect(isStale(images().at(-1))).toBe(true);

      manager.down = false;
      runTimeout();
      await settle();
      expect(isStale(images().at(-1))).toBe(false);
      expect(manager.gets().at(-2).url).toBe(SLOTS_URL);
      expect(manager.held).toHaveLength(1);
    });

    it('refresh aborts the held request and asks at once: never two requests, no error line', async () => {
      await appear(1);
      await settle();
      const held = manager.held[0];
      manager.version = 'kids';
      manager.labels = ['child'];
      controller.refresh(BASE);
      await settle();
      expect(manager.held).not.toContain(held);
      expect(drawn().at(-1)).toEqual([ctx(1), 'child']);
      expect(manager.maxActive).toBe(1);
      expect(manager.held).toHaveLength(1);
      expect(log.mock.calls.flat().filter((line) => line.includes('poll failed'))).toEqual([]);
    });

    it('a press carries the version of the last snapshot; a 409 re-reads unconditionally', async () => {
      await appear(1);
      await settle();
      manager.change('v2', ['b']);
      await settle();
      manager.pressStatus = 409;
      manager.version = 'v3';
      manager.labels = ['fresh'];
      await press(1);
      await settle();
      expect(manager.posts().map((call) => call.url)).toEqual([`${BASE}/claude-wt/slot/1/press?v=v2`]);
      const afterPress = manager.gets().slice(-2);
      expect(afterPress[0]).toMatchObject({ url: WAIT_URL, ifNoneMatch: undefined });
      expect(afterPress[1]).toMatchObject({ url: WAIT_URL, ifNoneMatch: '"v3"' });
      expect(drawn().at(-1)).toEqual([ctx(1), 'fresh']);
      expect(manager.maxActive).toBe(1);
    });

    it('a 409 re-read that brings the same version is no reason to pause: the loop holds again at once', async () => {
      await appear(1);
      await settle();
      manager.pressStatus = 409; // the slots did not change: the manager answers v1 again
      await press(1);
      await settle();
      expect(manager.gets().at(-2)).toMatchObject({ url: WAIT_URL, ifNoneMatch: undefined });
      expect(timeouts.size).toBe(0);
      expect(manager.held).toHaveLength(1);
    });

    it('a refresh that cuts the retry after a failure asks again without wait: the keys come back at once', async () => {
      await appear(1);
      await settle();
      manager.held.splice(0).forEach((entry) => entry.reject(new Error('connect ECONNRESET')));
      await settle();
      manager.fetch.mockImplementationOnce((url, init) => new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }));
      runTimeout();
      await settle();
      const gets = manager.gets().length;
      controller.refresh(BASE);
      await settle();
      // Then a 304 at once, and the loop holds the next one as usual.
      expect(manager.gets().slice(gets).map((call) => call.url)).toEqual([SLOTS_URL, WAIT_URL]);
    });

    it('stops when the keys are gone and starts one loop when a key comes back', async () => {
      await appear(1);
      await settle();
      controller.handle(event('willDisappear', 1));
      await settle();
      expect(manager.held).toHaveLength(0);
      expect(timers.size + timeouts.size).toBe(0);
      await appear(1);
      await settle();
      expect(manager.held).toHaveLength(1);
      expect(manager.maxActive).toBe(1);
      expect(log.mock.calls.flat().filter((line) => line.includes('poll failed'))).toEqual([]);
    });

    it('a manager rolled back to the old version (no sign) is polled every 2 s again', async () => {
      await appear(1);
      await settle();
      manager.long = false;
      manager.version = 'v2';
      manager.labels = ['old'];
      manager.held.splice(0).forEach((entry) => entry.resolve(Response.json(
        { version: 'v2', count: 1, slots: [{ slot: 1, svg: svg('old') }] }, { headers: { etag: '"v2"' } })));
      await settle();
      expect(drawn().at(-1)).toEqual([ctx(1), 'old']);
      expect([...timers.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
      const gets = manager.gets().length;
      await tick();
      expect(manager.gets()).toHaveLength(gets + 1);
      expect(manager.gets().at(-1).url).toBe(SLOTS_URL);
    });

    it('an old manager updated in place (the sign appears) moves to the loop', async () => {
      manager.long = false;
      await appear(1);
      expect(timers.size).toBe(1);
      manager.long = true;
      await tick();
      await settle();
      expect(timers.size).toBe(0);
      expect(manager.gets().at(-1)).toMatchObject({ url: WAIT_URL, ifNoneMatch: '"v1"' });
      expect(manager.held).toHaveLength(1);
    });

    it('a refresh during the retry after a failure aborts it: never two requests at once', async () => {
      await appear(1);
      await settle();
      manager.held.splice(0).forEach((entry) => entry.reject(new Error('connect ECONNRESET')));
      await settle();
      let retry;
      manager.fetch.mockImplementationOnce((url, init) => new Promise((resolve, reject) => {
        retry = { url };
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }));
      runTimeout();
      await settle();
      expect(retry.url).toBe(SLOTS_URL);
      controller.refresh(BASE);
      await settle();
      expect(manager.maxActive).toBe(1);
      expect(manager.held).toHaveLength(1);
    });

    it('a 200 with the sign but without an ETag does not spin: back to every 2 s', async () => {
      manager.fetch.mockImplementation(async () => Response.json(
        { version: 'v1', count: 1, slots: [{ slot: 1, svg: svg('a') }] }, { headers: LONG }));
      await appear(1);
      await settle();
      expect(manager.gets()).toHaveLength(1);
      expect([...timers.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
    });

    it('a refresh next to the 2 s poll aborts the older request: one request per manager', async () => {
      manager.long = false;
      await appear(1);
      let older;
      manager.fetch.mockImplementationOnce((url, init) => new Promise((resolve, reject) => {
        older = init.signal;
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }));
      const slow = tick();
      await settle();
      expect(older.aborted).toBe(false);
      const refreshed = controller.refresh(BASE);
      expect(older.aborted).toBe(true); // at once, not by its own 1.5 s timeout
      await Promise.all([refreshed, slow]);
      expect(log.mock.calls.flat().filter((line) => line.includes('poll failed'))).toEqual([]);
    });

    it('a refresh right after a failed answer is not delayed by the 2 s pause', async () => {
      await appear(1);
      await settle();
      const gets = manager.gets().length;
      // The refresh lands after the failed answer is taken, before the loop pauses:
      // the failure line is written right there.
      log.mockImplementation((line) => {
        if (line.includes('poll failed')) controller.refresh(BASE);
      });
      manager.held.splice(0).forEach((entry) => entry.reject(new Error('connect ECONNRESET')));
      await settle();
      expect(timeouts.size).toBe(0);
      expect(manager.gets().length).toBeGreaterThan(gets);
      expect(manager.held).toHaveLength(1);
    });

    it('a 200 with the same version, quick (If-None-Match lost on the way), pauses 2 s like a quick 304', async () => {
      await appear(1);
      await settle();
      const gets = manager.gets().length;
      manager.held.splice(0).forEach((entry) => entry.resolve(Response.json(
        { version: 'v1', count: 2, slots: [{ slot: 1, svg: svg('a') }, { slot: 2, svg: svg('b') }] },
        { headers: { etag: '"v1"', ...LONG } })));
      await settle();
      expect(manager.gets()).toHaveLength(gets);
      expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
    });

    it('a refresh during the move back to every 2 s polls at once, not on the next tick', async () => {
      await appear(1);
      await settle();
      manager.long = false;
      log.mockImplementation((line) => {
        if (line.includes('version v2')) controller.refresh(BASE);
      });
      manager.version = 'v2';
      manager.labels = ['old'];
      const gets = manager.gets().length;
      manager.held.splice(0).forEach((entry) => entry.resolve(Response.json(
        { version: 'v2', count: 1, slots: [{ slot: 1, svg: svg('old') }] }, { headers: { etag: '"v2"' } })));
      await settle();
      expect(timers.size).toBe(1);
      expect(manager.gets()).toHaveLength(gets + 1);
    });

    it('stopAll aborts the held request', async () => {
      await appear(1);
      await settle();
      controller.stopAll();
      await settle();
      expect(manager.held).toHaveLength(0);
      expect(timers.size + timeouts.size).toBe(0);
    });
  });

  it('an old manager (no sign): one request every 2 s, never with wait', async () => {
    await Promise.all([appear(1), appear(2)]);
    await tick(3);
    expect(manager.gets().map((call) => call.url)).toEqual(Array(4).fill(SLOTS_URL));
    expect([...timers.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
  });
});

describe('claude-wt slot controller: long press opens the more menu', () => {
  let manager, sent, timers, timeouts, clock, log, opened, openStatus, controller;

  beforeEach(() => {
    manager = fakeManager();
    sent = [];
    timers = new Map();
    timeouts = new Map();
    clock = 1_000_000;
    log = vi.fn();
    opened = [];
    openStatus = 200;
    let nextTimer = 1;
    controller = createSlotController({
      actionUuid: ACTION_UUID,
      send: (message) => sent.push(message),
      fetch: (url, init = {}) => {
        manager.calls.push({ method: init.method ?? 'GET', url, ifNoneMatch: init.headers?.['If-None-Match'] });
        return manager.fetch(url, init);
      },
      setInterval: (fn, delay) => {
        timers.set(nextTimer, { fn, delay });
        return nextTimer++;
      },
      clearInterval: (id) => timers.delete(id),
      setTimeout: (fn, delay) => {
        timeouts.set(nextTimer, { fn, delay });
        return nextTimer++;
      },
      clearTimeout: (id) => timeouts.delete(id),
      now: () => clock,
      log,
      openMore: async (press) => {
        opened.push(press);
        return openStatus;
      }
    });
  });

  const appear = (n, settings = { slot: n }) => controller.handle(event('willAppear', n, settings));
  const down = (n) => controller.handle(event('keyDown', n));
  const up = (n) => controller.handle(event('keyUp', n));
  const alerts = () => sent.filter((message) => message.event === 'showAlert');
  /** The held key's timer goes off, as after LONG_PRESS_MS. */
  const holdOut = async () => {
    const pending = [...timeouts.entries()];
    for (const [id, { fn }] of pending) {
      timeouts.delete(id);
      await fn();
    }
  };
  const tick = async () => {
    clock += POLL_INTERVAL_MS;
    await Promise.all([...timers.values()].map(({ fn }) => fn()));
  };

  it('fires while the key is held, with the slot and the version it showed on keyDown', async () => {
    await Promise.all([appear(1), appear(2)]);
    down(2);
    expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([LONG_PRESS_MS]);
    expect(opened).toEqual([]);
    await holdOut();
    expect(opened).toEqual([{ managerUrl: BASE, context: ctx(2), slot: 2, version: 'v1' }]);
    expect(manager.posts()).toEqual([]); // the window is not raised
  });

  it('raises nothing on the release after a long press', async () => {
    await appear(1);
    down(1);
    await holdOut();
    await up(1);
    expect(manager.posts()).toEqual([]);
    expect(opened).toHaveLength(1);
  });

  it('a short press raises the window as before and opens nothing', async () => {
    await appear(1);
    down(1);
    await up(1);
    expect(timeouts.size).toBe(0);
    expect(manager.posts().map((call) => call.url)).toEqual([`${BASE}/claude-wt/slot/1/press?v=v1`]);
    expect(opened).toEqual([]);
    // The next one is a press of its own, not a leftover of a long press.
    down(1);
    await up(1);
    expect(manager.posts()).toHaveLength(2);
  });

  it('sends nothing when the slots changed while the key was held', async () => {
    await appear(1);
    down(1);
    manager.version = 'v2';
    await tick();
    await holdOut();
    expect(opened).toEqual([]);
    expect(log).toHaveBeenCalledWith(`${BASE}: long press of slot 1 dropped: the slots changed while it was held down`);
    // Nor does the release raise the window: the key was held long enough.
    await up(1);
    expect(manager.posts()).toEqual([]);
  });

  it('re-reads the slots at once on 409, unconditionally and without an alert', async () => {
    await appear(1);
    openStatus = 409;
    manager.labels = ['fresh'];
    down(1);
    const gets = manager.gets().length;
    await holdOut();
    expect(manager.gets().slice(gets)).toEqual([{ method: 'GET', url: SLOTS_URL, ifNoneMatch: undefined }]);
    expect(alerts()).toEqual([]);
  });

  it('re-reads the slots at once after the menu opened (200), conditionally, before the next 2 s poll', async () => {
    await Promise.all([appear(1), appear(2)]);
    manager.version = 'kids';
    manager.labels = ['child1', 'child2'];
    down(1);
    const gets = manager.gets().length;
    await holdOut();
    expect(manager.gets().slice(gets)).toEqual([{ method: 'GET', url: SLOTS_URL, ifNoneMatch: '"v1"' }]);
    const images = sent.filter((message) => message.event === 'setImage');
    expect(images.slice(-2).map((message) => [message.context, decode(message).match(/<text>(\w+)</)[1]])).toEqual([
      [ctx(1), 'child1'],
      [ctx(2), 'child2']
    ]);
    // A press of the new row carries its version.
    await up(1);
    await up(2);
    expect(manager.posts().map((call) => call.url)).toEqual([`${BASE}/claude-wt/slot/2/press?v=kids`]);
  });

  it.each([
    ['no answer', null],
    ['an older manager', 404],
    ['a refusal', 500]
  ])('does not re-read the slots after %s', async (_, status) => {
    await appear(1);
    openStatus = status;
    down(1);
    const gets = manager.gets().length;
    await holdOut();
    expect(manager.gets()).toHaveLength(gets);
  });

  it('is not armed on a blank slot or before the first snapshot', async () => {
    manager.down = true;
    await appear(1);
    down(1);
    await appear(3);
    down(3);
    expect(timeouts.size).toBe(0);
  });

  it('is disarmed by the key going away and by stopAll', async () => {
    await Promise.all([appear(1), appear(2)]);
    down(1);
    controller.handle(event('willDisappear', 1));
    down(2);
    controller.stopAll();
    expect(timeouts.size).toBe(0);
    expect(opened).toEqual([]);
  });

  it('does nothing on keyDown without openMore', async () => {
    const plain = createSlotController({
      actionUuid: ACTION_UUID,
      send: () => {},
      fetch: manager.fetch,
      setInterval: () => 1,
      clearInterval: () => {},
      setTimeout: (fn, delay) => {
        timeouts.set('plain', { fn, delay });
        return 'plain';
      }
    });
    await plain.handle(event('willAppear', 1, { slot: 1 }));
    plain.handle(event('keyDown', 1));
    expect(timeouts.size).toBe(0);
  });
});
