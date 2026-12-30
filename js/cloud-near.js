/**
 * cloud-near.js — how much of the cloud is drawn when the camera is close to it
 * (EARTHVIEW_VISUALS_PLAN.md Step 5.4). PURE; the shaders interpolate the GLSL.
 *
 * The satellite's picture of cloud ends at 1 to 2 km a pixel. From 20 km up that
 * is a pixel as wide as a tenth of the screen, a grey fog with nothing in it, and
 * under it lies ground that is sharp to 10 m. So cloud NEARER than `full` thins,
 * down to `least` at `from`, and only where the ground is behind it: looked at
 * from below or toward the horizon it is whole. Its shadow thins with it.
 * It is a display choice, not weather, and the detail readout says so.
 */
export const CLOUD_NEAR = Object.freeze({ from: 20, full: 100, least: 0.12, downFrom: 0.02, downFull: 0.2, verified: false });
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Share of the cloud drawn at `km` from the camera, along a sight line going `down` (1 = straight down, 0 = level). */
export const cloudNearShare = (km, down = 1) => 1 - (1 - CLOUD_NEAR.least) * (1 - step(CLOUD_NEAR.from, CLOUD_NEAR.full, km)) * step(CLOUD_NEAR.downFrom, CLOUD_NEAR.downFull, down);

const f = (x) => { const s = String(x); return /[.e]/.test(s) ? s : `${s}.0`; };
export const CLOUD_NEAR_GLSL = /* glsl */`
uniform float u_cloud_near;     // 1 = thin the cloud close to the camera
float cloudNearShare(highp float km, float down) {
    return 1.0 - u_cloud_near * ${f(1 - CLOUD_NEAR.least)} * (1.0 - smoothstep(${f(CLOUD_NEAR.from)}, ${f(CLOUD_NEAR.full)}, km)) * smoothstep(${f(CLOUD_NEAR.downFrom)}, ${f(CLOUD_NEAR.downFull)}, down);
}
`;
