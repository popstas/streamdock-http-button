// Identifiers shared by the OpenDeck plugin, its manifest and the profile
// generator. A test pins them to src/manifest.cjs, so the OpenDeck build can
// never drift away from the Mirabox one.
export const PLUGIN_UUID = 'pro.popstas.httpbutton';
export const ACTION_UUID = `${PLUGIN_UUID}.imageButton`;

// OpenDeck names a plugin by its folder, extension included.
export const PLUGIN_DIR = `${PLUGIN_UUID}.sdPlugin`;
