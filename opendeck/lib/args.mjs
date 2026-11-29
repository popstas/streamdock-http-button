/**
 * OpenDeck starts a node plugin as
 *   node plugin.mjs -port 57116 -pluginUUID <dir> -registerEvent registerPlugin -info <json>
 * (src-tauri/src/plugins/mod.rs). Same flags as the Elgato SDK.
 *
 * @param {string[]} argv arguments after the script name
 */
export function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length - 1; i += 2) {
    const flag = argv[i];
    if (flag.startsWith('-')) values[flag.replace(/^-+/, '')] = argv[i + 1];
  }

  const port = Number(values.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`invalid -port: ${values.port}`);
  }
  if (!values.pluginUUID) throw new Error('missing -pluginUUID');
  if (!values.registerEvent) throw new Error('missing -registerEvent');

  let info = {};
  try {
    info = values.info ? JSON.parse(values.info) : {};
  } catch {
    // -info is informational only; a malformed one must not stop the plugin.
  }

  return { port, pluginUUID: values.pluginUUID, registerEvent: values.registerEvent, info };
}
