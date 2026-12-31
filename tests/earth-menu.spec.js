/**
 * earth-menu.spec.js — EarthView's one menu (js/ev-menu.js) worked by hand.
 * Which switch lives where is node-gated (tests/ev-menu.mjs). Here: a press in
 * the menu really changes the globe's layers, one colour is on at a time
 * however it was switched on, the menu follows layers changed elsewhere, one
 * box finds places and layers, and all of it works on a phone.
 * No live network needed. Runs in Chromium and, as `firefox-earth`, in Firefox.
 */
import { test, expect } from '@playwright/test';
import { rememberOpen, setLayer } from './helpers/earth-panels.mjs';

const on = (page, ...ids) => page.evaluate((ids) => ids.map((i) => document.getElementById(i).checked), ids);
const state = (page) => page.evaluate(() => window.__evMenu.state());

async function boot(page, { vp = { width: 1440, height: 900 }, open = { layers: true } } = {}) {
    await page.setViewportSize(vp);
    await page.route(/^https?:\/\/(?!localhost|127\.)/, (r) => r.abort());
    if (open) await rememberOpen(page, open);
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await page.addStyleTag({ content: '.pp-consent-banner { display:none !important; }' });
    // The last thing the page's own setup does is replay every switch's state.
    await page.waitForFunction(() => window.__evMenu && window.flyToLatLon && window.__evTerrain, null, { timeout: 120_000 });
}

test('colour, groups and looks: a press changes the layers, and the menu says what is on', async ({ page }) => {
    test.slow();
    await boot(page);
    const colour = page.locator('#evm-fill-btn'), name = page.locator('#evm-fill-name');
    await expect(name).toHaveText('Natural');

    // Colour: pick two in turn — the second replaces the first, the list closes.
    await colour.click();
    await page.locator('#evm-fills [data-l="lyr-humidity"]').click();
    await expect(name).toHaveText('Humidity');
    await expect(page.locator('#evm-fills')).toBeHidden();
    await colour.click();
    await page.locator('#evm-fills [data-l="lyr-vorticity"]').click();
    await expect(name).toHaveText('Spin');
    expect(await on(page, 'lyr-humidity', 'lyr-vorticity')).toEqual([false, true]);
    // Its key is the Weather Analysis panel's own, pixel for pixel; its option stands under it.
    expect(await page.evaluate(() => {
        const px = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.join();
        return px(document.querySelector('#evm-fill-key canvas')) === px(document.getElementById('wx-vorticity-legend'));
    })).toBe(true);
    await expect(page.locator('#vort-level')).toBeVisible();
    // Switched on from outside the menu, a colour still replaces the last one.
    await setLayer(page, 'lyr-cape');
    await expect(name).toHaveText('Storm energy');
    expect(await on(page, 'lyr-vorticity', 'lyr-cape')).toEqual([false, true]);
    await expect(page.locator('#vort-level')).toBeHidden();
    await colour.click();
    await page.locator('#evm-natural').click();
    expect((await state(page)).fill).toBeNull();

    // A group: its switch, its options, its summary.
    const wind = page.locator('[data-g="wind"]');
    await wind.locator('.evm-switch').click();
    await expect(wind.locator('.evm-more')).toHaveText('Surface');
    await wind.locator('.evm-more').click();
    await page.locator('#evm-o-wind [data-l="lyr-jet"]').click();
    expect(await on(page, 'lyr-wind', 'lyr-jet')).toEqual([true, true]);
    await wind.locator('.evm-more').click();
    await expect(page.locator('#evm-o-wind')).toBeHidden();
    await expect(wind.locator('.evm-more')).toHaveText('2 of 5');
    await wind.locator('.evm-switch').click();
    expect(await on(page, 'lyr-wind', 'lyr-jet')).toEqual([false, false]);
    await wind.locator('.evm-switch').click();
    expect(await on(page, 'lyr-wind', 'lyr-jet'), 'what was on comes back').toEqual([true, true]);

    // A place shows its options only while it is on.
    await expect(page.locator('#evm-o-volcanoes')).toBeHidden();
    await page.locator('[data-g="volcanoes"]').click();
    await expect(page.locator('#evm-o-volcanoes')).toBeVisible();
    expect(await on(page, 'lyr-volcanoes')).toEqual([true]);

    // Looks set all of it, and a change by hand leaves none pressed.
    const look = (n) => page.locator(`#ev-look [data-look="${n}"]`);
    await expect(look('space')).toHaveAttribute('aria-pressed', 'false');
    await look('ocean').click();
    await expect(look('ocean')).toHaveAttribute('aria-pressed', 'true');
    await expect(name).toHaveText('Sea temperature');
    expect(await on(page, 'lyr-volcanoes', 'lyr-jet', 'lyr-clouds', 'lyr-ocean-currents')).toEqual([false, false, false, true]);
    await look('space').click();
    await expect(look('space')).toHaveAttribute('aria-pressed', 'true');
    expect((await state(page)).look).toBe('space');

    // One switch for the nine pointer readouts; off again leaves what was on at the start.
    await page.locator('.evm-settings .evm-more').click();
    const nine = () => page.evaluate(() => [...document.querySelectorAll('#evm-rd input')].filter((i) => i.checked).map((i) => i.id));
    expect(await nine()).toEqual(['rd-aurora']);
    await page.locator('#evm-o-settings .lyr:has(#evm-numbers)').click();
    expect((await nine()).length).toBe(9);
    await page.locator('#evm-o-settings .lyr:has(#evm-numbers)').click();
    expect(await nine()).toEqual(['rd-aurora']);
});

test('one box finds layers, regions and places, by keyboard too', async ({ page }) => {
    test.slow();
    await boot(page, { open: { card: true } });
    const q = page.locator('#layer-search'), hits = page.locator('#evm-hits button');

    // A layer: Return switches it on, shows the Map tab and opens its drawer.
    await q.fill('jet');
    await expect(hits.first()).toHaveText('Jet streamin Wind');
    await expect(page.locator('#evm-pane-forecast'), 'only the results are on screen').toBeHidden();
    await q.press('Enter');
    expect(await on(page, 'lyr-jet')).toEqual([true]);
    await expect(page.locator('#evm-tab-map')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#evm-o-wind')).toBeVisible();
    await expect(q).toHaveValue('');

    // Escape leaves everything as it was.
    await q.fill('volc');
    await q.press('Escape');
    await expect(page.locator('#evm-hits')).toBeHidden();
    expect(await on(page, 'lyr-volcanoes')).toEqual([false]);

    // A known city needs no lookup; arrows move through the list.
    let asked = 0;
    await page.route('**/nominatim.openstreetmap.org/**', (r) => { asked++; return r.fulfill({ json: [] }); });
    await q.fill('tokyo');
    await expect(hits.first()).toContainText('Tokyo');
    await q.press('ArrowDown');
    await expect(hits.first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ppx_user_location') || '{}').city), { timeout: 30_000 }).toBe('Tokyo');
    expect(asked, 'typing and a known city never ask the geocoder').toBe(0);

    // An unknown one is asked once, on Return, and a miss is said.
    await q.fill('Zzyzx Nowhere');
    await q.press('Enter');
    await expect(page.locator('#layer-search-status')).not.toHaveText(/^(Looking.*)?$/, { timeout: 20_000 });
    expect(asked).toBe(1);
    // The tabs are remembered.
    expect(await page.evaluate(() => localStorage.getItem('ev-menu-tab'))).toBe('map');
});

test('phone: the verdict line under the clock opens the whole menu, and nothing is cut off', async ({ page }) => {
    test.slow();
    await boot(page, { vp: { width: 390, height: 844 }, open: null });
    const pill = page.locator('#evm-pill');
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await expect(pill.locator('.evm-status')).not.toHaveText('Live', { timeout: 60_000 });
    await pill.click();
    await expect(page.locator('#layer-panel')).toHaveClass(/panel-open/);
    await expect(page.locator('#ev-verdict-card')).toBeVisible();
    // On a phone the toolbar IS the tabs, and the planet stays in sight above the sheet.
    await page.locator('#mobile-toolbar [data-tab="map"]').click();
    await expect(page.locator('#evm-pane-map')).toBeVisible();
    await expect(page.locator('#evm-tabs')).toBeHidden();
    const free = await page.evaluate(() => document.getElementById('layer-panel').getBoundingClientRect().top - document.getElementById('app').getBoundingClientRect().top);
    expect(free, 'globe left above the sheet').toBeGreaterThan(150);
    await page.locator('.evm-settings .evm-more').click();
    // The camera instrument has no room here, so its modes are in Settings.
    await expect(page.locator('#evm-o-settings #ev-cam-mode')).toBeVisible();
    await page.locator('#evm-fill-btn').click();
    const cut = await page.evaluate(() => {
        const body = document.querySelector('#layer-panel > .panel-body'), w = body.getBoundingClientRect();
        return [...body.querySelectorAll('button, .lyr, select, summary')].filter((e) => e.offsetParent).filter((e) => { const r = e.getBoundingClientRect(); return r.left < w.left - 1 || r.right > w.right + 1; }).map((e) => e.textContent.trim().slice(0, 30));
    });
    expect(cut).toEqual([]);
});

test('a real hand: a click that slips a pixel folds the menu and leaves it in its column', async ({ page }) => {
    test.slow();
    await boot(page, { open: null });
    const at = () => page.evaluate(() => {
        const p = document.getElementById('layer-panel'), r = p.getBoundingClientRect();
        return { docked: p.classList.contains('ev-docked'), open: !p.classList.contains('panel-minimized'), left: Math.round(r.left),
                 over: Math.round(r.bottom - document.getElementById('app').getBoundingClientRect().bottom) };
    });
    const slip = async (px) => {
        const b = await page.locator('#layer-panel > .panel-header h3').boundingBox(), x = b.x + 40, y = b.y + b.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + px, y + px, { steps: 2 });
        await page.mouse.up();
    };
    const home = await at();
    expect(home.docked).toBe(true);
    await slip(1);
    await expect.poll(async () => { const a = await at(); return a.open && a.docked && a.left === home.left && a.over < 0; }, { timeout: 20_000 }).toBe(true);
    // Control: a real drag does take it out, it is not a click, and all of it stays on the stage.
    await slip(90);
    await expect.poll(async () => { const a = await at(); return a.open && !a.docked && a.left === home.left + 90 && a.over < 0; }, { timeout: 20_000 }).toBe(true);
});

test('past the globe: the wheel zooms it, so a button leads down the page and one leads back', async ({ page }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await boot(page, { open: null });
    const y = () => page.evaluate(() => Math.round(scrollY));
    await page.mouse.move(800, 420);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(400);
    expect(await y(), 'the wheel belongs to the globe').toBe(0);
    await expect(page.locator('#globe-back')).toBeHidden();
    await page.locator('#scroll-hint').click();
    await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById('app').getBoundingClientRect().bottom)), { timeout: 20_000 }).toBeLessThan(3);
    await page.locator('#globe-back').click();
    await expect.poll(y, { timeout: 20_000 }).toBe(0);
    await expect(page.locator('#globe-back')).toBeHidden();
});
