import {METHODS, SPANS, STEPS, TOLS} from './benchmark.js';
import {RUNGS, FULL_MODEL} from './forces.js';
import {viewer, project, surface} from './view.js';
import {gmstRad} from '../neo-space.js';
import {ARCSEC, rangeRate, angularDiameter} from './measure.js';
import * as TL from './timeline.js';
import * as OR from './orient.js';

const $=id=>document.getElementById(id);
const colors=['#59dcff','#ffba68','#c09aff'];
const hints={
    position:'Distance from JPL’s lunar position. The three curves can overlap when the gravity model dominates.',
    velocity:'Magnitude of the lunar velocity difference from JPL, including changes of direction.',
    numerical:'Distance from an independent DOP853 solution with identical forces. Smaller values indicate a closer numerical match.',
    numericalV:'Velocity difference from an independent DOP853 solution with identical forces.',
    solarAcceleration:'The Sun pulls Earth and the Moon in slightly different directions and with different strengths. This measures the difference between those acceleration vectors.',
    solarJerk:'How fast does the solar tide vector change? A change of direction counts even when the magnitude stays constant.',
    energy:'Fractional change in total energy, including the J₂ potential when enabled. Lower is better.',
    angular:'Fractional change in angular momentum along the fixed Earth spin axis. Lower is better.',
    radial:'Error along the line from Earth’s centre to DE440’s Moon (model minus DE440). Positive: the model Moon is farther out.',
    along:'Error along the direction of motion. Positive: the model Moon is ahead on its orbit. Orbit errors usually grow fastest here.',
    cross:'Error perpendicular to the orbit plane: how far the model’s plane is tilted from DE440’s at the Moon.',
    range:'Earth-centre distance of the model Moon minus DE440’s. This is what lunar laser ranging measures, after station and reflector corrections.',
    angle:'Angle between the model and DE440 directions to the Moon, seen from Earth’s centre. At the Moon’s distance one milliarcsecond spans about 1.9 m.',
    timing:'How many seconds the model Moon is ahead (+) or behind (−) DE440’s along its orbit: along-track error divided by orbital speed.',
};
// Earth's orbit around the Sun (the second measured orbit): the same
// quantities, read in the frame of DE440's Earth–Sun orbit.
const earthHints={
    position:'Distance from JPL’s position of Earth’s centre relative to the Sun’s.',
    velocity:'Magnitude of the difference between the model’s and JPL’s velocity of Earth relative to the Sun.',
    numerical:'Earth’s distance from an independent DOP853 solution with identical forces. Smaller values indicate a closer numerical match.',
    numericalV:'Earth’s velocity difference from an independent DOP853 solution with identical forces.',
    radial:'Error along the line from the Sun to DE440’s Earth (model minus DE440). Positive: the model Earth is farther from the Sun.',
    along:'Error along Earth’s direction of motion around the Sun. Positive: the model Earth is ahead on its orbit.',
    cross:'Error perpendicular to Earth’s orbit plane: how far the model’s ecliptic is tilted from DE440’s at Earth.',
    range:'Sun–Earth distance of the model minus DE440’s: what radar and spacecraft ranging to the planets pin down. One astronomical unit is 149,597,870,700 m exactly.',
    angle:'Angle between the model and DE440 directions from the Sun to Earth — equally, the error in the Sun’s direction seen from Earth. At 1 AU one milliarcsecond spans about 725 m.',
    timing:'How many seconds the model Earth is ahead (+) or behind (−) DE440’s along its orbit: along-track error divided by Earth’s orbital speed (about 30 km/s).',
};
const body=()=>settings?.body??'moon';
const hintFor=key=>(body()==='earth'&&earthHints[key])||hints[key];
// The labels that name the body or the centre it is measured from.
function bodyLabels() {
    const earth=body()==='earth';
    $('opt-range').textContent=earth?'Range error from the Sun':'Range error from Earth';
    $('opt-angle').textContent=earth?'Angle seen from the Sun':'Angle seen from Earth';
    $('th-angle').textContent=earth?'Angle from the Sun':'Angle from Earth';
    // Live mode's headline is always the Moon's distance (Earth's is in its readouts).
    $('distance-label').textContent=earth&&mode==='bench'?'Earth–Sun distance':'Earth–Moon distance';
    $('budget-intro').textContent=earth
        ?'Each panel is one force’s effect on Earth’s orbit around the Sun: the solution with it minus the solution without it, both computed by the independent DOP853 integrator and read from the stored files. The three lines split that effect into radial (out from the Sun), along-track (along Earth’s motion) and cross-track (out of the orbit plane), in the frame of DE440’s orbit. Each panel has its own scale. The table follows the timeline.'
        :'Each panel is one force’s effect on the Moon: the solution with it minus the solution without it, both computed by the independent DOP853 integrator and read from the stored files. The three lines split that effect into radial (out from Earth), along-track (along the motion) and cross-track (out of the orbit plane), in the frame of DE440’s orbit. Each panel has its own scale. The table follows the timeline.';
}
const noInvariant='This force model has no Newtonian invariant to check: the pole precesses, the Moon’s orientation is prescribed in time, and relativity conserves a different energy. Choose the point-mass or J₂ rung to see the drift.';
const metric=()=>$('metric').value;
const peak=(run,key)=>Math.max(...run.map(f=>Math.abs(f[key])));
const invariant=key=>key==='energy'||key==='angular';
const SIGNED=new Set(['radial','along','cross','range','timing']);
const scaled=(x,steps)=>{
    const a=Math.abs(x);
    for (const [f,u] of steps) if (a>=f||f===steps.at(-1)[0]) return String(Number((x/f).toPrecision(4))).replace('-','−')+' '+u;
};
const LEN=[[1000,'km'],[1,'m'],[1e-3,'mm'],[1e-6,'µm']];
const fmt=(x,key)=>{
    if (x==null) return '—';
    if (key==='solarAcceleration') return (x*1e6).toFixed(2)+' µm/s²';
    if (key==='solarJerk') return (x*1e12).toFixed(2)+' pm/s³';
    if (invariant(key)) return x.toExponential(2);
    if (key==='angle') return scaled(x/ARCSEC,[[1,'″'],[1e-3,'mas'],[1e-6,'µas']]);
    if (key==='timing') return scaled(x,[[1,'s'],[1e-3,'ms'],[1e-6,'µs'],[1e-9,'ns']]);
    if (key==='velocity'||key.endsWith('V')) return scaled(x,[[1,'m/s'],[1e-3,'mm/s'],[1e-6,'µm/s']]);
    return scaled(x,LEN);
};
const sig=(x,key)=>x===0?'0':(x>0&&SIGNED.has(key)?'+':'')+fmt(x,key);
const label=i=>'<span style="--line:'+colors[i]+'">'+METHODS[i]+'</span>';
const DAY=86400;
const clock=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
const clockSec=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'UTC'});
// UTC calendar arithmetic is only a formatter for the uniform TDB clock.
function date(t) {return new Date(Date.UTC(2024,3,1)+Math.round(t)*1000);}
let runs, paths, settings, worker, graph, gaps, epoch, budget;
let index=0, playing=false, last=0, animation;
let scene3d=null, tracks=null, magnify=0, mode='bench', benchEvents=[], marked=null;
const LIVE_MAGNIFY=1e8;          // live mode: a 0.1 m gap draws as 10,000 km
const renderOrbit=viewer($('orbit'),render);
// Test/capture hook, inert otherwise: what the page is showing, in its own units.
const hook=window.__orbitLab={scene3d:null,
    state:()=>({mode,index,playing,samples:runs?runs[0].length:0,step:runs?step():null,
        jdTdb:mode==='bench'?(epoch?epoch.jd+index*step():null):(live?liveMod.tdbFromUtcMs(simMs):null),
        simMs,rate:Number($('rate').value),body:body(),window:lwin?{from:lwin.from,to:lwin.to,anchorMs}:null}),
    deMoon:()=>deMoon, sun:()=>sunInfo, earthRotation:()=>earthInfo, sunVector:()=>lastSun&&[...lastSun], freezeSpots:false,
    events:()=>(mode==='bench'?benchEvents:lwin?.events??[]).map(e=>({kind:e.kind,label:e.label,type:e.type,t:e.t,
        utcMs:mode==='bench'?Date.UTC(2024,3,1)+(e.t-69.184)*1000:utcMsFromTdb(lwin.from+e.t/DAY)}))};
const step=()=>settings.days===3652?1:.25;
const DENSE=step=>Math.round(step*24/1.5);          // display samples per stored interval

// ─── 3D view, with the 2D projection as the no-WebGL fallback ───
const labels={earth:$('lbl-earth'),moon:$('lbl-moon'),sun:$('lbl-sun'),sunEdge:$('sun-edge'),sunDist:$('sun-dist')};
const ready3d=import('./scene3d.js').then(m=>{
    scene3d=m.createScene($('orbit3d'),labels);
    scene3d.toScene=m.toScene;
    scene3d.setBodyScale($('bigger').checked?8:1);
    hook.scene3d=scene3d;
    $('orbit').hidden=true;
    document.querySelector('.space').classList.add('has-3d');
    if (runs) { buildTracks(); render(); }
    if (mode==='live') liveTrack(true);
}).catch(error=>{
    console.warn('3D view unavailable, using the 2D projection.',error);
    $('orbit3d').hidden=true;
    document.querySelector('.views').hidden=true;
    for (const el of Object.values(labels)) el.hidden=true;
});
for (const b of document.querySelectorAll('[data-view]')) b.onclick=()=>{
    scene3d?.view(b.dataset.view);
    for (const o of document.querySelectorAll('[data-view]')) o.setAttribute('aria-pressed',String(o===b));
};
$('sun-edge').onclick=()=>document.querySelector('[data-view=sun]')?.click();
$('orbit3d').addEventListener('viewchange',e=>{
    for (const o of document.querySelectorAll('[data-view]')) o.setAttribute('aria-pressed',String(o.dataset.view===e.detail));
});
$('guides').onchange=()=>scene3d?.setGuides($('guides').checked);
$('bigger').onchange=()=>scene3d?.setBodyScale($('bigger').checked?8:1);

// Cubic Hermite between two stored samples (position + velocity), for display only.
function hermite(a,b,u,h) {
    const u2=u*u,u3=u2*u, h00=2*u3-3*u2+1, h10=u3-2*u2+u, h01=-2*u3+3*u2, h11=u3-u2;
    return [0,1,2].map(k=>h00*a[k]+h10*h*a[k+3]+h01*b[k]+h11*h*b[k+3]);
}
function buildTracks() {
    if (!scene3d||!runs) return;
    const n=DENSE(step()), h=step()*DAY;
    tracks=runs.map(run=>{
        const out=new Float32Array(((run.length-1)*n+1)*3);
        let o=0;
        for (let i=0;i<run.length;i++) for (let s=0;s<(i<run.length-1?n:1);s++) {
            const p=s?hermite(run[i].moon,run[i+1].moon,s/n,h):run[i].moon;
            const q=scene3d.toScene(p); out[o++]=q.x; out[o++]=q.y; out[o++]=q.z;
        }
        return out;
    });
    showTrack();
}
function showTrack() {
    if (!scene3d||!tracks||mode!=='bench') return;
    const m=$('solver').selectedIndex;
    scene3d.setTrack(tracks[m],colors[m]);
    // Earth's arrow starts at Earth's centre, so it is drawn longer to clear the (×8) globe.
    magnify=(body()==='earth'?150e6:30e6)/Math.max(peak(runs[m],'position'),1e-6);
}

// ─── Time sliders: event markers and a date scale over each range input ───
// The thumb is styled 16 px wide in lab.css, so a value's thumb centre is at
// 8 px + f·(width − 16 px) in every engine; markers and ticks use the same
// expression, which is what keeps them over the thumb (the browser gate clicks
// the bare track at a marker's x and reads the value back).
const THUMB=16;
const at=f=>`calc(${THUMB/2}px + ${Math.max(0,Math.min(1,f))} * (100% - ${THUMB}px))`;
const utcMsFromTdb=jd=>(jd-2440587.5)*864e5-69184;
const short=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const hm=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
function drawMarks(box,events,t0,t1,when,pick) {
    box.replaceChildren(...events.map(e=>{
        const b=document.createElement('button');
        b.type='button'; b.className='ev ev-'+e.kind; b.dataset.kind=e.kind;
        b.style.left=at((e.t-t0)/(t1-t0));
        const text=e.label+', '+when(e)+(e.distanceM?', '+Math.round(e.distanceM/1000).toLocaleString('en-US')+' km':'');
        b.title=text; b.setAttribute('aria-label',text);
        b.onclick=()=>pick(e);
        b.event=e;
        return b;
    }));
    box.parentElement.classList.toggle('has-apsides',events.some(e=>['perigee','apogee','perihelion','aphelion'].includes(e.kind)));
}
function drawTicks(box,ticks) {
    box.replaceChildren(...ticks.map(k=>{
        const s=document.createElement('span');
        s.style.left=at(k.f); s.textContent=k.text;
        if (k.f<=0.001) s.className='first'; else if (k.f>=0.999) s.className='last';
        return s;
    }));
    declutter(box);
}
// Labels that would touch the one before them are hidden, so a narrow slider never prints over itself.
function declutter(box) {
    for (const s of box.children) s.hidden=false;
    let right=-Infinity;
    for (const s of box.children) {
        const r=s.getBoundingClientRect();
        if (!r.width) continue;
        if (r.left<right+6) s.hidden=true; else right=r.right;
    }
}
function markCurrent(box,ev) {
    for (const b of box.children) {
        const on=b.event===ev;
        if (b.classList.contains('on')!==on) { b.classList.toggle('on',on); if (on) b.setAttribute('aria-current','true'); else b.removeAttribute('aria-current'); }
    }
}
const tdbLabel=t=>clock.format(date(t))+' TDB ('+hm.format(date(t-69.184))+' UTC)';
function benchTimeline() {
    if (!runs) return;
    const run=runs[$('solver').selectedIndex], t1=run[run.length-1].t;
    benchEvents=TL.findEvents(run,{kinds:TL.kindsForSpan(settings.days,body()),jd0:epoch.jd});
    drawMarks($('tl-events'),benchEvents,0,t1,e=>tdbLabel(e.t),e=>seek(e.t/(step()*DAY),true));
    const e0=Date.UTC(2024,3,1), ticks=[{f:0,text:short.format(e0)+' 2024'}];
    if (settings.days<=62) for (let d=5;d<=settings.days;d+=5) ticks.push({f:d*DAY/t1,text:short.format(e0+d*864e5)});
    else for (let y=2024,m=4;;m++) {
        const ms=Date.UTC(y,m,1), f=(ms-e0)/1000/t1;
        if (f>1) break;
        const d=new Date(ms);
        if (settings.days>400) { if (d.getUTCMonth()===0) ticks.push({f,text:String(d.getUTCFullYear())}); }
        else ticks.push({f,text:d.getUTCMonth()===0?String(d.getUTCFullYear()):d.toLocaleString('en-GB',{month:'short',timeZone:'UTC'})});
    }
    drawTicks($('tl-ticks'),ticks);
}
function jumpEvent(events,t,dir,go) {
    const e=TL.stepEvent(events,t,dir);
    if (e) go(e);
    return e;
}
$('tl').addEventListener('keydown',e=>{
    if (!runs) return;
    if (e.key===' '&&e.target===$('time')) { e.preventDefault(); play(!playing); }
    else if (e.key===','||e.key==='.') {
        e.preventDefault();
        jumpEvent(benchEvents,index*step()*DAY,e.key==='.'?1:-1,ev=>seek(ev.t/(step()*DAY),true));
    }
});
{ const ro=new ResizeObserver(()=>{ declutter($('tl-ticks')); declutter($('ltl-ticks')); }); ro.observe($('tl')); ro.observe($('ltl')); }

function play(on) {
    playing=on;
    cancelAnimationFrame(animation);
    const title=on?'Pause':'Play';
    $('play').setAttribute('aria-label',title);
    $('play').title=title;
    $('play').innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="'+
        (on?'M5 4h3v12H5zM12 4h3v12h-3z':'M6 3l11 7-11 7z')+'"/></svg>';
    if (on) {
        if (index>=runs[0].length-1) index=0;
        last=performance.now();
        animation=requestAnimationFrame(tick);
    }
}
function tick(now) {
    if (now-last>=32) {
        const rate=Number($('speed').value);
        index=Math.min(runs[0].length-1,index+Math.min(now-last,120)*rate/1000/step());
        last=now;
        render();
        if (index>=runs[0].length-1) return play(false);
    }
    animation=requestAnimationFrame(tick);
}
function seek(i,exact) {
    if (!runs) return;
    play(false);
    i=Math.max(0,Math.min(i,runs[0].length-1));
    index=exact?i:Math.round(i);
    render();
}
const big=n=>n>=1e6?Number((n/1e6).toPrecision(3))+' million':Math.round(n).toLocaleString('en-US');
function render() {
    if (!runs||!graph) return;
    const m=$('solver').selectedIndex, i=Math.floor(index), f=runs[m][i], next=runs[m][i+1]||f;
    const u=index-i, h=step()*DAY;
    if (mode==='bench') {
        const moon=hermite(f.moon,next.moon,u,h), sun=hermite(f.sun,next.sun,u,h);
        if (scene3d) {
            const jdTdb=epoch.jd+index*step();
            // 2024: before the baked Bulletin A table, so UT1 = UTC and no polar motion (the Method section says so).
            scene3d.setInstant({jdTdb,jdUt1:jdTdb-69.184/DAY,moon:[...moon,0,0,0],sun:[...sun,0,0,0],earth:{}});
            const n=DENSE(step()), at=Math.round(index*n), span=Math.round(30/step()*n);
            const lo=Math.max(0,Math.min(at-span/2,tracks[m].length/3-1-span));
            scene3d.setTrackWindow(lo,Math.min(at,tracks[m].length/3-1));
            const err=f.err.map((e,k)=>e+u*(next.err[k]-e));
            scene3d.setError(err,magnify,body());
            $('arrow-note').textContent='Pink arrow: error to DE440 ×'+big(magnify);
        } else renderOrbit(paths[m],index,step(),colors[m]);
        $('distance').textContent=body()==='earth'
            ?(Math.hypot(...sun)/1e9).toFixed(4)+' million km · '+(Math.hypot(...sun)/149597870700).toFixed(6)+' AU'
            :Math.round(Math.hypot(...moon)/1000).toLocaleString('en-US')+' km';
    }
    const ev=TL.eventNear(benchEvents,index*step()*DAY,1800);
    const stamp=clock.format(date(index*step()*DAY))+' TDB'+(ev?' · '+ev.label:'');
    $('date').textContent=stamp;
    $('time').value=Math.round(index);
    $('time').setAttribute('aria-valuetext',stamp);
    $('time').style.setProperty('--p',at(index/(runs[0].length-1)));
    markCurrent($('tl-events'),ev);
    const n=Math.round(index), key=metric(), {base,x,y}=graph;
    $('tide').textContent=fmt(runs[m][n].solarAcceleration,'solarAcceleration');
    $('jerk').textContent=fmt(runs[m][n].solarJerk,'solarJerk');
    const {ctx:c,w,h:H}=surface($('chart'));
    c.drawImage(base,0,0,w,H);
    c.strokeStyle='#d4eaff8c'; c.beginPath(); c.moveTo(x(n),8); c.lineTo(x(n),H-26); c.stroke();
    runs.forEach((run,j)=>{
        const v=run[n][key];
        $('value'+j).textContent=sig(v,key);
        if (v==null) return;
        c.fillStyle=colors[j]; c.strokeStyle='#081221'; c.beginPath();
        c.arc(x(n),y(v),4,0,Math.PI*2); c.fill(); c.stroke();
    });
    $('readout').textContent='Sample at day '+n*step()+' · Select the graph to pause and inspect a sample.';
    renderBudget(n);
}
// Linear axes include zero (signed quantities get both sides); the log axis
// is offered only for magnitudes, and starts at the first sample above zero.
function axis(key,h) {
    const vals=runs.flatMap(r=>r.map(f=>f[key]));
    const log=$('logy').checked&&!SIGNED.has(key)&&!invariant(key);
    const top=26, bottom=h-26;
    if (log) {
        const pos=vals.filter(v=>v>0);
        const hi=Math.max(...pos,1e-30), lo=Math.max(Math.min(...pos,hi),hi*1e-9);
        const d0=Math.floor(Math.log10(lo)), d1=Math.ceil(Math.log10(hi));
        const y=v=>bottom-(Math.log10(Math.max(v,10**d0))-d0)/(d1-d0||1)*(bottom-top+12);
        const step=Math.max(1,Math.ceil((d1-d0)/5));
        const ticks=[]; for(let d=d0;d<=d1;d+=step) ticks.push(10**d);
        return {y,ticks,log};
    }
    let lo=Math.min(0,...vals), hi=Math.max(0,...vals);
    if (lo===hi) hi=1;
    // round-number ticks (1, 2, 5 × 10ⁿ) that always include zero
    const raw=(hi-lo)/4, mag=10**Math.floor(Math.log10(raw));
    const stp=[1,2,5,10].map(m=>m*mag).find(v=>v>=raw);
    lo=Math.floor(lo/stp-1e-9)*stp; hi=Math.ceil(hi/stp-1e-9)*stp;
    const y=v=>bottom-(v-lo)/(hi-lo)*(bottom-top+12);
    const ticks=[]; for (let v=lo; v<=hi+stp/2; v+=stp) ticks.push(Math.abs(v)<stp*1e-6?0:v);
    return {y,ticks,log};
}
function plot() {
    if (!runs) return;
    const key=metric();
    const missing=runs[0][0][key]==null;
    $('hint').textContent=missing?noInvariant:hintFor(key);
    $('logy').disabled=SIGNED.has(key)||invariant(key);
    $('legend').innerHTML=METHODS.map((_,i)=>label(i).replace('</span>',' <b id="value'+i+'"></b></span>')).join('');
    const canvas=$('chart'), {w,h}=surface(canvas);
    const base=document.createElement('canvas');
    base.width=canvas.width; base.height=canvas.height;
    const c=base.getContext('2d');
    c.scale(base.width/w,base.height/h);
    c.font='11px ui-monospace, monospace';
    const {y,ticks,log}=missing?{y:()=>h-26,ticks:[],log:false}:axis(key,h);
    const labels=ticks.map(v=>sig(v,key));
    const left=Math.ceil(Math.max(0,...labels.map(s=>c.measureText(s).width)))+12;
    const right=w-23;
    const x=i=>left+(right-left)*i/(runs[0].length-1);
    graph={base,x,y,left,right};
    c.textAlign='right'; c.fillStyle='#a2afc9';
    ticks.forEach((v,i)=>{
        const py=y(v);
        c.strokeStyle=v===0?'#4a5b7a':'#25324b';
        c.fillText(labels[i],left-10,py+4);
        c.beginPath(); c.moveTo(left,py); c.lineTo(right,py); c.stroke();
    });
    const nt=w<500?3:6;
    c.textAlign='center';
    for(let i=0;i<=nt;i++) {
        const t=Math.round(settings.days*i/nt);
        c.fillText(t+'d',x(t/step()),h-6);
    }
    if (!missing) runs.forEach((run,j)=>{
        c.strokeStyle=colors[j]; c.lineWidth=1.9;
        c.setLineDash(j===1?[7,4]:j===2?[3,3]:[]);
        c.beginPath();
        run.forEach((f,i)=>{ if (!log||f[key]>0) c.lineTo(x(i),y(f[key])); });
        c.stroke();
    });
    c.setLineDash([]);
    render();
}

function interpretation() {
    if (!runs) return;
    const m=$('solver').selectedIndex;
    $('interpretation').textContent='Independent solution vs JPL. '+METHODS[m]+' differs from that solution by up to '+fmt(peak(runs[m],'numerical'),'numerical')+'.';
}
function rungList() {
    const span=SPANS.indexOf(settings?.days??30), chosen=settings?.model??FULL_MODEL;
    $('rungs').innerHTML=RUNGS.map((r,k)=>'<label title="'+r.detail+'"><input type="radio" name="model" value="'+k+'"'+(k===chosen?' checked':'')+'>'+
        '<span>'+r.label+'</span><b>'+(gaps?fmt(gaps[k][span],'model'):'')+'</b></label>').join('');
}
function summary() {
    const {days,model}=settings;
    const gap=peak(runs[0],'model');
    $('gap').textContent=fmt(gap,'model');
    $('goal').textContent=days===30?(gap<=100?'Within 100 m':'Above 100 m'):'Over '+days+' days';
    $('goal').classList.toggle('good',days===30&&gap<=100);
    rungList();
    interpretation();
    const change=settings.body==='earth'||model>=2?settings.refinement:epoch.refinementMeters[Number(model===1)][SPANS.indexOf(days)];
    $('refinement').textContent=change==null?'':'Halving the DOP853 maximum step from 12 h to 6 h changed sampled positions by up to '+fmt(change,'numerical')+' in this run.';
    $('sampling').textContent=runs[0].length.toLocaleString('en-US')+' samples · Every '+step()*24+' h';
    $('results').innerHTML=runs.map((run,i)=>'<tr><th scope="row">'+label(i)+'</th>'+
        ['position','angle','timing','velocity','numerical','energy','angular'].map(k=>'<td>'+fmt(run[0][k]==null?null:peak(run,k),k)+'</td>').join('')+
        '<td>'+run.at(-1).steps.toLocaleString('en-US')+'</td></tr>').join('');
    const best=key=>runs.map(r=>peak(r,key)).reduce((a,b,i,arr)=>b<arr[a]?i:a,0);
    const total=best('position'), numerical=best('numerical');
    $('takeaway').textContent=(days===30?runs.some(r=>peak(r,'position')<=100)?
        'At least one method meets the 100 m target. ':'All three methods exceed the 100 m target. ':'')+
        (total===numerical?METHODS[total]+' has the smallest peak position error in both comparisons.':
        METHODS[total]+' comes closest to DE440, while '+METHODS[numerical]+' best reproduces the chosen physics. Numerical and model errors can partially cancel.')+
        (model>=4&&Math.max(...runs.map(r=>peak(r,'numerical')))>gap?' With this much physics, the integrator’s own error is now larger than the model’s for at least one method.':'');
}


// ─── What each force does: small multiples, one per force, R/T/N lines ───
// Six forces exceed what a palette can keep apart on one plot, so each force
// gets its own panel and the three lines are the frame components (three
// validated slots). Every panel has its own symmetric scale, printed on it.
const RTN=[['radial','#338ced',[]],['along','#e76624',[6,3]],['cross','#00a888',[2,3]]];
let budgetPanels=[];
function buildBudget() {
    if (!budget) return;
    const grid=$('budget-grid');
    grid.innerHTML=RUNGS.slice(1).map((r,k)=>'<figure><figcaption>'+r.label.replace(/^\+ /,'')+' <small id="bmax'+k+'"></small></figcaption><canvas id="bud'+k+'" aria-label="'+r.label+': radial, along-track and cross-track effect over time"></canvas></figure>').join('');
    budgetPanels=budget.map((frames,k)=>{
        const canvas=$('bud'+k), {w,h}=surface(canvas);
        const base=document.createElement('canvas'); base.width=canvas.width; base.height=canvas.height;
        const c=base.getContext('2d'); c.scale(base.width/w,base.height/h);
        const m=Math.max(1e-12,...frames.flatMap(f=>RTN.map(([key])=>Math.abs(f[key]))));
        const x=i=>6+(w-12)*i/(frames.length-1), y=v=>h/2-v/m*(h/2-8);
        c.strokeStyle='#25324b'; c.beginPath(); c.moveTo(6,h/2); c.lineTo(w-6,h/2); c.stroke();
        for (const [key,col,dash] of RTN) {
            c.strokeStyle=col; c.lineWidth=1.6; c.setLineDash(dash); c.beginPath();
            frames.forEach((f,i)=>c.lineTo(x(i),y(f[key]))); c.stroke();
        }
        $('bmax'+k).textContent='±'+fmt(m,'model');
        return {base,x,canvas,w,h};
    });
    const end=budget.map(f=>f.at(-1)), mags=end.map(f=>f.magnitude), top=mags.indexOf(Math.max(...mags));
    const along=end.map(f=>Math.abs(f.along)/f.magnitude), nAlong=along.filter(a=>a>0.9).length;
    $('budget-note').textContent='At day '+settings.days+' the largest single effect is '+RUNGS[top+1].label.replace(/^\+ /,'')+
        ' ('+fmt(mags[top],'model')+'). '+(nAlong?nAlong+' of the 6 act mostly along-track at the end, the usual signature of a force that changes the orbital period: '+(body()==='earth'?'Earth':'the Moon')+' arrives early or late rather than off course. '
            :'None of the 6 acts mostly along-track yet: over this span the radial and cross-track parts still dominate, and the along-track drift that changes the timing builds up over longer runs. ')+
        'The rows add up exactly: the six contributions sum, component by component, to the full model’s error minus the point-mass model’s.';
}
function renderBudget(n) {
    if (!budget||!budgetPanels.length) return;
    budgetPanels.forEach((p,k)=>{
        const c=p.canvas.getContext('2d'), r=p.canvas.width/p.w;
        c.setTransform(r,0,0,r,0,0); c.clearRect(0,0,p.w,p.h); c.drawImage(p.base,0,0,p.w,p.h);
        c.strokeStyle='#d4eaff8c'; c.beginPath(); c.moveTo(p.x(n),4); c.lineTo(p.x(n),p.h-4); c.stroke();
    });
    $('budget-rows').innerHTML=budget.map((frames,k)=>{
        const f=frames[n], pk=Math.max(...frames.map(g=>g.magnitude));
        return '<tr><th scope="row">'+RUNGS[k+1].label.replace(/^\+ /,'')+'</th>'+
            ['radial','along','cross','range','angle','timing'].map(key=>'<td>'+sig(f[key],key)+'</td>').join('')+'<td>'+fmt(pk,'model')+'</td></tr>';
    }).join('');
}
function downloadBudget() {
    const rows=['date_tdb,elapsed_s,force,radial_m,along_track_m,cross_track_m,magnitude_m,range_m,round_trip_s,angle_rad,timing_s'];
    budget.forEach((frames,k)=>frames.forEach(f=>rows.push([date(f.t).toISOString().slice(0,19),f.t,RUNGS[k+1].id,f.radial,f.along,f.cross,f.magnitude,f.range,f.roundTrip,f.angle,f.timing].join(','))));
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([rows.join('\r\n')+'\r\n'],{type:'text/csv'}));
    a.download='orbit-force-budget-'+body()+'-'+settings.days+'d.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

let meta=null;
function run() {
    const initial=!settings;
    const previousDay=settings?index*step():12;
    const days=Number(document.querySelector('[name=days]:checked').value);
    const level=Number(document.querySelector('[name=level]:checked').value);
    const model=Number(document.querySelector('[name=model]:checked')?.value??FULL_MODEL);
    const bodyName=document.querySelector('[name=body]:checked')?.value==='earth'?'earth':'moon';
    if (settings?.days!==days) $('speed').value=String([1,10,100][SPANS.indexOf(days)]);
    settings={days,level,model,body:bodyName};
    bodyLabels();
    gaps=null; rungList();
    index=Math.round(Math.min(previousDay,days)/step());
    play(false);
    worker?.terminate();
    graph=runs=paths=tracks=budget=null;
    $('budget-grid').innerHTML=''; $('budget-rows').innerHTML=''; $('budget-note').textContent='';
    benchEvents=[]; $('tl-events').replaceChildren(); $('tl-ticks').replaceChildren();
    $('export').disabled=$('export-budget').disabled=document.querySelector('.transport').disabled=true;
    $('status').textContent='Computing trajectories…';
    for(const id of ['gap','goal','interpretation','sampling','results','takeaway','legend','readout','refinement','distance','date','tide','jerk','arrow-note']) $(id).textContent='';
    surface($('chart'));
    $('tuning').textContent='Fixed step '+STEPS[level]/60+' min · RKF tolerance '+TOLS[level];
    const task=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
    worker=task;
    function fail(message) {
        if (worker!==task) return;
        task.terminate();
        $('status').textContent=message+' Change a setting to retry.';
    }
    task.onerror=()=>fail('Could not load the simulation.');
    task.onmessage=async ({data})=>{
        if (worker!==task) return;
        if (data.error) return fail(data.error);
        task.terminate();
        runs=data.runs; epoch=data.epoch; gaps=data.gaps; budget=data.budget;
        meta??=await fetch(new URL('../../data/orbit-precision/ladder.json',import.meta.url)).then(r=>r.json()).catch(()=>null);
        if (data.refinement) settings.refinement=data.refinement[model][SPANS.indexOf(days)];
        else if (model>=2&&meta) settings.refinement=meta.refinementMeters[model-2][SPANS.indexOf(days)];
        paths=runs.map(run=>run.map(project));
        if (mode==='bench') $('status').textContent='';
        $('time').max=runs[0].length-1;
        $('export').disabled=$('export-budget').disabled=document.querySelector('.transport').disabled=false;
        summary();
        buildTracks();
        benchTimeline();
        buildBudget();
        plot();
        if (initial&&mode==='bench'&&!matchMedia('(prefers-reduced-motion: reduce)').matches) play(true);
    };
    task.postMessage(settings);
}

function download() {
    const {days,model,level}=settings;
    const csv=['date_tdb,elapsed_s,method,force_model,fixed_step_s,adaptive_tol,accepted_steps,moon_x_m,moon_y_m,moon_z_m,moon_vx_m_s,moon_vy_m_s,moon_vz_m_s,sun_x_m,sun_y_m,sun_z_m,sun_vx_m_s,sun_vy_m_s,sun_vz_m_s,solar_tide_x_m_s2,solar_tide_y_m_s2,solar_tide_z_m_s2,solar_jerk_x_m_s3,solar_jerk_y_m_s3,solar_jerk_z_m_s3,vs_de440_m,vs_de440_m_s,numerical_m,numerical_m_s,model_gap_m,model_gap_m_s,radial_m,along_track_m,cross_track_m,range_m,angle_rad,timing_s,abs_relative_energy_drift,abs_relative_Lz_drift,measured_orbit'];
    runs.forEach((run,i)=>run.forEach(f=>csv.push([
        date(f.t).toISOString().slice(0,19),f.t,METHODS[i],RUNGS[model].id,i===1?'':STEPS[level],i===1?TOLS[level]:'',
        f.steps,...f.moon,...f.sun,...f.tide,f.position,f.velocity,f.numerical,f.numericalV,f.model,f.modelV,f.radial,f.along,f.cross,f.range,f.angle,f.timing,f.energy??'',f.angular??'',settings.body==='earth'?'earth-sun':'moon-earth'
    ].join(','))));
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv.join('\r\n')+'\r\n'],{type:'text/csv'}));
    a.download='orbit-'+body()+'-'+days+'d-'+RUNGS[model].id+'-'+STEPS[level]+'s.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

// ─── Live mode: the full model from the latest weekly DE440 state to the present second ───
let sunInfo=null, earthInfo=null, lastSun=null, regions=null, regionsState='idle', regionsAt=0, sunModel=null;
let live=null, liveMod=null, obsMod=null, eopTable=null, eopState='loading', deMoon=null, deState='loading', lastRanging=0, simMs=0, liveFrame=0, liveLast=0, trackSpan=null, lastReadout=0, weekCheck=null;
async function startLive() {
    $('status').textContent='Loading the weekly DE440 states…';
    try {
        liveMod??=await import('./live.js');
        if (!obsMod) {
            obsMod=await import('./observe.js'); setupRanging();
            // IERS Bulletin A, baked. A failed load leaves the panel working on the
            // old assumptions (UT1 unknown, no polar motion) and it says so.
            fetch(new URL('../../data/orbit-precision/eop.json',import.meta.url)).then(r=>{ if(!r.ok) throw new Error(r.status); return r.json(); })
                .then(e=>{ eopTable=e; eopState='ok'; lastRanging=0; }).catch(()=>{ eopState='failed'; lastRanging=0; });
            // JPL DE440's own Moon (position, librations, nutation), 2025–2036. It
            // replaces the IAU 2009 lunar axes in the 3D view and the laser shot,
            // and gives a continuous measured gap. Missing ⇒ the old path, said so.
            import('../de440-moon.js').then(m=>m.loadDe440Moon(new URL('../../data/moon/',import.meta.url)))
                .then(d=>{ deMoon=d; deState='ok'; lastRanging=0; scene3d?.setMoonAxes(jd=>d.covers(jd)?d.paMatrix(jd):null); })
                .catch(()=>{ deState='failed'; lastRanging=0; });
        }
        if (regionsState==='idle') loadRegions();
        if (!live) {
            const base=new URL('../../data/orbit-precision/',import.meta.url);
            const [m,buf]=await Promise.all([meta??fetch(new URL('ladder.json',base)).then(r=>r.json()),
                fetch(new URL('live.f64',base)).then(r=>{ if(!r.ok) throw new Error('Live table request failed ('+r.status+').'); return r.arrayBuffer(); })]);
            meta=m;
            const table=liveMod.decodeLive(buf,m);
            live=liveMod.createLive(m,table);
            live.make=()=>liveMod.createLive(m,table);
            weekCheck=checkThisWeek(m,table);
            $('goto').min=isoMinute(utcMsFromTdb(live.range.first)+6e4);
            $('goto').max=isoMinute(utcMsFromTdb(live.range.last));
        }
    } catch (error) { $('status').textContent=error.message; return; }
    if (mode!=='live') return;
    $('status').textContent='';
    simMs=Date.now(); $('rate').value='1';
    $('goto').value=isoMinute(simMs);
    liveTrack(true);
    liveLast=performance.now();
    cancelAnimationFrame(liveFrame);
    liveFrame=requestAnimationFrame(liveTick);
}
// The model integrated across the latest whole week, against DE440's own next state.
function checkThisWeek(m,table) {
    const {first,last}=liveMod.liveRange(m), jd=liveMod.tdbFromUtcMs(Date.now());
    if (!(jd>=first&&jd<=last)) return null;
    const row=Math.max(0,Math.floor((jd-first)/m.live.stepDays)-1), p=live.make();
    const s=p.endOfStep(row), ref=p.reference(row+1), sun=p.referenceSun(row+1);
    return {meters:Math.hypot(s.moon[0]-ref[0],s.moon[1]-ref[1],s.moon[2]-ref[2]),
        earthMeters:Math.hypot(s.sun[0]-sun[0],s.sun[1]-sun[1],s.sun[2]-sun[2]),days:m.live.stepDays};
}
// The live slider spans ±15 days around an anchor instant. The window is
// integrated once at 1.5 h spacing (the drawn orbit and the event finder both
// read it); it moves only when the clock leaves it, Now is pressed, or a date
// is typed — scrubbing inside it costs nothing.
const HALF_DAYS=15;
let lwin=null, anchorMs=0, ltDragging=false;
function liveTrack(force) {
    if (!live) return;
    const jd=liveMod.tdbFromUtcMs(simMs);
    if (!force&&lwin&&jd>=lwin.from&&jd<=lwin.to) return;
    anchorMs=simMs;
    const from=Math.max(live.range.first,jd-HALF_DAYS), to=Math.min(live.range.last,jd+HALF_DAYS);
    if (!(to>from)) { lwin=null; return; }
    const p=live.make(), pts=[], samples=[], n=Math.round((to-from)*16);
    for (let k=0;k<=n;k++) {
        const t=from+(to-from)*k/n, s=p.advanceTo(t);
        if (!s) break;
        samples.push({t:(t-from)*DAY,moon:s.moon,sun:s.sun});
        if (scene3d) { const q=scene3d.toScene(s.moon); pts.push(q.x,q.y,q.z); }
    }
    lwin={from,to,samples,events:TL.findEvents(samples,{kinds:[...TL.KINDS,...TL.EARTH_KINDS],jd0:from})};
    if (scene3d) { scene3d.setTrack(new Float32Array(pts),'#7dffb0'); scene3d.setTrackWindow(0,pts.length/3-1); }
    const lt=$('ltime');
    lt.min=String(Math.ceil((utcMsFromTdb(from)-anchorMs)/6e4));
    lt.max=String(Math.floor((utcMsFromTdb(to)-anchorMs)/6e4));
    const fromMs=utcMsFromTdb(from), toMs=utcMsFromTdb(to), span=toMs-fromMs;
    drawMarks($('ltl-events'),lwin.events,0,(to-from)*DAY,e=>{ const ms=utcMsFromTdb(from+e.t/DAY); return clock.format(new Date(ms))+' UTC'; },e=>{
        simMs=utcMsFromTdb(lwin.from+e.t/DAY); $('rate').value='0'; lastReadout=0; lastRanging=0;
    });
    const ticks=[];
    for (let d=Math.ceil(fromMs/864e5)*864e5;d<=toMs;d+=864e5) {
        const day=new Date(d).getUTCDate();
        if (day%5===0||d===Math.ceil(fromMs/864e5)*864e5) ticks.push({f:(d-fromMs)/span,text:short.format(d)});
    }
    drawTicks($('ltl-ticks'),ticks);
    const now=Date.now(), nowMark=$('ltl').querySelector('.tl-now');
    nowMark.hidden=!(now>=fromMs&&now<=toMs);
    nowMark.style.left=at((now-fromMs)/span);
}
function liveSlider() {
    if (!lwin) return;
    const lt=$('ltime'), v=(simMs-anchorMs)/6e4;
    if (!ltDragging) lt.value=String(Math.round(v));
    lt.style.setProperty('--p',at((v-Number(lt.min))/(Number(lt.max)-Number(lt.min))));
    const jd=liveMod.tdbFromUtcMs(simMs), ev=TL.eventNear(lwin.events,(jd-lwin.from)*DAY,1800);
    markCurrent($('ltl-events'),ev);
    lt.setAttribute('aria-valuetext',clockSec.format(new Date(simMs))+' UTC'+(ev?' · '+ev.label:''));
    return ev;
}
$('ltime').addEventListener('input',()=>{
    simMs=anchorMs+Number($('ltime').value)*6e4; lastReadout=0; lastRanging=0;
});
$('ltime').addEventListener('pointerdown',()=>{ ltDragging=true; });
addEventListener('pointerup',()=>{ ltDragging=false; });
$('ltl').addEventListener('keydown',e=>{
    if (!lwin||(e.key!==','&&e.key!=='.')) return;
    e.preventDefault();
    const jd=liveMod.tdbFromUtcMs(simMs);
    jumpEvent(lwin.events,(jd-lwin.from)*DAY,e.key==='.'?1:-1,ev=>{
        simMs=utcMsFromTdb(lwin.from+ev.t/DAY); $('rate').value='0'; lastReadout=0; lastRanging=0;
    });
});
const isoMinute=ms=>new Date(ms).toISOString().slice(0,16);
function goTo() {
    const v=$('goto').value, ms=Date.parse(v.length===16?v+':00Z':v+'Z');
    const note=$('goto-note');
    if (!Number.isFinite(ms)) { note.textContent='Type a date and time.'; return; }
    const jd=liveMod.tdbFromUtcMs(ms);
    if (!(jd>=live.range.first&&jd<=live.range.last)) {
        note.textContent='Live mode covers '+clock.format(new Date(utcMsFromTdb(live.range.first)))+' to '+clock.format(new Date(utcMsFromTdb(live.range.last)))+' UTC, the stored DE440 states.';
        $('goto').setAttribute('aria-invalid','true');
        return;
    }
    note.textContent=''; $('goto').removeAttribute('aria-invalid');
    simMs=ms; $('rate').value='0'; lastReadout=0; lastRanging=0;
    liveTrack(true);
}
$('goto-go').onclick=goTo;
$('goto').addEventListener('keydown',e=>{ if (e.key==='Enter') { e.preventDefault(); goTo(); } });
const dms=(rad,hours)=>{
    let v=rad*180/Math.PI/(hours?15:1); const sign=v<0?'−':hours?'':'+'; v=Math.abs(v);
    const a=Math.floor(v), b=Math.floor((v-a)*60), c=((v-a)*60-b)*60;
    return sign+a+(hours?'h ':'° ')+String(b).padStart(2,'0')+(hours?'m ':'′ ')+c.toFixed(hours?1:0).padStart(hours?4:2,'0')+(hours?'s':'″');
};
const phaseName=(p)=>{
    const e=p.elongation*180/Math.PI;
    if (e<12) return 'New Moon'; if (e>168) return 'Full Moon';
    if (Math.abs(e-90)<12) return p.waxing?'First quarter':'Last quarter';
    return (p.waxing?'Waxing ':'Waning ')+(e<90?'crescent':'gibbous');
};
function liveTick(now) {
    if (mode!=='live') return;
    liveFrame=requestAnimationFrame(liveTick);
    const dt=Math.min(now-liveLast,250); liveLast=now;
    simMs+=dt*Number($('rate').value);
    const jdTdb=liveMod.tdbFromUtcMs(simMs), ef=earthFrame(simMs), jdUt1=ef.jdUt1;
    const s=live.advanceTo(jdTdb);
    if (!s) {
        $('status').textContent='Live mode covers 2025 to 2035, the range of the stored DE440 states.';
        $('rate').value='1'; simMs=Date.now(); return;
    }
    $('status').textContent='';
    scene3d?.setInstant({jdTdb,jdUt1,moon:s.moon,sun:s.sun,earth:ef.earth});
    // The live gap to DE440's own Moon at this instant (its Chebyshev records, not the weekly seed).
    const dm=deMoon?.moon(jdTdb), gap=dm?[0,1,2].map(k=>s.moon[k]-dm.pos[k]*1000):null;
    if (scene3d) { scene3d.setError(gap,LIVE_MAGNIFY); $('arrow-note').textContent=gap?'Pink arrow: gap to DE440 now ×'+big(LIVE_MAGNIFY):''; }
    liveTrack(false);
    const ev=liveSlider();
    $('clock').textContent=clockSec.format(new Date(simMs))+' UTC'+(ev?' · '+ev.label:'');
    if (now-lastReadout<250) return;
    lastReadout=now;
    if (regionsState!=='loading'&&Date.now()-regionsAt>REGIONS_REFRESH_MS) loadRegions();
    renderSun(s.sun,jdTdb);
    renderEarthRotation(ef,jdTdb);
    const r=Math.hypot(s.moon[0],s.moon[1],s.moon[2]);
    $('distance').textContent=(r/1000).toLocaleString('en-US',{minimumFractionDigits:3,maximumFractionDigits:3})+' km';
    const ph=liveMod.phase(s.moon,s.sun);
    const ec=liveMod.eclipse(s.moon,s.sun);
    const ecText=ec.lunar?' · '+{total:'total',partial:'partial',penumbral:'penumbral'}[ec.lunar]+' lunar eclipse'
        :ec.solar?' · '+ec.solar+' solar eclipse on Earth':'';
    $('lv-phase').textContent=phaseName(ph)+' · '+(100*ph.illuminated).toFixed(1)+' % lit'+ecText;
    const rd=liveMod.raDec(s.moon);
    $('lv-radec').textContent=dms(rd.ra,true)+'  '+dms(rd.dec,false);
    const sub=liveMod.subPoint(s.moon,gmstRad(jdUt1),jdTdb);
    $('lv-sub').textContent=Math.abs(sub.lat*180/Math.PI).toFixed(2)+'° '+(sub.lat<0?'S':'N')+', '+Math.abs(sub.lon*180/Math.PI).toFixed(2)+'° '+(sub.lon<0?'W':'E');
    $('lv-light').textContent=(r/299792458).toFixed(6)+' s · '+(2*r/299792458).toFixed(6)+' s';
    const rr=rangeRate(s.moon);
    $('lv-rate').textContent=(rr>=0?'+':'−')+Math.abs(rr).toFixed(3)+' m/s '+(rr>=0?'receding':'approaching');
    $('lv-size').textContent=(angularDiameter(s.moon,1737400)*180/Math.PI*60).toFixed(3)+'′';
    $('lv-unc').textContent=weekCheck?'≈ '+fmt(weekCheck.meters,'model')+' after a week':'—';
    const au=Math.hypot(s.sun[0],s.sun[1],s.sun[2]), vorb=Math.hypot(s.sun[3],s.sun[4],s.sun[5]);
    $('lv-au').textContent=(au/1e3).toLocaleString('en-US',{maximumFractionDigits:0})+' km · '+(au/149597870700).toFixed(7)+' AU';
    $('lv-vorb').textContent=(vorb/1000).toFixed(4)+' km/s';
    $('lv-season').textContent=seasonText(s.sun,jdTdb);
    $('lv-earth-unc').textContent=weekCheck?'≈ '+fmt(weekCheck.earthMeters,'model')+' after a week':'—';
    $('lv-gap').textContent=gap?fmt(Math.hypot(...gap),'model')+' from DE440’s Moon':deState==='loading'?'loading DE440…':deState==='failed'?'DE440 Moon did not load':'outside DE440 data (2025–2035)';
    if (now-lastRanging>=1000) { lastRanging=now; renderRanging(s,jdTdb,liveMod.utcMsToJd(simMs)); }
    const q=liveMod.meeusMoonJ2000(jdTdb), off=Math.hypot(q[0]-s.moon[0],q[1]-s.moon[1],q[2]-s.moon[2]);
    const hours=s.integratedS/3600;
    $('lv-source').textContent='Started from DE440 '+(hours<48?hours.toFixed(1)+' h':(hours/24).toFixed(1)+' d')+' earlier, then integrated with the full force model.'+
        (weekCheck?' Over the last whole week the same integration landed '+fmt(weekCheck.meters,'model')+' from DE440’s Moon and '+fmt(weekCheck.earthMeters,'model')+' from its Earth–Sun vector.':'')+
        ' The quick lunar formula used elsewhere on the site is '+Math.round(off/1000).toLocaleString('en-US')+' km away.';
}

// ─── Earth's and the Sun's orientation in live mode (orient.js) ───
// Earth: UT1 and polar motion from the baked IERS Bulletin A where it covers
// the instant (UT1 = UTC and no polar motion otherwise), DE440's nutation
// where its lunar data is loaded. The readout says which inputs were used.
function earthFrame(utcMs) {
    const eop=eopTable&&obsMod?obsMod.eopAt(eopTable,utcMs/864e5+40587):null;
    const jdUtc=utcMs/864e5+2440587.5;
    return {jdUt1:jdUtc+(eop?eop.ut1:0)/DAY,eop,earth:{polar:eop?[eop.xp,eop.yp]:null,lunar:deMoon}};
}
const hms=rad=>{ const h=(((rad/(2*Math.PI))%1+1)%1)*24, H=Math.floor(h), m=(h-H)*60, M=Math.floor(m), sec=(m-M)*60;
    return String(H).padStart(2,'0')+'h '+String(M).padStart(2,'0')+'m '+sec.toFixed(3).padStart(6,'0')+'s'; };
function renderEarthRotation(ef,jdTdb) {
    const g=obsMod?obsMod.siderealAngle(ef.jdUt1,jdTdb,{lunar:deMoon}):null;
    const e=ef.eop;
    earthInfo={ut1MinusUtc:e?e.ut1:null,predicted:e?e.predicted:null,polar:!!e,xp:e?e.xp:null,yp:e?e.yp:null,nutation:g?.source??null,gastRad:g?g.gast:null};
    $('lv-earthrot').textContent=(g?'GAST '+hms(g.gast)+' · ':'')
        +(e?'UT1 − UTC '+(e.ut1>=0?'+':'−')+Math.abs(e.ut1).toFixed(4)+' s ('+(e.predicted?'Bulletin A prediction':'Bulletin A, observed')+') · polar motion applied'
            :eopState==='loading'?'loading IERS Bulletin A…':'UT1 taken as UTC, no polar motion (no Bulletin A value)')
        +(g?' · '+(g.source==='de440'?'DE440 nutation':'4-term nutation'):'');
}
// The Sun: orientation from the IAU model, and today's NOAA active regions
// at their reported Stonyhurst positions, carried by differential rotation
// (hero-sun-model's regionAt — the same law every Sun on the site uses).
const REGIONS_REFRESH_MS=30*60e3, SPOT_HOLD_DAYS=7;
function loadRegions() {
    regionsState='loading'; regionsAt=Date.now();
    Promise.all([import('../hero-sun-model.js'),
        fetch('/api/noaa/regions').then(r=>{ if(!r.ok) throw new Error(r.status); return r.json(); })])
        .then(([m,j])=>{ sunModel=m; regions=m.latestRegions(j?.data?.regions??[]); regionsState=regions.length?'ok':'empty'; })
        .catch(()=>{ regionsState='failed'; });
}
const helio=(lat,lon)=>(lat<0?'S':'N')+String(Math.round(Math.abs(lat))).padStart(2,'0')+(lon<0?'E':'W')+String(Math.round(Math.abs(lon))).padStart(2,'0');
function renderSun(sun,jdTdb) {
    const lt=Math.hypot(sun[0],sun[1],sun[2])/299792458/DAY;
    const a=OR.sunAspect(sun,jdTdb-lt);
    const spots=[];
    let report=null, stale=0;
    for (const r of regionsState==='ok'?regions:[]) {
        if (Math.abs(simMs-r.anchorMs)>SPOT_HOLD_DAYS*864e5) { stale++; continue; }
        const p=sunModel.regionAt(r,simMs), rad=OR.spotRadiusRad(r.area);
        report=Math.max(report??-Infinity,r.anchorMs);
        if (!(rad>0)) continue;
        spots.push({region:r.region,latDeg:p.latDeg,lonDeg:p.lonDeg,area:r.area,rad,facing:p.earthFacing,
            dir:OR.stonyhurstToJ2000(p.latDeg,p.lonDeg,sun)});
    }
    lastSun=sun.slice(0,3);
    if (!hook.freezeSpots) scene3d?.setSpots(spots);
    sunInfo={l0Deg:a.l0Deg,b0Deg:a.b0Deg,pDeg:a.pDeg,regions:regionsState,spots:spots.map(({dir,...q})=>({...q,dir:[...dir]}))};
    $('lv-sunrot').textContent='Carrington L0 '+a.l0Deg.toFixed(2)+'° · B0 '+(a.b0Deg<0?'−':'+')+Math.abs(a.b0Deg).toFixed(2)+'° · P '+(a.pDeg<0?'−':'+')+Math.abs(a.pDeg).toFixed(2)+'°';
    const facing=spots.filter(q=>q.facing), big=facing.slice().sort((x,y)=>y.area-x.area)[0];
    $('lv-regions').textContent=regionsState==='loading'&&!regions?'loading NOAA regions…'
        :regionsState==='failed'?'NOAA region feed did not load — no regions drawn'
        :regionsState==='empty'?'NOAA lists no numbered regions'
        :!spots.length?(stale?'none within '+SPOT_HOLD_DAYS+' days of NOAA’s report — none drawn':'no spotted regions')
        :facing.length+' facing Earth'+(spots.length>facing.length?', '+(spots.length-facing.length)+' carried past the limb':'')
            +(big?' · largest AR '+big.region+' '+helio(big.latDeg,big.lonDeg)+', '+big.area+' MSH':'')
            +' · NOAA report, positions valid '+new Date(report).toISOString().slice(0,10)+' 00 UTC';
}

// The Sun's apparent longitude of date and the next equinox or solstice in the live window.
function seasonText(sun,jdTdb) {
    const deg=((TL.solarLongitudeOfDate(sun,jdTdb)*180/Math.PI)%360+360)%360;
    const t=(jdTdb-(lwin?.from??jdTdb))*DAY;
    const next=lwin?.events.find(e=>e.t>t&&TL.EARTH_KINDS.includes(e.kind)&&!e.kind.startsWith('peri')&&!e.kind.startsWith('aph'));
    return deg.toFixed(4)+'°'+(next?' · '+next.label+' in '+((next.t-t)/DAY).toFixed(2)+' d':'');
}

// ─── Laser ranging: a station on the turning Earth to a reflector on the turning Moon ───
let rgSites=[];
function setupRanging() {
    rgSites=obsMod.STATIONS.slice();
    try {
        const u=JSON.parse(localStorage.getItem('ppx_user_location')||'null');
        if (u&&Number.isFinite(+u.lat)&&Number.isFinite(+u.lon))
            rgSites.push({id:'you',name:'Your location'+(u.city?' ('+u.city+')':''),lat:+u.lat,lon:+u.lon,h:0,user:true,sigma:100});
    } catch {}
    const opt=(x)=>{ const o=document.createElement('option'); o.value=x.id; o.textContent=x.name; return o; };
    $('rg-station').replaceChildren(...rgSites.map(opt));
    $('rg-reflector').replaceChildren(...obsMod.REFLECTORS.map(opt));
    for (const id of ['rg-station','rg-reflector','rg-ut1']) $(id).addEventListener('input',()=>{ lastRanging=0; });
}
const ns=x=>(x*1e9).toLocaleString('en-US',{maximumFractionDigits:1});
const meters=x=>Math.abs(x)>=1000?(x/1000).toLocaleString('en-US',{maximumFractionDigits:3})+' km':x.toFixed(Math.abs(x)<1?3:2)+' m';
function renderRanging(s,jdTdb,jdUtc) {
    if (!obsMod||!s.bary) return;
    const site=rgSites.find(x=>x.id===$('rg-station').value)??rgSites[0];
    const refl=obsMod.REFLECTORS.find(x=>x.id===$('rg-reflector').value)??obsMod.REFLECTORS[0];
    const u=$('rg-ut1').value.trim(), ut1=u===''?null:Number(u);
    const ut1Known=ut1!=null&&Number.isFinite(ut1)&&Math.abs(ut1)<=0.9;
    const eop=eopTable?obsMod.eopAt(eopTable,jdUtc-2400000.5):null;
    $('rg-ut1').placeholder=eop?(eop.ut1>=0?'+':'')+eop.ut1.toFixed(5):'unknown';
    $('rg-ut1').title=eop?'Empty: IERS Bulletin A’s value is used. Type a value to override it.':'Enter UT1 − UTC from IERS Bulletin A.';
    const dm=deMoon?.moon(jdTdb), moonGap=dm?Math.hypot(...[0,1,2].map(k=>s.moon[k]-dm.pos[k]*1000)):weekCheck?.meters??null;
    const opts={ut1MinusUtc:ut1Known?ut1:eop?eop.ut1:0,ut1Known,eop,polar:eop?[eop.xp,eop.yp]:null,lunar:deMoon,moonModel:moonGap};
    const shot={bary:s.bary,jdTdb,jdUtc,site,refl};
    const r=obsMod.roundTrip(shot,opts);
    const deg=x=>(x*180/Math.PI).toFixed(2)+'°';
    $('rg-altaz').textContent='altitude '+deg(r.elevation)+' · azimuth '+deg(r.azimuth)+(r.visible?'':' · below the horizon');
    $('rg-range').textContent=meters(r.topoRange);
    $('rg-legs').textContent=r.bounce.toFixed(9)+' s up · '+(r.vacuum-r.bounce).toFixed(9)+' s down';
    $('rg-zen').textContent=deg(r.reflectorZenith)+' from the reflector’s zenith';
    const mas=x=>(x/Math.PI*648000*1e3).toFixed(1)+' mas';
    $('rg-eop').textContent=eop
        ?'UT1 − UTC '+(opts.ut1MinusUtc>=0?'+':'')+opts.ut1MinusUtc.toFixed(5)+' s'+(ut1Known?' (entered)':'')+' · x_p '+mas(eop.xp)+' · y_p '+mas(eop.yp)
            +(eop.predicted?' · predicted, '+Math.round(eop.daysAhead)+' d past the last observation':' · observed')
        :eopState==='loading'?'loading IERS Bulletin A…'
        :eopState==='failed'?'Bulletin A table did not load: UT1 unknown, polar motion not applied'
        :'outside the baked Bulletin A table (2025-01 to '+new Date(((eopTable.mjd0+eopTable.n-1)-40587)*864e5).toISOString().slice(0,7)+'): UT1 unknown, polar motion not applied';
    $('rg-src').textContent=(site.published?site.name.split(',')[0]+': '+site.source:site.user?'Your location: no height on file, sea level assumed':site.name.split(',')[0]+': written from memory (±100 m)')
        +' · '+refl.name+': '+refl.source+(deMoon?.covers(jdTdb)?', placed with DE440’s own lunar librations':', turned to the mean-Earth frame and placed with the IAU 2009 axes'+(deState==='failed'?' (DE440 Moon did not load)':''));
    const P=r.pieces, rows=[
        ['Station → reflector distance at firing',P.instant],
        ['Motion during the flight (light time)',P.lightTime],
        ['Shapiro delay, Sun',P.shapiroSun],['Shapiro delay, Earth',P.shapiroEarth],['Shapiro delay, Moon',P.shapiroMoon],
        ['Troposphere (532 nm)',r.visible?P.troposphere:null]];
    const c=r.visible?obsMod.contributions(shot,opts):null;
    if (c) rows.push(['Included above: solid-Earth tide',c.tide],['Included above: polar motion',eop?c.polar:null],['Included above: plate motion since the published epoch',site.published?c.plate:null]);
    $('rg-pieces').innerHTML=rows.map(([t,m])=>'<tr><th scope="row">'+t+'</th><td>'+(m==null?'—':meters(m))+'</td><td>'+(m==null?'—':ns(2*m/obsMod.C))+'</td></tr>').join('');
    if (!r.visible) {
        $('rg-trip').textContent='No shot';
        $('rg-sigma').textContent='The Moon is below this station’s horizon. The light time through the Earth would be '+r.vacuum.toFixed(9)+' s.';
        $('rg-budget').innerHTML='<tr><th scope="row" colspan="2">No budget: no shot from here now.</th></tr>';
        $('rg-note').textContent='';
        return;
    }
    const b=obsMod.errorBudget(shot,opts);
    $('rg-trip').textContent=r.roundTrip.toFixed(9)+' s';
    $('rg-sigma').textContent='± '+meters(b.total)+' one-way · ± '+ns(2*b.total/obsMod.C)+' ns round trip';
    $('rg-budget').innerHTML=b.rows.map(x=>'<tr><th scope="row">'+x.label+'</th><td>'+meters(x.m)+'</td></tr>').join('')
        +'<tr class="total"><th scope="row">Total (root sum of squares)</th><td>'+meters(b.total)+'</td></tr>'
        +b.notModelled.map(x=>'<tr class="not"><th scope="row">Not modelled: '+x.term+'</th><td>'+x.size+'</td></tr>').join('');
    const top=b.rows.reduce((a,x)=>x.m>a.m?x:a);
    $('rg-note').textContent='The largest term now is '+top.short+'.'
        +(ut1Known||eop?'':' Without Bulletin A the Earth-rotation term is hundreds of metres.')
        +(site.published?'':' This station is not in the published solution, so its coordinates carry ±100 m.');
}

function setMode(next) {
    if (mode===next) return;
    mode=next;
    document.querySelector('.space').dataset.mode=next;
    bodyLabels();
    $('mode-bench').setAttribute('aria-selected',String(next==='bench'));
    $('mode-live').setAttribute('aria-selected',String(next==='live'));
    if (next==='live') {
        play(false);
        if (!scene3d) ready3d.then(()=>{ if (mode==='live') liveTrack(true); });
        startLive();
    } else {
        cancelAnimationFrame(liveFrame);
        scene3d?.setSpots([]); sunInfo=null; earthInfo=null;
        $('status').textContent=runs?'':'Computing trajectories…';
        showTrack();
        render();
    }
}
$('lv-more').onclick=()=>{
    const open=!document.querySelector('.live-hud').classList.toggle('open')?false:true;
    $('lv-more').setAttribute('aria-expanded',String(open));
    $('lv-more').textContent=open?'Fewer':'All readouts';
};
$('mode-bench').onclick=()=>setMode('bench');
$('mode-live').onclick=()=>setMode('live');
$('now').onclick=()=>{ simMs=Date.now(); $('rate').value='1'; liveTrack(true); };
$('rate').onchange=()=>{ lastReadout=0; };

document.querySelector('.settings').addEventListener('change',run);
$('metric').onchange=plot;
$('logy').onchange=plot;
$('solver').onchange=()=>{ interpretation(); showTrack(); benchTimeline(); render(); };
$('reset').onclick=()=>seek(0);
$('play').onclick=()=>play(!playing);
$('time').oninput=()=>seek(Number($('time').value));
$('chart').onclick=e=>{
    if (graph) seek((e.offsetX-graph.left)/(graph.right-graph.left)*(runs[0].length-1));
};
$('export').onclick=download;
$('export-budget').onclick=downloadBudget;
$('explain').onclick=()=>{ $('method').open=true; };
if (location.hash==='#method') $('method').open=true;
new ResizeObserver(plot).observe($('chart'));
let budgetWidth=0;
new ResizeObserver(([e])=>{
    const w=Math.round(e.contentRect.width);
    if (budget&&w!==budgetWidth) { budgetWidth=w; buildBudget(); render(); }
}).observe($('budget-grid'));
{ const q=new URLSearchParams(location.search).get('orbit');
  if (q==='earth') document.querySelector('[name=body][value=earth]').checked=true; }
rungList();
run();
if (new URLSearchParams(location.search).get('mode')==='live') setMode('live');
