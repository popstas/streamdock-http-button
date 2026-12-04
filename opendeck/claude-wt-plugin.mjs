// OpenDeck plugin pro.popstas.claude-wt: claude-wt session slots and answers to
// an agent's questions on keys.
//
// Runs under node (>= 20) for the same reason as plugin.mjs: windows11-manager
// answers without CORS headers, so a webview could not read the slots.
import { parseArgs } from './lib/args.mjs';
import { createAnswersController } from './lib/claude-wt/answers.mjs';
import { createSlotController } from './lib/claude-wt/controller.mjs';
import { ACTION_UUID, ANSWER_ACTION_UUID, MORE_ACTION_UUID } from './lib/claude-wt/ids.mjs';

const log = (...args) => console.log(new Date().toISOString(), ...args);

process.on('uncaughtException', (error) => log('uncaught exception:', error));
process.on('unhandledRejection', (reason) => log('unhandled rejection:', reason));

const { port, pluginUUID, registerEvent } = parseArgs(process.argv.slice(2));
log(`starting ${pluginUUID} on node ${process.version}, OpenDeck port ${port}`);

const socket = new WebSocket(`ws://127.0.0.1:${port}`);

const send = (message) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

// Each one takes the messages of its own actions and has its own polls. The
// "more" keys belong to the answers: the answer to their press is a frame of the
// answer keys. A long press on a slot opens the same menu through it, and the
// menu opening or closing re-reads the slots: the middle row shows the children
// of the session while it is open.
const answers = createAnswersController({
  actionUuid: ANSWER_ACTION_UUID,
  moreActionUuid: MORE_ACTION_UUID,
  send,
  log,
  onMenuChange: (managerUrl) => slots.refresh(managerUrl)
});
const slots = createSlotController({ actionUuid: ACTION_UUID, send, log, openMore: answers.openMore });
const controllers = [slots, answers];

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
  for (const controller of controllers) {
    // async: an exception thrown right away must not keep the message from the other one.
    (async () => controller.handle(message))().catch((error) => log('handler failed:', error));
  }
});

// After a hard kill of OpenDeck the process outlives it, and a stale copy
// would hold the registration the next start needs.
socket.addEventListener('close', () => {
  log('connection closed, exiting');
  for (const controller of controllers) controller.stopAll();
  process.exit(0);
});
socket.addEventListener('error', () => log('socket error'));
