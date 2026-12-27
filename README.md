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

`opendeck/` holds two separate plugins for OpenDeck, built and deployed side by side:

| Plugin | Action | For |
|---|---|---|
| `pro.popstas.httpbutton` | Image Button (`imageButton`) | any picture URL + any POST URL, each key polls on its own |
| `pro.popstas.claude-wt` | Claude session slot (`slot`), Claude answer (`answer`), Claude more (`more`) | claude-wt session slots and answers to agents' questions, both served by windows11-manager, see [below](#claude-wt-plugin) |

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
npm run build:opendeck      # -> dist-opendeck/pro.popstas.httpbutton.sdPlugin and pro.popstas.claude-wt.sdPlugin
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

### claude-wt plugin

`pro.popstas.claude-wt` draws the claude-wt session slots and raises the window that is drawn on the pressed key.
Spec: `docs/superpowers/specs/2026-11-30-claude-wt-opendeck-plugin-design.md`. Key settings: `slot` (from 1) and
`managerUrl` (default `http://127.0.0.1:9722`). It needs a windows11-manager that serves `GET /claude-wt/slots`.

- One poll per manager address (normally one for the whole plugin): `GET /claude-wt/slots` every 2 s with
  `If-None-Match`, timeout 1.5 s, only while at least one key is on screen. `setImage` goes only to keys whose
  picture changed. A key that comes back (profile switch) is drawn from memory.
- Long poll (since 1.6.0), the same as the [answer keys'](#claude-wt-plugin) one: a newer manager puts
  `X-Slots-Wait: <ms>` on every answer about the slots (`200` and `304`). Then the plugin holds one request at a time,
  `GET /claude-wt/slots?wait=8000` with `If-None-Match`, and asks again as soon as the answer is drawn. The request
  times out after 9.5 s. After a failure: a pause of 2 s, and the next request does not wait; a `304` to a held
  request sooner than 1 s (or a `200` with the same version to `If-None-Match`) also pauses 2 s, then asks with `wait` again. The first request never waits. Out-of-turn
  re-reads (a `409`, the menu, a long press) abort the request under way and ask at once, with `wait` (after a failure, in its
  pause or its retry, without it): the manager holds it again if nothing changed; after a `409` without `If-None-Match`, so it answers at once. An answer with the
  sign but without an `ETag` cannot be held and goes back to every 2 s. Without the sign: every 2 s, as before; the
  sign is read on every answer. An older plugin never sends `wait` and gets the same answers as before.
- `keyUp` sends `POST /claude-wt/slot/N/press?v=<version of the last received poll>`. `409` (the manager no longer
  knows that version, nothing was raised): the slots are re-read at once, the press is never repeated. `429`: ignored. Other failures show
  OpenDeck's alert. Without a known version nothing is sent.
- No successful answer for about 10 s: the last picture is dimmed and gets an amber "устарело" strip. The first
  successful answer (`304` too) removes it. An HTTP error or an unreadable answer counts as no answer.
- A slot above `count` is a blank key, its press does nothing.
- Long press (held 500 ms): opens the ["more" menu](#the-more-key) for the session of this slot instead of raising its
  window. It fires while the key is held; the release after it does nothing. The slot and the version of the slots are
  taken on `keyDown`; if the slots changed while the key was held, nothing is sent (a line in the log). It sends
  `POST /claude-wt/answers/more?slot=N&v=<version>` to the `managerUrl` of the slot key, and the answer is drawn on the
  answer keys of the same `managerUrl`. `409` (the slots are outdated): they are re-read at once, without an alert. `404`
  (an older manager) and other failures: OpenDeck's alert on the slot key. A short press raises the window as before.
  After a `200` the slots are re-read at once (see below).
- While the "more" menu is open, a newer manager shows the children of its session in the middle row instead of the
  usual slots, as a new version of `/claude-wt/slots`. So the slots do not wait for the 2 s poll: whenever a frame of
  the answer keys of the same `managerUrl` opens or closes the menu (`mode: 'menu'` appears or goes, whatever did it:
  the "more" key, a long press, a menu item, the manager's timeout), and after a long press answered `200`, the slots
  are polled at once, an ordinary poll with `If-None-Match`. The row changes about one request after the frame. An
  older manager answers `304`, and nothing changes. Only while slot keys of that manager are on screen. With the long
  poll the manager answers the held request itself when the menu changes the row; the re-read restarts the long poll
  (see above) and costs a request.
- Log: `%LOCALAPPDATA%\opendeck\logs\plugins\pro.popstas.claude-wt.sdPlugin.log`. Every new version is a line with
  the time and the redrawn slots (`version ..., setImage for slots: 2`), which is what the latency is measured by.

#### Answer keys

Five "Claude answer" keys, the whole top row, show the options of the current question of the agent in the active window (`1a 1b 1c 1d 1e`),
question by question, then Enter on the key of the last answer. A press makes the manager type the option (`1a `)
into the terminal.
Two more "Claude answer" keys, `key` 6 and 7, sit on the bottom row: the manager draws on them the session list and
Answer of ccfzf-picker (with the number of unread sessions), and the actions of Answer while its window is active.
`--add-answers` does not put them on a profile.
Spec: `docs/superpowers/specs/2026-11-30-claude-wt-answers-design.md`. Key settings: `key` (1-7) and `managerUrl`
(same default). It needs a windows11-manager that serves `/claude-wt/answers`, which answers only to requests from its
own machine, addressed to `127.0.0.1` or `localhost`. With an older manager the keys go blank after about 10 s.

- Keys 1-4 must be in every answer of the manager, keys 5-7 may be missing: an older manager does not send them, such
  a key is then blank, and a press on it is dropped. An answer without one of keys 1-4, or with an empty picture of any
  key, is unreadable, as before. The other way round, an older plugin ignores the extra keys in the answer, and its key
  settings read an unknown `key` as key 1. Deploy the plugin before adding new keys to the profile.

- Their own poll, `GET /claude-wt/answers`, works like the one of the slots and is independent of it: a failure of one
  does not affect the other.
- Long poll. A newer manager puts `X-Answers-Wait: <ms>` on every answer about the keys (`200` and `304`). Then the
  plugin holds one request at a time, `GET /claude-wt/answers?wait=8000` with `If-None-Match`: the manager answers as
  soon as the keys change (`200`) or after 8 s (`304`), the answer is drawn and the next request goes at once. The keys
  follow the active window in about 0.1 s instead of up to 2 s. 8 s is under the stale mark (about 10 s): a quiet
  manager answers before the keys could go blank. The request times out after 9.5 s. After a failure: a pause of 2 s,
  as before, and the next request does not wait, so the keys come back at once; a `304` to a held request that comes
  back sooner than 1 s (or such a `200` with the version the plugin already has) also pauses 2 s, so a manager that
  does not wait cannot make it spin; the unconditional answer after a press is not counted. A rollback (see below)
  aborts the request under way, the retry without `wait` too, and asks again at once (a cut retry again without
  `wait`); with every 2 s the newer request cuts the older one, so there is one per manager. A `200` with the sign but
  without an `ETag` cannot be held and goes back to every 2 s. The first request of every manager never waits.
- An older manager has no `X-Answers-Wait`: the plugin polls every 2 s, never with `wait`. The sign is read on every
  answer, so a manager updated or rolled back in place is followed: the plugin moves to the long poll or back. An older
  plugin never sends `wait`, and a newer manager answers it at once, as before.
- A press counts only if the key shows the same picture of the same version on `keyDown` and on `keyUp`. Otherwise a
  push that began on `1a` and ended on Enter would send Enter. A dropped press is a line in the log.
- `keyUp` sends `POST /claude-wt/answers/K/press?v=<version>` without a body: what to type is up to the manager. Until it
  is answered (timeout 10 s), other presses on keys of this manager are dropped, with a line in the log. A press on a
  blank key (a picture without `<text`) is dropped too, without a line.
- Long press (held 500 ms, the same timer as on a slot key): `POST /claude-wt/answers/K/press?v=<version on keyDown>&hold=1`,
  once, while the key is still held; the release after it sends nothing. What a long press means is up to the manager
  (e.g. the option and then dictation); the flag goes with any answer key. If the key changed while it was held, nothing
  is sent, as with a short press. The answer is handled as the answer to a short press. An older manager ignores `hold`
  and takes it for a short press.
- The answer to a press carries the new keys, also on `409`. They are drawn at once, and polls started before that are
  dropped, so the previous question does not come back.
- An accepted press (`200` with `queued: true`) is answered before anything is typed: the next step is shown at once and
  its keys can be pressed. What became of the press comes from one more request in the background,
  `GET /claude-wt/answers/result?v=<version the press was sent with>` (timeout 10 s):
  - `sent`: only a line in the log;
  - `refused` or `unclear`: the manager has gone back to the first step it has not confirmed. OpenDeck's alert on the
    pressed key, and the keys are polled at once;
  - `dropped` (an earlier press failed, so this one was not typed): the same poll without an alert;
  - no result (`404`, another status, an unreadable answer, an error or a timeout): the same alert and poll. It is not
    known whether the press was typed, although the log calls this a rollback too.

  Keys are never taken from a result. While another press waits for its answer, the poll is put off until right after it.
  A press is never repeated.
- An older manager types first and answers without `queued`. Its `500` may carry keys too. It is not asked for a result.
- OpenDeck's alert on the answer to a press itself: the manager gave a reason for refusing, answered `500`, gave an
  unreadable answer or none. A `409` without a reason (an outdated or a repeated press) only updates the keys.
- No successful answer for about 10 s (the same limit as on slots): the keys go blank, nothing is sent. The first
  successful answer (`304` too) brings the pictures back.
- Log: `press of key 2 shown in 12 ms, setImage for keys: 1, 2, 3`, then `press of key 2 sent in 150 ms` or
  `press of key 2 rolled back in 150 ms: refused (<reason>)` (or `unclear (<reason>)`, `dropped`, `no result (<error>)`).
  Both times are from `keyUp`. Any other answer with keys, from an older manager too, is one line:
  `press of key 2 answered 409, setImage for keys: 1, 2, 3 in 12 ms`.

#### The "more" key

"Claude more" (`pro.popstas.claude-wt.more`) is one key, on the bottom row. A press turns the five answer keys into a
menu for the session of the active window, `terminal zed explorer agent pr`; one more press on it, a menu item or about
10 s without a press bring the main screen back. `agent` is the one item that does not: it turns the keys into a second
level, one key per agent the manager can start in the session's folder (`codex`, `agy`, without the session's own one),
with its own 10 s; a press there starts that agent and brings the main screen back. The menu is built and run by the
manager: the answer keys draw and press whatever `/claude-wt/answers` gives them, menu items included. Key setting:
`managerUrl` (same default).

- `keyUp` sends `POST /claude-wt/answers/more` without a body. `200` carries a frame of the answer keys, as
  `GET /claude-wt/answers` does (`{version, keys, mode}`); it is drawn at once, and polls started before it are dropped,
  as after a press.
- The key says `...` (three dots). While the last frame of its manager has `mode: 'menu'`, it is amber: the menu is open. A frame
  without it, or a manager that has been silent for about 10 s, makes it dark again. The key keeps its manager polled
  even when no answer key is on screen.
- It shares the lock of the answer keys: while a press of an answer key waits for its answer, a press on "more" is
  dropped, and the other way round, with a line in the log. An answer key pressed during the switch could land on a
  menu item.
- An older manager answers `404`: OpenDeck's alert on the key and one line in the log
  (`more answered 404 (the manager has no "more" menu) in 3 ms`); nothing else changes. Other failures alert too.
  An older plugin has no such key, so a newer manager never opens the menu for it.
- Log: `more shown in 12 ms, menu open, setImage for keys: 1, 2, 3, 4, 5, more`; a long press on a slot logs
  `more for slot 3 ...`.

#### Putting the "more" key into a profile

Deploy the plugin first, with a restart of OpenDeck: its manifest gains an action. Then, as for the answer keys:

1. Wait 31 s after the last edit in OpenDeck and quit it from the tray icon. **It must stay stopped until step 4.**
2. Back up the live profile next to it, under a name that does not end in `.json`.
3. Convert a copy of the **live** file and put the result in its place:

   ```bash
   npm run opendeck:profile -- --add-more --more-position 14 --replace --base "Windows Controller.json" --out more.json
   # put the "more" key on 14, replaced: com.amansprojects.starterpack.inputsimulation {...,"down":"[k(ctrl,p),k(Return),k(ctrl,r)]",...}
   ```

   On "Windows Controller" position 14 is the "да, Enter" key: it sends Ctrl+Enter, which AutoHotkey on the laptop
   catches in terminals and turns into `да` + Enter. The bare Enter on 13 stays.

   `--more-position` is required (0-17). A key on that position is replaced only with `--replace`, and the script names
   it; without `--replace` it is an error, and nothing is written. A "more" key that is there already stays, so a second
   run writes the same profile. Every other key stays as it was. `--base` is never changed, and `--out` must be another
   file. Not together with `--add-answers` or `--migrate-slots`.
4. Start OpenDeck and check the board and the plugin log.

Rollback: quit OpenDeck, put the backup back, start it.

#### Adding the answer keys to a profile

Deploy the manager and the plugin first, then:

1. Wait 31 s after the last edit in OpenDeck and quit it from the tray icon. **It must stay stopped until step 4.**
2. Back up the live profile next to it, under a name that does not end in `.json` (as below).
3. Convert a copy of the **live** file and put the result in its place:

   ```bash
   npm run opendeck:profile -- --add-answers --base "Windows Controller.json" --out answers.json
   # added 5 answer keys: 0 -> key 1, 1 -> key 2, 2 -> key 3, 3 -> key 4, 4 -> key 5
   ```

   Other places: `--answer-positions 12,13,14,15,17` (five different positions 0-17, for keys 1-5 in this order; four
   positions, as before key 5, are an error that says so). An occupied position is an error with its number, and nothing
   is written; `--positions` is not accepted here. Every other key stays as it was. A position that already holds the
   answer key with the same number keeps it with its settings, so a board with keys 1-4 on 0-3 gets only key 5
   (`added 1 answer keys: 4 -> key 5`). A second run writes the same profile. `--base` is never changed, and `--out` must be another file. Not together
   with `--migrate-slots`.
4. Start OpenDeck and check the board and the plugin log.

Rollback: quit OpenDeck, put the backup back, start it.

#### Deploying and moving the profile

`data/scripts/deploy-opendeck.sh` (outside git, targets nb only) takes `--plugin httpbutton` (default) or
`--plugin claude-wt`, one plugin per run. `REPO_ROOT=<dir>` builds another checkout, e.g. a worktree.
`--reload` restarts only the chosen plugin. Whether it also picks up a plugin folder OpenDeck has not seen
before is not checked, so the first install below goes with a restart of OpenDeck.

The script takes the `claude-wt deploy` claim of the target `nb:streamdock-http-button` (ccfzf ADR 0002; both plugins
share one claim, `--no-build` takes it too, `--dry-run` does not) before the first tar/scp/ssh. If another live session
holds the target, the script stops and names the holder: wait until it merges and returns the board to master. A branch
stays on nb until it is merged; then deploy master from the main checkout, which releases the claim. The build carries
`deploy-stamp.json` (commit, branch, dirty) into the plugin folder; before the merge run
`claude-wt deploy check --target nb:streamdock-http-button --branch <branch>` to compare nb with the branch.

Order for moving the slot keys of "Windows Controller" from `imageButton`:

1. Deploy the windows11-manager that serves `/claude-wt/slots`; check it on the machine:
   `curl -i http://127.0.0.1:9722/claude-wt/slots`.
2. `./data/scripts/deploy-opendeck.sh --plugin claude-wt` (no `--reload`). Keep `pro.popstas.httpbutton`
   installed: other keys (the usage pictures) still use it.
3. Wait 31 s after the last edit in OpenDeck, then quit it from the tray icon. **It must stay stopped until step 6**:
   it keeps profiles in memory and writes them back every 30 s, over any edit.
4. Back up the live profile next to it, under a name that does not end in `.json` (every `.json` there is a profile):
   `%APPDATA%\opendeck\profiles\<device>\Windows Controller.json` -> `Windows Controller.json.bak-<date>-claude-wt`.
5. Convert a copy of the **live** file (not the old one in `data/opendeck-profiles/`) and put the result in its place:

   ```bash
   npm run opendeck:profile -- --migrate-slots --base "Windows Controller.json" --out migrated.json
   # moved 5 keys: 1 -> slot 5, 4 -> slot 4, 8 -> slot 3, 12 -> slot 2, 15 -> slot 1
   ```

   Stop if the list differs. All five keys move at once, never some of them: the plugin's poll refreshes the
   manager's latest snapshot, and an old key, which presses without `v`, could raise a window it does not show. Only `imageButton` keys whose `imageUrl` and `actionUrl` are both
   `.../claude-wt/slot/N` of the same slot are moved, at any position; every other key stays as it was.
   With nothing to move the script exits with 1 and writes nothing.
6. Start OpenDeck and check the board and the plugin log (`registered`, then a `version ...` line).

Rollback: quit OpenDeck, put the backup back, start it. The manager still serves the old routes
(`slot/N.svg`, `press` without `v`), so the `imageButton` keys work again as before.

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
| `pro.popstas.httpbutton.imageButton` with both URLs of one `/claude-wt/slot/N` | **Claude session slot** of `pro.popstas.claude-wt` |
| any other `pro.popstas.httpbutton.imageButton` | `pro.popstas.httpbutton` (`imageUrl`, `actionUrl`, `title`, `updateInterval`; `imageName` dropped); an info screen (column 5) becomes a normal key |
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
   refer to first (the two plugins of this repo and the starter pack).
3. An existing `Default.json` stays a profile of its own; remove it once the converted ones work.
4. Start OpenDeck and check `report.txt` against the board.

## License

This project is part of the StreamDock Plugin SDK.

