//! Each test states what must come out and, where it can, a control that must not.
use grmhd::{gas::*, lane::*, metric::*, torus::Torus, Setup, Sim, NG};
fn setup(n: [usize; 3], a: f64, rout: f64, inside: f64) -> Setup { Setup::kerr(n, a, rout, inside) }
fn err(s: &Sim, z: &grmhd::Field, q: usize, r0: f64, r1: f64) -> f64 {
    let [n1, n2, _] = s.s.n; let (mut e, mut w) = (0.0, 0.0);
    for i in 0..n1 { let r = s.radius[i + NG]; if r < r0 || r > r1 { continue; } for j in 0..n2 { let o = s.p.o(i + NG, j + NG, q, NG); e += (s.p.d[o] - z.d[o]).abs(); w += z.d[o].abs(); } } e / w
}
#[test] fn inversion_returns_what_went_in() {
    let c = Coords { a: 0.94, h: 0.7 }; let mut worst: f64 = 0.0; let mut seed = 7u64; let mut rnd = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed >> 11) as f64 / (1u64 << 53) as f64 };
    for _ in 0..4000 { let g = c.geom((1.2 + 30.0 * rnd().powi(3)).ln(), 0.03 + 0.94 * rnd());
        let sig = 10f64.powf(4.0 * rnd() - 3.0); let th = 10f64.powf(4.0 * rnd() - 3.0); let sp = 3.0 * rnd();
        let mut p: P = [v(0.0); NV]; p[0] = v(1.0); p[1] = v(th); let dir = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]; let bd = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
        for d in 0..3 { let k = [3, 5, 6][d]; p[2 + d] = v(sp * dir[d] / g.c[k].sqrt()); p[5 + d] = v(sig.sqrt() * bd[d] / g.c[k].sqrt()); }
        let s = state(&g, &p); let u = flux(&g, &p, &s, 0, 13.0 / 9.0); let mut gs = p; gs[0] = p[0] * 1.3; gs[1] = p[1] * 0.6; for d in 2..5 { gs[d] = p[d] * 0.9; }
        let (o, bad) = invert(&g, &u, &gs, 13.0 / 9.0); assert!(!any(&bad)); worst = worst.max((o[0].0[0] - 1.0).abs()).max((o[1].0[0] / th - 1.0).abs() * th.min(1.0)); }
    println!("MEASURE inversion {worst:e}"); assert!(worst < 1e-6, "{worst}");
}
#[test] fn four_velocity_has_unit_length_and_field_is_across_it() {
    let g = Coords { a: 0.9, h: 0.7 }.geom(0.7, 0.3); let mut p: P = [v(0.1); NV]; p[2] = v(0.4); p[4] = v(-0.3); p[5] = v(0.02); let s = state(&g, &p); let dot = |a: &[V; 4], b: &[V; 4]| (0..4).map(|m| a[m].0[0] * b[m].0[0]).sum::<f64>();
    assert!((dot(&s.u, &s.ul) + 1.0).abs() < 1e-13); assert!(dot(&s.u, &s.bl).abs() < 1e-13);
}
/// Smooth supersonic infall (Michel) must stay as it is, with error falling as the square of the cell or faster.
fn bondi(n: usize, sigma: f64) -> f64 { let mut st = setup([n, n / 2, 8], 0.0, 20.0, n as f64 * 0.08); st.gam = 4.0 / 3.0; st.hold = true; st.h = 1.0; st.rho_floor = 1e-12; st.sigma_max = 1e6; let mut s = Sim::new(st); s.bondi(8.0, 1.0, sigma); let z = s.p.clone(); while s.t < 40.0 { s.step(); } err(&s, &z, 0, 2.0, 18.0) }
#[test] fn steady_infall_stays_steady() {
    let (a, b) = (bondi(32, 0.0), bondi(64, 0.0)); println!("MEASURE bondi {a:e} {b:e} order {}", (a / b).log2()); assert!(b < 2e-3 && (a / b).log2() > 1.7, "{a} {b}");
    let (a, b) = (bondi(32, 1.0), bondi(64, 1.0)); println!("MEASURE bondi_field {a:e} {b:e} order {}", (a / b).log2()); assert!(b < 2e-3 && (a / b).log2() > 1.4, "{a} {b}");
}
/// The ring of gas is held up by its spin and pressure: without a field it must sit still; spun 3 % too slowly it must not.
#[test] fn ring_without_field_sits_still() {
    let go = |slow: f64| { let mut st = setup([64, 32, 8], 0.94, 60.0, 3.0); st.rho_floor = 1e-6; let mut s = Sim::new(st); s.torus(&Torus { rin: 6.0, rmax: 12.0, beta: 0.0, mad: false, noise: 0.0 });
        let nk = s.p.nk; if slow != 1.0 { for i in 0..s.nt[0] { for j in 0..s.nt[1] { let o = s.p.o(i, j, 4, 0); for k in 0..nk { s.p.d[o + k] *= slow; } } } }
        let z = s.p.clone(); while s.t < 60.0 { s.step(); } err(&s, &z, 0, 7.0, 30.0) };
    let (a, b) = (go(1.0), go(0.97)); println!("MEASURE ring {a:.4} slow {b:.4}"); assert!(a < 0.02 && b > 3.0 * a, "{a} {b}");
}
/// Blandford & Znajek 1977: a spinning hole threaded by a radial field turns the field at half the
/// hole's own rate and loses energy; a hole that does not spin loses none.
fn monopole(a: f64) -> (f64, f64, f64) {
    let mut st = setup([64, 32, 8], a, 60.0, 4.0); st.h = 1.0; st.sigma_max = 100.0; st.rho_floor = 1e-7; let mut s = Sim::new(st); let c = s.c; let _ = c;
    s.potential(&|_r, th| 1.0 - th.cos()); s.settle(); while s.t < 50.0 { s.step(); }
    let rh = horizon(a); let i = (0..64).find(|&i| s.radius[i + NG] > rh * 1.05).unwrap(); let t = s.through(i);
    // how fast the field lines turn: from the electric field, at 4 GM/c2
    let j = 13; let i = (0..64).find(|&i| s.radius[i + NG] > 4.0).unwrap(); let (p, m) = s.cell(i, j, 0); let st = state(s.geom(i + NG, j + NG), &p); let om = (st.u[3].0[m] - st.u[1].0[m] * p[7].0[m] / p[5].0[m]) / st.u[0].0[m];
    (-t[1], om / (a / (2.0 * rh)).max(1e-30), t[3])
}
#[test] fn spin_drives_power_out_along_the_field() {
    let (p5, w5, f5) = monopole(0.5); let (p0, _, _) = monopole(0.0); let oh = 0.5 / (2.0 * horizon(0.5));
    // P = (kappa/4 pi) Phi^2 OmegaH^2 (1 + 1.38 OmegaH^2), kappa = 0.053, Phi = |flux| through one hemisphere in Gaussian units
    let phi = f5 * (4.0 * std::f64::consts::PI as f64).sqrt(); let theory = 0.053 / (4.0 * std::f64::consts::PI) * phi * phi * oh * oh * (1.0 + 1.38 * oh * oh);
    println!("MEASURE monopole power/theory {:.3} field turns at {w5:.3} of the hole; no spin {:.4}", p5 / theory, p0 / theory); assert!((p5 / theory - 1.0).abs() < 0.15 && (w5 - 0.5).abs() < 0.05 && p0.abs() < 0.12 * theory);
}
/// In three dimensions, with seams between shells and grouped cells at the poles: the field has no loose
/// ends, and stepping the shells at their own pace gives the same gas as one short step for all.
#[test] fn seams_and_poles_leave_no_trace() {
    let go = |shells: bool, wind: f64| { let mut st = setup([48, 24, 16], 0.9, 40.0, 3.0); st.shells = shells; st.rho_floor = 1e-5; let mut s = Sim::new(st); s.torus(&Torus { rin: 5.0, rmax: 10.0, beta: 20.0, mad: false, noise: 0.3 });
        // push it off the symmetric path so the poles and phi do real work
        let [n1, n2, n3] = s.s.n; for i in 0..n1 + 2 * NG { for j in NG..NG + n2 { for k in 0..n3 { let o = s.p.o(i, j, 3, k + NG); s.p.d[o] += wind * (2.0 * std::f64::consts::PI * k as f64 / n3 as f64).cos() / s.radius[i]; } } } s.settle();
        while s.t < 12.0 - 1e-9 { s.step(); } s };
    let (a, b) = (go(true, 0.05), go(false, 0.05)); assert!(a.shells().len() >= 3 && b.shells().len() == 1 && a.group[NG] > 1); let d = (a.div_b(), b.div_b());
    let [n1, n2, n3] = a.s.n; let (mut e, mut w, mut m) = (0.0, 0.0, 0.0); for i in 0..n1 { if a.radius[i + NG] < 2.0 { continue; } for j in 0..n2 { for k in 0..n3 { let o = a.p.o(i + NG, j + NG, 0, k + NG); let o2 = a.p.o(i + NG, j + NG, 0, (k + n3 / 4) % n3 + NG); let g = a.geom(i + NG, j + NG).g; e += g * (a.p.d[o] - b.p.d[o]).abs(); m += g * (a.p.d[o] - a.p.d[o2]).abs(); w += g * a.p.d[o]; } } }
    println!("MEASURE seams: div B {:.1e} {:.1e}, shells against one step {:.2e}; a quarter turn {:.2e}", d.0, d.1, e / w, m / w); assert!(d.0 < 1e-12 && d.1 < 1e-12 && e / w < 1.5e-2 && m > 10.0 * e, "{} {}", e / w, m / w);
}
/// Nothing done inside the hole may show outside it. Gas inside the edge is stirred; just outside, next to nothing
/// moves. The first version took part of its electric field from the downstream side and let 1.5 % out in one
/// step; round a hole without spin that grew until it swamped the run.
#[test] fn what_happens_inside_stays_inside() {
    let mut st = setup([40, 24, 24], 0.0, 10.0, 8.0); st.rho_floor = 1e-7; let mut s = Sim::new(st); s.bondi(8.0, 1.0, 1.0); let [n1, n2, n3] = s.s.n;
    let spread = |s: &Sim, i: usize| { let mut e = 0.0f64; for j in 3..n2 - 3 { let v: Vec<f64> = (0..n3).map(|k| s.p.d[s.p.o(i + NG, j + NG, 4, k + NG)]).collect(); let a = v.iter().sum::<f64>() / n3 as f64; e = e.max((v.iter().map(|y| (y - a) * (y - a)).sum::<f64>() / n3 as f64).sqrt()); } e };
    for i in 0..n1 { if s.radius[i + NG] < 1.99 { for j in 0..n2 { for k in 0..n3 { let o = s.p.o(i + NG, j + NG, 4, k + NG); s.p.d[o] += 0.5 * (3.0 * k as f64 * 2.0 * std::f64::consts::PI / n3 as f64 + 1.7 * j as f64).cos(); } } } } s.settle();
    let out = (0..n1).find(|&i| s.radius[i + NG] > 2.0).unwrap(); let before = spread(&s, out - 1); assert!(before > 0.3 && spread(&s, out) < 1e-12); s.step(); let after = spread(&s, out);
    println!("MEASURE stirred {before:.2} inside at r {:.2}; {:.1e} of it shows outside at r {:.2} after {:.2}", s.radius[out - 1 + NG], after / before, s.radius[out + NG], s.t); assert!(after < 1e-3 * before, "{}", after / before);
}
/// Field ripples two cells long in phi, which the stepping itself cannot see, fade; a long wave of the same size stays;
/// and the field still has no loose ends.
#[test] fn the_shortest_ripples_fade() {
    let go = |ripple: f64, m: f64| { let mut st = setup([40, 24, 24], 0.0, 10.0, 4.0); st.rho_floor = 1e-7; st.ripple = ripple; let mut s = Sim::new(st); s.bondi(8.0, 1.0, 0.01); let [n1, n2, n3] = s.s.n; let i = (0..n1).find(|&i| s.radius[i + NG] > 7.0).unwrap(); let j = n2 / 2;
        let size = |s: &Sim| { let v: Vec<f64> = (0..n3).map(|k| s.p.d[s.p.o(i + NG, j + NG, 5, k + NG)]).collect(); let w = |f: fn(f64) -> f64| v.iter().enumerate().map(|(k, y)| y * f(m * k as f64 * 2.0 * std::f64::consts::PI / n3 as f64)).sum::<f64>() / n3 as f64; (w(f64::cos).powi(2) + w(f64::sin).powi(2)).sqrt() };
        let base = s.p.d[s.p.o(i + NG, j + NG, 5, NG)].abs(); for a in 0..n1 { for b in 0..n2 { for k in 0..n3 { let o = s.p.o(a + NG, b + NG, 5, k + NG); s.p.d[o] *= 1.0 + 1e-3 * (m * k as f64 * 2.0 * std::f64::consts::PI / n3 as f64).cos(); } } }
        let z = size(&s) / base; let t = 3.0 * s.big(); while s.t < t - 1e-9 { s.step(); } size(&s) / base / z };
    let (short, long) = (go(0.25, 12.0), go(0.25, 1.0)); println!("MEASURE ripples left after three steps: two cells long {short:.2}, once round {long:.3}"); assert!(short < 0.45 && long > 0.9, "{short} {long}");
}
