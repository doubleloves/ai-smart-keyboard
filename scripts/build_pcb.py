#!/usr/bin/env python3
"""Generate design with PCB placement for KEYBOARD (stage 3).
- 87-key ANSI TKL switch positions (mm -> mil), pitch 19.05mm = 750mil
- 4 custom keys + encoder in top-right extension
- display region top-right
- power/MCU/storage placed in a compact block (left-bottom / spare area)
- 4-layer board 1600 x 560 mm? -> board outline 3700 x 1500 mil (~94 x 38 cm) standard TKL
Footprint pads are NOT emitted: build relies on library footprints (client import).
"""
import json, math

PATH = '/tmp/design_full.json'
OUT = '/tmp/design_pcb.json'

d = json.load(open(PATH))
U = 750  # mil per 1u

# ---- key positions in U (x right, y down from top-left F row) ----
keypos = []
def row(y, items, w):
    for x, name in items:
        keypos.append((x + w/2.0, y + 0.5))  # switch center in U
# F row
frow = [(0.00,'Esc'),(2.00,'F1'),(3.00,'F2'),(4.00,'F3'),(5.00,'F4'),(6.50,'F5'),(7.50,'F6'),(8.50,'F7'),(9.50,'F8'),(11.00,'F9'),(12.00,'F10'),(13.00,'F11'),(14.00,'F12'),(15.25,'PrtSc'),(16.25,'ScrLk'),(17.25,'Pause')]
row(0.0, frow, 1)
num = [(0.00,'`'),(1.00,'1'),(2.00,'2'),(3.00,'3'),(4.00,'4'),(5.00,'5'),(6.00,'6'),(7.00,'7'),(8.00,'8'),(9.00,'9'),(10.00,'0'),(11.00,'-'),(12.00,'=')]
for x,n in num: keypos.append((x+0.5, 1.25+0.5))
keypos.append((14.0, 1.25+0.5))          # Backspace 2u center at 13+1
tab=[(0.00,'Tab'),(1.50,'Q'),(2.50,'W'),(3.50,'E'),(4.50,'R'),(5.50,'T'),(6.50,'Y'),(7.50,'U'),(8.50,'I'),(9.50,'O'),(10.50,'P'),(11.50,'['),(12.50,']')]
for x,n in tab: keypos.append((x+ (0.75 if n=='Tab' else 0.5), 2.25+0.5))
keypos.append((14.0, 2.25+0.5))          # backslash 1.5u center
cap=[(0.00,'Caps'),(1.75,'A'),(2.75,'S'),(3.75,'D'),(4.75,'F'),(5.75,'G'),(6.75,'H'),(7.75,'J'),(8.75,'K'),(9.75,'L'),(10.75,';'),(11.75,"'")]
for x,n in cap: keypos.append((x+(0.875 if n=='Caps' else 0.5), 3.25+0.5))
keypos.append((14.0, 3.25+0.5))          # Enter 2.25u center
sh=[(0.00,'LShift'),(2.25,'Z'),(3.25,'X'),(4.25,'C'),(5.25,'V'),(6.25,'B'),(7.25,'N'),(8.25,'M'),(9.25,','),(10.25,'.'),(11.25,'/')]
for x,n in sh: keypos.append((x+(1.125 if n=='LShift' else 0.5), 4.25+0.5))
keypos.append((14.0, 4.25+0.5))          # RShift 2.75u center
bt=[(0.00,'LCtrl'),(1.25,'Win'),(2.50,'LAlt'),(6.875,'Space'),(10.0,'RAlt'),(11.25,'Fn'),(12.50,'Menu'),(13.75,'RCtrl')]
for x,n in bt: keypos.append((x+(0.625 if n not in ('Space',) else 3.125), 5.25+0.5))
# nav cluster (15.5..17.5, rows 2.25..3.25), arrows row 4.25/5.25
for x,n in [(15.5,'Ins'),(16.5,'Home'),(17.5,'PgUp')]: keypos.append((x+0.5, 2.25+0.5))
for x,n in [(15.5,'Del'),(16.5,'End'),(17.5,'PgDn')]: keypos.append((x+0.5, 3.25+0.5))
keypos.append((16.5, 4.25+0.5))  # Up
for x,n in [(15.5,'Left'),(16.5,'Down'),(17.5,'Right')]: keypos.append((x+0.5, 5.25+0.5))

assert len(keypos) == 87, len(keypos)

# custom keys + encoder in top-right (above nav, x 15.5-18, y 0-1.5)
extra = [
    ('K88', (15.75, 0.95)), ('K89', (16.75, 0.95)),
    ('K90', (17.75, 0.95)), ('K91', (18.75, 0.95)),
    ('SW1', (15.75, 2.05)),
]

# board outline
BOARD_W = int(19.0 * U) + 900   # ~ 15150 mil
BOARD_H = int(6.9 * U) + 5200   # main strip + passive grid
MARGIN_X = 450
MARGIN_Y = 450

placed = {}
def put(ref, x, y, angle=0):
    placed[ref] = [int(round(x)), int(round(y)), angle]

# switches K1..K87 -> positions; K93..K96 custom; SW1 encoder
sw_refs = [f"K{i}" for i in range(1, 88)]
for ref, (cx, cy) in zip(sw_refs, keypos):
    put(ref, MARGIN_X + cx * U, MARGIN_Y + cy * U)
for ref, (cx, cy) in extra:
    put(ref, MARGIN_X + cx * U, MARGIN_Y + cy * U)
# extra matrix keys K88..K97 (97 total): put below main block, staggered
for n, ref in enumerate([f"K{i}" for i in range(88, 98)]):
    put(ref, MARGIN_X + 400 + n * 500, MARGIN_Y + int(6.55 * U) + 200)

# LEDs: LED1..LED93 (93) + LED0 + LED94 (95) + LED95? Actually LED0 + LED1..93 + LED94
led_refs = ["LED0"] + [f"LED{i}" for i in range(1, 94)] + ["LED94"]
# place LED near each switch: offsets alternating (above/below switch)
for idx, ref in enumerate(led_refs[:87]):
    cx, cy = keypos[idx]
    put(ref, MARGIN_X + cx * U, MARGIN_Y + cy * U - 210)
for idx, ref in enumerate(led_refs[87:]):
    if idx < len(extra):
        cx, cy = extra[idx][1]
        put(ref, MARGIN_X + cx * U + 120, MARGIN_Y + cy * U + 200)
    else:
        put(ref, MARGIN_X + 900 + (idx - len(extra)) * 700, MARGIN_Y + int(7.0 * U) + 1100)
# diodes D1..D97: next to switches
for idx in range(1, 98):
    ref = f"D{idx}"
    if idx <= 87:
        cx, cy = keypos[idx - 1]
        put(ref, MARGIN_X + cx * U + 240, MARGIN_Y + cy * U + 120)
    else:
        k = idx - 88
        put(ref, MARGIN_X + 900 + (k % 6) * 700, MARGIN_Y + int(7.0 * U) + 1500 + (k // 6) * 300)

# ---- main components block (bottom area, below keys), spaced by real footprint sizes ----
import json as _j
_lib = _j.load(open('/tmp/lib_geom.json'))
def _w_mil(key):
    fp = _lib.get(key, {}).get('footprint') or {}
    bb = fp.get('fullBBox') or {}
    return (bb.get('maxX', 100) - bb.get('minX', -100))
def _h_mil(key):
    fp = _lib.get(key, {}).get('footprint') or {}
    bb = fp.get('fullBBox') or {}
    return (bb.get('maxY', 100) - bb.get('minY', -100))
by = MARGIN_Y + int(6.95 * U) + 400     # main block y
xcur = 900
def put_seq(ref, key, yoff=0, gap=260):
    global xcur
    w = _w_mil(key) if key else 120
    px = xcur + w / 2.0 + 120
    put(ref, px, by + yoff + 300, 0)
    xcur += w + gap

put_seq("J1", 'TYPE-C16PIN母座 板上四脚三次molding|C9900000202')
put_seq("U1", 'M528H-WS63|C48031350')
put_seq("U2", 'BQ25792RQMR|C2862876')
put_seq("U3", 'TPS61088RHLR|C87357')
put_seq("U4", 'W25Q128JVSIQ_C113767|C113767')
put_seq("U5", 'FUSB302TVMPX|C891313')
put_seq("U10", '74HC4051PW|C2943042')
put_seq("U11", '74HC4051PW|C2943042')
put_seq("U12", '74HC4051PW|C2943042')
put_seq("SW1", 'EC11E156T402|C2687292', yoff=200)
# display connector far right on its own row
put("J2", 10500, by + 500, 0)
put("J3", 900, by + 1900, 0)
put("SW2", 1700, by + 1900, 0)

# passives: grid in bottom strip, small pitch 130 mil
px, py = 500, by + 2600
cnt = 0
for p in d['parts']:
    ref = p['id']
    if ref in placed: continue
    if p.get('ic') or 'footprint' in p and p.get('symbol') not in ('RES','CAP'):
        continue  # handled keys/switches/J
    if ref.startswith('LED') or ref.startswith('D') or ref.startswith('K'):
        continue
    put(ref, px + (cnt % 40) * 140 + 100, py + (cnt // 40) * 160 + 100)
    cnt += 1

# sanity: every part placed
missing = [p['id'] for p in d['parts'] if p['id'] not in placed]
print("total parts", len(d['parts']), "missing", missing[:20], len(missing))

d['board'] = {"width": BOARD_W, "height": BOARD_H, "layers": 4}
d['pcb'] = {"mode": "placed-only", "place": placed}
json.dump(d, open(OUT, 'w'))
print("board", BOARD_W, BOARD_H, "mil =", round(BOARD_W*0.0254), "x", round(BOARD_H*0.0254), "mm")
json.dump(keypos, open('/tmp/keypos.json','w'))
print("ok")
