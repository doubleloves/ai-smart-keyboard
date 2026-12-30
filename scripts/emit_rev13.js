#!/usr/bin/env node
'use strict';
const fs = require('fs');
const eprj3 = require('/Users/yp/Documents/lumix/pcb/eda_docs/easyeda-eprj3-skill/scripts/lib/eprj3');

const pcbPath = '/Users/yp/Documents/ai智能键盘/hardware/project/pcb/PCB1.epcb2';
const r12Path = '/Users/yp/Documents/ai智能键盘/rev0.12/project/pcb/PCB1.epcb2';
const routed = JSON.parse(fs.readFileSync('/tmp/rev13_routed.json', 'utf8'));

const getType = (line) => {
  const parts = line.split('||');
  if (parts.length < 2) return null;
  try { return JSON.parse(parts[0]).type; } catch { return null; }
};

const rawLines = fs.readFileSync(pcbPath, 'utf8').split('\n').filter(Boolean);
const baseLines = rawLines.filter(line => {
  if (line.includes('|||')) return false;
  const tp = getType(line);
  if (tp === 'LINE' || tp === 'VIA' || tp === 'POUR') return false;
  return true;
});

const r12Pours = fs.readFileSync(r12Path, 'utf8').split('\n').filter(line => {
  if (!line || line.includes('|||')) return false;
  return getType(line) === 'POUR';
});

const outLines = [...baseLines];
let ticket = 50000;
for (const t of routed.tracks) {
  outLines.push(eprj3.pcbTrackLine({
    netName: t.net,
    layerId: t.layer,
    startX: t.x1,
    startY: t.y1,
    endX: t.x2,
    endY: t.y2,
    width: t.width,
    ticketBase: ticket++
  }));
}
for (const v of routed.vias) {
  outLines.push(eprj3.pcbViaLine({
    netName: v.net,
    x: v.x,
    y: v.y,
    holeDiameter: v.hole || v.drill || 12,
    viaDiameter: v.width || 20,
    ticketBase: ticket++
  }));
}
for (const pl of r12Pours) outLines.push(pl);

fs.writeFileSync(pcbPath, outLines.join('\n') + '\n');
console.log(`Emitted rev0.13: base=${baseLines.length}, tracks=${routed.tracks.length}, vias=${routed.vias.length}, pours=${r12Pours.length}`);
