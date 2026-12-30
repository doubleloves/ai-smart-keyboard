#!/usr/bin/env python3
"""Interactive HTML layout diagram for KEYBOARD (87 ANSI TKL + right extension)."""
import json

rows = [
  ("F", 0.00, [("Esc",0,1),("F1",2,1),("F2",3,1),("F3",4,1),("F4",5,1),("F5",6.5,1),("F6",7.5,1),("F7",8.5,1),("F8",9.5,1),("F9",11,1),("F10",12,1),("F11",13,1),("F12",14,1),("PrtSc",15.25,1),("ScrLk",16.25,1),("Pause",17.25,1)]),
  ("num", 1.25, [("`",0,1),("1",1,1),("2",2,1),("3",3,1),("4",4,1),("5",5,1),("6",6,1),("7",7,1),("8",8,1),("9",9,1),("0",10,1),("-",11,1),("=",12,1),("Bksp",13,2)]),
  ("tab", 2.25, [("Tab",0,1.5),("Q",1.5,1),("W",2.5,1),("E",3.5,1),("R",4.5,1),("T",5.5,1),("Y",6.5,1),("U",7.5,1),("I",8.5,1),("O",9.5,1),("P",10.5,1),("[",11.5,1),("]",12.5,1),("\\",13.5,1.5)]),
  ("caps", 3.25, [("Caps",0,1.75),("A",1.75,1),("S",2.75,1),("D",3.75,1),("F",4.75,1),("G",5.75,1),("H",6.75,1),("J",7.75,1),("K",8.75,1),("L",9.75,1),(";",10.75,1),("'",11.75,1),("Enter",12.75,2.25)]),
  ("shift", 4.25, [("LShift",0,2.25),("Z",2.25,1),("X",3.25,1),("C",4.25,1),("V",5.25,1),("B",6.25,1),("N",7.25,1),("M",8.25,1),(",",9.25,1),(".",10.25,1),("/",11.25,1),("RShift",12.25,2.75)]),
  ("bottom", 5.25, [("LCtrl",0,1.25),("Win",1.25,1.25),("LAlt",2.5,1.25),("Space",3.75,6.25),("RAlt",10,1.25),("Fn",11.25,1.25),("Menu",12.5,1.25),("RCtrl",13.75,1.25)]),
]
nav = [("Ins",15.5,2.25),("Home",16.5,2.25),("PgUp",17.5,2.25),("Del",15.5,3.25),("End",16.5,3.25),("PgDn",17.5,3.25),("Up",16.5,4.25),("Left",15.5,5.25),("Down",16.5,5.25),("Right",17.5,5.25)]

keys = []
for name, y, items in rows:
    for label, x, w in items:
        keys.append({"label": label, "x": x, "y": y, "w": w, "h": 1, "group": "main"})
for label, x, y in nav:
    keys.append({"label": label, "x": x, "y": y, "w": 1, "h": 1, "group": "nav"})
assert len(keys) == 87, len(keys)

html = """<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>KEYBOARD 87 + 右侧扩展区 布局</title>
<style>
body{background:#0e1218;color:#dbe6f5;font-family:-apple-system,"PingFang SC",monospace;margin:0;padding:20px}
h1{font-size:18px;font-weight:600;margin:0 0 4px}
.sub{color:#7f93ad;font-size:12px;margin-bottom:14px}
#board{position:relative;background:#131a24;border:2px solid #c026d3;border-radius:8px;box-shadow:0 0 0 1px #000}
.key{position:absolute;box-sizing:border-box;border:1px solid #7c8ba1;border-radius:5px;background:#1c2532;color:#cfe0f5;
     display:flex;align-items:center;justify-content:center;font-size:11px;cursor:pointer;user-select:none}
.key:hover{background:#27384d;border-color:#38bdf8}
.key.sel{background:#1e3a5f;border-color:#38bdf8;color:#fff}
.key.special{border-color:#f59e0b;color:#fbbf24}
.key.nav{background:#1a2230}
.ext{border:2px dashed #22d3ee;border-radius:8px;background:#0f1c28}
.extlbl{color:#22d3ee;font-size:11px;padding:4px 6px}
.screen{background:#07131f;border:2px solid #38bdf8;border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#7dd3fc;font-size:12px}
.enc{border-radius:50%;background:#1c2532;border:2px solid #a3e635;color:#bef264;display:flex;align-items:center;justify-content:center;font-size:10px}
#info{margin-top:14px;font-size:12px;color:#9fb3c8;line-height:1.7}
#info b{color:#e2e8f0}
.legend span{display:inline-block;margin-right:16px}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.note{color:#fbbf24}
</style></head><body>
<h1>KEYBOARD 布局图 — 标准 87 键（ANSI TKL）+ 右侧扩展区</h1>
<div class="sub">单位 1u = 19.05 mm ｜ 键盘主区位置不变 ｜ 右侧：3.5″ 屏 + 4 自定义键 + EC11 旋钮 ｜ 点击任意键查看编号，可在下方改备注</div>
<div id="board"></div>
<div id="info"></div>
<div class="legend" style="margin-top:10px">
  <span><i class="sw" style="background:#1c2532;border:1px solid #7c8ba1"></i>主键区 87 键</span>
  <span><i class="sw" style="background:#1a2230;border:1px solid #f59e0b"></i>编辑区/方向键</span>
  <span><i class="sw" style="background:#0f1c28;border:1px dashed #22d3ee"></i>右侧扩展区（新增）</span>
</div>
<script>
const U=19.05, EXT=6.5, BW=19.0+EXT+0.7, BH=7.0, S=38;
const board=document.getElementById('board');
board.style.width=(BW*S)+'px'; board.style.height=(BH*S)+'px';
const keys=__KEYS__;
const info=document.getElementById('info');
function show(k){ info.innerHTML='选中：<b>'+k.label+'</b> ｜ 位置 x='+k.x.toFixed(2)+'u y='+k.y.toFixed(2)+'u ｜ 宽 '+k.w+'u ｜ 组：'+k.group+'<br><span class="note">提示：需要调整某个键位置/大小，直接告诉我“把 XX 移到 XX / 改成 2u”即可</span>'; }
keys.forEach((k,i)=>{
  const d=document.createElement('div'); d.className='key'+(k.group==='nav'?' nav':'');
  d.style.left=(k.x*S+2)+'px'; d.style.top=(k.y*S+2)+'px'; d.style.width=(k.w*S-4)+'px'; d.style.height=(k.h*S-4)+'px';
  d.textContent=k.label; d.title='KB'+String(i+1).padStart(2,'0')+' '+k.label;
  d.onclick=()=>{ document.querySelectorAll('.key').forEach(e=>e.classList.remove('sel')); d.classList.add('sel'); show(k); };
  board.appendChild(d);
});
const ext=document.createElement('div'); ext.className='ext';
ext.style.position='absolute'; ext.style.left=(19.15*S)+'px'; ext.style.top=(0.25*S)+'px';
ext.style.width=((EXT-0.25)*S)+'px'; ext.style.height=((BH-0.5)*S)+'px';
ext.innerHTML='<div class="extlbl">右侧扩展区（新增）</div>'; board.appendChild(ext);
const scr=document.createElement('div'); scr.className='screen';
scr.style.position='absolute'; scr.style.left=(19.35*S)+'px'; scr.style.top=(0.55*S)+'px';
scr.style.width=(4.46*S)+'px'; scr.style.height=(2.94*S)+'px';
scr.innerHTML='3.5&quot; IPS 屏<br>480x320<br>85x56 mm'; board.appendChild(scr);
[0,1,2,3].forEach(i=>{
  const k=document.createElement('div'); k.className='key special';
  k.style.position='absolute'; k.style.left=((19.35+i*1.0)*S)+'px'; k.style.top=((3.75)*S)+'px';
  k.style.width=(0.9*S)+'px'; k.style.height=(0.9*S)+'px';
  k.textContent='K'+(94+i); k.title='自定义键 K'+(94+i); board.appendChild(k);
});
const enc=document.createElement('div'); enc.className='enc';
enc.style.position='absolute'; enc.style.left=(19.6*S)+'px'; enc.style.top=(4.95*S)+'px';
enc.style.width=(1.4*S)+'px'; enc.style.height=(1.4*S)+'px'; enc.textContent='ENC 旋钮';
board.appendChild(enc);
info.innerHTML='共 <b>87</b> 主键 + <b>4</b> 自定义键 + <b>1</b> 旋钮（带按压）+ <b>1</b> 块 3.5&quot; 屏（右侧扩展区）<br>点击任意键查看坐标/编号。';
</script></body></html>"""
html = html.replace("__KEYS__", json.dumps(keys, ensure_ascii=False))
open("/Users/yp/Documents/lumix/pcb/keyboard/layout/keyboard_layout.html", "w").write(html)
json.dump({"keys": keys, "board_u": [19.0 + 6.5 + 0.7, 7.0], "ext_u": 6.5}, open("/Users/yp/Documents/lumix/pcb/keyboard/layout/keyboard_layout.json", "w"), ensure_ascii=False, indent=1)
print("keys", len(keys))
