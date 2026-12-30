// The privacy notice on a phone: every button reachable, most of the page left in view.
// EarthView caps the notice's height to keep it off its toolbar; from 2026-12-11 to 12-28 that made
// the old column rule wrap, and all three buttons stood off the right edge of the screen.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

const look = (page) => page.evaluate(() => {
    const el = document.querySelector('.pp-consent-banner'), r = el.getBoundingClientRect();
    return {
        share: r.height / innerHeight,
        buttons: [...el.querySelectorAll('button')].map((b) => {
            const q = b.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2;
            return { name: b.dataset.action, h: q.height, hit: q.left >= 0 && q.right <= innerWidth && b.contains(document.elementFromPoint(x, y)) };
        }),
    };
});

for (const url of ['/earth.html', '/tools.html']) {
    test(`all three privacy buttons can be pressed on ${url}`, async ({ page }) => {
        await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.locator('.pp-consent-banner').waitFor({ timeout: 60_000 });
        const now = await look(page);
        expect(now.buttons.map((b) => b.name)).toEqual(['customize', 'reject', 'accept']);
        for (const b of now.buttons) { expect(b.hit, b.name).toBe(true); expect(b.h).toBeGreaterThanOrEqual(40); }
        expect(now.share).toBeLessThan(0.34);

        // Control: the old rule fails the same look (off screen where the height is capped, or a wall of text).
        await page.addStyleTag({ content: `
            body .pp-consent-banner { flex-wrap: wrap !important; padding: 1rem 1.25rem !important; gap: 1rem !important; }
            body .pp-consent-banner .pp-consent-text { flex: 1 1 320px !important; min-width: 280px !important; }` });
        const old = await look(page);
        expect(old.buttons.every((b) => b.hit) && old.share < 0.34).toBe(false);
        if (url === '/earth.html') expect(old.buttons.some((b) => b.hit)).toBe(false);
    });
}
