#!/usr/bin/env python3
"""KEYBOARD Rev0.7 schematic + PCB design generator.
Fixes all P0/P1 issues from Rev0.6:
- Real LCSC footprints for all 78 MX hot-swap sockets (C9900017168), JST PH2.0 battery (C295747),
  SPDT power switch (C50377147), BOOT/RST tactile switches (C318884), 3x 1uH power inductors (C408355),
  USB-C 16P (C2765186), USB ESD (C7519), RGB 3.3V->5V level shifter (C7843), 4x M2.5 mounting holes.
- Complete 3-rail power tree:
  * BQ25792 (U2): L2 (1uH) across SW1-SW2, BATP=BAT, QON#=NC, SW2 switches SYS_EN (uA standby, charges while OFF)
  * TPS62827 (U7): L1 (1uH), R42=453k / R43=100k (3.318V), C44=22pF feedforward across R42
  * TPS61230 (U3): VIN=SYS, L3 (1uH) SYS-BST_SW, SS=10nF cap, HYS=NC, FB=402k/100k (5.02V)
- Reliable Li-ion fuel gauge: MAX17048 (U6) CELL=BAT, VDD=BAT, CTG=GND, QSTRT=GND, ALRT#=FUEL_ALRT -> U1.36 + I2C.
- Safe ESP32-S3 strapping pins: IO46=DISP_BL (10k pull-down), IO45=DISP_DC (no pull-up), TP_INT moved to IO42.
- Removed redundant external W25Q128 (ESP32-S3-WROOM-1-N16R16V has 16MB Flash + 16MB PSRAM).
- Physically aligned 8x10 key matrix (rows 0..5 straight horizontal for cols 0..9; rows 6..7 folded for right cols + arrows).
- True 4-layer stackup (L1 Top, L2 GND, L3 PWR, L4 Bottom) with 5/5 mil JLC rules & proximity passive placement.
"""
import json
import sys

U_MM = 19.05
MIL = 39.37007874

# Physical ANSI TKL (74 main + 4 arrows = 78 keys), grouped by physical row
KEY_ROWS = [
    (0.0, [("Esc",0,1),("F1",2,1),("F2",3,1),("F3",4,1),("F4",5,1),("F5",6.5,1),("F6",7.5,1),("F7",8.5,1),("F8",9.5,1),("F9",11,1),("F10",12,1),("F11",13,1),("F12",14,1)]),
    (1.25, [("`",0,1),("1",1,1),("2",2,1),("3",3,1),("4",4,1),("5",5,1),("6",6,1),("7",7,1),("8",8,1),("9",9,1),("0",10,1),("-",11,1),("=",12,1),("Bksp",13,2)]),
    (2.25, [("Tab",0,1.5),("Q",1.5,1),("W",2.5,1),("E",3.5,1),("R",4.5,1),("T",5.5,1),("Y",6.5,1),("U",7.5,1),("I",8.5,1),("O",9.5,1),("P",10.5,1),("[",11.5,1),("]",12.5,1),("\\",13.5,1.5)]),
    (3.25, [("Caps",0,1.75),("A",1.75,1),("S",2.75,1),("D",3.75,1),("F",4.75,1),("G",5.75,1),("H",6.75,1),("J",7.75,1),("K",8.75,1),("L",9.75,1),(";",10.75,1),("'",11.75,1),("Enter",12.75,2.25)]),
    (4.25, [("LShift",0,2.25),("Z",2.25,1),("X",3.25,1),("C",4.25,1),("V",5.25,1),("B",6.25,1),("N",7.25,1),("M",8.25,1),(",",9.25,1),(".",10.25,1),("/",11.25,1),("RShift",12.25,2.75)]),
    (5.25, [("LCtrl",0,1.25),("Win",1.25,1.25),("LAlt",2.5,1.25),("Space",3.75,6.25),("RAlt",10,1.25),("Fn",11.25,1.25),("Menu",12.5,1.25),("RCtrl",13.75,1.25)]),
]
ARROWS = [("Up",16.5,4.25),("Left",15.5,5.25),("Down",16.5,5.25),("Right",17.5,5.25)]

# Build physical key list with physically-aligned 8x10 matrix coordinates
# Left block (first 10 keys of each physical row, or all 8 of bottom row) -> ROW0..ROW5, COL0..COL9
# Overflow keys on the right side (19 keys total) -> ROW6 (10 keys) & ROW7 (9 keys)
KEYS = []
overflow = []
for r_idx, (y_u, items) in enumerate(KEY_ROWS):
    for c_idx, (label, x_u, w_u) in enumerate(items):
        cx_u = x_u + w_u / 2.0
        cy_u = y_u + 0.5
        if c_idx < 10:
            KEYS.append({"label": label, "cx_u": cx_u, "cy_u": cy_u, "row": r_idx, "col": c_idx})
        else:
            overflow.append({"label": label, "cx_u": cx_u, "cy_u": cy_u})
for label, x_u, y_u in ARROWS:
    overflow.append({"label": label, "cx_u": x_u + 0.5, "cy_u": y_u + 0.5})

assert len(KEYS) + len(overflow) == 78, (len(KEYS), len(overflow))
assert len(overflow) == 20 or len(overflow) <= 20, len(overflow)
# Sort overflow by (x_u, y_u) or (y_u, x_u) to keep ROW6/ROW7 clean on the right
overflow.sort(key=lambda k: (k["cy_u"], k["cx_u"]))
for idx, k in enumerate(overflow):
    k["row"] = 6 + (idx // 10)
    k["col"] = idx % 10
    KEYS.append(k)

# Sort KEYS in natural scan order (top-to-bottom, left-to-right) for clean snake RGB chain
KEYS.sort(key=lambda k: (round(k["cy_u"], 2), k["cx_u"]))
# For snake RGB ordering: even physical rows left-to-right, odd rows right-to-left
row_ys = sorted(set(round(k["cy_u"], 2) for k in KEYS))
KEY_SNAKE = []
for ri, ry in enumerate(row_ys):
    rkeys = [k for k in KEYS if round(k["cy_u"], 2) == ry]
    rkeys.sort(key=lambda k: k["cx_u"], reverse=(ri % 2 == 1))
    KEY_SNAKE.extend(rkeys)
KEYS = KEY_SNAKE


def build_parts():
    parts = []

    def P(id_, value, p1, p2, fp=None):
        kind = "CAP" if value.endswith("F") else "RES"
        parts.append({
            "id": id_, "value": value, "symbol": kind,
            "footprint": fp or ("C0603" if kind == "CAP" else "R0603"),
            "pins": {"1": p1, "2": p2}
        })

    def IC(id_, name, lcsc, value, pins):
        parts.append({"id": id_, "ic": name, "lcsc": lcsc, "value": value, "pins": pins})

    # ---------------- U1: MCU (ESP32-S3-WROOM-1-N16R16V, 16MB Flash + 16MB PSRAM) ----------------
    IC("U1", "ESP32-S3-WROOM-1-N16R16V", "C9900209383", "ESP32-S3-WROOM-1-N16R16V", {
        "1": "GND", "2": "3V3", "3": "EN",
        "4": "ROW0", "5": "ROW1", "6": "ROW2", "7": "ROW3",
        "8": "ROW4", "9": "ROW5", "10": "ROW6", "11": "ROW7",
        "12": "COL0", "13": "USB_DM", "14": "USB_DP", "15": "I2C1_SCL",
        "16": "DISP_BL",   # IO46 strapping pin -> output with 10k pull-down (LOW at boot!)
        "17": "COL1", "18": "COL2", "19": "COL3", "20": "COL4",
        "21": "COL5", "22": "COL6", "23": "COL7", "24": "COL8", "25": "COL9",
        "26": "DISP_DC",   # IO45 strapping pin -> output with NO pull-up (LOW at boot!)
        "27": "BOOT0",
        "28": "NC", "29": "NC", "30": "NC",  # IO35-37 Octal PSRAM
        "31": "DISP_SCK", "32": "DISP_MOSI", "33": "DISP_CS", "34": "DISP_RST", "35": "TP_INT",
        "36": "FUEL_ALRT", # Dedicated MAX17048 low-battery/SOC alert
        "37": "PMIC_INT",  # Wired-OR BQ25792 INT# + FUSB302 INT_N
        "38": "I2C1_SDA", "39": "LED_DIN",
        "40": "GND", "41": "GND"
    })

    # ---------------- U2: Charger + Power Path (BQ25792) ----------------
    IC("U2", "BQ25792RQMR", "C2862876", "BQ25792RQMR", {
        "1": "BQ_STAT", "2": "VBUS", "3": "VBUS", "4": "BQ_BTST1", "5": "BQ_REGN",
        "6": "USB_DP", "7": "USB_DM", "8": "VBUS", "9": "VBUS",
        "10": "NC", "11": "NC", "12": "NC",  # QON# left NC (internal pull-up)
        "13": "BQ_CE", "14": "I2C1_SCL", "15": "I2C1_SDA", "16": "BQ_TS",
        "17": "BQ_ILIM", "18": "BAT",        # BATP tied to BAT for accurate cell sense
        "19": "BQ_BTST2", "20": "BQ_PROG", "21": "PMIC_INT",
        "22": "BAT", "23": "BAT", "24": "NC", "25": "SYS",
        "26": "BQ_SW2", "27": "GND", "28": "BQ_SW1", "29": "BQ_PMID"
    })
    # Main BQ25792 buck-boost inductor L2 (1uH shielded power inductor)
    IC("L2", "MWSA0503S-1R0MT", "C408355", "1uH_9A", {"1": "BQ_SW1", "2": "BQ_SW2"})

    # ---------------- U3: 5V Boost for RGB (TPS61230DRCR) ----------------
    IC("U3", "TPS61230DRCR", "C139626", "TPS61230DRCR", {
        "1": "BST_SW", "2": "BST_SW", "3": "5V", "4": "5V",
        "5": "BST_PG", "6": "BST_SS", "7": "BST_FB", "8": "NC",  # HYS NC
        "9": "BST_EN", "10": "SYS", "11": "GND"                  # VIN connected to SYS!
    })
    # Boost power inductor L3 (1uH shielded power inductor)
    IC("L3", "MWSA0503S-1R0MT", "C408355", "1uH_9A", {"1": "SYS", "2": "BST_SW"})

    # ---------------- U5: USB-C PD Controller (FUSB302TVMPX) ----------------
    IC("U5", "FUSB302TVMPX", "C891313", "FUSB302TVMPX", {
        "1": "CC2", "2": "VBUS", "3": "3V3", "4": "3V3", "5": "PMIC_INT",
        "6": "I2C1_SCL", "7": "I2C1_SDA", "8": "GND", "9": "GND",
        "10": "CC1", "11": "CC1", "12": "NC", "13": "NC", "14": "CC2", "15": "GND"
    })

    # ---------------- U6: 1S Li-ion Fuel Gauge (MAX17048G+T10) ----------------
    IC("U6", "MAX17048G+T10", "C2682616", "MAX17048G+T10", {
        "1": "GND",        # CTG -> GND
        "2": "BAT",        # CELL -> BAT (accurate 1S Li-ion voltage/SOC sensing)
        "3": "BAT",        # VDD -> BAT (keeps ModelGauge alive even when power switch is OFF)
        "4": "GND",
        "5": "FUEL_ALRT",  # Active-low alert -> ESP32-S3 IO44
        "6": "GND",        # QSTRT -> GND
        "7": "I2C1_SCL", "8": "I2C1_SDA", "9": "GND"
    })

    # ---------------- U7: 3.3V Buck (TPS62827DMQR, 4A) ----------------
    IC("U7", "TPS62827DMQR", "C2071448", "TPS62827DMQR", {
        "1": "BUCK_EN", "2": "BUCK_PG", "3": "BUCK_FB", "4": "GND", "5": "BUCK_SW", "6": "SYS"
    })
    # Buck power inductor L1 (1uH shielded power inductor)
    IC("L1", "MWSA0503S-1R0MT", "C408355", "1uH_9A", {"1": "BUCK_SW", "2": "3V3"})

    # ---------------- U8: 3.3V->5V RGB Level Shifter (SN74LVC1T45DBVR) ----------------
    IC("U8", "SN74LVC1T45DBVR", "C7843", "SN74LVC1T45DBVR", {
        "1": "3V3", "2": "GND", "3": "LED_DIN", "4": "LED_5V_RAW", "5": "3V3", "6": "5V"
    })

    # ---------------- U9: USB ESD Protection (USBLC6-2SC6) ----------------
    IC("U9", "USBLC6-2SC6_C7519", "C7519", "USBLC6-2SC6", {
        "1": "USB_DP", "2": "GND", "3": "USB_DM", "4": "USB_DM", "5": "VBUS", "6": "USB_DP"
    })

    # ---------------- Connectors & Switches ----------------
    IC("J1", "TYPE-C 16PIN 2MD(073)", "C2765186", "USB-C16P", {
        "A1B12": "GND", "B1A12": "GND", "13": "GND", "14": "GND",
        "A4B9": "VBUS", "B4A9": "VBUS",
        "A5": "CC1", "B5": "CC2",
        "A6": "USB_DP", "B6": "USB_DP",
        "A7": "USB_DM", "B7": "USB_DM",
        "A8": "NC", "B8": "NC"
    })
    IC("J2", "YXY-PM2.54-1X14PIN-DIP-H8.5Y", "C56435438", "MSP2834_14P", {
        "1": "3V3", "2": "GND", "3": "DISP_CS", "4": "DISP_RST", "5": "DISP_DC",
        "6": "DISP_MOSI", "7": "DISP_SCK", "8": "DISP_BL", "9": "NC",
        "10": "I2C1_SCL", "11": "DISP_RST", "12": "I2C1_SDA", "13": "TP_INT", "14": "NC"
    })
    IC("J3", "S2B-PH-SM4-TB(LF)(SN)", "C295747", "BAT_PH2.0", {
        "1": "BAT", "2": "GND", "3": "GND", "4": "GND"
    })
    # SW1 = RST, SW2 = PWR enable slide switch, SW3 = BOOT
    IC("SW1", "TS-1187A-B-A-B", "C318884", "RST", {"1": "EN", "2": "EN", "3": "GND", "4": "GND"})
    IC("SW2", "SS12D00G3_C50377147", "C50377147", "PWR_SW", {"1": "SYS", "2": "SYS_EN", "3": "GND"})
    IC("SW3", "TS-1187A-B-A-B", "C318884", "BOOT", {"1": "BOOT0", "2": "BOOT0", "3": "GND", "4": "GND"})

    # ---------------- 4x Mounting Holes (M2.5 plated, GND) ----------------
    for idx in range(1, 5):
        parts.append({
            "id": f"MH{idx}", "symbol": "TEST_POINT", "name": "MOUNTING HOLE", "value": "M2.5",
            "footprint": {
                "name": "MH_M2P5", "designator": "H",
                "pads": [[1, 0, 0, 150, 150, 106]],  # 2.7mm drill, 3.8mm pad
                "outline": [-75, -75, 75, 75]
            },
            "pins": {"1": "GND"}
        })

    # ---------------- Passives (Grouped by IC for proximity placement!) ----------------
    # U1 MCU decoupling & boot/reset/I2C/display pullups
    P("C1", "10uF", "3V3", "GND"); P("C2", "100nF", "3V3", "GND")
    P("C3", "1uF", "EN", "GND"); P("R1", "10k", "3V3", "EN")
    P("R2", "10k", "BOOT0", "3V3")
    P("R24", "2.2k", "I2C1_SDA", "3V3"); P("R25", "2.2k", "I2C1_SCL", "3V3")
    P("R26", "10k", "TP_INT", "3V3"); P("R27", "10k", "DISP_RST", "3V3"); P("C38", "100nF", "DISP_RST", "GND")
    P("R29", "10k", "DISP_BL", "GND")  # Strapping-safe pull-down on IO46!

    # U2 BQ25792 charger
    P("C4", "10uF", "VBUS", "GND"); P("C5", "100nF", "VBUS", "GND")
    P("C6", "4.7uF", "BQ_REGN", "GND")
    P("C7", "47nF", "BQ_BTST1", "BQ_SW1"); P("C8", "47nF", "BQ_BTST2", "BQ_SW2")
    P("R3", "3k", "BQ_PROG", "GND"); P("R4", "10k", "BQ_STAT", "BQ_REGN")
    P("R5", "10k", "PMIC_INT", "3V3"); P("R6", "10k", "BQ_CE", "GND"); P("R7", "10k", "BQ_ILIM", "BQ_REGN")
    P("R18", "10k", "BQ_TS", "GND"); P("R19", "10k", "BQ_TS", "BQ_REGN")
    P("C9", "10uF", "SYS", "GND"); P("C10", "10uF", "SYS", "GND"); P("C11", "100nF", "SYS", "GND")
    P("C12", "10uF", "BAT", "GND"); P("C13", "10uF", "BAT", "GND")
    P("C27", "10uF", "BQ_PMID", "GND"); P("C28", "10uF", "BQ_PMID", "GND"); P("C29", "47nF", "BQ_PMID", "GND")

    # U3 TPS61230 5V boost
    P("C14", "100nF", "SYS", "GND"); P("C15", "10uF", "SYS", "GND")
    P("C16", "100nF", "5V", "GND"); P("C17", "10uF", "5V", "GND"); P("C18", "10uF", "5V", "GND")
    P("C19", "10nF", "BST_SS", "GND")   # Soft-start cap (fixed from 1M resistor!)
    P("R12", "402k", "BST_FB", "5V"); P("R11", "100k", "BST_FB", "GND")
    P("R14", "10k", "BST_EN", "SYS_EN"); P("R31", "10k", "BST_PG", "3V3")

    # U5 FUSB302 PD & J1 USB-C
    P("C31", "10uF", "VBUS", "GND"); P("C32", "100nF", "VBUS", "GND"); P("C33", "100nF", "3V3", "GND")

    # U6 MAX17048 fuel gauge
    P("C34", "100nF", "BAT", "GND")     # VDD/CELL decoupling on BAT
    P("R28", "10k", "FUEL_ALRT", "3V3")

    # U7 TPS62827 3.3V buck (Vout = 0.6 * (1 + 453/100) = 3.318V)
    P("C40", "22uF", "3V3", "GND"); P("C41", "22uF", "3V3", "GND")
    P("C42", "10uF", "SYS", "GND"); P("C43", "100nF", "SYS", "GND")
    P("R40", "10k", "BUCK_EN", "SYS_EN"); P("R41", "10k", "BUCK_PG", "3V3")
    P("R42", "453k", "BUCK_FB", "3V3"); P("R43", "100k", "BUCK_FB", "GND")
    P("C44", "22pF", "BUCK_FB", "3V3")  # Feedforward cap parallel to R42!

    # U8 SN74LVC1T45 level shifter
    P("C45", "100nF", "3V3", "GND"); P("C46", "100nF", "5V", "GND")
    P("R44", "330R", "LED_5V_RAW", "LED_DIN_5V")

    # ---------------- 78 Keys (Hot-swap sockets) + 78 Diodes + 79 SK6812MINI-E ----------------
    IC("LED0", "SK6812MINI-E", "C9900001298", "SK6812MINI-E", {
        "1": "5V", "2": "RGB_1", "3": "GND", "4": "LED_DIN_5V"
    })
    for i, k in enumerate(KEYS):
        idx = i + 1
        IC(f"K{idx}", "高特常规热插拔轴座", "C9900017168", k["label"], {
            "1": f"ROW{k['row']}", "2": f"KEY{idx}"
        })
        IC(f"D{idx}", "1N4148WS", "C909968", "1N4148WS", {
            "2": f"KEY{idx}", "1": f"COL{k['col']}"
        })
        IC(f"LED{idx}", "SK6812MINI-E", "C9900001298", "SK6812MINI-E", {
            "1": "5V",
            "2": "NC" if idx == 78 else f"RGB_{idx+1}",
            "3": "GND",
            "4": f"RGB_{idx}"
        })

    return parts


def build_sch_layout(parts, geom):
    byref = {g["ref"]: g for g in geom["parts"]} if geom else {}
    place = {}
    cur_x, cur_y, row_h = 200, 260, 0
    MAX_X = 7800
    for p in parts:
        g = byref.get(p["id"])
        if g:
            b = g["bbox"]
            w = (b["x2"] - b["x1"]) + 160
            h = (b["y2"] - b["y1"]) + 200
            offx = (b["x2"] + b["x1"]) / 2.0
            offy = (b["y2"] + b["y1"]) / 2.0
        else:
            w, h, offx, offy = 120, 80, 0, 0
        if cur_x + w > MAX_X:
            cur_x = 200
            cur_y -= row_h
            row_h = 0
        place[p["id"]] = [round(cur_x + w / 2 - offx), round(cur_y - h / 2 - offy), 0]
        cur_x += w
        row_h = max(row_h, h)

    wires = []
    for p in parts:
        g = byref.get(p["id"])
        if not g:
            continue
        x, y, _ = place[p["id"]]
        for pin in g["pins"]:
            net = p["pins"].get(str(pin["num"]), "NC")
            if not net or net == "NC":
                continue
            wx, wy = x + pin["at"][0], y + pin["at"][1]
            r = pin.get("rotation", 0)
            if r == 180:
                wires.append({"net": net, "points": [[wx, wy], [wx - 6, wy]], "label": False})
            elif r == 0:
                wires.append({"net": net, "points": [[wx, wy], [wx + 6, wy]], "label": False})
            else:
                dy = 6 if pin["at"][1] > 0 else -6
                wires.append({"net": net, "points": [[wx, wy], [wx, wy + dy]], "label": False})
    return place, wires


def build_pcb_layout(parts):
    # Board: 362 x 146 mm (standard TKL width 19.0u = 362mm; 119mm keys + 27mm bottom electronics strip)
    # Using 4 layers (L1 Top, L2 GND, L3 PWR, L4 Bottom), 5/5 mil JLC rules, proximity passive placement!
    BOARD_W = int(round(362.0 * MIL))   # 14252 mil
    BOARD_H = int(round(146.0 * MIL))   # 5748 mil
    place = {}

    def putmm(ref, x_mm, y_mm, a=0):
        # y_mm is measured from TOP of board; flip to Y-up PCB coords
        place[ref] = [int(round(x_mm * MIL)), int(round((146.0 - y_mm) * MIL)), a]

    # 1. Keys, LEDs, Diodes (key area y: 3mm .. 122mm, x: 4mm .. 356mm)
    X_OFF = 5.0
    Y_OFF = 3.0
    for i, k in enumerate(KEYS):
        idx = i + 1
        kx = X_OFF + k["cx_u"] * U_MM
        ky = Y_OFF + k["cy_u"] * U_MM
        putmm(f"K{idx}", kx, ky, 0)
        # SK6812MINI-E sits cleanly above switch center (north-facing RGB window, -5.2mm)
        putmm(f"LED{idx}", kx, ky - 5.2, 0)
        # 1N4148WS sits to the right/lower side of switch, clear of hot-swap socket pads
        putmm(f"D{idx}", kx + 7.2, ky + 4.8, 90)

    # LED0 status RGB centered in the 1u gap between Esc (0..1u) and F1 (2..3u)
    putmm("LED0", X_OFF + 1.5 * U_MM, Y_OFF + 0.5 * U_MM, 0)

    # 2. Display header J2 (MSP2834 1x14 pin header along top edge of right nav display area)
    # Right area x: 290..356 mm, y: 4..75 mm -> J2 horizontal along top edge of screen module
    putmm("J2", 323.0, 14.0, 0)

    # 3. 4x M2.5 Mounting Holes (corners, well inside board edge)
    putmm("MH1", 6.0, 6.0, 0)
    putmm("MH2", 356.0, 6.0, 0)
    putmm("MH3", 6.0, 140.0, 0)
    putmm("MH4", 356.0, 140.0, 0)

    # 4. Bottom electronics zone (y: 123mm .. 144mm), arranged left-to-right by functional block
    #    with EVERY passive placed immediately adjacent to its own IC!
    #    AND ESP32-S3 antenna at the VERY RIGHT/BOTTOM edge facing OUTWARD (keepout clear)!

    # --- Block A: USB-C + ESD + FUSB302 (left-bottom edge, x: 14..58 mm) ---
    putmm("J1", 22.0, 141.5, 180)      # USB-C flush at bottom-left edge (port facing outward!)
    putmm("U9", 36.0, 138.0, 0)        # USBLC6 ESD right next to J1 D+/D-
    putmm("C31", 32.0, 132.0, 0); putmm("C32", 36.0, 132.0, 0)
    putmm("U5", 48.0, 136.0, 0)        # FUSB302 PD right next to USB-C CC1/CC2
    putmm("C33", 48.0, 130.0, 0)

    # --- Block B: Battery + Fuel Gauge MAX17048 + Power Switch (x: 64..102 mm) ---
    putmm("J3", 68.0, 138.0, 0)        # JST PH2.0 2P battery connector
    putmm("U6", 82.0, 136.0, 0)        # MAX17048 fuel gauge right beside battery!
    putmm("C34", 82.0, 131.0, 0); putmm("R28", 87.0, 131.0, 0)
    putmm("SW2", 97.0, 140.0, 0)       # Power slide switch at bottom edge

    # --- Block C: BQ25792 Charger + L2 (x: 112..158 mm) ---
    putmm("U2", 128.0, 134.0, 0)       # BQ25792 QFN-29
    putmm("L2", 142.0, 134.0, 0)       # 1uH power inductor directly beside SW1/SW2
    # BQ25792 local passives tightly clustered around U2
    putmm("C4", 116.0, 129.0, 0); putmm("C5", 120.0, 129.0, 0)
    putmm("C6", 124.0, 127.0, 0); putmm("C7", 132.0, 127.0, 0); putmm("C8", 136.0, 127.0, 0)
    putmm("C27", 116.0, 134.0, 0); putmm("C28", 116.0, 138.0, 0); putmm("C29", 120.0, 138.0, 0)
    putmm("C9", 148.0, 128.0, 0); putmm("C10", 152.0, 128.0, 0); putmm("C11", 156.0, 128.0, 0)
    putmm("C12", 148.0, 139.0, 0); putmm("C13", 152.0, 139.0, 0)
    putmm("R3", 124.0, 141.0, 0); putmm("R4", 128.0, 141.0, 0); putmm("R5", 132.0, 141.0, 0)
    putmm("R6", 136.0, 141.0, 0); putmm("R7", 140.0, 141.0, 0)
    putmm("R18", 116.0, 142.0, 0); putmm("R19", 120.0, 142.0, 0)

    # --- Block D: TPS62827 3.3V Buck + L1 (x: 168..204 mm) ---
    putmm("U7", 174.0, 134.0, 0)       # TPS62827 3.3V buck
    putmm("L1", 186.0, 134.0, 0)       # 1uH buck inductor
    putmm("C42", 166.0, 131.0, 0); putmm("C43", 166.0, 136.0, 0)
    putmm("C40", 196.0, 131.0, 0); putmm("C41", 196.0, 136.0, 0)
    putmm("R40", 170.0, 141.0, 0); putmm("R41", 174.0, 141.0, 0)
    putmm("R42", 178.0, 141.0, 0); putmm("R43", 182.0, 141.0, 0); putmm("C44", 186.0, 141.0, 0)

    # --- Block E: TPS61230 5V Boost + L3 (x: 210..248 mm) ---
    putmm("U3", 220.0, 134.0, 0)       # TPS61230 5V boost
    putmm("L3", 232.0, 134.0, 0)       # 1uH boost inductor
    putmm("C14", 210.0, 131.0, 0); putmm("C15", 210.0, 136.0, 0)
    putmm("C16", 242.0, 129.0, 0); putmm("C17", 242.0, 134.0, 0); putmm("C18", 242.0, 139.0, 0)
    putmm("C19", 216.0, 141.0, 0); putmm("R11", 220.0, 141.0, 0); putmm("R12", 224.0, 141.0, 0)
    putmm("R14", 228.0, 141.0, 0); putmm("R31", 232.0, 141.0, 0)

    # --- Block F: U8 RGB Level Shifter + RST/BOOT Buttons (x: 256..288 mm) ---
    putmm("U8", 260.0, 132.0, 0)       # SN74LVC1T45
    putmm("C45", 255.0, 128.0, 0); putmm("C46", 265.0, 128.0, 0); putmm("R44", 260.0, 137.0, 0)
    putmm("SW1", 274.0, 139.0, 0)      # RST button
    putmm("SW3", 285.0, 139.0, 0)      # BOOT button

    # --- Block G: U1 ESP32-S3-WROOM-1 at right-bottom edge, antenna pointing RIGHT/OUTWARD ---
    # Rotation 270 puts PCB antenna at right edge of board for clean RF radiation!
    putmm("U1", 322.0, 134.0, 270)
    # MCU local passives right beside U1 pins
    putmm("C1", 298.0, 128.0, 0); putmm("C2", 302.0, 128.0, 0)
    putmm("C3", 298.0, 133.0, 0); putmm("R1", 302.0, 133.0, 0); putmm("R2", 298.0, 138.0, 0)
    putmm("R24", 302.0, 138.0, 0); putmm("R25", 298.0, 142.0, 0)
    putmm("R26", 302.0, 142.0, 0); putmm("R27", 306.0, 142.0, 0)
    putmm("C38", 310.0, 142.0, 0); putmm("R29", 306.0, 128.0, 0)

    missing = [p["id"] for p in parts if p["id"] not in place]
    assert not missing, f"Unplaced parts: {missing}"
    return BOARD_W, BOARD_H, place


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "sch"
    out_path = sys.argv[2] if len(sys.argv) > 2 else "/tmp/design_rev07.json"
    geom_path = sys.argv[3] if len(sys.argv) > 3 else None

    parts = build_parts()
    geom = json.load(open(geom_path)) if geom_path else None
    sch_place, sch_wires = build_sch_layout(parts, geom)

    design = {
        "name": "KEYBOARD",
        "parts": parts,
        "sch": {"place": sch_place, "wires": sch_wires},
    }
    if mode == "pcb":
        bw, bh, pcb_place = build_pcb_layout(parts)
        design["board"] = {"width": bw, "height": bh, "layers": 4}
        design["pcb"] = {
            "mode": "placed-only",
            "place": pcb_place,
            "rules": {
                "clearance": 6,
                "trackWidth": 6,
                "edgeClearance": 12,
                "minDrill": 12,
                "minRing": 4,
                "minAngle": 45
            }
        }
        # Allow 6 mil neck-down at 0.4/0.5mm QFN pins; router uses 14-16 mil for power trunks
        design["nets"] = {}
    else:
        design["pcb"] = False

    with open(out_path, "w") as f:
        json.dump(design, f, indent=1)
    print(f"Wrote {out_path}: mode={mode}, parts={len(parts)}, wires={len(sch_wires)}")


if __name__ == "__main__":
    main()
