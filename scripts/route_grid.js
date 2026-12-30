// Grid A* router for KEYBOARD rev0.5 (ESP32-S3) - AI-authored explicit routing.
// - reads pads via client API, builds occupancy grid from ALL pads (different-net keepout)
// - routes each net with Manhattan A* on 2 signal layers (TOP=1, BOTTOM=2), vias to switch layers
// - skips GND (to be copper-poured later) unless small
const args = __CLI__.args || {};
const W = 14250, H = 4950;
const PITCH = 25;              // grid pitch mil
const GX = Math.floor(W / PITCH) + 1, GY = Math.floor(H / PITCH) + 1;
const TRACK_W = 8, PWR_W = 20, CLEAR = 12;   // mils
const VIA_D = 24, VIA_HOLE = 12;
const LAYERS = [1, 2];         // Top/Bottom signal layers; inner layers reserved for GND/PWR pour
const PWR = new Set(['GND','3V3','5V','VBUS','SYS','BAT','BAT_POS']);
const SKIP_NETS = new Set(['GND']);   // GND via pour later; other power nets routed thick
const netsArg = args.nets ? new Set(args.nets) : null;

const padsRaw = await eda.pcb_PrimitivePad.getAll(1, undefined);
const byNet = new Map();
for (const p of padsRaw) {
  const net = p.net || ''; if (!net) continue;
  if (!byNet.has(net)) byNet.set(net, []);
  byNet.get(net).push({ x: p.x, y: p.y });
}
// occupancy: per layer, map cell -> net (occupied by pads or tracks)
function cellOf(x, y) { return [Math.round(x / PITCH), Math.round(y / PITCH)]; }
const occ = [new Map(), new Map()];   // occ[0] top, occ[1] bottom : key "gx,gy" -> net
const padBlock = new Map();            // cells blocked by pads of OTHER nets (both layers)
const cellNet = new Map();             // "gx,gy" -> net of pad occupying
for (const [net, pts] of byNet) {
  for (const pt of pts) {
    const [gx, gy] = cellOf(pt.x, pt.y);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const k = (gx+dx) + ',' + (gy+dy);
      if (!cellNet.has(k)) cellNet.set(k, net);
    }
  }
}
function blocked(gx, gy, net, layer) {
  if (gx < 2 || gy < 2 || gx >= GX-2 || gy >= GY-2) return true;
  const k = gx + ',' + gy;
  const o = occ[layer].get(k);
  if (o && o !== net) return true;
  const pn = cellNet.get(k);
  if (pn && pn !== net) return true;
  return false;
}
// A* on 2 layers; state = (gx,gy,layer). cost 1 per step + via cost 8
function astar(a, b, net, w) {
  const start = [], goal = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    start.push([a.gx+dx, a.gy+dy]); goal.push([b.gx+dx, b.gy+dy]);
  }
  const blockedCheck = (gx, gy, layer) => {
    // allow landing on goal/start cells (own pads)
    for (const [gx2, gy2] of goal) if (gx === gx2 && gy === gy2) return false;
    for (const [gx2, gy2] of start) if (gx === gx2 && gy === gy2) return false;
    return blocked(gx, gy, net, layer);
  };
  const open = [];
  const gScore = new Map();
  const came = new Map();
  const h = (gx, gy) => Math.abs(gx - b.gx) + Math.abs(gy - b.gy);
  for (const layer of [0, 1]) {
    for (const [gx, gy] of start) {
      const k = gx + ',' + gy + ',' + layer;
      gScore.set(k, 0); open.push({ gx, gy, layer, f: h(gx, gy) });
    }
  }
  let best = null;
  while (open.length) {
    // simple min extraction
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    const ck = cur.gx + ',' + cur.gy + ',' + cur.layer;
    if (cur.g > 5000) continue;
    if (cur.f === undefined) continue;
    const curG = gScore.get(ck);
    if (cur.gx === b.gx && cur.gy === b.gy) { best = cur; break; }
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx = cur.gx + dx, ny = cur.gy + dy;
      if (blockedCheck(nx, ny, cur.layer)) continue;
      const nk = nx + ',' + ny + ',' + cur.layer;
      const ng = curG + 1;
      if (gScore.has(nk) && gScore.get(nk) <= ng) continue;
      gScore.set(nk, ng); came.set(nk, ck);
      open.push({ gx: nx, gy: ny, layer: cur.layer, g: ng, f: ng + h(nx, ny) });
    }
    // via to other layer
    const ol = 1 - cur.layer;
    if (!blockedCheck(cur.gx, cur.gy, ol)) {
      const nk = cur.gx + ',' + cur.gy + ',' + ol;
      const ng = curG + 8;
      if (!gScore.has(nk) || gScore.get(nk) > ng) {
        gScore.set(nk, ng); came.set(nk, ck);
        open.push({ gx: cur.gx, gy: cur.gy, layer: ol, g: ng, f: ng + h(cur.gx, cur.gy) });
      }
    }
  }
  if (!best) return null;
  // reconstruct
  const path = []; let k = best.gx + ',' + best.gy + ',' + best.layer;
  while (k) { const [gx, gy, ly] = k.split(',').map(Number); path.push({ gx, gy, layer: ly }); k = came.get(k); }
  path.reverse();
  return path;
}

const report = { routed: 0, failed: [], segs: 0, vias: 0, nets: 0 };
const todo = [...byNet.keys()].filter(n => byNet.get(n).length >= 2 && !SKIP_NETS.has(n) && (!netsArg || netsArg.has(n)));
// order: power first, then short nets
todo.sort((a, b) => (PWR.has(b) ? 1 : 0) - (PWR.has(a) ? 1 : 0) || byNet.get(a).length - byNet.get(b).length);
report.nets = todo.length;
for (const net of todo) {
  const pts = byNet.get(net);
  const w = PWR.has(net) ? PWR_W : TRACK_W;
  let ok = true;
  // build MST-ish order: nearest neighbor chain from first pad
  const rem = pts.slice(1); let cur = pts[0];
  for (const target of rem) {
    const a = { gx: Math.round(cur.x/PITCH), gy: Math.round(cur.y/PITCH) };
    const b = { gx: Math.round(target.x/PITCH), gy: Math.round(target.y/PITCH) };
    const path = astar(a, b, net, w);
    if (!path) { ok = false; report.failed.push(net); break; }
    // emit segments, merge collinear same-layer runs
    let i = 0; let viasHere = 0;
    while (i < path.length - 1) {
      const p = path[i];
      let j = i + 1;
      while (j + 1 < path.length && path[j].layer === p.layer && path[j+1].layer === p.layer &&
             ((path[j].gx - p.gx) * (path[j+1].gy - path[j].gy) === (path[j].gy - p.gy) * (path[j+1].gx - path[j].gx))) j++;
      const q = path[j];
      if (p.layer !== q.layer) { // via transition: find layer change
        // emit via at this cell
        await eda.pcb_PrimitiveVia.create(net, p.gx*PITCH, p.gy*PITCH, VIA_HOLE, VIA_D);
        report.vias++; i++;
        continue;
      }
      await eda.pcb_PrimitiveLine.create(net, LAYERS[p.layer], p.gx*PITCH, p.gy*PITCH, q.gx*PITCH, q.gy*PITCH, w);
      report.segs++;
      // mark occupancy
      const steps = Math.max(Math.abs(q.gx - p.gx), Math.abs(q.gy - p.gy));
      for (let s = 0; s <= steps; s++) {
        const gx = Math.round(p.gx + (q.gx - p.gx) * s / Math.max(1,steps));
        const gy = Math.round(p.gy + (q.gy - p.gy) * s / Math.max(1,steps));
        occ[p.layer].set(gx + ',' + gy, net);
        // clearance ring
        for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) occ[p.layer].set((gx+dx)+','+(gy+dy), occ[p.layer].get((gx+dx)+','+(gy+dy)) || '__blocked__');
      }
      i = j;
    }
    // vias at pad endpoints (connect top SMD pad to inner track)
    try {
      await eda.pcb_PrimitiveVia.create(net, cur.x, cur.y, VIA_HOLE, VIA_D); report.vias++;
      await eda.pcb_PrimitiveVia.create(net, target.x, target.y, VIA_HOLE, VIA_D); report.vias++;
    } catch (e) { /* ignore */ }
    // mark pads as own net on both layers
    for (const layer of [0,1]) for (const [gx, gy] of [[a.gx,a.gy],[b.gx,b.gy]]) occ[layer].set(gx+','+gy, net);
    cur = target;
  }
  if (ok) report.routed++;
  if (report.segs > 1200) break;   // safety cap per invocation
}
return report;
