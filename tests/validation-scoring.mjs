#!/usr/bin/env node
/**
 * validation-scoring.mjs — node tests for the shared scoring engine's
 * CME-arrival verification (js/validation-scoring.js). The back-mapping
 * and recurrence engines are covered by the CLI scripts' selftests
 * (scripts/backmap-validation.mjs --selftest, scripts/recurrence-
 * validation.mjs --selftest); this file covers the third loop.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { arrivalTruthPatch } from '../js/flux-rope-validation.js';
import {
    detectShockArrivals, scoreCmeArrivals, CME_SCORE,
    rtEventId, needsNewIssue, resolveEventTruth, uniformBatch,
    shockAssociation, SHARED_SHOCK_TOL_H, shockSignature, SHOCK_SIGNATURE,
} from '../js/validation-scoring.js';

let n = 0;
const ok = (msg) => { n++; console.log(`  ✓ ${msg}`); };
const H = 3.6e6;

// ── 1. Shock detection: clean step, collapse, quiet series ──────────────────
{
    const t0 = Date.UTC(2026, 6, 8);
    const series = [];
    for (let m = 0; m < 24 * 60; m += 15) {
        // Quiet 1.5 nPa, stepping to 6 nPa at t0+10 h (a real shock), with a
        // secondary spike 2 h later (same event — must collapse).
        const t = t0 + m * 60000;
        let pdyn = 1.5;
        if (m >= 10 * 60) pdyn = 6;
        if (m >= 12 * 60 && m < 12 * 60 + 15) pdyn = 14;
        series.push({ t, pdyn });
    }
    const shocks = detectShockArrivals(series);
    assert.equal(shocks.length, 1, `collapse: got ${shocks.length}`);
    assert.ok(Math.abs(shocks[0] - (t0 + 10 * H)) <= 15 * 60000, 'shock at the step');
    // Quiet series: nothing.
    assert.deepEqual(detectShockArrivals(series.map(p => ({ t: p.t, pdyn: 1.5 }))), []);
    // A 2× step that stays under the 2.5 nPa floor is NOT a shock (0.8 → 1.8).
    const weak = series.map((p, i) => ({ t: p.t, pdyn: i < 40 ? 0.8 : 1.8 }));
    assert.deepEqual(detectShockArrivals(weak), []);
    assert.deepEqual(detectShockArrivals(null), []);
    ok('detectShockArrivals: step found once, spikes collapse, floors respected');
}

// ── 2. Arrival scoring: hits, misses, basis split, cross-check ──────────────
{
    const t0 = Date.UTC(2026, 6, 8);
    const shock = t0 + 30 * H;
    const shocks = [shock];
    const preds = [
        // ENLIL-based, 4 h early → matched, hit; ballistic pair was 9 h early
        // → ENLIL closer (the cross-check).
        { id: 'a', basis: 'enlil', etaMs: shock - 4 * H, enlilEtaMs: shock - 4 * H, ballisticEtaMs: shock - 9 * H },
        // Ballistic-only, 14 h late → matched (≤18) but not a hit (>12).
        { id: 'b', basis: 'ballistic', etaMs: shock + 14 * H, ballisticEtaMs: shock + 14 * H },
        // Prediction with no shock anywhere near → unmatched.
        { id: 'c', basis: 'ballistic', etaMs: shock + 60 * H, ballisticEtaMs: shock + 60 * H },
    ];
    const s = scoreCmeArrivals(preds, shocks);
    assert.equal(s.n, 3);
    assert.equal(s.matched, 2);
    assert.equal(s.hits, 1);
    assert.ok(Math.abs(s.maeHours - 9) < 0.01, `MAE ${s.maeHours}`);   // (4 + 14) / 2
    assert.equal(s.byBasis.enlil.n, 1);
    assert.ok(Math.abs(s.byBasis.enlil.maeHours - 4) < 0.01);
    assert.equal(s.byBasis.ballistic.n, 1);
    assert.equal(s.crossCheck.n, 1);
    assert.equal(s.crossCheck.enlilCloser, 1);
    // Empty inputs are safe.
    assert.equal(scoreCmeArrivals([], shocks).n, 0);
    assert.equal(scoreCmeArrivals(preds, []).matched, 0);
    ok('scoreCmeArrivals: hit/late/unmatched, per-basis MAE, ENLIL-vs-ballistic cross-check');
}

// ── 3. Constants sanity (they define the published method) ──────────────────
{
    assert.equal(CME_SCORE.HIT_H, 12);
    assert.equal(CME_SCORE.MATCH_H, 18);
    assert.equal(CME_SCORE.SHOCK_RATIO, 2);
    ok('CME_SCORE constants pinned (±12 h hit, ±18 h match, 2× shock)');
}

// ── 4. Forecast locking + truth resolution (live-loop Phases 2–3) ───────────
{
    const H = 3.6e6;
    // Deterministic event id, sanitized.
    assert.equal(rtEventId('2026-07-20T12:36:00-CME-001'),
        'PP-RT-2026-07-20T12:36:00-CME-001');
    assert.equal(rtEventId('weird id/../;'), 'PP-RT-weirdid');

    // Issue discipline: first sight → issue; jitter under 1 h → hold;
    // real kinematics revision → NEW row.
    const t0 = Date.parse('2026-07-20T00:00Z');
    assert.equal(needsNewIssue(null, t0), true);
    assert.equal(needsNewIssue(t0, t0 + 0.5 * H), false);
    assert.equal(needsNewIssue(t0, t0 + 3 * H), true);
    assert.equal(needsNewIssue(t0, NaN), false);
    ok('rtEventId deterministic; needsNewIssue: first-sight, jitter-hold, revision');

    // Truth resolution: arrived / pending / no_arrival, with the
    // data-coverage guard (a gap must NEVER become a false alarm).
    const pred = Date.parse('2026-07-22T06:00Z');
    const base = { predictedMsList: [pred], seriesStartMs: pred - 10 * 24 * H,
                   seriesEndMs: pred + 3 * 24 * H };
    // Shock 5 h after prediction → arrived, matched to that shock.
    let r = resolveEventTruth({ ...base, shocks: [pred + 5 * H], nowMs: pred + 24 * H });
    assert.equal(r.status, 'arrived');
    assert.equal(r.shockMs, pred + 5 * H);
    // Too early to judge (before predicted + RESOLVE_LAG_H) → pending.
    r = resolveEventTruth({ ...base, shocks: [], nowMs: pred + 6 * H });
    assert.equal(r.status, 'pending');
    // Window passed, series covered, no shock → false alarm.
    r = resolveEventTruth({ ...base, shocks: [], nowMs: pred + 48 * H });
    assert.equal(r.status, 'no_arrival');
    // Same, but the series ENDED before the alarm window closed → pending.
    r = resolveEventTruth({ ...base, seriesEndMs: pred + 20 * H,
                            shocks: [], nowMs: pred + 48 * H });
    assert.equal(r.status, 'pending');
    // Shock outside the ±MATCH_H window does not count as this event.
    r = resolveEventTruth({ ...base, shocks: [pred + 30 * H], nowMs: pred + 48 * H });
    assert.equal(r.status, 'no_arrival');
    // No locked predictions → nothing to resolve.
    assert.equal(resolveEventTruth({ predictedMsList: [], shocks: [],
        nowMs: 0, seriesStartMs: 0, seriesEndMs: 0 }).status, 'pending');
    ok('resolveEventTruth: arrived/pending/false-alarm + coverage guard');

    // uniformBatch: PostgREST rejects a bulk insert with mixed key sets
    // (PGRST102) — the exact enlil/ballistic/dbm shape mix that zeroed
    // the CME ledger for four weeks. Every row must come out with the
    // SAME keys, real values preserved (0/false included), gaps null.
    const mixed = uniformBatch([
        { event_id: 'E1', model_id: 'enlil', predicted_kp_max: 0 },
        { event_id: 'E1', model_id: 'ballistic-v1',
          arrival_window_early: 'a', arrival_window_late: 'b' },
        { event_id: 'E1', model_id: 'dbm-v1',
          predicted_speed_at_l1: 386, predicted_dst_min_nt: -16 },
    ]);
    const keySig = (r) => Object.keys(r).sort().join(',');
    assert.equal(new Set(mixed.map(keySig)).size, 1, 'one key set across the batch');
    assert.equal(mixed[0].predicted_kp_max, 0, 'falsy real value survives');
    assert.equal(mixed[0].arrival_window_early, null, 'absent key filled as null');
    assert.equal(mixed[2].predicted_dst_min_nt, -16);
    assert.deepEqual(uniformBatch([]), []);
    ok('uniformBatch: mixed model rows become one PostgREST-legal key set');
}

// ── 7. Shared shocks: one step credited to several CMEs is ambiguous ─────────
{
    const t = (h) => new Date(Date.UTC(2026, 8, 9) + h * H).toISOString();
    const rows = [
        { event_id: 'A', arrived: true, shock_arrival_utc: t(0) },
        { event_id: 'B', arrived: true, shock_arrival_utc: t(0) },
        { event_id: 'C', arrived: true, shock_arrival_utc: t(0.9) },     // same step, another run
        { event_id: 'D', arrived: true, shock_arrival_utc: t(4) },       // a different step (≥ 3 h)
        { event_id: 'E', arrived: false, shock_arrival_utc: null },      // false alarm: ignored
        { event_id: 'F', arrived: true, shock_arrival_utc: null },       // no time: ignored
        { event_id: 'G', arrived: false, shock_arrival_utc: t(4) },      // not an arrival: ignored
    ];
    assert.equal(SHARED_SHOCK_TOL_H, 1);
    const r = shockAssociation(rows);
    assert.deepEqual([...r.ambiguous].sort(), ['A', 'B', 'C']);
    assert.equal(r.report.arrivals, 4);
    assert.equal(r.report.distinctShocks, 2);
    assert.equal(r.report.sharedShocks, 1);
    assert.equal(r.report.surplusClaims, 2);
    assert.deepEqual(r.report.claimsPerShock, { 1: 1, 3: 1 });
    assert.deepEqual(r.report.shared[0].events, ['A', 'B', 'C']);
    // Edge: 1 h apart is the same step; 1 h + 1 min is not.
    const edge = (dh) => shockAssociation([
        { event_id: 'X', arrived: true, shock_arrival_utc: t(0) },
        { event_id: 'Y', arrived: true, shock_arrival_utc: t(dh) },
    ]).ambiguous.size;
    assert.equal(edge(1), 2);
    assert.equal(edge(1 + 1 / 60), 0);
    // A confirmed row is never ambiguous; its partners still are.
    const c = shockAssociation(rows.map((o) => (o.event_id === 'B' ? { ...o, confirmed_by_human: true } : o)));
    assert.deepEqual([...c.ambiguous].sort(), ['A', 'C']);
    assert.equal(c.report.confirmedArrivals, 1);
    assert.deepEqual(c.report.shared[0].confirmed, ['B']);
    // Nothing shared ⇒ nothing ambiguous; empty input is a report of zeros.
    assert.equal(shockAssociation([rows[0], rows[3]]).ambiguous.size, 0);
    assert.equal(shockAssociation(null).report.arrivals, 0);
    ok('shockAssociation: shared steps flagged, 1 h tolerance edge, confirmed rows exempt');
}

// ── 8. Shock signature: is a Pdyn step a fast-forward shock in the plasma? ──
{
    const T = Date.parse('2026-10-01T12:00:00Z');
    const series = (fn) => Array.from({ length: 180 }, (_, i) => {
        const tMs = T + (i - 90) * 60e3, after = tMs >= T;
        return { tMs, ...fn(after) };
    });
    const sig = (fn) => shockSignature({ rows: series(fn), shockMs: T });
    assert.equal(sig((a) => ({ v: a ? 520 : 400, n: a ? 12 : 5, b: a ? 12 : 5 })).kind, 'shock');
    assert.equal(sig((a) => ({ v: a ? 520 : 400, n: a ? 12 : 5 })).kind, 'shock', 'no field data is not held against it');
    assert.equal(sig((a) => ({ v: a ? 520 : 400, n: a ? 12 : 5, b: a ? 4 : 5 })).kind, 'weak', 'field falls');
    assert.equal(sig((a) => ({ v: a ? 520 : 400, n: a ? 5.5 : 5, b: 5 })).kind, 'weak', 'little compression');
    assert.equal(sig((a) => ({ v: a ? 405 : 400, n: a ? 12 : 5, b: a ? 12 : 5 })).kind, 'none', 'a density step with no speed jump');
    assert.equal(sig((a) => ({ v: a ? 520 : 400, n: a ? 2 : 5, b: 5 })).kind, 'none', 'density FALLS: a rarefaction, not a shock');
    const s = sig((a) => ({ v: a ? 520 : 400, n: a ? 12 : 5, b: a ? 12 : 5 }));
    assert.deepEqual([s.vUpKms, s.vDownKms, s.dvKms, s.densityRatio, s.fieldRatio], [400, 520, 120, 2.4, 2.4]);
    // The minutes around the step are skipped: junk within ±10 min does not move it.
    const junk = series((a) => ({ v: a ? 520 : 400, n: a ? 12 : 5 }))
        .map((r) => Math.abs(r.tMs - T) < 10 * 60e3 ? { ...r, v: 5000, n: 0.01 } : r);
    assert.equal(shockSignature({ rows: junk, shockMs: T }).dvKms, 120);
    // Too few samples on a side is 'unknown', never a verdict.
    const sparse = shockSignature({ rows: series((a) => ({ v: 400, n: 5 })).filter((r) => r.tMs > T), shockMs: T });
    assert.equal(sparse.kind, 'unknown');
    assert.equal(SHOCK_SIGNATURE.verified, false, 'thresholds are from memory until checked');
    ok('shockSignature: shock / weak / none / unknown on planted steps');

    // REAL: the production ledger's own September steps, read from the
    // committed archive of sw_geomag_dataset (never hand-edited).
    const a = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../data/bz/l1-dst-archive.json.gz', import.meta.url))));
    const t0 = Date.parse(a.t0), f = (x) => x === null ? NaN : x;
    const rows = a.speed_kms.map((v, i) => ({ tMs: t0 + i * a.step_s * 1e3, v: f(v), n: f(a.density_cc[i]) }));
    const at = (iso) => shockSignature({ rows, shockMs: Date.parse(iso) });
    // Shared by three CMEs: a small speed step with some compression.
    assert.deepEqual([at('2026-09-09T04:30Z').dvKms, at('2026-09-09T04:30Z').densityRatio], [25, 1.4]);
    // Shared by two CMEs: no speed jump and the density FALLS — not a shock.
    const s0916 = at('2026-09-16T11:00Z');
    assert.equal(s0916.kind, 'none');
    assert.ok(s0916.dvKms < 0 && s0916.densityRatio < 0.5, JSON.stringify(s0916));
    // The one sharp jump on record.
    const s0915 = at('2026-09-15T18:30Z');
    assert.equal(s0915.kind, 'shock');
    assert.ok(s0915.dvKms > 250, JSON.stringify(s0915));
    ok('shockSignature on the real September steps (09-16 11:00 is no shock)');

    // arrivalTruthPatch: dataset-shaped rows, flags honoured, a short window pending.
    const ds = (hours, flag = () => 'ok') => Array.from({ length: hours * 60 + 90 }, (_, i) => {
        const tMs = T + (i - 90) * 60e3, after = tMs >= T;
        return { t: new Date(tMs).toISOString(), sw_v_km_s: after ? 520 : 400, sw_n_cc: after ? 12 : 5,
                 sw_bt_nt: after ? 12 : 5, sw_bz_nt: after ? -9 : 1, sw_flag: flag(i) };
    });
    const full = arrivalTruthPatch(ds(48), T);
    assert.equal(full.resolved, true);
    assert.deepEqual(full.patch, { observed_bz_min_nt: -9, observed_speed_kms: 520 });
    assert.equal(full.signature.kind, 'shock');
    const short = arrivalTruthPatch(ds(12), T);
    assert.equal(short.resolved, false, 'a 12 h window stays pending');
    assert.equal(short.patch, null);
    // Plasma flagged bad is not read as plasma (mag_only keeps the field).
    const magOnly = arrivalTruthPatch(ds(48, () => 'mag_only'), T);
    assert.equal(magOnly.signature.kind, 'unknown');
    assert.equal(magOnly.patch.observed_speed_kms, null);
    assert.equal(magOnly.patch.observed_bz_min_nt, -9);
    ok('arrivalTruthPatch: patch, pending window, flags');
}

console.log(`\nvalidation-scoring: all ${n} test groups passed`);
