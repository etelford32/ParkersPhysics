/**
 * nav-paths.mjs — PURE, seeded, HUMAN-LIKE pointer paths for the nav gates.
 *
 * WHY: the earlier gates teleported the pointer (`locator.hover()` is one
 * move to the element's centre). A person's pointer TRAVELS: it crosses the
 * 4 px gap between a chip and its panel, skims the edge of a sibling chip,
 * overshoots and corrects. Every flicker this nav shipped needed a real
 * trajectory to show up, so the gates now drive one.
 *
 * A path is an array of { x, y, dt } waypoints (dt = ms since the previous
 * waypoint, ~one 60 Hz frame). The shape is a minimum-jerk ease along a
 * slightly bowed curve with a small seeded tremor — the classic model of an
 * aimed hand movement (Flash & Hogan 1985), here only as a plausible shape:
 * no claim is made that it reproduces any particular person.
 */

/** Mulberry32 — tiny deterministic PRNG so a failing path can be replayed. */
export function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** minimum-jerk profile s(τ) = 10τ³ − 15τ⁴ + 6τ⁵ */
export const minJerk = (t) => t * t * t * (10 + t * (-15 + 6 * t));

/**
 * @param {{x:number,y:number}} from
 * @param {{x:number,y:number}} to
 * @param {{ seed?:number, pxPerMs?:number, stepMs?:number, bow?:number,
 *           tremor?:number, minMs?:number }} [o]
 */
export function humanPath(from, to, o = {}) {
    const r = rng(o.seed ?? 1);
    const stepMs = o.stepMs ?? 16;
    const dx = to.x - from.x, dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    // Fitts-ish: longer moves are faster on average but take longer overall.
    const ms = Math.max(o.minMs ?? 120, dist / (o.pxPerMs ?? 1.2));
    const n = Math.max(2, Math.round(ms / stepMs));
    // Perpendicular bow, signed by the seed, proportional to distance.
    const bow = (o.bow ?? 0.08) * dist * (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5);
    const nx = dist ? -dy / dist : 0, ny = dist ? dx / dist : 0;
    const tremor = o.tremor ?? 0.6;
    const out = [];
    for (let i = 1; i <= n; i++) {
        const tau = i / n;
        const s = minJerk(tau);
        const b = Math.sin(Math.PI * s) * bow;
        const last = i === n;
        const jx = last ? 0 : (r() - 0.5) * 2 * tremor;
        const jy = last ? 0 : (r() - 0.5) * 2 * tremor;
        out.push({
            x: Math.round((from.x + dx * s + nx * b + jx) * 10) / 10,
            y: Math.round((from.y + dy * s + ny * b + jy) * 10) / 10,
            dt: stepMs,
        });
    }
    return out;
}

/** Concatenate paths through a list of points, each leg with its own seed. */
export function pathThrough(points, o = {}) {
    const out = [];
    for (let i = 1; i < points.length; i++) {
        out.push(...humanPath(points[i - 1], points[i], { ...o, seed: (o.seed ?? 1) * 31 + i }));
    }
    return out;
}

/** A small seeded wander inside a rect (a reading pointer), staying ≥ pad inside. */
export function wiggleIn(rect, o = {}) {
    const r = rng(o.seed ?? 7);
    const pad = o.pad ?? 12;
    const pts = [];
    const n = o.points ?? 5;
    for (let i = 0; i < n; i++) {
        pts.push({
            x: rect.left + pad + r() * Math.max(1, rect.width - 2 * pad),
            y: rect.top + pad + r() * Math.max(1, rect.height - 2 * pad),
        });
    }
    return pts;
}

export const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** True when every waypoint of a path lies inside the union of the rects. */
export function pathInside(path, rects, slack = 0) {
    return path.every(p => rects.some(r =>
        p.x >= r.left - slack && p.x <= r.left + r.width + slack &&
        p.y >= r.top - slack && p.y <= r.top + r.height + slack));
}
