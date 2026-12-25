/**
 * Vercel Edge Function: /api/flux-rope/odds-skill
 *
 * The scored record of the Solar Flux Rope Simulator's headline odds
 * (FLUX_ROPE_AAA_PLAN.md A1). Reads the rows api/cron/flux-rope-odds.js
 * locks once a day into cme_outlook_issues (three models), scores them with
 * the PURE js/flux-rope-page-odds.js, and adds the width-shape shadow's
 * comparison from the newest flux-rope validation run. Nothing is stored
 * here: the score is recomputed from the locked rows on every read.
 *
 * The table is service-role-only (CLAUDE.md §4.2); this route is the public
 * window, and exposes only probabilities and yes/no outcomes per day.
 *
 * Never a 5xx for "nothing locked yet": 200 + freshness 'expired' + reasons.
 * Top-level `freshness` is the age of the NEWEST LOCK (the cron's own
 * heartbeat) — fresh ≤ 26 h, stale ≤ 50 h.
 */

import { serverKey, bearerFor } from '../_lib/supabase-keys.js';
import { jsonOk, jsonError, fetchWithTimeout } from '../_lib/responses.js';
import {
    PAGE_ODDS_MODELS, PAGE_ODDS, WIDTH_MODEL_ID, RESOLVE_AFTER_MS, scorePageOdds, oddsFreshness,
} from '../../js/flux-rope-page-odds.js';

export const config = { runtime: 'edge' };

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SUPABASE_KEY = serverKey();
const LOOKBACK_DAYS = 180;

export default async function handler() {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
        return jsonError('not_configured', 'supabase env missing', { status: 503 });
    }
    const headers = { apikey: SUPABASE_KEY, ...bearerFor(SUPABASE_KEY), Accept: 'application/json' };
    const get = async (path) => {
        const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${path}`, { timeoutMs: 8000, headers });
        if (!res.ok) throw new Error(`${path.split('?')[0]} HTTP ${res.status}`);
        return res.json();
    };
    const nowMs = Date.now();
    const since = new Date(nowMs - LOOKBACK_DAYS * 86400e3).toISOString().slice(0, 10);
    const ids = Object.values(PAGE_ODDS_MODELS).join(',');
    let rows, run;
    try {
        // 3 models × 180 days = 540 rows at most — under PostgREST's
        // 1000-row cap; widen LOOKBACK_DAYS past 333 and this must page.
        [rows, run] = await Promise.all([
            get(`cme_outlook_issues?model_id=in.(${ids})&issue_day=gte.${since}` +
                '&select=model_id,issue_day,issued_at,p_arrival,p_geo,obs_arrival,obs_geo,resolved_at,' +
                'basis:inputs->catalogued->>basis&order=issued_at.desc&limit=1000'),
            get('validation_runs?kind=eq.flux-rope&select=window_end,shadowWidth:metrics->shadowWidth' +
                '&order=window_end.desc&limit=1').catch(() => null),
        ]);
    } catch (e) {
        return jsonError('upstream_unavailable', e.message, { source: 'supabase' });
    }
    const score = scorePageOdds(rows);
    const newest = rows.length ? Date.parse(rows[0].issued_at) : NaN;
    const fresh = oddsFreshness(newest, nowMs);
    const reasons = [];
    if (!rows.length) reasons.push('no_issue_locked');
    const latest = {};
    for (const [kind, id] of Object.entries(PAGE_ODDS_MODELS)) {
        const r = rows.find((x) => x.model_id === id);
        latest[kind] = r ? { issue_day: r.issue_day, issued_at: r.issued_at, p_hit: r.p_arrival, p10: r.p_geo,
            ...(kind === 'catalogued' ? { basis: r.basis ?? null } : {}) } : null;
    }
    const sw = Array.isArray(run) ? run[0] ?? null : null;
    return jsonOk({
        source: 'cme_outlook_issues (issue-locked daily odds) + validation_runs',
        freshness: fresh.state,
        ...(reasons.length ? { reasons } : {}),
        data: {
            updated: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
            age_h: fresh.ageH === null ? null : Math.round(fresh.ageH * 10) / 10,
            schedule: 'daily 06:50 UT',
            lookback_days: LOOKBACK_DAYS,
            horizon_h: PAGE_ODDS.horizonH,
            resolve_after_days: Math.round(RESOLVE_AFTER_MS / 86400e3 * 10) / 10,
            min_scored: PAGE_ODDS.minScored,
            latest,
            score,
            // Spec §23 rope width vs the circle, on the same arrived events
            // under the same lock-selection rule. null = none scored yet.
            width_shadow: { model: WIDTH_MODEL_ID, as_of: sw?.window_end ?? null, comparison: sw?.shadowWidth ?? null },
        },
    }, { maxAge: 600 });
}
