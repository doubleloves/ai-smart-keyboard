// KEYBOARD rev0.5 grid router v4 (client session script).
// - 25 mil grid, Top(1) + Bottom(2), via-only layer change, via 24/12, track 8/14.
// - Obstacles: pads from client API with real size/rotation (inflated by clearance+halfwidth),
//   existing tracks/vias from grid marks passed in via __args.occ (base64) or fresh start.
// - A* target = any free cell within 4 cells of target pad center.
// Args: { nets?: string[], already?: number }  (already: skip count for resuming)
const W = 14250, H = 6222, P = 25, GX = Math.floor(W/P)+1, GY = Math.floor(H/P)+1;
const TW = 8, PW = 14, CLR = 10, EDGE = 14, VIA_D = 24, VIA_H = 12;
const PWR = new Set(['5V','3V3','VBUS','SYS','BAT','BAT_POS','BQ_SW1','BQ_SW2','BUCK_SW','BST_SW']);
const I = (x,y) => y*GX + x;
const padsRaw = await eda.pcb_PrimitivePad.getAll(1, undefined);
const pads = padsRaw.map(p => ({ net: p.net||'', x: p.x, y: p.y, rot: p.rotation||0, pad: p.pad, layer: p.layer||1 })).filter(p => p.net);
function padBBox(p) {
  if (p.pad && p.pad[0] === 'POLYGON') {
    const a = p.pad[1]; let xs=[], ys=[];
    for (let i=0;i<a.length;i++) if (typeof a[i]==='number' && typeof a[i+1]==='number') { xs.push(a[i]); ys.push(a[i+1]); i++; }
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  const w = p.pad ? p.pad[1] : 32, h = p.pad ? p.pad[2] : 32;
  const r = (p.rot||0)*Math.PI/180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  return [p.x-(w*c+h*s)/2, p.y-(w*s+h*c)/2, p.x+(w*c+h*s)/2, p.y+(w*s+h*c)/2];
}
const occ = [new Uint8Array(GX*GY), new Uint8Array(GX*GY)];
function blockRect(l, x1,y1,x2,y2) {
  const gx1=Math.max(0,Math.ceil(x1/P)), gx2=Math.min(GX-1,Math.floor(x2/P));
  const gy1=Math.max(0,Math.ceil(y1/P)), gy2=Math.min(GY-1,Math.floor(y2/P));
  for (let gy=gy1; gy<=gy2; gy++) for (let gx=gx1; gx<=gx2; gx++) occ[l][I(gx,gy)] = 1;
}
const padRawAll = padsRaw.filter(p => p.pad);
const padBB = padsRaw.map(p => { p = { net: p.net||'', x: p.x, y: p.y, rot: p.rotation||0, pad: p.pad, layer: p.layer||1 }; const b = padBBox(p); const inf = CLR + TW/2 + 2; blockRect(0, b[0]-inf, b[1]-inf, b[2]+inf, b[3]+inf); blockRect(1, b[0]-inf, b[1]-inf, b[2]+inf, b[3]+inf);
  // pick grid cell inside pad bbox closest to center
  let gx=Math.round(p.x/P), gy=Math.round(p.y/P); const inB=(x,y)=>{const px=x*P,py=y*P; return px>=b[0]&&px<=b[2]&&py>=b[1]&&py<=b[3];};
  if (!inB(gx,gy)) { let best=null,bd=1e9; for(let dx=-4;dx<=4;dx++) for(let dy=-4;dy<=4;dy++){ if(inB(gx+dx,gy+dy)){ const d=Math.hypot((gx+dx)*P-p.x,(gy+dy)*P-p.y); if(d<bd){bd=d;best=[gx+dx,gy+dy];} } } if(best){gx=best[0];gy=best[1];} }
  return { ...p, b, gx, gy }; });
for (let gy=0; gy<GY; gy++) for (let gx=0; gx<GX; gx++) { const x=gx*P, y=gy*P; if (x<EDGE||y<EDGE||x>W-EDGE||y>H-EDGE) { occ[0][I(gx,gy)]=1; occ[1][I(gx,gy)]=1; } }

// pre-existing tracks: read from client lines & vias (net, layer, x1,y1,x2,y2,width / via x,y,d)
const linesRaw = await eda.pcb_PrimitiveLine.getAll();
const viasRaw = await eda.pcb_PrimitiveVia.getAll();
for (const t of linesRaw) {
  const li = t.layer === 1 ? 0 : (t.layer === 2 ? 1 : -1);
  if (li < 0) continue;
  markSegOcc(li, t.startX, t.startY, t.endX, t.endY, t.lineWidth||TW);
}
for (const v of viasRaw) { /* via blocks both layers */ const gx=Math.round(v.x/P), gy=Math.round(v.y/P); for (let dx=-1;dx<=1;dx++) for (let dy=-1;dy<=1;dy++) { const x=gx+dx,y=gy+dy; if (x>=0&&y>=0&&x<GX&&y<GY) { occ[0][I(x,y)]=1; occ[1][I(x,y)]=1; } } }
function markSegOcc(li, x1,y1,x2,y2, w) {
  // rasterize grid cells within w/2+CLR of segment
  const rad = w/2 + CLR;
  const gx1 = Math.max(0, Math.floor((Math.min(x1,x2)-rad)/P)), gx2 = Math.min(GX-1, Math.ceil((Math.max(x1,x2)+rad)/P));
  const gy1 = Math.max(0, Math.floor((Math.min(y1,y2)-rad)/P)), gy2 = Math.min(GY-1, Math.ceil((Math.max(y1,y2)+rad)/P));
  const dx=x2-x1, dy=y2-y1, L2=dx*dx+dy*dy || 1;
  for (let gy=gy1; gy<=gy2; gy++) for (let gx=gx1; gx<=gx2; gx++) { const px=gx*P, py=gy*P; let t=((px-x1)*dx+(py-y1)*dy)/L2; t=Math.max(0,Math.min(1,t)); const qx=x1+t*dx, qy=y1+t*dy; if (Math.hypot(px-qx,py-qy) <= rad) occ[li][I(gx,gy)] = 1; }
}
const nets = new Map();
// via feasibility: cell must be >= VIA_D/2 + CLR away from all pads of other nets (via spans all layers)
const viaOk = new Uint8Array(GX*GY).fill(0); // bit0: top via ok, bit1: bottom via ok (per net computed at runtime impossible; use general rule: via blocked if within VIA_D/2+CLR of ANY pad except own)
const viaBlock = new Uint8Array(GX*GY).fill(0);
const VIA_RAD = VIA_D/2 + CLR + TW/2 + 2; // 12+10+4+2=28
for (const p of padBB) { const rad = VIA_RAD; const b=p.b; const gx1=Math.max(0,Math.floor((b[0]-rad)/P)), gx2=Math.min(GX-1,Math.ceil((b[2]+rad)/P)), gy1=Math.max(0,Math.floor((b[1]-rad)/P)), gy2=Math.min(GY-1,Math.ceil((b[3]+rad)/P)); for(let gy=gy1;gy<=gy2;gy++) for(let gx=gx1;gx<=gx2;gx++){ const px=gx*P,py=gy*P; const dx=Math.max(b[0]-px,0,px-b[2]), dy=Math.max(b[1]-py,0,py-b[3]); if (Math.hypot(dx,dy) <= rad) viaBlock[I(gx,gy)]=1; } }
for (const p of padBB) { if (!nets.has(p.net)) nets.set(p.net, []); nets.get(p.net).push(p); }
const only = (__args && __args.nets) ? new Set(__args.nets) : null;
const report = { routed: 0, failed: [], segs: 0, vias: 0, details: [], dbg: [] };
// A* implementation
function nearestFree(gx, gy) { let best=null; for (let r=0;r<=4&&!best;r++) { for (let dx=-r;dx<=r;dx++) for (let dy=-r;dy<=r;dy++) { if (Math.max(Math.abs(dx),Math.abs(dy))!==r) continue; const x=gx+dx, y=gy+dy; if (x<0||y<0||x>=GX||y>=GY) continue; if (!occ[0][I(x,y)]) { best=[x,y]; break; } } } return best; }
function astar(a, targets) {
  // temporarily clear the own pad halo region around `a` and each target pad so the search can start at the pad cell itself
  const saved = [];
  const clearOwn = (p) => {
    // clear cells inside the pad rectangle, plus exit-corridor cells that are NOT protected by any other pad
    const b = p.b; const ring = 1;
    const gx1=Math.max(0,Math.floor(b[0]/P)), gx2=Math.min(GX-1,Math.ceil(b[2]/P)), gy1=Math.max(0,Math.floor(b[1]/P)), gy2=Math.min(GY-1,Math.ceil(b[3]/P));
    // mark other pads' inflated boxes once
    if (!clearOwn.__prot) { clearOwn.__prot = new Float64Array(GX*GY); for (const q of padBB) { if (q===p) continue; } }
    for (let gy=gy1-ring; gy<=gy2+ring; gy++) for (let gx=gx1-ring; gx<=gx2+ring; gx++) { if (gx<0||gy<0||gx>=GX||gy>=GY) continue; const px=gx*P, py=gy*P; const inPad = px>=b[0]&&px<=b[2]&&py>=b[1]&&py<=b[3];
      let nearOther=false; if (!inPad) { for (const q of padBB) { if (q===p) continue; const qb=q.b; if (px>=qb[0]-P && px<=qb[2]+P && py>=qb[1]-P && py<=qb[3]+P) { nearOther=true; break; } } }
      if (!inPad && nearOther) continue;
      const k=I(gx,gy); if (occ[0][k]) { saved.push([0,k]); occ[0][k]=0; } if (occ[1][k]) { saved.push([1,k]); occ[1][k]=0; } }
  };
  clearOwn(a); for (const t of targets) clearOwn(t);
  const restore = () => { for (const [l,k] of saved) occ[l][k]=1; };
  const tset = new Set();
  for (const t of targets) { for (let dx=-6;dx<=6;dx++) for (let dy=-6;dy<=6;dy++) { const gx=t.gx+dx, gy=t.gy+dy; if (gx<0||gy<0||gx>=GX||gy>=GY) continue; const px=gx*P, py=gy*P; if (px>=t.b[0] && px<=t.b[2] && py>=t.b[1] && py<=t.b[3] && !occ[0][I(gx,gy)]) tset.add(gx+','+gy); } }
  const heap=[]; const dist=new Map(); const came=new Map();
  const push=(f,st)=>{heap.push([f,st]); let i=heap.length-1; while(i>0){const p=(i-1)>>1; if(heap[p][0]<=heap[i][0])break; [heap[p],heap[i]]=[heap[i],heap[p]]; i=p;}};
  const pop=()=>{const top=heap[0]; const last=heap.pop(); if(heap.length){heap[0]=last; let i=0; for(;;){let l=2*i+1,r=l+1,m=i; if(l<heap.length&&heap[l][0]<heap[m][0])m=l; if(r<heap.length&&heap[r][0]<heap[m][0])m=r; if(m===i)break; [heap[m],heap[i]]=[heap[i],heap[m]]; i=m;}} return top;};
  const h=(x,y)=>Math.abs(x-a.gx)+Math.abs(y-a.gy);
  const sf = [Math.max(0,Math.min(GX-1,a.gx)), Math.max(0,Math.min(GY-1,a.gy))];
  if (globalThis.__dbg) console.log('astar', a.net, 'sf', sf, 'start free', !occ[0][I(sf[0],sf[1])], 'tset', tset.size, 'targetfree', [...tset].slice(0,3));
  report.dbg2 = report.dbg2||[]; if (report.dbg2.length<6) report.dbg2.push([a.net, sf, occ[0][I(sf[0],sf[1])], occ[1][I(sf[0],sf[1])], [...tset].slice(0,2), a.gx, a.gy]);
  for (const l of [0,1]) if (!occ[l][I(sf[0],sf[1])]) { dist.set(l+','+I(sf[0],sf[1]),0); push(h(sf[0],sf[1]),{x:sf[0],y:sf[1],l}); }
  let iter=0;
  while (heap.length && iter++ < 1_500_000) {
    const [f,st]=pop(); const {x,y,l}=st; const ck=l+','+I(x,y);
    if (tset.has(x+','+y) && l===0) { const path=[]; let cur=st; while(cur){ path.push(cur); cur=came.get(cur.l+','+I(cur.x,cur.y)); } restore(); return path.reverse(); }
    for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) { const nx=x+dx, ny=y+dy; if (nx<0||ny<0||nx>=GX||ny>=GY) continue; if (occ[l][I(nx,ny)]) continue; const nk=l+','+I(nx,ny); const ng=dist.get(ck)+1; if (dist.has(nk)&&dist.get(nk)<=ng) continue; dist.set(nk,ng); came.set(nk,{x,y,l}); push(ng+h(nx,ny),{x:nx,y:ny,l}); }
    const ol=1-l; if (!occ[ol][I(x,y)] && !viaBlock[I(x,y)]) { const nk=ol+','+I(x,y); const ng=dist.get(ck)+8; if (!dist.has(nk)||dist.get(nk)>ng) { dist.set(nk,ng); came.set(nk,{x,y,l}); push(ng+h(x,y),{x,y,l:ol}); } }
  }
  report.dbg3 = report.dbg3||[]; report.dbg3.push([a.net, 'iter', iter, 'heap', heap.length, 'tset', tset.size]);
  restore();
  return null;
}
function markPath(path, w) {
  // mark track cells + via cells; use rasterize per run
  for (let i=0;i<path.length-1;i++) {
    const a=path[i], b=path[i+1];
    if (a.l !== b.l) { const gx=a.x, gy=a.y; for (let dx=-2;dx<=2;dx++) for (let dy=-2;dy<=2;dy++) { const x=gx+dx,y=gy+dy; if (x>=0&&y>=0&&x<GX&&y<GY) { occ[0][I(x,y)]=1; occ[1][I(x,y)]=1; viaBlock[I(x,y)]=1; } } continue; }
    markSegOcc(a.l, a.x*P, a.y*P, b.x*P, b.y*P, w);
    // also mark viaBlock around this segment
    { const x1=a.x*P,y1=a.y*P,x2=b.x*P,y2=b.y*P; const rad=VIA_RAD+w/2; const gx1=Math.max(0,Math.floor((Math.min(x1,x2)-rad)/P)),gx2=Math.min(GX-1,Math.ceil((Math.max(x1,x2)+rad)/P)),gy1=Math.max(0,Math.floor((Math.min(y1,y2)-rad)/P)),gy2=Math.min(GY-1,Math.ceil((Math.max(y1,y2)+rad)/P)); const ddx=x2-x1,ddy=y2-y1,L2=ddx*ddx+ddy*ddy||1; for(let gy=gy1;gy<=gy2;gy++) for(let gx=gx1;gx<=gx2;gx++){ const px=gx*P,py=gy*P; let t3=((px-x1)*ddx+(py-y1)*ddy)/L2; t3=Math.max(0,Math.min(1,t3)); if (Math.hypot(px-(x1+t3*ddx),py-(y1+t3*ddy))<=rad) viaBlock[I(gx,gy)]=1; } }
  }
}
// existing tracks/vias also forbid via placement nearby
for (const t of linesRaw) { const w=t.lineWidth||TW; const rad = VIA_RAD + w/2; const x1=t.startX,y1=t.startY,x2=t.endX,y2=t.endY; const gx1=Math.max(0,Math.floor((Math.min(x1,x2)-rad)/P)), gx2=Math.min(GX-1,Math.ceil((Math.max(x1,x2)+rad)/P)), gy1=Math.max(0,Math.floor((Math.min(y1,y2)-rad)/P)), gy2=Math.min(GY-1,Math.ceil((Math.max(y1,y2)+rad)/P)); const dx=x2-x1,dy=y2-y1,L2=dx*dx+dy*dy||1; for(let gy=gy1;gy<=gy2;gy++) for(let gx=gx1;gx<=gx2;gx++){ const px=gx*P,py=gy*P; let t2=((px-x1)*dx+(py-y1)*dy)/L2; t2=Math.max(0,Math.min(1,t2)); if (Math.hypot(px-(x1+t2*dx),py-(y1+t2*dy))<=rad) viaBlock[I(gx,gy)]=1; } }
for (const v of viasRaw) { const gx=Math.round(v.x/P), gy=Math.round(v.y/P); for (let dx=-2;dx<=2;dx++) for (let dy=-2;dy<=2;dy++) { const x=gx+dx,y=gy+dy; if (x>=0&&y>=0&&x<GX&&y<GY) viaBlock[I(x,y)]=1; } }
const LAYER_ID = [1, 2];
const netList = [...nets.keys()].filter(n => nets.get(n).length >= 2 && n !== 'GND' && (!only || only.has(n)));
// order: small first, power last, larger nets before smaller within class; stable by name
netList.sort((a,b) => {
  const pa = PWR.has(a)?1:0, pb = PWR.has(b)?1:0;
  if (pa !== pb) return pa - pb;
  const da = nets.get(a).length, db = nets.get(b).length;
  if (da !== db) return da - db;
  return a < b ? -1 : 1;
});
for (const net of netList) {
  const pts = nets.get(net);
  const w = PWR.has(net) ? PW : TW;
  const rem = pts.slice(1); let cur = pts[0]; let fail = false;
  while (rem.length) {
    let bi=0, bd=1e9;
    for (let i=0;i<rem.length;i++) { const d=Math.hypot(rem[i].x-cur.x, rem[i].y-cur.y); if (d<bd){bd=d;bi=i;} }
    const tgt = rem.splice(bi,1)[0];
    const path = astar(cur, [tgt]);
    if (!path) { report.dbg.push([net, 'NO PATH', tgt.gx, tgt.gy]); fail = true; break; }
    report.dbg.push([net, 'path', path.length, path[0].x, path[0].y, path[path.length-1].x, path[path.length-1].y, 'tgt', tgt.gx, tgt.gy]);
    // merge runs
    let i = 0;
    while (i < path.length - 1) {
      const a = path[i]; let j = i+1;
      while (j+1 < path.length && path[j].l === a.l && path[j+1].l === a.l && ((path[j].x-a.x)*(path[j+1].y-path[j].y) === (path[j].y-a.y)*(path[j+1].x-path[j].x))) j++;
      const b = path[j];
      if (a.l !== b.l) { try { await eda.pcb_PrimitiveVia.create(net, a.x*P, a.y*P, VIA_H, VIA_D); report.vias++; } catch(e){} i++; continue; }
      if (a.x !== b.x || a.y !== b.y) { try { await eda.pcb_PrimitiveLine.create(net, LAYER_ID[a.l], a.x*P, a.y*P, b.x*P, b.y*P, w, false); report.segs++; } catch(e){ report.err=(report.err||0)+1; report.lastErr=String(e&&e.message||e); } }
      i = j;
    }
    markPath(path, w);
    cur = tgt;
  }
  if (!fail) report.routed++; else report.failed.push(net);
}
return report;
