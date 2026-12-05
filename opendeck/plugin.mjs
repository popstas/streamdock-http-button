// OpenDeck plugin: imageButton for pro.popstas.httpbutton.
//
// Runs under node (>= 20, OpenDeck starts `node plugin.mjs -port ...`). Node,
// not a browser page: the slot server answers without CORS headers, so a
// plugin living in a webview could never read the picture it draws.
import { createImageButtonController } from './lib/controller.mjs';
import { ACTION_UUID } from './lib/ids.mjs';
import { runPlugin } from './lib/run-plugin.mjs';

runPlugin(({ send, log }) => [createImageButtonController({ actionUuid: ACTION_UUID, send, log })]);
