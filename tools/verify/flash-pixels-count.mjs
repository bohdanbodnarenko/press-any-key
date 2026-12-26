// Per-pixel flash counter. Reads the page's own canvas every animation frame at full resolution over a central window.
// transition = relative luminance (WCAG, linear) moves >=0.10 away from the last extreme, darker side < 0.80. Two opposing transitions = one flash.
// Fades count: the counter follows the running extreme, so a slow swing is counted as well as a jump.
export const flash = (p, ms, W=800, H=500, y0=null) => p.evaluate(([ms,W,H,y0]) => new Promise(res => {
  const src=document.querySelector('canvas'), k=src.width/innerWidth, sx=Math.round((innerWidth-W)/2*k), sy=Math.round((y0??(innerHeight-H)/2)*k);
  const c=document.createElement('canvas'); c.width=W; c.height=H; const g=c.getContext('2d',{willReadFrequently:true});
  const lin=new Float32Array(256); for(let i=0;i<256;i++){const v=i/255; lin[i]=v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}
  const N=W*H, lo=new Float32Array(N).fill(2), hi=new Float32Array(N).fill(-1), dir=new Int8Array(N), ev=[]; let f0=0, prev=null, abrupt=0; const T=[], c2=document.createElement('canvas'); c2.width=360;c2.height=225; const g2=c2.getContext('2d',{willReadFrequently:true});
  const t0=performance.now();
  const f=()=>{ const t=performance.now()-t0; T.push(t); g.drawImage(src,sx,sy,W*k,H*k,0,0,W,H); const d=g.getImageData(0,0,W,H).data; const fr=T.length-1;
    for(let i=0,j=0;i<N;i++,j+=4){ const l=.2126*lin[d[j]]+.7152*lin[d[j+1]]+.0722*lin[d[j+2]];
      if(l<lo[i])lo[i]=l; if(l>hi[i])hi[i]=l;
      if(dir[i]<=0 && l-lo[i]>=.1 && lo[i]<.8){ if(dir[i]!==0||fr>0){ ev.push(i,fr,1);} dir[i]=1; hi[i]=l; lo[i]=l; }
      else if(dir[i]>=0 && hi[i]-l>=.1 && l<.8){ if(fr>0) ev.push(i,fr,-1); dir[i]=-1; lo[i]=l; hi[i]=l; }
      else if(dir[i]===1){ lo[i]=l; } else if(dir[i]===-1){ hi[i]=l; } }
    g2.drawImage(src,0,0,360,225); const e=g2.getImageData(0,0,360,225).data; const L=new Uint8Array(81000); let ch=0; for(let i=0;i<81000;i++){L[i]=(e[i*4]+e[i*4+1]+e[i*4+2])/3; if(prev&&Math.abs(L[i]-prev[i])>40)ch++;} if(prev&&ch>810)abrupt++; prev=L;
    if(t<ms) requestAnimationFrame(f); else done(); };
  const done=()=>{ const dur=T.at(-1); let worst=0, wArea=0, wWin=0, wT=0, loc=null; const n=ev.length/3; const cnt=new Uint16Array(N);
    // sliding 1 s windows, 100 ms step
    for(let a=0;a+1000<=dur+50;a+=100){ cnt.fill(0); for(let q=0;q<n;q++){const t=T[ev[q*3+1]]; if(t>=a&&t<a+1000)cnt[ev[q*3]]++;} let mx=0,ar=0; for(let i=0;i<N;i++){ if(cnt[i]>mx){mx=cnt[i]; } if(cnt[i]>=7)ar++; } if(mx>worst){worst=mx; const i=cnt.indexOf(mx); loc=[i%W,(i/W)|0,Math.round(a)];}
      if(ar>0){ for(let y=0;y+256<=H;y+=61) for(let x=0;x+341<=W;x+=76){ let s=0; for(let yy=y;yy<y+256;yy++) for(let xx=x;xx<x+341;xx++) if(cnt[yy*W+xx]>=7) s++; if(s>wWin)wWin=s; } } if(ar>wArea){wArea=ar;wT=a;} }
    // same-frame area (concurrent, 100 ms bucket) of transitions in one direction
    const b={}; const px=new Uint8Array(N); for(let q=0;q<n;q++){const kk=((T[ev[q*3+1]]/100)|0)*ev[q*3+2]; b[kk]=(b[kk]||0)+1;} const conc=Math.max(0,...Object.values(b)); let seen=0; for(let q=0;q<n;q++) if(!px[ev[q*3]]){px[ev[q*3]]=1;seen++;}
    // area-wide flash: transitions whose 100 ms bucket holds >=1% of the area (4000 px)
    const big=Object.values(b).filter(v=>v>=N*.01).length;
    res({fps:+(T.length/dur*1000).toFixed(0), maxFlashesPerSecond:worst/2, loc, pxOver3:wArea, pctOver3:+(wArea/N*100).toFixed(2), worst341x256:wWin, pct10deg:+(wWin/87296*100).toFixed(2), pxEver:seen, largestSameMoment:conc, bigMomentsPerSec:+(big/dur*1000).toFixed(1), review2AbruptPerSec:+(abrupt/dur*1000).toFixed(1)}); };
  requestAnimationFrame(f); }), [ms,W,H,y0]);
export const put=(p,x,y,s)=>p.evaluate(([x,y,s])=>{const {app}=window.pressAnyKeyApp;const c=app.camera;c.stop?.();c.x=x;c.y=y;c.s=s;app.invalidate();},[x,y,s]);
