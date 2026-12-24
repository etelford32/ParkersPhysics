// mercury-controls.spec.js — functional gate for every control on mercury.html
//   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy npx playwright test tests/mercury-controls.spec.js
//
// What it holds the page to, control by control:
//   · every slider updates its own label, the model it drives recomputes, and the
//     physics moves the right way (a denser or faster wind pushes the magnetopause in,
//     η scales the cusp flux linearly, a southward field opens more ground, …);
//   · a drag (many input events) ends on the LAST value: the drawn map is the one
//     traced for the final settings, never a stale earlier one;
//   · every slider at both of its ends leaves no NaN / Infinity / undefined anywhere
//     on the page and throws nothing;
//   · every preset sets the sliders to its own numbers; a slider move un-presses it;
//   · every layer box, overlay, camera, view, mode and the bloom changes what is drawn
//     (pixels read back from the canvas, each against its own "off" control);
//   · the keyboard drives a slider; the controls work on a phone without overflow.
// The page fetches nothing on boot; nothing here needs a network.
import { test, expect } from '@playwright/test';

test.describe.configure({ timeout: 240_000 });
const NOISE = /supabase|Failed to load resource|ERR_|net::|favicon|GL Driver|GPU stall/i;

async function boot(page, query = '', { tiles = false } = {}) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !NOISE.test(m.text())) errors.push(m.text()); });
    // The close-up tiles (plan M2) come from USGS's bucket through /api/mercury/tile: no test may
    // reach it. Unless a test serves its own, the route is down and the page draws the baked map.
    if (!tiles) await page.route('**/api/mercury/tile**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"no tiles in tests"}' }));
    await page.goto('/mercury.html' + query);
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    await page.waitForFunction(() => window.__mercury && window.__mercury.map && window.__mercuryHooks.settled(), null, { timeout: 90_000 });
    // MESSENGER's ground loads after the first frame (decode + a 3840×1920 upload): let it land
    // before anything is timed or read, so a flight or a pixel read never straddles it.
    await page.waitForFunction(() => { const el = document.getElementById('mc-surface-src');
        return !window.__mercuryStage || (el && !/loading/.test(el.textContent)); }, null, { timeout: 90_000 });
    // …and its first cast-shadow grid (~1–2 s in the worker), so no pixel read straddles that either.
    await page.waitForFunction(() => { const st = window.__mercuryStage;
        return !st || !st.surface.loaded || !st.shadows.want || (st.shadows.drawn && !window.__mercuryHooks.shadows().busy); }, null, { timeout: 90_000 });
    return errors;
}
/** Set a range input the way a drag does (value + input event), then wait for the model. */
async function slide(page, id, value) {
    await page.evaluate(([id, v]) => {
        const el = document.getElementById(id); el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }, [id, value]);
    await settle(page);
}
/** "Today" moves Mercury between two traces; a fixed orbit point makes reruns bit-identical. */
const pinOrbit = (page) => slide(page, 'mc-nu', 60);
async function settle(page) {
    await page.waitForFunction(() => window.__mercuryHooks.settled(), null, { timeout: 60_000 });
}
const read = (page) => page.evaluate(() => {
    const m = window.__mercury, a = m.assembled;
    return { Rss: m.map.Rss, n: a.wind.n, ions: a.rates.ions.total,
        open: Array.from(m.map.kind).filter(k => k !== 0).length, YH: a.sputter.YH, rAU: m.orbit.rAU,
        na: a.rates.naSputter };
});
/** Every number the page prints, checked for NaN / Infinity / undefined. */
const badText = (page) => page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll('.mc-kv dd, .mc-tile, output, #mc-key, #mc-status')) {
        const t = el.textContent;
        if (/\bNaN\b|Infinity|undefined|\bnull\b/.test(t)) bad.push(`${el.id || el.className}: ${t.trim().slice(0, 120)}`);
    }
    return bad;
});
/** Mean RGB over EVERY pixel of a region of the canvas, after a forced render (thin lines count). */
const pixels = (page, box = [0.2, 0.2, 0.8, 0.8]) => page.evaluate((box) => {
    const st = window.__mercuryStage; st.render(0);
    const gl = st.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const x = Math.round(W * box[0]), y = Math.round(H * box[1]), w = Math.round(W * (box[2] - box[0])), h = Math.round(H * (box[3] - box[1]));
    const px = new Uint8Array(4 * w * h); gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
    const n = w * h; return [r / n, g / n, b / n];
}, box);
const diff = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
/** Hold the frame still: no sodium motion, no camera damping, so two reads differ only by the switch. */
async function freeze(page) {
    await page.evaluate(() => {
        const st = window.__mercuryStage;
        st.controls.enableDamping = false; st.controls.update();
        // The display clock (shock ripple, line pulses, impact fade) stops; the page's own
        // frame loop calls st.stepDisplay through the object, so this holds it.
        st.stepDisplay = () => {};
        document.getElementById('mc-speed').value = '1';
    });
}

test('every wind slider: label, recompute, and the physics moves the right way', async ({ page }) => {
    const errors = await boot(page);
    await pinOrbit(page);
    await page.click('[data-preset="slow"]'); await settle(page);
    const base = await read(page);

    // Density: Pdyn ∝ n, so the standoff falls; the label follows the value.
    await slide(page, 'mc-n1', 30);
    await expect(page.locator('#mc-n1-o')).toHaveText('30 cm⁻³');
    const dense = await read(page);
    expect(dense.Rss).toBeLessThan(base.Rss);
    expect(dense.n / base.n).toBeCloseTo(30 / 7, 2);
    // A slider move un-presses every preset.
    expect(await page.locator('[data-preset][aria-pressed="true"]').count()).toBe(0);
    await slide(page, 'mc-n1', 7);
    expect((await read(page)).Rss).toBeCloseTo(base.Rss, 6);       // back where it started, exactly

    // Speed: Pdyn ∝ v², the standoff falls further than for the same factor in n.
    await slide(page, 'mc-v', 760);
    await expect(page.locator('#mc-v-o')).toHaveText('760 km/s');
    const fast = await read(page);
    expect(fast.Rss).toBeLessThan(base.Rss);
    await slide(page, 'mc-v', 380);

    // B north–south: southward opens more of the ground to the wind than northward.
    await slide(page, 'mc-bz1', 8);
    await expect(page.locator('#mc-bz1-o')).toHaveText('+8 nT');
    const north = await read(page);
    await slide(page, 'mc-bz1', -8);
    await expect(page.locator('#mc-bz1-o')).toHaveText('-8 nT');
    const south = await read(page);
    // More ground opens under a southward field — but the TOTAL is fixed by the wind and the
    // magnetopause (Ṅ = η·n·v·πR_ss², conserved exactly), so it is only spread thinner.
    expect(south.open).toBeGreaterThan(north.open);
    expect(Math.abs(south.ions / north.ions - 1)).toBeLessThan(1e-6);
    await slide(page, 'mc-bz1', 0);

    // |B|: drawn and labelled; the run stays finite.
    await slide(page, 'mc-b1', 20);
    await expect(page.locator('#mc-b1-o')).toHaveText('20 nT');
    await slide(page, 'mc-b1', 5);

    // Alphas: more heavy ions, more sputtering per incoming particle.
    await slide(page, 'mc-alpha', 0);
    await expect(page.locator('#mc-alpha-o')).toHaveText('0.0%');
    const noAlpha = (await read(page)).na;
    await slide(page, 'mc-alpha', 0.1);
    await expect(page.locator('#mc-alpha-o')).toHaveText('10.0%');
    const alphas = (await read(page)).na;
    expect(alphas).toBeGreaterThan(noAlpha);

    expect(await badText(page)).toEqual([]);
    expect(errors).toEqual([]);
});

test('model knobs: η scales the cusp flux linearly; IMF penetration and the orbit slider move the model', async ({ page }) => {
    const errors = await boot(page);
    await pinOrbit(page);
    await page.click('[data-preset="south"]'); await settle(page);
    await slide(page, 'mc-eta', 0.05);
    const a = await read(page);
    await slide(page, 'mc-eta', 0.2);
    await expect(page.locator('#mc-eta-o')).toHaveText('0.2');
    const b = await read(page);
    // Ṅ = η·n·v·πR_ss² — the field geometry does not depend on η.
    expect(b.Rss).toBe(a.Rss);
    expect(b.open).toBe(a.open);
    // The CUSP part is exactly ×4 (the lobes have their own η); the total grows by less.
    const cusp = (page) => page.evaluate(() => window.__mercury.map.rates.cusp);
    await slide(page, 'mc-eta', 0.05); const c1 = await cusp(page);
    await slide(page, 'mc-eta', 0.2); const c4 = await cusp(page);
    expect(c4 / c1).toBeCloseTo(4, 9);
    expect(b.ions / a.ions).toBeGreaterThan(1);
    expect(b.ions / a.ions).toBeLessThan(4);

    // IMF penetration: k = 0 is a closed dipole in pressure balance — less open ground than k = 0.6.
    await slide(page, 'mc-kpen', 0);
    await expect(page.locator('#mc-kpen-o')).toHaveText('0');
    const k0 = await read(page);
    await slide(page, 'mc-kpen', 0.6);
    const k6 = await read(page);
    expect(k6.open).toBeGreaterThan(k0.open);

    // The orbit slider takes the page off "Today" and moves Mercury: perihelion is closer than aphelion.
    await slide(page, 'mc-nu', 0);
    await expect(page.locator('[data-orbit="nu"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#mc-nu-o')).toHaveText('0°');
    const peri = await read(page);
    await slide(page, 'mc-nu', 180);
    const aph = await read(page);
    expect(peri.rAU).toBeCloseTo(0.3075, 3);
    expect(aph.rAU).toBeCloseTo(0.4667, 3);
    expect(peri.n / aph.n).toBeCloseTo((aph.rAU / peri.rAU) ** 2, 3);  // n ∝ r⁻²
    expect(peri.Rss).toBeLessThan(aph.Rss);
    // "Today" disables the slider again.
    await page.click('[data-orbit="now"]'); await settle(page);
    await expect(page.locator('#mc-nu')).toBeDisabled();

    expect(await badText(page)).toEqual([]);
    expect(errors).toEqual([]);
});

test('a fast drag ends on the last value: the drawn map is traced for the final settings', async ({ page }) => {
    const errors = await boot(page);
    const before = await page.evaluate(() => window.__mercuryHooks.recomputes());
    // Forty input events with no pause, as a fast drag sends them; then another slider at once.
    await page.evaluate(() => {
        const el = document.getElementById('mc-n1');
        for (let i = 0; i < 40; i++) { el.value = String(2 + i); el.dispatchEvent(new Event('input', { bubbles: true })); }
        const v = document.getElementById('mc-v');
        for (let s = 300; s <= 900; s += 20) { v.value = String(s); v.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    await settle(page);
    const after = await page.evaluate(() => window.__mercuryHooks.recomputes());
    // The debounce collapses the drag: a handful of traces, not seventy.
    expect(after - before).toBeLessThanOrEqual(3);
    expect(after - before).toBeGreaterThanOrEqual(1);
    // The drawn map is the one for the final settings — re-derive its request from them.
    const same = await page.evaluate(async () => {
        const M = await import('/js/mercury/model.js');
        const m = window.__mercury, want = M.mapRequest(m.settings, m.orbit), got = window.__mercuryHooks.req();
        return { want: JSON.stringify(want), got: JSON.stringify(got), n1: m.settings.wind.n1, v: m.settings.wind.v };
    });
    expect(same.n1).toBe(41);
    expect(same.v).toBe(900);
    expect(same.got).toBe(same.want);
    await expect(page.locator('#mc-n1-o')).toHaveText('41 cm⁻³');

    // A request that lands WHILE a trace is running must not be lost: move a slider, wait until
    // its trace is in flight, then press a preset (presets re-trace at once, no debounce).
    await page.click('[data-preset="slow"]'); await settle(page);
    // The preset is pressed from inside the page's own trace start, so it lands mid-trace for certain.
    const midTrace = await page.evaluate(() => new Promise((done) => {
        window.__mercuryHooks.onTraceStart = () => {
            window.__mercuryHooks.onTraceStart = null;
            document.querySelector('[data-preset="icme"]').click();
            done(window.__mercuryHooks.busy());
        };
        const el = document.getElementById('mc-n1');
        el.value = '12'; el.dispatchEvent(new Event('input', { bubbles: true }));
    }));
    expect(midTrace).toBe(true);
    await settle(page);
    const last = await page.evaluate(async () => {
        const M = await import('/js/mercury/model.js');
        const m = window.__mercury;
        return { want: JSON.stringify(M.mapRequest(m.settings, m.orbit)), got: JSON.stringify(window.__mercuryHooks.req()), n1: m.settings.wind.n1 };
    });
    expect(last.n1).not.toBe(12);           // the preset's numbers, not the slider's
    expect(last.got).toBe(last.want);
    expect(errors).toEqual([]);
});

test('every slider at both ends: nothing prints NaN, nothing throws', async ({ page }) => {
    const errors = await boot(page);
    const ids = await page.evaluate(() => Array.from(document.querySelectorAll('input[type="range"]')).map(e => e.id));
    expect(ids.sort()).toEqual(['mc-alpha', 'mc-b1', 'mc-bz1', 'mc-craft-time', 'mc-eta', 'mc-kpen', 'mc-n1', 'mc-nu', 'mc-speed', 'mc-v',
        'mc-ld-slope', 'mc-ld-safe', 'mc-ld-peak', 'mc-ld-lo', 'mc-ld-hi', 'mc-ld-days'].sort());
    for (const corner of ['min', 'max']) {
        for (const id of ids) {
            await page.evaluate(([id, c]) => {
                const el = document.getElementById(id); el.disabled = false; el.value = el[c];
                el.dispatchEvent(new Event('input', { bubbles: true }));
            }, [id, corner]);
        }
        await settle(page);
        await page.waitForTimeout(1500);   // the sodium clock and the 3D view run at this corner
        const r = await read(page);
        for (const [k, v] of Object.entries(r)) if (typeof v === 'number') expect(Number.isFinite(v), `${corner} ${k}`).toBe(true);
        expect(await badText(page), corner).toEqual([]);
        // The 3D view still draws (not black, not NaN-white).
        const p = await pixels(page);
        expect(p.every(Number.isFinite)).toBe(true);
        expect(p[0] + p[1] + p[2]).toBeGreaterThan(1);
    }
    // The strongest corner (dense, fast, southward, CME-like) puts the magnetopause on the ground.
    const max = await read(page);
    expect(max.Rss).toBeLessThan(1);
    expect(errors).toEqual([]);
});

test('every preset sets the sliders to its own numbers and presses only itself', async ({ page }) => {
    const errors = await boot(page);
    const presets = await page.evaluate(async () => (await import('/js/mercury/solar-wind.js')).PRESETS);
    for (const [name, p] of Object.entries(presets)) {
        const btn = page.locator(`[data-preset="${name}"]`);
        if (!(await btn.count())) continue;
        await btn.click(); await settle(page);
        const vals = await page.evaluate(() => ({ n1: +document.getElementById('mc-n1').value, v: +document.getElementById('mc-v').value,
            B1: +document.getElementById('mc-b1').value, bz1: +document.getElementById('mc-bz1').value }));
        expect(vals, name).toEqual({ n1: p.n1, v: p.v, B1: p.B1, bz1: p.bz1 });
        await expect(page.locator('[data-preset][aria-pressed="true"]')).toHaveCount(1);
        await expect(btn).toHaveAttribute('aria-pressed', 'true');
        expect(await badText(page), name).toEqual([]);
    }
    expect(errors).toEqual([]);
});

test('every switch is exclusive and does something: yield, ion energy, sector, heat flow', async ({ page }) => {
    const errors = await boot(page);
    const pairs = [
        ['yield', ['reference', 'theory'], () => window.__mercury.assembled.sputter.YH],
        ['ionenergy', ['sheath', 'beam'], () => JSON.stringify(window.__mercury.assembled.sputter)],
        ['sector', ['1', '-1'], () => JSON.stringify(window.__mercuryHooks.req().imf)],
        ['thermal', ['flow', 'instant'], () => JSON.stringify(Array.from(window.__mercury.assembled.cells.tempK.slice(0, 400)))],
    ];
    await page.waitForFunction(() => window.__mercury.thermalField, null, { timeout: 90_000 });
    await pinOrbit(page);
    for (const [attr, values, probe] of pairs) {
        const seen = [];
        for (const v of values) {
            await page.click(`[data-${attr}="${v}"]`); await settle(page);
            seen.push(await page.evaluate(probe));
            if (attr !== 'thermal') {
                await expect(page.locator(`[data-${attr}][aria-pressed="true"]`)).toHaveCount(1);
                await expect(page.locator(`[data-${attr}="${v}"]`)).toHaveAttribute('aria-pressed', 'true');
            }
        }
        expect(seen[0], attr).not.toEqual(seen[1]);
        await page.click(`[data-${attr}="${values[0]}"]`); await settle(page);
        expect(await page.evaluate(probe), `${attr} back`).toEqual(seen[0]);   // the switch is reversible, exactly
    }
    expect(await badText(page)).toEqual([]);
    expect(errors).toEqual([]);
});

test('every layer box changes the picture, and unticking then ticking restores it', async ({ page }) => {
    const errors = await boot(page);
    await page.waitForTimeout(2000);
    await freeze(page);
    await page.click('[data-view="overview"]');
    await page.waitForTimeout(2600);   // the flight lands
    // Layers whose contents MOVE (atoms, ions, rain) are compared by the drawn state, not pixels.
    const moving = { na: 'naShown', pickup: null, ions: null, haze: null, wind: null };
    const layers = await page.evaluate(() => Array.from(document.querySelectorAll('[data-layer]')).map(e => e.dataset.layer));
    expect(layers.sort()).toEqual(['bs', 'flow', 'haze', 'impacts', 'ions', 'lines', 'mp', 'na', 'overlay', 'paths', 'pickup', 'terminator', 'wind'].sort());
    const still = layers.filter(l => !(l in moving));
    // Stop every moving layer so the static ones can be read pixel for pixel.
    for (const l of Object.keys(moving)) await page.evaluate((l) => window.__mercuryStage.setLayer(l, false), l);
    for (const l of still) {
        const box = page.locator(`[data-layer="${l}"]`);
        await expect(box).toBeChecked();
        const on = await pixels(page, [0.05, 0.05, 0.95, 0.95]);
        await box.uncheck();
        expect(await page.evaluate((l) => window.__mercuryStage.layers[l], l), l).toBe(false);
        const off = await pixels(page, [0.05, 0.05, 0.95, 0.95]);
        await box.check();
        const back = await pixels(page, [0.05, 0.05, 0.95, 0.95]);
        // flow and impacts animate/fade on their own clock: they are checked by state only.
        if (!['flow', 'impacts'].includes(l)) {
            const effect = diff(on, off);
            expect(effect, `${l} changes the picture`).toBeGreaterThan(0.002);
            expect(diff(on, back), `${l} comes back`).toBeLessThan(Math.max(0.01, effect / 20));
        }
    }
    // The moving layers: the stage reports what it is drawing.
    for (const l of Object.keys(moving)) {
        await page.evaluate((l) => window.__mercuryStage.setLayer(l, true), l);
        const box = page.locator(`[data-layer="${l}"]`);
        await box.uncheck();
        expect(await page.evaluate((l) => window.__mercuryStage.layers[l], l), l).toBe(false);
        await box.check();
        expect(await page.evaluate((l) => window.__mercuryStage.layers[l], l), l).toBe(true);
    }
    expect(errors).toEqual([]);
});

test('overlays, the 10 µm camera, the sodium colouring and the bloom each change the picture', async ({ page }) => {
    const errors = await boot(page);
    await page.waitForFunction(() => window.__mercury.thermalField, null, { timeout: 90_000 });
    await freeze(page);
    for (const l of ['na', 'pickup', 'ions', 'haze', 'wind', 'impacts', 'flow', 'paths']) await page.evaluate((l) => window.__mercuryStage.setLayer(l, false), l);
    await page.click('[data-view="dayside"]'); await page.waitForTimeout(2600);
    const disc = [0.35, 0.3, 0.65, 0.7];
    const shots = {};
    for (const o of ['na', 'ions', 'topology', 'temp', 'none']) {
        await page.click(`[data-overlay="${o}"]`);
        await expect(page.locator(`[data-overlay="${o}"]`)).toHaveAttribute('aria-pressed', 'true');
        shots[o] = await pixels(page, disc);
        if (o !== 'none') await expect(page.locator('#mc-key')).not.toBeEmpty();
    }
    for (const o of ['na', 'ions', 'topology', 'temp']) expect(diff(shots[o], shots.none), o).toBeGreaterThan(1);
    expect(diff(shots.topology, shots.temp)).toBeGreaterThan(1);

    // 10 µm: the dayside glows in a different palette from the visible view; back to visible is the same picture.
    const vis = await pixels(page, disc);
    await page.click('[data-cam="ir"]');
    const ir = await pixels(page, disc);
    expect(diff(vis, ir)).toBeGreaterThan(5);
    await page.click('[data-cam="visible"]');
    expect(diff(vis, await pixels(page, disc))).toBeLessThan(0.6);

    // Sodium colouring: the mode is the stage's.
    await page.evaluate(() => window.__mercuryStage.setLayer('na', true));
    await page.click('[data-namode="source"]');
    expect(await page.evaluate(() => window.__mercuryStage.fx().naMode)).toBe('source');
    await page.click('[data-namode="glow"]');
    expect(await page.evaluate(() => window.__mercuryStage.fx().naMode)).toBe('glow');
    await page.evaluate(() => window.__mercuryStage.setLayer('na', false));

    // Bloom: toggles its button and the picture; off then on is the same picture.
    const btn = page.locator('[data-bloom]');
    const before = await btn.getAttribute('aria-pressed');
    // Read over the disc, where the bright ground is: averaged over 80 % of the frame the bloom moved the mean
    // only 0.18 on 2026-12-21 (it depends on which MESSENGER ground is under the Sun that day) — 0.4 on the disc.
    const a = await pixels(page, disc);
    await btn.click();
    expect(await btn.getAttribute('aria-pressed')).not.toBe(before);
    const b = await pixels(page, disc);
    expect(diff(a, b)).toBeGreaterThan(0.2);
    await btn.click();
    expect(diff(a, await pixels(page, disc))).toBeLessThan(0.6);
    expect(await badText(page)).toEqual([]);
    expect(errors).toEqual([]);
});

test('every camera view flies somewhere different and lands; a drag ends a flight', async ({ page }) => {
    const errors = await boot(page);
    const views = await page.evaluate(() => Array.from(document.querySelectorAll('[data-view]')).map(e => e.dataset.view));
    expect(views.length).toBe(9);
    const landed = {};
    for (const v of views) {
        await page.click(`[data-view="${v}"]`);
        await page.waitForTimeout(2800);
        landed[v] = await page.evaluate(() => window.__mercuryStage.camera.position.toArray());
        for (const c of landed[v]) expect(Number.isFinite(c)).toBe(true);
        // Outside the planet, always.
        expect(Math.hypot(...landed[v])).toBeGreaterThan(1.2);
    }
    const keys = Object.keys(landed);
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
        const d = Math.hypot(...landed[keys[i]].map((c, k) => c - landed[keys[j]][k]));
        expect(d, `${keys[i]} vs ${keys[j]}`).toBeGreaterThan(0.3);
    }
    // A drag mid-flight stops it where it is (the page may start a flight, it may not hold the camera).
    await page.click('[data-view="overview"]'); await page.waitForTimeout(2800);
    await page.click('[data-view="tail"]');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__mercuryStage.flying)).toBe(true);
    const box = await page.locator('#mc-stage canvas').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 10, { steps: 4 }); await page.mouse.up();
    // The flight is gone the moment the drag starts; after the drag's own inertia the camera
    // is wherever the user left it, nowhere near the tail view.
    expect(await page.evaluate(() => window.__mercuryStage.flying)).toBe(false);
    await page.waitForTimeout(2500);
    expect(await page.evaluate(() => window.__mercuryStage.flying)).toBe(false);
    const p2 = await page.evaluate(() => window.__mercuryStage.camera.position.toArray());
    const tail = landed.tail;
    expect(Math.hypot(...p2.map((c, k) => c - tail[k]))).toBeGreaterThan(1);
    expect(errors).toEqual([]);
});

test('the keyboard drives a slider; the sodium clock speeds the Monte Carlo', async ({ page }) => {
    const errors = await boot(page);
    await page.click('[data-preset="slow"]'); await settle(page);
    const n0 = await page.evaluate(() => window.__mercury.settings.wind.n1);
    await page.focus('#mc-n1');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await settle(page);
    const n1 = await page.evaluate(() => window.__mercury.settings.wind.n1);
    expect(n1).toBeCloseTo(n0 + 4 * 0.5, 6);
    await expect(page.locator('#mc-n1-o')).toHaveText(`${n1} cm⁻³`);
    await page.keyboard.press('End'); await settle(page);
    expect(await page.evaluate(() => window.__mercury.settings.wind.n1)).toBe(60);

    // Sodium clock: sim time advances faster at 60 min/s than at 1 min/s over the same wall time.
    const rate = async (v) => {
        await slide(page, 'mc-speed', v);
        await expect(page.locator('#mc-speed-o')).toHaveText(`${v} min/s`);
        const t0 = await page.evaluate(() => window.__mercury.sim().simTime);
        await page.waitForTimeout(2000);
        return (await page.evaluate(() => window.__mercury.sim().simTime)) - t0;
    };
    const slow = await rate(1), fast = await rate(60);
    expect(slow).toBeGreaterThan(0);
    expect(fast / slow).toBeGreaterThan(8);
    expect(errors).toEqual([]);
});

test('on a phone: every control is reachable and works, nothing overflows', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const errors = await boot(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Every control's TAP TARGET (a checkbox's is its label) is finger-sized and inside the screen.
    // 24 px is WCAG 2.5.8's minimum target size.
    const small = await page.evaluate(() => Array.from(document.querySelectorAll('button, input')).filter(e => e.offsetParent).map(e => {
        const t = e.type === 'checkbox' ? (e.closest('label') || e) : e;
        const r = t.getBoundingClientRect();
        return { id: e.id || e.dataset.layer || e.dataset.view || e.dataset.overlay || e.textContent.trim().slice(0, 30), h: Math.round(r.height), right: Math.round(r.right) };
    }).filter(r => r.right > innerWidth + 1 || r.h < 24));
    expect(small).toEqual([]);
    await page.locator('[data-preset="icme"]').tap();
    await settle(page);
    expect(await page.evaluate(() => window.__mercury.map.Rss)).toBeLessThan(1);
    await page.locator('[data-view="north"]').tap();
    await page.locator('[data-overlay="topology"]').tap();
    await expect(page.locator('[data-overlay="topology"]')).toHaveAttribute('aria-pressed', 'true');
    await slide(page, 'mc-eta', 0.1);
    await expect(page.locator('#mc-eta-o')).toHaveText('0.1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await badText(page)).toEqual([]);
    expect(errors).toEqual([]);
    await ctx.close();
});
