import { describe, expect, it } from 'vitest';
import { DEFAULT_UPDATE_INTERVAL, isHttpUrl, MIN_UPDATE_INTERVAL, normalizeSettings } from './settings.mjs';

describe('normalizeSettings', () => {
  it('keeps what the profile stores', () => {
    expect(
      normalizeSettings({
        imageUrl: 'http://127.0.0.1:9722/claude-wt/slot/1.svg',
        actionUrl: 'http://127.0.0.1:9722/claude-wt/slot/1/press',
        updateInterval: 30000,
        title: 'one'
      })
    ).toEqual({
      imageUrl: 'http://127.0.0.1:9722/claude-wt/slot/1.svg',
      actionUrl: 'http://127.0.0.1:9722/claude-wt/slot/1/press',
      updateInterval: 30000,
      title: 'one'
    });
  });

  it('fills defaults for an empty or missing object', () => {
    const empty = { imageUrl: '', actionUrl: '', title: '', updateInterval: DEFAULT_UPDATE_INTERVAL };
    expect(normalizeSettings({})).toEqual(empty);
    expect(normalizeSettings(undefined)).toEqual(empty);
    expect(normalizeSettings('nope')).toEqual(empty);
  });

  it('accepts the interval as a string, as a text input stores it', () => {
    expect(normalizeSettings({ updateInterval: '15000' }).updateInterval).toBe(15000);
  });

  it.each([[0], [-5], ['abc'], [NaN], [null]])('falls back to the default for interval %j', (value) => {
    expect(normalizeSettings({ updateInterval: value }).updateInterval).toBe(DEFAULT_UPDATE_INTERVAL);
  });

  it('never goes below the minimum interval', () => {
    expect(normalizeSettings({ updateInterval: 10 }).updateInterval).toBe(MIN_UPDATE_INTERVAL);
  });

  it('trims URLs', () => {
    expect(normalizeSettings({ imageUrl: '  http://a/b.svg \n' }).imageUrl).toBe('http://a/b.svg');
  });
});

describe('isHttpUrl', () => {
  it.each([['http://127.0.0.1:9722/x', true], ['https://example.com', true], ['file:///etc/passwd', false], ['not a url', false], ['', false]])(
    '%j -> %s',
    (url, expected) => expect(isHttpUrl(url)).toBe(expected)
  );
});
