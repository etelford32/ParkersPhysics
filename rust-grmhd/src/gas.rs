//! The gas in one place: rest density, internal energy, velocity, field; and the way
//! back from the conserved numbers. Velocity is relative to the observer who falls
//! with the coordinates (McKinney 2006), field is B^i = *F^{it}.
use crate::lane::*; use crate::metric::Geom;
pub const NV: usize = 8;
pub type P = [V; NV];
pub struct State { pub u: [V; 4], pub ul: [V; 4], pub b: [V; 4], pub bl: [V; 4], pub bsq: V, pub gamma: V }

#[inline(always)] pub fn lower(g: &Geom, a: &[V; 4]) -> [V; 4] {
    let c = &g.c;
    [a[0] * c[0] + a[1] * c[1] + a[3] * c[2], a[0] * c[1] + a[1] * c[3] + a[3] * c[4], a[2] * c[5], a[0] * c[2] + a[1] * c[4] + a[3] * c[6]]
}
#[inline(always)] pub fn gamma_of(g: &Geom, p: &P) -> V {
    let c = &g.c; (1.0 + p[2] * p[2] * c[3] + p[3] * p[3] * c[5] + p[4] * p[4] * c[6] + 2.0 * p[2] * p[4] * c[4]).max(v(1.0)).sqrt()
}
#[inline(always)] pub fn state(g: &Geom, p: &P) -> State {
    let gamma = gamma_of(g, p);
    let u = [gamma / g.alpha, p[2] - gamma * (g.alpha * g.i[1]), p[3], p[4]]; let ul = lower(g, &u);
    let bt = p[5] * ul[1] + p[6] * ul[2] + p[7] * ul[3]; let iu = 1.0 / u[0];
    let b = [bt, (p[5] + bt * u[1]) * iu, (p[6] + bt * u[2]) * iu, (p[7] + bt * u[3]) * iu]; let bl = lower(g, &b);
    let bsq = b[0] * bl[0] + b[1] * bl[1] + b[2] * bl[2] + b[3] * bl[3];
    State { u, ul, b, bl, bsq, gamma }
}
/// What crosses a face of direction d (1..3) per unit time, or is stored in the cell (d = 0); times sqrt(-g).
#[inline(always)] pub fn flux(g: &Geom, p: &P, s: &State, d: usize, gam: f64) -> P {
    let pr = p[1] * (gam - 1.0); let w = p[0] + p[1] + pr + s.bsq; let pt = pr + 0.5 * s.bsq;
    let m = p[0] * s.u[d]; let wu = w * s.u[d];
    let mut t = [v(0.0); 4];
    for n in 0..4 { t[n] = wu * s.ul[n] - s.b[d] * s.bl[n]; }
    t[d] = t[d] + pt;
    let mut f = [m, t[0] + m, t[1], t[2], t[3], v(0.0), v(0.0), v(0.0)];
    if d == 0 { f[5] = p[5]; f[6] = p[6]; f[7] = p[7]; } else { for n in 1..4 { if n != d { f[4 + n] = s.b[n] * s.u[d] - s.b[d] * s.u[n]; } } }
    for x in f.iter_mut() { *x = *x * g.g; }
    f
}
/// Fastest signals each way along d: (toward +, toward -), as non-negative speeds.
#[inline(always)] pub fn speeds(g: &Geom, p: &P, s: &State, d: usize, gam: f64) -> (V, V) {
    let ef = p[0] + p[1] * gam; let cs2 = p[1] * (gam * (gam - 1.0)) / ef; let va2 = s.bsq / (ef + s.bsq);
    let c = (cs2 + va2 - cs2 * va2).max(v(1e-15)).min(v(1.0));
    let (ab, asq) = match d { 1 => (g.i[1], g.i[2]), 2 => (0.0, g.i[4]), _ => (0.0, g.i[5]) };
    let (au, bu) = (s.u[d], s.u[0]); let (au2, bu2, aubu) = (au * au, bu * bu, au * bu);
    let a = bu2 - (bu2 + g.i[0]) * c; let b = 2.0 * (aubu - (aubu + ab) * c); let q = au2 - (au2 + asq) * c;
    let disc = (b * b - 4.0 * a * q).max(v(0.0)).sqrt(); let ia = 0.5 / a;
    let (x, y) = ((b + disc) * ia, (b - disc) * ia);
    (x.max(y), x.min(y))
}
/// Conserved → primitive (Mignone & McKinney 2007, one unknown W' = W - D). The mask says where it failed.
#[inline(always)] pub fn invert(g: &Geom, u: &P, guess: &P, gam: f64) -> (P, Mask) {
    let ag = g.alpha / g.g; let i = &g.i; let kap = (gam - 1.0) / gam;
    let d = u[0] * ag; let q = [(u[1] - u[0]) * ag, u[2] * ag, u[3] * ag, u[4] * ag];
    let bc = [v(0.0), u[5] * ag, u[6] * ag, u[7] * ag]; let bl = lower(g, &bc);
    let bsq = bc[1] * bl[1] + bc[2] * bl[2] + bc[3] * bl[3];
    let qu = [q[0] * i[0] + q[1] * i[1], q[0] * i[1] + q[1] * i[2] + q[3] * i[3], q[2] * i[4], q[1] * i[3] + q[3] * i[5]];
    let n = [-g.alpha * i[0], -g.alpha * i[1]]; let qn = q[0] * n[0] + q[1] * n[1];
    let qb = q[1] * bc[1] + q[2] * bc[2] + q[3] * bc[3]; let qb2 = qb * qb;
    let qsq = q[0] * qu[0] + q[1] * qu[1] + q[2] * qu[2] + q[3] * qu[3]; let qt2 = (qsq + qn * qn).max(v(0.0));
    let ep = -qn - d;
    let g0 = gamma_of(g, guess); let mut wp = ((guess[0] + guess[1] * gam) * g0 * g0 - guess[0] * g0).max(v(1e-14) * d.abs());
    // never start where the gas would outrun light
    for _ in 0..12 {
        let w = wp + d; let wb = w + bsq; let bad = (w * w * wb * wb * (1.0 - 1e-10)).lt(qt2 * w * w + qb2 * (2.0 * w + bsq));
        if !any(&bad) { break; } wp = sel(&bad, wp * 3.0 + d * 1e-3, wp);
    }
    let one = |wp: V| -> (V, V, V, V) {
        let w = wp + d; let wb = w + bsq; let iw = 1.0 / w; let iwb = 1.0 / wb;
        let v2 = ((qt2 + qb2 * (2.0 * w + bsq) * iw * iw) * iwb * iwb).min(v(1.0 - 1e-10)).max(v(0.0));
        let g2 = 1.0 / (1.0 - v2); let ga = g2.sqrt(); let gm = v2 * g2 / (1.0 + ga);
        let pr = kap * (wp - d * gm) * (1.0 - v2);
        let f = wp - pr + 0.5 * bsq + 0.5 * (bsq * qt2 - qb2) * iwb * iwb - ep;
        let dv = -2.0 * (qt2 * w * w * w + qb2 * (3.0 * w * w + 3.0 * w * bsq + bsq * bsq)) * iw * iw * iw * iwb * iwb * iwb;
        let dp = kap * ((1.0 - v2) - w * dv + 0.5 * d * ga * dv);
        let df = 1.0 - dp - (bsq * qt2 - qb2) * iwb * iwb * iwb;
        (f, df, ga, pr)
    };
    let scale = ep.abs() + d.abs();
    for it in 0..14 {
        let (f, df, _, _) = one(wp); let step = f / df; let nw = wp - step;
        // damp a step that would leave W' > 0
        let low = wp * 0.1; let bad = nw.lt(low); let nw = sel(&bad, low, nw);
        let last = (nw - wp).abs(); wp = nw;
        if it > 2 && !any(&(scale * 1e-13).lt(last)) { break; }
    }
    let (f, _, ga, pr) = one(wp); let w = wp + d; let k = ga / (w + bsq); let qw = qb / w;
    let rho = d / ga; let en = pr / (gam - 1.0);
    let mut o: P = [rho, en, (qu[1] + qn * n[1] + qw * bc[1]) * k, (qu[2] + qw * bc[2]) * k, (qu[3] + qw * bc[3]) * k, u[5] / g.g, u[6] / g.g, u[7] / g.g];
    let tol = scale * 1e-7; let mut bad = tol.lt(f.abs()); let e = f.0; let mut sum = v(0.0); for x in &o { sum = sum + x.abs(); }
    for k in 0..L { bad[k] |= !(rho.0[k] > 0.0) || !e[k].is_finite() || !sum.0[k].is_finite() || !(en.0[k] > 0.0); }
    // energy that is only a rounding error below zero is a cold gas, not a failure
    for k in 0..L { if bad[k] && rho.0[k] > 0.0 && sum.0[k].is_finite() && e[k].abs() <= tol.0[k] && en.0[k] <= 0.0 { bad[k] = false; o[1].0[k] = 0.0; } }
    (o, bad)
}
