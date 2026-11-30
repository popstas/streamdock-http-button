import { normalizeAnswerSettings } from './lib/claude-wt/settings.mjs';
import { parseActionInfo } from './lib/pi-logic.mjs';

const FIELDS = ['key', 'managerUrl'];
const SAVE_DELAY_MS = 300;

const $ = (id) => document.getElementById(id);

function start(port, uuid, registerEvent, _info, actionInfo) {
  // Keys the form does not own survive a save.
  let { settings } = parseActionInfo(actionInfo);
  const status = $('status');
  let timer = null;

  const shown = normalizeAnswerSettings(settings);
  for (const name of FIELDS) $(name).value = String(shown[name]);

  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  socket.addEventListener('open', () => socket.send(JSON.stringify({ event: registerEvent, uuid })));
  socket.addEventListener('close', () => (status.textContent = 'Disconnected from OpenDeck'));

  const save = () => {
    const form = Object.fromEntries(FIELDS.map((name) => [name, $(name).value]));
    settings = { ...settings, ...normalizeAnswerSettings(form) };
    if (socket.readyState !== WebSocket.OPEN) {
      status.textContent = 'Not connected, not saved';
      return;
    }
    socket.send(JSON.stringify({ event: 'setSettings', context: uuid, payload: settings }));
    status.textContent = 'Saved';
  };

  for (const name of FIELDS) {
    $(name).addEventListener('input', () => {
      status.textContent = 'Saving...';
      clearTimeout(timer);
      timer = setTimeout(save, SAVE_DELAY_MS);
    });
    // Once the field is left, not while typing: show what is really saved.
    $(name).addEventListener('change', () => {
      $(name).value = String(normalizeAnswerSettings({ [name]: $(name).value })[name]);
    });
  }
}

// OpenDeck calls this global when the inspector frame is ready. The classic
// stub in claude-answer-pi.html may have been called before this module ran.
window.__piConnect = start;
if (window.__piArgs) start(...window.__piArgs);
