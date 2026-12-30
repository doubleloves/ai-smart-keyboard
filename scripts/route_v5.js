// KEYBOARD rev0.5 grid router v5 (client session script).
// - 25 mil grid; Top(1)/Bottom(2); via-only layer change; via 24/12; track 8 (signal) / 14 (power).
// - Occupancy is split into two sources: PAD-blocked (from pads inflated by clearance+halfwidth)
//   and TRACK/via-blocked (added as routing proceeds). clearOwn() only clears PAD-blocked cells
//   inside/near its own pad, never cells blocked by tracks of other nets. restore() restores the
//   previous integer state exactly.
// - Pads are on TOP layer. A* starts/goals at grid cells inside the pad rectangle (own copper).
// Args: { nets?: string[] }
const W = 14250, H = 6222, P = 25, GX = Math.floor(W/P)+1, GY = Math.floor(H/P)+1;
const TW = 8, PW = 14, CLR = 10, EDGE = 14, VIA_D = 24, VIA_H = 12;
const INF = CLR + TW/2 + 2;          // pad inflation for tracks (10+4+2=16)
const VIA_RAD = VIA_D/2 + CLR + TW/2 + 2; // 12+10+4+2 = 28 (via center to pad edge+track safety)
const PWR = new Set(['5V','3V3','VBUS','SYS','BAT','BAT_POS','BQ_SW1','BQ_SW2','BUCK_SW','BST_SW']);
const I = (x,y) => y*GX + x;
const padsRaw = await eda.pcb_PrimitivePad.getAll(1, undefined);
function padBBox(p) {
  if (p.pad && p.pad[0] === 'POLYGON') { const a = p.pad[1]; let xs=[], ys=[]; for (let i=0;i<a.length;i++) if (typeof a[i]==='number' && typeof a[i+1]==='number') { xs.push(a[i]); ys.push(a[i+1]); i++; } return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]; }
  const w = p.pad ? p.pad[1] : 32, h = p.pad ? p.pad[2] : 32; const r=(p.rot||0)*Math.PI/180, c=Math.abs(Math.cos(r)), s=Math.abs(Math.sin(r));
  return [p.x-(w*c+h*s)/2, p.y-(w*s+h*c)/2, p.x+(w*c+h*s)/2, p.y+(w*s+h*c)/2];
}
const padBB = padsRaw.map(p => { const pp = { net: p.net||'', x: p.x, y: p.y, rot: p.rotation||0, pad: p.pad, layer: p.layer||1 }; const b = padBBox(pp);
  let gx=Math.round(p.x/P), gy=Math.round(p.y/P); const inB=(x,y)=>{const px=x*P,py=y*P; return px>=b[0]&&px<=b[2]&&py>=b[1]&&py<=b[3];};
  if (!inB(gx,gy)) { let best=null,bd=1e9; for(let dx=-4;dx<=4;dx++) for(let dy=-4;dy<=4;dy++){ if(inB(gx+dx,gy+dy)){ const d=Math.hypot((gx+dx)*P-pp.x,(gy+dy)*P-pp.y); if(d<bd){bd=d;best=[gx+dx,gy+dy];} } } if(best){gx=best[0];gy=best[1];} }
  return { ...pp, b, gx, gy }; });
// obstacle sources: padOcc per layer; trackOcc per layer (tracks/vias)
const padOcc = [new Uint8Array(GX*GY), new Uint8Array(GX*GY)];
const trkOcc = [new Uint8Array(GX*GY), new Uint8Array(GX*GY)];
const viaBlock = new Uint8Array(GX*GY);
function blockRect(arr, x1,y1,x2,y2) { const gx1=Math.max(0,Math.ceil(x1/P)), gx2=Math.min(GX-1,Math.floor(x2/P)), gy1=Math.max(0,Math.ceil(y1/P)), gy2=Math.min(GY-1,Math.floor(y2/P)); for (let gy=gy1; gy<=gy2; gy++) for (let gx=gx1; gx<=gx2; gx++) arr[I(gx,gy)]=1; }
for (const p of padBB) { const b=p.b; blockRect(padOcc[0], b[0]-INF, b[1]-INF, b[2]+INF, b[3]+INF); blockRect(padOcc[1], b[0]-INF, b[1]-INF, b[2]+INF, b[3]+INF); }
// viaBlock from pads
for (const p of padBB) { const b=p.b, rad=VIA_RAD; const gx1=Math.max(0,Math.floor((b[0]-rad)/P)), gx2=Math.min(GX-1,Math.ceil((b[2]+rad)/P)), gy1=Math.max(0,Math.floor((b[1]-rad)/P)), gy2=Math.min(GY-1,Math.ceil((b[3]+rad)/P)); for(let gy=gy1;gy<=gy2;gy++) for(let gx=gx1;gx<=gx2;gx++){ const px=gx*P,py=gy*P; const dx=Math.max(b[0]-px,0,px-b[2]), dy=Math.max(b[1]-py,0,py-b[3]); if (Math.hypot(dx,dy) <= rad) viaBlock[I(gx,gy)]=1; } }
// board edge
for (let gy=0; gy<GY; gy++) for (let gx=0; gx<GX; gx++) { const x=gx*P, y=gy*P; if (x<EDGE||y<EDGE||x>W-EDGE||y>H-EDGE) { padOcc[0][I(gx,gy)]=1; padOcc[1][I(gx,gy)]=1; } }
// existing tracks/vias (on a fresh board there are none; if resuming they are read)
const linesRaw = await eda.pcb_PrimitiveLine.getAll();
const viasRaw = await eda.pcb_PrimitiveVia.getAll();
function markSegOcc(arr, x1,y1,x2,y2,w) { const rad = w/2 + CLR; const gx1=Math.max(0,Math.floor((Math.min(x1,x2)-rad)/P)), gx2=Math.min(GX-1,Math.ceil((Math.max(x1,x2)+rad)/P)), gy1=Math.max(0,Math.floor((Math.min(y1,y2)-rad)/P)), gy2=Math.min(GY-1,Math.ceil((Math.max(y1,y2)+rad)/P)); const dx=x2-x1, dy=y2-y1, L2=dx*dx+dy*dy||1; for (let gy=gy1; gy<=gy2; gy++) for (let gx=gx1; gx<=gx2; gx++) { const px=gx*P, py=gy*P; let t=((px-x1)*dx+(py-y1)*dy)/L2; t=Math.max(0,Math.min(1,t)); const qx=x1+t*dx, qy=y1+t*dy; if (Math.hypot(px-qx,py-qy) <= rad) arr[I(gx,gy)]=1; } }
function markViaOcc(x,y) { const gx=Math.round(x/P), gy=Math.round(y/P); for (let dx=-2; dx<=2; dx++) for (let dy=-2; dy<=2; dy++) { const X=gx+dx, Y=gy+dy; if (X>=0&&Y>=0&&X<GX&&Y<GY) { trkOcc[0][I(X,Y)]=1; trkOcc[1][I(X,Y)]=1; viaBlock[I(X,Y)]=1; } } }
for (const t of linesRaw) { const li = t.layer===1?0:(t.layer===2?1:-1); if (li<0) continue; markSegOcc(trkOcc[li], t.startX,t.startY,t.endX,t.endY, t.lineWidth||TW); }
for (const v of viasRaw) markViaOcc(v.x, v.y);
const nets = new Map();
for (const p of padBB) { if (!p.net) continue; if (!nets.has(p.net)) nets.set(p.net, []); nets.get(p.net).push(p); }
const only = (__args && __args.nets) ? new Set(__args.nets) : null;
const report = { routed: 0, failed: [], segs: 0, vias: 0 };
const blocked = (l, gx, gy) => padOcc[l][I(gx,gy)] || trkOcc[l][I(gx,gy)];
function astar(a, targets) {
  // saved[i] = [l, k, oldvalue] of PAD-blocked cells only (never touch trkOcc)
  const saved = [];
  const clearOwn = (p) => {
    const b=p.b, ring=1; const gx1=Math.max(0,Math.floor(b[0]/P)), gx2=Math.min(GX-1,Math.ceil(b[2]/P)), gy1=Math.max(0,Math.floor(b[1]/P)), gy2=Math.min(GY-1,Math.ceil(b[3]/P));
    for (let gy=gy1-ring; gy<=gy2+ring; gy++) for (let gx=gx1-ring; gx<=gx2+ring; gx++) { if (gx<0||gy<0||gx>=GX||gy>=GY) continue; const px=gx*P, py=gy*P; const inPad=px>=b[0]&&px<=b[2]&&py>=b[1]&&py<=b[3];
      // never clear a cell that lies inside ANY other pad's inflated box (that protection must stay)
      let nearOther=false; for (const q of padBB) { if (q===p) continue; const qb=q.b; if (px>=qb[0]-INF&&px<=qb[2]+INF&&py>=qb[1]-INF&&py<=qb[3]+INF) { nearOther=true; break; } }
      if (nearOther) continue;
      for (const l of [0,1]) { const k=I(gx,gy); if (padOcc[l][k]) { saved.push([l,k,1]); padOcc[l][k]=0; } else saved.push([l,k,0]); }
    }
  };
  clearOwn(a); for (const t of targets) clearOwn(t);
  const restore = () => { for (const [l,k,v] of saved) padOcc[l][k]=v; };
  const tset = new Set();
  for (const t of targets) { for (let dx=-6;dx<=6;dx++) for (let dy=-6;dy<=6;dy++) { const gx=t.gx+dx, gy=t.gy+dy; if (gx<0||gy<0||gx>=GX||gy>=GY) continue; const px=gx*P, py=gy*P; if (!(px>=t.b[0]&&px<=t.b[2]&&py>=t.b[1]&&py<=t.b[3])) continue; if (trkOcc[0][I(gx,gy)]) continue; let nearOther=false; for (const q of padBB) { if (q===t) continue; const qb=q.b; if (px>=qb[0]-INF&&px<=qb[2]+INF&&py>=qb[1]-INF&&py<=qb[3]+INF) { nearOther=true; break; } } if (!nearOther) tset.add(gx+','+gy); } }
  const heap=[]; const dist=new Map(); const came=new Map();
  const push=(f,st)=>{heap.push([f,st]); let i=heap.length-1; while(i>0){const p=(i-1)>>1; if(heap[p][0]<=heap[i][0])break; [heap[p],heap[i]]=[heap[i],heap[p]]; i=p;}};
  const pop=()=>{const top=heap[0]; const last=heap.pop(); if(heap.length){heap[0]=last; let i=0; for(;;){let l=2*i+1,r=l+1,m=i; if(l<heap.length&&heap[l][0]<heap[m][0])m=l; if(r<heap.length&&heap[r][0]<heap[m][0])m=r; if(m===i)break; [heap[m],heap[i]]=[heap[i],heap[m]]; i=m;}} return top;};
  const h=(x,y)=>Math.abs(x-a.gx)+Math.abs(y-a.gy);
  const sf=[Math.max(0,Math.min(GX-1,a.gx)), Math.max(0,Math.min(GY-1,a.gy))];
  const starts=[]; for (let dx=-2;dx<=2;dx++) for (let dy=-2;dy<=2;dy++) { const gx=sf[0]+dx, gy=sf[1]+dy; if (gx<0||gy<0||gx>=GX||gy>=GY) continue; const px=gx*P, py=gy*P; if (!(px>=a.b[0]&&px<=a.b[2]&&py>=a.b[1]&&py<=a.b[3])) continue; if (!blocked(0,gx,gy)) starts.push([gx,gy]); } if (!starts.length && !blocked(0,sf[0],sf[1])) starts.push(sf);
  for (const [sgx,sgy] of starts) for (const l of [0,1]) if (!blocked(l,sgx,sgy)) { dist.set(l+','+I(sgx,sgy),0); push(h(sgx,sgy),{x:sgx,y:sgy,l}); }
  let iter=0;
  while (heap.length && iter++ < 3_000_000) {
    const [f,st]=pop(); const {x,y,l}=st; const ck=l+','+I(x,y);
    if (tset.has(x+','+y) && l===0) { const path=[]; let cur=st; while(cur){ path.push(cur); cur=came.get(cur.l+','+I(cur.x,cur.y)); } restore(); return path.reverse(); }
    for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) { const nx=x+dx, ny=y+dy; if (nx<0||ny<0||nx>=GX||ny>=GY) continue; if (blocked(l,nx,ny)) continue; const nk=l+','+I(nx,ny); const ng=dist.get(ck)+1; if (dist.has(nk)&&dist.get(nk)<=ng) continue; dist.set(nk,ng); came.set(nk,{x,y,l}); push(ng+h(nx,ny),{x:nx,y:ny,l}); }
    const ol=1-l; if (!blocked(ol,x,y) && !viaBlock[I(x,y)]) { const nk=ol+','+I(x,y); const ng=dist.get(ck)+8; if (!dist.has(nk)||dist.get(nk)>ng) { dist.set(nk,ng); came.set(nk,{x,y,l}); push(ng+h(x,y),{x,y,l:ol}); } }
  }
  if (report.dbgFail===undefined) {}
  report.failedDebug = report.failedDebug||[]; report.failedDebug.push([a.net, 'tset', tset.size, 'startFree', !blocked(0,sf[0],sf[1]), 'startpad', a.gx, a.gy]);
  restore();
  return null;
}
function markPath(path, w) {
  for (let i=0; i<path.length-1; i++) {
    const a=path[i], b=path[i+1];
    if (a.l !== b.l) { markViaOcc(a.x*P, a.y*P); continue; }
    markSegOcc(trkOcc[a.l], a.x*P, a.y*P, b.x*P, b.y*P, w);
    // viaBlock around this segment (so future vias keep clearance from this track)
    { const x1=a.x*P,y1=a.y*P,x2=b.x*P,y2=b.y*P; const rad=VIA_RAD+w/2; const gx1=Math.max(0,Math.floor((Math.min(x1,x2)-rad)/P)),gx2=Math.min(GX-1,Math.ceil((Math.max(x1,x2)+rad)/P)),gy1=Math.max(0,Math.floor((Math.min(y1,y2)-rad)/P)),gy2=Math.min(GY-1,Math.ceil((Math.max(y1,y2)+rad)/P)); const ddx=x2-x1,ddy=y2-y1,L2=ddx*ddx+ddy*ddy||1; for(let gy=gy1;gy<=gy2;gy++) for(let gx=gx1;gx<=gx2;gx++){ const px=gx*P,py=gy*P; let t=((px-x1)*ddx+(py-y1)*ddy)/L2; t=Math.max(0,Math.min(1,t)); if (Math.hypot(px-(x1+t*ddx),py-(y1+t*ddy))<=rad) viaBlock[I(gx,gy)]=1; } }
  }
}

// ---------- hard-pin escape support ----------
function padEscape(t) {
  // returns [edgePoint, gridCell] or null: find a free grid cell near pad that is not near other pads and connect via a straight stub from pad rim
  const b = t.b; const cx = t.x, cy = t.y;
  const cands = [];
  for (let dx=-4; dx<=4; dx++) for (let dy=-4; dy<=4; dy++) {
    const gx = t.gx+dx, gy = t.gy+dy; if (gx<0||gy<0||gx>=GX||gy>=GY) continue;
    if (blocked(0,gx,gy) || blocked(1,gx,gy)) continue;
    const px=gx*P, py=gy*P;
    // must not be near any other pad
    let near=false; for (const q of padBB) { if (q===t) continue; const qb=q.b; if (px>=qb[0]-INF&&px<=qb[2]+INF&&py>=qb[1]-INF&&py<=qb[3]+INF) { near=true; break; } }
    if (near) continue;
    cands.push([px,py,Math.hypot(px-cx,py-cy)]);
  }
  cands.sort((a,b)=>a[2]-b[2]);
  for (const [px,py,d] of cands) {
    // stub: from pad rim point along direction to (px,py) to (px,py): compute rim intersection
    const dx=px-cx, dy=py-cy; const L=Math.hypot(dx,dy)||1; const ux=dx/L, uy=dy/L;
    // find max t such that point is inside pad bbox (expand tiny) - use ray-box intersection
    let tmax=0; const hw=(b[2]-b[0])/2, hh=(b[3]-b[1])/2;
    if (Math.abs(ux)>1e-9) tmax=Math.min(tmax||1e9, hw/Math.abs(ux)); if (Math.abs(uy)>1e-9) tmax=Math.min(tmax||1e9, hh/Math.abs(uy));
    const rim = { x: cx+ux*tmax, y: cy+uy*tmax };
    return { rim, cell: [px,py], stubLen: L-tmax };
  }
  return null;
}

const LAYER_ID = [1, 2];
const netList = [...nets.keys()].filter(n => nets.get(n).length >= 2 && n !== 'GND' && (!only || only.has(n)));
netList.sort((a,b) => { const pa=PWR.has(a)?1:0, pb=PWR.has(b)?1:0; if (pa!==pb) return pa-pb; const da=nets.get(a).length, db=nets.get(b).length; if (da!==db) return da-db; return a<b?-1:1; });
for (const net of netList) {
  const pts = nets.get(net); const w = PWR.has(net) ? PW : TW;
  const rem = pts.slice(1); let cur = pts[0]; let fail = false;
  while (rem.length) {
    let bi=0, bd=1e9;
    for (let i=0;i<rem.length;i++) { const d=Math.hypot(rem[i].x-cur.x, rem[i].y-cur.y); if (d<bd){bd=d;bi=i;} }
    const tgt = rem.splice(bi,1)[0];
    let path = astar(cur, [tgt]);
    let escT = null, escC = null;
    if (!path) {
      // try escape stub for target pad
      escT = null;
      if (escT) {
        const fake = { net: tgt.net, x: escT.cell[0], y: escT.cell[1], gx: Math.round(escT.cell[0]/P), gy: Math.round(escT.cell[1]/P), b: [escT.cell[0]-1, escT.cell[1]-1, escT.cell[0]+1, escT.cell[1]+1] };
        path = astar(cur, [fake]);
        if (path) escC = escT.cell;
      }
    }
    if (!path) { fail = true; break; }
    let i = 0;
    while (i < path.length - 1) {
      const a = path[i]; let j = i+1;
      while (j+1 < path.length && path[j].l === a.l && path[j+1].l === a.l && ((path[j].x-a.x)*(path[j+1].y-path[j].y) === (path[j].y-a.y)*(path[j+1].x-path[j].x))) j++;
      const b = path[j];
      if (a.l !== b.l) { try { await eda.pcb_PrimitiveVia.create(net, a.x*P, a.y*P, VIA_H, VIA_D); report.vias++; } catch(e){} i++; continue; }
      if (a.x !== b.x || a.y !== b.y) { try { await eda.pcb_PrimitiveLine.create(net, LAYER_ID[a.l], a.x*P, a.y*P, b.x*P, b.y*P, w, false); report.segs++; } catch(e){} }
      i = j;
    }
    markPath(path, w);
    if (escC) {
      // add stub from pad rim to escape cell (on TOP layer)
      try { await eda.pcb_PrimitiveLine.create(net, 1, escT.rim.x, escT.rim.y, escC[0], escC[1], TW, false); report.segs++; } catch(e){}
      markSegOcc(trkOcc[0], escT.rim.x, escT.rim.y, escC[0], escC[1], TW);
    }
    cur = tgt;
  }
  if (!fail) report.routed++; else report.failed.push(net);
}
return report;
