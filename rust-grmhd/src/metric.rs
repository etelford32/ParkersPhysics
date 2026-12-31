//! Kerr spacetime in horizon-penetrating (Kerr-Schild) coordinates, G = M = c = 1,
//! on the grid x1 = ln r, x2 in [0,1] (theta = pi x2 + (1-h)/2 sin 2 pi x2), x3 = phi.
//! Everything is analytic, derivatives included.
#[derive(Clone, Copy, Debug, Default)]
pub struct Geom {
    /// g_tt g_t1 g_t3 g_11 g_13 g_22 g_33 (the others are zero)
    pub c: [f64; 7],
    /// g^tt g^t1 g^11 g^13 g^22 g^33 (the others are zero)
    pub i: [f64; 6],
    pub g: f64, pub alpha: f64,
}
#[derive(Clone, Copy, Debug)]
pub struct Coords { pub a: f64, pub h: f64 }
impl Coords {
    pub fn theta(&self, x2: f64) -> f64 { let p = std::f64::consts::PI; p * x2 + 0.5 * (1.0 - self.h) * (2.0 * p * x2).sin() }
    pub fn dtheta(&self, x2: f64) -> f64 { let p = std::f64::consts::PI; p * (1.0 + (1.0 - self.h) * (2.0 * p * x2).cos()) }
    pub fn geom(&self, x1: f64, x2: f64) -> Geom {
        let (a, r) = (self.a, x1.exp()); let th = self.theta(x2); let d = self.dtheta(x2);
        let (s, c) = th.sin_cos(); let s = if s.abs() < 1e-14 { 1e-14 } else { s }; let s2 = s * s;
        let sg = r * r + a * a * c * c; let f = 2.0 * r / sg; let dl = r * r - 2.0 * r + a * a;
        let c7 = [-1.0 + f, f * r, -a * f * s2, (1.0 + f) * r * r, -a * s2 * (1.0 + f) * r, sg * d * d, s2 * (sg + a * a * s2 * (1.0 + f))];
        let i6 = [-(1.0 + f), f / r, dl / sg / (r * r), a / sg / r, 1.0 / (sg * d * d), 1.0 / (sg * s2)];
        Geom { c: c7, i: i6, g: (sg * s * r * d).abs(), alpha: 1.0 / (1.0 + f).sqrt() }
    }
    /// d g / d x1 and d g / d x2, by Richardson-extrapolated central differences of the closed form
    pub fn dgeom(&self, x1: f64, x2: f64) -> [[f64; 7]; 2] {
        let mut o = [[0.0; 7]; 2];
        for d in 0..2 {
            let at = |e: f64| if d == 0 { self.geom(x1 + e, x2).c } else { self.geom(x1, x2 + e).c };
            let e = 1e-3; let (p1, m1, p2, m2) = (at(e), at(-e), at(2.0 * e), at(-2.0 * e));
            for k in 0..7 { o[d][k] = (8.0 * (p1[k] - m1[k]) - (p2[k] - m2[k])) / (12.0 * e); }
        }
        o
    }
}
pub fn horizon(a: f64) -> f64 { 1.0 + (1.0 - a * a).sqrt() }
/// How fast light moves along grid direction d (0..3), both ways: the step limit.
pub fn light(g: &Geom, d: usize) -> f64 {
    let (g0d, gdd) = match d { 0 => (g.i[1], g.i[2]), 1 => (0.0, g.i[4]), _ => (0.0, g.i[5]) };
    let q = (g0d * g0d - g.i[0] * gdd).max(0.0).sqrt();
    ((g0d + q) / g.i[0]).abs().max(((g0d - q) / g.i[0]).abs())
}
