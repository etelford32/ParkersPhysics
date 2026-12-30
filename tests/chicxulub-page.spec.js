// chicxulub-page.spec.js — browser gate for chicxulub.html
//   npx playwright test tests/chicxulub-page.spec.js
// The page has no feeds: everything it draws comes from js/chicxulub/*.
import { test, expect } from '@playwright/test';

const NOISE = /supabase|Failed to load resource|ERR_|net::|favicon/i;

async function boot(page) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !NOISE.test(m.text())) errors.push(m.text()); });
    await page.goto('/chicxulub.html');
    await page.waitForFunction(() => window.__chicxulub);
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    // the long explanations and the deeper charts are folded away (tests/chicxulub-layout.spec.js); this file checks what is in them
    await page.evaluate(() => { for (const d of document.querySelectorAll('.chx-more')) d.open = true; });
    return errors;
}
/** Press something in the Layers menu, and close it again (it hangs over the picture). */
async function layer(page, selector) {
    await page.evaluate(() => { document.getElementById('chx-layers').open = true; });
    await page.locator(selector).click();
    await page.evaluate(() => { document.getElementById('chx-layers').open = false; });
}

test('renders the reconstruction from the kernels, with no errors', async ({ page }) => {
    const errors = await boot(page);
    await expect(page.locator('#chx-tiles .chx-tile')).toHaveCount(7);
    const k = await page.evaluate(() => {
        const c = window.__chicxulub;
        return { d: c.base.diameterKm.med, v: c.base.speedKms.med, rows: c.O.allRows().length };
    });
    await expect(page.locator('#chx-tiles .chx-tile').first()).toContainText(`${Math.round(k.d)} km`);
    await expect(page.locator('#chx-evidence tbody tr:not(.grp)')).toHaveCount(k.rows);
    // every rung of the ladder is on the page, as many times as the table has it — nothing silently promoted
    const rung = await page.evaluate(() => { const r = window.__chicxulub.O.allRows(), n = (v) => r.filter((q) => q.verified === v).length; return { ok: n(true) + n('quoted'), mid: n('search'), no: n(false) }; });
    for (const [cls, n] of Object.entries(rung)) { expect(n).toBeGreaterThan(0); await expect(page.locator(`#chx-evidence .chx-badge.${cls}`)).toHaveCount(n); }
    // a row that was read links to the paper it was read in; one that was not has no link
    const so = page.locator('#chx-evidence tr[data-row="volatiles/sulfurGt"]'); await expect(so).toContainText('67 ± 39 Gt'); await expect(so.locator('a')).toHaveAttribute('href', 'https://doi.org/10.1038/s41467-024-55145-6');
    await expect(page.locator('#chx-evidence tr', { has: page.locator('.chx-badge.mid') }).locator('a')).toHaveCount(0);
    await expect(page.locator('#chx-evidence-sum')).toContainText(`${rung.ok} were read in a published paper`);
    // the test it had never seen: the page's number is the kernel's, inside the measured range
    const tanis = await page.evaluate(() => { const c = window.__chicxulub, s = c.O.EJECTA_SITES.find((q) => q.name.startsWith('Tanis')); return { cm: c.M.ejectaThickness(c.FWD.transientKm * 1000, c.R.siteDistanceKm(s) * 1000) * 100, lo: s.loM * 100, hi: s.hiM * 100 }; });
    expect(tanis.cm).toBeGreaterThan(tanis.lo); expect(tanis.cm).toBeLessThan(tanis.hi); await expect(page.locator('#chx-corrections li[data-id="tanis"]')).toContainText(`says ${tanis.cm.toFixed(1)} cm`);
    await expect(page.locator('#chx-corrections li')).toHaveCount(8);
    await expect(page.locator('#chx-orbit svg path')).toHaveCount(1);
    await expect(page.locator('#chx-hours rect[data-hr]')).toHaveCount(48);
    await expect(page.locator('#chx-ejecta svg')).toBeVisible();
    await expect(page.locator('#chx-climate svg')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('the evidence switch changes the answer; all-iridium needs comet speed', async ({ page }) => {
    await boot(page);
    const kv = page.locator('#chx-post-kv');
    const before = await kv.innerText();
    await page.locator('#chx-scenario button[data-v="all-iridium"]').click();
    await expect(kv).not.toHaveText(before);
    await expect(kv).toContainText('all of it (imposed)');
    await expect(page.locator('#chx-post-note')).toContainText('comet');
    await page.locator('#chx-scenario button[data-v="asteroid"]').click();
    await page.locator('#chx-rim button[data-v="190"]').click();
    const d190 = await page.evaluate(() => window.__chicxulub.R.reconstructImpactor({ scenario: 'asteroid', craterKm: 190 }).diameterKm.med);
    await expect(kv).toContainText(`${d190.toFixed(1)} km`);
});

test('trajectory: picking an hour redraws the orbit; a slow arrival constrains nothing', async ({ page }) => {
    await boot(page);
    const kv = page.locator('#chx-orbit-kv');
    const before = await kv.innerText();
    await page.locator('#chx-hours rect[data-hr="15"]').click();
    await expect(page.locator('#chx-hr-o')).toHaveText('15:00');
    await expect(kv).not.toHaveText(before);
    await page.locator('#chx-v').fill('12');
    await expect(page.locator('#chx-traj-note')).toContainText('every hour of the day');
});

test('distance slider reorders the timeline; phone width does not overflow', async ({ page }) => {
    await boot(page);
    await page.locator('#chx-r').fill('0.1');
    const near = await page.locator('#chx-timeline').innerText();
    await page.locator('#chx-r').fill('0.95');
    const far = await page.locator('#chx-timeline').innerText();
    expect(far).not.toEqual(near);
    expect(far).toContain('below the horizon');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('3-D stage: the asteroid comes down the reconstructed path and the hole opens', async ({ page }) => {
    test.setTimeout(120000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 60000 });
    await expect(page.locator('#chx-stage-fail')).toBeHidden();
    const at = (t) => page.evaluate((tt) => {
        const c = window.__chicxulub; c.setStageTime(tt); c.stage.renderNow();
        const st = c.SM.impactorState(c.TL, tt);
        return { p: c.stage.probe(), st, hole: c.SM.surfaceHeightKm(c.TL, 0, tt, 0), clock: document.getElementById('chx-stage-clock').textContent,
                 phase: document.querySelector('#chx-stage-phase b').textContent };
    }, t);
    // before impact: the drawn rock is where the kernel says (east → x, up → y, north → −z), at true radius
    const a = await at(-8);
    expect(a.p.rock.visible).toBe(true);
    expect(a.p.rock.x).toBeCloseTo(a.st.east, 6); expect(a.p.rock.y).toBeCloseTo(a.st.up, 6); expect(a.p.rock.z).toBeCloseTo(-a.st.north, 6);
    expect(a.p.rock.radius).toBeCloseTo(a.st.radiusKm, 6);
    expect(a.p.rock.x).toBeGreaterThan(0); expect(a.p.rock.z).toBeLessThan(0);          // north-east
    expect(a.p.centreY).toBeCloseTo(0, 6); expect(a.p.fireball.visible).toBe(false);
    expect(a.clock).toBe('T−8.0 s');
    // in the air the body trails a glowing wake as long as the air it has crossed; above the air there is none
    // (it crosses the 100 km line ~7 s before contact, so at T−8 it is still in space)
    expect(a.p.wake.visible).toBe(false); expect(a.p.fragments.airborne).toBe(0);
    const inAir = await at(-3); expect(inAir.p.wake.visible).toBe(true);
    expect(inAir.p.wake.length).toBeGreaterThan(inAir.st.radiusKm); expect(inAir.p.wake.length).toBeLessThan(200);
    // after: the rock is gone, the ground at the centre is the kernel's depth, fire and curtain are up
    const b = await at(40);
    expect(b.p.rock.visible).toBe(false);
    expect(b.p.centreY).toBeCloseTo(b.hole, 4); expect(b.hole).toBeLessThan(-15);
    expect(b.p.fireball.visible).toBe(true); expect(b.p.curtain.visible).toBe(true);
    expect(b.phase).toBe('The hole opens');
    // the curtain is made of the kernel's fragments: the count in flight is the kernel's own
    const fr = await page.evaluate(() => { const c = window.__chicxulub, F = c.SM.ejectaFragments(c.TL, { n: 5000 }); return F.filter((f) => c.SM.fragmentAt(f, 40)).length; });
    expect(b.p.fragments.drawn).toBe(true); expect(b.p.fragments.airborne).toBe(fr); expect(fr).toBeGreaterThan(500);
    // relief ×5 scales the ground only
    await layer(page, '#chx-exag button[data-v="5"]');
    const c = await at(40);
    expect(c.p.centreY).toBeCloseTo(5 * b.hole, 3);
    await expect(page.locator('#chx-stage-note')).toContainText('×5');
    // the finished basin at ×5 is drawn — the planet sphere has a hole under it (it used to swallow the floor, which read as sky) —
    // and it casts shadows
    const floor = await page.evaluate(() => {
        // (read without the air: 150 km of haze turns distant rock blue, as it does on Earth — this check is about WHAT is drawn there)
        const c = window.__chicxulub; c.stage.setAir(false); c.stage.setSea(false); c.stage.fly('crater', { instant: true }); c.setStageTime(900); c.stage.renderNow();
        const gl = c.stage.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(4);
        gl.readPixels(Math.floor(w / 2), Math.floor(h / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const out = { r: px[0], b: px[2], probe: c.stage.probe() }; c.stage.setSea(true); return out;
    });
    expect(floor.probe.globe.holeKm).toBeGreaterThan(150); expect(floor.probe.globe.shadows).toBe(true);
    expect(floor.r).toBeGreaterThanOrEqual(floor.b);                  // rock, not the blue of sky or planet
    // the sea comes back: dry crater when the collapse ends, sea a day later — drawn at the kernel's level, and the
    // same pixel without the sea is rock (the control)
    const sea = await page.evaluate(() => {
        const c = window.__chicxulub, S = c.SM.seaTimeline(c.TL), read = () => {
            c.stage.fly('crater', { instant: true }); c.stage.renderNow();
            const gl = c.stage.renderer.getContext(), px = new Uint8Array(4);
            gl.readPixels(Math.floor(gl.drawingBufferWidth / 2), Math.floor(gl.drawingBufferHeight / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            return { r: px[0], g: px[1], b: px[2] };
        };
        c.setStageTime(c.TL.collapseEndS - 1); const dry = c.stage.probe().water;
        c.setStageTime(S.inflowS + 240); const sheet = c.stage.probe().water;
        c.setStageTime(S.inflowS + 86400); const full = c.stage.probe().water, px = read(), st = c.stage.state;
        c.stage.setSea(false); const off = read(); c.stage.setSea(true);
        return { dry, sheet, full, px, off, filled: st.filled, level: S.levelKm, exag: st.exaggeration, hi: c.TARGET?.waterDepthKm?.hi };
    });
    expect(sea.full.centreY).toBeCloseTo(sea.level * sea.exag, 2);
    expect(sea.full.centreAlpha).toBeGreaterThan(0.5); expect(sea.filled).toBeCloseTo(1, 3);
    expect(sea.full.wet).toBeGreaterThan(sea.dry.wet);
    // the sloping floor, read off the drawn water: deep at the NE edge, shallow at the SW; the sheet racing in is moving water
    expect(sea.full.deepNE).toBeGreaterThan(1.7); expect(sea.full.deepSW).toBeLessThan(0.3); expect(sea.full.deepSW).toBeGreaterThan(0.05);
    expect(sea.sheet.flowing).toBeGreaterThan(200); expect(sea.full.flowing).toBeLessThan(sea.sheet.flowing / 4);
    expect(sea.px.b).toBeGreaterThan(sea.px.r);                         // water over the crater
    expect(sea.off.r).toBeGreaterThanOrEqual(sea.off.b);                // control: the same pixel without it is rock
    // no seam through the sea: from straight above, a row across the flooded basin is even (a faded graticule line once wrote
    // depth at opacity 0 and cut a dark line through the water — 51 counts of dip on this row before the fix)
    const seam = await page.evaluate(() => {
        const c = window.__chicxulub, S = c.SM.seaTimeline(c.TL); c.setStageTime(S.inflowS + 3600); c.stage.pose([0, 400, 1], [0, 0, 0]); c.stage.renderNow();
        const gl = c.stage.renderer.getContext(), W = gl.drawingBufferWidth, Hh = gl.drawingBufferHeight, px = new Uint8Array(4 * 41);
        gl.readPixels(Math.floor(W / 2) - 20, Math.floor(Hh * 0.55), 41, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let mn = 999, avg = 0; for (let i = 0; i < 41; i++) { const l = px[4 * i] + px[4 * i + 1] + px[4 * i + 2]; avg += l / 41; mn = Math.min(mn, l); }
        return avg - mn;
    });
    expect(seam).toBeLessThan(15);
    await page.evaluate(() => window.__chicxulub.stage.setAir(true));
    await layer(page, '#chx-exag button[data-v="1"]');
    // the canvas is actually lit (not a black or blown-out frame)
    const lum = await page.evaluate(() => {
        const c = window.__chicxulub; c.stage.fly('crater', { instant: true }); c.setStageTime(230); c.stage.renderNow();
        const gl = c.stage.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * 4);
        gl.readPixels(0, Math.floor(h / 2), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let s = 0, white = 0; for (let i = 0; i < w; i++) { const l = (px[4 * i] + px[4 * i + 1] + px[4 * i + 2]) / 3; s += l; if (l > 250) white++; }
        return { mean: s / w, white: white / w };
    });
    expect(lum.mean).toBeGreaterThan(12); expect(lum.white).toBeLessThan(0.2);
    // a preset is a one-shot flight; camera.up never moves
    await page.locator('#chx-view button[data-v="region"]').click();
    await page.waitForFunction(() => !window.__chicxulub.stage.state.flying, null, { timeout: 30000 });
    const p = await page.evaluate(() => window.__chicxulub.stage.probe());
    expect(p.up).toEqual([0, 1, 0]); expect(p.camera[1]).toBeGreaterThan(400);
    expect(errors).toEqual([]);
});

test('3-D stage: play runs the clock forward and the slider takes it back', async ({ page }) => {
    test.setTimeout(120000);
    await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 60000 });
    const t0 = await page.evaluate(() => window.__chicxulub.state.W.t);
    expect(t0).toBe(-20);
    await page.locator('#chx-play').click();
    await page.waitForFunction((t) => window.__chicxulub.state.W.t > t + 2, t0, { timeout: 60000 });
    await page.locator('#chx-play').click();
    await expect(page.locator('#chx-play')).toHaveText('Play');
    await page.locator('#chx-time').fill('1');
    const end = await page.evaluate(() => ({ t: window.__chicxulub.state.W.t, end: window.__chicxulub.SM.LONG_END_S }));
    expect(end.t / end.end).toBeCloseTo(1, 6);
    await expect(page.locator('#chx-stage-phase b')).toHaveText('Warm again, not the same');
    await expect(page.locator('#chx-stage-clock')).toHaveText('T+30.0 years · April');
    await expect(page.locator('#chx-stage-kv')).toContainText('gone');
});

test('constraint lab: scorecard, held-out rows, and sliders that break rows', async ({ page }) => {
    test.setTimeout(120000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.labReady, null, { timeout: 90000 });
    const k = await page.evaluate(() => { const c = window.__chicxulub; return { chi2: c.FIT.chi2, d: c.FIT.vars.diameterKm, fitted: c.C.FITTED.length, held: c.C.HELD.length, outer: c.FIT.rows.find((r) => r.id === 'outerRing').z }; });
    await expect(page.locator('#chx-score tbody tr[data-row]')).toHaveCount(k.fitted + k.held);
    await expect(page.locator('#chx-chi')).toContainText('this is the best fit');
    await expect(page.locator('#chx-fit')).toBeDisabled();
    // the page prints the kernel's own z for a held-out row, and calls the outer ring a miss
    expect(Number(await page.locator('#chx-score tr[data-row="outerRing"]').getAttribute('data-z'))).toBeCloseTo(k.outer, 2);
    await expect(page.locator('#chx-score tr[data-row="outerRing"]')).toContainText('miss');
    await expect(page.locator('#chx-loo tbody tr')).toHaveCount(k.fitted);
    await expect(page.locator('#chx-loo tr[data-row="iridium"]')).toContainText('nothing else measures it');
    await expect(page.locator('#chx-modes li')).toHaveCount(5);
    await expect(page.locator('#chx-el tbody tr')).toHaveCount(5);
    await expect(page.locator('#chx-prof-diameterKm')).toContainText('km');
    // halve the diameter: the rim and iridium rows break, χ² rises, and Best fit brings it back
    await page.locator('#chx-var-diameterKm').fill('0.4');
    const bad = await page.evaluate(() => window.__chicxulub.C.evaluate(window.__chicxulub.LAB.vars).chi2);
    expect(bad).toBeGreaterThan(k.chi2 + 20);
    await expect(page.locator('#chx-score tr[data-row="rim"]')).toContainText('miss');
    await expect(page.locator('#chx-fit')).toBeEnabled();
    await page.locator('#chx-fit').click();
    await expect(page.locator('#chx-chi')).toContainText('this is the best fit');
    expect(await page.evaluate(() => window.__chicxulub.LAB.vars.diameterKm)).toBeCloseTo(k.d, 6);
    // the pair map is drawn, and choosing the same variable twice is repaired
    const lit = await page.evaluate(() => { const c = document.getElementById('chx-pair'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 120 && d[i + 2] > d[i] + 40) n++; return n / (d.length / 4); });
    expect(lit).toBeGreaterThan(0.01);
    await page.locator('#chx-px').selectOption('speedKms');
    expect(await page.locator('#chx-py').inputValue()).not.toBe('speedKms');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('one clock: marks jump the time, the camera follows the story, and the planet shows fronts and darkness', async ({ page }) => {
    test.setTimeout(120000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 60000 });
    const settle = () => page.waitForFunction(() => !window.__chicxulub.stage.state.flying, null, { timeout: 30000 });
    const snap = () => page.evaluate(() => { const c = window.__chicxulub; c.stage.renderNow(); return { W: { t: c.state.W.t, follow: c.state.W.follow, view: c.state.W.view }, p: c.stage.probe(), st: c.stage.state, fr: c.SM.frontsAt(c.state.W.t), slider: Number(document.getElementById('chx-time').value) }; });
    await expect(page.locator('#chx-clock-marks button')).toHaveCount(11);   // the scene's 10 + the antipode
    // every mark is the topmost element at its own centre (a lower row's box once covered the labels above it)
    await page.locator('#chx-clock').scrollIntoViewIfNeeded();
    const covered = await page.evaluate(() => [...document.querySelectorAll('#chx-clock-marks button')].filter((b) => {
        const q = b.getBoundingClientRect(), c = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); return !(c === b || b.contains(c));
    }).map((b) => b.dataset.ev));
    expect(covered).toEqual([]);
    // a mark sets the clock to the kernel's own event time and the slider to its position
    await page.locator('#chx-clock-marks button[data-ev="crater"]').click();
    await settle();
    let s = await snap();
    const ev = await page.evaluate(() => window.__chicxulub.EVENTS.find((e) => e.id === 'crater'));
    expect(s.W.t).toBeCloseTo(ev.t, 6); expect(s.slider).toBeCloseTo(ev.slider, 3);
    expect(s.W.view).toBe('crater');                                  // followed: approach → crater
    await expect(page.locator('#chx-view button[data-v="crater"]')).toHaveAttribute('aria-pressed', 'true');
    // hours later: the camera pulls back to the planet and the fronts are where the kernel says
    await page.evaluate(() => window.__chicxulub.setStageTime(30000));
    await settle();
    s = await snap();
    expect(s.W.view).toBe('planet'); expect(s.p.camera[1]).toBeGreaterThan(5000);
    expect(s.p.up).toEqual([0, 1, 0]);
    expect(s.p.fronts.P.visible).toBe(false);                         // P waves already right round the planet
    expect(s.p.fronts.blast.visible).toBe(true);
    const R = 6371, ang = (f) => Math.acos((f.y + R) / Math.hypot(f.x, f.y + R, f.z)) * R;
    // the tsunami on the planet is the baked run (sea it has crossed, the front a bright edge); with it switched off
    // the round estimate comes back at the kernel's distance — the control
    await page.waitForFunction(() => { const p = window.__chicxulub.stage.probe().tsunami; return p.loaded && p.visible && p.wetCells > 0; }, null, { timeout: 60000 });
    s = await snap();
    expect(s.p.tsunami.visible).toBe(true); expect(s.p.tsunami.wetCells).toBeGreaterThan(2000); expect(s.p.tsunami.frontCells).toBeGreaterThan(20);
    expect(s.p.tsunami.wetCells).toBeLessThan(s.p.tsunami.cells); expect(s.p.fronts.tsunami.visible).toBe(false);
    await page.evaluate(() => window.__chicxulub.stage.setTsunamiOn(false));
    await page.waitForFunction(() => !window.__chicxulub.stage.probe().tsunami.visible, null, { timeout: 30000 });   // (the stage applies a change on its next frame)
    s = await snap();
    expect(s.p.tsunami.visible).toBe(false); expect(s.p.fronts.tsunami.visible).toBe(true);
    expect(ang(s.p.fronts.tsunami) / s.fr.tsunami.km).toBeCloseTo(1, 2);
    await page.evaluate(() => window.__chicxulub.stage.setTsunamiOn(true));
    await page.waitForFunction(() => window.__chicxulub.stage.probe().tsunami.visible, null, { timeout: 30000 });
    s = await snap();
    expect(ang(s.p.fronts.blast) / s.fr.blast.km).toBeCloseTo(1, 2);
    await expect(page.locator('#chx-stage-kv')).toContainText('P right round the planet');
    // (a minute in, before the debris has closed over most of the planet: by 30,000 s it is already half dark)
    const bright = await page.evaluate(() => { const c = window.__chicxulub; c.setStageTime(60); c.stage.renderNow(); const b = c.stage.probe().globe.tint; c.setStageTime(30000); return b; }); expect(s.p.globe.tint).toBeLessThan(bright);
    // the dark years: the planet is drawn dimmer (never black) and the readout carries the number
    await page.locator('#chx-clock-marks button[data-ev="dark"]').click();
    await page.evaluate(() => { window.__chicxulub.setStageTime(window.__chicxulub.state.W.t * 3); document.getElementById('chx-dust').click(); });      // (the story leaves the dust out by now; here it is put back)
    s = await snap();
    expect(s.st.light).toBeLessThan(0.01);
    expect(s.p.globe.tint).toBeLessThan(0.6 * bright); expect(s.p.globe.tint).toBeGreaterThan(0.4);
    await expect(page.locator('#chx-stage-phase b')).toHaveText('The land freezes first');
    await expect(page.locator('#chx-stage-kv')).toContainText('of normal sunlight');
    // the frame is lit, not black, in the dark years
    const lum = await page.evaluate(() => { window.__chicxulub.stage.renderNow(); const gl = window.__chicxulub.stage.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * 4); gl.readPixels(0, Math.floor(h * 0.45), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); let m = 0; for (let i = 0; i < w; i++) m = Math.max(m, px[4 * i] + px[4 * i + 1] + px[4 * i + 2]); return m / 3; });
    expect(lum).toBeGreaterThan(18);
    // choosing a view by hand hands the camera to the reader: it no longer follows
    await page.locator('#chx-view button[data-v="region"]').click();
    await settle();
    await page.evaluate(() => window.__chicxulub.setStageTime(-5));
    s = await snap();
    expect(s.W.follow).toBe(false); expect(s.W.view).toBe('region');
    await expect(page.locator('#chx-follow')).toHaveAttribute('aria-pressed', 'false');
    // and turning it back on flies to the chapter the clock is in
    await page.locator('#chx-follow').click();
    await settle();
    expect((await snap()).W.view).toBe('approach');
    // a drag on the stage also releases it
    const box = await page.locator('#chx-stage').boundingBox();
    await page.locator('#chx-stage').scrollIntoViewIfNeeded();
    const bb = await page.locator('#chx-stage').boundingBox();
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await page.mouse.move(bb.x + bb.width / 2 + 40, bb.y + bb.height / 2 + 10, { steps: 4 }); await page.mouse.up();
    expect((await snap()).W.follow).toBe(false);
    expect(box.width).toBeGreaterThan(200);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('the earthquake and the volcanoes: drawn from seismic.js / volcanism.js, the ripple and the Deccan on the stage', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = await boot(page);
    await expect(page.locator('#chx-quake-tiles .chx-tile')).toHaveCount(5);
    const k = await page.evaluate(() => { const b = window.__chicxulub.quake(); return { M: b.q.magnitude, n: b.places.length, deccanDeg: b.assess.geometry.deg, gain: b.assess.antipodeGain }; });
    await expect(page.locator('#chx-quake-tiles .chx-tile').first()).toContainText(`M ${k.M.toFixed(1)}`);
    await expect(page.locator('#chx-quake-sites tbody tr')).toHaveCount(k.n);
    await expect(page.locator('#chx-quake-sites')).toContainText(`${Math.round(k.deccanDeg)}° from the crater`);
    await expect(page.locator('#chx-readings .chx-reading')).toHaveCount(3);
    // the published record: one row per number, each with its badge; only the magma constants unchecked
    await expect(page.locator('#chx-deccan-record tbody tr')).toHaveCount(8);
    await expect(page.locator('#chx-deccan-record .chx-badge.mid')).toHaveCount(7); await expect(page.locator('#chx-deccan-record .chx-badge.ok')).toHaveCount(0);      // seen in search results, none read
    await expect(page.locator('#chx-deccan-record tr[data-row="magma"] .chx-badge.no')).toHaveCount(1);
    // the dust and vortex models' recalled numbers: one row each, the badges are the kernels' own flags
    await expect(page.locator('#chx-air-record tbody tr')).toHaveCount(19);
    await expect(page.locator('#chx-air-record .chx-badge.mid')).toHaveCount(10);
    for (const id of ['bd-split', 'kzz-trop', 'ir', 'kyy-strat', 'kyy-trop', 'vortex-contrast', 'vortex-barrier', 'vortex-onset', 'start-cap'])
        await expect(page.locator(`#chx-air-record tr[data-row="${id}"] .chx-badge.no`)).toHaveCount(1);
    await expect(page.locator('#chx-air-record-note')).toContainText('10 of 19 numbers');
    await expect(page.locator('#chx-readings [data-reading="acceleration"]')).toContainText('Richards et al. (2015)');
    await expect(page.locator('#chx-readings [data-reading="antipode"]')).toContainText(`${k.gain.toFixed(0)}× harder`);
    await expect(page.locator('#chx-stress svg circle[data-tip]')).toHaveCount(k.n);
    await expect(page.locator('#chx-energy svg rect')).toHaveCount(4);
    // the stage: a ripple crosses the ground while the surface waves pass, and stops with "Show shaking" off
    await page.waitForFunction(() => window.__chicxulub.stageReady);
    test.skip(!(await page.evaluate(() => !!window.__chicxulub.stage)), 'no WebGL here');
    const at = (t) => page.evaluate((tt) => { const c = window.__chicxulub; c.setFollow(false); c.setStageTime(tt); return { p: c.stage.probe(), st: c.stage.state }; }, t);
    let s = await at(150);
    expect(s.st.shaking).toBe(true); expect(s.p.ripple).toBeGreaterThan(0.5);
    await expect(page.locator('#chx-stage-note')).toContainText(`shaking drawn ×${s.st.shakeX}`);
    await layer(page, '#chx-shake');
    s = await at(150);
    expect(s.st.shaking).toBe(false);
    await expect(page.locator('#chx-stage-note')).not.toContainText('shaking drawn');
    // the Deccan marker lights while its surface waves pass, and stands where the MAP's own plate model puts it: on India as drawn.
    // (The page's distances come from another model, whose Deccan is in this map's sea: tests/chicxulub-globe.mjs §4.)
    await page.waitForFunction(() => window.__chicxulub.landState, null, { timeout: 60_000 });
    const dec = await page.evaluate(() => window.__chicxulub.quake().places.find((p) => p.key === 'deccan'));
    s = await at(dec.w.rS + dec.w.trainS / 2);
    const d = s.p.sites.find((x) => x.key === 'deccan'), R = 6371;
    expect(d.lit).toBe(true);
    const onMap = s.p.planet.places.find((x) => x.key === 'deccan'), km = Math.acos((d.y + R) / Math.hypot(d.x, d.y + R, d.z)) * R;
    expect(d.onMap).toBe(true); expect(onMap.heightM).toBeGreaterThan(100); expect(km / (onMap.dDeg * Math.PI / 180 * R)).toBeCloseTo(1, 3);
    expect(Math.abs(km / dec.rKm - 1)).toBeLessThan(0.04);
    s = await at(dec.w.rS - 60);
    expect(s.p.sites.find((x) => x.key === 'deccan').lit).toBe(false);
    expect(errors).toEqual([]);
});

test('the air and the dust: drawn from atmosphere.js — the tunnel, the plume up it, the veil from far out only', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = await boot(page);
    await expect(page.locator('#chx-air-tiles .chx-tile')).toHaveCount(5);
    const k = await page.evaluate(() => { const { AT, SM } = window.__chicxulub, d = AT.dustModel(); return { darkYr: d.darkEndS / SM.YEAR_S, tau0: d.tau0 }; });
    await expect(page.locator('#chx-air-tiles .chx-tile').last()).toContainText(`${k.darkYr.toFixed(1)} yr`);
    await expect(page.locator('#chx-air-note')).toContainText(Math.round(k.tau0).toLocaleString('en-US'));
    await expect(page.locator('#chx-dust svg path')).toHaveCount(4);
    await page.waitForFunction(() => window.__chicxulub.stageReady);
    test.skip(!(await page.evaluate(() => !!window.__chicxulub.stage)), 'no WebGL here');
    const at = (t, view) => page.evaluate(async ([tt, v]) => {
        const c = window.__chicxulub; c.setFollow(false); c.setStageTime(tt); if (v) c.stage.fly(v, { instant: true });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return c.stage.probe();
    }, [t, view]);
    let p = await at(-2);
    expect(p.plume.visible).toBe(false); expect(p.tunnel.visible).toBe(false);
    p = await at(8, 'approach');
    const want = await page.evaluate(() => { const { AT, SM, TL } = window.__chicxulub, s = AT.plumeState(TL, 8); return Math.min(s.headKm, 3 * SM.REFERENCE.karmanKm / Math.sin(TL.angleDeg * Math.PI / 180)) * 0.92; });
    expect(p.plume.visible).toBe(true); expect(p.tunnel.visible).toBe(true);
    expect(p.plume.headKm / want).toBeCloseTo(1, 3);
    // the head goes UP the tunnel: back along the path the body came down
    const dir = await page.evaluate(() => window.__chicxulub.SM.travelDirection(window.__chicxulub.TL));
    expect(p.plume.head[1]).toBeGreaterThan(0);
    expect(p.plume.head[0] * -dir.east + p.plume.head[2] * dir.north).toBeGreaterThan(0);
    // the veil: thick an hour in, seen from the planet view; never drawn as a ceiling over the crater
    p = await at(3600, 'planet');
    expect(p.veil.visible).toBe(true); expect(p.veil.alpha).toBeGreaterThan(0.5); expect(p.veil.light).toBeLessThan(1e-6);
    expect(p.veil.drawnLiftKm).toBeLessThan(100);                     // at the dust's own height (it was drawn 20 times higher, a bubble round the planet)
    p = await at(3600, 'crater');
    expect(p.veil.visible).toBe(false);
    // gone once the dust is down (the column's clearing, 4.7 yr; the veil follows the column once it has run)
    await page.waitForFunction(() => window.__chicxulub.column?.run);
    p = await at(8 * 3.156e7, 'planet');
    expect(p.veil.column).toBe(true);
    expect(p.veil.alpha).toBeLessThan(0.01); expect(p.veil.visible).toBe(false);
    expect(errors).toEqual([]);
});

test('the dust in the air over time: maps, profile and veil drawn from dust-column.js', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.column?.run);
    const k = await page.evaluate(() => { const r = window.__chicxulub.column.run, Y = window.__chicxulub.SM.YEAR_S; return { dark: r.darkEndS / Y, clear: r.clearS / Y, pk: Math.max(...r.peakDT) }; });
    const tiles = page.locator('#chx-col-tiles .chx-tile');
    await expect(tiles).toHaveCount(4);
    await expect(tiles.nth(0)).toContainText(`${k.dark.toFixed(1)} yr`);
    await expect(tiles.nth(1)).toContainText(`${k.clear.toFixed(1)} yr`);
    await expect(tiles.nth(2)).toContainText(`+${Math.round(k.pk)} °C`);
    await expect(page.locator('#chx-col-map svg image')).toHaveCount(2);
    // the profile follows the slider: before the impact there is no dust, a year in there is
    const prof = (t) => page.evaluate(async (tt) => { window.__chicxulub.setStageTime(tt); await new Promise((r) => requestAnimationFrame(r)); return { head: document.querySelector('#chx-col-prof svg text:nth-of-type(5)')?.textContent ?? document.getElementById('chx-col-prof').textContent, now: document.getElementById('chx-col-now').getAttribute('visibility'), x: Number(document.getElementById('chx-col-now').getAttribute('x1')) }; }, t);
    const p0 = await prof(-5), p1 = await prof(3.156e7), p2 = await prof(2 * 3.156e7);
    expect(p0.now).toBe('hidden'); expect(p1.now).toBe('visible');
    expect(p2.x).toBeGreaterThan(p1.x);
    await expect(page.locator('#chx-col-prof')).toContainText('after');
    // the lofting cases arrive (worker, or inline) and the clear-sky time grows with the share of heat into rising
    await page.waitForFunction(() => window.__chicxulub.column?.loft, null, { timeout: 120_000 });
    const lofts = await page.evaluate(() => window.__chicxulub.column.loft.map((c) => c.clearS));
    expect(lofts[0]).toBeGreaterThan(k.clear * 3.156e7); expect(lofts[1]).toBeGreaterThan(lofts[0]);
    await expect(page.locator('#chx-loft svg path')).toHaveCount(4);
    await expect(page.locator('#chx-col-note')).toContainText('a column cannot answer');
    // hover reads the map back
    await page.locator('#chx-col-map').scrollIntoViewIfNeeded();
    const box = await page.locator('#chx-col-hit').boundingBox();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.2);
    await expect(page.locator('#chx-col-read')).toContainText('km up: dust');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('the dust across latitudes: maps, darkness by band, the return flow and a banded veil, from dust-zonal.js', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.zonal?.main, null, { timeout: 120_000 });
    const k = await page.evaluate(() => { const r = window.__chicxulub.zonal.main, Y = window.__chicxulub.SM.YEAR_S; return { dark: r.darkEndS / Y, J: r.J, bands: r.bandDarkEndS.map((x) => x / Y) }; });
    expect(k.J).toBe(18);
    await expect(page.locator('#chx-lat-tiles .chx-tile').nth(0)).toContainText(`${k.dark.toFixed(1)} yr`);
    expect(Math.max(k.bands[0], k.bands[17])).toBeGreaterThan(1.3 * Math.max(k.bands[8], k.bands[9]));
    await expect(page.locator('#chx-lat-map svg image')).toHaveCount(1);
    // the slice follows the slider: its heading names the time, and the latitude map's now line moves right
    const at = (t) => page.evaluate(async (tt) => { window.__chicxulub.setStageTime(tt); await new Promise((r) => requestAnimationFrame(r)); return { head: document.querySelector('#chx-lat-slice svg')?.textContent ?? '', now: document.getElementById('chx-lat-now').getAttribute('visibility'), x: Number(document.getElementById('chx-lat-now').getAttribute('x1')) }; }, t);
    const a0 = await at(-5), a1 = await at(3.156e7), a2 = await at(4 * 3.156e7);
    expect(a0.now).toBe('hidden'); expect(a1.now).toBe('visible'); expect(a2.x).toBeGreaterThan(a1.x);
    expect(a0.head).toContain('at the impact'); expect(a2.head).toContain('after');
    expect(await page.locator('#chx-lat-slice svg g path').count()).toBeGreaterThan(10);
    // the other runs arrive; the return flow weakens the lift, the single column lifts most
    await page.waitForFunction(() => { const z = window.__chicxulub.zonal; return z.noBD && z.cap && z.loft && z.loftNoReturn && window.__chicxulub.column?.loft; }, null, { timeout: 200_000 });
    const L = await page.evaluate(() => { const z = window.__chicxulub.zonal; return { lc: z.loft.clearS, ln: z.loftNoReturn.clearS ?? 1e12, c3: window.__chicxulub.column.loft.find((c) => c.loft === 0.3).clearS, bd: z.main.darkEndS, nobd: z.noBD.darkEndS }; });
    expect(L.lc).toBeLessThan(L.ln); expect(L.ln).toBeLessThan(L.c3); expect(L.bd).toBeGreaterThan(L.nobd);
    await expect(page.locator('#chx-lat-dark svg path')).toHaveCount(3);
    await expect(page.locator('#chx-lat-loft .chx-tile')).toHaveCount(4);
    await expect(page.locator('#chx-lat-note')).toContainText('does not explain');
    // the stage veil carries the bands, darker toward the poles at 3 years
    await page.evaluate(() => window.__chicxulub.setStageTime(3 * 3.156e7));
    await page.waitForFunction(() => window.__chicxulub.stage?.probe().veil.bands === 18, null, { timeout: 30_000 });
    const ba = await page.evaluate(() => window.__chicxulub.stage.probe().veil.bandAlpha);
    expect(ba[0]).toBeGreaterThan(ba[9]); expect(ba[17]).toBeGreaterThan(ba[8]);
    // hover reads both charts back
    await page.locator('#chx-lat-map').scrollIntoViewIfNeeded();
    const box = await page.locator('#chx-lat-hit').boundingBox();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await expect(page.locator('#chx-lat-read')).toContainText('optical depth');
    await page.locator('#chx-lat-dark').scrollIntoViewIfNeeded();
    const b2 = await page.locator('#chx-lat-dhit').boundingBox();
    await page.mouse.move(b2.x + b2.width * 0.5, b2.y + b2.height * 0.5);
    await expect(page.locator('#chx-lat-dark-read')).toContainText('the model:');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('the polar vortexes: the contrast over ten years, the wall on the slice and the ring on the stage follow the season', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    // every background run must have landed: each one redraws the chart, and a redraw mid-hover detaches the element under the mouse
    await page.waitForFunction(() => { const z = window.__chicxulub.zonal; return z?.main?.vortexKN && ['noVortex', 'noSeasons', 'noBD', 'cap', 'loft', 'loftNoReturn'].every((k) => z[k]); }, null, { timeout: 180_000 });
    await expect(page.locator('#chx-vx svg path')).toHaveCount(4);             // two lines in each of two panels
    await expect(page.locator('#chx-vx-tiles .chx-tile')).toHaveCount(4);
    await expect(page.locator('#chx-vx-note')).toContainText('recalled numbers');
    // the barrier numbers come from the kernel: held in more than twice as well with the vortex
    const bar = await page.evaluate(() => { const m = document.getElementById('chx-vx-note').textContent.match(/stays (\d+) % put behind it and only (\d+) %/); return m ? [Number(m[1]), Number(m[2])] : null; });
    expect(bar).not.toBeNull(); expect(100 - bar[0]).toBeLessThan((100 - bar[1]) / 3);
    // the slice: January (northern winter) has the northern wall, July the southern one
    const walls = (t) => page.evaluate(async (tt) => { window.__chicxulub.setStageTime(tt); await new Promise((r) => requestAnimationFrame(r)); const xs = [...document.querySelectorAll('#chx-lat-slice svg line')].filter((l) => l.getAttribute('stroke') === '#bfe0ff').map((l) => Number(l.getAttribute('x1'))); const mid = Number(document.querySelector('#chx-lat-slice svg image').getAttribute('x')) + Number(document.querySelector('#chx-lat-slice svg image').getAttribute('width')) / 2; return { n: xs.filter((x) => x > mid).length, s: xs.filter((x) => x < mid).length }; }, t);
    const Y = 3.156e7, jan = await walls(0.83 * Y), jul = await walls(1.33 * Y);
    expect(jan).toEqual({ n: 1, s: 0 }); expect(jul).toEqual({ n: 0, s: 1 });
    // negative control: a run with no vortex draws no wall
    const off = await page.evaluate(async () => { const z = window.__chicxulub.zonal, keep = z.main.vortexAt; z.main.vortexAt = null; window.__chicxulub.setStageTime(0.83 * 3.156e7 + 1); await new Promise((r) => requestAnimationFrame(r)); const n = [...document.querySelectorAll('#chx-lat-slice svg line')].filter((l) => l.getAttribute('stroke') === '#bfe0ff').length; z.main.vortexAt = keep; return n; });
    expect(off).toBe(0);
    // the chart reads back, and its now line follows the slider
    await page.locator('#chx-vx').scrollIntoViewIfNeeded();
    const box = await page.locator('#chx-vx-hit').boundingBox();
    await page.mouse.move(box.x + box.width * 0.085, box.y + box.height * 0.2);
    await expect(page.locator('#chx-vx-read')).toContainText('north: contrast');
    expect(await page.evaluate(() => document.getElementById('chx-vx-now').getAttribute('visibility'))).toBe('visible');
    // the stage: a ring about the northern pole in January, about the southern one in July
    await page.waitForFunction(() => window.__chicxulub.stageReady);
    if (await page.evaluate(() => !!window.__chicxulub.stage)) {
        await page.waitForFunction(() => window.__chicxulub.stage.probe().veil.bands === 18, null, { timeout: 30_000 }).catch(() => {});
        await page.locator('#chx-stage').scrollIntoViewIfNeeded();         // the stage draws only while on screen
        const ring = (t) => page.evaluate(async (tt) => { const c = window.__chicxulub; c.setFollow(false); c.setStageTime(tt); c.stage.fly('planet', { instant: true }); for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r)); return c.stage.probe().vortex; }, t);
        const rj = await ring(0.83 * Y), rl = await ring(1.33 * Y);
        expect(rj.north).toBeGreaterThan(0.9); expect(rj.south).toBe(0); expect(rj.ringsVisible).toEqual([true, false]);
        expect(rl.south).toBeGreaterThan(0.9); expect(rl.ringsVisible).toEqual([false, true]);
        // negative control: the same veil with no vortex in the run draws no ring
        const r0 = await page.evaluate(async () => { const c = window.__chicxulub, m = c.zonal.main, keep = m.vortexAt; m.vortexAt = null; c.setStageTime(0.83 * 3.156e7 + 2); for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r)); const v = c.stage.probe(); m.vortexAt = keep; return { rings: v.vortex.ringsVisible, veil: v.veil.visible }; });
        expect(r0.veil).toBe(true); expect(r0.rings).toEqual([false, false]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('the overturning\'s seasons: each pole sinks in its own winter, drawn from dust-zonal.js against the run without seasons', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.zonal?.main?.wEqMms && window.__chicxulub.zonal?.noSeasons?.wEqMms, null, { timeout: 120_000 });
    await expect(page.locator('#chx-bd svg path')).toHaveCount(5);              // three lines + two dashed no-season lines
    await expect(page.locator('#chx-bd-note')).toContainText('without them');
    // the note's numbers are the runs' own
    const note = await page.evaluate(() => { const z = window.__chicxulub.zonal, Y = 3.156e7, t = document.getElementById('chx-bd-note').textContent; return { t, dark: (z.main.darkEndS / Y).toFixed(2), dark0: (z.noSeasons.darkEndS / Y).toFixed(2) }; });
    expect(note.t).toContain(`dark for ${note.dark} years (${note.dark0} without them)`);
    // the readout in the first northern winter: the north pole sinks far harder than the south
    await page.locator('#chx-bd').scrollIntoViewIfNeeded();
    const box = await page.locator('#chx-bd-hit').boundingBox();
    await page.mouse.move(box.x + box.width * (0.83 / 3), box.y + box.height * 0.5);
    await expect(page.locator('#chx-bd-read')).toContainText('northern winter');
    const sink = await page.evaluate(() => { const m = document.getElementById('chx-bd-read').textContent.match(/north pole sinking ([\d.]+) · south pole (?:sinking|rising) ([\d.]+)/); return m ? [Number(m[1]), Number(m[2])] : null; });
    expect(sink).not.toBeNull(); expect(sink[0]).toBeGreaterThan(5 * sink[1]);
    // negative control: the run without seasons sinks the same at both poles all year
    const flat = await page.evaluate(() => { const r = window.__chicxulub.zonal.noSeasons, i = r.indexAt(0.83 * 3.156e7); return [r.wNorthMms[i], r.wSouthMms[i]]; });
    expect(Math.abs(flat[0] - flat[1])).toBeLessThan(0.02 * Math.abs(flat[0]));
    // the now line follows the slider and leaves the chart past three years
    const vis = (t) => page.evaluate(async (tt) => { window.__chicxulub.setStageTime(tt); await new Promise((r) => requestAnimationFrame(r)); return document.getElementById('chx-bd-now').getAttribute('visibility'); }, t);
    expect(await vis(1.0 * 3.156e7)).toBe('visible'); expect(await vis(5 * 3.156e7)).toBe('hidden');
    expect(errors).toEqual([]);
});

test('the dust veil from space is lit by the undimmed Sun: a bright day side and a dark night side however dark it is underneath', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady && window.__chicxulub.zonal?.main, null, { timeout: 180_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.locator('#chx-stage').scrollIntoViewIfNeeded();
    // left / right halves of the drawn ball, at 120 days (darkest under the dust); the Sun is up and to the left
    const halves = async () => {
        await page.evaluate(async () => { const c = window.__chicxulub; c.setFollow(false); c.setStageTime(120 * 86400); c.stage.fly('planet', { instant: true }); for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r)); });
        const bb = await page.locator('#chx-stage').boundingBox(); const buf = await page.screenshot({ clip: bb, animations: 'allow', timeout: 60_000 });
        return page.evaluate(async (b64) => {
            const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
            const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d'); g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, img.width, img.height).data, W = img.width, H = img.height;
            let x0 = W, x1 = 0; const row = Math.round(H * 0.5);
            for (let x = 0, run = 0; x < W; x++) { const i = 4 * (row * W + x); run = d[i] + d[i + 1] + d[i + 2] > 45 ? run + 1 : 0; if (run >= 12) { x0 = Math.min(x0, x - 11); x1 = x; } }      // the ball: a run of lit pixels no star is wide enough for
            const mean = (a, b) => { let s = 0, n = 0; for (let y = row - 20; y <= row + 20; y++) for (let x = a; x < b; x++) { const i = 4 * (y * W + x); s += d[i] + d[i + 1] + d[i + 2]; n++; } return s / n / 3; };
            const w = x1 - x0; return { w, left: mean(x0 + Math.round(w * 0.1), x0 + Math.round(w * 0.3)), right: mean(x1 - Math.round(w * 0.3), x1 - Math.round(w * 0.1)) };
        }, buf.toString('base64'));
    };
    const lit = await halves();
    expect(lit.w).toBeGreaterThan(100);
    expect(lit.left).toBeGreaterThan(60);                    // sunlit dust, though the ground beneath gets < 0.1 % of the light
    // negative control: light the veil from the right instead and the sunward (left) side goes to night
    await page.evaluate(() => window.__chicxulub.stage.setVeilSun([620, 230, 160]));
    const flip = await halves();
    expect(lit.left).toBeGreaterThan(2 * flip.left);
    expect(flip.right).toBeGreaterThan(lit.right);
    await page.evaluate(() => window.__chicxulub.stage.setVeilSun(null));
    expect(errors).toEqual([]);
});

test('the planet of 66 Ma: the map the tsunami was run over is on the globe, nothing round the back is labelled, the crater scene has no edge — each with the old bug as the control', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady && window.__chicxulub.landState, null, { timeout: 180_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    expect(await page.evaluate(() => window.__chicxulub.landState)).toBe('loaded');
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.locator('#chx-stage').scrollIntoViewIfNeeded();
    // read the drawn picture itself: the mean colour of a small square round each point (canvas px)
    const look = (view, pts, { t = -5, land = true, through = false, edge = true } = {}) => page.evaluate(({ view, pts, t, land, through, edge }) => {
        const c = window.__chicxulub, st = c.stage; c.setFollow(false); c.setStageTime(t); st.setLand(land); st.setLabelsThrough(through); st.setEdgeFade(edge);
        if (typeof view === 'string') st.fly(view, { instant: true }); else st.pose(...view);
        st.renderNow(); const gl = st.renderer.getContext(), dpr = st.renderer.getPixelRatio(), H = gl.drawingBufferHeight, px = new Uint8Array(5 * 5 * 4);
        const rgb = pts.map(([d, b]) => { const p = st.screenAt(d, b); if (!p.facing) return null; gl.readPixels(Math.round(p.x * dpr) - 2, H - Math.round(p.y * dpr) - 3, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, px); const o = [0, 0, 0]; for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) o[k] += px[i + k] / 25; return o; });
        const pr = st.probe(); return { rgb, sites: pr.sites, planet: pr.planet, crust: pr.land.visible };
    }, { view, pts, t, land, through, edge });
    // 1. land where the map has land, sea where it has sea (points chosen by the kernel's own field, well inside each)
    const pts = await page.evaluate(async () => {
        const PG = await import('/js/chicxulub/paleo-globe.js'), { PALEO_SITES, PALEO_BEARING_SHIFT_DEG } = await import('/js/chicxulub/paleo-sites.js');
        const dem = JSON.parse(await new Response((await fetch('/data/chicxulub/paleodem-66.json.gz')).body.pipeThrough(new DecompressionStream('gzip'))).text());
        const fr = PG.frameFor(dem, PALEO_SITES.chicxulub.today, PALEO_BEARING_SHIFT_DEG), f = PG.buildField(dem, fr), c = window.__chicxulub; c.setFollow(false); c.setStageTime(-5); c.stage.fly('planet', { instant: true }); c.stage.renderNow();
        const land = [], sea = []; for (let d = 14; d < 62; d += 4) for (let b = 100; b < 300; b += 8) { if (!c.stage.screenAt(d, b).facing) continue; const h = [-2, 0, 2].flatMap((x) => [-2, 0, 2].map((y) => PG.fieldHeight(f, ...PG.toMap(fr, d + x, b + 2 * y)))); if (Math.min(...h) > 100) land.push([d, b]); else if (Math.max(...h) < -1500) sea.push([d, b]); }
        return { land, sea };
    });
    expect(pts.land.length).toBeGreaterThan(4); expect(pts.sea.length).toBeGreaterThan(10);
    const warm = (r) => { const v = r.rgb.filter(Boolean).map((c) => c[0] - c[2]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
    const L = await look('planet', pts.land), Sea = await look('planet', pts.sea), off = await look('planet', pts.land, { land: false });
    expect(L.planet.places.length).toBe(10); expect(L.crust).toBe(false);
    expect(warm(L)).toBeGreaterThan(warm(Sea) + 20);
    expect(warm(off)).toBeLessThan(warm(L) - 20);                         // the control: continents switched off, the same points are sea-coloured
    // 2. the far side has no labels; drawn through the planet as they were, the antipode is back
    const tag = (r, k) => r.sites.find((x) => x.key === k).tagVisible;
    expect(tag(L, 'tanis')).toBe(true); expect(tag(L, 'antipode')).toBe(false); expect(tag(L, 'deccan')).toBe(false);
    const thr = await look('planet', [], { through: true }); expect(tag(thr, 'antipode')).toBe(true); expect(tag(thr, 'deccan')).toBe(true);
    // 3. no hard circle: the step in colour across the rim of the local scene (460 km = 4.14°), over sea all the way round
    const rim = []; for (let b = 0; b < 360; b += 10) rim.push([4.02, b], [4.26, b]);
    const step = async (edge) => { const r = (await look([[-300, 1150, 900], [0, 0, 0]], rim, { edge })).rgb; let s = 0, n = 0; for (let i = 0; i < r.length; i += 2) if (r[i] && r[i + 1]) { s += Math.hypot(...r[i].map((v, k) => v - r[i + 1][k])); n++; } return s / n; };
    const soft = await step(true), hard = await step(false);
    console.log(`rim step: ${soft.toFixed(1)} faded, ${hard.toFixed(1)} with the old edge`);
    expect(soft).toBeLessThan(0.6 * hard);
    await page.evaluate(() => { const st = window.__chicxulub.stage; st.setLand(true); st.setLabelsThrough(false); st.setEdgeFade(true); });
    expect(errors).toEqual([]);
});

test('if the 66 Ma elevation map does not load, the plate model\'s crust is laid on the globe instead, and the page says so', async ({ page }) => {
    test.setTimeout(240_000);
    await page.route('**/data/chicxulub/paleodem-66.json.gz', (r) => r.fulfill({ status: 404, body: 'no' }));
    await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady && window.__chicxulub.landState, null, { timeout: 180_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    expect(await page.evaluate(() => window.__chicxulub.landState)).toBe('crust');
    const p = await page.evaluate(() => { const c = window.__chicxulub; c.setFollow(false); c.setStageTime(30000); c.stage.fly('planet', { instant: true }); c.stage.renderNow(); return c.stage.probe(); });
    expect(p.planet).toBe(null); expect(p.land.visible).toBe(true); expect(p.land.rings).toBe(420);
    expect(Math.abs(p.land.coverage - 1)).toBeLessThan(0.005);            // three's triangulation covers exactly the crust
    expect(p.tsunami.visible).toBe(false); expect(p.fronts.tsunami.visible).toBe(true);        // no map of that sea, so no painted wave: the round estimate
    await expect(page.locator('#chx-stage-kv')).toContainText('did not load');
});

test('cut it open: the published rock under the drawn ground, before, during and after — and the fire no longer hides the hole', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 120_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.locator('#chx-stage').scrollIntoViewIfNeeded();
    // colour of the drawn pixel at a point of the plane of the trajectory: x km along it (+ uprange), z km up
    const look = (t, pts, { cut = true, iris = true, view = 'section' } = {}) => page.evaluate(({ t, pts, cut, iris, view }) => {
        const c = window.__chicxulub, st = c.stage; st.setCut(cut); st.setIris(iris); c.setStageTime(t); st.fly(view, { instant: true }); st.renderNow();
        const gl = st.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, cv = document.getElementById('chx-stage'), px = new Uint8Array(4 * w * h);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const at = pts.map(([x, z]) => { const r = Math.abs(x), p = st.screenAt(r / 6371 * 180 / Math.PI, x >= 0 ? c.TL.fromAzimuthDeg : c.TL.fromAzimuthDeg + 180, z);
            const i = 4 * (Math.round((1 - p.y / cv.clientHeight) * h) * w + Math.round(p.x / cv.clientWidth * w)); return { r: px[i], g: px[i + 1], b: px[i + 2] }; });
        let white = 0, n = 0; for (let j = Math.floor(0.35 * h); j < 0.75 * h; j++) for (let i = Math.floor(0.3 * w); i < 0.65 * w; i++) { const k = 4 * (j * w + i); n++; if (px[k] > 235 && px[k + 1] > 235 && px[k + 2] > 235) white++; }
        return { at, white: white / n, probe: st.probe().section, state: st.state };
    }, { t, pts, cut, iris, view });

    await expect(page.locator('#chx-cutkey')).toBeHidden();
    await page.locator('#chx-cut').click();
    await page.waitForFunction(() => window.__chicxulub.stage.probe().section.loaded, null, { timeout: 30_000 });
    await expect(page.locator('#chx-cutkey')).toContainText('ring of peaks'); await expect(page.locator('#chx-cut')).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => window.__chicxulub.setFollow(false));
    // before: crust 20 km down, the rock that will melt (orange) under the touchdown, mantle 40 km down
    const a = await look(-3, [[-60, -18], [0, -8], [60, -40]]);
    expect(a.probe.on).toBe(true);
    const [crust, tomelt, mantle] = a.at;
    expect(crust.r).toBeGreaterThan(crust.b + 8); expect(crust.r).toBeGreaterThan(70);
    expect(tomelt.r).toBeGreaterThan(crust.r + 40); expect(tomelt.r).toBeGreaterThan(tomelt.b + 60);
    expect(mantle.g).toBeGreaterThan(mantle.r); expect(mantle.r).toBeLessThan(crust.r - 30);
    // the control: uncut, the same points are not rock
    const u = await look(-3, [[-60, -18], [0, -8]], { cut: false });
    expect(u.probe.on).toBe(false); expect(u.at[1].b).toBeGreaterThan(u.at[1].r);
    // during: at T+20 the crust there is gone (the hole), the crust 60 km out is still crust
    const d = await look(20, [[-70, -18], [0, -26.5]]);
    expect(Math.abs(d.at[0].r - crust.r)).toBeLessThan(25);
    // long after, on the planet's clock, the cut is off by itself: it belongs to the local scene
    expect((await look(86400, [[0, -8]])).probe.on).toBe(false);
    // the iris: the crater at T+10 is no longer a white blob; with the iris off it is (the control)
    const on = await look(10, [[0, 0]], { cut: false, view: 'crater' }), off = await look(10, [[0, 0]], { cut: false, view: 'crater', iris: false });
    expect(on.state.iris).toBeLessThan(0.6); expect(off.state.iris).toBe(1);
    expect(off.white).toBeGreaterThan(3 * on.white + 0.01);
    await page.evaluate(() => window.__chicxulub.stage.setIris(true));
    // the credit is on the page, and on the stage while the hole forms
    await expect(page.locator('#chx-runs-fine a[href*="s41467-020-15269-x"]')).toBeVisible();
    await expect(page.locator('#chx-stage-note')).toContainText('CC BY 4.0');
    await page.locator('#chx-cut').click(); await expect(page.locator('#chx-cutkey')).toBeHidden();
    expect(errors).toEqual([]);
});

test('cut it open: when the rock does not load the button says so and the crater is drawn as before', async ({ page }) => {
    test.setTimeout(120_000);
    await page.route('**/crater-section.bin.gz', (r) => r.fulfill({ status: 404, body: 'no' }));
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 90_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.locator('#chx-cut').click();
    await expect(page.locator('#chx-cut')).toHaveText('The rock did not load'); await expect(page.locator('#chx-cut')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#chx-cutkey')).toBeHidden();
    const p = await page.evaluate(() => { const c = window.__chicxulub; c.setStageTime(20); return { s: c.stage.probe().section, y: c.stage.probe().centreY }; });
    expect(p.s.on).toBe(false); expect(p.y).toBeLessThan(-20);
    expect(errors).toEqual([]);
});

test('the air: a blue sky, a glowing bowl, the fireball as a volume and the re-entry band on the planet — each gone with the air off', async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 120_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.locator('#chx-stage').scrollIntoViewIfNeeded();
    // mean colour of a box of the drawn stage (fractions of its width / height)
    const shot = async ({ t, pose, view, air = true, box }) => {
        await page.evaluate(async ({ t, pose, view, air }) => {
            const c = window.__chicxulub; c.setFollow(false); c.stage.setAir(air); c.setStageTime(t);
            if (pose) c.stage.pose(pose[0], pose[1]); else c.stage.fly(view, { instant: true });
            for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
        }, { t, pose, view, air });
        const bb = await page.locator('#chx-stage').boundingBox(); const buf = await page.screenshot({ clip: bb, animations: 'allow', timeout: 90_000 });
        return page.evaluate(async ({ b64, box }) => {
            const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
            const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d'); g.drawImage(img, 0, 0);
            const x = Math.round(box[0] * img.width), y = Math.round(box[1] * img.height), w = Math.max(1, Math.round(box[2] * img.width)), h = Math.max(1, Math.round(box[3] * img.height));
            const d = g.getImageData(x, y, w, h).data; let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
            const n = d.length / 4; return { r: r / n, g: gg / n, b: b / n };
        }, { b64: buf.toString('base64'), box });
    };
    // 1. THE SKY: from just above the sea, before impact, the sky over the horizon is lit and blue; with the air off it is space
    const lookUp = [[0, 4, 300], [0, 3, 0]], skyBox = [0.3, 0.15, 0.4, 0.2];   // level with the sea, looking north: the box is sky 6–13° up
    const sky = await shot({ t: -15, pose: lookUp, box: skyBox }), noSky = await shot({ t: -15, pose: lookUp, air: false, box: skyBox });
    expect(sky.b).toBeGreaterThan(60); expect(sky.b).toBeGreaterThan(sky.r + 15);
    expect(noSky.r + noSky.g + noSky.b).toBeLessThan(60);                        // control: black
    // 2. the emission march is handed the kernel's numbers: the fireball's radius and temperature, the plume's length
    const p40 = await page.evaluate(() => { const c = window.__chicxulub; c.stage.setAir(true); c.setStageTime(40); return { probe: c.stage.probe(), K: c.GL.fireballTemperatureK(40), st: c.stage.state }; });
    expect(p40.probe.air.on).toBe(true); expect(p40.probe.air.fireballK).toBeCloseTo(p40.K, 6);
    expect(p40.probe.fireball.visible).toBe(true); expect(p40.probe.air.fireballR).toBeCloseTo(p40.probe.fireball.radius, 6);
    expect(p40.probe.air.plumeLen).toBeGreaterThan(100);
    // 3. THE FIREBALL is drawn by the march: high over the crater, far from the ground, the frame is bright with the air on
    //    and the same box is bright from the old sprites with it off — but only the march changes with the kernel's temperature
    const fireBox = [0.42, 0.05, 0.16, 0.2];
    const hot = await shot({ t: 12, view: 'crater', box: fireBox });
    expect(hot.r + hot.g + hot.b).toBeGreaterThan(450);
    const late = await shot({ t: 600, view: 'crater', box: fireBox });
    expect(late.r + late.g + late.b).toBeLessThan(0.75 * (hot.r + hot.g + hot.b));   // it has cooled and faded
    // 4. THE RE-ENTRY BAND on the planet: at 30 min the kernel's flux peaks thousands of km out; the shell is on, orange, and off with the air
    const re = await page.evaluate(() => { const c = window.__chicxulub; c.setStageTime(1800); return { probe: c.stage.probe().air, peak: c.GL.reentryPeakAt(1800), row: document.getElementById('chx-stage-kv').textContent }; });
    expect(re.probe.reentryOn).toBe(true); expect(re.probe.reentry.rKm).toBeCloseTo(re.peak.rKm, 6); expect(re.peak.rKm).toBeGreaterThan(3000);
    expect(re.row).toContain('Falling rock'); expect(re.row).toContain('kW/m²');
    // the band's own place on the canvas: the kernel's peak distance, down the globe toward the camera (bearing 180° = south)
    const at = await page.evaluate(() => { const c = window.__chicxulub; c.stage.fly('planet', { instant: true }); c.stage.renderNow(); const cv = document.getElementById('chx-stage'); const p = c.stage.screenAt(c.GL.reentryPeakAt(1800).rKm / 6371 * 180 / Math.PI, 180, 70); return { x: p.x / cv.clientWidth, y: p.y / cv.clientHeight, facing: p.facing }; });
    expect(at.facing).toBe(true);
    const bandBox = [at.x - 0.015, at.y - 0.015, 0.03, 0.03];
    const band = await shot({ t: 1800, view: 'planet', box: bandBox }), noBand = await shot({ t: 1800, view: 'planet', air: false, box: bandBox });
    expect(band.r).toBeGreaterThan(noBand.r + 40); expect(band.r).toBeGreaterThan(band.b + 40);      // orange, and gone without the air
    const before = await shot({ t: 60, view: 'planet', box: bandBox });
    expect(band.r).toBeGreaterThan(before.r + 40);                                                   // … and not there before the rock arrives
    // 5. the seismic ripple no longer rides in the ground's positions (it threw shadow bands): the centre vertex and the shape are the kernel's
    const rip = await page.evaluate(() => { const c = window.__chicxulub; c.stage.setAir(true); c.setStageTime(107); const p = c.stage.probe(); return { ripple: p.ripple, shaking: c.stage.state.shaking, centre: p.centreY, hole: c.SM.surfaceHeightKm(c.TL, 0, 107, 0) }; });
    expect(rip.shaking).toBe(true); expect(rip.ripple).toBeGreaterThan(0.5); expect(rip.centre).toBeCloseTo(rip.hole, 3);
    // 6. the tsunami is the computed wave on the sea, at the run's crest and height (deep north-east axis), and the air blast a band at the kernel's front
    const wv = await page.evaluate(() => { const c = window.__chicxulub; c.setStageTime(900); const p = c.stage.probe(), cr = c.SM.tsunamiCrest(900), bs = c.SM.blastState(c.TL, 900); c.setStageTime(-5); const q = c.stage.probe(); return { p, cr, bs, before: q }; });
    expect(wv.p.wave.km).toBeCloseTo(wv.cr.km, 6); expect(wv.cr.computed).toBe(true); expect(wv.p.wave.drawnMax).toBeGreaterThan(0.8 * wv.cr.heightKm); expect(wv.p.wave.drawnMax).toBeLessThan(1.1 * wv.cr.heightKm);
    expect(wv.p.blast.visible).toBe(true); expect(wv.p.blast.km).toBeCloseTo(wv.bs.km, 6); expect(wv.p.blast.show).toBeCloseTo(wv.bs.show, 6);
    expect(wv.before.wave).toBeNull(); expect(wv.before.blast.visible).toBe(false);
    await expect(page.locator('#chx-air-fine')).toContainText('upper bound');
    expect(errors).toEqual([]);
});

test('one light: a piece of ground looks the same from 80, 240 and 700 km, the fire lights it, the camera closes for it, and daylight is untouched', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 120_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    const m = await page.evaluate(() => {
        const c = window.__chicxulub, st = c.stage, cv = document.getElementById('chx-stage'); c.setFollow(false);
        const pic = () => { st.renderNow(); const o = new OffscreenCanvas(cv.width, cv.height), g = o.getContext('2d'); g.drawImage(cv, 0, 0); return g; };
        const lum3 = (x) => 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2], mean = (g, fx, fy, w = 12) => { const d = g.getImageData(Math.round(fx * cv.width - w / 2), Math.round(fy * cv.height - w / 2), w, w).data, q = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) q[k] += d[i + k] / (d.length / 4); return q; };
        // one spot 175 km south of the centre, along one line of sight, from three distances
        const at = [40, 0, 170], dir = [0.25, 0.75, 0.62], n = Math.hypot(...dir), look = () => [80, 240, 700].map((d) => { st.pose(at.map((x, i) => x + dir[i] / n * d), at); return mean(pic(), 0.5, 0.5); });
        const out = {};
        c.setStageTime(-5); out.day = look(); st.setAir(false); out.dayNoAir = look(); st.setAir(true);
        c.setStageTime(170); out.drawn = look(); out.days = st.state.cameraDays; out.row = document.getElementById('chx-stage-kv').textContent;
        st.setFireLight(false); out.noFire = look(); st.setFireLight(true); st.setIris(false); out.open = look(); st.setIris(true);
        // the fire against the horizon: a column of the picture through it, from 460 km. The horizon is acos(R / (R + h)) of arc from the camera
        const p = [0, 190, 420]; st.pose(p, [0, 40, 0]); c.setStageTime(20); const g = pic(), r = Math.hypot(p[1] + 6371, p[2]), far = (Math.acos(6371 / r) - Math.asin(p[2] / r)) * 180 / Math.PI;
        out.horizon = st.screenAt(far, 0, 0).y / cv.clientHeight; out.column = [-0.2, -0.01, 0.05, 0.1, 0.2].map((dy) => lum3(mean(g, 0.5, out.horizon + dy, 8)));
        return out;
    });
    const spread = (q, k) => Math.max(...q.map((x) => x[k])) / Math.min(...q.map((x) => x[k])), lum = (x) => 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2];
    // with the exposure held open: the light on that ground has no camera in it (red varied 1.6-fold until 2026-12, when the dust's shadow was taken where the camera stood)
    expect(spread(m.open, 0)).toBeLessThan(1.12); expect(spread(m.open, 1)).toBeLessThan(1.12);
    expect(lum(m.open[1])).toBeGreaterThan(80); expect(lum(m.open[1])).toBeLessThan(230);       // (and it is not simply black or burnt out)
    // control: take the fire's light away and the same picture loses its warm light
    for (const i of [0, 1, 2]) expect(m.noFire[i][0]).toBeLessThan(0.35 * m.drawn[i][0]);
    // the camera closes more the nearer it stands, and the reader is told by how much
    expect(lum(m.drawn[0])).toBeLessThan(lum(m.drawn[1])); expect(lum(m.drawn[1])).toBeLessThan(lum(m.drawn[2])); expect(lum(m.drawn[2])).toBeLessThan(lum(m.open[2]));
    expect(m.days).toBeGreaterThan(1.2); expect(m.row).toContain('times full daylight');
    // before the impact it is an ordinary day: the same from everywhere, and in line with the picture that has no light model at all
    expect(spread(m.day, 2)).toBeLessThan(1.04); expect(Math.abs(lum(m.day[1]) / lum(m.dayNoAir[1]) - 1)).toBeLessThan(0.15);
    // the fire is one thing across the horizon (its upper half used to be drawn at half strength against the sky): dark over it, then nothing but fire
    expect(m.horizon).toBeGreaterThan(0.22); expect(m.horizon).toBeLessThan(0.45); expect(m.column[0]).toBeLessThan(40); expect(m.column[1]).toBeGreaterThan(110); for (const y of m.column.slice(2)) expect(y).toBeGreaterThan(200);
    expect(errors).toEqual([]);
});

test('the rock: grain in the walls, a crust with hot cracks on the melt, blocks on the slide, a cratered asteroid that glows where it meets the air', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 120_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    const m = await page.evaluate(() => {
        const c = window.__chicxulub, st = c.stage, cv = document.getElementById('chx-stage'), kv = () => document.getElementById('chx-stage-kv').textContent; c.setFollow(false);
        const pic = () => { st.renderNow(); const o = new OffscreenCanvas(cv.width, cv.height), g = o.getContext('2d'); g.drawImage(cv, 0, 0); return g; };
        const lum = (g, x, y, w, h) => { const d = g.getImageData(Math.round(x * cv.width), Math.round(y * cv.height), Math.round(w * cv.width), Math.round(h * cv.height)).data, q = []; for (let i = 0; i < d.length; i += 4) q.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]); q.w = Math.round(w * cv.width); return q; };
        const grain = (q) => { let s = 0, b = 0; for (let i = 0; i + 2 < q.length; i++) if (i % q.w < q.w - 2) { s += Math.abs(q[i] - 2 * q[i + 1] + q[i + 2]); b += q[i]; } return s / b; }, pct = (q, f) => [...q].sort((x, y) => x - y)[Math.floor(f * (q.length - 1))];
        const out = {}, both = (f) => { const on = f(); st.setRock(false); const off = f(); st.setRock(true); return { on, off }; };
        c.setStageTime(60); st.pose([60, 40, 80], [0, -8, 0]); out.wall = both(() => grain(lum(pic(), 0.3, 0.62, 0.4, 0.2)));
        c.setStageTime(420); st.pose([50, 24, 60], [0, -3, 0]); out.melt = both(() => { const q = lum(pic(), 0.35, 0.45, 0.3, 0.2); return { cracks: pct(q, 0.98) / pct(q, 0.5), grain: grain(q) }; });
        c.setStageTime(-2); const s = st.probe().rock; st.pose([s.x + 60, s.y + 6, s.z + 60], [s.x, s.y, s.z]); const g = pic(); out.front = pct(lum(g, 0.46, 0.54, 0.05, 0.06), 0.5); out.back = pct(lum(g, 0.5, 0.4, 0.04, 0.05), 0.5);
        out.at = Object.fromEntries([-5, 60, 170, 900].map((t) => { c.setStageTime(t); return [t, { blocks: st.state.blocks, text: kv() }]; }));
        c.setStageTime(170); st.setRock(false); out.none = st.state.blocks; st.setRock(true);
        // the stage works its ground normals out itself, for speed: they are three's
        { const g = st.groundGeometry, mine = Float32Array.from(g.attributes.normal.array); g.computeVertexNormals(); out.normals = g.attributes.normal.array.reduce((w, x, i) => Math.max(w, Math.abs(x - mine[i])), 0); }
        return out;
    });
    // up close the wall has grain, and without the rock it is smooth clay (control); the crust has cracks brighter than it is, and without the rock one glow
    expect(m.wall.on).toBeGreaterThan(2 * m.wall.off);
    expect(m.melt.on.cracks).toBeGreaterThan(1.3); expect(m.melt.off.cracks).toBeLessThan(1.15); expect(m.melt.on.grain).toBeGreaterThan(4 * m.melt.off.grain);
    // the asteroid's leading face glows; with the planet's shader on it (as until 2026-12-28) it was darker than its back
    expect(m.front).toBeGreaterThan(110); expect(m.front).toBeGreaterThan(1.5 * m.back);
    expect(m.at[-5].blocks).toBe(0); expect(m.at[60].blocks).toBeGreaterThan(100); expect(m.at[170].blocks).toBeGreaterThan(m.at[60].blocks); expect(m.none).toBe(0);
    // what it says: no slide before it starts, its speed while it runs, and that it is over
    expect(m.at[60].text).not.toContain('Landslide'); expect(m.at[170].text).toMatch(/Landslide.*slid \d+ km back into the hole, now at about \d+ m\/s/); expect(m.at[900].text).toContain('sea floor slid in'); expect(m.at[900].text).toMatch(/a crust at about/); expect(m.at[60].text).toContain('what is left of it lies on top of the melted rock');
    expect(m.normals).toBeLessThan(1e-4);
    await expect(page.locator('#chx-rock-key span')).toHaveCount(4);
    expect(errors).toEqual([]);
});

test('the tsunami: a computed wave, a map of every sea, and the record of life — and what the page says when the run does not load', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/chicxulub.html');
    await page.waitForFunction(() => window.__chicxulub?.tsunami?.state === 'loaded', null, { timeout: 120000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await expect(page.locator('#chx-tsu-tiles .chx-tile')).toHaveCount(5);
    await expect(page.locator('#chx-tsu-check tbody tr')).toHaveCount(4);
    await expect(page.locator('#chx-tsu-profile svg path')).toHaveCount(10);
    await expect(page.locator('#chx-tsu-note')).toContainText('dispersion'); await expect(page.locator('#chx-tsu-note')).toContainText('Scotese');
    // the page prints the baked run's own numbers
    const sum = await page.evaluate(() => window.__chicxulub.tsunami.summary);
    await expect(page.locator('#chx-tsu-check tbody tr').nth(2)).toContainText(`${Math.round(sum.farCoastOver10)} % over 10 m`);
    // the map: the sea beside the crater is drawn in the wave's pale colour, land in grey, and a far sea in blue
    const px = await page.evaluate(() => {
        const cv = document.getElementById('chx-tsu-canvas'), g = cv.getContext('2d'), at = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3));
        let land = 0, wave = 0; const d = g.getImageData(0, 0, cv.width, cv.height).data;
        for (let i = 0; i < d.length; i += 4) { if (d[i] === 86 && d[i + 1] === 84 && d[i + 2] === 72) land++; else if (d[i + 2] > 150) wave++; }
        return { near: at(366, 352), land, wave, n: cv.width * cv.height };
    });
    expect(px.near[0]).toBeGreaterThan(200); expect(px.near[1]).toBeGreaterThan(200);          // pale yellow: hundreds of metres
    expect(px.land / px.n).toBeGreaterThan(0.1); expect(px.wave / px.n).toBeGreaterThan(0.3);
    await page.locator('#chx-tsu-canvas').hover({ position: { x: 150, y: 400 } });
    await expect(page.locator('#chx-tip')).toContainText('of the crater');
    // life: every line carries a badge; the checked ones outnumber the recalled
    await expect(page.locator('#chx-life-record tbody tr')).toHaveCount(10);
    expect(await page.locator('#chx-life-record .chx-badge.ok').count()).toBe(4); expect(await page.locator('#chx-life-record .chx-badge.no').count()).toBe(0);
    await expect(page.locator('#chx-life-note')).toContainText('nothing here computes who dies');
    expect(errors).toEqual([]);
    // control: the run fails to load → the page says so, draws no map, and the stage keeps the round estimate
    await page.route('**/data/chicxulub/tsunami-66.json', (r) => r.fulfill({ status: 404, body: 'no' }));
    await page.goto('/chicxulub.html');
    await page.waitForFunction(() => window.__chicxulub?.tsunami?.state === 'failed' && window.__chicxulub.stageReady, null, { timeout: 120000 });
    await expect(page.locator('#chx-tsu-tiles')).toContainText('did not load');
    await expect(page.locator('#chx-tsu-check tbody tr')).toHaveCount(1);
    await expect(page.locator('#chx-tsu-profile svg path')).toHaveCount(10);                    // the local wave is computed in the page
    const off = await page.evaluate(() => { const c = window.__chicxulub; c.setFollow(false); c.setStageTime(30000); c.stage.renderNow(); const p = c.stage.probe(); return { loaded: p.tsunami.loaded, ring: p.fronts.tsunami.visible }; });
    expect(off.loaded).toBe(false); expect(off.ring).toBe(true);
});

test('the sea and the sky above it: the sea mirrors the glowing sky, the sky goes dark under the dust, steam rises off the flooding melt — each from sea-air.js, each with a control', async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 120_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.locator('#chx-stage').scrollIntoViewIfNeeded();
    const shot = async ({ t, pose, view, air = true, sea = true, box }) => {
        await page.evaluate(async ({ t, pose, view, air, sea }) => {
            const c = window.__chicxulub; c.setFollow(false); c.stage.setAir(air); c.stage.setSea(sea); c.setStageTime(t);
            if (pose) c.stage.pose(pose[0], pose[1]); else c.stage.fly(view, { instant: true });
            for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
        }, { t, pose, view, air, sea });
        const bb = await page.locator('#chx-stage').boundingBox(); const buf = await page.screenshot({ clip: bb, animations: 'allow', timeout: 90_000 });
        return page.evaluate(async ({ b64, box }) => {
            const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
            const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d'); g.drawImage(img, 0, 0);
            const x = Math.round(box[0] * img.width), y = Math.round(box[1] * img.height), w = Math.max(1, Math.round(box[2] * img.width)), h = Math.max(1, Math.round(box[3] * img.height));
            const d = g.getImageData(x, y, w, h).data; let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
            const n = d.length / 4; return { r: r / n, g: gg / n, b: b / n };
        }, { b64: buf.toString('base64'), box });
    };
    const sum = (c) => c.r + c.g + c.b;
    // 1. THE MIRROR: from the sea view the water just under the horizon reflects the sky: blue before impact, orange when the
    //    re-entry band is overhead (5 min). Control: with the air off the sea has no mirror and stays as it was.
    //    (the box is nearer than the horizon: at 5 min the thrown-out rock stands above the shallow water out to ~200 km south-west)
    const seaBox = [0.25, 0.63, 0.5, 0.05];
    const blue = await shot({ t: -15, view: 'sea', box: seaBox }), orange = await shot({ t: 300, view: 'sea', box: seaBox });
    const blue0 = await shot({ t: -15, view: 'sea', air: false, box: seaBox }), orange0 = await shot({ t: 300, view: 'sea', air: false, box: seaBox });
    const mirror = (orange.r - orange.b) - (blue.r - blue.b), still = Math.abs((orange0.r - orange0.b) - (blue0.r - blue0.b));
    console.log(`mirror ${mirror.toFixed(1)} against ${still.toFixed(1)} with the air off`);
    expect(mirror).toBeGreaterThan(40);
    expect(still).toBeLessThan(0.45 * mirror);      // (not zero: the thrown-out rock thins the shallow water there, and more of its floor shows)
    // 2. THE SKY UNDER THE DUST: clear before, dark once the debris front has passed overhead; the number is the kernel's
    const skyBox = [0.3, 0.12, 0.4, 0.2];
    // (compared as light, not as screen values: the view stands 300 m up since 2026-12-29 and looks through the lit air near the
    //  horizon, and the camera opens up in the dark, so the picture never goes black; control: a minute in, before the dust, it is not dark)
    const light = (c) => [c.r, c.g, c.b].reduce((q, v, i) => q + [0.2126, 0.7152, 0.0722][i] * (v / 255) ** 2.2, 0);
    const day = await shot({ t: -15, view: 'sea', box: skyBox }), before = await shot({ t: 60, view: 'sea', box: skyBox }), dusk = await shot({ t: 900, view: 'sea', box: skyBox });
    console.log(`sky ${light(dusk).toFixed(3)} under the dust, ${light(day).toFixed(3)} before the impact, ${light(before).toFixed(3)} a minute after`);
    expect(light(dusk)).toBeLessThan(0.3 * light(day)); expect(light(before)).toBeGreaterThan(light(day));
    const lit = await page.evaluate(() => {
        const c = window.__chicxulub, at = (t, view, air = true) => { c.stage.setAir(air); c.setStageTime(t); c.stage.fly(view, { instant: true }); c.stage.renderNow(); return c.stage.probe(); };
        const near = at(900, 'sea'), far = at(900, 'planet'), off = at(900, 'sea', false), early = at(60, 'sea');
        c.stage.setAir(true);
        return { near: near.localLight, far: far.localLight, off: off.localLight, early: early.localLight, dust: near.air.dust, sky: c.SM.skyShade(900).light, row: (c.setStageTime(900), document.getElementById('chx-stage-kv').textContent) };
    });
    expect(lit.near).toBeLessThan(0.01); expect(lit.dust).toBeGreaterThan(0.99);
    expect(lit.far).toBeCloseTo(lit.sky, 6); expect(lit.off).toBeCloseTo(lit.sky, 6); expect(lit.early).toBeCloseTo(1, 3);   // from space, with the air off, and before the dust arrives: the planet's own light
    expect(lit.row).toContain('Sky here');
    // 3. THE STEAM: five minutes after the sea comes over the rim the march is handed the kernel's column, and it is drawn;
    //    with the sea switched off there is no steam
    const st = await page.evaluate(() => {
        const c = window.__chicxulub, SA = c.SA, h = SA.steamHistory(c.TL), t = h.startS + 600;
        c.stage.setSea(true); c.setStageTime(t); const p = c.stage.probe(), k = h.at(t), row = document.getElementById('chx-stage-kv').textContent;
        c.setStageTime(h.startS - 30); const before = c.stage.probe();
        return { t, p, k, row, before, show: SA.steamShow(k.powerW) };
    });
    expect(st.p.steam.powerW).toBeCloseTo(st.k.powerW, 0); expect(st.p.air.steamTop).toBeCloseTo(st.k.topM / 1000, 6); expect(st.p.air.steamR).toBeCloseTo(st.k.radiusKm, 6);
    expect(st.p.air.steamOpacity).toBeCloseTo(st.show, 6); expect(st.show).toBeGreaterThan(0.5); expect(st.k.topM).toBeGreaterThan(10_000);
    expect(st.before.air.steamOpacity).toBe(0);
    expect(st.row).toContain('Steam'); expect(st.row).toContain('km high');
    const cloudBox = [0.4, 0.4, 0.15, 0.08];
    const cloud = await shot({ t: st.t, view: 'crater', box: cloudBox }), noCloud = await shot({ t: st.t, view: 'crater', sea: false, box: cloudBox });
    // (without the sea the bare melt there glows red; the steam that hides it is grey)
    console.log(`steam ${[cloud.r, cloud.g, cloud.b].map(Math.round)} against ${[noCloud.r, noCloud.g, noCloud.b].map(Math.round)} without the sea`);
    expect(noCloud.r - noCloud.b).toBeGreaterThan(60); expect(Math.abs(cloud.r - cloud.b)).toBeLessThan(25); expect(cloud.g).toBeGreaterThan(noCloud.g + 25);
    // 4. BROKEN WATER: at 25 min the surge over the shallow shelf is white where the kernel says it breaks; none before impact
    const br = await page.evaluate(() => { const c = window.__chicxulub; c.stage.setSea(true); c.setStageTime(1500); const a = c.stage.probe().breaking; c.setStageTime(-5); return { a, b: c.stage.probe().breaking }; });
    expect(br.a).toBeGreaterThan(50); expect(br.b).toBe(0);
    await expect(page.locator('#chx-sea-fine')).toContainText('km³'); await expect(page.locator('#chx-sea-fine')).toContainText('from memory');
    expect(errors).toEqual([]);
});

test('rain-out and run-up: the steam spreads into a cloud and rains (sea-air.js rainHistory); the tsunami floods land where the baked run-up lines say (run-up.js) — each with a control', async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await boot(page);
    await page.waitForFunction(() => window.__chicxulub.stageReady, null, { timeout: 120_000 });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.locator('#chx-stage').scrollIntoViewIfNeeded();
    // 1. THE CLOUD AND THE RAIN are the kernel's: radius, level, rate; nothing before the sea returns; nothing with the sea off
    const rn = await page.evaluate(() => {
        const c = window.__chicxulub, SA = c.SA, h = SA.rainHistory(c.TL), t = 4000;
        c.setFollow(false); c.stage.setSea(true); c.setStageTime(t);
        const p = c.stage.probe(), k = h.at(t), cl = h.cloudAt(t), row = document.getElementById('chx-stage-kv').textContent;
        c.setStageTime(SA.steamHistory(c.TL).startS - 30); const before = c.stage.probe();
        c.stage.setSea(false); c.setStageTime(t); const off = c.stage.probe(); c.stage.setSea(true);
        return { p, k, cl, row, before, off, show: SA.rainShow(k.rateMmH), total: h.rainKg, steam: h.steamKg };
    });
    expect(rn.k.rateMmH).toBeGreaterThan(5);
    expect(rn.p.rain.rateMmH).toBeCloseTo(rn.k.rateMmH, 6); expect(rn.p.air.cloudR).toBeCloseTo(rn.cl.radiusKm, 6); expect(rn.p.air.rainR).toBeCloseTo(rn.k.radiusKm, 6);
    expect(rn.p.air.rainA).toBeCloseTo(rn.show, 6); expect(rn.p.air.cloudA).toBe(1);
    expect(rn.before.air.cloudA).toBe(0); expect(rn.before.air.rainA).toBe(0);
    expect(rn.off.air.cloudA).toBe(0); expect(rn.off.air.rainA).toBe(0);               // the control: no sea, no steam, no cloud, no rain
    expect(rn.row).toContain('Rain'); expect(rn.row).toContain('upper bound');
    expect(rn.total).toBeGreaterThan(0.9 * rn.steam);
    // the cloud is drawn: looked at from the crater view at 1 h 40 min it is far brighter than the sea it hides (sea off: no cloud)
    const shot = async ({ t, view, sea, box }) => {
        await page.evaluate(async ({ t, view, sea }) => {
            const c = window.__chicxulub; c.stage.setAir(true); c.stage.setSea(sea); c.setStageTime(t); c.stage.fly(view, { instant: true });
            for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
        }, { t, view, sea });
        const bb = await page.locator('#chx-stage').boundingBox(); const buf = await page.screenshot({ clip: bb, animations: 'allow', timeout: 90_000 });
        return page.evaluate(async ({ b64, box }) => {
            const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
            const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d'); g.drawImage(img, 0, 0);
            const d = g.getImageData(Math.round(box[0] * img.width), Math.round(box[1] * img.height), Math.max(1, Math.round(box[2] * img.width)), Math.max(1, Math.round(box[3] * img.height))).data;
            let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
            return s / (d.length / 4);
        }, { b64: buf.toString('base64'), box });
    };
    const box = [0.42, 0.36, 0.16, 0.1];
    const cloud = await shot({ t: 6000, view: 'crater', sea: true, box }), bare = await shot({ t: 6000, view: 'crater', sea: false, box });
    expect(cloud).toBeGreaterThan(bare + 80);
    await expect(page.locator('#chx-rain-fine')).toContainText('km³ of rain'); await expect(page.locator('#chx-rain-fine')).toContainText('upper bound');
    // 2. RUN-UP: the marks on the globe are the baked lines; none before the wave reaches a shore; none with the computed tsunami off
    await page.waitForFunction(() => window.__chicxulub.stage.probe().tsunami.runupLines > 0, null, { timeout: 60_000 });
    const ru = await page.evaluate(() => {
        const c = window.__chicxulub, at = (t) => { c.stage.setSea(true); c.setStageTime(t); return c.stage.probe().tsunami; };
        const early = at(900), later = at(4 * 3600), end = at(39 * 3600), decade = at(3.156e8);
        c.stage.setTsunamiOn(false); const off = at(4 * 3600); c.stage.setTsunamiOn(true);
        const rows = [...document.querySelectorAll('#chx-tsu-runup tbody tr')].map((r) => r.textContent);
        return { early, later, end, decade, off, rows, note: document.getElementById('chx-tsu-runup-note').textContent };
    });
    expect(ru.later.runupLines).toBeGreaterThan(100);
    expect(ru.early.runupShown).toBe(0); expect(ru.early.runupVisible).toBe(false);
    expect(ru.later.runupShown).toBeGreaterThan(60); expect(ru.later.runupVisible).toBe(true);
    expect(ru.end.runupShown).toBeGreaterThan(20); expect(ru.end.runupShown).toBeLessThan(ru.end.runupLines);      // the Gulf's lines ran 5 h and have faded; the far coasts' ran 40 h
    expect(ru.decade.runupShown).toBe(0); expect(ru.decade.runupVisible).toBe(false);                              // (they stood on the horizon for ever)
    expect(ru.off.runupVisible).toBe(false); expect(ru.off.runupShown).toBe(0);         // the control
    expect(ru.rows.length).toBe(3); expect(ru.rows[0]).toContain('within 1,500 km'); expect(ru.rows[0]).toMatch(/\d+ m/);
    expect(ru.note).toContain('PaleoDEM'); expect(ru.note).toContain('lower bounds');
    expect(errors).toEqual([]);
});
