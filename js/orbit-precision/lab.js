import {METHODS, SPANS, STEPS, TOLS} from './benchmark.js';
import {viewer, project, surface} from './view.js';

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
};
const metric=()=>$('metric').value;
const peak=(run,key)=>Math.max(...run.map(f=>f[key]));
const fmt=(x,key)=>{
    if (key==='solarAcceleration') return (x*1e6).toFixed(2)+' µm/s²';
    if (key==='solarJerk') return (x*1e12).toFixed(2)+' pm/s³';
    if (key==='angular'||key==='energy') return x.toExponential(2);
    const v=key==='velocity'||key.endsWith('V');
    const [value,unit]=v ? (x<1?[1000*x,'mm/s']:[x,'m/s'])
        : x>=1000?[x/1000,'km']:x>=1?[x,'m']:[1000*x,'mm'];
    return Number(value.toPrecision(4))+' '+unit;
};
const label=i=>'<span style="--line:'+colors[i]+'">'+METHODS[i]+'</span>';
const day=86400;
const clock=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
// UTC calendar arithmetic is only a formatter for the uniform TDB clock.
function date(t) {return new Date(Date.UTC(2024,3,1)+Math.round(t)*1000);}
let runs, paths, settings, worker, graph;
let index=0, playing=false, last=0, animation;
const renderOrbit=viewer($('orbit'),render);
const step=()=>settings.days===3652?1:.25;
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
function seek(i) {
    if (!runs) return;
    play(false);
    index=Math.max(0,Math.min(Math.round(i),runs[0].length-1));
    render();
}
function render() {
    if (!runs||!graph) return;
    const m=$('solver').selectedIndex, i=Math.floor(index), f=runs[m][i], next=runs[m][i+1]||f;
    renderOrbit(paths[m],index,step(),colors[m]);
    const radius=s=>Math.hypot(...s.moon.slice(0,3));
    const distance=radius(f)+(index-i)*(radius(next)-radius(f));
    $('distance').textContent=Math.round(distance/1000).toLocaleString('en-US')+' km';
    const stamp=clock.format(date(index*step()*day))+' TDB';
    $('date').textContent=stamp;
    $('time').value=Math.round(index);
    $('time').setAttribute('aria-valuetext',stamp);
    const n=Math.round(index), key=metric(), {base,x,y}=graph;
    $('tide').textContent=fmt(runs[m][n].solarAcceleration,'solarAcceleration');
    $('jerk').textContent=fmt(runs[m][n].solarJerk,'solarJerk');
    const {ctx:c,w,h}=surface($('chart'));
    c.drawImage(base,0,0,w,h);
    c.strokeStyle='#d4eaff8c'; c.beginPath(); c.moveTo(x(n),8); c.lineTo(x(n),h-26); c.stroke();
    runs.forEach((run,j)=>{
        const v=run[n][key];
        $('value'+j).textContent=fmt(v,key);
        c.fillStyle=colors[j]; c.strokeStyle='#081221'; c.beginPath();
        c.arc(x(n),y(v),4,0,Math.PI*2); c.fill(); c.stroke();
    });
    $('readout').textContent='Sample at day '+n*step()+' · Select the graph to pause and inspect a sample.';
}
function plot() {
    if (!runs) return;
    const key=metric();
    $('hint').textContent=hints[key];
    $('legend').innerHTML=METHODS.map((_,i)=>label(i).replace('</span>',' <b id="value'+i+'"></b></span>')).join('');
    const canvas=$('chart'), {w,h}=surface(canvas);
    const base=document.createElement('canvas');
    base.width=canvas.width; base.height=canvas.height;
    const c=base.getContext('2d');
    c.scale(base.width/w,base.height/h);
    c.font='11px ui-monospace, monospace';
    const max=Math.max(...runs.map(r=>peak(r,key)))||1;
    const labels=Array.from({length:5},(_,i)=>fmt(max*i/4,key));
    const left=Math.ceil(Math.max(...labels.map(s=>c.measureText(s).width)))+12;
    const right=w-23;
    const x=i=>left+(right-left)*i/(runs[0].length-1);
    const y=v=>h-26-v/max*(h-40);
    graph={base,x,y,left,right};
    c.textAlign='right'; c.fillStyle='#a2afc9'; c.strokeStyle='#25324b';
    labels.forEach((s,i)=>{
        const py=y(max*i/4);
        c.fillText(s,left-10,py+4);
        c.beginPath(); c.moveTo(left,py); c.lineTo(right,py); c.stroke();
    });
    const ticks=w<500?3:6;
    c.textAlign='center';
    for(let i=0;i<=ticks;i++) {
        const t=Math.round(settings.days*i/ticks);
        c.fillText(t+'d',x(t/step()),h-6);
    }
    runs.forEach((run,j)=>{
        c.strokeStyle=colors[j]; c.lineWidth=1.9;
        c.setLineDash(j===1?[7,4]:j===2?[3,3]:[]);
        c.beginPath();
        run.forEach((f,i)=>c.lineTo(x(i),y(f[key])));
        c.stroke();
    });
    render();
}

function interpretation() {
    if (!runs) return;
    const m=$('solver').selectedIndex;
    $('interpretation').textContent='Independent solution vs JPL. '+METHODS[m]+' differs from that solution by up to '+fmt(peak(runs[m],'numerical'),'numerical')+'.';
}
function summary(epoch) {
    const {days,j2}=settings;
    const gap=peak(runs[0],'model');
    $('gap').textContent=fmt(gap,'model');
    $('goal').textContent=days===30?(gap<=100?'Within 100 m':'Above 100 m'):'Over '+days+' days';
    $('goal').classList.toggle('good',days===30&&gap<=100);

    interpretation();
    const change=epoch.refinementMeters[Number(j2)][SPANS.indexOf(days)];
    $('refinement').textContent='Halving the DOP853 maximum step from 12 h to 6 h changed sampled positions by up to '+fmt(change,'numerical')+' in this run.';
    $('sampling').textContent=runs[0].length.toLocaleString('en-US')+' samples · Every '+step()*24+' h';
    $('results').innerHTML=runs.map((run,i)=>'<tr><th scope="row">'+label(i)+'</th>'+
        ['position','velocity','numerical','energy','angular'].map(k=>'<td>'+fmt(peak(run,k),k)+'</td>').join('')+
        '<td>'+run.at(-1).steps.toLocaleString('en-US')+'</td></tr>').join('');
    const best=key=>runs.map(r=>peak(r,key)).reduce((a,b,i,arr)=>b<arr[a]?i:a,0);
    const total=best('position'), numerical=best('numerical');
    $('takeaway').textContent=(days===30?runs.some(r=>peak(r,'position')<=100)?
        'At least one method meets the 100 m target. ':'All three methods exceed the 100 m target. ':'')+
        (total===numerical?METHODS[total]+' has the smallest peak position error in both comparisons.':
        METHODS[total]+' comes closest to DE440, while '+METHODS[numerical]+' best reproduces the chosen physics. Numerical and model errors can partially cancel.');
}

function run() {
    const initial=!settings;
    const previousDay=settings?index*step():12;
    const days=Number(document.querySelector('[name=days]:checked').value);
    const level=Number(document.querySelector('[name=level]:checked').value);
    if (settings?.days!==days) $('speed').value=String([1,10,100][SPANS.indexOf(days)]);
    settings={days,level,j2:$('j2').checked};
    index=Math.round(Math.min(previousDay,days)/step());
    play(false);
    worker?.terminate();
    graph=runs=paths=null;
    $('export').disabled=document.querySelector('.transport').disabled=true;
    $('status').textContent='Computing trajectories…';
    for(const id of ['gap','goal','interpretation','sampling','results','takeaway','legend','readout','refinement','distance','date','tide','jerk']) $(id).textContent='';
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
    task.onmessage=({data})=>{
        if (worker!==task) return;
        if (data.error) return fail(data.error);
        task.terminate();
        runs=data.runs;
        paths=runs.map(run=>run.map(project));
        $('status').textContent='';
        $('time').max=runs[0].length-1;
        $('export').disabled=document.querySelector('.transport').disabled=false;
        summary(data.epoch);
        plot();
        if (initial&&!matchMedia('(prefers-reduced-motion: reduce)').matches) play(true);
    };
    task.postMessage(settings);
}

function download() {
    const {days,j2,level}=settings;
    const csv=['date_tdb,elapsed_s,method,earth_j2_enabled,fixed_step_s,adaptive_tol,accepted_steps,moon_x_m,moon_y_m,moon_z_m,moon_vx_m_s,moon_vy_m_s,moon_vz_m_s,sun_x_m,sun_y_m,sun_z_m,sun_vx_m_s,sun_vy_m_s,sun_vz_m_s,solar_tide_x_m_s2,solar_tide_y_m_s2,solar_tide_z_m_s2,solar_jerk_x_m_s3,solar_jerk_y_m_s3,solar_jerk_z_m_s3,vs_de440_m,vs_de440_m_s,numerical_m,numerical_m_s,model_gap_m,model_gap_m_s,abs_relative_energy_drift,abs_relative_Lz_drift'];
    runs.forEach((run,i)=>run.forEach(f=>csv.push([
        date(f.t).toISOString().slice(0,19),f.t,METHODS[i],j2,i===1?'':STEPS[level],i===1?TOLS[level]:'',
        f.steps,...f.moon,...f.sun,...f.tide,f.position,f.velocity,f.numerical,f.numericalV,f.model,f.modelV,f.energy,f.angular
    ].join(','))));
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv.join('\r\n')+'\r\n'],{type:'text/csv'}));
    a.download='orbit-'+days+'d-'+(j2?'j2':'point')+'-'+STEPS[level]+'s.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

document.querySelector('.settings').addEventListener('change',run);
$('metric').onchange=plot;
$('solver').onchange=()=>{ interpretation(); render(); };
$('reset').onclick=()=>seek(0);
$('play').onclick=()=>play(!playing);
$('time').oninput=()=>seek(Number($('time').value));
$('chart').onclick=e=>{
    if (graph) seek((e.offsetX-graph.left)/(graph.right-graph.left)*(runs[0].length-1));
};
$('export').onclick=download;
$('explain').onclick=()=>{ $('method').open=true; };
if (location.hash==='#method') $('method').open=true;
new ResizeObserver(plot).observe($('chart'));
run();
