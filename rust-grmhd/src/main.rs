//! grmhd OUT key=value …   n1 n2 n3 a rout rin rmax beta mad tend every(dump) save(checkpoint) from=FILE noise
use grmhd::{gas::*, lane::*, torus::Torus, *}; use std::{collections::HashMap, fs, io::Write, time::Instant};
fn main() {
    let mut it = std::env::args().skip(1); let out = it.next().expect("out dir"); fs::create_dir_all(&out).unwrap();
    let m: HashMap<String, String> = it.map(|x| { let (k, v) = x.split_once('=').expect("key=value"); (k.into(), v.into()) }).collect();
    let f = |k: &str, d: f64| m.get(k).map_or(d, |x| x.parse().unwrap()); let n = [f("n1", 96.0) as usize, f("n2", 48.0) as usize, f("n3", 48.0) as usize];
    let mut st = Setup::kerr(n, f("a", 0.94), f("rout", 100.0), f("inside", 4.0)); st.h = f("h", 0.7); st.cfl = f("cfl", 0.8); st.gam = f("gam", 13.0 / 9.0); st.sigma_max = f("sigma", 30.0); st.rho_floor = f("floor", 1e-5); st.ripple = f("ripple", 0.25);
    let mut s = Sim::new(st); s.torus(&Torus { rin: f("rin", 10.0), rmax: f("rmax", 20.0), beta: f("beta", 100.0), mad: f("mad", 1.0) > 0.0, noise: f("noise", 0.04) });
    if let Some(p) = m.get("from") { let b = fs::read(p).unwrap(); s.t = f64::from_le_bytes(b[..8].try_into().unwrap()); for (k, c) in b[8..].chunks_exact(8).enumerate() { s.p.d[k] = f64::from_le_bytes(c.try_into().unwrap()); } s.settle(); }
    let (tend, every, save) = (f("tend", 1000.0), f("every", 0.0), f("save", 500.0)); let rh = metric::horizon(s.s.a);
    let ih = (0..n[0]).find(|&i| s.radius[i + NG] >= rh).unwrap(); let at = |r: f64| (0..n[0]).min_by(|&x, &y| (s.radius[x + NG] - r).abs().total_cmp(&(s.radius[y + NG] - r).abs())).unwrap(); let (i5, i30) = (at(5.0), at(30.0));
    println!("# n {:?} a {} rin {:.4} horizon {:.4} dt0 {:.5} big {:.4} shells {:?} groups {:?}", n, s.s.a, s.s.rin, rh, s.dt0, s.big(), s.shells(), &s.group[NG..NG + n[1] / 2]);
    fs::write(format!("{out}/grid.json"), format!("{{\"n\":[{},{},{}],\"a\":{},\"h\":{},\"rin\":{},\"rout\":{},\"gam\":{:.9},\"every\":{}}}", n[0], n[1], n[2], s.s.a, s.s.h, s.s.rin, s.s.rout, s.s.gam, every)).unwrap();
    println!("# t mdot phi eta ldot mdot5 power30 fails"); let t0 = Instant::now(); let (mut nd, mut ns, mut nl) = ((s.t / every.max(1e-9)).ceil(), (s.t / save).floor() + 1.0, (s.t / 10.0).ceil()); let tb = s.t; let mut log = fs::OpenOptions::new().append(true).create(true).open(format!("{out}/log.txt")).unwrap();
    loop {
        if s.t >= nl * 10.0 { nl += 1.0; let h = s.through(ih); let h5 = s.through(i5); let j = s.through(i30); // phi in the usual Gaussian units: 50 is a hole choked with field
            let line = format!("{:.2} {:.5e} {:.3} {:.4} {:.4} {:.5e} {:.5e} {}", s.t, h[0], h[3] * (4.0 * std::f64::consts::PI / h[0].max(1e-12)).sqrt(), -h[1] / h[0], h[2] / h[0], h5[0], -j[1], s.fails); writeln!(log, "{line}").unwrap(); if (nl as i64) % (f("say", 10.0) as i64) == 1 { println!("{line}  {:.0}s", t0.elapsed().as_secs_f64()); }
            if !h[0].is_finite() { println!("BROKEN"); std::process::exit(2); } }
        if every > 0.0 && s.t >= nd * every { let mut b = Vec::with_capacity(4 * 8 * n[0] * n[1] * n[2]); for i in 0..n[0] { for j in 0..n[1] { for q in 0..NV { let o = s.p.o(i + NG, j + NG, q, NG); for k in 0..n[2] { b.extend_from_slice(&(s.p.d[o + k] as f32).to_le_bytes()); } } } } fs::write(format!("{out}/d{:05}.f32", nd as i64), &b).unwrap(); fs::write(format!("{out}/d{:05}.txt", nd as i64), format!("{}", s.t)).unwrap(); nd += 1.0; }
        if s.t >= ns * save { ns += 1.0; let mut b = s.t.to_le_bytes().to_vec(); for x in &s.p.d { b.extend_from_slice(&x.to_le_bytes()); } fs::write(format!("{out}/state.tmp"), &b).unwrap(); fs::rename(format!("{out}/state.tmp"), format!("{out}/state.bin")).unwrap(); }
        if s.t >= tend { break; } s.step();
    }
    let cells = (n[0] * n[1] * n[2]) as f64; let _ = L; println!("# {} steps {:.1}s, {:.3} units of time per s, div B {:.1e}, {:.2e} cells", s.steps, t0.elapsed().as_secs_f64(), (s.t - tb) / t0.elapsed().as_secs_f64(), s.div_b(), cells);
}
