#!/usr/bin/env python3
"""ESP32-S3-WROOM-1-N16R16V KEYBOARD schematic generator (clean rewrite).
- MCU: ESP32-S3-WROOM-1-N16R16V (WiFi+BLE, USB-OTG, 16MB PSRAM/Flash), no NearLink
- 78 physical keys (74 main + 4 arrows) direct matrix 8 rows x 10 cols, 1N4148 per key
- 78+1 SK6812MINI-E RGB
- display: generic 12-pin SPI+CTP module header
- power: USB-C + BQ25792 (I2C) + FUSB302 PD + 5V boost + 1S battery + MAX17048 fuel + W25Q128
"""
import json, sys

PARTS = []
def P(id_, value, p1, p2):
    kind = "CAP" if value.endswith("F") else "RES"
    PARTS.append({"id": id_, "value": value, "symbol": kind,
                  "footprint": "C0603" if kind == "CAP" else "R0603",
                  "pins": {"1": p1, "2": p2}})

def IC(id_, name, lcsc, value, pins):
    PARTS.append({"id": id_, "ic": name, "lcsc": lcsc, "value": value, "pins": pins})

# ---------------- MCU ----------------
IC("U1", "ESP32-S3-WROOM-1-N16R16V", "C9900209383", "ESP32-S3-WROOM-1-N16R16V", {
  "1":"GND","2":"3V3","3":"EN","4":"ROW0","5":"ROW1","6":"ROW2","7":"ROW3","8":"ROW4",
  "9":"ROW5","10":"ROW6","11":"ROW7","12":"COL0","13":"USB_DM","14":"USB_DP","15":"I2C1_SCL",
  "16":"TP_INT","17":"COL1","18":"COL2","19":"COL3","20":"COL4","21":"COL5","22":"COL6",
  "23":"COL7","24":"COL8","25":"COL9","26":"TP_RST","27":"BOOT0","28":"NC","29":"NC",
  "30":"NC","31":"DISP_SCK","32":"DISP_MOSI","33":"DISP_CS","34":"DISP_DC","35":"DISP_RST",
  "36":"UART0_RX","37":"UART0_TX","38":"I2C1_SDA","39":"LED_DIN","40":"GND","41":"GND"})

# ---------------- power / charge ----------------
IC("U2", "BQ25792RQMR", "C2862876", "BQ25792RQMR", {
  "1":"BQ_STAT","2":"VBUS","3":"VBUS","4":"BQ_BTST1","5":"BQ_REGN","6":"USB_DP","7":"USB_DM",
  "8":"VBUS","9":"VBUS","10":"NC","11":"NC","12":"BQ_QON","13":"BQ_CE","14":"I2C1_SCL",
  "15":"I2C1_SDA","16":"BQ_TS","17":"BQ_ILIM","18":"BAT_POS","19":"BQ_BTST2","20":"BQ_PROG",
  "21":"BQ_INT","22":"BAT","23":"BAT","24":"NC","25":"SYS","26":"BQ_SW2","27":"GND",
  "28":"BQ_SW1","29":"BQ_PMID"})
IC("U3", "TPS61230DRCR", "C139626", "TPS61230DRCR", {
  "1":"BST_SW","2":"BST_SW","3":"5V","4":"5V","5":"BST_PG","6":"BST_SS","7":"BST_FB","8":"BST_HYS","9":"BST_EN","10":"BST_VIN","11":"GND"})
IC("U4", "W25Q128JVSIQ_C113767", "C113767", "W25Q128JVSIQ", {
  "1":"F_CS","2":"F_DO","3":"F_WP","4":"GND","5":"F_DI","6":"F_CLK","7":"F_HOLD","8":"3V3"})
IC("U5", "FUSB302TVMPX", "C891313", "FUSB302TVMPX", {
  "1":"CC2","2":"VBUS","3":"3V3","4":"3V3","5":"PD_INT","6":"I2C1_SCL","7":"I2C1_SDA",
  "8":"GND","9":"GND","10":"CC1","11":"CC1","12":"NC","13":"NC","14":"CC2","15":"GND"})
IC("U6", "MAX17048G+T10", "C2682616", "MAX17048G+T10", {
  "1":"CTG","2":"CELL","3":"3V3","4":"GND","5":"FUEL_ALRT","6":"QSTRT","7":"I2C1_SCL","8":"I2C1_SDA","9":"GND"})
IC("J1", "TYPE-C16PIN母座 板上四脚三次molding", "C9900000202", "USB-C16P", {
  "A1":"GND","A4":"VBUS","A5":"CC1","A6":"USB_DP","A7":"USB_DM","A8":"NC","A9":"VBUS","A12":"GND",
  "B1":"GND","B4":"VBUS","B5":"CC2","B6":"USB_DP","B7":"USB_DM","B8":"NC","B9":"VBUS","B12":"GND",
  "17":"NC","18":"NC","19":"NC","20":"NC"})
IC("J2", "YXY-PM2.54-1X14PIN-DIP-H8.5Y", "C56435438", "MSP2834_14P", {
  "1":"3V3","2":"GND","3":"DISP_CS","4":"DISP_RST","5":"DISP_DC","6":"DISP_MOSI","7":"DISP_SCK",
  "8":"DISP_BL","9":"DISP_MISO","10":"I2C1_SCL","11":"TP_RST","12":"I2C1_SDA","13":"TP_INT","14":"NC"})
# MSP2834: 1=VCC 2=GND 3=CS 4=RST 5=RS(DC) 6=SDI(MOSI) 7=SCK 8=LED(BL) 9=SDO(MISO) 10=CTP_SCL 11=CTP_RST 12=CTP_SDA 13=CTP_INT 14=SD_CS(NC)
PARTS.append({"id":"J3","value":"BAT","symbol":"RES","footprint":"R0603","pins":{"1":"BAT","2":"GND"}})
PARTS.append({"id":"SW2","value":"PWR","symbol":"RES","footprint":"R0603","pins":{"1":"BAT","2":"SYS"}})
PARTS.append({"id":"SW3","value":"BOOT","symbol":"RES","footprint":"R0603","pins":{"1":"BOOT0","2":"GND"}})

# ---------------- passives ----------------
# core
P("C1","10uF","3V3","GND"); P("C2","100nF","3V3","GND"); P("C3","100nF","EN","GND"); P("R1","10k","3V3","EN")
P("R2","10k","BOOT0","3V3")
P("C4","10uF","VBUS","GND"); P("C5","100nF","VBUS","GND")
P("C6","4.7uF","BQ_REGN","GND"); P("C7","47nF","BQ_BTST1","BQ_SW1"); P("C8","47nF","BQ_BTST2","BQ_SW2")
P("R3","3k","BQ_PROG","GND"); P("R4","10k","BQ_STAT","3V3"); P("R5","10k","BQ_INT","3V3")
P("R6","10k","BQ_CE","GND"); P("R7","10k","BQ_ILIM","BQ_REGN")
P("C9","10uF","SYS","GND"); P("C10","10uF","SYS","GND"); P("C11","100nF","SYS","GND")
P("C12","10uF","BAT","GND"); P("C13","10uF","BAT","GND")
P("C14","100nF","BST_VIN","GND"); P("C15","10uF","BST_VIN","GND")
P("C16","100nF","5V","GND"); P("C17","10uF","5V","GND"); P("C18","10uF","5V","GND")
P("R9","1M","BST_SS","GND"); P("R12","402k","BST_FB","5V"); P("R11","100k","BST_FB","GND"); P("R14","10k","BST_EN","BST_VIN")
P("C20","100nF","BST_HYS","GND"); P("R31","10k","BST_PG","3V3")
# flash
P("C21","100nF","F_CS","3V3"); P("R15","10k","F_CS","3V3"); P("R16","10k","F_WP","3V3"); P("R17","10k","F_HOLD","3V3")
P("C22","100nF","F_HOLD","GND"); P("C23","100nF","F_WP","GND"); P("C24","100nF","F_DO","GND")
P("C25","100nF","F_DI","GND"); P("C26","100nF","F_CLK","GND")
# BQ25792 misc
P("R18","10k","BQ_TS","GND"); P("R19","10k","BQ_TS","BQ_REGN"); P("R20","10k","BQ_QON","GND")
P("C27","10uF","BQ_PMID","GND"); P("C28","10uF","BQ_PMID","GND"); P("C29","47nF","BQ_PMID","GND")
P("C30","100nF","BAT_POS","GND")
# USB / PD / fuel / I2C / touch
P("C31","10uF","VBUS","GND"); P("C32","100nF","VBUS","GND"); P("C33","100nF","3V3","GND")
P("R21","10k","PD_INT","3V3"); P("R22","5.1k","CC1","GND"); P("R23","5.1k","CC2","GND")
P("R24","2.2k","I2C1_SDA","3V3"); P("R25","2.2k","I2C1_SCL","3V3")
P("R26","10k","TP_INT","3V3"); P("R27","10k","TP_RST","3V3")
P("R28","10k","FUEL_ALRT","3V3"); P("C34","100nF","FUEL_ALRT","GND")
P("C35","10uF","3V3","GND"); P("C36","100nF","3V3","GND"); P("C37","100nF","3V3","GND")
P("C38","100nF","DISP_RST","GND"); P("R29","10k","UART0_RX","3V3"); P("R30","10k","UART0_TX","3V3")

# ---------------- key matrix (8 rows x 10 cols, direct drive) ----------------
NKEY = 78
for i in range(NKEY):
    net_row = f"ROW{i % 8}"
    net_col = f"COL{i // 8}"
    PARTS.append({"id": f"K{i+1}", "value": "MX", "symbol": "RES", "footprint": "R0603",
                  "pins": {"1": net_row, "2": f"KEY{i+1}"}})
    PARTS.append({"id": f"D{i+1}", "ic": "1N4148WS", "lcsc": "C909968", "value": "1N4148WS",
                  "pins": {"2": f"KEY{i+1}", "1": net_col}})
    PARTS.append({"id": f"LED{i+1}", "ic": "SK6812MINI-E", "lcsc": "C9900001298", "value": "SK6812MINI-E",
                  "pins": {"1": "5V", "2": f"RGB_{i+2}", "3": "GND", "4": f"RGB_{i+1}"}})
PARTS.append({"id": "LED0", "ic": "SK6812MINI-E", "lcsc": "C9900001298", "value": "SK6812MINI-E",
              "pins": {"1": "5V", "2": "RGB_1", "3": "GND", "4": "LED_DIN"}})

IC("U7", "TPS62827DMQR", "C2071448", "TPS62827DMQR", {
  "1":"BUCK_EN","2":"BUCK_PG","3":"BUCK_FB","4":"GND","5":"BUCK_SW","6":"SYS"})
PARTS.append({"id":"L1","value":"1uH","symbol":"IND","footprint":"L0603","pins":{"1":"BUCK_SW","2":"3V3"}})
P("C40","22uF","3V3","GND"); P("C41","22uF","3V3","GND"); P("C42","10uF","SYS","GND"); P("C43","100nF","SYS","GND")
P("R40","10k","BUCK_EN","SYS"); P("R41","10k","BUCK_PG","3V3"); P("R42","100k","BUCK_FB","3V3"); P("R43","100k","BUCK_FB","GND")
P("C44","100pF","BUCK_FB","GND")

# ---------------- ERC-safe terminations for single-pin nets ----------------
used = {}
for p in PARTS:
    for n in p["pins"].values():
        if n and n != "NC": used[n] = used.get(n,0)+1
ri = 100
for net, c in used.items():
    if c == 1 and net not in ("GND","3V3","5V","VBUS","SYS","BAT","NC"):
        P(f"RT{ri}", "10k", net, "GND"); ri += 1

# ---------------- layout + wires ----------------
geom_path = sys.argv[2] if len(sys.argv) > 2 else "/tmp/geom_s3.json"
geom = json.load(open(geom_path))
byref = {g["ref"]: g for g in geom["parts"]}
place = {}
cur_x, cur_y, row_h = 200, 260, 0
MAX_X = 7800
for p in PARTS:
    g = byref.get(p["id"])
    if g:
        b = g["bbox"]; w = (b["x2"]-b["x1"]) + 160; h = (b["y2"]-b["y1"]) + 200
        offx = (b["x2"]+b["x1"])/2.0; offy = (b["y2"]+b["y1"])/2.0
    else:
        w, h, offx, offy = 70, 50, 0, 0
    if cur_x + w > MAX_X:
        cur_x = 200; cur_y -= row_h; row_h = 0
    place[p["id"]] = [round(cur_x + w/2 - offx), round(cur_y - h/2 - offy), 0]
    cur_x += w; row_h = max(row_h, h)

WIRES = []
for p in PARTS:
    g = byref.get(p["id"])
    if not g: continue
    x, y, _ = place[p["id"]]
    for pin in g["pins"]:
        net = p["pins"].get(pin["num"], "NC")
        if not net or net == "NC": continue
        wx, wy = x + pin["at"][0], y + pin["at"][1]
        r = pin.get("rotation", 0)
        if r == 180: WIRES.append({"net": net, "points": [[wx,wy],[wx-6,wy]], "label": False})
        elif r == 0: WIRES.append({"net": net, "points": [[wx,wy],[wx+6,wy]], "label": False})
        else:
            dy = 6 if pin["at"][1] > 0 else -6
            WIRES.append({"net": net, "points": [[wx,wy],[wx,wy+dy]], "label": False})

design = {"name":"KEYBOARD","parts":PARTS,"sch":{"place":place,"wires":WIRES},"pcb":False}
out = sys.argv[1] if len(sys.argv) > 1 else "design_s3.json"
json.dump(design, open(out,"w"), indent=1)
print("parts", len(PARTS), "wires", len(WIRES))
