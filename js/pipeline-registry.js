/**
 * pipeline-registry.js — single source of truth for the API surface
 * ═══════════════════════════════════════════════════════════════════════════
 * Every consumer of "the list of pipelines we serve" should import from
 * here:
 *
 *   - status.html          probes each entry to surface freshness
 *   - api/cron/prewarm-*   pre-warms entries by `prewarm` tier so cold
 *                          visitor requests always hit a warm Edge cache
 *   - admin.html           pipeline-health dashboard
 *
 * Adding a new endpoint? Append it here once. Status page picks it up
 * automatically; the right pre-warm cron picks it up on next cron tick.
 *
 * Field reference
 *   id          stable kebab-case key (used by status panel)
 *   label       human display name
 *   endpoint    same-origin path Vercel serves
 *   category    'space-weather' | 'events' | 'atmosphere' | 'weather' |
 *               'orbital' | 'environment' | 'planetary' | 'admin'
 *               Must also appear in CATEGORIES below, or the status page
 *               silently renders no table for it.
 *   upstream    short label for the data origin
 *   cadence_s   upstream publish cadence (seconds). Drives the warn/crit
 *               freshness thresholds; also the cache TTL ceiling.
 *   prewarm     'hot' (5 min) | 'medium' (30 min) | 'cold' (6 h) | null
 *               null = not pre-warmed (admin-only, write-only, or
 *               event-driven only). Cron jobs filter on this.
 *   warnAgeS    age above which the status pill goes amber
 *   critAgeS    age above which the status pill goes red
 *   probePath   optional override URL for the status-page probe. Use when
 *               the endpoint REQUIRES query params (e.g. per-location
 *               forecast) — the probe would otherwise 400 by design.
 *               Pre-warm crons keep using `endpoint`.
 *   probeTimeoutMs  optional per-endpoint probe timeout (default 8000).
 *               NASA DONKI regularly takes 8-15s on a cold cache — an 8s
 *               probe abort reads as "network error" when the endpoint is
 *               merely slow.
 *   freshnessExempt  true = a 200 with no freshness metadata is healthy.
 *               For computed-at-request endpoints (seed-grid lookups,
 *               per-location passthroughs) "age" has no meaning.
 *   notes       optional one-liner — why this exists, gotchas
 */

export const PIPELINES = [
    // ── Space weather · NOAA SWPC live feeds ───────────────────────────────
    { id: 'noaa-kp-1m',         label: 'NOAA Kp 1-min',
      endpoint: '/api/noaa/kp-1m',
      category: 'space-weather', upstream: 'NOAA SWPC',
      cadence_s: 60,    prewarm: 'hot',
      warnAgeS:  30 * 60, critAgeS: 120 * 60,
      notes: 'Drives Surface Outlook + auroral oval projection.' },

    { id: 'noaa-xray',          label: 'NOAA GOES X-ray',
      endpoint: '/api/noaa/xray',
      category: 'space-weather', upstream: 'NOAA GOES XRS',
      cadence_s: 60,    prewarm: 'hot',
      warnAgeS:  30 * 60, critAgeS: 120 * 60 },

    { id: 'noaa-protons',       label: 'NOAA proton flux',
      endpoint: '/api/noaa/protons',
      category: 'space-weather', upstream: 'NOAA GOES SEISS',
      cadence_s: 60,    prewarm: 'hot',
      warnAgeS:  30 * 60, critAgeS: 120 * 60 },

    { id: 'noaa-electrons',     label: 'NOAA electron flux',
      endpoint: '/api/noaa/electrons',
      category: 'space-weather', upstream: 'NOAA GOES MAGED',
      cadence_s: 300,   prewarm: 'hot',
      warnAgeS:  60 * 60, critAgeS: 240 * 60 },

    // Kyoto quicklook Dst is an HOURLY product — a 60-75 min age is its
    // normal steady state, so the warn line sits at 2.5 h (missed update),
    // not 1 h (previous setting amber-flagged every probe).
    { id: 'noaa-dst',           label: 'NOAA Dst index',
      endpoint: '/api/noaa/dst',
      category: 'space-weather', upstream: 'NOAA SWPC',
      cadence_s: 3_600, prewarm: 'hot',
      warnAgeS:  150 * 60, critAgeS: 360 * 60 },

    { id: 'noaa-radio-flux',    label: 'NOAA F10.7 cm flux',
      endpoint: '/api/noaa/radio-flux',
      category: 'space-weather', upstream: 'NOAA SWPC',
      cadence_s: 86_400, prewarm: 'cold',
      warnAgeS:  36 * 3600, critAgeS: 72 * 3600 },

    { id: 'noaa-aurora',        label: 'NOAA OVATION aurora',
      endpoint: '/api/noaa/aurora',
      category: 'space-weather', upstream: 'NOAA OVATION',
      cadence_s: 1_800, prewarm: 'medium',
      warnAgeS:  60 * 60, critAgeS: 240 * 60 },

    // The 1° OVATION grid (bright cells) — AurOracle's 3D analyzer and, since
    // 2026-09-23, the homepage hero's curtains + night-side footprint
    // (js/hero-aurora.js). It was live for AurOracle but never registered,
    // i.e. never monitored or pre-warmed.
    { id: 'noaa-aurora-grid',   label: 'NOAA OVATION aurora grid',
      endpoint: '/api/noaa/aurora-grid',
      category: 'space-weather', upstream: 'NOAA OVATION',
      cadence_s: 300,   prewarm: 'medium',
      warnAgeS:  60 * 60, critAgeS: 240 * 60 },

    { id: 'noaa-alerts',        label: 'NOAA alerts',
      endpoint: '/api/noaa/alerts',
      category: 'space-weather', upstream: 'NOAA SWPC',
      cadence_s: 300,   prewarm: 'medium',
      warnAgeS:  60 * 60, critAgeS: 360 * 60 },

    { id: 'noaa-regions',       label: 'NOAA active regions',
      endpoint: '/api/noaa/regions',
      category: 'space-weather', upstream: 'NOAA SWPC',
      cadence_s: 86_400, prewarm: 'cold',
      warnAgeS:  36 * 3600, critAgeS: 72 * 3600 },

    { id: 'noaa-flares',        label: 'NOAA flare list',
      endpoint: '/api/noaa/flares',
      category: 'space-weather', upstream: 'NOAA GOES XRS',
      cadence_s: 300,   prewarm: 'medium',
      warnAgeS:  60 * 60, critAgeS: 240 * 60 },

    { id: 'noaa-forecast-3day', label: 'NOAA 3-day forecast',
      endpoint: '/api/noaa/forecast-3day',
      category: 'space-weather', upstream: 'NOAA SWPC',
      cadence_s: 21_600, prewarm: 'cold',
      warnAgeS:  9 * 3600, critAgeS: 24 * 3600 },

    { id: 'noaa-f107-history',  label: 'NOAA F10.7 history + 45-day',
      endpoint: '/api/noaa/f107-history',
      category: 'space-weather', upstream: 'NOAA SWPC',
      cadence_s: 86_400, prewarm: 'cold',
      warnAgeS:  36 * 3600, critAgeS: 72 * 3600,
      notes: 'Observed + predicted F10.7 series (drag models, Sun Watch cycle tab). Shipped unmonitored until Sun Watch adopted it.' },

    { id: 'solar-aia',          label: 'SDO/AIA + HMI full-disk frames',
      endpoint: '/api/solar/aia',
      probePath: '/api/solar/aia?meta=1&channel=white',   // JSON provenance; the endpoint itself streams a JPEG
      category: 'space-weather', upstream: 'NASA SDO (browse frames)',
      cadence_s: 720,   prewarm: 'hot', probeTimeoutMs: 12_000,
      warnAgeS:  30 * 60, critAgeS: 90 * 60,
      notes: 'The OBSERVED disk on sun.html (default) + the Stage / globe / heliosphere live Suns. Shipped 2026-07 unmonitored; registered with the sun.html observed-by-default work (SUN_VISUALS_WORLD_CLASS_PLAN.md Phase 1). meta=1 answers 200 + freshness:expired when NASA is unreachable so the row reads DOWN, not broken.' },

    { id: 'solar-suvi',         label: 'GOES/SUVI off-limb frames',
      endpoint: '/api/solar/aia?channel=suvi304',
      probePath: '/api/solar/aia?channel=suvi304&meta=1',   // JSON provenance + the candidate report
      category: 'space-weather', upstream: 'NOAA SWPC (GOES/SUVI browse frames)',
      cadence_s: 240,   prewarm: 'hot', probeTimeoutMs: 20_000,
      warnAgeS:  30 * 60, critAgeS: 90 * 60,
      notes: 'The SECOND source for sun.html\'s observed off-limb annulus (SUN_VISUALS_WORLD_CLASS_PLAN.md Phase 3e). An SDO/AIA frame supplies only 65.9% of the 1.0-1.6 R☉ ring the layer draws — its half-frame stops at 1.280 R☉ on axis — while SUVI reaches 1.667 R☉ and supplies all of it; see js/suvi-geometry.js. THE UPSTREAM PATH IS UNVERIFIED (services.swpc.noaa.gov is egress-blocked at build time), so it resolves from an ordered candidate list and meta=1 reports source_id + every candidate\'s status. ONE production request settles it — record the winner in js/suvi-geometry.js SOURCE_CANDIDATES and trim the list. A total miss answers 200 + freshness:expired + error:suvi_unresolved so the row reads DOWN rather than broken, and the off-limb layer stays on SDO. Probe timeout is generous because the diagnostic call probes every candidate.' },

    { id: 'solar-lasco',        label: 'SOHO/LASCO coronagraph frames',
      endpoint: '/api/solar/aia?channel=c3',
      probePath: '/api/solar/aia?channel=c3&meta=1',   // JSON provenance; the endpoint itself streams a JPEG
      category: 'space-weather', upstream: 'NASA/ESA SOHO (LASCO realtime browse frames)',
      cadence_s: 1200,  prewarm: 'medium', probeTimeoutMs: 12_000,
      warnAgeS:  3 * 3600, critAgeS: 24 * 3600,
      notes: 'The OBSERVED outer corona on sun.html: LASCO C2 (2.2-6 R☉) and C3 (4-27 R☉) white-light frames drawn on the plane of sky beyond the EUV annulus (js/sun-coronagraph.js). Same upstream files the SDO Live drawer loads as <img> sources; js/lasco-sources.js is the one copy of the path. Thresholds are 3 h / 24 h ON PURPOSE - SOHO is a 1995 spacecraft on shared DSN time and its realtime frames routinely trail by an hour or two (longer in the quarterly keyhole weeks); AIA\'s 30 / 90 min would keep this row amber and teach everyone to ignore it. The route applies the same thresholds to its own freshness field. meta=1 answers 200 + freshness:expired when SOHO is unreachable so the row reads DOWN, not broken. The frame CONTENT (limb circle, occulter disc, roll, timestamp position) is UNVERIFIED at build time - see the header of js/sun-coronagraph.js for how one look at production settles each.' },

    { id: 'hek-coronal-holes',  label: 'HEK coronal holes',
      endpoint: '/api/hek/coronal-holes',
      category: 'events', upstream: 'LMSAL HEK',
      cadence_s: 21_600, prewarm: 'cold', probeTimeoutMs: 16_000,
      freshnessExempt: true,   // data.updated only — no top-level age_seconds
      warnAgeS:  12 * 3600, critAgeS: 48 * 3600,
      notes: 'SPoCA/CHIMERA CH detections for space-weather.html globe + Sun Watch. HEK regularly takes >8 s cold.' },

    { id: 'hek-filaments',      label: 'HEK filaments + prominences',
      endpoint: '/api/hek/filaments',
      category: 'events', upstream: 'LMSAL HEK',
      cadence_s: 21_600, prewarm: 'cold', probeTimeoutMs: 18_000,
      freshnessExempt: true,   // data.updated only — no top-level age_seconds
      warnAgeS:  12 * 3600, critAgeS: 48 * 3600,
      notes: 'FI/FA/PG detections feeding the COOL-MATERIAL channel of sun.html\'s volumetric corona. Observed rather than derived on purpose: the PFSS-lite atlas has ZERO magnetic dips (a potential field cannot hold prominence material), so the channel would be permanently empty if filled from the model — see js/hek-filaments.js. Emits freshness:stale when rows arrive but no position field resolves, so a schema miss does not score as a healthy empty answer.' },

    // ── Solar wind ─────────────────────────────────────────────────────────
    { id: 'solar-wind-latest',  label: 'DSCOVR/ACE latest',
      endpoint: '/api/solar-wind/latest',
      category: 'space-weather', upstream: 'NOAA SWPC RTSW',
      cadence_s: 60,    prewarm: 'hot',
      warnAgeS:  10 * 60, critAgeS: 30 * 60 },

    { id: 'solar-wind-speed',   label: 'Solar wind speed',
      endpoint: '/api/solar-wind/wind-speed',
      category: 'space-weather', upstream: 'NOAA SWPC RTSW',
      cadence_s: 60,    prewarm: 'hot',
      warnAgeS:  10 * 60, critAgeS: 30 * 60 },

    // ── Bz engine · raw observations (BZ_ENGINE_PLAN.md phase B0) ──────────
    // Not pre-warmed: no page consumes these yet. Both feeds were settled
    // against production on 2026-11-20 (js/bz/feeds.js `verified`).
    { id: 'bz-l1-mag',          label: 'Bz engine · L1 IMF (3 spacecraft)',
      endpoint: '/api/bz/feeds?feed=l1-mag',
      probePath: '/api/bz/feeds?feed=l1-mag&meta=1',
      category: 'space-weather', upstream: 'NOAA SWPC RTSW',
      cadence_s: 60,    prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS:  15 * 60, critAgeS: 60 * 60,
      notes: 'Rung 0 of the Bz engine: the 1-minute L1 magnetometer rows of EVERY spacecraft in rtsw_mag_1m.json, kept per spacecraft — measured 2026-11-20 as SOLAR1 (active), IMAP and ACE; DSCOVR is not in the file. meta=1 reports the candidate status, cadence, spacecraft, field_map and unmapped keys. A dead upstream (or a WAF 403 at the edge) answers 200 + freshness:expired + reasons:[no_candidate_answered], never a 5xx; the same module (js/bz/feeds.js) runs browser-direct as the fallback.' },

    { id: 'bz-l1-fused',        label: 'Bz engine · fused L1 field',
      endpoint: '/api/bz/l1',
      probePath: '/api/bz/l1?summary=1',
      category: 'space-weather', upstream: 'NOAA SWPC RTSW (fused)',
      cadence_s: 60,    prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS:  15 * 60, critAgeS: 60 * 60,
      notes: 'B1 of the Bz engine: Bz at the active L1 spacecraft, fused from every spacecraft in the file after MEASURED arrival-time alignment (js/bz/fuse-l1.js), with sigma, flags, the lags beside their flat-delay baselines, the withheld-spacecraft score and a GSE/GSM frame check. Computed per request from two feeds. Degrades without 5xx: magnetometers down = freshness:expired + reasons:[l1_mag_unavailable]; ephemerides down or only one spacecraft = freshness:stale with the reason named.' },

    { id: 'bz-flux',            label: 'Bz engine · reconnection rate at the bow shock',
      endpoint: '/api/bz/flux',
      probePath: '/api/bz/flux?summary=1',
      category: 'space-weather', upstream: 'NOAA SWPC RTSW (propagated)',
      cadence_s: 60,    prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS:  15 * 60, critAgeS: 60 * 60,
      notes: 'B2 of the Bz engine: the fused L1 field carried to the bow-shock nose by a phase-front delay (multi-spacecraft lags, else minimum-variance, else the flat delay — the method is named per row) and the dayside reconnection rate it implies (Milan 2012 in kV; Newell 2007 beside it; Siscoe-Hill saturation with UNVERIFIED coefficients, flagged in the payload). Rows are ordered by ARRIVAL time and tagged ESTIMATED / FORECAST. Degrades without 5xx: magnetometers down = freshness:expired; plasma or ephemerides down = freshness:stale with reasons [no_plasma] / [ephemerides_unavailable] and flux:null — a nominal speed is never substituted. The l1-plasma feed is still UNVERIFIED; its schema report rides in plasma_feed.' },

    { id: 'bz-geo',             label: 'Bz engine · GOES residual + ledger',
      endpoint: '/api/bz/geo',
      probePath: '/api/bz/geo?summary=1',
      category: 'space-weather', upstream: 'NOAA GOES MAG + SWPC RTSW',
      cadence_s: 60,    prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS:  15 * 60, critAgeS: 60 * 60,
      notes: 'B3 of the Bz engine: GOES-East/West magnetometers as a residual against IGRF in the satellites\' own E/P/N frame (js/bz/geo-residual.js — frame and nominal slots confirmed against production), plus the first interior LEDGER: the Hp residual\'s variation predicted from the wind that has arrived, scored against the magnetometer beside the same prediction on a nominal wind. Arcjet minutes + a 10-min guard are excluded. Degrades without 5xx: GOES down = freshness:expired + reasons:[goes_mag_unavailable]; L1 chain down = freshness:stale, the measured residual still returned, ledger empty. The magnetopause-current coefficients are UNVERIFIED and flagged in the payload.' },

    { id: 'bz-column',          label: 'Bz engine · altitude ladder',
      endpoint: '/api/bz/column',
      category: 'space-weather', upstream: 'NOAA SWPC RTSW + GOES MAG',
      cadence_s: 60,    prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS:  15 * 60, critAgeS: 60 * 60,
      notes: 'B4 of the Bz engine and the endpoint pages read (through js/bz-engine-provider.js): every rung from L1 to the ground in one object, each tagged MEASURED / ESTIMATED / FORECAST / NOT_BUILT / NOT_AVAILABLE with sigma, basis and caveats (js/bz/column.js). Five lower rungs are NOT_BUILT on purpose and say so. Degrades by rung without 5xx: one measured end down (L1 or GOES) = freshness:stale with reasons and that rung NOT_AVAILABLE; both down = freshness:expired with the ladder still returned. Tries the 7-day GOES files first (unverified) and falls back to the 1-day ones; `feeds` reports which answered.' },

    { id: 'bz-archive',         label: 'Bz engine · minute archive (index)',
      endpoint: '/api/bz/archive',
      category: 'space-weather', upstream: 'R2 (written by /api/cron/bz-archive)',
      cadence_s: 6 * 3600, prewarm: null, probeTimeoutMs: 12_000,
      warnAgeS:  7.5 * 3600, critAgeS: 13 * 3600,
      notes: 'The Bz engine\'s own record (BZ_ENGINE_PLAN.md §21): every L1 spacecraft separately (field, plasma, position) and each GOES magnetometer, one R2 object per UTC day, so the fusion, the tilted-front delay and the geosynchronous filter can be hindcast the way the Dst model was. No ?day= returns the index. Degrades without 5xx: R2 secrets unset = freshness:expired + reasons:[r2_not_configured]; no run yet = [no_archive_yet]; a day not held = data:null + [day_not_archived]. No passthrough: the only input is a validated UTC day.' },

    { id: 'bz-ground',          label: 'Bz engine · ground at 1 s + ring current',
      endpoint: '/api/bz/ground',
      probePath: '/api/bz/ground?summary=1',
      category: 'space-weather', upstream: 'USGS Geomagnetism Program + NOAA SWPC',
      cadence_s: 60,    prewarm: null, probeTimeoutMs: 25_000,
      warnAgeS:  15 * 60, critAgeS: 60 * 60,
      notes: 'B5 of the Bz engine: the 14 USGS observatories at ONE SECOND (dB/dt with what a minute product would have read, Pc3-5 bands, per-station equivalent current, a REGIONAL electrojet proxy that is not AL/AU, sudden impulses and the timing score against predicted pressure-jump arrivals) plus the ring-current rung (hourly Dst beside js/ring-current-model.js driven by the arrived wind). Fans out 28 USGS requests; a station that fails is a dropout named in reasons (stations_down:…) and the row reads stale, not broken. No station at all = freshness:expired. No query parameter selects a station or URL.' },

    { id: 'ring-current-dst-hourly', label: 'Ring current · 30 days of hourly Dst',
      endpoint: '/api/ring-current/dst-hourly',
      category: 'space-weather', upstream: 'Kyoto WDC Dst (our sw_geomag_dataset)',
      cadence_s: 3600,  prewarm: 'medium', probeTimeoutMs: 20_000,
      warnAgeS:  6 * 3600, critAgeS: 12 * 3600,
      notes: 'History for the 1–7 day Dst outlook on ring-current.html (js/dst-outlook.js): its 27-day recurrence term needs a full solar rotation, which the 1-day NOAA product cannot give. Read from our own dataset in parallel 6-day chunks (Postgres + sealed R2 days); minutes collapse to hours by the native dst_t. Never a 5xx: an empty read is 200 + freshness:expired + reasons.' },

    { id: 'bz-geo-mag',         label: 'Bz engine · GOES magnetometers',
      endpoint: '/api/bz/feeds?feed=geo-mag',
      probePath: '/api/bz/feeds?feed=geo-mag&meta=1',
      category: 'space-weather', upstream: 'NOAA GOES MAG',
      cadence_s: 60,    prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS:  15 * 60, critAgeS: 60 * 60,
      notes: 'Rung 3 of the Bz engine: the only real-time field measurement inside the magnetosphere. Primary (GOES-19) and secondary (GOES-18) 1-day files are MERGED by satellite — measured 2026-11-20. Arcjet-flagged samples are routine (74 minutes of GOES-19 in 24 h); they are kept and flagged, and consumers must exclude them from any score. Same freshness:expired-never-5xx contract as bz-l1-mag.' },

    // ── DONKI · NASA event feeds ───────────────────────────────────────────
    // probeTimeoutMs 16000 on all five: api.nasa.gov regularly takes 8-15 s
    // on a cold edge cache. The default 8 s probe abort was reporting
    // "network error" for endpoints that were healthy-but-slow.
    { id: 'donki-cme',          label: 'DONKI CME analysis',
      endpoint: '/api/donki/cme',
      category: 'events', upstream: 'NASA DONKI',
      cadence_s: 1_800, prewarm: 'medium', probeTimeoutMs: 16_000,
      warnAgeS:  60 * 60, critAgeS: 360 * 60 },

    { id: 'cme-skill',          label: 'CME forecast ledger',
      endpoint: '/api/cme/skill',
      category: 'events', upstream: 'Supabase (CME validation ledger)',
      cadence_s: 86_400, prewarm: 'cold',
      // data.updated is the LAST CRON RUN (pipeline_heartbeat 'cme_ledger'),
      // not the request time — it was now() until 2026-11-09, which made
      // this row green by construction. Do not re-add freshnessExempt.
      warnAgeS:  26 * 3600, critAgeS: 50 * 3600,
      notes: 'Issue-time-locked forecasts + L1 truth + the locked daily outlook for cme-forecast.html. Tables fill at validation-rerun cadence (06:30 UT); `ledger.last_run` and top-level `freshness` say whether that run happened. Shipped unmonitored until the 2026-08 ledger postmortem; its age was unmeasurable until 2026-11-09.' },

    { id: 'flux-rope-odds',     label: 'Flux-rope page odds record',
      endpoint: '/api/flux-rope/odds-skill',
      category: 'events', upstream: 'Supabase (locked daily odds)',
      cadence_s: 86_400, prewarm: 'cold',
      // data.updated is the NEWEST LOCK written by api/cron/flux-rope-odds.js
      // (06:50 UT) — this row is that cron's only monitor. Not freshnessExempt.
      warnAgeS:  26 * 3600, critAgeS: 50 * 3600,
      notes: "The Solar Flux Rope Simulator's headline odds (catalogued · predicted · blended), locked once a day and scored against L1 arrivals ~10.5 days later; plus the §23 width shadow vs flux-rope-v1. `reasons: ['no_issue_locked']` = the cron has never written a row." },

    { id: 'donki-flares',       label: 'DONKI flares',
      endpoint: '/api/donki/flares',
      category: 'events', upstream: 'NASA DONKI',
      cadence_s: 1_800, prewarm: 'medium', probeTimeoutMs: 16_000,
      warnAgeS:  60 * 60, critAgeS: 360 * 60 },

    { id: 'donki-gst',          label: 'DONKI geomag storms',
      endpoint: '/api/donki/gst',
      category: 'events', upstream: 'NASA DONKI',
      cadence_s: 1_800, prewarm: 'medium', probeTimeoutMs: 16_000,
      warnAgeS:  60 * 60, critAgeS: 360 * 60 },

    { id: 'donki-sep',          label: 'DONKI SEP events',
      endpoint: '/api/donki/sep',
      category: 'events', upstream: 'NASA DONKI',
      cadence_s: 1_800, prewarm: 'medium', probeTimeoutMs: 16_000,
      warnAgeS:  60 * 60, critAgeS: 360 * 60 },

    { id: 'donki-notifications',label: 'DONKI notifications',
      endpoint: '/api/donki/notifications',
      category: 'events', upstream: 'NASA DONKI',
      cadence_s: 1_800, prewarm: 'medium', probeTimeoutMs: 16_000,
      warnAgeS:  60 * 60, critAgeS: 360 * 60 },

    // ── Atmosphere · SPARTA DSMC surrogate ──────────────────────────────
    // Both endpoints serve the SPARTA-bootstrap (climatology) profile until
    // the SPARTA DSMC pipeline (dsmc/sparta/generate_tables.py) drops
    // refined CSVs in; same contract on either side, the `model` field in
    // the response distinguishes 'SPARTA-bootstrap' vs 'SPARTA-lookup'.
    { id: 'atmosphere-profile', label: 'SPARTA · upper-atm profile',
      endpoint: '/api/atmosphere/profile',
      category: 'atmosphere', upstream: 'SPARTA DSMC · seed grid',
      cadence_s: 21_600, prewarm: 'cold', freshnessExempt: true,
      warnAgeS:  12 * 3600, critAgeS: 48 * 3600,
      notes: 'Bootstrap climatology served until the SPARTA DSMC build replaces the seed grid.' },

    { id: 'atmosphere-snapshot',label: 'SPARTA · upper-atm snapshot',
      endpoint: '/api/atmosphere/snapshot',
      category: 'atmosphere', upstream: 'SPARTA DSMC · seed grid',
      cadence_s: 21_600, prewarm: 'cold', freshnessExempt: true,
      warnAgeS:  12 * 3600, critAgeS: 48 * 3600 },

    // ── Weather · GFS + NOAA CPC ───────────────────────────────────────────
    { id: 'weather-grid',       label: 'Weather grid (2592-pt)',
      endpoint: '/api/weather/grid',
      category: 'weather', upstream: 'Open-Meteo GFS · cron-fed',
      cadence_s: 3_600, prewarm: null,
      warnAgeS:  90 * 60, critAgeS: 180 * 60,
      notes: 'Populated by /api/cron/refresh-weather-grid hourly cron — pre-warm not needed.' },

    // Planetary Temperature Lab scorecards. Fed by compute_temperature_lab()
    // (pg_cron, :25) from weather_grid_cache, scored against the shipped
    // 1991–2020 normals. A window built on the fallback grid source is
    // freshness:'stale' — it understates extremes (PLANETARY_TEMPERATURE_LAB_PLAN.md R1).
    { id: 'temperature-snapshot', label: 'Temperature Lab scorecards',
      endpoint: '/api/temperature/snapshot',
      category: 'weather', upstream: 'weather grid × ERA5 1991–2020 normals',
      cadence_s: 3_600, prewarm: 'medium',
      warnAgeS:  150 * 60, critAgeS: 360 * 60,
      notes: 'Needs supabase-temperature-lab-migration.sql applied; before that it answers 200 + freshness:expired.' },

    { id: 'weather-forecast',   label: 'Weather forecast',
      endpoint: '/api/weather/forecast',
      // Endpoint REQUIRES ?type&lat&lon — a bare probe 400s by design.
      // Probe with a fixed canonical coord (KSC) so the status row
      // exercises the real path; the response is raw Open-Meteo JSON with
      // no top-level timestamp, hence freshnessExempt.
      probePath: '/api/weather/forecast?type=point&lat=28.39&lon=-80.6',
      category: 'weather', upstream: 'Open-Meteo + NWS',
      cadence_s: 1_800, prewarm: null, freshnessExempt: true,
      warnAgeS:  60 * 60, critAgeS: 240 * 60,
      notes: 'Per-location query; not pre-warmable — each call is unique.' },

    { id: 'climalytix-archive', label: 'Climalytix ERA5 daily archive',
      endpoint: '/api/climalytix/archive',
      // Requires ?lat&lon — a bare probe 400s by design. A short `from`
      // keeps the probe cheap; the site snaps to the 0.05° grid.
      probePath: '/api/climalytix/archive?lat=40.00&lon=-105.25&from=2024',
      probeTimeoutMs: 25_000,
      category: 'weather', upstream: 'Open-Meteo historical (ERA5) — bootstrap',
      cadence_s: 86_400, prewarm: null,
      warnAgeS:  36 * 3600, critAgeS: 72 * 3600,
      notes: 'Per-site, 12 h edge cache. BOOTSTRAP source (non-commercial free tier) until the CLIMALYTIX_PLAN.md §17 data engine serves sites. Upstream failure is 200 + freshness:expired + reasons, never a 5xx.' },

    { id: 'climalytix-marine', label: 'Climalytix marine (waves, sea temperature, sea level)',
      endpoint: '/api/climalytix/marine',
      // Requires ?lat&lon — a bare probe 400s by design. Santa Cruz, CA: a site with sea beside it.
      probePath: '/api/climalytix/marine?lat=36.95&lon=-122.05',
      probeTimeoutMs: 20_000,
      category: 'weather', upstream: 'Open-Meteo Marine (wave + sea-level models) — bootstrap',
      cadence_s: 1800, prewarm: null,
      warnAgeS:  6 * 3600, critAgeS: 24 * 3600,
      notes: 'Per-site, 30 min edge cache. BOOTSTRAP source (non-commercial free tier). Model output for the nearest sea cell — not a beach measurement, not a tide gauge. Upstream variable names are unverified: the body self-reports field_map / missing and a refused request is retried core-only. No sea here / upstream failure is 200 + freshness:expired + reasons, never a 5xx.' },

    { id: 'climalytix-nwp', label: 'Climalytix GFS archive (our data engine)',
      endpoint: '/api/climalytix/nwp',
      // Requires ?lat&lon. Two R2 range reads per site; the body's
      // age_seconds is now − RUN time, so this row IS the ingest-lag probe.
      probePath: '/api/climalytix/nwp?lat=40.00&lon=-105.25',
      probeTimeoutMs: 15_000,
      category: 'weather', upstream: 'NOAA GFS 0.25° (AWS Open Data) → our R2 point tiles',
      cadence_s: 86_400, prewarm: null,
      warnAgeS: 30 * 3600, critAgeS: 54 * 3600,
      notes: 'Written daily by .github/workflows/climalytix-ingest.yml (scripts/climalytix_ingest/gfs.py). R2 unset / no run / unreadable tile is 200 + freshness:expired + reasons, never a 5xx; the route grades an old run stale (>30 h) / expired (>54 h) itself.' },

    { id: 'climalytix-gefs', label: 'Climalytix GEFS precipitation archive (ensemble mean + 5 members)',
      endpoint: '/api/climalytix/nwp?source=gefs',
      // Same route, the GEFS archive. Its run is ~27 h old the moment it is
      // complete (only 00z reaches 840 h), so its limits are its own.
      probePath: '/api/climalytix/nwp?lat=40.00&lon=-105.25&source=gefs',
      probeTimeoutMs: 15_000,
      category: 'weather', upstream: 'NOAA GEFS v12 0.5° 00z (AWS Open Data) → our R2 point tiles',
      cadence_s: 86_400, prewarm: null,
      warnAgeS: 54 * 3600, critAgeS: 78 * 3600,
      notes: 'Written daily by the gefs job of .github/workflows/climalytix-ingest.yml (scripts/climalytix_ingest/gefs.py). Feeds the Rain outlook (js/climalytix/precip-view.js). Graded stale >54 h / expired >78 h by the route (point-tile.js RUN_LIMITS.gefs); R2 unset / no run is 200 + freshness:expired + reasons, never a 5xx.' },

    { id: 'climalytix-ecmwf', label: 'Climalytix ECMWF ensemble precipitation archive (50-member mean)',
      endpoint: '/api/climalytix/nwp?source=ecmwf',
      // Same route, the ECMWF archive: the daily rain outlook's input since the
      // 2026-12-21 bake-off. The 00z run is complete ~08:30 UT; its limits are its own.
      probePath: '/api/climalytix/nwp?lat=40.00&lon=-105.25&source=ecmwf',
      probeTimeoutMs: 15_000,
      category: 'weather', upstream: 'ECMWF IFS ensemble 00z, open data CC BY 4.0 (Google Cloud mirror) → our R2 point tiles',
      cadence_s: 86_400, prewarm: null,
      warnAgeS: 36 * 3600, critAgeS: 60 * 3600,
      notes: 'Written daily by the ecmwf job of .github/workflows/climalytix-ingest.yml (scripts/climalytix_ingest/ecmwf.py). Feeds the daily rain odds (days 1-10). Graded stale >36 h / expired >60 h by the route (point-tile.js RUN_LIMITS.ecmwf); R2 unset / no run is 200 + freshness:expired + reasons, never a 5xx.' },

    { id: 'climalytix-rain-gauges', label: 'Climalytix rain-gauge weeks (GEFS weekly totals + normals at 11,659 gauges)',
      endpoint: '/api/climalytix/rain-gauges',
      probeTimeoutMs: 20_000,
      category: 'weather', upstream: 'NOAA GEFS v12 0.5° 00z → our R2 (gauge_weeks.py product)',
      cadence_s: 86_400, prewarm: null,
      warnAgeS: 54 * 3600, critAgeS: 78 * 3600,
      notes: 'Written by the gefs ingest job beside the run (manifest products.gaugeWeeks). Feeds EarthView\'s Rain odds layer (js/earth-rain-layer.js). R2 unset / no run / a run without the product is 200 + freshness:expired + reasons, never a 5xx; graded by run age with the GEFS limits.' },

    { id: 'climalytix-nwp-field', label: 'Climalytix GFS field (heat-map window)',
      endpoint: '/api/climalytix/nwp-field',
      // Requires ?lat&lon. One R2 range per (row, tile) segment of the window.
      probePath: '/api/climalytix/nwp-field?lat=40.00&lon=-105.25&half=1',
      probeTimeoutMs: 20_000,
      category: 'weather', upstream: 'NOAA GFS 0.25° (AWS Open Data) → our R2 point tiles',
      cadence_s: 86_400, prewarm: null,
      warnAgeS: 30 * 3600, critAgeS: 54 * 3600,
      notes: 'Same archive and degradation rules as climalytix-nwp; our archive only — no third-party grid stands in for it.' },

    { id: 'climalytix-globe', label: 'Climalytix GFS whole-globe fields (EarthView)',
      endpoint: '/api/climalytix/globe',
      category: 'weather', upstream: 'NOAA GFS 0.25° (AWS Open Data) → our R2 (globe.py layout)',
      cadence_s: 86_400, prewarm: null, probeTimeoutMs: 15_000,
      warnAgeS: 30 * 3600, critAgeS: 54 * 3600,
      notes: 'The no-parameter form is the run index. Written by the gfs ingest job beside the point tiles. R2 unset / no run / a run without the layout (no_globe_layout) is 200 + freshness:expired + reasons; EarthView then draws its 5° frame and says so.' },

    { id: 'seafloor-srtm15', label: 'Sea floor 15″ archive (SRTM15+ V2.7 in R2)',
      endpoint: '/api/seafloor/tile',
      category: 'ocean', upstream: 'SRTM15+ V2.7 (Scripps, topex.ucsd.edu) → our R2 tiles',
      cadence_s: 365 * 86_400, prewarm: null, probeTimeoutMs: 15_000, freshnessExempt: true,
      warnAgeS: 400 * 86_400, critAgeS: 800 * 86_400,
      notes: 'Capability probe: the no-coordinate form reads the archive manifest. Baked once per SRTM15+ release by .github/workflows/seafloor-srtm15.yml (scripts/build-seafloor-srtm15.py). R2 unset / no manifest is 200 + freshness:expired + reasons; sea-floor.html then dives on ETOPO1 Terrain Tiles and says so.' },

    { id: 'climalytix-dem', label: 'Climalytix elevation tiles (Terrain Tiles)',
      endpoint: '/api/climalytix/dem',
      category: 'weather', upstream: 'AWS Terrain Tiles (Terrarium PNG, Mapzen / AWS Open Data)',
      cadence_s: 86_400, prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS: 24 * 3600, critAgeS: 72 * 3600,
      notes: 'Capability probe, not a data feed: the no-coordinate form reports which candidate host answered (hosts UNVERIFIED from the build sandbox — record the winner in js/climalytix/terrain.js DEM_CANDIDATES). Amber = no host answered and the Elevation / Sun-exposure layers draw nothing. Tiles are archival, cached immutable for a year.' },

    { id: 'glo30-elevation', label: 'Close-up elevation (Copernicus GLO-30)',
      endpoint: '/api/elevation/glo30',
      category: 'weather', upstream: 'Copernicus DEM GLO-30 COGs (copernicus-dem-30m.s3.amazonaws.com)',
      cadence_s: 86_400, prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS: 24 * 3600, critAgeS: 72 * 3600,
      notes: 'Capability probe, not a data feed: the no-coordinate form range-reads one file header (46°N 7°E) and reports its levels and raster type. Amber = the bucket did not answer; EarthView\'s 3D terrain then falls back to the Terrain Tiles on every vertex and says so. Tiles are archival, cached immutable for a year.' },

    { id: 'worldcover-landcover', label: 'EarthView land cover (ESA WorldCover 10 m)',
      endpoint: '/api/landcover/worldcover',
      category: 'weather', upstream: 'ESA WorldCover v200 COGs (esa-worldcover.s3.eu-central-1.amazonaws.com)',
      cadence_s: 86_400, prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS: 24 * 3600, critAgeS: 72 * 3600,
      notes: 'Capability probe, not a data feed: the no-coordinate form range-reads one file header (N39W105) and reports its levels and raster type. Amber = the bucket did not answer; EarthView\'s 3D terrain then draws water from the globe\'s own 20 km mask alone, as before. The map is ARCHIVAL (2021); tiles are cached immutable for a year.' },

    { id: 's2-mosaic', label: 'EarthView 10 m imagery (our Sentinel-2 mosaic)',
      endpoint: '/api/imagery/s2',
      category: 'weather', upstream: 'Sentinel-2 L2A COGs (sentinel-cogs.s3.us-west-2.amazonaws.com) → our R2 mosaic tiles',
      cadence_s: 86_400, prewarm: null, probeTimeoutMs: 30_000,
      warnAgeS: 24 * 3600, critAgeS: 72 * 3600,
      notes: 'Capability probe, not a data feed: the no-coordinate form lists the Front Range square (13SDD) for the current period and reads its newest scene\'s SCL header. Amber = the bucket did not answer or its newest scene is > 12 days old; EarthView then draws the 30 m HLS composite alone. r2_not_configured means tiles are built on every request instead of once. Tiles are immutable per period (the 1st/16th), cached for a year.' },

    { id: 'cloud-composite', label: 'EarthView clouds over Africa, Europe, Indian Ocean (NOAA)',
      endpoint: '/api/imagery/gmgsi',
      category: 'weather', upstream: 'NOAA GMGSI hourly composite (noaa-gmgsi-pds.s3.amazonaws.com)',
      cadence_s: 3600, prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS: 150 * 60, critAgeS: 6 * 3600,
      notes: 'Probe: the newest hour NOAA has published. An hour is built the first time someone looks and kept in R2; there is no schedule. Down = EarthView draws those places from polar passes up to 12 h old and says so.' },

    { id: 'climalytix-aq-field', label: 'Climalytix air-quality field (CAMS, bootstrap)',
      endpoint: '/api/climalytix/aq-field',
      // Requires ?lat&lon. One Open-Meteo request of 289 locations through js/open-meteo-request.js.
      probePath: '/api/climalytix/aq-field?lat=40.00&lon=-105.50',
      probeTimeoutMs: 20_000,
      category: 'weather', upstream: 'Copernicus CAMS global via Open-Meteo air-quality API (free tier — bootstrap)',
      cadence_s: 3600, prewarm: null,
      warnAgeS: 6 * 3600, critAgeS: 24 * 3600,
      notes: 'BOOTSTRAP source for Climalytix (non-commercial free tier) until our own CAMS ingest replaces it. Upstream failure / short chunk / no values is 200 + freshness:expired + reasons with fields:null — never a partial field, never a 5xx.' },

    { id: 'polar-vortex',       label: 'Polar vortex',
      endpoint: '/api/weather/polar-vortex',
      category: 'atmosphere', upstream: 'Open-Meteo GFS @ 60°N',
      cadence_s: 21_600, prewarm: 'cold',
      warnAgeS:  9 * 3600, critAgeS: 24 * 3600 },

    { id: 'teleconnections',    label: 'AO + NAO indices',
      endpoint: '/api/weather/teleconnections',
      category: 'atmosphere', upstream: 'NOAA CPC daily',
      cadence_s: 86_400, prewarm: 'cold',
      warnAgeS:  36 * 3600, critAgeS: 72 * 3600 },

    { id: 'surface-outlook',    label: 'Surface outlook combiner',
      endpoint: '/api/weather/surface-outlook',
      category: 'atmosphere', upstream: 'composes vortex + teleco',
      cadence_s: 21_600, prewarm: 'cold',
      warnAgeS:  9 * 3600, critAgeS: 24 * 3600 },

    // ── NWS · severe weather ───────────────────────────────────────────────
    { id: 'nws-convective',     label: 'NWS convective outlook',
      endpoint: '/api/nws/convective',
      category: 'weather', upstream: 'NWS SPC',
      cadence_s: 1_800, prewarm: 'medium',
      warnAgeS:  60 * 60, critAgeS: 240 * 60 },

    { id: 'lightning-strikes',  label: 'Lightning strikes',
      endpoint: '/api/lightning/strikes',
      category: 'weather', upstream: 'Blitzortung',
      cadence_s: 300,   prewarm: 'medium',
      warnAgeS:  30 * 60, critAgeS: 120 * 60 },

    // ── Orbital · CelesTrak / launches ─────────────────────────────────────
    { id: 'celestrak-tle',      label: 'CelesTrak · TLE catalog',
      endpoint: '/api/celestrak/tle',
      category: 'orbital', upstream: 'CelesTrak GP / 18 SDS',
      cadence_s: 21_600, prewarm: 'cold',
      warnAgeS:  12 * 3600, critAgeS: 48 * 3600,
      notes: 'Per-NORAD query; pre-warm hits a default cohort.' },

    // CelesTrak GP active-payload feed — fronts the satellite-tracker
    // groups on satellites.html and operations.html. Probed separately so
    // a stations-only failure surfaces here without polluting the catch-all
    // celestrak-tle row.
    { id: 'celestrak-stations', label: 'CelesTrak · stations (ISS, CSS)',
      endpoint: '/api/celestrak/tle?group=stations',
      category: 'orbital', upstream: 'CelesTrak GP / 18 SDS',
      cadence_s: 21_600, prewarm: null,
      warnAgeS:  12 * 3600, critAgeS: 48 * 3600,
      notes: 'Default-on layer for satellites.html + operations.html.' },

    // CelesTrak debris feed — composite of FY-1C, Cosmos 1408, Iridium-33,
    // Cosmos-2251 fragmentation events. Drives the LEO debris cloud on the
    // Upper Atmosphere, Satellite Track, and Operations sims. Critical
    // signal: if this row goes red the debris layer disappears.
    { id: 'celestrak-debris',   label: 'CelesTrak · LEO debris (composite)',
      endpoint: '/api/celestrak/tle?group=debris',
      category: 'orbital', upstream: 'CelesTrak GP / 18 SDS',
      cadence_s: 21_600, prewarm: 'cold',
      warnAgeS:  24 * 3600, critAgeS: 72 * 3600,
      notes: 'Fans out to 4 per-event groups; partial failures still serve.' },

    // Orbit Bands occupancy — CelesTrak `active` + the four debris groups,
    // binned server-side into the operational altitude bands so the page
    // downloads kilobytes, not the 7 MB active catalogue.  Group failures
    // are listed in `reasons` with freshness 'stale'.
    { id: 'orbit-bands-occupancy', label: 'Orbit Bands · objects per band',
      endpoint: '/api/orbit-bands/occupancy',
      category: 'orbital', upstream: 'CelesTrak GP / 18 SDS',
      cadence_s: 21_600, prewarm: 'cold', probeTimeoutMs: 30_000,
      warnAgeS:  24 * 3600, critAgeS: 72 * 3600,
      notes: 'Reads ~7 MB from CelesTrak per cold run; cached 6 h.' },

    // SOCRATES daily conjunction feed (rebranded "Aristotle" in our UI to
    // disambiguate from the LLM that took the original name). Powers the
    // Aristotle decision-deck panel on operations.html.
    { id: 'celestrak-aristotle',label: 'SOCRATES · Aristotle conjunctions',
      endpoint: '/api/celestrak/aristotle',
      category: 'orbital', upstream: 'CelesTrak SOCRATES',
      cadence_s: 43_200, prewarm: 'medium',
      warnAgeS:  18 * 3600, critAgeS: 36 * 3600,
      notes: 'SOCRATES recomputes every ~12h. Format-drift detection runs server-side.' },

    { id: 'launches-upcoming',  label: 'Upcoming launches',
      endpoint: '/api/launches/upcoming',
      category: 'orbital', upstream: 'TheSpaceDevs LL2',
      cadence_s: 3_600, prewarm: 'medium',
      warnAgeS:  90 * 60, critAgeS: 180 * 60 },

    // CelesTrak objects catalogued in the last 30 days — payloads AND rocket
    // bodies. missions.html's "just launched" rail propagates them live.
    { id: 'celestrak-last-30-days', label: 'CelesTrak · launched last 30 days',
      endpoint: '/api/celestrak/tle?group=last-30-days',
      category: 'orbital', upstream: 'CelesTrak GP / 18 SDS',
      cadence_s: 21_600, prewarm: 'cold',
      warnAgeS:  12 * 3600, critAgeS: 48 * 3600,
      notes: 'Feeds the recently-launched rail on missions.html.' },

    // JPL Horizons state vectors for the missions roster (fan-out, one call
    // per spacecraft; default probe = the heliophysics core set). Answers 200
    // + freshness:'stale' when Horizons is down — never a 5xx.
    { id: 'missions-ephemeris',  label: 'Mission ephemeris · JPL Horizons',
      endpoint: '/api/missions/ephemeris',
      category: 'orbital', upstream: 'JPL Horizons',
      cadence_s: 3_600, prewarm: 'medium',
      warnAgeS:  2 * 3600, critAgeS: 6 * 3600,
      notes: 'Spacecraft ids resolve from candidate lists; command_used self-reports.' },

    // ── Tropical / severe weather ─────────────────────────────────────────
    { id: 'storms-cyclones',    label: 'NHC active tropical cyclones',
      endpoint: '/api/storms',
      category: 'weather', upstream: 'NOAA NHC CurrentStorms',
      cadence_s: 1_800, prewarm: 'medium',
      warnAgeS:  6 * 3600, critAgeS: 24 * 3600,
      notes: 'Powers the storm-feed overlay on Earth + satellite-track sims. '
           + 'Two disjoint upstreams (NHC = ATL/EPAC/CPAC, EONET = WPAC/IO/SH), so it '
           + 'reports freshness three ways: live (both answered), degraded (one down — '
           + 'the list is real but half the planet is unseen), stale (both down — the '
           + 'empty list means nothing). Before 2026-09 a total outage answered 200 with '
           + 'count:0 and scored GREEN here, indistinguishable from a quiet ocean.' },

    // ── Environment · air quality + wildfire (earth.html, pollution.html) ──
    // The two 2026-07 AQ routes (#971) shipped without registry rows — the
    // exact silent-gap failure this file's header warns about. Registered
    // retroactively; both serve per-request timestamped frames rather than a
    // top-level fetched_at, hence freshnessExempt.
    { id: 'air-quality-grid',   label: 'CAMS air-quality grid',
      endpoint: '/api/air-quality/grid',
      category: 'environment', upstream: 'Open-Meteo · CAMS Global',
      cadence_s: 3_600, prewarm: 'medium', freshnessExempt: true,
      warnAgeS:  2 * 3600, critAgeS: 6 * 3600,
      notes: 'Timestamped CAMS model frames for the EarthView numeric AQI layer; freshness lives inside frame.validAt, not a top-level field.' },

    { id: 'air-quality-stations', label: 'AirNow monitor observations',
      endpoint: '/api/air-quality/stations',
      category: 'environment', upstream: 'EPA AirNow HourlyAQObs',
      cadence_s: 3_600, prewarm: null, freshnessExempt: true,
      warnAgeS:  2 * 3600, critAgeS: 6 * 3600,
      notes: 'Regional per-request query (defaults to CONUS center) — not usefully pre-warmable; AirNow publishes each hour file ~1 h behind wall time by design.' },

    { id: 'air-quality-stations-intl', label: 'International monitors (OpenAQ)',
      endpoint: '/api/air-quality/stations-intl',
      category: 'environment', upstream: 'OpenAQ v3 · CC BY 4.0',
      cadence_s: 3_600, prewarm: null,
      warnAgeS:  2 * 3600, critAgeS: 6 * 3600,
      notes: 'Global ground-station PM2.5 — the international counterpart to the US-only AirNow row. AMBER UNTIL CONFIGURED: needs the free OPENAQ_API_KEY env var (explore.openaq.org/register); until then the route answers freshness:stale with the setup pointer in `reason`.' },

    { id: 'air-quality-residuals', label: 'Model−obs residuals (PM2.5)',
      endpoint: '/api/air-quality/residuals',
      category: 'environment', upstream: 'OpenAQ v3 + Open-Meteo CAMS',
      cadence_s: 3_600, prewarm: null,
      warnAgeS:  2 * 3600, critAgeS: 6 * 3600,
      notes: 'CAMS sampled at OpenAQ monitors → obs−model residual per station + bias/rmse. Shows where the model is WRONG — the physics-first skill surface. Amber until OPENAQ_API_KEY is set (shares the stations-intl key).' },

    { id: 'air-quality-nowcast-validation', label: 'NowCast vs AirNow (index check)',
      endpoint: '/api/air-quality/nowcast-validation',
      category: 'environment', upstream: 'EPA AirNow HourlyAQObs (12 files)',
      cadence_s: 3_600, prewarm: 'cold',
      warnAgeS:  6 * 3600, critAgeS: 24 * 3600,
      notes: 'Recomputes EPA NowCast from AirNow PM2.5 series and diffs it against AirNow\'s own published PM25_AQI across every US monitor. Checks our INDEX MATH against the authority — distinct from the residuals row, which checks the MODEL against reality. Keyless. Cold-tier: 12 × ~2 MB upstream GETs, CDN-cached 1 h.' },

    { id: 'air-quality-centers', label: 'City pollution centers (CAMS)',
      endpoint: '/api/air-quality/centers',
      category: 'environment', upstream: 'Open-Meteo · CAMS Global',
      cadence_s: 3_600, prewarm: 'medium',
      warnAgeS:  2 * 3600, critAgeS: 6 * 3600,
      notes: 'One batched request: current AQI/PM for the top ~100 major-cities.js metros. Powers the EarthView Pollution Centers layer + Pollution Lab. 200 + freshness:stale + empty list when CAMS is down.' },

    { id: 'air-quality-history', label: 'CAMS PM2.5 history window',
      endpoint: '/api/air-quality/history',
      category: 'environment', upstream: 'Open-Meteo · CAMS Global',
      cadence_s: 3_600, prewarm: 'medium',
      warnAgeS:  3 * 3600, critAgeS: 12 * 3600,
      notes: 'The Pollution Lab time machine: one batched multi-hour request returns a PM2.5 series for the top 60 metros PLUS the sparse global background grid, resampled onto ONE shared time axis (window.nowIndex splits reanalysis from forecast). PM2.5 only on purpose — AQI is derived client-side through our own EPA table. Partial upstream stays 200 but reports coverage<1 and drops to freshness:degraded below 0.5, so a history that scrubs to blank frames cannot score green.' },

    { id: 'pollution-sources', label: 'Emission sources (Climate TRACE)',
      endpoint: '/api/pollution/sources',
      category: 'environment', upstream: 'Climate TRACE API (beta)',
      cadence_s: 21_600, prewarm: 'cold',
      warnAgeS: 12 * 3600, critAgeS: 48 * 3600,
      notes: 'Facility-level GHG inventory — the "who emits, where" half of POLLUTION_SOURCES_PLAN.md. Provenance kind is `inventory`, a THIRD kind beside model and observation: estimated and satellite-derived, never a monitor reading, and NOT an air-quality measurement. UPSTREAM SHAPE IS UNVERIFIED (beta API): the normalizer resolves fields at runtime and degrades to stale with a reason naming the keys it actually received plus the constant to edit. CC BY 4.0 — keep `attribution` visible. Cold tier and 6 h CDN cache because Climate TRACE asks users to keep volume low.' },

    { id: 'wildfire-events',    label: 'Active wildfire events',
      endpoint: '/api/wildfires/events',
      category: 'environment', upstream: 'NASA EONET v3',
      cadence_s: 43_200, prewarm: 'medium',
      warnAgeS:  24 * 3600, critAgeS: 72 * 3600,
      notes: 'Named open wildfire events (discrete markers) — complements the GIBS Active Fires imagery layer. EONET curates ~2×/day. 200 + freshness:stale + empty list when EONET is down.' },

    // Earth Volcanoes (volcanoes.html + the EarthView volcano layer). The
    // CATALOGUE is static (data/volcanoes/volcanoes-catalog.json, GVP lists of
    // 22 Mar 2026); this is the LIVE half — what is erupting / elevated today.
    { id: 'volcano-activity',   label: 'Volcano activity (USGS HANS + EONET)',
      endpoint: '/api/volcanoes/activity',
      category: 'environment', upstream: 'USGS HANS · NASA EONET',
      cadence_s: 43_200, prewarm: 'medium',
      warnAgeS:  24 * 3600, critAgeS: 72 * 3600,
      notes: 'Elevated US volcanoes (USGS HANS, joined to GVP by volcano number) + open global volcano events (EONET, joined by position client-side — js/volcano-engine.js matchActivity). BOTH SCHEMAS UNVERIFIED (egress-blocked at build time): HANS fields resolve from candidate lists and the route self-reports sources.usgs_hans.field_map / unmapped — one production request settles them. Either source down ⇒ 200 + freshness:stale + reasons (partial list).' },

    // Glacier Watch (glacier-watch.html). The ARCHIVE is static (data/glaciers/*, the
    // ITS_LIVE + WGMS + GLO-30 bakes); these are the DAILY halves. Both need ?g=, hence
    // probePath; both answer 200 + freshness:'stale' + reasons on upstream trouble.
    { id: 'glacier-velocity',   label: 'Glacier velocity — daily pairs (NASA ITS_LIVE)',
      endpoint: '/api/glaciers/velocity?g=columbia',
      probePath: '/api/glaciers/velocity?g=columbia&max=1',
      category: 'cryosphere', upstream: 'NASA ITS_LIVE (its-live-data S3)',
      cadence_s: 86_400, prewarm: 'cold', probeTimeoutMs: 30_000, freshnessExempt: true,
      warnAgeS: 2 * 86_400, critAgeS: 7 * 86_400,
      notes: 'Image pairs published since the committed bake, read whole with the vendored jsfive and sampled at the bake\'s flowline points (js/glacier-pairs.js). Node runtime, dual-mode export. Listing failure ⇒ 200 + freshness:stale. Pairs land every few days per glacier; source latency is the pair span + processing (weeks).' },
    { id: 'glacier-stations',   label: 'Glacier outlet gauges + SNOTEL',
      endpoint: '/api/glaciers/stations?g=gulkana',
      probePath: '/api/glaciers/stations?g=gulkana',
      category: 'cryosphere', upstream: 'USGS NWIS · NRCS AWDB',
      cadence_s: 3600, prewarm: 'cold', freshnessExempt: true,
      warnAgeS: 6 * 3600, critAgeS: 48 * 3600,
      notes: 'USGS discharge on glacier outlet streams + nearest SNOTEL SWE. BOTH SCHEMAS UNVERIFIED (egress-blocked at build time): gauge numbers are candidate lists and fields resolve from candidate lists; the route self-reports gauge_used / tried / field_map / unmapped. One production request settles them.' },

    // ── Ocean · NOAA CO-OPS / NDBC (earth.html station layers) ─────────────
    // Registered 2026-10-26 (EARTHVIEW_LOD_UX_PLAN.md Phase 0.8) — the three
    // routes had been live since 2026-08 and never monitored, the exact gap
    // this file's header warns about. Each answers 200 + freshness:'stale'
    // with flagged reference markers when NOAA is unreachable (never a 503),
    // so status.html scores amber, not red. The bare endpoints 400 by design
    // (they need ?lat&lon or ?station), hence probePath; the catalogues carry
    // no top-level timestamp, hence freshnessExempt — `freshness` is the signal.
    { id: 'ocean-tides',        label: 'Tide gauges (CO-OPS)',
      endpoint: '/api/ocean/tides',
      probePath: '/api/ocean/tides?mode=stations',
      category: 'ocean', upstream: 'NOAA CO-OPS',
      cadence_s: 360,   prewarm: 'cold', freshnessExempt: true,
      warnAgeS:  3600, critAgeS: 6 * 3600,
      notes: 'Station catalogue (daily-cached) + nearest-gauge water level / predictions per point. freshness:stale = NOAA unreachable, reference markers served.' },

    { id: 'ocean-buoys',        label: 'Marine buoys (NDBC)',
      endpoint: '/api/ocean/buoys',
      probePath: '/api/ocean/buoys?mode=stations',
      category: 'ocean', upstream: 'NOAA NDBC latest_obs',
      cadence_s: 3_600, prewarm: 'cold', freshnessExempt: true,
      warnAgeS:  2 * 3600, critAgeS: 6 * 3600,
      notes: 'One ~1 MB latest_obs.txt parsed per request (CDN 5 min). freshness:stale = NDBC unreachable, reference markers served.' },

    { id: 'ocean-dart',         label: 'DART tsunameters (NDBC)',
      endpoint: '/api/ocean/dart',
      probePath: '/api/ocean/dart?mode=stations',
      category: 'ocean', upstream: 'NOAA NDBC DART',
      cadence_s: 3_600, prewarm: 'cold', freshnessExempt: true,
      warnAgeS:  2 * 3600, critAgeS: 12 * 3600,
      notes: 'Active-station catalogue + time-addressable water-column history. Observations only — a DART trigger is not a tsunami warning. freshness:stale = NDBC unreachable.' },

    // Month-ahead drivers for js/month-outlook.js. Both global scalars; a
    // both-down answer is 200 + freshness:'stale' with null indices.
    { id: 'enso-mjo',           label: 'ENSO (ONI) + MJO (RMM)',
      endpoint: '/api/weather/enso-mjo',
      category: 'atmosphere', upstream: 'NOAA CPC + BoM',
      cadence_s: 86_400, prewarm: 'cold', freshnessExempt: true,
      warnAgeS:  36 * 3600, critAgeS: 72 * 3600,
      notes: 'ENSO monthly, MJO daily; 6 h CDN cache, one global entry. `partial:true` when one source is down; freshness:stale when both are.' },

    // ── Planetary · Mars (mars.html) ───────────────────────────────────────
    // All three answer 200 even when their upstream is down, because the page
    // has a working fallback for each and a 5xx would be indistinguishable
    // from "the site is broken" to a client whose fallback is a static file.
    // They therefore signal degradation with a top-level `freshness: 'stale'`,
    // which _rtProxyHealth() already understands — a row here going amber means
    // "serving the fallback", not "endpoint down". See data/mars/SOURCES.md.

    // Only genuinely live Mars feed. JPL Horizons has never been retired and
    // is not DEMO_KEY rate-limited, unlike every NASA rover endpoint below.
    { id: 'mars-ephemeris',     label: 'Mars geometry (Ls, light time)',
      endpoint: '/api/mars/ephemeris',
      category: 'planetary', upstream: 'JPL Horizons',
      cadence_s: 1_800, prewarm: 'medium', probeTimeoutMs: 24_000,
      warnAgeS:  90 * 60, critAgeS: 6 * 3600,
      notes: 'Amber = fell back to the analytic mean-motion Ls model (~11° error near solstices). Horizons queries can take 20 s cold, hence the raised probe timeout.' },

    // Live rover position. Amber here means the globe is drawing the bundled
    // snapshot in data/mars/perseverance-route.json instead of live MMGIS.
    { id: 'mars-route',         label: 'Perseverance traverse (MMGIS)',
      endpoint: '/api/mars/route',
      category: 'planetary', upstream: 'NASA MMGIS · M20 waypoints',
      cadence_s: 3_600, prewarm: 'medium', probeTimeoutMs: 16_000,
      warnAgeS:  3 * 3600, critAgeS: 12 * 3600,
      notes: 'Amber = serving the bundled route snapshot. MMGIS publishes ≤1 localization per sol (24h 39m).' },

    // EXPECT THIS ROW TO BE AMBER. The mars.nasa.gov RSS rover-weather
    // endpoints have been frozen or intermittent since 2024 and InSight ended
    // in Dec 2022; the adapter itself is healthy, its upstreams are not. The
    // `sources[]` array in the response names which one failed and why.
    { id: 'mars-weather',       label: 'Mars surface weather (MEDA/REMS)',
      endpoint: '/api/mars/weather',
      category: 'planetary', upstream: 'NASA MEDA · REMS · InSight',
      cadence_s: 3_600, prewarm: 'medium', probeTimeoutMs: 16_000,
      warnAgeS:  3 * 3600, critAgeS: 12 * 3600,
      notes: 'Amber is the expected steady state: NASA rover daily-summary feeds are frozen/retired, so the page serves a bundled MEDA snapshot and labels it historical.' },
    { id: 'mars-tiles',         label: 'Mars surface tiles (Trek WMTS)',
      endpoint: '/api/mars/tiles',
      category: 'planetary', upstream: 'NASA Solar System Treks',
      cadence_s: 86_400, prewarm: 'cold', probeTimeoutMs: 20_000,
      warnAgeS: 24 * 3600, critAgeS: 72 * 3600,
      notes: 'Capability probe, not a data feed: the no-coordinate form reports which candidate layer id answered per layer. Amber means at least one of the four mosaics is unreachable and mars.html has fallen back to the bundled 1440x720 Viking texture for it. The tiles themselves are archival and cached immutable for a year.' },

    { id: 'mercury-tiles',      label: 'Mercury close-up tiles (USGS MESSENGER COGs)',
      endpoint: '/api/mercury/tile',
      category: 'planetary', upstream: 'USGS Astrogeology bucket (asc-pds-services)',
      cadence_s: 86_400, prewarm: null, probeTimeoutMs: 20_000,
      warnAgeS: 24 * 3600, critAgeS: 72 * 3600,
      notes: 'Capability probe, not a data feed: the no-coordinate form opens both cloud-optimised files (the USGS DEM v2 COG and the tiled MDIS LOI mosaic) and reports their levels. Amber = a file did not open; mercury.html then draws its baked 5.3 km map under the camera and its readout says the close-up is unavailable. MESSENGER ended in 2015: tiles are archival and cached immutable for a year.' },

    // ── Small bodies · NEOs (solar-system.html) ────────────────────────────
    // Both answer 200 with `freshness:'stale'` when JPL is down (the page shows
    // "feed down", never a stale population). The SBDB / CAD / Sentry /
    // Fireball schemas are UNVERIFIED (egress-blocked at build time): each
    // route self-reports `field_map` / `unmapped` per source — one production
    // request settles them. See api/_lib/neo-sources.js.
    { id: 'neo-catalog',        label: 'NEO catalogue (SBDB elements)',
      endpoint: '/api/neo/catalog',
      probePath: '/api/neo/catalog?tier=pha',
      category: 'small-bodies', upstream: 'JPL SBDB query API',
      cadence_s: 86_400, prewarm: 'cold', probeTimeoutMs: 28_000,
      warnAgeS: 36 * 3600, critAgeS: 5 * 86_400,
      notes: 'Osculating elements for the whole NEO population, tiered pha|bright|all (~2.5k / ~12k / ~38k rows). The prewarm/probe hits the small PHA tier; the browser climbs the ladder itself. Amber = asteroid query failed (comets/interstellar may still be present). The full-population query is the largest upstream body in the stack (~6 MB from JPL), hence the raised timeout.' },

    { id: 'neo-watch',          label: 'NEO watch (CAD · Sentry · fireballs)',
      endpoint: '/api/neo/watch',
      category: 'small-bodies', upstream: 'JPL SSD cad.api · sentry.api · fireball.api',
      cadence_s: 3_600, prewarm: 'medium', probeTimeoutMs: 20_000,
      warnAgeS: 3 * 3600, critAgeS: 12 * 3600,
      notes: 'Close approaches 7 d back → 60 d ahead inside 0.05 AU, the Sentry risk list (top 40 by Palermo scale), last 20 fireballs. Only the CAD table decides freshness; `sources.*` says which of the three failed.' },

    { id: 'trojans-catalog',    label: 'Jupiter Trojans (SBDB TJN + Horizons)',
      endpoint: '/api/trojans/catalog',
      category: 'small-bodies', upstream: 'JPL SBDB query API · JPL Horizons',
      cadence_s: 86_400, prewarm: 'cold', probeTimeoutMs: 30_000,
      warnAgeS: 36 * 3600, critAgeS: 5 * 86_400,
      notes: 'Every SBDB orbit-class TJN object (~15–20k rows, full-precision elements) plus Jupiter and Saturn state vectors from Horizons at the catalogue epoch — the inputs js/trojan-dynamics.js needs for resonant angles and libration. Amber = population failed OR Jupiter vector missing (`degraded_reason` says which). `precision` reads `default` if JPL refused full-prec; `sources.sbdb.field_map` is the schema self-report. Sequential SBDB → Horizons, hence the long probe timeout.' },

    { id: 'trojans-proper',     label: 'Jupiter Trojans — AstDyS proper elements',
      endpoint: '/api/trojans/proper',
      category: 'small-bodies', upstream: 'AstDyS (newton.spacedys.com / hamilton.dm.unipi.it)',
      cadence_s: 7 * 86_400, prewarm: 'cold', probeTimeoutMs: 20_000,
      warnAgeS: 10 * 86_400, critAgeS: 30 * 86_400,
      notes: 'Synthetic proper elements (libration amplitude, e_p, sin I_p, frequencies) — the external validation set for our frequency-analysed D_p. File path + layout are CANDIDATES (egress-blocked at build time): `?meta=1` probes every candidate; `source_url`, `field_map`, `lib_unit` self-report. Amber = no candidate answered with data.' },
    // ── Security · post-quantum TLS (POST_QUANTUM_DATABASE_PLAN.md P0) ─────
    // Computed at request time (a handshake per js/crypto-inventory.js
    // channel FROM our functions), so age means nothing: freshnessExempt.
    // A channel the inventory records as hybrid that reads classical sets
    // freshness:'stale' + reasons pq_regressed:<id>. Cold probe can take
    // two 8 s timeouts on an unreachable host, hence the long probe timeout.
    { id: 'pq-tls',             label: 'Post-quantum TLS (from Vercel)',
      endpoint: '/api/security/pq-tls',
      category: 'security', upstream: 'TLS handshakes to Supabase / R2 / Stripe / Resend',
      cadence_s: 6 * 3600, prewarm: null,
      warnAgeS: 2 * 86_400, critAgeS: 4 * 86_400,
      probeTimeoutMs: 25_000, freshnessExempt: true,
      notes: 'freshness:stale = a hybrid (X25519MLKEM768) channel fell back to classical key exchange.' },
];

/**
 * Convenience filters for cron jobs and the status page.
 */
export const HOT_PIPELINES    = PIPELINES.filter(p => p.prewarm === 'hot');
export const MEDIUM_PIPELINES = PIPELINES.filter(p => p.prewarm === 'medium');
export const COLD_PIPELINES   = PIPELINES.filter(p => p.prewarm === 'cold');

export const CATEGORIES = [
    { id: 'space-weather', label: 'Space Weather · live'  },
    { id: 'atmosphere',    label: 'Atmosphere · DSMC + GFS' },
    { id: 'events',        label: 'Solar/Geomag Events'   },
    { id: 'weather',       label: 'Terrestrial Weather'   },
    { id: 'orbital',       label: 'Orbital · TLE / Launches' },
    { id: 'environment',   label: 'Environment · Air, Fire & Volcanoes' },
    { id: 'ocean',         label: 'Ocean · Tides / Buoys / DART' },
    { id: 'cryosphere',    label: 'Cryosphere · Glaciers & snow' },
    { id: 'planetary',     label: 'Planetary · Mars'      },
    { id: 'small-bodies',  label: 'Small Bodies · NEOs / Comets' },
    { id: 'security',      label: 'Security · post-quantum TLS' },
];

export function pipelinesByCategory(catId) {
    return PIPELINES.filter(p => p.category === catId);
}

/**
 * HEARTBEAT_PIPELINES — cadence-aware staleness thresholds for every row in
 * the Supabase `pipeline_heartbeat` table. Shared by status.html and
 * admin.html so both UIs agree on what "healthy" means.
 *
 * warnMin / critMin are MINUTES since last_success_at. Each is derived from
 * the pipeline's actual schedule (vercel.json crons + Supabase pg_cron):
 * warn ≈ one missed run + margin, crit ≈ several missed runs. Before this
 * list existed, everything not named solar_wind/weather_grid fell into a
 * 15 m/60 m default — which flagged the 6-hourly aurora outlook and the
 * daily/weekly synthetic-auth journeys "critical" while they were running
 * exactly on schedule.
 *
 * A heartbeat row NOT listed here still renders (with the conservative
 * 15 m/60 m default) — that's deliberate: a new pipeline shows up
 * amber/red until someone registers its cadence, which is the prompt to
 * add it.
 */
export const HEARTBEAT_PIPELINES = [
    // vercel.json: * * * * * (every minute)
    { key: 'solar_wind',              label: 'Solar Wind',              warnMin: 5,      critMin: 60 },
    // vercel.json: 0 * * * * (hourly). primarySource: see isFallbackSource.
    { key: 'weather_grid',            label: 'Weather Grid',            warnMin: 75,     critMin: 180,
      primarySource: 'open-meteo' },
    // vercel.json: */10 * * * *
    { key: 'sync_dataset',            label: 'Sync Dataset (SW⇄geomag)',warnMin: 25,     critMin: 60 },
    // Supabase pg_cron omni_hourly_refresh: 0 * * * * (CDAWeb HAPI)
    { key: 'omni_hourly',             label: 'OMNI hourly (CDAWeb)',    warnMin: 75,     critMin: 240 },
    // vercel.json: 0 */6 * * *
    { key: 'aurora_outlook',          label: 'Aurora 30-day Outlook',   warnMin: 7 * 60, critMin: 25 * 60 },
    // vercel.json: */30 * * * *
    { key: 'refresh_saved_locations', label: 'Saved-Location Prewarm',  warnMin: 45,     critMin: 120 },
    // vercel.json: 30 12 * * * (daily)
    { key: 'synthetic_auth_daily',    label: 'Synthetic Auth (daily)',  warnMin: 25 * 60, critMin: 49 * 60 },
    // vercel.json: 40 12 * * 1 (weekly, Monday)
    { key: 'synthetic_auth_weekly',   label: 'Synthetic Auth (weekly)', warnMin: 8 * 1440, critMin: 15 * 1440 },
    // vercel.json: 40 * * * * — copies weather frames + sealed dataset days to
    // R2 and runs the archive-gated trims (SUPABASE_OFFLOAD_PLAN.md B/C). Red
    // with 'r2_not_configured' means the R2_* secrets are missing on Vercel —
    // the site is unaffected, Postgres simply does not shrink.
    { key: 'r2_archive',              label: 'R2 Archive Sweep',        warnMin: 130,    critMin: 360 },
    // vercel.json: 20 */6 * * * — api/cron/bz-archive.js: per-spacecraft L1 + GOES
    // magnetometer minutes to R2, one object per UTC day. A PARTIAL run (one feed
    // down) records a failure then a success, so the reason is kept.
    { key: 'bz_archive',              label: 'Bz Minute Archive (R2)',  warnMin: 7.5 * 60, critMin: 13 * 60 },
    // vercel.json: 5 3 * * * (daily) — the 30-day percentile pass from R2
    // (Phase A2). 'skipped:coverage n/N' is expected until the archive holds
    // a full window; the pg_cron SQL pass covers the stats until then.
    { key: 'weather_cell_stats',      label: 'Weather Cell Stats (R2)', warnMin: 26 * 60, critMin: 50 * 60 },
    // vercel.json: 30 6 * * * (daily) — api/cron/validation-rerun.js writes it
    // on EVERY run, quiet or not (js/cme-ledger-status.js; same 26 h / 50 h
    // as LEDGER_FRESH_H / LEDGER_EXPIRED_H, pinned by tests/cme-ledger-status.mjs).
    // last_source is the run's own line: "44 CMEs screened · 2 Earth-relevant · …".
    { key: 'cme_ledger',              label: 'CME Forecast Ledger',     warnMin: 26 * 60, critMin: 50 * 60 },
    // vercel.json: 30 1,13 * * * (12-hourly) — amber after one missed run, red
    // after two. The job crashed before its first heartbeat on every production
    // run until 2026-12-31 and, unlisted here, no page or email said so.
    { key: 'farside_ingest',          label: 'Far-Side Maps (GONG)',    warnMin: 13 * 60, critMin: 26 * 60 },
    // vercel.json: 0 2 * * * (daily) — api/cron/archive-forecasts.js.
    { key: 'forecast_archive',        label: 'Forecast Archive (daily)', warnMin: 26 * 60, critMin: 50 * 60 },
];

/**
 * overduePipelines(rows, nowMs) — registered pipelines whose last success is
 * past their own `critMin` (the line status.html turns red on), or that have
 * no heartbeat row at all. PURE; api/cron/pipeline-watchdog.js emails these.
 *
 * A failure STREAK cannot see a job that dies before it reports: it writes no
 * row, so there is no streak to count. That is how farside_ingest failed twice
 * a day for three months unnoticed.
 *
 *   missing   no row. Not yet an alarm (a pipeline registered an hour ago has
 *             had no run to report); the watchdog opens the row, which starts
 *             the clock below.
 *   overdue   no success for longer than critMin. A row that has NEVER
 *             succeeded is timed from its last failure, i.e. from when it was
 *             opened or last reported; one that keeps failing is the streak's.
 */
export function overduePipelines(rows, nowMs) {
    const byKey = new Map((rows ?? []).map(r => [r.pipeline_name, r]));
    const missing = [], overdue = [];
    for (const spec of HEARTBEAT_PIPELINES) {
        const row = byKey.get(spec.key);
        if (!row) { missing.push(spec); continue; }
        const since = Date.parse(row.last_success_at ?? row.last_failure_at ?? row.updated_at ?? '');
        if (!Number.isFinite(since)) continue;
        const ageMin = Math.round((nowMs - since) / 60_000);
        if (ageMin > spec.critMin) overdue.push({ spec, row, ageMin });
    }
    return { missing, overdue };
}

/**
 * isFallbackSource(pipelineKey, source) — is this pipeline SUCCEEDING on a
 * fallback upstream rather than its primary?
 *
 * A heartbeat that only knows "the last run succeeded" scores a fallback
 * run healthy. weather_grid did exactly that for at least 30 days to
 * 2026-10-05: every frame was the MET Norway safety net ("met-norway:72x36",
 * 648 points at 10 deg, bilinear-upsampled), consecutive_fail stayed 0, and
 * status.html stayed green. That field misses the hottest land point by a
 * median 6.3 K (PLANETARY_TEMPERATURE_LAB_PLAN.md §2 H).
 *
 * A spec opts in with `primarySource`, a prefix of the upstream tag the
 * writer stores (`<src>:<W>x<H>`); 'open-meteo' covers both Open-Meteo
 * attempts, because the gfs_seamless retry is the same grid from a
 * different model, not a coarser field. ONE copy of the rule: status.html,
 * admin.html and /api/weather/grid (freshness: 'stale') all call this.
 *
 * An unknown pipeline, a spec without `primarySource`, or a missing source
 * is NOT a fallback. A legacy row with no tag cannot be proven degraded.
 */
export function isFallbackSource(pipelineKey, source) {
    const spec = HEARTBEAT_PIPELINES.find(p => p.key === pipelineKey);
    if (!spec?.primarySource) return false;
    if (typeof source !== 'string' || source.trim() === '') return false;
    return !source.startsWith(spec.primarySource);
}
