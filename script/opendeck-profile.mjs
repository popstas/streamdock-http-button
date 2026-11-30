// Prints an OpenDeck profile with imageButton keys (claude-wt session slots).
// Writes nothing into the OpenDeck config: redirect the output, or pass --out.
//
//   node script/opendeck-profile.mjs                       # slots 1-5 on keys 0-4 (top row)
//   node script/opendeck-profile.mjs --base Default.json   # keep the other keys of an existing profile
//   node script/opendeck-profile.mjs --positions 0,1,2,3,4 --host 127.0.0.1 --port 9722 --interval 60000
//
// Moves the claude-wt slot keys of an existing profile to the pro.popstas.claude-wt plugin,
// whatever their positions are; every other key stays as it was:
//   node script/opendeck-profile.mjs --migrate-slots --base "Windows Controller.json" --out migrated.json
//
// Adds the four "Claude answer" keys of the same plugin on empty positions (0-3 by default):
//   node script/opendeck-profile.mjs --add-answers --base "Windows Controller.json" --out answers.json
//   node script/opendeck-profile.mjs --add-answers --answer-positions 12,13,14,15 --base ... --out ...
//
// Keys: index = row * 6 + column. On the HSV293S columns 0-4 hold the 15
// screens; 5, 11 and 17 are the sixth column.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { addAnswerKeys, buildProfile, KEY_COUNT, migrateSlotKeys, slotSettings } from '../opendeck/profile.mjs';

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    out: { type: 'string' },
    positions: { type: 'string', default: '0,1,2,3,4' },
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '9722' },
    interval: { type: 'string', default: '60000' },
    'migrate-slots': { type: 'boolean', default: false },
    'add-answers': { type: 'boolean', default: false },
    'answer-positions': { type: 'string', default: '0,1,2,3' }
  }
});

const readProfile = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const output = (profile) => {
  const json = JSON.stringify(profile, null, 2) + '\n';
  if (values.out) writeFileSync(values.out, json);
  else process.stdout.write(json);
};

if (values['add-answers']) {
  const usage = (message) => {
    console.error(message);
    process.exit(2);
  };
  if (values['migrate-slots']) usage('--add-answers and --migrate-slots are separate steps, run one at a time');
  if (!values.base) usage('--add-answers needs --base <profile.json>');
  if (values.out && existsSync(values.out) && realpathSync.native(values.out) === realpathSync.native(values.base)) {
    usage('--out is the same file as --base, choose another one');
  }

  // Number('') is 0, so an empty item would silently become position 0.
  const positions = values['answer-positions'].split(',').map((item) => (item.trim() ? Number(item) : NaN));
  let result;
  try {
    result = addAnswerKeys(readProfile(values.base), positions);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  output(result.profile);
  const { added } = result;
  console.error(
    added.length
      ? `added ${added.length} answer keys: ${added.map(({ position, key }) => `${position} -> key ${key}`).join(', ')}`
      : 'the answer keys are already there, the profile is the same'
  );
} else if (values['migrate-slots']) {
  if (!values.base) {
    console.error('--migrate-slots needs --base <profile.json>');
    process.exit(2);
  }
  const { profile, migrated } = migrateSlotKeys(readProfile(values.base));
  if (migrated.length === 0) {
    console.error('no imageButton keys with a claude-wt slot found, nothing written');
    process.exit(1);
  }
  output(profile);
  // stderr: without --out the profile itself goes to stdout.
  console.error(`moved ${migrated.length} keys: ${migrated.map(({ position, slot }) => `${position} -> slot ${slot}`).join(', ')}`);
} else {
  const positions = values.positions.split(',').map((value) => Number(value.trim()));
  if (positions.some((p) => !Number.isInteger(p) || p < 0 || p >= KEY_COUNT)) {
    console.error(`--positions must be integers 0..${KEY_COUNT - 1}, got: ${values.positions}`);
    process.exit(2);
  }

  const keys = Object.fromEntries(
    positions.map((position, i) => [
      position,
      slotSettings(i + 1, { host: values.host, port: Number(values.port), updateInterval: Number(values.interval) })
    ])
  );

  output(buildProfile(keys, values.base ? readProfile(values.base) : {}));
}
