# StreamDock HTTP Button Plugin

A clean StreamDock plugin that displays content from a markdown file as button images and sends HTTP requests on button click.

## Features

- **Configurable MD File**: Set the path to a markdown file (relative to `public/` directory) that contains button content
- **HTTP Request on Click**: Configure a URL to send HTTP POST requests when buttons are pressed
- **SVG Button Images**: Automatically generates SVG images from markdown file content
- **Multi-line Text Support**: Each line in the MD file becomes a separate button with multi-line text display

## Project Structure

```
streamdock-http-button/
├── public/
│   ├── images/          # Plugin icons
│   ├── text.md          # Default markdown file with button content
│   └── interval.js      # Timer worker
├── src/
│   ├── hooks/           # Core hooks (plugin, property, i18n)
│   ├── plugin/          # Plugin logic and action handlers
│   ├── pages/           # Property inspector pages
│   ├── types/           # TypeScript definitions
│   └── manifest.cjs     # Plugin manifest
└── script/              # Build scripts
```

## Installation

1. Install dependencies:
```bash
npm install
```

2. Build the plugin:
```bash
npm run build
```

The plugin will be automatically copied to your StreamDock plugins directory.

## Development

Run the development server:
```bash
npm run dev
```

This will:
- Start Vite dev server on `http://localhost:5173`
- Watch for file changes
- Automatically copy files to StreamDock plugins directory

## Configuration

### Action Settings

Configure the plugin action in StreamDock's property inspector:

1. **MD File Path** (default: `text.md`)
   - Path to the markdown file relative to `public/` directory
   - Example: `text.md`, `content/buttons.md`

2. **HTTP URL** (required)
   - Full URL to send HTTP POST requests
   - Example: `https://example.com/api/button`

### Markdown File Format

Create a markdown file (e.g., `public/text.md`) with one line per button:

```
Button 1
Button 2
Button 3
Button 4
Button 5
```

Each line will be displayed as a separate button. Lines starting with "button content:" are ignored.

## HTTP Request Format

When a button is clicked, the plugin sends a POST request to the configured URL with the following body:

```json
{
  "path": "<line content from MD file>",
  "value": "<line content from MD file>"
}
```

For example, if the MD file contains:
```
lights/on
lights/off
```

Clicking the first button will send:
```json
{
  "path": "lights/on",
  "value": "lights/on"
}
```

## Plugin UUID

- Plugin UUID: `pro.popstas.httpbutton`
- Action UUID: `pro.popstas.httpbutton.httpButton`

## Building

Build for production:
```bash
npm run build
```

Preview production build:
```bash
npm start
```

## Running in Production

In production, StreamDock automatically launches the plugin with command-line arguments that provide the WebSocket connection details. The plugin checks for these arguments at runtime (see `src/hooks/plugin.ts:52`) to determine if it should connect to StreamDock:

- **Production mode**: When `window.argv` contains valid connection parameters, the plugin connects to StreamDock via WebSocket
- **Development mode**: When `window.argv` is missing or invalid, the plugin runs in development mode (no WebSocket connection)

### Production Setup

1. **Build the plugin**:
   ```bash
   npm run build
   ```

2. **Plugin location**: The build script automatically copies the plugin to:
   - Windows: `%APPDATA%\HotSpot\StreamDock\plugins\pro.popstas.httpbutton.sdPlugin`
   - The plugin files are copied automatically after build

3. **StreamDock launches the plugin**: When you add or use the plugin in StreamDock, it automatically:
   - Launches the HTML file (created by Vite build as `index.html`) from the plugin directory
   - Passes WebSocket connection parameters via `window.connectSDSocket()` function
   - These parameters populate `window.argv` with:
     - `argv[0]`: WebSocket port (string)
     - `argv[1]`: Plugin context UUID (string)
     - `argv[2]`: Registration event name (string, e.g., 'registerPlugin')
     - `argv[3]`: Plugin and application metadata (object)
     - `argv[4]`: Action payload (object, null for plugin, present for Property Inspector)

The plugin detects these parameters and automatically establishes a WebSocket connection to StreamDock for bidirectional communication. No manual setup is required - simply build the plugin and use it in StreamDock.

## OpenDeck

The same `imageButton` also exists as a plugin for [OpenDeck](https://github.com/nekename/OpenDeck) (Elgato-SDK
host that drives Mirabox/Ajazz boards). It lives in `opendeck/` and is a separate, small plugin: only the
`imageButton` action, no Vue, no build step. The StreamDock build is untouched.

Why not the StreamDock build as is: OpenDeck loads it (the manifest parses), but it cannot work there —
its plugin page runs in a webview and cannot read the picture because the slot server sends no CORS headers,
it ignores the WebSocket when the port arrives as a number, it matches actions as `<plugin dir>.<name>` while
OpenDeck's plugin id is the folder name (`...sdPlugin`), and OpenDeck appends `.png` to image paths itself.
The OpenDeck plugin therefore runs under **node** (>= 20), where none of this applies.

```bash
npm test                    # vitest: controller, settings, images, manifest, profile, property inspector, plugin end to end
npm run build:opendeck      # -> dist-opendeck/pro.popstas.httpbutton.sdPlugin
```

Install: copy `dist-opendeck/pro.popstas.httpbutton.sdPlugin` to `%APPDATA%\opendeck\plugins\`. OpenDeck reads
plugins at start; to pick up a new build without restarting it run `opendeck.exe --reload-plugin pro.popstas.httpbutton.sdPlugin`.
Node's log of the plugin is `%LOCALAPPDATA%\opendeck\logs\plugins\pro.popstas.httpbutton.sdPlugin.log`.

Settings of a key (the same names as in the StreamDock build): `imageUrl`, `actionUrl`, `updateInterval` (ms,
default 60000, minimum 1000), `title`. Set them in the property inspector, or write them into a profile file:

```bash
npm run opendeck:profile -- --positions 0,1,2,3,4 > Default.json      # slots 1-5 on the top row
npm run opendeck:profile -- --base existing/Default.json --out Default.json   # keep the other keys
```

OpenDeck profiles are `%APPDATA%\opendeck\profiles\<device>\<profile>.json` with `keys` of 18 entries
(`index = row * 6 + column`); the script prints the exact shape OpenDeck reads. It never writes into the
OpenDeck config by itself.

Behaviour: on `willAppear`, on every `updateInterval` and after every press the plugin fetches `imageUrl` and calls
`setImage` (only when the picture changed). `keyUp` POSTs `actionUrl`, then re-reads the picture; a failed press
shows OpenDeck's alert on the key. Non-square pictures are stretched by OpenDeck, not cropped.

### Moving StreamDock profiles to OpenDeck

`script/streamdock-to-opendeck.mjs` turns StreamDock profile manifests (`manifest.json` of an `.sdProfile`, the
`Actions["col,row"]` format) into OpenDeck profile files. It writes only into `--out`:

```bash
node script/streamdock-to-opendeck.mjs --out data/opendeck-profiles \
  data/pc-profiles/windows-controller.manifest.json data/pc-profiles/browser.manifest.json
# icons are read from data/pc-profiles/images/<manifest name>/ (copy the .sdProfile's Images folder there)
# --device 99-XXXX   device id (default: 99- + DeviceSerialNumber of the manifest)
# --multimedia-map 0=MediaPlayPause,1=MediaPrevTrack   StreamDock Multimedia actionIdx -> enigo key (the table is not known)
```

| StreamDock action | OpenDeck |
|---|---|
| `pro.popstas.httpbutton.imageButton` | this plugin (`imageUrl`, `actionUrl`, `title`, `updateInterval`; `imageName` dropped); an info screen (column 5) becomes a normal key |
| `system.website` | starter pack **Open URL** (`down` = URL, title kept, icon kept) |
| `system.hotkey` | starter pack **Simulate Input** (enigo tokens, `Cmd` = Windows key) |
| `system.open` | starter pack **Run Command** (`start "" "<path>"`) |
| `system.multimedia` | **Simulate Input** with a media key, only for indexes given in `--multimedia-map` |
| `profile.rotate` | starter pack **Switch Profile**, PC profile id -> profile name; empty id (= next page) is skipped |
| `device.brightness` | **Device Brightness** (`{}` = increase, `actionIdx 1` = decrease, step 10: inferred) |
| anything else | listed in `report.txt` with the reason, not converted |

Icons: OpenDeck stretches every picture to a square canvas, so a non-square icon is wrapped into a square SVG that
keeps its proportions; transparent icons are drawn on black.

How OpenDeck keeps profiles (from its sources):

- A device has one file per profile, `%APPDATA%\opendeck\profiles\<device>\<Name>.json` (subfolders become `folder/Name`);
  the profile id is the file name. The selected one is `profiles\<device>.json` = `{"selected_profile": "<Name>"}`;
  if that name has no file, an arbitrary profile is taken. There are no pages: a second page is a second profile.
- Keys per file: `keys` (18 for this board), the key's own icons live in `images\<device>\<Name>\Keypad.<n>.0\`.
- Switching: the **Switch Profile** action (`{"profile": "<Name>"}`), or automatically per application:
  `%APPDATA%\opendeck\applications.json` = `{"<app name>": {"<device>": "<Name>"}, "opendeck_default": {"<device>": "<Name>"}}`.
  `opendeck_default` applies whenever the focused application changes and has no entry of its own: that is the
  StreamDock "all applications" (`AppIdentifier "*"`) profile. Consequence: after Scene Shift to a second profile,
  the next change of the focused window brings the default one back.
- OpenDeck keeps profiles in memory and writes them back every 30 s, so files are replaced only while it is stopped.

To apply the converted files (do not do this while OpenDeck runs):

1. Quit OpenDeck from its tray icon (a hard kill can lose the last 30 s of edits) and copy
   `%APPDATA%\opendeck\profiles` and `applications.json` somewhere as a backup.
2. Copy the contents of the output dir into `%APPDATA%\opendeck\`: `profiles\<device>\*.json`, `profiles\<device>.json`,
   `images\<device>\...`, and `applications.json` (merge by hand if it is not empty). Install the plugins the profiles
   refer to first (this plugin and the starter pack).
3. An existing `Default.json` stays a profile of its own; remove it once the converted ones work.
4. Start OpenDeck and check `report.txt` against the board.

## License

This project is part of the StreamDock Plugin SDK.

