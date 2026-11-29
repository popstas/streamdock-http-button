import { createRequire } from 'node:module';
import { ACTION_UUID, PLUGIN_UUID } from './lib/ids.mjs';

const require = createRequire(import.meta.url);
// Name, version and category come from the Mirabox manifest: one plugin, two builds.
const { i18n, Version } = require('../src/manifest.cjs');

// OpenDeck appends the extension itself (convert_icon in src-tauri/src/shared.rs),
// so image paths here carry none, unlike the Mirabox manifest.
export const ICON = 'images/icon';
export const DEFAULT_IMAGE = 'images/default';
export const PI_PATH = 'pi.html';
export const CODE_PATH = 'plugin.mjs';

/** The only action of the OpenDeck build, in the form OpenDeck reads it. */
export const IMAGE_BUTTON_ACTION = {
  Name: 'Image Button',
  UUID: ACTION_UUID,
  Tooltip: 'Image from a URL on the key; press sends a POST to the action URL',
  Icon: ICON,
  PropertyInspectorPath: PI_PATH,
  Controllers: ['Keypad'],
  SupportedInMultiActions: false,
  States: [
    {
      Image: DEFAULT_IMAGE,
      FontSize: 10,
      TitleAlignment: 'top',
      ShowTitle: true
    }
  ]
};

/** manifest.json of the OpenDeck build. */
export function buildManifest() {
  return {
    Name: i18n.en.Name,
    Author: 'popstas',
    Version,
    Description: 'Keys whose picture is fetched from a URL and whose press is an HTTP request',
    Icon: ICON,
    CategoryIcon: ICON,
    Category: i18n.en.Name,
    CodePath: CODE_PATH,
    OS: [{ Platform: 'windows' }, { Platform: 'linux' }, { Platform: 'mac' }],
    SDKVersion: 2,
    Actions: [IMAGE_BUTTON_ACTION]
  };
}

export { PLUGIN_UUID };
