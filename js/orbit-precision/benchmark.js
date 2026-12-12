// All coordinates are J2000 equatorial, in SI. Only the renderer projects them.
import { observables, forceContributions } from './measure.js';
import { makeModel, rk4Step as rk4Model, yoshida4Step as yoshidaModel, rkf78Step as rkfModel, rungFlags } from './forces.js';
import {
    G_SI, gravityDerivative, yoshida4Step, rkf78Step, shiftToBarycenter,
    totalEnergy, totalJ2PotentialEnergy, totalAngularMomentum,
} from '../gravity-lab/physics.js';

export const SPANS = [30, 365, 3652];
export const METHODS = ['RK4', 'RKF 7/8', 'Yoshida 4'];
export const STEPS = [10800, 3600, 1800];
export const TOLS = [1e-10, 1e-12, 1e-14];
const DAY = 86400;
const ROW = 19;

export function decode(buffer) {
    // Uint8 → DataView avoids assuming native endianness or alignment.
    const src = new DataView(buffer);
    if (src.byteLength !== 4748 * ROW * 8) throw new Error('Incomplete DE440 reference.');
    const rows = Float64Array.from({ length: src.byteLength / 8 }, (_, i) => src.getFloat64(8*i, true));
    for (let i = 0; i < rows.length; i += ROW) {
        const n = i/ROW;
        if (rows[i] !== (n <= 1460 ? n/4 : n-1095)*DAY) throw new Error('Invalid reference time.');
    }
    if (!rows.every(Number.isFinite)) throw new Error('Invalid reference state.');
    return rows;
}

function initialBodies(epoch) {
    // An arbitrary uniform translation/boost cancels in geometric vectors.
    const y = epoch.initial;
    return shiftToBarycenter([y.slice(0,6), Array(6).fill(0), y.slice(6)].map((s,i) => ({
        m: epoch.gm[i]/G_SI, r: s.slice(0,3), v: s.slice(3),
    })));
}

// RK4 uses the very same force evaluation as the embedded Fehlberg pair.
function classical(bodies, opts) {
    const [y, tmp, a, b, c, d] = Array.from({length:6}, () => new Float64Array(18));
    const acc = new Float64Array(9);
    function stage(out, k, h) {
        for (let i=0;i<18;i++) tmp[i] = y[i] + h*k[i];
        gravityDerivative(tmp, out, bodies, opts, acc);
    }
    return h => {
        bodies.forEach((body,i) => { y.set(body.r,6*i); y.set(body.v,6*i+3); });
        gravityDerivative(y,a,bodies,opts,acc);
        stage(b,a,h/2); stage(c,b,h/2); stage(d,c,h);
        for (let i=0;i<18;i++) y[i] += h*(a[i]+2*b[i]+2*c[i]+d[i])/6;
        for (let i=0;i<3;i++) for (let j=0;j<3;j++) {
            bodies[i].r[j]=y[6*i+j]; bodies[i].v[j]=y[6*i+j+3];
        }
    };
}

const diff = (v,w) => v.map((x,i)=>x-w[i]);
const distance = (a,b,offset) => Math.hypot(a[offset]-b[offset],a[offset+1]-b[offset+1],a[offset+2]-b[offset+2]);
const relative = (b,i) => [...diff(b[i].r,b[1].r),...diff(b[i].v,b[1].v)];

// Differentiate the solar point-mass field analytically in the inertial
// axes, before taking any magnitudes. d points from the target to the Sun.
export function solarTide(sun,moon,mu) {
    function field(d) {
        const [x,y,z,u,v,w]=d;
        const r2=x*x+y*y+z*z;
        const scale=mu/(r2*Math.sqrt(r2));
        const radial=3*(x*u+y*v+z*w)/r2;
        return [x,y,z,u-x*radial,v-y*radial,w-z*radial].map(a=>a*scale);
    }
    return diff(field(diff(sun,moon)),field(sun));
}

// earth.f64 (scripts/bake-orbit-earth.py): per moon.f64 row, DE440's
// Earth-minus-Sun state, then rungs 0..6 × (DOP853 Earth − DE440 Earth), 48
// little-endian float64. It is what makes EARTH'S ORBIT AROUND THE SUN a
// measured orbit: the integrator has always moved Earth around the Sun, but
// until 2026-12-12 only the Moon was scored.
export const EARTH_ROW = 48;
export function decodeEarth(buffer) {
    const src = new DataView(buffer), n = 4748 * EARTH_ROW;
    if (src.byteLength !== 8 * n) throw new Error('Incomplete Earth reference.');
    const out = Float64Array.from({ length: n }, (_, i) => src.getFloat64(8 * i, true));
    if (!out.every(Number.isFinite)) throw new Error('Invalid Earth reference.');
    return out;
}

// Score Earth's heliocentric orbit instead of the Moon's: the same fields,
// so every chart, table and export reads it unchanged. `sun` is the
// integrated Sun − Earth state; Earth − Sun is its negative.
function scoreEarth(f, sun, helio, row, rung) {
    const earth = sun.map(x => -x), o = row * EARTH_ROW;
    const jpl = helio.subarray(o, o + 6), r = helio.subarray(o + 6 + 6 * rung, o + 12 + 6 * rung);
    const fine = Array.from(jpl, (v, k) => v + r[k]);
    Object.assign(f, {
        body: 'earth', earth,
        position: distance(earth, jpl, 0), velocity: distance(earth, jpl, 3),
        numerical: distance(earth, fine, 0), numericalV: distance(earth, fine, 3),
        model: Math.hypot(r[0], r[1], r[2]), modelV: Math.hypot(r[3], r[4], r[5]),
        err: [0, 1, 2].map(k => earth[k] - jpl[k]),
    });
    addObservables(f, earth, jpl);
}

// ladder.f32: per moon.f64 row, rungs 2..6 × (DOP853 Moon − DE440 Moon), 6 SI values.
export const LADDER_RUNGS = 5;
export function decodeLadder(buffer) {
    const src = new DataView(buffer), n = 4748 * LADDER_RUNGS * 6;
    if (src.byteLength !== 4 * n) throw new Error('Incomplete force-model reference.');
    const out = Float64Array.from({ length: n }, (_, i) => src.getFloat32(4 * i, true));
    if (!out.every(Number.isFinite)) throw new Error('Invalid force-model reference.');
    return out;
}

/**
 * settings: { days, level, model } with model 0..6 (forces.js RUNGS), or the
 * original { days, level, j2 }. Rungs 0 and 1 run the original gravity-lab
 * path; rungs 2..6 need `ladder` = { meta: ladder.json, resid: decodeLadder(...) }.
 */
export function benchmark(epoch, table, settings, method, ladder, helio) {
    const {days, level} = settings;
    const model = settings.model ?? (settings.j2 ? 1 : 0);
    if (!SPANS.includes(days) || !STEPS[level] || !METHODS[method] || !(model >= 0 && model <= 6)) throw new Error('Unknown run settings.');
    const earthBody = settings.body === 'earth';
    if (earthBody && !helio) throw new Error('Earth reference not loaded.');
    if (model >= 2) return ladderBenchmark(epoch, table, ladder, {days, level, model}, method, earthBody ? helio : null);
    const j2 = model === 1;
    const bodies = initialBodies(epoch);
    const opts = { ctrl:{errPrev:1}, J2:j2 ? {
        centerIdx:1, J2:epoch.j2, mu:epoch.gm[1], R_eq:epoch.radius,
    } : null };
    const rk4 = classical(bodies,opts);
    const energy = () => totalEnergy(bodies).total + totalJ2PotentialEnergy(bodies,opts.J2);
    // A fixed quadrupole can torque the orbit. Only its axial projection
    // is invariant, so report Lz for BOTH models.
    const axial = () => totalAngularMomentum(bodies)[2];
    const e0=energy(), l0=axial(), frames=[];
    let t=0, next=STEPS[level], steps=0;
    for (let i=0; i<table.length && table[i]<=days*DAY; i+=ROW) {
        const target=table[i];
        if (days===3652 && target%DAY) continue;
        while (target-t>1e-7) {
            const remaining=target-t;
            let h=Math.min(remaining,STEPS[level]);
            if (method===0) rk4(h);
            else if (method===2) yoshida4Step(bodies,h,opts);
            else {
                const result=rkf78Step(bodies,Math.min(next,remaining),TOLS[level],opts);
                h=result.h; next=result.hNext;
                if (!(h>0 && next>0)) throw new Error('Adaptive step failed.');
            }
            steps++;
            t=h===remaining ? target : t+h;
        }
        const moon=relative(bodies,2), sun=relative(bodies,0);
        const jpl=table.subarray(i+1,i+7), start=i+(j2?13:7), fine=table.subarray(start,start+6);
        const f={
            t:target,steps,moon,sun,tide:solarTide(sun,moon,epoch.gm[0]),
            position:distance(moon,jpl,0), velocity:distance(moon,jpl,3),
            numerical:distance(moon,fine,0), numericalV:distance(moon,fine,3),
            err:[0,1,2].map(k=>moon[k]-jpl[k]),
            model:distance(fine,jpl,0), modelV:distance(fine,jpl,3),
            energy:Math.abs((energy()-e0)/e0), angular:Math.abs((axial()-l0)/l0),
        };
        addObservables(f,moon,jpl);
        if (earthBody) scoreEarth(f,sun,helio,i/ROW,model);
        f.solarAcceleration=Math.hypot(...f.tide.slice(0,3));
        f.solarJerk=Math.hypot(...f.tide.slice(3));
        if (![f.solarAcceleration,f.solarJerk,f.position,f.velocity,f.energy,f.angular,f.numerical].every(Number.isFinite))
            throw new Error('Non-finite orbit. Try a smaller step.');
        frames.push(f);
    }
    if (frames.at(-1)?.t!==days*DAY) throw new Error('Reference ends early.');
    return frames;
}

// Rungs 2..6: the same sampling and bookkeeping on forces.js's model. Energy
// and axial angular momentum are reported as null: a precessing pole and a
// librating Moon are prescribed in time, and 1PN conserves a different
// energy, so none of these models has the Newtonian invariants to check.
function ladderBenchmark(epoch, table, ladder, {days, level, model}, method, helio) {
    if (!ladder) throw new Error('Force-model reference not loaded.');
    const m = makeModel(ladder.meta, model);
    const y = Float64Array.from(ladder.meta.initial.slice(0, 6*m.n));
    const ctrl = {errPrev:1}, col = model - 2;
    const frames = [];
    let t=0, next=STEPS[level], steps=0;
    for (let i=0; i<table.length && table[i]<=days*DAY; i+=ROW) {
        const target=table[i], row=i/ROW;
        if (days===3652 && target%DAY) continue;
        while (target-t>1e-7) {
            const remaining=target-t;
            let h=Math.min(remaining,STEPS[level]);
            if (method===0) rk4Model(m,t,y,h);
            else if (method===2) yoshidaModel(m,t,y,h);
            else {
                const result=rkfModel(m,t,y,Math.min(next,remaining),TOLS[level],ctrl);
                h=result.h; next=result.hNext;
                if (!(h>0 && next>0)) throw new Error('Adaptive step failed.');
            }
            steps++;
            t=Math.abs(h-remaining)<1e-7 ? target : t+h;
        }
        const moon=[0,1,2,3,4,5].map(k=>y[12+k]-y[6+k]);
        const sun=[0,1,2,3,4,5].map(k=>y[k]-y[6+k]);
        const jpl=table.subarray(i+1,i+7);
        const off=(row*LADDER_RUNGS+col)*6, r=ladder.resid.subarray(off,off+6);
        const fine=Array.from(jpl,(v,k)=>v+r[k]);
        const f={
            t:target,steps,moon,sun,tide:solarTide(sun,moon,epoch.gm[0]),
            position:distance(moon,jpl,0), velocity:distance(moon,jpl,3),
            numerical:distance(moon,fine,0), numericalV:distance(moon,fine,3),
            model:Math.hypot(r[0],r[1],r[2]), modelV:Math.hypot(r[3],r[4],r[5]),
            err:[0,1,2].map(k=>moon[k]-jpl[k]),
            energy:null, angular:null,
        };
        addObservables(f,moon,jpl);
        if (helio) scoreEarth(f,sun,helio,row,model);
        f.solarAcceleration=Math.hypot(...f.tide.slice(0,3));
        f.solarJerk=Math.hypot(...f.tide.slice(3));
        if (![f.solarAcceleration,f.solarJerk,f.position,f.velocity,f.numerical].every(Number.isFinite))
            throw new Error('Non-finite orbit. Try a smaller step.');
        frames.push(f);
    }
    if (frames.at(-1)?.t!==days*DAY) throw new Error('Reference ends early.');
    return frames;
}
export { rungFlags };

// The error to DE440 expressed as what would be measured (measure.js).
const OBS_KEYS=['radial','along','cross','range','angle','timing'];
export const OBSERVABLE_METRICS=OBS_KEYS;
function addObservables(f,moon,jpl) {
    const o=observables(moon,jpl);
    for (const k of OBS_KEYS) f[k]=o[k];
}

/**
 * What each force does to the Moon's orbit, read off the baked DOP853
 * solutions (no integration here): rung k's state minus rung k−1's at every
 * sample the runs use. Rungs 0 and 1 come from moon.f64's own columns,
 * rungs 2..6 from ladder.f32. Returns one array of frames per force k = 1..6.
 */
export function forceBudget(table, resid, days, helio = null) {
    const out=Array.from({length:6},()=>[]);
    for (let i=0; i<table.length && table[i]<=days*DAY; i+=ROW) {
        if (days===3652 && table[i]%DAY) continue;
        const row=i/ROW;
        if (helio) {
            const o=row*EARTH_ROW, ref=Array.from(helio.subarray(o,o+6));
            const res=Array.from({length:7},(_,k)=>Array.from(helio.subarray(o+6+6*k,o+12+6*k)));
            forceContributions(ref,res).forEach((c,k)=>out[k].push({t:table[i],...c}));
            continue;
        }
        const jpl=table.subarray(i+1,i+7);
        const res=[
            Array.from({length:6},(_,k)=>table[i+7+k]-jpl[k]),
            Array.from({length:6},(_,k)=>table[i+13+k]-jpl[k]),
        ];
        for (let c=0;c<LADDER_RUNGS;c++) res.push(Array.from(resid.subarray((row*LADDER_RUNGS+c)*6,(row*LADDER_RUNGS+c)*6+6)));
        forceContributions(Array.from(jpl),res).forEach((o,k)=>out[k].push({t:table[i],...o}));
    }
    return out;
}
