import { describe, expect, it } from 'vitest';
import { DEFAULT_MANAGER_URL, normalizeAnswerSettings, normalizeSlotSettings } from './settings.mjs';

describe('claude-wt settings', () => {
  it('gives a fresh key the first slot of the local manager', () => {
    expect(DEFAULT_MANAGER_URL).toBe('http://127.0.0.1:9722');
    expect(normalizeSlotSettings(undefined)).toEqual({ slot: 1, managerUrl: DEFAULT_MANAGER_URL });
  });

  it('takes the slot from a number or from form text', () => {
    expect(normalizeSlotSettings({ slot: 3 }).slot).toBe(3);
    expect(normalizeSlotSettings({ slot: ' 4 ' }).slot).toBe(4);
  });

  it.each([[0], [-1], [1.5], ['x'], [''], [null]])('falls back to slot 1 for %j', (slot) => {
    expect(normalizeSlotSettings({ slot }).slot).toBe(1);
  });

  it('drops trailing slashes: keys of one manager must share one poll', () => {
    expect(normalizeSlotSettings({ managerUrl: ' http://nb:9722// ' }).managerUrl).toBe('http://nb:9722');
  });

  it('keeps an unusable address as typed instead of silently polling another manager', () => {
    expect(normalizeSlotSettings({ managerUrl: 'nb:9722' }).managerUrl).toBe('nb:9722');
  });
});

describe('claude-wt answer key settings', () => {
  it('gives a fresh key number 1 of the local manager', () => {
    expect(normalizeAnswerSettings(undefined)).toEqual({ key: 1, managerUrl: DEFAULT_MANAGER_URL });
  });

  it('takes keys 1-5 from a number or from form text, and the address like a slot does', () => {
    expect(normalizeAnswerSettings({ key: 4, managerUrl: ' http://host.test:1// ' })).toEqual({ key: 4, managerUrl: 'http://host.test:1' });
    expect(normalizeAnswerSettings({ key: ' 2 ' }).key).toBe(2);
    expect(normalizeAnswerSettings({ key: 5 }).key).toBe(5);
  });

  it('keeps the bottom row keys 6 and 7, not turned into key 1', () => {
    expect(normalizeAnswerSettings({ key: 6 }).key).toBe(6);
    expect(normalizeAnswerSettings({ key: '7' }).key).toBe(7);
  });

  it.each([[0], [8], [-1], [1.5], ['x'], [''], [null]])('falls back to key 1 for %j', (key) => {
    expect(normalizeAnswerSettings({ key }).key).toBe(1);
  });
});
