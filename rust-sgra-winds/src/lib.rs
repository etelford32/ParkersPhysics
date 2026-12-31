//! The gas round Sagittarius A*, made by the winds of the massive stars near it.
//!
//! WHAT IT SOLVES: the equations of an ideal gas (mass, momentum, energy) with the
//! hole's gravity, cooling by its own light, and stars on their orbits that pour
//! in mass and energy (the method of Ressler, Quataert & Stone 2018, written anew).
//!
//! HOW: second-order MUSCL-Hancock with HLLC fluxes, one direction at a time, on
//! cubes nested round the hole. Each cube is half the size of the one outside it,
//! has the same number of cells, and takes two steps for each of its parent's.
//! Fluxes across the joins are not matched; the mass that costs is measured
//! (`Sim::budget`) and gated in tests/physics.rs.
//!
//! UNITS: parsec, thousand years (kyr), Sun masses. AXES, as on the page's screen
//! seen from Earth: x right (WEST), y up (north), z toward us.
//!
//! NOT IN IT: magnetic fields, heat conduction, the pull of the star cluster, any
//! gas not blown off by these stars. Gas closer than `r_in` is removed.

pub const PC_CM: f64 = 3.0856775814913673e18;
pub const KYR_S: f64 = 3.15576e10;
pub const MSUN_G: f64 = 1.98841e33;
/// pc³ / (Msun kyr²)
pub const G: f64 = 6.6743e-8 * MSUN_G * KYR_S * KYR_S / (PC_CM * PC_CM * PC_CM);
/// km/s → pc/kyr
pub const KMS: f64 = 1e5 * KYR_S / PC_CM;
pub const GAMMA: f64 = 5.0 / 3.0;
const MP: f64 = 1.67262192e-24;
const KB: f64 = 1.380649e-16;
/// Gas of helium with a few per cent metals, fully ionised (these stars have lost their hydrogen).
pub const MU: f64 = 4.0 / 3.0;
/// ρ (Msun/pc³) → electrons per cm³
pub const NE: f64 = MSUN_G / (PC_CM * PC_CM * PC_CM) / (2.0 * MP);
/// P/ρ (pc²/kyr²) → kelvin
pub const TK: f64 = MU * MP / KB * (PC_CM / KYR_S) * (PC_CM / KYR_S);

const NG: usize = 2;
/// Lanes worked side by side.
const W: usize = 16;
type Lane = [f64; W];

#[derive(Clone, Copy)]
pub struct Floors { pub rho: f64, pub p_over_rho: f64, pub vcap: f64 }

/// One row of cells (times W rows abreast) through one time step. u: mass, momentum along the row, the other two, energy.
#[inline(never)]
fn sweep(u: &mut [[Lane; 5]], work: &mut [Vec<[Lane; 5]>; 5], dtdx: f64, fl: Floors) {
    let n = u.len(); let [q, s, f, lo, hi] = work; let (q, s, f, lo, hi) = (&mut q[..n], &mut s[..n], &mut f[..n], &mut lo[..n], &mut hi[..n]);
    let g1 = GAMMA - 1.0;
    for i in 0..n {
        for k in 0..W {
            let r = u[i][0][k].max(fl.rho);
            let (a, b, c) = (u[i][1][k] / r, u[i][2][k] / r, u[i][3][k] / r);
            let p = (g1 * (u[i][4][k] - 0.5 * r * (a * a + b * b + c * c))).max(r * fl.p_over_rho);
            q[i][0][k] = r; q[i][1][k] = a; q[i][2][k] = b; q[i][3][k] = c; q[i][4][k] = p;
        }
    }
    // van Leer slopes
    for i in 1..n - 1 {
        for v in 0..5 {
            for k in 0..W {
                let (a, b) = (q[i][v][k] - q[i - 1][v][k], q[i + 1][v][k] - q[i][v][k]);
                let ab = a * b;
                let t = a + b; let t = if ab > 0.0 { t } else { 1.0 }; s[i][v][k] = 2.0 * ab.max(0.0) / t;
            }
        }
    }
    // half a step on, at each cell's two edges: lo[i] its low side, hi[i] its high side
    let h = 0.5 * dtdx;
    for i in 1..n - 1 {
        let (w, d, lo, hi) = (&q[i], &s[i], &mut lo[i], &mut hi[i]);
        for k in 0..W {
            let (r, vn, p) = (w[0][k], w[1][k], w[4][k]);
            let (dr, dv, da, db, dp) = (d[0][k], d[1][k], d[2][k], d[3][k], d[4][k]);
            let (tr, tv, ta, tb, tp) = (r - h * (vn * dr + r * dv), vn - h * (vn * dv + dp / r), w[2][k] - h * vn * da, w[3][k] - h * vn * db, p - h * (vn * dp + GAMMA * p * dv));
            let (r0, p0) = (0.1 * r, 0.1 * p);
            lo[0][k] = (tr - 0.5 * dr).max(r0); hi[0][k] = (tr + 0.5 * dr).max(r0);
            lo[1][k] = tv - 0.5 * dv; hi[1][k] = tv + 0.5 * dv;
            lo[2][k] = ta - 0.5 * da; hi[2][k] = ta + 0.5 * da;
            lo[3][k] = tb - 0.5 * db; hi[3][k] = tb + 0.5 * db;
            lo[4][k] = (tp - 0.5 * dp).max(p0); hi[4][k] = (tp + 0.5 * dp).max(p0);
        }
    }
    // face i+1/2, HLLC: written without branches so the lanes run together
    for i in 1..n - 2 {
        let (l, r, f) = (&hi[i], &lo[i + 1], &mut f[i]);
        for k in 0..W {
            let (rl, ul, pl, rr, ur, pr) = (l[0][k], l[1][k], l[4][k], r[0][k], r[1][k], r[4][k]);
            let (cl, cr) = ((GAMMA * pl / rl).sqrt(), (GAMMA * pr / rr).sqrt());
            let (sl, sr) = ((ul - cl).min(ur - cr), (ul + cl).max(ur + cr));
            let (ml, mr) = (rl * (sl - ul), rr * (sr - ur));
            let sm = (pr - pl + ml * ul - mr * ur) / (ml - mr);
            let left = sm >= 0.0; let pick = |a: f64, b: f64| if left { a } else { b };
            let (w0, w1, w4, w2, w3) = (pick(rl, rr), pick(ul, ur), pick(pl, pr), pick(l[2][k], r[2][k]), pick(l[3][k], r[3][k]));
            let (sk, mk) = (pick(sl, sr), pick(ml, mr));
            let e = w4 / g1 + 0.5 * w0 * (w1 * w1 + w2 * w2 + w3 * w3);
            let beyond = pick(sl, -sr) >= 0.0; let add = if beyond { 0.0 } else { sk };
            let rs = mk / (sk - sm); let es = rs * (e / w0 + (sm - w1) * (sm + w4 / mk)); let m = w0 * w1;
            f[0][k] = m + add * (rs - w0);
            f[1][k] = m * w1 + w4 + add * (rs * sm - m);
            f[2][k] = m * w2 + add * (rs - w0) * w2;
            f[3][k] = m * w3 + add * (rs - w0) * w3;
            f[4][k] = (e + w4) * w1 + add * (es - e);
        }
    }
    for i in 2..n - 2 {
        for v in 0..5 { for k in 0..W { u[i][v][k] -= dtdx * (f[i][v][k] - f[i - 1][v][k]); } }
    }
}

pub struct Level { pub n: usize, pub dx: f64, pub half: f64, pub u: [Vec<f64>; 5] }

impl Level {
    pub fn new(n: usize, half: f64, rho: f64, p: f64) -> Self {
        let m = n + 2 * NG; let z = vec![0.0; m * m * m];
        Level { n, dx: 2.0 * half / n as f64, half, u: [vec![rho; m * m * m], z.clone(), z.clone(), z, vec![p / (GAMMA - 1.0); m * m * m]] }
    }
    #[inline] pub fn at(&self, i: usize, j: usize, k: usize) -> usize { let m = self.n + 2 * NG; (k * m + j) * m + i }
    /// Centre of cell i (ghosts included), pc.
    #[inline] pub fn x(&self, i: usize) -> f64 { (i as f64 - NG as f64 + 0.5) * self.dx - self.half }
    pub fn inner(&self) -> std::ops::Range<usize> { NG..NG + self.n }
    /// density, velocity, pressure of a cell
    #[inline] pub fn prim(&self, c: usize) -> [f64; 5] {
        let r = self.u[0][c]; let (a, b, d) = (self.u[1][c] / r, self.u[2][c] / r, self.u[3][c] / r);
        [r, a, b, d, (GAMMA - 1.0) * (self.u[4][c] - 0.5 * r * (a * a + b * b + d * d))]
    }
}

#[derive(Clone, Copy)]
struct Raw([*mut f64; 5]);
unsafe impl Send for Raw {}
unsafe impl Sync for Raw {}

/// One direction (0 x, 1 y, 2 z) of a whole cube.
fn direction(l: &mut Level, d: usize, dt: f64, fl: Floors, threads: usize) {
    let m = l.n + 2 * NG; let dtdx = dt / l.dx;
    let stride = [1usize, m, m * m];
    let (a, b) = match d { 0 => (1, 2), 1 => (0, 2), _ => (0, 1) }; // the lanes run along a, the threads share b
    let comp = match d { 0 => [0, 1, 2, 3, 4], 1 => [0, 2, 3, 1, 4], _ => [0, 3, 1, 2, 4] };
    let raw = Raw([l.u[0].as_mut_ptr(), l.u[1].as_mut_ptr(), l.u[2].as_mut_ptr(), l.u[3].as_mut_ptr(), l.u[4].as_mut_ptr()]);
    std::thread::scope(|sc| {
        for t in 0..threads {
            sc.spawn(move || {
                let raw = raw; let z = [[0.0; W]; 5];
                let mut u = vec![z; m]; let mut work = std::array::from_fn(|_| vec![z; m]);
                for jb in (m * t / threads)..(m * (t + 1) / threads) {
                    let mut ja = 0;
                    while ja < m {
                        let w = W.min(m - ja);
                        let base = jb * stride[b] + ja * stride[a];
                        // SAFETY: each thread touches its own rows (its own jb), nothing else.
                        unsafe {
                            let full = w == W && stride[a] == 1;
                            for i in 0..m { for v in 0..5 { let p = raw.0[comp[v]].add(base + i * stride[d]); if full { u[i][v] = *(p as *const Lane); } else { for k in 0..W { u[i][v][k] = *p.add(k.min(w - 1) * stride[a]); } } } }
                            sweep(&mut u, &mut work, dtdx, fl);
                            for i in NG..m - NG { for v in 0..5 { let p = raw.0[comp[v]].add(base + i * stride[d]); if full { *(p as *mut Lane) = u[i][v]; } else { for k in 0..w { *p.add(k * stride[a]) = u[i][v][k]; } } } }
                        }
                        ja += W;
                    }
                }
            });
        }
    });
}

/// A star that pours out gas. Orbit: r = P·a(cosE − e) + Q·b sinE.
#[derive(Clone, Debug)]
pub struct Star { pub name: String, pub mdot: f64, pub vw: f64, pub a: f64, pub e: f64, pub p: [f64; 3], pub q: [f64; 3], pub t_peri: f64, pub period: f64 }
impl Star {
    pub fn fixed(at: [f64; 3], mdot: f64, vw: f64) -> Self { Star { name: "fixed".into(), mdot, vw, a: 0.0, e: 0.0, p: at, q: [0.0; 3], t_peri: 0.0, period: f64::INFINITY } }
    /// position (pc) and velocity (pc/kyr) at t (kyr)
    pub fn state(&self, t: f64) -> ([f64; 3], [f64; 3]) {
        if !self.period.is_finite() { return (self.p, [0.0; 3]); }
        let tau = std::f64::consts::TAU; let n = tau / self.period; let mut m = (n * (t - self.t_peri)) % tau;
        if m > tau / 2.0 { m -= tau } if m < -tau / 2.0 { m += tau }
        let (mut lo, mut hi, mut x) = (-tau / 2.0, tau / 2.0, m);
        for _ in 0..80 { let f = x - self.e * x.sin() - m; if f.abs() < 1e-14 { break; } if f > 0.0 { hi = x } else { lo = x } let y = x - f / (1.0 - self.e * x.cos()); x = if y > lo && y < hi { y } else { 0.5 * (lo + hi) }; }
        let (s, c) = x.sin_cos(); let b = (1.0 - self.e * self.e).sqrt(); let (u, v) = (self.a * (c - self.e), self.a * b * s);
        let d = n * self.a / (1.0 - self.e * c); let (du, dv) = (-d * s, d * b * c);
        let f = |i: usize| self.p[i] * u + self.q[i] * v; let g = |i: usize| self.p[i] * du + self.q[i] * dv;
        ([f(0), f(1), f(2)], [g(0), g(1), g(2)])
    }
}

/// Light lost by hot thin gas, erg cm³/s per electron and per ion charge unit. Lines ∝ T^−0.6
/// below 4×10⁷ K and free-free ∝ √T above it (McKee & Cowie 1977, from memory), with the
/// lines three times stronger for these stars' heavy elements. UNVERIFIED; it matters only far out.
pub fn cooling(t: f64) -> f64 {
    if t < 1.2e4 { return 0.0; }
    let lines = if t < 1e5 { 3.0 * 6.2e-22 * (t / 1e5).powf(1.5) } else { 3.0 * 6.2e-19 * t.powf(-0.6) };
    lines * (-(t / 1e8)).exp() + 2.5e-27 * t.sqrt()
}

/// X-rays between 2 and 10 keV from free electrons passing ions, erg/s/cm³. No spectral lines.
pub fn xray(ne: f64, t: f64) -> f64 {
    let k = 1.380649e-16 * t / 1.602176634e-9; // keV
    if k < 0.05 { return 0.0; }
    1.426e-27 * 1.2 * t.sqrt() * ne * ne * 2.0 * 1.16 * ((-2.0 / k).exp() - (-10.0 / k).exp())
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Budget { pub injected: f64, pub accreted: f64, pub left: f64, pub start: f64 }

pub struct Sim {
    pub levels: Vec<Level>, pub t: f64, pub gm: f64, pub stars: Vec<Star>, pub cool: bool, pub floors: Floors, pub threads: usize,
    /// gas closer than this many of the finest cells is removed (0: no hole)
    pub hole: f64, pub budget: Budget, pub accreted_l: [f64; 3], pub cfl: f64, pub reflect: bool, order: bool,
    /// The ball of cells a star fills, in cells; and the share of the wind's final speed given at once (the rest is heat, which becomes speed as the gas spreads).
    pub wind_cells: f64, pub push: f64, pace: f64,
}

const GH: usize = NG; // ghost depth in fine cells = one parent cell

impl Sim {
    pub fn new(n: usize, half: f64, levels: usize, rho: f64, p: f64, gm: f64) -> Self {
        assert!(n % 8 == 0);
        let floors = Floors { rho: 1e-7, p_over_rho: 1e4 / TK, vcap: 60.0 };
        let mut s = Sim { levels: (0..levels).map(|l| Level::new(n, half / (1 << l) as f64, rho, p)).collect(), t: 0.0, gm, stars: vec![], cool: false, floors, threads: 4, hole: 0.0, budget: Budget::default(), accreted_l: [0.0; 3], cfl: 0.4, reflect: false, order: false, wind_cells: 3.0, push: 0.5, pace: 1e-6 };
        s.budget.start = s.mass(); s
    }
    pub fn r_in(&self) -> f64 { self.hole * self.levels.last().unwrap().dx }
    /// Mass on the grid, each place counted once.
    pub fn mass(&self) -> f64 { let mut m = 0.0; for l in 0..self.levels.len() { let g = &self.levels[l]; self.each(l, |c, _| m += g.u[0][c]* g.dx.powi(3)); } m }
    /// Visits the cells of level l that no finer level covers: f(index, centre).
    pub fn each<F: FnMut(usize, [f64; 3])>(&self, l: usize, mut f: F) {
        let g = &self.levels[l]; let cover = l + 1 < self.levels.len(); let (a, b) = (NG + g.n / 4, NG + 3 * g.n / 4);
        for k in g.inner() { for j in g.inner() { for i in g.inner() {
            if cover && i >= a && i < b && j >= a && j < b && k >= a && k < b { continue; }
            f(g.at(i, j, k), [g.x(i), g.x(j), g.x(k)]);
        } } }
    }
    /// Adds a finer cube, filled from the one outside it.
    pub fn refine(&mut self) {
        let l = self.levels.len() - 1; let n = self.levels[l].n; let half = self.levels[l].half / 2.0;
        let mut g = Level::new(n, half, 1.0, 1.0); let m = n + 2 * NG;
        for k in 0..m { for j in 0..m { for i in 0..m { let q = self.sample(l, i, j, k); let c = g.at(i, j, k); for v in 0..5 { g.u[v][c] = q[v]; } } } }
        self.levels.push(g); self.pace *= 0.3;
    }
    /// Value of level l at cell (i, j, k) of its child, with limited slopes.
    fn sample(&self, l: usize, i: usize, j: usize, k: usize) -> [f64; 5] {
        let g = &self.levels[l]; let m = g.n + 2 * NG; let q = g.n / 4;
        let up = |a: usize| -> (usize, f64) { let f = a + 2 * q - NG; ((f >> 1) + NG, if f & 1 == 0 { -0.25 } else { 0.25 }) }; // child cell a ↔ parent cell, offset in parent cells
        let ((a, da), (b, db), (c, dc)) = (up(i), up(j), up(k)); let at = g.at(a, b, c); let mut o = [0.0; 5];
        let mm = |x: f64, y: f64| if x * y > 0.0 { if x.abs() < y.abs() { x } else { y } } else { 0.0 };
        for v in 0..5 { let u = &g.u[v]; let w = u[at]; let sl = |s: usize| mm(w - u[at - s], u[at + s] - w); o[v] = w + da * sl(1) + db * sl(m) + dc * sl(m * m); }
        o
    }
    /// The child's ghost cells as its parent has them now.
    fn ghosts(&self, l: usize, out: &mut Vec<f64>) {
        out.clear(); let m = self.levels[l].n + 2 * NG;
        ghost_cells(m, |i, j, k| { let q = self.sample(l, i, j, k); out.extend_from_slice(&q); });
    }
    fn set_ghosts(&mut self, l: usize, a: &[f64], b: Option<&[f64]>) {
        let g = &mut self.levels[l]; let m = g.n + 2 * NG; let mut p = 0;
        ghost_cells(m, |i, j, k| { let c = (k * m + j) * m + i; for v in 0..5 { g.u[v][c] = match b { None => a[p + v], Some(b) => 0.5 * (a[p + v] + b[p + v]) }; } p += 5; });
    }
    fn edge(&mut self) { // the outermost cube: gas may leave, none comes in
        let refl = self.reflect; let g = &mut self.levels[0]; let m = g.n + 2 * NG; let u = &mut g.u;
        for d in 0..3 { let s = [1, m, m * m][d]; let (a, b) = match d { 0 => (m, m * m), 1 => (1, m * m), _ => (1, m) };
            for p in 0..m { for q in 0..m { let row = p * a + q * b; for side in 0..2 { for gst in 0..NG {
                let (src, dst) = if side == 0 { (if refl { 2 * NG - 1 - gst } else { NG }, gst) } else { (if refl { m - 2 * NG + gst } else { m - NG - 1 }, m - 1 - (NG - 1 - gst)) };
                let (src, dst) = (row + src * s, row + dst * s); for v in 0..5 { u[v][dst] = u[v][src]; }
                let mv = u[d + 1][dst]; let inward = if side == 0 { mv > 0.0 } else { mv < 0.0 };
                if refl { u[d + 1][dst] = -mv; } else if inward { u[4][dst] -= 0.5 * mv * mv / u[0][dst]; u[d + 1][dst] = 0.0; }
            } } } } }
    }
    fn sources(&mut self, l: usize, dt: f64) {
        let (gm, cool, fl, t1, last, threads) = (self.gm, self.cool, self.floors, self.t, l + 1 == self.levels.len(), self.threads);
        let rin = self.r_in(); let g = &mut self.levels[l]; let m = g.n + 2 * NG; let (dx, half, n) = (g.dx, g.half, g.n); let vol = dx * dx * dx;
        // the stars' gas: mass, its momentum and its energy
        for s in &self.stars {
            let (x, v) = s.state(t1); let rw = self.wind_cells * dx; let reach = rw + dx;
            if x.iter().any(|c| c.abs() > half + reach) { continue; }
            let lo = |c: f64| ((c - reach + half) / dx).floor() as i64; let cells = (2.0 * reach / dx) as i64 + 2; let mut sum = 0.0; let mut list = vec![];
            for k in lo(x[2])..lo(x[2]) + cells { for j in lo(x[1])..lo(x[1]) + cells { for i in lo(x[0])..lo(x[0]) + cells {
                let d = [(i as f64 + 0.5) * dx - half - x[0], (j as f64 + 0.5) * dx - half - x[1], (k as f64 + 0.5) * dx - half - x[2]]; let r = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
                let w = ((rw - r) / dx + 0.5).clamp(0.0, 1.0); if w <= 0.0 { continue; } sum += w;
                if [i, j, k].iter().all(|q| *q >= 0 && (*q as usize) < n) { list.push((((k as usize + NG) * m + j as usize + NG) * m + i as usize + NG, w, d, r)); }
            } } }
            for (c, w, d, r) in list { let dm = s.mdot * dt * w / sum / vol; let u = if r > 1e-9 { s.vw * self.push / r } else { 0.0 }; let vi = [v[0] + u * d[0], v[1] + u * d[1], v[2] + u * d[2]];
                g.u[0][c] += dm; for q in 0..3 { g.u[q + 1][c] += dm * vi[q]; } g.u[4][c] += dm * (0.5 * (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] + s.vw * s.vw) + (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) * u + 1.5 * fl.p_over_rho); }
        }
        let raw = Raw([g.u[0].as_mut_ptr(), g.u[1].as_mut_ptr(), g.u[2].as_mut_ptr(), g.u[3].as_mut_ptr(), g.u[4].as_mut_ptr()]);
        let eaten: Vec<[f64; 4]> = std::thread::scope(|sc| {
            let hs: Vec<_> = (0..threads).map(|t| sc.spawn(move || {
                let raw = raw; let mut eat = [0.0; 4]; let xc = |i: usize| (i as f64 - NG as f64 + 0.5) * dx - half;
                // SAFETY: each thread owns its own k planes.
                unsafe { for k in NG + n * t / threads..NG + n * (t + 1) / threads { let z = xc(k); for j in NG..NG + n { let y = xc(j); for i in NG..NG + n { let x = xc(i); let c = (k * m + j) * m + i;
                    let (ur, ux, uy, uz, ue) = (&mut *raw.0[0].add(c), &mut *raw.0[1].add(c), &mut *raw.0[2].add(c), &mut *raw.0[3].add(c), &mut *raw.0[4].add(c));
                    let r2 = x * x + y * y + z * z;
                    if rin > 0.0 && r2 < rin * rin {
                        if last { eat[0] += (*ur - fl.rho) * vol; eat[1] += (y * *uz - z * *uy) * vol; eat[2] += (z * *ux - x * *uz) * vol; eat[3] += (x * *uy - y * *ux) * vol; }
                        *ur = fl.rho; *ux = 0.0; *uy = 0.0; *uz = 0.0; *ue = fl.rho * fl.p_over_rho * 1.5; continue;
                    }
                    if *ur < fl.rho { *ur = fl.rho; }
                    let rho = *ur; let mut ke = 0.5 * (*ux * *ux + *uy * *uy + *uz * *uz) / rho; let mut th = (*ue - ke).max(1.5 * rho * fl.p_over_rho);
                    if gm > 0.0 { let a = -gm / (r2 * r2.sqrt()) * dt * rho; *ux += a * x; *uy += a * y; *uz += a * z; ke = 0.5 * (*ux * *ux + *uy * *uy + *uz * *uz) / rho; }
                    let v2 = 2.0 * ke / rho; if v2 > fl.vcap * fl.vcap { let f = fl.vcap / v2.sqrt(); *ux *= f; *uy *= f; *uz *= f; ke *= f * f; }
                    if cool { th = chill(rho, th, dt, fl); }
                    *ue = ke + th;
                } } } }
                eat
            })).collect(); hs.into_iter().map(|h| h.join().unwrap()).collect()
        });
        if last { for e in eaten { self.budget.accreted += e[0]; for q in 0..3 { self.accreted_l[q] += e[q + 1]; } } }
    }
    /// Averages the child onto its parent.
    fn gather(&mut self, l: usize) {
        let (a, b) = self.levels.split_at_mut(l + 1); let (p, c) = (&mut a[l], &b[0]); let m = p.n + 2 * NG; let q = p.n / 4; let (pu, cu) = (&mut p.u, &c.u);
        for v in 0..5 { let (pu, cu) = (&mut pu[v], &cu[v]); for k in 0..p.n / 2 { for j in 0..p.n / 2 { for i in 0..p.n / 2 {
            let f = ((2 * k + NG) * m + 2 * j + NG) * m + 2 * i + NG;
            pu[((k + q + NG) * m + j + q + NG) * m + i + q + NG] = 0.125 * (cu[f] + cu[f + 1] + cu[f + m] + cu[f + m + 1] + cu[f + m * m] + cu[f + m * m + 1] + cu[f + m * m + m] + cu[f + m * m + m + 1]);
        } } } }
    }
    fn advance(&mut self, l: usize, dt: f64, buf: &mut Vec<(Vec<f64>, Vec<f64>)>) {
        let child = l + 1 < self.levels.len(); let (fl, th) = (self.floors, self.threads);
        let (mut g0, mut g1) = if child { std::mem::take(&mut buf[l]) } else { Default::default() }; if child { self.ghosts(l, &mut g0); }
        self.order = !self.order; for d in if self.order { [0, 1, 2] } else { [2, 1, 0] } { direction(&mut self.levels[l], d, dt, fl, th); }
        self.sources(l, dt);
        if child {
            self.ghosts(l, &mut g1); self.set_ghosts(l + 1, &g0, None); self.advance(l + 1, dt / 2.0, buf);
            let t = self.t; self.t += dt / 2.0; self.set_ghosts(l + 1, &g0, Some(&g1)); self.advance(l + 1, dt / 2.0, buf); self.t = t; self.gather(l); buf[l] = (g0, g1);
        }
    }
    /// Fastest signal anywhere, allowing for the finer cubes' smaller steps.
    pub fn speed(&self) -> f64 {
        let (mut best, vcap) = (1e-9f64, self.floors.vcap); let th = self.threads;
        for l in 0..self.levels.len() { let g = &self.levels[l]; let m = g.n + 2 * NG; let cover = l + 1 < self.levels.len(); let (a, b) = (NG + g.n / 4, NG + 3 * g.n / 4);
            let v = std::thread::scope(|sc| { let hs: Vec<_> = (0..th).map(|t| sc.spawn(move || { let mut w = 0.0f64; for k in NG + g.n * t / th..NG + g.n * (t + 1) / th { for j in g.inner() { for i in g.inner() {
                if cover && i >= a && i < b && j >= a && j < b && k >= a && k < b { continue; } let q = g.prim((k * m + j) * m + i); w = w.max(q[1].abs().max(q[2].abs()).max(q[3].abs()) + (GAMMA * q[4].max(0.0) / q[0]).sqrt()); } } } w })).collect(); hs.into_iter().map(|h| h.join().unwrap()).fold(0.0, f64::max) });
            best = best.max(v); }
        for s in &self.stars { best = best.max(s.vw * 1.3); }
        if self.gm > 0.0 && self.hole > 0.0 { best = best.max(1.2 * (2.0 * self.gm / self.r_in()).sqrt()); } // what is about to fall
        best.min(2.0 * vcap)
    }
    /// One step of the outermost cube, not past t_end. Returns the step.
    pub fn step(&mut self, t_end: f64) -> f64 {
        let mut dt = self.cfl * self.levels[0].dx / self.speed(); if !self.stars.is_empty() { dt = dt.min(self.pace * 1.25); } self.pace = dt; let dt = dt.min(t_end - self.t); /* a wind starting up is faster than anything already on the grid */ let mut buf = vec![Default::default(); self.levels.len()]; let m0 = self.mass_flux_out(dt);
        self.edge(); self.advance(0, dt, &mut buf); self.t += dt; self.budget.left += m0; assert!(self.levels.iter().all(|g| g.u[4].iter().step_by(97).all(|v| v.is_finite())), "the gas broke at t = {}", self.t); for s in &self.stars { if s.state(self.t).0.iter().all(|c| c.abs() < self.levels[0].half) { self.budget.injected += s.mdot * dt; } }
        dt
    }
    fn mass_flux_out(&self, dt: f64) -> f64 { // first order, for the budget only
        if self.reflect { return 0.0; } let g = &self.levels[0]; let (a, b) = (NG, NG + g.n - 1); let mut f = 0.0;
        for p in g.inner() { for q in g.inner() { for (c, d, s) in [(g.at(a, p, q), 1, -1.0), (g.at(b, p, q), 1, 1.0), (g.at(p, a, q), 2, -1.0), (g.at(p, b, q), 2, 1.0), (g.at(p, q, a), 3, -1.0), (g.at(p, q, b), 3, 1.0)] { f += (s * g.u[d][c]).max(0.0); } } }
        f * g.dx * g.dx * dt
    }
    /// Averages over shells round the hole: [r, n_e, T (mass-weighted), mass flux in, out (Msun/kyr), angular momentum x, y, z per mass, mass].
    pub fn shells(&self, edges: &[f64]) -> Vec<[f64; 10]> {
        let nb = edges.len() - 1; let mut o = vec![[0.0f64; 10]; nb]; let mut vol = vec![0.0; nb];
        for l in 0..self.levels.len() { let g = &self.levels[l]; let dv = g.dx.powi(3); self.each(l, |c, x| {
            let r = (x[0] * x[0] + x[1] * x[1] + x[2] * x[2]).sqrt(); if r < edges[0] || r >= edges[nb] { return; } let b = edges.partition_point(|e| *e <= r) - 1; let q = g.prim(c); let dm = q[0] * dv; let vr = (q[1] * x[0] + q[2] * x[1] + q[3] * x[2]) / r;
            vol[b] += dv; o[b][9] += dm; o[b][2] += dm * q[4] / q[0]; let f = dm * vr / (edges[b + 1] - edges[b]); if vr < 0.0 { o[b][3] += f } else { o[b][4] += f }
            o[b][5] += dm * (x[1] * q[3] - x[2] * q[2]); o[b][6] += dm * (x[2] * q[1] - x[0] * q[3]); o[b][7] += dm * (x[0] * q[2] - x[1] * q[1]); o[b][8] += dm * vr;
        }); }
        for b in 0..nb { let m = o[b][9].max(1e-300); o[b][0] = (edges[b] * edges[b + 1]).sqrt(); o[b][1] = m / vol[b].max(1e-300) * NE; o[b][2] *= TK / m; for k in 5..9 { o[b][k] /= m; } }
        o
    }
    /// Is x inside the ball a star's gas is put into on level l? There part of the wind's energy is
    /// still heat, which is a device of the method: a real wind leaves its star cold.
    pub fn in_star(&self, l: usize, x: [f64; 3]) -> bool { let r = (self.wind_cells + 2.0) * self.levels[l].dx; self.stars.iter().any(|s| { let p = s.state(self.t).0; (0..3).map(|k| (p[k] - x[k]).powi(2)).sum::<f64>() < r * r }) }
    /// X-rays (2–10 keV, erg/s; the stars' own balls left out) from places seen within `inside` pc of the hole, and from there out to `outside`.
    pub fn xrays(&self, inside: f64, outside: f64) -> (f64, f64) {
        let (mut a, mut b) = (0.0, 0.0); let cm3 = PC_CM.powi(3);
        for l in 0..self.levels.len() { let g = &self.levels[l]; self.each(l, |c, x| { let r = (x[0] * x[0] + x[1] * x[1]).sqrt(); if r > outside || self.in_star(l, x) { return; } let q = g.prim(c); let e = xray(q[0] * NE, q[4] / q[0] * TK) * g.dx.powi(3) * cm3; if r < inside { a += e } else { b += e } }); }
        (a, b)
    }
}

fn ghost_cells<F: FnMut(usize, usize, usize)>(m: usize, mut f: F) {
    let g = |a: usize| a < GH || a >= m - GH;
    for k in 0..m { for j in 0..m { if g(k) || g(j) { for i in 0..m { f(i, j, k); } } else { for i in (0..GH).chain(m - GH..m) { f(i, j, k); } } } }
}

/// Thermal energy density after dt of cooling (small sub-steps where it is fast).
fn chill(rho: f64, mut th: f64, dt: f64, fl: Floors) -> f64 {
    let floor = 1.5 * rho * fl.p_over_rho; let ne = rho * NE; let to_t = TK * (GAMMA - 1.0) / rho;
    // erg/s/cm³ → Msun/(pc kyr²)/kyr
    let unit = KYR_S * PC_CM * KYR_S * KYR_S / MSUN_G; let mut left = dt;
    for _ in 0..60 { let t = th * to_t; let l = cooling(t); if l <= 0.0 || th <= floor { break; } let rate = ne * ne * 2.0 * l * unit; let h = (0.15 * th / rate).min(left); th = (th - rate * h).max(floor); left -= h; if left <= 0.0 { break; } }
    th
}
