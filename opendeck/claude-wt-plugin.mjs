// OpenDeck plugin pro.popstas.claude-wt: claude-wt session slots on keys.
//
// Runs under node (>= 20) for the same reason as plugin.mjs: windows11-manager
// answers without CORS headers, so a webview could not read the slots.
import { parseArgs } from './lib/args.mjs';
import { createSlotController } from './lib/claude-wt/controller.mjs';
import { ACTION_UUID } from './lib/claude-wt/ids.mjs';

const log = (...args) => console.log(new Date().toISOString(), ...args);

process.on('uncaughtException', (error) => log('uncaught exception:', error));
process.on('unhandledRejection', (reason) => log('unhandled rejection:', reason));

const { port, pluginUUID, registerEvent } = parseArgs(process.argv.slice(2));
log(`starting ${pluginUUID} on node ${process.version}, OpenDeck port ${port}`);

const socket = new WebSocket(`ws://127.0.0.1:${port}`);

const controller = createSlotController({
  actionUuid: ACTION_UUID,
  send: (message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  },
  log
});

socket.addEventListener('open', () => {
  socket.send(JSON.stringify({ event: registerEvent, uuid: pluginUUID }));
  log('registered'); // deploy-opendeck.sh waits for this word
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

// After a hard kill of OpenDeck the process outlives it, and a stale copy
// would hold the registration the next start needs.
socket.addEventListener('close', () => {
  log('connection closed, exiting');
  controller.stopAll();
  process.exit(0);
});
socket.addEventListener('error', () => log('socket error'));
