// What a node plugin of OpenDeck does around its controllers: registers on the
// socket, hands every message to each of them and exits with OpenDeck.
import { parseArgs } from './args.mjs';

/**
 * @param {(deps: { send: (message: object) => void, log: (...args: unknown[]) => void }) =>
 *   { handle: (message: object) => unknown, stopAll: () => void }[]} createControllers
 */
export function runPlugin(createControllers) {
  const log = (...args) => console.log(new Date().toISOString(), ...args);

  process.on('uncaughtException', (error) => log('uncaught exception:', error));
  process.on('unhandledRejection', (reason) => log('unhandled rejection:', reason));

  const { port, pluginUUID, registerEvent } = parseArgs(process.argv.slice(2));
  log(`starting ${pluginUUID} on node ${process.version}, OpenDeck port ${port}`);

  const socket = new WebSocket(`ws://127.0.0.1:${port}`);

  const send = (message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  const controllers = createControllers({ send, log });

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

  // OpenDeck going away takes the socket with it. Leaving here matters: after a
  // hard kill of OpenDeck the plugin process outlives it, and a stale copy would
  // hold the registration the next start needs.
  socket.addEventListener('close', () => {
    log('connection closed, exiting');
    for (const controller of controllers) controller.stopAll();
    process.exit(0);
  });
  socket.addEventListener('error', () => log('socket error'));
}
