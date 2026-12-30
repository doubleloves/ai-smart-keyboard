#!/usr/bin/env python3
"""KEYBOARD Rev0.8 schematic + compact standard-margin PCB design generator.
Improvements over Rev0.7:
- Compact board with proper bezel margin: 368 x 132 mm (14 mm shorter than Rev0.7, 6.5-7.8 mm edge
  margin around keys so case/gasket never crowds pads or traces).
- All electronics consolidated into the top-right island (x: 299..362 mm, y: 4..84 mm).
- Display J2 replaced with compact 14P 1.0mm-pitch SMD direct-solder ribbon pad (14.0 x 3.2 mm).
- Standard Cherry MX PCB-mount stabilizer holes (Ø3.99mm & Ø3.05mm) on all 5 stabilized keys:
  Bksp (2u), Enter (2.25u), LShift (2.25u), RShift (2.75u), Space (6.25u).
- 7x M2.5 plated GND mounting/screw holes (4 corners + F4/F5 gap + F8/F9 gap + right-lower support).
- USB-C (J1) at top edge (rot=180, plug outward) ~35mm from ESP32-S3 (U1) for short differential USB.
- ESP32-S3 (U1) on right edge (antenna outward, copper-free keepout), ~8mm above J2 display pads.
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

KEYS = []
overflow = []
for r_idx, (y_u, items) in enumerate(KEY_ROWS):
    for c_idx, (label, x_u, w_u) in enumerate(items):
        cx_u = x_u + w_u / 2.0
        cy_u = y_u + 0.5
        if c_idx < 10:
            KEYS.append({"label": label, "cx_u": cx_u, "cy_u": cy_u, "w_u": w_u, "row": r_idx, "col": c_idx})
        else:
            overflow.append({"label": label, "cx_u": cx_u, "cy_u": cy_u, "w_u": w_u})
for label, x_u, y_u in ARROWS:
    overflow.append({"label": label, "cx_u": x_u + 0.5, "cy_u": y_u + 0.5, "w_u": 1.0})

assert len(KEYS) + len(overflow) == 78, (len(KEYS), len(overflow))
overflow.sort(key=lambda k: (k["cy_u"], k["cx_u"]))
for idx, k in enumerate(overflow):
    k["row"] = 6 + (idx // 10)
    k["col"] = idx % 10
    KEYS.append(k)

KEYS.sort(key=lambda k: (round(k["cy_u"], 2), k["cx_u"]))
row_ys = sorted(set(round(k["cy_u"], 2) for k in KEYS))
KEY_SNAKE = []
for ri, ry in enumerate(row_ys):
    rkeys = [k for k in KEYS if round(k["cy_u"], 2) == ry]
    rkeys.sort(key=lambda k: k["cx_u"], reverse=(ri % 2 == 1))
    KEY_SNAKE.extend(rkeys)
KEYS = KEY_SNAKE

# Stabilized keys (Cherry PCB-mount spec: 2u -> +/-11.938mm, 6.25u -> +/-50.00mm)
# North-facing LED -> wire on south: Ø3.99mm hole at dy=-8.255mm (top), Ø3.05mm hole at dy=+6.985mm (bottom)
STAB_SPECS = [
    ("STAB1", "Bksp", 11.938),
    ("STAB2", "Enter", 11.938),
    ("STAB3", "LShift", 11.938),
    ("STAB4", "RShift", 11.938),
    ("STAB5", "Space", 50.000),
]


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
        "16": "DISP_BL",
        "17": "COL1", "18": "COL2", "19": "COL3", "20": "COL4",
        "21": "COL5", "22": "COL6", "23": "COL7", "24": "COL8", "25": "COL9",
        "26": "DISP_DC",
        "27": "BOOT0",
        "28": "NC", "29": "NC", "30": "NC",
        "31": "DISP_SCK", "32": "DISP_MOSI", "33": "DISP_CS", "34": "DISP_RST", "35": "TP_INT",
        "36": "FUEL_ALRT",
        "37": "PMIC_INT",
        "38": "I2C1_SDA", "39": "LED_DIN",
        "40": "GND", "41": "GND"
    })

    # ---------------- U2: Charger + Power Path (BQ25792) ----------------
    IC("U2", "BQ25792RQMR", "C2862876", "BQ25792RQMR", {
        "1": "BQ_STAT", "2": "VBUS", "3": "VBUS", "4": "BQ_BTST1", "5": "BQ_REGN",
        "6": "USB_DP", "7": "USB_DM", "8": "VBUS", "9": "VBUS",
        "10": "NC", "11": "NC", "12": "NC",
        "13": "BQ_CE", "14": "I2C1_SCL", "15": "I2C1_SDA", "16": "BQ_TS",
        "17": "BQ_ILIM", "18": "BAT",
        "19": "BQ_BTST2", "20": "BQ_PROG", "21": "PMIC_INT",
        "22": "BAT", "23": "BAT", "24": "NC", "25": "SYS",
        "26": "BQ_SW2", "27": "GND", "28": "BQ_SW1", "29": "BQ_PMID"
    })
    IC("L2", "MWSA0503S-1R0MT", "C408355", "1uH_9A", {"1": "BQ_SW1", "2": "BQ_SW2"})

    # ---------------- U3: 5V Boost for RGB (TPS61230DRCR) ----------------
    IC("U3", "TPS61230DRCR", "C139626", "TPS61230DRCR", {
        "1": "BST_SW", "2": "BST_SW", "3": "5V", "4": "5V",
        "5": "BST_PG", "6": "BST_SS", "7": "BST_FB", "8": "NC",
        "9": "BST_EN", "10": "SYS", "11": "GND"
    })
    IC("L3", "MWSA0503S-1R0MT", "C408355", "1uH_9A", {"1": "SYS", "2": "BST_SW"})

    # ---------------- U5: USB-C PD Controller (FUSB302TVMPX) ----------------
    # VDD powered from SYS (2.7-5.5V) so FUSB302 stays alive when SW2=OFF for C-to-C charging
    IC("U5", "FUSB302TVMPX", "C891313", "FUSB302TVMPX", {
        "1": "CC2", "2": "VBUS", "3": "SYS", "4": "SYS", "5": "PMIC_INT",
        "6": "I2C1_SCL", "7": "I2C1_SDA", "8": "GND", "9": "GND",
        "10": "CC1", "11": "CC1", "12": "NC", "13": "NC", "14": "CC2", "15": "GND"
    })

    # ---------------- U6: 1S Li-ion Fuel Gauge (MAX17048G+T10) ----------------
    IC("U6", "MAX17048G+T10", "C2682616", "MAX17048G+T10", {
        "1": "GND", "2": "BAT", "3": "BAT", "4": "GND",
        "5": "FUEL_ALRT", "6": "GND", "7": "I2C1_SCL", "8": "I2C1_SDA", "9": "GND"
    })

    # ---------------- U7: 3.3V Buck (TPS62827DMQR, 4A) ----------------
    IC("U7", "TPS62827DMQR", "C2071448", "TPS62827DMQR", {
        "1": "BUCK_EN", "2": "BUCK_PG", "3": "BUCK_FB", "4": "GND", "5": "BUCK_SW", "6": "SYS"
    })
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

    # J2: Compact 14P 1.0mm-pitch SMD direct-solder ribbon/FPC pad array (14.0 x 3.2 mm, Top SMD only!)
    j2_pads = []
    pitch_mil = 39.37
    for idx in range(14):
        px = round((idx - 6.5) * pitch_mil, 2)
        j2_pads.append([idx + 1, px, 0, 24, 110, 0])
    parts.append({
        "id": "J2",
        "symbol": {
            "name": "FPC_14P_SOLDER", "designator": "J?",
            "pins": [
                "1:3V3", "2:GND", "3:DISP_CS", "4:DISP_RST", "5:DISP_DC",
                "6:DISP_MOSI", "7:DISP_SCK", "8:DISP_BL", "9:NC",
                "10:I2C1_SCL", "11:TP_RST", "12:I2C1_SDA", "13:TP_INT", "14:NC"
            ]
        },
        "name": "DISP_FPC_14P_SOLDER", "value": "FPC14P_1.0mm",
        "footprint": {
            "name": "FPC_14P_1P0_SOLDER", "designator": "J",
            "pads": j2_pads,
            "outline": [-285, -70, 285, 70]
        },
        "pins": {
            "1": "3V3", "2": "GND", "3": "DISP_CS", "4": "DISP_RST", "5": "DISP_DC",
            "6": "DISP_MOSI", "7": "DISP_SCK", "8": "DISP_BL", "9": "NC",
            "10": "I2C1_SCL", "11": "DISP_RST", "12": "I2C1_SDA", "13": "TP_INT", "14": "NC"
        }
    })

    IC("J3", "S2B-PH-SM4-TB(LF)(SN)", "C295747", "BAT_PH2.0", {
        "1": "BAT", "2": "GND", "3": "GND", "4": "GND"
    })
    IC("SW1", "TS-1187A-B-A-B", "C318884", "RST", {"1": "EN", "2": "EN", "3": "GND", "4": "GND"})
    IC("SW2", "SS12D00G3_C50377147", "C50377147", "PWR_SW", {"1": "SYS", "2": "SYS_EN", "3": "GND"})
    IC("SW3", "TS-1187A-B-A-B", "C318884", "BOOT", {"1": "BOOT0", "2": "BOOT0", "3": "GND", "4": "GND"})

    # ---------------- 7x M2.5 Plated GND Mounting / Screw Holes ----------------
    for idx in range(1, 8):
        parts.append({
            "id": f"MH{idx}", "symbol": "TEST_POINT", "name": "MOUNTING HOLE", "value": "M2.5",
            "footprint": {
                "name": "MH_M2P5", "designator": "H",
                "pads": [[1, 0, 0, 150, 150, 106]],
                "outline": [-75, -75, 75, 75]
            },
            "pins": {"1": "GND"}
        })

    # ---------------- 5x Cherry MX PCB-Mount Stabilizer Hole Pairs (20 holes total) ----------------
    # Each stabilizer has 4 isolated mounting holes (NC):
    #   Left/Right at +/- dx_mm; Large Ø3.99mm (157 mil) at Y-up +325 mil (north),
    #   Small Ø3.05mm (120 mil) at Y-up -275 mil (south).
    #   Pad diameter = drill + 18 mil (gives 9 mil annular ring >= 4 mil minRing, keeps router clear of washer!)
    for sid, key_label, dx_mm in STAB_SPECS:
        dx_mil = round(dx_mm * MIL, 1)
        y_top = round(8.255 * MIL, 1)    # +325.0 mil (Y-up = north of switch)
        y_bot = round(-6.985 * MIL, 1)   # -275.0 mil (Y-up = south of switch)
        fp_name = "STAB_6P25U" if dx_mm > 20 else "STAB_2U"
        parts.append({
            "id": sid,
            "symbol": {
                "name": "CHERRY_STAB_4H", "designator": "H?",
                "pins": ["1:H1", "2:H2", "3:H3", "4:H4"]
            },
            "name": f"STAB_{key_label}", "value": fp_name,
            "footprint": {
                "name": fp_name, "designator": "H",
                "pads": [
                    [1, -dx_mil, y_top, 175, 175, 157],
                    [2, -dx_mil, y_bot, 138, 138, 120],
                    [3,  dx_mil, y_top, 175, 175, 157],
                    [4,  dx_mil, y_bot, 138, 138, 120],
                ],
                "outline": [-dx_mil - 95, y_bot - 80, dx_mil + 95, y_top + 95]
            },
            "pins": {"1": "NC", "2": "NC", "3": "NC", "4": "NC"}
        })

    # ---------------- Passives ----------------
    # U1 MCU decoupling & boot/reset/I2C/display pullups
    P("C1", "10uF", "3V3", "GND"); P("C2", "100nF", "3V3", "GND")
    P("C3", "1uF", "EN", "GND"); P("R1", "10k", "3V3", "EN")
    P("R2", "10k", "BOOT0", "3V3")
    P("R24", "2.2k", "I2C1_SDA", "3V3"); P("R25", "2.2k", "I2C1_SCL", "3V3")
    P("R26", "10k", "TP_INT", "3V3"); P("R27", "10k", "DISP_RST", "3V3"); P("C38", "100nF", "DISP_RST", "GND")
    P("R29", "10k", "DISP_BL", "GND")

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
    P("C19", "10nF", "BST_SS", "GND")
    P("R12", "402k", "BST_FB", "5V"); P("R11", "100k", "BST_FB", "GND")
    P("R14", "10k", "BST_EN", "SYS_EN"); P("R31", "10k", "BST_PG", "3V3")

    # U5 FUSB302 PD & J1 USB-C
    P("C31", "10uF", "VBUS", "GND"); P("C32", "100nF", "VBUS", "GND"); P("C33", "100nF", "SYS", "GND")

    # U6 MAX17048 fuel gauge
    P("C34", "100nF", "BAT", "GND")
    P("R28", "10k", "FUEL_ALRT", "3V3")

    # U7 TPS62827 3.3V buck
    P("C40", "22uF", "3V3", "GND"); P("C41", "22uF", "3V3", "GND")
    P("C42", "10uF", "SYS", "GND"); P("C43", "100nF", "SYS", "GND")
    P("R40", "10k", "BUCK_EN", "SYS_EN"); P("R41", "10k", "BUCK_PG", "3V3")
    P("R42", "453k", "BUCK_FB", "3V3"); P("R43", "100k", "BUCK_FB", "GND")
    P("C44", "22pF", "BUCK_FB", "3V3")

    # U8 SN74LVC1T45 level shifter
    P("C45", "100nF", "3V3", "GND"); P("C46", "100nF", "5V", "GND")
    P("R44", "330R", "LED_5V_RAW", "LED_DIN_5V")

    # ---------------- 78 Keys + 78 Diodes + 79 SK6812MINI-E ----------------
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
    # Compact Board with clean edge margin: 368 x 132 mm (14 mm shorter than Rev0.7, 6.5-7.8 mm border!)
    BOARD_W_MM = 368.0
    BOARD_H_MM = 132.0
    BOARD_W = int(round(BOARD_W_MM * MIL))   # 14488 mil
    BOARD_H = int(round(BOARD_H_MM * MIL))   # 5197 mil
    place = {}

    def putmm(ref, x_mm, y_mm, a=0):
        place[ref] = [int(round(x_mm * MIL)), int(round((BOARD_H_MM - y_mm) * MIL)), a]

    # 1. Keys, LEDs, Diodes, and PCB-Mount Stabilizer Holes
    X_OFF = 7.8
    Y_OFF = 6.5
    key_pos = {}
    for i, k in enumerate(KEYS):
        idx = i + 1
        kx = X_OFF + k["cx_u"] * U_MM
        ky = Y_OFF + k["cy_u"] * U_MM
        key_pos[k["label"]] = (kx, ky)
        putmm(f"K{idx}", kx, ky, 0)
        putmm(f"LED{idx}", kx, ky - 5.2, 0)
        putmm(f"D{idx}", kx + 7.2, ky + 4.8, 90)

    for sid, key_label, _ in STAB_SPECS:
        kx, ky = key_pos[key_label]
        putmm(sid, kx, ky, 0)

    # LED0 status RGB centered in 1u gap between Esc and F1
    putmm("LED0", X_OFF + 1.5 * U_MM, Y_OFF + 0.5 * U_MM, 0)

    # 2. 7x M2.5 Mounting / Screw Holes (4 corners inside bezel + 3 interior support holes)
    putmm("MH1", 5.5, 5.5, 0)                                     # Top-left corner
    putmm("MH2", BOARD_W_MM - 5.5, 5.5, 0)                        # Top-right corner
    putmm("MH3", 5.5, BOARD_H_MM - 5.5, 0)                        # Bottom-left corner
    putmm("MH4", BOARD_W_MM - 5.5, BOARD_H_MM - 5.5, 0)           # Bottom-right corner
    putmm("MH5", X_OFF + 6.25 * U_MM, Y_OFF + 0.5 * U_MM, 0)      # F4/F5 0.5u gap (x=126.9, y=16.0)
    putmm("MH6", X_OFF + 10.75 * U_MM, Y_OFF + 0.5 * U_MM, 0)     # F8/F9 0.5u gap (x=212.6, y=16.0)
    putmm("MH7", 300.5, 97.0, 0)                                  # Right-lower support (clear of RShift & Up)

    # =========================================================================
    # 3. COMPACT TOP-RIGHT ELECTRONICS ISLAND (x: 299..364 mm, y: 4..84 mm)
    #    Clean edge margins (>=3mm), zero bottom strip, short critical loops!
    # =========================================================================

    # --- Zone A: Top Edge Interfaces (USB-C + ESD + PD + Power/RST/BOOT Switches) ---
    putmm("J1", 310.0, 4.5, 180)      # USB-C at TOP edge (plug outward, SMD pins downward)
    putmm("U9", 310.0, 12.5, 0)       # USBLC6 ESD directly below J1 D+/D- (~3mm)
    putmm("C31", 302.5, 10.5, 0); putmm("C32", 302.5, 14.0, 0)
    putmm("U5", 320.5, 12.5, 0)       # FUSB302 PD right beside J1 CC1/CC2
    putmm("C33", 326.5, 12.5, 0)
    putmm("SW2", 333.5, 5.5, 0)       # Power slide switch near top edge
    putmm("SW1", 343.0, 11.5, 0)      # RST tactile switch
    putmm("SW3", 353.0, 11.5, 0)      # BOOT tactile switch

    # --- Zone B: ESP32-S3 MCU (U1) on right edge (antenna outward!) + Compact Display Solder Pad (J2) ---
    putmm("U1", 347.5, 36.5, 270)     # Pads x: 338.6..356.4, y: 27.7..45.3; antenna x: 356.5..365.5 (keepout clear!)
    putmm("J2", 332.0, 77.5, 0)       # 14P 1.0mm SMD FPC pad centered with 55x55 screen (x=331.7), clear south fold zone
    putmm("C1", 355.5, 21.5, 0); putmm("C2", 351.5, 21.5, 0); putmm("C3", 347.5, 21.5, 0)
    putmm("R1", 343.5, 21.5, 0); putmm("R2", 339.5, 21.5, 0)
    putmm("R24", 334.0, 26.5, 0); putmm("R25", 334.0, 30.5, 0); putmm("R29", 334.0, 34.5, 0)
    putmm("R26", 334.0, 38.5, 0); putmm("R27", 334.0, 42.5, 0); putmm("C38", 334.0, 46.5, 0)

    # --- Zone C: BQ25792 Charger + L2 directly above SW1/SW2 (non-crossing, <5mm L1 loop!) ---
    putmm("L2", 310.5, 22.2, 180)     # L2.1(SW1) left @308.5, L2.2(SW2) right @312.5 -> directly above U2.28/26!
    putmm("U2", 310.5, 29.8, 0)       # U2.28(SW1) @310.1, U2.26(SW2) @311.0
    putmm("C7", 304.8, 22.2, 0); putmm("C8", 316.2, 22.2, 0)  # Bootstrap caps flanking L2
    putmm("C4", 301.2, 20.5, 0); putmm("C5", 301.2, 24.5, 0)  # VBUS input caps beside U2 left
    putmm("C27", 301.2, 28.5, 0); putmm("C28", 301.2, 32.0, 0); putmm("C29", 301.2, 35.5, 0)  # PMID caps
    putmm("C6", 305.5, 35.5, 0)                                # REGN cap
    putmm("C9", 321.5, 22.2, 0); putmm("C10", 321.5, 26.0, 0); putmm("C11", 321.5, 29.8, 0)  # SYS caps
    putmm("C12", 317.5, 33.8, 0); putmm("C13", 321.5, 33.8, 0)  # BAT caps beside U2 right
    putmm("R18", 301.2, 38.8, 0); putmm("R3", 305.5, 38.5, 0); putmm("R4", 309.5, 38.5, 0); putmm("R5", 313.5, 38.5, 0)
    putmm("R6", 305.5, 41.5, 0); putmm("R7", 309.5, 41.5, 0); putmm("R19", 313.5, 41.5, 0)

    # --- Zone D: Battery JST PH2.0 (J3) + MAX17048 Fuel Gauge (U6) (y: 45..55 mm) ---
    putmm("J3", 304.5, 49.5, 0)
    putmm("U6", 314.0, 48.0, 0)
    putmm("C34", 314.0, 52.8, 0); putmm("R28", 318.0, 52.8, 0)

    # --- Zone E: TPS62827 3.3V Buck (U7) + L1 tight below SW pin (<5mm L1 loop!) ---
    putmm("U7", 324.0, 45.5, 0)
    putmm("L1", 326.5, 52.0, 180)     # L1.1(BUCK_SW) left @324.5 directly below U7.5, L1.2(3V3) right @328.5
    putmm("C42", 319.5, 44.0, 0); putmm("C43", 319.5, 47.5, 0)
    putmm("C40", 332.5, 51.0, 0); putmm("C41", 332.5, 54.5, 0)
    putmm("R40", 328.5, 43.0, 0); putmm("R41", 328.5, 46.0, 0)
    putmm("R42", 321.5, 57.5, 0); putmm("R43", 325.5, 58.2, 0); putmm("C44", 329.5, 58.2, 0)

    # --- Zone F: TPS61230 5V Boost (U3) + L3 tight right (<5mm L1 loop!) + U8 ---
    putmm("U3", 307.0, 68.5, 0)
    putmm("L3", 313.8, 69.0, 0)       # L3.2(BST_SW) left @311.8 facing U3.1/2
    putmm("C14", 300.5, 64.0, 0); putmm("C15", 300.5, 68.5, 0); putmm("C19", 300.5, 73.0, 0)
    putmm("C16", 321.5, 65.0, 0); putmm("C17", 321.5, 69.0, 0); putmm("C18", 321.5, 73.0, 0)
    putmm("R11", 304.5, 76.0, 0); putmm("R12", 308.5, 76.0, 0)
    putmm("R14", 312.5, 76.0, 0); putmm("R31", 316.5, 76.0, 0)
    putmm("U8", 347.5, 58.0, 0)
    putmm("C45", 342.5, 54.5, 0); putmm("C46", 352.5, 54.5, 0); putmm("R44", 347.5, 63.5, 0)

    missing = [p["id"] for p in parts if p["id"] not in place]
    assert not missing, f"Unplaced parts: {missing}"
    return BOARD_W, BOARD_H, place


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "sch"
    out_path = sys.argv[2] if len(sys.argv) > 2 else "/tmp/design_rev11.json"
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
        design["nets"] = {}
    else:
        design["pcb"] = False

    with open(out_path, "w") as f:
        json.dump(design, f, indent=1)
    print(f"Wrote {out_path}: mode={mode}, parts={len(parts)}, wires={len(sch_wires)}")


if __name__ == "__main__":
    main()
