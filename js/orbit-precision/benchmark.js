// All coordinates are J2000 equatorial, in SI. Only the renderer projects them.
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

export function benchmark(epoch, table, {days, level, j2}, method) {
    if (!SPANS.includes(days) || !STEPS[level] || !METHODS[method]) throw new Error('Unknown run settings.');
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
            model:distance(fine,jpl,0), modelV:distance(fine,jpl,3),
            energy:Math.abs((energy()-e0)/e0), angular:Math.abs((axial()-l0)/l0),
        };
        f.solarAcceleration=Math.hypot(...f.tide.slice(0,3));
        f.solarJerk=Math.hypot(...f.tide.slice(3));
        if (![f.solarAcceleration,f.solarJerk,f.position,f.velocity,f.energy,f.angular,f.numerical].every(Number.isFinite))
            throw new Error('Non-finite orbit. Try a smaller step.');
        frames.push(f);
    }
    if (frames.at(-1)?.t!==days*DAY) throw new Error('Reference ends early.');
    return frames;
}
