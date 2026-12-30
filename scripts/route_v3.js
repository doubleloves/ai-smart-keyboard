// KEYBOARD rev0.5 grid router v3 (explicit segment authoring via client API).
// Grid 25 mil; TOP(1)+BOTTOM(2) signal layers; vias 24/12; widths 8 signal / 20 power.
const W = 14250, H = 4950, PITCH = 25;
const GX = Math.floor(W / PITCH) + 1, GY = Math.floor(H / PITCH) + 1;
const TRACK_W = 10, PWR_W = 20, VIA_D = 24, VIA_HOLE = 12;
const CLEAR = 3;            // cells halo (25*? ) per side for other-net objects
const LAYERS = [1, 2];
const PWR = new Set(['GND','3V3','5V','VBUS','SYS','BAT','BAT_POS','BQ_SW1','BQ_SW2','BST_SW','BUCK_SW']);
const SKIP = new Set(['GND']);
const args = __CLI__.args || {};
const only = args.nets ? new Set(args.nets) : null;

const padsRaw = await eda.pcb_PrimitivePad.getAll(1, undefined);
const byNet = new Map();
for (const p of padsRaw) {
  const net = p.net || ''; if (!net) continue;
  if (!byNet.has(net)) byNet.set(net, []);
  byNet.get(net).push({ x: p.x, y: p.y });
}
const gxOf = x => Math.round(x / PITCH), gyOf = y => Math.round(y / PITCH);
// block[r]["x,y"] = net owning the cell (or '*' for blocked)
const block = [new Map(), new Map()];
const padCell = new Map();  // "x,y" -> net (pads occupy top; through pads multi)
function markBlock(layer, gx, gy, net) {
  const k = gx + ',' + gy;
  if (!block[layer].has(k)) block[layer].set(k, net);
}
// pads: mark own net centre + halo of n cells as blocked for others
const HALO_PAD = 2;
for (const [net, pts] of byNet) for (const pt of pts) {
  const cx = gxOf(pt.x), cy = gyOf(pt.y);
  for (let dx=-HALO_PAD; dx<=HALO_PAD; dx++) for (let dy=-HALO_PAD; dy<=HALO_PAD; dy++) {
    const k = (cx+dx) + ',' + (cy+dy);
    if (!padCell.has(k)) padCell.set(k, net);
  }
}
let TERM = null;
function free(layer, gx, gy, net) {
  if (gx < 2 || gy < 2 || gx >= GX-2 || gy >= GY-2) return false;
  const k = gx + ',' + gy;
  const b = block[layer].get(k);
  if (b && b !== net && b !== '*soft*') return false;
  const pc = padCell.get(k);
  if (pc && pc !== net) {
    if (TERM && ((Math.abs(gx-TERM.sx)<=3 && Math.abs(gy-TERM.sy)<=3) || (Math.abs(gx-TERM.tx)<=3 && Math.abs(gy-TERM.ty)<=3))) return true;
    return false;
  }
  return true;
}
// mark track occupancy: along segment cells + halo 1 cell perpendicular (25mil = 10 + 2*? ok)
function markTrack(layer, gx1, gy1, gx2, gy2, net) {
  const n = Math.max(Math.abs(gx2-gx1), Math.abs(gy2-gy1), 1);
  for (let i=0;i<=n;i++) {
    const gx = Math.round(gx1 + (gx2-gx1)*i/n), gy = Math.round(gy1 + (gy2-gy1)*i/n);
    markBlock(layer, gx, gy, net);
    if (gy1 === gy2) { markBlock(layer, gx, gy-1, net); markBlock(layer, gx, gy+1, net); }
    else if (gx1 === gx2) { markBlock(layer, gx-1, gy, net); markBlock(layer, gx+1, gy, net); }
  }
}
function markVia(gx, gy, net) {
  for (let dx=-1; dx<=1; dx++) for (let dy=-1; dy<=1; dy++) { markBlock(0, gx+dx, gy+dy, net); markBlock(1, gx+dx, gy+dy, net); }
}

// A* on (x,y,layer)
const VIA_COST = 6;
function astar(sx, sy, tx, ty, net) {
  TERM = {sx, sy, tx, ty};
  // allow start/goal cells even if blocked by own pad halo
  const okGoal = (gx, gy) => Math.abs(gx-gxOf(tx))<=1 && Math.abs(gy-gyOf(ty))<=1;
  const sk = new Map(); sk.set(sx+','+sy+',0',0);
  // binary heap of [f, x, y, l]
  const heap = [];
  const push = (it) => { heap.push(it); let i = heap.length-1; while (i>0) { const p=(i-1)>>1; if (heap[p][0] <= heap[i][0]) break; [heap[p],heap[i]]=[heap[i],heap[p]]; i=p; } };
  const pop = () => { const top=heap[0]; const last=heap.pop(); if (heap.length) { heap[0]=last; let i=0; for(;;){ let l=2*i+1, r=l+1, m=i; if (l<heap.length && heap[l][0]<heap[m][0]) m=l; if (r<heap.length && heap[r][0]<heap[m][0]) m=r; if (m===i) break; [heap[m],heap[i]]=[heap[i],heap[m]]; i=m; } } return top; };
  const came = new Map();
  const h = (x,y) => Math.abs(x-tx)+Math.abs(y-ty);
  push([h(sx,sy), sx, sy, 0]);
  const gSc = sk;
  let iter = 0;
  while (heap.length && iter++ < 400000) {
    const [f, x, y, l] = pop();
    if (okGoal(x,y)) {
      // reconstruct
      const path = []; let k = x+','+y+','+l;
      while (k) { const p = k.split(','); path.push({x:+p[0], y:+p[1], l:+p[2]}); k = came.get(k); }
      path.reverse(); return path;
    }
    const curG = gSc.get(x+','+y+','+l);
    const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
    for (const [dx,dy] of dirs) {
      const nx = x+dx, ny = y+dy;
      const inTerm = (Math.abs(nx-tx)<=1 && Math.abs(ny-ty)<=1) || (Math.abs(nx-sx)<=1 && Math.abs(ny-sy)<=1);
      if (inTerm && (padCell.get(nx+','+ny)||'') !== net && false) {} 
      if (!inTerm && !free(l, nx, ny, net)) continue;
      const nk = nx+','+ny+','+l; const ng = curG + 1;
      if (gSc.has(nk) && gSc.get(nk) <= ng) continue;
      gSc.set(nk, ng); came.set(nk, x+','+y+','+l);
      push([ng + h(nx,ny), nx, ny, l]);
    }
    // via to other layer
    const ol = 1-l;
    if (free(ol, x, y, net)) {
      const nk = x+','+y+','+ol; const ng = curG + VIA_COST;
      if (!gSc.has(nk) || gSc.get(nk) > ng) { gSc.set(nk, ng); came.set(nk, x+','+y+','+l); push([ng + h(x,y), x, y, ol]); }
    }
  }
  return null;
}

const report = { routed: 0, failed: [], segs: 0, vias: 0 };
let netList = [...byNet.keys()].filter(n => byNet.get(n).length >= 2 && !SKIP.has(n) && (!only || only.has(n)));
// order: 2-pad nets first, then larger; power slightly later
netList.sort((a,b) => (PWR.has(b)?1:0)-(PWR.has(a)?1:0) || byNet.get(b).length - byNet.get(a).length);
for (const net of netList) {
  let pts = byNet.get(net).map(p => ({gx: gxOf(p.x), gy: gyOf(p.y), x: p.x, y: p.y}));
  // dedupe identical grid points
  const seen = new Set(); pts = pts.filter(p => { const k = p.gx+','+p.gy; if (seen.has(k)) return false; seen.add(k); return true; });
  if (pts.length < 2) continue;
  const w = PWR.has(net) ? PWR_W : TRACK_W;
  // nearest-neighbour chain
  const rem = pts.slice(1); let cur = pts[0]; let fail = false;
  // connect first: need via if pts[0] on TOP; tracks on TOP ok if pad is SMD (TOP). Use TOP start.
  while (rem.length) {
    // pick nearest
    let bi = 0, bd = 1e9;
    for (let i=0;i<rem.length;i++) { const d = Math.abs(rem[i].gx-cur.gx)+Math.abs(rem[i].gy-cur.gy); if (d<bd){bd=d;bi=i;} }
    const tgt = rem.splice(bi,1)[0];
    const path = astar(cur.gx, cur.gy, tgt.gx, tgt.gy, net);
    if (!path) { fail = true; break; }
    // emit: merge straight runs on same layer; when layer changes -> via at previous point
    let i = 0;
    while (i < path.length - 1) {
      const a = path[i];
      let j = i+1;
      while (j+1 < path.length && path[j].l === a.l && path[j+1].l === a.l &&
             (path[j].x-a.x)*(path[j+1].y-path[j].y) === (path[j].y-a.y)*(path[j+1].x-path[j].x)) j++;
      const b = path[j];
      if (a.l !== b.l) { // via
        try { await eda.pcb_PrimitiveVia.create(net, a.x*PITCH, a.y*PITCH, VIA_HOLE, VIA_D); report.vias++; markVia(a.x,a.y,net);} catch(e){}
        i++; continue;
      }
      if (a.x !== b.x || a.y !== b.y) {
        try { await eda.pcb_PrimitiveLine.create(net, LAYERS[a.l], a.x*PITCH, a.y*PITCH, b.x*PITCH, b.y*PITCH, w); report.segs++; markTrack(a.l, a.x, a.y, b.x, b.y, net); } catch(e) {}
      }
      i = j;
    }
    // end via to reach SMD pad if path ended on bottom
    const lastL = path[path.length-1].l;
    if (lastL !== 0) { try { await eda.pcb_PrimitiveVia.create(net, tgt.x, tgt.y, VIA_HOLE, VIA_D); report.vias++; markVia(tgt.gx,tgt.gy,net);} catch(e){} }
    cur = tgt;
  }
  if (!fail) report.routed++; else report.failed.push(net);
  // mark start pad cell
  markVia(pts[0].gx, pts[0].gy, net);
}
return report;
