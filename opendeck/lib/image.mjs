const decoder = new TextDecoder();

const startsWith = (bytes, signature, offset = 0) => signature.every((byte, i) => bytes[offset + i] === byte);

/**
 * Picks the image type: trust the Content-Type when it names an image, else
 * sniff the bytes. Returns null for anything OpenDeck cannot draw.
 *
 * @param {Uint8Array} bytes
 * @param {string | null | undefined} contentType
 */
export function detectMime(bytes, contentType) {
  const declared = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (declared.startsWith('image/')) return declared;

  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';

  const head = decoder.decode(bytes.subarray(0, 512)).replace(/^\uFEFF/, '').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}

/**
 * Builds the `data:` URL OpenDeck expects in `setImage`.
 *
 * Always base64 and never with a `;charset=` part: the frontend
 * (src/lib/rendererHelper.ts getImage) only recognises `data:image/<type>;base64,`
 * or a bare `data:image/svg+xml,`, and the profile writer stores anything else
 * still URL-encoded.
 *
 * @param {Uint8Array} bytes
 * @param {string | null | undefined} contentType
 */
export function toImageDataUrl(bytes, contentType) {
  if (!bytes || bytes.length === 0) throw new Error('empty image');
  const mime = detectMime(bytes, contentType);
  if (!mime) throw new Error(`unsupported image type: ${contentType || 'unknown'}`);
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}
