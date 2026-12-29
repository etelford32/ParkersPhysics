import * as S from './model.mjs';
const [a,inc,mix,seed]=process.argv.slice(2).map(Number); let s0=seed*7919+17; const rnd=()=>{s0=(s0*1664525+1013904223)>>>0;return s0/4294967296;};
const T0=Date.now(); const near=S.trace({a,inc,mix,N:56,fov:40}), wide=S.trace({a,inc,mix,N:56,fov:150,rmax:110});
function obs(m,full){ // solve n0 for F230=2.4
  let lo=Math.log(1e4),hi=Math.log(1e9),im; for(let k=0;k<11;k++){const mid=(lo+hi)/2;m.n0=Math.exp(mid);im=S.image(near,m,230e9);if(im.F>2.4)hi=mid;else lo=mid;}
  const b=S.blur(im,15),r=S.ring(b),mo=S.moments(im); const o={F230:im.F,d:r.d,wd:r.w/r.d,A:r.A,fc:r.fc,maj:mo.maj,min:mo.min};
  let nul=99,lv=0;for(const pa of[0,45,90,135]){let p=1,f=null;for(let u=1.5;u<5;u+=.1){const v=S.vis(im,u,pa);if(v>p){f=u-.1;break;}p=v;}if(f&&Math.abs(f-3)<Math.abs(nul-3))nul=f;const L=[6,6.5,7,7.5,8].map(u=>S.vis(im,u,pa)).sort((x,y)=>x-y);lv=Math.max(lv,L[2]);}
  o.nul=nul;o.lv=lv; const w=S.image(wide,m,86e9);o.F86=w.F;o.s86=S.moments(w).maj; o.nir=S.image(near,m,136.3e12).F*1e3;
  const r5=4.5;const n=m.n0*r5**-m.pn;o.n=n;o.T=m.T0*r5**-m.pT;o.B=Math.sqrt(8*Math.PI*n*1.67262e-24*8.98755e20/(6*r5*m.beta)); return o;}
const out=(v,l,h,s)=>v<l?((l-v)/s)**2:v>h?((v-h)/s)**2:0;
const cost=o=>((o.d-51.8)/2.3)**2+out(o.wd,.3,.5,.05)+out(o.A,.04,.3,.05)+out(o.nul,2.5,3.5,.15)+out(o.lv,0,.08,.02)+out(o.maj,34.4,93.6,3)+((o.F86-2)/.1/2)**2+((o.s86-146)/6/2)**2+out(o.nir,0,1,.5);
let best=null; let cur={pn:1.2,T0:60,pT:.84,H:.4,beta:5}; let n=0,step=.35; const Tmax=52e3;
while(Date.now()-T0<Tmax){ const m=n?{pn:Math.min(2,Math.max(.5,best.m.pn+step*(rnd()-.5)*1.6)),T0:Math.min(400,Math.max(8,best.m.T0*Math.exp(step*(rnd()-.5)*3))),pT:Math.min(1.3,Math.max(.4,best.m.pT+step*(rnd()-.5)*1.2)),H:Math.min(.8,Math.max(.1,best.m.H*Math.exp(step*(rnd()-.5)*2))),beta:Math.min(100,Math.max(.5,best.m.beta*Math.exp(step*(rnd()-.5)*4)))}:cur; const o=obs(m);const c=cost(o);if(!best||c<best.c)best={c,m:{...m},o};n++;if(n%40==0)step=Math.max(.08,step*.85);}
const f=x=>typeof x==='number'?+x.toPrecision(3):x; const g=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,f(v)])); console.log(JSON.stringify({a,inc,mix,n,c:f(best.c),m:g(best.m),o:g(best.o)}));
