/**
 * cookie-consent.js — opt-in consent banner for Parkers Physics App
 *
 * Default posture (GDPR/UK GDPR safe): non-essential categories OFF until the
 * user accepts. Honors Global Privacy Control (GPC) as a refusal signal for
 * functional + analytics. Banner is self-mounting on DOMContentLoaded.
 *
 * Public API on window:
 *   window.ppConsent.get()      → { strict, functional, analytics, ts, version }
 *   window.ppConsent.has(cat)   → boolean
 *   window.ppConsent.open()     → opens the settings modal
 *   window.ppConsent.set(part)  → merge-update consent state
 *   window.ppConsent.clear()    → forget consent (re-shows banner)
 *
 * Custom events dispatched on window:
 *   'pp-consent-changed' { detail: <state> } — fired whenever consent updates
 *
 * Custom events listened for on window:
 *   'open-cookie-settings' — opens the modal (used by footer link)
 */

const STORAGE_KEY = 'pp_consent_v1';
const BANNER_VERSION = 1;

const DEFAULT_STATE = Object.freeze({
    strict: true,        // always on, immutable
    functional: false,
    analytics: false,
    ts: null,
    version: BANNER_VERSION,
});

// ── Storage ──────────────────────────────────────────────────────────────────

function _read() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.version !== BANNER_VERSION) return null;
        return parsed;
    } catch (e) {
        return null;
    }
}

function _write(state) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
        // Storage may be disabled (private mode, quota, etc.); fail silently.
    }
}

function _gpcRefuses() {
    // navigator.globalPrivacyControl === true means the user signals refusal
    // of selling/sharing and tracking. We honor it for functional+analytics.
    return navigator.globalPrivacyControl === true;
}

// ── Opt-in measurement ───────────────────────────────────────────────────────
// Records consent prompt impressions + decisions so the admin can compute
// the analytics opt-in rate (the correction factor for every consent-gated
// KPI). Goes through telemetry.js, which is anonymous-safe and intentionally
// bypasses consent — measuring the consent decision can't itself require
// consent. Lazy, cached, fire-and-forget: a telemetry failure must never
// affect the banner.
let _telemetryPromise = null;
function _recordConsent(event, meta) {
    try {
        if (!_telemetryPromise) {
            _telemetryPromise = import('./telemetry.js').then(m => m.telemetry).catch(() => null);
        }
        _telemetryPromise.then(t => { try { t?.recordConsent?.(event, meta); } catch (_) {} });
    } catch (_) { /* never throw from a reporter */ }
}

// ── State management ─────────────────────────────────────────────────────────

function getState() {
    const stored = _read();
    if (stored) return { ...DEFAULT_STATE, ...stored, strict: true };
    // No stored consent — return defaults but reflect GPC as a refusal so
    // calling code does not opportunistically enable analytics before banner
    // interaction.
    return { ...DEFAULT_STATE };
}

function setState(partial) {
    const next = {
        ...getState(),
        ...partial,
        strict: true,                      // never overridable
        ts: new Date().toISOString(),
        version: BANNER_VERSION,
    };
    _write(next);
    window.dispatchEvent(new CustomEvent('pp-consent-changed', { detail: next }));
    return next;
}

function clearState() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    window.dispatchEvent(new CustomEvent('pp-consent-changed', { detail: { ...DEFAULT_STATE } }));
}

function hasConsent(category) {
    const s = getState();
    if (category === 'strict') return true;
    return !!s[category];
}

function hasDecided() {
    return _read() !== null;
}

// ── DOM ──────────────────────────────────────────────────────────────────────

let bannerEl = null;
let modalEl = null;

function _injectStyles() {
    if (document.getElementById('pp-consent-styles')) return;
    const style = document.createElement('style');
    style.id = 'pp-consent-styles';
    style.textContent = `
        .pp-consent-banner {
            position: fixed; left: 0; right: 0; bottom: 0;
            z-index: 9000;
            background: rgba(8, 4, 22, .96);
            backdrop-filter: blur(14px);
            border-top: 1px solid rgba(255, 200, 0, .25);
            color: #d8d8e8;
            padding: 1rem 1.25rem;
            box-shadow: 0 -8px 32px rgba(0, 0, 0, .55);
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            font-size: .88rem; line-height: 1.55;
            display: flex; flex-direction: row; align-items: center;
            gap: 1rem; flex-wrap: wrap;
        }
        .pp-consent-banner .pp-consent-text { flex: 1 1 320px; min-width: 280px; }
        .pp-consent-banner .pp-consent-text strong {
            color: #ffd700;
            display: block; font-size: .95rem; margin-bottom: .25rem;
        }
        .pp-consent-banner .pp-consent-text a { color: #a080ff; text-decoration: underline; }
        .pp-consent-banner .pp-consent-actions {
            display: flex; gap: .5rem; flex-wrap: wrap; align-items: center;
        }
        /* Reject and Accept share the same visual weight per CNIL/ICO guidance:
           the data-minimizing choice must be at least as prominent as the
           data-maximizing choice. */
        .pp-consent-btn {
            font: inherit; cursor: pointer; padding: .55rem 1rem;
            border-radius: 6px; border: 1px solid rgba(255,200,0,.35);
            background: rgba(255,200,0,.06); color: #e8e8f4;
            font-weight: 600;
            transition: background .15s, border-color .15s;
            min-width: 150px; text-align: center;
        }
        .pp-consent-btn:hover {
            background: rgba(255,200,0,.14);
            border-color: rgba(255,200,0,.55);
        }
        .pp-consent-btn:focus-visible {
            outline: 2px solid #ffd700; outline-offset: 2px;
        }
        .pp-consent-btn.pp-consent-ghost {
            background: transparent; color: #c0c0d0; font-weight: 400;
            border-color: rgba(255,255,255,.18);
            min-width: 0;
        }
        .pp-consent-btn.pp-consent-ghost:hover {
            color: #fff; border-color: rgba(255,200,0,.4);
            background: rgba(255,255,255,.06);
        }
        @media (max-width: 640px) {
            /* nowrap and the text's own height are load-bearing: as a column the
               320px flex-basis is a HEIGHT, and any page that caps the banner's
               height made it wrap into a second column off the right edge, where
               no button could be pressed (EarthView, 2026-12-11 to 12-28). */
            .pp-consent-banner {
                flex-direction: column; flex-wrap: nowrap; align-items: stretch;
                padding: .7rem .9rem; gap: .55rem; font-size: .78rem; line-height: 1.4;
            }
            .pp-consent-banner .pp-consent-text { flex: 0 0 auto; min-width: 0; }
            .pp-consent-banner .pp-consent-actions { justify-content: stretch; gap: .4rem; flex-wrap: nowrap; }
            .pp-consent-banner .pp-consent-btn { flex: 1 1 auto; min-width: 0; min-height: 40px; padding: .4rem .5rem; text-align: center; }
        }

        .pp-consent-modal-backdrop {
            position: fixed; inset: 0; z-index: 9100;
            background: rgba(2, 1, 8, .72);
            display: flex; align-items: center; justify-content: center;
            padding: 1rem;
        }
        .pp-consent-modal {
            background: linear-gradient(135deg, #14102a 0%, #1f1638 100%);
            border: 1px solid rgba(255,200,0,.22);
            border-radius: 10px;
            box-shadow: 0 20px 60px rgba(0,0,0,.7);
            color: #d8d8e8;
            width: 100%; max-width: 540px;
            max-height: 90vh; overflow-y: auto;
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            font-size: .9rem; line-height: 1.55;
        }
        .pp-consent-modal h2 {
            margin: 0; padding: 1.1rem 1.4rem;
            font-size: 1.1rem;
            background: linear-gradient(45deg, #ffd700, #ff8c00);
            -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text;
            border-bottom: 1px solid rgba(255,200,0,.18);
        }
        .pp-consent-modal-body { padding: 1rem 1.4rem; }
        .pp-consent-modal-body p { margin-bottom: .75rem; color: #b0b0c8; }
        .pp-consent-modal-body a { color: #a080ff; }
        .pp-consent-cat {
            border: 1px solid rgba(255,255,255,.1);
            border-radius: 8px;
            padding: .85rem 1rem;
            margin: .65rem 0;
            background: rgba(255,255,255,.03);
        }
        .pp-consent-cat-head {
            display: flex; align-items: center; justify-content: space-between;
            gap: .75rem; margin-bottom: .35rem;
        }
        .pp-consent-cat-name { font-weight: 600; color: #e8e0c0; font-size: .95rem; }
        .pp-consent-cat-desc { color: #99a; font-size: .82rem; line-height: 1.5; }
        .pp-consent-switch {
            position: relative; width: 38px; height: 22px;
            background: rgba(255,255,255,.12);
            border-radius: 999px; cursor: pointer;
            transition: background .15s;
            flex-shrink: 0;
        }
        .pp-consent-switch::after {
            content: ''; position: absolute; top: 2px; left: 2px;
            width: 18px; height: 18px;
            background: #ddd; border-radius: 50%;
            transition: left .15s, background .15s;
        }
        .pp-consent-switch.on { background: linear-gradient(45deg, #ffd700, #ff8c00); }
        .pp-consent-switch.on::after { left: 18px; background: #fff; }
        .pp-consent-switch.disabled { opacity: .55; cursor: not-allowed; }
        .pp-consent-modal-foot {
            padding: 1rem 1.4rem;
            display: flex; gap: .55rem; justify-content: flex-end; flex-wrap: wrap;
            border-top: 1px solid rgba(255,255,255,.08);
            background: rgba(0,0,0,.25);
        }
        @media (max-width: 480px) {
            .pp-consent-modal-foot { flex-direction: column-reverse; }
            .pp-consent-modal-foot .pp-consent-btn { width: 100%; text-align: center; }
        }

        /* Light theme (white + blue). The --pl-* palette is js/theme-light.css;
           the fallbacks repeat it for EarthView, which goes light WITHOUT that
           file — there "Reject" and "Accept" were white on white until
           2026-12-30 (tests/theme-palette.mjs holds the two equal). */
        html.theme-light .pp-consent-banner {
            background: rgba(255,255,255,.98); color: var(--pl-text-2, #1d3557);
            border-top-color: var(--pl-border, #d6e3f3); box-shadow: 0 -8px 30px rgba(11,31,58,.10);
        }
        html.theme-light .pp-consent-banner .pp-consent-text strong { color: var(--pl-text-1, #0b1f3a); }
        html.theme-light :is(.pp-consent-banner .pp-consent-text a, .pp-consent-modal-body a) { color: var(--pl-blue, #1560d4); }
        html.theme-light .pp-consent-btn { background: var(--pl-btn, #1666dc); border-color: var(--pl-btn, #1666dc); color: #fff; }
        html.theme-light .pp-consent-btn:hover { background: var(--pl-btn-hover, #0f56c0); border-color: var(--pl-btn-hover, #0f56c0); }
        html.theme-light .pp-consent-btn.pp-consent-ghost { background: #fff; color: var(--pl-text-2, #1d3557); border-color: var(--pl-border-strong, #7092c0); }
        html.theme-light .pp-consent-btn.pp-consent-ghost:hover { background: var(--pl-blue-soft, #e7f0fe); color: var(--pl-blue-deep, #0b4aa8); }
        html.theme-light .pp-consent-modal-backdrop { background: rgba(11,31,58,.35); }
        html.theme-light .pp-consent-modal { background: #fff; border-color: var(--pl-border, #d6e3f3); color: var(--pl-text-2, #1d3557); }
        html.theme-light .pp-consent-modal h2 { background: none; -webkit-text-fill-color: currentColor; color: var(--pl-text-1, #0b1f3a); border-bottom-color: var(--pl-border, #d6e3f3); }
        html.theme-light .pp-consent-modal-body p { color: var(--pl-text-3, #3a5679); }
        html.theme-light .pp-consent-cat { border-color: var(--pl-border, #d6e3f3); background: var(--pl-bg-soft, #f3f7fd); }
        html.theme-light .pp-consent-cat-name { color: var(--pl-text-1, #0b1f3a); }
        html.theme-light .pp-consent-cat-desc { color: var(--pl-text-4, #50698b); }
        html.theme-light .pp-consent-switch { background: #c9d6e8; }
        html.theme-light .pp-consent-switch.on { background: var(--pl-btn, #1666dc); }
        html.theme-light .pp-consent-modal-foot { background: var(--pl-bg-soft, #f3f7fd); border-top-color: var(--pl-border, #d6e3f3); }
    `;
    document.head.appendChild(style);
}

function _renderBanner() {
    if (bannerEl) return;
    bannerEl = document.createElement('div');
    bannerEl.className = 'pp-consent-banner';
    bannerEl.setAttribute('role', 'dialog');
    bannerEl.setAttribute('aria-live', 'polite');
    bannerEl.setAttribute('aria-label', 'Cookie consent');
    bannerEl.innerHTML = `
        <div class="pp-consent-text">
            <strong>Your privacy choices</strong>
            We use strictly necessary cookies to run Parkers Physics App. With your consent, we also use
            functional storage for your preferences and usage analytics (including Google Analytics) to improve the service.
            We never use advertising or cross-site tracking. See our
            <a href="/privacy.html#cookies">Privacy Policy</a> &middot;
            <a href="/eula.html">EULA</a>.
        </div>
        <div class="pp-consent-actions">
            <button type="button" class="pp-consent-btn pp-consent-ghost" data-action="customize">Customize</button>
            <button type="button" class="pp-consent-btn" data-action="reject">Reject non-essential</button>
            <button type="button" class="pp-consent-btn" data-action="accept">Accept all</button>
        </div>
    `;
    bannerEl.addEventListener('click', e => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'accept')      _accept(true);
        else if (action === 'reject') _accept(false);
        else if (action === 'customize') _openModal();
    });
    document.body.appendChild(bannerEl);
    _recordConsent('prompt_shown', { gpc: _gpcRefuses() ? 1 : 0 });
}

function _hideBanner() {
    if (!bannerEl) return;
    bannerEl.remove();
    bannerEl = null;
}

function _accept(allCategories) {
    setState({
        functional: !!allCategories,
        analytics:  !!allCategories,
    });
    _recordConsent('decision', {
        analytics:  allCategories ? 1 : 0,
        functional: allCategories ? 1 : 0,
        action:     allCategories ? 'accept_all' : 'reject',
        gpc:        _gpcRefuses() ? 1 : 0,
    });
    _hideBanner();
    _closeModal();
}

function _openModal() {
    if (modalEl) return;
    const state = getState();
    const gpc = _gpcRefuses();

    modalEl = document.createElement('div');
    modalEl.className = 'pp-consent-modal-backdrop';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-label', 'Cookie settings');
    modalEl.innerHTML = `
        <div class="pp-consent-modal" role="document">
            <h2>Cookie &amp; Storage Settings</h2>
            <div class="pp-consent-modal-body">
                <p>
                    Choose which non-essential categories you allow. Strictly necessary cookies and
                    storage are required to operate the service and cannot be disabled.
                </p>
                ${gpc ? `<p style="color:#a080ff">
                    Your browser sends a Global Privacy Control (GPC) signal. We honor it as a refusal
                    of functional and analytics storage by default. You can override it here.
                </p>` : ''}
                <div class="pp-consent-cat">
                    <div class="pp-consent-cat-head">
                        <span class="pp-consent-cat-name">Strictly necessary</span>
                        <span class="pp-consent-switch on disabled" aria-disabled="true" title="Required"></span>
                    </div>
                    <div class="pp-consent-cat-desc">
                        Keeps you signed in, remembers this consent choice, and sends anonymous
                        error and performance reports (no IP, no email). Always on.
                    </div>
                </div>
                <div class="pp-consent-cat" data-cat="functional">
                    <div class="pp-consent-cat-head">
                        <span class="pp-consent-cat-name">Functional</span>
                        <span class="pp-consent-switch ${state.functional ? 'on' : ''}" data-toggle="functional"
                              role="switch" aria-checked="${state.functional ? 'true' : 'false'}"
                              tabindex="0"></span>
                    </div>
                    <div class="pp-consent-cat-desc">
                        Saved UI preferences, simulation parameters, named locations, dashboard layout.
                        Stored in your browser; no remote profile is built.
                    </div>
                </div>
                <div class="pp-consent-cat" data-cat="analytics">
                    <div class="pp-consent-cat-head">
                        <span class="pp-consent-cat-name">Analytics</span>
                        <span class="pp-consent-switch ${state.analytics ? 'on' : ''}" data-toggle="analytics"
                              role="switch" aria-checked="${state.analytics ? 'true' : 'false'}"
                              tabindex="0"></span>
                    </div>
                    <div class="pp-consent-cat-desc">
                        Usage statistics (page views, feature usage) recorded by us and by Google
                        Analytics, used only to improve the service. No advertising, no cross-site tracking.
                    </div>
                </div>
            </div>
            <div class="pp-consent-modal-foot">
                <button type="button" class="pp-consent-btn pp-consent-ghost" data-action="reject">Reject non-essential</button>
                <button type="button" class="pp-consent-btn pp-consent-ghost" data-action="save">Save choices</button>
                <button type="button" class="pp-consent-btn" data-action="accept">Accept all</button>
            </div>
        </div>
    `;

    modalEl.addEventListener('click', e => {
        if (e.target === modalEl) { _closeModal(); return; }
        const sw = e.target.closest('[data-toggle]');
        if (sw && !sw.classList.contains('disabled')) {
            sw.classList.toggle('on');
            sw.setAttribute('aria-checked', sw.classList.contains('on') ? 'true' : 'false');
            return;
        }
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'accept') _accept(true);
        else if (action === 'reject') _accept(false);
        else if (action === 'save') {
            const fn = modalEl.querySelector('[data-toggle="functional"]')?.classList.contains('on');
            const an = modalEl.querySelector('[data-toggle="analytics"]')?.classList.contains('on');
            setState({ functional: !!fn, analytics: !!an });
            _recordConsent('decision', {
                analytics:  an ? 1 : 0,
                functional: fn ? 1 : 0,
                action:     'save',
                gpc:        _gpcRefuses() ? 1 : 0,
            });
            _hideBanner();
            _closeModal();
        }
    });

    modalEl.addEventListener('keydown', e => {
        if (e.key === 'Escape') _closeModal();
        if (e.key === 'Enter' || e.key === ' ') {
            const sw = e.target.closest('[data-toggle]');
            if (sw && !sw.classList.contains('disabled')) {
                e.preventDefault();
                sw.classList.toggle('on');
                sw.setAttribute('aria-checked', sw.classList.contains('on') ? 'true' : 'false');
            }
        }
    });

    document.body.appendChild(modalEl);
    modalEl.querySelector('[data-action="accept"]')?.focus();
}

function _closeModal() {
    if (!modalEl) return;
    modalEl.remove();
    modalEl = null;
}

// ── Bootstrap ────────────────────────────────────────────────────────────────

function _init() {
    _injectStyles();
    if (!hasDecided()) _renderBanner();

    window.addEventListener('open-cookie-settings', _openModal);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _init, { once: true });
} else {
    _init();
}

// ── Public API ───────────────────────────────────────────────────────────────

window.ppConsent = Object.freeze({
    get:   getState,
    has:   hasConsent,
    set:   setState,
    open:  _openModal,
    clear: clearState,
});
