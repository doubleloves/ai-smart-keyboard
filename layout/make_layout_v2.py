#!/usr/bin/env python3
"""Generate 4 integrated-screen layout options (A/B/C/D) for the 87-key TKL + screen keyboard."""
import json, math
from PIL import Image, ImageDraw, ImageFont

U = 19.05
MAIN_W = 18.9  # main keys block width (u)

# ---- standard ANSI TKL key positions (same as before) ----
rows = [
  (0.00, [("Esc",0,1),("F1",2,1),("F2",3,1),("F3",4,1),("F4",5,1),("F5",6.5,1),("F6",7.5,1),("F7",8.5,1),("F8",9.5,1),("F9",11,1),("F10",12,1),("F11",13,1),("F12",14,1),("PrtSc",15.25,1),("ScrLk",16.25,1),("Pause",17.25,1)]),
  (1.25, [("`",0,1),("1",1,1),("2",2,1),("3",3,1),("4",4,1),("5",5,1),("6",6,1),("7",7,1),("8",8,1),("9",9,1),("0",10,1),("-",11,1),("=",12,1),("Bksp",13,2)]),
  (2.25, [("Tab",0,1.5),("Q",1.5,1),("W",2.5,1),("E",3.5,1),("R",4.5,1),("T",5.5,1),("Y",6.5,1),("U",7.5,1),("I",8.5,1),("O",9.5,1),("P",10.5,1),("[",11.5,1),("]",12.5,1),("\\",13.5,1.5)]),
  (3.25, [("Caps",0,1.75),("A",1.75,1),("S",2.75,1),("D",3.75,1),("F",4.75,1),("G",5.75,1),("H",6.75,1),("J",7.75,1),("K",8.75,1),("L",9.75,1),(";",10.75,1),("'",11.75,1),("Enter",12.75,2.25)]),
  (4.25, [("LShift",0,2.25),("Z",2.25,1),("X",3.25,1),("C",4.25,1),("V",5.25,1),("B",6.25,1),("N",7.25,1),("M",8.25,1),(",",9.25,1),(".",10.25,1),("/",11.25,1),("RShift",12.25,2.75)]),
  (5.25, [("LCtrl",0,1.25),("Win",1.25,1.25),("LAlt",2.5,1.25),("Space",3.75,6.25),("RAlt",10,1.25),("Fn",11.25,1.25),("Menu",12.5,1.25),("RCtrl",13.75,1.25)]),
]
nav = [("Ins",15.5,2.25),("Home",16.5,2.25),("PgUp",17.5,2.25),("Del",15.5,3.25),("End",16.5,3.25),("PgDn",17.5,3.25),("Up",16.5,4.25),("Left",15.5,5.25),("Down",16.5,5.25),("Right",17.5,5.25)]

def main_keys():
    out=[]
    for y,items in rows:
        for label,x,w in items: out.append((label,x,y,w,1))
    for label,x,y in nav: out.append((label,x,y,1,1))
    return out

# 3.5" screen 85 x 56 mm
SW, SH = 85.0, 56.0

def render(opt):
    """opt keys list of (label,x,y,w,h) in mm; screen list of (x,y,w,h); encoder list; board (W,H); title; desc"""
    keys=opt['keys']; sc=opt.get('screen'); enc=opt.get('encoder'); board=opt['board']
    S=5.6  # px per mm
    W=int(board[0]*S)+60; H=int(board[1]*S)+110
    im=Image.new('RGB',(W,H),(13,17,24)); dr=ImageDraw.Draw(im)
    dr.rectangle([30,50,30+int(board[0]*S),50+int(board[1]*S)],outline=(192,38,211),width=3,fill=(19,26,36))
    def R(x,y,w,h,fill,outline,r=5,txt=None,tcol=(207,224,245),fs=13,width=1):
        x0=30+x*S; y0=50+y*S; x1=x0+w*S; y1=y0+h*S
        dr.rounded_rectangle([x0,y0,x1,y1],radius=r,fill=fill,outline=outline,width=width)
        if txt:
            bb=dr.textbbox((0,0),txt); dr.text(((x0+x1)/2-(bb[2]-bb[0])/2,(y0+y1)/2-(bb[3]-bb[1])/2-2),txt,fill=tcol)
    for (label,x,y,w,h) in keys:
        # key coords are in U units -> convert to mm
        R(x*U,y*U,w*U,h*U,(28,37,50),(124,139,161),txt=label)
    if sc:
        R(sc[0],sc[1],sc[2],sc[3],(7,19,31),(56,189,248),r=8,txt='3.5" IPS 480x320',tcol=(125,211,252),fs=18,width=3)
    if enc:
        cx=30+enc[0]*S; cy=50+enc[1]*S; r=enc[2]*S
        dr.ellipse([cx-r,cy-r,cx+r,cy+r],fill=(28,37,50),outline=(163,230,53),width=3)
        dr.text((cx-14,cy-6),'ENC',fill=(190,242,100))
    dr.text((30,14),opt['title'],fill=(200,220,255))
    dr.text((30,32),opt['desc'],fill=(127,147,173))
    return im

opts=[]
# ---------- A: 右侧竖屏 ----------
keysA=[(l,x,y,w,h) for (l,x,y,w,h) in main_keys()]
encA=(19.6,4.9,9.5)
# screen on right, vertical 56 wide x 85 high ; board width = 19 + 56 + margins
boardA=(20.0+SW, 6.6*U)
opts.append(dict(id='A', title='方案 A — 右侧竖屏（融入键盘）',
  desc='屏幕竖放在编辑区右侧，与键区同高；板宽约 378+85=463 mm，最自然',
  keys=keysA, screen=[19.3, 6.2, SW, SH], encoder=encA, board=boardA))

# ---------- B: 屏上置横屏 ----------
keysB=[(l,x+1.2,y+1.75,w,h) for (l,x,y,w,h) in main_keys()]  # shift keys down by 1.75u for top band
# top band screen centered above F-row; board width 19.2u
boardB=(19.2*U+20, 4.0+6.0*U+30)
# place screen centered horizontally, top band y 6..62mm
scB=[(19.2*U-85)/2, 6.0, SW, SH]
opts.append(dict(id='B', title='方案 B — 屏上置横屏（顶部信息栏）',
  desc='屏幕做成顶部信息条，位于 F 行上方；板高增加约 60 mm',
  keys=keysB, screen=scB, encoder=None, board=boardB))

# ---------- C: 屏嵌入主键区上方（缩小主键区为 75% 更紧凑） ----------
keysC=[(l,x,y+1.6,w,h) for (l,x,y,w,h) in main_keys()]
boardC=(19.2*U+20, 3.2+6.3*U+30)
opts.append(dict(id='C', title='方案 C — 屏居中嵌在顶部（收窄版）',
  desc='屏幕居中放在主键区上方空白处，两侧留自定义键与旋钮',
  keys=keysC, screen=[(19.2*U-85)/2, 4.5, SW, SH], encoder=None, board=boardC))

# ---------- D: 右侧横屏 + 旋钮/键在屏下（原 A 的改进：减小右侧凸出） ----------
keysD=[(l,x,y,w,h) for (l,x,y,w,h) in main_keys()]
# 3.5" screen horizontal below nav, right side; board width 19.2u + margin
boardD=(19.2*U+25, 6.5*U+80)
opts.append(dict(id='D', title='方案 D — 右侧横屏 + 屏下旋钮/自定义键',
  desc='屏幕横放在右侧靠下，上方留给 4 个自定义键；板宽只增加 85 mm',
  keys=keysD, screen=[19.3, 3.4, SW, SH], encoder=(19.8, 5.9, 9.0), board=boardD))

for o in opts:
    im=render(o); im.save(f"layout/option_{o['id']}.png"); print(o['id'], im.size)
json.dump([{"id":o['id'],"title":o['title'],"desc":o['desc'],"board_mm":o['board']} for o in opts], open("layout/options.json","w"), ensure_ascii=False, indent=1)
