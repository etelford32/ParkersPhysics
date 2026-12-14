// flux-rope-smoke.spec.js — browser boot gate for the Flux Rope Simulator
// page (flux-rope.html). Complements the node kernel gate
// (tests/flux-rope-kernel-smoke.mjs): that pins the physics; THIS pins that
// the page actually boots — nav renders, WASM loads, the WebGL2 heliosphere
// initializes, the τ-clock runs, the ensemble auto-runs, the particle
// filter conditions the fan at the now-line, and slider edits recompute
// without page errors. Live feeds (SWPC RTSW, DONKI proxy) are BLOCKED so
// the run is deterministic and offline — the page must degrade gracefully,
// which is itself under test. Hindcast overlays come from committed bundles.

import { test, expect } from '@playwright/test';

// Environmental noise that is not the page's fault (blocked CDNs, offline
// API routes in the sandbox). Anything else — shader compile failures,
// module errors, uncaught exceptions — still fails the run.
const ENV_NOISE = /Failed to load resource|ERR_TUNNEL|ERR_FAILED|ERR_NAME|Supabase|dynamically imported module|501/;

test.describe('flux-rope simulator', () => {
    let errors;

    test.beforeEach(async ({ page }) => {
        errors = [];
        page.on('console', (m) => {
            if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text());
        });
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
        await page.route('**/api/donki/**', (r) => r.abort());
        await page.goto('/flux-rope.html', { waitUntil: 'domcontentloaded' });
    });

    test('boots: nav, WebGL2 view, kernel, ensemble, τ-clock', async ({ page }) => {
        // The canonical nav must render (initNav populates the <nav> shell —
        // this page shipped once WITHOUT the shell and lost its navigation).
        await expect(page.locator('nav a').first()).toBeVisible({ timeout: 20_000 });
        // Ensemble stats fill in once the WASM kernel has run.
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await expect(page.locator('#fr-ens-ms')).toHaveText(/members in \d+ ms/);
        const pHit = parseInt(await page.locator('#fr-s-phit').textContent(), 10);
        expect(pHit).toBeGreaterThan(40);
        // τ-clock: UTC timestamp + compression factor in the readout.
        await expect(page.locator('#fr-t-label')).toHaveText(/03-1\d \d\d:\d\dZ .* ×100/);
        // WebGL2 heliosphere initialized (raymarch shader requires it).
        const glOk = await page.evaluate(() => {
            const c = document.getElementById('fr-gl');
            return !!(c && c.getContext('webgl2'));
        });
        expect(glOk).toBe(true);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('now-line particle filter: conditions, reports ESS/λ, resets', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        // Filter armed but not yet conditioned at t≈0.
        await expect(page.locator('#fr-assim-status')).toHaveText(/particle filter armed/);
        // Freeze the clock, drag the now-line into the observed storm.
        await page.locator('#fr-play').click();
        await page.locator('#fr-time').fill('62');
        await expect(page.locator('#fr-assim-status')).toHaveText(/ESS \d+\/\d+/, { timeout: 10_000 });
        await expect(page.locator('#fr-assim-status')).toHaveText(/\d+ obs/);
        // Toggling the filter off restores the prior fan.
        await page.locator('#a-toggle').click();
        await expect(page.locator('#fr-assim-status')).toHaveText(/particle filter off/);
        await page.locator('#a-toggle').click();
        await expect(page.locator('#fr-assim-status')).toHaveText(/ESS \d+\/\d+/, { timeout: 10_000 });
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('scrubber drives the HUD through transit, sheath and L1 crossing', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await page.locator('#fr-play').click();
        // v1.1 sheath fit: shock +51.6 h, rope onset +59.5 h — the HUD walks
        // transit → sheath → rope.
        await page.locator('#fr-time').fill('55');
        await expect(page.locator('#fr-hud-status')).toHaveText(/in sheath/);
        await page.locator('#fr-time').fill('62');
        await expect(page.locator('#fr-hud-status')).toHaveText(/crossing L1/);
        await expect(page.locator('#fr-hud-r')).toHaveText(/AU/);
        await page.locator('#fr-time').fill('5');
        await expect(page.locator('#fr-hud-status')).toHaveText(/in transit/);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('gannon train preset: rope tabs, joint ensemble, train editing', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await page.locator('#fr-preset').selectOption('gannon-2024');
        await expect(page.locator('#fr-ropetabs button.active')).toHaveText(/Rope 1/);
        await expect(page.locator('#fr-ropetabs button', { hasText: 'Rope 2 · +20h' })).toBeVisible();
        await expect(page.locator('#fr-s-arr')).toHaveText(/05-1\d \d\d:\d\d/, { timeout: 15_000 });
        const p20 = parseInt(await page.locator('#fr-s-p20').textContent(), 10);
        expect(p20).toBeGreaterThan(40);
        await page.locator('#fr-ropetabs button', { hasText: 'Rope 2' }).click();
        // v1.3 interaction generation: rope B's launch speed is a fit under
        // the frozen-at-launch wake (spec §16), not the fresh-wind 1300.
        await expect(page.locator('#p-v0Kms')).toHaveValue('900');
        await page.locator('#fr-ropetabs button.fr-add').click();
        await expect(page.locator('#fr-ropetabs button.active')).toHaveText(/Rope 3/);
        await expect(page.locator('#fr-preset')).toHaveValue('custom');
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('OSSE preset: STEREO-A data conditions the fan before L1 arrival', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await page.locator('#fr-preset').selectOption('osse-sta');
        // Ephemeris-derived STA longitude for the 2024-era synthetic epoch.
        await expect(page.locator('#p-staLon')).toHaveValue(/^1[3-6]$/);
        const priorHit = parseInt(await page.locator('#fr-s-phit').textContent(), 10);
        // Freeze and scrub into the graze gap: STA sees the flank, L1 silent.
        await page.locator('#fr-play').click();
        await page.locator('#fr-time').fill('40');
        await expect(page.locator('#fr-assim-status')).toHaveText(/STA \d+ obs/, { timeout: 10_000 });
        await expect(page.locator('#fr-assim-status')).toHaveText(/ESS \d+\/\d+/);
        await expect(page.locator('#fr-hud-status')).toHaveText(/in transit/);
        // Pre-arrival: the Earth-hit call strengthens on off-line data alone.
        const postHit = parseInt(await page.locator('#fr-s-phit').textContent(), 10);
        expect(postHit).toBeGreaterThanOrEqual(priorHit);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('slider edit switches to custom and recomputes live', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        const before = await page.locator('#fr-ens-ms').textContent();
        await page.locator('#p-v0Kms').fill('1600');
        await expect(page.locator('#fr-preset')).toHaveValue('custom');
        await expect(page.locator('#fr-ens-ms')).not.toHaveText(before ?? '', { timeout: 10_000 });
        await expect(page.locator('#fr-s-phit')).toHaveText(/%$/);
        await expect(page.locator('#fr-s-arr')).toHaveText(/\+\d+ h|miss/);
        // Custom events carry no observed data — the filter says so plainly.
        await expect(page.locator('#fr-assim-status')).toHaveText(/no observed data/);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('kink stability panel (spec §22): follows the active rope, flags a nonlinear one', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        const panel = page.locator('#fr-kink-panel');
        // Default event: a fitted rope that arrives coherent.
        await expect(page.locator('#fr-kink-n')).toHaveText(/^\d+\.\d\d · \d+\.\d\d · \d+\.\d\d$/, { timeout: 10_000 });   // m = 1 · 2 · 3
        await expect(page.locator('#fr-kink-frac')).toHaveText(/%$/);
        expect(['quiet', 'growing']).toContain(await panel.getAttribute('data-verdict'));
        const n0 = parseFloat(await panel.getAttribute('data-efolds'));
        // Twist up, field up, slow it down → the kink has time to go nonlinear.
        await page.locator('#p-twistTurns').fill('12');
        await page.locator('#p-sigma1AuAu').fill('0.2');
        await page.locator('#p-b1AuNt').fill('60');
        await page.locator('#p-v0Kms').fill('400');
        await expect(panel).toHaveAttribute('data-verdict', 'nonlinear', { timeout: 10_000 });
        expect(parseFloat(await panel.getAttribute('data-efolds'))).toBeGreaterThan(n0);
        // Lundquist ropes sit below the threshold — classed stable.
        await page.locator('#p-profile').selectOption('lundquist');
        await expect(panel).toHaveAttribute('data-verdict', 'stable', { timeout: 10_000 });
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('kink visuals (spec §22): the mode is drawn, its amplitude scale is honest', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        const panel = page.locator('#fr-kink-panel');
        await page.locator('#fr-play').click();                       // freeze the clock
        await page.locator('#fr-time').fill('24');
        await expect(panel).toHaveAttribute('data-wavelength-r', /^\d+\.\d+$/, { timeout: 10_000 });
        await expect(page.locator('#fr-kink-tube-cap')).toHaveText(/wavelength \d+\.\d R .* Amplitude drawn ×\d/);
        await expect(page.locator('#fr-kink-margin')).toHaveText(/B₁AU ≈ \d+ nT \(×\d+\.\d, exact/);
        // The amber kinked axis on the tube canvas: its vertical spread in
        // pixels. Exaggerated it winds visibly; at TRUE size (1 % × e^N on a
        // quiet fitted rope) it is a straight line — the negative control.
        const axisSpread = () => page.evaluate(() => {
            const c = document.getElementById('fr-kink-tube');
            const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            let lo = Infinity, hi = -Infinity;
            for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
                const o = 4 * (y * c.width + x);
                if (d[o] > 200 && d[o + 1] > 120 && d[o + 1] < 200 && d[o + 2] < 80 && d[o + 3] > 200) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
            }
            return (hi - lo) / (window.devicePixelRatio || 1);
        });
        const exag = await axisSpread();
        const epsExag = parseFloat(await panel.getAttribute('data-drawn-eps'));
        await page.locator('#fr-kink-true').click();
        await expect(page.locator('#fr-kink-tube-cap')).toHaveText(/true size/);
        const truth = await axisSpread();
        const epsTrue = parseFloat(await panel.getAttribute('data-drawn-eps'));
        expect(epsExag).toBeGreaterThan(5 * epsTrue);
        expect(exag).toBeGreaterThan(15);
        expect(truth).toBeLessThan(exag / 3);
        // The drawn amplitude IS the kernel's: 1 % × e^N, never more.
        expect(epsTrue).toBeCloseTo(parseFloat(await panel.getAttribute('data-amplitude')), 4);
        // Push it past the line: the caption says the picture is the linear mode.
        await page.locator('#p-twistTurns').fill('12');
        await page.locator('#p-sigma1AuAu').fill('0.2');
        await page.locator('#p-b1AuNt').fill('60');
        await page.locator('#p-v0Kms').fill('400');
        await page.locator('#fr-time').fill('90');
        await expect(panel).toHaveAttribute('data-verdict', 'nonlinear', { timeout: 10_000 });
        await expect(page.locator('#fr-kink-tube-cap')).toHaveText(/Past the linear regime/, { timeout: 10_000 });
        // Lundquist: no kink mode to draw.
        await page.locator('#p-profile').selectOption('lundquist');
        await expect(panel).toHaveAttribute('data-wavelength-r', '', { timeout: 10_000 });
        await expect(page.locator('#fr-kink-margin')).toHaveText(/Lundquist/);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('higher modes + every rope in the train (spec §22, §16)', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        const panel = page.locator('#fr-kink-panel');
        await page.locator('#fr-play').click();
        await page.locator('#fr-time').fill('24');
        await expect(panel).toHaveAttribute('data-efolds-modes', /^[\d.]+,[\d.]+,[\d.]+$/, { timeout: 10_000 });
        // Force-free: the kink outgrows m = 2 and m = 3.
        const [n1, n2, n3] = (await panel.getAttribute('data-efolds-modes')).split(',').map(Number);
        expect(n1).toBeGreaterThan(n2); expect(n2).toBeGreaterThan(n3);
        await expect(panel).toHaveAttribute('data-dominant', '1');
        // m = 2: the axis stays put (ξ(0) ≈ 0) and the mode squeezes an INNER surface.
        await page.locator('#fr-kink-m2').click();
        await expect(panel).toHaveAttribute('data-mode', '2');
        expect(parseFloat(await panel.getAttribute('data-axis-xi'))).toBeLessThan(0.02);
        await expect(page.locator('#fr-kink-tube-cap')).toHaveText(/m = 2 \(elliptical\) mode .* flux surface at r = 0\.\d\d R/);
        await page.locator('#fr-kink-m3').click();
        await expect(page.locator('#fr-kink-tube-cap')).toHaveText(/m = 3 \(triangular\)/);
        // Back on the kink the axis moves again (ξ(0) = 1): the mode switch is real.
        await page.locator('#fr-kink-m1').click();
        await expect(panel).toHaveAttribute('data-axis-xi', '1.00e+0');
        // A single rope flies as if alone: Δ = 0.
        await expect(page.locator('#fr-kink-train')).toHaveAttribute('data-ropes', '1');
        expect(Number(await page.locator('#fr-kink-train').getAttribute('data-dn'))).toBe(0);
        // The Gannon train with §16 interaction ON: the follower rides the
        // leader's wake and grows LESS; the table selects ropes.
        await page.locator('#fr-preset').selectOption('gannon-2024');
        await expect(page.locator('#fr-kink-train')).toHaveAttribute('data-ropes', '2', { timeout: 20_000 });
        const dn = (await page.locator('#fr-kink-train').getAttribute('data-dn')).split(',').map(Number);
        expect(dn[1]).toBeLessThan(-0.03);
        expect(Math.abs(dn[0])).toBeLessThan(0.02);
        await expect(page.locator('#fr-kink-modes-cap')).toHaveText(/interaction on/);
        const e0 = await panel.getAttribute('data-efolds');
        await page.locator('#fr-kink-train tr[data-rope="1"]').click();
        await expect(page.locator('#fr-kink-train tr[data-rope="1"]')).toHaveAttribute('data-active', 'true');
        await expect(panel).not.toHaveAttribute('data-efolds', e0);
        // Gannon stays inside the model: contact, no pass-through.
        const health = page.locator('#fr-train-health');
        await expect(health).toHaveAttribute('data-passes', '0');
        await expect(health.locator('li[data-kind="contact"]')).toHaveCount(1);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('many ropes: the cascade passes through as fitted and merges with pile-ups (spec §16, §19)', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await page.locator('#fr-preset').selectOption('cascade-5');
        const health = page.locator('#fr-train-health');
        await expect(health).toHaveAttribute('data-flown', '5', { timeout: 30_000 });
        // As fitted (frozen wake, no momentum): three followers fly through
        // the rope ahead, and those ropes are trusted only part of the way.
        await expect(health).toHaveAttribute('data-physics', 'fitted');
        await expect(health).toHaveAttribute('data-passes', '3');
        await expect(health.locator('li[data-kind="pass"]')).toHaveCount(3);
        await expect(page.locator('#fr-kink-train td[data-trusted="part"]')).toHaveCount(4);
        await expect(page.locator('#fr-kink-train')).toContainText(/% after/);
        // With pile-ups (§19 ε = 0 + §20) the same cascade merges instead.
        await page.locator('#fr-train-pileup').click();
        await expect(health).toHaveAttribute('data-physics', 'pileup', { timeout: 30_000 });
        await expect(health).toHaveAttribute('data-passes', '0', { timeout: 30_000 });
        await expect(health).toHaveAttribute('data-merged', '4');
        await expect(page.locator('#fr-kink-train td[data-trusted="part"]')).toHaveCount(0);
        // A fitted preset resets the switch (presets are fit with §19–§20 off).
        await page.locator('#fr-preset').selectOption('gannon-2024');
        await expect(health).toHaveAttribute('data-physics', 'fitted', { timeout: 30_000 });
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('merging: merged ropes press together and their interface reconnects (spec §19.3)', async ({ page }) => {
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await page.locator('#fr-preset').selectOption('merge-pair');
        const health = page.locator('#fr-train-health');
        const recon = page.locator('#fr-recon');
        await expect(health).toHaveAttribute('data-flown', '2', { timeout: 30_000 });
        // As fitted nothing merges and the interface panel says how to see one.
        await expect(recon).toHaveAttribute('data-pair', '');
        // Pile-ups alone: merged, but the pair overlaps at L1 and is summed —
        // the negative control for the contact squeeze.
        await page.locator('#fr-train-pileup').click();
        await expect(health).toHaveAttribute('data-merged', '1', { timeout: 30_000 });
        const overlapSum = +(await health.getAttribute('data-overlap'));
        expect(overlapSum).toBeGreaterThan(0.3);
        // Merging: pressed until they touch (no L1 overlap), the interface reconnects.
        await page.locator('#fr-train-recon').click();
        await expect(health).toHaveAttribute('data-physics', 'recon', { timeout: 30_000 });
        await expect(health).toHaveAttribute('data-overlap', '0.000', { timeout: 30_000 });
        await expect(recon).toHaveAttribute('data-pair', '1-0');
        await expect(health.locator('li[data-kind="reconnect"]')).toContainText(/meet at 17\d° and the interface reconnects/);
        const at05 = (await health.getAttribute('data-reconnected')).split(',').map(Number)[0];
        // The merged body stretches by default, so it is pressed less and
        // reconnects less than the co-moving law (measured 18 % vs 47 %).
        expect(at05).toBeGreaterThan(0.1);
        // A faster rate takes more; M = 0 presses without reconnecting.
        await page.locator('#fr-recon-rate').selectOption('0.1');
        await expect.poll(async () => +(await health.getAttribute('data-reconnected')).split(',')[0], { timeout: 30_000 }).toBeGreaterThan(at05);
        await page.locator('#fr-recon-rate').selectOption('0');
        await expect.poll(async () => +(await health.getAttribute('data-reconnected')).split(',')[0], { timeout: 30_000 }).toBe(0);
        await expect(health).toHaveAttribute('data-overlap', '0.000');
        // The merged body stretches as one by default (members keep d/D);
        // switched off, the members co-move — the old law.
        const lam = +(await health.getAttribute('data-stretch'));
        expect(lam).toBeGreaterThan(0.5);
        expect(lam).toBeLessThan(1);
        await expect(health.locator('li[data-kind="reconnect"]')).toContainText(/expands as a whole/);
        await page.locator('#fr-recon-rate').selectOption('0.05');
        await expect.poll(async () => +(await health.getAttribute('data-reconnected')).split(',')[0], { timeout: 30_000 }).toBeCloseTo(at05, 4);
        await page.locator('#fr-recon-stretch').uncheck();
        await expect(health).toHaveAttribute('data-stretch', '', { timeout: 30_000 });
        // Co-moving members are pressed harder and so reconnect MORE.
        expect(+(await health.getAttribute('data-reconnected')).split(',')[0]).toBeGreaterThan(2 * at05);
        await expect(health.locator('li[data-kind="reconnect"]')).not.toContainText(/expands as a whole/);
        // §19.3.2 the reconnected flux is kept as a shared envelope (on by
        // default): the cut draws the sleeve from the kernel's own field and
        // the list says so; unticked (the control) the sleeve is gone.
        await expect.poll(async () => +((await recon.getAttribute('data-envelope')) || 0), { timeout: 30_000 }).toBeGreaterThan(0);
        await expect(health.locator('li[data-kind="envelope"]').first()).toContainText(/shared envelope/);
        // The 3-D view draws the same sleeve (view.js envSdf, held to the
        // kernel point by point in tests/flux-rope-train-health.mjs §9):
        // violet pixels on the stage, gone with the envelope off.
        await page.evaluate(() => { const b = document.getElementById('fr-play'); if (b.textContent.includes('❚')) b.click();
            const tm = document.getElementById('fr-time'); tm.value = 40; tm.dispatchEvent(new Event('input')); });
        await page.locator('#fr-gl').scrollIntoViewIfNeeded();
        const shot = async () => { await page.waitForTimeout(1500); return (await page.locator('#fr-gl').screenshot()).toString('base64'); };
        // Pixels where frame A is more violet than frame B (bluer, not less red).
        const violetGain = (a, b) => page.evaluate(async ([a64, b64]) => {
            const px = async (b64) => {
                const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
                const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
                const g = c.getContext('2d'); g.drawImage(img, 0, 0);
                return g.getImageData(0, 0, c.width, c.height).data;
            };
            const [A, B] = [await px(a64), await px(b64)];
            let n = 0;
            for (let i = 0; i < A.length; i += 4) if (A[i + 2] - B[i + 2] > 20 && A[i] - B[i] > -5) n++;
            return n;
        }, [a, b]);
        const on = await shot();
        await page.locator('#fr-recon-envelope').uncheck();
        await expect(recon).toHaveAttribute('data-envelope', '', { timeout: 30_000 });
        const off = await shot(), off2 = await shot();
        const gain = await violetGain(on, off), noise = await violetGain(off2, off);
        expect(gain, `violet gain envelope on vs off ${gain}, off vs off ${noise}`).toBeGreaterThan(Math.max(1500, 20 * noise));
        await expect(health.locator('li[data-kind="envelope"]').first()).toContainText(/leaves the model/);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('one structure + the modes in detail (spec §19.3.3, §22)', async ({ page }) => {
        // Five ropes + a worker solving three dispersion curves: ~90 s on a
        // software rasteriser (the 60 s default ran out after every assertion).
        test.setTimeout(180_000);
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        // The modes in detail: every mode's dispersion solved (in a worker)
        // for the rope's twist now; the fastest wave that fits, ordered m.
        const detail = page.locator('#fr-kink-detail');
        await page.locator('#fr-play').click();
        await page.locator('#fr-time').fill('30');
        await expect(detail).toHaveAttribute('data-curves', '3', { timeout: 60_000 });
        await expect(detail).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
        const g = (await detail.getAttribute('data-best')).split(',').map(Number);
        expect(g[0]).toBeGreaterThan(g[1]); expect(g[1]).toBeGreaterThan(g[2]); expect(g[2]).toBeGreaterThan(0);
        await expect(page.locator('#fr-kink-disp-cap')).toHaveText(/do not fit and never grow/);
        await expect(page.locator('#fr-kink-prof-cap')).toHaveText(/None reaches the boundary/);
        // A five-rope pile-up with merging on: ONE structure, one sleeve.
        await page.locator('#fr-preset').selectOption('cascade-5');
        const health = page.locator('#fr-train-health');
        await expect(health).toHaveAttribute('data-flown', '5', { timeout: 30_000 });
        await page.locator('#fr-train-recon').click();
        await expect(health).toHaveAttribute('data-physics', 'recon', { timeout: 30_000 });
        await expect(health).toHaveAttribute('data-body', '12345', { timeout: 30_000 });
        // Alternating chirality: the pair sleeves cancel, the body keeps a fraction.
        const share = +(await health.getAttribute('data-body-share'));
        expect(share).toBeGreaterThan(0); expect(share).toBeLessThan(0.25);
        await expect(health.locator('li[data-kind="body"]')).toContainText(/ONE structure/);
        await expect(health.locator('li[data-kind="envelope"]')).toHaveCount(0);
        // The cut shows the whole body.
        await page.evaluate(() => { const b = document.getElementById('fr-play'); if (b.textContent.includes('❚')) b.click();
            const tm = document.getElementById('fr-time'); tm.value = 60; tm.dispatchEvent(new Event('input')); });
        await expect(page.locator('#fr-recon')).toHaveAttribute('data-body', '12345', { timeout: 30_000 });
        // Control: one structure off — a sleeve per pair, no body.
        await page.locator('#fr-recon-body').uncheck();
        await expect(health).toHaveAttribute('data-body', '', { timeout: 30_000 });
        await expect(page.locator('#fr-recon')).toHaveAttribute('data-body', '', { timeout: 30_000 });
        expect(await health.locator('li[data-kind="envelope"]').count()).toBeGreaterThanOrEqual(3);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('the ropes in 3-D: shells at the kernel boundary, wound field lines, the envelope as closed rings', async ({ page }) => {
        test.setTimeout(180_000);
        await expect(page.locator('#fr-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await page.locator('#fr-preset').selectOption('merge-pair');
        const health = page.locator('#fr-train-health');
        await expect(health).toHaveAttribute('data-flown', '2', { timeout: 30_000 });
        await page.locator('#fr-train-recon').click();
        await expect(health).toHaveAttribute('data-physics', 'recon', { timeout: 30_000 });
        await page.evaluate(() => {
            const play = document.getElementById('fr-play'); if (play.textContent.includes('❚')) play.click();
            const t = document.getElementById('fr-time'); t.value = 60; t.dispatchEvent(new Event('input'));
        });
        const p3 = page.locator('#fr-t3d');
        await p3.scrollIntoViewIfNeeded();
        await expect(p3).toHaveAttribute('data-hours', '60.0', { timeout: 90_000 });
        await expect(p3).toHaveAttribute('data-state', 'ready');
        await expect(p3).toHaveAttribute('data-ropes', '2');
        // The squeezed rope's shell is drawn where the kernel pressed it in.
        const minR = (await p3.getAttribute('data-shell-min')).split(',').map(Number);
        expect(Math.min(...minR)).toBeLessThan(0.9);
        // Lines wind with each rope's handedness (merge-pair: rope 2 turned over, chirality flipped).
        const w = (await p3.getAttribute('data-winding')).split(',').map(Number);
        expect(Math.sign(w[0])).toBe(-Math.sign(w[1]));
        // Every traced envelope line closes.
        const nS = +(await p3.getAttribute('data-sleeve-lines'));
        expect(nS).toBeGreaterThan(5);
        await expect(p3).toHaveAttribute('data-sleeve-closed', String(nS));
        // Pixels: the violet envelope is on the canvas, and goes with its switch.
        const violet = () => page.evaluate(() => {
            const V = window.__frTrain3d; V.render();
            const c = document.getElementById('fr-t3d-cv'), o = document.createElement('canvas');
            o.width = c.width; o.height = c.height;
            const g = o.getContext('2d'); g.drawImage(c, 0, 0);
            const d = g.getImageData(0, 0, o.width, o.height).data;
            let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 150 && d[i] > 110 && d[i + 1] < 0.85 * d[i + 2] && d[i + 1] < d[i]) n++;
            return n;
        });
        const on = await violet();
        await page.locator('#fr-t3d-sleeve').uncheck();
        const off = await violet();
        expect(on, `violet px on ${on} off ${off}`).toBeGreaterThan(Math.max(400, 5 * off));
        // Envelope switched off in the physics: nothing to trace.
        await page.locator('#fr-t3d-sleeve').check();
        await page.locator('#fr-recon-envelope').uncheck();
        // The view builds only while on screen; the checkbox scrolled it away.
        await p3.scrollIntoViewIfNeeded();
        await expect(p3).toHaveAttribute('data-sleeve-lines', '0', { timeout: 90_000 });
        expect(errors, errors.join('\n')).toHaveLength(0);
    });
});
