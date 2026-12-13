// flux-rope/dispersion-worker.js — the kink panel's "modes in detail"
// (spec §22), solved off the page's thread: for one (q, τ), every mode's
// dispersion curve (js/flux-rope-stability.js dispersionCurve — an
// eigenvalue per k, ~0.3–0.7 s a mode) and its eigenfunction profile.
// It computes nothing of its own; the page falls back to the same
// functions in time slices when a module Worker is unavailable.
import { dispersionCurve, modeProfiles } from '../flux-rope-stability.js';

self.onmessage = (ev) => {
    const { id, q, tau } = ev.data;
    try {
        const profiles = modeProfiles(q, tau).map((p) => ({ ...p, shape: p.shape ? { r: p.shape.r, xi: p.shape.xi, wavelengthR: p.shape.wavelengthR } : null }));
        const curves = [];
        for (const m of [1, 2, 3]) {
            curves.push(dispersionCurve(m, q, tau));
            self.postMessage({ id, partial: true, curves: [...curves], profiles });
        }
        self.postMessage({ id, done: true, curves, profiles });
    } catch (e) {
        self.postMessage({ id, error: String(e) });
    }
};
