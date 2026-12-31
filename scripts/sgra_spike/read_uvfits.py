import sys,json,numpy as np
def read(fn):
    b=open(fn,'rb').read();h=[];o=0
    while True:
        c=b[o:o+2880].decode('ascii','replace');o+=2880;k=[c[i:i+80] for i in range(0,2880,80)];h+=k
        if any(x.startswith('END') and x.strip()=='END' for x in k):break
    H={}
    for x in h:
        if x[8:10]=='= ':
            v=x[10:].split(' /')[0].strip().strip("'").strip()
            try:v=float(v)
            except:pass
            H.setdefault(x[:8].strip(),v)
    nax=[int(H['NAXIS%d'%i]) for i in range(2,int(H['NAXIS'])+1)];pc=int(H['PCOUNT']);gc=int(H['GCOUNT']);n=int(np.prod(nax));bp=int(H['BITPIX'])
    d=np.frombuffer(b,{-32:'>f4',-64:'>f8'}[bp],count=(pc+n)*gc,offset=o).reshape(gc,pc+n).astype(float)
    p=[];nm=[]
    for i in range(1,pc+1):nm.append(H['PTYPE%d'%i]);p.append(d[:,i-1]*H.get('PSCAL%d'%i,1)+H.get('PZERO%d'%i,0))
    ct={H.get('CTYPE%d'%i,'x%d'%i):H.get('CRVAL%d'%i,0) for i in range(2,int(H['NAXIS'])+1)}
    # antenna names
    return H,nm,p,d[:,pc:].reshape([gc]+nax[::-1]),ct
rows=[]
for day,f in(('096','lo'),('097','lo')):
    H,nm,p,V,ct=read(sys.argv[1]+'/ER6_SGRA_2017_%s_%s_hops_netcal-LMTcal_StokesI.uvfits'%(day,f))
    fr=ct['FREQ'];print(day,H.get('OBJECT'),'groups',V.shape,nm,'freq GHz',fr/1e9)
    g=lambda s:[p[i] for i,x in enumerate(nm) if x.startswith(s)]
    u=g('UU')[0]*fr;v=g('VV')[0]*fr;t=sum(g('DATE'))+(sum(g('_DATE')) if g('_DATE') else 0);bl=g('BASELINE')[0]
    X=V.reshape(V.shape[0],-1,3);w=np.clip(X[:,:,2],0,None);w[~np.isfinite(X[:,:,0])]=0
    z=np.where(w>0,X[:,:,0]+1j*X[:,:,1],0);W=w.sum(1);ok=W>0;zz=(z*w).sum(1)[ok]/W[ok];s=1/np.sqrt(W[ok]);u,v,t,bl=u[ok],v[ok],t[ok],bl[ok]
    k=np.floor((t-t.min())*1440/2);key=k*1e5+bl
    for q in np.unique(key):
        m=key==q;a=np.sqrt(max(np.mean(np.abs(zz[m])**2)-2*np.mean(s[m]**2),0));e=np.sqrt(np.mean(s[m]**2)*1/m.sum()+(.1*a)**2)
        rows.append([int(day),float(t[m].mean()),int(bl[m][0]),float(u[m].mean()/1e9),float(v[m].mean()/1e9),float(a),float(e)])
r=np.array(rows);L=np.hypot(r[:,3],r[:,4]);print(len(r),'2-min points; max baseline %.2f Glambda'%L.max())
for lo,hi in((0,.01),(.01,1),(1,2),(2,2.5),(2.5,3.5),(3.5,5),(5,6),(6,8),(8,10)):
    m=(L>=lo)&(L<hi);print('%4.2f-%4.1f G n=%4d  median |V| %.3f Jy'%(lo,hi,m.sum(),np.median(r[m,5]) if m.any() else np.nan))
json.dump(rows,open(sys.argv[2],'w'))
