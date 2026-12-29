/**
 * The tsunami on the sea round the crater, as one surface — PURE.
 * ═══════════════════════════════════════════════════════════════════════════
 * The heights are the shallow-water runs of scene-model.js (`localTsunami`:
 * twelve lines out of the crater over this scene's own sea floor; before the
 * published hand-off at ten minutes a SKETCH, tsunami.js `earlyWave`). By a
 * quarter of an hour they are no longer a smooth hump: the front has steepened
 * into a wall of water about a kilometre high, with a slope a hundred
 * kilometres long behind it.
 *
 * What this adds:
 *   · THE FRONT (`frontAt`): how far out the wall stands and how high it is.
 *     Two neighbouring lines have it 20–30 km apart where the sea shoals, and
 *     blending their heights where they stand draws two half-walls. Here a point
 *     between two lines is read from each at the same distance from ITS OWN
 *     front, so there is one.
 *   · WHERE THE WATER IS WHITE (`foamLine`). It was white wherever the wave was
 *     high for the depth: the whole slope, a pale sheet with an edge. Water
 *     breaks at the wall. Foam is made there, as strongly as scene-model.js's
 *     `tsunamiFoam` says for that height over that depth; it is then CARRIED by
 *     the water (whose speed under a one-way wave is 2(√g(d+η) − √gd), the
 *     relation the run itself is started with), falls behind the front, and
 *     fades as its bubbles come up: a breaker a kilometre high drives air
 *     hundreds of metres down, and bubbles rise some 0.3 m a second, so it stays
 *     white for tens of minutes, not seconds (`FOAM`, recalled and assumed).
 *
 * Units: km and s unless a name says otherwise; azimuths in radians clockwise
 * from north; `label` is where a piece of foam was made (km from the crater).
 */
import { localTsunami, LOCAL_WAVE, tsunamiFoam, waterDepthKm, SCENE_RADIUS_KM, WAVE_CHAPTER } from './scene-model.js';
import { SOURCE, earlyWave, ringShape, sampleLine } from './tsunami.js';

const TAU = 2 * Math.PI, G = 9.81;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/**
 * How long foam lasts. The rise speed of millimetre bubbles (~0.2–0.3 m/s) is from memory; that a breaker drives its air down
 * `depthShare` of its own height is assumed. DISPLAY rests on it, no number the page prints.
 */
export const FOAM = Object.freeze({ verified: false, riseMs: 0.3, depthShare: 0.3, firstS: 45, everyS: 15, footKm: 4 });
export const foamLifeS = (heightM) => Math.max(30, FOAM.depthShare * heightM / FOAM.riseMs);
/** The grid the stage draws from: distance from the crater × bearing. */
export const WAVE_GRID = Object.freeze({ fromKm: 60, stepKm: 2, nR: 206, nAz: 96 });
const N = LOCAL_WAVE.azimuths, STEP = LOCAL_WAVE.everyS;

/** The sea surface along line i (km above still water), from the sketch before the hand-off and the run after it. */
function lineEta(i, t, rKm) {
    if (!(t > 0) || t >= LOCAL_WAVE.untilS) return 0;
    if (t < SOURCE.timeS) { const e = earlyWave(t); return ringShape(rKm * 1000, { heightM: e.heightM, radiusKm: e.km, widthKm: e.widthKm }) / 1000; }
    return sampleLine(localTsunami().runs[i], t, rKm * 1000) / 1000;
}
/** The front on one line at one time: the outermost place where the water stands half as high as it does just behind. */
function findFront(i, t) {
    if (t < SOURCE.timeS) { const e = earlyWave(t); return { km: e.km + e.widthKm / 2, heightKm: e.heightM / 1000 }; }
    const run = localTsunami().runs[i], f = run.frames[Math.min(run.frames.length - 1, Math.round((t - run.times[0]) / STEP))], n = f.length, ds = run.dsM / 1000, r0 = run.fromM / 1000;
    let top = 0; for (let k = 0; k < n; k++) top = Math.max(top, f[k]);
    let k = n - 1; while (k > 0 && f[k] < 0.05 * top) k--;
    let h = 0; for (let j = k; j >= Math.max(0, k - Math.round(40 / ds)); j--) h = Math.max(h, f[j]);
    while (k > 0 && f[k] < 0.5 * h) k--;
    const out = k < n - 1 ? (f[k] - 0.5 * h) / Math.max(1e-6, f[k] - f[k + 1]) : 0;
    return { km: r0 + (k + 0.5 + clamp(out, 0, 1)) * ds, heightKm: h / 1000 };
}
let _fronts = null;
/** Every line's front at every stored time, from `FOAM.firstS` on. */
function fronts() {
    if (_fronts) return _fronts;
    const times = []; for (let t = 0; t < LOCAL_WAVE.untilS; t += STEP) times.push(t);
    const km = [], h = [];
    for (let i = 0; i < N; i++) { const a = times.map((t) => (t > 0 ? findFront(i, t) : { km: 25, heightKm: 0 })); km.push(Float64Array.from(a, (x) => x.km)); h.push(Float64Array.from(a, (x) => x.heightKm)); }
    return (_fronts = { times, km, h });
}
const lineFront = (tab, i, t) => { const x = clamp(t / STEP, 0, tab[i].length - 1.000001), k = Math.floor(x), f = x - k; return tab[i][k] * (1 - f) + tab[i][k + 1] * f; };
/** Four neighbours round the compass: a smooth curve through the lines (Catmull–Rom). */
function round(v, x) {
    const i = Math.floor(x), f = x - i, p = (k) => v(((i + k) % N + N) % N), a = p(-1), b = p(0), c = p(1), d = p(2);
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}
const turn = (az) => (((az / TAU) % 1) + 1) % 1 * N;
/** Where the wall of water stands on a bearing at time t (km out) and how high it is (km); null when there is no wave. */
export function frontAt(t, az) {
    if (!(t > 0) || t >= LOCAL_WAVE.untilS) return null;
    const F = fronts(), x = turn(az);
    return { km: round((i) => lineFront(F.km, i, t), x), heightKm: Math.max(0, round((i) => lineFront(F.h, i, t), x)) };
}
/** Between two lines: a place is read on each as far behind that line's own front as it is behind this one's (the shift dies out far behind). */
const shiftAt = (behindKm) => 1 - clamp((behindKm - 60) / 100, 0, 1);

/** Height of the sea above still water (km). On a line it is the run itself. */
export function surfaceKm(t, rKm, az) {
    if (!(t > 0) || t >= LOCAL_WAVE.untilS) return 0;
    const F = fronts(), x = turn(az), i0 = Math.floor(x) % N, i1 = (i0 + 1) % N, f = x - Math.floor(x);
    if (f < 1e-9) return lineEta(i0, t, rKm);
    const here = frontAt(t, az).km, s = shiftAt(here - rKm);
    return (1 - f) * lineEta(i0, t, rKm + s * (lineFront(F.km, i0, t) - here)) + f * lineEta(i1, t, rKm + s * (lineFront(F.km, i1, t) - here));
}

/** How fast the water itself moves outward (m/s) under a one-way wave `etaKm` high over `depthKm` of still water. */
export function waterSpeedMs(etaKm, depthKm) {
    if (!(depthKm > 0)) return 0;
    return 2 * (Math.sqrt(G * 1000 * Math.max(0, depthKm + etaKm)) - Math.sqrt(G * 1000 * depthKm));
}
const _foam = [];
/**
 * The foam on line i: a piece is made at the front every `everyS` seconds and then goes with the water. Returns for every
 * piece when and where it was made, how white it was, how long it lasts, and where it is at each later step.
 */
export function foamLine(i) {
    if (_foam[i]) return _foam[i];
    const F = fronts(), az = i * TAU / N, dt = FOAM.everyS, out = [], reach = SCENE_RADIUS_KM + 40;
    for (let b = FOAM.firstS; b < LOCAL_WAVE.untilS - dt; b += dt) {
        const r0 = lineFront(F.km, i, b), h = lineFront(F.h, i, b); if (r0 > reach) break;
        out.push({ bornS: b, label: r0, strength: tsunamiFoam(h, waterDepthKm(r0 + 2, az)), lifeS: foamLifeS(1000 * h), at: [r0] });
    }
    const steps = Math.ceil((LOCAL_WAVE.untilS - FOAM.firstS) / dt);
    for (const p of out) {
        let r = p.label;
        for (let k = Math.round((p.bornS - FOAM.firstS) / dt); k < steps; k++) {
            const t = FOAM.firstS + k * dt; if (t - p.bornS > 6 * p.lifeS) break;
            r += waterSpeedMs(lineEta(i, t, r), waterDepthKm(r, az)) * dt / 1000; p.at.push(r);
        }
    }
    return (_foam[i] = out);
}
/** Where a piece is at time t, or NaN once it has gone. */
const pieceAt = (p, t) => { const x = (t - p.bornS) / FOAM.everyS; if (x < 0 || x > p.at.length - 1) return NaN; const k = Math.min(p.at.length - 2, Math.floor(x)), f = x - k; return k < 0 ? p.at[0] : p.at[k] * (1 - f) + p.at[k + 1] * f; };
/**
 * The foam along line i at time t, on the grid's distances: `cover` (0–1, how white), `fresh` (0–1, breaking now) and `label`.
 * Pieces never pass one another (the one made later is always farther out), so a place lies between two of them.
 */
function foamRow(i, t, cover, fresh, label) {
    const ps = foamLine(i), { fromKm, stepKm, nR } = WAVE_GRID, front = lineFront(fronts().km, i, t); let j = -1, rj = -Infinity;
    cover.fill(0); fresh.fill(0); label.fill(front);
    const live = []; for (const p of ps) { if (p.bornS > t) break; const r = pieceAt(p, t); if (r === r) live.push([r, p]); }
    if (!live.length) return;
    // (the last stretch, between the newest piece and the front, is as white as the newest piece)
    const last = live[live.length - 1][1]; live.push([Math.max(front, live[live.length - 1][0] + 1e-3), { ...last, bornS: t, label: front }]);
    for (let k = 0; k < nR; k++) {
        const r = fromKm + k * stepKm, foot = clamp((front + FOAM.footKm - r) / FOAM.footKm, 0, 1); if (r < live[0][0] || foot <= 0) continue;      // (the front is the wall's half height: its foot reaches a little farther)
        while (j + 1 < live.length && live[j + 1][0] <= r) { j++; rj = live[j][0]; }
        const a = live[Math.max(0, j)], b = live[Math.min(live.length - 1, j + 1)], w = b[0] > a[0] ? clamp((r - a[0]) / (b[0] - a[0]), 0, 1) : 1, pa = a[1], pb = b[1];
        const age = (t - pa.bornS) * (1 - w) + (t - pb.bornS) * w, life = pa.lifeS * (1 - w) + pb.lifeS * w, s = pa.strength * (1 - w) + pb.strength * w;
        cover[k] = s * Math.exp(-age / life) * Math.min(1, 2 * foot); fresh[k] = s * Math.exp(-age / 60) * Math.min(1, 2 * foot); label[k] = pa.label * (1 - w) + pb.label * w;
    }
}

const rows = Array.from({ length: N }, () => ({ eta: new Float32Array(WAVE_GRID.nR), cover: new Float32Array(WAVE_GRID.nR), fresh: new Float32Array(WAVE_GRID.nR), label: new Float32Array(WAVE_GRID.nR), km: 0 }));
/**
 * The whole surface at time t on `WAVE_GRID` (row = bearing, column = distance), four numbers a cell: height (km), how white (0–1),
 * how much farther in than here that foam was made (km, ≤ 0), breaking now (0–1). `front[2j]`, `front[2j + 1]`: the wall's distance (km) and height (km).
 */
export function waveField(t, out = null) {
    const { fromKm, stepKm, nR, nAz } = WAVE_GRID, o = out ?? { data: new Float32Array(nR * nAz * 4), front: new Float32Array(nAz * 2), topKm: 0, on: false };
    o.on = t > 0 && t < LOCAL_WAVE.untilS; o.topKm = 0;
    if (!o.on) { o.data.fill(0); o.front.fill(0); return o; }
    const F = fronts();
    for (let i = 0; i < N; i++) { const R = rows[i]; for (let k = 0; k < nR; k++) R.eta[k] = lineEta(i, t, fromKm + k * stepKm); foamRow(i, t, R.cover, R.fresh, R.label); R.km = lineFront(F.km, i, t); }
    const cut = (row, x) => { const k = clamp(Math.floor(x), 0, nR - 2), f = clamp(x - k, 0, 1); return row[k] * (1 - f) + row[k + 1] * f; };
    for (let j = 0; j < nAz; j++) {
        const az = j / nAz * TAU, x = turn(az), i0 = Math.floor(x + 1e-9) % N, i1 = (i0 + 1) % N, f = Math.max(0, x - Math.floor(x + 1e-9)), A = rows[i0], B = rows[i1], fr = frontAt(t, az);
        o.front[2 * j] = fr.km; o.front[2 * j + 1] = fr.heightKm;
        for (let k = 0; k < nR; k++) {
            const r = fromKm + k * stepKm, s = shiftAt(fr.km - r) / stepKm, a = k + s * (A.km - fr.km), b = k + s * (B.km - fr.km), q = 4 * (j * nR + k);
            const e = (1 - f) * cut(A.eta, a) + f * cut(B.eta, b);
            o.data[q] = e; if (e > o.topKm) o.topKm = e;
            const ca = cut(A.cover, a), cb = cut(B.cover, b); o.data[q + 1] = (1 - f) * ca + f * cb;
            o.data[q + 2] = (1 - f) * (cut(A.label, a) - A.km) + f * (cut(B.label, b) - B.km) + fr.km - r;
            o.data[q + 3] = (1 - f) * cut(A.fresh, a) + f * cut(B.fresh, b);
        }
    }
    return o;
}
/** Read one of the field's numbers between its cells (which: 0 height, 1 white, 2 label, 3 breaking). */
export function readField(o, rKm, az, which = 0) {
    const { fromKm, stepKm, nR, nAz } = WAVE_GRID, x = (rKm - fromKm) / stepKm; if (x < 0 || x > nR - 1) return 0;
    const k = Math.min(nR - 2, Math.floor(x)), f = x - k, y = (((az / TAU) % 1) + 1) % 1 * nAz, j0 = Math.floor(y) % nAz, j1 = (j0 + 1) % nAz, g = y - Math.floor(y), at = (j, c) => o.data[4 * (j * nR + c) + which];
    return (1 - g) * ((1 - f) * at(j0, k) + f * at(j0, k + 1)) + g * ((1 - f) * at(j1, k) + f * at(j1, k + 1));
}

/** The front all round the compass: how high (m), how far out (km) and how fast (km/h, over the minute either side), least and most. */
export function frontNow(t) {
    const h = [], km = [], v = [];
    for (let i = 0; i < 24; i++) { const az = i / 24 * TAU, a = frontAt(t, az), b = frontAt(t - 60, az), c = frontAt(t + 60, az); if (!a || !b || !c) return null; h.push(1000 * a.heightKm); km.push(a.km); v.push((c.km - b.km) * 30); }
    const span = (x) => [Math.min(...x), Math.max(...x)];
    return { heightM: span(h), km: span(km), kmh: span(v) };
}
/** The words beside the picture while the story stands back to watch the wave (scene-model.js chapterAt); null at any other time. */
export function wavePhase(t) {
    if (!(t > WAVE_CHAPTER.fromS && t <= WAVE_CHAPTER.toS)) return null;
    const f = frontNow(t); if (!f) return null;
    const say = ([a, b], to) => { const x = Math.round(a / to) * to, y = Math.round(b / to) * to; return x === y ? `${x.toLocaleString('en-US')}` : `${x.toLocaleString('en-US')} to ${y.toLocaleString('en-US')}`; };
    return { id: 'tsunami', title: 'The wave', text: `A front of breaking water ${say(f.heightM, 50)} m high, about ${Math.round((f.km[0] + f.km[1]) / 20) * 10} km out, running at ${say(f.kmh, 50)} km/h. Behind it the sea is streaked with foam, and it is pouring back into the crater.` };
}
