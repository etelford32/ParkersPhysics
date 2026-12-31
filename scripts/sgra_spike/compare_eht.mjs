import fs from 'fs';import * as S from './model.mjs';
const rows=JSON.parse(fs.readFileSync(process.argv[2])).filter(r=>r[0]===97&&Math.hypot(r[3],r[4])>.1);
const MU=S.MUAS,sc=(u,v)=>{const t=82*Math.PI/180,a=(u*Math.sin(t)+v*Math.cos(t))*1e9,b=(u*Math.cos(t)-v*Math.sin(t))*1e9,k=Math.PI**2/(4*Math.LN2);return Math.exp(-k*((a*23.6*MU)**2+(b*12.1*MU)**2));};
const fits={'0':[0,150,{pn:1.03,T0:8,pT:.437,H:.124,beta:.581,n0:3.86e7}],'0.5':[.5,130,{pn:.817,T0:8.19,pT:.442,H:.223,beta:1.74,n0:3.61e7}],'0.94':[.94,150,{pn:.5,T0:10.1,pT:.554,H:.498,beta:2.97,n0:2.15e7}]};
const V=(im,u,v)=>{const{I,N,fov}=im,s=fov*S.THG*MU/N,cx=[],sx=[],cy=[],sy=[];for(let i=0;i<N;i++){const E=-(i-N/2+.5)*s,No=(N/2-i-.5)*s,p=2*Math.PI*u*1e9*E,q=2*Math.PI*v*1e9*No;cx.push(Math.cos(p));sx.push(Math.sin(p));cy.push(Math.cos(q));sy.push(Math.sin(q));}let r=0,m=0,T=0;for(let j=0;j<N;j++)for(let i=0;i<N;i++){const w=I[j*N+i];if(!w)continue;T+=w;r+=w*(cx[i]*cy[j]-sx[i]*sy[j]);m+=w*(sx[i]*cy[j]+cx[i]*sy[j]);}return Math.hypot(r,m)/T;};
const rot=(u,v,p)=>[u*Math.cos(p)-v*Math.sin(p),u*Math.sin(p)+v*Math.cos(p)];
// score: rms of log10 amplitude over all 2-min points, flux free (median), floor 0.02 Jy both sides (thermal+refractive)
const fl=.03,score=f=>{const m=rows.map(r=>f(r[3],r[4])*sc(r[3],r[4]));let best=9,F=0;for(let q=1.6;q<=3;q+=.1){let s=0;rows.forEach((r,i)=>{s+=(Math.log10(Math.hypot(r[5],fl))-Math.log10(Math.hypot(q*m[i],fl)))**2;});s=Math.sqrt(s/rows.length);if(s<best){best=s;F=q;}}return[best,F];};
const out=[];const g=w=>(u,v)=>Math.exp(-((Math.PI*w*MU*Math.hypot(u,v)*1e9)**2)/(4*Math.LN2));
let bg=[9];for(let w=30;w<=95;w+=5){const s=score(g(w));if(s[0]<bg[0])bg=[...s,w];}console.log('Gaussian blob (control)  rms dex',bg[0].toFixed(3),'flux',bg[1].toFixed(1),'FWHM',bg[2]);
let bu=[9];for(let d=40;d<=90;d+=5){const s=score((u,v)=>{const x=Math.PI*d*MU*Math.hypot(u,v)*1e9;let j=0,t=1;const h=x/2;/*J1*/let y=0;for(let k=0;k<200;k++){const a=Math.PI*(k+.5)/200;y+=Math.cos(a-x*Math.sin(a));}return Math.abs(2*(y/200)/x);});if(s[0]<bu[0])bu=[...s,d];}console.log('uniform disc (control)   rms dex',bu[0].toFixed(3),'flux',bu[1].toFixed(1),'dia',bu[2]);
// geometric ring, blurred: no black-hole physics (the hardest control)
const J0=x=>{let y=0;for(let k=0;k<200;k++)y+=Math.cos(x*Math.sin(Math.PI*(k+.5)/200));return y/200;};
let br=[9];for(let d=40;d<=66;d+=2)for(let w=5;w<=30;w+=5){const s=score((u,v)=>Math.abs(J0(Math.PI*d*MU*Math.hypot(u,v)*1e9))*g(w)(u,v));if(s[0]<br[0])br=[...s,d,w];}console.log('geometric ring (control) rms dex',br[0].toFixed(3),'flux',br[1].toFixed(1),'dia',br[2],'blur',br[3]);
for(const k in fits){const[a,i,m]=fits[k];const im=S.image(S.trace({a,inc:i,mix:.7,N:56,fov:40}),m,230e9);let b=[9],all=[];for(let p=0;p<360;p+=10){const P=p*Math.PI/180,s=score((u,v)=>V(im,...rot(u,v,P)));all.push(s[0]);if(s[0]<b[0])b=[...s,p];}all.sort((x,y)=>x-y);console.log('model spin',k,' rms dex',b[0].toFixed(3),'flux',b[1].toFixed(1),'rotation',b[2],' worst rotation',all.at(-1).toFixed(3),'median',all[18].toFixed(3));out.push([k,b]);
}
console.log(rows.length,'points');
