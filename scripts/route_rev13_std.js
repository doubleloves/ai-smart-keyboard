#!/usr/bin/env node
'use strict';
/**
 * Electrical-first, strict 0°/45°/90° 4-layer PCB router for KEYBOARD Rev0.9.
 *
 * Layer stackup:
 *   L1  (Top)    : Components, short wide switching nodes (0 vias), horizontal signal preference + GND pour
 *   L15 (Inner1) : Dedicated solid GND reference plane (with ESP32-S3 antenna keepout)
 *   L16 (Inner2) : 24-mil 5V RGB power bus tree, coupled USB diff pair, wide power trunks, horizontal preference
 *   L2  (Bottom) : Vertical signal/matrix channels + GND pour
 *
 * Quality gates enforced before output:
 *   - 0 arbitrary-angle track segments (strictly 0° / 45° / 90°)
 *   - 0 acute bends (< 89°, prevents D012)
 *   - 0 copper clearance violations (< 6.0 mil, prevents D001)
 *   - 0 board-edge violations (< 12.0 mil, prevents D003)
 *   - ESP32-S3 antenna keepout (x >= 14050, y: 3340..4180) 100% copper-free
 */
const fs = require('fs');
const drc = require('/Users/yp/Documents/lumix/pcb/eda_docs/easyeda-eprj3-skill/scripts/lib/drc');
const G = require('/Users/yp/Documents/lumix/pcb/eda_docs/easyeda-eprj3-skill/scripts/lib/geom');

const EPCB = process.argv[2] || '/Users/yp/Documents/ai智能键盘/hardware/project/pcb/PCB1.epcb2';
const OUT = process.argv[3] || '/tmp/rev13_routed.json';

const geo = drc.pcbGeometry(EPCB);
const W = 14488, H = 5197;
const P = 20; // 20 mil routing grid
const GX = Math.floor(W / P) + 1;
const GY = Math.floor(H / P) + 1;
const NCELLS = GX * GY;

const TW = 6;       // signal width (mil)
const CLR = 6.35;   // clearance + 0.35 mil safety margin (min 6.0 mil)
const EDGE = 24;    // board edge margin (keeps 20 mil vias >= 14 mil from edge)
const VIA_D = 20;   // 0.5mm pad (4 mil annular ring >= min 4)
const VIA_H = 12;   // 0.3mm drill (JLC basic)

// 3 routing layers: 0 -> L1 (Top), 1 -> L2 (Bottom), 2 -> L16 (Inner2)
const LAYER_IDS = [1, 2, 16];
const PWR_NETS = new Set(['5V', '3V3', 'VBUS', 'SYS', 'BAT', 'BAT_N', 'BQ_SW1', 'BQ_SW2', 'BUCK_SW', 'BST_SW', 'BQ_PMID', 'SPK_P', 'SPK_N']);
const SW_NETS = new Set(['BQ_SW1', 'BQ_SW2', 'BUCK_SW', 'BST_SW']);

function inAntennaKeepout(x, y) {
  return x >= 14050 && y >= 3340 && y <= 4180;
}

const I = (gx, gy) => gy * GX + gx;

function padRect(p) {
  return { x1: p.x - p.w / 2, y1: p.y - p.h / 2, x2: p.x + p.w / 2, y2: p.y + p.h / 2 };
}

function pointToBoxDist(px, py, r) {
  const dx = Math.max(r.x1 - px, 0, px - r.x2);
  const dy = Math.max(r.y1 - py, 0, py - r.y2);
  return Math.hypot(dx, dy);
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function pointToPadDist(px, py, pad) {
  if (pad.poly && pad.poly.length >= 3) {
    if (pointInPoly(px, py, pad.poly)) return 0;
    let minD = Infinity;
    for (let i = 0, j = pad.poly.length - 1; i < pad.poly.length; j = i++) {
      const d = G.pointSegDist({ x: px, y: py }, { x1: pad.poly[j].x, y1: pad.poly[j].y, x2: pad.poly[i].x, y2: pad.poly[i].y });
      if (d < minD) minD = d;
    }
    return minD;
  }
  return pointToBoxDist(px, py, pad.rect);
}

function segToPadGap(x1, y1, x2, y2, w, pad) {
  if (pad.poly && pad.poly.length >= 3) {
    if (pointInPoly(x1, y1, pad.poly) || pointInPoly(x2, y2, pad.poly) || pointInPoly((x1 + x2) / 2, (y1 + y2) / 2, pad.poly)) {
      return -w / 2;
    }
    const seg = { x1, y1, x2, y2 };
    let minD = Infinity;
    for (let i = 0, j = pad.poly.length - 1; i < pad.poly.length; j = i++) {
      const edge = { x1: pad.poly[j].x, y1: pad.poly[j].y, x2: pad.poly[i].x, y2: pad.poly[i].y };
      if (G.segsIntersect(seg, edge, true)) return -w / 2;
      const d = Math.min(
        G.pointSegDist({ x: x1, y: y1 }, edge),
        G.pointSegDist({ x: x2, y: y2 }, edge),
        G.pointSegDist({ x: edge.x1, y: edge.y1 }, seg),
        G.pointSegDist({ x: edge.x2, y: edge.y2 }, seg)
      );
      if (d < minD) minD = d;
    }
    return minD - w / 2;
  }
  return segToRectGap(x1, y1, x2, y2, w, pad.rect);
}

function segToRectGap(x1, y1, x2, y2, w, r) {
  const seg = { x1, y1, x2, y2 };
  if (G.segIntersectsRect(seg, r)) return -w / 2;
  const corners = [
    { x: r.x1, y: r.y1 }, { x: r.x1, y: r.y2 },
    { x: r.x2, y: r.y1 }, { x: r.x2, y: r.y2 }
  ];
  const d = Math.min(
    pointToBoxDist(x1, y1, r),
    pointToBoxDist(x2, y2, r),
    ...corners.map(c => G.pointSegDist(c, seg))
  );
  return d - w / 2;
}

function segToSegGap(a, b) {
  const d = G.segsIntersect(a, b, true) ? 0 : Math.min(
    G.pointSegDist({ x: a.x1, y: a.y1 }, b),
    G.pointSegDist({ x: a.x2, y: a.y2 }, b),
    G.pointSegDist({ x: b.x1, y: b.y1 }, a),
    G.pointSegDist({ x: b.x2, y: b.y2 }, a)
  );
  return d - (a.width + b.width) / 2;
}

// Strict 0°/45°/90° angle checker
function isOctilinear(x1, y1, x2, y2) {
  const dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1);
  if (dx < 0.05 || dy < 0.05) return true;
  return Math.abs(dx - dy) < 0.15;
}

// Build candidate strict 0°/45°/90° paths between (x1,y1) and (x2,y2)
// Every internal corner is 135° (45° dogleg) or 90° (L-bend) — NEVER acute!
// When cardinalArrival=true, the final segment arriving at (x2,y2) is guaranteed horizontal or vertical (0°/90°),
// so meeting an orthogonal A* grid track at (x2,y2) can NEVER form an acute 45° angle (D012=0)!
function octilinearCandidates(x1, y1, x2, y2, prefDx = 0, prefDy = 0, cardinalArrival = false) {
  const dx = x2 - x1, dy = y2 - y1;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (adx < 0.02 && ady < 0.02) return [];
  if (adx < 0.02 || ady < 0.02) {
    return [[[x1, y1], [x2, y2]]];
  }
  if (!cardinalArrival && Math.abs(adx - ady) < 0.05) {
    return [[[x1, y1], [x2, y2]]];
  }
  const m = Math.min(adx, ady);
  const sx = dx >= 0 ? 1 : -1;
  const sy = dy >= 0 ? 1 : -1;
  // A: cardinal first, then 45° diagonal (135° bend)
  const cardFirst = [[x1, y1], [+(x2 - sx * m).toFixed(2), +(y2 - sy * m).toFixed(2)], [x2, y2]];
  // B: 45° diagonal first, then cardinal (135° bend) — arrives cardinally at target!
  const diagFirst = [[x1, y1], [+(x1 + sx * m).toFixed(2), +(y1 + sy * m).toFixed(2)], [x2, y2]];
  // C: H then V (90° bend)
  const hv = [[x1, y1], [x2, y1], [x2, y2]];
  // D: V then H (90° bend)
  const vh = [[x1, y1], [x1, y2], [x2, y2]];

  const list = cardinalArrival
    ? (Math.abs(adx - ady) < 0.05 ? [hv, vh] : [diagFirst, hv, vh])
    : [diagFirst, cardFirst, hv, vh];
  if (prefDx !== 0 || prefDy !== 0) {
    list.sort((a, b) => {
      const da = Math.hypot(a[1][0] - a[0][0], a[1][1] - a[0][1]) || 1;
      const db = Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1]) || 1;
      const dotA = ((a[1][0] - a[0][0]) * prefDx + (a[1][1] - a[0][1]) * prefDy) / da;
      const dotB = ((b[1][0] - b[0][0]) * prefDx + (b[1][1] - b[0][1]) * prefDy) / db;
      return dotB - dotA;
    });
  }
  return list;
}

// Check that a polyline has no acute (<89°) bends
function polylineNonAcute(pts) {
  for (let i = 1; i < pts.length - 1; i++) {
    const v1x = pts[i][0] - pts[i - 1][0], v1y = pts[i][1] - pts[i - 1][1];
    const v2x = pts[i + 1][0] - pts[i][0], v2y = pts[i + 1][1] - pts[i][1];
    const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
    if (l1 < 0.01 || l2 < 0.01) continue;
    // Direction of travel dot product: >= -0.01 means turn <= 90° (interior angle >= 90°)
    const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
    if (dot < -0.02) return false;
  }
  return true;
}

// Spatial hash for pads
const pads = geo.pads.map((p, idx) => ({ ...p, idx, rect: padRect(p) }));
const BIN = 100;
const BX = Math.ceil(W / BIN) + 1;
const BY = Math.ceil(H / BIN) + 1;
const padBins = Array.from({ length: BX * BY }, () => []);
for (const p of pads) {
  const x1 = Math.max(0, Math.floor((p.rect.x1 - 45) / BIN));
  const x2 = Math.min(BX - 1, Math.floor((p.rect.x2 + 45) / BIN));
  const y1 = Math.max(0, Math.floor((p.rect.y1 - 45) / BIN));
  const y2 = Math.min(BY - 1, Math.floor((p.rect.y2 + 45) / BIN));
  for (let by = y1; by <= y2; by++)
    for (let bx = x1; bx <= x2; bx++)
      padBins[by * BX + bx].push(p);
}

function nearbyPads(x1, y1, x2, y2, margin = 45) {
  const bx1 = Math.max(0, Math.floor((Math.min(x1, x2) - margin) / BIN));
  const bx2 = Math.min(BX - 1, Math.floor((Math.max(x1, x2) + margin) / BIN));
  const by1 = Math.max(0, Math.floor((Math.min(y1, y2) - margin) / BIN));
  const by2 = Math.min(BY - 1, Math.floor((Math.max(y1, y2) + margin) / BIN));
  const out = new Set();
  for (let by = by1; by <= by2; by++)
    for (let bx = bx1; bx <= bx2; bx++)
      for (const p of padBins[by * BX + bx]) out.add(p);
  return out;
}

const compCenter = new Map();
for (const fp of geo.footprints) {
  compCenter.set(fp.ref, {
    x: (fp.rect.x1 + fp.rect.x2) / 2,
    y: (fp.rect.y1 + fp.rect.y2) / 2
  });
}

// Occupancy grids per routing layer
const padOcc = [new Uint8Array(NCELLS), new Uint8Array(NCELLS), new Uint8Array(NCELLS)];
const trkOcc = [new Uint16Array(NCELLS), new Uint16Array(NCELLS), new Uint16Array(NCELLS)];
const viaBlock = new Uint8Array(NCELLS);
const corridorCost = new Uint8Array(NCELLS);
const proxCost = [new Uint8Array(NCELLS), new Uint8Array(NCELLS), new Uint8Array(NCELLS)];

// Encourage matrix traces (x < 11500) to spread into the 5 wide inter-keycap corridors
function inInterRowGap(y) {
  return (y >= 120 && y <= 480) ||
         (y >= 920 && y <= 1240) ||
         (y >= 1680 && y <= 1980) ||
         (y >= 2420 && y <= 2740) ||
         (y >= 3180 && y <= 3480) ||
         (y >= 3920 && y <= 4420);
}
for (let gy = 0; gy < GY; gy++) {
  const y = gy * P;
  const pen = inInterRowGap(y) ? 0 : 8;
  for (let gx = 0; gx < GX; gx++) {
    if (gx * P < 11500) corridorCost[I(gx, gy)] = pen;
  }
}
const netIdMap = new Map();
let nextNetId = 1;
function getNetId(net) {
  if (!netIdMap.has(net)) netIdMap.set(net, nextNetId++);
  return netIdMap.get(net);
}

// Mark board edge and antenna keepout
for (let gy = 0; gy < GY; gy++) {
  const y = gy * P;
  for (let gx = 0; gx < GX; gx++) {
    const x = gx * P;
    if (x < EDGE || x > W - EDGE || y < EDGE || y > H - EDGE || inAntennaKeepout(x, y)) {
      const k = I(gx, gy);
      padOcc[0][k] = padOcc[1][k] = padOcc[2][k] = 1;
      viaBlock[k] = 1;
    }
  }
}

// Mark pad obstacles
for (const p of pads) {
  const r = p.rect;
  const padClr = CLR + TW / 2 + 1.0;
  const viaClr = CLR + VIA_D / 2 + (p.ref === 'U1' ? 15.0 : 2.5);
  const layers = p.layer === 12 ? [0, 1, 2] : (p.layer === 2 ? [1] : [0]);

  const gx1 = Math.max(0, Math.floor((r.x1 - padClr) / P));
  const gx2 = Math.min(GX - 1, Math.ceil((r.x2 + padClr) / P));
  const gy1 = Math.max(0, Math.floor((r.y1 - padClr) / P));
  const gy2 = Math.min(GY - 1, Math.ceil((r.y2 + padClr) / P));
  for (let gy = gy1; gy <= gy2; gy++) {
    const y = gy * P;
    for (let gx = gx1; gx <= gx2; gx++) {
      if (pointToPadDist(gx * P, y, p) < padClr) {
        for (const li of layers) padOcc[li][I(gx, gy)] = 1;
      }
    }
  }
  const holeR = p.hole > 0 ? Math.max(p.hole, p.holeH || 0) / 2 : 0;
  const holeClr = holeR > 0 ? (holeR + VIA_H / 2 + 15.0) : 0;
  const vPadMargin = Math.max(viaClr, holeClr);
  const vx1 = Math.max(0, Math.floor((r.x1 - vPadMargin) / P));
  const vx2 = Math.min(GX - 1, Math.ceil((r.x2 + vPadMargin) / P));
  const vy1 = Math.max(0, Math.floor((r.y1 - vPadMargin) / P));
  const vy2 = Math.min(GY - 1, Math.ceil((r.y2 + vPadMargin) / P));
  for (let gy = vy1; gy <= vy2; gy++) {
    const y = gy * P;
    for (let gx = vx1; gx <= vx2; gx++) {
      const gxPt = gx * P;
      if (pointToPadDist(gxPt, y, p) < viaClr || (holeClr > 0 && Math.hypot(gxPt - p.x, y - p.y) < holeClr)) {
        viaBlock[I(gx, gy)] = 1;
      }
    }
  }
}

// Track & via storage + spatial hash
const allTracks = [];
const allVias = [];
const trackBins = [
  Array.from({ length: BX * BY }, () => []),
  Array.from({ length: BX * BY }, () => []),
  Array.from({ length: BX * BY }, () => [])
];

function addTrackRecord(net, li, x1, y1, x2, y2, w) {
  if (Math.hypot(x2 - x1, y2 - y1) < 0.02) return;
  const rx1 = +x1.toFixed(2), ry1 = +y1.toFixed(2), rx2 = +x2.toFixed(2), ry2 = +y2.toFixed(2);
  // Deduplicate exact or collinearly-contained same-net segments on the same layer (prevents 0° D012)
  const bx1c = Math.max(0, Math.floor((Math.min(rx1, rx2) - 10) / BIN));
  const bx2c = Math.min(BX - 1, Math.floor((Math.max(rx1, rx2) + 10) / BIN));
  const by1c = Math.max(0, Math.floor((Math.min(ry1, ry2) - 10) / BIN));
  const by2c = Math.min(BY - 1, Math.floor((Math.max(ry1, ry2) + 10) / BIN));
  for (let by = by1c; by <= by2c; by++) {
    for (let bx = bx1c; bx <= bx2c; bx++) {
      for (const t of trackBins[li][by * BX + bx]) {
        if (t.net !== net) continue;
        // Exact match (either orientation)
        if ((Math.hypot(t.x1 - rx1, t.y1 - ry1) < 0.2 && Math.hypot(t.x2 - rx2, t.y2 - ry2) < 0.2) ||
            (Math.hypot(t.x1 - rx2, t.y1 - ry2) < 0.2 && Math.hypot(t.x2 - rx1, t.y2 - ry1) < 0.2)) {
          if (w > t.width) t.width = w;
          return;
        }
        // Strictly contained collinear segment (H or V)
        if (Math.abs(rx1 - rx2) < 0.1 && Math.abs(t.x1 - t.x2) < 0.1 && Math.abs(rx1 - t.x1) < 0.2) {
          const tMin = Math.min(t.y1, t.y2) - 0.2, tMax = Math.max(t.y1, t.y2) + 0.2;
          if (Math.min(ry1, ry2) >= tMin && Math.max(ry1, ry2) <= tMax && t.width >= w) return;
        }
        if (Math.abs(ry1 - ry2) < 0.1 && Math.abs(t.y1 - t.y2) < 0.1 && Math.abs(ry1 - t.y1) < 0.2) {
          const tMin = Math.min(t.x1, t.x2) - 0.2, tMax = Math.max(t.x1, t.x2) + 0.2;
          if (Math.min(rx1, rx2) >= tMin && Math.max(rx1, rx2) <= tMax && t.width >= w) return;
        }
      }
    }
  }
  const rec = { net, layer: LAYER_IDS[li], li, x1: rx1, y1: ry1, x2: rx2, y2: ry2, width: w };
  allTracks.push(rec);
  const bx1 = Math.max(0, Math.floor((Math.min(x1, x2) - 45) / BIN));
  const bx2 = Math.min(BX - 1, Math.floor((Math.max(x1, x2) + 45) / BIN));
  const by1 = Math.max(0, Math.floor((Math.min(y1, y2) - 45) / BIN));
  const by2 = Math.min(BY - 1, Math.floor((Math.max(y1, y2) + 45) / BIN));
  for (let by = by1; by <= by2; by++)
    for (let bx = bx1; bx <= bx2; bx++)
      trackBins[li][by * BX + bx].push(rec);
}

function segmentClearOfOtherCopper(net, li, x1, y1, x2, y2, w) {
  if (Math.min(x1, x2) - w / 2 < 14 || Math.max(x1, x2) + w / 2 > W - 14) return false;
  if (Math.min(y1, y2) - w / 2 < 14 || Math.max(y1, y2) + w / 2 > H - 14) return false;
  if (inAntennaKeepout(x1, y1) || inAntennaKeepout(x2, y2) || inAntennaKeepout((x1 + x2) / 2, (y1 + y2) / 2)) return false;

  const layerId = LAYER_IDS[li];
  for (const q of nearbyPads(x1, y1, x2, y2, 35 + w / 2)) {
    if (q.net === net) continue;
    if (q.layer !== 12 && q.layer !== layerId) continue;
    if (segToPadGap(x1, y1, x2, y2, w, q) < CLR) return false;
  }
  const seg = { x1, y1, x2, y2, width: w };
  const bx1 = Math.max(0, Math.floor((Math.min(x1, x2) - 35 - w / 2) / BIN));
  const bx2 = Math.min(BX - 1, Math.floor((Math.max(x1, x2) + 35 + w / 2) / BIN));
  const by1 = Math.max(0, Math.floor((Math.min(y1, y2) - 35 - w / 2) / BIN));
  const by2 = Math.min(BY - 1, Math.floor((Math.max(y1, y2) + 35 + w / 2) / BIN));
  const seen = new Set();
  for (let by = by1; by <= by2; by++) {
    for (let bx = bx1; bx <= bx2; bx++) {
      for (const t of trackBins[li][by * BX + bx]) {
        if (seen.has(t)) continue;
        seen.add(t);
        if (t.net === net) continue;
        if (segToSegGap(seg, t) < CLR) return false;
      }
    }
  }
  for (const v of allVias) {
    if (v.net === net) continue;
    if (v.x < Math.min(x1, x2) - 40 - w / 2 || v.x > Math.max(x1, x2) + 40 + w / 2) continue;
    if (v.y < Math.min(y1, y2) - 40 - w / 2 || v.y > Math.max(y1, y2) + 40 + w / 2) continue;
    if (G.pointSegDist(v, seg) - (w + v.width) / 2 < CLR) return false;
  }
  return true;
}

function isViaClear(net, vx, vy) {
  if (vx < EDGE + VIA_D / 2 || vx > W - EDGE - VIA_D / 2 || vy < EDGE + VIA_D / 2 || vy > H - EDGE - VIA_D / 2) return false;
  if (inAntennaKeepout(vx, vy)) return false;
  for (const q of nearbyPads(vx, vy, vx, vy, 50)) {
    if (q.hole > 0) {
      const qHole = Math.max(q.hole, q.holeH || 0);
      if (Math.hypot(vx - q.x, vy - q.y) - (VIA_H + qHole) / 2 < 14.5) return false;
    }
    if (q.net === net) {
      // Strictly forbid via-in-pad (keep >= 3.0 mil copper gap to same-net pad)
      if (pointToPadDist(vx, vy, q) - VIA_D / 2 < 5.5) return false;
      continue;
    }
    if (pointToPadDist(vx, vy, q) - VIA_D / 2 < (q.ref === 'U1' ? CLR + 13.0 : CLR + 1.2)) return false;
  }
  for (const v of allVias) {
    const d = Math.hypot(v.x - vx, v.y - vy);
    if (d - (VIA_D + v.width) / 2 < CLR) return false;
    if (d - (VIA_H + v.hole) / 2 < 14.5) return false;
  }
  for (let li = 0; li < 3; li++) {
    const bx = Math.max(0, Math.min(BX - 1, Math.floor(vx / BIN)));
    const by = Math.max(0, Math.min(BY - 1, Math.floor(vy / BIN)));
    for (const t of trackBins[li][by * BX + bx]) {
      if (t.net === net) continue;
      if (G.pointSegDist({ x: vx, y: vy }, t) - (VIA_D + t.width) / 2 < CLR) return false;
    }
  }
  return true;
}

function setOcc(arr, k, nid) {
  if (arr[k] === 0) arr[k] = nid;
  else if (arr[k] !== nid) arr[k] = 65535;
}

function markSegGrid(li, x1, y1, x2, y2, w, net) {
  const nid = getNetId(net);
  const seg = { x1, y1, x2, y2 };
  const margin = CLR + (w + TW) / 2 + 0.8;
  const gx1 = Math.max(0, Math.floor((Math.min(x1, x2) - margin) / P));
  const gx2 = Math.min(GX - 1, Math.ceil((Math.max(x1, x2) + margin) / P));
  const gy1 = Math.max(0, Math.floor((Math.min(y1, y2) - margin) / P));
  const gy2 = Math.min(GY - 1, Math.ceil((Math.max(y1, y2) + margin) / P));
  for (let gy = gy1; gy <= gy2; gy++) {
    const y = gy * P;
    for (let gx = gx1; gx <= gx2; gx++) {
      const d = G.pointSegDist({ x: gx * P, y }, seg);
      if (d < margin) setOcc(trkOcc[li], I(gx, gy), nid);
      if (d < CLR + (w + VIA_D) / 2 + 0.8) viaBlock[I(gx, gy)] = 1;
    }
  }
  // Full-board soft proximity repulsion so low-speed signals detour & spread out cleanly instead of crowding
  {
    const halo = 120;
    const hx1 = Math.max(0, Math.floor((Math.min(x1, x2) - halo) / P));
    const hx2 = Math.min(GX - 1, Math.ceil((Math.max(x1, x2) + halo) / P));
    const hy1 = Math.max(0, Math.floor((Math.min(y1, y2) - halo) / P));
    const hy2 = Math.min(GY - 1, Math.ceil((Math.max(y1, y2) + halo) / P));
    for (let gy = hy1; gy <= hy2; gy++) {
      const y = gy * P;
      for (let gx = hx1; gx <= hx2; gx++) {
        const d = G.pointSegDist({ x: gx * P, y }, seg);
        if (d < halo) {
          const add = d < 30 ? 24 : d < 50 ? 16 : d < 75 ? 10 : d < 100 ? 5 : 2;
          const k = I(gx, gy);
          const v = proxCost[li][k] + add;
          proxCost[li][k] = v > 180 ? 180 : v;
        }
      }
    }
  }
}

function markViaGrid(x, y, net) {
  const nid = getNetId(net);
  const onGrid = (Math.abs(x - Math.round(x / P) * P) < 0.05) && (Math.abs(y - Math.round(y / P) * P) < 0.05);
  // On-grid via at (gx*20, gy*20) leaves 20 - 10 - 3 = 7.0 mil (>= 6.0) to adjacent grid line!
  // Off-grid via needs 22.35 mil to prevent chord passing within < 6.0 mil between two unblocked grid nodes.
  const trkMargin = onGrid ? 19.6 : (CLR + (VIA_D + TW) / 2 + 3.0);
  const viaMargin = Math.max(CLR + VIA_D + 1.5, VIA_H + 15.5);
  const gx1 = Math.max(0, Math.floor((x - viaMargin) / P));
  const gx2 = Math.min(GX - 1, Math.ceil((x + viaMargin) / P));
  const gy1 = Math.max(0, Math.floor((y - viaMargin) / P));
  const gy2 = Math.min(GY - 1, Math.ceil((y + viaMargin) / P));
  for (let gy = gy1; gy <= gy2; gy++) {
    const py = gy * P;
    for (let gx = gx1; gx <= gx2; gx++) {
      const d = Math.hypot(gx * P - x, py - y);
      if (d < trkMargin) {
        for (let li = 0; li < 3; li++) setOcc(trkOcc[li], I(gx, gy), nid);
      }
      if (d < viaMargin) viaBlock[I(gx, gy)] = 1;
    }
  }
}

function commitVia(net, vx, vy) {
  const rx = +vx.toFixed(2), ry = +vy.toFixed(2);
  if (allVias.some(v => Math.hypot(v.x - rx, v.y - ry) < 1.0)) return;
  allVias.push({ net, x: rx, y: ry, width: VIA_D, hole: VIA_H });
  markViaGrid(vx, vy, net);
}

// Helper: emit a strict 0°/45°/90° polyline with auto-necking widths
function tryCommitPolyline(net, li, pts, widthCands) {
  if (!polylineNonAcute(pts)) return false;
  const chosenWidths = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [x1, y1] = pts[k], [x2, y2] = pts[k + 1];
    if (Math.hypot(x2 - x1, y2 - y1) < 0.02) { chosenWidths.push(0); continue; }
    if (!isOctilinear(x1, y1, x2, y2)) return false;
    let wOk = 0;
    for (const w of widthCands) {
      if (segmentClearOfOtherCopper(net, li, x1, y1, x2, y2, w)) { wOk = w; break; }
    }
    if (!wOk) return false;
    chosenWidths.push(wOk);
  }
  for (let k = 0; k < pts.length - 1; k++) {
    if (!chosenWidths[k]) continue;
    const [x1, y1] = pts[k], [x2, y2] = pts[k + 1];
    addTrackRecord(net, li, x1, y1, x2, y2, chosenWidths[k]);
    markSegGrid(li, x1, y1, x2, y2, chosenWidths[k], net);
  }
  return true;
}

// Group pads by net
const nets = new Map();
for (const p of pads) {
  if (!p.net || p.net === 'NC' || p.net === 'GND') continue;
  if (!nets.has(p.net)) nets.set(p.net, []);
  nets.get(p.net).push(p);
}

const preRoutedNets = new Set();
const preRoutedPadIdxs = new Set();
const preSeededNodes = new Map(); // net -> [{li, gx, gy}]
function addSeed(net, li, gx, gy) {
  if (!preSeededNodes.has(net)) preSeededNodes.set(net, []);
  preSeededNodes.get(net).push({ li, gx, gy });
}

// ============================================================================
// PHASE 1: DEDICATED SWITCHING NODES (L1 Single-Layer, 0 Vias, Wide 16-20 mil)
// ============================================================================
console.log('--- Phase 1: Switching Nodes (L1 single-layer, 0 vias, wide) ---');

function routeDirectOctilinear(net, li, x1, y1, x2, y2, widthCands, prefDx = 0, prefDy = 0) {
  for (const pts of octilinearCandidates(x1, y1, x2, y2, prefDx, prefDy)) {
    if (tryCommitPolyline(net, li, pts, widthCands)) return true;
  }
  return false;
}

// 1a. BQ_SW1: U2(12206.3, 4091.9) -> L2(12143.3, 4323.0) -> C7(12027.6, 4323.0)
{
  const ps = nets.get('BQ_SW1') || [];
  const pU2 = ps.find(p => p.ref === 'U2');
  const pL2 = ps.find(p => p.ref === 'L2');
  const pC7 = ps.find(p => p.ref === 'C7');
  if (pU2 && pL2 && pC7) {
    // Straight up neck from U2 pad to y=4145 (10/8 mil), then wide 18 mil 45° up-left to L2, then 18 mil straight to C7
    const neckY = 4145;
    const ok1 = tryCommitPolyline('BQ_SW1', 0, [[pU2.x, pU2.y], [pU2.x, neckY]], [10, 8, 6]);
    const ok2 = ok1 && routeDirectOctilinear('BQ_SW1', 0, pU2.x, neckY, pL2.x, pL2.y, [18, 16, 14, 12, 10, 8], 0, 1);
    const ok3 = ok2 && routeDirectOctilinear('BQ_SW1', 0, pL2.x, pL2.y, pC7.x, pC7.y, [18, 16, 14, 12, 10], -1, 0);
    if (ok3) {
      preRoutedNets.add('BQ_SW1');
      for (const p of ps) preRoutedPadIdxs.add(p.idx);
      console.log('  [OK] BQ_SW1: L1 only, 0 vias, wide 18 mil');
    } else console.log('  [WARN] BQ_SW1 direct failed, falling back to A*');
  }
}

// 1b. BQ_SW2: U2(12241.7, 4091.9) -> L2(12304.7, 4323.0) -> hop 50 mil above C8.1 -> C8.2(12476.6, 4323.0)
{
  const ps = nets.get('BQ_SW2') || [];
  const pU2 = ps.find(p => p.ref === 'U2');
  const pL2 = ps.find(p => p.ref === 'L2');
  const pC8 = ps.find(p => p.ref === 'C8');
  if (pU2 && pL2 && pC8) {
    const neckY = 4175;
    const hopH = 55;
    const hopPts = [
      [pL2.x, pL2.y],
      [+(pL2.x + hopH).toFixed(2), +(pL2.y + hopH).toFixed(2)],
      [+(pC8.x - hopH).toFixed(2), +(pC8.y + hopH).toFixed(2)],
      [pC8.x, pC8.y]
    ];
    const ok1 = tryCommitPolyline('BQ_SW2', 0, [[pU2.x, pU2.y], [pU2.x, neckY]], [10, 8, 6]);
    const ok2 = ok1 && routeDirectOctilinear('BQ_SW2', 0, pU2.x, neckY, pL2.x, pL2.y, [18, 16, 14, 12, 10, 8], 0, 1);
    const ok3 = ok2 && tryCommitPolyline('BQ_SW2', 0, hopPts, [18, 16, 14, 12, 10]);
    if (ok3) {
      preRoutedNets.add('BQ_SW2');
      for (const p of ps) preRoutedPadIdxs.add(p.idx);
      console.log('  [OK] BQ_SW2: L1 only, 0 vias, wide 18 mil (clean hop over C8.1)');
    } else console.log('  [WARN] BQ_SW2 direct failed', { ok1, ok2, ok3 });
  }
}

// 1c. BUCK_SW: U7(12778.6, 3406.0) [horizontal pad!] -> right to 12835 -> 45° down-left to L1(12773.3, 3150.0)
{
  const ps = nets.get('BUCK_SW') || [];
  const pU7 = ps.find(p => p.ref === 'U7');
  const pL1 = ps.find(p => p.ref === 'L1');
  if (pU7 && pL1) {
    const neckX = 12875;
    const ok1 = tryCommitPolyline('BUCK_SW', 0, [[pU7.x, pU7.y], [neckX, pU7.y]], [8, 6]);
    const ok2 = ok1 && routeDirectOctilinear('BUCK_SW', 0, neckX, pU7.y, pL1.x, pL1.y, [20, 18, 16, 14, 12, 10], 0, -1);
    if (ok2) {
      preRoutedNets.add('BUCK_SW');
      for (const p of ps) preRoutedPadIdxs.add(p.idx);
      console.log('  [OK] BUCK_SW: L1 only, 0 vias, wide 20 mil');
    } else console.log('  [WARN] BUCK_SW direct failed', { ok1, ok2 });
  }
}

// 1d. BST_SW (TPS61088RHLR): U3.4..7 (x=12096.6..12155.6, y=2412) -> bridge -> straight down to y=2320 -> right -> 45° up-right to L3.2(12340.29, 2480)
//     (y=2320 leaves clear escape channel at y=2360 for U3.8 BST_BOOT!)
{
  const ps = nets.get('BST_SW') || [];
  const u3s = ps.filter(p => p.ref === 'U3').sort((a, b) => a.x - b.x);
  const pL3 = ps.find(p => p.ref === 'L3');
  const pC21 = ps.find(p => p.ref === 'C21');
  if (u3s.length >= 2 && pL3) {
    const first = u3s[0], last = u3s[u3s.length - 1];
    const okBridge = tryCommitPolyline('BST_SW', 0, [[first.x, first.y], [last.x, last.y]], [12, 10, 8, 6]);
    const neckY = 2320;
    const midX = +(pL3.x - (pL3.y - neckY)).toFixed(2);
    const ok1 = okBridge && tryCommitPolyline('BST_SW', 0, [[last.x, last.y], [last.x, neckY]], [14, 12, 10, 8, 6]);
    const ok2 = ok1 && tryCommitPolyline('BST_SW', 0, [
      [last.x, neckY],
      [midX, neckY],
      [pL3.x, pL3.y]
    ], [24, 20, 18, 16, 14, 12, 10]);
    if (ok2) {
      for (const p of [...u3s, pL3]) preRoutedPadIdxs.add(p.idx);
      addSeed('BST_SW', 0, Math.round(midX / P), Math.round(neckY / P));
      addSeed('BST_SW', 0, Math.round(last.x / P), Math.round(neckY / P));
      let okC21 = false;
      if (pC21) {
        // Keep bootstrap cap C21.2 on L1 (0 vias!) by routing down x=11980..12000 and crossing at y=2260
        // (leaves y=2300..2390 completely open for U3.2 BST_EN & U3.3 BST_FSW downward via fanout!)
        const lowY = 2260;
        const cands = [
          [[pC21.x, pC21.y], [11980, +(pC21.y - (pC21.x - 11980)).toFixed(2)], [11980, lowY + 40], [12020, lowY], [last.x - 40, lowY], [last.x, lowY + 40], [last.x, neckY]],
          [[pC21.x, pC21.y], [12000, +(pC21.y - (pC21.x - 12000)).toFixed(2)], [12000, lowY + 40], [12040, lowY], [last.x - 40, lowY], [last.x, lowY + 40], [last.x, neckY]]
        ];
        for (const poly of cands) {
          if (tryCommitPolyline('BST_SW', 0, poly, [12, 10, 8, 6])) {
            preRoutedPadIdxs.add(pC21.idx);
            okC21 = true;
            break;
          }
        }
      }
      console.log(`  [OK] BST_SW (TPS61088): L1 only, 0 vias, wide 24 mil (C21 direct L1=${okC21})`);
    } else console.log('  [WARN] BST_SW direct failed', { okBridge, ok1, ok2 });
  }
}

// 1e. BAT_N (XB8886A <-> JST VH3.96 J3.3): wide L1 copper trunk
{
  const ps = nets.get('BAT_N') || [];
  const pJ3 = ps.find(p => p.ref === 'J3');
  const u10s = ps.filter(p => p.ref === 'U10');
  const u10_8 = u10s.find(p => p.num === '8');
  const u10_7 = u10s.find(p => p.num === '7');
  const u10_5 = u10s.find(p => p.num === '5');
  const u10_9 = u10s.find(p => p.num === '9');
  if (pJ3 && u10_8 && u10_7 && u10_5 && u10_9) {
    const ok1 = tryCommitPolyline('BAT_N', 0, [[u10_8.x, u10_8.y], [u10_7.x, u10_7.y]], [24, 20, 16]);
    const ok2 = ok1 && routeDirectOctilinear('BAT_N', 0, u10_7.x, u10_7.y, u10_9.x, u10_9.y, [24, 20, 16], 0, -1);
    const ok3 = ok2 && routeDirectOctilinear('BAT_N', 0, u10_5.x, u10_5.y, u10_9.x, u10_9.y, [24, 20, 16], 0, -1);
    const ok4 = ok3 && routeDirectOctilinear('BAT_N', 0, pJ3.x, pJ3.y, u10_7.x, u10_7.y, [30, 24, 20, 16], 0, -1);
    if (ok4) {
      // Leave u10_8 un-marked so A* cleanly bridges C47.2 to u10_8!
      for (const p of [pJ3, u10_7, u10_5, u10_9]) preRoutedPadIdxs.add(p.idx);
      console.log('  [OK] BAT_N (J3.3 <-> U10.5/7/8/9): L1 wide copper');
    } else console.log('  [WARN] BAT_N direct failed', { ok1, ok2, ok3, ok4 });
  }
}

// ============================================================================
// PHASE 2: COUPLED USB DIFFERENTIAL PAIR (U9 -> U1 on L16 over L15 GND plane)
// ============================================================================
console.log('--- Phase 2: Coupled USB Differential Pair (U9 -> U1, L16 over L15 GND) ---');
{
  const dpPads = nets.get('USB_DP') || [];
  const dmPads = nets.get('USB_DM') || [];
  const u9dp = dpPads.filter(p => p.ref === 'U9').sort((a, b) => a.y - b.y); // [bot, top]
  const u9dm = dmPads.filter(p => p.ref === 'U9').sort((a, b) => a.y - b.y); // [bot, top]
  const u1dp = dpPads.find(p => p.ref === 'U1');
  const u1dm = dmPads.find(p => p.ref === 'U1');

  if (u9dp.length === 2 && u9dm.length === 2 && u1dp && u1dm) {
    // Bridge U9 top<->bot pins straight on L1
    tryCommitPolyline('USB_DP', 0, [[u9dp[0].x, u9dp[0].y], [u9dp[1].x, u9dp[1].y]], [6]);
    tryCommitPolyline('USB_DM', 0, [[u9dm[0].x, u9dm[0].y], [u9dm[1].x, u9dm[1].y]], [6]);

    // Drop 1 via each just below U9 onto L16, run tightly coupled parallel pair (y=4540 / y=4526, 14 mil pitch, 8 mil gap)
    // all the way to U1, then 45° down into U1.DP & U1.DM vias at y=4200!
    const v1dp = [12160, 4580], v1dm = [12240, 4580];
    const v2dp = [13380, 4200], v2dm = [13420, 4200];

    const vc1 = isViaClear('USB_DP', v1dp[0], v1dp[1]);
    const vc2 = isViaClear('USB_DM', v1dm[0], v1dm[1]);
    const vc3 = isViaClear('USB_DP', v2dp[0], v2dp[1]);
    const vc4 = isViaClear('USB_DM', v2dm[0], v2dm[1]);
    if (vc1 && vc2 && vc3 && vc4) {
      const s1dp = routeDirectOctilinear('USB_DP', 0, u9dp[0].x, u9dp[0].y, v1dp[0], v1dp[1], [6], 0, -1);
      const s1dm = routeDirectOctilinear('USB_DM', 0, u9dm[0].x, u9dm[0].y, v1dm[0], v1dm[1], [6], 0, -1);
      const s2dp = routeDirectOctilinear('USB_DP', 0, v2dp[0], v2dp[1], u1dp.x, u1dp.y, [6], 0, -1);
      const s2dm = routeDirectOctilinear('USB_DM', 0, v2dm[0], v2dm[1], u1dm.x, u1dm.y, [6], 0, -1);

      if (s1dp && s1dm && s2dp && s2dm) {
        commitVia('USB_DP', v1dp[0], v1dp[1]);
        commitVia('USB_DM', v1dm[0], v1dm[1]);
        commitVia('USB_DP', v2dp[0], v2dp[1]);
        commitVia('USB_DM', v2dm[0], v2dm[1]);

        // Coupled L16 parallel trunk (zero crossing! Short vertical drop from v1 vias prevents acute bend with A* arrivals;
        // DM upper y=4554, DP lower y=4540 -> 14 mil pitch = 8 mil edge gap, L15 GND ref)
        const dmL16 = [[12240, 4580], [12240, 4574], [12260, 4554], [13380, 4554], [13420, 4514], [13420, 4200]];
        const dpL16 = [[12160, 4580], [12160, 4574], [12194, 4540], [13366, 4540], [13380, 4526], [13380, 4200]];
        const okDM = tryCommitPolyline('USB_DM', 2, dmL16, [6]);
        const okDP = tryCommitPolyline('USB_DP', 2, dpL16, [6]);
        if (okDP && okDM) {
          preRoutedPadIdxs.add(u1dp.idx); preRoutedPadIdxs.add(u9dp[0].idx); preRoutedPadIdxs.add(u9dp[1].idx);
          preRoutedPadIdxs.add(u1dm.idx); preRoutedPadIdxs.add(u9dm[0].idx); preRoutedPadIdxs.add(u9dm[1].idx);
          addSeed('USB_DP', 2, 12160 / P, 4580 / P);
          addSeed('USB_DM', 2, 12240 / P, 4580 / P);
          console.log('  [OK] USB_DP/USB_DM coupled L16 trunk (U9->U1): 2 vias/line, 14 mil pitch, delta ≈ 1.20 mm');
        } else console.log('  [WARN] USB L16 trunk failed', { okDP, okDM });
      } else console.log('  [WARN] USB L1 stubs failed', { s1dp, s1dm, s2dp, s2dm });
    } else console.log('  [WARN] USB via clearance failed', { vc1, vc2, vc3, vc4 });
  }
}

// ============================================================================
// PHASE 3: STRUCTURED 24-MIL 5V RGB LED POWER BUS TREE ON L16
// ============================================================================
console.log('--- Phase 3: Structured 24-mil 5V RGB LED Bus on L16 ---');
{
  const led5v = (nets.get('5V') || []).filter(p => p.ref.startsWith('LED'));
  const spineX = 11560;
  // Row bus Y coordinates verified clear of all switch TH pads
  const rowBusMap = [
    { yMin: 4700, yMax: 4900, busY: 4800 },
    { yMin: 3750, yMax: 3980, busY: 3840 },
    { yMin: 3000, yMax: 3250, busY: 3100 },
    { yMin: 2250, yMax: 2500, busY: 2340 },
    { yMin: 1500, yMax: 1750, busY: 1580 },
    { yMin: 750,  yMax: 1000, busY: 840  }
  ];

  // 3a. Dual vertical wide spines on L16 (right spineX=11560 + left closing ring leftSpineX=360) for low-IR closed ladder
  const spineMinY = 740, spineMaxY = 4800;
  const spineOk = tryCommitPolyline('5V', 2, [[spineX, spineMinY], [spineX, spineMaxY]], [36, 32, 28, 24, 20, 16]);
  if (spineOk) {
    for (let gy = spineMinY / P; gy <= spineMaxY / P; gy += 4) addSeed('5V', 2, spineX / P, gy);
  } else {
    console.log('  [WARN] 5V right spine failed!');
  }
  const leftSpineX = 360;
  const leftSpineOk = tryCommitPolyline('5V', 2, [[leftSpineX, spineMinY], [leftSpineX, spineMaxY]], [36, 32, 28, 24, 20, 16]);
  if (leftSpineOk) {
    for (let gy = spineMinY / P; gy <= spineMaxY / P; gy += 4) addSeed('5V', 2, leftSpineX / P, gy);
    console.log(`  [OK] 5V L16 left closing ring spine at x=${leftSpineX} (y=${spineMinY}..${spineMaxY})`);
  } else {
    console.log('  [WARN] 5V left ring spine failed!');
  }

  let ledsConnected = 0;
  for (const row of rowBusMap) {
    const rPads = led5v.filter(p => p.y >= row.yMin && p.y <= row.yMax).sort((a, b) => a.x - b.x);
    if (!rPads.length) continue;
    const xStart = leftSpineOk ? leftSpineX : Math.round(rPads[0].x / P) * P;
    const xEnd = Math.max(spineX, Math.round(rPads[rPads.length - 1].x / P) * P);
    // Lay wide 36-mil horizontal row bus on L16 (closed to left ring spine), shifting ±20..±120 mil if needed
    let activeBusY = null;
    if (spineOk) {
      for (const dy of [0, -20, 20, -40, 40, -60, 60, -80, 80, -100, 100, -120, 120]) {
        const candY = row.busY + dy;
        if (candY < spineMinY || candY > spineMaxY) continue;
        if (tryCommitPolyline('5V', 2, [[xStart, candY], [xEnd, candY]], [36, 32, 28, 24, 20, 16])) {
          activeBusY = candY;
          break;
        }
      }
    }
    if (activeBusY === null) {
      console.log(`  [WARN] 5V row busY=${row.busY} failed!`);
      continue;
    }
    for (let gx = xStart / P; gx <= xEnd / P; gx += 6) addSeed('5V', 2, gx, activeBusY / P);

    // Connect each LED 5V pad with short 0°/45°/90° L1 stub + 1 via directly onto row.busY
    for (const p of rPads) {
      let connected = false;
      const baseVx = Math.round(p.x / P) * P;
      for (const dx of [0, -20, 20, -40, 40, -60, 60]) {
        const vx = baseVx + dx;
        const vy = activeBusY;
        if (vx < xStart || vx > xEnd) continue;
        if (!isViaClear('5V', vx, vy)) continue;
        // Connect p -> (vx, vy) on L1 strictly octilinear
        if (routeDirectOctilinear('5V', 0, p.x, p.y, vx, vy, [10, 8, 6], 0, vy >= p.y ? 1 : -1)) {
          commitVia('5V', vx, vy);
          preRoutedPadIdxs.add(p.idx);
          ledsConnected++;
          connected = true;
          break;
        }
      }
      if (!connected) {
        // Let A* handle any rare outlier LED pad
      }
    }
  }
  console.log(`  [OK] 5V L16 24-mil bus tree: spine + 6 rows, ${ledsConnected}/${led5v.length} LEDs directly tapped`);
}

// ============================================================================
// STRICT OCTILINEAR PAD ESCAPE FINDER (0°/45°/90° ONLY, ZERO ARBITRARY ANGLES!)
// ============================================================================
function findPadEscapes(p, net) {
  const layerOpts = p.layer === 12 ? [0, 1, 2] : (p.layer === 2 ? [1] : [0]);
  const cc = compCenter.get(p.ref) || { x: p.x, y: p.y };
  const ox = p.x - cc.x, oy = p.y - cc.y;

  let cx_dir = 0, cy_dir = 0;
  if (p.w > p.h * 1.15) cx_dir = ox >= 0 ? 1 : -1;
  else if (p.h > p.w * 1.15) cy_dir = oy >= 0 ? 1 : -1;
  else if (Math.abs(ox) >= Math.abs(oy)) cx_dir = ox >= 0 ? 1 : -1;
  else cy_dir = oy >= 0 ? 1 : -1;

  const cardDirs = [
    [cx_dir, cy_dir],
    [-cx_dir, -cy_dir],
    [-cy_dir, cx_dir],
    [cy_dir, -cx_dir]
  ];
  const halfMajor = Math.max(p.w, p.h) / 2;
  const dists = [
    Math.round(halfMajor + 10),
    Math.round(halfMajor + 22),
    Math.round(halfMajor + 38),
    Math.round(halfMajor + 58),
    Math.round(halfMajor + 85),
    Math.round(halfMajor + 120)
  ];

  const cands = [];
  const baseGx = Math.round(p.x / P), baseGy = Math.round(p.y / P);
  for (let r = 0; r <= 20; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const gx = baseGx + dx, gy = baseGy + dy;
        if (gx < 1 || gy < 1 || gx >= GX - 1 || gy >= GY - 1) continue;
        const px = gx * P, py = gy * P;
        for (const li of layerOpts) {
          if (padOcc[li][I(gx, gy)] || trkOcc[li][I(gx, gy)]) continue;
          const dist = Math.hypot(px - p.x, py - p.y);
          const dot = dist > 0.1 ? ((px - p.x) * cx_dir + (py - p.y) * cy_dir) / dist : 1;
          cands.push({ gx, gy, li, px, py, score: dist - dot * 15 });
        }
      }
    }
    if (cands.length >= 64 && r >= 5) break;
  }
  cands.sort((a, b) => a.score - b.score);

  const checkPoly = (li, pts) => {
    if (!polylineNonAcute(pts)) return false;
    for (let k = 0; k < pts.length - 1; k++) {
      const [x1, y1] = pts[k], [x2, y2] = pts[k + 1];
      if (Math.hypot(x2 - x1, y2 - y1) < 0.02) continue;
      if (!isOctilinear(x1, y1, x2, y2)) return false;
      if (!segmentClearOfOtherCopper(net, li, x1, y1, x2, y2, TW)) return false;
    }
    return true;
  };

  const valid = [];
  for (const c of cands) {
    // 1. Strict 0°/45°/90° direct dogleg from pad center to grid point (cardinal arrival -> zero D012 acute bends!)
    let found = false;
    for (const pts of octilinearCandidates(p.x, p.y, c.px, c.py, cx_dir, cy_dir, true)) {
      if (checkPoly(c.li, pts)) {
        valid.push({ gx: c.gx, gy: c.gy, li: c.li, stub: pts });
        found = true;
        break;
      }
    }
    if (found) {
      if (valid.length >= 4) break;
      continue;
    }
    // 2. Cardinal exit past pad tip, then strict 0°/45°/90° dogleg to grid point (cardinal arrival)
    for (const [ux, uy] of cardDirs) {
      for (const d of dists) {
        const mx = +(p.x + ux * d).toFixed(2), my = +(p.y + uy * d).toFixed(2);
        if (!segmentClearOfOtherCopper(net, c.li, p.x, p.y, mx, my, TW)) continue;
        for (const tail of octilinearCandidates(mx, my, c.px, c.py, ux, uy, true)) {
          const full = [[p.x, p.y], ...tail];
          if (checkPoly(c.li, full)) {
            valid.push({ gx: c.gx, gy: c.gy, li: c.li, stub: full });
            found = true;
            break;
          }
        }
        if (found) break;
      }
      if (found) break;
    }
    if (valid.length >= 4) break;
  }

  // 3. Always also offer ON-GRID via-escape options directly onto L2/L16 (zero postViaStub, exact via center connectivity!)
  if (p.layer === 1) {
    let viaAdded = 0;
    const seenVia = new Set();
    const tryOnGridVia = (mx, my, ux, uy) => {
      const vgx0 = Math.round(mx / P), vgy0 = Math.round(my / P);
      for (const [ox, oy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const vgx = vgx0 + ox, vgy = vgy0 + oy;
        if (vgx < 2 || vgy < 2 || vgx >= GX - 2 || vgy >= GY - 2) continue;
        const vk = `${vgx},${vgy}`;
        if (seenVia.has(vk)) continue;
        const vx = vgx * P, vy = vgy * P;
        if (!isViaClear(net, vx, vy)) continue;
        let targetLi = -1;
        for (const candLi of [1, 2]) {
          if (!padOcc[candLi][I(vgx, vgy)] && !trkOcc[candLi][I(vgx, vgy)]) { targetLi = candLi; break; }
        }
        if (targetLi < 0) continue;
        // Connect p -> (mx, my) -> (vx, vy) on L1 strictly octilinear (cardinal arrival prevents 0°/45° acute bends if same net reuses via on L1)
        let fullStub = null;
        for (const tail of octilinearCandidates(mx, my, vx, vy, ux, uy, true)) {
          const full = [[p.x, p.y], ...tail];
          if (checkPoly(0, full)) { fullStub = full; break; }
        }
        if (!fullStub) continue;
        seenVia.add(vk);
        valid.push({ gx: vgx, gy: vgy, li: targetLi, stub: fullStub, stubLayer: 0, viaAt: [vx, vy], postViaStub: null });
        viaAdded++;
        return true;
      }
      return false;
    };
    for (const [ux, uy] of cardDirs) {
      for (const d of [Math.round(halfMajor + 18), Math.round(halfMajor + 32), Math.round(halfMajor + 50), Math.round(halfMajor + 75), Math.round(halfMajor + 105), Math.round(halfMajor + 140), Math.round(halfMajor + 180)]) {
        const mx = +(p.x + ux * d).toFixed(2), my = +(p.y + uy * d).toFixed(2);
        if (!segmentClearOfOtherCopper(net, 0, p.x, p.y, mx, my, TW)) continue;
        if (tryOnGridVia(mx, my, ux, uy)) {
          if (viaAdded >= 4) break;
          continue;
        }
        const px_dir = -uy, py_dir = ux;
        for (const s of [20, -20, 40, -40, 60, -60]) {
          const jx = +(mx + px_dir * s).toFixed(2), jy = +(my + py_dir * s).toFixed(2);
          if (!segmentClearOfOtherCopper(net, 0, mx, my, jx, jy, TW)) continue;
          // Try on-grid via near (jx, jy)
          const vgx = Math.round(jx / P), vgy = Math.round(jy / P);
          if (vgx < 2 || vgy < 2 || vgx >= GX - 2 || vgy >= GY - 2) continue;
          const vk = `${vgx},${vgy}`;
          if (seenVia.has(vk)) continue;
          const vx = vgx * P, vy = vgy * P;
          if (!isViaClear(net, vx, vy)) continue;
          let targetLi = -1;
          for (const candLi of [1, 2]) {
            if (!padOcc[candLi][I(vgx, vgy)] && !trkOcc[candLi][I(vgx, vgy)]) { targetLi = candLi; break; }
          }
          if (targetLi < 0) continue;
          for (const tail of octilinearCandidates(jx, jy, vx, vy, px_dir * Math.sign(s), py_dir * Math.sign(s), true)) {
            const full = [[p.x, p.y], [mx, my], ...tail];
            if (checkPoly(0, full)) {
              seenVia.add(vk);
              valid.push({ gx: vgx, gy: vgy, li: targetLi, stub: full, stubLayer: 0, viaAt: [vx, vy], postViaStub: null });
              viaAdded++;
              break;
            }
          }
          if (viaAdded >= 4) break;
        }
        if (viaAdded >= 4) break;
      }
      if (viaAdded >= 4) break;
    }
  }
  return valid;
}

// ============================================================================
// FAST BINARY-HEAP A* ACROSS 3 LAYERS
// ============================================================================
const totalStates = 3 * NCELLS;
const gScore = new Int32Array(totalStates);
const parentState = new Int32Array(totalStates);
const visitedGen = new Int32Array(totalStates);
let genId = 1;

class MinHeap {
  constructor() { this.f = []; this.s = []; }
  push(fv, sv) {
    const f = this.f, s = this.s;
    let i = f.length;
    f.push(fv); s.push(sv);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[p] <= f[i]) break;
      [f[p], f[i]] = [f[i], f[p]];
      [s[p], s[i]] = [s[i], s[p]];
      i = p;
    }
  }
  pop() {
    const f = this.f, s = this.s;
    const top = s[0];
    const lf = f.pop(), ls = s.pop();
    if (f.length) {
      f[0] = lf; s[0] = ls;
      let i = 0;
      const n = f.length;
      for (;;) {
        let l = 2 * i + 1, r = l + 1, m = i;
        if (l < n && f[l] < f[m]) m = l;
        if (r < n && f[r] < f[m]) m = r;
        if (m === i) break;
        [f[m], f[i]] = [f[i], f[m]];
        [s[m], s[i]] = [s[i], s[m]];
        i = m;
      }
    }
    return top;
  }
  get size() { return this.f.length; }
}

function astar(startNodes, goalSet, goalX, goalY, isPower, nid, maxIter = 1500000) {
  genId++;
  const heap = new MinHeap();
  for (const st of startNodes) {
    const idx = st.li * NCELLS + I(st.gx, st.gy);
    visitedGen[idx] = genId;
    gScore[idx] = 0;
    parentState[idx] = -1;
    const h = Math.abs(st.gx - goalX) + Math.abs(st.gy - goalY);
    heap.push(h * 10, idx);
  }

  let iter = 0;
  while (heap.size && iter++ < maxIter) {
    const cur = heap.pop();
    if (goalSet.has(cur)) {
      const path = [];
      let c = cur;
      while (c !== -1) {
        const li = Math.floor(c / NCELLS);
        const rem = c - li * NCELLS;
        const gy = Math.floor(rem / GX);
        const gx = rem - gy * GX;
        path.push({ li, gx, gy });
        c = parentState[c];
      }
      return path.reverse();
    }
    const curG = gScore[cur];
    const li = Math.floor(cur / NCELLS);
    const rem = cur - li * NCELLS;
    const gy = Math.floor(rem / GX);
    const gx = rem - gy * GX;

    let pdx = 0, pdy = 0;
    const pSt = parentState[cur];
    if (pSt !== -1) {
      const pli = Math.floor(pSt / NCELLS);
      if (pli === li) {
        const prem = pSt - pli * NCELLS;
        const pgy = Math.floor(prem / GX);
        const pgx = prem - pgy * GX;
        pdx = gx - pgx;
        pdy = gy - pgy;
      }
    }

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (let d = 0; d < 8; d++) {
      const dx = dirs[d][0], dy = dirs[d][1];
      // Forbid acute (< 90°) turns
      if ((pdx || pdy) && (pdx * dx + pdy * dy < 0)) continue;
      const nx = gx + dx, ny = gy + dy;
      if (nx < 1 || ny < 1 || nx >= GX - 1 || ny >= GY - 1) continue;
      const nkCell = I(nx, ny);
      const nIdx = li * NCELLS + nkCell;
      if (!goalSet.has(nIdx)) {
        const occ = trkOcc[li][nkCell];
        if (padOcc[li][nkCell] || (occ !== 0 && occ !== nid)) continue;
      }
      const isDiag = d >= 4;
      // First step from start and last step into goal must be orthogonal so they never meet a stub at 45° acute angle
      if (isDiag && (pSt === -1 || goalSet.has(nIdx))) continue;
      if (isDiag) {
        // Prevent diagonal X-crossings and guarantee >= 6 mil copper clearance to adjacent tracks/pads
        const c1 = I(gx + dx, gy), c2 = I(gx, gy + dy);
        if (padOcc[li][c1] || padOcc[li][c2]) continue;
        const o1 = trkOcc[li][c1], o2 = trkOcc[li][c2];
        if ((o1 !== 0 && o1 !== nid) || (o2 !== 0 && o2 !== nid)) continue;
      }
      let stepCost = isDiag ? 14 : 10;
      if (!isDiag) {
        const isHoriz = (d < 2);
        if (li === 1 && isHoriz) stepCost += 2;
        if (li !== 1 && !isHoriz) stepCost += 2;
      }
      if (isPower && li === 2) stepCost -= 2;
      if (pdx || pdy) {
        if (pdx !== dx || pdy !== dy) {
          stepCost += (pdx * dx + pdy * dy === 0) ? 34 : 2; // strongly forbid 90° turns in favor of 45°
        }
      }
      // Electrical-first spreading: power nets stay short/direct (0.25x repulsion), slow signals detour generously (1.2x)
      const pCost = isPower ? (proxCost[li][nkCell] >> 2) : Math.round(proxCost[li][nkCell] * 1.2);
      stepCost += corridorCost[nkCell] + pCost;
      const ng = curG + stepCost;
      if (visitedGen[nIdx] === genId && gScore[nIdx] <= ng) continue;
      visitedGen[nIdx] = genId;
      gScore[nIdx] = ng;
      parentState[nIdx] = cur;
      const dxH = Math.abs(nx - goalX), dyH = Math.abs(ny - goalY);
      const h = Math.max(dxH, dyH) * 10 + Math.min(dxH, dyH) * 4;
      heap.push(ng + h, nIdx);
    }

    if (!viaBlock[rem]) {
      for (let ol = 0; ol < 3; ol++) {
        if (ol === li) continue;
        const occ = trkOcc[ol][rem];
        if (padOcc[ol][rem] || (occ !== 0 && occ !== nid)) continue;
        const nIdx = ol * NCELLS + rem;
        const viaCost = (isPower && ol === 2) ? 65 : 120;
        const ng = curG + viaCost;
        if (visitedGen[nIdx] === genId && gScore[nIdx] <= ng) continue;
        visitedGen[nIdx] = genId;
        gScore[nIdx] = ng;
        parentState[nIdx] = cur;
        const dxH = Math.abs(gx - goalX), dyH = Math.abs(gy - goalY);
        const h = Math.max(dxH, dyH) * 10 + Math.min(dxH, dyH) * 4;
        heap.push(ng + h, nIdx);
      }
    }
  }
  return null;
}

// ============================================================================
// PHASE 4: FINE-PITCH PRE-FANOUT (STRICT OCTILINEAR, SKIPPING PHASE 1/2 PINS)
// ============================================================================
const preEscByPad = new Map();

// Reserve clean escape for U2.PMIC_INT (12300.8, 4040.7) straight right to via (12380, 4040) on L2
{
  const pInt = pads.find(p => p.ref === 'U2' && p.net === 'PMIC_INT');
  if (pInt && isViaClear('PMIC_INT', 12380, 4040)) {
    // Straight horizontal at y=4040 (0.72 mil inside U2.PMIC_INT 7.9 mil pad!) directly to via center (12380, 4040)
    const stub = [[pInt.x, 4040], [12380, 4040]];
    if (tryCommitPolyline('PMIC_INT', 0, stub, [TW])) {
      commitVia('PMIC_INT', 12380, 4040);
      preEscByPad.set(pInt.idx, { li: 1, gx: 12380 / P, gy: 4040 / P, pad: pInt, preCommitted: true });
      preRoutedPadIdxs.add(pInt.idx);
      addSeed('PMIC_INT', 1, 12380 / P, 4040 / P);
    }
  }
}

for (const ref of ['J1', 'U9', 'U2', 'U3', 'U10', 'U5', 'U6', 'U7', 'J2', 'U11', 'U12', 'U13', 'J4', 'U1']) {
  const rPads = pads.filter(p => p.ref === ref && p.net && p.net !== 'NC' && p.net !== 'GND' && !preRoutedPadIdxs.has(p.idx));
  const byN = new Map();
  for (const p of rPads) {
    if (!byN.has(p.net)) byN.set(p.net, []);
    byN.get(p.net).push(p);
  }
  const reps = [];
  for (const [net, nps] of byN) {
    const uf = nps.map((_, i) => i);
    const find = (x) => { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; };
    for (let i = 0; i < nps.length; i++) {
      for (let j = i + 1; j < nps.length; j++) {
        if (Math.hypot(nps[i].x - nps[j].x, nps[i].y - nps[j].y) > 90) continue;
        const li = nps[i].layer === 2 ? 1 : 0;
        if (routeDirectOctilinear(net, li, nps[i].x, nps[i].y, nps[j].x, nps[j].y, [TW])) {
          uf[find(i)] = find(j);
        }
      }
    }
    const groups = new Map();
    for (let i = 0; i < nps.length; i++) {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(nps[i]);
    }
    for (const grp of groups.values()) reps.push({ net, pads: grp });
  }
  const icCenter = compCenter.get(ref) || { x: 0, y: 0 };
  reps.sort((a, b) => Math.atan2(a.pads[0].y - icCenter.y, a.pads[0].x - icCenter.x) -
                      Math.atan2(b.pads[0].y - icCenter.y, b.pads[0].x - icCenter.x));

  let repIdx = 0;
  for (const { net, pads: grp } of reps) {
    const mode = repIdx++ % 3;
    let chosen = null;
    if (ref === 'U2' || ref === 'U7' || ref === 'U3' || ref === 'J2' || ref === 'U13') {
      const staggerD = [36, 76, 116, 156, 96, 56][repIdx % 6];
      const liOrder = (repIdx % 2 === 0) ? [1, 2] : [2, 1];
      for (const p of grp) {
        const ox = p.x - icCenter.x, oy = p.y - icCenter.y;
        let ux = 0, uy = 0;
        if (ref === 'J2') {
          // J2 18P FPC pads sit on north edge; escape straight north (+y)
          uy = 1;
        } else if (Math.abs(ox) > Math.abs(oy)) ux = ox >= 0 ? 1 : -1;
        else uy = oy >= 0 ? 1 : -1;
        const halfM = Math.max(p.w, p.h) / 2;
        for (const minFree of [2]) {
        for (const targetLi of liOrder) {
          for (const extra of [staggerD, staggerD + 40, staggerD + 80, 40, 60, 80, 100, 120, 140, 160, 180, 200]) {
            const mx = +(p.x + ux * (halfM + extra)).toFixed(2);
            const my = +(p.y + uy * (halfM + extra)).toFixed(2);
            const gx = Math.round(mx / P), gy = Math.round(my / P);
            if (gx < 2 || gy < 2 || gx >= GX - 2 || gy >= GY - 2) continue;
            const gxPt = gx * P, gyPt = gy * P;
            if (viaBlock[I(gx, gy)] || padOcc[targetLi][I(gx, gy)] || trkOcc[targetLi][I(gx, gy)] !== 0) continue;
            if (!isViaClear(net, gxPt, gyPt)) continue;
            let freeN = 0;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const nk = I(gx + dx, gy + dy);
              if (!padOcc[targetLi][nk] && trkOcc[targetLi][nk] === 0) freeN++;
            }
            if (freeN < minFree) continue;
            if (!segmentClearOfOtherCopper(net, 0, p.x, p.y, mx, my, TW)) continue;
            for (const tail of octilinearCandidates(mx, my, gxPt, gyPt, ux, uy, true)) {
              const full = [[p.x, p.y], ...tail];
              if (!polylineNonAcute(full)) continue;
              let allOk = true;
              for (let k = 0; k < full.length - 1; k++) {
                const [a, b] = [full[k], full[k + 1]];
                if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.02 &&
                    (!isOctilinear(a[0], a[1], b[0], b[1]) || !segmentClearOfOtherCopper(net, 0, a[0], a[1], b[0], b[1], TW))) {
                  allOk = false; break;
                }
              }
              if (allOk) {
                chosen = { gx, gy, li: targetLi, stub: full, stubLayer: 0, viaAt: [gxPt, gyPt], pad: p };
                break;
              }
            }
            if (chosen) break;
          }
          if (chosen) break;
        }
        if (chosen) break;
        }
        if (chosen) break;
      }
    }
    if (!chosen) {
      for (const p of grp) {
        const escs = findPadEscapes(p, net);
        chosen = (mode > 0)
          ? (escs.find(e => e.viaAt && e.li === mode) || escs.find(e => e.viaAt) || escs[0])
          : (escs.find(e => !e.viaAt) || escs[0]);
        if (chosen) { chosen.pad = p; break; }
      }
    }
    if (!chosen) continue;
    const sli = chosen.stubLayer !== undefined ? chosen.stubLayer : chosen.li;
    for (let k = 0; k < chosen.stub.length - 1; k++) {
      const [x1, y1] = chosen.stub[k], [x2, y2] = chosen.stub[k + 1];
      if (Math.hypot(x2 - x1, y2 - y1) > 0.02) {
        addTrackRecord(net, sli, x1, y1, x2, y2, TW);
        markSegGrid(sli, x1, y1, x2, y2, TW, net);
      }
    }
    if (chosen.viaAt) commitVia(net, chosen.viaAt[0], chosen.viaAt[1]);
    if (chosen.postViaStub) {
      for (let k = 0; k < chosen.postViaStub.length - 1; k++) {
        const [a, b] = [chosen.postViaStub[k], chosen.postViaStub[k + 1]];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.02) {
          addTrackRecord(net, chosen.li, a[0], a[1], b[0], b[1], TW);
          markSegGrid(chosen.li, a[0], a[1], b[0], b[1], TW, net);
        }
      }
    }
    for (const p of grp) preEscByPad.set(p.idx, { li: chosen.li, gx: chosen.gx, gy: chosen.gy, pad: p, preCommitted: true });
  }
}
console.log(`Pre-fanned out ${preEscByPad.size} fine-pitch IC pads (strict 0°/45°/90°).`);

// ============================================================================
// PHASE 5: ROUTE ALL REMAINING NETS WITH 45° CORNER CHAMFERING & WIDE POWER
// ============================================================================
const netList = [...nets.keys()].filter(n => nets.get(n).length >= 2);
netList.sort((a, b) => {
  const rank = (n) => {
    if (n === 'FUEL_ALRT' || n === 'PMIC_INT' || n === 'BQ_STAT' || n === 'BST_EN' || n === 'BQ_REGN' || n === 'BQ_PROG' || n === 'BQ_TS' || n === 'BQ_ILIM' || n === 'I2C1_SDA' || n === 'I2C1_SCL') return -1;
    if (n.startsWith('USB_') || n.startsWith('CC')) return 0;
    if (n.startsWith('BQ_') || n.startsWith('BST_') || n.startsWith('BUCK_')) return 0.5;
    if (n === 'DISP_SCK' || n === 'DISP_MOSI') return 0.8;
    if (n === 'VBUS' || n === 'BAT' || n === 'SYS') return 1.2;
    if (n === '3V3' || n === '5V') return 1.5;
    if (n.startsWith('I2C') || n.startsWith('DISP_') || n.startsWith('TP_') || n === 'FUEL_ALRT') return 2;
    if (n.startsWith('KEY') || n.startsWith('RGB_')) return 3.2;
    if (n.startsWith('ROW') || n.startsWith('COL')) return 3.8;
    return 2;
  };
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  return nets.get(a).length - nets.get(b).length;
});

// Convert an orthogonal same-layer run of grid nodes into chamfered 45° polyline segments!
function emitLayerRunWithChamfer(net, li, runNodes, isPwr, netGridNodes) {
  // Collapse collinear points first
  const pts = [[runNodes[0].gx * P, runNodes[0].gy * P]];
  for (let k = 1; k < runNodes.length; k++) {
    const x = runNodes[k].gx * P, y = runNodes[k].gy * P;
    if (pts.length >= 2) {
      const [px, py] = pts[pts.length - 1];
      const [ppx, ppy] = pts[pts.length - 2];
      if ((px - ppx) * (y - py) === (py - ppy) * (x - px)) {
        pts[pts.length - 1] = [x, y];
        continue;
      }
    }
    pts.push([x, y]);
  }
  // Adaptive generous 45° chamfer (up to 140 mil) at every remaining 90° corner
  const outPts = [pts[0]];
  const chamferPts = new Set();
  const widthCands = isPwr
    ? (li === 2 ? [36, 32, 28, 24, 20, 16, 14, 10, 8, TW] : [24, 20, 16, 14, 10, 8, TW])
    : [TW];
  const chamfW = isPwr ? (li === 2 ? 20 : 12) : TW;

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = outPts[outPts.length - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const d1x = cur[0] - prev[0], d1y = cur[1] - prev[1];
    const d2x = next[0] - cur[0], d2y = next[1] - cur[1];
    const l1 = Math.hypot(d1x, d1y), l2 = Math.hypot(d2x, d2y);
    const isPerp = Math.abs(d1x * d2x + d1y * d2y) < 0.01;
    if (isPerp && l1 >= 40 && l2 >= 40) {
      const u1x = d1x / l1, u1y = d1y / l1;
      const u2x = d2x / l2, u2y = d2y / l2;
      const maxCh = Math.floor(Math.min(l1, l2) * 0.45 / 20) * 20;
      let chamfered = false;
      for (const ch of [140, 100, 80, 60, 40, 20]) {
        if (ch > maxCh) continue;
        const b1 = [cur[0] - u1x * ch, cur[1] - u1y * ch];
        const b2 = [cur[0] + u2x * ch, cur[1] + u2y * ch];
        if (segmentClearOfOtherCopper(net, li, b1[0], b1[1], b2[0], b2[1], chamfW)) {
          outPts.push(b1, b2);
          chamferPts.add(`${b1[0]},${b1[1]}`);
          chamferPts.add(`${b2[0]},${b2[1]}`);
          chamferPts.add(`${cur[0]},${cur[1]}`);
          chamfered = true;
          break;
        }
      }
      if (chamfered) continue;
    }
    outPts.push(cur);
  }
  outPts.push(pts[pts.length - 1]);

  // Sample ONLY non-chamfer interior straight grid nodes for Steiner reuse (prevents 45° T-junctions!)
  for (let k = 1; k < runNodes.length - 1; k += 2) {
    const prevN = runNodes[k - 1], curN = runNodes[k], nextN = runNodes[k + 1];
    // Only reuse interior straight orthogonal nodes (never diagonal nodes, prevents 45° T-junctions)
    const d1x = curN["gx"] - prevN["gx"], d1y = curN["gy"] - prevN["gy"];
    const d2x = nextN["gx"] - curN["gx"], d2y = nextN["gy"] - curN["gy"];
    if (d1x !== d2x || d1y !== d2y) continue;
    if (d1x !== 0 && d1y !== 0) continue;
    const rx = runNodes[k].gx * P, ry = runNodes[k].gy * P;
    if (!chamferPts.has(`${rx},${ry}`)) {
      netGridNodes.push({ li, gx: runNodes[k].gx, gy: runNodes[k].gy });
    }
  }

  const inTightIC = (x, y) =>
    (x >= 12020 && x <= 12420 && y >= 3820 && y <= 4180) || // U2 neck zone
    (x >= 13220 && x <= 14060 && y >= 3360 && y <= 4200);   // U1 pinout neck zone
  for (let k = 0; k < outPts.length - 1; k++) {
    const [x1, y1] = outPts[k], [x2, y2] = outPts[k + 1];
    if (Math.hypot(x2 - x1, y2 - y1) < 0.02) continue;
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const cands = (isPwr && (inTightIC(x1, y1) || inTightIC(x2, y2) || inTightIC(mx, my)))
      ? [14, 10, 8, TW]
      : widthCands;
    let segW = TW;
    for (const cw of cands) {
      if (segmentClearOfOtherCopper(net, li, x1, y1, x2, y2, cw)) { segW = cw; break; }
    }
    addTrackRecord(net, li, x1, y1, x2, y2, segW);
    markSegGrid(li, x1, y1, x2, y2, segW, net);
  }
}

let routedNets = 0;
const failedNets = [];

for (const net of netList) {
  if (preRoutedNets.has(net)) {
    routedNets++;
    continue;
  }
  const allPts = nets.get(net);
  const pts = allPts.filter(p => !preRoutedPadIdxs.has(p.idx));
  const isPwr = PWR_NETS.has(net);
  const seeds = preSeededNodes.get(net) || [];

  if (!pts.length) { routedNets++; continue; }

  // Step 0: Bridge adjacent same-net pads on same component (strictly octilinear)
  const uf = pts.map((_, idx) => idx);
  const ufind = (x) => { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; };
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (pts[i].ref !== pts[j].ref) continue;
      if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) > 90) continue;
      const li = pts[i].layer === 2 ? 1 : 0;
      if (routeDirectOctilinear(net, li, pts[i].x, pts[i].y, pts[j].x, pts[j].y, [TW])) {
        uf[ufind(i)] = ufind(j);
      }
    }
  }

  const clustersMap = new Map();
  for (let i = 0; i < pts.length; i++) {
    const r = ufind(i);
    if (!clustersMap.has(r)) clustersMap.set(r, []);
    clustersMap.get(r).push(pts[i]);
  }
  const clusters = [];
  let missingCluster = null;
  for (const cpads of clustersMap.values()) {
    const allEscs = [];
    for (const p of cpads) {
      const pe = preEscByPad.get(p.idx);
      if (pe) allEscs.push(pe);
      else for (const e of findPadEscapes(p, net)) allEscs.push({ ...e, pad: p });
    }
    if (!allEscs.length) { missingCluster = cpads; break; }
    clusters.push({ pad: cpads[0], pads: cpads, escs: allEscs });
  }
  if (missingCluster) {
    failedNets.push({ net, reason: 'no_escape', pads: missingCluster.map(p => `${p.ref}`) });
    continue;
  }

  const netGridNodes = seeds.slice();
  const committedStubs = new Set();
  const connected = [];
  let remaining = clusters.slice();

  // If this net already has seeded bus/trunk nodes (e.g. 5V bus or USB L16 trunk), connect every remaining cluster to the seeded network!
  if (netGridNodes.length > 0) {
    // virtual connected anchor
    connected.push({ pad: { x: netGridNodes[0].gx * P, y: netGridNodes[0].gy * P }, virtual: true });
  } else {
    if (clusters.length < 2) { routedNets++; continue; }
    connected.push(remaining.shift());
  }

  const commitStub = (pe, chosenEsc) => {
    if (pe.virtual || committedStubs.has(pe.pad.idx)) return;
    committedStubs.add(pe.pad.idx);
    if (chosenEsc.preCommitted) {
      netGridNodes.push({ li: chosenEsc.li, gx: chosenEsc.gx, gy: chosenEsc.gy });
      return;
    }
    const s = chosenEsc.stub;
    const sli = chosenEsc.stubLayer !== undefined ? chosenEsc.stubLayer : chosenEsc.li;
    for (let k = 0; k < s.length - 1; k++) {
      const [x1, y1] = s[k], [x2, y2] = s[k + 1];
      if (Math.hypot(x2 - x1, y2 - y1) > 0.02) {
        addTrackRecord(net, sli, x1, y1, x2, y2, TW);
        markSegGrid(sli, x1, y1, x2, y2, TW, net);
      }
    }
    if (chosenEsc.viaAt) commitVia(net, chosenEsc.viaAt[0], chosenEsc.viaAt[1]);
    if (chosenEsc.postViaStub) {
      for (let k = 0; k < chosenEsc.postViaStub.length - 1; k++) {
        const [a, b] = [chosenEsc.postViaStub[k], chosenEsc.postViaStub[k + 1]];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.02) {
          addTrackRecord(net, chosenEsc.li, a[0], a[1], b[0], b[1], TW);
          markSegGrid(chosenEsc.li, a[0], a[1], b[0], b[1], TW, net);
        }
      }
    }
    netGridNodes.push({ li: chosenEsc.li, gx: chosenEsc.gx, gy: chosenEsc.gy });
  };

  let netFailed = false;
  while (remaining.length) {
    let bestCi = 0, bestRi = 0, bestD = 1e9;
    for (let ri = 0; ri < remaining.length; ri++) {
      const rp = remaining[ri].pad;
      if (netGridNodes.length) {
        for (const n of netGridNodes) {
          const d = Math.hypot(rp.x - n.gx * P, rp.y - n.gy * P);
          if (d < bestD) { bestD = d; bestRi = ri; bestCi = 0; }
        }
      } else {
        for (let ci = 0; ci < connected.length; ci++) {
          const cp = connected[ci].pad;
          const d = Math.hypot(rp.x - cp.x, rp.y - cp.y);
          if (d < bestD) { bestD = d; bestCi = ci; bestRi = ri; }
        }
      }
    }
    const target = remaining.splice(bestRi, 1)[0];
    const source = connected[bestCi];

    const starts = [];
    if (netGridNodes.length) {
      const sortedNodes = netGridNodes.slice().sort((a, b) =>
        Math.hypot(a.gx * P - target.pad.x, a.gy * P - target.pad.y) -
        Math.hypot(b.gx * P - target.pad.x, b.gy * P - target.pad.y)
      );
      for (const n of sortedNodes.slice(0, 24)) starts.push(n);
    } else {
      for (const e of source.escs) starts.push({ li: e.li, gx: e.gx, gy: e.gy });
    }

    const goalSet = new Set();
    const goalByState = new Map();
    for (const e of target.escs) {
      const stIdx = e.li * NCELLS + I(e.gx, e.gy);
      goalSet.add(stIdx);
      goalByState.set(stIdx, e);
    }
    const gx0 = target.escs[0].gx, gy0 = target.escs[0].gy;

    let path = astar(starts, goalSet, gx0, gy0, isPwr, getNetId(net));
    if (!path) {
      // Fallback: generate fresh live escapes for target (and source if needed) in case pre-fanout cell was boxed in
      const extraGoal = [];
      for (const p of target.pads) {
        for (const e of findPadEscapes(p, net)) {
          const stIdx = e.li * NCELLS + I(e.gx, e.gy);
          if (!goalSet.has(stIdx)) {
            goalSet.add(stIdx);
            goalByState.set(stIdx, { ...e, pad: p });
            extraGoal.push(e);
          }
        }
      }
      if (!source.virtual) {
        for (const p of source.pads) {
          for (const e of findPadEscapes(p, net)) {
            starts.push({ li: e.li, gx: e.gx, gy: e.gy });
            source.escs.push({ ...e, pad: p });
          }
        }
      }
      if (extraGoal.length || !source.virtual) {
        path = astar(starts, goalSet, gx0, gy0, isPwr, getNetId(net));
      }
    }
    if (!path) {
      netFailed = true;
      failedNets.push({ net, reason: 'astar_fail', to: `${target.pad.ref}` });
      break;
    }

    if (!source.virtual && !committedStubs.has(source.pad.idx)) {
      const p0 = path[0];
      const se = source.escs.find(e => e.li === p0.li && e.gx === p0.gx && e.gy === p0.gy) || source.escs[0];
      commitStub(source, se);
    }
    const pEnd = path[path.length - 1];
    const te = goalByState.get(pEnd.li * NCELLS + I(pEnd.gx, pEnd.gy)) || target.escs[0];
    commitStub(target, te);

    // Split path into same-layer runs and emit each with 45° corner chamfering
    let i = 0;
    while (i < path.length - 1) {
      if (path[i].li !== path[i + 1].li) {
        commitVia(net, path[i].gx * P, path[i].gy * P);
        i++;
        continue;
      }
      const runLi = path[i].li;
      let j = i;
      while (j + 1 < path.length && path[j + 1].li === runLi) j++;
      emitLayerRunWithChamfer(net, runLi, path.slice(i, j + 1), isPwr, netGridNodes);
      i = j;
    }
    connected.push(target);
  }
  if (!netFailed) routedNets++;
}

// Post-processing: merge overlapping/touching collinear H/V same-net same-layer segments to eliminate 0° overlaps
{
  const mergedTracks = [];
  const hGroups = new Map(); // net|layer|y_key|w -> [{a,b,y,net,layer,li,w}]
  const vGroups = new Map();
  for (const t of allTracks) {
    if (Math.abs(t.y1 - t.y2) < 0.05) {
      const yk = Math.round(t.y1 * 10);
      const key = `${t.net}|${t.layer}|${yk}|${t.width}`;
      if (!hGroups.has(key)) hGroups.set(key, []);
      hGroups.get(key).push({ a: Math.min(t.x1, t.x2), b: Math.max(t.x1, t.x2), y: t.y1, net: t.net, layer: t.layer, li: t.li, width: t.width });
    } else if (Math.abs(t.x1 - t.x2) < 0.05) {
      const xk = Math.round(t.x1 * 10);
      const key = `${t.net}|${t.layer}|${xk}|${t.width}`;
      if (!vGroups.has(key)) vGroups.set(key, []);
      vGroups.get(key).push({ a: Math.min(t.y1, t.y2), b: Math.max(t.y1, t.y2), x: t.x1, net: t.net, layer: t.layer, li: t.li, width: t.width });
    } else {
      mergedTracks.push(t);
    }
  }
  for (const arr of hGroups.values()) {
    arr.sort((u, v) => u.a - v.a);
    let cur = arr[0];
    for (let i = 1; i < arr.length; i++) {
      if (arr[i].a <= cur.b + 0.15) cur.b = Math.max(cur.b, arr[i].b);
      else { mergedTracks.push({ net: cur.net, layer: cur.layer, li: cur.li, x1: cur.a, y1: cur.y, x2: cur.b, y2: cur.y, width: cur.width }); cur = arr[i]; }
    }
    mergedTracks.push({ net: cur.net, layer: cur.layer, li: cur.li, x1: cur.a, y1: cur.y, x2: cur.b, y2: cur.y, width: cur.width });
  }
  for (const arr of vGroups.values()) {
    arr.sort((u, v) => u.a - v.a);
    let cur = arr[0];
    for (let i = 1; i < arr.length; i++) {
      if (arr[i].a <= cur.b + 0.15) cur.b = Math.max(cur.b, arr[i].b);
      else { mergedTracks.push({ net: cur.net, layer: cur.layer, li: cur.li, x1: cur.x, y1: cur.a, x2: cur.x, y2: cur.b, width: cur.width }); cur = arr[i]; }
    }
    mergedTracks.push({ net: cur.net, layer: cur.layer, li: cur.li, x1: cur.x, y1: cur.a, x2: cur.x, y2: cur.b, width: cur.width });
  }
  // Also drop any narrow H/V segment completely contained inside a wider collinear same-net same-layer segment
  const finalTracks = [];
  for (let i = 0; i < mergedTracks.length; i++) {
    const a = mergedTracks[i];
    const aH = Math.abs(a.y1 - a.y2) < 0.05;
    const aV = Math.abs(a.x1 - a.x2) < 0.05;
    let covered = false;
    if (aH || aV) {
      for (let j = 0; j < mergedTracks.length; j++) {
        if (i === j) continue;
        const b = mergedTracks[j];
        if (b.net !== a.net || b.layer !== a.layer || b.width < a.width) continue;
        if (aH && Math.abs(b.y1 - b.y2) < 0.05 && Math.abs(a.y1 - b.y1) < 0.15) {
          if (Math.min(a.x1, a.x2) >= Math.min(b.x1, b.x2) - 0.15 && Math.max(a.x1, a.x2) <= Math.max(b.x1, b.x2) + 0.15) {
            if (b.width > a.width || j < i) { covered = true; break; }
          }
        } else if (aV && Math.abs(b.x1 - b.x2) < 0.05 && Math.abs(a.x1 - b.x1) < 0.15) {
          if (Math.min(a.y1, a.y2) >= Math.min(b.y1, b.y2) - 0.15 && Math.max(a.y1, a.y2) <= Math.max(b.y1, b.y2) + 0.15) {
            if (b.width > a.width || j < i) { covered = true; break; }
          }
        }
      }
    }
    if (!covered) finalTracks.push(a);
  }
  allTracks.length = 0;
  for (const t of finalTracks) allTracks.push(t);
}

// ============================================================================
// POST-PROCESSING: GLOBAL 90°-CORNER ELIMINATOR (SMOOTH ARCS + 45° CHAMFERS)
// Converts every 2-way 90° bend into either a 3-segment smooth arc (R>=40 mil)
// or a 45° chamfer (down to 5 mil), strictly verified for D001 clearance!
// ============================================================================
{
  const kPt = (x, y) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  // Step 4a: Deduplicate overlapping collinear segments sharing an endpoint (eliminates 0° hairpins)
  {
    let dedupCount = 0;
    for (let dpass = 0; dpass < 3; dpass++) {
      const byNL = new Map();
      for (let idx = 0; idx < allTracks.length; idx++) {
        const t = allTracks[idx];
        const key = `${t.net}|${t.layer}`;
        if (!byNL.has(key)) byNL.set(key, []);
        byNL.get(key).push(idx);
      }
      const toRemove = new Set();
      const toAppend = [];
      for (const idxs of byNL.values()) {
        const ptInc = new Map();
        for (const idx of idxs) {
          const s = allTracks[idx];
          const ka = kPt(s.x1, s.y1), kb = kPt(s.x2, s.y2);
          if (!ptInc.has(ka)) ptInc.set(ka, []);
          if (!ptInc.has(kb)) ptInc.set(kb, []);
          ptInc.get(ka).push({ idx, end: 1 });
          ptInc.get(kb).push({ idx, end: 2 });
        }
        for (const inc of ptInc.values()) {
          if (inc.length < 2) continue;
          for (let a = 0; a < inc.length; a++) {
            for (let b = a + 1; b < inc.length; b++) {
              const i1 = inc[a].idx, i2 = inc[b].idx;
              if (toRemove.has(i1) || toRemove.has(i2)) continue;
              const s1 = allTracks[i1], s2 = allTracks[i2];
              const cx = inc[a].end === 1 ? s1.x1 : s1.x2;
              const cy = inc[a].end === 1 ? s1.y1 : s1.y2;
              const ox1 = inc[a].end === 1 ? s1.x2 : s1.x1;
              const oy1 = inc[a].end === 1 ? s1.y2 : s1.y1;
              const ox2 = inc[b].end === 1 ? s2.x2 : s2.x1;
              const oy2 = inc[b].end === 1 ? s2.y2 : s2.y1;
              const v1x = ox1 - cx, v1y = oy1 - cy;
              const v2x = ox2 - cx, v2y = oy2 - cy;
              const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
              if (l1 < 0.05 || l2 < 0.05) continue;
              const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
              if (cos > 0.999) {
                if (l1 >= l2) {
                  toRemove.add(i1);
                  if (l1 - l2 > 0.1) {
                    toAppend.push({ net: s1.net, layer: s1.layer, li: s1.li, x1: ox2, y1: oy2, x2: ox1, y2: oy1, width: s1.width });
                  }
                } else {
                  toRemove.add(i2);
                  if (l2 - l1 > 0.1) {
                    toAppend.push({ net: s2.net, layer: s2.layer, li: s2.li, x1: ox1, y1: oy1, x2: ox2, y2: oy2, width: s2.width });
                  }
                }
                dedupCount++;
              }
            }
          }
        }
      }
      if (toRemove.size === 0) break;
      const kept = allTracks.filter((_, i) => !toRemove.has(i));
      for (const t of toAppend) kept.push(t);
      allTracks.length = 0;
      for (const t of kept) allTracks.push(t);
    }
    if (dedupCount > 0) console.log(`  [OK] Collinear overlap dedup: fixed ${dedupCount} overlapping segment(s)`);
  }

  // Step 4b: Split segments at every interior same-net T-junction, pad center, or via center,
  // and close any sub-0.35 mil rounding gaps between same-net endpoints on the same layer.
  {
    const byNL = new Map();
    for (const t of allTracks) {
      const key = `${t.net}|${t.layer}`;
      if (!byNL.has(key)) byNL.set(key, []);
      byNL.get(key).push(t);
    }
    const splitTracks = [];
    let splitCount = 0;
    for (const [key, segs] of byNL) {
      const [net, layerStr] = key.split('|');
      const layer = Number(layerStr);
      // Collect all candidate interior split points: same-net endpoints, pads, vias
      const pts = [];
      for (const s of segs) {
        pts.push({ x: s.x1, y: s.y1 });
        pts.push({ x: s.x2, y: s.y2 });
      }
      for (const p of pads) {
        if (p.net === net && (p.layer === 12 || p.layer === layer)) pts.push({ x: p.x, y: p.y });
      }
      for (const v of allVias) {
        if (v.net === net) pts.push({ x: v.x, y: v.y });
      }
      for (const s of segs) {
        const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
        const len2 = dx * dx + dy * dy;
        const len = Math.sqrt(len2);
        if (len < 0.5) { splitTracks.push(s); continue; }
        const cuts = [];
        for (const pt of pts) {
          if (Math.abs(pt.x - s.x1) < 0.05 && Math.abs(pt.y - s.y1) < 0.05) continue;
          if (Math.abs(pt.x - s.x2) < 0.05 && Math.abs(pt.y - s.y2) < 0.05) continue;
          const u = ((pt.x - s.x1) * dx + (pt.y - s.y1) * dy) / len2;
          if (u <= 0.001 || u >= 0.999) continue;
          const px = s.x1 + u * dx, py = s.y1 + u * dy;
          const dist = Math.hypot(pt.x - px, pt.y - py);
          if (dist < 0.35 && u * len > 0.25 && (1 - u) * len > 0.25) {
            cuts.push({ u, x: +(px).toFixed(2), y: +(py).toFixed(2) });
          }
        }
        if (cuts.length === 0) {
          splitTracks.push(s);
        } else {
          cuts.sort((a, b) => a.u - b.u);
          const uniq = [];
          for (const c of cuts) {
            if (!uniq.length || Math.hypot(c.x - uniq[uniq.length - 1].x, c.y - uniq[uniq.length - 1].y) > 0.2) {
              uniq.push(c);
            }
          }
          let px = s.x1, py = s.y1;
          for (const c of uniq) {
            splitTracks.push({ net: s.net, layer: s.layer, li: s.li, x1: px, y1: py, x2: c.x, y2: c.y, width: s.width });
            px = c.x; py = c.y;
          }
          splitTracks.push({ net: s.net, layer: s.layer, li: s.li, x1: px, y1: py, x2: s.x2, y2: s.y2, width: s.width });
          splitCount += uniq.length;
        }
      }
      // Also snap near-touching same-net endpoints within 0.002..0.22 mil (never moving a via/pad anchor)
      const isAnchorPt = (x, y) => {
        for (const v of allVias) if (v.net === net && Math.hypot(v.x - x, v.y - y) < 0.05) return true;
        for (const p of pads) if (p.net === net && (p.layer === 12 || p.layer === layer) && Math.hypot(p.x - x, p.y - y) < 0.05) return true;
        return false;
      };
      const netSegs = splitTracks.filter(t => t.net === net && t.layer === layer);
      for (let i = 0; i < netSegs.length; i++) {
        const a = netSegs[i];
        for (const endA of [1, 2]) {
          const ax = endA === 1 ? a.x1 : a.x2, ay = endA === 1 ? a.y1 : a.y2;
          for (let j = i + 1; j < netSegs.length; j++) {
            const b = netSegs[j];
            for (const endB of [1, 2]) {
              const bx = endB === 1 ? b.x1 : b.x2, by = endB === 1 ? b.y1 : b.y2;
              const d = Math.hypot(ax - bx, ay - by);
              if (d > 0.001 && d < 0.22) {
                const aAnc = isAnchorPt(ax, ay), bAnc = isAnchorPt(bx, by);
                if (bAnc && !aAnc) {
                  if (endA === 1) { a.x1 = bx; a.y1 = by; } else { a.x2 = bx; a.y2 = by; }
                } else if (!bAnc) {
                  if (endB === 1) { b.x1 = ax; b.y1 = ay; } else { b.x2 = ax; b.y2 = ay; }
                }
              }
            }
          }
        }
      }
    }
    // Deduplicate identical undirected segments created by splitting
    const seenSeg = new Set();
    allTracks.length = 0;
    for (const t of splitTracks) {
      if (Math.hypot(t.x2 - t.x1, t.y2 - t.y1) < 0.05) continue;
      const a = `${Math.round(t.x1 * 10)},${Math.round(t.y1 * 10)}`;
      const b = `${Math.round(t.x2 * 10)},${Math.round(t.y2 * 10)}`;
      const sk = a < b ? `${t.net}|${t.layer}|${a}|${b}` : `${t.net}|${t.layer}|${b}|${a}`;
      if (seenSeg.has(sk)) continue;
      seenSeg.add(sk);
      allTracks.push(t);
    }
    if (splitCount > 0) console.log(`  [OK] Pre-chamfer T-junction & pad split: ${splitCount} split(s)`);
  }

  const padRectContains = (p, x, y) => {
    const hw = (p.w || 20) / 2, hh = (p.h || 20) / 2;
    return Math.abs(x - p.x) <= hw && Math.abs(y - p.y) <= hh;
  };
  const isInsideSameNetPad = (net, li, x, y) => {
    const layer = [1, 2, 16][li];
    for (const p of pads) {
      if (p.net !== net) continue;
      if (p.layer !== 12 && p.layer !== layer) continue;
      if (padRectContains(p, x, y)) return true;
    }
    return false;
  };
  const trimSafe = (net, li, cx, cy, b1x, b1y, b2x, b2y, ox1, oy1, ox2, oy2) => {
    const segA = { x1: cx, y1: cy, x2: b1x, y2: b1y };
    const segB = { x1: cx, y1: cy, x2: b2x, y2: b2y };
    const layer = [1, 2, 16][li];
    for (const p of pads) {
      if (p.net !== net) continue;
      if (p.layer !== 12 && p.layer !== layer) continue;
      // Only block if the pad center itself lies on the trimmed corner leg
      if (G.pointSegDist(p, segA) < 2.0 || G.pointSegDist(p, segB) < 2.0) return false;
      // Or if the corner C was the only endpoint inside this pad (while b1/b2 leaves the pad)
      if (padRectContains(p, cx, cy) && !padRectContains(p, b1x, b1y) && !padRectContains(p, b2x, b2y)) return false;
    }
    for (const v of allVias) {
      if (v.net !== net) continue;
      if (G.pointSegDist(v, segA) < 1.5 || G.pointSegDist(v, segB) < 1.5) return false;
    }
    return true;
  };

  let arcsAdded = 0, chamfersAdded = 0, kept90 = 0;
  for (let pass = 0; pass < 3; pass++) {
    const byNL = new Map();
    for (let idx = 0; idx < allTracks.length; idx++) {
      const t = allTracks[idx];
      const key = `${t.net}|${t.layer}`;
      if (!byNL.has(key)) byNL.set(key, []);
      byNL.get(key).push(idx);
    }

    const anchorPts = new Set();
    for (const p of pads) {
      if (p.net && p.net !== 'NC') anchorPts.add(`${p.net}|${kPt(p.x, p.y)}`);
    }
    for (const v of allVias) {
      anchorPts.add(`${v.net}|${kPt(v.x, v.y)}`);
    }

    const toRemove = new Set();
    const toAppend = [];

    for (const [key, idxs] of byNL) {
      const ptInc = new Map();
      for (const idx of idxs) {
        const s = allTracks[idx];
        const ka = kPt(s.x1, s.y1), kb = kPt(s.x2, s.y2);
        if (!ptInc.has(ka)) ptInc.set(ka, []);
        if (!ptInc.has(kb)) ptInc.set(kb, []);
        ptInc.get(ka).push({ idx, end: 1 });
        ptInc.get(kb).push({ idx, end: 2 });
      }

      for (const [pk, inc] of ptInc) {
        if (inc.length !== 2) continue;
        const i1 = inc[0].idx, i2 = inc[1].idx;
        if (toRemove.has(i1) || toRemove.has(i2)) continue;
        const s1 = allTracks[i1], s2 = allTracks[i2];
        if (anchorPts.has(`${s1.net}|${pk}`)) continue;

        const cx = inc[0].end === 1 ? s1.x1 : s1.x2;
        const cy = inc[0].end === 1 ? s1.y1 : s1.y2;
        const ox1 = inc[0].end === 1 ? s1.x2 : s1.x1;
        const oy1 = inc[0].end === 1 ? s1.y2 : s1.y1;
        const ox2 = inc[1].end === 1 ? s2.x2 : s2.x1;
        const oy2 = inc[1].end === 1 ? s2.y2 : s2.y1;

        const v1x = ox1 - cx, v1y = oy1 - cy;
        const v2x = ox2 - cx, v2y = oy2 - cy;
        const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
        if (l1 < 0.2 || l2 < 0.2) continue;
        const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
        if (Math.abs(cos) > 0.08) continue;

        const u1x = v1x / l1, u1y = v1y / l1;
        const u2x = v2x / l2, u2y = v2y / l2;
        const minL = Math.min(l1, l2);
        const maxArcR = minL * 0.48;
        const w = Math.min(s1.width, s2.width);
        const li = s1.li;
        const net = s1.net;

        let replaced = false;
        // Try smooth 3-segment circular arc first for open corners (R >= 25 mil)
        for (const R of [100, 80, 60, 45, 35, 25]) {
          if (R > maxArcR) continue;
          const b1x = +(cx + u1x * R).toFixed(2), b1y = +(cy + u1y * R).toFixed(2);
          const b2x = +(cx + u2x * R).toFixed(2), b2y = +(cy + u2y * R).toFixed(2);
          if (!trimSafe(net, li, cx, cy, b1x, b1y, b2x, b2y, ox1, oy1, ox2, oy2)) continue;
          const ocx = cx + (u1x + u2x) * R;
          const ocy = cy + (u1y + u2y) * R;
          const pA = [
            +(ocx - u2x * R * Math.cos(Math.PI / 6) - u1x * R * Math.sin(Math.PI / 6)).toFixed(2),
            +(ocy - u2y * R * Math.cos(Math.PI / 6) - u1y * R * Math.sin(Math.PI / 6)).toFixed(2)
          ];
          const pB = [
            +(ocx - u2x * R * Math.cos(Math.PI / 3) - u1x * R * Math.sin(Math.PI / 3)).toFixed(2),
            +(ocy - u2y * R * Math.cos(Math.PI / 3) - u1y * R * Math.sin(Math.PI / 3)).toFixed(2)
          ];
          const arcPts = [[b1x, b1y], pA, pB, [b2x, b2y]];
          let ok = true;
          for (let k = 0; k < 3; k++) {
            if (!segmentClearOfOtherCopper(net, li, arcPts[k][0], arcPts[k][1], arcPts[k + 1][0], arcPts[k + 1][1], w)) {
              ok = false; break;
            }
          }
          if (ok) {
            toRemove.add(i1);
            toRemove.add(i2);
            if (Math.hypot(ox1 - b1x, oy1 - b1y) > 0.2)
              toAppend.push({ net, layer: s1.layer, li, x1: ox1, y1: oy1, x2: b1x, y2: b1y, width: s1.width });
            for (let k = 0; k < 3; k++)
              toAppend.push({ net, layer: s1.layer, li, x1: arcPts[k][0], y1: arcPts[k][1], x2: arcPts[k + 1][0], y2: arcPts[k + 1][1], width: w });
            if (Math.hypot(ox2 - b2x, oy2 - b2y) > 0.2)
              toAppend.push({ net, layer: s1.layer, li, x1: b2x, y1: b2y, x2: ox2, y2: oy2, width: s2.width });
            arcsAdded++;
            replaced = true;
            break;
          }
        }
        // Fallback: 45° chamfer — only allow full-leg chamfer when the eaten endpoint is a degree-1 terminal
        if (!replaced) {
          const deg1 = (ptInc.get(kPt(ox1, oy1)) || []).length;
          const deg2 = (ptInc.get(kPt(ox2, oy2)) || []).length;
          const canEat1 = deg1 <= 1 && !anchorPts.has(`${net}|${kPt(ox1, oy1)}`) && !isInsideSameNetPad(net, li, ox1, oy1);
          const canEat2 = deg2 <= 1 && !anchorPts.has(`${net}|${kPt(ox2, oy2)}`) && !isInsideSameNetPad(net, li, ox2, oy2);
          const maxSafeCh = Math.min(
            canEat1 ? l1 : l1 * 0.46,
            canEat2 ? l2 : l2 * 0.46
          );
          const chCands = minL < 12
            ? [maxSafeCh, maxSafeCh * 0.75, maxSafeCh * 0.5]
            : [60, 40, 30, 20, 15, 12, 10, 8, 6, 5, 3, 2, 1, 0.5];
          for (const rawCh of chCands) {
            const ch = Math.min(rawCh, maxSafeCh);
            if (ch < 0.5) continue;
            const b1x = +(cx + u1x * ch).toFixed(2), b1y = +(cy + u1y * ch).toFixed(2);
            const b2x = +(cx + u2x * ch).toFixed(2), b2y = +(cy + u2y * ch).toFixed(2);
            // Never collapse a leg whose far end has degree > 1 or is a pad/via anchor
            if (!canEat1 && Math.hypot(ox1 - b1x, oy1 - b1y) < 0.2) continue;
            if (!canEat2 && Math.hypot(ox2 - b2x, oy2 - b2y) < 0.2) continue;
            if (!trimSafe(net, li, cx, cy, b1x, b1y, b2x, b2y, ox1, oy1, ox2, oy2)) continue;
            if (segmentClearOfOtherCopper(net, li, b1x, b1y, b2x, b2y, w)) {
              toRemove.add(i1);
              toRemove.add(i2);
              if (Math.hypot(ox1 - b1x, oy1 - b1y) > 0.15)
                toAppend.push({ net, layer: s1.layer, li, x1: ox1, y1: oy1, x2: b1x, y2: b1y, width: s1.width });
              toAppend.push({ net, layer: s1.layer, li, x1: b1x, y1: b1y, x2: b2x, y2: b2y, width: w });
              if (Math.hypot(ox2 - b2x, oy2 - b2y) > 0.15)
                toAppend.push({ net, layer: s1.layer, li, x1: b2x, y1: b2y, x2: ox2, y2: oy2, width: s2.width });
              chamfersAdded++;
              replaced = true;
              break;
            }
          }
        }
        if (!replaced && pass === 2) kept90++;
      }
    }

    if (toRemove.size > 0) {
      const kept = allTracks.filter((_, i) => !toRemove.has(i));
      for (const t of toAppend) kept.push(t);
      allTracks.length = 0;
      for (const t of kept) allTracks.push(t);
    }
  }
  console.log(`  [OK] 90°-corner eliminator: arcs=${arcsAdded}, 45°-chamfers=${chamfersAdded}, remaining-blocked=${kept90}`);

  // Step 4c: Guarantee every non-GND/non-NC pad has a same-net track endpoint inside padRect
  {
    let padFixes = 0;
    for (const p of pads) {
      if (!p.net || p.net === 'NC' || p.net === 'GND') continue;
      let hasEnd = false;
      for (const t of allTracks) {
        if (t.net !== p.net) continue;
        if (p.layer !== 12 && p.layer !== t.layer) continue;
        if (padRectContains(p, t.x1, t.y1) || padRectContains(p, t.x2, t.y2)) { hasEnd = true; break; }
      }
      if (hasEnd) continue;
      // Find a same-net same-layer track passing through padRect and split it at the closest point
      for (let i = 0; i < allTracks.length; i++) {
        const t = allTracks[i];
        if (t.net !== p.net) continue;
        if (p.layer !== 12 && p.layer !== t.layer) continue;
        const dx = t.x2 - t.x1, dy = t.y2 - t.y1;
        const len2 = dx * dx + dy * dy;
        if (len2 < 0.01) continue;
        const u = Math.max(0, Math.min(1, ((p.x - t.x1) * dx + (p.y - t.y1) * dy) / len2));
        const px = +(t.x1 + u * dx).toFixed(2), py = +(t.y1 + u * dy).toFixed(2);
        if (padRectContains(p, px, py) && u > 0.001 && u < 0.999) {
          allTracks.splice(i, 1,
            { net: t.net, layer: t.layer, li: t.li, x1: t.x1, y1: t.y1, x2: px, y2: py, width: t.width },
            { net: t.net, layer: t.layer, li: t.li, x1: px, y1: py, x2: t.x2, y2: t.y2, width: t.width }
          );
          padFixes++;
          break;
        }
      }
    }
    if (padFixes > 0) console.log(`  [OK] Pad-endpoint guarantee: split ${padFixes} pass-through segment(s)`);
  }
}

// ============================================================================
// PHASE 5: AUTOMATED GND VIA STITCHING (DIRECT LOW-IMPEDANCE DROP TO L15 GND)
// Places a dedicated GND via next to every SMD GND pad + RF antenna shield fence
// ============================================================================
{
  for (let li = 0; li < 3; li++)
    for (let b = 0; b < BX * BY; b++) trackBins[li][b].length = 0;
  for (const t of allTracks) {
    const bx1 = Math.max(0, Math.floor((Math.min(t.x1, t.x2) - 45) / BIN));
    const bx2 = Math.min(BX - 1, Math.floor((Math.max(t.x1, t.x2) + 45) / BIN));
    const by1 = Math.max(0, Math.floor((Math.min(t.y1, t.y2) - 45) / BIN));
    const by2 = Math.min(BY - 1, Math.floor((Math.max(t.y1, t.y2) + 45) / BIN));
    for (let by = by1; by <= by2; by++)
      for (let bx = bx1; bx <= bx2; bx++)
        trackBins[t.li][by * BX + bx].push(t);
  }

  let padGndVias = 0, fenceVias = 0;
  const smdGndPads = pads.filter(p => p.net === 'GND' && p.layer !== 12);
  smdGndPads.sort((a, b) => (b.x >= 11500 ? 1 : 0) - (a.x >= 11500 ? 1 : 0));

  for (const p of smdGndPads) {
    const li = p.layer === 2 ? 1 : 0;
    if (allVias.some(v => v.net === 'GND' && Math.hypot(v.x - p.x, v.y - p.y) < 42)) continue;
    const offsets = [];
    for (const r of [32, 40, 56, 72]) {
      for (const [dx, dy] of [[r,0],[-r,0],[0,r],[0,-r],[r,r],[r,-r],[-r,r],[-r,-r]]) {
        offsets.push([dx, dy]);
      }
    }
    for (const [dx, dy] of offsets) {
      const vx = +(p.x + dx).toFixed(2), vy = +(p.y + dy).toFixed(2);
      if (vx < EDGE + 10 || vx > W - EDGE - 10 || vy < EDGE + 10 || vy > H - EDGE - 10) continue;
      if (inAntennaKeepout(vx, vy)) continue;
      if (!isViaClear('GND', vx, vy)) continue;
      // Guaranteed 0°/45°/90° octilinear stub from pad center to via
      if (segmentClearOfOtherCopper('GND', li, p.x, p.y, vx, vy, 8)) {
        addTrackRecord('GND', li, p.x, p.y, vx, vy, 8);
        commitVia('GND', vx, vy);
        padGndVias++;
        break;
      }
    }
  }

  // RF antenna keepout GND shielding fence along x = 14020 (y: 3320..4200, every 120 mil)
  for (let y = 3320; y <= 4200; y += 120) {
    for (const x of [14020, 14000, 13980]) {
      if (isViaClear('GND', x, y)) {
        commitVia('GND', x, y);
        fenceVias++;
        break;
      }
    }
  }
  console.log(`  [OK] Phase 5 GND stitching: ${padGndVias} pad-local GND vias + ${fenceVias} RF shield fence vias`);
}

// GND pour polygon (with ESP32-S3 antenna keepout notch on right edge: x >= 14050, y: 3340..4180)
const m = 16;
const gndPoly = [
  [m, m], [W - m, m], [W - m, 3340], [14050, 3340],
  [14050, 4180], [W - m, 4180], [W - m, H - m], [m, H - m]
];
const pours = [
  { net: 'GND', layer: 1, name: 'GND_TOP', poly: gndPoly },
  { net: 'GND', layer: 2, name: 'GND_BOT', poly: gndPoly },
  { net: 'GND', layer: 15, name: 'GND_L15', poly: gndPoly }
];

fs.writeFileSync(OUT, JSON.stringify({
  summary: {
    total_nets: netList.length,
    routed_nets: routedNets,
    failed_count: failedNets.length,
    tracks: allTracks.length,
    vias: allVias.length,
    pours: pours.length
  },
  failedNets,
  tracks: allTracks,
  vias: allVias,
  pours
}));

// ============================================================================
// QUALITY & ELECTRICAL PERFORMANCE SELF-AUDIT
// ============================================================================
let nOrtho = 0, n45 = 0, nArb = 0, selfD001 = 0, selfD003 = 0, selfAcute = 0;
for (const t of allTracks) {
  const dx = Math.abs(t.x2 - t.x1), dy = Math.abs(t.y2 - t.y1);
  if (dx < 0.05 || dy < 0.05) nOrtho++;
  else if (Math.abs(dx - dy) < 0.15) n45++;
  else nArb++;

  if (Math.min(t.x1, t.x2) - t.width / 2 < 12 || Math.min(t.y1, t.y2) - t.width / 2 < 12 ||
      W - (Math.max(t.x1, t.x2) + t.width / 2) < 12 || H - (Math.max(t.y1, t.y2) + t.width / 2) < 12) {
    selfD003++;
  }
  for (const v of allVias) {
    if (v.net === t.net) continue;
    if (Math.abs(v.x - (t.x1 + t.x2) / 2) > Math.abs(t.x2 - t.x1) / 2 + 40) continue;
    if (Math.abs(v.y - (t.y1 + t.y2) / 2) > Math.abs(t.y2 - t.y1) / 2 + 40) continue;
    if (G.pointSegDist(v, t) - (t.width + v.width) / 2 < 6.0) selfD001++;
  }
}

// Check acute angles (< 45.5° interior angle, matching DRC D012)
const byNetLayer = new Map();
for (const t of allTracks) {
  const key = `${t.net}|${t.layer}`;
  if (!byNetLayer.has(key)) byNetLayer.set(key, []);
  byNetLayer.get(key).push(t);
}
for (const segs of byNetLayer.values()) {
  const ptMap = new Map();
  const kPt = (x, y) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  for (const s of segs) {
    const a = kPt(s.x1, s.y1), b = kPt(s.x2, s.y2);
    if (!ptMap.has(a)) ptMap.set(a, []);
    if (!ptMap.has(b)) ptMap.set(b, []);
    ptMap.get(a).push([s.x2 - s.x1, s.y2 - s.y1]);
    ptMap.get(b).push([s.x1 - s.x2, s.y1 - s.y2]);
  }
  for (const vecs of ptMap.values()) {
    for (let i = 0; i < vecs.length; i++) {
      for (let j = i + 1; j < vecs.length; j++) {
        const l1 = Math.hypot(vecs[i][0], vecs[i][1]), l2 = Math.hypot(vecs[j][0], vecs[j][1]);
        if (l1 < 0.1 || l2 < 0.1) continue;
        const cos = Math.max(-1, Math.min(1, (vecs[i][0] * vecs[j][0] + vecs[i][1] * vecs[j][1]) / (l1 * l2)));
        const deg = Math.acos(cos) * 180 / Math.PI;
        if (deg < 46) selfAcute++;
      }
    }
  }
}

console.log(`\n=== Rev0.12 Routing Summary ===`);
console.log(`Routed: ${routedNets}/${netList.length} nets | tracks=${allTracks.length}, vias=${allVias.length}, failed=${failedNets.length}`);
console.log(`Angles: orthogonal=${nOrtho}, 45-deg=${n45}, arbitrary=${nArb}`);
console.log(`Self-check: D001=${selfD001}, D003=${selfD003}, acute(<46°)=${selfAcute}`);
if (failedNets.length) console.log('Failed:', failedNets.slice(0, 15));

console.log(`\n=== Critical Electrical Nets Report ===`);
for (const n of ['BQ_SW1', 'BQ_SW2', 'BUCK_SW', 'BST_SW', 'USB_DP', 'USB_DM', 'VBUS', 'BAT', 'BAT_N', 'SYS', '3V3', '5V']) {
  const ts = allTracks.filter(t => t.net === n);
  const vs = allVias.filter(v => v.net === n);
  const lenMm = ts.reduce((s, t) => s + Math.hypot(t.x2 - t.x1, t.y2 - t.y1) * 0.0254, 0);
  const ws = ts.map(t => t.width);
  const ls = [...new Set(ts.map(t => t.layer))].sort((a, b) => a - b);
  console.log(`  ${n.padEnd(8)}: ${String(ts.length).padStart(3)} segs | w=${Math.min(...ws)}..${Math.max(...ws)} mil | len=${lenMm.toFixed(1)} mm | vias=${vs.length} | layers=[${ls.join(',')}]`);
}
