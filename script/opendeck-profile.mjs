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
// Adds the five "Claude answer" keys of the same plugin on empty positions (0-4 by default, the top
// row); keys that are there already stay, so a board with keys 1-4 gets only key 5:
//   node script/opendeck-profile.mjs --add-answers --base "Windows Controller.json" --out answers.json
//   node script/opendeck-profile.mjs --add-answers --answer-positions 12,13,14,15,17 --base ... --out ...
//
// Puts the "Claude more" key of the same plugin on one position; a key that is there is
// replaced only with --replace, and the script says which one:
//   node script/opendeck-profile.mjs --add-more --more-position 14 --replace --base "Windows Controller.json" --out more.json
//
// Keys: index = row * 6 + column. On the HSV293S columns 0-4 hold the 15
// screens; 5, 11 and 17 are the sixth column.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { addAnswerKeys, buildProfile, KEY_COUNT, migrateSlotKeys, putMoreKey, slotSettings } from '../opendeck/profile.mjs';

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    out: { type: 'string' },
    positions: { type: 'string' },
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '9722' },
    interval: { type: 'string', default: '60000' },
    'migrate-slots': { type: 'boolean', default: false },
    'add-answers': { type: 'boolean', default: false },
    'answer-positions': { type: 'string' },
    'add-more': { type: 'boolean', default: false },
    'more-position': { type: 'string' },
    replace: { type: 'boolean', default: false }
  }
});

const readProfile = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const output = (profile) => {
  const json = JSON.stringify(profile, null, 2) + '\n';
  if (values.out) writeFileSync(values.out, json);
  else process.stdout.write(json);
};

const usage = (message) => {
  console.error(message);
  process.exit(2);
};
/** Links of both kinds included. */
const isSameFile = (a, b) => {
  const [x, y] = [a, b].map((file) => statSync(file, { bigint: true }));
  return x.dev === y.dev && x.ino === y.ino;
};

// Without this check a forgotten --add-answers would put imageButton slots on the keys.
if (values['answer-positions'] && !values['add-answers']) usage('--answer-positions needs --add-answers');

if ((values['more-position'] || values.replace) && !values['add-more']) usage('--more-position and --replace need --add-more');

if (values['add-more']) {
  if (values['add-answers'] || values['migrate-slots']) usage('--add-more is a separate step, run one at a time');
  if (!values.base) usage('--add-more needs --base <profile.json>');
  if (values.positions) usage('--positions is for imageButton slots, the "more" key takes --more-position');
  if (!values['more-position']?.trim()) usage('--add-more needs --more-position <0..17>');

  let result;
  try {
    result = putMoreKey(readProfile(values.base), Number(values['more-position']), { replace: values.replace });
    if (values.out && existsSync(values.out) && isSameFile(values.out, values.base)) {
      usage('--out is the same file as --base, choose another one');
    }
    output(result.profile);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const at = values['more-position'].trim();
  console.error(
    !result.added
      ? `the "more" key is already on ${at}, the profile is the same`
      : result.replaced
        ? `put the "more" key on ${at}, replaced: ${result.replaced}`
        : `put the "more" key on ${at}`
  );
} else if (values['add-answers']) {
  if (values['migrate-slots']) usage('--add-answers and --migrate-slots are separate steps, run one at a time');
  if (!values.base) usage('--add-answers needs --base <profile.json>');
  if (values.positions) usage('--positions is for imageButton slots, answer keys take --answer-positions');

  // Number('') is 0, so an empty item would silently become position 0.
  const positions = values['answer-positions']?.split(',').map((item) => (item.trim() ? Number(item) : NaN));
  let added;
  try {
    const result = addAnswerKeys(readProfile(values.base), positions);
    if (values.out && existsSync(values.out) && isSameFile(values.out, values.base)) {
      usage('--out is the same file as --base, choose another one');
    }
    output(result.profile);
    added = result.added;
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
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
  const positions = (values.positions ?? '0,1,2,3,4').split(',').map((value) => Number(value.trim()));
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
