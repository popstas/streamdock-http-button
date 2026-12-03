// What a slot key shows, as a pure function of its settings and of what is
// known about the manager. Answer keys have their own rules, see answers.mjs.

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

// The "more" key. Open, it is amber like the stale strip is not: a whole key in
// colour, so the menu on the top row is seen at a glance.
const MORE_FONT = `font-family="'Segoe UI', Roboto, sans-serif" font-size="30" font-weight="bold" text-anchor="middle"`;
const MORE_CLOSED_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">' +
  '<rect width="128" height="128" fill="#000000"/>' +
  `<text x="64" y="74" ${MORE_FONT} fill="#9a9a9a">ещё…</text></svg>`;
const MORE_OPEN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">' +
  '<rect width="128" height="128" fill="#000000"/>' +
  '<rect x="4" y="4" width="120" height="120" rx="12" fill="#ffc107"/>' +
  `<text x="64" y="74" ${MORE_FONT} fill="#000000">ещё…</text></svg>`;

/**
 * Picture of the "more" key: highlighted while the menu is on the answer keys.
 *
 * @param {boolean} open
 */
export function moreSvg(open) {
  return open ? MORE_OPEN_SVG : MORE_CLOSED_SVG;
}
