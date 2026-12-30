//! grmhd: magnetised gas falling into a spinning black hole, G = M = c = 1.
//!
//! Finite volumes in Kerr-Schild coordinates (metric.rs), the conserved numbers and
//! the way back (gas.rs), WENO5-Z reconstruction, HLL fluxes, Toth's flux-interpolated
//! constrained transport (the field stays divergence-free to rounding), midpoint steps.
//! The scheme is the one of HARM (Gammie, McKinney & Toth 2003) and its descendants.
//!
//! Two things keep it affordable on four cores:
//!  * SHELLS. The step allowed by light crossing a cell grows with radius, so shells of
//!    the grid step at 1, 2, 4 … times the innermost step. Outer first, inner ones read
//!    it interpolated in time, and what crossed the seam is then corrected to what the
//!    finer steps saw: mass, energy, momentum and field are conserved across a seam.
//!  * POLES. Cells next to the axis are thin slivers. There, groups of 2, 4, 8 … cells
//!    in phi act as one: the update of the gas is averaged over the group and the
//!    electric field is made linear along it, which leaves the field divergence-free.
pub mod gas; pub mod lane; pub mod metric; pub mod torus;
use gas::*; use lane::*; use metric::*; use rayon::prelude::*;
pub const NG: usize = 3;

#[derive(Clone, Debug)]
pub struct Setup { pub n: [usize; 3], pub a: f64, pub h: f64, pub rin: f64, pub rout: f64, pub gam: f64, pub cfl: f64, pub rho_floor: f64, pub sigma_max: f64, pub shells: bool, pub hold: bool, pub ripple: f64 }
impl Setup {
    /// `inside`: cells between the inner edge and the horizon
    pub fn kerr(n: [usize; 3], a: f64, rout: f64, inside: f64) -> Setup {
        let rh = horizon(a); let k = inside / n[0] as f64; let rin = (rh.ln() - k * rout.ln()) / (1.0 - k);
        Setup { n, a, h: 0.7, rin: rin.exp(), rout, gam: 13.0 / 9.0, cfl: 0.8, rho_floor: 1e-5, sigma_max: 30.0, shells: true, hold: false, ripple: 0.25 }
    }
}
#[derive(Clone)]
pub struct Field { pub d: Vec<f64>, pub off: usize, pub nj: usize, pub nk: usize, pub ps: usize }
#[derive(Clone, Copy)] struct Ptr(*mut f64); unsafe impl Send for Ptr {} unsafe impl Sync for Ptr {}
impl Ptr { #[inline(always)] fn at(&self, o: usize) -> *mut f64 { unsafe { self.0.add(o) } } }
impl Field {
    fn new(ni: usize, nj: usize, nk: usize, off: usize) -> Field { let ps = NV * nk; Field { d: vec![0.0; ni * nj * ps], off, nj, nk, ps } }
    #[inline(always)] pub fn o(&self, i: usize, j: usize, q: usize, k: usize) -> usize { ((i - self.off) * self.nj + j) * self.ps + q * self.nk + k }
    fn ptr(&self) -> Ptr { Ptr(self.d.as_ptr() as *mut f64) }
}
#[derive(Default, Clone)] struct Seam { f: Vec<f64>, e3: Vec<f64>, e2: Vec<f64> }
struct Shell { a: usize, b: usize, w: Field, h: Field, f: [Field; 3], e: [Field; 2], old: Field, new: Field, coarse: Seam, fine: Seam, r0: usize }
pub struct Sim { pub s: Setup, pub c: Coords, pub p: Field, pub dx: [f64; 3], pub t: f64, pub dt0: f64, pub steps: u64, pub fails: u64, pub floored: u64,
    pub nt: [usize; 3], g0: Vec<Geom>, g1: Vec<Geom>, g2: Vec<Geom>, dg: Vec<[[f64; 7]; 2]>, sh: Vec<Shell>, pub group: Vec<usize>, pub radius: Vec<f64> }

#[inline(always)] fn weno(a: V, b: V, c: V, d: V, e: V) -> V { // value at the right face of the cell holding c
    let (p0, p1, p2) = ((2.0 * a - 7.0 * b + 11.0 * c) * (1.0 / 6.0), (5.0 * c - b + 2.0 * d) * (1.0 / 6.0), (2.0 * c + 5.0 * d - e) * (1.0 / 6.0));
    let sq = |x: V| x * x; const T: f64 = 13.0 / 12.0;
    let b0 = T * sq(a - 2.0 * b + c) + 0.25 * sq(a - 4.0 * b + 3.0 * c); let b1 = T * sq(b - 2.0 * c + d) + 0.25 * sq(b - d); let b2 = T * sq(c - 2.0 * d + e) + 0.25 * sq(3.0 * c - 4.0 * d + e);
    // Borges et al. 2008 weights, g (1 + (t/b)^2), multiplied through by every b^2 so there is one division, not four
    let t2 = sq(b0 - b2); let (c0, c1, c2) = (sq(b0 + 1e-40), sq(b1 + 1e-40), sq(b2 + 1e-40));
    let (w0, w1, w2) = (0.1 * (c0 + t2) * c1 * c2, 0.6 * (c1 + t2) * c0 * c2, 0.3 * (c2 + t2) * c0 * c1);
    (w0 * p0 + w1 * p1 + w2 * p2) / (w0 + w1 + w2)
}
/// Both states at the face between cells m1 and 0 of six neighbours.
#[inline(always)] fn faces(x: [V; 6], positive: bool) -> (V, V) {
    let (mut l, mut r) = (weno(x[0], x[1], x[2], x[3], x[4]), weno(x[5], x[4], x[3], x[2], x[1]));
    if positive { l = sel(&l.lt(0.1 * x[2]), x[2], l); r = sel(&r.lt(0.1 * x[3]), x[3], r); }
    (l, r)
}

impl Sim {
    pub fn new(s: Setup) -> Sim {
        let [n1, n2, n3] = s.n; assert!(n3 % L == 0 && n3 >= L);
        let c = Coords { a: s.a, h: s.h }; let dx = [(s.rout / s.rin).ln() / n1 as f64, 1.0 / n2 as f64, 2.0 * std::f64::consts::PI / n3 as f64];
        let nt = [n1 + 2 * NG, n2 + 2 * NG, n3 + 2 * NG]; let x0 = s.rin.ln();
        let (mut g0, mut g1, mut g2, mut dg) = (vec![], vec![], vec![], vec![]);
        for i in 0..=nt[0] { for j in 0..=nt[1] {
            let (x1, x2) = (x0 + (i as f64 - NG as f64) * dx[0], (j as f64 - NG as f64) * dx[1]); let (y1, y2) = (x1 + 0.5 * dx[0], x2 + 0.5 * dx[1]);
            g0.push(c.geom(y1, y2)); g1.push(c.geom(x1, y2)); g2.push(c.geom(y1, x2)); dg.push(c.dgeom(y1, y2));
        } }
        let gi = |i: usize, j: usize| i * (nt[1] + 1) + j;
        // groups in phi near the axis
        let group: Vec<usize> = (0..nt[1]).map(|j| { if n3 <= L { return 1; } let jj = j.clamp(NG, NG + n2 - 1); let x2 = (jj as f64 - NG as f64 + 0.5) * dx[1]; let (w, z) = (c.theta(x2).sin() * dx[2], c.dtheta(x2) * dx[1]);
            let mut g = 1; while (g as f64) * w < 0.45 * z && g * 2 <= n3 / 4 && n3 % (g * 2) == 0 { g *= 2; } g }).collect();
        // step limit of every column of cells, from light crossing time
        let dts: Vec<f64> = (0..nt[0]).map(|i| (NG..NG + n2).map(|j| { let g = &g0[gi(i, j)]; let m = if n3 <= L { 0.0 } else { light(g, 2) / (dx[2] * group[j] as f64) }; s.cfl / (light(g, 0) / dx[0] + light(g, 1) / dx[1] + m) }).fold(1e9, f64::min)).collect();
        let dt0 = (NG..NG + n1).map(|i| dts[i]).fold(1e9, f64::min);
        let mut cut = vec![NG];
        if s.shells { let mut m = 2.0; loop { let last = (NG..NG + n1).rev().take_while(|&i| dts[i] >= m * dt0).last(); match last { Some(i) if i >= cut[cut.len() - 1] + 7 && NG + n1 >= i + 7 => { cut.push(i); m *= 2.0; } _ => break } } }
        cut.push(NG + n1);
        let mut sh = vec![];
        for l in 0..cut.len() - 1 {
            let (a, b) = (cut[l], cut[l + 1]); let r0 = if l == 0 { a } else { a - 3 }; let off = r0 - 3; let ni = b + 3 - off;
            let f = || Field::new(ni, nt[1], n3 + 2, off); let sm = || Seam { f: vec![0.0; 5 * n2 * n3], e3: vec![0.0; (n2 + 1) * n3], e2: vec![0.0; n2 * (n3 + 1)] };
            sh.push(Shell { a, b, r0, w: Field::new(ni, nt[1], nt[2], off), h: Field::new(ni, nt[1], nt[2], off), f: [f(), f(), f()], e: [f(), f()], old: Field::new(3, nt[1], nt[2], a), new: Field::new(3, nt[1], nt[2], a), coarse: sm(), fine: sm() });
        }
        let radius = (0..nt[0]).map(|i| (x0 + (i as f64 - NG as f64 + 0.5) * dx[0]).exp()).collect();
        Sim { p: Field::new(nt[0], nt[1], nt[2], 0), c, dx, t: 0.0, dt0, steps: 0, fails: 0, floored: 0, nt, g0, g1, g2, dg, sh, group, radius, s }
    }
    #[inline(always)] pub fn gi(&self, i: usize, j: usize) -> usize { i * (self.nt[1] + 1) + j }
    pub fn geom(&self, i: usize, j: usize) -> &Geom { &self.g0[self.gi(i, j)] }
    pub fn shells(&self) -> Vec<(f64, f64)> { self.sh.iter().map(|s| (self.radius[s.a], self.radius[s.b - 1])).collect() }
    /// Length of one whole step (all shells back at the same time).
    pub fn big(&self) -> f64 { self.dt0 * (1u64 << (self.sh.len() - 1)) as f64 }
    pub fn step(&mut self) { let mut sh = std::mem::take(&mut self.sh); let top = sh.len() - 1; let t = self.t; self.shell(&mut sh, top, t, 0.0); self.sh = sh; self.t += self.big(); self.steps += 1; if self.s.ripple > 0.0 { self.comb(self.s.ripple); } }
    /// Field patterns only two or three cells long in phi are all but invisible to the way the field is stepped
    /// (each cell takes the mean of its two edges), so they neither move nor fade, and round a hole without spin they
    /// grew. This takes the share `k` of the shortest out at each whole step, 1/8 of that at four cells and 1/300 at
    /// eight. All three parts of the field get the same treatment everywhere, so none of its lines is cut.
    fn comb(&mut self, k: f64) {
        let [n1, n2, n3] = self.s.n; if n3 < 8 { return; } let pp = self.p.ptr(); let me = &*self;
        (0..n1 * n2).into_par_iter().with_min_len(16).for_each(|m| { let (i, j) = (m / n2 + NG, m % n2 + NG); let mut x = [0.0f64; 128];
            for q in 5..8 { let o = me.p.o(i, j, q, NG); for z in 0..n3 { x[z] = unsafe { *pp.at(o + z) }; }
                for z in 0..n3 { let at = |d: usize| x[(z + n3 + d - 3) % n3]; let six = 20.0 * at(3) - 15.0 * (at(2) + at(4)) + 6.0 * (at(1) + at(5)) - (at(0) + at(6)); unsafe { *pp.at(o + z) = x[z] - k / 64.0 * six; } } } });
    }

    fn shell(&mut self, sh: &mut Vec<Shell>, l: usize, t: f64, frac: f64) {
        let dt = self.dt0 * (1u64 << l) as f64; let top = l == sh.len() - 1;
        let (lo, hi) = sh.split_at_mut(l + 1); let me = &mut lo[l]; let outer = hi.first();
        let from = if l == 0 { me.a } else { me.w.off }; copy(&self.p, &mut me.w, from, me.b);
        self.ghosts(me, false, l == 0, top, outer, frac);
        if l > 0 { copy(&self.p, &mut me.old, me.a, me.a + 3); }
        // half a step, over three extra columns inside so the second half needs no guess there
        self.advance(me, 0, me.r0, me.b, 0.5 * dt); self.ghosts(me, true, l == 0, top, outer, frac + 0.25);
        self.advance(me, 1, me.a, me.b, dt);
        let bad = self.repair(me.a, me.b, me); self.fails += bad;
        if l > 0 { copy(&self.p, &mut me.new, me.a, me.a + 3); self.keep(me, me.a, 1.0, true); }
        if let Some(o) = hi.first_mut() { self.keep_fine(me, o); }
        if l > 0 {
            sh[l].fine.f.fill(0.0); sh[l].fine.e3.fill(0.0); sh[l].fine.e2.fill(0.0);
            self.shell(sh, l - 1, t, 0.0); self.shell(sh, l - 1, t + 0.5 * dt, 0.5);
            self.reflux(&mut sh[l], dt);
        }
    }
    /// What passed face `at` in the big step, kept for the correction.
    fn keep(&self, me: &mut Shell, at: usize, wt: f64, _c: bool) { let mut s = std::mem::take(&mut me.coarse); s.f.fill(0.0); s.e3.fill(0.0); s.e2.fill(0.0); self.gather(me, at, wt, &mut s); me.coarse = s; }
    fn keep_fine(&self, me: &Shell, o: &mut Shell) { self.gather(me, me.b, 0.5, &mut o.fine); }
    fn gather(&self, me: &Shell, at: usize, wt: f64, s: &mut Seam) {
        let [_, n2, n3] = self.s.n; let (f, e) = (&me.f[0], &me.e[0]);
        for j in 0..n2 { for q in 0..5 { let o = f.o(at, j + NG, q, 1); for k in 0..n3 { s.f[(q * n2 + j) * n3 + k] += wt * f.d[o + k]; } } let o = e.o(at, j + NG, 1, 0); for k in 0..=n3 { s.e2[j * (n3 + 1) + k] += wt * e.d[o + k]; } }
        for j in 0..=n2 { let o = e.o(at, j + NG, 2, 1); for k in 0..n3 { s.e3[j * n3 + k] += wt * e.d[o + k]; } }
    }
    fn reflux(&mut self, me: &mut Shell, dt: f64) {
        let [_, n2, n3] = self.s.n; let i = me.a; let dx = self.dx; let gam = self.s.gam;
        let d3 = |j: usize, k: usize| me.fine.e3[j * n3 + k] - me.coarse.e3[j * n3 + k]; let d2 = |j: usize, k: usize| me.fine.e2[j * (n3 + 1) + k] - me.coarse.e2[j * (n3 + 1) + k];
        for jj in 0..n2 { let j = jj + NG; let g = *self.geom(i, j); let gr = self.group[j];
            let mut du = vec![0.0; NV * n3];
            for q in 0..5 { for k in 0..n3 { du[q * n3 + k] = dt / dx[0] * (me.fine.f[(q * n2 + jj) * n3 + k] - me.coarse.f[(q * n2 + jj) * n3 + k]); }
                if gr > 1 { for c in du[q * n3..(q + 1) * n3].chunks_mut(gr) { let m = c.iter().sum::<f64>() / gr as f64; c.fill(m); } } }
            for k in 0..n3 {
                du[5 * n3 + k] = -dt * (-0.5 * (d3(jj + 1, k) - d3(jj, k)) / dx[1] + 0.5 * (d2(jj, k + 1) - d2(jj, k)) / dx[2]);
                du[6 * n3 + k] = dt / dx[0] * 0.5 * (d3(jj, k) + d3(jj + 1, k)); du[7 * n3 + k] = -dt / dx[0] * 0.5 * (d2(jj, k) + d2(jj, k + 1));
            }
            for k in (0..n3).step_by(L) { unsafe {
                let mut p: P = [v(0.0); NV]; for q in 0..NV { p[q] = V::load(self.p.d.as_ptr().add(self.p.o(i, j, q, k + NG))); }
                let s = state(&g, &p); let mut u = flux(&g, &p, &s, 0, gam); for q in 0..NV { u[q] = u[q] + V::load(du.as_ptr().add(q * n3 + k)); }
                let (mut n, bad) = invert(&g, &u, &p, gam); for q in 0..5 { n[q] = sel(&bad, p[q], n[q]); }
                let (n, _) = self.floors(&g, self.radius[i], n); let pp = self.p.ptr(); for q in 0..NV { n[q].store(pp.at(self.p.o(i, j, q, k + NG))); }
            } }
        }
    }
    /// Fill the cells round a shell's working copy: its neighbours in time, the hole, the far edge, the axis, phi.
    fn ghosts(&self, me: &mut Shell, half: bool, inner: bool, top: bool, outer: Option<&Shell>, frac: f64) {
        let [_, n2, n3] = self.s.n; let (a, b) = (me.a, me.b); let f = if half { &mut me.h } else { &mut me.w }; let ps = f.ps; let nk = f.nk;
        if let Some(o) = outer { for g in 0..3 { for j in 0..self.nt[1] { let (x, y) = (f.o(b + g, j, 0, 0), o.old.o(b + g, j, 0, 0)); for q in 0..ps { f.d[x + q] = (1.0 - frac) * o.old.d[y + q] + frac * o.new.d[y + q]; } } } }
        for (yes, from, dir) in [(inner, a, -1i64), (top, b - 1, 1)] { if !yes { continue; }
            for g in 1..=3 { let i = (from as i64 + dir * g) as usize; for j in 0..self.nt[1] {
                let (x, y) = (f.o(i, j, 0, 0), f.o(from, j, 0, 0));
                if self.s.hold { let z = self.p.o(i, j, 0, 0); for q in 0..ps { f.d[x + q] = self.p.d[z + q]; } continue; }
                let gg = *self.geom(i, j); let sc = self.geom(from, j).g / gg.g;
                for q in 0..NV { let s = if q >= 5 { sc } else { 1.0 }; for k in 0..nk { f.d[x + q * nk + k] = f.d[y + q * nk + k] * s; } }
                // nothing may enter the grid from outside it
                for k in 0..nk { let at = |q: usize| f.d[x + q * nk + k]; let (p1, p2, p3) = (at(2), at(3), at(4)); let c = &gg.c;
                    let qq = p1 * p1 * c[3] + p2 * p2 * c[5] + p3 * p3 * c[6] + 2.0 * p1 * p3 * c[4]; let ga = (1.0 + qq).sqrt(); let u1 = p1 - ga * gg.alpha * gg.i[1];
                    if u1 * dir as f64 >= 0.0 { continue; }
                    let be = gg.alpha * gg.alpha * gg.i[1]; let (v2, v3) = (p2 / ga, p3 / ga); let v1 = be / gg.alpha; // u^1 = 0
                    let vsq = (v1 * v1 * c[3] + v2 * v2 * c[5] + v3 * v3 * c[6] + 2.0 * v1 * v3 * c[4]).min(0.99); let ga = 1.0 / (1.0 - vsq).sqrt();
                    f.d[x + 2 * nk + k] = v1 * ga; f.d[x + 3 * nk + k] = v2 * ga; f.d[x + 4 * nk + k] = v3 * ga; }
            } } }
        self.wrap(f, n2, n3);
    }
    fn wrap(&self, f: &mut Field, n2: usize, n3: usize) {
        let ni = f.d.len() / (f.ps * f.nj); let (off, nk) = (f.off, f.nk);
        f.d.par_chunks_mut(f.ps * f.nj).enumerate().for_each(|(ii, d)| { let _ = (off, ii, ni); let ps = NV * nk;
            for (dst, src) in (0..NG).flat_map(|g| [(NG - 1 - g, NG + g), (NG + n2 + g, NG + n2 - 1 - g)]) { for q in 0..NV { let s = if q == 3 || q == 6 { -1.0 } else { 1.0 };
                for k in 0..n3 { d[dst * ps + q * nk + NG + k] = s * d[src * ps + q * nk + NG + (k + n3 / 2) % n3]; } } }
            for j in 0..n2 + 2 * NG { for q in 0..NV { let o = j * ps + q * nk; for g in 0..NG { d[o + g] = d[o + n3 + g]; d[o + NG + n3 + g] = d[o + NG + g]; } } }
        });
    }
    /// From the working copy at the start of the step, with what flows in state `src` (0 start, 1 middle), columns r0..r1.
    fn advance(&self, me: &mut Shell, stage: usize, r0: usize, r1: usize, dt: f64) {
        let [_, n2, n3] = self.s.n; let gam = self.s.gam; let dx = self.dx; let nj = self.nt[1];
        let src = if stage == 0 { &me.w } else { &me.h };
        let sp = src.ptr(); let ps = src.ps; let str1 = src.nj * ps; let nk = src.nk;
        let fp = [me.f[0].ptr(), me.f[1].ptr(), me.f[2].ptr()]; let ff = &me.f[0]; let fnk = n3 + 2;
        let solve = |g: &Geom, d: usize, base: usize, st: usize, out: Ptr, oo: usize, oq: usize| unsafe {
            let mut l: P = [v(0.0); NV]; let mut r = l;
            for q in 0..NV { let o = base + q * nk; let x = [V::load(sp.at(o - 3 * st)), V::load(sp.at(o - 2 * st)), V::load(sp.at(o - st)), V::load(sp.at(o)), V::load(sp.at(o + st)), V::load(sp.at(o + 2 * st))]; let (a, b) = faces(x, q < 2); l[q] = a; r[q] = b; }
            let (sl, sr) = (state(g, &l), state(g, &r));
            let (lp, lm) = speeds(g, &l, &sl, d, gam); let (rp, rm) = speeds(g, &r, &sr, d, gam); let z = v(0.0);
            let cp = lp.max(rp).max(z); let cm = (-lm.min(rm)).max(z); let ic = 1.0 / (cp + cm);
            let (fl, fr, ul, ur) = (flux(g, &l, &sl, d, gam), flux(g, &r, &sr, d, gam), flux(g, &l, &sl, 0, gam), flux(g, &r, &sr, 0, gam));
            for q in 0..NV { ((cp * fl[q] + cm * fr[q] - cp * cm * (ur[q] - ul[q])) * ic).store(out.at(oo + q * oq)); }
            (cp * ic).store(out.at(oo + (4 + d) * oq)); // the field's own component has no flux here; its place keeps how much of the signal goes outward
        };
        // fluxes through the three kinds of face
        (0..(r1 + 2 - r0) * (n2 + 1)).into_par_iter().with_min_len(4).for_each(|m| { let (i, jj) = (r0 - 1 + m / (n2 + 1), m % (n2 + 1));
            let j = jj + NG; let g = self.gi(i, j);
            for k in (0..n3).step_by(L) { let b = src.o(i, j, 0, k + NG);
                if jj < n2 && i >= r0 { solve(&self.g1[g], 1, b, str1, fp[0], ff.o(i, j, 0, k + 1), fnk); }
                if jj > 0 && jj < n2 { solve(&self.g2[g], 2, b, ps, fp[1], ff.o(i, j, 0, k + 1), fnk); }
                else { for q in 0..NV { unsafe { v(0.0).store(fp[1].at(ff.o(i, j, q, k + 1))); } } }
                if jj < n2 { solve(&self.g0[g], 3, b, 1, fp[2], ff.o(i, j, 0, k + 1), fnk); }
            }
            for f in &fp { for q in 0..NV { let o = ff.o(i, j, q, 0); unsafe { *f.at(o) = *f.at(o + n3); *f.at(o + n3 + 1) = *f.at(o + 1); } } }
        });
        // electric field in the middle of every cell, for the edges below
        let cp = me.e[1].ptr();
        (0..(r1 + 2 - r0) * n2).into_par_iter().with_min_len(4).for_each(|m| unsafe { let (i, j) = (r0 - 1 + m / n2, m % n2 + NG); let g = &self.g0[self.gi(i, j)];
            for k in (0..n3).step_by(L) { let b = src.o(i, j, 0, k + NG); let mut p: P = [v(0.0); NV]; for q in 0..NV { p[q] = V::load(sp.at(b + q * nk)); } let s = state(g, &p); let (u, h) = (&s.u, &s.b);
                for (q, x) in [h[3] * u[2] - h[2] * u[3], h[3] * u[1] - h[1] * u[3], h[2] * u[1] - h[1] * u[2]].into_iter().enumerate() { (x * g.g).store(cp.at(ff.o(i, j, q, k + 1))); } }
            for q in 0..3 { let o = ff.o(i, j, q, 0); *cp.at(o) = *cp.at(o + n3); *cp.at(o + n3 + 1) = *cp.at(o + 1); }
        });
        // Electric field on the edges, from the fluxes round each edge, leaning on the side the gas and the waves come from
        // (Gardiner & Stone 2005, with the weights of the wave fan as in Londrillo & Del Zanna 2004). A plain mean of the
        // four takes a share from downstream, which lets noise climb out of the hole.
        // fa: through the two faces crossed going along a, at b-1 and b; ma: the mass flux there; wa: the share of the waves
        // there that run toward +a. fb, mb, wb likewise. c[a][b]: cell middles.
        #[inline(always)] fn edge(fa: [f64; 2], ma: [f64; 2], wa: [f64; 2], fb: [f64; 2], mb: [f64; 2], wb: [f64; 2], c: [[f64; 2]; 2]) -> f64 {
            let up = |m: f64| if m > 0.0 { 0usize } else { 1 }; let (c0, c1, d0, d1) = (up(ma[0]), up(ma[1]), up(mb[0]), up(mb[1])); let (x, y) = (0.5 * (wa[0] + wa[1]), 0.5 * (wb[0] + wb[1]));
            0.5 * (y * (fa[0] + fb[c0] - c[c0][0]) + (1.0 - y) * (fa[1] + fb[c1] - c[c1][1]) + x * (fb[0] + fa[d0] - c[0][d0]) + (1.0 - x) * (fb[1] + fa[d1] - c[1][d1]))
        }
        let ep = me.e[0].ptr();
        (0..(r1 + 2 - r0) * (n2 + 1)).into_par_iter().with_min_len(4).for_each(|m| unsafe { let (i, jj) = (r0 - 1 + m / (n2 + 1), m % (n2 + 1));
            let j = jj + NG; let at = |d: usize, i: usize, j: usize, q: usize, k: usize| *fp[d].at(ff.o(i, j, q, k)); let ce = |i: usize, j: usize, q: usize, k: usize| *cp.at(ff.o(i, j, q, k)); let axis = jj == 0 || jj == n2;
            let (gl, gj) = (self.group[if jj > 0 { j - 1 } else { j }], self.group[if jj < n2 { j } else { j - 1 }]); let gc = gl.max(gj);
            let o1 = ff.o(i, j, 0, 0); let o2 = ff.o(i, j, 1, 0); let o3 = ff.o(i, j, 2, 0);
            for k in 1..=n3 + 1 { // edge k sits between cells k-1 and k (cells are 1..=n3)
                *ep.at(o1 + k - 1) = if axis { 0.0 } else { edge([at(1, i, j, 7, k - 1), at(1, i, j, 7, k)], [at(1, i, j, 0, k - 1), at(1, i, j, 0, k)], [at(1, i, j, 6, k - 1), at(1, i, j, 6, k)], [-at(2, i, j - 1, 6, k), -at(2, i, j, 6, k)], [at(2, i, j - 1, 0, k), at(2, i, j, 0, k)], [at(2, i, j - 1, 7, k), at(2, i, j, 7, k)], [[ce(i, j - 1, 0, k - 1), ce(i, j - 1, 0, k)], [ce(i, j, 0, k - 1), ce(i, j, 0, k)]]) };
                if i >= r0 && jj < n2 { *ep.at(o2 + k - 1) = -edge([at(0, i, j, 7, k - 1), at(0, i, j, 7, k)], [at(0, i, j, 0, k - 1), at(0, i, j, 0, k)], [at(0, i, j, 5, k - 1), at(0, i, j, 5, k)], [-at(2, i - 1, j, 5, k), -at(2, i, j, 5, k)], [at(2, i - 1, j, 0, k), at(2, i, j, 0, k)], [at(2, i - 1, j, 7, k), at(2, i, j, 7, k)], [[ce(i - 1, j, 1, k - 1), ce(i - 1, j, 1, k)], [ce(i, j, 1, k - 1), ce(i, j, 1, k)]]); }
            }
            if i >= r0 { for k in 1..=n3 { *ep.at(o3 + k) = if axis { 0.0 } else { edge([at(0, i, j - 1, 6, k), at(0, i, j, 6, k)], [at(0, i, j - 1, 0, k), at(0, i, j, 0, k)], [at(0, i, j - 1, 5, k), at(0, i, j, 5, k)], [-at(1, i - 1, j, 5, k), -at(1, i, j, 5, k)], [at(1, i - 1, j, 0, k), at(1, i, j, 0, k)], [at(1, i - 1, j, 6, k), at(1, i, j, 6, k)], [[ce(i - 1, j - 1, 2, k), ce(i - 1, j, 2, k)], [ce(i, j - 1, 2, k), ce(i, j, 2, k)]]) }; } }
            // near the axis: one value, or a straight line, per group
            let line = |o: usize, g: usize| { if g > 1 { for c in (0..n3).step_by(g) { let (x, y) = (*ep.at(o + c), *ep.at(o + c + g)); for m in 1..g { *ep.at(o + c + m) = x + (y - x) * m as f64 / g as f64; } } } };
            line(o1, gc); if i >= r0 && jj < n2 { line(o2, gj); }
            if i >= r0 && gc > 1 { for c in (0..n3).step_by(gc) { let mut m = 0.0; for x in 0..gc { m += *ep.at(o3 + 1 + c + x); } m /= gc as f64; for x in 0..gc { *ep.at(o3 + 1 + c + x) = m; } } }
        });
        // the update
        let wp = me.w.ptr(); let dst = if stage == 0 { me.h.ptr() } else { self.p.ptr() }; let bad = std::sync::atomic::AtomicU64::new(0);
        (0..(r1 - r0) * n2).into_par_iter().with_min_len(4).for_each(|m| unsafe { let (i, jj) = (r0 + m / n2, m % n2);
            let j = jj + NG; let g = &self.g0[self.gi(i, j)]; let dg = &self.dg[self.gi(i, j)]; let gr = self.group[j]; let at = |d: usize, i: usize, j: usize, q: usize, k: usize| *fp[d].at(ff.o(i, j, q, k)); let e = |i: usize, j: usize, q: usize, k: usize| *ep.at(ff.o(i, j, q, k));
            let mut du = [[0.0f64; 128]; NV]; assert!(n3 <= 128);
            for q in 0..5 { for k in 0..n3 { du[q][k] = -dt * ((at(0, i + 1, j, q, k + 1) - at(0, i, j, q, k + 1)) / dx[0] + (at(1, i, j + 1, q, k + 1) - at(1, i, j, q, k + 1)) / dx[1] + (at(2, i, j, q, k + 2) - at(2, i, j, q, k + 1)) / dx[2]); } }
            for k in 0..n3 { // Toth: fluxes of the field rebuilt from the edges
                let e3 = |i: usize, j: usize| e(i, j, 2, k + 1); let e2 = |i: usize, k: usize| e(i, j, 1, k); let e1 = |j: usize, k: usize| e(i, j, 0, k);
                du[5][k] = -dt * (-0.5 * (e3(i, j + 1) + e3(i + 1, j + 1) - e3(i, j) - e3(i + 1, j)) / dx[1] + 0.5 * (e2(i, k + 1) + e2(i + 1, k + 1) - e2(i, k) - e2(i + 1, k)) / dx[2]);
                du[6][k] = -dt * (0.5 * (e3(i + 1, j) + e3(i + 1, j + 1) - e3(i, j) - e3(i, j + 1)) / dx[0] - 0.5 * (e1(j, k + 1) + e1(j + 1, k + 1) - e1(j, k) - e1(j + 1, k)) / dx[2]);
                du[7][k] = -dt * (-0.5 * (e2(i + 1, k) + e2(i + 1, k + 1) - e2(i, k) - e2(i, k + 1)) / dx[0] + 0.5 * (e1(j + 1, k) + e1(j + 1, k + 1) - e1(j, k) - e1(j, k + 1)) / dx[1]);
            }
            for k in (0..n3).step_by(L) { // gravity and geometry, through the stress of the gas
                let b = src.o(i, j, 0, k + NG); let mut p: P = [v(0.0); NV]; for q in 0..NV { p[q] = V::load(sp.at(b + q * nk)); }
                let s = state(g, &p); let pr = p[1] * (gam - 1.0); let w = p[0] + p[1] + pr + s.bsq; let pt = pr + 0.5 * s.bsq; let (u, h) = (&s.u, &s.b);
                let t = |m: usize, n: usize| w * u[m] * u[n] - h[m] * h[n]; let tt = [t(0, 0), 2.0 * t(0, 1), 2.0 * t(0, 3), t(1, 1), 2.0 * t(1, 3), t(2, 2), t(3, 3)];
                // the pressure part uses the same face areas the fluxes use, so even pressure pushes nothing
                let ar = [(self.g1[self.gi(i + 1, j)].g - self.g1[self.gi(i, j)].g) / dx[0], (self.g2[self.gi(i, j + 1)].g - self.g2[self.gi(i, j)].g) / dx[1]];
                for d in 0..2 { let mut x = v(0.0); for m in 0..7 { x = x + tt[m] * dg[d][m]; } let y = (x * (0.5 * g.g) + pt * ar[d]) * dt; for m in 0..L { du[2 + d][k + m] += y.0[m]; } }
            }
            if gr > 1 { for q in 0..5 { for c in du[q][..n3].chunks_mut(gr) { let m = c.iter().sum::<f64>() / gr as f64; c.fill(m); } } }
            for k in (0..n3).step_by(L) {
                let b = me.w.o(i, j, 0, k + NG); let mut p: P = [v(0.0); NV]; let mut gs = p; for q in 0..NV { p[q] = V::load(wp.at(b + q * nk)); gs[q] = V::load(sp.at(b + q * nk)); }
                let s = state(g, &p); let mut u = flux(g, &p, &s, 0, gam); for q in 0..NV { u[q] = u[q] + V::load(du[q].as_ptr().add(k)); }
                let (n, no) = invert(g, &u, &gs, gam); let (mut n, _) = self.floors(g, self.radius[i], n);
                let o = if stage == 0 { b } else { self.p.o(i, j, 0, k + NG) };
                if any(&no) { for m in 0..L { if no[m] { bad.fetch_add(1, std::sync::atomic::Ordering::Relaxed); for q in 0..5 { n[q].0[m] = p[q].0[m]; } if stage == 1 { n[0].0[m] = -n[0].0[m].abs(); } } } } // a minus sign marks it for repair()
                for q in 0..NV { n[q].store(dst.at(o + q * nk)); }
            }
        });
        let _ = nj;
    }
    /// Cells whose numbers had no solution take the mean of good neighbours; the field is kept.
    fn repair(&self, a: usize, b: usize, _me: &Shell) -> u64 {
        let [_, n2, n3] = self.s.n; let mut list = vec![]; for i in a..b { for j in 0..n2 { let o = self.p.o(i, j + NG, 0, NG); for k in 0..n3 { if self.p.d[o + k] < 0.0 { list.push((i, j, k)); } } } }
        let pp = self.p.ptr(); let mut fix = vec![];
        for &(i, j, k) in &list { let mut s = [0.0; 5]; let mut c = 0.0;
            for di in -1i64..=1 { for dj in -1i64..=1 { for dk in -1i64..=1 { let (x, y) = (i as i64 + di, j as i64 + dj); if x < a as i64 || x >= b as i64 || y < 0 || y >= n2 as i64 { continue; } let z = (k as i64 + dk).rem_euclid(n3 as i64) as usize;
                let o = self.p.o(x as usize, y as usize + NG, 0, z + NG); if self.p.d[o] < 0.0 { continue; } c += 1.0; for q in 0..5 { s[q] += self.p.d[o + q * self.p.nk]; } } } }
            fix.push((i, j, k, s, c)); }
        for (i, j, k, s, c) in fix { let o = self.p.o(i, j + NG, 0, k + NG); unsafe { if c > 0.0 { for q in 0..5 { *pp.at(o + q * self.p.nk) = s[q] / c; } } else { *pp.at(o) = (*pp.at(o)).abs(); } } }
        list.len() as u64
    }
    /// The least gas the method can carry. Where the field empties a region, gas is added at rest
    /// with respect to the coordinates' own observer; it is what fills the jet and the page says so.
    #[inline(always)] fn floors(&self, g: &Geom, r: f64, p: P) -> (P, bool) {
        let gam = self.s.gam; let s = state(g, &p); let rf = self.s.rho_floor * r.powf(-1.5); let uf = 0.01 * self.s.rho_floor * r.powf(-1.5 * gam);
        let rmin = (s.bsq * (1.0 / self.s.sigma_max)).max(v(rf)); let umin = (s.bsq * (0.02 / self.s.sigma_max)).max(v(uf));
        let (lr, lu) = (p[0].lt(rmin), p[1].lt(umin)); let mut o = p; let mut did = false;
        if any(&lr) || any(&lu) { did = true; let z = v(0.0);
            let add: P = [(rmin - p[0]).max(z), (umin - p[1]).max(z), z, z, z, z, z, z]; let sa = state(g, &add); let ua = flux(g, &add, &sa, 0, gam); let mut u = flux(g, &p, &s, 0, gam); for q in 0..5 { u[q] = u[q] + ua[q]; }
            let mut gs = p; gs[0] = p[0] + add[0]; gs[1] = p[1] + add[1]; let (n, bad) = invert(g, &u, &gs, gam);
            for q in 0..5 { let f = if q < 2 { p[q] + add[q] } else { p[q] }; o[q] = sel(&bad, f, n[q]); }
            o[0] = o[0].max(v(rf)); o[1] = o[1].max(v(uf));
        }
        const GMAX: f64 = 20.0; let ga = gamma_of(g, &o); let fast = v(GMAX).lt(ga);
        if any(&fast) { let k = ((GMAX * GMAX - 1.0) / (ga * ga - 1.0).max(v(1e-12))).sqrt(); for q in 2..5 { o[q] = sel(&fast, o[q] * k, o[q]); } }
        // no hotter than 50 times its rest energy
        o[1] = o[1].min(o[0] * 50.0 + 0.0); (o, did)
    }
    pub fn settle(&mut self) { let [n1, n2, n3] = self.s.n; let pp = self.p.ptr(); // floors over the whole grid
        for i in NG..NG + n1 { for j in NG..NG + n2 { let g = *self.geom(i, j); for k in (0..n3).step_by(L) { unsafe { let mut p: P = [v(0.0); NV]; for q in 0..NV { p[q] = V::load(pp.at(self.p.o(i, j, q, k + NG))); } let (n, _) = self.floors(&g, self.radius[i], p); for q in 0..NV { n[q].store(pp.at(self.p.o(i, j, q, k + NG))); } } } } }
        let mut f = std::mem::replace(&mut self.p, Field::new(1, 1, 1, 0)); self.wrap(&mut f, n2, n3); self.p = f; }
    pub fn cell(&self, i: usize, j: usize, k: usize) -> (P, usize) { let kk = k / L * L; let mut p: P = [v(0.0); NV]; for q in 0..NV { p[q] = unsafe { V::load(self.p.d.as_ptr().add(self.p.o(i + NG, j + NG, q, kk + NG))) }; } (p, k - kk) }

    /// Through the sphere at column i: mass inward, energy inward beyond its rest mass (below zero: the hole is a net source of power), angular momentum inward, |field|/2.
    pub fn through(&self, i: usize) -> [f64; 4] {
        let [_, n2, n3] = self.s.n; let gam = self.s.gam; let mut o = [0.0; 4]; let da = self.dx[1] * self.dx[2];
        for j in 0..n2 { let g = self.geom(i + NG, j + NG); for k in (0..n3).step_by(L) { let (p, _) = self.cell(i, j, k); let s = state(g, &p); let f = flux(g, &p, &s, 1, gam); for m in 0..L { o[0] -= f[0].0[m] * da; o[1] += f[1].0[m] * da; o[2] -= f[4].0[m] * da; o[3] += 0.5 * g.g * p[5].0[m].abs() * da; } } }
        o
    }
    /// Greatest divergence of the field at a corner, relative to field over cell size.
    pub fn div_b(&self) -> f64 {
        let [n1, n2, n3] = self.s.n; let mut worst: f64 = 0.0; let b = |i: usize, j: usize, k: usize, q: usize| self.geom(i, j).g * self.p.d[self.p.o(i, j, 4 + q, NG + k % n3)];
        for i in NG + 1..NG + n1 { for j in NG + 1..NG + n2 { for k in 0..n3 { let mut d = 0.0; let mut s = 0.0;
            for a in 0..2 { for c in 0..2 { let kk = [k + n3 - 1, k];
                let x = 0.25 * (b(i - a, j - c, kk[0], 1) + b(i - a, j - c, kk[1], 1)) / self.dx[0]; let y = 0.25 * (b(i - a, j - c, kk[0], 2) + b(i - a, j - c, kk[1], 2)) / self.dx[1]; let z = 0.25 * (b(i - a, j - c, kk[1], 3) - b(i - a, j - c, kk[0], 3)) / self.dx[2];
                d += (if a == 0 { x } else { -x }) + (if c == 0 { y } else { -y }) + z; s += x.abs() + y.abs() + z.abs(); } }
            if s > 1e-30 { worst = worst.max(d.abs() / s); } } } }
        worst
    }
}
fn copy(a: &Field, b: &mut Field, i0: usize, i1: usize) { let (x, y, n) = (a.o(i0, 0, 0, 0), b.o(i0, 0, 0, 0), (i1 - i0) * a.nj * a.ps); b.d[y..y + n].copy_from_slice(&a.d[x..x + n]); }
