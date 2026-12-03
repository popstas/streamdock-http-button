// The property inspectors of the claude-wt plugin, run in jsdom (see pi.test.mjs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

describe.each([
  { page: 'claude-wt-pi', number: 'slot', load: () => import('./claude-wt-pi.mjs') },
  { page: 'claude-answer-pi', number: 'key', load: () => import('./claude-answer-pi.mjs') }
])('inspector $page', ({ page, number, load }) => {
  let dom;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const html = readFileSync(join(import.meta.dirname, `${page}.html`), 'utf8');
    expect(html).toContain(`<script type="module" src="${page}.mjs"></script>`);
    // Only the markup: jsdom does not run module scripts, so the module is imported by hand.
    dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
    vi.stubGlobal('window', dom.window);
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('WebSocket', FakeSocket);
    await load();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const field = (id) => dom.window.document.getElementById(id);
  const actionInfo = (settings) => JSON.stringify({ action: 'a', payload: { settings } });
  const connect = (settings) => dom.window.__piConnect(57116, CONTEXT, 'registerPropertyInspector', '{}', actionInfo(settings));

  it('shows the settings of the key and registers on the socket', () => {
    connect({ [number]: 4, managerUrl: 'http://nb:1' });
    FakeSocket.last.open();
    expect(FakeSocket.last.url).toBe('ws://127.0.0.1:57116');
    expect(FakeSocket.last.sent).toEqual([{ event: 'registerPropertyInspector', uuid: CONTEXT }]);
    expect(field(number).value).toBe('4');
    expect(field('managerUrl').value).toBe('http://nb:1');
  });

  it('shows defaults for a fresh key', () => {
    connect({});
    expect(field(number).value).toBe('1');
    expect(field('managerUrl').value).toBe('http://127.0.0.1:9722');
  });

  it('saves once typing pauses, keeping foreign keys', () => {
    connect({ other: 1 });
    FakeSocket.last.open();
    field(number).value = '3';
    field(number).dispatchEvent(new dom.window.Event('input'));
    field(number).dispatchEvent(new dom.window.Event('input'));

    vi.advanceTimersByTime(400);
    expect(FakeSocket.last.sent.slice(1)).toEqual([
      { event: 'setSettings', context: CONTEXT, payload: { other: 1, [number]: 3, managerUrl: 'http://127.0.0.1:9722' } }
    ]);
    expect(field('status').textContent).toBe('Saved');
  });

  // The slot inspector leaves the field as typed.
  if (page === 'claude-answer-pi') it('shows the key that is really saved once the field is left', () => {
    connect({});
    field('key').value = '6';
    field('key').dispatchEvent(new dom.window.Event('input'));
    expect(field('key').value).toBe('6'); // not while typing
    field('key').dispatchEvent(new dom.window.Event('change'));
    expect(field('key').value).toBe('1');
  });

  if (page === 'claude-answer-pi') it('offers keys 1-5 and keeps key 5', () => {
    connect({ key: 5 });
    expect([field('key').min, field('key').max]).toEqual(['1', '5']);
    expect(field('key').value).toBe('5');
    field('key').dispatchEvent(new dom.window.Event('change'));
    expect(field('key').value).toBe('5');
  });

  it('runs a connect call that arrived before the module', async () => {
    vi.resetModules();
    dom.window.__piArgs = [57116, CONTEXT, 'registerPropertyInspector', '{}', actionInfo({ [number]: 2 })];
    await load();
    expect(field(number).value).toBe('2');
  });
});

// The "more" key has only the manager address.
describe('inspector claude-more-pi', () => {
  let dom;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const html = readFileSync(join(import.meta.dirname, 'claude-more-pi.html'), 'utf8');
    expect(html).toContain('<script type="module" src="claude-more-pi.mjs"></script>');
    dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
    vi.stubGlobal('window', dom.window);
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('WebSocket', FakeSocket);
    await import('./claude-more-pi.mjs');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const field = (id) => dom.window.document.getElementById(id);
  const connect = (settings) =>
    dom.window.__piConnect(57116, CONTEXT, 'registerPropertyInspector', '{}', JSON.stringify({ action: 'a', payload: { settings } }));

  it('shows the manager address, the default for a fresh key', () => {
    connect({});
    expect(field('managerUrl').value).toBe('http://127.0.0.1:9722');
    expect(field('key')).toBeNull();
  });

  it('saves the address once typing pauses, keeping foreign keys', () => {
    connect({ other: 1 });
    FakeSocket.last.open();
    field('managerUrl').value = 'http://nb:1/';
    field('managerUrl').dispatchEvent(new dom.window.Event('input'));
    vi.advanceTimersByTime(400);
    expect(FakeSocket.last.sent.slice(1)).toEqual([
      { event: 'setSettings', context: CONTEXT, payload: { other: 1, managerUrl: 'http://nb:1' } }
    ]);
  });
});
