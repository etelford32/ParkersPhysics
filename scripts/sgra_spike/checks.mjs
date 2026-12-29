import * as S from './model.mjs';
console.log('theta_g',S.THG.toFixed(3),'uas (GRAVITY 5.125)  t_g',S.TG.toFixed(2),'s  isco periods min', [0,.5,.94].map(a=>(2*Math.PI*(S.isco(a)**1.5+a)*S.TG/60).toFixed(1)).join(' '), ' P(8.9)=',(2*Math.PI*(8.9**1.5+.5)*S.TG/60).toFixed(1));
let t=Date.now(); const tr=S.trace({a:0,inc:150,N:100,fov:14,fine:1.5}); const A=tr.cap*(14/100)**2; console.log('shadow dia (area) M',(2*Math.sqrt(A/Math.PI)).toFixed(3),'expect',(2*Math.sqrt(27)).toFixed(3),'=',(2*Math.sqrt(27)*S.THG).toFixed(1),'uas', Date.now()-t,'ms');
t=Date.now(); const t2=S.trace({a:.5,inc:150,N:72,fov:40}); console.log('trace ms',Date.now()-t);
t=Date.now(); const m={n0:3e6,pn:1.1,T0:60,pT:.84,H:.35,beta:10}; const im=S.image(t2,m,230e9); console.log('img ms',Date.now()-t,'F',im.F.toFixed(3),S.moments(im),S.ring(im));
