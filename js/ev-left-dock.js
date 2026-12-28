/**
 * ev-left-dock.js — EarthView's left column: Layers, the EarthView card,
 * Storm Watch, Space Weather and Weather Analysis, stacked under the theme
 * switch (owner layout, 2026-12-27).
 *
 * The panels are separate absolutely-placed elements (one mounts on <body>),
 * each fold, resize and appear on their own, and each can be dragged away. So
 * the column is MEASURED: every panel still at home is placed under the one
 * above it, and the open ones share the height left over, scrolling inside
 * themselves — nothing is ever pushed off the bottom of the stage. A panel
 * the reader has dragged carries an inline `left` (draggable-panel.js) and is
 * left alone; the column closes up behind it.
 *
 * Positions go out as `--dock-top` / `--dock-max` on each panel; the styling
 * lives in earth.html (`.ev-docked`). Phones keep their bottom sheets.
 */

export const DOCK = Object.freeze({ top: 38, gap: 8, bottom: 44, minOpen: 170 });

/**
 * PURE. Place a column.
 * @param {{h:number, open:boolean}[]} items  measured height of each folded item (open ones: h is ignored)
 * @param {number} stageH
 * @returns {{top:number, max:number|null}[]}
 */
export function dockLayout(items, stageH, { top, gap, bottom, minOpen } = DOCK, openHeights = []) {
    const nOpen = items.filter((i) => i.open).length;
    const folded = items.reduce((s, i) => s + (i.open ? 0 : i.h), 0) + gap * Math.max(0, items.length - 1);
    const room = nOpen ? Math.max(minOpen, Math.floor((stageH - top - bottom - folded) / nOpen)) : 0;
    let y = top;
    return items.map((it, k) => {
        const at = { top: y, max: it.open ? room : null };
        y += (it.open ? Math.min(room, openHeights[k] ?? room) : it.h) + gap;
        return at;
    });
}

/**
 * @param {{app:HTMLElement, items:{id:string, isOpen:(el:HTMLElement)=>boolean, face?:(el:HTMLElement)=>HTMLElement}[]}} o
 *   `face`: the part that is on screen when folded, if not the element itself.
 * @returns {{refresh:()=>void, state:()=>object[]}}
 */
export function mountLeftDock({ app, items }) {
    const phone = matchMedia('(max-width: 768px)');
    let raf = 0, last = [];

    const place = () => {
        raf = 0;
        const all = items.map((it) => ({ it, el: document.getElementById(it.id) })).filter((x) => x.el);
        const docked = all.filter(({ el }) => !phone.matches && !el.style.left && getComputedStyle(el).display !== 'none');
        for (const { el } of all) el.classList.toggle('ev-docked', docked.some((d) => d.el === el));
        const rows = docked.map(({ it, el }) => {
            const open = it.isOpen(el);
            return { h: (it.face?.(el) ?? el).offsetHeight, open };
        });
        // Open panels are asked how tall they WANT to be under the shared limit.
        const first = dockLayout(rows, app.clientHeight);
        docked.forEach(({ el }, k) => {
            if (first[k].max != null) el.style.setProperty('--dock-max', `${first[k].max}px`);
            else el.style.removeProperty('--dock-max');
        });
        last = dockLayout(rows, app.clientHeight, DOCK, docked.map(({ el }) => el.offsetHeight));
        docked.forEach(({ el }, k) => {
            // A panel outside #app is placed in document space.
            const off = app.contains(el) ? 0 : app.getBoundingClientRect().top + window.scrollY;
            el.style.setProperty('--dock-top', `${Math.round(last[k].top + off)}px`);
        });
    };
    const refresh = () => { raf ||= requestAnimationFrame(place); };

    const ro = new ResizeObserver(refresh);
    ro.observe(app);
    const seen = new WeakSet();
    const adopt = () => {
        for (const it of items) {
            const el = document.getElementById(it.id);
            if (!el || seen.has(el)) continue;
            seen.add(el);
            ro.observe(el);
            // Folding is a class; dragging and resetting are inline styles.
            new MutationObserver((ms) => {
                if (ms.some((m) => m.attributeName === 'class' || el.classList.contains('ev-docked') === !!el.style.left)) refresh();
            }).observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
        }
        refresh();
    };
    // The EarthView card and Storm Watch mount themselves later.
    const late = new MutationObserver(() => { if (items.some((it) => { const el = document.getElementById(it.id); return el && !seen.has(el); })) adopt(); });
    late.observe(document.body, { childList: true });
    const host = document.getElementById('verdict-host');
    if (host) late.observe(host, { childList: true });
    phone.addEventListener('change', refresh);
    adopt();
    place();
    return { refresh, state: () => last };
}
