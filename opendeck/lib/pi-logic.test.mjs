import { describe, expect, it } from 'vitest';
import { formFromSettings, parseActionInfo, settingsFromForm } from './pi-logic.mjs';

describe('parseActionInfo', () => {
  it('reads settings from the JSON string OpenDeck passes as the 5th argument', () => {
    const info = JSON.stringify({ action: 'a.b', context: 'c', payload: { settings: { imageUrl: 'http://x/1.svg' } } });
    expect(parseActionInfo(info)).toEqual({ action: 'a.b', settings: { imageUrl: 'http://x/1.svg' } });
  });

  it.each([[undefined], ['{broken'], ['{}'], [JSON.stringify({ payload: { settings: 'x' } })]])('gives empty settings for %j', (input) => {
    expect(parseActionInfo(input).settings).toEqual({});
  });
});

describe('settingsFromForm', () => {
  const form = { imageUrl: ' http://x/1.svg ', actionUrl: 'http://x/1/press', title: '', updateInterval: '60000' };

  it('stores the interval as a number and trims URLs', () => {
    expect(settingsFromForm({}, form)).toEqual({ imageUrl: 'http://x/1.svg', actionUrl: 'http://x/1/press', title: '', updateInterval: 60000 });
  });

  it('keeps keys the form does not own', () => {
    expect(settingsFromForm({ imageName: 'httpImage' }, form).imageName).toBe('httpImage');
  });

  it('falls back to the default interval for junk', () => {
    expect(settingsFromForm({}, { ...form, updateInterval: '' }).updateInterval).toBe(60000);
  });
});

describe('formFromSettings', () => {
  it('shows defaults for a fresh key', () => {
    expect(formFromSettings({})).toEqual({ imageUrl: '', actionUrl: '', title: '', updateInterval: '60000' });
  });
});
