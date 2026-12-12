// flux-rope-ledger-real.mjs — the flux-rope-v1 validation loop run on REAL
// data: the production ledger's own locked forecasts (Aug 26 – Sep 16 2026)
// scored against REAL L1 truth (NOAA SWPC RTSW 1-min, as archived in
// sw_geomag_dataset). Pure node, no network:
//
//   node tests/flux-rope-ledger-real.mjs
//
// Every other flux-rope gate runs on synthetic or hand-fit hindcast inputs.
// This one replays what the daily cron actually locked and checks what the
// scoring pipeline does with the storms that actually happened. It pins
// three production bugs found 2026-10-11 (each with a NEGATIVE CONTROL that
// reproduces the old behaviour and must still look wrong), plus the skill
// numbers themselves, so any change to the scoring rules shows up as a
// visible diff in the numbers instead of a silent shift:
//
//   1. Bz truth never resolved — the cron read 48 h of 1-min rows in ONE
//      PostgREST request, which Supabase caps at 1000 rows (~16.7 h), so
//      coverage sat at ~35% < 60% and every arrival stayed 'pending'.
//   2. Leakage — scoring took the LATEST lock, which on 4 of 8 arrived
//      events was issued AFTER the observed shock (the provider had
//      already assimilated it), and 7 locks were postdictions (predicted
//      arrival before issue time). selectScorableLock is the fix.
//   3. The drag inversion refused 8/8 real events (downstream plasma speed
//      ≠ shock speed); the transit-only fallback against the MEASURED
//      upstream wind is the fix.
//
// Fixture integrity: tests/fixtures/flux-rope-ledger-2026-09.json carries
// md5 digests computed SERVER-SIDE in Postgres; they are recomputed here.

import fs from 'node:fs';
import crypto from 'node:crypto';
import {
    ropeArrivalWindow, resolveBzTruth, scoreFluxRopeEvent, aggregateFluxRopeScores,
    selectScorableLock, filterLockableRows, pairedArrivalSkill, FLUX_ROPE_MODEL_ID,
} from '../js/flux-rope-validation.js';
import { retrievedPopulation } from '../js/flux-rope-inversion.js';
import { shockAssociation } from '../js/validation-scoring.js';

let failures = 0;
function check(label, ok, detail = '') {
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const near = (a, b, tol) => Number.isFinite(a) && Math.abs(a - b) <= tol;
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

const fx = JSON.parse(fs.readFileSync(
    new URL('./fixtures/flux-rope-ledger-2026-09.json', import.meta.url), 'utf8'));

// ── 0. Integrity: the committed data IS production's ─────────────────────────
for (const w of fx.bz.windows) {
    check(`fixture: Bz window ${w.name} matches the server-side md5`,
        md5(w.code) === w.md5 && w.code.length === 2 * w.n, `${w.n} min`);
}
{
    const canon = fx.locks.map((f) => [
        f.event_id, Date.parse(f.issued_at), Date.parse(f.predicted_arrival_utc),
        f.inputs.v0_kms, f.inputs.w_eff_kms, Math.round(f.inputs.gamma_eff_per_km * 1e10),
        f.inputs.launch, f.inputs.epoch, f.inputs.p_hit,
    ].join('|')).join('\n');
    check('fixture: 30 flux-rope locks match the server-side digest',
        fx.locks.length === 30 && md5(canon) === fx.locks_md5);
}

// Decode the minute series (2 base64url chars / minute, code 4095 = gap).
const AL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const rows = [];
for (const w of fx.bz.windows) {
    const t0 = Date.parse(w.startIso);
    for (let i = 0; i < w.n; i++) {
        const c = AL.indexOf(w.code[2 * i]) * 64 + AL.indexOf(w.code[2 * i + 1]);
        rows.push({ tMs: t0 + i * w.stepS * 1000, bz: c === 4095 ? NaN : (c - 2048) / 10, v: NaN });
    }
}
const byT = new Map(rows.map((r) => [r.tMs, r]));
for (const [iso, vs] of Object.entries(fx.vFirstHour)) {
    if (iso === 'note') continue;
    vs.forEach((v, i) => {
        const r = byT.get(Date.parse(iso) + i * 60e3);
        if (r && v != null) r.v = v;
    });
}
const isoKey = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

// ── 1. Bz-structure truth on the real minute data ────────────────────────────
const EXPECT = {   // shock → [min Bz nT, first-hour median v km/s] (real L1)
    '2026-09-09T04:30:00Z': [-6.8, 420],
    '2026-09-15T18:30:00Z': [-12.8, 704],
    '2026-09-16T00:15:00Z': [-5.9, 541],
    '2026-09-16T11:00:00Z': [-4.9, 537],
    '2026-09-17T01:30:00Z': [-4.9, 549],
};
const truthByShock = new Map();
for (const [iso, [bz, v]] of Object.entries(EXPECT)) {
    const shockMs = Date.parse(iso);
    const full = resolveBzTruth({ rows, shockMs });
    check(`truth ${iso}: resolves on the full 48 h window`,
        full.status === 'resolved' && full.minBzNt === bz && full.vAtShockKms === v
        && full.coverage >= 0.92,
        `min Bz ${full.minBzNt} nT, v ${full.vAtShockKms} km/s, coverage ${full.coverage?.toFixed(3)}`);
    // NEGATIVE CONTROL (bug 1): what one capped PostgREST page returned.
    const capped = resolveBzTruth({
        rows: rows.filter((r) => r.tMs >= shockMs - 60e3).slice(0, 1000), shockMs });
    check(`truth ${iso}: a 1000-row page (the old fetch) stays pending`,
        capped.status === 'pending' && capped.coverage < 0.36,
        `coverage ${capped.coverage?.toFixed(3)}`);
    truthByShock.set(iso, {
        minBzNt: full.minBzNt, vAtShockKms: full.vAtShockKms,
        upstreamVKms: fx.upstreamV6h[iso],
    });
}
const truth = new Map();
for (const o of fx.observations) {
    const shockMs = o.shock_arrival_utc ? Date.parse(o.shock_arrival_utc) : NaN;
    truth.set(o.event_id, {
        arrived: o.arrived === true, shockMs,
        ...(o.arrived ? truthByShock.get(isoKey(shockMs)) : {}),
    });
}
check('truth: 8 arrived + 7 false alarms on the ledger',
    [...truth.values()].filter((t) => t.arrived).length === 8
    && [...truth.values()].filter((t) => !t.arrived).length === 7);

// ── 2. Replay: every lock is reproducible from its frozen inputs ─────────────
{
    let worstMin = 0, worstWinMin = 0;
    for (const l of fx.locks) {
        const i = l.inputs, ep = Date.parse(i.epoch);
        const w = ropeArrivalWindow({
            launchOffsetS: (Date.parse(i.launch) - ep) / 1000, v0Kms: i.v0_kms,
            wEffKms: i.w_eff_kms, gammaEffPerKm: i.gamma_eff_per_km, sigV0Kms: i.sig_v0_kms,
        });
        worstMin = Math.max(worstMin,
            Math.abs(ep + w.arrivalS * 1e3 - Date.parse(l.predicted_arrival_utc)) / 60e3);
        worstWinMin = Math.max(worstWinMin,
            Math.abs(ep + w.earlyS * 1e3 - Date.parse(l.arrival_window_early)) / 60e3,
            Math.abs(ep + w.lateS * 1e3 - Date.parse(l.arrival_window_late)) / 60e3);
    }
    // The residual is w_eff being frozen ROUNDED to 1 km/s; minutes, not hours.
    check('replay: all 30 locked arrivals reproduce from frozen inputs',
        worstMin < 3, `worst ${worstMin.toFixed(2)} min`);
    check('replay: all 30 locked ±σ_v0 windows reproduce',
        worstWinMin < 10, `worst ${worstWinMin.toFixed(2)} min`);
}

// ── 3. Lock selection: leakage + postdictions (bug 2) ────────────────────────
const locksByEvent = new Map();
for (const l of fx.locks) {
    if (!locksByEvent.has(l.event_id)) locksByEvent.set(l.event_id, []);
    locksByEvent.get(l.event_id).push(l);
}
const leaked = [], honest = [], unscorable = [];
const rejected = { postdiction: 0, afterShock: 0 };
for (const [eid, ls] of locksByEvent) {
    const t = truth.get(eid);
    const latest = ls.reduce((a, b) => (Date.parse(b.issued_at) > Date.parse(a.issued_at) ? b : a));
    leaked.push(scoreFluxRopeEvent({ forecast: { ...latest, event_id: eid }, truth: t }));
    const s = selectScorableLock(ls, t);
    rejected.postdiction += s.rejected.postdiction;
    rejected.afterShock += s.rejected.afterShock;
    if (s.lock) honest.push(scoreFluxRopeEvent({ forecast: { ...s.lock, event_id: eid }, truth: t }));
    else unscorable.push(eid);
}
check('selection: 4 locks issued after the shock + 7 postdictions rejected',
    rejected.afterShock === 4 && rejected.postdiction === 7, JSON.stringify(rejected));
check('selection: the two CMEs that only had leaked locks are NOT scored',
    unscorable.length === 2 && unscorable.every((e) => e.includes('2026-09-13T')),
    unscorable.join(', '));
check('selection: every scored arrival lock was issued before its shock',
    honest.filter((s) => s.arrived).every((s) => s.leadH > 0),
    `leads ${honest.filter((s) => s.arrived).map((s) => s.leadH.toFixed(0)).join('/')} h`);

const H = aggregateFluxRopeScores(honest);
const L = aggregateFluxRopeScores(leaked);
// NEGATIVE CONTROL: the old "latest lock" rule scores leaked rows, and its
// mean lead time is ~3 h — a forecast issued at the shock is not a forecast.
check('negative control: latest-lock scoring includes leaked rows',
    L.meanLeadH < 5 && near(L.maeHours, 26.43, 0.01),
    `MAE ${L.maeHours.toFixed(2)} h at mean lead ${L.meanLeadH.toFixed(1)} h`);
check('honest skill: 6 arrivals, MAE 18.1 h, bias −17.9 h, 3/6 within ±12 h',
    H.n_forecasts === 13 && H.hits === 3
    && near(H.maeHours, 18.14, 0.01) && near(H.biasHours, -17.94, 0.01),
    `MAE ${H.maeHours.toFixed(2)} bias ${H.biasHours.toFixed(2)} hits ${H.hits}`);
check('honest skill: scored at a real lead time (~2 days)',
    near(H.meanLeadH, 51.1, 0.2), `${H.meanLeadH.toFixed(1)} h`);
check('honest skill: storm-probability Brier scores on real outcomes',
    near(H.brierHit, 0.3029, 0.001) && near(H.brier10, 0.3524, 0.001)
    && near(H.brier20, 0.0322, 0.001) && near(H.minBzMaeNt, 3.98, 0.01),
    `hit ${H.brierHit.toFixed(3)} <−10 ${H.brier10.toFixed(3)} <−20 ${H.brier20.toFixed(3)} minBz MAE ${H.minBzMaeNt.toFixed(2)} nT`);
// The §16 evidence the ledger exists to collect: followers riding a wake
// arrive EARLIER than observed, and more so with interaction ON.
check('§16 evidence: followers early, wake makes it worse (ON vs OFF)',
    near(H.compounding.followerBiasOnH, -16.26, 0.01)
    && near(H.compounding.followerBiasOffH, -13.16, 0.01)
    && H.compounding.arrivalGainH < 0,
    `follower bias ON ${H.compounding.followerBiasOnH.toFixed(1)} h / OFF ${H.compounding.followerBiasOffH.toFixed(1)} h`);

// ── 4. Drag inversion on real events (bug 3) ─────────────────────────────────
{
    const arrived = honest.filter((s) => s.arrived);
    const inv = arrived.map((s) => s.inversion);
    check('inversion: 3/6 retrieve via transit + measured upstream wind',
        H.inversions.length === 3 && H.inversions.every((r) => r.method === 'transit+upstream-w'));
    check('inversion: refusals are honest and say why',
        inv.filter((r) => !r.ok).every((r) => /reachable-band; transit-slower-than-max-drag/.test(r.reason)));
    check('inversion: real CMEs felt ~3.9× the drag the locks flew with',
        near(H.dragRatioMedian, 3.87, 0.01), `median Γ_ret/Γ_lock ${H.dragRatioMedian.toFixed(2)}`);
    // NEGATIVE CONTROL: without the upstream measurement, nothing retrieves.
    const blind = arrived.map((s) => {
        const eid = s.event_id;
        const t = { ...truth.get(eid), upstreamVKms: NaN };
        return scoreFluxRopeEvent({ forecast: { ...selectScorableLock(locksByEvent.get(eid), t).lock, event_id: eid }, truth: t });
    });
    check('negative control: two-observable inversion alone refuses every real event',
        blind.every((s) => s.inversion?.ok === false));
    check('population: still below the 5-retrieval floor (honest, not faked)',
        retrievedPopulation(H.inversions).ok === false);
}

// ── 5. Paired skill against the ledger's baselines ───────────────────────────
{
    const all = [...fx.locks.map((l) => ({ ...l, model_id: FLUX_ROPE_MODEL_ID })), ...fx.baselines];
    const P = pairedArrivalSkill(all, truth);
    const pm = P.paired.models;
    check('paired: the same 5 events scored for all four models',
        P.paired.events.length === 5 && Object.keys(pm).length === 4);
    check('paired MAE: ballistic 19.3 < flux-rope 21.7 < dbm 22.6 < enlil 30.0 h',
        near(pm['ballistic-v1'].maeH, 19.32, 0.01) && near(pm[FLUX_ROPE_MODEL_ID].maeH, 21.65, 0.01)
        && near(pm['dbm-v1'].maeH, 22.60, 0.01) && near(pm.enlil.maeH, 30.04, 0.01),
        Object.entries(pm).map(([m, s]) => `${m} ${s.maeH.toFixed(1)}`).join(', '));
    check('paired bias: every model arrives EARLY on this sample',
        Object.values(pm).every((s) => s.biasH < -15));
    check('per-model: flux-rope scores 6 arrivals (two lost to leaked-only locks)',
        P.models[FLUX_ROPE_MODEL_ID].n === 6 && P.models.enlil.n === 7);
}

// ── 6. Lock guard (the cron side of bug 2) ───────────────────────────────────
{
    const NOW = Date.parse('2026-09-16T06:30:36Z');   // the real 09-16 cron run
    const day = fx.locks.filter((l) => l.issued_at.startsWith('2026-09-16T06:30:36'));
    const resolved = new Set(fx.observations
        .filter((o) => o.arrived && Date.parse(o.shock_arrival_utc) < NOW).map((o) => o.event_id));
    const { rows: kept, dropped } = filterLockableRows(day, { nowMs: NOW, resolvedEventIds: resolved });
    check('lock guard: of the 5 rows the 09-16 run locked, only the 1 genuine forecast survives',
        day.length === 5 && kept.length === 1
        && kept[0].event_id === 'PP-RT-2026-09-14T11:08:00-CME-001'
        && dropped.resolved === 2 && dropped.postdiction === 2, JSON.stringify(dropped));
}

// ── 7. Where the early bias comes from (measured 2026-12-11) ────────────────
// The −17.9 h bias above looked like a physics problem (drag too weak). It
// is mostly a TRUTH-ASSOCIATION problem, and more drag makes it worse:
//   · resolveEventTruth (js/validation-scoring.js) resolves each CME on its
//     own — the nearest Pdyn step within MATCH_H of ANY model's lock — so
//     nothing stops one step being credited to several CMEs. Production
//     (cme_l1_observations, none human-confirmed) credits the 09-09 04:30
//     step to THREE CMEs launched Sep 2, 5 and 6, and 09-16 11:00 to two.
//   · On the three scored events whose step belongs to them alone the
//     flux rope is within ±12 h every time; on the shared step it is
//     −26…−34 h — beyond MATCH_H, i.e. the step was found near ANOTHER
//     model's prediction and charged to all of them.
//   · Scaling Γ by the inversion's own retrieved ratio, learned
//     LEAVE-ONE-OUT, takes MAE 18.1 → 21.9 h: half the scored CMEs are
//     SLOW (v0 < w_eff) and drag only speeds those up.
// n is tiny (3 + 3). This pins what was measured; it is NOT a reason to
// change Γ. The association rule was decided 2026-12-12: see §8.
{
    const claims = new Map();
    for (const o of fx.observations) if (o.arrived) {
        claims.set(o.shock_arrival_utc, (claims.get(o.shock_arrival_utc) ?? 0) + 1);
    }
    check('association: one Pdyn step is credited to 3 CMEs, another to 2',
        claims.get('2026-09-09T04:30:00+00:00') === 3 && claims.get('2026-09-16T11:00:00+00:00') === 2
        && [...claims.values()].reduce((a, b) => a + b, 0) === 8 && claims.size === 5,
        JSON.stringify(Object.fromEntries(claims)));
    const shockOf = new Map(fx.observations.map((o) => [o.event_id, o.shock_arrival_utc]));
    const scored = honest.filter((s) => s.arrived);
    const uniq = scored.filter((s) => claims.get(shockOf.get(s.event_id)) === 1);
    const shared = scored.filter((s) => claims.get(shockOf.get(s.event_id)) > 1);
    const mae = (a) => a.reduce((t, s) => t + Math.abs(s.arrivalErrH), 0) / a.length;
    const bias = (a) => a.reduce((t, s) => t + s.arrivalErrH, 0) / a.length;
    check('association: on its own steps the flux rope is within ±12 h (3/3)',
        uniq.length === 3 && uniq.every((s) => s.hit12) && near(mae(uniq), 6.67, 0.05),
        `MAE ${mae(uniq).toFixed(2)} h, bias ${bias(uniq).toFixed(2)} h`);
    check('association: the shared 09-09 step carries the early bias, beyond MATCH_H',
        shared.length === 3 && near(mae(shared), 29.61, 0.05)
        && shared.every((s) => Math.abs(s.arrivalErrH) > 18),
        `MAE ${mae(shared).toFixed(2)} h, errors ${shared.map((s) => s.arrivalErrH.toFixed(1)).join('/')}`);

    // More drag does not fix it: Γ × the OTHER events' median retrieved ratio.
    const ratioOf = new Map(scored.map((s) => [s.event_id,
        s.inversion?.ok ? s.inversion.gammaPerKm / s.inversion.lockedGammaPerKm : NaN]));
    const med = (a) => { a = a.filter(Number.isFinite).sort((x, y) => x - y);
        return a.length ? (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 : 1; };
    const looErr = scored.map((s) => {
        const f = med(scored.filter((o) => o !== s).map((o) => ratioOf.get(o.event_id)));
        const l = selectScorableLock(locksByEvent.get(s.event_id), truth.get(s.event_id)).lock;
        const i = l.inputs, ep = Date.parse(i.epoch);
        const w = ropeArrivalWindow({
            launchOffsetS: (Date.parse(i.launch) - ep) / 1000, v0Kms: i.v0_kms,
            wEffKms: i.w_eff_kms, gammaEffPerKm: i.gamma_eff_per_km * f, sigV0Kms: i.sig_v0_kms,
        });
        return (ep + w.arrivalS * 1e3 - truth.get(s.event_id).shockMs) / 3.6e6;
    });
    const looMae = looErr.reduce((t, e) => t + Math.abs(e), 0) / looErr.length;
    check('drag: the leave-one-out Γ correction makes arrivals WORSE (MAE 18.1 → 21.9 h)',
        near(looMae, 21.89, 0.05) && looMae > H.maeHours,
        `MAE ${looMae.toFixed(2)} h vs shipped ${H.maeHours.toFixed(2)} h`);
}

// ── 8. The rule: a shared shock is AMBIGUOUS and leaves the timing score ────
// (owner decision 2026-12-12; validation-scoring.js shockAssociation). The
// arrivals stay in the record; only the timing statistics skip them until a
// person confirms one. Sections 1–7 above are the all-claims record and
// stay pinned as it was measured.
{
    const A = shockAssociation(fx.observations);
    const r = A.report;
    check('association report: 8 arrivals on 5 shocks, 5 ambiguous, 3 unique, none confirmed',
        r.arrivals === 8 && r.distinctShocks === 5 && r.sharedShocks === 2
        && r.ambiguousArrivals === 5 && r.uniqueArrivals === 3 && r.surplusClaims === 3
        && r.confirmedArrivals === 0 && r.claimsPerShock['1'] === 3
        && r.claimsPerShock['2'] === 1 && r.claimsPerShock['3'] === 1,
        JSON.stringify({ ...r, shared: undefined }));
    const flagged = honest.map((s) => (A.ambiguous.has(s.event_id) ? { ...s, ambiguous: true } : s));
    const T = aggregateFluxRopeScores(flagged);
    check('rule: timing is scored on the 3 unique arrivals — MAE 6.67 h, 3/3 within ±12 h',
        T.timedN === 3 && T.ambiguousN === 3 && T.hits === 3 && near(T.maeHours, 6.67, 0.05),
        `n ${T.timedN} MAE ${T.maeHours?.toFixed(2)} h bias ${T.biasHours?.toFixed(2)} h`);
    check('rule: allArrivals keeps the all-claims timing exactly (18.1 h, the record above)',
        T.allArrivals.n === 6 && T.allArrivals.maeHours === H.maeHours
        && T.allArrivals.biasHours === H.biasHours && T.allArrivals.hits === H.hits);
    check('rule: Bz scores keep every arrival (the field at the step was measured either way)',
        T.brier20 === H.brier20 && T.minBzMaeNt === H.minBzMaeNt);
    // The §4 drag signal ("~3.9× more drag") was carried by the shared
    // 09-09 step: on the two retrievals from unique arrivals the real CMEs
    // felt the drag the locks flew with (×1.08). Two events — a pin, not
    // a calibration.
    check('finding: on unique arrivals the drag ratio is ~1 (3.87 → 1.08)',
        H.inversions.length === 3 && T.inversions.length === 2
        && near(T.dragRatioMedian, 1.08, 0.01),
        `${H.inversions.length} → ${T.inversions.length}, median Γ_ret/Γ_lock `
        + `${H.dragRatioMedian?.toFixed(2)} → ${T.dragRatioMedian?.toFixed(2)}`);
    // NEGATIVE CONTROL: a confirmed claimant leaves the shared step, and
    // only it — its partners stay ambiguous until they are checked too.
    const conf = fx.observations.map((o) => (o.event_id === 'PP-RT-2026-09-06T10:53:00-CME-001'
        ? { ...o, confirmed_by_human: true } : o));
    const C = shockAssociation(conf);
    check('confirmed_by_human exempts that row only; its partners stay ambiguous',
        !C.ambiguous.has('PP-RT-2026-09-06T10:53:00-CME-001')
        && C.ambiguous.has('PP-RT-2026-09-02T10:24:00-CME-001')
        && C.ambiguous.has('PP-RT-2026-09-05T11:09:00-CME-001') && C.ambiguous.size === 4);
    // Paired timing comparison on unique arrivals only.
    const all = [...fx.locks.map((l) => ({ ...l, model_id: FLUX_ROPE_MODEL_ID })), ...fx.baselines];
    const timedTruth = new Map([...truth].filter(([eid]) => !A.ambiguous.has(eid)));
    const P = pairedArrivalSkill(all, timedTruth);
    const pm = P.paired.models;
    check('rule: paired timing on the 2 events every model has on a unique shock',
        P.paired.events.length === 2 && P.paired.events.every((e) => !A.ambiguous.has(e))
        && near(pm['flux-rope-v1'].maeH, 9.7, 0.05) && near(pm['ballistic-v1'].maeH, 4.4, 0.05)
        && near(pm['dbm-v1'].maeH, 23.6, 0.05) && near(pm.enlil.maeH, 24.0, 0.05),
        `${P.paired.events.length} event(s): ` + Object.entries(P.paired.models)
            .map(([m, x]) => `${m} ${x.maeH?.toFixed(1)} h`).join(' · '));
}

console.log(failures ? `\n${failures} failure(s)` : '\nall real-ledger flux-rope checks passed');
process.exit(failures ? 1 : 0);
