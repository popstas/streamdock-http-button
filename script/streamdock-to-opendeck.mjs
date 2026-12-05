// Converts StreamDock profile manifests (manifest.json of an .sdProfile) into
// OpenDeck profile files. Writes into --out only; never into the OpenDeck config.
//
//   node script/streamdock-to-opendeck.mjs \
//     --out data/opendeck-profiles \
//     [--device 99-0123456789AB] [--starterpack opendeck/vendor/starterpack-2.14.3.manifest.json] \
//     [--multimedia-map 0=MediaPlayPause,1=MediaPrevTrack] \
//     windows-controller.manifest.json browser.manifest.json
//
// Icons: for every manifest the Images folder is looked up in
// `<manifest dir>/images/<manifest name without .manifest.json>/` (override with
// --images <manifest-name>=<dir>); icons found there are copied next to the profiles.
//
// Output mirrors the OpenDeck config dir, so applying it is a copy:
//   profiles/<device>/<Name>.json   profiles/<device>.json   applications.json   images/...
//   report.txt                       what was skipped and why
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { convertProfiles, formatReport } from '../opendeck/convert/streamdock.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    device: { type: 'string' },
    starterpack: { type: 'string', default: join(root, 'opendeck/vendor/starterpack-2.14.3.manifest.json') },
    'multimedia-map': { type: 'string', default: '' },
    images: { type: 'string', multiple: true, default: [] }
  }
});

if (!values.out || positionals.length === 0) {
  console.error('usage: streamdock-to-opendeck.mjs --out <dir> [--device <id>] [options] <manifest.json>...');
  process.exit(2);
}

/** [width, height] from a PNG header, or null for anything else. */
const pngSize = (bytes) =>
  bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47 ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : null;

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const imageDirs = Object.fromEntries(values.images.map((entry) => entry.split(/=(.*)/s).slice(0, 2)));

const sources = positionals.map((file) => {
  const manifest = readJson(file);
  const stem = basename(file).replace(/\.manifest\.json$|\.json$/, '');
  const imagesFrom = resolve(imageDirs[stem] ?? join(dirname(file), 'images', stem));
  const imageFiles = existsSync(imagesFrom) ? readdirSync(imagesFrom) : [];
  const imageSizes = Object.fromEntries(
    imageFiles.map((file) => [file, pngSize(readFileSync(join(imagesFrom, file)))]).filter(([, size]) => size)
  );
  return { manifest, imagesFrom, imageFiles, imageSizes };
});

const serial = sources[0].manifest.DeviceSerialNumber;
const device = values.device ?? (serial ? `99-${serial}` : undefined);
if (!device) {
  console.error('no device id: pass --device (the manifest has no DeviceSerialNumber)');
  process.exit(2);
}

const multimediaMap = Object.fromEntries(
  values['multimedia-map'].split(',').filter(Boolean).map((pair) => {
    const [index, key] = pair.split('=');
    return [Number(index), key];
  })
);

const result = convertProfiles({ sources, starterpackManifest: readJson(values.starterpack), device, multimediaMap });

const squareSvg = (png) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144" width="144" height="144">` +
  `<image href="data:image/png;base64,${png.toString('base64')}" width="144" height="144" preserveAspectRatio="xMidYMid meet"/></svg>\n`;

const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const json = (value) => JSON.stringify(value, null, 2) + '\n';

for (const { name, profile, images } of result.profiles) {
  write(join(values.out, 'profiles', device, `${name}.json`), json(profile));
  for (const { from, to, kind } of images) {
    const dest = join(values.out, to);
    if (kind === 'square-svg') write(dest, squareSvg(readFileSync(from)));
    else {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(from, dest);
    }
  }
}
write(join(values.out, 'profiles', `${device}.json`), json({ selected_profile: result.selectedProfile }));
write(join(values.out, 'applications.json'), json(result.applications));
write(join(values.out, 'report.txt'), formatReport(result));

console.log(`device ${device}: ${result.profiles.map(({ name, profile }) => `${name} (${profile.keys.filter(Boolean).length} keys)`).join(', ')}`);
console.log(`skipped ${result.skipped.length}, notes ${result.notes.length}; see ${join(values.out, 'report.txt')}`);
