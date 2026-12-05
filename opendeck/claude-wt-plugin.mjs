// OpenDeck plugin pro.popstas.claude-wt: claude-wt session slots and answers to
// an agent's questions on keys.
//
// Runs under node (>= 20) for the same reason as plugin.mjs: windows11-manager
// answers without CORS headers, so a webview could not read the slots.
import { createAnswersController } from './lib/claude-wt/answers.mjs';
import { createSlotController } from './lib/claude-wt/controller.mjs';
import { ACTION_UUID, ANSWER_ACTION_UUID, MORE_ACTION_UUID } from './lib/claude-wt/ids.mjs';
import { runPlugin } from './lib/run-plugin.mjs';

// Each one takes the messages of its own actions and has its own polls. The
// "more" keys belong to the answers: the answer to their press is a frame of the
// answer keys. A long press on a slot opens the same menu through it, and the
// menu opening or closing re-reads the slots: the middle row shows the children
// of the session while it is open.
runPlugin(({ send, log }) => {
  const answers = createAnswersController({
    actionUuid: ANSWER_ACTION_UUID,
    moreActionUuid: MORE_ACTION_UUID,
    send,
    log,
    onMenuChange: (managerUrl) => slots.refresh(managerUrl)
  });
  const slots = createSlotController({ actionUuid: ACTION_UUID, send, log, openMore: answers.openMore });
  return [slots, answers];
});
