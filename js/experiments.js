/**
 * experiments.js — client-side A/B assignment + persona model + exposure tracking
 *
 * Reuses the existing anon-safe funnel pipeline rather than adding a new
 * telemetry kind or DB migration:
 *
 *     experiments.assign('home_hero')           → 'control' | 'punch'
 *     experiments.persona()                      → 'operator' | …
 *     experiments.track('landing_cta_click', {}) → funnel.step + analytics
 *
 * Every funnel/analytics event emitted through here carries the visitor's
 * persona and the compact map of variant assignments that were *read* on
 * this page, so the existing `landing_view` / `landing_cta_click` stages
 * in supabase-auth-funnel-migration.sql segment by experiment with no
 * schema change. `experiment_exposure` is an extra stage — it still
 * stores, it just won't appear in the ordered funnel-summary RPC.
 *
 * Privacy posture matches auth-funnel.js: no PII, no email, no IP. The
 * visitor id is a random opaque token used only for stable bucketing —
 * it is never joined to identity.
 *
 * Bucketing is deterministic: hash(visitorId + ':' + experimentKey) is
 * stable across sessions, so a returning visitor stays in their variant.
 */

import { funnel } from './auth-funnel.js';
import { analytics } from './analytics.js';

/* ── Persona model ──────────────────────────────────────────────────── */

export const PERSONAS = Object.freeze(['operator', 'educator', 'enthusiast', 'scientist']);
const DEFAULT_PERSONA = 'operator';

/* ── Experiment registry ────────────────────────────────────────────────
 * status:
 *   'running' — bucket visitors across variants by weight
 *   'paused'  — everyone gets the first variant (treated as control)
 * Weights are relative integers; they need not sum to 100.
 * To launch/retire a test, edit only this block.
 * ─────────────────────────────────────────────────────────────────────── */
export const EXPERIMENTS = Object.freeze({
    home_hero: {
        status: 'running',
        variants: [
            { id: 'control', w: 50 },   // informative headline
            { id: 'punch',   w: 50 },   // loss-framed / urgency headline
        ],
    },
    // CONCLUDED 2026-07 — the homepage redesign shipped deliberate hero
    // copy and index.html no longer assigns this experiment. Kept paused
    // (not deleted) so historical exposure/goal rows keep resolving.
    home_headline: {
        status: 'paused',
        variants: [
            { id: 'control', w: 25 },   // "Space-Grade Data. On Demand."
            { id: 'palm',    w: 25 },   // "Space-Grade Data, in your palm"
            { id: 'cosmos',  w: 25 },   // "Hold the cosmos in your hand"
            { id: 'wonder',  w: 25 },   // "Real Physics. Real Data. Real Wonder."
        ],
    },
    // CONCLUDED 2026-07 — same as home_headline: the redesigned index.html
    // ships deliberate sub copy and no longer assigns this experiment.
    home_sub: {
        status: 'paused',
        variants: [
            { id: 'control', w: 50 },
            { id: 'long',    w: 50 },
        ],
    },
    home_cta: {
        status: 'running',
        variants: [
            { id: 'control', w: 50 },   // neutral CTA verb
            { id: 'urgency', w: 50 },   // persona-specific stronger verb
        ],
    },
    // Space-weather dashboard panel arrangement (js/layout-lab.js). Variant
    // layouts live in data/layout-variants/space-weather.json — a null
    // variant means the as-authored DOM. RUNNING since 2026-07-12:
    // control = sim-first (as authored), b = forecast-first reorder.
    // Personal layouts saved from the Customize button always win over the
    // assigned variant. QA-force: ?exp_sw_layout_v1=b.
    sw_layout_v1: {
        status: 'running',
        variants: [
            { id: 'control', w: 50 },   // as-authored panel order (sim-first)
            { id: 'b',       w: 50 },   // forecast-first reorder
        ],
    },
    // Hero background renderer. particles = the light drifting field;
    // constellation = the 3D operational-fleet globe (real Walker shells
    // from constellation-catalog.js + a storm-drag control).
    hero_bg: {
        status: 'running',
        variants: [
            { id: 'particles',     w: 50 },
            { id: 'constellation', w: 50 },
        ],
    },
    // Homepage background carousel. RAN 2026-09-06 → 2026-11-09: control =
    // the live magnetosphere alone, carousel = the same canvas as slide 0
    // plus captured loops of seven simulations cycling BEHIND the hero copy.
    // CONCLUDED 2026-11-09 by owner decision, not by the numbers: the
    // variant's software-rendered captures stretched behind the copy read
    // as "very janky", and a background can only ever be glanced at. The
    // same captures became the SUBJECT of a foreground section — the
    // Simulation Showcase (js/home-showcase.js), every card a funnel CTA
    // (`showcase_<id>`) — and index.html no longer calls assign() for this.
    // Entry kept (paused) so admin.html keeps charting the historical rows.
    home_bg_carousel: {
        status: 'paused',
        variants: [
            { id: 'control',  w: 50 },
            { id: 'carousel', w: 50 },
        ],
    },
    // Homepage launchpad TITLE (index.html #hero h1 + sub). PAUSED 2026-11-25 (ran 2026-11-22 →
    // 2026-11-25, unconcluded — owner retired all three lines; see
    // home_title_v2), owner request: the first screen became a simulation
    // launchpad but kept the 2026-07 winner "Watch space weather happen.
    // Live." — which is also the <title>, the footer tagline and the social
    // card, so the page's biggest line said nothing the tab did not. control
    // = that line; the two challengers say what the launchpad IS. Copy lives
    // in js/home-title-variants.js (ids must match — tests/home-launchpad.mjs
    // gates it). Primary goal = any launchpad CTA click. QA-force:
    // ?exp_home_title=scale|universe|control.
    home_title: {
        status: 'paused',
        variants: [
            { id: 'control',  w: 34 },   // "Watch space weather happen. Live."
            { id: 'scale',    w: 33 },   // "From Earth's core to the cosmic web. Running live."
            { id: 'universe', w: 33 },   // "Step inside the working universe. Every model live."
        ],
    },
    // Homepage launchpad TITLE, v2 (index.html #hero h1 + sub). RUNNING since
    // 2026-11-25: a new id so none of home_title's exposures (old copy) are
    // charted against the new lines. control = the static markup ("Explore
    // the universe as it is right now."); `verbs` leads with what you can do,
    // `real` with the claim that it is live data. Copy in
    // js/home-title-variants.js (ids gated both ways by
    // tests/home-launchpad.mjs). QA-force: ?exp_home_title_v2=verbs|real|control.
    home_title_v2: {
        status: 'paused',
        variants: [
            { id: 'control', w: 34 },   // "Explore the universe as it is right now."
            { id: 'verbs',   w: 33 },   // "Fly to Mars. Chase a solar storm. Free, right now."
            { id: 'real',    w: 33 },   // "The real Sun, Earth and Mars, running live."
        ],
    },
    // Homepage launchpad TITLE, v3 — the "physics you can check" re-brand
    // (2026-12-20, owner decision). PAUSED v2 above unconcluded. control = the
    // new static markup ("Physics you can check."); `explore` = v2's control
    // copy unchanged, so the chart answers "did the re-brand cost clicks?".
    // Copy in js/home-title-variants.js. QA-force: ?exp_home_title_v3=explore|control.
    home_title_v3: {
        status: 'running',
        variants: [
            { id: 'control', w: 50 },   // "Physics you can check."
            { id: 'explore', w: 50 },   // "Explore the universe as it is right now." (v2 control)
        ],
    },
    // CONCLUDED 2026-07 — the redesign shipped in place as index.html and
    // the middleware 50/50 split was retired (`/` always serves index.html;
    // middleware.js keeps only host canonicalization). No page calls
    // assign('home_redesign') anymore — do NOT re-add one: the cookie
    // mapping below would record stale pp_home_v=v2 exposures against a
    // page that no longer varies. Entry kept (with cookie/cookieMap, for
    // documentation) so admin.html's loadExperimentAB() keeps charting the
    // historical rows.
    home_redesign: {
        status: 'paused',
        cookie: 'pp_home_v',
        cookieMap: { index: 'control', v2: 'redesign' },
        variants: [
            { id: 'control',  w: 50 },   // legacy index.html
            { id: 'redesign', w: 50 },   // home-v2.html
        ],
    },
});

/* ── Goals registry ─────────────────────────────────────────────────────
 * Per-experiment conversion goals the admin dashboard charts. The first
 * goal is the primary lift metric; the rest are guardrail / secondary.
 *
 * Each entry is the event_name actually emitted somewhere in the app via
 * `experiments.track()` / `analytics.event()` / `funnel.step()` — so adding
 * a new goal here is *only* a UI registration, the underlying event must
 * already fire. Stages that double as funnel steps (landing_cta_click,
 * signup_succeeded) work out of the box because experiments.track() routes
 * through both client_telemetry and analytics_events.
 *
 * To launch a new goal: emit the event from app code, then add it here.
 * ─────────────────────────────────────────────────────────────────────── */
export const EXPERIMENT_GOALS = Object.freeze({
    home_hero: [
        { stage: 'landing_cta_click',  label: 'CTA click (primary)' },
        { stage: 'signup_succeeded',   label: 'Signup' },
    ],
    home_headline: [
        { stage: 'landing_cta_click',  label: 'CTA click (primary)' },
        { stage: 'scroll_depth',       label: 'Scroll past hero' },
        { stage: 'signup_succeeded',   label: 'Signup' },
    ],
    home_sub: [
        { stage: 'landing_cta_click',  label: 'CTA click (primary)' },
        { stage: 'scroll_depth',       label: 'Scroll past hero' },
        { stage: 'signup_succeeded',   label: 'Signup' },
    ],
    home_cta: [
        { stage: 'landing_cta_click',  label: 'CTA click (primary)' },
        { stage: 'signup_succeeded',   label: 'Signup' },
    ],
    hero_bg: [
        { stage: 'landing_cta_click',  label: 'CTA click (primary)' },
        { stage: 'scroll_depth',       label: 'Scroll past hero' },
    ],
    home_redesign: [
        { stage: 'landing_cta_click',  label: 'CTA click (primary)' },
        { stage: 'signup_succeeded',   label: 'Signup' },
    ],
    sw_layout_v1: [
        { stage: 'sw_panel_interact',  label: 'Panel interaction (primary)' },
        { stage: 'sw_dwell_60s',       label: 'Dwelled 60 s' },
    ],
    home_title: [
        { stage: 'landing_cta_click',  label: 'Launchpad CTA click (primary)' },
        { stage: 'scroll_depth',       label: 'Scroll past first screen' },
        { stage: 'signup_succeeded',   label: 'Signup' },
    ],
    home_title_v2: [
        { stage: 'landing_cta_click',  label: 'Launchpad CTA click (primary)' },
        { stage: 'signup_succeeded',   label: 'Signup' },
        { stage: 'scroll_depth',       label: 'Scroll past first screen' },
    ],
    home_title_v3: [
        { stage: 'landing_cta_click',  label: 'Launchpad CTA click (primary)' },
        { stage: 'signup_succeeded',   label: 'Signup' },
        { stage: 'scroll_depth',       label: 'Scroll past first screen' },
    ],
    home_bg_carousel: [
        { stage: 'landing_cta_click',  label: 'CTA click (primary)' },
        { stage: 'scroll_depth',       label: 'Scroll past hero' },
        { stage: 'signup_succeeded',   label: 'Signup' },
    ],
});

/* ── Storage keys ───────────────────────────────────────────────────── */
const VID_KEY      = 'pp_vid';            // localStorage — stable visitor id
const PERSONA_KEY  = 'pp_persona';        // localStorage — sticky persona
const FORCE_KEY    = 'pp_exp_force';      // localStorage — QA variant overrides
const SEEN_KEY     = 'pp_exp_seen';       // sessionStorage — exposure dedup

/* ── Utilities ──────────────────────────────────────────────────────── */

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

function cookieGet(name) {
    try {
        const esc = name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1');
        const m = document.cookie.match(new RegExp('(?:^|; )' + esc + '=([^;]*)'));
        return m ? decodeURIComponent(m[1]) : null;
    } catch { return null; }
}

function makeId() {
    try { if (crypto?.randomUUID) return crypto.randomUUID(); } catch {}
    return 'v_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function visitorId() {
    let id = lsGet(VID_KEY);
    if (id) return id;
    id = makeId();
    lsSet(VID_KEY, id);
    return id;
}

// cyrb53 — small, well-distributed string hash. Good enough for bucketing.
function hash53(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function bucket(visitor, key) {
    return hash53(visitor + ':' + key) % 10000 / 100;   // [0, 100)
}

function readForces() {
    try { return JSON.parse(lsGet(FORCE_KEY) || '{}') || {}; } catch { return {}; }
}

// `?exp_<key>=<variant>` forces a variant and persists it for QA so a
// reload (or a deep link shared with a teammate) keeps the same view.
function captureUrlForces() {
    let params;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const forces = readForces();
    let changed = false;
    for (const [k, v] of params.entries()) {
        if (!k.startsWith('exp_')) continue;
        const key = k.slice(4);
        if (EXPERIMENTS[key] && EXPERIMENTS[key].variants.some(x => x.id === v)) {
            forces[key] = v;
            changed = true;
        }
    }
    if (changed) lsSet(FORCE_KEY, JSON.stringify(forces));
}

function pickVariant(key) {
    const exp = EXPERIMENTS[key];
    if (!exp) return null;
    const variants = exp.variants;
    const forced = readForces()[key];
    if (forced && variants.some(v => v.id === forced)) return forced;
    // Server-pinned assignment (e.g. middleware-decided page split). The
    // cookie is authoritative so the served page and the recorded variant
    // stay in lockstep; we only fall through to hashing if it's absent.
    if (exp.cookie) {
        const raw = cookieGet(exp.cookie);
        const mapped = raw && exp.cookieMap ? exp.cookieMap[raw] : raw;
        if (mapped && variants.some(v => v.id === mapped)) return mapped;
    }
    if (exp.status !== 'running') return variants[0].id;
    const point = bucket(visitorId(), key);
    const total = variants.reduce((s, v) => s + (v.w || 0), 0) || 1;
    let acc = 0;
    for (const v of variants) {
        acc += (v.w || 0) / total * 100;
        if (point < acc) return v.id;
    }
    return variants[variants.length - 1].id;
}

/* ── Persona ────────────────────────────────────────────────────────── */

function resolvePersona() {
    try {
        const q = new URLSearchParams(window.location.search).get('persona');
        if (q && PERSONAS.includes(q)) { lsSet(PERSONA_KEY, q); return q; }
    } catch {}
    const saved = lsGet(PERSONA_KEY);
    return PERSONAS.includes(saved) ? saved : DEFAULT_PERSONA;
}

/* ── Exposure dedup (per tab/session, per experiment) ────────────────── */

function seenSet() {
    try { return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]')); }
    catch { return new Set(); }
}
function markSeen(key) {
    try {
        const s = seenSet(); s.add(key);
        sessionStorage.setItem(SEEN_KEY, JSON.stringify([...s]));
    } catch {}
}

class Experiments {
    constructor() {
        captureUrlForces();
        this._persona     = resolvePersona();
        this._assignments = {};   // key → variant, populated lazily by assign()
    }

    visitorId() { return visitorId(); }

    /** Persona for this visitor (URL `?persona=` wins, then sticky, then operator). */
    persona() { return this._persona; }

    /** Explicit persona switch (self-select pill / nav). Persists + logs. */
    setPersona(p) {
        if (!PERSONAS.includes(p) || p === this._persona) return this._persona;
        const from = this._persona;
        this._persona = p;
        lsSet(PERSONA_KEY, p);
        this.track('landing_persona_switch', { from, to: p });
        try {
            window.dispatchEvent(new CustomEvent('pp-persona-changed', { detail: { from, to: p } }));
        } catch {}
        return p;
    }

    /**
     * Resolve (and lazily expose) the variant for an experiment. The first
     * time a key is assigned on a page an `experiment_exposure` funnel
     * stage fires — deduped per session so a re-render doesn't double-count.
     */
    assign(key) {
        if (this._assignments[key]) return this._assignments[key];
        const variant = pickVariant(key) || 'control';
        this._assignments[key] = variant;
        if (!seenSet().has(key)) {
            markSeen(key);
            // visitor_id is the stable localStorage UUID. Including it on
            // the exposure event is what enables cross-day retention
            // queries — the admin retention RPC groups returns by this id.
            // Privacy posture is unchanged: pp_vid is a random opaque
            // token that has always existed client-side and is never
            // joined to identity.
            const vid = visitorId();
            funnel.step('experiment_exposure', {
                experiment: key,
                variant,
                persona: this._persona,
                visitor_id: vid,
            });
            this._mirror('experiment_exposure', { experiment: key, variant, visitor_id: vid });
        }
        return variant;
    }

    /** Alias — reads/assigns a variant without implying it's a one-shot. */
    variant(key) { return this.assign(key); }

    /** Compact { key: variant } map of everything assigned on this page. */
    assignments() { return { ...this._assignments }; }

    /**
     * Conversion / interaction event. Routes through the anon-safe funnel
     * (canonical stages like `landing_cta_click` segment automatically by
     * the attached persona + exp map) and mirrors to consent-gated GA4 /
     * Supabase analytics when available.
     */
    track(stage, props = {}) {
        const meta = { persona: this._persona, exp: this.assignments(), ...props };
        try { funnel.step(stage, meta); } catch {}
        this._mirror(stage, props);
    }

    // Consent-gated mirror — analytics.event() itself buffers/drops based
    // on window.ppConsent, so we never gate here. GA4 can't segment on a
    // nested object, so the assignments map is also flattened to scalar
    // `exp_<key>` params (registerable as GA4 custom dimensions). The rich
    // `exp` object is kept for Supabase analytics_events (arbitrary JSON).
    _mirror(name, props) {
        try {
            const exp = this.assignments();
            const flat = {};
            for (const k in exp) flat['exp_' + k] = exp[k];
            analytics.event(name, {
                persona: this._persona,
                exp,
                ...flat,
                ...props,
            });
        } catch {}
    }
}

export const experiments = new Experiments();

// Expose for classic (non-module) inline scripts.
try {
    if (typeof window !== 'undefined') window.ppExperiments = experiments;
} catch {}
