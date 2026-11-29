import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createImageButtonController } from './controller.mjs';
import { ACTION_UUID } from './ids.mjs';

const CTX = 'zz-ABC.Default.Keypad.0.0';
const SVG = (label) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><text>${label}</text></svg>`);
const IMAGE_URL = 'http://127.0.0.1:9722/claude-wt/slot/1.svg';
const ACTION_URL = 'http://127.0.0.1:9722/claude-wt/slot/1/press';

const svgResponse = (label, status = 200) =>
  new Response(status === 200 ? SVG(label) : 'nope', { status, headers: { 'content-type': 'image/svg+xml; charset=utf-8' } });

const appear = (settings, context = CTX) => ({
  event: 'willAppear',
  action: ACTION_UUID,
  context,
  device: 'zz-ABC',
  payload: { settings, coordinates: { row: 0, column: 0 }, controller: 'Keypad', state: 0, isInMultiAction: false }
});

const decode = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64').toString('utf8');

describe('imageButton controller', () => {
  let sent, fetchFn, timers, controller, log;

  beforeEach(() => {
    sent = [];
    log = vi.fn();
    timers = { fns: new Map(), next: 1 };
    fetchFn = vi.fn(async (url, init) => (init?.method === 'POST' ? new Response('{"ok":true}') : svgResponse('one')));
    controller = createImageButtonController({
      actionUuid: ACTION_UUID,
      send: (message) => sent.push(message),
      fetch: fetchFn,
      setInterval: (fn, delay) => {
        const id = timers.next++;
        timers.fns.set(id, { fn, delay });
        return id;
      },
      clearInterval: (id) => timers.fns.delete(id),
      log
    });
  });

  const images = () => sent.filter((m) => m.event === 'setImage');

  it('draws the image on willAppear', async () => {
    await controller.handle(appear({ imageUrl: IMAGE_URL, actionUrl: ACTION_URL }));

    expect(fetchFn).toHaveBeenCalledWith(IMAGE_URL, expect.objectContaining({ cache: 'no-store' }));
    expect(images()).toHaveLength(1);
    expect(images()[0].context).toBe(CTX);
    expect(images()[0].payload.image.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(decode(images()[0].payload.image)).toContain('<text>one</text>');
  });

  it('ignores other actions and events without a context', async () => {
    await controller.handle({ ...appear({ imageUrl: IMAGE_URL }), action: 'other.plugin.action' });
    await controller.handle({ event: 'deviceDidConnect', device: 'zz-ABC' });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(controller.size()).toBe(0);
  });

  it('does nothing visible without an image URL', async () => {
    await controller.handle(appear({}));
    expect(fetchFn).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('refreshes on the configured interval and skips unchanged pictures', async () => {
    await controller.handle(appear({ imageUrl: IMAGE_URL, updateInterval: 5000 }));
    const [{ fn, delay }] = timers.fns.values();
    expect(delay).toBe(5000);

    await fn();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(images()).toHaveLength(1); // same bytes: no second setImage

    fetchFn.mockImplementation(async () => svgResponse('two'));
    await fn();
    expect(images()).toHaveLength(2);
    expect(decode(images()[1].payload.image)).toContain('two');
  });

  it('keeps the old picture and logs once when the server is down', async () => {
    await controller.handle(appear({ imageUrl: IMAGE_URL }));
    fetchFn.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const [{ fn }] = timers.fns.values();

    await fn();
    await fn();

    expect(images()).toHaveLength(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('ECONNREFUSED');
  });

  it('treats an HTTP error status on the image as a failed refresh', async () => {
    fetchFn.mockImplementation(async () => svgResponse('x', 500));
    await controller.handle(appear({ imageUrl: IMAGE_URL }));
    expect(images()).toHaveLength(0);
    expect(log.mock.calls[0][0]).toContain('500');
  });

  describe('press (keyUp)', () => {
    it('POSTs the action URL, then re-reads the image', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, actionUrl: ACTION_URL }));
      fetchFn.mockClear();
      fetchFn.mockImplementation(async (url, init) => (init?.method === 'POST' ? new Response('{"ok":true}') : svgResponse('after')));

      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });

      expect(fetchFn.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
        ['POST', ACTION_URL],
        ['GET', IMAGE_URL]
      ]);
      expect(decode(images().at(-1).payload.image)).toContain('after');
      expect(sent.some((m) => m.event === 'showAlert')).toBe(false);
    });

    it('does not react to keyDown', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, actionUrl: ACTION_URL }));
      fetchFn.mockClear();
      await controller.handle({ event: 'keyDown', action: ACTION_UUID, context: CTX });
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('only refreshes when there is no action URL', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL }));
      fetchFn.mockClear();
      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });
      expect(fetchFn.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET']);
    });

    it('shows an alert on a failed press and still refreshes', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, actionUrl: ACTION_URL }));
      fetchFn.mockClear();
      fetchFn.mockImplementation(async (url, init) => (init?.method === 'POST' ? new Response('boom', { status: 500 }) : svgResponse('one')));

      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });

      expect(sent.filter((m) => m.event === 'showAlert')).toEqual([{ event: 'showAlert', context: CTX }]);
      expect(fetchFn).toHaveBeenCalledTimes(2);
    });

    it('shows an alert when the server cannot be reached', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, actionUrl: ACTION_URL }));
      fetchFn.mockRejectedValue(new Error('connect ECONNREFUSED'));
      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });
      expect(sent.some((m) => m.event === 'showAlert')).toBe(true);
    });

    it('does not alarm on 429: the server dropped a repeated press', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, actionUrl: ACTION_URL }));
      fetchFn.mockImplementation(async (url, init) => (init?.method === 'POST' ? new Response('{}', { status: 429 }) : svgResponse('one')));
      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });
      expect(sent.some((m) => m.event === 'showAlert')).toBe(false);
    });

    it('refuses a non-http action URL', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, actionUrl: 'file:///C:/x' }));
      fetchFn.mockClear();
      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });
      expect(fetchFn.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
      expect(sent.some((m) => m.event === 'showAlert')).toBe(true);
    });

    it('drops a refresh that a later one overtook', async () => {
      let release;
      const slow = new Promise((resolve) => (release = resolve));
      await controller.handle(appear({ imageUrl: IMAGE_URL }));
      sent.length = 0;

      fetchFn.mockImplementationOnce(async () => {
        await slow;
        return svgResponse('stale');
      });
      fetchFn.mockImplementationOnce(async () => svgResponse('fresh'));
      const [{ fn }] = timers.fns.values();
      const first = fn(); // started earlier, answers later
      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });
      release();
      await first;

      expect(images().map((m) => decode(m.payload.image).match(/<text>(\w+)</)[1])).toEqual(['fresh']);
    });
  });

  describe('lifecycle', () => {
    it('stops the timer on willDisappear and ignores late replies', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL }));
      expect(timers.fns.size).toBe(1);

      controller.handle({ event: 'willDisappear', action: ACTION_UUID, context: CTX });
      expect(timers.fns.size).toBe(0);
      expect(controller.size()).toBe(0);

      fetchFn.mockClear();
      await controller.handle({ event: 'keyUp', action: ACTION_UUID, context: CTX });
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('reloads the image and restarts the timer when settings change', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, updateInterval: 60000 }));
      fetchFn.mockClear();

      await controller.handle({
        event: 'didReceiveSettings',
        action: ACTION_UUID,
        context: CTX,
        payload: { settings: { imageUrl: 'http://127.0.0.1:9722/claude-wt/slot/2.svg', updateInterval: 2000 } }
      });

      expect(fetchFn).toHaveBeenCalledWith('http://127.0.0.1:9722/claude-wt/slot/2.svg', expect.anything());
      expect(timers.fns.size).toBe(1);
      expect([...timers.fns.values()][0].delay).toBe(2000);
      expect(images()).toHaveLength(1); // identical bytes from the new URL: not re-sent
    });

    it('re-appearing replaces the old key instead of doubling the timers', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL }));
      await controller.handle(appear({ imageUrl: IMAGE_URL }));
      expect(timers.fns.size).toBe(1);
      expect(controller.size()).toBe(1);
      expect(images()).toHaveLength(2); // a new instance starts blank, so the picture goes out again
    });

    it('serves several keys independently', async () => {
      const other = 'zz-ABC.Default.Keypad.1.0';
      await controller.handle(appear({ imageUrl: IMAGE_URL }));
      await controller.handle(appear({ imageUrl: 'http://127.0.0.1:9722/claude-wt/slot/2.svg' }, other));
      expect(controller.size()).toBe(2);
      expect(new Set(images().map((m) => m.context))).toEqual(new Set([CTX, other]));
    });
  });

  describe('title', () => {
    it('sends the configured title once', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, title: 'one' }));
      expect(sent.filter((m) => m.event === 'setTitle')).toEqual([{ event: 'setTitle', context: CTX, payload: { title: 'one', target: 0 } }]);
    });

    it('leaves the default title alone when none is configured', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL }));
      expect(sent.some((m) => m.event === 'setTitle')).toBe(false);
    });

    it('clears a title that was removed', async () => {
      await controller.handle(appear({ imageUrl: IMAGE_URL, title: 'one' }));
      sent.length = 0;
      await controller.handle({ event: 'didReceiveSettings', action: ACTION_UUID, context: CTX, payload: { settings: { imageUrl: IMAGE_URL } } });
      expect(sent.filter((m) => m.event === 'setTitle')).toEqual([{ event: 'setTitle', context: CTX, payload: { title: '', target: 0 } }]);
    });
  });
});
