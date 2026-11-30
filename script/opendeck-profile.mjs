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
// Keys: index = row * 6 + column. On the HSV293S columns 0-4 hold the 15
// screens; 5, 11 and 17 are the sixth column.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildProfile, KEY_COUNT, migrateSlotKeys, slotSettings } from '../opendeck/profile.mjs';

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    out: { type: 'string' },
    positions: { type: 'string', default: '0,1,2,3,4' },
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '9722' },
    interval: { type: 'string', default: '60000' },
    'migrate-slots': { type: 'boolean', default: false }
  }
});

const readProfile = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const output = (profile) => {
  const json = JSON.stringify(profile, null, 2) + '\n';
  if (values.out) writeFileSync(values.out, json);
  else process.stdout.write(json);
};

if (values['migrate-slots']) {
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
