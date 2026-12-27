/**
 * EarthView opens folded (owner layout, 2026-12-27: tests/earth-start-view.spec.js).
 * A spec about what is INSIDE a panel opens it the way a returning reader's
 * browser would: from the page's own remembered state, before the first load.
 */
export async function rememberOpen(page, { layers = false, card = false, timeline = false } = {}) {
    await page.addInitScript(([layers, card, timeline]) => {
        if (sessionStorage.getItem('__panelsSeeded')) return;      // once: a reload keeps what the test did
        sessionStorage.setItem('__panelsSeeded', '1');
        localStorage.setItem('ev-layout', '2');
        if (layers) localStorage.setItem('earth-panel-min-layer-panel', '0');
        if (card) localStorage.setItem('ev_verdict_collapsed', '0');
        if (timeline) localStorage.setItem('ev-timebar-open', '1');
    }, [layers, card, timeline]);
}
