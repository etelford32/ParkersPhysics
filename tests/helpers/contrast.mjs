/**
 * contrast.mjs — is the text on a page readable over what is REALLY behind it?
 *
 * A colour pair in a stylesheet proves nothing for text on glass over a globe, so
 * this measures pixels: every visible run of text is listed with its computed
 * colour, the page is photographed with all text switched off, and each run is
 * scored against the pixels behind it (WCAG 2 contrast). The run's score is
 * the 10th percentile over its box: one bright pixel does not condemn it, a cloud
 * under a tenth of it does.
 */
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** Every run of letters on screen inside `root` that a pointer would really hit. */
export function listText(page, root) {
    return page.evaluate((root) => {
        const out = [], W = innerWidth, H = innerHeight;
        // Text that lets the pointer through is still text: hit-test it like the rest (and look past
        // what is laid over the page but invisible, such as the finished loading screen).
        const through = document.createElement('style'); through.textContent = '* { pointer-events: auto !important; }'; document.head.append(through);
        for (const host of document.querySelectorAll(root)) {
            const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
            for (let n = walk.nextNode(); n; n = walk.nextNode()) {
                const text = n.data.trim(), el = n.parentElement;
                if (!/[\p{L}\p{N}]/u.test(text) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
                const st = getComputedStyle(el), clip = st.backgroundClip === 'text' || st.webkitBackgroundClip === 'text';
                const m = (clip ? st.webkitTextFillColor : st.color).match(/[\d.]+/g).map(Number);
                let op = m[3] ?? 1;
                if (clip && op === 0) continue;                       // painted by a gradient: no one colour to judge
                for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity;
                const range = document.createRange(); range.selectNodeContents(n);
                for (const r of range.getClientRects()) {
                    const x = r.left + r.width / 2, y = r.top + r.height / 2;
                    if (r.width < 4 || r.height < 5 || x < 0 || y < 0 || x > W || y > H) continue;
                    // Whole and uncovered: not under something else, not half scrolled away.
                    const own = (px, py) => { const t = document.elementsFromPoint(px, py).find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })); return t && (el.contains(t) || t.contains(el)); };
                    if (![[x, y], [x, r.top + 1], [x, r.bottom - 1]].every(([a, b]) => own(a, b))) continue;
                    let box = null;
                    for (let e = el.parentElement; e; e = e.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(e).overflowY)) { box = e.getBoundingClientRect(); if (r.top < box.top - 1 || r.bottom > box.bottom + 1) break; box = null; }
                    if (box) continue;
                    out.push({ text: text.slice(0, 40), id: el.id || el.closest('[id]')?.id || '', cls: String(el.className).slice(0, 30), px: parseFloat(st.fontSize),
                        color: m.slice(0, 3), op, filtered: st.filter !== 'none', box: [Math.max(0, r.left), Math.max(0, r.top), Math.min(W, r.right), Math.min(H, r.bottom)] });
                    break;
                }
            }
        }
        through.remove();
        return out;
    }, root);
}

const HIDE = '*, *::before, *::after, *::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; } svg text { fill: transparent !important; }';

/** listText, once two readings in a row agree on where everything is (panels slide, the camera instrument steps aside). */
export async function listStill(page, root, tries = 30) {
    let was = '', moved = [];
    for (let k = 0; k < tries; k++) {
        const runs = await listText(page, root), at = JSON.stringify(runs.map((r) => [r.id, r.box.map(Math.round)]));
        if (runs.length && at === was) return runs;
        const before = new Set(was ? JSON.parse(was).map(String) : []);
        moved = JSON.parse(at).filter((r) => !before.has(String(r)));
        was = at;
        await page.waitForTimeout(700);
    }
    throw new Error(`the page never came to rest: ${JSON.stringify(moved.slice(0, 6))}`);
}

/** Screenshot with every letter switched off (layout untouched). */
export async function photographWithoutText(page) {
    const tag = await page.addStyleTag({ content: HIDE });
    await page.waitForTimeout(150);
    const png = await page.screenshot({ animations: 'disabled', timeout: 120_000 });
    await tag.evaluate((e) => e.remove());
    return png;
}

/**
 * @param {{width:number,height:number,data:Uint8Array}} img  the page without text (RGBA)
 * @param {object} [shown]  the page WITH text: a run under a CSS filter has no computed colour, so its
 *                          darkest or lightest letter pixel is taken from here instead
 */
export function score(run, img, scale = 1, shown = null) {
    const [x0, y0, x1, y1] = run.box.map((v) => v * scale), c = [];
    if (run.filtered && shown) {
        const at = (im, x, y) => { const k = (y * im.width + x) * 4; return [im.data[k], im.data[k + 1], im.data[k + 2]]; };
        let best = 1;
        for (let y = Math.ceil(y0); y < y1; y++) for (let x = Math.ceil(x0); x < x1; x++) best = Math.max(best, contrast(at(shown, x, y), at(img, x, y)));
        return best;
    }
    const sx = Math.max(1, (x1 - x0) / 40), sy = Math.max(1, (y1 - y0) / 12);
    for (let y = y0; y < y1; y += sy) for (let x = x0; x < x1; x += sx) {
        const k = (Math.min(img.height - 1, Math.floor(y)) * img.width + Math.min(img.width - 1, Math.floor(x))) * 4;
        const bg = [img.data[k], img.data[k + 1], img.data[k + 2]];
        c.push(contrast(run.color.map((v, i) => v * run.op + bg[i] * (1 - run.op)), bg));
    }
    c.sort((a, b) => a - b);
    return c[Math.floor(c.length * 0.1)] ?? Infinity;
}
