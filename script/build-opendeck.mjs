// Builds the OpenDeck plugins into dist-opendeck/<uuid>.sdPlugin (or --out <dir>).
//
// No bundler: the plugins are plain ESM that node runs as is, so "build" means
// writing the manifest and copying files. A file keeps its path relative to
// opendeck/, so its imports are the same in the source and in the build.
// The Mirabox build (`npm run build`) is untouched and keeps writing dist/.
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildClaudeWtManifest } from '../opendeck/claude-wt-manifest.mjs';
import { PLUGIN_DIR as CLAUDE_WT_DIR } from '../opendeck/lib/claude-wt/ids.mjs';
import { PLUGIN_DIR as HTTPBUTTON_DIR } from '../opendeck/lib/ids.mjs';
import { buildManifest, DEFAULT_IMAGE, ICON } from '../opendeck/manifest.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { out: { type: 'string', default: join(root, 'dist-opendeck') } } });

/** Modules right in `dir` (relative to opendeck/), without tests and subfolders. */
const modules = (dir) =>
  readdirSync(join(root, 'opendeck', dir))
    .filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs'))
    .map((file) => `${dir}/${file}`);

const plugins = [
  {
    dir: HTTPBUTTON_DIR,
    manifest: buildManifest(),
    files: ['plugin.mjs', 'pi.html', 'pi.mjs', ...modules('lib')]
  },
  {
    dir: CLAUDE_WT_DIR,
    manifest: buildClaudeWtManifest(),
    files: [
      'claude-wt-plugin.mjs',
      'claude-wt-pi.html',
      'claude-wt-pi.mjs',
      'claude-answer-pi.html',
      'claude-answer-pi.mjs',
      'claude-more-pi.html',
      'claude-more-pi.mjs',
      // What it shares with httpbutton; settings.mjs is there for pi-logic.mjs.
      ...['args', 'http', 'image', 'inspector', 'pi-logic', 'run-plugin', 'settings'].map((name) => `lib/${name}.mjs`),
      ...modules('lib/claude-wt')
    ]
  }
];

for (const { dir, manifest, files } of plugins) {
  const out = join(resolve(values.out), dir);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  for (const file of files) cpSync(join(root, 'opendeck', file), join(out, file));
  for (const image of [ICON, DEFAULT_IMAGE]) cpSync(join(root, 'public', `${image}.png`), join(out, `${image}.png`));

  console.log(`OpenDeck plugin built: ${out}`);
}
