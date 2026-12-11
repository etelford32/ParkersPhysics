#!/usr/bin/env node
/**
 * check-seafloor-srtm15.mjs — does PRODUCTION serve the sea floor's 15″ archive?
 *
 *   node scripts/check-seafloor-srtm15.mjs [--base https://parkersphysics.com]
 *
 * The bake's bucket and the site's bucket are two configurations (the Climalytix 2026-11-16 scar),
 * so after publishing we ask the site: the probe must say published, and the tile holding the
 * planet's deepest cell (from data/seafloor/coverage.json, the same bake) must decode and contain
 * exactly that depth. Exit 1 otherwise, with the reason.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeTile, tileOf, TILE_PX } from '../js/seafloor/srtm15-tile.js';

const base = (process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : 'https://parkersphysics.com').replace(/\/$/, '');
const fail = (m) => { console.error(`::error title=Sea-floor archive not served::${m}`); process.exit(1); };
const cov = JSON.parse(fs.readFileSync(new URL('../data/seafloor/coverage.json', import.meta.url)));
const probe = await (await fetch(`${base}/api/seafloor/tile`)).json().catch((e) => fail(`probe: ${e.message}`));
if (!probe.published) fail(`probe says not published: ${(probe.reasons || []).join(', ')}`);
const d = cov.deepest_cell, t = tileOf(d.lat, d.lon);
const r = await fetch(`${base}/api/seafloor/tile?ty=${t.ty}&tx=${t.tx}`);
if (!r.ok) fail(`tile ${t.ty}/${t.tx}: HTTP ${r.status}`);
const buf = new Uint8Array(await r.arrayBuffer());
const tile = decodeTile(new Uint8Array(buf[0] === 0x1f ? zlib.gunzipSync(buf) : buf));
let min = 0; for (const v of tile.elev) if (v < min) min = v;
if (min !== d.elevation_m) fail(`tile ${t.ty}/${t.tx} deepest ${min} m, the bake says ${d.elevation_m} m`);
console.log(`ok: ${base} serves ${probe.tiles} tiles (baked ${probe.baked}); tile ${t.ty}/${t.tx} holds the deepest cell, ${-min} m (${TILE_PX}² px)`);
