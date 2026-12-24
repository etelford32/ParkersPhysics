#!/usr/bin/env node
/**
 * build-mercury-orbits.mjs — bake spacecraft trajectories about Mercury from JPL Horizons
 * (MERCURY_MESSENGER_PLAN.md M6).
 *
 * Writes:
 *   data/mercury/orbits.json                 index: one entry per track (t0 TDB, step, n,
 *                                            Horizons' own "Revised:" line, fetch date)
 *   data/mercury/orbits/<id>.bin.gz          spacecraft.js packTrack (int32 m / mm/s,
 *                                            delta-coded, byte-shuffled), gzip mtime 0
 *   tests/fixtures/mercury/orbits-check.json Horizons' OWN numbers the gate compares
 *                                            against: 1-minute rows inside each track, the
 *                                            sub-observer point (observer = the spacecraft,
 *                                            target = Mercury), and the Sun from Mercury.
 *                                            REAL — never hand-edit; re-run this script.
 *
 * Every request: Mercury-centred (500@199), ICRF (REF_PLANE=FRAME), km and km/s, TDB.
 * The rows must come back on the exact step asked for, or the bake refuses.
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/build-mercury-orbits.mjs
 *   NODE_USE_ENV_PROXY=1 node scripts/build-mercury-orbits.mjs --check
 *       re-fetch and compare: a track whose bytes moved is named (an MPO prediction is
 *       revised after every manoeuvre — that is a MOVED INPUT, not drift; re-bake).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parseHorizonsVectors } from '../js/mission-ephemeris.js';
import { packTrack } from '../js/mercury/spacecraft.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const STEP_MIN = 5;

/** The tracks. Windows are chosen, not complete: MESSENGER's four years at 5 minutes is 420 k rows. */
export const TRACKS = [
    { id: 'mpo', command: '-121', label: 'BepiColombo MPO', start: '2026-11-21 00:00', stop: '2027-04-11 00:00',
      note: 'ESA/JAXA BepiColombo — the Mercury Planetary Orbiter (with Mio until its separation on 2026-12-09). Past the last executed manoeuvre the Horizons file is ESA\'s PLANNED trajectory.' },
    { id: 'messenger-2011', command: '-236', label: 'MESSENGER, first Mercury year', start: '2011-03-24 00:00', stop: '2011-06-20 00:00',
      note: 'NASA MESSENGER — the first 88 days of its 12-hour, 200 × 15 000 km orbit (reconstructed).' },
    { id: 'messenger-2012', command: '-236', label: 'MESSENGER, 8-hour orbit', start: '2012-06-01 00:00', stop: '2012-06-05 00:00',
      note: 'NASA MESSENGER — after the April 2012 burns shortened the orbit to 8 hours (reconstructed).' },
    { id: 'messenger-2015', command: '-236', label: 'MESSENGER, last days', start: '2015-04-24 00:00', stop: '2015-04-30 18:00',
      note: 'NASA MESSENGER — the final week, periapsis a few kilometres up, before impact on 2015-04-30 (reconstructed).' },
];

async function horizons(params) {
    const q = new URLSearchParams({ format: 'text', ...params });
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            const r = await fetch(`${API}?${q}`);
            if (r.ok) return await r.text();
            if (r.status < 500) throw new Error(`Horizons HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
        } catch (e) { if (attempt === 3) throw e; }
        await new Promise(res => setTimeout(res, 2000 * (attempt + 1)));
    }
    throw new Error('Horizons unreachable');
}

const vecParams = (command, start, stop, step) => ({
    COMMAND: `'${command}'`, EPHEM_TYPE: 'VECTORS', CENTER: "'500@199'", START_TIME: `'${start}'`, STOP_TIME: `'${stop}'`,
    STEP_SIZE: `'${step}'`, REF_PLANE: 'FRAME', VEC_TABLE: '2', OUT_UNITS: 'KM-S', CSV_FORMAT: 'YES', TIME_TYPE: 'TDB',
});

const revisedLine = (text) => (text.match(/Revised:\s*([A-Za-z]{3} \d{1,2}, \d{4})/) || [])[1] || null;

/** Fetch [start, stop] in ≤ 25-day pieces at STEP_MIN; join on the shared row. */
async function fetchTrack(t) {
    const rows = [];
    let revised = null;
    const t0 = Date.parse(t.start.replace(' ', 'T') + 'Z'), t1 = Date.parse(t.stop.replace(' ', 'T') + 'Z');
    const piece = 25 * 86400000;
    for (let a = t0; a < t1; a += piece) {
        const b = Math.min(t1, a + piece);
        const iso = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
        const text = await horizons(vecParams(t.command, iso(a), iso(b), `${STEP_MIN} m`));
        revised = revised || revisedLine(text);
        const s = parseHorizonsVectors(text);
        for (const r of s) if (!rows.length || r[0] > rows[rows.length - 1][0] + 1e-9) rows.push(r);
    }
    const step = STEP_MIN * 60 / 86400;
    for (let i = 1; i < rows.length; i++)
        if (Math.abs(rows[i][0] - rows[i - 1][0] - step) > 1e-8) throw new Error(`${t.id}: row ${i} off the ${STEP_MIN}-minute step`);
    return { rows, revised };
}

async function fixtures(trackRows) {
    const out = { fetched: new Date().toISOString().slice(0, 10), tracks: {}, sun: [] };
    const pick = { mpo: ['2027-03-20 00:00', '2027-03-20 03:00', '2026-12-20 00:00', '2026-12-20 03:00'],
                   'messenger-2011': ['2011-04-10 00:00', '2011-04-10 03:00'],
                   'messenger-2015': ['2015-04-29 00:00', '2015-04-29 03:00'] };
    for (const [id, [a, b, c, d]] of Object.entries(pick)) {
        const t = TRACKS.find(x => x.id === id);
        const fine = [];
        for (const [s, e] of [[a, b], [c, d]].filter(p => p[0])) fine.push(...parseHorizonsVectors(await horizons(vecParams(t.command, s, e, '1 m'))));
        // sub-observer point: observer = the spacecraft, target = Mercury, UT time tags
        const subText = await horizons({ COMMAND: "'199'", EPHEM_TYPE: 'OBSERVER', CENTER: `'500@${t.command}'`,
            START_TIME: `'${a}'`, STOP_TIME: `'${b}'`, STEP_SIZE: "'20 m'", QUANTITIES: "'14'", CSV_FORMAT: 'YES',
            ANG_FORMAT: 'DEG', TIME_TYPE: 'UT', TIME_DIGITS: 'SECONDS' });
        const radii = (subText.match(/Target radii\s*:\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)/) || []).slice(1).map(Number);
        const pole = (subText.match(/Target pole\/equ\s*:\s*([^\n{]+)\{([^}]*)\}/) || []).slice(1).map(s => s.trim());
        const sub = [];
        const soe = subText.indexOf('$$SOE'), eoe = subText.indexOf('$$EOE');
        for (const line of subText.slice(soe + 5, eoe).split('\n')) {
            const f = line.split(',').map(s => s.trim());
            if (f.length < 5 || !f[0]) continue;
            const ms = Date.parse(f[0].replace(/^(\d{4})-(\w{3})-(\d{2}) /, '$2 $3 $1 ') + ' UTC');
            sub.push({ utc: new Date(ms).toISOString(), lonWestDeg: Number(f[3]), latDeg: Number(f[4]) });
        }
        out.tracks[id] = { rows1min: fine, sub, radii, pole };
    }
    // the Sun from Mercury's centre, across both missions
    for (const [s, e] of [['2011-04-01', '2011-07-01'], ['2015-04-01', '2015-05-01'], ['2026-12-01', '2027-04-01']]) {
        const rows = parseHorizonsVectors(await horizons({ ...vecParams('10', s, e, '15 d'), VEC_TABLE: '2', TIME_TYPE: 'UT' }));
        for (const r of rows) out.sun.push({ jdUt: r[0], km: [r[1], r[2], r[3]] });
    }
    return out;
}

async function main() {
    const check = process.argv.includes('--check');
    const dataDir = path.join(ROOT, 'data/mercury'), trackDir = path.join(dataDir, 'orbits');
    fs.mkdirSync(trackDir, { recursive: true });
    const index = { generator: 'scripts/build-mercury-orbits.mjs', source: 'JPL Horizons (ssd.jpl.nasa.gov), Mercury-centred ICRF, TDB',
                    stepS: STEP_MIN * 60, format: 'spacecraft.js packTrack: int32 x,y,z m + vx,vy,vz mm/s, delta-coded, byte-shuffled, gzip',
                    tracks: [] };
    const moved = [];
    for (const t of TRACKS) {
        const { rows, revised } = await fetchTrack(t);
        const gz = zlib.gzipSync(packTrack(rows), { level: 9, mtime: 0 });
        const file = path.join(trackDir, `${t.id}.bin.gz`);
        if (check) { if (!fs.existsSync(file) || !fs.readFileSync(file).equals(gz)) moved.push(t.id); }
        else fs.writeFileSync(file, gz);
        index.tracks.push({ id: t.id, command: t.command, label: t.label, note: t.note, horizonsRevised: revised,
                            t0Jd: rows[0][0], n: rows.length, file: `orbits/${t.id}.bin.gz`, bytes: gz.length });
        console.log(`${t.id}: ${rows.length} rows, ${(gz.length / 1024).toFixed(0)} KB, Horizons revised ${revised}`);
    }
    if (check) {
        const old = JSON.parse(fs.readFileSync(path.join(dataDir, 'orbits.json'), 'utf8'));
        const strip = (x) => JSON.stringify({ ...x, fetched: undefined });
        if (strip(old) !== strip({ ...index, fetched: old.fetched })) moved.push('orbits.json');
        if (moved.length) { console.log('MOVED (Horizons revised or drift):', moved.join(', ')); process.exit(1); }
        console.log('check: every track reproduces byte for byte'); return;
    }
    index.fetched = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(path.join(dataDir, 'orbits.json'), JSON.stringify(index, null, 1) + '\n');
    const fx = await fixtures();
    fs.mkdirSync(path.join(ROOT, 'tests/fixtures/mercury'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'tests/fixtures/mercury/orbits-check.json'), JSON.stringify(fx) + '\n');
    console.log('fixtures written');
}
main().catch(e => { console.error(e); process.exit(1); });
