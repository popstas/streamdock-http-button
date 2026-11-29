// Prints an OpenDeck profile with imageButton keys (claude-wt session slots).
// Writes nothing into the OpenDeck config: redirect the output, or pass --out.
//
//   node script/opendeck-profile.mjs                       # slots 1-5 on keys 0-4 (top row)
//   node script/opendeck-profile.mjs --base Default.json   # keep the other keys of an existing profile
//   node script/opendeck-profile.mjs --positions 0,1,2,3,4 --host 127.0.0.1 --port 9722 --interval 60000
//
// Keys: index = row * 6 + column. On the HSV293S columns 0-4 hold the 15
// screens; 5, 11 and 17 are the sixth column.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildProfile, KEY_COUNT, slotSettings } from '../opendeck/profile.mjs';

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    out: { type: 'string' },
    positions: { type: 'string', default: '0,1,2,3,4' },
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '9722' },
    interval: { type: 'string', default: '60000' }
  }
});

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

const base = values.base ? JSON.parse(readFileSync(values.base, 'utf8')) : {};
const json = JSON.stringify(buildProfile(keys, base), null, 2) + '\n';

if (values.out) writeFileSync(values.out, json);
else process.stdout.write(json);
