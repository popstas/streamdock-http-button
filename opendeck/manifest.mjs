import { createRequire } from 'node:module';
import { ACTION_UUID } from './lib/ids.mjs';

const require = createRequire(import.meta.url);
// Name, version and category come from the Mirabox manifest: one plugin, two builds.
const { i18n, Version } = require('../src/manifest.cjs');

// OpenDeck appends the extension itself (convert_icon in src-tauri/src/shared.rs),
// so image paths here carry none, unlike the Mirabox manifest.
export const ICON = 'images/icon';
export const DEFAULT_IMAGE = 'images/default';
export const PI_PATH = 'pi.html';
export const CODE_PATH = 'plugin.mjs';

/**
 * A key action of an OpenDeck plugin, in the form OpenDeck reads it: the
 * plugin icon, the default picture, title on top.
 *
 * @param {{ Name: string, UUID: string, Tooltip: string, PropertyInspectorPath: string }} action
 */
export const keypadAction = ({ Name, UUID, Tooltip, PropertyInspectorPath }) => ({
  Name,
  UUID,
  Tooltip,
  Icon: ICON,
  PropertyInspectorPath,
  Controllers: ['Keypad'],
  SupportedInMultiActions: false,
  States: [{ Image: DEFAULT_IMAGE, FontSize: 10, TitleAlignment: 'top', ShowTitle: true }]
});

/** The only action of the OpenDeck build. */
export const IMAGE_BUTTON_ACTION = keypadAction({
  Name: 'Image Button',
  UUID: ACTION_UUID,
  Tooltip: 'Image from a URL on the key; press sends a POST to the action URL',
  PropertyInspectorPath: PI_PATH
});

/**
 * manifest.json of an OpenDeck plugin of this repo: node code, every OS.
 *
 * @param {{ Name: string, Version: string, Description: string, Category: string, CodePath: string, Actions: object[] }} plugin
 */
export const pluginManifest = ({ Name, Version: version, Description, Category, CodePath, Actions }) => ({
  Name,
  Author: 'popstas',
  Version: version,
  Description,
  Icon: ICON,
  CategoryIcon: ICON,
  Category,
  CodePath,
  OS: [{ Platform: 'windows' }, { Platform: 'linux' }, { Platform: 'mac' }],
  SDKVersion: 2,
  Actions
});

/** manifest.json of the OpenDeck build. */
export function buildManifest() {
  return pluginManifest({
    Name: i18n.en.Name,
    Version,
    Description: 'Keys whose picture is fetched from a URL and whose press is an HTTP request',
    Category: i18n.en.Name,
    CodePath: CODE_PATH,
    Actions: [IMAGE_BUTTON_ACTION]
  });
}
