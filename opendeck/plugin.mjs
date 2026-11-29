// OpenDeck plugin: imageButton for pro.popstas.httpbutton.
//
// Runs under node (>= 20, OpenDeck starts `node plugin.mjs -port ...`). Node,
// not a browser page: the slot server answers without CORS headers, so a
// plugin living in a webview could never read the picture it draws.
import { parseArgs } from './lib/args.mjs';
import { createImageButtonController } from './lib/controller.mjs';
import { ACTION_UUID } from './lib/ids.mjs';

const log = (...args) => console.log(new Date().toISOString(), ...args);

process.on('uncaughtException', (error) => log('uncaught exception:', error));
process.on('unhandledRejection', (reason) => log('unhandled rejection:', reason));

const { port, pluginUUID, registerEvent } = parseArgs(process.argv.slice(2));
log(`starting ${pluginUUID} on node ${process.version}, OpenDeck port ${port}`);

const socket = new WebSocket(`ws://127.0.0.1:${port}`);

const controller = createImageButtonController({
  actionUuid: ACTION_UUID,
  send: (message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  },
  log
});

socket.addEventListener('open', () => {
  socket.send(JSON.stringify({ event: registerEvent, uuid: pluginUUID }));
  log('registered');
});

socket.addEventListener('message', (event) => {
  let message;
  try {
    message = JSON.parse(String(event.data));
  } catch (error) {
    log('unreadable message from OpenDeck:', error);
    return;
  }
  Promise.resolve(controller.handle(message)).catch((error) => log('handler failed:', error));
});

// OpenDeck going away takes the socket with it. Leaving here matters: after a
// hard kill of OpenDeck the plugin process outlives it, and a stale copy would
// hold the registration the next start needs.
socket.addEventListener('close', () => {
  log('connection closed, exiting');
  controller.stopAll();
  process.exit(0);
});
socket.addEventListener('error', () => log('socket error'));
