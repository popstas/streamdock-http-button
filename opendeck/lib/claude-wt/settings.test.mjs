import { describe, expect, it } from 'vitest';
import { DEFAULT_MANAGER_URL, normalizeSettings } from './settings.mjs';

describe('claude-wt settings', () => {
  it('gives a fresh key the first slot of the local manager', () => {
    expect(DEFAULT_MANAGER_URL).toBe('http://127.0.0.1:9722');
    expect(normalizeSettings(undefined)).toEqual({ slot: 1, managerUrl: DEFAULT_MANAGER_URL });
  });

  it('takes the slot from a number or from form text', () => {
    expect(normalizeSettings({ slot: 3 }).slot).toBe(3);
    expect(normalizeSettings({ slot: ' 4 ' }).slot).toBe(4);
  });

  it.each([[0], [-1], [1.5], ['x'], [''], [null]])('falls back to slot 1 for %j', (slot) => {
    expect(normalizeSettings({ slot }).slot).toBe(1);
  });

  it('drops trailing slashes: keys of one manager must share one poll', () => {
    expect(normalizeSettings({ managerUrl: ' http://nb:9722// ' }).managerUrl).toBe('http://nb:9722');
  });

  it('keeps an unusable address as typed instead of silently polling another manager', () => {
    expect(normalizeSettings({ managerUrl: 'nb:9722' }).managerUrl).toBe('nb:9722');
  });
});
