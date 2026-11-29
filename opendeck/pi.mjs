import { formFromSettings, parseActionInfo, settingsFromForm } from './lib/pi-logic.mjs';

const FIELDS = ['imageUrl', 'actionUrl', 'title', 'updateInterval'];
const SAVE_DELAY_MS = 300;

const $ = (id) => document.getElementById(id);

function start(port, uuid, registerEvent, _info, actionInfo) {
  let settings = parseActionInfo(actionInfo).settings;
  const status = $('status');
  let timer = null;

  const form = formFromSettings(settings);
  for (const name of FIELDS) $(name).value = form[name];

  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  socket.addEventListener('open', () => socket.send(JSON.stringify({ event: registerEvent, uuid })));
  socket.addEventListener('close', () => (status.textContent = 'Disconnected from OpenDeck'));

  const save = () => {
    settings = settingsFromForm(settings, Object.fromEntries(FIELDS.map((name) => [name, $(name).value])));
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
  }
}

// OpenDeck calls this global when the inspector frame is ready. The classic
// stub in pi.html may have been called before this module ran.
window.__piConnect = start;
if (window.__piArgs) start(...window.__piArgs);
