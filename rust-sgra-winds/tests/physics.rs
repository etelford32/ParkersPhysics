//! Known answers for the wind code. cargo test --release
use sgra_winds::*;

/// Exact Riemann solution for an ideal gas (Toro ch. 4): (ρ, u, p) at x/t.
fn exact(l: [f64; 3], r: [f64; 3], s: f64) -> [f64; 3] {
    let g = GAMMA; let (cl, cr) = ((g * l[2] / l[0]).sqrt(), (g * r[2] / r[0]).sqrt());
    let f = |p: f64, w: [f64; 3], c: f64| if p > w[2] { (p - w[2]) * (2.0 / ((g + 1.0) * w[0]) / (p + (g - 1.0) / (g + 1.0) * w[2])).sqrt() } else { 2.0 * c / (g - 1.0) * ((p / w[2]).powf((g - 1.0) / (2.0 * g)) - 1.0) };
    let (mut lo, mut hi) = (1e-12, 1e6); for _ in 0..300 { let p = f64::sqrt(lo * hi); if f(p, l, cl) + f(p, r, cr) + r[1] - l[1] > 0.0 { hi = p } else { lo = p } }
    let p = f64::sqrt(lo * hi); let u = 0.5 * (l[1] + r[1]) + 0.5 * (f(p, r, cr) - f(p, l, cl));
    let side = |w: [f64; 3], c: f64, sg: f64| -> [f64; 3] { // sg −1 left, +1 right
        let q = (g - 1.0) / (g + 1.0);
        if p > w[2] { let sh = w[1] + sg * c * ((g + 1.0) / (2.0 * g) * p / w[2] + (g - 1.0) / (2.0 * g)).sqrt(); if sg * (s - sh) > 0.0 { w } else { [w[0] * (p / w[2] + q) / (q * p / w[2] + 1.0), u, p] } }
        else { let cs = c * (p / w[2]).powf((g - 1.0) / (2.0 * g)); if sg * (s - w[1] - sg * c) > 0.0 { w } else if sg * (s - u - sg * cs) < 0.0 { [w[0] * (p / w[2]).powf(1.0 / g), u, p] } else { let k = 2.0 / (g + 1.0) - sg * q / c * (w[1] - s); [w[0] * k.powf(2.0 / (g - 1.0)), 2.0 / (g + 1.0) * (-sg * c + (g - 1.0) / 2.0 * w[1] + s), w[2] * k.powf(2.0 * g / (g - 1.0))] } }
    };
    if s < u { side(l, cl, -1.0) } else { side(r, cr, 1.0) }
}

fn tube(d: usize, swap: bool) -> f64 {
    let n = 64; let mut s = Sim::new(n, 0.5, 2, 1.0, 1.0, 0.0); s.floors = Floors { rho: 1e-9, p_over_rho: 1e-9, vcap: 1e9 }; let (l, r) = ([1.0, 0.0, 1.0], [0.125, 0.0, 0.1]);
    for g in s.levels.iter_mut() { let m = n + 4; for k in 0..m { for j in 0..m { for i in 0..m { let c = g.at(i, j, k); let w = if g.x([i, j, k][d]) < 0.0 { l } else { r }; g.u[0][c] = w[0]; g.u[4][c] = w[2] / (GAMMA - 1.0); } } } }
    while s.t < 0.15 { s.step(0.15); }
    let mut e = 0.0; let mut w = 0.0; for l0 in 0..2 { let g = &s.levels[l0]; s.each(l0, |c, x| { if x[(d + 1) % 3].abs() > 0.2 || x[(d + 2) % 3].abs() > 0.2 { return; } let q = g.prim(c); let a = exact(l, r, if swap { -x[d] } else { x[d] } / 0.15); let v = g.dx.powi(3); e += v * (q[0] - a[0]).abs(); w += v; }); }
    e / w
}

#[test]
fn a_shock_tube_matches_the_exact_answer_in_all_three_directions() {
    let e: Vec<f64> = (0..3).map(|d| tube(d, false)).collect(); println!("mean density error {e:?}");
    for v in &e { assert!(*v < 0.012, "{e:?}"); assert!((v - e[0]).abs() < 1e-5, "the directions differ: {e:?}"); }
    assert!(tube(0, true) > 0.1, "control: the mirrored answer must not fit");
}

#[test]
fn a_lone_wind_keeps_its_speed_and_thins_as_one_over_r_squared_across_the_joins() {
    let (md, vw) = (1e-2, 1.0); let mut s = Sim::new(64, 0.5, 3, 1e-6, 1e-9, 0.0); s.stars.push(Star::fixed([0.0; 3], md, vw)); while s.t < 0.8 { s.step(0.8); }
    let (mut worst, mut last) = (0.0f64, 0.0); let ed = [0.03, 0.05, 0.08, 0.12, 0.2, 0.3, 0.4]; for (k, r) in s.shells(&ed).iter().enumerate() { let rho = r[1] / NE; let (a, b) = (ed[k], ed[k + 1]); let flux = 4.0 * std::f64::consts::PI * (a * a + a * b + b * b) / 3.0 * rho * r[8]; /* the mean of 1/r² over the shell */ // part of the push starts as heat, so it speeds up on the way out: v²/2 + 5/2 P/ρ stays vw²/2 (Bernoulli)
        let all = (0.5 * r[8] * r[8] + 2.5 * r[2] / TK) / (0.5 * vw * vw); println!("r {:.3} v {:.4} energy {:.4} flux/mdot {:.4} T {:.2e}", r[0], r[8], all, flux / md, r[2]); worst = worst.max((all - 1.0).abs()).max((flux / md - 1.0).abs()); if k > 0 { assert!(r[8] > last); } last = r[8]; }
    assert!(worst < 0.01, "{worst}"); assert!((last / vw - 1.0).abs() < 0.005, "{last}");
}

#[test]
fn a_wind_blows_evenly_whatever_the_grid_does() {
    let run = |cells: f64, push: f64| { let mut s = Sim::new(64, 0.5, 2, 1e-6, 1e-9, 0.0); (s.wind_cells, s.push) = (cells, push); s.stars.push(Star::fixed([0.0; 3], 1e-2, 1.0)); while s.t < 0.3 { s.step(0.3); }
        let g = &s.levels[1]; let mut v = vec![]; for d in [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [1.0, 1.0, 0.0], [1.0f64, 1.0, 1.0]] { let l = d.iter().map(|a| a * a).sum::<f64>().sqrt(); let i: Vec<usize> = d.iter().map(|a| ((a / l * 0.12 + g.half) / g.dx) as usize + 2).collect(); let q = g.prim(g.at(i[0], i[1], i[2])); let r2 = g.x(i[0]).powi(2) + g.x(i[1]).powi(2) + g.x(i[2]).powi(2); v.push(4.0 * std::f64::consts::PI * r2 * q[0] * (q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt() / 1e-2); } v };
    let spread = |v: &Vec<f64>| v.iter().cloned().fold(0.0, f64::max) / v.iter().cloned().fold(9.0, f64::min); let (a, b) = (run(3.0, 0.5), run(2.0, 1.0)); println!("shares by direction {a:.2?}; all speed and a small ball {b:.2?}");
    assert!(spread(&a) < 1.12, "{a:?}"); assert!(spread(&b) > 2.0, "control: {b:?}");
}

#[test]
fn a_star_in_a_stream_holds_it_off_at_the_momentum_balance_distance() {
    // R0 = sqrt(mdot vw / 4π ρ v²): where the wind's push equals the stream's (Wilkin 1996)
    let (md, vw, rho, v) = (1e-2, 2.0, 1e-1, 1.0f64); let r0 = (md * vw / (4.0 * std::f64::consts::PI * rho * v * v)).sqrt(); let run = |mult: f64| { let mut s = Sim::new(64, 0.5, 2, rho, rho * 1e-2, 0.0); s.floors.p_over_rho = 1e-4;
        for g in s.levels.iter_mut() { for c in 0..g.u[0].len() { g.u[1][c] = -rho * v; g.u[4][c] += 0.5 * rho * v * v; } } s.stars.push(Star::fixed([0.0; 3], md * mult, vw));
        while s.t < 1.0 { s.step(1.0); let g = &mut s.levels[0]; let m = g.n + 4; for k in 0..m { for j in 0..m { for i in m - 6..m { let c = g.at(i, j, k); g.u[0][c] = rho; g.u[1][c] = -rho * v; g.u[2][c] = 0.0; g.u[3][c] = 0.0; g.u[4][c] = rho * 1e-2 * 1.5 + 0.5 * rho * v * v; } } } }
        // where the wind is stopped: its speed along the axis falls through 70 % of its highest. Both sides are then brought
        // to rest by a strong shock that keeps the same share of the push, so the two shares cancel and the place is R0
        let g = &s.levels[1]; let h = 2 + g.n / 2; let row: Vec<(f64, f64)> = (h..h + g.n / 2).map(|i| (g.x(i), g.prim(g.at(i, h, h))[1])).collect(); let k = (0..row.len()).max_by(|a, b| row[*a].1.total_cmp(&row[*b].1)).unwrap(); let top = row[k].1;
        (k..row.len()).find(|i| row[*i].1 < 0.7 * top).map(|i| { let (a, b) = (row[i - 1], row[i]); a.0 + (b.0 - a.0) * (a.1 - 0.7 * top) / (a.1 - b.1) }).unwrap_or(9.0) };
    let (a, b) = (run(1.0), run(0.25)); println!("the wind stops at {a:.4} against {r0:.4}; a quarter of the wind {b:.4}");
    assert!((a / r0 - 1.0).abs() < 0.12, "{a} {r0}"); assert!((b / a - 0.5).abs() < 0.08, "the distance goes as the square root of the wind: {b} {a}");
}

#[test]
fn gas_falling_from_rest_reaches_the_free_fall_speed_and_the_books_balance() {
    let gm = 0.0193; let mut s = Sim::new(64, 0.3, 4, 1e-3, 1e-9, gm); s.hole = 2.5; s.reflect = true; s.floors.p_over_rho = 1e-6; s.budget.start = s.mass(); let t = 0.10; while s.t < t { s.step(t); }
    // a shell that started at rest at r0 and is now at r: t = sqrt(r0³/2gm) (acos√x + √(x(1−x))), x = r/r0
    let at = |r: f64| { let (mut lo, mut hi) = (r, 50.0 * r); for _ in 0..200 { let r0 = 0.5 * (lo + hi); let x: f64 = r / r0; let tt = (r0.powi(3) / (2.0 * gm)).sqrt() * (x.sqrt().acos() + (x * (1.0 - x)).sqrt()); if tt > t { hi = r0 } else { lo = r0 } } -(2.0 * gm * (1.0 / r - 1.0 / lo)).sqrt() };
    let mut worst = 0.0f64; for q in s.shells(&[0.030, 0.032, 0.060, 0.063, 0.110, 0.114, 0.160, 0.164]).iter().step_by(2) { println!("r {:.3} v {:.4} exact {:.4}", q[0], q[8], at(q[0])); worst = worst.max((q[8] / at(q[0]) - 1.0).abs()); }
    let b = s.budget; let miss = (b.start + b.injected - b.accreted - b.left - s.mass()) / b.accreted; println!("{b:?} on the grid {:.6e}, lost {miss:.4} of what fell in", s.mass());
    assert!(worst < 0.05, "{worst}"); assert!(miss.abs() < 0.02, "{miss}");
}

#[test]
fn orbiting_stars_close_and_cooling_never_warms() {
    let s = Star { name: "t".into(), mdot: 0.0, vw: 1.0, a: 0.05, e: 0.6, p: [1.0, 0.0, 0.0], q: [0.0, 1.0, 0.0], t_peri: 0.3, period: std::f64::consts::TAU * (0.05f64.powi(3) / 0.0193).sqrt() };
    let (x, _) = s.state(0.3); assert!((x[0] - 0.02).abs() < 1e-12); let (y, v) = s.state(0.3 + s.period * 3.5); assert!((y[0] + 0.08).abs() < 1e-9, "{y:?}"); let r = 0.08; assert!((0.5 * (v[0] * v[0] + v[1] * v[1]) - 0.0193 / r + 0.0193 / 0.1).abs() < 1e-6);
    for k in 0..60 { assert!(cooling(10f64.powf(4.0 + k as f64 * 0.1)) >= 0.0); } assert!(cooling(1e6) > cooling(1e7)); assert!(xray(1.0, 1e6) < 1e-3 * xray(1.0, 3e7));
}
