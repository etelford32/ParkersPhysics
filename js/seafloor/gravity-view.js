/**
 * gravity-view.js — sea-floor.html's "Measuring from space" panel (SEA_FLOOR_EARTH_PLAN.md S3).
 * A RENDERER: every number is js/seafloor/gravity-depth.js's — the site's hold-out score comes from
 * the baked data/seafloor/gravity-scores.json (the kernel run by scripts/build-seafloor-gravity-scores.mjs),
 * the drawn prediction from `predictWindow` at the cutoff that score chose, and the seamount instrument
 * from `seamountSignal`. It computes no physics of its own.
 */
import { decodeWindow, bandRelief, predictWindow, seamountSignal, isTruth, isOcean, CONSTANTS } from './gravity-depth.js';
import { depthColor } from './page-model.js';

const BASE = 'data/seafloor/';
const NEG = [57, 135, 229], POS = [217, 89, 38], MID = [24, 30, 44];   // --sf-s1 / --sf-s2 (validated on #0b1120), dark neutral
const PREDICTED = [20, 28, 44];

async function gunzip(buf) {
    const u8 = new Uint8Array(buf);
    if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return u8;
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export function mountGravity({ $, esc, fmt }) {
    const S = { index: null, scores: null, windows: new Map(), id: null, seq: 0, failed: false };
    const ready = Promise.all([fetch(BASE + 'gravity-index.json').then((r) => r.ok ? r.json() : Promise.reject(new Error(`index HTTP ${r.status}`))),
        fetch(BASE + 'gravity-scores.json').then((r) => r.ok ? r.json() : Promise.reject(new Error(`scores HTTP ${r.status}`)))])
        .then(([i, s]) => { S.index = i; S.scores = s; renderWorld(); }, (e) => { S.failed = true; $('sf-grav-world').textContent = 'The gravity data could not be loaded, so nothing is shown here. Nothing is substituted.'; console.warn('gravity:', e.message); });
    S.upd = wireSeamount();

    function renderWorld() {
        const sc = S.scores, p = sc.pooled_rms_m, t = sc.tally;
        $('sf-grav-world').innerHTML = `Across ${t.vs_regional_only.ahead + t.vs_regional_only.level + t.vs_regional_only.behind} site windows, ${p.cells.toLocaleString('en-US')} ship-measured cells were hidden and predicted from gravity: `
            + `<b>${Math.round(p.ours)} m</b> typical error, against <b>${Math.round(p.regional_only)} m</b> from the ship soundings alone. Gravity is ahead in ${t.vs_regional_only.ahead} windows, level in ${t.vs_regional_only.level}, behind in ${t.vs_regional_only.behind}. `
            + `Continuing the gravity down to the sea floor is <b>level</b> with not doing so in ${t.vs_no_continuation.level} of them (ahead ${t.vs_no_continuation.ahead}, behind ${t.vs_no_continuation.behind}): at these trench-sized windows the error comes from features too large for it to matter.`;
    }

    async function show(id) {
        const seq = ++S.seq; S.id = id;
        await ready;
        if (seq !== S.seq || S.failed) return;
        const m = id && S.index.sites.find((s) => s.id === id), score = id && S.scores.sites.find((s) => s.id === id);
        if (!m) {
            const skip = id && S.index.skipped.find((s) => s.id === id);
            $('sf-grav-sub').textContent = skip ? 'no gravity window here' : 'pick a named site';
            $('sf-grav-site').innerHTML = skip ? `No gravity window for this site: ${esc(skip.reason)}.` : 'Gravity windows are baked for the named sites. Pick one in the table or on the globe.';
            for (const c of ['sf-grav-g', 'sf-grav-p', 'sf-grav-m']) clear($(c));
            return;
        }
        $('sf-grav-sub').textContent = `${(m.nx * m.step_deg).toFixed(1)}° × ${(m.ny * m.step_deg).toFixed(1)}° window · 2′ cells`;
        let w = S.windows.get(id);
        if (!w) {
            try { w = decodeWindow(m, await gunzip(await (await fetch(BASE + m.file)).arrayBuffer())); S.windows.set(id, w); }
            catch (e) { if (seq === S.seq) $('sf-grav-site').textContent = 'This site\'s gravity window could not be loaded.'; return; }
        }
        if (seq !== S.seq) return;
        draw($('sf-grav-g'), w, gravityColor(w));
        draw($('sf-grav-m'), w, (k) => !isOcean(w, k) ? null : isTruth(w, k) ? depthColor(-w.elev[k]) : (w.meas[k] > 0 ? mix(PREDICTED, depthColor(-w.elev[k]), 0.45) : PREDICTED));
        renderScore(score, w); S.upd();
        // the prediction costs a few hundred ms: after the panel has painted
        setTimeout(() => {
            if (seq !== S.seq) return;
            const cut = score && score.cutoff_km_median ? score.cutoff_km_median : 20;
            const pw = predictWindow(w, bandRelief(w, { cuts: [cut] }));
            if (seq !== S.seq) return;
            if (!pw) { clear($('sf-grav-p')); return; }
            draw($('sf-grav-p'), w, (k) => isOcean(w, k) ? depthColor(-pw.pred[k]) : null);
            window.__seaFloorGravity = { id, S: pw.S, cut: pw.cut, nTruth: pw.nTruth };
        }, 30);
    }

    function renderScore(sc, w) {
        if (!sc || !sc.blocks) {
            $('sf-grav-site').innerHTML = `Too few ship-measured cells in this window to hide some and still fit the rest (${sc ? sc.truth_cells : 0} fully measured 2′ cells), so it is not scored.`;
            return;
        }
        const r = sc.rms_m, v = sc.vs_regional_only, c = sc.vs_no_continuation;
        const word = (x) => x.verdict === 'ahead' ? 'ahead of' : x.verdict === 'behind' ? 'behind' : x.verdict === 'level' ? 'level with' : x.verdict;
        const ci = (x) => x.lo_m == null ? '' : ` <small>(difference ${x.diff_m > 0 ? '+' : ''}${x.diff_m} m, 95 % ${x.lo_m}…${x.hi_m} m)</small>`;
        $('sf-grav-site').innerHTML = `<b>${Math.round(r.ours)} m</b> typical error on ${sc.truth_cells.toLocaleString('en-US')} hidden ship-measured cells in ${sc.blocks} blocks — `
            + `${word(v)} the soundings alone (${Math.round(r.regional_only)} m)${ci(v)}, ${word(c)} gravity used without continuing it down (${Math.round(r.no_continuation)} m)${ci(c)}. `
            + `Fitted scale <b>${sc.scale_S_median}</b> (1 = a crust 1,770 kg/m³ denser than water with no compensation), damping cutoff ${sc.cutoff_km_median} km, mean depth ${sc.mean_depth_km} km.`
            + (sc.id === 'argentine' ? ' <b>Here gravity adds nothing</b>: thick sediment buries the relief, so the sea surface does not see it.' : '');
    }

    function gravityColor(w) {
        let a = 0; for (const v of w.grav) a = Math.max(a, Math.abs(v));
        const lim = Math.min(Math.max(a, 20), 200);
        $('sf-grav-key').innerHTML = `<span><i class="sf-swatch" style="background:rgb(${NEG})"></i>−${Math.round(lim)} mGal</span><span><i class="sf-swatch" style="background:rgb(${POS})"></i>+${Math.round(lim)} mGal</span><span><small>gravity: Sandwell &amp; Smith V34.1, from satellite altimetry only</small></span>`;
        return (k) => { const t = Math.max(-1, Math.min(1, w.grav[k] / lim)); return mix(MID, t < 0 ? NEG : POS, Math.abs(t)); };
    }
    function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
    function draw(cv, w, color) {
        cv.width = w.nx; cv.height = w.ny;
        const g = cv.getContext('2d'), img = g.createImageData(w.nx, w.ny);
        for (let k = 0; k < w.nx * w.ny; k++) { const c = color(k) || [58, 60, 56]; img.data[4 * k] = c[0]; img.data[4 * k + 1] = c[1]; img.data[4 * k + 2] = c[2]; img.data[4 * k + 3] = 255; }
        g.putImageData(img, 0, 0); cv.dataset.drawn = '1';
    }
    function clear(cv) { cv.width = 1; cv.height = 1; delete cv.dataset.drawn; }

    function wireSeamount() {
        const ids = ['sf-sm-h', 'sf-sm-r', 'sf-sm-d'];
        const upd = () => {
            const H = +$('sf-sm-h').value, R = +$('sf-sm-r').value, D = +$('sf-sm-d').value;
            $('sf-sm-h-v').textContent = `${H.toLocaleString('en-US')} m`; $('sf-sm-r-v').textContent = `${R} km`; $('sf-sm-d-v').textContent = `${(D / 1000).toFixed(1)} km`;
            const s = seamountSignal({ heightM: H, sigmaKm: R, floorM: D });
            let err = 1;
            const w = S.id && S.windows.get(S.id);
            if (w) { const e = [...w.err].filter((x) => Number.isFinite(x)).sort((a, b) => a - b); if (e.length) err = e[e.length >> 1]; }
            const seen = s.gravityMgal >= 2 * err;
            $('sf-sm-out').innerHTML = `At the sea surface: <b>${s.gravityMgal.toFixed(1)} mGal</b> of extra gravity and a bump of <b>${(s.geoidM * 100).toFixed(1)} cm</b> in the water's height. `
                + `${seen ? '<b>The satellites can see it</b>' : '<b>Below what the satellites can see</b>'} — the gravity grid's error here is about ${err.toFixed(1)} mGal${w ? '' : ' (pick a site for its local error)'}. `
                + `<small>A flat-topped plateau of the same height would give ${s.bouguerMgal.toFixed(0)} mGal; the deeper and narrower the seamount, the more the water above it hides.</small>`;
        };
        for (const id of ids) $(id).addEventListener('input', upd);
        upd();
        return upd;
    }
    return { show, ready, constants: CONSTANTS };
}
