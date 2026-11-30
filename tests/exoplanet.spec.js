/**
 * exoplanet.spec.js — the Exoplanet Simulator page (exoplanet.html)
 *
 *   npx playwright test tests/exoplanet.spec.js
 *
 * No network: the page reads only the baked data/exoplanets/catalog.json.
 * Pins: boots without console errors and draws a non-blank 3D stage; the
 * default planet's atmosphere is badged ASSUMED; Earth's is not (it is the
 * calibration) and comes out at 288 K; a what-if slider turns its badge
 * pink and moves the number; the close-up view runs; a deep link selects a
 * planet; search finds one by alias; and the NEGATIVE CONTROL — the catalogue
 * missing ⇒ the chip says so and no planet is drawn.
 */
import { test, expect } from '@playwright/test';

test.describe.configure({ timeout: 120_000 });

function recorder(page) {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    return errors;
}
async function boot(page, url = '/exoplanet.html') {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('body[data-ready="1"]', { timeout: 60_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
}
const rowText = (page, label) => page.locator('.xp-table tr', { has: page.locator(`th:text-is("${label}")`) }).first();

test('boots on TRAPPIST-1 e, draws the stage, and labels the atmosphere as assumed', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await expect(page.locator('#xp-chip-cat')).toHaveAttribute('data-state', 'ok');
    await expect(page.locator('#xp-title')).toHaveText('TRAPPIST-1 e');
    await expect(rowText(page, 'Atmosphere').locator('.xp-badge')).toHaveAttribute('data-kind', 'assumed');
    await expect(rowText(page, 'Temperature').locator('.xp-badge')).toHaveAttribute('data-kind', 'measured');
    await expect(page.locator('#xp-notes')).toContainText('No measurement constrains');
    // the stage drew something: the canvas is not one flat colour
    await page.waitForTimeout(1500);
    const shot = await page.locator('#xp-stage').screenshot();
    const distinct = await page.evaluate(async (b64) => {
        const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data; const set = new Set();
        for (let i = 0; i < d.length; i += 4 * 97) set.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4));
        return set.size;
    }, shot.toString('base64'));
    expect(distinct).toBeGreaterThan(12);
    expect(errors).toEqual([]);
});

test('Earth is the calibration: known atmosphere, 288 K; a what-if turns the badge pink', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await page.locator('#xp-featured button', { hasText: /^Earth$/ }).click();
    await expect(page.locator('#xp-title')).toHaveText('Earth');
    await expect(rowText(page, 'Atmosphere').locator('.xp-badge')).toHaveAttribute('data-kind', 'measured');
    await expect(rowText(page, 'Mean surface temperature')).toContainText('288 K');
    const r0 = await page.evaluate(() => window.__exo.result.climate.meanK);
    await page.locator('#xp-sa').evaluate((el) => { el.value = '0.5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(rowText(page, 'Semi-major axis').locator('.xp-badge')).toHaveAttribute('data-kind', 'whatif');
    const r1 = await page.evaluate(() => window.__exo.result.climate.meanK);
    expect(r1).toBeLessThan(r0 - 20);      // √2 farther out ⇒ T falls by 2^-¼ ≈ 16 %
    await page.locator('#xp-reset').click();
    await expect(rowText(page, 'Mean surface temperature')).toContainText('288 K');
    expect(errors).toEqual([]);
});

test('close-up view, deep link, and alias search', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=55%20Cancri%20e');
    await expect(page.locator('#xp-title')).toHaveText('55 Cancri e');
    await expect(rowText(page, 'Atmosphere')).toContainText('No atmosphere');
    await page.locator('[data-view="planet"]').click();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__exo.stage.view)).toBe('planet');
    await page.fill('#xp-search', 'Kepler-62 f');
    await page.locator('#xp-results button').first().click();
    await expect(page.locator('#xp-title')).toHaveText('Kepler-62 f');
    expect(page.url()).toContain('planet=Kepler-62');
    expect(errors).toEqual([]);
});

test('negative control: no catalogue ⇒ the chip says so and nothing is drawn', async ({ page }) => {
    await page.route('**/data/exoplanets/catalog.json', (r) => r.fulfill({ status: 404, body: '' }));
    await page.goto('/exoplanet.html', { waitUntil: 'load' });
    await expect(page.locator('#xp-chip-cat')).toHaveAttribute('data-state', 'down');
    await expect(page.locator('#xp-title')).toHaveText('—');
    expect(await page.evaluate(() => window.__exo.result)).toBeNull();
});
