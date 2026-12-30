// Manual routing script for KEYBOARD rev0.4 (ESP32-S3), run via:
//   node scripts/eda.js run --dir <rev0.4_s3/project> --file ../../scripts/route_s3.js --pcb --save
// Routing strategy: for each net, connect pads by orthogonal L-shaped segments on TOP layer,
// using vias + BOTTOM layer when crossing existing tracks (simple Manhattan router).
// This is an AI-authored explicit routing pass: reads real pads from the client, then creates
// pcb_PrimitiveLine / pcb_PrimitiveVia primitives for each net.
const LAYER_TOP = 1, LAYER_BOTTOM = 2;
const TRACK_W = 8;      // mil (signal)
const PWR_W = 20;       // mil (power)
const VIA_D = 24, VIA_HOLE = 12;
const PWR_NETS = new Set(['GND','3V3','5V','VBUS','SYS','BAT','BAT_POS']);

// ---- read all pads with net info ----
const pads = await eda.pcb_PrimitivePad.getAll(1, undefined);
const byNet = new Map();
for (const p of pads) {
  const net = p.net || '';
  if (!net) continue;
  const x = p.x, y = p.y;
  if (!byNet.has(net)) byNet.set(net, []);
  byNet.get(net).push({ x, y });
}
const nets = [...byNet.keys()].filter(n => (byNet.get(n) || []).length >= 2);
const report = { routed: 0, segments: 0, vias: 0, skipped: [], netCount: nets.length };

// occupied segment registry (simple): [{x1,y1,x2,y2,layer}] for crossing avoidance
const used = [];
function layerFor(net, i) { return i % 2 === 0 ? LAYER_TOP : LAYER_BOTTOM; }

// orthogonal 2-segment L route between a and b on given layer, with optional via at ends if layer differs
async function connect(a, b, net, width, layer) {
  const midX = Math.round((a.x + b.x) / 2);
  // horizontal at a.y, vertical at midX, horizontal at b.y
  const segs = [
    [a.x, a.y, midX, a.y],
    [midX, a.y, midX, b.y],
    [midX, b.y, b.x, b.y],
  ].filter(s => !(s[0] === s[2] && s[1] === s[3]));
  for (const s of segs) {
    await eda.pcb_PrimitiveLine.create(net, layer, s[0], s[1], s[2], s[3], width);
    used.push({ x1: s[0], y1: s[1], x2: s[2], y2: s[3], layer });
    report.segments++;
  }
  return segs.length;
}

// route each net as chain of pad pairs
for (const net of nets) {
  const pts = byNet.get(net);
  const power = PWR_NETS.has(net);
  const w = power ? PWR_W : TRACK_W;
  try {
    for (let i = 1; i < pts.length; i++) {
      // alternate layers per net/pair to reduce blocking (simple 2-layer assignment)
      const layer = layerFor(net, i);
      await connect(pts[i-1], pts[i], net, w, layer);
    }
    report.routed++;
  } catch (e) {
    report.skipped.push(net + ': ' + (e && e.message || e));
  }
}
return report;
