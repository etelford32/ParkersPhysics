// Display only. Project onto the ecliptic, follow the projected direction
// of the Sun, then tip the viewing plane towards the observer.
const tau=2*Math.PI, eps=23.43928*Math.PI/180;
const eclipticY=v=>v[1]*Math.cos(eps)+v[2]*Math.sin(eps);
export function project({moon:m,sun:s}) {
    const sy=eclipticY(s), r=Math.hypot(s[0],sy), my=eclipticY(m);
    const mz=m[2]*Math.cos(eps)-m[1]*Math.sin(eps);
    return [-(m[0]*s[0]+my*sy)/r, .57*(my*s[0]-m[0]*sy)/r-.822*mz];
}

export function surface(canvas) {
    const {width:w,height:h}=canvas.getBoundingClientRect();
    const dpr=Math.min(devicePixelRatio,2);
    if (canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)) {
        canvas.width=Math.round(w*dpr);
        canvas.height=Math.round(h*dpr);
    }
    const ctx=canvas.getContext('2d');
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    return {ctx,w,h};
}

function disc(c,x,y,r,color) {
    c.beginPath();
    c.arc(x,y,r,0,tau);
    c.fillStyle=color;
    c.fill();
}
function halo(c,x,y,r,stops) {
    const g=c.createRadialGradient(x,y,0,x,y,r);
    stops.forEach(([k,v])=>g.addColorStop(k,v));
    disc(c,x,y,r,g);
}

// Sample the existing equirectangular map once on a shaded hemisphere.
// Rotation and terrain are decorative and never enter the force calculation.
function globe(image) {
    const tile=document.createElement('canvas');
    const w=tile.width=image.width, h=tile.height=image.height;
    const c=tile.getContext('2d');
    c.drawImage(image,0,0);
    const src=c.getImageData(0,0,w,h).data;
    const n=tile.width=tile.height=256, out=c.createImageData(n,n);
    for (let i=0;i<n*n;i++) {
        const x=2*(i%n+.5)/n-1, y=2*(Math.floor(i/n)+.5)/n-1;
        const r=x*x+y*y;
        if (r>1) continue;
        const z=Math.sqrt(1-r);
        const u=Math.floor(w*(.51+Math.atan2(x,z)/tau));
        const v=Math.floor(h*(.5+Math.asin(y)/Math.PI));
        const k=4*(v*w+u), light=.1+1.45*Math.sqrt(Math.max(0,.25*z-.96*x));
        const rim=(1-z)**3*(1-.6*x);
        out.data[i*4]=src[k]*light+55*rim+3;
        out.data[i*4+1]=src[k+1]*light+145*rim+9;
        out.data[i*4+2]=src[k+2]*light+220*rim+22;
        out.data[i*4+3]=255;
    }
    c.putImageData(out,0,0);
    return tile;
}

export function viewer(canvas, redraw) {
    let earth;
    const texture=new Image();
    texture.onload=()=>{ earth=globe(texture); redraw(); };
    texture.src=new URL('../../assets/earth/day-1k.webp',import.meta.url);
    let seed=4321;
    const rand=()=> (seed=seed*16807%2147483647)/2147483647;
    const stars=Array.from({length:650},()=>[rand(),rand(),rand()]);
    const craters=Array.from({length:60},()=>[rand()*2-1,rand()*2-1,.04+.13*rand()]);
    return (path,index,step,color)=>{
        const {ctx:c,w,h}=surface(canvas);
        const cx=w*.54, cy=h*.51;
        const scale=Math.min(w*.36,(h-132)/1.31)/4.05e8;
        const R=Math.min(w*.064,h*.115), r=R*.32;
        c.fillStyle='#030817';
        c.fillRect(0,0,w,h);
        halo(c,cx,cy,w*.67,[[0,'#10376588'],[.58,'#121d4433'],[1,'#05071a00']]);
        for (const [x,y,b] of stars) {
            c.fillStyle='rgba(204,224,255,'+(.1+.65*b**4)+')';
            c.fillRect(w*x,h*y,.4+b,.4+b);
        }
        // The solar limb is a direction marker, far outside the lunar scale.
        const sr=h*.56, sx=w*.066-sr;
        halo(c,sx,cy,sr*1.95,[[0,'#fffde1'],[.51,'#ffea8a'],[.52,'#ffac30c0'],[.56,'#ff6d1670'],[.7,'#fd591020'],[1,'#ff402000']]);
        halo(c,sx,cy,sr,[[0,'#ff9b17'],[.92,'#ffbd48'],[.985,'#fff488'],[1,'#fffee7']]);
        c.strokeStyle='#ffb07270'; c.setLineDash([4,6]); c.lineWidth=1;
        c.beginPath(); c.moveTo(w*.066,cy); c.lineTo(cx,cy); c.stroke(); c.setLineDash([]);
        const span=Math.round(30/step);
        const lo=Math.min(Math.max(0,Math.floor(index-span/2)),Math.max(0,path.length-1-span));
        const hi=Math.min(path.length-1,lo+span);
        function track(start,end,alpha,width) {
            c.strokeStyle=color; c.lineWidth=width; c.globalAlpha=alpha;
            c.beginPath();
            for (let i=Math.max(start,lo);i<=end;i++) {
                const [x,y]=path[i];
                c.lineTo(cx+x*scale,cy+y*scale);
            }
            c.stroke(); c.globalAlpha=1;
        }
        track(lo,hi,.36,1.35);
        const i=Math.floor(index), f=index-i;
        const [x,y]=path[i].map((v,k)=>v+f*((path[i+1]?.[k]??v)-v));
        const mx=cx+x*scale, my=cy+y*scale;
        c.strokeStyle='#abcbe94a'; c.beginPath(); c.moveTo(cx,cy); c.lineTo(mx,my); c.stroke();
        const tail=Math.round(9/step);
        for (let k=1;k<=tail;k++) track(i-tail+k-1,i-tail+k,k/tail*.9,2);
        c.strokeStyle=color; c.beginPath(); c.moveTo(cx+path[i][0]*scale,cy+path[i][1]*scale); c.lineTo(mx,my); c.stroke();
        halo(c,cx,cy,2.2*R,[[0,'#418deb'],[.46,'#3094fe80'],[.56,'#1572ff35'],[1,'#135ffa00']]);
        if (earth) c.drawImage(earth,cx-R,cy-R,2*R,2*R);
        else halo(c,cx,cy,R,[[0,'#78cfff'],[1,'#21448c']]);
        halo(c,mx,my,r*2.5,[[0,color+'aa'],[1,color+'00']]);
        const shade=c.createLinearGradient(mx-r,my,mx+r,my);
        for (const [a,b] of [[0,'#fffee9'],[.4,'#b9bac2'],[.64,'#545667'],[1,'#1a2336']]) shade.addColorStop(a,b);
        disc(c,mx,my,r,shade);
        for (const [a,b,d] of craters) if (Math.hypot(a,b)+d<1) disc(c,mx+r*a,my+r*b,r*d,'#0e162933');
        c.textAlign='center'; c.font='600 '+(w<500?10:12)+'px system-ui';
        c.shadowColor='#000'; c.shadowBlur=5;
        c.fillStyle='#ffd19b'; c.fillText('Sun',w*.066+20,cy-9);
        c.fillStyle='#eff7ff'; c.fillText('Earth',cx,cy+(my>cy?-R-9:R+19));
        c.fillStyle=color; const nearMiddle=Math.abs(mx-cx)<R+35;
        c.fillText('Moon',nearMiddle?mx+r+23:mx,nearMiddle?my+4:my+(my<cy?r+18:-r-9));
        c.shadowBlur=0;
    };
}
