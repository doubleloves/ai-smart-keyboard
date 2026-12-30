#!/usr/bin/env node
'use strict';
/**
 * Fast offline 4-layer PCB router for KEYBOARD Rev0.8.
 * Reads PCB1.epcb2 via lib/drc.js pcbGeometry(), computes DRC-clean tracks & vias
 * across 3 routing layers (L1 Top, L2 Bottom, L16 Inner2) while reserving L15 Inner1
 * (+ L1/L2 with ESP32-S3 antenna keepout) for GND plane pour.
 *
 * Outputs JSON: { tracks: [{net, layer, x1, y1, x2, y2, width}], vias: [{net, x, y, width, hole}], pours: [...] }
 */
const fs = require('fs');
const path = require('path');
const drc = require('../../eda_docs/easyeda-eprj3-skill/scripts/lib/drc');
const G = require('../../eda_docs/easyeda-eprj3-skill/scripts/lib/geom');

const EPCB = process.argv[2] || 'keyboard/rev0.8/project/pcb/PCB1.epcb2';
const OUT = process.argv[3] || '/tmp/rev08_routed.json';

const geo = drc.pcbGeometry(EPCB);
const W = 14488, H = 5197;
const P = 20; // 20 mil grid (fast & clean) with pre-fanout for fine-pitch ICs
const GX = Math.floor(W / P) + 1;
const GY = Math.floor(H / P) + 1;
const NCELLS = GX * GY;

const TW = 6;       // signal width (mil)
const PW = 14;      // power trunk width (mil)
const CLR = 6.3;    // clearance + 0.3 mil safety margin
const EDGE = 24;    // board edge margin (keeps 20 mil vias >= 14 mil from edge, min 12)
const VIA_D = 20;   // 0.5mm pad (annular ring = 4 mil >= minRing 4)
const VIA_H = 12;   // 0.3mm drill (JLC basic)

// 3 routing layers: 0 -> L1 (Top), 1 -> L2 (Bottom), 2 -> L16 (Inner2)
// L15 (Inner1) is dedicated GND plane!
const LAYER_IDS = [1, 2, 16];
const PWR_NETS = new Set(['5V', '3V3', 'VBUS', 'SYS', 'BAT', 'BQ_SW1', 'BQ_SW2', 'BUCK_SW', 'BST_SW', 'BQ_PMID']);

// ESP32-S3 antenna keepout zone (right of U1 pins on right edge: x >= 14050, y: 3340..4180)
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

function segToRectGap(x1, y1, x2, y2, w, r) {
  const seg = { x1, y1, x2, y2 };
  if (G.segIntersectsRect(seg, r)) return -w / 2;
  const corners = [{ x: r.x1, y: r.y1 }, { x: r.x1, y: r.y2 }, { x: r.x2, y: r.y1 }, { x: r.x2, y: r.y2 }];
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

// Precompute pads with rects and spatial hash for fast exact clearance checks
const pads = geo.pads.map((p, idx) => ({
  ...p,
  idx,
  rect: padRect(p)
}));

const BIN = 100;
const BX = Math.ceil(W / BIN) + 1;
const BY = Math.ceil(H / BIN) + 1;
const padBins = new Array(BX * BY);
for (let i = 0; i < padBins.length; i++) padBins[i] = [];
for (const p of pads) {
  const x1 = Math.max(0, Math.floor((p.rect.x1 - 40) / BIN));
  const x2 = Math.min(BX - 1, Math.floor((p.rect.x2 + 40) / BIN));
  const y1 = Math.max(0, Math.floor((p.rect.y1 - 40) / BIN));
  const y2 = Math.min(BY - 1, Math.floor((p.rect.y2 + 40) / BIN));
  for (let by = y1; by <= y2; by++)
    for (let bx = x1; bx <= x2; bx++)
      padBins[by * BX + bx].push(p);
}

function nearbyPads(x1, y1, x2, y2, margin = 40) {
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

// Compute component centroids for radial fanout direction
const compCenter = new Map();
for (const fp of geo.footprints) {
  compCenter.set(fp.ref, {
    x: (fp.rect.x1 + fp.rect.x2) / 2,
    y: (fp.rect.y1 + fp.rect.y2) / 2
  });
}

// Occupancy grids per routing layer (trkOcc stores netId: 0=free, >0=owned by that netId, 65535=shared/multi)
const padOcc = [new Uint8Array(NCELLS), new Uint8Array(NCELLS), new Uint8Array(NCELLS)];
const trkOcc = [new Uint16Array(NCELLS), new Uint16Array(NCELLS), new Uint16Array(NCELLS)];
const viaBlock = new Uint8Array(NCELLS);
const netIdMap = new Map();
function getNetId(net) {
  if (!netIdMap.has(net)) netIdMap.set(net, netIdMap.size + 1);
  return netIdMap.get(net);
}

// Mark board edge and antenna keepout
for (let gy = 0; gy < GY; gy++) {
  for (let gx = 0; gx < GX; gx++) {
    const x = gx * P, y = gy * P;
    if (x < EDGE || y < EDGE || x > W - EDGE || y > H - EDGE || inAntennaKeepout(x, y)) {
      const k = I(gx, gy);
      padOcc[0][k] = 1; padOcc[1][k] = 1; padOcc[2][k] = 1; viaBlock[k] = 1;
    }
  }
}

// Mark pad obstacles: SMD pads (layer 1) block L1; TH pads (layer 12) block all 3 layers; ALL pads block via placement
const PAD_INF = CLR + TW / 2 + 1; // 6.2 + 3 + 1 = 10.2 mil
const VIA_RAD = VIA_D / 2 + CLR + 1; // 10 + 6.2 + 1 = 17.2 mil
for (const p of pads) {
  const r = p.rect;
  const layers = (p.layer === 12) ? [0, 1, 2] : (p.layer === 2 ? [1] : [0]);
  const gx1 = Math.max(0, Math.floor((r.x1 - PAD_INF) / P));
  const gx2 = Math.min(GX - 1, Math.ceil((r.x2 + PAD_INF) / P));
  const gy1 = Math.max(0, Math.floor((r.y1 - PAD_INF) / P));
  const gy2 = Math.min(GY - 1, Math.ceil((r.y2 + PAD_INF) / P));
  for (let gy = gy1; gy <= gy2; gy++) {
    for (let gx = gx1; gx <= gx2; gx++) {
      if (pointToBoxDist(gx * P, gy * P, r) <= PAD_INF) {
        const k = I(gx, gy);
        for (const l of layers) padOcc[l][k] = 1;
      }
    }
  }
  const vx1 = Math.max(0, Math.floor((r.x1 - VIA_RAD) / P));
  const vx2 = Math.min(GX - 1, Math.ceil((r.x2 + VIA_RAD) / P));
  const vy1 = Math.max(0, Math.floor((r.y1 - VIA_RAD) / P));
  const vy2 = Math.min(GY - 1, Math.ceil((r.y2 + VIA_RAD) / P));
  for (let gy = vy1; gy <= vy2; gy++) {
    for (let gx = vx1; gx <= vx2; gx++) {
      if (pointToBoxDist(gx * P, gy * P, r) <= VIA_RAD) viaBlock[I(gx, gy)] = 1;
    }
  }
}

// Track & via spatial storage for exact clearance verification of off-grid stubs
const allTracks = [];
const allVias = [];
const trackBins = [new Array(BX * BY), new Array(BX * BY), new Array(BX * BY)];
for (let l = 0; l < 3; l++) for (let i = 0; i < BX * BY; i++) trackBins[l][i] = [];

function addTrackRecord(net, li, x1, y1, x2, y2, w) {
  const rec = { net, layer: LAYER_IDS[li], li, x1, y1, x2, y2, width: w };
  allTracks.push(rec);
  const bx1 = Math.max(0, Math.floor((Math.min(x1, x2) - 30) / BIN));
  const bx2 = Math.min(BX - 1, Math.floor((Math.max(x1, x2) + 30) / BIN));
  const by1 = Math.max(0, Math.floor((Math.min(y1, y2) - 30) / BIN));
  const by2 = Math.min(BY - 1, Math.floor((Math.max(y1, y2) + 30) / BIN));
  for (let by = by1; by <= by2; by++)
    for (let bx = bx1; bx <= bx2; bx++)
      trackBins[li][by * BX + bx].push(rec);
}

function segmentClearOfOtherCopper(net, li, x1, y1, x2, y2, w) {
  const layerId = LAYER_IDS[li];
  if (Math.min(x1, x2) < EDGE || Math.max(x1, x2) > W - EDGE ||
      Math.min(y1, y2) < EDGE || Math.max(y1, y2) > H - EDGE) return false;
  for (const p of nearbyPads(x1, y1, x2, y2, w + 25)) {
    if (p.net === net) continue;
    if (!(p.layer === layerId || p.layer === 12)) continue;
    if (segToRectGap(x1, y1, x2, y2, w, p.rect) < CLR) return false;
  }
  const seg = { x1, y1, x2, y2, width: w };
  const bx1 = Math.max(0, Math.floor((Math.min(x1, x2) - 30) / BIN));
  const bx2 = Math.min(BX - 1, Math.floor((Math.max(x1, x2) + 30) / BIN));
  const by1 = Math.max(0, Math.floor((Math.min(y1, y2) - 30) / BIN));
  const by2 = Math.min(BY - 1, Math.floor((Math.max(y1, y2) + 30) / BIN));
  for (let by = by1; by <= by2; by++) {
    for (let bx = bx1; bx <= bx2; bx++) {
      for (const t of trackBins[li][by * BX + bx]) {
        if (t.net === net) continue;
        if (segToSegGap(seg, t) < CLR) return false;
      }
    }
  }
  for (const v of allVias) {
    if (v.net === net) continue;
    if (Math.abs(v.x - (x1 + x2) / 2) > Math.abs(x2 - x1) / 2 + 40) continue;
    if (Math.abs(v.y - (y1 + y2) / 2) > Math.abs(y2 - y1) / 2 + 40) continue;
    if (G.pointSegDist(v, seg) - (w + v.width) / 2 < CLR) return false;
  }
  return true;
}

function setOcc(arr, k, nid) {
  const cur = arr[k];
  if (cur === 0 || cur === nid) arr[k] = nid;
  else arr[k] = 65535;
}

function markSegGrid(li, x1, y1, x2, y2, w, net) {
  const nid = net ? getNetId(net) : 65535;
  const rad = w / 2 + TW / 2 + CLR + 0.5;
  const gx1 = Math.max(0, Math.floor((Math.min(x1, x2) - rad) / P));
  const gx2 = Math.min(GX - 1, Math.ceil((Math.max(x1, x2) + rad) / P));
  const gy1 = Math.max(0, Math.floor((Math.min(y1, y2) - rad) / P));
  const gy2 = Math.min(GY - 1, Math.ceil((Math.max(y1, y2) + rad) / P));
  const seg = { x1, y1, x2, y2 };
  const vrad = VIA_D / 2 + w / 2 + CLR + 0.5;
  const vx1 = Math.max(0, Math.floor((Math.min(x1, x2) - vrad) / P));
  const vx2 = Math.min(GX - 1, Math.ceil((Math.max(x1, x2) + vrad) / P));
  const vy1 = Math.max(0, Math.floor((Math.min(y1, y2) - vrad) / P));
  const vy2 = Math.min(GY - 1, Math.ceil((Math.max(y1, y2) + vrad) / P));
  for (let gy = gy1; gy <= gy2; gy++)
    for (let gx = gx1; gx <= gx2; gx++)
      if (G.pointSegDist({ x: gx * P, y: gy * P }, seg) <= rad) setOcc(trkOcc[li], I(gx, gy), nid);
  for (let gy = vy1; gy <= vy2; gy++)
    for (let gx = vx1; gx <= vx2; gx++)
      if (G.pointSegDist({ x: gx * P, y: gy * P }, seg) <= vrad) viaBlock[I(gx, gy)] = 1;
}

function markViaGrid(x, y, net) {
  const nid = net ? getNetId(net) : 65535;
  const rad = VIA_D / 2 + TW / 2 + CLR + 0.5;
  const vrad = VIA_D + CLR + 0.5;
  const isOffGrid = (Math.abs(x - Math.round(x / P) * P) > 0.5) || (Math.abs(y - Math.round(y / P) * P) > 0.5);
  const gx1 = Math.max(0, Math.floor((x - vrad) / P));
  const gx2 = Math.min(GX - 1, Math.ceil((x + vrad) / P));
  const gy1 = Math.max(0, Math.floor((y - vrad) / P));
  const gy2 = Math.min(GY - 1, Math.ceil((y + vrad) / P));
  for (let gy = gy1; gy <= gy2; gy++) {
    for (let gx = gx1; gx <= gx2; gx++) {
      const dx = Math.abs(gx * P - x), dy = Math.abs(gy * P - y);
      const d = Math.hypot(dx, dy);
      const k = I(gx, gy);
      // For off-grid vias, use box check so orthogonal grid segments cannot graze within rad
      if (isOffGrid ? (dx <= rad && dy <= rad) : (d <= rad)) {
        setOcc(trkOcc[0], k, nid); setOcc(trkOcc[1], k, nid); setOcc(trkOcc[2], k, nid);
      }
      if (d <= vrad) viaBlock[k] = 1;
    }
  }
}

// Find legal off-grid escape point(s) on grid for a pad (cardinal axis past pad tip + multi-step dogleg + ALWAYS include via escape to L2/L16)
function findPadEscapes(p, net) {
  const layerOpts = p.layer === 12 ? [0, 1, 2] : (p.layer === 2 ? [1] : [0]);
  const cc = compCenter.get(p.ref) || { x: p.x, y: p.y };
  const ox = p.x - cc.x, oy = p.y - cc.y;

  // Cardinal outward direction along pad's long axis (critical for 0.4/0.5mm QFN & USB-C!)
  let cx_dir = 0, cy_dir = 0;
  if (p.w > p.h * 1.15) {
    cx_dir = ox >= 0 ? 1 : -1;
  } else if (p.h > p.w * 1.15) {
    cy_dir = oy >= 0 ? 1 : -1;
  } else if (Math.abs(ox) >= Math.abs(oy)) {
    cx_dir = ox >= 0 ? 1 : -1;
  } else {
    cy_dir = oy >= 0 ? 1 : -1;
  }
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
  for (let r = 0; r <= 14; r++) {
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

  const valid = [];
  for (const c of cands) {
    // 1. Direct segment from pad center to grid point
    if (segmentClearOfOtherCopper(net, c.li, p.x, p.y, c.px, c.py, TW)) {
      valid.push({ gx: c.gx, gy: c.gy, li: c.li, stub: [[p.x, p.y], [c.px, c.py]] });
      if (valid.length >= 4) break;
      continue;
    }
    // 2. Cardinal dogleg: straight past pad tip along pad axis first, then to grid point
    let found = false;
    for (const [ux, uy] of cardDirs) {
      for (const d of dists) {
        const mx = p.x + ux * d, my = p.y + uy * d;
        if (segmentClearOfOtherCopper(net, c.li, p.x, p.y, mx, my, TW) &&
            segmentClearOfOtherCopper(net, c.li, mx, my, c.px, c.py, TW)) {
          valid.push({ gx: c.gx, gy: c.gy, li: c.li, stub: [[p.x, p.y], [mx, my], [c.px, c.py]] });
          found = true;
          break;
        }
      }
      if (found) break;
    }
    if (valid.length >= 4) break;
  }

  // 3. ALWAYS also offer via-escape options directly onto L2/L16 (including staggered dogleg & exact off-grid via!)
  if (p.layer === 1) {
    let viaAdded = 0;
    const isViaClear = (vx, vy) => {
      if (vx < EDGE + VIA_D / 2 || vx > W - EDGE - VIA_D / 2 || vy < EDGE + VIA_D / 2 || vy > H - EDGE - VIA_D / 2) return false;
      if (inAntennaKeepout(vx, vy)) return false;
      for (const q of nearbyPads(vx, vy, vx, vy, 35)) {
        if (q.net === net) continue;
        if (pointToBoxDist(vx, vy, q.rect) - VIA_D / 2 < CLR) return false;
      }
      for (const v of allVias) {
        if (v.net === net) continue;
        if (Math.hypot(v.x - vx, v.y - vy) - (VIA_D + v.width) / 2 < CLR) return false;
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
    };
    const tryViaAt = (vx, vy, stub) => {
      if (!isViaClear(vx, vy)) return false;
      const vgx = Math.round(vx / P), vgy = Math.round(vy / P);
      if (vgx < 1 || vgy < 1 || vgx >= GX - 1 || vgy >= GY - 1) return false;
      const tx = vgx * P, ty = vgy * P;
      for (const targetLi of [1, 2]) {
        if (padOcc[targetLi][I(vgx, vgy)] || trkOcc[targetLi][I(vgx, vgy)]) continue;
        if (Math.hypot(tx - vx, ty - vy) > 0.01 && !segmentClearOfOtherCopper(net, targetLi, vx, vy, tx, ty, TW)) continue;
        valid.push({ gx: vgx, gy: vgy, li: targetLi, stub, stubLayer: 0, viaAt: [vx, vy], postViaStub: Math.hypot(tx - vx, ty - vy) > 0.01 ? [[vx, vy], [tx, ty]] : null });
        viaAdded++;
        return true;
      }
      return false;
    };
    for (const [ux, uy] of cardDirs) {
      for (const d of [Math.round(halfMajor + 18), Math.round(halfMajor + 32), Math.round(halfMajor + 50), Math.round(halfMajor + 75), Math.round(halfMajor + 105)]) {
        const mx = p.x + ux * d, my = p.y + uy * d;
        if (!segmentClearOfOtherCopper(net, 0, p.x, p.y, mx, my, TW)) continue;
        if (tryViaAt(mx, my, [[p.x, p.y], [mx, my]])) {
          if (viaAdded >= 4) break;
          continue;
        }
        // Try sideways jog from (mx, my) to drop via
        const px_dir = -uy, py_dir = ux;
        for (const s of [20, -20, 40, -40, 60, -60]) {
          const jx = mx + px_dir * s, jy = my + py_dir * s;
          if (!segmentClearOfOtherCopper(net, 0, mx, my, jx, jy, TW)) continue;
          if (tryViaAt(jx, jy, [[p.x, p.y], [mx, my], [jx, jy]])) {
            if (viaAdded >= 4) break;
          }
        }
        if (viaAdded >= 4) break;
      }
      if (viaAdded >= 4) break;
    }
  }

  return valid;
}

// Fast binary-heap A* across 3 layers (0=L1, 1=L2, 2=L16)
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
  // Directional bias: L1/L16 prefer horizontal, L2 prefers vertical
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

    // 4-neighbor moves on same layer
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let d = 0; d < 4; d++) {
      const nx = gx + dirs[d][0], ny = gy + dirs[d][1];
      if (nx < 1 || ny < 1 || nx >= GX - 1 || ny >= GY - 1) continue;
      const nkCell = I(nx, ny);
      const nIdx = li * NCELLS + nkCell;
      if (!goalSet.has(nIdx)) {
        const occ = trkOcc[li][nkCell];
        if (padOcc[li][nkCell] || (occ !== 0 && occ !== nid)) continue;
      }
      // Extra clearance for wider power tracks on L16/L2
      const isHoriz = (d < 2);
      let stepCost = 10;
      if (li === 1 && isHoriz) stepCost = 12;      // L2 prefers vertical
      if (li !== 1 && !isHoriz) stepCost = 12;     // L1/L16 prefer horizontal
      if (isPower && li === 2) stepCost -= 2;      // Power prefers L16
      const ng = curG + stepCost;
      if (visitedGen[nIdx] === genId && gScore[nIdx] <= ng) continue;
      visitedGen[nIdx] = genId;
      gScore[nIdx] = ng;
      parentState[nIdx] = cur;
      const h = (Math.abs(nx - goalX) + Math.abs(ny - goalY)) * 10;
      heap.push(ng + h, nIdx);
    }

    // Layer change via (if via allowed at this cell)
    if (!viaBlock[rem]) {
      for (let ol = 0; ol < 3; ol++) {
        if (ol === li) continue;
        const occ = trkOcc[ol][rem];
        if (padOcc[ol][rem] || (occ !== 0 && occ !== nid)) continue;
        const nIdx = ol * NCELLS + rem;
        const viaCost = (isPower && ol === 2) ? 45 : 65;
        const ng = curG + viaCost;
        if (visitedGen[nIdx] === genId && gScore[nIdx] <= ng) continue;
        visitedGen[nIdx] = genId;
        gScore[nIdx] = ng;
        parentState[nIdx] = cur;
        const h = (Math.abs(gx - goalX) + Math.abs(gy - goalY)) * 10;
        heap.push(ng + h, nIdx);
      }
    }
  }
  return null;
}

// Group pads by net
const nets = new Map();
for (const p of pads) {
  if (!p.net || p.net === 'NC' || p.net === 'GND') continue;
  if (!nets.has(p.net)) nets.set(p.net, []);
  nets.get(p.net).push(p);
}

// Order nets:
// 1. Small/medium signal nets (2..6 pads) including fine-pitch IC nets
// 2. Power nets (5V, 3V3, SYS, BAT, VBUS) — prefer L16
// 3. Matrix ROW/COL nets (9..11 pads)
const netList = [...nets.keys()].filter(n => nets.get(n).length >= 2);
netList.sort((a, b) => {
  const rank = (n) => {
    if (n === 'PMIC_INT' || n === 'BAT' || n === 'BQ_REGN' || n === 'I2C1_SDA' || n === 'I2C1_SCL') return -1;
    if (n.startsWith('USB_') || n.startsWith('CC')) return 0;
    if (n === 'VBUS') return 1;
    if (n.startsWith('BQ_') || n.startsWith('BST_') || n.startsWith('BUCK_')) return 1;
    if (n.startsWith('I2C') || n.startsWith('DISP_') || n.startsWith('TP_') || n === 'FUEL_ALRT' || n === 'PMIC_INT') return 2;
    if (PWR_NETS.has(n)) return 3;
    if (n.startsWith('KEY') || n.startsWith('RGB_')) return 4;
    if (n === 'COL6' || n === 'COL7' || n === 'COL8' || n === 'COL9') return 3.5;
    if (n.startsWith('ROW') || n.startsWith('COL')) return 5;
    return 2;
  };
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  return nets.get(a).length - nets.get(b).length;
});

// Pre-fanout pass for fine-pitch ICs (U2, U3, U5, U6, U7, J1) BEFORE any long tracks are routed!
// Bridges adjacent same-net pads and reserves a clean outward escape stub/via per pad cluster.
const preEscByPad = new Map(); // pad.idx -> escape object (already committed!)
const preBridgedUF = new Map(); // net -> Map(pad.idx -> root pad.idx)

for (const ref of ['J1', 'U2', 'U3', 'U5', 'U6', 'U7']) {
  const rPads = pads.filter(p => p.ref === ref && p.net && p.net !== 'NC' && p.net !== 'GND');
  // Group by net within this IC
  const byN = new Map();
  for (const p of rPads) {
    if (!byN.has(p.net)) byN.set(p.net, []);
    byN.get(p.net).push(p);
  }
  // Bridge adjacent same-net pads first
  const reps = [];
  for (const [net, nps] of byN) {
    const uf = nps.map((_, i) => i);
    const find = (x) => { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; };
    for (let i = 0; i < nps.length; i++) {
      for (let j = i + 1; j < nps.length; j++) {
        if (Math.hypot(nps[i].x - nps[j].x, nps[i].y - nps[j].y) > 90) continue;
        const li = nps[i].layer === 2 ? 1 : 0;
        if (segmentClearOfOtherCopper(net, li, nps[i].x, nps[i].y, nps[j].x, nps[j].y, TW)) {
          addTrackRecord(net, li, nps[i].x, nps[i].y, nps[j].x, nps[j].y, TW);
          markSegGrid(li, nps[i].x, nps[i].y, nps[j].x, nps[j].y, TW, net);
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
  // Sort reps clockwise around IC center so adjacent pins fan out at staggered distances!
  const icCenter = compCenter.get(ref) || { x: 0, y: 0 };
  reps.sort((a, b) => Math.atan2(a.pads[0].y - icCenter.y, a.pads[0].x - icCenter.x) -
                      Math.atan2(b.pads[0].y - icCenter.y, b.pads[0].x - icCenter.x));

  // Fan out each pin cluster cleanly outward, staggering distance & alternating L1 / L2-via / L16-via!
  let repIdx = 0;
  for (const { net, pads: grp } of reps) {
    const mode = repIdx++ % 3; // 0: L1, 1: via to L2, 2: via to L16
    let chosen = null;
    if (ref === 'U2' || ref === 'U7') {
      // Explicit staggered radial fanout onto alternating L2/L16 with 40-mil radial spacing
      const staggerD = [36, 76, 116, 156, 96, 56][repIdx % 6];
      const targetLi = (repIdx % 2 === 0) ? 1 : 2;
      for (const p of grp) {
        const ox = p.x - icCenter.x, oy = p.y - icCenter.y;
        let ux = 0, uy = 0;
        if (Math.abs(ox) > Math.abs(oy)) ux = ox >= 0 ? 1 : -1;
        else uy = oy >= 0 ? 1 : -1;
        const halfM = Math.max(p.w, p.h) / 2;
        for (const extra of [staggerD, staggerD + 40, staggerD + 80, 40, 80, 120, 160]) {
          const mx = p.x + ux * (halfM + extra), my = p.y + uy * (halfM + extra);
          const gx = Math.round(mx / P), gy = Math.round(my / P);
          if (gx < 2 || gy < 2 || gx >= GX - 2 || gy >= GY - 2) continue;
          const gxPt = gx * P, gyPt = gy * P;
          if (!segmentClearOfOtherCopper(net, 0, p.x, p.y, mx, my, TW)) continue;
          if (!viaBlock[I(gx, gy)] && !padOcc[targetLi][I(gx, gy)] && trkOcc[targetLi][I(gx, gy)] === 0 &&
              segmentClearOfOtherCopper(net, 0, mx, my, gxPt, gyPt, TW)) {
            // Ensure at least 2 cardinal neighbors on targetLi are free so it's never trapped!
            let freeN = 0;
            for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
              const nk = I(gx + dx, gy + dy);
              if (!padOcc[targetLi][nk] && trkOcc[targetLi][nk] === 0) freeN++;
            }
            if (freeN >= 2) {
              chosen = { gx, gy, li: targetLi, stub: [[p.x, p.y], [mx, my], [gxPt, gyPt]], stubLayer: 0, viaAt: [gxPt, gyPt], pad: p };
              break;
            }
          }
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
      if (Math.hypot(x2 - x1, y2 - y1) > 0.01) {
        addTrackRecord(net, sli, x1, y1, x2, y2, TW);
        markSegGrid(sli, x1, y1, x2, y2, TW, net);
      }
    }
    if (chosen.viaAt) {
      const [vx, vy] = chosen.viaAt;
      allVias.push({ net, x: vx, y: vy, width: VIA_D, hole: VIA_H });
      markViaGrid(vx, vy, net);
    }
    if (chosen.postViaStub) {
      const [a, b] = chosen.postViaStub;
      addTrackRecord(net, chosen.li, a[0], a[1], b[0], b[1], TW);
      markSegGrid(chosen.li, a[0], a[1], b[0], b[1], TW, net);
    }
    for (const p of grp) preEscByPad.set(p.idx, { li: chosen.li, gx: chosen.gx, gy: chosen.gy, pad: p, preCommitted: true });
  }
}
console.log(`Pre-fanned out ${preEscByPad.size} fine-pitch IC pads.`);

let routedNets = 0;
const failedNets = [];

for (const net of netList) {
  const pts = nets.get(net);
  const isPwr = PWR_NETS.has(net);
  const w = isPwr ? 10 : TW; // 10 mil power on 20 mil grid leaves 10 mil gap (> 6.2 mil)

  // Step 0: Directly bridge adjacent same-net pads on the same component (e.g., U2.2-U2.3, J1.A6-J1.B6)
  // so they form a single super-node and only need one shared escape!
  const uf = pts.map((_, idx) => idx);
  const ufind = (x) => { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; };
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (pts[i].ref !== pts[j].ref) continue;
      if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) > 90) continue;
      const li = pts[i].layer === 2 ? 1 : 0;
      if (segmentClearOfOtherCopper(net, li, pts[i].x, pts[i].y, pts[j].x, pts[j].y, TW)) {
        addTrackRecord(net, li, pts[i].x, pts[i].y, pts[j].x, pts[j].y, TW);
        markSegGrid(li, pts[i].x, pts[i].y, pts[j].x, pts[j].y, TW, net);
        uf[ufind(i)] = ufind(j);
      }
    }
  }

  // Group pads into bridged clusters; each cluster only needs >=1 pad with a legal escape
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
    if (!allEscs.length) {
      missingCluster = cpads;
      break;
    }
    clusters.push({ pad: cpads[0], pads: cpads, escs: allEscs });
  }
  if (missingCluster) {
    failedNets.push({ net, reason: 'no_escape', pads: missingCluster.map(p => `${p.ref}.${p.num}`) });
    continue;
  }
  if (clusters.length < 2) { routedNets++; continue; }

  // Prim's MST ordering for connecting pad clusters
  const connected = [clusters[0]];
  const remaining = clusters.slice(1);
  const committedStubs = new Set(); // pad.idx whose stub has been emitted
  const netGridNodes = []; // already-routed grid nodes for Steiner tapping!
  let netFailed = false;

  const commitStub = (pe, chosenEsc) => {
    if (committedStubs.has(pe.pad.idx)) return;
    committedStubs.add(pe.pad.idx);
    if (chosenEsc.preCommitted) {
      netGridNodes.push({ li: chosenEsc.li, gx: chosenEsc.gx, gy: chosenEsc.gy });
      return;
    }
    const s = chosenEsc.stub;
    const sli = chosenEsc.stubLayer !== undefined ? chosenEsc.stubLayer : chosenEsc.li;
    for (let k = 0; k < s.length - 1; k++) {
      const [x1, y1] = s[k], [x2, y2] = s[k + 1];
      if (Math.hypot(x2 - x1, y2 - y1) > 0.01) {
        addTrackRecord(net, sli, x1, y1, x2, y2, TW);
        markSegGrid(sli, x1, y1, x2, y2, TW, net);
      }
    }
    if (chosenEsc.viaAt) {
      const [vx, vy] = chosenEsc.viaAt;
      allVias.push({ net, x: vx, y: vy, width: VIA_D, hole: VIA_H });
      markViaGrid(vx, vy, net);
    }
    if (chosenEsc.postViaStub) {
      const [a, b] = chosenEsc.postViaStub;
      addTrackRecord(net, chosenEsc.li, a[0], a[1], b[0], b[1], TW);
      markSegGrid(chosenEsc.li, a[0], a[1], b[0], b[1], TW, net);
    }
    netGridNodes.push({ li: chosenEsc.li, gx: chosenEsc.gx, gy: chosenEsc.gy });
  };

  while (remaining.length) {
    // Pick closest (connected, remaining) pair
    let bestCi = 0, bestRi = 0, bestD = 1e9;
    for (let ri = 0; ri < remaining.length; ri++) {
      const rp = remaining[ri].pad;
      for (let ci = 0; ci < connected.length; ci++) {
        const cp = connected[ci].pad;
        const d = Math.hypot(rp.x - cp.x, rp.y - cp.y);
        if (d < bestD) { bestD = d; bestCi = ci; bestRi = ri; }
      }
    }
    const target = remaining.splice(bestRi, 1)[0];
    const source = connected[bestCi];

    // Build start set: either existing netGridNodes (Steiner!) + source's escape nodes
    const starts = [];
    if (netGridNodes.length) {
      // pick up to 20 closest netGridNodes to target for fast Steiner tapping
      const sortedNodes = netGridNodes.slice().sort((a, b) =>
        Math.hypot(a.gx * P - target.pad.x, a.gy * P - target.pad.y) -
        Math.hypot(b.gx * P - target.pad.x, b.gy * P - target.pad.y)
      );
      for (const n of sortedNodes.slice(0, 20)) starts.push(n);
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

    const path = astar(starts, goalSet, gx0, gy0, isPwr, getNetId(net));
    if (!path) {
      netFailed = true;
      failedNets.push({ net, reason: 'astar_fail', from: `${source.pad.ref}.${source.pad.num}`, to: `${target.pad.ref}.${target.pad.num}` });
      break;
    }

    // Commit source stub if first connection
    if (!committedStubs.has(source.pad.idx)) {
      const p0 = path[0];
      const se = source.escs.find(e => e.li === p0.li && e.gx === p0.gx && e.gy === p0.gy) || source.escs[0];
      commitStub(source, se);
    }
    // Commit target stub
    const pEnd = path[path.length - 1];
    const te = goalByState.get(pEnd.li * NCELLS + I(pEnd.gx, pEnd.gy)) || target.escs[0];
    commitStub(target, te);

    // Emit merged collinear segments & vias along path
    let i = 0;
    while (i < path.length - 1) {
      const a = path[i];
      if (a.li !== path[i + 1].li) {
        const vx = a.gx * P, vy = a.gy * P;
        allVias.push({ net, x: vx, y: vy, width: VIA_D, hole: VIA_H });
        markViaGrid(vx, vy, net);
        i++;
        continue;
      }
      let j = i + 1;
      while (j + 1 < path.length && path[j].li === a.li && path[j + 1].li === a.li &&
             ((path[j].gx - a.gx) * (path[j + 1].gy - path[j].gy) === (path[j].gy - a.gy) * (path[j + 1].gx - path[j].gx))) {
        j++;
      }
      const b = path[j];
      const x1 = a.gx * P, y1 = a.gy * P, x2 = b.gx * P, y2 = b.gy * P;
      let segW = TW;
      if (isPwr) {
        const cands = (a.li === 2) ? [PW, 10, 8, TW] : [10, 8, TW];
        for (const cw of cands) {
          if (segmentClearOfOtherCopper(net, a.li, x1, y1, x2, y2, cw)) { segW = cw; break; }
        }
      }
      addTrackRecord(net, a.li, x1, y1, x2, y2, segW);
      markSegGrid(a.li, x1, y1, x2, y2, segW, net);
      // Sample nodes for Steiner reuse
      for (let k = i; k <= j; k += 2) {
        netGridNodes.push({ li: path[k].li, gx: path[k].gx, gy: path[k].gy });
      }
      i = j;
    }
    connected.push(target);
  }

  if (!netFailed) routedNets++;
}

// GND pour polygon (with ESP32-S3 antenna keepout notch on right edge: x >= 14050, y: 3340..4180)
const m = 16; // 16 mil from board edge (> 12 mil)
const gndPoly = [
  [m, m],
  [W - m, m],
  [W - m, 3340],
  [14050, 3340],
  [14050, 4180],
  [W - m, 4180],
  [W - m, H - m],
  [m, H - m]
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

console.log(`Routed ${routedNets}/${netList.length} nets | tracks=${allTracks.length}, vias=${allVias.length}, failed=${failedNets.length}`);
if (failedNets.length) {
  console.log('Failed nets:', failedNets.slice(0, 20));
}

// Fast built-in clearance self-check (D001 & D003)
let selfD001 = 0, selfD003 = 0;
for (const v of allVias) {
  if (v.x - v.width / 2 < 12 || v.y - v.width / 2 < 12 || W - (v.x + v.width / 2) < 12 || H - (v.y + v.width / 2) < 12) {
    selfD003++;
  }
}
for (const t of allTracks) {
  if (Math.min(t.x1, t.x2) - t.width / 2 < 12 || Math.min(t.y1, t.y2) - t.width / 2 < 12 ||
      W - (Math.max(t.x1, t.x2) + t.width / 2) < 12 || H - (Math.max(t.y1, t.y2) + t.width / 2) < 12) {
    selfD003++;
  }
  for (const v of allVias) {
    if (v.net === t.net) continue;
    if (Math.abs(v.x - (t.x1 + t.x2) / 2) > Math.abs(t.x2 - t.x1) / 2 + 40) continue;
    if (Math.abs(v.y - (t.y1 + t.y2) / 2) > Math.abs(t.y2 - t.y1) / 2 + 40) continue;
    const gap = G.pointSegDist(v, t) - (t.width + v.width) / 2;
    if (gap < 6.0) {
      selfD001++;
      if (selfD001 <= 8) console.log(`  [selfD001] track(${t.net}, w=${t.width}) vs via(${v.net}) gap=${gap.toFixed(2)} at (${v.x},${v.y})`);
    }
  }
}
console.log(`Self-check: track-via D001=${selfD001}, edge D003=${selfD003}`);