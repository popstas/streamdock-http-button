// The property inspector page, run in jsdom: OpenDeck calls
// connectElgatoStreamDeckSocket(port, context, registerEvent, info, actionInfo)
// and the page must fill the form from actionInfo and send setSettings on edit.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(join(import.meta.dirname, 'pi.html'), 'utf8');

class FakeSocket {
  static OPEN = 1;
  static last;
  readyState = 0;
  sent = [];
  listeners = {};
  constructor(url) {
    this.url = url;
    FakeSocket.last = this;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.listeners.open?.forEach((fn) => fn());
  }
}

describe('pi.html', () => {
  let dom;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    // Only the markup: jsdom does not run module scripts, so pi.mjs is imported by hand.
    dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''), { url: 'http://127.0.0.1:57118/pi.html' });
    vi.stubGlobal('window', dom.window);
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('WebSocket', FakeSocket);
    await import('./pi.mjs');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const field = (id) => dom.window.document.getElementById(id);
  const connect = (settings) =>
    dom.window.__piConnect(57116, 'zz-X.Default.Keypad.0.0', 'registerPropertyInspector', '{}', JSON.stringify({ action: 'a', payload: { settings } }));
  const type = (id, value) => {
    field(id).value = value;
    field(id).dispatchEvent(new dom.window.Event('input'));
  };

  it('fills the form from the key settings and registers on the socket', () => {
    connect({ imageUrl: 'http://x/1.svg', actionUrl: 'http://x/1/press', updateInterval: 30000, title: 't' });
    FakeSocket.last.open();

    expect(FakeSocket.last.url).toBe('ws://127.0.0.1:57116');
    expect(FakeSocket.last.sent[0]).toEqual({ event: 'registerPropertyInspector', uuid: 'zz-X.Default.Keypad.0.0' });
    expect(field('imageUrl').value).toBe('http://x/1.svg');
    expect(field('actionUrl').value).toBe('http://x/1/press');
    expect(field('updateInterval').value).toBe('30000');
    expect(field('title').value).toBe('t');
  });

  it('shows defaults for a fresh key', () => {
    connect({});
    expect(field('imageUrl').value).toBe('');
    expect(field('updateInterval').value).toBe('60000');
  });

  it('sends the whole settings object once typing pauses, keeping foreign keys', () => {
    connect({ imageName: 'httpImage' });
    FakeSocket.last.open();

    type('imageUrl', 'http://127.0.0.1:9722/claude-wt/slot/2.svg');
    type('actionUrl', 'http://127.0.0.1:9722/claude-wt/slot/2/press');
    expect(FakeSocket.last.sent.filter((m) => m.event === 'setSettings')).toHaveLength(0);

    vi.advanceTimersByTime(400);
    const saves = FakeSocket.last.sent.filter((m) => m.event === 'setSettings');
    expect(saves).toHaveLength(1);
    expect(saves[0]).toEqual({
      event: 'setSettings',
      context: 'zz-X.Default.Keypad.0.0',
      payload: {
        imageName: 'httpImage',
        imageUrl: 'http://127.0.0.1:9722/claude-wt/slot/2.svg',
        actionUrl: 'http://127.0.0.1:9722/claude-wt/slot/2/press',
        title: '',
        updateInterval: 60000
      }
    });
    expect(field('status').textContent).toBe('Saved');
  });

  it('runs a connect call that arrived before the module (the pi.html stub)', async () => {
    vi.resetModules();
    dom.window.__piConnect = undefined;
    dom.window.__piArgs = [57116, 'ctx', 'registerPropertyInspector', '{}', JSON.stringify({ payload: { settings: { imageUrl: 'http://early/1.svg' } } })];
    await import('./pi.mjs');
    expect(field('imageUrl').value).toBe('http://early/1.svg');
  });
});
