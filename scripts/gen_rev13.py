#!/usr/bin/env python3
"""KEYBOARD Rev0.13 schematic + compact 4-layer PCB design generator.

Upgrades Rev0.12 with onboard full-duplex I2S voice I/O for AI Smart Keyboard:
- Adds U11 = TCA9534PWR (C783615, I2C 0x20, TSSOP-16) 8-bit GPIO expander on I2C1_SCL/SDA:
  * Offloads DISP_RST (P0), TP_INT (P1), FUEL_ALRT (P2), PMIC_INT (P3), and drives AMP_SD (P4).
  * U11.13 INT# (open-drain, high-Z on POR) tied to BOOT0 (shares existing R2 10k pull-up to 3V3).
- Frees U1 (ESP32-S3-WROOM-1-N16R16V) pins 34-37 for full-duplex I2S audio:
  * Pin 34: I2S_BCLK, Pin 35: I2S_LRCK, Pin 36: I2S_DOUT, Pin 37: I2S_DIN.
- Adds U12 = MSM261S4030H0R (C2840615, top-port I2S MEMS microphone, Left channel) + C51/C52.
- Adds U13 = MAX98357AETE+T (C910544, 3.2W Class-D I2S amplifier on 5V rail, 9dB default gain) + C53/C54/R47.
- Adds J4  = GH1.25-2P (C9900014668, 2-pin speaker connector: SPK_P / SPK_N + GND mounting tabs).
- Preserves all Rev0.12 features: 368 x 132 mm 4-layer PCB, 78/78 hardware NKRO diodes,
  TPS61088 5V boost, BQ25792 PD charger, XB8886A protection, MAX17048 fuel gauge, 2.8" LCD FPC.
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
    # Rev0.13: Pins 34-37 reassigned to full-duplex I2S audio; low-speed control/INT offloaded to U11.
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
        "31": "DISP_SCK", "32": "DISP_MOSI", "33": "DISP_CS",
        "34": "I2S_BCLK", "35": "I2S_LRCK", "36": "I2S_DOUT", "37": "I2S_DIN",
        "38": "I2C1_SDA", "39": "LED_DIN",
        "40": "GND", "41": "GND"
    })

    # ---------------- U11: I2C 8-Bit GPIO Expander (TCA9534PWR, C783615, Addr 0x20) ----------------
    # Verified pins: 1:A0 2:A1 3:A2 4:P0 5:P1 6:P2 7:P3 8:GND 9:P4 10:P5 11:P6 12:P7 13:INT# 14:SCL 15:SDA 16:VCC
    IC("U11", "TCA9534PWR", "C783615", "TCA9534PWR", {
        "1": "GND", "2": "GND", "3": "GND",
        "4": "DISP_RST", "5": "TP_INT", "6": "FUEL_ALRT", "7": "PMIC_INT",
        "8": "GND",
        "9": "AMP_SD", "10": "NC", "11": "NC", "12": "NC",
        "13": "BOOT0", "14": "I2C1_SCL", "15": "I2C1_SDA", "16": "3V3"
    })

    # ---------------- U12: Top-Port I2S MEMS Microphone (MSM261S4030H0R, C2840615) ----------------
    # Verified pins: 1:GND 2:N/C 3:WS 4:CHIPEN 5:L/R(GND=Left) 6:SCK 7:SD 8:VDD
    IC("U12", "MSM261S4030H0R", "C2840615", "MSM261S4030H0R", {
        "1": "GND", "2": "NC", "3": "I2S_LRCK", "4": "3V3",
        "5": "GND", "6": "I2S_BCLK", "7": "I2S_DIN", "8": "3V3"
    })

    # ---------------- U13: 3.2W Class-D I2S Speaker Amplifier (MAX98357AETE+T, C910544) ----------------
    # Verified pins: 1:DIN 2:GAIN_SLOT(NC=9dB) 3:GND 4:SD_MODE# 5-6:NC 7-8:VDD(5V)
    #                9:OUTP 10:OUTN 11:GND 12-13:NC 14:LRCLK 15:GND 16:BCLK 17:EP(GND)
    IC("U13", "MAX98357AETE+T", "C910544", "MAX98357AETE+T", {
        "1": "I2S_DOUT", "2": "NC", "3": "GND", "4": "AMP_SD",
        "5": "NC", "6": "NC", "7": "5V", "8": "5V",
        "9": "SPK_P", "10": "SPK_N", "11": "GND", "12": "NC",
        "13": "NC", "14": "I2S_LRCK", "15": "GND", "16": "I2S_BCLK",
        "17": "GND"
    })

    # ---------------- J4: Speaker 2P Connector (GH1.25-2P, C9900014668) ----------------
    IC("J4", "GH1.25-2P_C9900014668", "C9900014668", "SPK_GH1.25_2P", {
        "1": "SPK_P", "2": "SPK_N", "3": "GND", "4": "GND"
    })

    # ---------------- U2: Charger + Power Path (BQ25792RQMR) ----------------
    IC("U2", "BQ25792RQMR", "C2862876", "BQ25792RQMR", {
        "1": "BQ_STAT", "2": "VBUS", "3": "VBUS", "4": "BQ_BTST1", "5": "BQ_REGN",
        "6": "USB_DP", "7": "USB_DM", "8": "VBUS", "9": "VBUS",
        "10": "GND", "11": "GND", "12": "NC",
        "13": "BQ_CE", "14": "I2C1_SCL", "15": "I2C1_SDA", "16": "BQ_TS",
        "17": "BQ_ILIM", "18": "BAT_SENSE",
        "19": "BQ_BTST2", "20": "BQ_PROG", "21": "PMIC_INT",
        "22": "BAT", "23": "BAT", "24": "BQ_SDRV", "25": "SYS",
        "26": "BQ_SW2", "27": "GND", "28": "BQ_SW1", "29": "BQ_PMID"
    })
    IC("L2", "MWSA0503S-1R0MT", "C408355", "1uH_9A", {"1": "BQ_SW1", "2": "BQ_SW2"})

    # ---------------- U3: 5V Boost for RGB & Audio Amp (TPS61088RHLR, 10A switch) ----------------
    IC("U3", "TPS61088RHLR", "C87357", "TPS61088RHLR", {
        "1": "BST_VCC", "2": "BST_EN", "3": "BST_FSW",
        "4": "BST_SW", "5": "BST_SW", "6": "BST_SW", "7": "BST_SW",
        "8": "BST_BOOT", "9": "SYS", "10": "BST_SS",
        "11": "NC", "12": "NC", "13": "GND",
        "14": "5V", "15": "5V", "16": "5V",
        "17": "BST_FB", "18": "BST_COMP", "19": "BST_ILIM",
        "20": "GND", "21": "GND"
    })
    IC("L3", "MWSA0503S-1R0MT", "C408355", "1uH_9A", {"1": "SYS", "2": "BST_SW"})

    # ---------------- U5: USB-C PD Controller (FUSB302TVMPX) ----------------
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

    # ---------------- U9: USB D+/D- ESD (USBLC6-2SC6, C7519) ----------------
    IC("U9", "USBLC6-2SC6_C7519", "C7519", "USBLC6-2SC6", {
        "1": "USB_DP", "2": "GND", "3": "USB_DM", "4": "USB_DM", "5": "3V3", "6": "USB_DP"
    })

    # ---------------- D_VBUS: 24V Unidirectional TVS for PD VBUS (SMF24A, C1509588) ----------------
    IC("D_VBUS", "SMF24A_C1509588", "C1509588", "SMF24A", {
        "1": "VBUS", "2": "GND"
    })

    # ---------------- U10: Onboard 1S Li-ion Protection IC (XB8886A, C669690, 8-10A) ----------------
    IC("U10", "XB8886A", "C669690", "XB8886A", {
        "1": "GND", "2": "GND", "3": "GND", "4": "GND",
        "5": "BAT_N", "6": "PROT_VDD", "7": "BAT_N", "8": "BAT_N", "9": "BAT_N"
    })

    # ---------------- D_CHG: Charging Status Green LED (KT-0603G, C12624) ----------------
    IC("D_CHG", "KT-0603G", "C12624", "CHG_GREEN", {
        "1": "BQ_STAT", "2": "CHG_LED_A"
    })

    # ---------------- Connectors & Switches ----------------
    IC("J1", "TYPE-C-31-M-12", "C165948", "USB-C16P", {
        "A1B12": "GND", "B1A12": "GND",
        "1": "GND", "2": "GND", "3": "GND", "4": "GND",
        "A4B9": "VBUS", "B4A9": "VBUS",
        "A5": "CC1", "B5": "CC2",
        "A6": "USB_DP", "B6": "USB_DP",
        "A7": "USB_DM", "B7": "USB_DM",
        "A8": "NC", "B8": "NC"
    })

    IC("J2", "HC-FPC-0.5-18P-FHH20", "C49166772", "FPC18P_0.5mm", {
        "1": "3V3", "2": "DISP_BL", "3": "GND",
        "4": "DISP_SCK", "5": "DISP_MOSI", "6": "NC",
        "7": "DISP_DC", "8": "DISP_RST", "9": "DISP_CS",
        "10": "NC", "11": "NC", "12": "DISP_RST",
        "13": "I2C1_SCL", "14": "I2C1_SDA", "15": "TP_INT",
        "16": "NC", "17": "NC", "18": "NC",
        "19": "GND", "20": "GND"
    })

    IC("J3", "B3P-VH_C398491", "C398491", "BAT_VH3.96_3P", {
        "1": "BAT", "2": "BQ_TS", "3": "BAT_N"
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
                "pads": [[1, 0, 0, 150, 150, 106, 12, True]],
                "outline": [-75, -75, 75, 75]
            },
            "pins": {"1": "GND"}
        })

    # ---------------- 5x Cherry MX PCB-Mount Stabilizers (Split L/R NPTH) ----------------
    for sid, key_label, _ in STAB_SPECS:
        for side in ("L", "R"):
            parts.append({
                "id": f"{sid}{side}",
                "symbol": {
                    "name": "CHERRY_STAB_1SIDE", "designator": "H?",
                    "pins": ["1:H1", "2:H2"]
                },
                "name": f"STAB_{key_label}_{side}", "value": "STAB_NPTH",
                "footprint": {
                    "name": "STAB_1SIDE_NPTH", "designator": "H",
                    "pads": [
                        [1, 0, -325.0, 157.5, 157.5, 157.5, 12, False],
                        [2, 0,  275.0, 120.0, 120.0, 120.0, 12, False],
                    ],
                    "outline": [-85, -410, 85, 345]
                },
                "pins": {"1": "NC", "2": "NC"}
            })

    # ---------------- Passives ----------------
    # U1 MCU decoupling & boot/reset/I2C/display pullups
    P("C1", "10uF", "3V3", "GND"); P("C2", "100nF", "3V3", "GND")
    P("C3", "1uF", "EN", "GND"); P("R1", "10k", "3V3", "EN")
    P("R2", "10k", "BOOT0", "3V3")
    P("R24", "2.2k", "I2C1_SDA", "3V3"); P("R25", "2.2k", "I2C1_SCL", "3V3")
    P("R26", "10k", "TP_INT", "3V3"); P("R27", "10k", "DISP_RST", "3V3"); P("C38", "100nF", "DISP_RST", "GND")
    P("R29", "10k", "DISP_BL", "GND")

    # Rev0.13 Audio & IO Expander passives
    P("C55", "100nF", "3V3", "GND")          # U11 TCA9534PWR decoupling
    P("C51", "100nF", "3V3", "GND")          # U12 MSM261S4030H0R HF decoupling
    P("C52", "1uF", "3V3", "GND")            # U12 MSM261S4030H0R bulk decoupling
    P("C53", "10uF", "5V", "GND")            # U13 MAX98357A 5V bulk decoupling
    P("C54", "100nF", "5V", "GND")           # U13 MAX98357A 5V HF decoupling
    P("R47", "100k", "AMP_SD", "GND")        # U13 SD_MODE# boot-mute pull-down

    # U2 BQ25792 charger
    P("C4", "10uF", "VBUS", "GND"); P("C5", "100nF", "VBUS", "GND")
    P("C6", "4.7uF", "BQ_REGN", "GND")
    P("C7", "47nF", "BQ_BTST1", "BQ_SW1"); P("C8", "47nF", "BQ_BTST2", "BQ_SW2")
    P("R3", "3k", "BQ_PROG", "GND")
    P("R4", "1k", "BQ_REGN", "CHG_LED_A")
    P("R5", "10k", "PMIC_INT", "3V3"); P("R6", "10k", "BQ_CE", "GND"); P("R7", "10k", "BQ_ILIM", "BQ_REGN")
    P("R19", "10k", "BQ_TS", "BQ_REGN")
    IC("RT1", "NCP18XH103D03RB", "C89600", "10k_NTC", {"1": "BQ_TS", "2": "GND"})
    P("R46", "100R", "BAT", "BAT_SENSE")
    P("C48", "1nF", "BQ_SDRV", "GND")
    P("C9", "10uF", "SYS", "GND"); P("C10", "10uF", "SYS", "GND"); P("C11", "100nF", "SYS", "GND")
    P("C49", "10uF", "SYS", "GND"); P("C50", "10uF", "SYS", "GND")
    P("C12", "10uF", "BAT", "GND"); P("C13", "10uF", "BAT", "GND")
    P("C27", "10uF", "BQ_PMID", "GND"); P("C28", "10uF", "BQ_PMID", "GND"); P("C29", "47nF", "BQ_PMID", "GND")

    # U10 XB8886A 1S Li-ion protection RC
    P("R45", "100R", "BAT", "PROT_VDD")
    P("C47", "100nF", "PROT_VDD", "BAT_N")

    # U3 TPS61088 5V boost passives
    P("C14", "100nF", "SYS", "GND"); P("C15", "10uF", "SYS", "GND")
    P("C16", "100nF", "5V", "GND"); P("C17", "10uF", "5V", "GND"); P("C18", "10uF", "5V", "GND")
    P("C19", "47nF", "BST_SS", "GND")
    P("C20", "2.2uF", "BST_VCC", "GND")
    P("C21", "100nF", "BST_BOOT", "BST_SW")
    P("R11", "100k", "BST_FB", "GND")
    P("R12", "316k", "BST_FB", "5V")
    P("R13", "100k", "BST_FSW", "GND")
    P("R14", "10k", "BST_EN", "SYS_EN")
    P("R15", "100k", "BST_ILIM", "GND")
    P("R16", "10k", "BST_COMP", "BST_COMP_RC")
    P("C22", "10nF", "BST_COMP_RC", "GND")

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

    # ---------------- 78 Keys (MX_HOTSWAP_BOT) + 78 Diodes + 79 SK6812MINI-E ----------------
    IC("LED0", "SK6812MINI-E", "C9900001298", "SK6812MINI-E", {
        "1": "5V", "2": "RGB_1", "3": "GND", "4": "LED_DIN_5V"
    })
    for i, k in enumerate(KEYS):
        idx = i + 1
        parts.append({
            "id": f"K{idx}",
            "symbol": {
                "name": "MX_SW_2P", "designator": "K?",
                "pins": ["1:1", "2:2"]
            },
            "name": "MX_HOTSWAP_BOT", "value": k["label"],
            "footprint": {
                "name": "MX_HOTSWAP_BOT", "designator": "K",
                "pads": [
                    [1, -326, -100, 100, 100, None, 2, True],
                    [2,  276, -200, 100, 100, None, 2, True],
                    [3,    0,    0, 157.5, 157.5, 157.5, 12, False],
                    [4, -200,    0,  67.0,  67.0,  67.0, 12, False],
                    [5,  200,    0,  67.0,  67.0,  67.0, 12, False],
                    [6, -150, -100, 118.1, 118.1, 118.1, 12, False],
                    [7,  100, -200, 118.1, 118.1, 118.1, 12, False],
                ],
                "outline": [-380, -255, 330, 80]
            },
            "pins": {"1": f"ROW{k['row']}", "2": f"KEY{idx}"}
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
    BOARD_W_MM = 368.0
    BOARD_H_MM = 132.0
    BOARD_W = int(round(BOARD_W_MM * MIL))   # 14488 mil
    BOARD_H = int(round(BOARD_H_MM * MIL))   # 5197 mil
    place = {}

    def putmm(ref, x_mm, y_mm, a=0):
        place[ref] = [int(round(x_mm * MIL)), int(round((BOARD_H_MM - y_mm) * MIL)), a]

    # 1. Keys, LEDs, Diodes, and Split L/R PCB-Mount Stabilizers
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
        putmm(f"D{idx}", kx + 5.5, ky + 7.5, 0)

    for sid, key_label, dx_mm in STAB_SPECS:
        kx, ky = key_pos[key_label]
        putmm(f"{sid}L", kx - dx_mm, ky, 0)
        putmm(f"{sid}R", kx + dx_mm, ky, 0)

    # LED0 status RGB centered in 1u gap between Esc and F1
    putmm("LED0", X_OFF + 1.5 * U_MM, Y_OFF + 0.5 * U_MM, 0)

    # 2. 7x M2.5 Mounting / Screw Holes
    putmm("MH1", 5.5, 5.5, 0)
    putmm("MH2", BOARD_W_MM - 5.5, 5.5, 0)
    putmm("MH3", 5.5, BOARD_H_MM - 5.5, 0)
    putmm("MH4", BOARD_W_MM - 5.5, BOARD_H_MM - 5.5, 0)
    putmm("MH5", X_OFF + 6.25 * U_MM, Y_OFF + 0.5 * U_MM, 0)
    putmm("MH6", X_OFF + 10.75 * U_MM, Y_OFF + 0.5 * U_MM, 0)
    putmm("MH7", 300.5, 97.0, 0)

    # =========================================================================
    # 3. COMPACT TOP-RIGHT ELECTRONICS ISLAND (x: 299..364 mm, y: 4..98 mm)
    # =========================================================================

    # --- Zone A: Top Edge Interfaces (USB-C + TVS + ESD + PD + Switches) ---
    putmm("J1", 310.0, 4.5, 180)
    putmm("D_VBUS", 302.5, 7.2, 0)
    putmm("U9", 310.0, 12.5, 0)
    putmm("C31", 302.5, 11.2, 0); putmm("C32", 302.5, 14.5, 0)
    putmm("U5", 320.5, 12.5, 0)
    putmm("C33", 326.5, 12.5, 0)
    putmm("SW2", 333.5, 5.5, 0)
    putmm("SW1", 343.0, 11.5, 0)
    putmm("SW3", 353.0, 11.5, 0)

    # --- Zone B: ESP32-S3 MCU (U1) + 18P 0.5mm FPC (J2) ---
    putmm("U1", 347.5, 36.5, 270)
    putmm("J2", 332.0, 79.0, 0)
    putmm("C1", 355.5, 21.5, 0); putmm("C2", 351.5, 21.5, 0); putmm("C3", 347.5, 21.5, 0)
    putmm("R1", 343.5, 21.5, 0); putmm("R2", 339.5, 21.5, 0)
    putmm("R24", 334.0, 26.5, 0); putmm("R25", 334.0, 30.5, 0); putmm("R29", 334.0, 34.5, 0)
    putmm("R26", 334.0, 38.5, 0); putmm("R27", 334.0, 42.5, 0); putmm("C38", 334.0, 46.5, 0)

    # --- Zone C: BQ25792 Charger + L2 + Charging LED D_CHG + NTC RT1 ---
    putmm("L2", 310.5, 22.2, 180)
    putmm("U2", 310.5, 29.8, 0)
    putmm("C7", 304.8, 22.2, 0); putmm("C8", 316.2, 22.2, 0)
    putmm("C4", 301.2, 20.5, 0); putmm("C5", 301.2, 24.5, 0)
    putmm("C27", 301.2, 28.5, 0); putmm("C28", 301.2, 32.0, 0); putmm("C29", 301.2, 35.5, 0)
    putmm("C6", 305.5, 35.5, 0)
    putmm("C9", 321.5, 22.2, 0); putmm("C10", 321.5, 26.0, 0); putmm("C11", 321.5, 29.8, 0)
    putmm("C49", 325.8, 22.2, 0); putmm("C50", 325.8, 26.0, 0)
    putmm("C12", 317.5, 33.8, 0); putmm("C13", 321.5, 33.8, 0)
    putmm("C48", 317.5, 37.2, 0)
    putmm("R46", 321.5, 37.2, 0)
    putmm("RT1", 301.2, 38.8, 0)
    putmm("R3", 305.5, 38.5, 0); putmm("R4", 309.5, 38.5, 0); putmm("R5", 313.5, 38.5, 0)
    putmm("D_CHG", 309.5, 41.5, 0)
    putmm("R6", 305.5, 41.5, 0); putmm("R7", 313.5, 41.5, 0); putmm("R19", 301.2, 41.8, 0)

    # --- Zone D: Battery VH3.96 3P (J3) + XB8886A Protection (U10) + MAX17048 (U6) ---
    putmm("J3", 306.0, 48.0, 0)
    putmm("U10", 310.0, 58.0, 0)
    putmm("R45", 299.8, 57.5, 0); putmm("C47", 299.8, 61.0, 0)
    putmm("U6", 315.5, 48.0, 0)
    putmm("C34", 315.5, 52.8, 0); putmm("R28", 319.5, 52.8, 0)

    # --- Zone E: TPS62827 3.3V Buck (U7) + L1 ---
    putmm("U7", 325.0, 45.5, 0)
    putmm("L1", 327.0, 52.0, 180)
    putmm("C42", 320.5, 44.0, 0); putmm("C43", 320.5, 47.5, 0)
    putmm("C40", 333.5, 51.0, 0); putmm("C41", 333.5, 54.5, 0)
    putmm("R40", 329.5, 43.0, 0); putmm("R41", 329.5, 46.0, 0)
    putmm("R42", 322.5, 57.5, 0); putmm("R43", 326.5, 58.2, 0); putmm("C44", 330.5, 58.2, 0)

    # --- Zone F: TPS61088 5V Boost (U3) + L3 + U8 Level Shifter ---
    putmm("U3", 308.0, 69.0, 0)
    putmm("L3", 315.5, 69.0, 0)
    putmm("C14", 300.5, 64.0, 0); putmm("C15", 300.5, 67.5, 0)
    putmm("C19", 300.5, 71.0, 0); putmm("C20", 300.5, 74.5, 0)
    putmm("C21", 304.8, 63.5, 0)
    putmm("C16", 322.8, 64.5, 0); putmm("C17", 322.8, 68.5, 0); putmm("C18", 322.8, 72.5, 0)
    putmm("R11", 300.5, 78.2, 0); putmm("R12", 304.5, 78.2, 0)
    putmm("R13", 308.5, 78.2, 0); putmm("R14", 312.5, 78.2, 0)
    putmm("R15", 316.5, 78.2, 0); putmm("R16", 312.5, 74.5, 0); putmm("C22", 316.5, 74.5, 0)
    putmm("U8", 347.5, 58.0, 0)
    putmm("C45", 342.5, 54.5, 0); putmm("C46", 352.5, 54.5, 0); putmm("R44", 347.5, 63.5, 0)

    # --- Zone G (Rev0.13): Voice AI Audio + I2C GPIO Expander (clear of ANT, J2, Up/Right) ---
    putmm("U12", 358.5, 58.0, 0)      # MSM261S4030H0R top-port I2S MEMS mic near right bezel
    putmm("C51", 357.5, 63.5, 0); putmm("C52", 361.5, 63.5, 0)
    putmm("U11", 346.5, 71.0, 0)      # TCA9534PWR I2C GPIO expander
    putmm("C55", 353.5, 71.0, 0)
    putmm("U13", 347.5, 81.5, 0)      # MAX98357AETE+T 3.2W Class-D I2S speaker amp
    putmm("C53", 343.5, 86.5, 0); putmm("C54", 347.5, 86.5, 0); putmm("R47", 351.5, 86.5, 0)
    putmm("J4", 357.0, 93.5, 0)       # GH1.25-2P speaker connector (short SPK_P/N to U13)

    missing = [p["id"] for p in parts if p["id"] not in place]
    assert not missing, f"Unplaced parts: {missing}"
    return BOARD_W, BOARD_H, place


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "sch"
    out_path = sys.argv[2] if len(sys.argv) > 2 else "/tmp/design_rev13.json"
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
