/**
 * ev-menu.js — EarthView's one menu: the forecast for a place, the layers on
 * the globe, storms, space weather and the data behind it (owner layout,
 * 2026-12-27; the last three were panels of their own until 2026-12-30).
 *
 * It computes nothing and owns no layer. Which switch lives where is
 * js/ev-menu-model.js; every checkbox in earth.html keeps the id and listeners
 * it always had, and everything here acts by setting a box and firing its own
 * `change` — so a layer flipped from a link, a test or another module shows up
 * in the menu, and the menu cannot disagree with the globe.
 */
import {
    FILLS, FILL_IDS, GROUPS, ALL_IDS, LOOKS, lookPatch, activeLook, groupOn, groupPatch,
    groupSummary, fillsToClear, drawn, searchMenu,
} from './ev-menu-model.js';

const $ = (id) => document.getElementById(id);
const TAB_KEY = 'ev-menu-tab';

/**
 * @param {object} o
 * @param {HTMLElement} o.panel               #layer-panel
 * @param {boolean} o.forecast                false: no EarthView card on this visit (?verdict=0)
 * @param {{n:string,c:string,lat:number,lon:number}[]} o.cities
 * @param {{id:string,name:string}[]} o.regions
 * @param {() => {city?:string,name?:string,lat:number,lon:number}[]} o.savedPlaces
 * @param {(q:string|object) => Promise<void>} o.goPlace   text (geocoded) or a known place
 * @param {(id:string) => void} o.goRegion
 */
export function mountEvMenu({ panel, forecast = true, cities = [], regions = [], savedPlaces = () => [], goPlace, goRegion }) {
    const api = {};
    const box = Object.fromEntries(ALL_IDS.map((id) => [id, $(id)]));
    const isOn = (id) => !!box[id]?.checked;
    const nameOf = (id) => (panel.querySelector(`label[for="${id}"]`) ?? box[id]?.closest('label'))?.textContent.trim() ?? id;
    const set = (id, on) => {
        const b = box[id];
        if (!b || b.checked === on) return;
        b.checked = on;
        b.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const apply = (patch) => {
        // Off first, so two fills are never on together for a frame.
        for (const [id, on] of Object.entries(patch)) if (!on) set(id, false);
        for (const [id, on] of Object.entries(patch)) if (on) set(id, true);
    };

    // Where the menu ends, for the open time bar beside it (0 once dragged away).
    const app = document.getElementById('app');
    const publishEdge = () => {
        const docked = panel.classList.contains('ev-docked') && !panel.style.left;
        app?.style.setProperty('--ev-menu-r', docked && panel.offsetWidth ? `${panel.offsetLeft + panel.offsetWidth + 12}px` : '0px');
    };
    new ResizeObserver(publishEdge).observe(panel);
    new MutationObserver(publishEdge).observe(panel, { attributes: true, attributeFilter: ['class', 'style'] });
    publishEdge();

    // ── Tabs ────────────────────────────────────────────────────────────────
    const tabs = [...panel.querySelectorAll('#evm-tabs [data-tab]')], body = panel.querySelector('.panel-body');
    let tab = 'forecast';
    const names = tabs.map((t) => t.dataset.tab);
    const showTab = (name, remember = true) => {
        const was = tab;
        tab = names.includes(name) ? name : 'forecast';
        panel.dataset.tab = tab;
        for (const t of tabs) {
            const on = t.dataset.tab === tab;
            t.setAttribute('aria-selected', String(on));
            t.tabIndex = on ? 0 : -1;
            $(t.getAttribute('aria-controls')).hidden = !on;
        }
        if (tab !== was) body.scrollTop = 0;
        if (remember) try { localStorage.setItem(TAB_KEY, tab); } catch { /* this visit only */ }
        api.onTab?.(tab);
    };
    for (const t of tabs) t.addEventListener('click', () => showTab(t.dataset.tab));
    $('evm-tabs').addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        showTab(names[(names.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : names.length - 1)) % names.length]);
        tabs.find((t) => t.dataset.tab === tab).focus();
    });
    let stored = null;
    try { stored = localStorage.getItem(TAB_KEY); } catch { /* private window */ }
    showTab(stored ?? (forecast ? 'forecast' : 'map'), false);

    // ── Drawers ─────────────────────────────────────────────────────────────
    const more = [...panel.querySelectorAll('.evm-more')];
    const drawer = (btn, open) => {
        btn.setAttribute('aria-expanded', String(open));
        $(btn.getAttribute('aria-controls')).hidden = !open;
    };
    for (const b of more) b.addEventListener('click', () => { drawer(b, b.getAttribute('aria-expanded') !== 'true'); sync(); });
    const fillBtn = $('evm-fill-btn'), fillList = $('evm-fills');
    const openFills = (open) => { fillBtn.setAttribute('aria-expanded', String(open)); fillList.hidden = !open; };
    fillBtn.addEventListener('click', () => openFills(fillList.hidden));
    // Picking a colour is the end of picking; the row above now names it.
    fillList.addEventListener('click', (e) => { if (e.target.closest('input, button')) openFills(false); });

    // ── Switches ────────────────────────────────────────────────────────────
    const last = {};                          // what a group had on when its switch was last turned off
    for (const g of GROUPS) {
        panel.querySelector(`[data-g="${g.id}"] .evm-switch`)?.addEventListener('click', () => {
            if (groupOn(g, isOn)) last[g.id] = drawn(g).filter(isOn);
            apply(groupPatch(g, isOn, last[g.id]));
        });
    }
    for (const b of panel.querySelectorAll('#ev-look [data-look]')) b.addEventListener('click', () => { apply(lookPatch(b.dataset.look)); openFills(false); });
    $('evm-natural').addEventListener('click', () => apply(Object.fromEntries(FILL_IDS.map((id) => [id, false]))));

    // One colour at a time — however the box was ticked.
    for (const id of FILL_IDS) box[id]?.addEventListener('change', () => { if (isOn(id)) for (const f of fillsToClear(id, isOn)) set(f, false); });

    const numbers = $('evm-numbers'), rd = [...panel.querySelectorAll('#evm-rd input')];
    const rdStart = rd.map((r) => r.checked);
    numbers.addEventListener('change', () => rd.forEach((r, k) => {
        const on = numbers.checked || rdStart[k];
        if (r.checked !== on) { r.checked = on; r.dispatchEvent(new Event('change', { bubbles: true })); }
    }));

    // ── The menu shows the boxes ────────────────────────────────────────────
    let queued = false;
    const paint = () => {
        queued = false;
        const look = activeLook(isOn);
        for (const b of panel.querySelectorAll('#ev-look [data-look]')) b.setAttribute('aria-pressed', String(b.dataset.look === look));
        for (const g of GROUPS) {
            const at = panel.querySelector(`[data-g="${g.id}"]`), on = groupOn(g, isOn);
            at.classList.toggle('is-on', on);
            const sw = at.querySelector('.evm-switch');
            sw?.setAttribute(sw.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed', String(on));
            const m = at.querySelector('.evm-more');
            if (m) m.textContent = m.getAttribute('aria-expanded') === 'true' ? 'done' : groupSummary(g, isOn, nameOf);
            // A place's own options stand under the tiles while it is on.
            if (at.classList.contains('evm-tile') && $(`evm-o-${g.id}`)) $(`evm-o-${g.id}`).hidden = !on;
        }
        const fill = FILLS.find((f) => isOn(f.id));
        $('evm-natural').setAttribute('aria-pressed', String(!fill));
        $('evm-fill-name').textContent = fill?.name ?? 'Natural';
        paintKey(fill);
        for (const el of panel.querySelectorAll('[data-when]')) el.hidden = !isOn(el.dataset.when);
    };
    const sync = () => { if (!queued) { queued = true; queueMicrotask(paint); } };
    // On each box itself: some code fires a `change` that does not bubble.
    for (const id of ALL_IDS) box[id]?.addEventListener('change', sync);

    // The colour's key: a COPY of the Weather Analysis panel's own key — the same
    // painted pixels and the same tick labels, so there is one scale per quantity.
    // A colour with no scale of its own gets its description instead.
    let keyFor = '';
    function paintKey(fill) {
        const at = $('evm-fill-key');
        if ((fill?.id ?? '') === keyFor) return;
        keyFor = fill?.id ?? '';
        at.replaceChildren();
        at.hidden = !fill;
        if (!fill) return;
        const src = fill.key && $(fill.key);
        if (src) {
            const c = document.createElement('canvas');
            c.width = src.width; c.height = src.height;
            try { c.getContext('2d').drawImage(src, 0, 0); } catch { /* not painted yet */ }
            const ticks = src.nextElementSibling?.cloneNode(true);
            at.append(c, ...(ticks ? [ticks] : []));
        }
        const about = box[fill.id].closest('.lyr')?.title;
        if (about) { const p = document.createElement('p'); p.textContent = firstSentences(about); p.title = about; at.append(p); }
    }

    // ── Search: places and layers in one box ────────────────────────────────
    const input = $('layer-search'), hits = $('evm-hits'), status = $('layer-search-status');
    const groupOfId = (id) => GROUPS.find((g) => drawn(g).includes(id) || (g.mods ?? []).includes(id));
    const layerItems = () => [
        ...ALL_IDS.filter((id) => box[id]).map((id) => {
            const f = FILLS.find((x) => x.id === id), g = groupOfId(id);
            return { kind: 'layer', id, name: f?.name ?? nameOf(id), text: box[id].closest('.lyr')?.title ?? '',
                     where: f ? 'Colour' : g ? (g.main === id ? 'Map' : `in ${g.name}`) : $('evm-tools').contains(box[id]) ? 'Forecast' : 'Settings' };
        }),
        ...GROUPS.filter((g) => g.members).map((g) => ({ kind: 'group', id: g.id, name: g.name, where: 'Map' })),
        { kind: 'tab', id: 'storms', name: 'Storm Watch', where: 'Tab', text: 'hurricanes typhoons cyclones extremes' },
        { kind: 'tab', id: 'space', name: 'Space weather', where: 'Tab', text: 'Kp solar wind Bz geomagnetic magnetosphere' },
        { kind: 'tab', id: 'data', name: 'Weather data and analysis', where: 'Tab', text: 'sources scales isobars skill feeds age' },
        ...[...panel.querySelectorAll('.lyr-section[data-lyr-section]')].map((s) => ({ kind: 'tool', el: s, name: s.querySelector('.lyr-section-hdr span').textContent, where: 'Forecast' })),
    ];
    const items = () => [
        ...savedPlaces().map((p) => ({ kind: 'place', name: p.city || p.name, where: 'Saved', place: p })),
        ...cities.map((c) => ({ kind: 'place', name: `${c.n}, ${c.c}`, where: 'City', place: { lat: c.lat, lon: c.lon, city: c.n, displayName: `${c.n}, ${c.c}` } })),
        ...regions.map((r) => ({ kind: 'region', id: r.id, name: r.name, where: 'Region' })),
        ...layerItems(),
    ];
    let found = [];
    const reveal = (el) => {
        el.closest('details')?.setAttribute('open', '');
        requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest' }));
    };
    const take = async (h) => {
        input.value = '';
        renderHits();
        input.blur();
        status.textContent = '';
        if (h.kind === 'layer') {
            const g = groupOfId(h.id), b = box[h.id];
            showTab($('evm-pane-forecast').contains(b) ? 'forecast' : 'map');
            if (g && !g.main?.includes(h.id) && !groupOn(g, isOn) && (g.mods ?? []).includes(h.id)) apply(groupPatch(g, isOn, last[g.id]));
            set(h.id, true);
            const btn = b.closest('.evm-opts') && panel.querySelector(`[aria-controls="${b.closest('.evm-opts').id}"]`);
            if (btn) drawer(btn, true);
            paint();
            reveal(FILL_IDS.includes(h.id) ? fillBtn : b.closest('.lyr') ?? b);
        } else if (h.kind === 'group') {
            const g = GROUPS.find((x) => x.id === h.id);
            showTab('map');
            if (!groupOn(g, isOn)) apply(groupPatch(g, isOn, last[g.id]));
            const at = panel.querySelector(`[data-g="${g.id}"]`), m = at.querySelector('.evm-more');
            if (m) drawer(m, true);
            paint();
            reveal(at);
        } else if (h.kind === 'tab') {
            showTab(h.id);
        } else if (h.kind === 'tool') {
            showTab('forecast');
            reveal(h.el);
            if (h.el.classList.contains('collapsed')) h.el.querySelector('.lyr-section-hdr').click();
        } else if (h.kind === 'region') {
            goRegion?.(h.id);
        } else {
            status.textContent = h.kind === 'geocode' ? `Looking for ${h.query}…` : '';
            try { await goPlace?.(h.kind === 'geocode' ? h.query : h.place); status.textContent = ''; }
            catch (err) { status.textContent = err?.message || 'No place by that name'; }
        }
    };
    function renderHits() {
        found = searchMenu(input.value, input.value.trim() ? items() : []);
        hits.hidden = !found.length;
        panel.classList.toggle('evm-searching', !!found.length);
        hits.replaceChildren(...found.map((h) => {
            const b = document.createElement('button'), n = document.createElement('span'), w = document.createElement('small');
            b.type = 'button'; b.dataset.kind = h.kind;
            n.textContent = h.name; w.textContent = h.where ?? 'Place search';
            b.append(n, w);
            b.addEventListener('click', () => take(h));
            return b;
        }));
    }
    input.addEventListener('input', () => { status.textContent = ''; renderHits(); });
    $('evm-search').addEventListener('submit', (e) => { e.preventDefault(); if (found.length) take(found[0]); });
    panel.querySelector('.layer-tools').addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && found.length) { e.stopPropagation(); input.value = ''; renderHits(); input.blur(); return; }
        if (!found.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
        const rows = [...hits.children], at = rows.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1);
        e.preventDefault();
        (rows[at] ?? input).focus();
    });

    // ── The camera modes stand with the camera instrument; a phone has no room
    //    for it, so there they are in Settings.
    const phone = matchMedia('(max-width: 768px)');
    const homeCam = () => $(phone.matches ? 'evm-cam-slot' : 'ev-cam-home').append($('ev-cam'));
    phone.addEventListener('change', homeCam);
    homeCam();
    // On the wide stage the menu is clear glass over black sky whatever the site
    // theme, so what is inside it keeps the dark palette (js/verdict-card.js).
    const dark = () => document.documentElement.classList.toggle('evm-dark', !phone.matches);
    phone.addEventListener('change', dark);
    dark();

    paint();
    Object.defineProperty(api, 'tab', { get: () => tab, enumerable: true });
    return Object.assign(api, {
        showTab, refresh: paint,
        /** Set by the page: called with the tab's name whenever it changes. */
        onTab: null,
        /** A dot on a tab (and on the phone toolbar's button for it): null takes it off. */
        setDot(name, level, why = '') {
            for (const el of document.querySelectorAll(`#evm-tabs [data-tab="${name}"], #mobile-toolbar [data-tab="${name}"]`)) {
                if (level) { el.dataset.dot = level; el.title = why; } else { delete el.dataset.dot; el.removeAttribute('title'); }
            }
        },
        /** The one line the folded menu shows: "46° · Flood warning". */
        setStatus(text, level = 'ok') {
            for (const el of document.querySelectorAll('.evm-status')) { el.textContent = text; el.dataset.level = level; }
        },
        state: () => ({ tab, look: activeLook(isOn), fill: FILLS.find((f) => isOn(f.id))?.id ?? null, on: ALL_IDS.filter(isOn) }),
        looks: Object.keys(LOOKS),
    });
}

/** The opening of a row's description, whole sentences, for the space under the colour. */
export function firstSentences(s, max = 190) {
    const parts = String(s).replace(/\s+/g, ' ').match(/.+?[.!?](?=\s+[A-Z]|\s*$)|.+$/g) ?? [];
    let out = '';
    for (const p of parts) { if (out && (out + p).length > max) break; out += p; }
    return out.trim();
}
