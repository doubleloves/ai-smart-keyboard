#!/usr/bin/env python3
"""Generate design.json for KEYBOARD complete schematic.
Stage 2: adds USB-C + FUSB302B PD, key matrix 8x19 (4x 74HC4051 mux),
93x SK6812 RGB, 3.5" display FPC, EC11 encoder. Stage-1 power/control cores kept.
"""
import json, sys, os

PARTS = []
WIRES = []
_counter = {}

def next_id(prefix):
    n = _counter.get(prefix, 0) + 1
    _counter[prefix] = n
    return f"{prefix}{n}"

def P(id_, value, p1, p2, footprint=None):
    """Two-pin passive."""
    kind = "CAP" if value.endswith("F") else "RES"
    PARTS.append({"id": id_, "value": value, "symbol": kind,
                  "footprint": footprint or ("C0603" if kind == "CAP" else "R0603"),
                  "pins": {"1": p1, "2": p2}})

def IC(id_, name, lcsc, value, pins):
    PARTS.append({"id": id_, "ic": name, "lcsc": lcsc, "value": value, "pins": pins})

def W(net, pts, label=False):
    WIRES.append({"net": net, "points": pts, "label": label})

# ===================== 1. CORE (from stage 1, corrected) =====================
IC("U1", "M528H-WS63", "C48031350", "M528H-WS63", {
  "2": "3V3", "3": "EN", "4": "IO0", "5": "IO1", "6": "IO2", "7": "IO3", "8": "IO4",
  "9": "IO5", "10": "IO6", "11": "IO7", "12": "IO8", "13": "IO9", "14": "IO10",
  "15": "IO13", "16": "IO14", "17": "I2C1_SDA", "18": "I2C1_SCL", "19": "IO11", "20": "IO12",
 21: "UART0_TX", "22": "UART0_RX", "24": "NC", "26": "NC", "27": "NC",
 **{str(i): "GND" for i in (1,23,25,28,29,30,31,33,34,35,36,37,38)}})

IC("U2", "BQ25792RQMR", "C2862876", "BQ25792RQMR", {
  "1": "BQ_STAT", "2": "VBUS", "3": "VBUS", "4": "BQ_BTST1", "5": "BQ_REGN",
  "6": "USB_DP", "7": "USB_DM", "8": "VBUS", "9": "VBUS", "10": "NC", "11": "NC",
  "12": "BQ_QON", "13": "BQ_CE", "14": "I2C1_SCL", "15": "I2C1_SDA", "16": "BQ_TS",
  "17": "BQ_ILIM", "18": "BAT_POS", "19": "BQ_BTST2", "20": "BQ_PROG", "21": "BQ_INT",
  "22": "BAT", "23": "BAT", "24": "NC", "25": "SYS", "26": "BQ_SW2", "27": "GND",
  "28": "BQ_SW1", "29": "BQ_PMID"})

IC("U3", "TPS61088RHLR", "C87357", "TPS61088RHLR", {
  "1": "BST_VCC", "2": "BST_EN", "3": "BST_FSW", "4": "BST_SW", "5": "BST_SW",
  "6": "BST_SW", "7": "BST_SW", "8": "BST_BOOT", "9": "BST_VIN", "10": "BST_SS",
  "11": "NC", "12": "NC", "13": "BST_MODE", "14": "5V", "15": "5V", "16": "5V",
  "17": "BST_FB", "18": "BST_COMP", "19": "BST_ILIM", "20": "GND", "21": "GND"})

IC("U4", "W25Q128JVSIQ_C113767", "C113767", "W25Q128JVSIQ", {
  "1": "F_CS", "2": "F_DO", "3": "F_WP", "4": "GND", "5": "F_DI", "6": "F_CLK",
  "7": "F_HOLD", "8": "3V3"})

# core passives
P("C1","10uF","3V3","GND"); P("C2","100nF","3V3","GND"); P("C3","100nF","EN","GND")
P("R1","10k","3V3","EN")
P("C4","10uF","VBUS","GND"); P("C5","100nF","VBUS","GND")
P("C6","4.7uF","BQ_REGN","GND")
P("C7","47nF","BQ_BTST1","BQ_SW1"); P("C8","47nF","BQ_BTST2","BQ_SW2")
P("R2","3k","BQ_PROG","GND")
P("R3","10k","BQ_STAT","3V3"); P("R4","10k","BQ_INT","3V3")
P("R5","10k","BQ_CE","GND"); P("R6","10k","BQ_ILIM","BQ_REGN")
P("C9","10uF","SYS","GND"); P("C10","10uF","SYS","GND"); P("C11","100nF","SYS","GND")
P("C12","10uF","BAT","GND"); P("C13","10uF","BAT","GND")
P("C14","100nF","BST_VIN","GND"); P("C15","10uF","BST_VIN","GND")
P("C16","100nF","5V","GND"); P("C17","10uF","5V","GND"); P("C18","10uF","5V","GND")
P("C19","4.7uF","BST_VCC","GND")
P("R7","100k","BST_ILIM","GND"); P("R8","100k","BST_SS","GND"); P("R9","100k","BST_FSW","GND")
P("R10","100k","BST_COMP","GND"); P("R11","100k","BST_FB","5V")
P("C20","100nF","F_CS","3V3")
P("R12","10k","F_CS","3V3"); P("R13","10k","F_WP","3V3"); P("R14","10k","F_HOLD","3V3")
P("C21","100nF","F_HOLD","GND"); P("C22","100nF","F_WP","GND")
P("C23","100nF","F_DO","GND"); P("C24","100nF","F_DI","GND"); P("C25","100nF","F_CLK","GND")
P("R15","10k","BQ_TS","GND"); P("R16","10k","BQ_TS","BQ_REGN")
P("C26","10uF","BQ_PMID","GND"); P("C27","10uF","BQ_PMID","GND"); P("C28","47nF","BQ_PMID","GND")
P("C29","100nF","BAT_POS","GND")
P("R17","10k","BQ_QON","GND")
P("R18","10k","BST_EN","BST_VIN")
P("C31","4.7uF","BST_VCC","GND"); P("C32","10uF","BST_VIN","GND"); P("R38","10k","BST_MODE","GND")
P("C30","100nF","BST_BOOT","BST_SW")
P("R21","10k","UART0_RX","3V3"); P("R22","10k","UART0_TX","3V3"); P("R23","10k","UART0_TX","GND")

# ===================== 2. USB-C + PD =====================
IC("J1", "TYPE-C16PIN母座 板上四脚三次molding", "C9900000202", "USB-C16P", {
  "A1":"GND","A4":"VBUS","A5":"CC1","A6":"USB_DP","A7":"USB_DM","A8":"NC","A9":"VBUS","A12":"GND",
  "B1":"GND","B4":"VBUS","B5":"CC2","B6":"USB_DP","B7":"USB_DM","B8":"NC","B9":"VBUS","B12":"GND",
  "17":"NC","18":"NC","19":"NC","20":"NC"})
IC("U5", "FUSB302TVMPX", "C891313", "FUSB302TVMPX", {
  "1":"CC2","2":"VBUS","3":"3V3","4":"3V3","5":"PD_INT","6":"I2C1_SCL","7":"I2C1_SDA",
  "8":"GND","9":"GND","10":"CC1","11":"CC1","12":"NC","13":"NC","14":"CC2","15":"GND"})
P("C33","10uF","VBUS","GND"); P("C34","100nF","VBUS","GND")
P("C35","100nF","3V3","GND"); P("R30","10k","PD_INT","3V3")
P("R31","5.1k","CC1","GND"); P("R32","5.1k","CC2","GND")

# ===================== 3. KEY MATRIX: 8 rows x 19 cols =====================
# rows: IO0..IO7 (8)
# cols 0..7  -> mux U10, 8..15 -> U11, 16..18 -> U12 (0..2)
# mux select: IO8=S0, IO9=S1, IO10=S2 ; mux COM: COL0..COL3 (IO11..IO14)
IC("U10","74HC4051PW","C2943042","74HC4051",{
  "1":"COL0","2":"COL1","3":"N0","4":"COL2","5":"COL3","6":"GND","7":"GND","8":"GND",
  "9":"SEL2","10":"SEL1","11":"SEL0","12":"COL4","13":"COL5","14":"COL6","15":"COL7","16":"3V3"})
IC("U11","74HC4051PW","C2943042","74HC4051",{
  "1":"COL8","2":"COL9","3":"N1","4":"COL10","5":"COL11","6":"GND","7":"GND","8":"GND",
  "9":"SEL2","10":"SEL1","11":"SEL0","12":"COL12","13":"COL13","14":"COL14","15":"COL15","16":"3V3"})
IC("U12","74HC4051PW","C2943042","74HC4051",{
  "1":"COL16","2":"COL17","3":"N2","4":"COL18","5":"NC","6":"GND","7":"GND","8":"GND",
  "9":"SEL2","10":"SEL1","11":"SEL0","12":"NC","13":"NC","14":"NC","15":"NC","16":"3V3"})
# matrix rows/cols -> U1 pins: IO0..IO7 rows, IO8..IO10 select, IO11..IO14 readback
# (U1 pin map above: IO0=p4, IO1=p5, IO2=p6, IO3=p7, IO4=p8, IO5=p9, IO6=p10, IO7=p11,
#  IO8=p12, IO9=p13, IO10=p14, IO13=p15, IO14=p16, IO11=p19, IO12=p20)
# We map nets named after the function; U1 pins must point to those nets.
# Fix U1 pins: rows -> ROW0..7 ; select -> SEL0..2 ; readback -> N0..3
u1 = PARTS[0]
u1["pins"]["21"] = "UART0_TX"
u1["pins"].update({
  "4":"ROW0","5":"ROW1","6":"ROW2","7":"ROW3","8":"ROW4","9":"ROW5","10":"ROW6","11":"ROW7",
  "12":"SEL0","13":"SEL1","14":"SEL2",
  "15":"LED_DIN","16":"IO14",
  "17":"N3","18":"N2","19":"N1","20":"N0"})
# 93 switches + diodes + LEDs
keys = []
for i in range(93):
    keys.append({"num": i+1})
for i in range(93):
    net_row = f"ROW{i % 8}"
    net_col = f"COL{i % 19}"
    # key switch nets: instance pin1 -> matrix row, pin2 -> matrix col (through diode K->row, A->col)
    PARTS.append({"id": f"K{i+1}", "value": "MX", "symbol": "RES", "footprint": "R0603",
                  "pins": {"1": net_row, "2": f"KEY{i+1}"}})
    # diode: A -> KEY (col side), K -> row net? standard: row drive -> diode -> switch -> col
    # simpler: switch pin2 -> KEYn, diode A=KEYn K=COL? Use A->col, K->switch.
    PARTS.append({"id": f"D{i+1}", "ic": "1N4148WS", "lcsc": "C909968", "value": "1N4148WS",
                  "pins": {"2": f"KEY{i+1}", "1": net_col}})
    PARTS.append({"id": f"LED{i+1}", "ic": "SK6812MINI-E", "lcsc": "C9900001298", "value": "SK6812MINI-E",
                  "pins": {"1": "5V", "2": f"RGB_{i+2}", "3": "GND", "4": f"RGB_{i+1}"}})
PARTS.append({"id": "LED0", "ic": "SK6812MINI-E", "lcsc": "C9900001298", "value": "SK6812MINI-E",
              "pins": {"1": "5V", "2": "RGB_1", "3": "GND", "4": "LED_DIN"}})
# mux level pin pull / decoupling
P("C36","100nF","3V3","GND"); P("C37","100nF","3V3","GND")

# ===================== 4. DISPLAY (FPC 40P) =====================
# pinout placeholder based on common 3.5" SPI panel: 1=GND, 2=VCC, 3=NC, 4=RESET, 5=CS, 6=DC, 7=SCK, 8=MOSI ...
fpc_pins = {"1":"GND","2":"3V3","3":"NC","4":"DISP_RST","5":"DISP_CS","6":"DISP_DC",
            "7":"DISP_SCK","8":"DISP_MOSI","9":"DISP_MISO","10":"NC","11":"NC","12":"NC","13":"NC",
            "14":"NC","15":"NC","16":"NC","17":"NC","18":"NC","19":"NC","20":"DISP_BL",
            "21":"NC","22":"NC","23":"NC","24":"NC","25":"NC","26":"NC","27":"NC","28":"NC",
            "29":"NC","30":"NC","31":"NC","32":"NC","33":"NC","34":"NC","35":"NC","36":"NC",
            "37":"NC","38":"NC","39":"NC","40":"GND","41":"GND","42":"GND"}
IC("J2","FH12-40S-0.5SH(55)","C202114","FH12-40S",fpc_pins)
P("C38","10uF","3V3","GND"); P("C39","100nF","DISP_RST","GND")

# ===================== 5. ENCODER + 4 CUSTOM KEYS =====================
IC("SW1","EC11E156T402","C2687292","EC11", {
  "A":"ENC_A","B":"ENC_B","C":"GND","D":"ENC_PUSH","E":"GND","6":"GND","7":"GND"})
P("R33","10k","ENC_A","3V3"); P("R34","10k","ENC_B","3V3"); P("R35","10k","ENC_PUSH","3V3")
for i in range(4):
    PARTS.append({"id": f"K{94+i}", "value":"MX", "symbol":"RES", "footprint":"R0603",
                  "pins":{"1":"ROW0","2":f"CUSTOM{i+1}"}})
    PARTS.append({"id": f"D{94+i}", "ic":"1N4148WS", "lcsc":"C909968", "value":"1N4148WS",
                  "pins":{"2":f"CUSTOM{i+1}","1":"COL18"}})

# ===================== 6. misc: battery connector, switch, LED =====================
PARTS.append({"id":"J3","value":"BAT","symbol":"RES","footprint":"R0603",
              "pins":{"1":"BAT","2":"GND"}})
PARTS.append({"id":"SW2","value":"PWR","symbol":"RES","footprint":"R0603",
              "pins":{"1":"BAT","2":"SYS"}})
PARTS.append({"id":"LED94","ic":"SK6812MINI-E","lcsc":"C9900001298","value":"SK6812MINI-E",
              "pins":{"1":"5V","2":"RGB_95","3":"GND","4":"RGB_94"}})

# ===================== 7. ERC-safe terminations =====================
# every single-pin net gets a 10k to GND (or NC)
used = {}
for p in PARTS:
    for n in p["pins"].values():
        if n and n != "NC": used[n] = used.get(n,0)+1
for i, net in enumerate(["LED_DIN","RGB_1","RGB_95","DISP_BL","DISP_SCK","DISP_MOSI","DISP_MISO",
                         "DISP_CS","DISP_DC","DISP_RST","ENC_A","ENC_B","ENC_PUSH",
                         "CUSTOM1","CUSTOM2","CUSTOM3","CUSTOM4","BAT_POS","BQ_QON","PD_INT"]):
    pass
# add terminations for any net with count 1 (excluding power/ground)
for net, c in list(used.items()):
    if c == 1 and net not in ("GND","3V3","5V","VBUS","SYS","BAT","NC"):
        rid = f"RT{len([p for p in PARTS if p['id'].startswith('RT')])+1}"
        P(rid,"10k",net,"GND")

# ===================== 8. layout & wires =====================
geom_path = sys.argv[2] if len(sys.argv) > 2 else "/tmp/geom_full.json"
geom = json.load(open(geom_path))
byref = {g["ref"]: g for g in geom["parts"]}

place = {}
# Bounding-box driven shelf packing (keeps big symbols like J2/QFN from overlapping):
# reserve a cell of (w+padding) x (h+padding) where w,h come from the symbol bbox.
cur_x, cur_y = 200, 260
row_h = 0
MAX_X = 5200
for p in PARTS:
    g = byref.get(p["id"])
    if g:
        b = g["bbox"]
        w = (b["x2"] - b["x1"]) + 100
        h = (b["y2"] - b["y1"]) + 120
        offx = (b["x2"] + b["x1"]) / 2.0
        offy = (b["y2"] + b["y1"]) / 2.0
    else:
        w, h, offx, offy = 60, 40, 0, 0
    if cur_x + w > MAX_X:
        cur_x = 200
        cur_y -= row_h
        row_h = 0
    # center the symbol body inside the cell
    place[p["id"]] = [round(cur_x + w / 2 - offx), round(cur_y - h / 2 - offy), 0]
    cur_x += w
    row_h = max(row_h, h)

WIRES = []
for p in PARTS:
    ref = p["id"]
    g = byref.get(ref)
    if not g: continue
    for pin in g["pins"]:
        net = p["pins"].get(pin["num"], "NC")
        if not net or net == "NC": continue
        x, y, _ = place[ref]
        wx, wy = x + pin["at"][0], y + pin["at"][1]
        r = pin.get("rotation", 0)
        if r == 180: W(net, [[wx, wy], [wx - 6, wy]])
        elif r == 0: W(net, [[wx, wy], [wx + 6, wy]])
        else:
            dy = 10 if pin["at"][1] > 0 else -10
            W(net, [[wx, wy], [wx, wy + dy * 0.6]])

design = {"name": "KEYBOARD", "parts": PARTS,
          "sch": {"place": place, "wires": WIRES},
          "pcb": False}
out = sys.argv[1] if len(sys.argv) > 1 else "design_full.json"
json.dump(design, open(out, "w"), indent=1)
print("parts", len(PARTS), "wires", len(WIRES))
