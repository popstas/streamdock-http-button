import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LONG_POLL_WAIT_MS, createAnswersController } from './answers.mjs';
import { POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from './poll.mjs';
import { LONG_PRESS_MS } from './hold.mjs';
import { ACTION_UUID, ANSWER_ACTION_UUID, MORE_ACTION_UUID } from './ids.mjs';
import { BLANK_SVG } from './picture.mjs';

const BASE = 'http://127.0.0.1:9722';
const ANSWERS_URL = `${BASE}/claude-wt/answers`;
const ctx = (n) => `zz-ABC.Default.Keypad.${n}.0`;
const BLANK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128"/></svg>';
const svg = (label) => (label ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><text>${label}</text></svg>` : BLANK);
/** One answer of the manager: always four keys, the ones without a label are blank. */
const frame = (version, ...labels) => ({ version, keys: [1, 2, 3, 4].map((key) => ({ key, svg: svg(labels[key - 1]) })) });
/** The same from a manager that knows key 5. */
const frame5 = (version, ...labels) => ({ version, keys: [1, 2, 3, 4, 5].map((key) => ({ key, svg: svg(labels[key - 1]) })) });
const event = (name, n, settings) => ({ event: name, action: ANSWER_ACTION_UUID, context: ctx(n), payload: { settings } });
const decode = (message) => Buffer.from(message.payload.image.split(',')[1], 'base64').toString('utf8');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => ([resolve, reject] = [res, rej]));
  return { promise, resolve, reject };
};
const isResult = (url) => url.includes('/answers/result?');
/** Answer to an accepted press: the next step, which is not typed yet. */
const queued = (...args) => ({ status: 200, body: { ...frame(...args), queued: true } });
/** Answer about what became of a press. */
const outcome = (result, reason) => ({ status: 200, body: { result, reason } });
/** Work in the background has no promise to wait for. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
const frameResponse = (body, headers = {}) => Response.json(body, { headers: { etag: `"${body.version}"`, ...headers } });
/** The sign of a manager that holds `?wait=` requests. */
const LONG = { 'x-answers-wait': '10000' };

/**
 * windows11-manager as the spec describes it. With `long` it is the newer one:
 * every answer about the keys carries the sign, and a request with `?wait=`
 * and the current version is held (`held`) until `change` or `expire`.
 */
function fakeManager() {
  const manager = {
    frame: frame('v1', '1a', '1b'),
    down: false,
    long: false,
    /** Held requests: { url, resolve, reject }. */
    held: [],
    /** Requests about the keys under way now, and the most at once. */
    active: 0,
    maxActive: 0,
    /** A new frame: held requests get it at once. */
    change: (next) => {
      manager.frame = next;
      for (const entry of manager.held.splice(0)) entry.resolve(frameResponse(next, LONG));
    },
    /** `wait` is over: held requests get 304. */
    expire: () => {
      const etag = `"${manager.frame.version}"`;
      for (const entry of manager.held.splice(0)) entry.resolve(new Response(null, { status: 304, headers: { etag, ...LONG } }));
    },
    /** Answer to a press: status and body. */
    press: () => ({ status: 200, body: manager.frame }),
    /** Answer to POST /claude-wt/answers/more: status and body. */
    more: () => ({ status: 200, body: manager.frame }),
    /** What became of a press: status and body, or a whole Response. */
    result: async () => ({ status: 200, body: { result: 'sent' } }),
    calls: [],
    fetch: vi.fn(async (url, init = {}) => {
      if (manager.down) throw new Error('connect ECONNREFUSED');
      if (init.method === 'POST' && url.includes('/answers/more')) {
        const { status, body } = manager.more(url);
        return Response.json(body, { status });
      }
      if (init.method === 'POST') {
        const { status, body } = manager.press();
        return Response.json(body, { status });
      }
      if (isResult(url)) {
        const answer = await manager.result(url);
        return answer instanceof Response ? answer : Response.json(answer.body, { status: answer.status });
      }
      const etag = `"${manager.frame.version}"`;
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
      return frameResponse(manager.frame, sign);
    }),
    gets: () => manager.calls.filter((call) => call.method === 'GET' && !isResult(call.url)),
    results: () => manager.calls.filter((call) => isResult(call.url)),
    posts: () => manager.calls.filter((call) => call.method === 'POST')
  };
  return manager;
}

describe('claude-wt answers controller', () => {
  let manager, sent, timers, timeouts, clock, log, menuChanges, controller;

  beforeEach(() => {
    manager = fakeManager();
    sent = [];
    timers = new Map();
    timeouts = new Map();
    clock = 1_000_000;
    log = vi.fn();
    menuChanges = [];
    let nextTimer = 1;
    controller = createAnswersController({
      actionUuid: ANSWER_ACTION_UUID,
      moreActionUuid: MORE_ACTION_UUID,
      send: (message) => sent.push(message),
      fetch: (url, init = {}) => {
        manager.calls.push({ method: init.method ?? 'GET', url, ifNoneMatch: init.headers?.['If-None-Match'], body: init.body });
        const keysRequest = (init.method ?? 'GET') === 'GET' && !isResult(url);
        if (!keysRequest) return manager.fetch(url, init);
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
      log,
      onMenuChange: (managerUrl, open) => menuChanges.push([managerUrl, open])
    });
  });

  const images = () => sent.filter((message) => message.event === 'setImage');
  const alerts = () => sent.filter((message) => message.event === 'showAlert');
  const label = (message) => decode(message).match(/<text>(\w+)</)?.[1] ?? 'blank';
  const drawn = () => images().map((message) => [message.context, label(message)]);
  /** What the board shows now, by key. */
  const shown = () => Object.fromEntries(images().map((message) => [message.context.split('.')[3], label(message)]));
  const appear = (n, settings = { key: n }) => controller.handle(event('willAppear', n, settings));
  const appearAll = () => Promise.all([1, 2, 3, 4].map((n) => appear(n)));
  const pushDown = (n) => controller.handle(event('keyDown', n));
  const release = (n) => controller.handle(event('keyUp', n));
  const press = (n) => {
    pushDown(n);
    return release(n);
  };
  const tick = async (times = 1) => {
    for (let i = 0; i < times; i++) {
      clock += POLL_INTERVAL_MS;
      await Promise.all([...timers.values()].map(({ fn }) => fn()));
    }
  };
  /** The next request is answered by hand. */
  const holdNext = () => {
    const held = deferred();
    manager.fetch.mockImplementationOnce(() => held.promise);
    return held;
  };

  describe('poll', () => {
    it('serves four keys from one request every 2 s', async () => {
      await appearAll();
      expect(manager.calls).toEqual([{ method: 'GET', url: ANSWERS_URL, ifNoneMatch: undefined, body: undefined }]);
      expect([...timers.values()].map(({ delay }) => delay)).toEqual([2000]);
      expect(drawn()).toEqual([
        [ctx(1), '1a'],
        [ctx(2), '1b'],
        [ctx(3), 'blank'],
        [ctx(4), 'blank']
      ]);
    });

    it('asks with If-None-Match and redraws nothing on 304', async () => {
      await appearAll();
      await tick(2);
      expect(manager.gets().map((call) => call.ifNoneMatch)).toEqual([undefined, '"v1"', '"v1"']);
      expect(images()).toHaveLength(4);
    });

    it('calls setImage only for the keys whose picture changed', async () => {
      await appearAll();
      sent.length = 0;
      manager.frame = frame('v2', '1a', '1b', '1c');
      await tick();
      expect(drawn()).toEqual([[ctx(3), '1c']]);
    });

    it('runs only while a key is visible, and a key that comes back is drawn from memory', async () => {
      await appear(1);
      controller.handle(event('willDisappear', 1));
      expect(timers.size).toBe(0);
      expect(controller.size()).toBe(0);

      sent.length = 0;
      const held = holdNext();
      const pending = appear(1);
      expect(drawn()).toEqual([[ctx(1), '1a']]); // before any answer
      held.resolve(new Response(null, { status: 304 }));
      await pending;
      expect(manager.gets().at(-1).ifNoneMatch).toBe('"v1"');
      expect(images()).toHaveLength(1);
    });

    it('ignores a late answer for keys that are gone', async () => {
      const held = holdNext();
      const pending = appear(1);
      controller.handle(event('willDisappear', 1));
      held.resolve(frameResponse(frame('v1', 'late')));
      await pending;
      expect(sent).toEqual([]);
    });

    it('is separate for every manager address, and follows a changed one', async () => {
      await Promise.all([appear(1), appear(2, { key: 2, managerUrl: 'http://other:1/' })]);
      expect(manager.gets().map((call) => call.url)).toEqual([ANSWERS_URL, 'http://other:1/claude-wt/answers']);
      expect(timers.size).toBe(2);

      await controller.handle(event('didReceiveSettings', 2, { key: 2 }));
      expect(timers.size).toBe(1);
    });

    it('redraws at once when the number of a key changes', async () => {
      await appear(1);
      await controller.handle(event('didReceiveSettings', 1, { key: 2 }));
      expect(drawn().at(-1)).toEqual([ctx(1), '1b']);
    });

    it('ignores other actions, unknown keys and messages without a context', async () => {
      await controller.handle({ ...event('willAppear', 1, {}), action: ACTION_UUID });
      await controller.handle(event('didReceiveSettings', 1, { key: 1 }));
      await controller.handle(event('keyUp', 1));
      await controller.handle({ event: 'deviceDidConnect' });
      expect(manager.calls).toEqual([]);
      expect(timers.size).toBe(0);
    });

    it('stopAll leaves no timers', async () => {
      await appear(1);
      controller.stopAll();
      expect(timers.size).toBe(0);
      expect(controller.size()).toBe(0);
    });
  });

  describe('press (keyUp)', () => {
    it('carries the key number and the current version, without a body', async () => {
      await appearAll();
      manager.frame = frame('v 2&x', '1a', '1b');
      await tick();
      await press(2);
      expect(manager.posts()).toEqual([
        { method: 'POST', url: `${BASE}/claude-wt/answers/2/press?v=v%202%26x`, ifNoneMatch: undefined, body: undefined }
      ]);
      expect(alerts()).toEqual([]);
    });

    it('is not sent on keyDown, for a blank key or before the first answer of the manager', async () => {
      const held = holdNext();
      const pending = appearAll();
      await press(1);
      held.resolve(frameResponse(manager.frame));
      await pending;

      await controller.handle(event('keyDown', 1));
      await press(3);
      expect(manager.posts()).toEqual([]);
      expect(alerts()).toEqual([]);
    });

    it('draws the keys of the answer at once, and the next press carries their version', async () => {
      await appearAll();
      sent.length = 0;
      const gets = manager.gets().length;
      manager.press = () => ({ status: 200, body: frame('v2', '2a', '2b', '2c') });
      await press(1);
      expect(drawn()).toEqual([
        [ctx(1), '2a'],
        [ctx(2), '2b'],
        [ctx(3), '2c']
      ]);
      expect(manager.gets()).toHaveLength(gets);
      await press(3);
      expect(manager.posts().at(-1).url).toBe(`${BASE}/claude-wt/answers/3/press?v=v2`);
    });

    it.each([
      ['200', 200, {}, 0],
      ['409 without a reason', 409, {}, 0],
      ['409 with a reason', 409, { reason: 'the window changed' }, 1],
      ['500 with a reason', 500, { reason: 'not clear' }, 1],
      ['500 without a reason', 500, {}, 1]
    ])('draws the keys of a %s answer and alerts only when something went wrong', async (_name, status, extra, alerted) => {
      await appearAll();
      manager.press = () => ({ status, body: { ...frame('v2', 'x', 'y'), ...extra } });
      await press(2);
      expect(shown()).toEqual({ 1: 'x', 2: 'y', 3: 'blank', 4: 'blank' });
      expect(alerts()).toEqual(Array(alerted).fill({ event: 'showAlert', context: ctx(2) }));
    });

    it.each([
      ['no version', () => Response.json({ keys: frame('v2', 'x').keys })],
      ['no keys', () => Response.json({ version: 'v2' })],
      ['a missing key', () => Response.json({ version: 'v2', keys: frame('v2', 'x').keys.slice(1) })],
      ['an empty picture', () => Response.json({ version: 'v2', keys: frame('v2').keys.map((item) => ({ ...item, svg: '' })) })],
      ['not JSON', () => new Response('nope')],
      ['null', () => Response.json(null)],
      ['403', () => Response.json({ error: 'forbidden' }, { status: 403 })],
      ['409 without keys', () => Response.json({}, { status: 409 })]
    ])('alerts and keeps the pictures when the answer is unreadable: %s', async (_name, answer) => {
      await appearAll();
      const before = images().length;
      manager.fetch.mockImplementationOnce(async () => answer());
      await press(1);
      expect(alerts()).toEqual([{ event: 'showAlert', context: ctx(1) }]);
      expect(images()).toHaveLength(before);
      await press(1);
      expect(manager.posts().at(-1).url).toContain('?v=v1');
    });

    it('logs the time from the press to setImage', async () => {
      await appearAll();
      log.mockClear();
      manager.press = () => {
        clock += 120;
        return { status: 409, body: { ...frame('v2', 'x', '1b'), reason: 'the window changed' } };
      };
      await press(2);
      expect(log.mock.calls).toEqual([
        [`${BASE}: press of key 2 answered 409 (the window changed), setImage for keys: 1 in 120 ms`]
      ]);
    });

    it('gives polls 1.5 s and presses 10 s', async () => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      await appear(1);
      await press(1);
      expect(timeout.mock.calls).toEqual([[1500], [10000]]);
      timeout.mockRestore();
    });
  });

  describe('a key that changes while it is held down', () => {
    const dropped = () => log.mock.calls.filter(([line]) => line.includes('press of key 1 dropped'));

    it('is not sent when the answer to the previous press made it Enter', async () => {
      await appearAll();
      const held = holdNext();
      const first = press(1);
      pushDown(1);
      held.resolve(Response.json(frame('v2', 'Enter')));
      await first;
      expect(shown()[1]).toBe('Enter');
      await release(1);
      expect(manager.posts()).toHaveLength(1);
      expect(dropped()).toHaveLength(1);
      expect(alerts()).toEqual([]);

      await press(1); // a push that began on Enter is meant
      expect(manager.posts().at(-1).url).toContain('/answers/1/press?v=v2');
    });

    it.each([
      ['Enter', frame('v2', 'Enter')],
      ['the same option of another question', frame('v2', '1a', '1b')]
    ])('is not sent when a poll made it %s', async (_name, next) => {
      await appearAll();
      pushDown(1);
      manager.frame = next;
      await tick();
      await release(1);
      expect(manager.posts()).toEqual([]);
      expect(dropped()).toHaveLength(1);
    });

    it('is not sent when it was blank and came back with the same version', async () => {
      await appearAll();
      manager.down = true;
      await tick(5);
      pushDown(1);
      manager.down = false;
      await tick();
      expect(shown()[1]).toBe('1a');
      await release(1);
      expect(manager.posts()).toEqual([]);
    });

    it('is sent when polls changed nothing', async () => {
      await appearAll();
      pushDown(1);
      await tick(2);
      await release(1);
      expect(manager.posts()).toHaveLength(1);
    });

    it('needs a keyDown of its own for every keyUp', async () => {
      await appearAll();
      await release(1); // e.g. pushed on another profile
      expect(manager.posts()).toEqual([]);
      await press(1);
      await release(1);
      expect(manager.posts()).toHaveLength(1);
    });

    it.each([
      ['comes back', 'willAppear'],
      ['gets new settings', 'didReceiveSettings']
    ])('forgets the keyDown when it %s', async (_name, name) => {
      await appearAll();
      pushDown(1);
      await controller.handle(event(name, 1, { key: 1 }));
      await release(1);
      expect(manager.posts()).toEqual([]);
    });
  });

  describe('long press (held for LONG_PRESS_MS)', () => {
    const pressUrl = (key, version, hold = false) => `${ANSWERS_URL}/${key}/press?v=${version}${hold ? '&hold=1' : ''}`;
    /** The held key's timer goes off, as after LONG_PRESS_MS. */
    const holdOut = async () => {
      for (const [id, { fn }] of [...timeouts.entries()]) {
        timeouts.delete(id);
        await fn();
      }
    };

    it('is sent while the key is held, with hold=1 and the version it showed on keyDown', async () => {
      await appearAll();
      manager.press = () => queued('v2', '2a', '2b');
      pushDown(2);
      expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([LONG_PRESS_MS]);
      expect(manager.posts()).toEqual([]);
      await holdOut();
      expect(manager.posts().map((call) => call.url)).toEqual([pressUrl(2, 'v1', true)]);
      // The answer is drawn at once, as after a short press.
      expect(shown()).toEqual({ 1: '2a', 2: '2b', 3: 'blank', 4: 'blank' });
      await settle();
      expect(log).toHaveBeenCalledWith(`${BASE}: long press of key 2 shown in 0 ms, setImage for keys: 1, 2`);
      expect(log).toHaveBeenCalledWith(`${BASE}: long press of key 2 sent in 0 ms`);
    });

    it('sends nothing on the release after it', async () => {
      await appearAll();
      pushDown(1);
      await holdOut();
      await release(1);
      expect(manager.posts().map((call) => call.url)).toEqual([pressUrl(1, 'v1', true)]);
      // Quietly: the release is not a press without a keyDown.
      expect(log.mock.calls.filter(([line]) => line.includes('dropped'))).toEqual([]);
      // The next one is a press of its own, not a leftover of the long press.
      await press(1);
      expect(manager.posts().map((call) => call.url)).toEqual([pressUrl(1, 'v1', true), pressUrl(1, 'v1')]);
    });

    it('a short press is sent on keyUp as before, without hold, and disarms the timer', async () => {
      await appearAll();
      await press(1);
      expect(timeouts.size).toBe(0);
      expect(manager.posts().map((call) => call.url)).toEqual([pressUrl(1, 'v1')]);
    });

    it.each([
      ['Enter', frame('v2', 'Enter')],
      ['the same option of another question', frame('v2', '1a', '1b')]
    ])('is not sent when a poll made the key %s while it was held, nor is the release', async (_name, next) => {
      await appearAll();
      pushDown(1);
      manager.frame = next;
      await tick();
      await holdOut();
      expect(manager.posts()).toEqual([]);
      expect(log).toHaveBeenCalledWith(`${BASE}: long press of key 1 dropped: the key changed while it was held down`);
      await release(1);
      expect(manager.posts()).toEqual([]);
    });

    it('is dropped while another press of the manager waits for its answer', async () => {
      await appearAll();
      const held = holdNext();
      const first = press(2);
      pushDown(1);
      await holdOut();
      expect(log).toHaveBeenCalledWith(`${BASE}: long press of key 1 dropped: the previous press is not answered yet`);
      held.resolve(Response.json(frame('v1', '1a', '1b')));
      await first;
      await release(1);
      expect(manager.posts().map((call) => call.url)).toEqual([pressUrl(2, 'v1')]);
    });

    it('an older manager that ignores hold answers as to a short press, and that is drawn as usual', async () => {
      await appearAll();
      // No `queued`: typed already, as by a manager that knows no results.
      manager.press = () => ({ status: 200, body: frame('v2', 'Enter') });
      pushDown(1);
      await holdOut();
      await release(1);
      expect(manager.posts().map((call) => call.url)).toEqual([pressUrl(1, 'v1', true)]);
      expect(shown()[1]).toBe('Enter');
      expect(manager.results()).toEqual([]);
      expect(alerts()).toEqual([]);
    });

    it('is not armed on a blank key or before the first answer of the manager', async () => {
      const held = holdNext();
      const pending = appearAll();
      pushDown(1);
      expect(timeouts.size).toBe(0);
      held.resolve(frameResponse(manager.frame));
      await pending;
      pushDown(3);
      expect(timeouts.size).toBe(0);
    });

    it.each([
      ['goes away', (n) => controller.handle(event('willDisappear', n))],
      ['gets new settings', (n) => controller.handle(event('didReceiveSettings', n, { key: n }))],
      ['is stopped', () => controller.stopAll()]
    ])('is disarmed when the key %s', async (_name, action) => {
      await appearAll();
      pushDown(1);
      await action(1);
      expect(timeouts.size).toBe(0);
      expect(manager.posts()).toEqual([]);
    });

    it('sends nothing for a key that came back as another one while held', async () => {
      await appearAll();
      pushDown(1);
      await appear(1);
      await holdOut();
      expect(manager.posts()).toEqual([]);
    });
  });

  describe('one press at a time', () => {
    it('drops a second press on any key of the manager until the first is answered', async () => {
      await appearAll();
      const held = holdNext();
      const first = press(1);
      const second = press(2); // in the same tick, before the first one gets anywhere
      const third = press(1);
      await Promise.all([second, third]);
      expect(manager.posts()).toHaveLength(1);

      held.resolve(Response.json(frame('v2', '2a', '2b')));
      await first;
      expect(manager.posts()).toHaveLength(1); // dropped, not queued
      expect(alerts()).toEqual([]);

      await press(2);
      expect(manager.posts()).toHaveLength(2);
      expect(manager.posts()[1].url).toContain('/answers/2/press?v=v2');
    });

    it('does not hold back the keys of another manager', async () => {
      await Promise.all([appear(1), appear(2, { key: 2, managerUrl: 'http://other:1' })]);
      const held = holdNext();
      const first = press(1);
      await press(2);
      expect(manager.posts().map((call) => new URL(call.url).host)).toEqual(['127.0.0.1:9722', 'other:1']);
      held.resolve(Response.json(frame('v2', '2a')));
      await first;
    });

    it('works again after a timeout, with an alert', async () => {
      await appearAll();
      const held = holdNext();
      const first = press(1);
      held.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      await first;
      expect(alerts()).toEqual([{ event: 'showAlert', context: ctx(1) }]);
      expect(shown()).toMatchObject({ 1: '1a', 2: '1b' });

      await press(1);
      expect(manager.posts()).toHaveLength(2);
    });

    it('works again after an unreadable answer', async () => {
      await appearAll();
      manager.fetch.mockImplementationOnce(async () => new Response('nope'));
      await press(1);
      await press(1);
      expect(manager.posts()).toHaveLength(2);
    });
  });

  describe('a poll older than the answer to a press', () => {
    const NEXT = { 1: '2a', 2: '2b', 3: '2c', 4: 'blank' };
    const outcomes = [
      ['the previous question', (poll) => poll.resolve(frameResponse(frame('v1', '1a', '1b')))],
      ['a version of its own', (poll) => poll.resolve(frameResponse(frame('v1-busy', '1a', '1b')))],
      ['304', (poll) => poll.resolve(new Response(null, { status: 304 }))],
      ['an error', (poll) => poll.reject(new Error('connect ECONNRESET'))]
    ];
    const pressAnswer = { status: 200, body: frame('v2', '2a', '2b', '2c') };

    const expectNextQuestion = async () => {
      expect(shown()).toEqual(NEXT);
      // The ETag of the old poll is not for this picture: it must not bring a 304.
      manager.frame = pressAnswer.body;
      await tick();
      expect(manager.gets().at(-1).ifNoneMatch).toBeUndefined();
      expect(shown()).toEqual(NEXT);
      await press(3);
      expect(manager.posts().at(-1).url).toContain('/answers/3/press?v=v2');
    };

    it.each(outcomes)('started before the press and ended after it with %s', async (_name, finish) => {
      await appearAll();
      const poll = holdNext();
      const polling = tick();
      manager.press = () => pressAnswer;
      await press(1);
      clock += 60_000; // an error now would be past the silence limit
      finish(poll);
      await polling;
      await expectNextQuestion();
    });

    it.each(outcomes)('started during the press and ended after it with %s', async (_name, finish) => {
      await appearAll();
      const post = holdNext();
      const pressing = press(1);
      const poll = holdNext();
      const polling = tick();
      post.resolve(Response.json(pressAnswer.body));
      await pressing;
      clock += 60_000;
      finish(poll);
      await polling;
      await expectNextQuestion();
    });

    it.each([409, 500])('does not bring the old keys back after a %i with keys either', async (status) => {
      await appearAll();
      const post = holdNext();
      const pressing = press(1);
      const poll = holdNext();
      const polling = tick();
      post.resolve(Response.json(frame('v2', '2a', '2b', '2c'), { status }));
      await pressing;
      poll.resolve(frameResponse(frame('v1', '1a', '1b')));
      await polling;
      await expectNextQuestion();
    });

    it('does not stop the polls that follow', async () => {
      await appearAll();
      manager.press = () => pressAnswer;
      await press(1);
      manager.frame = frame('v3');
      await tick();
      expect(shown()).toEqual({ 1: 'blank', 2: 'blank', 3: 'blank', 4: 'blank' });
    });
  });

  describe('an accepted press', () => {
    const resultUrl = (version) => `${ANSWERS_URL}/result?v=${version}`;
    const pressUrl = (key, version) => `${ANSWERS_URL}/${key}/press?v=${version}`;
    const lines = () => log.mock.calls.map(([line]) => line);
    const logged = (text) => vi.waitFor(() => expect(lines().join('\n')).toContain(text), { interval: 1 });
    /** The log line comes first, then the alert and the poll. */
    const finished = async (text = 'rolled back in') => {
      await logged(text);
      await settle();
    };
    /** Results are given by hand, by the version of the press. */
    const holdResults = (...versions) => {
      const held = Object.fromEntries(versions.map((version) => [version, deferred()]));
      manager.result = (url) => held[new URL(url).searchParams.get('v')].promise;
      return held;
    };
    /** Answers to the next presses, in order. */
    const answerPresses = (...answers) => {
      manager.press = () => answers.shift();
    };
    const disappear = (...numbers) => numbers.forEach((n) => controller.handle(event('willDisappear', n)));
    const BACK = frame('v1-back', '1a', '1b');
    const BACK_SHOWN = { 1: '1a', 2: '1b', 3: 'blank', 4: 'blank' };

    it('draws the next step and takes presses before the result', async () => {
      await appearAll();
      const results = holdResults('v1', 'v2');
      answerPresses(queued('v2', '2a', '2b'), queued('v3', 'Enter'));
      await press(1);
      expect(shown()).toEqual({ 1: '2a', 2: '2b', 3: 'blank', 4: 'blank' });
      await press(1);
      expect(shown()).toEqual({ 1: 'Enter', 2: 'blank', 3: 'blank', 4: 'blank' });
      expect(manager.posts().map((call) => call.url)).toEqual([pressUrl(1, 'v1'), pressUrl(1, 'v2')]);

      results.v1.resolve(outcome('sent'));
      results.v2.resolve(outcome('sent'));
      await settle();
      expect(manager.results().map((call) => call.url)).toEqual([resultUrl('v1'), resultUrl('v2')]);
    });

    it('sent: one log line, no alert, no extra poll', async () => {
      await appearAll();
      log.mockClear();
      const gets = manager.gets().length;
      manager.press = () => {
        clock += 12;
        return queued('v2', '2a', '2b');
      };
      manager.result = async () => {
        clock += 138;
        // Nothing but the result counts here.
        return { status: 200, body: { result: 'sent', ...frame('v9', 'old') } };
      };
      await press(1);
      await finished('sent in');
      expect(lines()).toEqual([
        `${BASE}: press of key 1 shown in 12 ms, setImage for keys: 1, 2`,
        `${BASE}: press of key 1 sent in 150 ms`
      ]);
      expect(alerts()).toEqual([]);
      expect(manager.gets()).toHaveLength(gets);
      expect(shown()).toMatchObject({ 1: '2a', 2: '2b' });
    });

    it.each([
      ['refused', 'the window changed'],
      ['unclear', 'look at the input']
    ])('%s: alert on the pressed key and one poll, which brings the keys', async (result, reason) => {
      await appearAll();
      const gets = manager.gets().length;
      const results = holdResults('v1');
      answerPresses(queued('v2', '2a', '2b'), { status: 409, body: BACK });
      await press(2);
      manager.frame = BACK;
      const poll = holdNext();
      results.v1.resolve({ status: 200, body: { result, reason, ...frame('v9', 'old') } });
      await finished();
      expect(alerts()).toEqual([{ event: 'showAlert', context: ctx(2) }]);
      expect(manager.gets()).toHaveLength(gets + 1);
      expect(shown()).toMatchObject({ 1: '2a', 2: '2b' }); // keys of the result are not taken

      poll.resolve(frameResponse(BACK));
      await settle();
      expect(shown()).toEqual(BACK_SHOWN);
      expect(manager.gets()).toHaveLength(gets + 1);
      await press(1);
      expect(manager.posts().at(-1).url).toBe(pressUrl(1, 'v1-back'));
      expect(alerts()).toHaveLength(1);
    });

    it('dropped: no alert, one poll', async () => {
      await appearAll();
      const gets = manager.gets().length;
      answerPresses(queued('v2', '2a', '2b'));
      manager.result = async () => {
        manager.frame = BACK;
        return outcome('dropped');
      };
      await press(1);
      await finished();
      expect(alerts()).toEqual([]);
      expect(manager.gets()).toHaveLength(gets + 1);
      expect(shown()).toEqual(BACK_SHOWN);
    });

    it.each([
      ['404', 'unknown press', () => Response.json({ error: 'Unknown press' }, { status: 404 })],
      ['403', 'answered 403', () => Response.json({ error: 'Forbidden' }, { status: 403 })],
      ['500 that says sent', 'answered 500', () => Response.json({ result: 'sent' }, { status: 500 })],
      ['202 that says sent', 'answered 202', () => Response.json({ result: 'sent' }, { status: 202 })],
      ['not JSON', 'is not valid JSON', () => new Response('nope')],
      ['null', 'unexpected answer about the press', () => Response.json(null)],
      ['no result in it', 'unexpected answer about the press', () => Response.json(frame('v9', 'old'))],
      ['a result nobody knows', 'unexpected answer about the press', () => Response.json({ result: 'typed' })],
      ['network error', 'connect ECONNREFUSED', () => Promise.reject(new Error('connect ECONNREFUSED'))],
      ['timeout', 'aborted due to timeout', () => Promise.reject(new DOMException('aborted due to timeout', 'TimeoutError'))],
      [
        'connection lost in the body',
        'terminated',
        () => new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError('terminated')) }))
      ]
    ])('no result (%s): alert and one poll', async (_name, text, answer) => {
      await appearAll();
      log.mockClear();
      const gets = manager.gets().length;
      manager.press = () => {
        clock += 12;
        return queued('v2', '2a', '2b');
      };
      manager.result = async () => {
        clock += 138;
        manager.frame = BACK;
        return answer();
      };
      await press(1);
      await finished();
      expect(lines()[1].startsWith(`${BASE}: press of key 1 rolled back in 150 ms: no result (`)).toBe(true);
      expect(lines()[1].endsWith(`${text})`)).toBe(true);
      expect(alerts()).toEqual([{ event: 'showAlert', context: ctx(1) }]);
      expect(manager.gets()).toHaveLength(gets + 1);
      expect(manager.results()).toHaveLength(1);
      expect(shown()).toEqual(BACK_SHOWN);
    });

    it.each([
      ['refused (the window changed)', outcome('refused', 'the window changed')],
      ['unclear (look at the input)', outcome('unclear', 'look at the input')],
      ['refused', outcome('refused', { toString: null })], // a reason that is not a text is left out
      ['dropped', outcome('dropped')],
      ['no result (unknown press)', { status: 404, body: { error: 'Unknown press' } }]
    ])('logs a rollback with its time: %s', async (text, answer) => {
      await appearAll();
      log.mockClear();
      manager.press = () => {
        clock += 12;
        return queued('v2', '1a', '1b');
      };
      manager.result = async () => {
        clock += 138;
        manager.frame = BACK;
        return answer;
      };
      await press(1);
      await finished();
      expect(lines()).toEqual([
        `${BASE}: press of key 1 shown in 12 ms, setImage for keys: none`,
        `${BASE}: press of key 1 rolled back in 150 ms: ${text}`,
        `${BASE}: answers version v1-back, setImage for keys: none`
      ]);
    });

    it('logs every press with its own key and start time', async () => {
      await appearAll();
      log.mockClear();
      const results = holdResults('v1', 'v2');
      answerPresses(queued('v2', '2a', '2b'), queued('v3', 'Enter'));
      await press(1);
      clock += 100;
      await press(2);
      clock += 50;
      results.v2.resolve(outcome('sent'));
      await logged('key 2 sent');
      clock += 20;
      results.v1.resolve(outcome('sent'));
      await logged('key 1 sent');
      expect(lines().slice(2)).toEqual([`${BASE}: press of key 2 sent in 50 ms`, `${BASE}: press of key 1 sent in 170 ms`]);
    });

    describe('a rollback during another press', () => {
      const endings = [
        ['the old step', (post) => post.resolve(Response.json(queued('v4', '4a', '4b').body))],
        ['a 409 with the old step', (post) => post.resolve(Response.json(frame('v3', '3a', '3b'), { status: 409 }))],
        ['an error', (post) => post.reject(new Error('connect ECONNRESET'))]
      ];

      it.each(endings)('polls once after that press, answered with %s', async (_name, finish) => {
        await appearAll();
        const results = holdResults('v1', 'v2', 'v3');
        answerPresses(queued('v2', '2a', '2b'), queued('v3', '3a', '3b'));
        await press(1);
        await press(1);
        const gets = manager.gets().length;
        const post = holdNext();
        const pressing = press(2);

        manager.frame = BACK;
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished('rolled back in 0 ms: refused');
        results.v2.resolve(outcome('dropped'));
        await finished('rolled back in 0 ms: dropped');
        expect(alerts()).toEqual([{ event: 'showAlert', context: ctx(1) }]);
        expect(manager.gets()).toHaveLength(gets); // not yet

        finish(post);
        await pressing;
        await settle();
        expect(manager.gets()).toHaveLength(gets + 1); // two results, one poll
        expect(shown()).toEqual(BACK_SHOWN);

        // The poll is not owed any more, and the next press goes by its keys.
        answerPresses({ status: 409, body: BACK });
        await press(1);
        await settle();
        expect(manager.posts().at(-1).url).toBe(pressUrl(1, 'v1-back'));
        expect(manager.gets()).toHaveLength(gets + 1);

        results.v3.resolve(outcome('dropped'));
        await settle();
      });

      it('polls again when that press turns out to be dropped', async () => {
        await appearAll();
        const results = holdResults('v1', 'v2');
        answerPresses(queued('v2', '2a', '2b'));
        await press(1);
        const gets = manager.gets().length;
        const post = holdNext();
        const pressing = press(1);
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished();
        post.resolve(Response.json(queued('v3', '3a').body));
        await pressing;
        await settle();
        expect(manager.gets()).toHaveLength(gets + 1);

        manager.frame = BACK;
        results.v2.resolve(outcome('dropped'));
        await finished(': dropped');
        expect(manager.gets()).toHaveLength(gets + 2);
        expect(shown()).toEqual(BACK_SHOWN);
      });

      describe('that comes while all keys are gone', () => {
        const OLD = frame('v3', '3a', '3b');

        /** The second press waits for its answer, and the first one is refused when no key is visible. */
        const rollBackWithoutKeys = async () => {
          await appearAll();
          const results = holdResults('v1', 'v2');
          answerPresses(queued('v2', '2a', '2b'));
          await press(1);
          const post = holdNext();
          const pressing = press(2);
          disappear(1, 2, 3, 4);
          const gets = manager.gets().length;
          manager.frame = BACK;
          results.v1.resolve(outcome('refused', 'the window changed'));
          await finished();
          expect(manager.gets()).toHaveLength(gets);
          return { post, pressing };
        };

        it.each([
          ['a 409 with the old step', () => Response.json(OLD, { status: 409 })],
          ['the old step', () => Response.json({ ...OLD, queued: true })]
        ])('polls once after that press when they are back by then, answered with %s', async (_name, answer) => {
          const { post, pressing } = await rollBackWithoutKeys();
          await appearAll(); // has a poll of its own, older than the answer to the press
          expect(shown()).toEqual(BACK_SHOWN);

          const gets = manager.gets().length;
          sent.length = 0;
          post.resolve(answer());
          await pressing;
          await settle();
          expect(manager.gets()).toHaveLength(gets + 1);
          // The answer to the press brings the old step, and the poll replaces it.
          expect(drawn()).toEqual([
            [ctx(1), '3a'],
            [ctx(2), '3b'],
            [ctx(1), '1a'],
            [ctx(2), '1b']
          ]);
        });

        it('does not poll after that press when they are not back', async () => {
          const { post, pressing } = await rollBackWithoutKeys();
          const gets = manager.gets().length;
          post.resolve(Response.json(OLD, { status: 409 }));
          await pressing;
          await settle();
          expect(manager.gets()).toHaveLength(gets);

          // Coming back later brings only the usual poll: nothing is owed any more.
          await appearAll();
          await settle();
          expect(manager.gets()).toHaveLength(gets + 1);
          expect(shown()).toEqual(BACK_SHOWN);
        });
      });
    });

    describe('a poll started before the rollback does not bring the old step back', () => {
      const OLD = frame('v2', '2a', '2b');
      const expectRolledBack = async () => {
        expect(shown()).toEqual(BACK_SHOWN);
        await tick();
        expect(manager.gets().at(-1).ifNoneMatch).toBe('"v1-back"');
        await press(1);
        expect(manager.posts().at(-1).url).toBe(pressUrl(1, 'v1-back'));
      };

      it('when no press waits for its answer', async () => {
        await appearAll();
        const results = holdResults('v1');
        answerPresses(queued('v2', '2a', '2b'), { status: 200, body: BACK });
        await press(1);
        const poll = holdNext();
        const polling = tick();
        manager.frame = BACK;
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished();
        poll.resolve(frameResponse(OLD));
        await polling;
        await expectRolledBack();
      });

      it('when it started during another press', async () => {
        await appearAll();
        const results = holdResults('v1');
        answerPresses(queued('v2', '2a', '2b'), { status: 200, body: BACK });
        await press(1);
        const post = holdNext();
        const pressing = press(1);
        const poll = holdNext();
        const polling = tick();
        manager.frame = BACK;
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished();
        post.resolve(Response.json(OLD, { status: 409 }));
        await pressing;
        await settle();
        poll.resolve(frameResponse(OLD));
        await polling;
        await expectRolledBack();
      });
    });

    it('an old manager without queued works as before', async () => {
      await appearAll();
      log.mockClear();
      manager.press = () => {
        clock += 120;
        return { status: 200, body: frame('v2', '2a', '2b') };
      };
      await press(1);
      await settle();
      expect(lines()).toEqual([`${BASE}: press of key 1 answered 200, setImage for keys: 1, 2 in 120 ms`]);
      expect(manager.results()).toEqual([]);
    });

    it.each([
      ['409', { status: 409, body: frame('v2', '2a') }],
      ['409 with a reason', { status: 409, body: { ...frame('v2', '2a'), reason: 'the window changed' } }],
      ['409 that says queued', { ...queued('v2', '2a'), status: 409 }],
      ['500', { status: 500, body: { error: 'Internal error' } }],
      ['403', { status: 403, body: { error: 'Forbidden' } }]
    ])('%s asks for no result', async (_name, answer) => {
      await appearAll();
      const gets = manager.gets().length;
      answerPresses(answer);
      await press(1);
      await settle();
      expect(manager.results()).toEqual([]);
      expect(manager.gets()).toHaveLength(gets);
      expect(manager.posts()).toHaveLength(1);
    });

    describe('a key that is gone gets no alert', () => {
      it('and the rest are polled', async () => {
        await appearAll();
        const results = holdResults('v1');
        answerPresses(queued('v2', '2a', '2b'));
        await press(1);
        disappear(1);
        const gets = manager.gets().length;
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished();
        expect(alerts()).toEqual([]);
        expect(manager.gets()).toHaveLength(gets + 1);
      });

      it('without visible keys there is no poll', async () => {
        await appearAll();
        const results = holdResults('v1');
        answerPresses(queued('v2', '2a', '2b'));
        await press(1);
        disappear(1, 2, 3, 4);
        const gets = manager.gets().length;
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished();
        expect(alerts()).toEqual([]);
        expect(manager.gets()).toHaveLength(gets);
      });

      it('without visible keys there is no poll after another press either', async () => {
        await appearAll();
        const results = holdResults('v1');
        answerPresses(queued('v2', '2a', '2b'));
        await press(1);
        const post = holdNext();
        const pressing = press(1);
        const gets = manager.gets().length;
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished();
        disappear(1, 2, 3, 4);
        post.resolve(Response.json(frame('v3', '3a'), { status: 409 }));
        await pressing;
        await settle();
        expect(manager.gets()).toHaveLength(gets);
      });
    });

    describe('a key pushed before the step changed and released after is not sent', () => {
      const expectDropped = () => {
        expect(lines()).toContain(`${BASE}: press of key 1 dropped: the key changed while it was held down`);
      };

      it('when the next step is shown', async () => {
        await appearAll();
        const post = holdNext();
        const pressing = press(1);
        pushDown(1);
        post.resolve(Response.json(queued('v2', 'Enter').body));
        await pressing;
        await release(1);
        await settle();
        expect(manager.posts()).toHaveLength(1);
        expectDropped();
      });

      it.each([
        ['another question', BACK],
        ['the same picture', frame('v2-back', '2a', '2b')]
      ])('when the rollback shows %s', async (_name, back) => {
        await appearAll();
        const results = holdResults('v1');
        answerPresses(queued('v2', '2a', '2b'));
        await press(1);
        pushDown(1);
        manager.frame = back;
        results.v1.resolve(outcome('refused', 'the window changed'));
        await finished();
        await release(1);
        expect(manager.posts()).toHaveLength(1);
        expectDropped();
      });
    });

    it('logs a press dropped while the previous one is not answered', async () => {
      await appearAll();
      log.mockClear();
      const post = holdNext();
      const pressing = press(1);
      await press(2);
      expect(lines()).toEqual([`${BASE}: press of key 2 dropped: the previous press is not answered yet`]);
      expect(manager.posts()).toHaveLength(1);
      post.resolve(Response.json(frame('v2', '2a')));
      await pressing;
    });

    it('gives the result 10 s', async () => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      manager.frame = frame('v 1&x', '1a');
      await appear(1);
      answerPresses(queued('v2', '2a'));
      await press(1);
      await finished('sent in');
      expect(timeout.mock.calls).toEqual([[1500], [10000], [10000]]);
      const [url, init] = manager.fetch.mock.calls.at(-1);
      expect(url).toBe(resultUrl('v%201%26x'));
      expect(init).toEqual({ signal: timeout.mock.results[2].value, cache: 'no-store' });
      timeout.mockRestore();
    });
  });

  describe('silent manager', () => {
    it('blanks the keys when a slot would get its stale mark, and sends no press', async () => {
      await appearAll();
      manager.down = true;
      await tick(4);
      expect(shown()).toMatchObject({ 1: '1a', 2: '1b' });
      sent.length = 0;
      await tick(3);
      expect(drawn()).toEqual([
        [ctx(1), 'blank'],
        [ctx(2), 'blank'],
        [ctx(3), 'blank'],
        [ctx(4), 'blank']
      ]);
      expect(images().map(decode)).toEqual(Array(4).fill(BLANK_SVG));

      await press(1);
      expect(manager.posts()).toEqual([]);
      expect(alerts()).toEqual([]);
    });

    it('brings the pictures and the presses back with the first answer, even a 304', async () => {
      await appearAll();
      manager.down = true;
      await tick(5);
      manager.down = false;
      await tick();
      expect(manager.gets().at(-1).ifNoneMatch).toBe('"v1"');
      expect(shown()).toEqual({ 1: '1a', 2: '1b', 3: 'blank', 4: 'blank' });
      await press(1);
      expect(manager.posts()).toHaveLength(1);
    });

    it('blanks the keys when the manager has no such route', async () => {
      manager.fetch.mockImplementation(async () => new Response('', { status: 405 }));
      await appear(1);
      expect(images()).toEqual([]);
      await tick(5);
      expect(drawn()).toEqual([[ctx(1), 'blank']]);
    });

    it('treats unreadable answers as silence', async () => {
      await appear(1);
      manager.fetch.mockImplementation(async () => Response.json({ version: 'v2', keys: [{ key: 1, svg: svg('x') }] }));
      await tick(5);
      expect(drawn()).toEqual([
        [ctx(1), '1a'],
        [ctx(1), 'blank']
      ]);
    });

    it('counts an answered press as life', async () => {
      await appearAll();
      const answerPress = manager.fetch.getMockImplementation();
      manager.fetch.mockImplementation(async (url, init) => {
        if (init?.method === 'POST') return answerPress(url, init);
        throw new Error('timeout');
      });
      await tick(4);
      await press(1);
      await tick(4);
      expect(shown()).toMatchObject({ 1: '1a', 2: '1b' });
      await tick();
      expect(shown()).toMatchObject({ 1: 'blank', 2: 'blank' });
    });

    it('stays blank on a key that comes back until the manager answers', async () => {
      await appear(1);
      manager.down = true;
      await tick(5);
      controller.handle(event('willDisappear', 1));
      sent.length = 0;
      await appear(1);
      expect(drawn()).toEqual([[ctx(1), 'blank']]);
    });

    it('does not blank after the laptop slept, nor for the time nobody asked', async () => {
      await appear(1);
      clock += 3_600_000;
      await tick();
      controller.handle(event('willDisappear', 1));
      clock += 3_600_000;
      manager.down = true;
      sent.length = 0;
      await appear(1);
      expect(drawn()).toEqual([[ctx(1), '1a']]);
    });

    it('logs a repeated failure once', async () => {
      await appear(1);
      log.mockClear();
      manager.down = true;
      await tick(4);
      expect(log.mock.calls.filter(([line]) => line.includes('ECONNREFUSED'))).toHaveLength(1);
    });
  });

  describe('five keys', () => {
    it('draws keys 1-4 of a frame with key 5', async () => {
      manager.frame = frame5('v1', '1a', '1b', '1c', '1d', '1e');
      await appearAll();
      expect(shown()).toEqual({ 1: '1a', 2: '1b', 3: '1c', 4: '1d' });
    });

    const appearFive = () => Promise.all([1, 2, 3, 4, 5].map((n) => appear(n)));

    it('keeps the bottom row keys 6 and 7 blank when the manager sends no such keys, and presses key 7 when it does', async () => {
      manager.frame = frame5('v1', '1a', '1b', '1c', '1d', '1e');
      await Promise.all([6, 7].map((n) => appear(n)));
      expect(shown()).toEqual({ 6: 'blank', 7: 'blank' });
      await press(7);
      expect(manager.posts()).toEqual([]);
      manager.frame = { version: 'v2', keys: [...frame5('v2').keys, { key: 6, svg: svg('list') }, { key: 7, svg: svg('3') }] };
      await tick();
      expect(shown()).toEqual({ 6: 'list', 7: '3' });
      await press(7);
      expect(manager.posts().map((call) => call.url)).toEqual([`${BASE}/claude-wt/answers/7/press?v=v2`]);
    });

    it('draws key 5 and sends its press', async () => {
      manager.frame = frame5('v1', '1a', '1b', '1c', '1d', '1e');
      await appearFive();
      expect(shown()).toEqual({ 1: '1a', 2: '1b', 3: '1c', 4: '1d', 5: '1e' });
      await press(5);
      expect(manager.posts().map((call) => call.url)).toEqual([`${BASE}/claude-wt/answers/5/press?v=v1`]);
    });

    it('leaves key 5 blank and does not send it when an older manager sends keys 1-4', async () => {
      manager.frame = frame('v1', '1a', '1b', '1c', '1d');
      await appearFive();
      expect(shown()).toEqual({ 1: '1a', 2: '1b', 3: '1c', 4: '1d', 5: 'blank' });
      expect(decode(images().find((message) => message.context === ctx(5)))).toBe(BLANK_SVG);
      await press(5);
      expect(manager.posts()).toEqual([]);
      await press(4);
      expect(manager.posts().map((call) => call.url)).toEqual([`${BASE}/claude-wt/answers/4/press?v=v1`]);
    });

    it('blanks key 5 when the next frame has no key 5', async () => {
      manager.frame = frame5('v1', '1a', '1b', '1c', '1d', '1e');
      await appearFive();
      manager.frame = frame('v2', '2a', '2b');
      await tick();
      expect(shown()).toEqual({ 1: '2a', 2: '2b', 3: 'blank', 4: 'blank', 5: 'blank' });
    });

    it('draws key 5 from the answer to a press', async () => {
      await appearFive();
      manager.press = () => ({ status: 200, body: { ...frame5('v2', '2a', '2b', '2c', '2d', '2e'), queued: true } });
      await press(1);
      expect(shown()).toMatchObject({ 1: '2a', 5: '2e' });
    });

    it.each([
      ['key 4 missing', () => frame5('v2', 'a', 'b', 'c', 'd', 'e').keys.filter(({ key }) => key !== 4)],
      ['key 1 missing', () => frame5('v2', 'a', 'b', 'c', 'd', 'e').keys.filter(({ key }) => key !== 1)],
      ['an empty key 5', () => [...frame('v2', 'a').keys, { key: 5, svg: '' }]],
      ['key 5 not a string', () => [...frame('v2', 'a').keys, { key: 5, svg: 5 }]]
    ])('treats a frame with %s as unreadable', async (_name, keys) => {
      await appearFive();
      const before = images().length;
      manager.fetch.mockImplementation(async () => Response.json({ version: 'v2', keys: keys() }));
      await tick();
      expect(images()).toHaveLength(before);
      expect(log).toHaveBeenCalledWith(`${BASE}: answers poll failed: unexpected answer about the answer keys`);
    });
  });

  describe('"more" key', () => {
    const MORE = 9;
    const moreEvent = (name, settings) => ({ event: name, action: MORE_ACTION_UUID, context: ctx(MORE), payload: { settings } });
    const appearMore = (settings = {}) => controller.handle(moreEvent('willAppear', settings));
    const pressMore = () => controller.handle(moreEvent('keyUp'));
    const moreImages = () => images().filter((message) => message.context === ctx(MORE));
    /** null when the "more" key was never drawn. */
    const moreShown = () => {
      const last = moreImages().at(-1);
      if (!last) return null;
      const svgText = decode(last);
      expect(svgText).toContain('>...</text>');
      return svgText.includes('#ffc107') ? 'open' : 'closed';
    };
    const menu = (version, ...labels) => ({ ...frame5(version, ...labels), mode: 'menu' });
    const moreCalls = () => manager.posts().filter((call) => call.url.includes('/answers/more'));

    it('is drawn "..." at once and keeps its manager polled when alone on screen', async () => {
      await appearMore();
      expect(moreShown()).toBe('closed');
      expect(timers.size).toBe(1);
      expect(manager.gets()).toHaveLength(1);
    });

    it('opens the menu: POST without a body, the answer keys redrawn from the answer, the key lit', async () => {
      await Promise.all([appearAll(), appearMore()]);
      manager.more = () => ({ status: 200, body: menu('m1', 'terminal', 'zed', 'explorer', 'codex') });
      await pressMore();
      expect(moreCalls()).toEqual([{ method: 'POST', url: `${BASE}/claude-wt/answers/more`, ifNoneMatch: undefined, body: undefined }]);
      expect(shown()).toMatchObject({ 1: 'terminal', 2: 'zed', 3: 'explorer', 4: 'codex' });
      expect(moreShown()).toBe('open');
      expect(alerts()).toEqual([]);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/: more shown in \d+ ms, menu open, setImage for keys: 1, 2, 3, 4, more$/));
    });

    it('goes dark again when a poll says the menu is closed', async () => {
      await Promise.all([appearAll(), appearMore()]);
      manager.frame = menu('m1', 'terminal');
      await pressMore();
      expect(moreShown()).toBe('open');
      manager.frame = frame('v2', '1a');
      await tick();
      expect(moreShown()).toBe('closed');
      expect(shown()[1]).toBe('1a');
    });

    it('keeps the light through 304 answers', async () => {
      await appearMore();
      manager.frame = menu('m1', 'terminal');
      await tick();
      expect(moreShown()).toBe('open');
      const before = moreImages().length;
      await tick(2);
      expect(moreImages()).toHaveLength(before);
    });

    it('is not lit by a silent manager', async () => {
      await appearMore();
      manager.frame = menu('m1', 'terminal');
      await tick();
      expect(moreShown()).toBe('open');
      manager.down = true;
      await tick(5);
      expect(moreShown()).toBe('closed');
    });

    it('drops a poll started before the answer, so the old keys do not come back', async () => {
      await Promise.all([appearAll(), appearMore()]);
      const held = holdNext();
      const slow = tick();
      manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
      await pressMore();
      held.resolve(frameResponse(frame('v1', 'old')));
      await slow;
      expect(shown()[1]).toBe('terminal');
      expect(moreShown()).toBe('open');
    });

    it('an older manager (404): an alert on the key, one line in the log, nothing else changes', async () => {
      await Promise.all([appearAll(), appearMore()]);
      const before = images().length;
      manager.more = () => ({ status: 404, body: { error: 'not found' } });
      await pressMore();
      expect(alerts()).toEqual([{ event: 'showAlert', context: ctx(MORE) }]);
      expect(images()).toHaveLength(before);
      expect(log.mock.calls.filter(([line]) => line.includes('more'))).toEqual([
        [expect.stringMatching(/: more answered 404 \(the manager has no "more" menu\) in \d+ ms$/)]
      ]);
      // Polling goes on, and the answer keys still work.
      manager.frame = frame('v2', '2a');
      await tick();
      expect(shown()[1]).toBe('2a');
      await press(1);
      expect(manager.posts().at(-1).url).toBe(`${BASE}/claude-wt/answers/1/press?v=v2`);
    });

    it('alerts on an unreadable answer and on no answer', async () => {
      await appearMore();
      manager.more = () => ({ status: 200, body: { nonsense: true } });
      await pressMore();
      manager.down = true;
      await pressMore();
      expect(alerts()).toEqual([
        { event: 'showAlert', context: ctx(MORE) },
        { event: 'showAlert', context: ctx(MORE) }
      ]);
    });

    it('is dropped while an answer press waits, and drops answer presses while it waits', async () => {
      await Promise.all([appearAll(), appearMore()]);
      const held = holdNext();
      const pressing = press(1);
      await pressMore();
      expect(moreCalls()).toEqual([]);
      expect(log).toHaveBeenCalledWith(`${BASE}: more dropped: the previous press is not answered yet`);
      held.resolve(Response.json(frame('v2', '2a')));
      await pressing;

      const heldMore = holdNext();
      const opening = pressMore();
      await press(1);
      expect(manager.posts().filter((call) => call.url.includes('/1/press'))).toHaveLength(1);
      heldMore.resolve(Response.json(menu('m1', 'terminal')));
      await opening;
      expect(moreShown()).toBe('open');
    });

    it('follows its own manager address', async () => {
      await Promise.all([appearAll(), appearMore({ managerUrl: 'http://other:1/' })]);
      manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
      await pressMore();
      expect(moreCalls().map((call) => call.url)).toEqual(['http://other:1/claude-wt/answers/more']);
      // The answer keys of 127.0.0.1 are another manager: they keep their pictures.
      expect(shown()[1]).toBe('1a');
      expect(moreShown()).toBe('open');
    });

    it('stops polling when it goes away, and is not pressed after that', async () => {
      await appearMore();
      controller.handle(moreEvent('willDisappear'));
      expect(timers.size).toBe(0);
      await pressMore();
      expect(moreCalls()).toEqual([]);
    });

    describe('onMenuChange (the slots re-read the middle row)', () => {
      it('is told when the "more" key opens the menu and when a poll closes it', async () => {
        await Promise.all([appearAll(), appearMore()]);
        expect(menuChanges).toEqual([]);
        manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
        await pressMore();
        expect(menuChanges).toEqual([[BASE, true]]);
        manager.frame = frame('v2', '1a');
        await tick();
        expect(menuChanges).toEqual([
          [BASE, true],
          [BASE, false]
        ]);
      });

      it('is told when a long press on a slot opens the menu', async () => {
        await appearAll();
        manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
        await controller.openMore({ managerUrl: BASE, context: 'slot-ctx', slot: 2, version: 'v1' });
        expect(menuChanges).toEqual([[BASE, true]]);
      });

      it('is told when the answer to a press of a menu item closes the menu', async () => {
        await appearAll();
        manager.frame = menu('m1', 'terminal');
        await tick();
        expect(menuChanges).toEqual([[BASE, true]]);
        manager.press = () => ({ status: 200, body: frame('v2', '1a') });
        await press(1);
        expect(menuChanges).toEqual([
          [BASE, true],
          [BASE, false]
        ]);
      });

      it('is told when the "more" key closes the menu', async () => {
        await Promise.all([appearAll(), appearMore()]);
        manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
        await pressMore();
        manager.more = () => ({ status: 200, body: frame('v2', '1a') });
        await pressMore();
        expect(menuChanges).toEqual([
          [BASE, true],
          [BASE, false]
        ]);
      });

      it('is not told on 304, on a new version with the menu as it was, nor on menu to menu', async () => {
        await appearAll();
        await tick(2);
        manager.frame = frame('v2', '2a');
        await tick();
        expect(menuChanges).toEqual([]);
        manager.frame = menu('m1', 'terminal');
        await tick(2);
        manager.more = () => ({ status: 200, body: menu('m2', 'zed') });
        await controller.openMore({ managerUrl: BASE, context: 'slot-ctx', slot: 3, version: 'v1' });
        manager.frame = menu('m3', 'explorer');
        await tick();
        expect(menuChanges).toEqual([[BASE, true]]);
      });

      it('is not told when a silent manager blanks the keys, nor when it answers again with the menu open', async () => {
        await appearMore();
        manager.frame = menu('m1', 'terminal');
        await tick();
        manager.down = true;
        await tick(5);
        expect(moreShown()).toBe('closed');
        manager.down = false;
        await tick();
        expect(moreShown()).toBe('open');
        expect(menuChanges).toEqual([[BASE, true]]);
      });

      it('names the manager of the frame', async () => {
        await Promise.all([appear(1), appear(2, { key: 2, managerUrl: 'http://other:1' })]);
        manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
        await controller.openMore({ managerUrl: 'http://other:1', context: 'slot-ctx', slot: 1, version: 'v1' });
        expect(menuChanges).toEqual([['http://other:1', true]]);
      });

      it('a failing handler is logged and the keys are drawn anyway', async () => {
        const failing = createAnswersController({
          actionUuid: ANSWER_ACTION_UUID,
          moreActionUuid: MORE_ACTION_UUID,
          send: (message) => sent.push(message),
          fetch: manager.fetch,
          setInterval: () => 1,
          clearInterval: () => {},
          now: () => clock,
          log,
          onMenuChange: () => {
            throw new Error('boom');
          }
        });
        await failing.handle(event('willAppear', 1, { key: 1 }));
        manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
        expect(await failing.openMore({ managerUrl: BASE, context: 'slot-ctx', slot: 1, version: 'v1' })).toBe(200);
        expect(shown()[1]).toBe('terminal');
        expect(log).toHaveBeenCalledWith(`${BASE}: menu change handler failed: boom`);
      });
    });

    describe('openMore (long press on a slot)', () => {
      it('asks for the session of the slot by the version of the slots', async () => {
        await appearAll();
        manager.more = () => ({ status: 200, body: menu('m1', 'terminal') });
        const status = await controller.openMore({ managerUrl: BASE, context: 'slot-ctx', slot: 3, version: 'v 1&x' });
        expect(status).toBe(200);
        expect(moreCalls().map((call) => call.url)).toEqual([`${BASE}/claude-wt/answers/more?slot=3&v=v%201%26x`]);
        expect(shown()[1]).toBe('terminal');
        expect(log).toHaveBeenCalledWith(expect.stringMatching(/: more for slot 3 shown in \d+ ms, menu open/));
      });

      it('returns 409 without an alert and without touching the keys', async () => {
        await appearAll();
        const before = images().length;
        manager.more = () => ({ status: 409, body: {} });
        expect(await controller.openMore({ managerUrl: BASE, context: 'slot-ctx', slot: 3, version: 'v0' })).toBe(409);
        expect(alerts()).toEqual([]);
        expect(images()).toHaveLength(before);
      });

      it('alerts on the slot key when the manager is older (404)', async () => {
        manager.more = () => ({ status: 404, body: {} });
        expect(await controller.openMore({ managerUrl: BASE, context: 'slot-ctx', slot: 1, version: 'v1' })).toBe(404);
        expect(alerts()).toEqual([{ event: 'showAlert', context: 'slot-ctx' }]);
      });

      it('draws only the answer keys of the same manager', async () => {
        await Promise.all([appear(1), appear(2, { key: 2, managerUrl: 'http://other:1' })]);
        manager.more = () => ({ status: 200, body: menu('m1', 'terminal', 'zed') });
        await controller.openMore({ managerUrl: 'http://other:1', context: 'slot-ctx', slot: 1, version: 'v1' });
        expect(shown()).toEqual({ 1: '1a', 2: 'zed' });
      });
    });
  });

  describe('long poll (a manager with X-Answers-Wait)', () => {
    const WAIT_URL = `${ANSWERS_URL}?wait=8000`;
    /** Lets the loop take its next step. */
    const step = () => settle();

    beforeEach(() => {
      manager.long = true;
    });

    it('waits exactly 8 s, under the stale mark', () => {
      expect(LONG_POLL_WAIT_MS).toBe(8000);
    });

    it('asks once without wait, then holds one request with wait=8000 and no interval', async () => {
      await appearAll();
      await step();
      expect(manager.gets().map(({ url, ifNoneMatch }) => [url, ifNoneMatch])).toEqual([
        [ANSWERS_URL, undefined],
        [WAIT_URL, '"v1"']
      ]);
      expect(manager.held).toHaveLength(1);
      expect(timers.size).toBe(0);
      expect(shown()).toEqual({ 1: '1a', 2: '1b', 3: 'blank', 4: 'blank' });
    });

    it('draws a new frame as soon as it comes and asks again at once', async () => {
      await appearAll();
      await step();
      sent.length = 0;
      manager.change(frame('v2', '2a'));
      await step();
      expect(drawn()).toEqual([
        [ctx(1), '2a'],
        [ctx(2), 'blank']
      ]);
      expect(manager.gets().at(-1)).toMatchObject({ url: WAIT_URL, ifNoneMatch: '"v2"' });
      expect(manager.held).toHaveLength(1);
      expect(log).toHaveBeenCalledWith(`${BASE}: answers version v2, setImage for keys: 1, 2`);
    });

    it('asks again with the same version after 304, drawing nothing', async () => {
      await appearAll();
      await step();
      sent.length = 0;
      clock += LONG_POLL_WAIT_MS;
      manager.expire();
      await step();
      expect(sent).toEqual([]);
      expect(manager.gets().slice(-2).map((call) => call.ifNoneMatch)).toEqual(['"v1"', '"v1"']);
      expect(manager.held).toHaveLength(1);
    });

    it('gives the request 8 s of wait plus the usual 1.5 s', async () => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      await appear(1);
      await step();
      expect(timeout.mock.calls).toEqual([[POLL_TIMEOUT_MS], [LONG_POLL_WAIT_MS + POLL_TIMEOUT_MS]]);
      timeout.mockRestore();
    });

    it('a 304 that comes back at once is not asked again at once: a pause of 2 s', async () => {
      await appear(1);
      await step();
      const gets = manager.gets().length;
      manager.expire(); // the clock has not moved: the manager did not wait
      await step();
      expect(manager.gets()).toHaveLength(gets);
      expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
      [...timeouts.values()][0].fn();
      await step();
      expect(manager.gets()).toHaveLength(gets + 1);
    });

    it('after a failure waits 2 s, asks without wait, and goes stale only after 9 s, as before', async () => {
      await appearAll();
      await step();
      manager.down = true;
      manager.held.splice(0).forEach((entry) => entry.reject(new Error('connect ECONNRESET')));
      await step();
      expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
      expect(shown()[1]).toBe('1a');
      for (let i = 0; i < 4; i++) {
        clock += POLL_INTERVAL_MS;
        const [[id, { fn }]] = [...timeouts.entries()];
        timeouts.delete(id);
        fn();
        await step();
      }
      // 8 s of failures: not stale yet; 10 s: stale.
      expect(shown()[1]).toBe('1a');
      clock += POLL_INTERVAL_MS;
      const [[id, { fn }]] = [...timeouts.entries()];
      timeouts.delete(id);
      fn();
      await step();
      expect(shown()).toEqual({ 1: 'blank', 2: 'blank', 3: 'blank', 4: 'blank' });

      manager.down = false;
      const [[next, { fn: retry }]] = [...timeouts.entries()];
      timeouts.delete(next);
      retry();
      await step();
      // Asked without wait: the keys come back at once, not in 8 s.
      expect(shown()[1]).toBe('1a');
      expect(manager.gets().at(-2).url).toBe(ANSWERS_URL);
      expect(manager.held).toHaveLength(1);
    });

    it('a press while a request is held: its late answer is dropped, the loop goes on, one request at a time', async () => {
      await appearAll();
      await step();
      manager.press = () => ({ status: 200, body: frame('v2', '2a', '2b') });
      await press(1);
      expect(shown()[1]).toBe('2a');
      // The held request answers with what it knew before the press; the manager shows v2 now.
      manager.frame = frame('v2', '2a', '2b');
      manager.held.splice(0).forEach((entry) => entry.resolve(frameResponse(frame('v1', 'old'), LONG)));
      await step();
      expect(shown()[1]).toBe('2a');
      expect(manager.held.length + manager.active).toBeGreaterThan(0);
      expect(manager.maxActive).toBe(1);
    });

    it('a rollback aborts the held request and asks at once: never two requests, no error line', async () => {
      await appearAll();
      await step();
      manager.press = () => ({ status: 200, body: { ...frame('v2', '2a'), queued: true } });
      manager.result = async () => {
        manager.frame = frame('v3', 'back');
        return { status: 200, body: { result: 'refused', reason: 'no' } };
      };
      const held = manager.held[0];
      await press(1);
      await step();
      expect(manager.held).not.toContain(held);
      expect(shown()[1]).toBe('back');
      expect(manager.maxActive).toBe(1);
      expect(manager.held).toHaveLength(1);
      expect(log.mock.calls.flat().filter((line) => line.includes('poll failed'))).toEqual([]);
    });

    it('stops when the keys are gone: the held request is aborted, no timers, no more requests', async () => {
      await appear(1);
      await step();
      controller.handle(event('willDisappear', 1));
      await step();
      expect(manager.held).toHaveLength(0);
      expect(timers.size).toBe(0);
      expect(timeouts.size).toBe(0);
      const gets = manager.gets().length;
      await step();
      expect(manager.gets()).toHaveLength(gets);
      expect(log.mock.calls.flat().filter((line) => line.includes('poll failed'))).toEqual([]);
    });

    it('a key that comes back starts one loop, not two', async () => {
      await appear(1);
      await step();
      controller.handle(event('willDisappear', 1));
      await step();
      await appear(1);
      await step();
      expect(manager.held).toHaveLength(1);
      expect(manager.maxActive).toBe(1);
    });

    it('a manager rolled back to the old version (no sign) is polled every 2 s again', async () => {
      await appear(1);
      await step();
      manager.long = false;
      manager.held.splice(0).forEach((entry) => entry.resolve(frameResponse(frame('v2', 'old'))));
      await step();
      expect(shown()[1]).toBe('old');
      expect([...timers.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
      const gets = manager.gets().length;
      await tick();
      expect(manager.gets()).toHaveLength(gets + 1);
      expect(manager.gets().at(-1).url).toBe(ANSWERS_URL);
    });

    it('an old manager updated in place (the sign appears) moves to the loop', async () => {
      manager.long = false;
      await appear(1);
      expect(timers.size).toBe(1);
      manager.long = true;
      await tick();
      await step();
      expect(timers.size).toBe(0);
      expect(manager.gets().at(-1)).toMatchObject({ url: WAIT_URL, ifNoneMatch: '"v1"' });
      expect(manager.held).toHaveLength(1);
    });

    /** The next request hangs until it is aborted. */
    const hangNext = () => {
      const request = {};
      manager.fetch.mockImplementationOnce((url, init) => new Promise((resolve, reject) => {
        Object.assign(request, { url, signal: init.signal });
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }));
      return request;
    };

    it('keys that go and come back during the retry after a failure abort it: never two requests at once', async () => {
      await appear(1);
      await step();
      manager.held.splice(0).forEach((entry) => entry.reject(new Error('connect ECONNRESET')));
      await step();
      const retry = hangNext();
      [...timeouts.values()][0].fn();
      await step();
      expect(retry.url).toBe(ANSWERS_URL);
      controller.handle(event('willDisappear', 1));
      expect(retry.signal.aborted).toBe(true); // at once, not by its own 1.5 s timeout
      await step();
      await appear(1);
      await step();
      expect(manager.maxActive).toBe(1);
      expect(manager.held).toHaveLength(1);
    });

    it('a rollback that cuts the retry after a failure asks again without wait: the keys come back at once', async () => {
      await appear(1);
      await step();
      const gate = deferred();
      manager.press = () => ({ status: 200, body: { ...frame('v2', '2a'), queued: true } });
      manager.result = async () => {
        await gate.promise;
        return outcome('refused', 'no');
      };
      manager.frame = frame('v2', '2a');
      await press(1);
      manager.expire(); // the request held before the press: dropped
      await step();
      manager.held.splice(0).forEach((entry) => entry.reject(new Error('connect ECONNRESET')));
      await step();
      const retry = hangNext();
      [...timeouts.values()][0].fn();
      await step();
      expect(retry.url).toBe(ANSWERS_URL);
      const gets = manager.gets().length;
      gate.resolve();
      await step();
      expect(retry.signal.aborted).toBe(true);
      // Then a 304 at once, and the loop holds the next one as usual.
      expect(manager.gets().slice(gets).map((call) => call.url)).toEqual([ANSWERS_URL, WAIT_URL]);
    });

    it('a 200 with the sign but without an ETag does not spin: back to every 2 s', async () => {
      manager.fetch.mockImplementation(async () => {
        // A cap, so that a spinning loop fails the test instead of hanging it.
        if (manager.gets().length > 20) return new Promise(() => {});
        return Response.json(frame('v1', '1a'), { headers: LONG });
      });
      await appear(1);
      await step();
      expect(manager.gets()).toHaveLength(1);
      expect([...timers.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
    });

    it('a rollback next to the 2 s poll aborts the older request: one request per manager', async () => {
      manager.long = false;
      await appear(1);
      manager.press = () => ({ status: 200, body: { ...frame('v2', '2a'), queued: true } });
      manager.result = async () => ({ status: 200, body: { result: 'refused', reason: 'no' } });
      const older = hangNext();
      const slow = tick();
      await step();
      expect(older.signal.aborted).toBe(false);
      await press(1);
      await step();
      expect(older.signal.aborted).toBe(true); // at once, not by its own 1.5 s timeout
      await slow;
      // The older one is cut as the newer starts; its outcome is dropped, not a failure.
      expect(log.mock.calls.flat().filter((line) => line.includes('poll failed'))).toEqual([]);
    });

    it('a quick 200 with the same version to a conditional request (If-None-Match lost) pauses 2 s like a quick 304', async () => {
      await appear(1);
      await step();
      const gets = manager.gets().length;
      manager.held.splice(0).forEach((entry) => entry.resolve(frameResponse(frame('v1', '1a', '1b'), LONG)));
      await step();
      expect(manager.gets()).toHaveLength(gets);
      expect([...timeouts.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
    });

    it('after a press the unconditional 200 with the version of the press is no reason to pause', async () => {
      await appear(1);
      await step();
      manager.press = () => ({ status: 200, body: frame('v2', '2a') });
      await press(1);
      manager.change(frame('v2', '2a')); // the held request wakes: dropped, the next one has no ETag
      await step();
      expect(manager.gets().at(-2)).toMatchObject({ url: WAIT_URL, ifNoneMatch: undefined });
      expect(timeouts.size).toBe(0);
      expect(manager.held).toHaveLength(1);
      expect(manager.gets().at(-1)).toMatchObject({ url: WAIT_URL, ifNoneMatch: '"v2"' });
    });

    // A rollback k microtasks behind the answer of the poll: whatever k, it is never lost to the pause.
    // Negative k: the poll answers -k microtasks after the result is released.
    const offsets = Array.from({ length: 21 }, (_, i) => i - 10);
    it.each([
      ...offsets.map((k) => ['a quick 304', k]),
      ...offsets.map((k) => ['a 200 without the sign', k])
    ])('a rollback next to %s asks at once, not after a pause or on the next tick (k = %i)', async (answer, k) => {
        await appear(1);
        await step();
        const gate = deferred();
        manager.press = () => ({ status: 200, body: { ...frame('v2', '2a'), queued: true } });
        manager.result = async () => {
          await gate.promise;
          for (let i = 0; i < k; i++) await null;
          manager.frame = frame('v3', 'back');
          return outcome('refused', 'no');
        };
        manager.frame = frame('v2', '2a');
        await press(1);
        manager.expire(); // the request held before the press: dropped
        await step();
        expect(manager.gets().at(-1)).toMatchObject({ url: WAIT_URL, ifNoneMatch: '"v2"' });
        // Only this request answers: a quick 304, and the loop is about to pause.
        const held = manager.held.splice(0);
        gate.resolve();
        for (let i = 0; i < -k; i++) await null;
        if (answer === 'a quick 304') {
          held.forEach((entry) => entry.resolve(new Response(null, { status: 304, headers: { etag: '"v2"', ...LONG } })));
        } else {
          manager.long = false; // rolled back: from now on every 2 s
          held.forEach((entry) => entry.resolve(frameResponse(frame('v2', '2a'))));
        }
        await step();
        expect(shown()[1]).toBe('back');
        expect(timeouts.size).toBe(0);
    });

    it.each([
      ['every 2 s', false],
      ['the long poll', true]
    ])('a 409 to a press drops the ETag in %s: the next request is unconditional', async (_name, long) => {
      manager.long = long;
      await appear(1);
      await step();
      const gets = manager.gets().length;
      manager.press = () => ({ status: 409, body: frame('v2', '2a') });
      manager.frame = frame('v2', '2a');
      await press(1);
      if (long) manager.held.splice(0).forEach((entry) => entry.resolve(frameResponse(frame('v1', 'old'), LONG)));
      else await tick();
      await step();
      expect(manager.gets()[gets]).toMatchObject({ ifNoneMatch: undefined });
      expect(shown()[1]).toBe('2a');
    });

    it('stopAll aborts the held request', async () => {
      await appear(1);
      await step();
      controller.stopAll();
      await step();
      expect(manager.held).toHaveLength(0);
      expect(timers.size + timeouts.size).toBe(0);
    });
  });

  it('an old manager (no sign): one request every 2 s, never with wait', async () => {
    await appearAll();
    await tick(3);
    expect(manager.gets().map((call) => call.url)).toEqual(Array(4).fill(ANSWERS_URL));
    expect([...timers.values()].map(({ delay }) => delay)).toEqual([POLL_INTERVAL_MS]);
  });
});
