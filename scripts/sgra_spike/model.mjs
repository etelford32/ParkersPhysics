// Scratch prototype: semi-analytic RIAF around Kerr, thermal synchrotron transfer.
import { ksRHS, nullMomentumKS, hole } from '../../js/observatory3d/geodesic.js';
export const Msun=4.297e6, Dpc=8277, RG=1.476625e5*Msun, PC=3.0856776e18, TG=4.925491e-6*Msun;
export const MUAS=Math.PI/180/3600e6; export const THG=RG/(Dpc*PC)/MUAS;
const e=4.80320e-10, me=9.10938e-28, c=2.99792458e10, h=6.62607e-27, kB=1.380649e-16, mp=1.67262e-24;
export const isco=a=>{const z1=1+Math.cbrt(1-a*a)*(Math.cbrt(1+a)+Math.cbrt(1-a)),z2=Math.sqrt(3*a*a+z1*z1);return 3+z2-Math.sqrt((3-z1)*(3+z1+2*z2));};
// Sub-Keplerian flow: Kepler blended with free-fall, u normalised in BL at (r,theta) ~ equatorial formulae with cylindrical radius
function flow(a,mix){ const rI=isco(a);
  return (r,s2,c2)=>{ const S=r*r+a*a*c2, D=r*r-2*r+a*a, A=(r*r+a*a)**2-a*a*D*s2;
    const gtt=-(1-2*r/S), gtp=-2*a*r*s2/S, gpp=A*s2/S, grr=S/D;
    const R=Math.max(r*Math.sqrt(s2),1e-3);
    const w=-gtp/gpp; // ZAMO
    let Ok=1/(R**1.5+a); if(R<rI){ // conserve ISCO l inside
      const rO=1/(rI**1.5+a), g3=gtt; const gi={tt:-(1-2/rI),tp:-2*a/rI,pp:rI*rI+a*a+2*a*a/rI};
      const l=-(gi.tp+rO*gi.pp)/(gi.tt+rO*gi.tp); Ok=-(gtp+l*gtt)/(gpp+l*gtp); }
    const urff=-Math.sqrt(2*r*(r*r+a*a))/S; // zero-energy free fall
    let ur=(1-mix)*urff, Om=w+mix*(Ok-w);
    // normalise
    let q=gtt+2*Om*gtp+Om*Om*gpp; if(q>=-1e-4){Om=w; q=gtt-gtp*gtp/gpp;}
    const ut=Math.sqrt((1+grr*ur*ur)/-q); return [ut,ur,Om*ut];
  };}
// rays: N x N, fov in M; returns flat path samples
export function trace({a=0.5,inc=150,N=80,fov=40,mix=0.7,rmax=60,D=1000,fine=1}){
  const H=[hole([0,0,0],1,-a)], F=flow(a,mix), i=inc*Math.PI/180, rh=1+Math.sqrt(1-a*a);
  // observer direction n (towards camera), spin +z ; screen: up = projection of spin
  const n=[Math.sin(i),0,Math.cos(i)], up=[-Math.cos(i),0,Math.sin(i)], rt=[0,1,0];
  const out=[]; const d1=new Float64Array(6),d2=d1.slice(),d3=d1.slice(),d4=d1.slice(),y=d1.slice(),t=d1.slice();
  let cap=0;
  for(let jy=0;jy<N;jy++)for(let ix=0;ix<N;ix++){
    const al=((ix+.5)/N-.5)*fov, be=(.5-(jy+.5)/N)*fov;
    const x=[0,1,2].map(k=>n[k]*D+rt[k]*al+up[k]*be), dir=n.map(v=>-v);
    const p=nullMomentumKS(x,dir,H); const q=p.p||p; const y0=[x[0],x[1],x[2],q[0],q[1],q[2]];
    for(let k=0;k<6;k++)y[k]=y0[k];
    const L=y[0]*y[4]-y[1]*y[3]; const P=[]; let captured=false;
    for(let st=0;st<4000;st++){
      const R2=y[0]*y[0]+y[1]*y[1]+y[2]*y[2], qd=R2-a*a, r2=.5*(qd+Math.sqrt(qd*qd+4*a*a*y[2]*y[2])), r=Math.sqrt(r2);
      if(r<rh*1.01){captured=true;break;}
      const out_=y[0]*n[0]+y[1]*n[1]+y[2]*n[2]; if(out_<0&&r>rmax*1.2)break;
      const hs=(r>rmax*1.5? Math.min(.15*r,(r-rmax)*.7+1) : Math.min(Math.max(.05*r,.03),2.5))/fine;
      if(r<rmax){ const cth=y[2]/r, c2=cth*cth, s2=Math.max(1-c2,1e-6);
        const D_=r*r-2*r+a*a; const kv=[(r*y[0]-a*y[1])/(r2+a*a),(r*y[1]+a*y[0])/(r2+a*a),cth]; // spin -a
        const kr=y[3]*kv[0]+y[4]*kv[1]+y[5]*kv[2]-2*r/D_-L*a/D_;
        const [ut,ur,up_]=F(r,s2,c2); const inv=ut+up_*L+ur*kr; // nu_em/nu_obs
        P.push(r,cth,Math.max(inv,1e-3),hs,Math.atan2(y[1],y[0])); }
      const f=(o,s,w)=>{for(let k=0;k<6;k++)t[k]=y[k]+s*w[k];ksRHS(t,H,o);};
      ksRHS(y,H,d1);f(d2,hs/2,d1);f(d3,hs/2,d2);f(d4,hs,d3);
      for(let k=0;k<6;k++)y[k]+=hs/6*(d1[k]+2*d2[k]+2*d3[k]+d4[k]);
    }
    if(captured)cap++; out.push(Float32Array.from(P)); }
  return {N,fov,paths:out,cap,a,inc,rh};
}
const K2inv=(T)=>2*T*T; // K2(1/T) for T>>1
export function image(tr,m,nu,mod){ // m:{n0,pn,T0,pT,H,beta}
  const {N,paths,fov}=tr; const I=new Float64Array(N*N);
  for(let q=0;q<paths.length;q++){ const P=paths[q]; let In=0,tau=0;
    for(let k=0;k<P.length;k+=5){ const r=P[k],cth=P[k+1],inv=P[k+2],dl=P[k+3]*RG;
      const R2=Math.max(r*r*(1-cth*cth),1e-3), z2=r*r*cth*cth; const ex=z2/(2*m.H*m.H*R2); if(ex>12)continue;
      let n=m.n0*Math.pow(r,-m.pn)*Math.exp(-ex); if(mod)n*=mod(r,cth,P[k+4]);
      const T=m.T0*Math.pow(r,-m.pT); if(T<0.3)continue;
      const B=Math.sqrt(8*Math.PI*n*mp*c*c/(6*r*m.beta)); const ve=nu*inv;
      const vs=2/9*e*B/(2*Math.PI*me*c)*T*T*(Math.PI/4), X=ve/vs; if(X>3e5)continue;
      const g=Math.sqrt(X)+1.88775*Math.pow(X,1/6);
      const j=n*Math.SQRT2*Math.PI*e*e*vs/(3*K2inv(T)*c)*g*g*Math.exp(-Math.cbrt(X));
      const xx=h*ve/(kB*T*me*c*c/kB); const Bn=2*h*ve**3/(c*c)/Math.expm1(xx);
      const dt=j/Bn*inv*dl; In+= j/(inv*inv)*dl*Math.exp(-tau)*(dt<1e-3?1:(1-Math.exp(-dt))/dt); tau+=dt; if(tau>12)break; }
    I[q]=In; }
  const px=fov*THG*MUAS/N; let F=0; for(const v of I)F+=v*px*px; return {I,F:F*1e23,N,fov};
}
export function vis(im,uG,paDeg){ // |V| at u Glambda along PA (E of N), normalised
  const {I,N,fov}=im, s=fov*THG*MUAS/N, th=paDeg*Math.PI/180; let re=0,im_=0,S=0;
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){ const v=I[j*N+i]; if(!v)continue; const E=-(i-N/2+.5)*s,No=(N/2-j-.5)*s;
    const ph=2*Math.PI*uG*1e9*(E*Math.sin(th)+No*Math.cos(th)); re+=v*Math.cos(ph);im_+=v*Math.sin(ph);S+=v;} return Math.hypot(re,im_)/S;}
export function moments(im){const {I,N,fov}=im,s=fov*THG/N;let S=0,x=0,y=0,xx=0,yy=0,xy=0;for(let j=0;j<N;j++)for(let i=0;i<N;i++){const v=I[j*N+i],X=(i-N/2+.5)*s,Y=(N/2-j-.5)*s;S+=v;x+=v*X;y+=v*Y;xx+=v*X*X;yy+=v*Y*Y;xy+=v*X*Y;}
  x/=S;y/=S;xx=xx/S-x*x;yy=yy/S-y*y;xy=xy/S-x*y;const t=(xx+yy)/2,d=Math.hypot((xx-yy)/2,xy),k=Math.sqrt(8*Math.log(2));return{maj:k*Math.sqrt(t+d),min:k*Math.sqrt(t-d),x,y};}
export function blur(im,fw){const {I,N,fov}=im,s=fov*THG/N,sg=fw/2.3548/s,R=Math.ceil(3*sg),k=[];let S=0;for(let i=-R;i<=R;i++){const v=Math.exp(-i*i/2/sg/sg);k.push(v);S+=v;}
  const A=new Float64Array(N*N),B=new Float64Array(N*N);for(let j=0;j<N;j++)for(let i=0;i<N;i++){let v=0;for(let q=-R;q<=R;q++){const ii=i+q;if(ii>=0&&ii<N)v+=I[j*N+ii]*k[q+R];}A[j*N+i]=v/S;}
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){let v=0;for(let q=-R;q<=R;q++){const jj=j+q;if(jj>=0&&jj<N)v+=A[jj*N+i]*k[q+R];}B[j*N+i]=v/S;}return{...im,I:B};}
export function ring(im){ // REx-like: centre minimising scatter of peak radii
  const {I,N,fov}=im,s=fov*THG/N;const S=(x,y)=>{const i=x/s+N/2-.5,j=N/2-.5-y/s,i0=Math.floor(i),j0=Math.floor(j);if(i0<0||j0<0||i0>=N-1||j0>=N-1)return 0;const u=i-i0,w=j-j0;return I[j0*N+i0]*(1-u)*(1-w)+I[j0*N+i0+1]*u*(1-w)+I[(j0+1)*N+i0]*(1-u)*w+I[(j0+1)*N+i0+1]*u*w;};
  const prof=(cx,cy)=>{const pk=[],lum=[];for(let k=0;k<36;k++){const t=k*Math.PI/18;let b=-1,rb=0;for(let r=5;r<60;r+=.5){const v=S(cx+r*Math.cos(t),cy+r*Math.sin(t));if(v>b){b=v;rb=r;}}pk.push(rb);lum.push(b);}const m=pk.reduce((a,b)=>a+b)/36;return{m,sd:Math.sqrt(pk.reduce((a,b)=>a+(b-m)**2,0)/36),lum};};
  let best=null;for(let cx=-14;cx<=14;cx+=2)for(let cy=-14;cy<=14;cy+=2){const p=prof(cx,cy);if(!best||p.sd/p.m<best.sd/best.m)best={...p,cx,cy};}
  const cen=S(best.cx,best.cy),mean=best.lum.reduce((a,b)=>a+b)/36;let c1=0,s1=0;best.lum.forEach((v,k)=>{c1+=v*Math.cos(k*Math.PI/18);s1+=v*Math.sin(k*Math.PI/18);});
  // width: FWHM of azimuthal mean radial profile
  const rp=[];for(let r=0;r<80;r+=.5){let v=0;for(let k=0;k<36;k++)v+=S(best.cx+r*Math.cos(k*Math.PI/18),best.cy+r*Math.sin(k*Math.PI/18));rp.push(v/36);}
  let ip=rp.indexOf(Math.max(...rp)),hi=ip,lo=ip;while(hi<rp.length-1&&rp[hi]>rp[ip]/2)hi++;while(lo>0&&rp[lo]>rp[ip]/2)lo--;
  return{d:2*best.m,w:(hi-lo)*.5,A:Math.hypot(c1,s1)/36/mean,PA:Math.atan2(-c1/1,s1)*180/Math.PI,fc:cen/mean,sd:best.sd};}
