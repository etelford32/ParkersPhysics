import fs from 'fs'; import init,* as W from '../../js/sstar-wasm/sstar_wasm.js';
await init({module_or_path:fs.readFileSync(new URL('../../js/sstar-wasm/sstar_wasm_bg.wasm',import.meta.url))});
const M=4.2996e6,R0=8275.9,GMc2=M*9.870628e-9; // AU per Msun GM/c2
const G={S2:[.12502,.88444,134.67,228.21,66.279,2018.3789,2010.35],S29:[.39025,.96880,144.24,4.9259,203.68,2021.4102,1977],S38:[.14249,.81807,168.69,122.43,40.065,2022.6843,2000],S55:[.10424,.72980,159.59,319.43,327.77,2009.4738,2012]};
const d=Math.PI/180; const now=2026+(Date.UTC(2026,11,29)-Date.UTC(2026,0,1))/864e5/365; const jd=2451545+(now-2000)*365.25;
function pos(el,t){const[a_,e,i,O,w0,T,tw]=el,a=a_*R0,P=Math.sqrt(a**3/M);const Mn=2*Math.PI*(t-T)/P;let E=Mn;for(let k=0;k<60;k++)E-=(E-e*Math.sin(E)-((Mn%(2*Math.PI))))/(1-e*Math.cos(E));
 const nu=2*Math.atan2(Math.sqrt(1+e)*Math.sin(E/2),Math.sqrt(1-e)*Math.cos(E/2)),r=a*(1-e*Math.cos(E));const adv=6*Math.PI*GMc2/(a*(1-e*e));const w=w0*d+adv*Math.round((t-tw)/P);const u=nu+w;
 const N=r*(Math.cos(O*d)*Math.cos(u)-Math.sin(O*d)*Math.sin(u)*Math.cos(i*d)),Ea=r*(Math.sin(O*d)*Math.cos(u)+Math.cos(O*d)*Math.sin(u)*Math.cos(i*d));
 const v=Math.sqrt(887.1*(1)*0+ (4*Math.PI**2*M)*(2/r-1/a))*4.74047;return{P,r,dRA:Ea/R0*1e3,dDec:N/R0*1e3,v,adv:adv/d*60,next:T+P*Math.ceil((t-T)/P),rp:a*(1-e)};}
console.log('epoch',now.toFixed(3));
const names=[];for(let k=0;k<W.get_star_count();k++)names.push(W.get_star_name(k));
for(const s in G){const p=pos(G[s],now);const q=W.propagate_sstar(names.indexOf(s),jd);const mas=x=>x/R0*1e3; // rust says x=East,y=North
 const e1=Math.hypot(mas(q[0])-p.dRA,mas(q[1])-p.dDec),e2=Math.hypot(mas(q[1])-p.dRA,mas(q[0])-p.dDec);
 console.log(s,'P',p.P.toFixed(2),'r',p.r.toFixed(0),'AU  dRA',p.dRA.toFixed(1),'dDec',p.dDec.toFixed(1),'mas v',p.v.toFixed(0),'peri',p.rp.toFixed(1),'AU next',p.next.toFixed(2),'prec',p.adv.toFixed(1),"'| OUR WASM: r",q[6].toFixed(0),'AU, x,y=',mas(q[0]).toFixed(1),mas(q[1]).toFixed(1),' error',e1.toFixed(0),'mas (axes swapped:',e2.toFixed(0)+')');}
