#!/usr/bin/env node
/**
 * Bake the gas that the stars' winds pile up round Sagittarius A*, for sagittarius.html.
 *
 *   node scripts/build-sgra-wind-gas.mjs                run the simulation (~1 h on 4 cores), pack it
 *   node scripts/build-sgra-wind-gas.mjs --from DIR     pack a run already made in DIR
 *   node scripts/build-sgra-wind-gas.mjs --stars FILE   only write the simulation's input
 *   --out DIR                                           write somewhere else (to compare a coarser run)
 *
 * In:  js/sgra/emitters-data.js (30 measured winds), stars-data.js, orbits.js
 * Run: rust-sgra-winds (cargo run --release), 96³ cells on 6 nested cubes
 * Out: data/sgra/winds/index.json and <in|out>-<year>.bin.gz, read by js/sgra/wind-gas.js
 *
 * COLD WINDS. A real wind is cold until it hits something. In the simulation part of its
 * energy goes in as heat, so gas still flying straight out from its star keeps a little
 * warmth it should not have. Such gas is known by its speed (over 3/4 of the wind's,
 * away from the star) and its density (what a free wind has there, within ×2.5) and is
 * written out at 10,000 K. The X-ray totals are added up after that.
 *
 * A file holds three cubes of N³ cells, each as two byte planes: log10 of the
 * electrons per cm³, then log10 of the temperature. Bytes are differences along x.
 */
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { gzipSync } from 'node:zlib'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { FEEDERS } from '../js/sgra/emitters-data.js'; import { STARS, SGRA_MASS_MSUN } from '../js/sgra/stars-data.js'; import { makeStar, basis } from '../js/sgra/orbits.js'; import { CODE, encode } from '../js/sgra/wind-gas.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; }, OUT = arg('--out') || path.join(ROOT, 'data/sgra/winds');
const RUN = { cells: 96, levels: 6, half: 0.6, start: 900, first: 1990, last: 2062, every: 4, pack: 8, outer: [1990, 2014, 2038, 2062], keep: 64 };
const AU_PC = 1 / 206264.806, KMS = 1e5 * 3.15576e10 / 3.0856775814913673e18, kyr = (y) => (y - 2000) / 1000;

/** Input: axes x west, y north, z toward us; pc, kyr, Suns. */
function starsText() {
    const ax = (v) => [-v[1], v[0], -v[2]];
    return [[SGRA_MASS_MSUN[0], kyr(RUN.start), kyr(RUN.first), kyr(RUN.last), RUN.every / 1000].join(' '), ...FEEDERS.map((f) => { const e = makeStar(f.orbit ? STARS.find((s) => s.name === f.orbit) : f).el, b = basis(e.i, e.node, e.arg); return [f.name, f.mdot * 1000, f.vw * KMS, e.a * AU_PC, e.e, ...ax(b.P), ...ax(b.Q), kyr(e.tPeri), e.period / 1000].join('\t'); })].join('\n') + '\n';
}
if (arg('--stars')) { fs.writeFileSync(arg('--stars'), starsText()); process.exit(0); }
let dir = arg('--from');
if (!dir) { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sgra-winds-')); fs.writeFileSync(path.join(dir, 'stars.txt'), starsText()); execFileSync('cargo', ['run', '--release', '--', path.join(dir, 'stars.txt'), dir, `${RUN.cells}`, `${RUN.levels}`, `${RUN.half}`, `${os.cpus().length}`], { cwd: path.join(ROOT, 'rust-sgra-winds'), stdio: 'inherit' }); }

const head = fs.readFileSync(path.join(dir, 'stars.txt'), 'utf8').split('\n')[0].split(' ').map(Number), years = []; for (let k = 0; fs.existsSync(path.join(dir, `s${`${k}`.padStart(3, '0')}.tsv`)); k++) years.push(Math.round(2000 + (head[2] + k * head[4]) * 1000));
const id = (k) => `${k}`.padStart(3, '0'), cells = Math.round(Math.cbrt(fs.statSync(path.join(dir, 'f000_l0.bin')).size / 20)), levels = fs.readdirSync(dir).filter((f) => /^f000_l\d\.bin$/.test(f)).length, N = Math.min(RUN.keep, cells);
const STARS30 = FEEDERS.map((f) => ({ f, s: makeStar(f.orbit ? STARS.find((q) => q.name === f.orbit) : f) })), NE = 1.98841e33 / 3.0856775814913673e18 ** 3 / (2 * 1.67262192e-24);
/** Level l of frame k as written by the simulation: [log ne, log T, vx, vy, vz] per cell, free winds made cold. */
const keep = { id: '', a: null }; function frame(k, l) {
    if (keep.id === `${k}|${l}`) return keep.a; const raw = fs.readFileSync(path.join(dir, `f${id(k)}_l${l}.bin`)), a = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), h = RUN.half / 2 ** l, dx = 2 * h / cells, x = (i) => (i + 0.5) * dx - h;
    for (const { f, s } of STARS30) {
        const q = s.stateAt(years[k]), P = [-q[1], q[0], -q[2]].map((v) => v * AU_PC), V = [-q[4], q[3], -q[5]].map((v) => v * AU_PC * 1000), vw = f.vw * KMS, n1 = f.mdot * 1000 / (4 * Math.PI * vw) * NE, R = 0.35, lo = P.map((c) => Math.max(0, Math.floor((c - R + h) / dx))), hi = P.map((c) => Math.min(cells - 1, Math.ceil((c + R + h) / dx)));
        for (let c = lo[2]; c <= hi[2]; c++) for (let b = lo[1]; b <= hi[1]; b++) for (let e = lo[0]; e <= hi[0]; e++) { const d = [x(e) - P[0], x(b) - P[1], x(c) - P[2]], r2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; if (r2 > R * R) continue; const i = 5 * ((c * cells + b) * cells + e), r = Math.sqrt(r2), out = ((a[i + 2] - V[0]) * d[0] + (a[i + 3] - V[1]) * d[1] + (a[i + 4] - V[2]) * d[2]) / r; if (out > 0.75 * vw && Math.abs(a[i] - Math.log10(n1 / r2)) < 0.4) a[i + 1] = 4; }
    }
    keep.id = `${k}|${l}`; keep.a = a; return a;
}
/** X-rays, 2–10 keV, erg/s: seen within 1.5″ of the hole, and from there to 10″. Free electrons passing ions only, no lines (rust-sgra-winds xray()). */
function xrays(k) { const as = 0.0401228, o = [0, 0]; for (let l = 0; l < levels; l++) { const a = frame(k, l), h = RUN.half / 2 ** l, dx = 2 * h / cells, vol = (dx * 3.0856775814913673e18) ** 3, q = cells / 4, x = (i) => (i + 0.5) * dx - h; for (let c = 0; c < cells; c++) for (let b = 0; b < cells; b++) for (let e = 0; e < cells; e++) { if (l < levels - 1 && [c, b, e].every((i) => i >= q && i < 3 * q)) continue; const R = Math.hypot(x(e), x(b)) / as; if (R > 10) continue; const i = 5 * ((c * cells + b) * cells + e), T = 10 ** a[i + 1], kT = 8.617333e-8 * T; if (kT < 0.05) continue; o[R < 1.5 ? 0 : 1] += 1.426e-27 * 1.2 * Math.sqrt(T) * 10 ** (2 * a[i]) * 2 * 1.16 * (Math.exp(-2 / kT) - Math.exp(-10 / kT)) * vol; } } return o; }
/** One cube, averaged from `cells` to N a side (each new cell the overlap-weighted mean of the old ones). */
function cube(k, l, c) {
    const a = frame(k, l); let v = new Float32Array(cells ** 3); for (let i = 0; i < v.length; i++) v[i] = a[5 * i + c]; if (N === cells) return v;
    let d = [cells, cells, cells]; const w = Array.from({ length: N }, (_, i) => { const lo = i * cells / N, hi = (i + 1) * cells / N, o = []; for (let j = Math.floor(lo); j < Math.ceil(hi - 1e-9); j++) o.push([j, (Math.min(hi, j + 1) - Math.max(lo, j)) * N / cells]); return o; });
    for (let ax = 0; ax < 3; ax++) { const e = [...d]; e[ax] = N; const o = new Float32Array(e[0] * e[1] * e[2]), st = [1, d[0], d[0] * d[1]], q = [0, 0, 0]; for (q[2] = 0; q[2] < e[2]; q[2]++) for (q[1] = 0; q[1] < e[1]; q[1]++) for (q[0] = 0; q[0] < e[0]; q[0]++) { let s = 0; const at = q[0] * (ax === 0 ? 0 : 1) + (ax === 1 ? 0 : q[1]) * st[1] + (ax === 2 ? 0 : q[2]) * st[2]; for (const [j, x] of w[q[ax]]) s += x * v[at + j * st[ax]]; o[(q[2] * e[1] + q[1]) * e[0] + q[0]] = s; } v = o; d = e; }
    return v;
}
fs.mkdirSync(OUT, { recursive: true }); for (const f of fs.readdirSync(OUT)) if (/\.bin\.gz$/.test(f)) fs.unlinkSync(path.join(OUT, f));
const inner = [levels - 3, levels - 2, levels - 1], outer = levels > 3 ? Array.from({ length: levels - 3 }, (_, l) => l) : []; let bytes = 0; const outYears = years.filter((y) => RUN.outer.includes(y));
const put = (name, ls, k) => { const p = []; for (const l of ls) for (const [c, code] of [[0, CODE.ne], [1, CODE.T]]) p.push(encode(cube(k, l, c), N, code)); const z = gzipSync(Buffer.concat(p), { level: 9, mtime: 0 }); fs.writeFileSync(path.join(OUT, name), z); bytes += z.length; };
const inYears = years.filter((y) => (y - years[0]) % RUN.pack === 0 || years.length < 10); years.forEach((y, k) => { if (inYears.includes(y)) put(`in-${y}.bin.gz`, inner, k); if (outYears.includes(y)) put(`out-${y}.bin.gz`, outer, k); });

// what the gas does, for the page and the gate
const shells = years.map((_, k) => fs.readFileSync(path.join(dir, `s${id(k)}.tsv`), 'utf8').trim().split('\n').map((r) => r.split('\t').map(Number))), S = shells[0].length, mean = (f) => Array.from({ length: S }, (_, i) => shells.reduce((a, s) => a + f(s[i]), 0) / shells.length), log = fs.readFileSync(path.join(dir, 'log.tsv'), 'utf8').trim().split('\n').map((r) => r.split('\t')).map((r) => ({ year: 2000 + 1000 * +r[0], mdot: +r[2], xIn: +r[3], xOut: +r[4], mass: +r[5], budget: Object.fromEntries([...r[6].matchAll(/(\w+): ([-\d.e]+)/g)].map((m) => [m[1], +m[2]])) })), last = log.at(-1), glowing = years.map((_, k) => xrays(k)), rate = years.map((y) => log.reduce((a, r) => (Math.abs(r.year - y) < Math.abs(a.year - y) ? r : a)).mdot);
const spin = [0, 1, 2].map((c) => mean((r) => r[5 + c] * r[9])), sel = mean((r) => r[0]).map((r, i) => [r, i]).filter(([r]) => r < 0.02).map(([, i]) => i), L = spin.map((v) => sel.reduce((a, i) => a + v[i], 0)), n = Math.hypot(...L), GM = 6.6743e-8 * 1.98841e33 * 3.15576e10 ** 2 / 3.0856775814913673e18 ** 3 * head[0], turn = n / sel.reduce((a, i) => a + mean((r) => r[9])[i] * Math.sqrt(GM * mean((r) => r[0])[i]), 0), b = last, q3 = (x) => +x.toPrecision(4);
fs.writeFileSync(path.join(OUT, 'index.json'), `${JSON.stringify({ made: 'scripts/build-sgra-wind-gas.mjs', cells, n: N, levels, half: RUN.half, years: inYears, outYears, inner, outer, rIn: q3(2.5 * 2 * RUN.half / 2 ** (levels - 1) / cells), code: CODE,
    shells: { r: mean((r) => r[0]).map(q3), ne: mean((r) => r[1]).map(q3), T: mean((r) => r[2]).map(q3), inflow: mean((r) => -r[3] / 1000).map(q3), outflow: mean((r) => r[4] / 1000).map(q3) },
    axis: L.map((v) => +(v / n).toFixed(7)), turn: q3(turn), gm: +GM.toPrecision(6), series: years.map((y, k) => [y, q3(rate[k]), q3(glowing[k][0]), q3(glowing[k][1])]), budget: { start: q3(b.budget.start), injected: q3(b.budget.injected), accreted: q3(b.budget.accreted), left: q3(b.budget.left), onGrid: q3(b.mass) } }, null, 1)}\n`);
console.log(`${years.length} dates, ${levels} cubes of ${N}³ (from ${cells}³), ${(bytes / 1e6).toFixed(1)} MB`);
