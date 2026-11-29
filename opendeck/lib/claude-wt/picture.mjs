// What a key shows, as a pure function of its settings and of what is known
// about the manager. A new mode of the keys (answers to a question) is another
// branch of keyPicture; the poll and the drawing do not change.

/**
 * @typedef {{ version: string, count: number, slots: Map<number, string> }} Snapshot one answer of GET /claude-wt/slots
 */

export const BLANK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" fill="#000000"/></svg>';

// Drawn in a 128x128 box. The board shows it at 82x82, so the word is ~14 px
// there. The veil and the amber strip carry the meaning even if the font does
// not; the session name under the veil stays readable.
const STALE_MARK =
  '<rect width="128" height="128" fill="#000000" fill-opacity="0.55"/>' +
  '<rect y="98" width="128" height="30" fill="#ffc107"/>' +
  `<text x="64" y="120" text-anchor="middle" font-family="'Segoe UI', Roboto, sans-serif" font-size="22" font-weight="bold" fill="#000000">устарело</text>`;

/**
 * Puts the "stale" mark over a picture, scaled to the picture's own viewBox.
 *
 * @param {string} svg
 */
export function markStale(svg) {
  const end = svg.lastIndexOf('</svg>');
  if (end < 0) return markStale(BLANK_SVG);
  const box = svg.match(/\bviewBox="([^"]+)"/)?.[1].split(/[\s,]+/).map(Number);
  const [x, y, width, height] = box?.length === 4 && box.every(Number.isFinite) ? box : [0, 0, 128, 128];
  const transform = `translate(${x} ${y}) scale(${width / 128} ${height / 128})`;
  return `${svg.slice(0, end)}<g transform="${transform}">${STALE_MARK}</g>${svg.slice(end)}`;
}

/**
 * Picture of a slot, or null when there is no such slot: such a key is blank
 * and its press does nothing.
 *
 * @param {Snapshot | null} snapshot
 * @param {number} slot
 */
export function slotSvg(snapshot, slot) {
  if (!snapshot || slot > snapshot.count) return null;
  return snapshot.slots.get(slot) || null;
}

/**
 * @param {{ snapshot: Snapshot | null, stale: boolean }} state
 * @param {{ slot: number }} settings
 * @returns {string | null} null = nothing is known yet, leave the key as it is
 */
export function keyPicture({ snapshot, stale }, { slot }) {
  if (!snapshot && !stale) return null;
  const svg = slotSvg(snapshot, slot) ?? BLANK_SVG;
  return stale ? markStale(svg) : svg;
}
