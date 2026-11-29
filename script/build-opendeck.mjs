// Builds the OpenDeck plugin into dist-opendeck/<uuid>.sdPlugin.
//
// No bundler: the plugin is plain ESM that node runs as is, so "build" means
// writing the manifest and copying files. The Mirabox build (`npm run build`)
// is untouched and keeps writing dist/.
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_DIR } from '../opendeck/lib/ids.mjs';
import { buildManifest, DEFAULT_IMAGE, ICON } from '../opendeck/manifest.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist-opendeck', PLUGIN_DIR);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'lib'), { recursive: true });
mkdirSync(join(out, 'images'), { recursive: true });

writeFileSync(join(out, 'manifest.json'), JSON.stringify(buildManifest(), null, 2) + '\n');

for (const file of ['plugin.mjs', 'pi.html', 'pi.mjs']) {
  cpSync(join(root, 'opendeck', file), join(out, file));
}
for (const file of readdirSync(join(root, 'opendeck', 'lib'))) {
  if (file.endsWith('.test.mjs')) continue;
  cpSync(join(root, 'opendeck', 'lib', file), join(out, 'lib', file));
}
for (const image of [ICON, DEFAULT_IMAGE]) {
  cpSync(join(root, 'public', `${image}.png`), join(out, `${image}.png`));
}

console.log(`OpenDeck plugin built: ${out}`);
