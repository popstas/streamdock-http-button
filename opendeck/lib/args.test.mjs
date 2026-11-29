import { describe, expect, it } from 'vitest';
import { parseArgs } from './args.mjs';

const argv = (extra = []) => [
  '-port', '57116', '-pluginUUID', 'pro.popstas.httpbutton.sdPlugin', '-registerEvent', 'registerPlugin', '-info', '{"plugin":{"version":"1.0.0"}}', ...extra
];

describe('parseArgs', () => {
  it('reads the flags OpenDeck passes to a node plugin', () => {
    expect(parseArgs(argv())).toEqual({
      port: 57116,
      pluginUUID: 'pro.popstas.httpbutton.sdPlugin',
      registerEvent: 'registerPlugin',
      info: { plugin: { version: '1.0.0' } }
    });
  });

  it('survives a malformed -info', () => {
    const args = ['-port', '1', '-pluginUUID', 'x', '-registerEvent', 'registerPlugin', '-info', '{not json'];
    expect(parseArgs(args).info).toEqual({});
  });

  it.each([
    [['-port', 'abc', '-pluginUUID', 'x', '-registerEvent', 'r'], /-port/],
    [['-port', '99999', '-pluginUUID', 'x', '-registerEvent', 'r'], /-port/],
    [['-port', '1', '-registerEvent', 'r'], /-pluginUUID/],
    [['-port', '1', '-pluginUUID', 'x'], /-registerEvent/]
  ])('rejects %j', (args, message) => {
    expect(() => parseArgs(args)).toThrow(message);
  });
});
