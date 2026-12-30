#!/usr/bin/env python3
"""Generate design.json for KEYBOARD minimal system (MCU + power + storage).
Stage 1: U1 M528H-WS63, U2 BQ25792, U3 TPS61088, U4 W25Q128, plus basic passives.
Wires are emitted as 2-point stubs per pin (named nets connect by name on one sheet).
"""
import json, sys

parts = []
wires = []

def P(id_, value, p1, p2, pins, ic=None, footprint=None):
    """Two-pin passive part with pins 1,2."""
    p = {"id": id_, "value": value, "pins": {"1": p1, "2": p2}}
    if ic:
        p["ic"] = ic
    else:
        kind = "CAP" if value.endswith("F") else "RES"
        p["symbol"] = kind
        if footprint:
            # map to the matching preset family
            p["footprint"] = ("C0603" if kind == "CAP" else "R0603")
        else:
            p["footprint"] = "C0603" if kind == "CAP" else "R0603"
    parts.append(p)

# ---- ICs (client library) ----
parts.append({"id": "U1", "ic": "M528H-WS63", "lcsc": "C48031350", "value": "M528H-WS63",
  "pins": {str(i): "GND" for i in (1,23,25,28,29,30,31,33,34,35,36,37,38)}})
parts[-1]["pins"].update({
  "2": "3V3", "3": "EN", "4": "IO0", "5": "IO1", "6": "IO2", "7": "IO3", "8": "IO4",
  "9": "IO5", "10": "IO6", "11": "IO7", "12": "IO8", "13": "IO9", "14": "IO10",
  "15": "IO13", "16": "IO14", "17": "I2C1_SDA", "18": "I2C1_SCL", "19": "IO11", "20": "IO12",
  "21": "UART0_TX", "22": "UART0_RX", "24": "NC", "26": "NC", "27": "NC"})

parts.append({"id": "U2", "ic": "BQ25792RQMR", "lcsc": "C2862876", "value": "BQ25792RQMR",
  "pins": {"1": "BQ_STAT", "2": "VBUS", "3": "VBUS", "4": "BQ_BTST1", "5": "BQ_REGN",
           "6": "USB_DP", "7": "USB_DM", "8": "VBUS", "9": "VBUS", "10": "NC", "11": "NC",
           "12": "BQ_QON", "13": "BQ_CE", "14": "I2C1_SCL", "15": "I2C1_SDA", "16": "BQ_TS",
           "17": "BQ_ILIM", "18": "BAT_POS", "19": "BQ_BTST2", "20": "BQ_PROG", "21": "BQ_INT",
           "22": "BAT", "23": "BAT", "24": "NC", "25": "SYS", "26": "BQ_SW2", "27": "GND",
           "28": "BQ_SW1", "29": "BQ_PMID"}})

parts.append({"id": "U3", "ic": "TPS61088RHLR", "lcsc": "C87357", "value": "TPS61088RHLR",
  "pins": {"1": "BST_VCC", "2": "BST_EN", "3": "BST_FSW", "4": "BST_SW", "5": "BST_SW",
           "6": "BST_SW", "7": "BST_SW", "8": "BST_BOOT", "9": "BST_VIN", "10": "BST_SS",
           "11": "NC", "12": "NC", "13": "BST_MODE", "14": "5V", "15": "5V", "16": "5V",
           "17": "BST_FB", "18": "BST_COMP", "19": "BST_ILIM", "20": "GND", "21": "GND"}})

parts.append({"id": "U4", "ic": "W25Q128JVSIQ_C113767", "lcsc": "C113767", "value": "W25Q128JVSIQ",
  "pins": {"1": "F_CS", "2": "F_DO", "3": "F_WP", "4": "GND", "5": "F_DI", "6": "F_CLK",
           "7": "F_HOLD", "8": "3V3"}})

# ---- passives ----
P("C1", "10uF", "3V3", "GND", None, footprint="C0603")
P("C2", "100nF", "3V3", "GND", None, footprint="C0603")
P("C3", "100nF", "EN", "GND", None, footprint="C0603")
P("R1", "10k", "3V3", "EN", None, footprint="R0603")
P("C4", "10uF", "VBUS", "GND", None, footprint="C0603")
P("C5", "100nF", "VBUS", "GND", None, footprint="C0603")
P("C6", "4.7uF", "BQ_REGN", "GND", None, footprint="C0603")
P("C7", "47nF", "BQ_BTST1", "BQ_SW1", None, footprint="C0603")
P("C8", "47nF", "BQ_BTST2", "BQ_SW2", None, footprint="C0603")
P("R2", "3k", "BQ_PROG", "GND", None, footprint="R0603")
P("R3", "10k", "BQ_STAT", "3V3", None, footprint="R0603")
P("R4", "10k", "BQ_INT", "3V3", None, footprint="R0603")
P("R5", "10k", "BQ_CE", "GND", None, footprint="R0603")
P("R6", "10k", "BQ_ILIM", "BQ_REGN", None, footprint="R0603")
P("C9", "10uF", "SYS", "GND", None, footprint="C0805")
P("C10", "10uF", "SYS", "GND", None, footprint="C0805")
P("C11", "100nF", "SYS", "GND", None, footprint="C0603")
P("C12", "10uF", "BAT", "GND", None, footprint="C0805")
P("C13", "10uF", "BAT", "GND", None, footprint="C0805")
P("C14", "100nF", "BST_VIN", "GND", None, footprint="C0603")
P("C15", "10uF", "BST_VIN", "GND", None, footprint="C0805")
P("C16", "100nF", "5V", "GND", None, footprint="C0603")
P("C17", "10uF", "5V", "GND", None, footprint="C0805")
P("C18", "10uF", "5V", "GND", None, footprint="C0805")
P("C19", "4.7uF", "BST_VCC", "GND", None, footprint="C0603")
P("R7", "100k", "BST_ILIM", "GND", None, footprint="R0603")
P("R8", "100k", "BST_SS", "GND", None, footprint="R0603")
P("R9", "100k", "BST_FSW", "GND", None, footprint="R0603")
P("R10", "100k", "BST_COMP", "GND", None, footprint="R0603")
P("R11", "100k", "BST_FB", "5V", None, footprint="R0603")
P("C20", "100nF", "F_CS", "3V3", None, footprint="C0603")
P("R12", "10k", "F_CS", "3V3", None, footprint="R0603")
P("R13", "10k", "F_WP", "3V3", None, footprint="R0603")
P("R14", "10k", "F_HOLD", "3V3", None, footprint="R0603")
P("C21", "100nF", "F_HOLD", "GND", None, footprint="C0603")
P("C22", "100nF", "F_WP", "GND", None, footprint="C0603")
P("C23", "100nF", "F_DO", "GND", None, footprint="C0603")
P("C24", "100nF", "F_DI", "GND", None, footprint="C0603")
P("C25", "100nF", "F_CLK", "GND", None, footprint="C0603")


# ---- terminations for single-pin nets (stage-1 completeness) ----
# BQ25792
P("R15", "10k", "BQ_TS", "GND", None)
P("R16", "10k", "BQ_TS", "BQ_REGN", None)
P("C26", "10uF", "BQ_PMID", "GND", None)
P("C27", "10uF", "BQ_PMID", "GND", None)
P("C28", "47nF", "BQ_PMID", "GND", None)
P("C29", "100nF", "BAT_POS", "GND", None)
P("R17", "10k", "BQ_QON", "GND", None)
# TPS61088
P("C30", "100nF", "BST_BOOT", "BST_SW", None)
P("R18", "10k", "BST_EN", "BST_VIN", None)
P("C31", "4.7uF", "BST_VCC", "GND", None)
P("C32", "10uF", "BST_VIN", "GND", None)
P("R38", "10k", "BST_MODE", "GND", None)
# USB / UART / IO terminations (1:1 placeholders, revisit with USB bridge/connector)
P("R21", "10k", "UART0_RX", "3V3", None)
P("R22", "10k", "UART0_TX", "3V3", None)


# ---- ERC-safe NC terminations for stage-1-only single-pin nets ----
for i in range(15):
    P(f"RN{i}", "10k", f"IO{i}", "NC", None)
P("RN_DP", "10k", "USB_DP", "NC", None)
P("RN_DM", "10k", "USB_DM", "NC", None)

# ---- placement ----
import json as _j
geom = _j.load(open("/tmp/geom_stage1.json"))
byref = {g["ref"]: g for g in geom["parts"]}

place = {}
# ICs on sheet 1: U1 at (1300,1500), U2 at (400,600), U3 at (700,400), U4 at (1100,350)
place["U1"] = [1300, 1500, 0]
place["U2"] = [400, 800, 0]
place["U3"] = [1000, 700, 0]
place["U4"] = [1400, 900, 0]
# passives: grid below/left, 30 mil pitch
gx, gy = 250, 250
for i, part in enumerate(parts):
    if part["id"] in place: continue
    place[part["id"]] = [gx + (i % 8) * 80, gy - (i // 8) * 80 - 0, 0]

# ---- wires: stub from every non-NC pin outward by 10-20 units ----
def pin_world(ref, pin):
    x, y, rot = place[ref]
    # angle 0 in our placement; local pin coordinates from geometry
    return x + pin["at"][0], y + pin["at"][1]

wires = []
for part in parts:
    ref = part["id"]
    if ref not in byref:  # passives may not be in geom (they are, but just in case)
        continue
    g = byref[ref]
    for pin in g["pins"]:
        net = part["pins"].get(pin["num"], "NC")
        if net == "NC":
            continue
        wx, wy = pin_world(ref, pin)
        r = pin.get("rotation", 0)
        if r == 180:   # pin on left side (tip at left) -> short stub outward to the left
            wires.append({"net": net, "points": [[wx, wy], [wx - 10, wy]], "label": False})
        elif r == 0:   # pin on right side (tip at right) -> short stub outward to the right
            wires.append({"net": net, "points": [[wx, wy], [wx + 10, wy]], "label": False})
        else:          # top/bottom pins
            dy = 10 if pin["at"][1] > 0 else -10
            wires.append({"net": net, "points": [[wx, wy], [wx, wy + dy]], "label": False})

design = {"name": "KEYBOARD", "parts": parts,
          "sch": {"place": place, "wires": wires}, "pcb": False}
out = sys.argv[1] if len(sys.argv) > 1 else "design_stage1.json"
json.dump(design, open(out, "w"), indent=1)
print("parts", len(parts), "wires", len(wires))
