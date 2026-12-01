/**
 * storm-drag-outlook.js — browser glue for the storm-driven 72 h drag and
 * along-track outlook on operations.html.
 * ═══════════════════════════════════════════════════════════════════════════
 * All physics lives in js/decay/fleet-drag-outlook.js (PURE, node-gated by
 * tests/fleet-drag-outlook.mjs). This module only:
 *   • fetches the three NOAA feeds the kernel reads — through our edge
 *     routes first, then SWPC directly for the two Kp products (they are
 *     CORS-open; NOAA's WAF often refuses the Vercel edge);
 *   • builds the schedules once per feed refresh / scenario change;
 *   • injects the committed NRLMSISE-00 WASM (the same build msis-drag.js
 *     loads through js/nrlmsise00-bridge.js);
 *   • runs each ready fleet asset, one per task so the page stays
 *     responsive, and publishes the results to subscribers.
 *
 * The window is anchored at REAL now — "the next 72 h" — not at the
 * scrubber's sim time. A dead feed degrades the window (the kernel holds
 * and counts what is missing); with no Ap or no F10.7 at all the outlook
 * says it is unavailable and the risk panel keeps its constant-rate
 * projection, labelled as such.
 */

import {
    buildOutlookSchedules, buildFitSchedule, assetDragOutlook, memoProfileProvider,
    normalizeApHistory, normalizeKpForecast, normalizeF107History,
    describeCoverage, heldApHours, OUTLOOK_WINDOW_H, DRIVER_SPREAD,
} from '../decay/fleet-drag-outlook.js';
import { makeMsisProfileProvider } from '../decay/msis-profile.js';
import { fitBallisticFromNdot, NDOT_FIT } from '../decay/ballistic-fit.js';
import { ballisticFromTle } from './msis-drag.js';
import { ballisticCoefficient } from './vehicle-scenarios.js';
import { scenarioApSeries, onScenario, getScenario, getLiveAnchor } from './sw-model.js';

const SWPC_KP_FORECAST = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
const SWPC_KP_OBSERVED = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';

const REFRESH_MS = 30 * 60e3;          // SWPC issues the 3-day product 3×/day
const FETCH_TIMEOUT_MS = 12e3;

async function getJson(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    try {
        const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
    } finally {
        clearTimeout(timer);
    }
}

/** Route first, then each fallback; the first non-empty normalised answer wins. */
async function firstOf(attempts) {
    const failures = [];
    for (const { label, url, read } of attempts) {
        try {
            const v = read(await getJson(url));
            if (v) return { value: v, via: label, failures };
            failures.push(`${label}: empty`);
        } catch (err) {
            failures.push(`${label}: ${err?.message ?? 'failed'}`);
        }
    }
    return { value: null, via: null, failures };
}

const nonEmpty = (o, ...keys) => (keys.some(k => o?.[k]?.length) ? o : null);

export async function fetchOutlookFeeds() {
    const [ap, kp, f107] = await Promise.all([
        firstOf([
            { label: 'route', url: '/api/noaa/ap-history', read: b => nonEmpty(normalizeApHistory(b), 'observed', 'predicted') },
            { label: 'swpc-direct', url: SWPC_KP_OBSERVED, read: b => {
                const k = normalizeKpForecast(b, { defaultKind: 'observed' });
                return k.observed.length ? { observed: k.observed, predicted: [] } : null;
            } },
        ]),
        firstOf([
            { label: 'route', url: '/api/noaa/forecast-3day', read: b => nonEmpty(normalizeKpForecast(b), 'forecast') },
            { label: 'swpc-direct', url: SWPC_KP_FORECAST, read: b => nonEmpty(normalizeKpForecast(b), 'forecast') },
        ]),
        firstOf([
            { label: 'route', url: '/api/noaa/f107-history', read: b => nonEmpty(normalizeF107History(b), 'observed', 'predicted') },
        ]),
    ]);
    return { ap, kp, f107, fetchedAt: Date.now() };
}

/**
 * Mount the outlook engine.
 * @returns {{ getState, getResult(noradId), subscribe(fn), refresh(), dispose() }}
 */
export function startStormDragOutlook({ fleet, vehicleStore = null } = {}) {
    if (!fleet) return null;
    const subs = new Set();
    const state = {
        status: 'loading',          // loading | ready | unavailable
        reason: null,
        coverageText: null,
        heldApHours: 0,
        feeds: null,                // { ap, kp, f107 } via labels + failures
        kpIssuedMs: null,
        scenarioLabel: null,
        computedAt: null,
        windowStartMs: null,
        windowH: OUTLOOK_WINDOW_H,
        driverSpreadKp: DRIVER_SPREAD.kp,
    };
    const results = new Map();
    let feeds = null;
    let msis = null;                // memoised provider, rebuilt per schedule build
    let gen = 0;
    let disposed = false;

    const emit = () => { for (const fn of subs) { try { fn(state); } catch (_) {} } };

    async function ensureMsis() {
        if (msis) return msis;
        const bridge = await import('../nrlmsise00-bridge.js');
        if (!(await bridge.ensureMsisReady())) return null;
        const wasm = await import('../sgp4-wasm/sgp4_wasm.js');
        msis = makeMsisProfileProvider({
            densityProfile: wasm.nrlmsise00_density_profile,
            profileStride: wasm.nrlmsise00_profile_stride,
        });
        return msis;
    }

    // Drag coefficient, in order: the operator's own vehicle settings; else
    // B calibrated so NRLMSISE-00 reproduces the decay this element set
    // reports (ṅ) under the drivers of its fit window (js/decay/ballistic-fit.js
    // — B* alone under-predicted 6 of 6 real objects ×1.7–3.3, measured);
    // else the B*-derived B. `fit` says which and, when refused, why.
    function inputsFor(asset, { profileFor, nowMs, f107 }) {
        const tle = asset.tle;
        if (!Number.isFinite(tle?.perigee_km)) return null;
        const b = ballisticFromTle(tle);
        const vehicleConfig = vehicleStore?.get?.(asset.noradId) ?? null;
        const base = {
            perigeeKm: tle.perigee_km,
            apogeeKm: Number.isFinite(tle.apogee_km) ? tle.apogee_km : tle.perigee_km,
        };
        if (vehicleConfig) {
            return { ...base, bc: ballisticCoefficient(vehicleConfig, vehicleConfig.attitude),
                bcSigmaFrac: b.sigmaFrac, bcSource: 'vehicle-config', fit: null };
        }
        const epochMs = Number.isFinite(tle.epoch_ms) ? tle.epoch_ms : Date.parse(tle.epoch);
        let fit = null;
        if (Number.isFinite(epochMs)) {
            const win = buildFitSchedule({
                startMs: epochMs - NDOT_FIT.windowDays * 86400e3, endMs: epochMs,
                ap: feeds.ap.value, kp: feeds.kp.value, f107,
            });
            fit = fitBallisticFromNdot({
                tle, bRef: b.bc, bRefSigmaFrac: b.sigmaFrac, bRefSource: b.source,
                schedule: win?.schedule ?? null, observedFrac: win?.observedFrac ?? 0,
                profileFor, nowMs, epochMs,
            });
        }
        return {
            ...base,
            bc: fit?.bc ?? b.bc,
            bcSigmaFrac: fit?.sigmaFrac ?? b.sigmaFrac,
            bcSource: fit?.source ?? b.source,
            fit,
        };
    }

    async function compute() {
        const my = ++gen;
        if (!feeds) return;
        const nowMs = Date.now();
        const f107 = feeds.f107.value ?? liveF107Fallback(nowMs);
        const storm = scenarioApSeries({ startMs: nowMs, slots: OUTLOOK_WINDOW_H / 3 + 2 });
        const schedules = buildOutlookSchedules({
            nowMs, ap: feeds.ap.value, kp: feeds.kp.value, f107, storm,
        });
        state.feeds = {
            ap: { via: feeds.ap.via, failures: feeds.ap.failures },
            kp: { via: feeds.kp.via, failures: feeds.kp.failures },
            f107: { via: feeds.f107.via ?? (f107 ? 'live-anchor' : null), failures: feeds.f107.failures },
        };
        state.kpIssuedMs = feeds.kp.value?.issuedMs ?? null;
        state.scenarioLabel = storm ? getScenario()?.label ?? storm.name : null;
        if (!schedules) {
            results.clear();
            state.status = 'unavailable';
            state.reason = !feeds.ap.value && !feeds.kp.value
                ? 'no geomagnetic index feed answered'
                : 'no F10.7 feed answered';
            emit();
            return;
        }
        const provider = await ensureMsis().catch(() => null);
        if (my !== gen || disposed) return;
        if (!provider) {
            state.status = 'unavailable';
            state.reason = 'NRLMSISE-00 WASM did not load';
            emit();
            return;
        }
        const profileFor = memoProfileProvider(provider);
        const assets = fleet.list().filter(a => a.status === 'ready' && a.tle);
        const next = new Map();
        for (const asset of assets) {
            let inp = null;
            try { inp = inputsFor(asset, { profileFor, nowMs, f107 }); }
            catch (err) { console.warn('[storm-drag-outlook] B fit failed', asset.noradId, err); }
            if (inp) {
                try {
                    const out = assetDragOutlook({ ...inp, schedules, profileFor });
                    if (out) next.set(asset.noradId, { ...out, bcSource: inp.bcSource, bc: inp.bc, fit: inp.fit });
                } catch (err) {
                    console.warn('[storm-drag-outlook] asset failed', asset.noradId, err);
                }
            }
            // One asset per task: MSIS profiles cost ~4 ms each on first use.
            await new Promise(r => setTimeout(r, 0));
            if (my !== gen || disposed) return;
        }
        results.clear();
        for (const [k, v] of next) results.set(k, v);
        state.status = 'ready';
        state.reason = null;
        state.coverageText = describeCoverage(schedules.coverage);
        state.heldApHours = heldApHours(schedules.coverage);
        state.computedAt = Date.now();
        state.windowStartMs = nowMs;
        state.profiles = profileFor.calls();
        const fits = [...next.values()].map(r => r.fit).filter(Boolean);
        const fitted = fits.filter(f => f.source === 'ndot-fit');
        const ratios = fitted.map(f => f.ratio).sort((a, b) => a - b);
        state.fitSummary = {
            fitted: fitted.length,
            total: next.size,
            medianRatio: ratios.length ? ratios[Math.floor(ratios.length / 2)] : null,
        };
        emit();
    }

    // With no F10.7 history at all, the live daily value (sw-model's anchor)
    // is one real observation; the kernel holds and counts the rest.
    function liveF107Fallback(nowMs) {
        const v = getLiveAnchor()?.f107;
        if (!Number.isFinite(v)) return null;
        return { observed: [{ tMs: Math.floor(nowMs / 86400e3) * 86400e3, value: v }], predicted: [] };
    }

    let debounce = null;
    const schedule = () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => { compute().catch(err => console.warn('[storm-drag-outlook]', err)); }, 250);
    };

    async function refresh() {
        try {
            feeds = await fetchOutlookFeeds();
        } catch (err) {
            feeds = null;
            state.status = 'unavailable';
            state.reason = err?.message ?? 'feeds failed';
            emit();
            return;
        }
        if (!disposed) schedule();
    }

    const offFleet = fleet.onChange?.(schedule);
    const offVehicle = vehicleStore?.onChange?.(schedule);
    const offScen = onScenario(schedule);
    const timer = setInterval(refresh, REFRESH_MS);
    refresh();

    return {
        getState: () => state,
        getResult: (noradId) => results.get(noradId) ?? null,
        subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
        refresh,
        dispose() {
            disposed = true;
            clearInterval(timer);
            clearTimeout(debounce);
            offFleet?.(); offVehicle?.(); offScen?.();
            subs.clear();
        },
    };
}
