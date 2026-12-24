/**
 * sky-view.js — the panorama from the ground. A RENDERER: every colour,
 * angle and brightness it draws comes from js/exoplanet/sky.js (the node gate
 * reads this file for physics and finds none). What is its own, and disclosed
 * on the page: the projection (azimuth across, altitude up, both linear — an
 * unrolled cylinder), the exposure rule, the star's glow, the haze on distant
 * relief and the ground's plain fill.
 */
import * as K from './sky.js';

const COLS = 56, ROWS = 32;
const COMPASS = [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']];
const FLOOR = 0.16;          // how far below the horizon the frame may reach, as a share of its height
const wrap180 = d => ((d + 540) % 360) - 180;

export function mountSkyView(canvas) {
    const ctx = canvas.getContext('2d');
    const small = document.createElement('canvas'); small.width = COLS; small.height = ROWS;
    const sctx = small.getContext('2d'), img = sctx.createImageData(COLS, ROWS);
    let last = null;

    /** The frame: degrees shown across and up, and where the bottom edge sits. */
    function frame(m) {
        const w = canvas.width, h = canvas.height, across = m.fovDeg, up = across * h / w;
        const lo = Math.max(-up * FLOOR, Math.min(90 - up, m.look.altDeg - up / 2));
        return { w, h, across, up, lo, x: az => (wrap180(az - m.look.azDeg) / across + 0.5) * w, y: alt => h - (alt - lo) / up * h, pxPerDeg: w / across };
    }

    function draw(m) {
        last = m;
        const dpr = Math.min(window.devicePixelRatio || 1, 2), cw = Math.max(200, Math.round(canvas.clientWidth * dpr)), ch = Math.max(120, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
        const f = frame(m), st = m.st, lit = !st.night;

        // the sky: the kernel's radiance on a coarse grid, then smoothed up
        const lum = [], xyz = [];
        let sum = 0, cnt = 0;
        for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
            const alt = f.lo + (1 - (j + 0.5) / ROWS) * f.up, az = m.look.azDeg + ((i + 0.5) / COLS - 0.5) * f.across;
            const c = lit ? K.skyRadiance(st, Math.min(alt, 180 - alt), az - m.star.azDeg) : [0, 0, 0];
            xyz.push(c); lum.push(c[1]);
            if (alt > 0) { sum += c[1]; cnt++; }
        }
        const groundLin = lit ? K.groundRadiance(st, m.ground.albedo) : [0, 0, 0];
        const groundLum = 0.2126 * groundLin[0] + 0.7152 * groundLin[1] + 0.0722 * groundLin[2];
        const skyMean = cnt ? sum / cnt : 0, ref = K.earthReference();
        const scene = Math.max(skyMean, groundLum * 1.6);
        // 'earth': the setting that would expose this same view correctly under Earth's overhead Sun
        const exposure = m.exposure === 'earth' && st.groundLux > 0 ? K.exposureFor(scene * ref.groundLux / st.groundLux) : K.exposureFor(scene);
        for (let k = 0; k < xyz.length; k++) { const c = K.displayRgb(xyz[k], exposure); img.data[4 * k] = c[0]; img.data[4 * k + 1] = c[1]; img.data[4 * k + 2] = c[2]; img.data[4 * k + 3] = 255; }
        sctx.putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, f.w, f.h);
        ctx.drawImage(small, 0, 0, f.w, f.h);

        // the star's path through the day (not on a locked planet)
        if (m.path) {
            ctx.save(); ctx.setLineDash([2 * dpr, 5 * dpr]); ctx.lineWidth = dpr; ctx.strokeStyle = 'rgba(255,255,255,.55)';
            ctx.beginPath(); let px = null;
            for (const p of m.path) {
                const x = f.x(p.azDeg), y = f.y(p.altDeg);
                if (px == null || Math.abs(x - px) > f.w / 2) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                px = x;
            }
            ctx.stroke(); ctx.restore();
        }

        // the star: its disc at true angular size, with a glow (display)
        const sx = f.x(m.star.azDeg), sy = f.y(m.star.altDeg);
        const trueR = m.star.diamDeg / 2 * f.pxPerDeg, r = Math.max(trueR, 1.4 * dpr);
        let starShown = false;
        if (lit && st.beamKept > 0.002) {
            const col = K.displayRgb(st.directXyz, K.exposureFor(st.directXyz[1] * 0.35));
            const a = Math.min(1, st.beamKept * 3 + 0.25), R = r * 5 + 22 * dpr;
            const g = ctx.createRadialGradient(sx, sy, r * 0.6, sx, sy, R);
            g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${0.55 * a})`); g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, R, 0, 6.2832); ctx.fill();
            const hot = K.mixRgb(col, [255, 255, 255], 0.55);
            ctx.fillStyle = `rgb(${hot[0]},${hot[1]},${hot[2]})`; ctx.beginPath(); ctx.arc(sx, sy, r, 0, 6.2832); ctx.fill();
            starShown = sx > -r && sx < f.w + r && sy > -r && sy < f.h + r;
        }

        // the ground: the terrain's horizon from the kernel, filled with the lit surface colour
        const gcol = K.displayLinear(groundLin, exposure);
        const hazeTo = lit ? K.displayRgb(K.skyRadiance(st, 1, 90), exposure) : [0, 0, 0];
        const far = K.mixRgb(gcol, hazeTo, 0.45);
        const dipY = f.y(m.horizon.dipDeg);
        const line = () => { for (let x = 0; x <= f.w; x += 3 * dpr) ctx.lineTo(x, f.y(K.horizonAt(m.horizon, m.look.azDeg + (x / f.w - 0.5) * f.across))); };
        ctx.fillStyle = `rgb(${far[0]},${far[1]},${far[2]})`;
        ctx.beginPath(); ctx.moveTo(0, f.h); line(); ctx.lineTo(f.w, f.h); ctx.closePath(); ctx.fill();
        const grad = ctx.createLinearGradient(0, dipY, 0, f.h), near = K.mixRgb(gcol, [0, 0, 0], 0.22);
        grad.addColorStop(0, `rgb(${K.mixRgb(gcol, hazeTo, 0.18).join(',')})`); grad.addColorStop(1, `rgb(${near.join(',')})`);
        ctx.fillStyle = grad; ctx.fillRect(0, dipY, f.w, f.h - dipY);

        // compass along the bottom
        ctx.font = `${11 * dpr}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        for (const [az, name] of COMPASS) {
            const x = f.x(az); if (x < 12 || x > f.w - 12) continue;
            ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillText(name, x + dpr, f.h - 4 * dpr + dpr);
            ctx.fillStyle = name.length === 1 ? '#fff' : 'rgba(255,255,255,.7)'; ctx.fillText(name, x, f.h - 4 * dpr);
        }
        return {
            exposure, skyMeanNit: skyMean, groundNit: groundLum, stopsVsEarth: K.stopsBetween(st.groundLux, ref.groundLux),
            starShown, starEnlarged: trueR < 1.4 * dpr, starPx: 2 * r / dpr, pxPerDeg: f.pxPerDeg / dpr,
            zenith: lit ? K.displayRgb(K.skyRadiance(st, 90, 0), exposure) : [0, 0, 0],
            horizon: lit ? K.displayRgb(K.skyRadiance(st, 3, 90), exposure) : [0, 0, 0], ground: gcol,
            starXY: [sx / dpr, sy / dpr],
        };
    }

    /** Where to aim (altitude of the frame's centre) so a thing at `altDeg` sits in the upper part of the frame with the horizon still in it. */
    function aimFor(altDeg, fovDeg) {
        const up = fovDeg * Math.max(120, canvas.clientHeight) / Math.max(200, canvas.clientWidth);
        return Math.max(-up * FLOOR, altDeg - up * 0.78) + up / 2;
    }
    return { draw, aimFor, redraw: () => (last ? draw(last) : null), degPerPx: () => (last ? last.fovDeg / Math.max(1, canvas.clientWidth) : 0.2) };
}
