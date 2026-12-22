// Shared by claude-wt-plugin*.e2e.test.mjs: builds the claude-wt plugin and runs the
// built copy as OpenDeck would (a node process), against a fake OpenDeck socket and
// a fake windows11-manager. The built copy, not the source: a file missing from the
// build shows up only there. Every test file builds into its own temp folder.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { WebSocketServer } from 'ws';

export const ACTION = 'pro.popstas.claude-wt.slot';
export const ANSWER_ACTION = 'pro.popstas.claude-wt.answer';
export const MORE_ACTION = 'pro.popstas.claude-wt.more';
export const MORE_CTX = 'zz-TEST.Default.Keypad.13.0';
export const PLUGIN_DIR = 'pro.popstas.claude-wt.sdPlugin';
export const answerCtx = (key) => `zz-TEST.Default.Keypad.1${key}.0`;
export const ctx = (slot) => `zz-TEST.Default.Keypad.${slot}.0`;
export const svg = (label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><text>${label}</text></svg>`;
export const BLANK = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128"/></svg>';
/** A manager older than key 5 sends keys 1-4, a newer one all five. */
export const answerFrame = (version, ...labels) => ({
  version,
  keys: [1, 2, 3, 4].map((key) => ({ key, svg: labels[key - 1] ? svg(labels[key - 1]) : BLANK }))
});
export const answerFrame5 = (version, ...labels) => ({
  version,
  keys: [1, 2, 3, 4, 5].map((key) => ({ key, svg: labels[key - 1] ? svg(labels[key - 1]) : BLANK }))
});
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));


/** Live bindings: a fresh value for every test. */
export let manager, wss, child, received;
let out, server, socket;

/** Registers the hooks; call it inside `describe`. */
export function setupBoard() {
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'claude-wt-e2e-'));
    execFileSync(process.execPath, [join(import.meta.dirname, '../script/build-opendeck.mjs'), '--out', out]);
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  beforeEach(async () => {
    received = [];
    manager = { version: 'v1', labels: ['a', 'b'], known: ['v1'], hang: false, statuses: [], presses: [], slotsLong: false, slotsHeld: [], slotsGets: 0 };
    // `down` is a status for GET; `hang` makes only GET of the answers hang.
    Object.assign(manager, { slotsDown: 0, answers: { frame: answerFrame('a1'), down: 0, hang: false, gets: 0, presses: [], next: null, menu: null, slotsOnMore: null, slotsOnFrame: null, mores: [], long: false, held: [] } });
    // Like windows11-manager by the spec: quoted ETag, 304 without a body, 409
    // for an unknown version, no CORS headers.
    server = createServer((req, res) => {
      if (manager.hang) return; // accepts the request and never answers
      const url = new URL(req.url, 'http://localhost');
      const press = url.pathname.match(/^\/claude-wt\/slot\/(\d+)\/press$/);
      const { answers } = manager;
      const answerPress = url.pathname.match(/^\/claude-wt\/answers\/(\d+)\/press$/);
      if (req.method === 'GET' && url.pathname === '/claude-wt/answers') {
        answers.gets++;
        if (answers.hang) return;
        if (answers.down) return res.writeHead(answers.down).end();
        const etag = `"${answers.frame.version}"`;
        // A newer manager: the sign on every answer, `?wait=` with the current version is held.
        const sign = answers.long ? { 'x-answers-wait': '10000' } : {};
        if (answers.long && url.searchParams.get('wait') && req.headers['if-none-match'] === etag) {
          answers.held.push(res);
          res.on('close', () => (answers.held = answers.held.filter((other) => other !== res)));
          return;
        }
        if (req.headers['if-none-match'] === etag) return res.writeHead(304, { etag, 'cache-control': 'no-store', ...sign }).end();
        // The slots change together with the frame that brings them (the menu closing by itself).
        Object.assign(manager, answers.slotsOnFrame);
        answers.slotsOnFrame = null;
        res.writeHead(200, { etag, 'content-type': 'application/json', 'cache-control': 'no-store', ...sign });
        res.end(JSON.stringify(answers.frame));
      } else if (req.method === 'POST' && url.pathname === '/claude-wt/answers/more' && answers.menu) {
        // A manager that knows the "more" menu; an older one answers 404 below.
        answers.mores.push(url.search);
        answers.frame = answers.menu;
        // A newer manager puts the children of the session in the middle row
        // before it answers.
        Object.assign(manager, answers.slotsOnMore);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answers.menu));
      } else if (req.method === 'POST' && answerPress) {
        const version = url.searchParams.get('v');
        const status = version === answers.frame.version ? 200 : 409;
        const hold = url.searchParams.get('hold');
        answers.presses.push({ key: Number(answerPress[1]), version, status, ...(hold !== null && { hold }) });
        if (status === 200) Object.assign(answers, answers.next);
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answers.frame));
      } else if (req.method === 'GET' && url.pathname === '/claude-wt/slots') {
        manager.slotsGets++;
        if (manager.slotsDown) return res.writeHead(manager.slotsDown).end();
        const etag = `"${manager.version}"`;
        // A newer manager: the sign on every answer, `?wait=` with the current version is held.
        const sign = manager.slotsLong ? { 'x-slots-wait': '10000' } : {};
        if (manager.slotsLong && url.searchParams.get('wait') && req.headers['if-none-match'] === etag) {
          manager.slotsHeld.push(res);
          res.on('close', () => (manager.slotsHeld = manager.slotsHeld.filter((other) => other !== res)));
          return;
        }
        const status = req.headers['if-none-match'] === etag ? 304 : 200;
        manager.statuses.push(status);
        if (status === 304) return res.writeHead(304, { etag, 'cache-control': 'no-store', ...sign }).end();
        const slots = manager.labels.map((label, i) => ({ slot: i + 1, svg: svg(label) }));
        res.writeHead(200, { etag, 'content-type': 'application/json', 'cache-control': 'no-store', ...sign });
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
}

export const until = async (check, timeout = 5000) => {
  for (const deadline = Date.now() + timeout; Date.now() < deadline; await pause(20)) {
    const value = check();
    if (value) return value;
  }
  throw new Error(`timeout waiting for ${check}; got ${JSON.stringify(received)}`);
};
export const picturesOf = (context) =>
  received
    .filter((message) => message.event === 'setImage' && message.context === context)
    .map((message) => Buffer.from(message.payload.image.replace('data:image/svg+xml;base64,', ''), 'base64').toString());
export const pictures = (slot) => picturesOf(ctx(slot));
export const answerPictures = (key) => picturesOf(answerCtx(key));
export const emitTo = (action, context, event, column, settings) =>
  socket.send(
    JSON.stringify({
      event,
      action,
      context,
      device: 'zz-TEST',
      payload: { settings, coordinates: { row: 0, column }, controller: 'Keypad', state: 0, isInMultiAction: false }
    })
  );
export const emit = (event, slot, settings = {}) => emitTo(ACTION, ctx(slot), event, slot, settings);
export const emitAnswer = (event, key, settings = {}) => emitTo(ANSWER_ACTION, answerCtx(key), event, key, settings);
export const pushAnswer = (key) => ['keyDown', 'keyUp'].forEach((event) => emitAnswer(event, key));
export const managerUrl = () => `http://127.0.0.1:${server.address().port}`;
export const appear = (slot) => emit('willAppear', slot, { slot, managerUrl: managerUrl() });
export const appearAnswers = () => [1, 2, 3, 4, 5].forEach((key) => emitAnswer('willAppear', key, { key, managerUrl: managerUrl() }));
export const registered = () => until(() => received.find((message) => message.event === 'registerPlugin'));
