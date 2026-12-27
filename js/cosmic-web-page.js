/**
 * cosmic-web-page.js — wires cosmic-web.html: loads data/cosmic-web/, chooses
 * what each view shows, prints. Every number on the page is js/cosmic-web.js's
 * or data/cosmic-web/measured.json's (which that module produced).
 *
 * The sheet (3.1 MB) loads first. The 3-D volume, the voids and the far samples
 * load when a view first needs them. A failed load says so and draws nothing.
 */
import * as W from './cosmic-web.js';
import { WebStage, KEYS } from './cosmic-web-stage.js';

const DATA = 'data/cosmic-web/';
const $ = (id) => document.getElementById(id);
const D2R = Math.PI / 180;
const fmt = (n) => n.toLocaleString('en-US');

const VIEWS = {
    sheet: {
        files: ['sheet.bin.gz'], gains: { sheet: 0.5 }, ref: 0.135, radius: 3900, tilt: 0.36, rings: 6000, far: 6000, gapsTo: 6100,
        note: (S) => `${fmt(S.count)} galaxies in a slice through the universe, cut along Earth’s equator. We sit in the middle; the edges are 6 billion light-years away.`,
    },
    volume: {
        files: ['volume.bin.gz', 'voids.bin.gz'], gains: { volume: 0.5 }, ref: 0.33, radius: 1700, tilt: 0.95, rings: 1500, far: 1450,
        note: (S) => `${fmt(S.sets.volume.n)} galaxies in every direction DESI looked, out to 1.45 billion light-years. Turn it to see the depth. Galaxies in crowds are drawn brighter here, or nothing would stand out.`,
    },
    deep: {
        files: ['sheet.bin.gz', 'deep.bin.gz'], gains: { sheet: 0.11, deep: 0.42 }, ref: 0.046, radius: 11500, tilt: 0.36, rings: 20000, far: 20000, gapsTo: 20000,
        note: () => 'Four kinds of target, each reaching farther than the last, ending with quasars whose light left 12 billion years ago. The web is there throughout, too fine to see until you zoom in.',
    },
    edge: {
        files: ['sheet.bin.gz', 'deep.bin.gz'], gains: { sheet: 0.07, deep: 0.26 }, ref: 0.0112, radius: 47500, tilt: 0.36, rings: 40000, far: 20000, gapsTo: 20000, edges: true,
        note: () => 'The whole visible universe at one scale. DESI’s map is the bright patch in the middle. Light sent today can never reach anything past the green ring. The orange ring is the oldest light there is.',
    },
};

const S = { view: null, mode: 'colour', scrambled: false, sets: {}, voids: null, count: 0, index: null, measured: null, busy: null };
const cache = new Map();
let stage;

async function bytes(file) {
    if (!cache.has(file)) {
        const p = fetch(DATA + file).then((r) => { if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`); return r.arrayBuffer(); }).then((b) => W.gunzip(new Uint8Array(b)));
        p.catch(() => cache.delete(file));      // a failure may be retried
        cache.set(file, p);
    }
    return cache.get(file);
}
async function need(file) {
    const name = file.split('.')[0];
    if (name === 'voids' ? S.voids : S.sets[name]) return;
    const u8 = await bytes(file);
    if (name === 'voids') { S.voids = W.decodeVoids(u8, S.index.voids); return; }
    const g = W.decodeGalaxies(u8, S.index.files[file]);
    S.sets[name] = g;
    const c = S.index.colour;
    stage.setGalaxies(name, g, W.scramble(g), { redAbove: (c.redAbove - c.min) / c.span });
    stage.setMode(S.mode);
}

function status(html, retry) {
    const el = $('cw-status');
    el.hidden = !html;
    el.innerHTML = html ? `<div>${html}${retry ? '<br><button class="cw-btn" type="button">Try again</button>' : ''}</div>` : '';
    if (retry) el.querySelector('button').onclick = retry;
}

// ── views ───────────────────────────────────────────────────────────────────
const portrait = () => stage.w < stage.h;
/** The RA that points up: the two halves of the survey lie along the long side. */
const upRa = () => (portrait() ? 180 : 90) * D2R;
const home = (v) => stage.pose([0, 0, 0], stage.fit(v.radius * (portrait() ? 1.25 : 0.72)), v.tilt, upRa());

async function setView(name, { fly = true, then = null } = {}) {
    const v = VIEWS[name], first = !S.view, token = (S.busy = Symbol(name));
    for (const b of $('cw-views').children) b.setAttribute('aria-pressed', String(b.dataset.view === name));
    if (v.files.some((f) => !S.sets[f.split('.')[0]] && !(f.startsWith('voids') && S.voids))) status(first ? 'Loading the galaxies…' : 'Loading more galaxies…');
    try {
        for (const f of v.files) await need(f);
    } catch (e) {
        console.error(e);
        if (S.busy === token) status('The galaxies did not load.', () => setView(name, { fly, then }));
        return false;
    }
    if (S.busy !== token) return false;
    status('');
    S.view = name;
    const measured = name === 'sheet' || name === 'volume';
    stage.setReference(v.ref);
    stage.show(v.gains);
    stage.setFar(v.far);
    for (const b of $('cw-modes').children) b.disabled = !measured;
    stage.setMode(S.mode);
    if (!measured) for (const s of stage.sets.values()) s.points.material.uniforms.uMode.value = 3;
    // Ring labels stand in the upper gap, where there is nothing to cover.
    const gaps = W.unseen(S.index).filter((g) => g.milkyWay).map((g) => (g.fromRa + g.widthDeg / 2) * D2R);
    stage.setRings(W.rings(v.rings), gaps[0]);
    stage.setEdges(v.edges ? W.EDGES : [], upRa() + 0.62);
    stage.setGaps(v.gapsTo ? W.unseen(S.index) : [], v.gapsTo, !v.edges);
    const marks = S.measured.landmarks.filter((m) => m.views.includes(name));
    const f = S.measured.finger;
    if (name === 'sheet') marks.push({ id: 'finger', name: f.name, ra: f.raDeg, dec: f.decDeg, mly: f.rMly, type: 'Galaxy cluster, stretched by its own motions' });
    stage.setMarks(marks, showPlace);
    drawVoids();
    $('cw-thick-row').hidden = name !== 'sheet';
    stage.setHalf(name === 'sheet' ? $('cw-thick').value / 2 : 50);
    count();
    key(measured ? S.mode : 'sample');
    closeCard();
    const url = new URL(location.href);
    if (name === 'sheet') url.searchParams.delete('view'); else url.searchParams.set('view', name);
    history.replaceState(null, '', url);
    if (then) then(); else if (fly && !first) stage.fly(home(v)); else stage.jump(home(v));
    return true;
}

function count() {
    const g = S.sets.sheet, h = $('cw-thick').value / 2;
    if (g) { let n = 0; for (let i = 0; i < g.n; i++) n += h >= 50 || Math.abs(stage.sets.get('sheet').col[4 * i + 1]) <= h; S.count = n; }
    $('cw-thick-out').textContent = `${$('cw-thick').value} million light-years`;
    if (S.view) $('cw-view-note').textContent = VIEWS[S.view].note(S);
}

async function drawVoids() {
    const on = $('cw-l-voids').checked;
    if (on && !S.voids) { try { await need('voids.bin.gz'); } catch (e) { console.error(e); $('cw-l-voids').checked = false; return; } }
    const out = [];
    if (on && S.voids && !VIEWS[S.view].edges) {
        const v = S.voids, half = $('cw-thick').value / 2;
        for (let i = 0; i < v.n; i++) {
            const at = W.place(v.ra[i], v.dec[i], v.r[i]);
            if (S.view === 'volume' ? v.r[i] + v.radius[i] < 1450 : Math.abs(at[1]) < half) out.push({ at, radius: v.radius[i] });
        }
    }
    stage.setVoids(out);
}

// ── words ───────────────────────────────────────────────────────────────────
function key(mode) {
    const k = KEYS[mode];
    $('cw-key-body').innerHTML = k.swatches
        ? `<ul>${k.swatches.map(([c, t]) => `<li><i style="background:${c}"></i>${t}</li>`).join('')}</ul>`
        : `<div class="cw-ramp" style="background:linear-gradient(90deg, ${k.ramp.join(', ')})"></div><div class="cw-ends"><span>${k.from}</span><span>${k.to}</span></div>`;
}
function scaleBar() {
    const per = stage.pxPerMly, steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    const s = steps.filter((x) => x * per <= 130).at(-1) ?? 1, el = $('cw-bar');
    el.firstElementChild.style.width = `${(s * per).toFixed(1)}px`;
    el.lastElementChild.textContent = s < 1000 ? `${s} million light-years` : `${s / 1000} billion light-years`;
}
function bars() {
    const n = S.measured.neighbours, w = (x) => `${(100 * x / n.real).toFixed(1)}%`;
    const row = (t, x, on) => `<span class="${on ? '' : 'cw-dim'}">${t}</span><i class="${on ? '' : 'cw-dim'}" style="width:${w(x)}"></i><b class="${on ? '' : 'cw-dim'}">${x.toFixed(1)}</b>`;
    $('cw-bars').innerHTML = `<span style="grid-column:1/-1">Neighbours within ${n.radiusMly} million light-years, in the sheet</span>${row('As measured', n.real, !S.scrambled)}${row('Scrambled', n.scrambled, S.scrambled)}`;
}
function numbers() {
    const m = S.measured, n = m.neighbours, o = S.index.objects;
    const v = {
        real: n.real.toFixed(1), scrambled: n.scrambled.toFixed(1), red: n.red.toFixed(1), blue: n.blue.toFixed(1),
        redScrambled: n.redScrambled.toFixed(1), blueScrambled: n.blueScrambled.toFixed(1), fingerName: m.finger.name, fingerRatio: Math.round(m.finger.ratio),
        voids: fmt(m.voids.listed), voidShare: `${Math.round(100 * m.voids.inside / m.voids.movedByThreeDegrees)}%`, total: fmt(o.total), drawn: fmt(m.drawn),
    };
    for (const el of document.querySelectorAll('[data-n]')) el.textContent = v[el.dataset.n];
}

function closeCard() { $('cw-card').hidden = true; stage.ring(null); stage.setFocus(null); }
function openCard({ title, what, rows, photo = null, foot = '' }) {
    const el = $('cw-card');
    el.innerHTML = `<header><h3>${title}</h3><button type="button" aria-label="Close">✕</button></header><p class="cw-what">${what}</p>
        ${photo ? `<figure hidden><img alt="Survey photograph centred on this object" referrerpolicy="no-referrer"><figcaption>Between the marks. The picture is ${Math.round(photo.widthLy / 1000)},000 light-years wide. Photo: DESI Legacy Imaging Surveys.</figcaption></figure>` : ''}
        <dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl><footer>${foot}</footer>`;
    el.hidden = false;
    el.scrollTop = 0;
    el.querySelector('header button').onclick = closeCard;
    if (photo) {
        const fig = el.querySelector('figure'), img = fig.querySelector('img');
        img.onload = () => { fig.hidden = false; };     // no photo, no empty frame
        img.onerror = () => fig.remove();
        img.src = photo.img;
    }
}
function showGalaxy(p) {
    if (!p) { closeCard(); return; }
    stage.setFocus(null);
    const d = W.describe(S.sets[p.set], p.i, S.index);
    const what = S.scrambled ? `This is ${d.what}, drawn at a distance borrowed from another galaxy. Its true place is below.` : `This is ${d.what}.`;
    openCard({ title: d.title, what, rows: d.rows, photo: d.photo, foot: `<a href="${d.photo.page}" target="_blank" rel="noopener noreferrer">See it in the sky survey ↗</a>` });
    stage.ring(p);
}
const PLACE_TEXT = {
    sloan_great_wall: 'One of the largest structures known: a wall of galaxies more than a billion light-years long. The marker is on its densest stretch, as DESI maps it.',
    finger: 'A cluster of galaxies in the Sloan Great Wall. It is round. It looks like a spike because its galaxies’ own speeds are mistaken for distance.',
};
function showPlace(k, { fly = true } = {}) {
    stage.setFocus(k.id === 'finger' ? k : null);
    const z = W.redshiftAt(k.mly);
    openCard({
        title: k.name, what: PLACE_TEXT[k.id] ?? `${k.type}.`,
        rows: [['Where it is now', W.formatMly(k.mly)], ['Redshift', `z ≈ ${z.toFixed(z < 1 ? 3 : 1)}`],
            ...(k.id === 'finger' ? [['As drawn', `${Math.round(S.measured.finger.ratio)} times longer than wide, pointing at us`]] : [])],
        foot: k.id === 'finger' ? '' : `<a href="galactic-map.html?focus=${k.id}">Open it on the Galaxy Map</a>`,
    });
    const at = W.place(k.ra, k.dec, k.mly);
    stage.ring($('cw-l-marks').checked ? null : { at });
    const close = { finger: 85, coma_cluster: 180, stephans_quintet: 150, ic1101: 200 }[k.id] ?? (k.mly < 1500 ? 620 : k.mly * 0.35);
    // The wall is seen best from our side, low and at a slant.
    if (fly && k.id === 'sloan_great_wall' && S.view === 'sheet') stage.fly(stage.pose([at[0], 0, at[2]], stage.fit(portrait() ? 420 : 560), 0.72, 192 * D2R));
    else if (fly) stage.fly(stage.pose(at, stage.fit(close), k.id === 'finger' ? 0.1 : 0.7, k.id === 'finger' ? k.ra * D2R + (portrait() ? 0 : Math.PI / 2) : S.view === 'volume' ? k.ra * D2R : upRa()));
}
async function go(id) {
    $('cw-stage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const show = () => {
        const f = S.measured.finger;
        showPlace(id === 'finger' ? { id, name: f.name, ra: f.raDeg, dec: f.decDeg, mly: f.rMly } : S.measured.landmarks.find((m) => m.id === id));
    };
    const m = S.measured.landmarks.find((x) => x.id === id);
    if (S.view && (id === 'finger' ? S.view === 'sheet' : m?.views.includes(S.view))) show();
    else await setView(id === 'finger' ? 'sheet' : m.views[0], { then: show });
}

// ── the tour ────────────────────────────────────────────────────────────────
/** Low over the sheet to the Great Wall, along it, then up and back. Edge-on, the far
 *  galaxies pile into one band, so the camera always looks down on it. */
const TOUR = [
    { t: 0.00, ra: 13, at: 230, look: 40, lookRa: 193, h: 210, text: 'We are here, in the middle. Ahead: galaxies, each about a hundred thousand light-years across, drawn far larger than life.' },
    { t: 0.20, ra: 193, at: 250, look: 480, h: 200, text: 'Hundreds of millions of light-years out, galaxies line up along threads.' },
    { t: 0.42, ra: 194, at: 880, look: 1150, h: 210, text: 'The Sloan Great Wall. It runs on for more than a billion light-years.' },
    { t: 0.62, ra: 212, at: 1060, look: 1190, lookRa: 199, h: 260, text: 'Its brightest knots are clusters, stretched towards us by their own motion.' },
    { t: 0.80, ra: 197, at: 760, look: 1500, h: 1250, text: 'Between the threads are voids, a hundred million light-years wide and more, where galaxies are scarce.' },
];
async function tour() {
    if (stage.touring) { stage.stopTour(); return; }
    if (S.view !== 'sheet' && !(await setView('sheet', { fly: false }))) return;
    closeCard();
    $('cw-stage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const keys = TOUR.map((k) => {
        const p = W.place(k.ra, 0, k.at), q = W.place(k.lookRa ?? k.ra, 0, k.look);
        return { t: k.t, pos: [p[0], k.h, p[2]], target: [q[0], 0, q[2]], text: k.text };
    });
    const end = home(VIEWS.sheet);
    keys.push({ t: 1, pos: end.pos, target: end.target, text: 'And this is one thin slice of it.' });
    $('cw-tour').textContent = 'Stop';
    stage.tour(keys, 44000, (text) => { $('cw-caption').hidden = !text; $('cw-caption').textContent = text ?? ''; }, () => {
        $('cw-caption').hidden = true;
        $('cw-tour').textContent = 'Fly through';
    });
}

// ── start ───────────────────────────────────────────────────────────────────
function wire() {
    $('cw-views').onclick = (e) => { const v = e.target.dataset?.view; if (v) setView(v); };
    const mode = (m) => {
        S.mode = m;
        for (const x of $('cw-modes').children) x.setAttribute('aria-pressed', String(x.dataset.mode === m));
        stage.setMode(m);
        key(m);
    };
    $('cw-modes').onclick = (e) => { const m = e.target.dataset?.mode; if (m && !e.target.disabled) mode(m); };
    $('cw-scramble').onclick = () => {
        S.scrambled = !S.scrambled;
        $('cw-scramble').setAttribute('aria-pressed', String(S.scrambled));
        $('cw-scramble').textContent = S.scrambled ? 'Put them back' : 'Scramble the distances';
        for (const g of ['marks', 'voids']) stage.setGroup(g, !S.scrambled && (g === 'voids' || $('cw-l-marks').checked));   // real places mean nothing here
        stage.setScramble(S.scrambled);
        bars();
    };
    for (const g of ['marks', 'rings', 'gaps']) $(`cw-l-${g}`).onchange = (e) => stage.setGroup(g, e.target.checked && !(g === 'marks' && S.scrambled));
    $('cw-l-voids').onchange = drawVoids;
    $('cw-thick').oninput = () => { stage.setHalf($('cw-thick').value / 2); count(); };
    $('cw-thick').onchange = drawVoids;
    $('cw-in').onclick = () => stage.dolly(1 / 1.7);
    $('cw-out').onclick = () => stage.dolly(1.7);
    $('cw-reset').onclick = () => { closeCard(); stage.fly(home(VIEWS[S.view])); };
    $('cw-tour').onclick = tour;
    for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => go(b.dataset.go);
    document.querySelector('[data-mode-go]').onclick = async (e) => {
        if (S.view !== 'sheet' && S.view !== 'volume') await setView('sheet');
        mode(e.target.dataset.modeGo);
        $('cw-stage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    document.querySelector('[data-voids]').onclick = async () => {
        $('cw-l-voids').checked = true;
        $('cw-stage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        if (S.view === 'volume') drawVoids(); else await setView('volume');
    };
    addEventListener('keydown', (e) => { if (e.key === 'Escape') { stage.stopTour(); closeCard(); } });
}

async function boot() {
    try {
        [S.index, S.measured] = await Promise.all(['index.json', 'measured.json'].map((f) => fetch(DATA + f).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.json(); })));
    } catch (e) { console.error(e); status('The galaxies did not load.', boot); return; }
    numbers();
    bars();
    if (!stage) {
        try {
            stage = new WebStage($('cw-stage'), {
                hover(p, x, y) {
                    const t = $('cw-tip');
                    t.hidden = !p;
                    stage.canvas.style.cursor = p ? 'pointer' : '';
                    if (!p) return;
                    const g = S.sets[p.set];
                    t.textContent = `${W.SAMPLES[g.sample[p.i]].id === 'QSO' ? 'Quasar' : 'Galaxy'}, ${W.formatMly(g.r[p.i])} away. Click for more.`;
                    t.style.left = `${Math.min(x + 14, stage.w - 250)}px`;
                    t.style.top = `${Math.min(y + 14, stage.h - 60)}px`;
                },
                select: showGalaxy,
                view: scaleBar,
            });
        } catch (e) { console.error(e); status('This picture needs WebGL, which this browser has switched off.'); return; }
        wire();
        window.__cosmicWeb = { stage, state: S, setView, go, W };     // read by the browser gate
    }
    const q = new URLSearchParams(location.search), focus = q.get('focus');
    if (focus && (focus === 'finger' || S.measured.landmarks.some((m) => m.id === focus))) await go(focus);
    else await setView(VIEWS[q.get('view')] ? q.get('view') : 'sheet');
}
boot();
