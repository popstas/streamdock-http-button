// The property inspector page of a key: the form shows its settings, and every
// pause in typing sends them to OpenDeck.
import { parseActionInfo } from './pi-logic.mjs';

const SAVE_DELAY_MS = 300;

/**
 * Wires the form of an inspector page. OpenDeck calls the global
 * connectElgatoStreamDeckSocket when the frame is ready; the classic stub in
 * the page keeps its arguments in case that happens before this module ran.
 *
 * @param {object} options
 * @param {string[]} options.fields ids of the inputs, named as the settings keys
 * @param {(settings: Record<string, unknown>) => Record<string, unknown>} options.toForm what the form shows
 * @param {(settings: Record<string, unknown>, form: Record<string, string>) => Record<string, unknown>} options.fromForm
 *   settings to save; keys the form does not own survive
 * @param {(name: string, value: string) => string} [options.tidy] what a field shows once it is left
 */
export function mountInspector({ fields, toForm, fromForm, tidy }) {
  const $ = (id) => document.getElementById(id);

  function start(port, uuid, registerEvent, _info, actionInfo) {
    let { settings } = parseActionInfo(actionInfo);
    const status = $('status');
    let timer = null;

    const shown = toForm(settings);
    for (const name of fields) $(name).value = String(shown[name]);

    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ event: registerEvent, uuid })));
    socket.addEventListener('close', () => (status.textContent = 'Disconnected from OpenDeck'));

    const save = () => {
      settings = fromForm(settings, Object.fromEntries(fields.map((name) => [name, $(name).value])));
      if (socket.readyState !== WebSocket.OPEN) {
        status.textContent = 'Not connected, not saved';
        return;
      }
      socket.send(JSON.stringify({ event: 'setSettings', context: uuid, payload: settings }));
      status.textContent = 'Saved';
    };

    for (const name of fields) {
      $(name).addEventListener('input', () => {
        status.textContent = 'Saving...';
        clearTimeout(timer);
        timer = setTimeout(save, SAVE_DELAY_MS);
      });
      // Once the field is left, not while typing: show what is really saved.
      if (tidy) $(name).addEventListener('change', () => ($(name).value = tidy(name, $(name).value)));
    }
  }

  window.__piConnect = start;
  if (window.__piArgs) start(...window.__piArgs);
}

/**
 * Options for a claude-wt key: the form shows the normalised settings and
 * saves them on top of the stored ones.
 *
 * @param {string[]} fields
 * @param {(raw: unknown) => Record<string, unknown>} normalize
 * @param {{ tidy?: boolean }} [options] `tidy`: a field left shows its normalised value
 */
export const normalizedForm = (fields, normalize, { tidy = false } = {}) => ({
  fields,
  toForm: normalize,
  fromForm: (settings, form) => ({ ...settings, ...normalize(form) }),
  tidy: tidy ? (name, value) => String(normalize({ [name]: value })[name]) : undefined
});
