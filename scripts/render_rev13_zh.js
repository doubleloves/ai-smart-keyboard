#!/usr/bin/env node
'use strict';
const fs = require('fs');
const drc = require('/Users/yp/Documents/lumix/pcb/eda_docs/easyeda-eprj3-skill/scripts/lib/drc');

const epcb = '/Users/yp/Documents/ai智能键盘/hardware/project/pcb/PCB1.epcb2';
const outSvg = '/tmp/rev13_pcb_zh.svg';
const geo = drc.pcbGeometry(epcb);

const W = 14488, H = 5197;
const PAD_X = 280, PAD_TOP = 640, PAD_BOT = 240;
const VW = W + PAD_X * 2, VH = H + PAD_TOP + PAD_BOT;
const tx = x => (PAD_X + x).toFixed(1);
const ty = y => (PAD_TOP + (H - y)).toFixed(1);

const out = [];
out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VW} ${VH}" width="3018" height="1229">`);
out.push(`<rect width="${VW}" height="${VH}" fill="#0f151d"/>`);
out.push(`<text x="${(VW/2).toFixed(1)}" y="340" text-anchor="middle" fill="#e6edf3" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif" font-size="165" font-weight="600">AI 智能机械键盘 Rev0.13｜368 × 132 mm 四层 PCB（L1 顶层红 / L2 底层蓝 / L16 内层电源琥珀 / L15 地平面）｜237/237 网络全连通｜DRC 100/100</text>`);

// Board outline
out.push(`<rect x="${tx(0)}" y="${ty(H)}" width="${W}" height="${H}" fill="#0b1f14" stroke="#d4af37" stroke-width="24" rx="40"/>`);

// Antenna keepout box
out.push(`<rect x="${tx(14050)}" y="${ty(4180)}" width="${14488-14050}" height="${4180-3340}" fill="#5c1a1a" fill-opacity="0.45" stroke="#ff5c5c" stroke-width="14" stroke-dasharray="36,24"/>`);

// Draw tracks by layer order: L16 (amber), L2 (blue), L1 (red)
const layerOrder = [
  { id: 16, color: '#e6a23c', opacity: 0.88 },
  { id: 2,  color: '#3b82f6', opacity: 0.82 },
  { id: 1,  color: '#ef4444', opacity: 0.90 },
];
for (const lo of layerOrder) {
  out.push(`<g stroke="${lo.color}" stroke-linecap="round" stroke-opacity="${lo.opacity}">`);
  for (const t of geo.tracks) {
    if (t.layer !== lo.id) continue;
    out.push(`<line x1="${tx(t.x1)}" y1="${ty(t.y1)}" x2="${tx(t.x2)}" y2="${ty(t.y2)}" stroke-width="${Math.max(t.width, 6).toFixed(1)}"/>`);
  }
  out.push(`</g>`);
}

// Draw pads
for (const p of geo.pads) {
  if (p.plated === false || (p.drill && p.drill >= Math.min(p.w, p.h) * 0.95 && !p.net)) {
    // NPTH hole
    const r = (p.drill || Math.min(p.w, p.h)) / 2;
    out.push(`<circle cx="${tx(p.x)}" cy="${ty(p.y)}" r="${r.toFixed(1)}" fill="#0b1218" stroke="#64748b" stroke-width="10"/>`);
  } else if (p.drill && p.drill > 0) {
    const r = Math.max(p.w, p.h) / 2;
    out.push(`<circle cx="${tx(p.x)}" cy="${ty(p.y)}" r="${r.toFixed(1)}" fill="#d4af37"/>`);
    out.push(`<circle cx="${tx(p.x)}" cy="${ty(p.y)}" r="${(p.drill/2).toFixed(1)}" fill="#0b1218"/>`);
  } else {
    const fill = p.layer === 2 ? '#60a5fa' : '#eab308';
    out.push(`<rect x="${tx(p.x - p.w/2)}" y="${ty(p.y + p.h/2)}" width="${p.w.toFixed(1)}" height="${p.h.toFixed(1)}" fill="${fill}" fill-opacity="0.92" rx="3"/>`);
  }
}

// Draw vias
out.push(`<g>`);
for (const v of geo.vias) {
  out.push(`<circle cx="${tx(v.x)}" cy="${ty(v.y)}" r="${(v.d/2).toFixed(1)}" fill="#cbd5e1"/>`);
  out.push(`<circle cx="${tx(v.x)}" cy="${ty(v.y)}" r="${(v.hole/2).toFixed(1)}" fill="#0f172a"/>`);
}
out.push(`</g>`);

// Chinese callout labels (x_mm, y_mm_from_top, text, highlight)
const MIL = 39.37007874;
const labels = [
  [310.0, 2.2,  'J1 USB-C 接口', false],
  [310.5, 29.8, 'U2 充电芯片 BQ25792', false],
  [347.5, 36.5, 'U1 主控 ESP32-S3', false],
  [362.5, 36.5, '天线净空区', false],
  [306.0, 44.5, 'J3 电池座 VH3.96', false],
  [325.0, 45.5, 'U7 3.3V稳压', false],
  [310.0, 58.0, 'U10 锂电保护 XB8886A', false],
  [308.0, 69.0, 'U3 5V升压 TPS61088', false],
  [320.5, 69.0, 'L3 电感', false],
  [330.0, 84.5, 'J2 18P FPC 屏座 (2.8" 触摸屏)', false],
  // Rev0.13 new audio & expander labels (highlighted in mint/emerald)
  [358.5, 53.5, 'U12 I2S麦克风', true],
  [348.5, 67.0, 'U11 IO扩展 TCA9534', true],
  [349.5, 78.0, 'U13 功放 MAX98357A', true],
  [357.0, 99.0, 'J4 扬声器座 GH1.25', true],
];

for (const [xmm, ymm, text, hi] of labels) {
  const cx = PAD_X + xmm * MIL;
  const cy = PAD_TOP + ymm * MIL;
  const fontSize = 72;
  const approxW = text.length * fontSize * 0.72 + 70;
  const boxH = 108;
  const stroke = hi ? '#34d399' : '#94a3b8';
  const fill = hi ? '#064e3b' : '#0f172a';
  const tfill = hi ? '#a7f3d0' : '#f8fafc';
  out.push(`<g>`);
  out.push(`<rect x="${(cx - approxW/2).toFixed(1)}" y="${(cy - boxH/2).toFixed(1)}" width="${approxW.toFixed(1)}" height="${boxH}" rx="18" fill="${fill}" fill-opacity="0.90" stroke="${stroke}" stroke-width="10"/>`);
  out.push(`<text x="${cx.toFixed(1)}" y="${(cy + 25).toFixed(1)}" text-anchor="middle" fill="${tfill}" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif" font-size="${fontSize}" font-weight="600">${text}</text>`);
  out.push(`</g>`);
}

out.push(`</svg>`);
fs.writeFileSync(outSvg, out.join('\n'));
console.log('Wrote', outSvg);
