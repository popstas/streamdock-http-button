// Converts StreamDock (Mirabox) profile manifests into OpenDeck profiles.
//
// Pure logic: manifests and a list of available image files go in, profile
// objects, copy instructions for images and a "not carried over" list come out.
// script/streamdock-to-opendeck.mjs does the file work around it.
import { PLUGIN_DIR } from '../lib/ids.mjs';
import { normalizeSettings } from '../lib/settings.mjs';
import { buildManifest, IMAGE_BUTTON_ACTION } from '../manifest.mjs';
import { buildActionInstance, buildSlotKey, COLUMNS, KEY_COUNT, slotKeySettings } from '../profile.mjs';
import { hotkeyStep, hotkeyToRon, keyClickRon } from './hotkey.mjs';

export const STARTERPACK_DIR = 'com.amansprojects.starterpack.sdPlugin';
const STARTERPACK = 'com.amansprojects.starterpack';

/** The StreamDock slot a manifest key like "3,2" means, as an OpenDeck key index (row * 6 + column). */
export function positionFromKey(key) {
  const [column, row] = key.split(',').map(Number);
  if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || column >= COLUMNS || row < 0) {
    throw new Error(`unreadable key position: ${key}`);
  }
  const index = row * COLUMNS + column;
  if (index >= KEY_COUNT) throw new Error(`key position out of the 6x3 grid: ${key}`);
  return index;
}

/** `profile id` -> display name, from the `Pages.Current` of every manifest handed in. */
export function profileNames(manifests) {
  const names = {};
  for (const manifest of manifests) {
    const current = manifest.Pages?.Current;
    if (current && manifest.Name) names[current.replace(/\.sdProfile$/, '')] = manifest.Name;
  }
  return names;
}

// Actions that are deliberately not carried over, and why. Anything else that
// has no mapping gets the generic reason at the bottom.
const NOT_CARRIED = [
  [/^com\.hotspot\.streamdock\.weather\./, 'погода: решено не переносить'],
  [/^com\.mirabox\.streamdock\.calendar/, 'календарь: решено не переносить'],
  [/^com\.dahnandpartners\.btcticker\./, 'BTC: решено не переносить'],
  [/uptime-?kuma/i, 'uptime-kuma: решено не переносить'],
  [/^com\.hotspot\.streamdock\.memo/, 'memo: решено не переносить'],
  [/^pro\.popstas\.mqtt\./, 'mqtt: решено не переносить'],
  [/^com\.gabilan\.obs\.|\.obs\.studio\./, 'OBS: плагина под Windows нет, отдельное решение'],
  [/^de\.perdoctus\.streamdeck\.homeassistant\./, 'Home Assistant: отдельное решение позже'],
  [/^pro\.popstas\.activitytable\./, 'activityTable: отдельное решение позже'],
  [/^pro\.popstas\.httpbutton\.httpButton$/, 'httpButton (текст из md, с логином): отдельное решение позже'],
  [/^com\.hotspot\.streamdock\.device\.devsleep$/, 'devsleep: в OpenDeck это settings.sleep_timeout_minutes, не клавиша']
];

/** `start` opens a file, folder or program like a double click; "" is the window title it would otherwise eat. */
const openCommand = (path) => `start "" "${/^[a-z][a-z0-9+.-]*:\/\//i.test(path) ? path : path.replace(/\//g, '\\')}"`;

/**
 * @param {object} options
 * @param {{ manifest: Record<string, any>, imageFiles?: string[], imagesFrom?: string, imageSizes?: Record<string, [number, number]> }[]} options.sources
 *   PC profile manifests; `imageFiles` are the file names found in that profile's Images folder,
 *   `imageSizes` their pixel size where known
 * @param {Record<string, any>} options.starterpackManifest manifest.json of the OpenDeck starter pack on the target machine
 * @param {string} options.device OpenDeck device id, e.g. `99-0123456789AB`
 * @param {Record<number, string>} [options.multimediaMap] StreamDock Multimedia `actionIdx` -> enigo key name
 */
export function convertProfiles({ sources, starterpackManifest, device, multimediaMap = {} }) {
  const names = profileNames(sources.map((source) => source.manifest));
  const imageButtonManifest = buildManifest();
  const skipped = [];
  const notes = [];
  const profiles = [];

  for (const { manifest, imageFiles = [], imagesFrom = '', imageSizes = {} } of sources) {
    const profileName = manifest.Name;
    const keys = Array.from({ length: KEY_COUNT }, () => null);
    const images = [];
    const imageSet = new Set(imageFiles);

    const skip = (key, action, reason) =>
      skipped.push({ profile: profileName, key, index: positionFromKey(key), uuid: action.UUID, name: action.Name ?? '', reason });
    const note = (key, text) => notes.push({ profile: profileName, key, text });

    /** Custom icon of a StreamDock key -> file in the key's OpenDeck image folder. */
    const stateFor = (index, action, key) => {
      const state = {};
      const title = action.States?.[0]?.Title;
      if (typeof title === 'string' && title.trim()) state.text = title.trim();
      const file = action.States?.[0]?.Image;
      if (file && imageSet.has(file)) {
        // OpenDeck draws every picture onto a square canvas and stretches it. A StreamDock icon
        // of another shape (a wide logo) is therefore wrapped into a square SVG that keeps its proportions.
        const [width, height] = imageSizes[file] ?? [];
        const square = width && height && width !== height;
        const extension = square ? '.svg' : file.slice(file.lastIndexOf('.'));
        state.image = `0${extension}`;
        images.push({
          from: imagesFrom ? `${imagesFrom}/${file}` : file,
          to: `images/${device}/${profileName}/Keypad.${index}.0/0${extension}`,
          kind: square ? 'square-svg' : 'copy'
        });
        if (square) note(key, `картинка ${width}x${height} вписана в квадрат (иначе OpenDeck её растянет)`);
      } else if (file && /\.(png|jpe?g|gif|svg)$/i.test(file) && !file.includes('/')) {
        note(key, `картинка ${file} не найдена в папке Images профиля, оставлена иконка действия`);
      }
      return state;
    };

    const starter = (index, uuid, settings, action, key) =>
      buildActionInstance({
        position: index,
        pluginDir: STARTERPACK_DIR,
        pluginManifest: starterpackManifest,
        actionUuid: `${STARTERPACK}.${uuid}`,
        settings,
        state: stateFor(index, action, key)
      });

    for (const [key, action] of Object.entries(manifest.Actions ?? {})) {
      const index = positionFromKey(key);
      const uuid = action.UUID ?? '';
      const settings = action.Settings ?? {};

      if (uuid === IMAGE_BUTTON_ACTION.UUID) {
        const mapped = normalizeSettings({ ...settings, title: String(settings.title ?? '').trim() });
        const state = stateFor(index, { ...action, States: [{ ...action.States?.[0], Image: undefined }] }, key);
        const slot = slotKeySettings(mapped);
        // imageName only named the picture cache file of the StreamDock build.
        keys[index] = slot
          ? buildSlotKey(index, slot, state)
          : buildActionInstance({
              position: index,
              pluginDir: PLUGIN_DIR,
              pluginManifest: imageButtonManifest,
              actionUuid: uuid,
              settings: mapped,
              state
            });
        if (action.Controller === 'Information') {
          note(key, `инфо-экран (col ${key.split(',')[0]}) стал обычной клавишей ${index}; картинка там меньше (82x82 вместо 95x95)`);
        } else if (index % COLUMNS === COLUMNS - 1) {
          note(key, `клавиша ${index} в шестой колонке: картинка там меньше (82x82 вместо 95x95)`);
        }
      } else if (uuid === 'com.hotspot.streamdock.system.website') {
        const url = String(settings.path ?? '').trim();
        if (!url) {
          skip(key, action, 'пустой адрес');
          continue;
        }
        if (settings.openInBrowser === false) note(key, 'openInBrowser=false не поддерживается, адрес откроется в браузере по умолчанию');
        if (settings.browser) note(key, `выбранный браузер «${settings.browser}» не переносится, открывается браузер по умолчанию`);
        keys[index] = starter(index, 'openurl', { down: url, up: '', anticlockwise: '', clockwise: '' }, action, key);
      } else if (uuid === 'com.hotspot.streamdock.system.hotkey') {
        const result = hotkeyToRon(hotkeyStep(settings));
        if ('skip' in result) {
          skip(key, action, result.skip);
          continue;
        }
        keys[index] = starter(index, 'inputsimulation', { down: result.ron, up: '', anticlockwise: '', clockwise: '' }, action, key);
      } else if (uuid === 'com.hotspot.streamdock.system.open') {
        const path = String(settings.path ?? '').trim();
        if (!path) {
          skip(key, action, 'пустой путь');
          continue;
        }
        keys[index] = starter(index, 'runcommand', { down: openCommand(path), up: '', rotate: '', file: '', show: false }, action, key);
      } else if (uuid === 'com.hotspot.streamdock.system.multimedia') {
        const mediaKey = multimediaMap[settings.actionIdx ?? 0];
        if (!mediaKey) {
          skip(key, action, `Multimedia actionIdx=${settings.actionIdx ?? 0}: соответствие клавише неизвестно (передай --multimedia-map)`);
          continue;
        }
        keys[index] = starter(index, 'inputsimulation', { down: keyClickRon(mediaKey), up: '', anticlockwise: '', clockwise: '' }, action, key);
      } else if (uuid === 'com.hotspot.streamdock.profile.rotate') {
        const target = String(settings.ProfileUUID ?? '').replace(/\.sdProfile$/, '');
        if (!target) {
          skip(key, action, 'Scene Shift без ProfileUUID — «следующая страница» своего профиля; страницы в OpenDeck нет');
          continue;
        }
        const name = names[target];
        if (!name) {
          skip(key, action, `Scene Shift на профиль ${target}, которого нет среди переданных манифестов`);
          continue;
        }
        keys[index] = starter(index, 'switchprofile', { profile: name }, action, key);
      } else if (uuid === 'com.hotspot.streamdock.device.brightness') {
        // {} on the PC is the "brighter" key (its default picture is keybrightness_increase),
        // {actionIdx: 1} the "dimmer" one. Inferred from the shipped profiles, the step size is a guess.
        const decrease = settings.actionIdx === 1;
        keys[index] = starter(index, 'devicebrightness', { action: decrease ? 'decrease' : 'increase', value: 10 }, action, key);
        note(key, `Brightness ${decrease ? 'actionIdx=1 -> decrease' : '{} -> increase'}, шаг 10: сопоставление выведено из профилей-образцов`);
      } else {
        const known = NOT_CARRIED.find(([pattern]) => pattern.test(uuid));
        skip(key, action, known ? known[1] : 'нет соответствия в OpenDeck');
      }
    }

    profiles.push({ name: profileName, profile: { infobars: [], keys, sliders: [] }, images });
  }

  const defaultFor = sources.find(({ manifest }) => manifest.AppIdentifier === '*' || manifest.AppIdentifier0 === '*');
  return {
    profiles,
    skipped,
    notes,
    selectedProfile: defaultFor?.manifest.Name ?? profiles[0]?.name,
    applications: defaultFor ? { opendeck_default: { [device]: defaultFor.manifest.Name } } : {}
  };
}

/** Plain-text list of what did not make it over, one line each. */
export function formatReport({ profiles, skipped, notes }) {
  const lines = [];
  for (const { name, profile } of profiles) {
    const filled = profile.keys.filter(Boolean).length;
    lines.push(`# ${name}: перенесено клавиш ${filled}`);
  }
  lines.push('', '# Пропущено (профиль, позиция col,row -> index, UUID, причина)');
  for (const item of skipped) lines.push(`${item.profile} | ${item.key} -> ${item.index} | ${item.uuid} | ${item.reason}`);
  lines.push('', '# Замечания');
  for (const note of notes) lines.push(`${note.profile} | ${note.key} | ${note.text}`);
  return lines.join('\n') + '\n';
}
