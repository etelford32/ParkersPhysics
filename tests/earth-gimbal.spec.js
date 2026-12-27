import { test, expect } from '@playwright/test';
import { boot, canvasShot, lum } from './helpers/earthview-harness.mjs';

/**
 * earth-gimbal.spec.js — EarthView's Gimbal camera in the page (js/earth-gimbal.js;
 * the kernel's identities are tests/earth-gimbal.mjs). What the page adds is
 * INPUT, so each claim is driven with real pointer / wheel / key events and read
 * back from the kernel state and the page's own ground pick:
 *
 *   1. the Gimbal button takes over the view AS IT IS (no jump) and shows the dial.
 *   2. a drag PANS: the ground grabbed is under the pointer afterwards.
 *      CONTROL: the same drag with Shift LOOKS instead — the eye stays put and
 *      the grabbed ground is no longer under the pointer.
 *   3. a right-drag ORBITS: the heading turns, the pivot stays under its pixel and
 *      at its distance.
 *   4. the wheel ZOOMS toward the pointer: its ground stays under it.
 *   5. "Ground" then "Sky": the camera comes down to the clearance, looks along
 *      the horizon with the local vertical up, then up to 45° — and the frame
 *      drawn there is sky. CONTROL: Fly cannot look above 30°.
 *   6. keys move along the heading; the lens changes the field of view and is
 *      given back on leaving; Esc returns the orbit rig with +Y up.
 *   7. two fingers: a pinch zooms in, a twist turns the heading.
 *
 * Hermetic (helpers/earthview-harness.mjs). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 480_000 });

const R_M = 6371000;
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (a) => Math.hypot(...a);
const angM = (a, b) => Math.acos(Math.min(1, dot3(a, b) / (len3(a) * len3(b)))) * R_M;
const hdgDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

async function canvasBox(page) {
    return page.evaluate(() => { const r = document.getElementById('c').getBoundingClientRect(); return { left: r.left, top: r.top, W: r.width, H: r.height }; });
}
/** A bare canvas point near the given fractions, as page + canvas pixels. */
async function barePoint(page, fx0, fy0) {
    return page.evaluate(([fx0, fy0]) => {
        const c = document.getElementById('c'), r = c.getBoundingClientRect();
        for (let d = 0; d < 0.3; d += 0.02) for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
            const x = r.left + r.width * (fx0 + sx * d), y = r.top + r.height * (fy0 + sy * d);
            if (document.elementFromPoint(x, y) === c) return { x, y, cx: x - r.left, cy: y - r.top };
        }
        return null;
    }, [fx0, fy0]);
}
const state = (page) => page.evaluate(() => window.__evCameraMode.state());
const pickAt = (page, p) => page.evaluate(([x, y]) => window.__evCameraMode.pick(x, y), [p.cx, p.cy]);
async function idle(page, ms = 20_000) {
    await page.waitForFunction(() => !window.__evCameraMode.gimbal().busy, null, { timeout: ms });
    await page.waitForTimeout(250);
}
async function drag(page, from, dx, dy, { button = 'left', mods = [] } = {}) {
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button });
    for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + dx * i / 8, from.y + dy * i / 8);
    await page.mouse.up({ button });
    for (const m of mods) await page.keyboard.up(m);
    await page.waitForTimeout(300);
    return { x: from.x + dx, y: from.y + dy, cx: from.cx + dx, cy: from.cy + dy };
}

test('the Gimbal camera: pan, orbit, look, zoom, ground-to-sky, keys, lens and two fingers', async ({ page }) => {
    const errors = await boot(page, '', { clouds: false, open: { layers: true } });

    // ── 1. it takes over the view as it is ──
    const before = await page.evaluate(() => window.__evCamera());
    await page.click('#ev-cam-mode button[data-mode="free"]');
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => window.__evCamera());
    expect(after.mode).toBe('free');
    expect(after.controls, 'the orbit rig rests').toBe(false);
    expect(Math.abs(after.dist / before.dist - 1), 'no jump in range').toBeLessThan(0.01);
    expect(dot3(after.fwd, before.fwd), 'no jump in direction').toBeGreaterThan(0.999);
    await expect(page.locator('#ev-gimbal')).toHaveAttribute('data-live', 'true');
    await expect(page.locator('#ev-cam-hint')).toContainText('Gimbal');

    // A close, tilted view over the Front Range.
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 6000, heading: 30, pitch: -50 }));
    await page.waitForTimeout(1_500);

    // ── 2. pan (and the Shift control) ──
    const p0 = await barePoint(page, 0.5, 0.6);
    expect(p0, 'a bare canvas point').not.toBeNull();
    const g0 = await pickAt(page, p0);
    expect(g0, 'ground under the pointer').not.toBeNull();
    const s0 = await state(page);
    const p1 = await drag(page, p0, 90, 50);
    const s1 = await state(page);
    const g1 = await pickAt(page, p1);
    const panErr = angM(g0, g1);
    console.log(`pan: the eye moved ${(Math.hypot(s1.lat - s0.lat, (s1.lon - s0.lon) * Math.cos(40 * Math.PI / 180)) * Math.PI / 180 * R_M).toFixed(0)} m; the grabbed ground is ${panErr.toFixed(1)} m from the pointer`);
    expect(Math.hypot(s1.lat - s0.lat, s1.lon - s0.lon), 'the drag moved the camera').toBeGreaterThan(1e-4);
    expect(panErr, 'the grabbed ground is under the pointer').toBeLessThan(60);
    expect(Math.abs(s1.pitch - s0.pitch), 'a pan keeps the tilt').toBeLessThan(1e-6);

    const gA = await pickAt(page, p0);
    const sA = await state(page);
    const pB = await drag(page, p0, 90, 50, { mods: ['Shift'] });
    const sB = await state(page);
    const gB = await pickAt(page, pB);
    console.log(`control (Shift = look): heading ${sA.heading.toFixed(1)} → ${sB.heading.toFixed(1)}, pitch ${sA.pitch.toFixed(1)} → ${sB.pitch.toFixed(1)}; the grabbed ground is ${gB ? angM(gA, gB).toFixed(0) : '—'} m from the pointer`);
    expect(sB.lat, 'looking does not move the eye').toBe(sA.lat);
    expect(sB.lon).toBe(sA.lon);
    expect(hdgDiff(sB.heading, sA.heading), 'looking turns the head').toBeGreaterThan(1);
    expect(gB ? angM(gA, gB) : Infinity, 'control: the ground does not follow a look').toBeGreaterThan(Math.max(150, panErr * 5));

    // ── 3. orbit about the ground under the pointer ──
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 6000, heading: 30, pitch: -50 }));
    await page.waitForTimeout(800);
    const pv = await barePoint(page, 0.5, 0.55);
    const pivot = await pickAt(page, pv);
    const o0 = await state(page);
    const cam0 = await page.evaluate(() => window.__evCamera());
    await drag(page, pv, 160, -40, { button: 'right' });
    const o1 = await state(page);
    const pivot1 = await pickAt(page, pv);
    console.log(`orbit: heading ${o0.heading.toFixed(1)} → ${o1.heading.toFixed(1)}, pitch ${o0.pitch.toFixed(1)} → ${o1.pitch.toFixed(1)}; the pivot's pixel now shows ground ${angM(pivot, pivot1).toFixed(0)} m away`);
    expect(hdgDiff(o1.heading, o0.heading + 40), 'a 160 px right-drag turns 40°').toBeLessThan(1.5);
    expect(o1.pitch - o0.pitch, 'dragging up tilts toward the horizon').toBeGreaterThan(5);
    expect(angM(pivot, pivot1), 'the pivot stays under its pixel').toBeLessThan(250);
    expect(Math.hypot(o1.lat - o0.lat, o1.lon - o0.lon), 'the eye swung round it').toBeGreaterThan(1e-3);
    expect(cam0.mode).toBe('free');

    // ── 4. the wheel zooms toward the pointer ──
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 40000, heading: 0, pitch: -60 }));
    await page.waitForTimeout(800);
    const pz = await barePoint(page, 0.6, 0.62);
    const z0 = await pickAt(page, pz);
    const a0 = (await state(page)).altM;
    await page.mouse.move(pz.x, pz.y);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(80); }
    await idle(page);
    const z1 = await pickAt(page, pz);
    const a1 = (await state(page)).altM;
    console.log(`zoom ${(a0 / 1000).toFixed(1)} → ${(a1 / 1000).toFixed(1)} km: the pointer's ground moved ${angM(z0, z1).toFixed(0)} m`);
    expect(a1, 'the wheel zoomed in').toBeLessThan(a0 * 0.7);
    expect(angM(z0, z1), 'the pointer\'s ground stayed under it').toBeLessThan(a0 * 0.01);

    // ── 5. from the ground, up ──
    await page.click('#ev-gimbal button[data-gm="ground"]');
    await idle(page, 40_000);
    const gnd = await state(page);
    const camG = await page.evaluate(() => window.__evCamera());
    const radial = camG.pos.map((c) => c / len3(camG.pos));
    const right = [camG.fwd[1] * camG.up[2] - camG.fwd[2] * camG.up[1], camG.fwd[2] * camG.up[0] - camG.fwd[0] * camG.up[2], camG.fwd[0] * camG.up[1] - camG.fwd[1] * camG.up[0]];
    console.log(`ground: ${gnd.altM.toFixed(0)} m above the ground, pitch ${gnd.pitch.toFixed(2)}°, horizon roll ${(Math.asin(dot3(right, radial)) * 180 / Math.PI).toFixed(4)}°`);
    expect(gnd.altM, 'down at the clearance').toBeLessThan(302);
    expect(Math.abs(gnd.pitch + 1), 'looking along the horizon').toBeLessThan(0.2);
    expect(Math.abs(dot3(right, radial)), 'the horizon is level').toBeLessThan(1e-4);
    expect(Math.abs(dot3(camG.fwd, radial)), 'the view is level').toBeLessThan(0.05);

    await page.keyboard.press('u');
    await idle(page, 40_000);
    const sky = await state(page);
    const camS = await page.evaluate(() => window.__evCamera());
    expect(Math.abs(sky.pitch - 45), 'U looks 45° up').toBeLessThan(0.2);
    expect(dot3(camS.fwd, camS.pos.map((c) => c / len3(camS.pos))), 'the camera really looks up').toBeGreaterThan(0.69);
    expect(sky.lat).toBe(gnd.lat);
    // CONTROL: the Fly camera stops at 30° up.
    const flyMax = await page.evaluate(() => { window.__evCameraMode.set('fly', { lat: 40, lon: -105, altM: 300, heading: 0, pitch: 80 }); return window.__evCameraMode.state().pitch; });
    expect(flyMax, 'control: Fly cannot look higher than 30°').toBe(30);
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 300, heading: 90, pitch: 89 }));
    await page.waitForTimeout(600);
    expect((await state(page)).pitch, 'the gimbal reaches 89° up').toBe(89);

    // ── 6. keys, lens, Esc ──
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 2000, heading: 90, pitch: -10 }));
    await page.waitForTimeout(600);
    const k0 = await state(page);
    const pk = await barePoint(page, 0.5, 0.5);
    await page.mouse.move(pk.x, pk.y);
    await page.keyboard.down('w'); await page.waitForTimeout(1_500); await page.keyboard.up('w');
    await idle(page);
    const k1 = await state(page);
    console.log(`W: moved ${((k1.lon - k0.lon) * Math.PI / 180 * R_M * Math.cos(40 * Math.PI / 180)).toFixed(0)} m east, ${((k1.lat - k0.lat) * Math.PI / 180 * R_M).toFixed(1)} m north`);
    expect(k1.lon, 'W moved along the heading (east)').toBeGreaterThan(k0.lon + 1e-4);
    expect(Math.abs(k1.lat - k0.lat) * Math.PI / 180 * R_M, 'and not across it').toBeLessThan(30);
    await page.keyboard.down('ArrowUp'); await page.waitForTimeout(700); await page.keyboard.up('ArrowUp');
    await idle(page);
    expect((await state(page)).pitch, 'the up arrow tilts the head up').toBeGreaterThan(k1.pitch + 3);

    await page.keyboard.press(']'); await page.keyboard.press(']');
    await page.waitForTimeout(500);
    expect((await page.evaluate(() => window.__evCamera())).fov, '] widens the lens').toBe(48);
    await expect(page.locator('#ev-gm-lens-v')).toHaveText('48°');
    await expect(page.locator('#ev-gm-read')).toContainText('ALT');
    await expect(page.locator('#ev-gm-read')).toContainText('HRZN');

    // ── 7. two fingers ──
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 30000, heading: 0, pitch: -70 }));
    await page.waitForTimeout(800);
    const t0 = await state(page);
    const box = await canvasBox(page);
    await page.evaluate(([l, t, W, H]) => {
        const c = document.getElementById('c');
        const ev = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: l + x, clientY: t + y, button: type === 'pointermove' ? -1 : 0, buttons: 1, bubbles: true, cancelable: true }));
        const cx = W * 0.5, cy = H * 0.55;
        ev('pointerdown', 11, cx - 40, cy); ev('pointerdown', 12, cx + 40, cy);
        for (let i = 1; i <= 10; i++) { ev('pointermove', 11, cx - 40 - 6 * i, cy); ev('pointermove', 12, cx + 40 + 6 * i, cy); }
        ev('pointerup', 11, cx - 100, cy); ev('pointerup', 12, cx + 100, cy);
    }, [box.left, box.top, box.W, box.H]);
    await page.waitForTimeout(500);
    const t1 = await state(page);
    console.log(`pinch ×2.5: ${(t0.altM / 1000).toFixed(1)} → ${(t1.altM / 1000).toFixed(1)} km`);
    expect(t1.altM, 'fingers apart zoom in').toBeLessThan(t0.altM * 0.6);
    await page.evaluate(([l, t, W, H]) => {
        const c = document.getElementById('c');
        const ev = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 21, clientX: l + x, clientY: t + y, button: type === 'pointermove' ? -1 : 0, buttons: 1, bubbles: true, cancelable: true }));
        const cx = W * 0.5, cy = H * 0.55, r = 60;
        const at = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
        ev('pointerdown', 21, ...at(Math.PI)); ev('pointerdown', 22, ...at(0));
        for (let i = 1; i <= 12; i++) { const a = i * Math.PI / 72; ev('pointermove', 21, ...at(Math.PI + a)); ev('pointermove', 22, ...at(a)); }
        ev('pointerup', 21, ...at(Math.PI + Math.PI / 6)); ev('pointerup', 22, ...at(Math.PI / 6));
    }, [box.left, box.top, box.W, box.H]);
    await page.waitForTimeout(500);
    const t2 = await state(page);
    console.log(`twist 30°: heading ${t1.heading.toFixed(1)} → ${t2.heading.toFixed(1)}`);
    expect(hdgDiff(t2.heading, t1.heading), 'a twist turns the heading').toBeGreaterThan(15);
    expect(hdgDiff(t2.heading, t1.heading)).toBeLessThan(31);

    // Esc hands back to the orbit rig, with its lens and its +Y.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    const back = await page.evaluate(() => window.__evCamera());
    expect(back.mode).toBe('orbit');
    expect(back.controls).toBe(true);
    expect(back.fov, 'the lens is given back').toBe(40);
    expect(back.up).toEqual([0, 1, 0]);
    await expect(page.locator('#ev-gimbal')).toHaveAttribute('data-live', 'false');
    expect(errors).toEqual([]);
});

test('from the ground the gimbal draws the horizon and the sky above it', async ({ page }) => {
    const errors = await boot(page, '', { clouds: false });
    // Noon-ish Sun over the place, camera on the ground clearance looking along the horizon.
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 300, heading: 0, pitch: 12 }));
    await page.waitForTimeout(1_500);
    await page.evaluate(() => {
        const c = window.__evCamera(), n = Math.hypot(...c.pos);
        window.__evSetSunDir(c.pos[0] / n, c.pos[1] / n, c.pos[2] / n);
    });
    await page.waitForTimeout(6_000);
    const { img } = await canvasShot(page);
    const band = (y0, y1) => { let s = 0, n = 0; for (let y = Math.floor(img.height * y0); y < img.height * y1; y += 4) for (let x = Math.floor(img.width * 0.35); x < img.width * 0.65; x += 4) { s += lum(img, x, y); n++; } return s / n; };
    const top = band(0.12, 0.3), low = band(0.8, 0.95);
    console.log(`looking 12° up from 300 m: sky ${top.toFixed(1)}, ground ${low.toFixed(1)} (display levels)`);
    expect(top, 'the sky is drawn above the horizon').toBeGreaterThan(40);
    // CONTROL: with the inside-atmosphere sky off the same frame's sky is space.
    const off = await page.evaluate(() => { const s = window.__evSky?.(); if (!s?.force) return false; s.force(0); return true; });
    if (off) {
        await page.waitForTimeout(3_000);
        const { img: dark } = await canvasShot(page);
        let s = 0, n = 0;
        for (let y = Math.floor(dark.height * 0.12); y < dark.height * 0.3; y += 4) for (let x = Math.floor(dark.width * 0.35); x < dark.width * 0.65; x += 4) { s += lum(dark, x, y); n++; }
        console.log(`control (sky model off): ${(s / n).toFixed(1)}`);
        expect(s / n, 'control: without the sky model it is darker').toBeLessThan(top * 0.7);
    }
    expect(errors).toEqual([]);
});

// The instrument: a 3-D attitude ball by itself in the lower-left corner of the stage.
// Dragging it takes the Gimbal camera and turns the view by the kernel's ballDrag —
// one ball radius of travel is one radian; a drag the other way is the control.
test('the attitude ball stands alone in the lower left and drives the camera', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = await boot(page, '', { clouds: false });
    // (The cookie-consent banner covers the bottom of every page on a first visit.)
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.waitForTimeout(1_500);
    const measure = () => page.evaluate(() => {
        const r = (id) => { const e = document.querySelector(id); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
        const hit = (a, b) => a && b && b.w > 0 && b.h > 0 && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
        const g = r('#ev-gimbal'), app = r('#app');
        const others = ['#layer-panel', '#sw-bar', '#time-controls', '#ev-verdict-card', '#storm-watch-panel', '#loc-panel', '#hud', '#wx-panel'];
        return { g, app, inPanel: !!document.querySelector('#layer-panel #ev-gimbal'), overlaps: others.filter(id => hit(g, r(id))) };
    });
    const geo = await measure();
    console.log('gimbal instrument', JSON.stringify(geo));
    expect(geo.inPanel, 'not inside the layer panel').toBe(false);
    expect(geo.g.l - geo.app.l, 'in the left half, beside any open left-hand panel').toBeLessThan(geo.app.w / 2);
    expect(geo.app.b - geo.g.b, 'at the bottom edge').toBeLessThan(60);
    expect(geo.g.b, 'inside the first screen').toBeLessThanOrEqual(900);
    expect(geo.overlaps, 'covers no other panel').toEqual([]);
    await expect(page.locator('#ev-gimbal')).toHaveAttribute('data-live', 'false');
    // With the left-hand panels out of the corner it stands in the corner itself.
    await page.addStyleTag({ content: '#ev-verdict-card, #storm-watch-panel, #wx-panel { display:none !important; }' });
    await page.waitForTimeout(1_500);
    const corner = await measure();
    expect(corner.g.l - corner.app.l, 'the true corner when nothing is in it').toBeLessThan(20);

    // Start from a known gimbal view, hand back to the orbit camera, then grab the ball.
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 20_000, heading: 30, pitch: -40 }));
    await page.waitForTimeout(800);
    const box = await page.locator('#ev-gm-ball').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const drag = async (dx, dy) => {
        await page.mouse.move(cx, cy); await page.mouse.down();
        for (let i = 1; i <= 6; i++) await page.mouse.move(cx + dx * i / 6, cy + dy * i / 6);
        await page.mouse.up(); await page.waitForTimeout(500);
        return page.evaluate(() => window.__evCameraMode.state());
    };
    const s0 = await page.evaluate(() => window.__evCameraMode.state());
    const s1 = await drag(-23, 0);                    // half a radius left ⇒ half a radian right
    const turn = ((s1.heading - s0.heading + 540) % 360) - 180;
    console.log('ball drag: heading', s0.heading.toFixed(1), '→', s1.heading.toFixed(1), 'pitch', s1.pitch.toFixed(1));
    expect(Math.abs(turn - 0.5 * 180 / Math.PI), 'half a radius is half a radian').toBeLessThan(2);
    expect(Math.abs(s1.pitch - s0.pitch)).toBeLessThan(1);
    const s2 = await drag(23, 0);                     // control: the other way undoes it
    expect(Math.abs(((s2.heading - s0.heading + 540) % 360) - 180)).toBeLessThan(2);
    const s3 = await drag(0, 12);                     // down ⇒ the view tilts up
    expect(s3.pitch - s2.pitch).toBeGreaterThan(8);

    // From the orbit camera, touching the ball takes the Gimbal camera.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    expect((await page.evaluate(() => window.__evCamera())).mode).toBe('orbit');
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 4, cy); await page.mouse.up();
    await page.waitForTimeout(600);
    expect((await page.evaluate(() => window.__evCamera())).mode).toBe('free');
    await expect(page.locator('#ev-gimbal')).toHaveAttribute('data-live', 'true');

    // The keys round the ball: a held move key travels over the ground, N turns north up,
    // the list of controls opens, and ORBIT hands the camera back.
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 20_000, heading: 60, pitch: -30 }));
    await page.waitForTimeout(600);
    const m0 = await page.evaluate(() => window.__evCameraMode.state());
    const fwd = await page.locator('#ev-gimbal button[data-hold="w"]').boundingBox();
    await page.mouse.move(fwd.x + fwd.width / 2, fwd.y + fwd.height / 2);
    await page.mouse.down(); await page.waitForTimeout(1_200); await page.mouse.up();
    await page.waitForTimeout(600);
    const m1 = await page.evaluate(() => window.__evCameraMode.state());
    const movedKm = Math.hypot((m1.lat - m0.lat) * 111.2, (m1.lon - m0.lon) * 111.2 * Math.cos(40 * Math.PI / 180));
    console.log('held forward key: moved', movedKm.toFixed(2), 'km, heading', m1.heading.toFixed(1));
    expect(movedKm, 'a held key moves the eye').toBeGreaterThan(0.5);
    expect(m1.lon, 'forward at heading 60 is east').toBeGreaterThan(m0.lon);
    expect(Math.abs(m1.altM / m0.altM - 1), 'and keeps the height').toBeLessThan(0.02);
    // Released, it eases to a stop (a few frames — seconds on a software renderer).
    await expect.poll(async () => {
        const a = await page.evaluate(() => window.__evCameraMode.state());
        await page.waitForTimeout(700);
        const b = await page.evaluate(() => window.__evCameraMode.state());
        return Math.hypot(b.lat - a.lat, b.lon - a.lon);
    }, { timeout: 30_000, message: 'released, it stops' }).toBeLessThan(1e-7);
    await page.click('#ev-gimbal button[data-gm="north"]');
    await expect.poll(async () => {
        const n = await page.evaluate(() => window.__evCameraMode.state());
        return Math.abs(((n.heading + 540) % 360) - 180);
    }, { timeout: 30_000, message: 'N turns north up' }).toBeLessThan(1.5);
    await page.click('#ev-gm-help-btn');
    await expect(page.locator('#ev-gm-help')).toBeVisible();
    await page.click('#ev-gm-help-btn');
    await expect(page.locator('#ev-gm-help')).toBeHidden();
    await page.click('#ev-gm-exit');
    await page.waitForTimeout(600);
    expect((await page.evaluate(() => window.__evCamera())).mode).toBe('orbit');

    // The ball is drawn: the sky half is lighter than the ground half on a level view.
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 40, lon: -105, altM: 20_000, heading: 0, pitch: 0 }));
    await page.waitForTimeout(600);
    const px = await page.evaluate(() => {
        const c = document.getElementById('ev-gm-ball'), g = c.getContext('2d'), k = c.width / 132;
        const at = (x, y) => Array.from(g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data);
        return { sky: at(54, 44), ground: at(54, 90) };
    });
    expect(px.sky[2], 'sky above the horizon line').toBeGreaterThan(px.ground[2] + 25);
    expect(errors).toEqual([]);
});
