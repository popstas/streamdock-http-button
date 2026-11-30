// Builds the claude-wt plugin and runs the built copy as OpenDeck would (a node
// process), against a fake OpenDeck socket and a fake windows11-manager. The
// built copy, not the source: a file missing from the build shows up only there.
// Real time: the stale mark alone takes ~10 s.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';

const ACTION = 'pro.popstas.claude-wt.slot';
const PLUGIN_DIR = 'pro.popstas.claude-wt.sdPlugin';
const ctx = (slot) => `zz-TEST.Default.Keypad.${slot}.0`;
const svg = (label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><text>${label}</text></svg>`;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('built claude-wt plugin against a fake OpenDeck', () => {
  let out, manager, server, wss, socket, child, received;

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'claude-wt-e2e-'));
    execFileSync(process.execPath, [join(import.meta.dirname, '../script/build-opendeck.mjs'), '--out', out]);
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  beforeEach(async () => {
    received = [];
    manager = { version: 'v1', labels: ['a', 'b'], known: ['v1'], hang: false, statuses: [], presses: [] };
    // Like windows11-manager by the spec: quoted ETag, 304 without a body, 409
    // for an unknown version, no CORS headers.
    server = createServer((req, res) => {
      if (manager.hang) return; // accepts the request and never answers
      const url = new URL(req.url, 'http://localhost');
      const press = url.pathname.match(/^\/claude-wt\/slot\/(\d+)\/press$/);
      if (req.method === 'GET' && url.pathname === '/claude-wt/slots') {
        const etag = `"${manager.version}"`;
        const status = req.headers['if-none-match'] === etag ? 304 : 200;
        manager.statuses.push(status);
        if (status === 304) return res.writeHead(304, { etag, 'cache-control': 'no-store' }).end();
        const slots = manager.labels.map((label, i) => ({ slot: i + 1, svg: svg(label) }));
        res.writeHead(200, { etag, 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ version: manager.version, count: slots.length, slots }));
      } else if (req.method === 'POST' && press) {
        const version = url.searchParams.get('v');
        const status = manager.known.includes(version) ? 200 : 409;
        manager.presses.push({ slot: Number(press[1]), version, status });
        if (status === 409) Object.assign(manager, manager.afterConflict);
        res.writeHead(status, { 'content-type': 'application/json' }).end('{}');
      } else res.writeHead(404).end();
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');

    wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(wss, 'listening');
    wss.on('connection', (ws) => {
      socket = ws;
      ws.on('message', (data) => received.push(JSON.parse(String(data))));
    });

    const cwd = join(out, PLUGIN_DIR);
    const { CodePath } = JSON.parse(readFileSync(join(cwd, 'manifest.json'), 'utf8'));
    const args = ['-port', String(wss.address().port), '-pluginUUID', PLUGIN_DIR, '-registerEvent', 'registerPlugin', '-info', '{}'];
    child = spawn(process.execPath, [CodePath, ...args], { cwd, stdio: 'ignore' });
  });

  afterEach(() => {
    child.kill();
    wss.close();
    server.closeAllConnections();
    server.close();
  });

  const until = async (check, timeout = 5000) => {
    for (const deadline = Date.now() + timeout; Date.now() < deadline; await pause(20)) {
      const value = check();
      if (value) return value;
    }
    throw new Error(`timeout waiting for ${check}; got ${JSON.stringify(received)}`);
  };
  const pictures = (slot) =>
    received
      .filter((message) => message.event === 'setImage' && message.context === ctx(slot))
      .map((message) => Buffer.from(message.payload.image.replace('data:image/svg+xml;base64,', ''), 'base64').toString());
  const emit = (event, slot, settings = {}) =>
    socket.send(
      JSON.stringify({
        event,
        action: ACTION,
        context: ctx(slot),
        device: 'zz-TEST',
        payload: { settings, coordinates: { row: 0, column: slot }, controller: 'Keypad', state: 0, isInMultiAction: false }
      })
    );
  const appear = (slot) => emit('willAppear', slot, { slot, managerUrl: `http://127.0.0.1:${server.address().port}` });
  const registered = () => until(() => received.find((message) => message.event === 'registerPlugin'));

  it('polls once for all keys, redraws what changed, presses by version and exits with OpenDeck', async () => {
    expect(await registered()).toEqual({ event: 'registerPlugin', uuid: PLUGIN_DIR });

    [1, 2, 3].forEach(appear);
    await until(() => pictures(3).length);
    expect(pictures(1)).toEqual([svg('a')]);
    expect(pictures(2)).toEqual([svg('b')]);
    expect(pictures(3)[0]).not.toContain('<text'); // above count: blank
    expect(manager.statuses).toEqual([200]);

    await until(() => manager.statuses.length === 2);
    expect(manager.statuses).toEqual([200, 304]);

    Object.assign(manager, { version: 'v2', labels: ['a', 'B'], known: ['v1', 'v2'] });
    await until(() => pictures(2).length === 2);
    expect(pictures(2)[1]).toBe(svg('B'));
    expect(pictures(1)).toHaveLength(1);

    emit('keyDown', 2);
    emit('keyUp', 2);
    emit('keyUp', 3);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 2, version: 'v2', status: 200 }]);

    // v2 is forgotten. The new order appears together with the 409, so a
    // regular poll cannot get ahead of the press.
    Object.assign(manager, { known: [], afterConflict: { version: 'v5', labels: ['x', 'y'], known: ['v5'] } });
    emit('keyUp', 1);
    await until(() => pictures(1).length === 2);
    expect(manager.presses.at(-1)).toEqual({ slot: 1, version: 'v2', status: 409 });
    expect(pictures(1)[1]).toBe(svg('x'));
    emit('keyUp', 1);
    await until(() => manager.presses.length === 3);
    expect(manager.presses.at(-1)).toEqual({ slot: 1, version: 'v5', status: 200 });
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);

    [1, 2, 3].forEach((slot) => emit('willDisappear', slot));
    await pause(300);
    const polls = manager.statuses.length;
    await pause(2500);
    expect(manager.statuses).toHaveLength(polls);

    const exited = once(child, 'exit');
    wss.clients.forEach((client) => client.terminate());
    expect((await exited)[0]).toBe(0);
  }, 20000);

  it('marks the picture about 10 s after a manager stops answering and recovers by itself', async () => {
    await registered();
    appear(1);
    await until(() => pictures(1).length);

    manager.hang = true; // the poll ends by its own timeout, not by a refused connection
    const since = Date.now();
    await until(() => pictures(1).length === 2, 15000);
    const took = Date.now() - since;
    expect(took).toBeGreaterThan(6500);
    expect(took).toBeLessThan(13000);
    expect(pictures(1)[1]).toContain('устарело');
    expect(pictures(1)[1]).toContain('<text>a</text>');

    manager.hang = false;
    await until(() => pictures(1).length === 3);
    expect(pictures(1)[2]).toBe(svg('a'));
  }, 30000);
});
