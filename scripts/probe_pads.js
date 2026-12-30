const pads = await eda.pcb_PrimitivePad.getAll(1, undefined);
const nets = {};
for (const p of pads) { const n = p.net||''; nets[n] = (nets[n]||0)+1; }
return { count: pads.length, nets };
