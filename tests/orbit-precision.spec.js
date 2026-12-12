// Orbit Precision Lab in the browser: the force ladder, the 3D view and the
// live clock. The clock is pinned by shifting Date.now (page.clock would also
// fake requestAnimationFrame and freeze the renderer).
import { test, expect } from '@playwright/test';

const pin = iso => `(() => { const off = ${Date.parse(iso)} - Date.now(), now = Date.now.bind(Date); Date.now = () => now() + off; })()`;
// The cookie banner covers the bottom of every page and intercepts clicks.
const noBanner = page => page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });

test('force ladder: every rung lists its measured gap, and the full model meets 100 m', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/orbit-precision.html');
    await noBanner(page);
    await expect(page.locator('#gap')).not.toBeEmpty({ timeout: 60_000 });
    await expect(page.locator('#rungs label')).toHaveCount(7);
    await expect(page.locator('#rungs label').last()).toContainText('107.8 mm');
    await expect(page.locator('#goal')).toHaveText('Within 100 m');
    // The original physics, chosen from the same list, is the original 844 m gap.
    await page.locator('#rungs label').first().click();
    await expect(page.locator('#gap')).toHaveText('844.1 m', { timeout: 60_000 });
    await expect(page.locator('#goal')).toHaveText('Above 100 m');
    // Energy is defined for this rung and charted; not for the full model.
    await page.selectOption('#metric', 'energy');
    await expect(page.locator('#hint')).not.toContainText('no Newtonian invariant');
    await page.locator('#rungs label').last().click();
    await expect(page.locator('#gap')).toHaveText('107.8 mm', { timeout: 60_000 });
    await expect(page.locator('#hint')).toContainText('no Newtonian invariant');
    expect(errors).toEqual([]);
});

test('3D view draws the system and the camera presets switch', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/orbit-precision.html');
    await noBanner(page);
    await expect(page.locator('.space.has-3d')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('#arrow-note')).toContainText('error to DE440 ×', { timeout: 60_000 });
    for (const view of ['follow', 'telescope', 'overview']) {
        await page.click(`[data-view=${view}]`);
        await expect(page.locator(`[data-view=${view}]`)).toHaveAttribute('aria-pressed', 'true');
    }
    // The canvas is drawn, not blank: sample the WebGL frame.
    const lit = await page.evaluate(() => new Promise(done => requestAnimationFrame(() => {
        const c = document.querySelector('#orbit3d canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
        const px = new Uint8Array(4 * 64 * 64);
        g.readPixels((c.width >> 1) - 32, (c.height >> 1) - 32, 64, 64, g.RGBA, g.UNSIGNED_BYTE, px);
        let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 60) n++;
        done(n);
    })));
    expect(lit).toBeGreaterThan(0);
    expect(errors).toEqual([]);
});

test('live mode integrates from DE440 to the pinned instant', async ({ page }) => {
    await page.addInitScript(pin('2026-12-12T12:00:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#lv-source')).toContainText('Started from DE440', { timeout: 60_000 });
    await expect(page.locator('#distance')).toHaveText(/^\d{3},\d{3}\.\d{3} km$/);
    await expect(page.locator('#lv-phase')).toContainText('Waxing crescent');
    await expect(page.locator('#lv-source')).toContainText('Over the last whole week');
    await expect(page.locator('#clock')).toContainText('12 Dec 2026');
    // Speeding the clock up moves the Moon.
    const before = await page.locator('#distance').textContent();
    await page.selectOption('#rate', '86400');
    await expect(page.locator('#distance')).not.toHaveText(before, { timeout: 10_000 });
});

test('live mode refuses outside the stored DE440 range (negative control)', async ({ page }) => {
    await page.addInitScript(pin('2040-06-01T00:00:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await expect(page.locator('#status')).toContainText('Live mode covers 2025 to 2035', { timeout: 60_000 });
    await expect(page.locator('#lv-phase')).toHaveText('—');
});
