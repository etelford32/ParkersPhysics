/**
 * flux-rope/train-3d-panel.js — "The ropes in 3-D" panel, the ONE copy both
 * flux-rope.html (the sandbox) and flux-rope-live.html (the Compounding
 * Watch) mount. It owns the panel's DOM, controls, the sliced build and the
 * readouts; the geometry is js/flux-rope/train-3d-model.js (measured from the
 * kernel) and the drawing js/flux-rope/train-3d.js (three.js, loaded only
 * when the panel nears the screen). It computes no physics.
 *
 * The page hands it getters, not copies: the live page re-applies its train
 * whenever DONKI or L1 data arrive, and the panel must read the CURRENT
 * kernel state. The page calls `markDirty()` after every kernel.setRopes /
 * setInteraction it makes (a build in progress read the old train and is
 * discarded), and `tick()` from its render loop.
 *
 *   mountTrain3d({
 *     host, prefix,              // panel element; ids are `${prefix}-t3d-*`
 *     kernel, getRopes, getCursorH,
 *     frameKey,                  // () => string: a new event re-frames once
 *     ropeColor, envelopeColor, reconColor,
 *     kink: true|false,          // offer the kink overlay (setKink feeds it)
 *     envelope: false,           // hide the envelope switch (a page that never merges)
 *     noEnvelopeNote,            // () => string for the caption
 *     hook,                      // window name for the renderer (tests)
 *   }) → { tick, markDirty, setKink, state }
 */

import { ropeShell, ropeLines, sleeveLines, windingRate, kinkGeometry, framingOf } from './train-3d-model.js';

const AU_KM = 1.495978707e8;

const CSS = `
.t3d-panel { scroll-margin-top:64px; margin-top:12px; border:1px solid rgba(90,110,160,.22); border-radius:12px; background:rgba(5,8,26,.55); padding:10px 12px 8px; }
.t3d-panel h2 { font-size:.86rem; margin:0 0 .3em; color:#dfe6f3; letter-spacing:0; text-transform:none; }
.t3d-stage { position:relative; height:520px; border-radius:10px; overflow:hidden; background:#05070d; }
.t3d-stage canvas { position:absolute; inset:0; width:100%; height:100%; touch-action:none; }
.t3d-labels { position:absolute; inset:0; pointer-events:none; overflow:hidden; }
.t3d-labels span { position:absolute; left:0; top:0; font:600 11px system-ui,sans-serif; white-space:nowrap; text-shadow:0 0 3px #000, 0 0 6px #000; }
.t3d-labels span[hidden] { display:none; }
.t3d-bar { display:flex; flex-wrap:wrap; gap:6px 12px; align-items:center; font-size:.72rem; color:#a9b3c9; margin:.35em 0 .45em; }
.t3d-bar label { white-space:nowrap; cursor:pointer; }
.t3d-bar label[hidden] { display:none; }
.t3d-seg { display:inline-flex; border:1px solid rgba(79,195,247,.35); border-radius:6px; overflow:hidden; flex-shrink:0; }
.t3d-seg button { background:transparent; color:#8b94ad; border:0; padding:3px 8px; font-size:.68rem; cursor:pointer; }
.t3d-seg button[aria-pressed="true"] { background:rgba(79,195,247,.22); color:#cdd5e4; }
.t3d-status { position:absolute; left:10px; bottom:8px; font-size:.7rem; color:#8b94ad; background:rgba(5,8,20,.65); padding:3px 7px; border-radius:6px; pointer-events:none; }
.t3d-key { position:absolute; right:10px; top:8px; font-size:.68rem; color:#a9b3c9; background:rgba(5,8,20,.7); padding:5px 8px; border-radius:7px; pointer-events:none; line-height:1.5; max-width:46%; }
.t3d-key i { display:inline-block; width:18px; height:3px; vertical-align:middle; margin-right:5px; border-radius:2px; }
.t3d-cap { font-size:.68rem; color:#8b94ad; line-height:1.5; margin:.45em 0 0; }
@media (max-width: 760px) { .t3d-stage { height:380px; } .t3d-key { max-width:60%; } }
`;
function injectCss() {
    if (document.getElementById('t3d-panel-css')) return;
    const s = document.createElement('style');
    s.id = 't3d-panel-css';
    s.textContent = CSS;
    document.head.appendChild(s);
}

const mixHex = (a, b, f) => {
    const pa = [1, 3, 5].map((k) => parseInt(a.slice(k, k + 2), 16)), pb = [1, 3, 5].map((k) => parseInt(b.slice(k, k + 2), 16));
    return '#' + pa.map((v, k) => Math.round(v + (pb[k] - v) * f).toString(16).padStart(2, '0')).join('');
};
const rgb01 = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);

export function mountTrain3d(o) {
    injectCss();
    const { host, prefix, kernel, getRopes, getCursorH } = o;
    const ropeColor = o.ropeColor, ENV = o.envelopeColor, RECON = o.reconColor;
    const id = (k) => `${prefix}-t3d-${k}`;
    host.classList.add('t3d-panel');
    host.dataset.state = 'idle';
    host.innerHTML = `
        <h2>${o.title ?? 'The ropes in 3-D — their own field, and how they join'} <small style="font-weight:400;color:#68718a;">(spec §16, §19.3, §22)</small></h2>
        <div class="t3d-bar">
            <span>show</span>
            <span class="t3d-seg" role="group" aria-label="what to show" id="${id('focus')}"></span>
            <span>colour</span>
            <span class="t3d-seg" role="group" aria-label="shell colour">
                <button type="button" data-colour="rope" aria-pressed="true">rope</button>
                <button type="button" data-colour="bz" aria-pressed="false" title="the field just inside the boundary: red = southward (Bz &lt; 0), blue = northward">Bz</button>
                <button type="button" data-colour="squeeze" aria-pressed="false" title="where the kernel has pressed or peeled the boundary in from its free radius">squeeze</button>
            </span>
            <label><input type="checkbox" id="${id('shell')}" checked> shells</label>
            <label><input type="checkbox" id="${id('lines')}" checked> field lines</label>
            <label ${o.envelope === false ? 'hidden' : ''}><input type="checkbox" id="${id('sleeve')}" checked> shared envelope</label>
            <label ${o.kink ? '' : 'hidden'}><input type="checkbox" id="${id('kink')}" ${o.kink ? 'checked' : ''}> kink / mode</label>
            <label title="cut every shell open on the plane through the axes (the north half removed) so the field lines inside show"><input type="checkbox" id="${id('cut')}"> cut open</label>
        </div>
        <div class="t3d-stage">
            <canvas id="${id('cv')}" aria-label="the train's ropes in 3-D: shells, field lines and shared envelope, drag to turn"></canvas>
            <div class="t3d-labels" id="${id('labels')}"></div>
            <div class="t3d-key" id="${id('key')}"></div>
            <div class="t3d-status" id="${id('status')}">drag to turn · wheel to zoom · right-drag to pan</div>
        </div>
        <p class="t3d-cap" id="${id('cap')}"></p>`;
    const $ = (k) => document.getElementById(id(k));

    const t3d = {
        view: null, focus: 'train', colour: 'rope', dirty: true, lastH: -1, job: null, built: null,
        visible: false, kink: null, framed: '', nRopes: -1,
        show: { shell: true, lines: true, sleeve: true, kink: !!o.kink, cut: false },
    };
    const probe = {
        ropeField: (i, tS, p) => { const r = kernel.ropeFieldAt(i, tS, p[0], p[1], p[2]); return { b: [r.bx, r.by, r.bz], inside: r.inside }; },
        field: (tS, p) => { const r = kernel.fieldAt(tS, p[0], p[1], p[2]); return { b: [r.bx, r.by, r.bz], count: r.count, envelope: r.envelope }; },
    };

    function focusButtons() {
        const n = getRopes().length;
        const opts = [['train', n > 1 ? 'whole train' : 'the rope'],
            ...(n > 1 ? [['meet', 'where they meet']] : []),
            ...(n > 1 ? Array.from({ length: n }, (_, i) => [String(i), `rope ${i + 1}`]) : [])];
        if (!opts.some((x) => x[0] === t3d.focus)) t3d.focus = 'train';
        $('focus').innerHTML = opts.map(([v, l]) => `<button type="button" data-focus="${v}" aria-pressed="${t3d.focus === v}">${l}</button>`).join('');
        t3d.nRopes = n;
    }
    focusButtons();
    $('focus').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-focus]'); if (!b) return;
        t3d.focus = b.dataset.focus; t3d.framed = '';
        for (const x of $('focus').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
        paint();
    });
    for (const b of host.querySelectorAll('[data-colour]')) b.addEventListener('click', () => {
        t3d.colour = b.dataset.colour;
        for (const x of host.querySelectorAll('[data-colour]')) x.setAttribute('aria-pressed', String(x === b));
        paint();
    });
    for (const k of ['shell', 'lines', 'sleeve', 'kink', 'cut']) $(k).addEventListener('change', (e) => { t3d.show[k] = e.target.checked; paint(); });

    // three.js and the renderer load only when the panel nears the screen.
    new IntersectionObserver((es) => {
        t3d.visible = es.some((x) => x.isIntersecting);
        if (t3d.visible && !t3d.view) {
            const holder = {};
            holder.ready = import('./train-3d.js').then(async (m) => {
                const v = new m.TrainView3D($('cv'), $('labels'));
                await v.ready;
                holder.v = v;
                if (o.hook) window[o.hook] = v;
                paint();
            }).catch((e) => { $('status').textContent = `3-D view unavailable (${e?.message ?? e})`; host.dataset.state = 'failed'; });
            t3d.view = holder;
        }
    }, { rootMargin: '300px' }).observe(host);

    // A physics change discards a build in progress (it read the old train).
    function markDirty() { t3d.dirty = true; t3d.job = null; focusButtons(); }

    // The build: a generator, one rope's shell + lines per step.
    function* build(tS) {
        const ropes = [], sleeve = [], thinSleeves = [];
        let closed = 0;
        const R = getRopes();
        for (let i = 0; i < R.length; i++) {
            if (!(tS > (R[i].launchOffsetS || 0))) continue;
            const frame = kernel.ropeFrameOf(i), dKm = kernel.apexKmAt(i, tS), sigKm = kernel.sigmaApexKmAt(i, tS);
            if (!frame || !(dKm > 0) || !(sigKm > 0) || dKm / AU_KM > 1.45) continue;
            const shell = ropeShell(probe, i, tS, frame, dKm, sigKm);
            yield;
            const lines = ropeLines(probe, i, tS, frame, dKm, sigKm);
            const winding = lines.slice(1).map((l) => windingRate(l.points, frame, dKm)).filter((x) => x != null);
            ropes.push({ i, frame, dKm, sigKm, shell, lines, winding });
            yield;
        }
        // Sleeves: seeded off every rope that leads a merged pair or body.
        const seen = new Set();
        for (const r of ropes) {
            const b = kernel.bodyAt?.(r.i, tS);
            const env = kernel.envelopeAt?.(r.i, tS);
            let lead = null, deltaKm = 0;
            if (b && b.n >= 3) { lead = kernel.bodyMembers(r.i, tS)[0]; deltaKm = b.delta; }
            else if (env && env.delta > 0) { lead = kernel.ropeLeader(r.i); deltaKm = env.delta; }
            if (lead == null || lead < 0 || seen.has(lead)) continue;
            seen.add(lead);
            const L = ropes.find((x) => x.i === lead);
            if (!L) continue;
            // Below 0.3 % of the radius a sleeve is not traced (a step a quarter
            // of its thickness is ~10⁵ steps per ring, and it is far below a
            // pixel): it is listed with its thickness instead.
            if (deltaKm < 3e-3 * L.sigKm) { thinSleeves.push({ lead, deltaKm, sigKm: L.sigKm, body: !!(b && b.n >= 3) }); continue; }
            const thin = deltaKm < 0.01 * L.sigKm;
            const ls = sleeveLines(probe, tS, L.frame, L.dKm, L.sigKm, thin
                ? { deltaKm, psis: [0.8, 1, 1.2].map((x) => x * Math.PI), thetas: [Math.PI / 2, -Math.PI / 2] } : { deltaKm });
            closed += ls.filter((l) => l.closed).length;
            sleeve.push(...ls);
            yield;
        }
        return { tS, ropes, sleeve, closed, thinSleeves };
    }

    function tick() {
        if (getRopes().length !== t3d.nRopes) markDirty();
        if (!t3d.view?.v || !t3d.visible) return;
        const h = getCursorH();
        if (!t3d.job && (t3d.dirty || Math.abs(h - t3d.lastH) >= 0.5)) {
            t3d.dirty = false; t3d.lastH = h;
            t3d.job = build(h * 3600);
            host.dataset.state = 'computing';
        }
        if (!t3d.job) return;
        const t0 = performance.now();
        while (performance.now() - t0 < 14) {
            const r = t3d.job.next();
            if (r.done) { t3d.job = null; t3d.built = r.value; paint(); break; }
        }
    }

    function setKink(k) {
        if (JSON.stringify(k) === JSON.stringify(t3d.kink)) return;
        t3d.kink = k;
        if (t3d.built) paint();
    }

    function paint() {
        const V = t3d.view?.v, B = t3d.built;
        if (!V || !B) return;
        const R = getRopes();
        const focusI = (t3d.focus === 'train' || t3d.focus === 'meet') ? null : +t3d.focus;
        const shown = B.ropes.filter((r) => focusI == null || r.i === focusI || t3d.focus === 'train');
        const shells = [], lines = [], labels = [];
        // Bz scale: the 95th percentile of |Bz| over the shells drawn (one
        // strong vertex must not grey out the rest); printed in the key.
        const allBz = shown.flatMap((r) => Array.from(r.shell.bz, Math.abs)).sort((a, b) => a - b);
        const bzMax = Math.max(1e-9, allBz[Math.floor(0.95 * (allBz.length - 1))] ?? 1);
        for (const r of shown) {
            const col = ropeColor(r.i), dim = focusI != null && r.i !== focusI;
            if (t3d.show.shell) {
                const n = r.shell.radius.length, colors = new Float32Array(3 * n);
                for (let v = 0; v < n; v++) {
                    let c;
                    if (t3d.colour === 'bz') {
                        const x = Math.max(-1, Math.min(1, r.shell.bz[v] / bzMax));
                        c = x < 0 ? rgb01(mixHex('#9aa3b5', '#e5484d', -x)) : rgb01(mixHex('#9aa3b5', '#3e8bff', x));
                    } else if (t3d.colour === 'squeeze') {
                        const f = Math.max(0, Math.min(1, (1 - r.shell.radius[v]) / 0.35));
                        c = rgb01(mixHex('#5d6680', RECON, f));
                    } else {
                        c = rgb01(mixHex(col, '#ffffff', 0.15 * (1 - Math.min(1, r.shell.radius[v]))));
                    }
                    colors.set(c, 3 * v);
                }
                shells.push({ positions: r.shell.positions, indices: r.shell.indices, colors, opacity: dim ? 0.08 : 0.26 });
            }
            if (t3d.show.lines && !dim) {
                const w = r.sigKm / AU_KM * 0.016;
                r.lines.forEach((l, k) => lines.push({ points: l.points, color: mixHex(col, '#ffffff', k === 0 ? 0.6 : 0.3), width: k === 0 ? w * 1.4 : w }));
            }
            const apex = [0, 1, 2].map((c) => r.frame.eDir[c] * r.dKm + r.frame.nHat[c] * r.sigKm * 1.12);
            labels.push({ p: apex, text: `rope ${r.i + 1}`, color: col });
        }
        if (t3d.show.sleeve) {
            const w = (B.ropes[0]?.sigKm ?? 1e7) / AU_KM * 0.012;
            for (const l of B.sleeve) lines.push({ points: l.points, color: ENV, width: w, closed: l.closed, glow: 0.8 });
        }
        let kinkNote = '';
        const K = t3d.kink;
        if (o.kink && t3d.show.kink && K) {
            const Rk = B.ropes.find((x) => x.i === K.rope);
            if (Rk && K.eps > 0 && (focusI == null || focusI === K.rope)) {
                const g = kinkGeometry(Rk.frame, Rk.dKm, Rk.sigKm, { m: K.m, eps: K.eps, kTilde: K.kTilde, rPeak: K.rPeak });
                for (const ln of g.lines) lines.push({ points: ln, color: '#f2a600', width: Rk.sigKm / AU_KM * (K.m === 1 ? 0.03 : 0.018), closed: K.m > 1, glow: 0.7 });
                kinkNote = `${K.label} on rope ${K.rope + 1} (${g.turns.toFixed(1)} turns along it)`;
            }
        }
        // Cut open on the plane through the (first shown) rope's axes.
        const cr = shown.find((r) => r.i === focusI) ?? shown[0];
        const cut = t3d.show.cut && cr ? { normal: cr.frame.nHat, point: [0, 0, 0] } : null;
        V.setGeometry({ shells, lines, labels, cut });
        const fk = `${t3d.focus}|${o.frameKey ? o.frameKey() : ''}|${B.ropes.map((r) => r.i).join()}`;
        if (t3d.framed !== fk) {
            let box;
            if (t3d.focus === 'meet') {
                // The apexes of the ropes in flight: where a train meets.
                const ap = B.ropes.map((r) => r.frame.eDir.map((v) => v * r.dKm));
                const lo = [0, 1, 2].map((c) => Math.min(...ap.map((p) => p[c]))), hi = [0, 1, 2].map((c) => Math.max(...ap.map((p) => p[c])));
                const sg = Math.max(...B.ropes.map((r) => r.sigKm));
                box = { centre: lo.map((v, c) => 0.5 * (v + hi[c])), size: Math.max(...hi.map((v, c) => v - lo[c])) + 3.2 * sg };
            } else box = framingOf((focusI == null ? B.ropes : B.ropes.filter((r) => r.i === focusI)).map((r) => r.shell));
            // 'meet' looks down the front rope's axis at its apex (along −ê_P,
            // tilted a little off it), so the ropes' cross-sections stack and a
            // shared envelope's rings are seen wrapping both.
            const f0 = B.ropes[0]?.frame;
            const dir = f0 ? [0, 1, 2].map((c) => -0.86 * f0.eP[c] + 0.36 * f0.nHat[c] + 0.36 * f0.eDir[c]) : null;
            if (box) { V.frame(box, t3d.focus === 'meet' && dir ? { dir } : {}); t3d.framed = fk; }
        }
        // Readouts — what the picture is, measured.
        host.dataset.state = 'ready';
        host.dataset.ropes = String(B.ropes.length);
        host.dataset.lines = String(B.ropes.reduce((a, r) => a + r.lines.length, 0));
        host.dataset.sleeveLines = String(B.sleeve.length);
        host.dataset.sleeveClosed = String(B.closed);
        host.dataset.thinSleeves = String(B.thinSleeves.length);
        host.dataset.winding = B.ropes.map((r) => { const w = [...r.winding].sort((a, b) => a - b); return w.length ? w[Math.floor(w.length / 2)].toFixed(2) : ''; }).join(',');
        host.dataset.shellMin = B.ropes.map((r) => Math.min(...r.shell.radius).toFixed(3)).join(',');
        host.dataset.hours = (B.tS / 3600).toFixed(1);
        host.dataset.tier = V.tier;
        host.dataset.setMs = V.stats ? V.stats.setMs.toFixed(1) : '';
        $('status').textContent = `drag to turn · wheel to zoom · right-drag to pan · ${V.tier === 'gpu' ? 'GPU: fine tubes, damped camera' : 'software renderer: coarse tubes'}`;
        const key = [];
        if (t3d.show.shell) key.push(t3d.colour === 'bz' ? `<i style="background:linear-gradient(90deg,#e5484d,#9aa3b5,#3e8bff)"></i>shell: Bz just inside, ±${bzMax.toFixed(1)} nT full scale (red south · blue north)`
            : t3d.colour === 'squeeze' ? `<i style="background:linear-gradient(90deg,#5d6680,${RECON})"></i>shell: pressed / peeled in from its free radius`
            : '<i style="background:#e76624"></i>shell: each rope where the kernel says it ends');
        if (t3d.show.lines) key.push('<i style="background:#cfd6e4"></i>field lines of each rope\'s own field (brightest: its axis)');
        if (t3d.show.sleeve && B.sleeve.length) key.push(`<i style="background:${ENV}"></i>shared envelope: lines round BOTH ropes`);
        for (const ts of (t3d.show.sleeve ? B.thinSleeves : [])) key.push(`<i style="background:${ENV};opacity:.35"></i>${ts.body ? 'one-structure' : 'shared'} sleeve led by rope ${ts.lead + 1}: ${(ts.deltaKm).toFixed(0)} km thick (${(100 * ts.deltaKm / ts.sigKm).toPrecision(2)} % of a radius) — too thin to trace, not drawn`);
        if (kinkNote) key.push(`<i style="background:#f2a600"></i>${kinkNote}`);
        if (!B.ropes.length) key.push('no rope launched and inside 1.45 AU at this time');
        $('key').innerHTML = key.join('<br>');
        const pressed = B.ropes.filter((r) => Math.min(...r.shell.radius) < 0.97);
        $('cap').textContent = !B.ropes.length
            ? `+${(B.tS / 3600).toFixed(1)} h: no rope of this train is in flight inside 1.45 AU, so nothing is drawn. Move the time slider to a moment when one is.`
            : `+${(B.tS / 3600).toFixed(1)} h after the first launch. Every surface is where the kernel's own containment test for that rope ends — `
            + `found by marching out from its axis in ${B.ropes[0].shell.nTheta} directions at ${B.ropes[0].shell.nPsi + 1} stations along it — so a squeezed or peeled boundary is drawn where the model has it`
            + (pressed.length ? ` (here ${pressed.map((r) => `rope ${r.i + 1} down to ${(100 * Math.min(...r.shell.radius)).toFixed(0)} %`).join(', ')} of its free radius; colour “squeeze” shows where)` : '')
            + `. The lines are streamlines of the kernel's field, traced from the apex cross-section, each rope's in its own field; measured per full length of the rope (+ right-handed) they wind `
            + B.ropes.map((r) => {
                const w = [...r.winding].sort((a, b) => a - b), rope = R[r.i] ?? {};
                const rng = w.length ? (Math.abs(w[w.length - 1] - w[0]) < 0.15 * Math.abs(w[0]) ? `${w[Math.floor(w.length / 2)].toFixed(1)}` : `${w[0].toFixed(1)} to ${w[w.length - 1].toFixed(1)}`) : '—';
                return `rope ${r.i + 1} ${rng} turns${rope.profile === 'lundquist' ? ' (Lundquist: set by its radius, not by τ)' : ` (Gold–Hoyle, τ set to ${rope.twistTurns}; a free rope winds exactly that at every radius, a squeezed one not quite)`}`;
            }).join(', ') + '. '
            + (B.sleeve.length
                ? `The violet lines are the shared envelope's own field (§19.3.2–3): ${B.closed} of ${B.sleeve.length} traced lines close on themselves, each a ring that goes round every rope of the merged body — the reconnected flux, kept. `
                : B.thinSleeves.length
                    ? `The merged ropes' envelope is here only ${B.thinSleeves.map((x) => `${(100 * x.deltaKm / x.sigKm).toPrecision(2)} %`).join(', ')} of a radius thick — sleeves winding opposite ways have cancelled — so it is listed in the key, not drawn. `
                    : (o.noEnvelopeNote ? o.noEnvelopeNote() : ''))
            + `The Sun and the 21.5 R☉ launch surface are at true size; the ropes are at true size and distance. Drag to turn, scroll to zoom, right-drag to pan; the view never moves on its own except when you pick what to show${o.frameKey ? ' or a new train arrives' : ''}.`;
    }

    return { tick, markDirty, setKink, state: t3d };
}
