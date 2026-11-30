// The property inspector of the claude-wt plugin, run in jsdom (see pi.test.mjs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(join(import.meta.dirname, 'claude-wt-pi.html'), 'utf8');
const CONTEXT = 'zz-X.Default.Keypad.0.0';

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

describe('claude-wt-pi.html', () => {
  let dom;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    // Only the markup: jsdom does not run module scripts, so the module is imported by hand.
    dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
    vi.stubGlobal('window', dom.window);
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('WebSocket', FakeSocket);
    await import('./claude-wt-pi.mjs');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const field = (id) => dom.window.document.getElementById(id);
  const actionInfo = (settings) => JSON.stringify({ action: 'a', payload: { settings } });
  const connect = (settings) => dom.window.__piConnect(57116, CONTEXT, 'registerPropertyInspector', '{}', actionInfo(settings));

  it('shows the settings of the key and registers on the socket', () => {
    connect({ slot: 4, managerUrl: 'http://nb:1' });
    FakeSocket.last.open();
    expect(FakeSocket.last.url).toBe('ws://127.0.0.1:57116');
    expect(FakeSocket.last.sent).toEqual([{ event: 'registerPropertyInspector', uuid: CONTEXT }]);
    expect(field('slot').value).toBe('4');
    expect(field('managerUrl').value).toBe('http://nb:1');
  });

  it('shows defaults for a fresh key', () => {
    connect({});
    expect(field('slot').value).toBe('1');
    expect(field('managerUrl').value).toBe('http://127.0.0.1:9722');
  });

  it('saves once typing pauses, keeping foreign keys', () => {
    connect({ other: 1 });
    FakeSocket.last.open();
    field('slot').value = '3';
    field('slot').dispatchEvent(new dom.window.Event('input'));
    field('slot').dispatchEvent(new dom.window.Event('input'));

    vi.advanceTimersByTime(400);
    expect(FakeSocket.last.sent.slice(1)).toEqual([
      { event: 'setSettings', context: CONTEXT, payload: { other: 1, slot: 3, managerUrl: 'http://127.0.0.1:9722' } }
    ]);
    expect(field('status').textContent).toBe('Saved');
  });

  it('runs a connect call that arrived before the module', async () => {
    vi.resetModules();
    dom.window.__piArgs = [57116, CONTEXT, 'registerPropertyInspector', '{}', actionInfo({ slot: 5 })];
    await import('./claude-wt-pi.mjs');
    expect(field('slot').value).toBe('5');
  });
});
