import { describe, expect, it } from 'vitest';
import { detectMime, toImageDataUrl } from './image.mjs';

const text = (value) => new TextEncoder().encode(value);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><text>ё</text></svg>';

describe('toImageDataUrl', () => {
  it('encodes SVG as plain base64 without a charset part', () => {
    const url = toImageDataUrl(text(SVG), 'image/svg+xml; charset=utf-8');
    expect(url.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(url).not.toContain('charset');
    expect(Buffer.from(url.split(',')[1], 'base64').toString('utf8')).toBe(SVG);
  });

  it('takes PNG by its signature when the server sends no type', () => {
    expect(toImageDataUrl(PNG, null).startsWith('data:image/png;base64,')).toBe(true);
    expect(toImageDataUrl(PNG, 'application/octet-stream').startsWith('data:image/png;base64,')).toBe(true);
  });

  it('rejects an empty body and non-images', () => {
    expect(() => toImageDataUrl(new Uint8Array(), 'image/png')).toThrow(/empty/);
    expect(() => toImageDataUrl(text('<html></html>'), 'text/html')).toThrow(/unsupported/);
  });
});

describe('detectMime', () => {
  it('trusts an image Content-Type over the bytes', () => {
    expect(detectMime(PNG, 'image/webp')).toBe('image/webp');
  });

  it('sniffs SVG with an XML prolog and a BOM', () => {
    expect(detectMime(text('﻿<?xml version="1.0"?>\n' + SVG), '')).toBe('image/svg+xml');
  });

  it('does not take any XML for an image', () => {
    expect(detectMime(text('<?xml version="1.0"?><rss/>'), '')).toBeNull();
  });
});
