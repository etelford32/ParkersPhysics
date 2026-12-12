// Run with node tests/orbit-precision-ladder.mjs. No downloads or dependencies.
// Gates the force-model ladder (js/orbit-precision/forces.js) and the live
// mode (js/orbit-precision/live.js) against the baked DE440 data, against
// the numpy implementation of the same formulas, and against closed-form physics.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {benchmark, decode, decodeLadder, METHODS, SPANS} from '../js/orbit-precision/benchmark.js';
import {RUNGS, FULL_MODEL, makeModel, propagate, moonAxes, precessionMatrix, precessionPole} from '../js/orbit-precision/forces.js';
import {decodeLive, createLive, liveRange, tdbFromUtcMs, utcMsToJd, meeusMoonJ2000, phase} from '../js/orbit-precision/live.js';

const file=name=>Uint8Array.from(readFileSync(new URL('../data/orbit-precision/'+name,import.meta.url))).buffer;
const epoch=JSON.parse(readFileSync(new URL('../data/orbit-precision/epoch.json',import.meta.url)));
const meta=JSON.parse(readFileSync(new URL('../data/orbit-precision/ladder.json',import.meta.url)));
const table=decode(file('moon.f64'));
const ladder={meta,resid:decodeLadder(file('ladder.f32'))};
const peak=(run,key)=>Math.max(...run.map(f=>f[key]));
function between(v,min,max,what='') {
    assert.ok(v>=min && v<=max, what+' '+v+' outside ['+min+', '+max+']');
}
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

// 1. The bake: its ids are the page's, it starts from the benchmark's own state,
//    and its measured ladder is what the method text and CLAUDE.md quote.
assert.deepEqual(meta.rungs.map(r=>r.id),RUNGS.map(r=>r.id));
assert.equal(meta.jd,epoch.jd);
assert.equal(meta.sha256,epoch.sha256);
const init=meta.initial;
const geo=k=>[0,1,2,3,4,5].map(i=>init[6*k+i]-init[6+i]);
between(dist(geo(0),epoch.initial.slice(0,3)),0,1e-3,'Sun seed');
// Differencing barycentric states rounds at ~1e-5 m (an ulp of 1.5e11 m is 3e-5).
between(dist(geo(2),epoch.initial.slice(6,9)),0,1e-4,'Moon seed');
const quoted=[[313.78,4642.5,64010],[264.45,3747.3,37916],[47.82,688.07,6730.7],[19.92,287.90,2725.8],[.1078,4.419,267.84]];
quoted.forEach((row,r)=>row.forEach((v,s)=>between(meta.peakGap[r][s],v*.999,v*1.001,RUNGS[r+2].id+' '+SPANS[s]+' d')));
// Each rung after the first two closes part of the gap; the reference's own
// refinement sensitivity stays far below every gap it is compared with.
for (let r=1;r<5;r++) for (let s=0;s<3;s++) assert.ok(meta.peakGap[r][s]<meta.peakGap[r-1][s]);
meta.refinementMeters.forEach((row,r)=>row.forEach((v,s)=>assert.ok(v<meta.peakGap[r][s]/50, 'refinement '+r+' '+s)));

// 2. The JavaScript model reproduces the numpy one. RKF 7/8 at standard
//    precision must sit far inside the model gap for every rung and span.
for (let model=2;model<=FULL_MODEL;model++) for (const days of [30,365]) {
    const run=benchmark(epoch,table,{days,level:1,model},1,ladder);
    const gap=meta.peakGap[model-2][SPANS.indexOf(days)];
    between(peak(run,'model'),gap*.999,gap*1.001,'model gap '+model+' '+days);
    between(peak(run,'numerical'),0,days===30?.05:1,'JS vs numpy, rung '+model+', '+days+' d');
    between(peak(run,'position'),gap-peak(run,'numerical')-1e-6,gap+peak(run,'numerical')+1e-6,'triangle '+model);
    assert.equal(run[0].energy,null);
    assert.equal(run.length,days*4+1);
}
// The headline: the full model meets the lab's 100 m target with three
// orders of magnitude to spare, and every integrator runs it.
const full=METHODS.map((_,m)=>benchmark(epoch,table,{days:30,level:2,model:FULL_MODEL},m,ladder));
full.forEach((run,m)=>between(peak(run,'position'),0,m===2?2.5:.2,METHODS[m]+' full model, fine'));
// Negative control: the same run without relativity is hundreds of times worse.
between(peak(benchmark(epoch,table,{days:30,level:1,model:3},1,ladder),'position'),200,300,'no relativity');

// 3. Relativity, against closed-form physics: a two-body Sun–Mercury orbit
//    under the EIH equations precesses by 6πGM/(c²a(1−e²)) per orbit — the
//    43″ per century Einstein explained. The Newtonian rung must not precess.
function perihelionRate(model) {
    const mu=meta.gm[0], a=5.7909e10, e=.2056, rp=a*(1-e), vp=Math.sqrt(mu*(1+e)/rp);
    const fake={...meta,gm:[mu,2.2032e13,0],earth:{...meta.earth,J2:0,J3:0,J4:0}};
    const m=makeModel(fake,model);
    const y=new Float64Array(18); y[6]=rp; y[10]=vp; y[12]=1e15;
    const lrl=()=>{
        const r=[y[6]-y[0],y[7]-y[1],y[8]-y[2]], v=[y[9]-y[3],y[10]-y[4],y[11]-y[5]], R=Math.hypot(...r);
        const h=[r[1]*v[2]-r[2]*v[1],r[2]*v[0]-r[0]*v[2],r[0]*v[1]-r[1]*v[0]];
        const vxh=[v[1]*h[2]-v[2]*h[1],v[2]*h[0]-v[0]*h[2],v[0]*h[1]-v[1]*h[0]];
        return Math.atan2(vxh[1]/mu-r[1]/R, vxh[0]/mu-r[0]/R);
    };
    const P=2*Math.PI*Math.sqrt(a**3/mu), orbits=10, w0=lrl();
    let t=0, h=3600;
    for (let k=0;k<orbits;k++) { h=propagate(m,t,y,P,1e-14,h); t+=P; }
    return {perOrbit:(lrl()-w0)/orbits, expected:6*Math.PI*mu/(meta.c**2*a*(1-e*e))};
}
{
    const gr=perihelionRate(4), newton=perihelionRate(3);
    between(gr.perOrbit/gr.expected,.99,1.01,'EIH perihelion advance');
    const centuries=gr.perOrbit*(36525*86400/(2*Math.PI*Math.sqrt(5.7909e10**3/meta.gm[0])))*206264.806;
    between(centuries,42.5,43.5,'arcsec per century');
    between(Math.abs(newton.perOrbit),0,gr.expected/200,'Newtonian control');
    console.log('EIH perihelion advance '+centuries.toFixed(2)+'″/century (Einstein: 42.98)');
}

// 4. Orientations. The IAU lunar prime meridian faces Earth to within the
//    optical libration (< 8.2° in longitude, 6.9° in latitude); the precession
//    matrix is a rotation whose third row is the pole the force model uses.
for (let i=0;i<table.length;i+=19*97) {
    const jd=epoch.jd+table[i]/86400, ax=moonAxes(jd), moon=table.subarray(i+1,i+4), r=Math.hypot(...moon);
    const c=-(ax[0]*moon[0]+ax[1]*moon[1]+ax[2]*moon[2])/r;
    between(Math.acos(Math.min(1,c))*180/Math.PI,0,11,'lunar libration');
    between(Math.hypot(ax[0],ax[1],ax[2]),1-1e-12,1+1e-12);
    between(Math.abs(ax[0]*ax[6]+ax[1]*ax[7]+ax[2]*ax[8]),0,1e-12);
}
{
    const jd=2460401.5, P=precessionMatrix(jd), p=precessionPole(jd);
    for (let i=0;i<3;i++) for (let j=0;j<3;j++)
        between(Math.abs(P[i].reduce((s,x,k)=>s+x*P[j][k],0)-(i===j)),0,1e-14);
    for (let k=0;k<3;k++) between(Math.abs(P[2][k]-p[k]),0,1e-15);
    // 24.25 years of general precession moves the pole ≈ 20.04″/yr.
    between(Math.acos(p[2])*206264.806,485,488,'pole drift since J2000');
}

// 5. The live table. Its rows are DE440 too, baked by another path: the row
//    for 2025-01-01 is moon.f64's own row for day 275.
const live=decodeLive(file('live.f64'),meta), range=liveRange(meta);
assert.equal(range.first,epoch.jd+275);
{
    const p=createLive(meta,live), row0=p.reference(0);
    between(dist(row0,table.subarray(1100*19+1,1100*19+4)),0,1e-4,'live row 0 vs moon.f64 day 275');
    between(dist(p.reference(1),table.subarray(1128*19+1,1128*19+4)),0,1e-4,'live row 1 vs moon.f64 day 282');
    // A week of full-model integration lands within centimetres of DE440's
    // next weekly state, at rows spread over the whole table.
    for (const row of [0,100,200,300,400,520]) {
        const q=createLive(meta,live);
        const s=q.advanceTo(range.first+(row+1)*7-1e-9);
        between(dist(s.moon,q.reference(row+1)),0,.5,'one week from row '+row);
    }
    assert.equal(p.advanceTo(range.first-1),null);
    assert.equal(p.advanceTo(range.last+1),null);
}
// The clock: TDB − UTC is 69.184 s plus at most 1.7 ms.
for (const ms of [Date.UTC(2025,0,1),Date.UTC(2026,6,1),Date.UTC(2035,11,31)])
    between((tdbFromUtcMs(ms)-utcMsToJd(ms))*86400,69.1823,69.1857,'TDB − UTC');
// The quick lunar series the rest of the site uses, measured against DE440
// over the whole live range. It is a display formula, and the page prints
// its distance from the model; this pins how far that is.
{
    let worst=0;
    const p=createLive(meta,live);
    for (let row=0;row<meta.live.rows;row+=4) worst=Math.max(worst,dist(meeusMoonJ2000(range.first+row*7),p.reference(row)));
    between(worst,1e4,1e6,'Meeus ch. 47 top terms vs DE440');
    console.log('Meeus top-terms Moon vs DE440, 2025–2035: worst '+(worst/1000).toFixed(0)+' km');
}
// Phase: a full Moon is fully lit and opposite the Sun.
{
    const f=phase([3.84e8,0,0],[-1.5e11,0,0]);
    between(f.illuminated,.9999,1); between(f.elongation,Math.PI-1e-3,Math.PI);
    const q=phase([0,3.84e8,0],[1.5e11,0,0]);
    assert.ok(q.waxing); between(q.illuminated,.49,.51);
}
console.log('force ladder, relativity, orientation and live checks passed');
