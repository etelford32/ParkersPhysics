/**
 * nav-responsive.spec.js — the shared nav must work at every width, on touch.
 *
 * Every assertion here corresponds to a bug that was live in production on
 * 2026-08 and was found by measuring rather than by looking:
 *
 *  1. OVERFLOW. `.nav-menu` is `flex-wrap: nowrap` and every child except
 *     `.nav-utility-links` is `flex-shrink: 0`, over a `nav` that is
 *     `overflow: visible` on a body that does not scroll horizontally. So when
 *     the row exceeds the viewport the tail is not clipped, it is UNREACHABLE.
 *     Measured overflow ran from +12px at 1400 to +413px at 1025 — i.e. "Sign
 *     Up Free" did not exist for anyone on a 1366 or 1440 laptop.
 *
 *  2. TAP CANNOT OPEN A DROPDOWN. The hover handlers were gated on a
 *     `ppLastWasTouch` flag that the browser's own compatibility `mousemove`
 *     reset between touchstart and click, so every tap opened a dropdown via
 *     mouseenter and then the click toggled it shut. Nobody on a phone could
 *     open a submenu at all.
 *
 *  3. CLIPPED ACCORDION. `max-height: 600px`, commented "large enough for any
 *     dropdown content", against a Space Weather menu carrying 1015px — its
 *     bottom 415px were unreachable.
 *
 *  4. ORPHANED SCROLL LOCK. initNav() re-renders on `auth-changed` (~2-3s
 *     after load). That replaced the menu, dropping `.open` while
 *     `document.body.style.overflow` stayed 'hidden' — only _closeAll() clears
 *     it, and nothing called it. Tap the burger early on a slow connection and
 *     the page was left permanently unscrollable.
 *
 *  5. SUB-44px TOUCH TARGETS in the mobile panel.
 *
 *  6. THE SAME CLIP, ON THE VERTICAL AXIS, ON DESKTOP. Bug 3 was fixed for the
 *     mobile accordion and nobody checked the desktop panel, which is
 *     `position: absolute` under the bar with nothing to scroll it. The Space
 *     Weather menu reached 18 links / 1110px and lost its bottom 7 links on a
 *     1366x768 laptop, 4 on a 1440x900. Every check here before 2026-08-25
 *     measured width; not one measured height.
 *
 * These run against simulations.html rather than index.html on purpose: the
 * home page runs a live 3D magnetosphere that starves the main thread, and a
 * CSS transition read mid-animation produces flaky heights. The nav is
 * identical on every page.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = '/simulations.html';
const BURGER_MAX = 1280;          // must match both files — asserted below

/**
 * Wait until the nav has stopped re-rendering.
 *
 * initNav() rebuilds `nav.innerHTML` on `auth-changed`, which lands somewhere
 * around 2-3s depending on how fast the Supabase session resolves — i.e. right
 * where a fixed sleep wants to be. Interacting across that boundary reads a
 * box from a node that is about to be replaced, and the tap lands on nothing.
 *
 * Waiting for a quiet period on the nav's own childList is deterministic and
 * does not care how slow the environment is.
 */
async function waitForNavStable(page, quietMs = 700) {
    await page.waitForSelector('#nav-burger', { state: 'attached' });
    await page.evaluate(quiet => new Promise(resolve => {
        const nav = document.querySelector('nav');
        let timer;
        const observer = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(finish, quiet);
        });
        const finish = () => { observer.disconnect(); resolve(); };
        observer.observe(nav, { childList: true });
        timer = setTimeout(finish, quiet);
    }), quietMs);
}

/** Right-most edge of the bar's last visible element. */
const lastEdge = (page) => page.evaluate(() => {
    const menu = document.querySelector('nav .nav-menu');
    const kids = [...menu.children].filter(el => getComputedStyle(el).display !== 'none');
    return kids[kids.length - 1].getBoundingClientRect().right;
});

async function tap(page, locator) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('element has no box — is the menu closed?');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

test.describe('nav — desktop widths', () => {
    test('the burger breakpoint agrees between CSS and JS', () => {
        // js/nav.js gates hover logic on MOBILE_NAV_MAX; js/nav-styles.css
        // decides what is actually shown. If they drift, hover handlers fire
        // on an accordion (or the panel never closes after a link tap — that
        // check read a hardcoded 1024 for exactly this reason).
        const js = readFileSync(join(ROOT, 'js', 'nav.js'), 'utf8');
        const css = readFileSync(join(ROOT, 'js', 'nav-styles.css'), 'utf8');

        const jsMax = js.match(/const MOBILE_NAV_MAX\s*=\s*(\d+)/)?.[1];
        expect(jsMax, 'MOBILE_NAV_MAX not found in js/nav.js').toBeDefined();
        expect(Number(jsMax)).toBe(BURGER_MAX);
        expect(css, `js/nav-styles.css has no @media (max-width: ${BURGER_MAX}px) burger block`)
            .toContain(`@media (max-width: ${BURGER_MAX}px)`);
        // And no stray second breakpoint left behind in the JS.
        expect(js.match(/innerWidth <= 1024/), 'js/nav.js still hardcodes 1024').toBeNull();
    });

    for (const state of ['signed out', 'admin']) {
        test(`the bar fits the viewport at every desktop width — ${state}`, async ({ page }) => {
            // admin is the widest bar there is: utility links + bell + SUPER
            // badge + Sign Out. If it fits, everything fits.
            if (state === 'admin') {
                await page.addInitScript(() => localStorage.setItem('pp_auth', JSON.stringify(
                    { signedIn: true, plan: 'enterprise', role: 'superadmin', id: 'test-admin' })));
            }
            await page.setViewportSize({ width: 1600, height: 900 });
            await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
            await waitForNavStable(page);

            // 1281 = first desktop pixel; 1519/1520 straddle the compact tier.
            for (const width of [1281, 1366, 1440, 1519, 1520, 1600, 1920]) {
                await page.setViewportSize({ width, height: 900 });
                await page.waitForTimeout(120);
                expect(await lastEdge(page),
                    `nav overflows the viewport at ${width}px (${state}) — the tail is unreachable`)
                    .toBeLessThanOrEqual(width);
            }
        });
    }

    /**
     * THE VERTICAL AXIS — bug 6, and it was live in production until
     * 2026-08-25.
     *
     * Every check above measures width. Nobody measured height, and a dropdown
     * panel is `position: absolute` under a 50px bar inside a `nav` that is
     * `overflow: visible`, on a body that does not scroll to reach it. So a
     * panel taller than the viewport is not clipped and not scrollable: its
     * tail does not exist for the user. Exactly the `max-height: 600px`
     * accordion failure (bug 3), rotated 90°.
     *
     * "Space Weather" had grown to 18 links and 1110px. Measured on the day
     * this test was written, against the shipped bar:
     *
     *     1366×768    7 links unreachable  (Jupiter … Galaxy)
     *     1536×864    5 links unreachable
     *     1440×900    4 links unreachable
     *     1920×1080   2 links unreachable
     *
     * 768 is the floor that matters — it is the shortest laptop still in wide
     * use, and it is where the loss was worst.
     */
    for (const height of [768, 864, 900, 1080]) {
        test(`every dropdown fits a ${height}px-tall screen`, async ({ page }) => {
            await page.setViewportSize({ width: 1600, height });
            await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
            await waitForNavStable(page);

            const offScreen = await page.evaluate(() => {
                const bad = [];
                for (const drop of document.querySelectorAll('nav .nav-drop')) {
                    // Open by class rather than by hovering: the reveal is a
                    // 200ms opacity/transform transition, and a height read
                    // mid-animation is the flake this file already documents.
                    drop.classList.add('open');
                    for (const link of drop.querySelectorAll('.nav-drop-link')) {
                        const box = link.getBoundingClientRect();
                        if (box.bottom > window.innerHeight) {
                            bad.push(`${drop.dataset.drop} › ${link.querySelector('.ndl-title')?.textContent.trim()}`);
                        }
                    }
                    drop.classList.remove('open');
                }
                return bad;
            });

            expect(offScreen,
                `these menu links render below the fold at ${height}px and cannot be reached — `
                + `nothing scrolls a dropdown panel. Move them onto the section's hub page `
                + `(js/site-sections.js documents the cap) rather than lengthening the menu`)
                .toEqual([]);
        });
    }

    /**
     * The scroll backstop, verified independently of the cap above.
     *
     * The cap is editorial and can be argued with; this is the mechanism that
     * makes an overrun survivable. `.nav-drop-inner` carries `max-height` +
     * `overflow-y: auto`, so a menu that outgrows the screen degrades to a
     * scroll instead of silently losing links. It is deliberately NOT on
     * `.nav-drop-menu`: that element owns the `::before` hover bridge at
     * `top: -12px`, which a scroll container would clip away.
     */
    test('a dropdown taller than the screen scrolls rather than vanishing', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 700 });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        const result = await page.evaluate(() => {
            const drop = document.querySelector('nav .nav-drop');
            drop.classList.add('open');
            const inner = drop.querySelector('.nav-drop-inner');
            const menu = drop.querySelector('.nav-drop-menu');

            // Force an overrun: 40 clones of the first link is far past any
            // plausible menu, so this tests the mechanism, not today's counts.
            const link = inner.querySelector('.nav-drop-link');
            for (let i = 0; i < 40; i++) inner.appendChild(link.cloneNode(true));

            const innerStyle = getComputedStyle(inner);
            return {
                scrolls: innerStyle.overflowY === 'auto' || innerStyle.overflowY === 'scroll',
                fitsViewport: menu.getBoundingClientRect().bottom <= window.innerHeight + 1,
                hasOverflow: inner.scrollHeight > inner.clientHeight,
                // The bridge must survive: a clipped ::before drops the pointer
                // between the chip and the panel on the way down.
                menuNotClipped: getComputedStyle(menu).overflowY === 'visible',
            };
        });

        expect(result.scrolls, '.nav-drop-inner must be scrollable').toBe(true);
        expect(result.hasOverflow, 'the forced overrun did not actually overflow — check the fixture').toBe(true);
        expect(result.fitsViewport, 'an over-long panel still runs past the bottom of the screen').toBe(true);
        expect(result.menuNotClipped,
            '.nav-drop-menu must stay overflow:visible or it clips the ::before hover bridge').toBe(true);
    });

    test('hover opens and closes a dropdown on a real pointer', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        const drop = page.locator('nav .nav-drop').nth(1);
        await page.locator('nav .nav-drop-btn').nth(1).hover();
        await expect(drop).toHaveClass(/open/);
        await expect(drop.locator('.nav-drop-menu')).toBeVisible();

        await page.mouse.move(20, 500);
        await expect(drop).not.toHaveClass(/open/);
    });

    /**
     * HOVER FLICKER (2026-12). `auth-changed` fires several times per load and
     * on every token refresh. Each one rebuilt the bar, and the open-state
     * snapshot only covered the burger panel — so a desktop menu under the
     * pointer vanished and, the pointer already being inside the new node, no
     * `mouseenter` ever reopened it. Identical markup must not touch the DOM;
     * different markup must keep the hovered menu open without replaying its
     * fade from opacity 0.
     */
    test('a re-render cannot close the menu under the pointer', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        const drop = page.locator('nav .nav-drop').nth(1);
        await page.locator('nav .nav-drop-btn').nth(1).hover();
        await expect(drop).toHaveClass(/open/);
        await page.evaluate(() => { document.querySelector('nav .nav-drop.open').__marker = 1; });

        // 1. Same markup ⇒ the very same DOM node survives.
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('auth-changed')));
        expect(await page.evaluate(() => document.querySelector('nav .nav-drop.open')?.__marker),
            'an identical re-render replaced the open menu').toBe(1);

        // 2. Different markup (a sign-in) ⇒ a new node, still open, no fade.
        const seen = await page.evaluate(async () => {
            localStorage.setItem('pp_auth', JSON.stringify({ signedIn: true, id: 't', email: 't@example.com', plan: 'free', role: 'user' }));
            window.dispatchEvent(new CustomEvent('auth-changed'));
            const d = document.querySelector('nav .nav-drop.open');
            const op = d ? getComputedStyle(d.querySelector('.nav-drop-menu')).opacity : null;
            return { open: !!d, replaced: d ? d.__marker !== 1 : null, opacity: op };
        });
        expect(seen.replaced, 'the markup changed, so the bar should have been rebuilt').toBe(true);
        expect(seen.open, 'the rebuild closed the menu the pointer was resting in').toBe(true);
        expect(seen.opacity, 'the restored menu replayed its fade-in').toBe('1');
        await page.evaluate(() => localStorage.removeItem('pp_auth'));
    });

    test('clicking the caret of a hovered menu keeps it open', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        const drop = page.locator('nav .nav-drop').nth(1);
        // A real click: the pointer arrives (mouseenter opens), then clicks.
        await drop.locator('.nav-drop-toggle').click();
        await page.waitForTimeout(300);
        await expect(drop, 'hover opened it and the click that followed closed it').toHaveClass(/open/);
        // A second click while the pointer still hovers it does NOT close it
        // (owner, 2026-12: a hovered menu never closes on a caret click,
        // however late the click lands). Leaving the menu closes it.
        await page.waitForTimeout(1100);
        await drop.locator('.nav-drop-toggle').click();
        await page.waitForTimeout(400);
        await expect(drop, 'a caret click closed the menu the pointer was hovering').toHaveClass(/open/);
        await page.mouse.move(800, 700, { steps: 8 });
        await expect(drop).not.toHaveClass(/open/);
    });

    test('hovering a link does not resize the panel', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        const drops = page.locator('nav .nav-drop');
        const n = await drops.count();
        for (let i = 0; i < n; i++) {
            await drops.nth(i).locator('.nav-drop-btn').hover();
            const menu = drops.nth(i).locator('.nav-drop-menu');
            await expect(menu).toBeVisible();
            // Wait out the fade/slide-in: on a starved software renderer the
            // .2s transition runs long, and a hover aimed at a still-moving
            // panel lands on the page behind it and closes the menu.
            await expect.poll(() => menu.evaluate(m => {
                const cs = getComputedStyle(m);
                const open = m.closest('.nav-drop').classList.contains('open');
                return open && cs.opacity === '1' ? 'settled' : `open=${open} opacity=${cs.opacity}`;
            }), { timeout: 15000, message: `panel ${i} never settled open` }).toBe('settled');
            const before = await menu.boundingBox();
            const links = menu.locator('.nav-drop-link:visible');
            const k = Math.min(await links.count(), 12);
            for (let j = 0; j < k; j++) {
                // Move the pointer ourselves, in steps, so it travels inside
                // the panel the way a hand does (no scroll-into-view retries).
                const lb = await links.nth(j).boundingBox();
                await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2, { steps: 4 });
                await expect(drops.nth(i), `panel ${i} closed while hovering link ${j}`).toHaveClass(/open/);
                const box = await menu.boundingBox();
                expect(Math.abs(box.width - before.width),
                    `panel ${i} changed width hovering link ${j}`).toBeLessThan(0.5);
                expect(Math.abs(box.x - before.x)).toBeLessThan(0.5);
            }
            await page.mouse.move(20, 600);
            await expect(drops.nth(i)).not.toHaveClass(/open/);
            // Let the close transition finish before aiming at the next chip.
            await expect(menu).toBeHidden();
        }
    });

    /**
     * The split chip: the label navigates, the caret opens.
     *
     * Both halves have to work, and each is a different failure. A label that
     * does not navigate is the old menu-only bar this restructure replaced; a
     * caret that navigates instead of opening makes every menu unreachable.
     */
    test('the top-level label links to its hub and the caret opens the menu', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        const drops = page.locator('nav .nav-drop');
        expect(await drops.count()).toBeGreaterThan(0);

        // Every section label is a real link to a flat root page.
        const hrefs = await page.locator('nav .nav-drop .nav-drop-btn').evaluateAll(
            els => els.map(el => el.getAttribute('href')));
        expect(hrefs.length).toBe(await drops.count());
        for (const href of hrefs) expect(href).toMatch(/^\/[a-z0-9-]+\.html$/);

        const first = drops.first();

        // The caret toggles. dispatchEvent, NOT click(): a real click moves the
        // pointer onto the chip first, and on a hover-capable device that
        // `mouseenter` has already opened the menu — so the click that follows
        // is the one that CLOSES it, and an assertion for `open` fails on
        // behaviour that is actually correct. Dispatching skips the pointer
        // entirely, which is the only way to read the click handler alone.
        await first.locator('.nav-drop-toggle').dispatchEvent('click');
        await expect(first).toHaveClass(/open/);
        await expect(first.locator('.nav-drop-toggle')).toHaveAttribute('aria-expanded', 'true');

        await first.locator('.nav-drop-toggle').dispatchEvent('click');
        await expect(first).not.toHaveClass(/open/);
        await expect(first.locator('.nav-drop-toggle')).toHaveAttribute('aria-expanded', 'false');

        // The caret must not navigate — it is a <button>, and if it ever
        // becomes a link the menus stop being reachable by click at all.
        const url = page.url();
        await first.locator('.nav-drop-toggle').click();
        await page.waitForTimeout(150);
        expect(page.url(), 'the caret navigated — it is a disclosure button, not a link').toBe(url);

        // The label does navigate, to that section's hub.
        await first.locator('.nav-drop-btn').click();
        await page.waitForURL(`**${hrefs[0]}`);
    });

    // Escape used to focus the burger on EVERY keypress, anywhere on the
    // page, so any page dialog that closes on Esc lost its focus-return to
    // the nav (found via the EarthView day view). It also searched for the
    // open dropdown AFTER closing it, so an open dropdown's caret never got
    // focus back either.
    test('Escape only moves focus when the nav had something open', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        // Nothing open: focus on a page control must stay put.
        const id = await page.evaluate(() => {
            const b = document.createElement('button');
            b.id = 'esc-probe'; b.textContent = 'probe';
            document.body.appendChild(b);
            b.focus();
            return document.activeElement?.id;
        });
        expect(id).toBe('esc-probe');
        await page.keyboard.press('Escape');
        expect(await page.evaluate(() => document.activeElement?.id)).toBe('esc-probe');

        // A dropdown open: Escape closes it and returns focus to ITS caret.
        const first = page.locator('nav .nav-drop').first();
        await first.locator('.nav-drop-toggle').dispatchEvent('click');
        await expect(first).toHaveClass(/open/);
        await page.keyboard.press('Escape');
        await expect(first).not.toHaveClass(/open/);
        await expect(first.locator('.nav-drop-toggle')).toBeFocused();

        // Same "nothing open" check at a BURGER width — the only width where
        // the old unconditional burger.focus() could land (at 1600 the burger
        // is display:none, focus() is a no-op, and the bug hid).
        await page.setViewportSize({ width: 1000, height: 800 });
        await page.evaluate(() => document.getElementById('esc-probe').focus());
        await page.keyboard.press('Escape');
        expect(await page.evaluate(() => document.activeElement?.id),
            'Escape with no menu open stole focus').toBe('esc-probe');
    });
});

test.describe('nav — touch', () => {
    // Firefox has no `isMobile` emulation (Playwright throws); it still gets
    // a touchscreen and the phone viewport, which is what these gates read.
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true,
               isMobile: async ({ browserName }, use) => use(browserName !== 'firefox') });

    test('every dropdown opens on tap and shows all of its links', async ({ page }) => {
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        await tap(page, page.locator('#nav-burger'));
        await expect(page.locator('#nav-menu')).toHaveClass(/open/);

        const count = await page.locator('nav .nav-drop').count();
        expect(count).toBeGreaterThan(0);

        for (let i = 0; i < count; i++) {
            // Bring the row to the top of the scrolling panel and let it
            // settle before reading a box — the panel moves as menus expand.
            await page.evaluate(i => document.querySelectorAll('.nav-drop')[i]
                .scrollIntoView({ block: 'start' }), i);
            await page.waitForTimeout(220);
            // The CARET, not the label. The label is a link to the section hub
            // now; tapping it navigates away, which would end this test on a
            // different page with the panel closed.
            await tap(page, page.locator('nav .nav-drop-toggle').nth(i));

            // Wait for the accordion to STOP MOVING, rather than for a fixed
            // 650ms. The old sleep was "280ms transition + slack" and it was
            // flaky under load — a height read one frame early looks exactly
            // like the clipping bug this test exists to catch, so the failure
            // it produces is a lie. Polling the height until two reads agree
            // removes the timing dependence entirely.
            await expect.poll(async () => page.evaluate(i => {
                const menu = document.querySelectorAll('.nav-drop')[i].querySelector('.nav-drop-menu');
                const h = Math.round(menu.getBoundingClientRect().height);
                // getAnimations() flushes style, so a transition the tap has
                // queued but not yet started is counted as running: two equal
                // reads taken BEFORE it starts (8px of padding, seen once on a
                // starved WebKit runner) are not 'settled'.
                // Done the moment the accordion shows all of its content.
                // Short of that, it is 'settled' only when the height has held
                // for 800 ms: a starved WebKit runner skipped frames long
                // enough for two back-to-back reads to agree mid-transition
                // (Earth read 164 of 1141 px). A real clip holds still, so it
                // still reaches the assertion below with its true height.
                const content = menu.querySelector('.nav-drop-inner').scrollHeight;
                if (h > 0 && h >= content - 2) return true;
                const moving = menu.getAnimations({ subtree: true }).some(a => a.playState === 'running' || a.playState === 'pending');
                const now = performance.now();
                if (moving || menu.dataset.lastH !== String(h)) {
                    menu.dataset.lastH = String(h);
                    menu.dataset.since = String(now);
                    return false;
                }
                return h > 0 && now - Number(menu.dataset.since) >= 800;
            }, i), { timeout: 8000, intervals: [100, 100, 150, 200, 300] }).toBe(true);

            const result = await page.evaluate(i => {
                const drop = document.querySelectorAll('.nav-drop')[i];
                const menu = drop.querySelector('.nav-drop-menu');
                const inner = menu.querySelector('.nav-drop-inner');
                const rect = menu.getBoundingClientRect();
                const links = [...menu.querySelectorAll('.nav-drop-link')];
                return {
                    label: drop.querySelector('.nav-drop-btn').textContent.replace(/[▾\s]+/g, ' ').trim(),
                    open: drop.classList.contains('open'),
                    total: links.length,
                    reachable: links.filter(l => l.getBoundingClientRect().bottom <= rect.bottom + 1).length,
                    content: inner.scrollHeight,
                    rendered: Math.round(rect.height),
                };
            }, i);

            expect(result.open, `tapping "${result.label}" did not open it`).toBe(true);
            // The accordion must render its full content — this is the
            // max-height:600px clip, and it only ever showed up as "the last
            // few links are missing", never as an error.
            expect(result.rendered,
                `"${result.label}" clips ${result.content - result.rendered}px of its own content`)
                .toBeGreaterThanOrEqual(result.content - 2);
            expect(result.reachable,
                `"${result.label}" hides ${result.total - result.reachable} of ${result.total} links`)
                .toBe(result.total);
        }
    });

    test('the open menu is above the cookie banner, and a tap there reaches the menu', async ({ page }) => {
        // A first visitor has made no consent choice, so the banner is up.
        await page.addInitScript(() => { try { localStorage.removeItem('pp_consent_v1'); } catch {} });
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);
        await expect(page.locator('.pp-consent-banner')).toBeVisible();

        await tap(page, page.locator('#nav-burger'));
        await expect(page.locator('#nav-menu')).toHaveClass(/open/);
        await page.waitForTimeout(300);

        // What is on top where the banner and the open panel OVERLAP? (The
        // panel is only as tall as its content; below it the banner is
        // rightly on top of the page.)
        const probe = () => page.evaluate(() => {
            const b = document.querySelector('.pp-consent-banner').getBoundingClientRect();
            const m = document.querySelector('#nav-menu').getBoundingClientRect();
            const top = Math.max(b.top, m.top), bottom = Math.min(b.bottom, m.bottom);
            if (bottom - top < 20) return [];
            const xs = [0.15, 0.5, 0.85].map(f => b.left + b.width * f);
            const ys = [top + 6, (top + bottom) / 2, bottom - 6];
            const hits = [];
            for (const x of xs) for (const y of ys) {
                const el = document.elementFromPoint(x, y);
                hits.push(el?.closest('#nav-menu') ? 'menu'
                        : el?.closest('.pp-consent-banner') ? 'banner' : (el?.tagName || 'none'));
            }
            return hits;
        });
        const hits = await probe();
        expect(hits.filter(h => h === 'banner'),
            `the banner covers the open menu at ${hits.filter(h => h === 'banner').length} of ${hits.length} points`)
            .toHaveLength(0);
        expect(hits.filter(h => h === 'menu').length,
            'the open menu does not reach the banner area — the probe measured nothing').toBeGreaterThan(0);

        // Closed, the bar drops back to its usual 600.
        await tap(page, page.locator('#nav-burger'));
        await expect(page.locator('#nav-menu')).not.toHaveClass(/open/);
        expect(await page.evaluate(() => getComputedStyle(document.querySelector('body > nav')).zIndex)).toBe('600');

        // NEGATIVE CONTROL: put the old stacking back (the bar at 600 while
        // open) and the same probe must find the banner on top.
        const legacyStyle = await page.addStyleTag({ content: 'body > nav { z-index: 600 !important; }' });
        await tap(page, page.locator('#nav-burger'));
        await expect(page.locator('#nav-menu')).toHaveClass(/open/);
        await page.waitForTimeout(300);
        const legacy = await probe();
        expect(legacy.filter(h => h === 'banner').length,
            'negative control: with the old z-index the probe should see the banner').toBeGreaterThan(0);
        await legacyStyle.evaluate(el => el.remove());
        await page.waitForTimeout(100);

        // A real tap on a menu link inside the overlap must follow that link
        // (before the fix it landed on the banner's text). Wait for the
        // navigation to COMMIT, not for the next page's 'load': the link is
        // often Pricing, whose live feeds hang in CI and held 'load' past the
        // timeout while the tap had already worked.
        const link = await page.evaluate(() => {
            const b = document.querySelector('.pp-consent-banner').getBoundingClientRect();
            for (const a of document.querySelectorAll('#nav-menu a[href]')) {
                const r = a.getBoundingClientRect();
                const cy = (r.top + r.bottom) / 2, cx = (r.left + r.right) / 2;
                if (r.height > 0 && cy > b.top + 4 && cy < b.bottom - 4
                    && document.elementFromPoint(cx, cy)?.closest('a') === a) {
                    return { x: cx, y: cy, href: a.href };
                }
            }
            return null;
        });
        expect(link, 'no menu link sits in the banner area — nothing to tap').not.toBeNull();
        await Promise.all([
            page.waitForURL(u => u.href.split('#')[0] === link.href.split('#')[0],
                { timeout: 10000, waitUntil: 'commit' }),
            page.touchscreen.tap(link.x, link.y),
        ]);
    });

    test('no touch target in the menu is under 44px', async ({ page }) => {
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);
        await tap(page, page.locator('#nav-burger'));
        await page.waitForTimeout(300);

        const undersized = await page.evaluate(() => {
            const out = [];
            for (const el of document.querySelectorAll('#nav-menu a, #nav-menu button, #nav-burger')) {
                const r = el.getBoundingClientRect();
                if (r.height > 0 && r.height < 44) {
                    out.push(`${(el.textContent || 'burger').trim().slice(0, 24)} = ${Math.round(r.height)}px`);
                }
            }
            return out;
        });
        expect(undersized, 'WCAG 2.5.8 wants 44px minimum').toEqual([]);
    });

    test('a nav re-render cannot orphan the body scroll lock', async ({ page }) => {
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        await tap(page, page.locator('#nav-burger'));
        await expect(page.locator('#nav-menu')).toHaveClass(/open/);
        expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

        // Fire the same event the auth module fires once Supabase resolves.
        // This is what used to replace the menu out from under the user.
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('auth-changed')));
        await page.waitForTimeout(400);

        const after = await page.evaluate(() => ({
            open: !!document.querySelector('#nav-menu.open'),
            lock: document.body.style.overflow,
            aria: document.getElementById('nav-burger').getAttribute('aria-expanded'),
        }));
        expect(after.open, 'the menu vanished when the nav re-rendered').toBe(true);
        expect(after.aria).toBe('true');
        // The invariant that actually matters: open state and scroll lock agree.
        expect(after.lock === 'hidden', 'scroll lock left on with the menu closed').toBe(after.open);

        // Closing must release the page.
        await tap(page, page.locator('#nav-burger'));
        await page.waitForTimeout(250);
        expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
    });

    /**
     * Both kinds of link in the panel must dismiss it.
     *
     * `.nav-item` is the original case. `.nav-drop-btn` is the newer one and
     * the easier to miss: it used to be the menu's toggle button and is now a
     * LINK to the section hub, so it had to be added to the handler's selector
     * list — without it, tapping "Local Space" navigated away and left the
     * panel open over the page that had just loaded.
     *
     * Both targets are deliberately light static pages: the assertion reads
     * the OLD page's state 250ms after the tap, so a heavy 3D destination
     * would race the check.
     */
    for (const target of [
        { selector: 'nav a.nav-item[href="/signin.html"]', what: 'a top-level nav item' },
        { selector: 'nav .nav-drop .nav-drop-btn', what: 'a section label' },
    ]) {
        test(`tapping ${target.what} closes the panel at every burger width`, async ({ page }) => {
            for (const width of [390, 1100, BURGER_MAX]) {
                await page.setViewportSize({ width, height: 800 });
                await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
                await waitForNavStable(page);

                await tap(page, page.locator('#nav-burger'));
                await expect(page.locator('#nav-menu')).toHaveClass(/open/);
                await tap(page, page.locator(target.selector).first());
                await page.waitForTimeout(250);

                // The tap navigates. If the read lands while the next page is
                // replacing this one (WebKit, a loaded runner), the context is
                // destroyed mid-evaluate: read again once the page has settled
                // rather than fail on the timing.
                const read = async () => {
                    for (let i = 0; ; i++) {
                        try {
                            return await page.evaluate(() => ({
                                open: !!document.querySelector('#nav-menu.open'),
                                lock: document.body.style.overflow,
                            }));
                        } catch (e) {
                            if (i >= 3 || !/context was destroyed|navigat/i.test(String(e))) throw e;
                            await page.waitForLoadState('domcontentloaded');
                        }
                    }
                };
                const state = await read();
                expect(state.open,
                    `panel stayed open over the page after tapping ${target.what} at ${width}px`).toBe(false);
                expect(state.lock, `scroll lock left on at ${width}px`).toBe('');
            }
        });
    }

    test('no page scrolls horizontally at any phone or tablet width', async ({ page }) => {
        await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
        await waitForNavStable(page);

        for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1024, 1366], [1280, 800]]) {
            await page.setViewportSize({ width, height });
            await page.waitForTimeout(160);
            const probe = await page.evaluate(() => {
                const brand = document.querySelector('.nav-brand').getBoundingClientRect();
                const burger = document.getElementById('nav-burger').getBoundingClientRect();
                return {
                    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    overlap: brand.right - burger.left,
                    burgerShown: getComputedStyle(document.getElementById('nav-burger')).display !== 'none',
                };
            });
            expect(probe.overflow, `horizontal scroll at ${width}×${height}`).toBe(0);
            expect(probe.overlap, `brand collides with the burger at ${width}px`).toBeLessThan(0);
            expect(probe.burgerShown, `no burger at ${width}px`).toBe(true);
        }
    });
});
