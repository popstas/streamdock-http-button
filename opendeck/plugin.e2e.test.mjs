// Runs the real plugin.mjs as a child process against a fake OpenDeck socket
// and a fake slot server: registration, willAppear -> setImage, keyUp -> POST.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { ACTION_UUID, PLUGIN_DIR } from './lib/ids.mjs';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128"/></svg>';
const CTX = 'zz-TEST.Default.Keypad.0.0';

describe('plugin.mjs against a fake OpenDeck', () => {
  let slotServer, wss, child, presses, received, socket, waiters;

  const nextMessage = (predicate) =>
    new Promise((resolve, reject) => {
      const found = received.find(predicate);
      if (found) return resolve(found);
      const timer = setTimeout(() => reject(new Error(`timeout; got ${JSON.stringify(received)}`)), 5000);
      waiters.push((message) => {
        if (!predicate(message)) return false;
        clearTimeout(timer);
        resolve(message);
        return true;
      });
    });

  beforeEach(async () => {
    presses = 0;
    received = [];
    waiters = [];
    slotServer = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/claude-wt/slot/1/press') {
        presses++;
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      } else if (req.method === 'GET' && req.url === '/claude-wt/slot/1.svg') {
        // Like windows11-manager: no CORS headers at all.
        res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' }).end(SVG);
      } else res.writeHead(404).end();
    }).listen(0, '127.0.0.1');
    await once(slotServer, 'listening');

    wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(wss, 'listening');
    wss.on('connection', (ws) => {
      socket = ws;
      ws.on('message', (data) => {
        const message = JSON.parse(String(data));
        received.push(message);
        waiters = waiters.filter((waiter) => !waiter(message));
      });
    });

    child = spawn(
      process.execPath,
      [join(import.meta.dirname, 'plugin.mjs'), '-port', String(wss.address().port), '-pluginUUID', PLUGIN_DIR, '-registerEvent', 'registerPlugin', '-info', '{}'],
      { stdio: 'ignore' }
    );
  });

  afterEach(() => {
    child.kill();
    wss.close();
    slotServer.close();
  });

  it('registers, draws the slot picture, presses and exits when OpenDeck goes away', async () => {
    expect(await nextMessage((m) => m.event === 'registerPlugin')).toEqual({ event: 'registerPlugin', uuid: PLUGIN_DIR });

    const base = `http://127.0.0.1:${slotServer.address().port}/claude-wt/slot/1`;
    socket.send(
      JSON.stringify({
        event: 'willAppear',
        action: ACTION_UUID,
        context: CTX,
        device: 'zz-TEST',
        payload: { settings: { imageUrl: `${base}.svg`, actionUrl: `${base}/press` }, coordinates: { row: 0, column: 0 }, controller: 'Keypad', state: 0, isInMultiAction: false }
      })
    );
    const setImage = await nextMessage((m) => m.event === 'setImage');
    expect(setImage.context).toBe(CTX);
    expect(Buffer.from(setImage.payload.image.split(',')[1], 'base64').toString()).toBe(SVG);

    socket.send(JSON.stringify({ event: 'keyDown', action: ACTION_UUID, context: CTX, device: 'zz-TEST', payload: {} }));
    socket.send(JSON.stringify({ event: 'keyUp', action: ACTION_UUID, context: CTX, device: 'zz-TEST', payload: {} }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(presses).toBe(1);

    const exited = once(child, 'exit');
    wss.clients.forEach((client) => client.terminate());
    const [code] = await exited;
    expect(code).toBe(0);
  });
});
