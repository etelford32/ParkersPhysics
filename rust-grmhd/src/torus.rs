//! Ways to begin: a ring of gas held up by its own spin and pressure (Fishbone & Moncrief
//! 1976) with a weak magnetic loop in it, gas falling straight in (Michel 1972), a bare field.
use crate::{Sim, NG};
pub struct Torus { pub rin: f64, pub rmax: f64, pub beta: f64, pub mad: bool, pub noise: f64 }
fn lfish(a: f64, r: f64) -> f64 { let q = r.sqrt(); ((a * a - 2.0 * a * q + r * r) * ((-2.0 * a * r * (a * a - 2.0 * a * q + r * r)) / (2.0 * a * q + (-3.0 + r) * r).sqrt() + ((a + (-2.0 + r) * q) * (r * r * r + a * a * (2.0 + r))) / (1.0 + (2.0 * a) / r.powf(1.5) - 3.0 / r).sqrt())) / (r * r * r * (2.0 * a * q + (-3.0 + r) * r).sqrt() * (a * a + (-2.0 + r) * r)) }
impl Sim {
    pub fn set(&mut self, i: usize, j: usize, k: usize, q: usize, x: f64) { let o = self.p.o(i, j, q, k + NG); self.p.d[o] = x; }
    pub fn rth(&self, i: usize, j: usize) -> (f64, f64) { (self.radius[i], self.c.theta((j as f64 - NG as f64 + 0.5) * self.dx[1])) }
    /// Field from the potential A_phi on the corners, in the form the transport step keeps.
    pub fn potential(&mut self, a: &dyn Fn(f64, f64) -> f64) {
        let [n1, n2, n3] = self.s.n; let x0 = self.s.rin.ln(); let ni = n1 + 2 * NG + 1; let nj = n2 + 1;
        let mut t = vec![0.0; ni * nj]; for i in 0..ni { for j in 0..nj { t[i * nj + j] = a((x0 + (i as f64 - NG as f64) * self.dx[0]).exp(), self.c.theta(j as f64 * self.dx[1])); } }
        for i in 0..n1 + 2 * NG { for j in 0..n2 { let q = |x: usize, y: usize| t[(i + x) * nj + j + y]; let g = self.geom(i, j + NG).g;
            let b1 = (q(0, 1) - q(0, 0) + q(1, 1) - q(1, 0)) / (2.0 * self.dx[1] * g); let b2 = -(q(1, 0) + q(1, 1) - q(0, 0) - q(0, 1)) / (2.0 * self.dx[0] * g);
            for k in 0..n3 { self.set(i, j + NG, k, 5, b1); self.set(i, j + NG, k, 6, b2); self.set(i, j + NG, k, 7, 0.0); } } }
    }
    pub fn torus(&mut self, t: &Torus) {
        let (a, gam) = (self.s.a, self.s.gam); let l = lfish(a, t.rmax); let [n1, n2, n3] = self.s.n; let kappa = 1e-3;
        let lnh = |r: f64, th: f64| { let (s, c) = th.sin_cos(); let dd = r * r - 2.0 * r + a * a; let aa = (r * r + a * a).powi(2) - dd * a * a * s * s; let ss = r * r + a * a * c * c; let x = (1.0 + 4.0 * (l * l * ss * ss) * dd / (aa * s * aa * s)).sqrt(); 0.5 * ((1.0 + x) / (ss * dd / aa)).ln() - 0.5 * x - 2.0 * a * r * l / aa };
        let l0 = lnh(t.rin, std::f64::consts::FRAC_PI_2);
        let rho = |r: f64, th: f64| -> f64 { if r < t.rin || th.sin() < 1e-6 { return 0.0; } let q = lnh(r, th) - l0; if !(q > 0.0) { return 0.0; } ((q.exp() - 1.0) * (gam - 1.0) / (kappa * gam)).powf(1.0 / (gam - 1.0)) };
        let peak = rho(t.rmax, std::f64::consts::FRAC_PI_2); let mut seed = 0x9E3779B97F4A7C15u64; let mut rnd = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed >> 11) as f64 / (1u64 << 53) as f64 };
        for i in 0..n1 + 2 * NG { for j in NG..NG + n2 { let (r, th) = self.rth(i, j); let q = rho(r, th); let g = *self.geom(i, j); let u = kappa * q.powf(gam) / (gam - 1.0) / peak;
            let mut ut3 = 0.0; let mut ut1 = 0.0;
            if q > 0.0 { let (s, c) = th.sin_cos(); let dd = r * r - 2.0 * r + a * a; let aa = (r * r + a * a).powi(2) - dd * a * a * s * s; let ss = r * r + a * a * c * c; let e = ss * ss * dd / (aa * aa * s * s);
                let up1 = ((-1.0 + (1.0 + 4.0 * l * l * e).sqrt()) / 2.0).sqrt(); let up = 2.0 * a * r * (1.0 + up1 * up1).sqrt() / (aa * ss * dd).sqrt() + (ss / aa).sqrt() * up1 / s;
                let (gtt, gtp, gpp) = (g.c[0], g.c[2], g.c[6]); let ut = (-gtp * up - ((gtp * up).powi(2) - gtt * (gpp * up * up + 1.0)).sqrt()) / gtt; ut3 = up; ut1 = g.alpha * g.alpha * ut * g.i[1]; }
            for k in 0..n3 { let f = if n3 > 8 || t.noise < 0.0 { 1.0 + t.noise.abs() * (rnd() - 0.5) } else { 1.0 + t.noise * (0.0) }; for (m, x) in [q / peak, u * f, ut1, 0.0, ut3, 0.0, 0.0, 0.0].into_iter().enumerate() { self.set(i, j, k, m, x); } } } }
        if n3 <= 8 && t.noise > 0.0 { for i in 0..n1 + 2 * NG { for j in NG..NG + n2 { let f = 1.0 + t.noise * (rnd() - 0.5); for k in 0..n3 { let o = self.p.o(i, j, 1, k + NG); self.p.d[o] *= f; } } } }
        if t.beta > 0.0 {
            let rho2 = |r: f64, th: f64| rho(r, th) / peak; let rin = t.rin; let mad = t.mad;
            let pot = move |r: f64, th: f64| { let q = rho2(r, th); if mad { (q * (r / rin).powi(3) * th.sin().powi(3) * (-r / 400.0).exp() - 0.2).max(0.0) } else { (q - 0.2).max(0.0) } };
            self.potential(&pot);
            // scale so that (greatest gas pressure) / (greatest field pressure) = beta
            let (mut pm, mut bm) = (0.0f64, 0.0f64); for i in 0..n1 { for j in 0..n2 { let (p, m) = self.cell(i, j, 0); let s = crate::gas::state(self.geom(i + NG, j + NG), &p); pm = pm.max((gam - 1.0) * p[1].0[m]); bm = bm.max(0.5 * s.bsq.0[m]); } }
            let k = (pm / bm / t.beta).sqrt(); for i in 0..n1 + 2 * NG { for j in NG..NG + n2 { for q in 5..8 { let o = self.p.o(i, j, q, NG); for x in 0..n3 { self.p.d[o + x] *= k; } } } }
        }
        self.settle();
    }
    /// Smooth fall from far away that passes the speed of sound at rs (Michel), optionally along a radial field.
    pub fn bondi(&mut self, rs: f64, mdot: f64, sigma: f64) {
        let gam = self.s.gam; let [n1, n2, n3] = self.s.n; let n = 1.0 / (gam - 1.0); assert!(self.s.a == 0.0);
        let u = (1.0 / (2.0 * rs)).sqrt(); let vv = (u * u / (1.0 - 3.0 * u * u)).sqrt(); let t = n * vv * vv / ((n + 1.0) * (1.0 - n * vv * vv)); let c1 = t.powf(n) * u * rs * rs; let c2 = (1.0 + (1.0 + n) * t).powi(2) * (1.0 - 2.0 / rs + u * u);
        let f = |t: f64, r: f64| (1.0 + (1.0 + n) * t).powi(2) * (1.0 - 2.0 / r + (c1 / (r * r * t.powf(n))).powi(2)) - c2;
        for i in 0..n1 + 2 * NG { let r = self.radius[i];
            // the branch that is supersonic inside rs: the smaller temperature there, the larger outside
            let tm = { let mut best = (1e300, 0.0); for k in 0..4000 { let t = 1e-6 * 10f64.powf(k as f64 / 4000.0 * 7.0); let y = f(t, r); if y < best.0 { best = (y, t); } } best.1 };
            let (mut lo, mut hi) = if r < rs { (tm * 1e-4, tm) } else { (tm, tm * 1e4) }; let sl = f(lo, r) > 0.0; for _ in 0..200 { let m = (lo * hi).sqrt(); if (f(m, r) > 0.0) == sl { lo = m; } else { hi = m; } } let temp = (lo * hi).sqrt();
            let ur = -c1 / (r * r * temp.powf(n)); let dens = temp.powf(n) * mdot; let en = dens * temp * n;
            for j in NG..NG + n2 { let g = *self.geom(i, j); // u^t in these coordinates, from the length of the velocity
                let ur1 = ur / r; let (qa, qb, qc) = (g.c[0], 2.0 * g.c[1] * ur1, g.c[3] * ur1 * ur1 + 1.0); let ut = (-qb - (qb * qb - 4.0 * qa * qc).sqrt()) / (2.0 * qa);
                for k in 0..n3 { for (m, x) in [dens, en, ur1 + g.alpha * g.alpha * ut * g.i[1], 0.0, 0.0, 0.0, 0.0, 0.0].into_iter().enumerate() { self.set(i, j, k, m, x); } } } }
        if sigma > 0.0 { // B^r ∝ 1/r²: b²/rho = sigma at the horizon
            self.potential(&|_r, th| 1.0 - th.cos()); let ih = (0..n1).min_by(|&x, &y| (self.radius[x + NG] - 2.0).abs().total_cmp(&(self.radius[y + NG] - 2.0).abs())).unwrap(); let (p, m) = self.cell(ih, n2 / 2, 0); let s = crate::gas::state(self.geom(ih + NG, n2 / 2 + NG), &p); let k = (sigma * p[0].0[m] / s.bsq.0[m]).sqrt();
            for x in self.p.d.chunks_mut(self.p.nk * 8) { for y in x[5 * self.p.nk..].iter_mut() { *y *= k; } } }
        let mut f = self.p.clone(); self.wrap(&mut f, n2, n3); self.p = f;
    }
}
