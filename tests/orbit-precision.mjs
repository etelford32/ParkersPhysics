// Run with node tests/orbit-precision.mjs. No downloads or dependencies.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {benchmark, decode, solarTide, METHODS, STEPS, SPANS} from '../js/orbit-precision/benchmark.js';

const file=name=>readFileSync(new URL('../data/orbit-precision/'+name,import.meta.url));
const epoch=JSON.parse(file('epoch.json'));
const raw=Uint8Array.from(file('moon.f64')).buffer;
const table=decode(raw);
assert.throws(()=>decode(raw.slice(0,-8)),/Incomplete/);
assert.equal(epoch.jd,2460401.5);
assert.deepEqual(epoch.initial.slice(6),Array.from(table.slice(1,7)));
const peak=(run,key)=>Math.max(...run.map(f=>f[key]));
function between(v,min,max) {
    assert.ok(v>=min && v<=max, v+' outside ['+min+', '+max+']');
}
// Independent central difference of the differential solar acceleration.
// Linear position extrapolation is sufficient here since the field has
// no velocity dependence and we only need its first time derivative.
const sun=epoch.initial.slice(0,6), moon=epoch.initial.slice(6);
const tide=solarTide(sun,moon,epoch.gm[0]);
function acceleration(dt) {
    const at=v=>v.slice(0,3).map((a,i)=>a+dt*v[i+3]);
    const field=r=>r.map(x=>epoch.gm[0]*x/Math.hypot(...r)**3);
    const earth=field(at(sun));
    return field(at(sun).map((x,i)=>x-at(moon)[i])).map((x,i)=>x-earth[i]);
}
for (let i=0;i<3;i++) {
    between(Math.abs(tide[i]-acceleration(0)[i]),0,1e-16);
    between(Math.abs(tide[i+3]-(acceleration(60)[i]-acceleration(-60)[i])/120),0,1e-18);
}
let count=0;
for (const days of SPANS) for (const j2 of [true,false]) {
    const index=SPANS.indexOf(days);
    const delta=epoch.refinementMeters[Number(j2)][index];
    between(delta,0,[.0001,.003,.2][index]);
    const target=(j2?[313.72,4647.3,64286]:[844.12,13603,144350])[index];
    for (const [method,name] of METHODS.entries()) {
        const errors=[];
        for (const level of STEPS.keys()) {
            const run=benchmark(epoch,table,{days,j2,level},method);
            count++;
            const step=(days===3652?24:6)*3600;
            assert.equal(run.length,days*86400/step+1);
            between(run[0].position,0,.0001);
            between(run[0].velocity,0,1e-9);
            if (method!==1) assert.equal(run.at(-1).steps,days*86400/STEPS[level]);
            between(peak(run,'energy'),0,1e-8);
            between(peak(run,'angular'),0,1e-9);
            between(peak(run,'model'),target*.999,target*1.001);
            for (const [i,f] of run.entries()) {
                assert.equal(f.t,i*step);
                assert.ok(i===0||f.steps>run[i-1].steps);
                // The two separation vectors add, their magnitudes obey triangle inequalities.
                between(f.position,Math.abs(f.model-f.numerical)-1e-7,f.model+f.numerical+1e-7);
                between(f.velocity,Math.abs(f.modelV-f.numericalV)-1e-10,f.modelV+f.numericalV+1e-10);
            }
            errors.push(peak(run,'numerical'));
            if (days===30 && j2 && level===1) {
                const low=[314.2,313.5,295.4], high=[314.5,313.9,295.7];
                between(peak(run,'position'),low[method],high[method]);
                between(peak(run,'velocity'),.0008,.0009);
                console.log(name, '30-day J2 peak vs DE440 (m)',peak(run,'position').toFixed(3));
            }
        }
        if (days===30) {
            if (method!==1) between(errors[1]/errors[2],13,19);
            else between(Math.max(...errors),0,.1);
        }
    }
}
console.log(count+' orbit comparisons passed');
