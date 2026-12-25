/**
 * flux-rope/train-map.js — the train's health on the page (spec §16 "Many
 * ropes", 2026-12-13). Two small adapters, no physics and no drawing of
 * their own:
 *
 *   · trainMapData(health, …) turns js/flux-rope-train-health.js output into
 *     the input of js/flux-rope/charts.js `drawTrainMap` — the ONE
 *     distance–time train chart (the Solar Flux Rope Simulator's interaction map),
 *     with the health's pass-throughs, merges and per-rope trust horizons
 *     added. Never a second chart.
 *   · renderHealthList(ul, health) writes the plain-language flags
 *     (textContent only).
 */

const AU = 1;

/**
 * @param health  trainHealth(...) — its `sample` carries the kernel curves
 * @param opts    { cursorH, colors, l1Au = 0.99, contactsLabelled = true }
 */
export function trainMapData(health, { cursorH = null, colors = null, l1Au = 0.99, maxH = null } = {}) {
    if (!health?.sample?.ropes?.length) return null;
    const { tS, ropes } = health.sample;
    // Hours shown: until the slowest rope's rear clears 1.3 AU (+6 h), or
    // the whole sample.
    let tEnd = tS[tS.length - 1];
    let last = 0;
    for (const r of ropes) {
        let k = r.d.findIndex((d, j) => Number.isFinite(d) && d - r.sigma[j] > 1.3 * AU);
        if (k < 0) { last = tEnd; break; }
        last = Math.max(last, tS[k]);
    }
    tEnd = Math.min(tEnd, last + 6 * 3600);
    if (Number.isFinite(maxH)) tEnd = Math.min(tEnd, maxH * 3600);
    const n = tS.findIndex((t) => t > tEnd);
    const nT = n < 0 ? tS.length : n;
    const tH = Array.from(tS.subarray(0, nT), (t) => t / 3600);
    const cut = (a, f) => Array.from(a.subarray(0, nT), f);
    const out = {
        tH,
        ropes: ropes.map((r) => ({
            apexAu: cut(r.d, (x) => x),
            noseAu: Array.from({ length: nT }, (_, k) => r.d[k] + r.sigma[k]),
            tailAu: Array.from({ length: nT }, (_, k) => r.d[k] - r.sigma[k]),
        })),
        squeezes: ropes.map((r, i) => ({ leader: i, rearC: cut(r.rc, (x) => (Number.isFinite(x) ? x : 0)) }))
            .filter((q) => q.rearC.some((x) => x > 0)),
        contacts: [], passes: [], merges: [],
        validUntilH: health.ropes.map((v) => (v.validUntilS == null ? null : v.validUntilS / 3600)),
        l1Au, cursorH, colors, numbers: true, rMaxAu: 1.3,
    };
    const at = (i, t) => {
        const k = Math.min(nT - 1, Math.max(0, Math.round(t / (tS[1] - tS[0]))));
        return { d: ropes[i].d[k], s: ropes[i].sigma[k] };
    };
    for (const p of health.pairs) {
        if (p.mergedS != null && p.mergedS <= tEnd) {
            const a = at(p.leader, p.mergedS);
            out.merges.push({ tH: p.mergedS / 3600, rAu: a.d - a.s, leader: p.leader, follower: p.follower });
        } else if (p.contactS != null && p.contactS <= tEnd) {
            const a = at(p.leader, p.contactS);
            out.contacts.push({ tH: p.contactS / 3600, rAu: a.d - a.s, leader: p.leader, follower: p.follower });
        }
        if (p.passS != null && p.passS <= tEnd) {
            out.passes.push({ tH: p.passS / 3600, rAu: at(p.leader, p.passS).d, leader: p.leader, follower: p.follower });
        }
    }
    return out;
}

/** The plain-language flags as list items (textContent only). */
export function renderHealthList(ul, health) {
    ul.textContent = '';
    if (!health) return;
    const sym = { out: '✕', warn: '!', ok: '✓', info: '·' };
    const items = health.flags.length ? health.flags
        : [{ level: 'ok', text: health.flown > 1 ? 'every rope stays behind the one ahead of it to 1.1 AU — the whole train is inside the model' : 'one rope: no train effects to check' }];
    for (const f of items) {
        const li = document.createElement('li');
        li.dataset.level = f.level; li.dataset.kind = f.kind ?? 'none';
        const b = document.createElement('b'); b.textContent = sym[f.level] + ' ';
        li.append(b, document.createTextNode(f.text));
        ul.appendChild(li);
    }
}
