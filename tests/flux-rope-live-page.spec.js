// flux-rope-live-page.spec.js — browser boot gate for the real-time
// Solar Flux Rope Simulator (flux-rope-live.html; until 2026-12-24 the
// Compounding Watch). Complements the
// node gates (flux-rope-live.mjs seeds the trains, flux-rope-noise.mjs the
// background measurement, flux-rope-kernel-smoke.mjs the physics): THIS
// pins that the page boots in BOTH postures —
//   · offline / blocked feeds → the clearly-badged Gannon DEMO train with
//     the compounding analyzer populated from the validated hindcast, and
//   · a mocked live catalog + L1 feed → the LIVE compounding train with
//     measured background noise on display.
// All network is mocked/blocked; runs are deterministic.

import { test, expect } from '@playwright/test';

const ENV_NOISE = /Failed to load resource|ERR_TUNNEL|ERR_FAILED|ERR_NAME|Supabase|dynamically imported module|501/;

test.describe('solar flux rope simulator (flux-rope-live.html)', () => {
    // The page runs THREE 500-member ensembles per recompute (on/off/final
    // for the analyzer attribution) plus a software-GL raymarch — under
    // parallel-suite CPU contention the demo scenario can brush the global
    // 60 s ceiling, so this spec gets double headroom.
    test.setTimeout(120_000);
    let errors;

    test.beforeEach(async ({ page }) => {
        errors = [];
        page.on('console', (m) => {
            if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text());
        });
        page.on('pageerror', (e) => errors.push(String(e)));
        // Pre-seed cookie consent so the fixed-bottom banner never mounts —
        // the scrub bar sits within a few px of its top edge, and the click
        // hit-test flakes between the banner and the sticky nav without this
        // (the sun-smoke / space-weather-compose idiom).
        await page.addInitScript(() => {
            try {
                localStorage.setItem('pp_consent_v1', JSON.stringify(
                    { strict: true, functional: true, analytics: false, ts: Date.now(), version: 1 }));
            } catch (e) { /* ignore */ }
        });
    });

    test('offline boot: DEMO Gannon train, analyzer + roles + filter', async ({ page }) => {
        await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
        await page.route('**/api/donki/**', (r) => r.abort());
        await page.route('**/api/noaa/**', (r) => r.abort());
        await page.route('**/api/cme/**', (r) => r.abort());
        await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });

        await expect(page.locator('nav a').first()).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('#frl-mode')).toHaveText(/DEMO · GANNON/, { timeout: 20_000 });
        await expect(page.locator('#frl-mode-note')).toHaveText(/validated Gannon\s+2-rope compounding hindcast/);
        await expect(page.locator('#frl-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await expect(page.locator('#frl-ens-ms')).toHaveText(/members ×3 .* in \d+ ms/);

        // The train panel carries both ropes with §16 roles resolved.
        await expect(page.locator('#frl-train .frl-cme')).toHaveCount(2);
        await expect(page.locator('#frl-train .frl-role.leader')).toHaveCount(1);
        await expect(page.locator('#frl-train .frl-role.follower')).toHaveCount(1);

        // Analyzer: ON-vs-OFF attribution + the wake pair narrative.
        await expect(page.locator('#frl-analyzer')).toHaveText(/Interaction ON vs OFF/);
        await expect(page.locator('#frl-attr')).toHaveText(/min Bz/);
        await expect(page.locator('#frl-analyzer .frl-pair')).toHaveText(/rides Rope 1's wake/);
        await expect(page.locator('#frl-analyzer .frl-pair')).toHaveText(/wake wind \d+ vs ambient \d+ km\/s/);

        // Spec §22 kink layer: one row per rope, a verdict, and on the
        // validated Gannon ropes nowhere near the nonlinear line.
        await expect(page.locator('#frl-kink .frl-cme')).toHaveCount(2);
        await expect(page.locator('#frl-kink')).toHaveText(/e-folds to 1 AU: median \d/);
        await expect(page.locator('#frl-kink-panel')).toHaveAttribute('data-verdict', /^(stable|quiet|growing)$/);
        const kinkPrior = Number(await page.locator('#frl-kink-panel').getAttribute('data-efolds-p95'));
        expect(kinkPrior).toBeGreaterThan(0);
        expect(kinkPrior).toBeLessThan(Math.log(100));
        // The stability map carries every rope; each row names its margin.
        await expect(page.locator('#frl-kink-map')).toHaveAttribute('data-ropes', '2');
        // Every rope's modes, walked along the kernel's own trajectory in the
        // train: the Gannon demo's follower rides the wake and grows less.
        await expect(page.locator('#frl-kink-modes')).toHaveAttribute('data-ropes', '2');
        const dn = (await page.locator('#frl-kink-modes').getAttribute('data-dn')).split(',').map(Number);
        expect(dn[1]).toBeLessThan(-0.03);
        await expect(page.locator('#frl-kink')).toContainText(/median e-folds by mode m = 1 · 2 · 3/);
        await expect(page.locator('#frl-kink')).toContainText(/reaches 1 AU [\d.]+ h sooner/);
        await expect(page.locator('#frl-kink')).toHaveText(/to cross before 1 AU: B₁AU ≈ \d+ nT/);
        // The demo train stays inside the model: no rope passes through another.
        await expect(page.locator('#frl-train-health')).toHaveAttribute('data-passes', '0');
        await expect(page.locator('#frl-train-health li')).not.toHaveCount(0);

        // Background noise measured from the replay archive (storm-robust).
        await expect(page.locator('#frl-noise')).toHaveText(/background σ|unmeasured/);

        // Ledger feed down → visibly broken, never quiet.
        await expect(page.locator('#frl-ledger')).toHaveText(/Scorecard feed unavailable/);

        // Freeze, scrub into the storm: the filter conditions on the
        // archived record left of the now-line and reports ESS.
        await page.locator('#frl-play').click();
        await page.locator('#frl-time').fill('49');
        await expect(page.locator('#frl-assim-status')).toHaveText(/ESS \d+\/\d+/, { timeout: 10_000 });
        // The filter's weights reach the kink layer (re-weighted, not recomputed).
        await expect(page.locator('#frl-kink')).toHaveText(/filter-weighted/);
        await expect(page.locator('#frl-hud-status')).toHaveText(/crossing|overlap|sheath/);

        // WebGL2 heliosphere initialized.
        const glOk = await page.evaluate(() => {
            const c = document.getElementById('frl-gl');
            return !!(c && c.getContext('webgl2'));
        });
        expect(glOk).toBe(true);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('quiet Earth corridor: off-axis CMEs still run LIVE through the kernel', async ({ page }) => {
        // Most days nothing is aimed at Earth. The page used to fall back to
        // the 2024 Gannon replay then; it now propagates every CME in flight
        // (any direction) and lets the ensemble report the miss.
        const now = Date.now();
        const iso = (hAgo) => new Date(now - hAgo * 3600e3).toISOString();
        await page.route('**/api/donki/**', (r) => r.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({ data: { cmes: [
                { time: iso(10), cme_id: 'FLANK-W', most_accurate: true, speed_km_s: 700,
                  latitude_deg: 10, longitude_deg: 85, half_angle_deg: 25,
                  earth_directed: false, note: '' },
                { time: iso(30), cme_id: 'FLANK-E', most_accurate: true, speed_km_s: 500,
                  latitude_deg: -15, longitude_deg: -95, half_angle_deg: 30,
                  earth_directed: false, note: '' },
            ] } }),
        }));
        await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
        await page.route('**/api/noaa/**', (r) => r.abort());
        await page.route('**/api/cme/**', (r) => r.abort());
        await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });

        await expect(page.locator('#frl-mode')).toHaveText(
            /LIVE · EARTH CORRIDOR QUIET · 2 CMEs ELSEWHERE/, { timeout: 20_000 });
        await expect(page.locator('#frl-mode')).toHaveClass(/quiet/);
        await expect(page.locator('#frl-mode-note')).toHaveText(/Earth corridor quiet/);
        await expect(page.locator('#frl-train .frl-cme')).toHaveCount(2);
        await expect(page.locator('#frl-train')).toHaveText(/off the Sun–Earth line/);
        await expect(page.locator('#frl-membership')).toHaveText(/2 in the modeled heliosphere view/);
        // The model, not a replay, answers the hit question — and says miss.
        await expect(page.locator('#frl-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        const pHit = parseFloat(await page.locator('#frl-s-phit').innerText());
        expect(pHit).toBeLessThan(20);
        // Real time: epoch is the older CME, 30 h ago.
        const cursor = parseFloat(await page.locator('#frl-time').inputValue());
        expect(Math.abs(cursor - 30)).toBeLessThan(0.5);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('mocked live feeds: LIVE train, real-time now-line, measured noise', async ({ page }) => {
        const now = Date.now();
        const iso = (hAgo) => new Date(now - hAgo * 3600e3).toISOString();
        // DONKI proxy payload shape (api/donki/cme.js → parseDonkiCmes).
        await page.route('**/api/donki/**', (r) => r.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                data: {
                    cmes: [
                        { time: iso(6), cme_id: 'LIVE-B', most_accurate: true, speed_km_s: 1500,
                          latitude_deg: -2, longitude_deg: 5, half_angle_deg: 44,
                          earth_directed: true, note: '' },
                        { time: iso(20), cme_id: 'LIVE-A', most_accurate: true, speed_km_s: 800,
                          latitude_deg: 1, longitude_deg: -4, half_angle_deg: 36,
                          earth_directed: true, note: '' },
                    ],
                },
            }),
        }));
        // Quiet L1 record: 24 h at 5-min cadence, deterministic ±2 nT noise.
        const rows = (field) => {
            const out = [];
            let s = 12345;
            const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5);
            for (let i = 24 * 12; i > 0; i--) {
                const tag = new Date(now - i * 300e3).toISOString().slice(0, 19);
                out.push(field === 'mag'
                    ? { time_tag: tag, bx_gsm: rnd(), by_gsm: 3 * rnd(), bz_gsm: 4 * rnd() }
                    : { time_tag: tag, proton_speed: 430 + 20 * rnd(), proton_density: 5 + rnd() });
            }
            return out;
        };
        // Catch-all abort FIRST — Playwright matches routes newest-first, so
        // the specific RTSW fulfills below must be registered after it.
        await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
        await page.route('**/services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json', (r) =>
            r.fulfill({ contentType: 'application/json', body: JSON.stringify(rows('mag')) }));
        await page.route('**/services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json', (r) =>
            r.fulfill({ contentType: 'application/json', body: JSON.stringify(rows('wind')) }));
        // Per-flare validation ledger: one resolved flare-tagged event with
        // the flux-rope-v1 locked row + truth, plus the model skill table.
        await page.route('**/api/cme/skill**', (r) => r.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({ data: {
                models: [
                    { model_id: 'flux-rope-v1', is_hindcast: false, n_scored: 3, mae_hours: 8.2 },
                    { model_id: 'dbm-v1', is_hindcast: false, n_scored: 9, mae_hours: 10.4 },
                ],
                events: [{
                    event_id: 'PP-RT-LEDGER-1',
                    launch: iso(96),
                    forecasts: { 'flux-rope-v1': {
                        predicted: iso(96 - 47), early: iso(96 - 51), late: iso(96 - 41),
                        p_hit: 0.78, p10: 0.55, p20: 0.3, min_bz_p50: -16, min_bz_p5: -31,
                        n_train: 2,
                        flare: { id: 'FLR-1', class: 'X1.2', region: 13999, dt_h: 0.7 },
                    } },
                    truth: { arrived: true, shock: iso(96 - 49), min_bz_nt: -19 },
                }],
            } }),
        }));
        // No active-region feed here: this test is the catalogued train alone.
        await page.route('**/api/noaa/regions**', (r) => r.abort());
        await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });

        await expect(page.locator('#frl-mode')).toHaveText(/LIVE · 2 CMEs IN FLIGHT/, { timeout: 20_000 });
        // Feed down must look down: no predicted rope, and the panel says why.
        await expect(page.locator('#frl-outlook-panel')).toHaveAttribute('data-state', 'feed-down');
        await expect(page.locator('#frl-outlook')).toHaveText(/Active-region feed unavailable/);
        await expect(page.locator('#frl-train .frl-role.predicted')).toHaveCount(0);
        await expect(page.locator('#frl-blend')).toHaveText('');
        await expect(page.locator('#frl-mode-note')).toHaveText(/Live train/);
        await expect(page.locator('#frl-mode-note')).toHaveText(/last 24 h/);
        await expect(page.locator('#frl-s-phit')).not.toHaveText('—', { timeout: 20_000 });
        await expect(page.locator('#frl-train .frl-cme')).toHaveCount(2);
        await expect(page.locator('#frl-membership')).toHaveText(/2 in the modeled train/);

        // Real-time discipline: the now-line runs at ×1 near wall-clock now
        // (epoch was 20 h ago → cursor ≈ +20 h).
        await expect(page.locator('#frl-t-label')).toHaveText(/×1$/);
        const cursor = parseFloat(await page.locator('#frl-time').inputValue());
        expect(Math.abs(cursor - 20)).toBeLessThan(0.5);

        // Analyzer: the fast follower rides the slow leader's wake.
        await expect(page.locator('#frl-analyzer .frl-pair')).toHaveText(/Rope 2 ← rides Rope 1's wake/);

        // Measured background: the injected record is ~±2 nT quiet noise —
        // the panel and the filter must both cite a measured σ.
        await expect(page.locator('#frl-noise')).toHaveText(/background σ \(Bz\)/);
        await expect(page.locator('#frl-noise')).toHaveText(/trailing 24 h of live L1/);
        await expect(page.locator('#frl-assim-status')).toHaveText(/measured|armed|prior/, { timeout: 10_000 });

        // The per-flare ledger: flare tag, locked-vs-truth error chip, skill.
        await expect(page.locator('#frl-skill-chip')).toHaveText(/MAE 8\.2 h · n 3/);
        await expect(page.locator('#frl-ledger')).toHaveText(/☀ X1\.2 · AR13999/);
        await expect(page.locator('#frl-ledger')).toHaveText(/-2\.0 h/);
        await expect(page.locator('#frl-ledger')).toHaveText(/min Bz p50 -16 nT/);
        await expect(page.locator('#frl-ledger')).toHaveText(/truth: shock .* min Bz -19 nT \(Δ 3\)/);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('the ropes in 3-D: the same panel as the sandbox, on the live train', async ({ page }) => {
        test.setTimeout(180_000);
        await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
        await page.route('**/api/donki/**', (r) => r.abort());
        await page.route('**/api/noaa/**', (r) => r.abort());
        await page.route('**/api/cme/**', (r) => r.abort());
        await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('#frl-mode')).toHaveText(/DEMO · GANNON/, { timeout: 30_000 });
        await expect(page.locator('#frl-s-phit')).not.toHaveText('—', { timeout: 30_000 });
        await page.evaluate(() => {
            const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click();
            const t = document.getElementById('frl-time'); t.value = 40; t.dispatchEvent(new Event('input'));
        });
        const p3 = page.locator('#frl-t3d');
        await p3.scrollIntoViewIfNeeded();
        await expect(p3).toHaveAttribute('data-hours', '40.0', { timeout: 90_000 });
        await expect(p3).toHaveAttribute('data-state', 'ready');
        // Both Gannon ropes are in flight at +40 h, each with its own lines.
        await expect(p3).toHaveAttribute('data-ropes', '2');
        expect(+(await p3.getAttribute('data-lines'))).toBeGreaterThan(8);
        // The live train flies §16 without merging: no envelope, and the
        // caption says why rather than inviting a switch this page lacks.
        await expect(p3).toHaveAttribute('data-sleeve-lines', '0');
        await expect(page.locator('#frl-t3d-cap')).toContainText('no merging or reconnection');
        // The kink overlay and the envelope switch are the sandbox's; not offered here.
        await expect(page.locator('#frl-t3d-kink')).toBeHidden();
        await expect(page.locator('#frl-t3d-sleeve')).toBeHidden();
        // Every winding is finite and non-zero (the lines are the kernel's field).
        const w = (await p3.getAttribute('data-winding')).split(',').map(Number);
        expect(w.length).toBe(2);
        for (const x of w) expect(Math.abs(x)).toBeGreaterThan(0.5);
        // Pixels: the rope colours are on the canvas, and go with the shells + lines.
        const ropePx = () => page.evaluate(() => {
            const V = window.__frlTrain3d; V.render();
            const c = document.getElementById('frl-t3d-cv'), o = document.createElement('canvas');
            o.width = c.width; o.height = c.height;
            const g = o.getContext('2d'); g.drawImage(c, 0, 0);
            const d = g.getImageData(0, 0, o.width, o.height).data;
            let n = 0;
            for (let i = 0; i < d.length; i += 4) {
                const r = d[i], gg = d[i + 1], b = d[i + 2];
                if ((r > 90 && r > 1.5 * b && gg < r) || (gg > 70 && gg > 1.3 * r && b > 0.5 * gg)) n++;
            }
            return n;
        });
        const on = await ropePx();
        await page.locator('#frl-t3d-shell').uncheck();
        await page.locator('#frl-t3d-lines').uncheck();
        const off = await ropePx();
        expect(on, `rope px on ${on} off ${off}`).toBeGreaterThan(Math.max(400, 5 * off));
        // Geometry is cached: a colour switch re-tessellates nothing, and a new
        // build frees the old (the cache holds exactly what is drawn).
        await page.locator('#frl-t3d-shell').check();
        await page.locator('#frl-t3d-lines').check();
        await page.locator('#frl-t3d [data-colour="bz"]').click();
        const st = await page.evaluate(() => window.__frlTrain3d.stats);
        expect(st.tessellated, JSON.stringify(st)).toBe(0);
        expect(st.tier).toBe('software');   // SwiftShader in CI
        const nLines = +(await p3.getAttribute('data-lines'));
        expect(st.tubes).toBe(nLines);
        await page.evaluate(() => { const t = document.getElementById('frl-time'); t.value = 60; t.dispatchEvent(new Event('input')); });
        await p3.scrollIntoViewIfNeeded();
        await expect(p3).toHaveAttribute('data-hours', '60.0', { timeout: 90_000 });
        const st2 = await page.evaluate(() => window.__frlTrain3d.stats);
        expect(st2.tubes, JSON.stringify(st2)).toBe(+(await p3.getAttribute('data-lines')));
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('the ropes in 3-D: the GPU tier draws the same lines finer', async ({ page }) => {
        test.setTimeout(180_000);
        await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
        await page.route('**/api/donki/**', (r) => r.abort());
        await page.route('**/api/noaa/**', (r) => r.abort());
        await page.route('**/api/cme/**', (r) => r.abort());
        const tris = async (tier) => {
            await page.goto(`/flux-rope-live.html?t3dtier=${tier}`, { waitUntil: 'domcontentloaded' });
            await expect(page.locator('#frl-s-phit')).not.toHaveText('—', { timeout: 30_000 });
            await page.evaluate(() => {
                const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click();
                const t = document.getElementById('frl-time'); t.value = 40; t.dispatchEvent(new Event('input'));
            });
            const p3 = page.locator('#frl-t3d');
            await p3.scrollIntoViewIfNeeded();
            await expect(p3).toHaveAttribute('data-hours', '40.0', { timeout: 90_000 });
            await expect(p3).toHaveAttribute('data-tier', tier);
            return page.evaluate(() => { const V = window.__frlTrain3d; V.render(); return { tris: V.renderer.info.render.triangles, lines: document.getElementById('frl-t3d').dataset.lines, winding: document.getElementById('frl-t3d').dataset.winding }; });
        };
        const sw = await tris('software'), gpu = await tris('gpu');
        // Same physics, finer drawing: identical lines and windings, more triangles.
        expect(gpu.lines).toBe(sw.lines);
        expect(gpu.winding).toBe(sw.winding);
        expect(gpu.tris, `${sw.tris} → ${gpu.tris}`).toBeGreaterThan(2 * sw.tris);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });
});
