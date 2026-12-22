// Real time: the stale mark alone takes ~10 s.
import { describe, expect, it } from 'vitest';
import {
  svg,
  manager,
  setupBoard,
  until,
  pictures,
  appear,
  registered
} from './claude-wt-plugin.harness.mjs';

describe('built claude-wt plugin against a fake OpenDeck', () => {
  setupBoard();

  it('marks the picture about 10 s after a manager stops answering and recovers by itself', async () => {
    await registered();
    appear(1);
    await until(() => pictures(1).length);

    manager.hang = true; // the poll ends by its own timeout, not by a refused connection
    const since = Date.now();
    await until(() => pictures(1).length === 2, 15000);
    const took = Date.now() - since;
    expect(took).toBeGreaterThan(6500);
    expect(took).toBeLessThan(13000);
    expect(pictures(1)[1]).toContain('устарело');
    expect(pictures(1)[1]).toContain('<text>a</text>');

    manager.hang = false;
    await until(() => pictures(1).length === 3);
    expect(pictures(1)[2]).toBe(svg('a'));
  }, 30000);
});
