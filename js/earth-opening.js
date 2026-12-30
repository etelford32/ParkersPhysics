/**
 * earth-opening.js — where EarthView's camera stands when the page opens (PURE).
 *
 * The planet is met from the side, not from under the Sun: seen from the Sun's
 * direction a globe has no shading and no night, and reads as a flat disc. The
 * camera stands `OFF_DEG` round from the point under the Sun, so the day–night
 * line crosses well inside the disc, about 70 % of it is lit, and the city
 * lights stand beyond the line.
 *
 * WHICH side (evening or morning) is the reader's: the one whose middle is nearer
 * their longitude — a saved place, else the clock's own offset from UTC, which
 * asks for no permission and leaves the browser never. Seen from the evening
 * side night lies to the right, from the morning side to the left.
 * The angle and the latitude are display choices.
 */
export const OPENING = Object.freeze({ offDeg: 64, latDeg: 14 });

const wrap = (d) => ((d + 540) % 360 + 360) % 360 - 180;

/** The clock's longitude: 15° per hour of standard offset, east positive. */
export const clockLon = (offsetMin) => wrap(-offsetMin / 4);

/**
 * @param {{sunLon:number, readerLon:number, readerLat?:number|null}} o  degrees, east positive
 * @returns {{lon:number, lat:number, side:'evening'|'morning'}}  the point under the camera
 */
export function openingView({ sunLon, readerLon, readerLat = null }) {
    const evening = wrap(sunLon + OPENING.offDeg), morning = wrap(sunLon - OPENING.offDeg);
    const side = Math.abs(wrap(readerLon - evening)) <= Math.abs(wrap(readerLon - morning)) ? 'evening' : 'morning';
    return { lon: side === 'evening' ? evening : morning, lat: readerLat < 0 ? -OPENING.latDeg : OPENING.latDeg, side };
}

/** Share of the whole disc that is lit, seen from far away, for a phase angle. */
export const litShare = (phaseDeg) => (1 + Math.cos(phaseDeg * Math.PI / 180)) / 2;
