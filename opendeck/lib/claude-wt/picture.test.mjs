import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { BLANK_SVG, keyPicture, markStale, slotSvg } from './picture.mjs';

const svg = (body = '', viewBox = '0 0 128 128') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="${viewBox}"><rect id="own"/>${body}</svg>`;
const snapshot = { version: 'v1', count: 2, slots: new Map([[1, svg()], [2, svg('<g/>')], [3, svg()]]) };

/** Throws on markup that is not well-formed XML: one bad byte and the key goes dark. */
const parse = (text) => new JSDOM(text, { contentType: 'image/svg+xml' }).window.document;

describe('slotSvg', () => {
  it('finds the picture of the slot', () => {
    expect(slotSvg(snapshot, 2)).toBe(snapshot.slots.get(2));
  });

  it('has none without a snapshot or above count', () => {
    expect(slotSvg(null, 1)).toBeNull();
    expect(slotSvg(snapshot, 3)).toBeNull();
    expect(slotSvg({ ...snapshot, count: 9 }, 7)).toBeNull();
  });
});

describe('keyPicture', () => {
  it('leaves the key alone while nothing is known yet', () => {
    expect(keyPicture({ snapshot: null, stale: false }, { slot: 1 })).toBeNull();
  });

  it('draws the slot as the manager sent it', () => {
    expect(keyPicture({ snapshot, stale: false }, { slot: 1 })).toBe(snapshot.slots.get(1));
  });

  it('draws a blank picture above count', () => {
    expect(keyPicture({ snapshot, stale: false }, { slot: 3 })).toBe(BLANK_SVG);
  });

  it('marks the last picture when stale, or a blank one when there never was any', () => {
    expect(keyPicture({ snapshot, stale: true }, { slot: 1 })).toBe(markStale(snapshot.slots.get(1)));
    expect(keyPicture({ snapshot: null, stale: true }, { slot: 1 })).toBe(markStale(BLANK_SVG));
  });
});

describe('markStale', () => {
  it('draws the mark after the original contents, in valid XML', () => {
    const root = parse(markStale(svg())).documentElement;
    expect(root.firstElementChild.id).toBe('own');
    expect(root.lastElementChild.tagName).toBe('g');
    expect(root.lastElementChild.textContent).toBe('устарело');
  });

  it('scales the mark to the viewBox of the picture', () => {
    const transform = (viewBox) =>
      parse(markStale(svg('', viewBox))).documentElement.lastElementChild.getAttribute('transform');
    expect(transform('0 0 128 128')).toBe('translate(0 0) scale(1 1)');
    expect(transform('10 20 64 256')).toBe('translate(10 20) scale(0.5 2)');
  });

  it('falls back to a marked blank picture for something that is not a closed svg', () => {
    expect(markStale('<svg/>')).toBe(markStale(BLANK_SVG));
  });
});
