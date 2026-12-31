//! sgra-winds <stars.txt> <out dir> <cells> <levels> [half pc] [threads]
//! Runs the winds from 1,100 years ago to the last frame and writes frames and profiles.
//! Called by scripts/build-sgra-wind-gas.mjs, which writes stars.txt and packs what comes out.
use sgra_winds::*;
use std::io::Write;

fn main() {
    let a: Vec<String> = std::env::args().collect(); let num = |k: usize, d: f64| a.get(k).and_then(|s| s.parse().ok()).unwrap_or(d);
    let (n, nl, half, th) = (num(3, 64.0) as usize, num(4, 5.0) as usize, num(5, 0.6), num(6, 4.0) as usize); let out = &a[2];
    let text = std::fs::read_to_string(&a[1]).unwrap(); let mut lines = text.lines(); let head: Vec<f64> = lines.next().unwrap().split_whitespace().map(|s| s.parse().unwrap()).collect();
    let (mass, t0, f0, f1, df) = (head[0], head[1], head[2], head[3], head[4]); // Suns; kyr: start, first frame, last frame, between frames
    let mut s = Sim::new(n, half, 2.min(nl), 1e-5, 1e-5 * 1e6 / TK, G * mass); s.cool = true; s.hole = 2.5; s.threads = th; s.t = t0;
    for l in lines { let w: Vec<&str> = l.split('\t').collect(); if w.len() < 13 { continue; } let v: Vec<f64> = w[1..].iter().map(|x| x.parse().unwrap()).collect();
        s.stars.push(Star { name: w[0].into(), mdot: v[0], vw: v[1], a: v[2], e: v[3], p: [v[4], v[5], v[6]], q: [v[7], v[8], v[9]], t_peri: v[10], period: v[11] }); }
    // a finer cube joins once it has had several of its own free-fall times to settle before the first frame
    let when = |l: usize| { let r = half / (1 << l) as f64; f0 - (6.0 * (r.powi(3) / (2.0 * s.gm)).sqrt() * 1.57 + 0.03).min(f0 - t0) }; let on: Vec<f64> = (0..nl).map(when).collect();
    let clock = std::time::Instant::now(); let (mut next, mut k, mut steps) = (f0, 0, 0usize); let mut log = std::fs::File::create(format!("{out}/log.tsv")).unwrap(); let mut last = s.t; let mut eaten = 0.0;
    let edges: Vec<f64> = { let r0 = 2.5 * half / (1 << (nl - 1)) as f64 * 2.0 / n as f64; let m = 24; (0..=m).map(|i| r0 * (half * 0.95 / r0).powf(i as f64 / m as f64)).collect() };
    while next <= f1 + 1e-9 {
        while s.levels.len() < nl && s.t >= on[s.levels.len()] { s.refine(); }
        s.step(next); steps += 1;
        if s.t >= next - 1e-12 || s.t - last > 0.02 {
            let rate = (s.budget.accreted - eaten) / (s.t - last); eaten = s.budget.accreted; last = s.t; let (xa, xb) = s.xrays(1.5 * 0.0401228, 10.0 * 0.0401228);
            writeln!(log, "{}\t{}\t{:.5e}\t{:.4e}\t{:.4e}\t{:.6e}\t{:?}\t{:?}", s.t, s.levels.len(), rate * 1e-3, xa, xb, s.mass(), s.budget, s.accreted_l).unwrap();
            eprintln!("t {:.4} levels {} steps {} {:.0}s mdot {:.2e} Lx {:.2e} {:.2e}", s.t, s.levels.len(), steps, clock.elapsed().as_secs_f64(), rate * 1e-3, xa, xb);
        }
        if s.t >= next - 1e-12 {
            for (l, g) in s.levels.iter().enumerate() { let mut b: Vec<u8> = Vec::with_capacity(n * n * n * 20); for z in g.inner() { for y in g.inner() { for x in g.inner() { let q = g.prim(g.at(x, y, z)); let t = if s.in_star(l, [g.x(x), g.x(y), g.x(z)]) { 1e4 } else { (q[4] / q[0] * TK).max(1.0) }; for v in [(q[0] * NE).log10(), t.log10(), q[1], q[2], q[3]] { b.extend_from_slice(&(v as f32).to_le_bytes()); } } } } std::fs::write(format!("{out}/f{k:03}_l{l}.bin"), b).unwrap(); }
            let sh = s.shells(&edges); let mut f = std::fs::File::create(format!("{out}/s{k:03}.tsv")).unwrap(); for r in sh { writeln!(f, "{}", r.iter().map(|v| format!("{v:.5e}")).collect::<Vec<_>>().join("\t")).unwrap(); }
            k += 1; next = f0 + df * k as f64;
        }
    }
}
