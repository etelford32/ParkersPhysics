#!/usr/bin/env node
/**
 * build-cloud-motion-fixture.mjs — three hours of NOAA's world composite, cut to
 * the South Atlantic and Southern Ocean, for tests/cloud-motion.mjs.
 *
 *   npm run dev                                             (in another terminal)
 *   node scripts/build-cloud-motion-fixture.mjs 2026-12-28T14
 *
 * REAL data through our own route: never edit the pictures by hand.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { decodePng, encodePng } from '../tests/helpers/cloud-source.mjs';
import { MOTION, motionPicture } from '../js/cloud-motion.js';

const first = process.argv[2], DIR = new URL('../tests/fixtures/cloud-motion/', import.meta.url);
const BOX = { x: 270, y: 200, w: 340, h: 240 };                    // picture pixels: 85° W – 34° E, 20° N – 64° S
mkdirSync(DIR, { recursive: true });
const hours = [0, 1, 2].map((k) => new Date(Date.parse(`${first}:00:00Z`) + k * 3_600_000).toISOString().slice(0, 13));
for (const [k, h] of hours.entries()) {
    const im = decodePng(Buffer.from(await (await fetch(`http://localhost:3000/api/imagery/gmgsi?t=${h}`)).arrayBuffer()));
    const p = motionPicture(im.data, im.width, im.height);
    writeFileSync(new URL(`hour${k}.png`, DIR), encodePng(BOX.w, BOX.h, (x, y) => { const v = Math.round(p[(BOX.y + y) * MOTION.w + BOX.x + x]); return [v, v, v, 255]; }));
}
writeFileSync(new URL('box.json', DIR), JSON.stringify({ ...BOX, hours }));
