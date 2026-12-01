#!/usr/bin/env node
// scripts/build-exoplanet-catalog.mjs — bake the Exoplanet Simulator's catalogue.
//
// SOURCE: the Open Exoplanet Catalogue (Rein 2012), the gzipped single-file
// export `systems.xml.gz` from github.com/OpenExoplanetCatalogue/oec_gzip.
// The NASA Exoplanet Archive (exoplanetarchive.ipac.caltech.edu) did not
// answer from the build machine on 2026-11-30; the OEC export did. The file
// on `master` moves, so the bake is pinned by the SHA-256 of the bytes it was
// built from (SOURCE_SHA256): a different file is REFUSED until the pin is
// moved on purpose with --accept-new (and the gates re-run).
//
// WHAT IS KEPT: every planet that sits in a single-star <star> element (a
// planet listed directly under a <binary> — circumbinary, "P-type" — has no
// single host whose light we can model and is skipped and counted), whose
// host has an effective temperature, and which has an orbit (semi-major axis,
// or a period plus a host mass to get one through Kepler III) and a size (a
// mass or a radius). Nothing is estimated HERE: the bake copies numbers; the
// kernel (js/exoplanet/model.js) estimates what is missing and labels it.
//
// UNITS AS PUBLISHED BY OEC: planet mass in Jupiter masses, planet radius in
// Jupiter radii, star mass/radius in solar units, temperature in K, period in
// days, semi-major axis in AU, distance in pc, age in Gyr. The output keeps
// them (columns named with the unit) — conversion is the kernel's job, once.
//
// Usage:
//   node scripts/build-exoplanet-catalog.mjs --gz <systems.xml.gz>   (write)
//   node scripts/build-exoplanet-catalog.mjs --gz <file> --check      (compare)
//   node scripts/build-exoplanet-catalog.mjs                          (download)
//
// The node gate (tests/exoplanet-catalog.mjs) reads the committed JSON; it
// does not need the source file.

import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data/exoplanets/catalog.json');
const SOURCE_URL = 'https://raw.githubusercontent.com/OpenExoplanetCatalogue/oec_gzip/master/systems.xml.gz';
export const SOURCE_SHA256 = '1d3a0ec64f00f269fffe6be43a080d45bddcd05ef156c3012780c29f38b3b701';
const RETRIEVED = '2026-11-30';

// The planets the page opens its picker with. Matched against ANY of a
// planet's OEC names (HD 189733 b is listed as 'HD 189733 A b'). Only these
// keep OEC's free-text description (the full set would triple the file).
// The list is an editorial choice of well-studied, contrasting worlds — not
// a ranking — and the gate fails if one of them drops out of the bake.
export const FEATURED = [
    'Earth', 'Venus', 'Mars', 'Jupiter',
    'Proxima Centauri b', 'TRAPPIST-1 d', 'TRAPPIST-1 e', 'TRAPPIST-1 f',
    'TOI-700 d', 'Teegarden\'s Star b', 'LHS 1140 b', 'Kepler-186 f',
    'Kepler-452 b', 'Kepler-22 b', 'K2-18 b', 'GJ 1214 b', 'GJ 1132 b',
    '55 Cancri e', 'HD 189733 b', 'HD 209458 b', '51 Peg b', 'WASP-12 b',
    'HR 8799 e',
];

// ── A tiny XML reader ──────────────────────────────────────────────────────
// OEC's file is plain element/attribute/text XML: no CDATA, no comments in
// the data, and only &amp; / &lt; entities (surveyed 2026-11-30). A full
// parser is not vendored for that; this one handles exactly that subset and
// THROWS on anything else rather than mis-reading it.
function decode(s) {
    return s.replace(/&(amp|lt|gt|quot|apos|#\d+);/g, (m, e) => {
        if (e === 'amp') return '&';
        if (e === 'lt') return '<';
        if (e === 'gt') return '>';
        if (e === 'quot') return '"';
        if (e === 'apos') return "'";
        return String.fromCharCode(Number(e.slice(1)));
    });
}

export function parseXml(text) {
    const root = { tag: '#root', attrs: {}, kids: [], text: '' };
    const stack = [root];
    const re = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|([^<]+)/g;
    let m;
    let pos = 0;
    while ((m = re.exec(text))) {
        if (m.index !== pos) throw new Error(`XML: unexpected markup at ${pos}: ${text.slice(pos, pos + 40)}`);
        pos = re.lastIndex;
        if (m[5] !== undefined) { stack[stack.length - 1].text += m[5]; continue; }
        if (m[2] === undefined) continue;              // comment / prolog
        const [, close, tag, attrStr, selfClose] = m;
        if (close) {
            const top = stack.pop();
            if (!top || top.tag !== tag) throw new Error(`XML: </${tag}> closes <${top && top.tag}>`);
            top.text = decode(top.text.trim());
            continue;
        }
        const attrs = {};
        for (const a of attrStr.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) attrs[a[1]] = decode(a[2]);
        const node = { tag, attrs, kids: [], text: '' };
        stack[stack.length - 1].kids.push(node);
        if (!selfClose) stack.push(node);
    }
    if (pos !== text.length) throw new Error('XML: trailing data');
    if (stack.length !== 1) throw new Error(`XML: unclosed <${stack[stack.length - 1].tag}>`);
    return root;
}

const kid = (n, tag) => n.kids.find(k => k.tag === tag) || null;
const kids = (n, tag) => n.kids.filter(k => k.tag === tag);
function num(n, tag) {
    const k = kid(n, tag);
    if (!k || k.text === '') return null;
    const v = Number(k.text);
    return Number.isFinite(v) ? v : null;
}
// Value plus its quoted error bar (OEC writes errorminus/errorplus, or
// upperlimit/lowerlimit for a bound). A limit is NOT a value: it is kept as
// a separate column so nothing downstream reads a bound as a measurement.
function measured(n, tag) {
    const k = kid(n, tag);
    if (!k) return null;
    const out = {};
    const v = k.text === '' ? NaN : Number(k.text);
    if (Number.isFinite(v)) out.v = v;
    const em = Number(k.attrs.errorminus), ep = Number(k.attrs.errorplus);
    if (Number.isFinite(em) && Number.isFinite(ep)) out.e = [em, ep];
    const ul = Number(k.attrs.upperlimit), ll = Number(k.attrs.lowerlimit);
    if (Number.isFinite(ul)) out.upper = ul;
    if (Number.isFinite(ll)) out.lower = ll;
    if (k.attrs.type) out.type = k.attrs.type;
    return Object.keys(out).length ? out : null;
}
// Whole sentences up to `max` characters — never cut mid-word.
function sentences(text, max) {
    if (!text) return null;
    const t = text.replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    return end > 40 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
}
const r6 = x => (x == null ? null : Number(x.toPrecision(6)));

export function bake(xmlText) {
    const doc = parseXml(xmlText);
    const systems = kid(doc, 'systems');
    if (!systems) throw new Error('no <systems> root');
    const stars = [];
    const planets = [];
    const skipped = { circumbinary: 0, noStarTemperature: 0, noOrbit: 0, noSize: 0, notConfirmed: 0 };

    const visitStar = (sys, star) => {
        const T = num(star, 'temperature');
        const rows = kids(star, 'planet');
        if (!rows.length) return;
        const starIndex = stars.length;
        let kept = 0;
        const sRow = {
            name: kid(star, 'name')?.text ?? kid(sys, 'name')?.text,
            system: kid(sys, 'name')?.text ?? null,
            teffK: T,
            massSun: r6(num(star, 'mass')),
            radiusSun: r6(num(star, 'radius')),
            metallicity: r6(num(star, 'metallicity')),
            ageGyr: r6(num(star, 'age')),
            spectralType: kid(star, 'spectraltype')?.text || null,
            distancePc: r6(num(sys, 'distance')),
        };
        for (const p of rows) {
            const lists = kids(p, 'list').map(l => l.text);
            const solar = lists.includes('Solar System');
            if (!solar && !lists.includes('Confirmed planets')) { skipped.notConfirmed++; continue; }
            if (!(T > 0)) { skipped.noStarTemperature++; continue; }
            const a = num(p, 'semimajoraxis');
            const P = num(p, 'period');
            if (!(a > 0) && !(P > 0 && sRow.massSun > 0)) { skipped.noOrbit++; continue; }
            const mass = measured(p, 'mass');
            const radius = measured(p, 'radius');
            if (!(mass && mass.v > 0) && !(radius && radius.v > 0)) { skipped.noSize++; continue; }
            planets.push({
                name: kid(p, 'name').text,
                aliases: kids(p, 'name').slice(1).map(n => n.text),
                star: starIndex,
                massMJ: mass?.v != null ? r6(mass.v) : null,
                massErrMJ: mass?.e ? mass.e.map(r6) : null,
                massType: mass?.type || null,           // 'msini' = a MINIMUM mass
                radiusRJ: radius?.v != null ? r6(radius.v) : null,
                radiusErrRJ: radius?.e ? radius.e.map(r6) : null,
                periodDays: r6(P),
                semiMajorAU: r6(a),
                eccentricity: r6(num(p, 'eccentricity')),
                inclinationDeg: r6(num(p, 'inclination')),
                publishedTempK: r6(num(p, 'temperature')),
                method: kid(p, 'discoverymethod')?.text || (solar ? 'solar system' : null),
                year: num(p, 'discoveryyear'),
                transiting: num(p, 'istransiting') === 1,
                solarSystem: solar,
                description: sentences(kid(p, 'description')?.text, 420),
            });
            kept++;
        }
        if (kept) stars.push(sRow);
    };

    const walk = (sys, node) => {
        for (const k of node.kids) {
            if (k.tag === 'star') visitStar(sys, k);
            else if (k.tag === 'binary') {
                skipped.circumbinary += kids(k, 'planet').length;
                walk(sys, k);
            }
        }
    };
    for (const sys of kids(systems, 'system')) {
        skipped.circumbinary += kids(sys, 'planet').length;   // free-floating at system level
        walk(sys, sys);
    }
    // Featured: resolve by any name, record the CANONICAL (catalogue) name.
    const featured = [];
    for (const f of FEATURED) {
        const hit = planets.find(p => p.name === f || p.aliases.includes(f));
        if (!hit) throw new Error(`featured planet '${f}' is not in the bake`);
        hit.featured = true;
        featured.push({ display: f, name: hit.name });
        if (hit.name !== f && !hit.aliases.slice(0, 3).includes(f)) hit.aliases.unshift(f);
    }
    for (const p of planets) {
        p.aliases = p.aliases.slice(0, 3);
        if (!p.featured) p.description = null;
        delete p.featured;
    }
    return { stars, planets, skipped, featured };
}

// Columnar wire format: one header, one array per row. ~4× smaller than an
// object per planet; js/exoplanet/catalog.js `decodeCatalog` is the ONE reader.
export function columnar(rows) {
    const columns = Object.keys(rows[0]);
    return { columns, rows: rows.map(r => columns.map(c => r[c])) };
}

function stable(obj) {
    return JSON.stringify(obj) + '\n';
}

async function main() {
    const args = process.argv.slice(2);
    const flag = f => args.includes(f);
    const val = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
    let gz;
    if (val('--gz')) gz = fs.readFileSync(val('--gz'));
    else {
        const r = await fetch(SOURCE_URL);
        if (!r.ok) throw new Error(`download ${r.status}`);
        gz = Buffer.from(await r.arrayBuffer());
    }
    const sha = crypto.createHash('sha256').update(gz).digest('hex');
    if (sha !== SOURCE_SHA256 && !flag('--accept-new')) {
        console.error(`source sha256 ${sha}\n  pinned  ${SOURCE_SHA256}\nThe catalogue moved upstream. Re-run with --accept-new, update SOURCE_SHA256, and re-run the gates.`);
        process.exit(2);
    }
    const { stars, planets, skipped, featured } = bake(zlib.gunzipSync(gz).toString('utf8'));
    const out = stable({
        source: {
            name: 'Open Exoplanet Catalogue (oec_gzip systems.xml.gz)',
            url: SOURCE_URL,
            sha256: sha,
            retrieved: RETRIEVED,
            citation: 'Rein, H. 2012, "A proposal for community driven and decentralized astronomical databases and the Open Exoplanet Catalogue", arXiv:1211.7121',
            units: { massMJ: 'Jupiter masses', radiusRJ: 'Jupiter radii', massSun: 'solar masses', radiusSun: 'solar radii', teffK: 'K', periodDays: 'days', semiMajorAU: 'AU', distancePc: 'pc', ageGyr: 'Gyr' },
            skipped,
        },
        featured,
        stars: columnar(stars),
        planets: columnar(planets),
    });
    if (flag('--check')) {
        const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
        if (cur !== out) { console.error('data/exoplanets/catalog.json is stale — re-run the bake'); process.exit(1); }
        console.log(`ok — ${planets.length} planets around ${stars.length} stars`);
        return;
    }
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, out);
    console.log(`wrote ${planets.length} planets around ${stars.length} stars (${(out.length / 1024).toFixed(0)} KB); skipped`, skipped);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
