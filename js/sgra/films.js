/**
 * films.js — the camera moves of the three films (PURE except drawFrame)
 * ════════════════════════════════════════════════════════════════════════
 * scene(k) says where the camera is, how far in and what time it is on frame k;
 * the page draws it like any other view. Filmed by
 * scripts/capture-sgra-videos.mjs. Nothing here is physics: the gas, the stars
 * and the light are the page's own.
 */
import { HOME, slerp, lookFrom, about, mul, unit } from './camera.js';
import { INC, SPIN_PA } from './model.js';
import { msOfYear, yearOfMs } from './orbits.js';

const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * x * (x * (6 * x - 15) + 10); }, T0 = Date.UTC(2026, 11, 29, 12);
const GAS = { orbits: false, guides: false, grid: false, sky: true, tel: false, freq: 'mm', wind: true, shells: true, lens: false };
const FAR = unit(mul(about([1, 0, 0], 0.55), about([0, 1, 0], -0.95))), lerp = (a, b, x) => a + (b - a) * x;
export const FILMS = Object.freeze({
    /** One scene from the giant stars, through the small ones, to the ring: 190,000 times closer without a cut. */
    together: {
        seconds: 30, fps: 30, poster: 100, crf: 23, title: 'All of it together', head: 'Sagittarius A*: stars, winds and hole, simulated', show: { ...GAS, orbits: true },
        scene(k) {
            const s = k / 30, z1 = ease((s - 5) / 6.5), z2 = ease((s - 15) / 10), span = Math.exp(lerp(lerp(Math.log(2.5e7 - 2e6 * ease(s / 7)), Math.log(1.45e6 - 3.5e5 * ease((s - 10) / 6)), z1), Math.log(128), z2)), y = 2026.99 + 10 * ease((s - 5) / 12);
            return { q: slerp(FAR, lookFrom(112, -25, INC, SPIN_PA), ease(s / 27)), span, ms: msOfYear(y) + Math.max(0, s - 18) * 300e3, orbitsW: z1 * (1 - ease((s - 17) / 3)), line: s < 6 ? 'About 30 giant stars blow off gas, and their winds collide' : s < 15.6 ? `Some of it falls among the small stars circling the hole. About a year each second: ${Math.floor(y)}` : s < 22.3 ? 'Down toward the hole. The gas gets hotter all the way' : 'What gets there glows in a ring round the black hole. 5 minutes each second' };
        },
    },
    /** Out from Earth's view, once round, across the plane of the disc and back, and home. */
    around: {
        seconds: 18, fps: 30, poster: 132, title: 'Round the black hole', head: 'Sagittarius A*, simulated', show: GAS,
        scene(k) {
            const s = k / 30, out = ease((s - 1) / 3.4) * (1 - ease((s - 14.2) / 3)), go = ease((s - 1.2) / 15.4), tilt = 114 - 64 * Math.sin(Math.PI * go) ** 2, grid = 0.95 * ease((s - 7.6) / 1.2) * (1 - ease((s - 11.6) / 1.2));
            return { q: slerp(HOME, lookFrom(tilt, -360 * go, INC, SPIN_PA), out), span: 138 - 26 * out, ms: T0 + s * 300e3, grid, line: s > 3.4 && s < 7.8 ? 'The gas on the left is coming toward you, so it looks brighter' : grid > 0.3 ? 'Blue: the flat plane of the disc, as bent light shows it' : '5 minutes of real time each second' };
        },
    },
    /** Earth's own view of the gas going round, then blurred to what telescopes can see. */
    earth: {
        seconds: 16, fps: 30, poster: 150, title: 'As seen from Earth', head: 'Sagittarius A*, simulated', show: GAS,
        scene(k) { const s = k / 30, soft = ease((s - 9.5) / 2); return { q: HOME, span: 112, ms: T0 + s * 600e3, soft, line: soft < 0.5 ? 'As seen from Earth. 10 minutes of real time each second' : 'The same gas, as sharp as the Event Horizon Telescope can see' }; },
    },
    /** The tracked stars on their orbits while the camera goes once round. */
    stars: {
        seconds: 20, fps: 30, poster: 132, crf: 26, title: 'The stars round it, in 3D', head: 'The stars round Sagittarius A*, in simulated gas', show: { ...GAS, orbits: true },
        scene(k) { const s = k / 30, go = ease(s / 19.5), y = 1995 + s * 3; return { q: unit(mul(about([1, 0, 0], 0.38 * Math.sin(Math.PI * go)), about([0, 1, 0], 2 * Math.PI * go))), span: 1.15e6 - 3e5 * Math.sin(Math.PI * go) ** 2, ms: msOfYear(y), line: `Measured orbits, 3 years each second. The gas is drawn as X-rays: ${Math.floor(yearOfMs(msOfYear(y)) + 1e-6)}` }; },
    },
});

/** Draws frame k of a film with the page's hooks g into the canvas `out`. */
export function drawFrame(g, name, k, out, layers) {
    const film = FILMS[name], f = film.scene(k), cx = out.getContext('2d'), { width: W, height: H } = out, u = H / 1080; Object.assign(g.S, film.show, { q: f.q, span: f.span, grid: f.grid || false, orbitsW: f.orbitsW ?? 1, sigma: 0.55, sel: 'S2' });
    const paint = (tel, al) => { g.S.tel = tel; g.view(f.ms); cx.globalAlpha = al; for (const c of layers) cx.drawImage(c, 0, 0, W, H); cx.globalAlpha = 1; };
    cx.fillStyle = '#05060c'; cx.fillRect(0, 0, W, H); if (!(f.soft >= 1)) paint(false, 1); if (f.soft > 0) paint(true, f.soft);
    cx.textBaseline = 'alphabetic'; cx.shadowColor = 'rgba(0,0,0,.9)'; cx.shadowBlur = 8 * u;
    cx.fillStyle = '#fff'; cx.font = `600 ${34 * u}px "Segoe UI", system-ui, sans-serif`; cx.fillText(film.head, 44 * u, 68 * u);
    cx.fillStyle = '#cfd6ea'; cx.font = `400 ${24 * u}px "Segoe UI", system-ui, sans-serif`; cx.fillText(f.line, 44 * u, 104 * u);
    cx.fillStyle = 'rgba(207,214,234,.75)'; cx.font = `400 ${20 * u}px "Segoe UI", system-ui, sans-serif`; cx.textAlign = 'center'; cx.fillText('parkersphysics.com', W / 2, H - 30 * u); cx.textAlign = 'left'; cx.shadowBlur = 0;
}
