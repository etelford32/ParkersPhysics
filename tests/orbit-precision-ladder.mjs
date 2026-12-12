// Run with node tests/orbit-precision-ladder.mjs. No downloads or dependencies.
// Gates the force-model ladder (js/orbit-precision/forces.js) and the live
// mode (js/orbit-precision/live.js) against the baked DE440 data, against
// the numpy implementation of the same formulas, and against closed-form physics.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {benchmark, decode, decodeLadder, forceBudget, METHODS, SPANS} from '../js/orbit-precision/benchmark.js';
import {rtnFrame, decompose, observables, forceContributions, rangeRate, angularDiameter, ARCSEC} from '../js/orbit-precision/measure.js';
import {RUNGS, FULL_MODEL, makeModel, propagate, moonAxes, precessionMatrix, precessionPole} from '../js/orbit-precision/forces.js';
import {gmstRad} from '../js/neo-space.js';
import {decodeLive, createLive, liveRange, tdbFromUtcMs, utcMsToJd, meeusMoonJ2000, phase, eclipse, subPoint} from '../js/orbit-precision/live.js';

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
    // next weekly state (the Moon) and decimetres (Earth about the Sun), at rows
    // spread over the whole table. Measured 2026-12-12: Moon median 1.2 cm,
    // worst 3.8 cm; Earth median 19 cm, worst 29 cm.
    for (const row of [0,100,200,300,400,520]) {
        const q=createLive(meta,live), s=q.endOfStep(row);
        between(dist(s.moon,q.reference(row+1)),0,.06,'Moon one week from row '+row);
        between(dist(s.sun,q.referenceSun(row+1)),0,.4,'Earth–Sun one week from row '+row);
        // Negative control: the old check stopped 1e-9 day short of the row,
        // 86 µs of motion — metres for Earth. It must read clearly worse.
        const early=createLive(meta,live).advanceTo(range.first+(row+1)*7-1e-9);
        between(dist(early.sun,q.referenceSun(row+1)),2,3,'1e-9 day short reads Earth ~2.5 m off, row '+row);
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
// Eclipses from the integrated geometry, against the published circumstances
// (NASA/Espenak catalogues): every type in 2025–2027, plus the contacts of the
// 7 Sep 2025 total lunar eclipse (P1 15:28, U1 16:27, U2 17:31, U3 18:53 UT)
// sampled clear of the edges, and an ordinary day as the negative control.
{
    const p=createLive(meta,live);
    const at=iso=>{ const s=p.advanceTo(tdbFromUtcMs(Date.parse(iso))); return eclipse(s.moon,s.sun); };
    const cases=[
        ['2025-09-07T15:10Z',null,null],['2025-09-07T16:00Z','penumbral',null],['2025-09-07T16:50Z','partial',null],
        ['2025-09-07T17:45Z','total',null],['2025-09-07T18:40Z','total',null],['2025-09-07T19:10Z','partial',null],
        ['2026-03-03T11:33Z','total',null],['2026-08-28T04:13Z','partial',null],
        ['2025-09-21T19:41Z',null,'partial'],['2026-02-17T12:12Z',null,'annular'],
        ['2026-08-12T17:46Z',null,'total'],['2027-08-02T10:07Z',null,'total'],['2026-08-12T12:00Z',null,null],
    ];
    for (const [iso,lunar,solar] of cases) {
        const e=at(iso);
        assert.equal(e.lunar,lunar,iso+' lunar');
        assert.equal(e.solar,solar,iso+' solar');
    }
}
// Where the Moon's shadow axis meets Earth at greatest eclipse — the same
// vectors the 3D view shades Earth with — against NASA's published points.
{
    const p=createLive(meta,live);
    for (const [iso,lat,lon] of [['2026-08-12T17:46:06Z',65.2,-25.2],['2027-08-02T10:06:47Z',25.5,33.2]]) {
        const ms=Date.parse(iso), jd=tdbFromUtcMs(ms), s=p.advanceTo(jd), m=s.moon;
        const ax=m.map((x,i)=>x-s.sun[i]), D=Math.hypot(...ax), u=ax.map(x=>x/D), R=6371000;
        const b=m[0]*u[0]+m[1]*u[1]+m[2]*u[2], t=-b-Math.sqrt(b*b-(m[0]**2+m[1]**2+m[2]**2-R*R));
        const sp=subPoint(m.map((x,i)=>x+t*u[i]),gmstRad(utcMsToJd(ms)),jd);
        // Spherical Earth and geocentric latitude here, geodetic there: ~1°.
        between(Math.abs(sp.lat*180/Math.PI-lat),0,1.5,iso+' shadow latitude');
        between(Math.abs(sp.lon*180/Math.PI-lon),0,1.5,iso+' shadow longitude');
    }
}
console.log('force ladder, relativity, orientation, live and eclipse checks passed');

// ─── The measurement kernel (measure.js) ───
// Exact two-body state, so a pure time shift has a known answer.
function kepler(t,{a,e,i,O,w,mu}) {
    const n=Math.sqrt(mu/a**3), M=n*t; let E=M;
    for (let k=0;k<30;k++) E-=(E-e*Math.sin(E)-M)/(1-e*Math.cos(E));
    const c=Math.cos(E), s=Math.sin(E), r=a*(1-e*c), f=Math.sqrt(1-e*e);
    const p=[a*(c-e),a*f*s], v=[-a*n*s/(1-e*c),a*n*f*c/(1-e*c)];
    const rot=([x,y])=>{
        const cw=Math.cos(w),sw=Math.sin(w),cO=Math.cos(O),sO=Math.sin(O),ci=Math.cos(i),si=Math.sin(i);
        const X=cw*x-sw*y, Y=sw*x+cw*y;
        return [cO*X-sO*ci*Y, sO*X+cO*ci*Y, si*Y];
    };
    return [...rot(p),...rot(v)];
}
{
    const orbit={a:384400e3,e:.0549,i:.09,O:.4,w:1.1,mu:4.035e14};
    for (const t of [0,3e5,1.1e6,2e6]) {
        const ref=kepler(t,orbit);
        // the frame is orthonormal and right-handed, and R²+T²+N² = |Δr|²
        const {R,T,N}=rtnFrame(ref);
        const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
        for (const [a,b,want] of [[R,R,1],[T,T,1],[N,N,1],[R,T,0],[T,N,0],[R,N,0]]) between(Math.abs(dot(a,b)-want),0,1e-14,'rtn');
        const d=[123.4,-56.7,890.1], q=decompose(d,ref);
        between(Math.abs(q.radial**2+q.along**2+q.cross**2-dot(d,d))/dot(d,d),0,1e-13,'rtn norm');
        // a pure time shift δ comes back as timing δ, almost all along-track
        for (const delta of [1e-3,0.5,20]) {
            const o=observables(kepler(t+delta,orbit),ref);
            between(Math.abs(o.timing/delta-1),0,2e-4,'timing '+delta);
            between(Math.abs(o.cross),0,1e-6*Math.abs(o.along)+1e-12,'time shift cross');
        }
        // a pure radial stretch is range, at zero angle
        const eps=1e-9, s=ref.map((x,k)=>k<3?x*(1+eps):x), o=observables(s,ref);
        between(Math.abs(o.range-eps*Math.hypot(ref[0],ref[1],ref[2]))/(eps*384400e3),0,1e-6,'range');
        between(o.angle,0,1e-15,'radial angle');
        between(Math.abs(o.roundTrip-2*o.range/299792458),0,1e-20,'round trip');
        // one milliarcsecond of rotation is read as one milliarcsecond — and
        // acos of the dot product (the negative control) cannot see it.
        const th=1e-3*ARCSEC, rot=[ref[0]*Math.cos(th)-ref[1]*Math.sin(th),ref[0]*Math.sin(th)+ref[1]*Math.cos(th),ref[2]];
        const r0=Math.hypot(ref[0],ref[1]), r3=Math.hypot(ref[0],ref[1],ref[2]);
        const expect=Math.asin(r0/r3*Math.sin(th));   // the rotation is about z, so the angle shrinks by r_xy/r
        const got=observables([...rot,0,0,0],ref).angle;
        between(Math.abs(got/expect-1),0,1e-6,'mas angle');
        const naive=Math.acos(Math.min(1,dot(rot,ref)/(r3*Math.hypot(...rot))));
        assert.ok(Math.abs(naive/expect-1)>0.01,'acos should fail at a milliarcsecond (control): '+naive/expect);
        // range rate is the radial velocity; angular diameter of the Moon ~0.5°
        between(Math.abs(rangeRate(ref)-dot(ref,ref.slice(3))/r3),0,1e-9,'range rate');
        between(angularDiameter(ref,1738e3)*180/Math.PI,0.45,0.6,'angular diameter');
    }
}
// The force budget telescopes: the six contributions add back exactly to the
// full model's error minus the point-mass error, component by component.
{
    for (const days of SPANS) {
        const b=forceBudget(table,ladder.resid,days);
        assert.equal(b.length,6);
        let row=0;
        for (let i=0;i<table.length&&table[i]<=days*86400;i+=19) {
            if (days===3652&&table[i]%86400) continue;
            const jpl=Array.from(table.subarray(i+1,i+7));
            const r0=[0,1,2].map(k=>table[i+7+k]-jpl[k]);
            const r6=Array.from(ladder.resid.subarray((i/19*5+4)*6,(i/19*5+4)*6+3));
            const want=decompose(r6.map((v,k)=>v-r0[k]),jpl);
            for (const c of ['radial','along','cross']) {
                const sum=b.reduce((acc,force)=>acc+force[row][c],0);
                between(Math.abs(sum-want[c]),0,1e-6+1e-9*Math.abs(want[c]),days+'d telescope '+c);
            }
            row++;
        }
        assert.equal(row,b[0].length);
    }
    // Measured on the bake, pinned as measured (not physics claims to tune toward):
    // over 30 days relativity's effect on the Moon is almost purely along-track
    // (the Moon runs ~0.3 s behind where Newton puts it), and the full model's
    // remaining gap to DE440 ends at ~0.1 ms of timing.
    const b30=forceBudget(table,ladder.resid,30), rel=b30[3].at(-1);
    between(Math.abs(rel.along)/rel.magnitude,0.99,1,'relativity along-track share');
    between(rel.timing,-0.31,-0.29,'relativity timing (s)');
    const run=benchmark(epoch,table,{days:30,level:1,model:FULL_MODEL},1,ladder), end=run.at(-1);
    between(Math.abs(end.timing),0,2e-4,'full-model timing at 30 d');
    between(end.angle/ARCSEC*1e3,0,0.2,'full-model angle (mas) at 30 d');
    between(Math.abs(end.radial**2+end.along**2+end.cross**2-end.position**2)/end.position**2,0,1e-10,'frame rtn identity');
}
console.log('measurement kernel: RTN, timing, range, milliarcsecond angle and force budget checks passed');


// 9. From an observatory (js/orbit-precision/observe.js): a laser shot from a
//    station to a reflector. Identities and independent physics, each with a
//    control where one exists.
{
    const O=await import('../js/orbit-precision/observe.js');
    const jdUtc=2461022.3, jdTdb=jdUtc+69.184/86400;
    // (a) Without nutation the station chain is EXACTLY live.js subPoint's inverse.
    for (const st of O.STATIONS) {
        const v=O.stationAt({lat:st.lat,lon:st.lon,h:0},jdUtc,jdTdb,{nutation:false}).r;
        const sp=subPoint(v,gmstRad(jdUtc),jdTdb), g=O.geodeticToEcef(st.lat,st.lon,0).r;
        between(Math.abs(sp.lat-Math.atan2(g[2],Math.hypot(g[0],g[1]))),0,1e-12,st.id+' station latitude identity');
        between(Math.abs(sp.lon-st.lon*Math.PI/180),0,1e-12,st.id+' station longitude identity');
    }
    // (b) Nutation: the true equinox, in mean coordinates, sits at RA −Δψ cos ε, Dec −Δψ sin ε
    //     (first order). The sign-flipped rotation (the control) lands on the other side.
    {
        const {nutation}=await import('../js/sun-precise.js');
        const n=nutation((jdTdb-2451545)/36525), m=O.trueToMean([1,0,0],n.eps0,n.dPsi,n.eps);
        between(Math.atan2(m[1],m[0])/(-n.dPsi*Math.cos(n.eps)),0.999,1.001,'equation of the equinoxes');
        between(Math.asin(m[2])/(-n.dPsi*Math.sin(n.eps)),0.99,1.01,'equinox declination shift');
        const bad=O.trueToMean([1,0,0],-n.eps0,-n.dPsi,-n.eps);
        assert.ok(Math.atan2(bad[1],bad[0])/(-n.dPsi*Math.cos(n.eps))<0,'control: reversed nutation must fail');
    }
    // (c) Shapiro: the closed form is the integral of 2GM/(c³r) along the straight path.
    {
        const a=[6.4e6,1e5,0], b=[-3.2e8,2.4e8,1e7], c=[0,0,0];
        let sum=0; const N=200000;
        for (let i=0;i<N;i++) { const t=(i+0.5)/N, p=a.map((x,k)=>x+t*(b[k]-x)); sum+=1/Math.hypot(...p); }
        const numeric=2*O.GM.earth/O.C**3*sum*Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])/N;
        between(Math.abs(O.shapiro(O.GM.earth,a,b,c)/numeric-1),0,1e-6,'Shapiro closed form vs integral');
    }
    // (d) Troposphere: zenith = Saastamoinen × the wavelength ratio; the mapping is 1 at the zenith
    //     and below 1/sin e (the flat-atmosphere bound) near the horizon.
    {
        const st=O.STATIONS[0], P=O.pressureAt(st.h), z=O.troposphere(Math.PI/2,st);
        between(Math.abs(z/(0.0022768*P/(1-0.00266*Math.cos(2*st.lat*Math.PI/180)-0.00028*st.h/1000)*O.wavelengthFactor(0.532)/0.965)-1),0,1e-3,'zenith delay');
        between(O.troposphere(10*Math.PI/180,st)/z,4,1/Math.sin(10*Math.PI/180),'mapping at 10°');
        between(z,1.6,1.9,'Apache Point zenith delay (m)');
    }
    // (e) The reflector at selenographic (0, 0) faces Earth within the libration (< 10°).
    {
        const live=createLive(meta,decodeLive(file('live.f64'),meta)), s=live.advanceTo(jdTdb);
        const off=O.reflectorOffset({lat:0,lon:0,r:1737400},jdTdb), rm=Math.hypot(...s.moon);
        const cosA=-(off[0]*s.moon[0]+off[1]*s.moon[1]+off[2]*s.moon[2])/(1737400*rm);
        between(cosA,Math.cos(10*Math.PI/180),1,'sub-Earth point near (0,0)');
        // (f) A shot that sees the Moon: every leg is solved, so re-measuring the
        //     geometry from the exported pieces closes to micrometres.
        const shots=[];
        for (let h=0;h<24;h+=0.5) {
            const ju=jdUtc+h/24, jt=ju+69.184/86400, st=live.advanceTo(jt);
            for (const site of O.STATIONS) {
                const shot={bary:st.bary,jdTdb:jt,jdUtc:ju,site,refl:O.REFLECTORS[0]};
                const r=O.roundTrip(shot,{tide:false});        // the re-measurement below has no tide
                if (r.visible) shots.push({shot,r});
            }
        }
        assert.ok(shots.length>20,'some shots see the Moon');
        for (const {shot,r} of shots.slice(0,40)) {
            const B=O.quadraticBodies(shot.bary);
            const S=dt=>{ const [,E]=B(dt); const s=O.stationAt(shot.site,shot.jdUtc+dt/86400,shot.jdTdb+dt/86400).r; return [E[0]+s[0],E[1]+s[1],E[2]+s[2]]; };
            const R=dt=>{ const [,,M]=B(dt); const o=O.reflectorOffset(shot.refl,shot.jdTdb+dt/86400); return [M[0]+o[0],M[1]+o[1],M[2]+o[2]]; };
            const shap=(r.pieces.shapiroSun+r.pieces.shapiroEarth+r.pieces.shapiroMoon)*2/O.C;
            const geom=dist(R(r.bounce),S(0))+dist(S(r.vacuum),R(r.bounce));
            between(Math.abs(geom/O.C+shap-r.vacuum)*O.C,0,1e-3,'light-time closure (m)');
            // The flight correction, from first principles: the mean of the two legs is the
            // station–reflector distance AT THE BOUNCE plus the transverse wander of the
            // station during each leg, |Δ⊥|²/2ρ per leg, plus half the legs' inequality (Earth's 30 km/s barycentric
            // motion makes that ~2 m — it is why the solve is done in this frame).
            const f=dt=>dist(R(dt),S(dt)), Rb=R(r.bounce), u0=S(r.bounce).map((x,k)=>Rb[k]-x), rho=Math.hypot(...u0);
            const perp2=d=>{ const p=(d[0]*u0[0]+d[1]*u0[1]+d[2]*u0[2])/rho; return d[0]**2+d[1]**2+d[2]**2-p*p; };
            const d1=S(r.bounce).map((x,k)=>x-S(0)[k]), d2=S(r.vacuum).map((x,k)=>x-S(r.bounce)[k]);
            const half=((d1[0]-d2[0])*u0[0]+(d1[1]-d2[1])*u0[1]+(d1[2]-d2[2])*u0[2])/(2*rho);   // the legs are unequal: ½ û·(Δ₁ − Δ₂)
            const expect=f(r.bounce)+half+(perp2(d1)+perp2(d2))/(4*rho)-f(0);
            between(Math.abs(r.pieces.lightTime-expect),0,0.05,'light-time correction vs bounce geometry (m)');
            const rate=f(0.5)-f(-0.5);
            assert.ok(Math.abs(r.pieces.lightTime-rate*r.bounce)>0.5||Math.abs(rate)<1,'control: the first-order ρ̇·t₁ alone misses the transverse term');
            between(r.pieces.shapiroSun,7,9,'solar Shapiro (m)');
            between(r.pieces.shapiroEarth,0.03,0.1,'Earth Shapiro (m)');
            between(r.reflectorZenith,0,Math.PI/4,'reflector sees Earth');
        }
        // (g) The budget's Earth-rotation term is the station's rotational speed
        //     along the line of sight times 0.9 s (the definitional UT1 − UTC bound).
        const {shot,r:mid}=shots[Math.floor(shots.length/2)];
        const b=O.errorBudget(shot,{tide:false}), ut1=b.rows.find(x=>x.id==='ut1').m;
        const st=O.stationAt(shot.site,shot.jdUtc,shot.jdTdb), w=7.2921150e-5;
        const vel=[-w*st.r[1],w*st.r[0],0];                     // ω × r about (near) the J2000 pole
        const B=O.quadraticBodies(shot.bary), M=B(mid.bounce)[2], E=B(0)[1];
        const los=[0,1,2].map(k=>M[k]-E[k]-st.r[k]), L=Math.hypot(...los);
        const along=Math.abs(vel[0]*los[0]+vel[1]*los[1]+vel[2]*los[2])/L;
        between(ut1/(along*0.9),0.95,1.05,'UT1 budget = rotation speed × 0.9 s');
        const known=O.errorBudget(shot,{ut1Known:true}).rows.find(x=>x.id==='ut1').m;
        between(known,0,0.05,'UT1 term once entered (m)');
        between(b.total,ut1,1e4,'total is at least the largest term');
    }
    console.log('observatory: station frame identity, nutation, Shapiro, troposphere, light-time closure and budget checks passed');
}

// 10. Published coordinates, polar motion, the solid-Earth tide and the baked
//     IERS Bulletin A table (2026-12-12). Identities and closed forms, each
//     with a control.
{
    const O=await import('../js/orbit-precision/observe.js');
    const AS=Math.PI/648000;
    // (a) Polar motion: W carries the celestial intermediate pole, (x_p, −y_p, 1)
    //     in the ITRS, onto the z axis. The y_p sign flipped (the IERS 'y toward
    //     90° W' convention misread as east) misses it by 2·y_p — the control.
    {
        const xp=0.25*AS, yp=0.38*AS, cip=[xp,-yp,1], n=Math.hypot(...cip), u=cip.map(x=>x/n);
        const w=O.polarMotion(u,xp,yp);
        between(Math.hypot(w[0],w[1]),0,1e-12,'polar motion: CIP → z');
        const rx=(v,a)=>[v[0],Math.cos(a)*v[1]-Math.sin(a)*v[2],Math.sin(a)*v[1]+Math.cos(a)*v[2]];
        const ry=(v,a)=>[Math.cos(a)*v[0]+Math.sin(a)*v[2],v[1],-Math.sin(a)*v[0]+Math.cos(a)*v[2]];
        const bad=ry(rx(u,yp),-xp);
        assert.ok(Math.hypot(bad[0],bad[1])>1.9*yp,'control: y_p with the wrong sign misses the CIP');
    }
    // (b) Published stations reproduce the printed numbers at their epoch, and
    //     move by exactly velocity × time; geodetic ↔ Earth-fixed round-trips.
    {
        for (const st of O.STATIONS.filter(x=>x.published)) {
            const P=st.published, r=O.publishedEcef(P,P.epochJd);
            between(Math.abs(Math.hypot(r[0],r[1])-P.rcos),0,1e-6,st.id+' r cos φ as printed');
            between(Math.abs(r[2]-P.rsin),0,1e-6,st.id+' r sin φ as printed');
            between(Math.abs((((Math.atan2(r[1],r[0])*180/Math.PI-P.lonDeg)%360)+540)%360-180),0,1e-10,st.id+' longitude as printed');
            const g=O.geodeticToEcef(st.lat,st.lon,st.h).r;
            between(dist(g,r),0,1e-6,st.id+' geodetic round trip (m)');
            const later=O.publishedEcef(P,P.epochJd+3652.5);
            if (P.cart) between(Math.abs(dist(later,r)-10*Math.hypot(...P.cart)),0,1e-6,st.id+' plate motion over 10 yr');
            else between(Math.abs(Math.hypot(later[0],later[1])-P.rcos-10*P.rcosRate),0,1e-6,st.id+' r cos φ rate over 10 yr');
        }
        assert.ok(O.STATIONS.filter(x=>!x.published).every(x=>x.verified===false&&x.sigma===100),'stations not in the publication stay flagged at ±100 m');
    }
    // (c) Reflectors: the PA → ME rotation preserves length, and it lands on the
    //     mean-Earth coordinates this module carried (from memory) before the
    //     published ones; WITHOUT the rotation they miss by ~0.6 km (the control).
    //     Lunokhod 1 is excluded: the remembered value was the pre-2010 one.
    {
        const old={a15:[26.1333,3.6284,1735476],a11:[0.6734,23.4729,1735474],a14:[-3.6442,-17.4788,1736338],l2:[25.8322,30.9221,1734640]};
        const xyz=([la,lo,r])=>{ const p=la*Math.PI/180,l=lo*Math.PI/180; return [r*Math.cos(p)*Math.cos(l),r*Math.cos(p)*Math.sin(l),r*Math.sin(p)]; };
        for (const rf of O.REFLECTORS) {
            between(Math.abs(Math.hypot(...rf.me)-Math.hypot(...rf.pa)),0,1e-6,rf.id+' PA → ME keeps length');
            if (!old[rf.id]) continue;
            between(dist(rf.me,xyz(old[rf.id])),0,15,rf.id+' published ME vs remembered ME (m)');
            assert.ok(dist(rf.pa,xyz(old[rf.id]))>400,rf.id+' control: unrotated PA misses');
        }
    }
    // (d) The solid-Earth tide, degree 2, against its closed forms: a body
    //     overhead raises the station by h₂(φ), one on the horizon lowers it by
    //     h₂/2, and at 45° the horizontal shift is 3·l₂/2 (in units of the
    //     equilibrium tide). A body so far away that degree 3 vanishes.
    {
        const T=O.TIDE, R=1e17, gm=O.GM.earth*R**3/T.re**4;   // f₂ = 1 exactly
        for (const latDeg of [0,35,90]) {
            const p=latDeg*Math.PI/180, r=[6.37e6*Math.cos(p),0,6.37e6*Math.sin(p)], u=r.map(x=>x/6.37e6);
            const p2=(3*Math.sin(p)**2-1)/2, h2=T.h20+T.h22*p2, l2=T.l20+T.l22*p2;
            const up=O.solidTide(r,p,[{pos:u.map(x=>x*R),gm}]);
            between(Math.abs(up[0]*u[0]+up[2]*u[2]-h2),0,1e-9,'tide overhead = h₂ at '+latDeg+'°');
            between(Math.hypot(up[0]-h2*u[0],up[1],up[2]-h2*u[2]),0,1e-9,'no horizontal shift overhead');
            const side=O.solidTide(r,p,[{pos:[0,R,0],gm}]);
            between(Math.abs(side[0]*u[0]+side[2]*u[2]+h2/2),0,1e-9,'tide on the horizon = −h₂/2');
            const d45=[(u[0]+0)/Math.SQRT2,1/Math.SQRT2,u[2]/Math.SQRT2];
            const t=O.solidTide(r,p,[{pos:d45.map(x=>x*R),gm}]), rad=t[0]*u[0]+t[2]*u[2];
            between(Math.abs(Math.hypot(t[0]-rad*u[0],t[1],t[2]-rad*u[2])-1.5*l2),0,1e-9,'horizontal at 45° = 3l₂/2');
        }
        // The real Moon overhead at mean distance: h₂ × the 0.36 m equilibrium tide ≈ 0.22 m up.
        const up=O.solidTide([6.378e6,0,0],0,[{pos:[384400e3,0,0],gm:O.GM.moon}]);
        between(up[0],0.2,0.24,'lunar tide overhead (m)');
    }
    // (e) The baked IERS Bulletin A table: daily, no leap second inside, values
    //     in their physical ranges, read back exactly at each row and linearly
    //     between, predictions flagged after the last observation.
    {
        const E=JSON.parse(readFileSync(new URL('../data/orbit-precision/eop.json',import.meta.url),'utf8'));
        assert.equal(E.mjd0,60676,'table starts 2025-01-01');
        for (const k of ['xp','yp','exp','eyp','ut1','eut1']) assert.equal(E[k].length,E.n,k+' length');
        for (let i=0;i<E.n;i++) {
            assert.ok(Math.abs(E.ut1[i])<0.9e7&&Math.abs(E.xp[i])<6e5&&Math.abs(E.yp[i])<6e5,'row '+i+' in range');
            if (i) assert.ok(Math.abs(E.ut1[i]-E.ut1[i-1])<5e4,'no leap second at row '+i);
        }
        const k=Math.floor(E.n/2), at=O.eopAt(E,E.mjd0+k);
        between(Math.abs(at.ut1-E.ut1[k]*1e-7),0,1e-15,'eopAt reads the row');
        const mid=O.eopAt(E,E.mjd0+k+0.5);
        between(Math.abs(mid.xp-(E.xp[k]+E.xp[k+1])/2*1e-6*AS),0,1e-18,'eopAt interpolates');
        assert.equal(O.eopAt(E,E.mjd0-1),null,'before the table: null');
        assert.equal(O.eopAt(E,E.mjd0+E.n),null,'after the table: null');
        assert.ok(O.eopAt(E,E.lastObservedMjd-2).predicted===false&&O.eopAt(E,E.lastObservedMjd+3).predicted===true,'observed vs predicted flag');
        assert.ok(E.eut1[E.n-1]>E.eut1[0]*10,'prediction error grows with lead');
        // (f) In a real shot: the tide is decimetres, polar motion metres, plate motion
        //     decimetres, and with Bulletin A's UT1 the Earth-rotation term is
        //     centimetres where it was hundreds of metres.
        const live=createLive(meta,decodeLive(file('live.f64'),meta));
        const mjd=E.lastObservedMjd-10, jdUtc=mjd+2400000.5;
        let done=0;
        for (let h=0;h<24&&done<3;h+=1) {
            const ju=jdUtc+h/24, jt=ju+69.184/86400, s=live.advanceTo(jt), e=O.eopAt(E,mjd+h/24);
            const site=O.STATIONS.find(x=>x.id==='grasse'), shot={bary:s.bary,jdTdb:jt,jdUtc:ju,site,refl:O.REFLECTORS[0]};
            const opts={ut1MinusUtc:e.ut1,polar:[e.xp,e.yp],eop:e};
            const c=O.contributions(shot,opts); if (!c) continue;
            between(Math.abs(c.tide),0,0.45,'tide in a shot (m)');
            between(Math.abs(c.polar),0,0.6*AS*6.4e6,'polar motion in a shot (m)');
            const moved=dist(O.publishedEcef(site.published,jt),O.publishedEcef(site.published,site.published.epochJd));
            between(moved,0.4,0.8,'Grasse has moved since 2000 (m)');
            between(Math.abs(c.plate),0,moved+1e-3,'plate motion in a shot ≤ the displacement (m)');
            const b=O.errorBudget(shot,opts), row=id=>b.rows.find(x=>x.id===id).m;
            between(row('ut1'),0,0.05,'UT1 term with Bulletin A (m)');
            between(row('station'),0,0.1,'published station term (m)');
            between(row('reflector'),0,2,'published reflector term (m)');
            done++;
        }
        assert.ok(done>0,'a Grasse shot on an observed day');
    }
    console.log('published coordinates, polar motion, solid tide and Bulletin A checks passed');
}

