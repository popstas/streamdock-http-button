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
const ANSWER_ACTION = 'pro.popstas.claude-wt.answer';
const MORE_ACTION = 'pro.popstas.claude-wt.more';
const MORE_CTX = 'zz-TEST.Default.Keypad.13.0';
const PLUGIN_DIR = 'pro.popstas.claude-wt.sdPlugin';
const answerCtx = (key) => `zz-TEST.Default.Keypad.1${key}.0`;
const ctx = (slot) => `zz-TEST.Default.Keypad.${slot}.0`;
const svg = (label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><text>${label}</text></svg>`;
const BLANK = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128"/></svg>';
/** A manager older than key 5 sends keys 1-4, a newer one all five. */
const answerFrame = (version, ...labels) => ({
  version,
  keys: [1, 2, 3, 4].map((key) => ({ key, svg: labels[key - 1] ? svg(labels[key - 1]) : BLANK }))
});
const answerFrame5 = (version, ...labels) => ({
  version,
  keys: [1, 2, 3, 4, 5].map((key) => ({ key, svg: labels[key - 1] ? svg(labels[key - 1]) : BLANK }))
});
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

  const until = async (check, timeout = 5000) => {
    for (const deadline = Date.now() + timeout; Date.now() < deadline; await pause(20)) {
      const value = check();
      if (value) return value;
    }
    throw new Error(`timeout waiting for ${check}; got ${JSON.stringify(received)}`);
  };
  const picturesOf = (context) =>
    received
      .filter((message) => message.event === 'setImage' && message.context === context)
      .map((message) => Buffer.from(message.payload.image.replace('data:image/svg+xml;base64,', ''), 'base64').toString());
  const pictures = (slot) => picturesOf(ctx(slot));
  const answerPictures = (key) => picturesOf(answerCtx(key));
  const emitTo = (action, context, event, column, settings) =>
    socket.send(
      JSON.stringify({
        event,
        action,
        context,
        device: 'zz-TEST',
        payload: { settings, coordinates: { row: 0, column }, controller: 'Keypad', state: 0, isInMultiAction: false }
      })
    );
  const emit = (event, slot, settings = {}) => emitTo(ACTION, ctx(slot), event, slot, settings);
  const emitAnswer = (event, key, settings = {}) => emitTo(ANSWER_ACTION, answerCtx(key), event, key, settings);
  const pushAnswer = (key) => ['keyDown', 'keyUp'].forEach((event) => emitAnswer(event, key));
  const managerUrl = () => `http://127.0.0.1:${server.address().port}`;
  const appear = (slot) => emit('willAppear', slot, { slot, managerUrl: managerUrl() });
  const appearAnswers = () => [1, 2, 3, 4, 5].forEach((key) => emitAnswer('willAppear', key, { key, managerUrl: managerUrl() }));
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

  it('serves slots and answers together, and shows the next question from the press itself', async () => {
    manager.answers.frame = answerFrame('a1', '1a', '1b');
    await registered();
    [1, 2].forEach(appear);
    appearAnswers();
    await until(() => pictures(2).length && answerPictures(5).length);
    expect([1, 2].map(pictures)).toEqual([[svg('a')], [svg('b')]]);
    expect([1, 2, 3, 4].map(answerPictures)).toEqual([[svg('1a')], [svg('1b')], [BLANK], [BLANK]]);
    // Not in the frame of this older manager: blank too.
    expect(answerPictures(5)).toHaveLength(1);
    expect(answerPictures(5)[0]).not.toContain('<text');
    expect(manager.answers.gets).toBe(1);

    // From the press on, polls of the answers hang: only its answer can bring the question.
    manager.answers.next = { frame: answerFrame('a2', '2a', '2b', '2c'), hang: true };
    pushAnswer(4); // blank
    pushAnswer(5); // blank, not in the frame
    pushAnswer(2);
    pushAnswer(1); // the first press is not answered yet
    await until(() => answerPictures(3).length === 2);
    expect([1, 2, 3, 4].map((key) => answerPictures(key).at(-1))).toEqual([svg('2a'), svg('2b'), svg('2c'), BLANK]);
    expect(manager.answers.presses).toEqual([{ key: 2, version: 'a1', status: 200 }]);

    // The next press goes with the new version, the slots still work.
    manager.answers.next = { frame: answerFrame5('a3', '3a', '3b', '3c', '3d', '3e') };
    pushAnswer(3);
    await until(() => answerPictures(5).at(-1) === svg('3e'));
    expect(manager.answers.presses.at(-1)).toEqual({ key: 3, version: 'a2', status: 200 });
    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'v1', status: 200 }]);

    // A manager that knows key 5 takes its press.
    manager.answers.next = { frame: answerFrame('a4', 'Enter') };
    pushAnswer(5);
    await until(() => answerPictures(1).at(-1) === svg('Enter'));
    expect(manager.answers.presses.at(-1)).toEqual({ key: 5, version: 'a3', status: 200 });
    expect(answerPictures(5).at(-1)).not.toContain('<text');
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);

  it('sends a held answer key with hold=1 while it is held, and nothing on its release', async () => {
    manager.answers.frame = answerFrame('a1', '1a', '1b');
    await registered();
    appearAnswers();
    await until(() => answerPictures(1).length);

    manager.answers.next = { frame: answerFrame('a2', '2a', '2b') };
    emitAnswer('keyDown', 1);
    await until(() => manager.answers.presses.length, 3000);
    expect(manager.answers.presses).toEqual([{ key: 1, version: 'a1', status: 200, hold: '1' }]);
    await until(() => answerPictures(1).at(-1) === svg('2a'));
    emitAnswer('keyUp', 1);
    await pause(300);
    expect(manager.answers.presses).toHaveLength(1);

    // A short press goes on keyUp, without the flag.
    pushAnswer(2);
    await until(() => manager.answers.presses.length === 2);
    expect(manager.answers.presses[1]).toEqual({ key: 2, version: 'a2', status: 200 });
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);

  it('with a manager that holds the request, a new frame is drawn at once, not on the next 2 s poll', async () => {
    await registered();
    manager.answers.long = true;
    appearAnswers();
    await until(() => answerPictures(1).length);
    await until(() => manager.answers.held.length === 1);
    const gets = manager.answers.gets;

    const frame = answerFrame('a2', 'x');
    const body = JSON.stringify(frame);
    manager.answers.frame = frame;
    const since = Date.now();
    for (const res of manager.answers.held.splice(0)) {
      res.writeHead(200, { etag: '"a2"', 'content-type': 'application/json', 'x-answers-wait': '10000' }).end(body);
    }
    await until(() => answerPictures(1).length === 2);
    expect(answerPictures(1)[1]).toBe(svg('x'));
    expect(Date.now() - since).toBeLessThan(500);

    // The next request is held again: no spinning.
    await until(() => manager.answers.held.length === 1);
    await pause(500);
    expect(manager.answers.gets).toBe(gets + 1);

    // A press while a request is held: the POST does not wait for it, the next keys come from its answer.
    manager.answers.next = { frame: answerFrame('a3', 'y') };
    const pressedAt = Date.now();
    pushAnswer(1);
    await until(() => manager.answers.presses.length);
    expect(manager.answers.presses).toEqual([{ key: 1, version: 'a2', status: 200 }]);
    await until(() => answerPictures(1).length === 3);
    expect(answerPictures(1)[2]).toBe(svg('y'));
    expect(Date.now() - pressedAt).toBeLessThan(500);
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);

  it('with a manager that holds the slots request, new slots are drawn at once and a press goes by their version', async () => {
    await registered();
    manager.slotsLong = true;
    appear(1);
    await until(() => pictures(1).length);
    await until(() => manager.slotsHeld.length === 1);
    const gets = manager.slotsGets;

    Object.assign(manager, { version: 'v2', labels: ['A'], known: ['v2'] });
    const slots = [{ slot: 1, svg: svg('A') }];
    const since = Date.now();
    for (const res of manager.slotsHeld.splice(0)) {
      res.writeHead(200, { etag: '"v2"', 'content-type': 'application/json', 'x-slots-wait': '10000' })
        .end(JSON.stringify({ version: 'v2', count: 1, slots }));
    }
    await until(() => pictures(1).length === 2);
    expect(pictures(1)[1]).toBe(svg('A'));
    expect(Date.now() - since).toBeLessThan(500);

    // The next request is held again: no spinning.
    await until(() => manager.slotsHeld.length === 1);
    await pause(500);
    expect(manager.slotsGets).toBe(gets + 1);

    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'v2', status: 200 }]);
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);

  it('keeps one poll working while the other one fails', async () => {
    manager.answers.down = 500;
    await registered();
    appear(1);
    appearAnswers();
    await until(() => pictures(1).length);
    Object.assign(manager, { version: 'v2', labels: ['A'] });
    await until(() => pictures(1).length === 2);
    expect(pictures(1)[1]).toBe(svg('A'));
    expect(answerPictures(1)).toEqual([]);

    manager.slotsDown = 500;
    Object.assign(manager.answers, { frame: answerFrame('a1', '1a', '1b'), down: 0 });
    await until(() => answerPictures(1).length);
    expect(answerPictures(1)).toEqual([svg('1a')]);
    manager.answers.frame = answerFrame('a2', '2a', '2b');
    await until(() => answerPictures(1).length === 2);
    expect(pictures(1)).toHaveLength(2);
  }, 20000);

  it('re-reads the slots as soon as the menu opens and closes, not on the next 2 s poll', async () => {
    await registered();
    appear(1);
    appear(2);
    appearAnswers();
    emitTo(MORE_ACTION, MORE_CTX, 'willAppear', 1, { managerUrl: managerUrl() });
    await until(() => pictures(2).length && answerPictures(1).length && picturesOf(MORE_CTX).length);

    manager.answers.menu = { ...answerFrame5('m1', 'terminal'), mode: 'menu' };
    manager.answers.slotsOnMore = { version: 'kids', labels: ['child1', 'child2'], known: ['v1', 'kids'] };
    const openedAt = Date.now();
    ['keyDown', 'keyUp'].forEach((event) => emitTo(MORE_ACTION, MORE_CTX, event, 1));
    await until(() => pictures(2).at(-1) === svg('child2'));
    const openTook = Date.now() - openedAt;
    expect(openTook).toBeLessThan(300);
    expect(pictures(1).at(-1)).toBe(svg('child1'));

    // A slot of the new row is pressed by its version.
    emit('keyDown', 1);
    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'kids', status: 200 }]);

    // The menu closes by itself (a timeout of the manager): the poll of the answers
    // brings it, and the slots follow at once. The manager changes them only when
    // it gives that frame, so the 2 s poll of the slots cannot be the one that wins.
    manager.answers.slotsOnFrame = { version: 'v3', labels: ['a', 'b'] };
    manager.answers.frame = answerFrame('a2', '1a');
    await until(() => answerPictures(1).at(-1) === svg('1a'), 3000);
    const closedAt = Date.now();
    await until(() => pictures(2).at(-1) === svg('b'), 3000);
    const closeTook = Date.now() - closedAt;
    expect(closeTook).toBeLessThan(300);
  }, 20000);

  it('opens the "more" menu from its key and by a long press on a slot, and alerts with an older manager', async () => {
    manager.answers.frame = answerFrame('a1', '1a', '1b');
    await registered();
    appear(1);
    appearAnswers();
    emitTo(MORE_ACTION, MORE_CTX, 'willAppear', 1, { managerUrl: managerUrl() });
    await until(() => pictures(1).length && answerPictures(1).length && picturesOf(MORE_CTX).length);
    expect(picturesOf(MORE_CTX)[0]).toContain('>...</text>');
    expect(picturesOf(MORE_CTX)[0]).not.toContain('#ffc107');

    // An older manager: 404, an alert on the key, the answer keys stay.
    ['keyDown', 'keyUp'].forEach((event) => emitTo(MORE_ACTION, MORE_CTX, event, 1));
    await until(() => received.some((message) => message.event === 'showAlert'));
    expect(received.filter((message) => message.event === 'showAlert')).toEqual([{ event: 'showAlert', context: MORE_CTX }]);
    expect(answerPictures(1)).toEqual([svg('1a')]);

    manager.answers.menu = { ...answerFrame5('m1', 'terminal', 'zed', 'explorer', 'codex', 'pr'), mode: 'menu' };
    ['keyDown', 'keyUp'].forEach((event) => emitTo(MORE_ACTION, MORE_CTX, event, 1));
    await until(() => answerPictures(5).at(-1) === svg('pr'));
    expect(manager.answers.mores).toEqual(['']);
    await until(() => picturesOf(MORE_CTX).at(-1).includes('#ffc107'));

    // Held past the threshold: the menu for the session of slot 1, the window is not raised.
    emit('keyDown', 1);
    await until(() => manager.answers.mores.length === 2, 3000);
    emit('keyUp', 1);
    expect(manager.answers.mores[1]).toBe('?slot=1&v=v1');
    await pause(300);
    expect(manager.presses).toEqual([]);

    // A short press still raises it.
    emit('keyDown', 1);
    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'v1', status: 200 }]);
    expect(manager.answers.mores).toHaveLength(2);
  }, 20000);
});
