/**
 * EarthView opens folded (owner layout, 2026-12-27: tests/earth-start-view.spec.js):
 * one menu at the left with five tabs. A spec about what is INSIDE
 * opens it the way a returning reader's browser would: from the page's own
 * remembered state, before the first load.
 *   layers  the menu open on the Map tab        card  …on the Forecast tab        tab  …on any other by name
 */
export async function rememberOpen(page, { layers = false, card = false, timeline = false, tab = null } = {}) {
    await page.addInitScript(([layers, card, timeline, tab]) => {
        if (sessionStorage.getItem('__panelsSeeded')) return;      // once: a reload keeps what the test did
        sessionStorage.setItem('__panelsSeeded', '1');
        localStorage.setItem('ev-layout', '4');
        if (layers || card || tab) {
            localStorage.setItem('earth-panel-min-layer-panel', '0');
            localStorage.setItem('ev-menu-tab', tab ?? (card ? 'forecast' : 'map'));
        }
        if (timeline) localStorage.setItem('ev-timebar-open', '1');
    }, [layers, card, timeline, tab]);
}

/** Set a layer's own switch, wherever the menu keeps it (its clicks are tests/earth-menu.spec.js's subject). */
export async function setLayer(page, id, on = true) {
    await page.evaluate(([id, on]) => {
        const el = document.getElementById(id);
        if (el.checked !== on) { el.checked = on; el.dispatchEvent(new Event('change', { bubbles: true })); }
    }, [id, on]);
}
