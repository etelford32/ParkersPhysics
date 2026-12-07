import { expect, test } from '@playwright/test';

test.setTimeout(105000);
test.use({ launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] } });

const orbit = (page) => page.evaluate(() => window.__galaxyMap?.sunOrbit);

async function loadMap(page) {
    // These assertions use the real renderer and page, not external data
    // feeds or telemetry. Keep the test offline beyond the local server.
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        return !['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname.startsWith('/api/')
            ? route.abort()
            : route.continue();
    });
    await page.goto('/galactic-map.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hud-galactic-yr')).toHaveText('Today · paused', { timeout: 20000 });
    const reject = page.getByRole('button', {name: 'Reject non-essential'});
    if (await reject.isVisible()) await reject.click();
}

test('desktop timeline advances, scrubs and cleanly switches between Suns', async ({page}) => {
    await loadMap(page);
    const start = await orbit(page);
    expect(start).toMatchObject({ epochMyr: 0, playing: false, visible: true, catalogSunVisible: false });
    expect(start.position).toEqual(start.present);

    await page.locator('#stp-scrub').fill('-56.2');
    await expect(page.locator('#stp-scrub-val')).toHaveText('−56.2 Myr');
    const rewound = await orbit(page);
    expect(rewound).toMatchObject({ epochMyr: -56.2, playing: false });
    expect(rewound.position[2]).toBeLessThan(-26000);

    await page.locator('#stp-speed').fill('1');
    await expect(page.locator('#stp-speed-val')).toHaveText('10.00 Myr/s');
    await page.locator('#stp-live').click();
    await expect.poll(async () => (await orbit(page)).epochMyr).toBeGreaterThan(-56.2);
    await page.locator('#stp-live').click();
    await expect(page.locator('#stp-live')).toHaveAttribute('aria-pressed', 'false');

    // The scrubber spans four horizontal revolutions, but not an integer
    // number of vertical cycles. Reaching its end must stop, not jump back.
    await page.locator('#stp-scrub').fill('449.9');
    await expect(page.locator('#stp-scrub-val')).toHaveText('+449.9 Myr');
    const beforeEnd = await orbit(page);
    await page.locator('#stp-live').click();
    await expect.poll(() => orbit(page)).toMatchObject({ epochMyr: 450, playing: false });
    const atEnd = await orbit(page);
    expect(Math.abs(atEnd.position[1] - beforeEnd.position[1])).toBeLessThan(3);

    // Native change through the checkbox, which is in the display drawer.
    await page.locator('#tog-sun-orbit').evaluate(el => el.click());
    await expect.poll(() => orbit(page)).toMatchObject({ visible: false, catalogSunVisible: true });
    await page.locator('#stp-view').click();
    await expect.poll(() => orbit(page)).toMatchObject({ visible: true, catalogSunVisible: false });
    await page.locator('#stp-reset').click();
    await expect(page.locator('#stp-scrub')).toHaveValue('0');
    await expect.poll(() => orbit(page)).toMatchObject({ position: start.present });

    await page.locator('#zoom-local').click();
    await expect.poll(() => orbit(page), {timeout: 10000}).toMatchObject({ visible: false, catalogSunVisible: true });
    await expect.poll(() => page.evaluate(() => {
        const { controls, sunOrbit } = window.__galaxyMap;
        const target = controls.target.toArray();
        return Math.hypot(...target.map((n, i) => n - sunOrbit.present[i]));
    }), {timeout: 10000}).toBeLessThan(1e-6);
    await page.locator('#stp-view').click();
    await expect.poll(() => orbit(page), {timeout: 10000}).toMatchObject({ visible: true, catalogSunVisible: false });
    const destination = page.waitForURL('**/solar-system.html', { waitUntil: 'commit' });
    await page.locator('#zoom-solar-system').click();
    await destination;
});

test('small phone controls can scrub, pause, reset and fit on screen', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await loadMap(page);
    const mini = page.locator('#sun-time-mini');
    await expect(mini).toBeVisible();
    await expect(page.locator('#sun-time-panel')).toBeHidden();
    const box = await mini.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(await mini.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    await page.locator('#stm-scrub').fill('112.5');
    await expect(page.locator('#stm-scrub-val')).toHaveText('+112.5 Myr');
    await expect(page.locator('#stp-scrub')).toHaveValue('112.5');
    await page.locator('#stm-live').click();
    await expect(page.locator('#stm-live')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#stm-live').click();
    await expect(page.locator('#stm-live')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#stm-reset').click();
    await expect(page.locator('#stm-scrub-val')).toHaveText('Today');
    await expect.poll(() => orbit(page)).toMatchObject({ epochMyr: 0, playing: false });
});
