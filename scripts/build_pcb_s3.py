#!/usr/bin/env python3
"""PCB placement for ESP32-S3 KEYBOARD: 74 main keys + 4 arrows = 78 physical keys;
9 nav keys removed -> 2.8" 360x360 touch screen (55x55) in nav area, centered;
LOGO zone above the screen; no encoder. Board 355 x 122 mm (tight)."""
import json
U = 19.05
d = json.load(open('/tmp/design_s3.json'))

# key positions in U (x right, y down) — standard ANSI TKL main block minus nav cluster
rows = [
  (0.0, [("Esc",0,1),("F1",2,1),("F2",3,1),("F3",4,1),("F4",5,1),("F5",6.5,1),("F6",7.5,1),("F7",8.5,1),("F8",9.5,1),("F9",11,1),("F10",12,1),("F11",13,1),("F12",14,1)]),
  (1.25, [("`",0,1),("1",1,1),("2",2,1),("3",3,1),("4",4,1),("5",5,1),("6",6,1),("7",7,1),("8",8,1),("9",9,1),("0",10,1),("-",11,1),("=",12,1),("Bksp",13,2)]),
  (2.25, [("Tab",0,1.5),("Q",1.5,1),("W",2.5,1),("E",3.5,1),("R",4.5,1),("T",5.5,1),("Y",6.5,1),("U",7.5,1),("I",8.5,1),("O",9.5,1),("P",10.5,1),("[",11.5,1),("]",12.5,1),("\\",13.5,1.5)]),
  (3.25, [("Caps",0,1.75),("A",1.75,1),("S",2.75,1),("D",3.75,1),("F",4.75,1),("G",5.75,1),("H",6.75,1),("J",7.75,1),("K",8.75,1),("L",9.75,1),(";",10.75,1),("'",11.75,1),("Enter",12.75,2.25)]),
  (4.25, [("LShift",0,2.25),("Z",2.25,1),("X",3.25,1),("C",4.25,1),("V",5.25,1),("B",6.25,1),("N",7.25,1),("M",8.25,1),(",",9.25,1),(".",10.25,1),("/",11.25,1),("RShift",12.25,2.75)]),
  (5.25, [("LCtrl",0,1.25),("Win",1.25,1.25),("LAlt",2.5,1.25),("Space",3.75,6.25),("RAlt",10,1.25),("Fn",11.25,1.25),("Menu",12.5,1.25),("RCtrl",13.75,1.25)]),
]
arr = [("Up",16.5,4.25),("Left",15.5,5.25),("Down",16.5,5.25),("Right",17.5,5.25)]
keypos = []
for y, items in rows:
    for label, x, w in items:
        keypos.append((x + w/2.0, y + 0.5))
for label, x, y in arr:
    keypos.append((x + 0.5, y + 0.5))
assert len(keypos) == 78, len(keypos)

MIL = 39.3701
M = 3.0
KEYW = 18.5*U       # mm
KEYH = 6.25*U
BOARD_W = int((KEYW + M)*MIL)
BOARD_H = int((KEYH + M)*MIL)
place = {}
def put(ref, x, y, a=0):
    place[ref] = [int(round(x)), int(round(y)), a]

MX, MY = 0, 0   # board origin at key-block top-left
for i, (cx, cy) in enumerate(keypos):
    put(f"K{i+1}", (cx*U)*MIL, (cy*U)*MIL)
# LEDs: under each switch
for i in range(78):
    cx, cy = keypos[i]
    put(f"LED{i+1}", (cx*U)*MIL, (cy*U-7.0)*MIL)
put("LED0", (keypos[0][0]*U)*MIL, 14*MIL)
# diodes
for i in range(78):
    cx, cy = keypos[i]
    put(f"D{i+1}", max(3.5, cx*U-12.5)*MIL, (cy*U+6.0)*MIL)

# Right area: x 15.0u..18.5u (285.75..352.4), y 0..4.25u (80.96); screen 55x55 centered; LOGO above
fx0, fx1 = 15.0*U, 18.5*U
cx = (fx0 + fx1)/2
sw, sh = 55.0, 55.0
sy = 4.0                     # NO logo zone: screen at very top of right area
sx = cx - sw/2
put("J2", cx*MIL, (sy + sh/2)*MIL)     # display connector: center of screen area
# main electronics block: below main key area? Board height only 122mm and keys occupy 0..119.1mm -> no space below.
# Put electronics in the free right area under/left of screen? Use area below screen (y 80.96..119) is arrows.
# -> electronics block: place at board's right-bottom? Need space. We'll extend board height for electronics strip.
# ---- RELAXED board for routing (option A): TKL keys 362 x 119 + electronics strip 36 mm below ----
BOARD_W = int(19.0*U*MIL)
BOARD_H = int((6.25*U + 36.0 + 3.0)*MIL)     # 119.06 + 36 + 3 = 158 mm
def putmm(ref, x_mm, y_mm, a=0):
    place[ref] = [int(round(x_mm*MIL)), int(round(y_mm*MIL)), a]
# right area (x 285.75..352.4, y 0..80.96): screen at top y 4..59, strip below y 60..80
# Place ICs in the bottom electronics strip (y 119..155) with generous spacing, and keep screen area free.
by0 = 6.25*U + 8.0       # 127.1 mm from top
putmm("U1", 40.0, by0 + 10.0)      # ESP32-S3 module 25.5 x 18
putmm("U2", 80.0, by0 + 8.0)       # BQ25792
putmm("U3", 96.0, by0 + 8.0)       # TPS61230 5V boost
putmm("U4", 112.0, by0 + 8.0)      # W25Q128
putmm("U5", 128.0, by0 + 8.0)      # FUSB302
putmm("U6", 142.0, by0 + 8.0)      # MAX17048
putmm("U7", 156.0, by0 + 8.0)      # TPS62827 3V3 buck
putmm("L1", 168.0, by0 + 8.0)      # buck inductor
putmm("J1", 8.0, by0 + 8.0)        # USB-C at left edge
putmm("J3", 20.0, by0 + 8.0)       # battery connector
putmm("SW2", 70.0, by0 + 22.0)     # power switch
putmm("SW3", 56.0, by0 + 8.0)     # boot button
# passives grid: bottom strip rows y by0+18..by0+34, x 6..350, pitch 4 x 2.4 mm
cnt = 0
for p in d['parts']:
    ref = p['id']
    if ref in place: continue
    if ref.startswith('K') or ref.startswith('D') or ref.startswith('LED'): continue
    putmm(ref, 6.0 + (cnt % 40)*4.2, by0 + 25.0 + (cnt // 40)*2.6)
    cnt += 1
print("passives placed", cnt)
missing = [p['id'] for p in d['parts'] if p['id'] not in place]
print("parts", len(d['parts']), "missing", len(missing), missing[:5])
# PCB Y is up: our layout y is "down from top" -> flip
for k in list(place):
    place[k][1] = BOARD_H - place[k][1]
d['board'] = {"width": BOARD_W, "height": BOARD_H, "layers": 4}
d['pcb'] = {"mode": "placed-only", "place": place}
json.dump(d, open('/tmp/design_s3_pcb.json', 'w'))
print("board", BOARD_W, BOARD_H, "mm", round(BOARD_W*0.0254), "x", round(BOARD_H*0.0254))
