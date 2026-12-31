#!/usr/bin/env python3
"""
AI 智能键盘 (KEYBOARD Rev0.13) Blender 3D 外壳建模、STL 导出与多视角 Cycles 渲染脚本
运行方式:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/build_case_blender.py
"""

import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DESIGN_JSON = os.path.join(ROOT, "hardware", "design.json")
CASE_DIR = os.path.join(ROOT, "case")
EXPORT_DIR = os.path.join(CASE_DIR, "exports")
RENDER_DIR = os.path.join(CASE_DIR, "renders")
os.makedirs(EXPORT_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)

# 单位换算：1 Blender Unit = 1 mm（便于直接导出 1:1 毫米级 STL）
# 坐标系：X=0..368 (左->右), Y=0..132 (前/空格->后/USB-C), Z=PCB 顶面在局部系中 Z=0
PCB_W = 368.0
PCB_H = 132.0
PCB_T = 1.6

# 外壳核心结构参数 (mm)
WALL = 5.0          # 外壳侧壁厚
CLEARANCE = 1.0     # PCB 单边装配间隙
CASE_MARGIN = WALL + CLEARANCE  # 6.0 mm
CASE_W = PCB_W + 2 * CASE_MARGIN  # 380.0 mm
CASE_H = PCB_H + 2 * CASE_MARGIN  # 144.0 mm
CORNER_R = 5.5

TILT_DEG = 6.5      # 固定 6.5° 人体工学倾角
TILT_RAD = math.radians(TILT_DEG)
FRONT_PCB_Z = 9.0   # PCB 底面在最前缘 Y=0 处距桌面高度 (底壁3.5 + 下腔5.5)

# 局部 PCB 坐标 (X, Y) 上各部件 Z 高度 (以 PCB 顶面 Z_local=0 为基准)
Z_PCB_TOP = 0.0
Z_PCB_BOT = -PCB_T
Z_PLATE_BOT = 3.5   # 标准 MX 轴体定位板底面距 PCB 顶面 3.5mm
Z_PLATE_T = 1.5     # 1.5mm 定位板
Z_PLATE_TOP = Z_PLATE_BOT + Z_PLATE_T  # 5.0 mm
Z_SWITCH_TOP = 6.6
Z_KEYCAP_BASE = 8.2
Z_KEYCAP_TOP = 16.5 # 键帽顶面约高于 PCB 16.5mm

# 上壳顶面高度（相对 PCB 顶面）：13.5mm，既包住轴体露半高键帽，又给 2.8" 屏下方留出 ~9.4mm 净空
Z_TOP_DECK = 13.5
TOP_WALL_T = 2.8

# 2.8" 电容触摸屏 (Waveshare SKU 27579) 精准定位
SCR_CX = 327.0
SCR_CY = 85.5
SCR_OUT_W = 50.54
SCR_OUT_H = 73.06
SCR_ACT_W = 43.20
SCR_ACT_H = 57.60
SCR_MOD_T = 3.6
SCR_GLASS_Z = Z_TOP_DECK - 0.5  # 微沉 0.5mm 防刮擦齐平触控
SCR_BOT_Z = SCR_GLASS_Z - SCR_MOD_T  # 9.40 mm above PCB top

# 6 颗上下壳 M2.5 合壳沉头螺丝柱坐标（位于前后 5mm 侧壁中线，完全避开 PCB 与后部接口）
CASE_SCREWS = [
    (24.0,  -3.5),
    (184.0, -3.5),
    (344.0, -3.5),
    (24.0,  PCB_H + 3.5),
    (184.0, PCB_H + 3.5),
    (362.0, PCB_H + 3.5),
]

# 扬声器音腔中心（略微右移至 339.0，与背面安装的 J3 电池座留出 >=4.5mm 安全间隙）
SPK_CX = 339.0
SPK_CY = 88.0

# 加载 Rev0.13 精确坐标
with open(DESIGN_JSON, "r", encoding="utf-8") as f:
    DESIGN = json.load(f)
PLACE = DESIGN["pcb"]["place"]


def mm(v):
    return v * 0.0254


def get_xy(ref):
    p = PLACE[ref]
    return (mm(p[0]), mm(p[1]))


MOUNT_HOLES = [get_xy(f"MH{i}") for i in range(1, 8)]
STAB_PAIRS = [(get_xy(f"STAB{i}L"), get_xy(f"STAB{i}R")) for i in range(1, 6)]
J1_XY = get_xy("J1")     # USB-C (310.01, 127.51)
J2_XY = get_xy("J2")     # 18P FPC (332.00, 53.01)
J3_XY = get_xy("J3")     # VH3.96 Battery (305.99, 84.00) -> 背面焊接朝向电池仓
J4_XY = get_xy("J4")     # Speaker GH1.25 (357.00, 38.51)
U1_XY = get_xy("U1")     # ESP32-S3 (347.50, 95.50)
U12_XY = get_xy("U12")   # I2S MEMS Mic (358.50, 73.99)
U13_XY = get_xy("U13")   # MAX98357A Amp (347.50, 50.50)
SW1_XY = get_xy("SW1")   # RST (343.00, 120.50)
SW2_XY = get_xy("SW2")   # PWR_SW (333.50, 126.49)
SW3_XY = get_xy("SW3")   # BOOT (353.01, 120.50)

# 计算 78 颗按键精确宽度的辅助表
ROW_WIDTHS = {
    116.0: [1.0] * 13,
    92.0:  [1.0] * 13 + [2.0],
    73.0:  [1.5] + [1.0] * 12 + [1.5],
    54.0:  [1.75] + [1.0] * 11 + [2.25],
    35.0:  [2.25] + [1.0] * 10 + [2.75, 1.0],
    16.0:  [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25, 1.0, 1.0, 1.0],
}


def get_all_keys():
    rows = {}
    for i in range(1, 79):
        ref = f"K{i}"
        x, y = get_xy(ref)
        ry = round(y * 2) / 2.0
        rows.setdefault(ry, []).append((ref, x, y))
    keys = []
    for ry, items in rows.items():
        items.sort(key=lambda t: t[1])
        widths = ROW_WIDTHS.get(ry, [1.0] * len(items))
        for idx, (ref, x, y) in enumerate(items):
            w_u = widths[idx] if idx < len(widths) else 1.0
            keys.append({"ref": ref, "x": x, "y": y, "w_u": w_u, "row_y": ry, "idx": idx})
    return keys


KEYS = get_all_keys()

# ---------------------------------------------------------
# 场景初始化与集合管理
# ---------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 0.001  # 1 BU = 1 mm

COLS = {}
for cname in [
    "01_Bottom_Case",
    "02_Internal_Hardware",
    "03_Top_Case",
    "04_Studio_Setup",
]:
    c = bpy.data.collections.new(cname)
    scene.collection.children.link(c)
    COLS[cname] = c


def link_obj(obj, col_name):
    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    COLS[col_name].objects.link(obj)
    return obj


# ---------------------------------------------------------
# PBR 材质库
# ---------------------------------------------------------
def make_mat(name, base_color, metallic=0.0, roughness=0.4, coat=0.0, emission=None, emission_strength=0.0):
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return m


MAT_ALU_DARK = make_mat("Anodized_SpaceGray", (0.14, 0.15, 0.17), metallic=0.88, roughness=0.28)
MAT_ALU_MID  = make_mat("Anodized_Slate",     (0.20, 0.22, 0.25), metallic=0.85, roughness=0.30)
MAT_BRASS    = make_mat("Brushed_Brass",      (0.78, 0.58, 0.24), metallic=0.95, roughness=0.24)
MAT_SILICONE = make_mat("Silicone_Matte",     (0.05, 0.05, 0.06), metallic=0.0,  roughness=0.82)
MAT_RF_PC    = make_mat("RF_Window_PC",       (0.08, 0.09, 0.11), metallic=0.05, roughness=0.38, coat=0.2)
MAT_PCB      = make_mat("PCB_MatteGreen",     (0.03, 0.18, 0.09), metallic=0.1,  roughness=0.35, coat=0.3)
MAT_PLATE    = make_mat("Plate_FR4_Black",    (0.06, 0.06, 0.07), metallic=0.15, roughness=0.45)
MAT_KEY_ALPHA = make_mat("Keycap_WarmGray",   (0.78, 0.77, 0.74), metallic=0.0,  roughness=0.52)
MAT_KEY_MOD   = make_mat("Keycap_Charcoal",   (0.22, 0.24, 0.27), metallic=0.0,  roughness=0.50)
MAT_KEY_ACC   = make_mat("Keycap_Coral",      (0.82, 0.28, 0.16), metallic=0.0,  roughness=0.45)
MAT_GLASS_BEZEL = make_mat("Screen_Glass_Black", (0.015, 0.017, 0.02), metallic=0.05, roughness=0.06, coat=1.0)
MAT_BAT      = make_mat("LiPo_Silver",        (0.68, 0.70, 0.74), metallic=0.75, roughness=0.32)
MAT_SPEAKER  = make_mat("Speaker_Housing",    (0.07, 0.07, 0.08), metallic=0.1,  roughness=0.55)
MAT_IC       = make_mat("IC_Package",         (0.05, 0.05, 0.055), metallic=0.05, roughness=0.42)
MAT_SILVER   = make_mat("Metal_Shield",       (0.76, 0.78, 0.80), metallic=0.92, roughness=0.22)
MAT_GOLD     = make_mat("Gold_Pad",           (0.88, 0.68, 0.22), metallic=0.96, roughness=0.20)
MAT_SWITCH_STEM = make_mat("Switch_White",    (0.90, 0.90, 0.92), metallic=0.0,  roughness=0.35)


def make_screen_ui_mat():
    """程序化生成 2.8" AI 语音交互屏幕 UI 材质（波形 + 状态栏 + 电量/WiFi 氛围）"""
    m = bpy.data.materials.new(name="Screen_Active_UI")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.02, 0.05, 0.10, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.08
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.9

    tex = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tex.outputs["Generated"], sep.inputs["Vector"])

    # 渐变科技蓝青色光晕 (AI 语音圆环视觉)
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Location"].default_value = (-0.5, -0.52, 0.0)
    mapping.inputs["Scale"].default_value = (2.2, 2.8, 1.0)
    nt.links.new(tex.outputs["Generated"], mapping.inputs["Vector"])

    grad = nt.nodes.new("ShaderNodeTexGradient")
    grad.gradient_type = 'QUADRATIC_SPHERE'
    nt.links.new(mapping.outputs["Vector"], grad.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.05
    ramp.color_ramp.elements[0].color = (0.02, 0.04, 0.09, 1.0)
    e1 = ramp.color_ramp.elements.new(0.45)
    e1.color = (0.04, 0.36, 0.72, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.18, 0.85, 0.95, 1.0)
    nt.links.new(grad.outputs["Fac"], ramp.inputs["Fac"])

    if "Emission Color" in bsdf.inputs:
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.65
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return m


MAT_SCREEN_UI = make_screen_ui_mat()


# ---------------------------------------------------------
# 几何构造工具函数 (局部 PCB 坐标系，最后统一挂到 6.5° 倾角父节点)
# ---------------------------------------------------------
def create_rounded_rect_mesh(name, x0, y0, x1, y1, z0, z1, r=4.0, segs=8, bevel_top=0.0):
    bm = bmesh.new()
    pts = []
    corners = [
        (x1 - r, y1 - r, 0.0, math.pi * 0.5),
        (x0 + r, y1 - r, math.pi * 0.5, math.pi),
        (x0 + r, y0 + r, math.pi, math.pi * 1.5),
        (x1 - r, y0 + r, math.pi * 1.5, math.pi * 2.0),
    ]
    for cx, cy, a0, a1 in corners:
        for i in range(segs + 1):
            a = a0 + (a1 - a0) * (i / segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))

    bot_verts = [bm.verts.new((px, py, z0)) for px, py in pts]
    top_verts = [bm.verts.new((px, py, z1)) for px, py in pts]
    bm.faces.new(list(reversed(bot_verts)))
    bm.faces.new(top_verts)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([bot_verts[i], bot_verts[j], top_verts[j], top_verts[i]])

    if bevel_top > 0:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        top_edges = [e for e in bm.edges if all(abs(v.co.z - z1) < 1e-4 for v in e.verts)]
        bmesh.ops.bevel(bm, geom=top_edges, offset=bevel_top, segments=2, affect='EDGES', clamp_overlap=True)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    return obj


def create_box(name, cx, cy, cz, sx, sy, sz, mat=None, col_name="02_Internal_Hardware", bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    bmesh.ops.translate(bm, vec=(cx, cy, cz), verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    if mat:
        obj.data.materials.append(mat)
    return link_obj(obj, col_name)


def create_cyl(name, cx, cy, z0, z1, radius, segs=32, mat=None, col_name="01_Bottom_Case"):
    bm = bmesh.new()
    h = z1 - z0
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs,
        radius1=radius, radius2=radius, depth=h
    )
    bmesh.ops.translate(bm, vec=(cx, cy, (z0 + z1) * 0.5), verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    if mat:
        obj.data.materials.append(mat)
    return link_obj(obj, col_name)


def apply_bool(target, cutter, op='DIFFERENCE'):
    mod = target.modifiers.new(name=f"Bool_{cutter.name}", type='BOOLEAN')
    mod.operation = op
    mod.solver = 'EXACT'
    mod.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


# ---------------------------------------------------------
# 根装配体空对象：整体绕 X 轴抬起 6.5° 倾角（前缘贴近桌面）
# ---------------------------------------------------------
ROOT_PIVOT = bpy.data.objects.new("Keyboard_Assembly_Root", None)
link_obj(ROOT_PIVOT, "04_Studio_Setup")

Z_FRONT_BASE = Z_PCB_BOT - 5.5 - 3.5  # -10.6 mm (PCB底面-1.6, 下腔5.5, 底壳壁厚3.5)


def z_floor_at(y):
    return Z_FRONT_BASE - (y + CASE_MARGIN) * math.tan(TILT_RAD)


# ---------------------------------------------------------
# 1. 构建一体式可制造楔形底壳 (01_Bottom_Case)
# ---------------------------------------------------------
def build_bottom_case():
    x0, x1 = -CASE_MARGIN, PCB_W + CASE_MARGIN
    y0, y1 = -CASE_MARGIN, PCB_H + CASE_MARGIN
    z_split = Z_PCB_TOP + 2.0  # 上下壳分模线在 PCB 顶面以上 2.0mm

    # 1.1 生成外轮廓圆角楔形实体
    bm = bmesh.new()
    pts = []
    segs = 10
    corners = [
        (x1 - CORNER_R, y1 - CORNER_R, 0.0, math.pi * 0.5),
        (x0 + CORNER_R, y1 - CORNER_R, math.pi * 0.5, math.pi),
        (x0 + CORNER_R, y0 + CORNER_R, math.pi, math.pi * 1.5),
        (x1 - CORNER_R, y0 + CORNER_R, math.pi * 1.5, math.pi * 2.0),
    ]
    for cx, cy, a0, a1 in corners:
        for i in range(segs + 1):
            a = a0 + (a1 - a0) * (i / segs)
            pts.append((cx + CORNER_R * math.cos(a), cy + CORNER_R * math.sin(a)))

    bot_verts = [bm.verts.new((px, py, z_floor_at(py))) for px, py in pts]
    top_verts = [bm.verts.new((px, py, z_split)) for px, py in pts]
    bm.faces.new(list(reversed(bot_verts)))
    bm.faces.new(top_verts)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([bot_verts[i], bot_verts[j], top_verts[j], top_verts[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bot_edges = [e for e in bm.edges if all(abs(v.co.z - z_floor_at(v.co.y)) < 0.05 for v in e.verts)]
    bmesh.ops.bevel(bm, geom=bot_edges, offset=1.2, segments=2, affect='EDGES', clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new("Bottom_Case_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    bottom = bpy.data.objects.new("Bottom_Case", mesh)
    bottom.data.materials.append(MAT_ALU_DARK)
    link_obj(bottom, "01_Bottom_Case")

    # 1.2 挖空内部主腔体（四周保留 5mm 侧壁，底壁保留 >=3.5mm）
    in_x0, in_x1 = -CLEARANCE, PCB_W + CLEARANCE
    in_y0, in_y1 = -CLEARANCE, PCB_H + CLEARANCE
    bm_c = bmesh.new()
    c_pts = [(in_x0, in_y0), (in_x1, in_y0), (in_x1, in_y1), (in_x0, in_y1)]
    c_bot = [bm_c.verts.new((px, py, z_floor_at(py) + 3.5)) for px, py in c_pts]
    c_top = [bm_c.verts.new((px, py, z_split + 5.0)) for px, py in c_pts]
    bm_c.faces.new(list(reversed(c_bot)))
    bm_c.faces.new(c_top)
    for i in range(4):
        j = (i + 1) % 4
        bm_c.faces.new([c_bot[i], c_bot[j], c_top[j], c_top[i]])
    bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces)
    m_c = bpy.data.meshes.new("Cavity_Cut")
    bm_c.to_mesh(m_c)
    bm_c.free()
    cut_cav = bpy.data.objects.new("Cavity_Cut", m_c)
    link_obj(cut_cav, "01_Bottom_Case")
    apply_bool(bottom, cut_cav, 'DIFFERENCE')

    # 1.3 将内部结构特征全部布尔并集进 Bottom_Case（确保 bottom_case.stl 一体可制造）
    # (a) 7 根 MH1..MH7 PCB 支撑螺柱（向下深入底壁 1.8mm 确保无共面问题）
    for idx, (hx, hy) in enumerate(MOUNT_HOLES, 1):
        zf = z_floor_at(hy) + 1.8
        post = create_cyl(f"Union_Standoff_MH{idx}", hx, hy, zf, Z_PCB_BOT, radius=3.4, segs=24, col_name="01_Bottom_Case")
        apply_bool(bottom, post, 'UNION')
        # 顶面开 M2.5 热熔嵌件/攻丝底孔 (Ø 3.2 mm x 5.0 mm 深)
        hole = create_cyl(f"Cut_Hole_MH{idx}", hx, hy, Z_PCB_BOT - 5.0, Z_PCB_BOT + 1.0, radius=1.6, segs=20, col_name="01_Bottom_Case")
        apply_bool(bottom, hole, 'DIFFERENCE')
        # 渲染用顶部薄硅胶垫片（独立装配耗材，不并入金属壳）
        pad = create_cyl(f"Gasket_MH{idx}", hx, hy, Z_PCB_BOT - 0.4, Z_PCB_BOT, radius=3.3, segs=24, mat=MAT_SILICONE, col_name="01_Bottom_Case")
        pad.parent = ROOT_PIVOT

    # (b) 电池仓限位围筋 + 空格防下陷支撑柱
    for rname, rx, ry, rsx, rsy in [
        ("Union_Rib_Bat_Left",       54.0, 86.0, 2.4, 66.0),
        ("Union_Rib_Bat_Right",     176.0, 86.0, 2.4, 66.0),
        ("Union_Rib_Bat_Front",     115.0, 53.0, 124.0, 2.4),
        ("Union_Rib_Space_Sup_L",   110.0, 26.0, 6.0, 6.0),
        ("Union_Rib_Space_Sup_R",   215.0, 26.0, 6.0, 6.0),
    ]:
        zf = z_floor_at(ry) + 1.8
        zt = Z_PCB_BOT - 2.0 if "Bat" in rname else Z_PCB_BOT
        rib = create_box(rname, rx, ry, (zf + zt) * 0.5, rsx, rsy, max(2.5, zt - zf), col_name="01_Bottom_Case")
        apply_bool(bottom, rib, 'UNION')

    # (c) 右后侧独立扬声器音腔围框（适配 40x20x7mm 4Ω 3W 腔体喇叭，中心 SPK_CX=339, SPK_CY=88）
    for sname, sx, sy, w, h in [
        ("Union_Spk_Chamber_L", SPK_CX - 21.5, SPK_CY, 2.2, 24.4),
        ("Union_Spk_Chamber_R", SPK_CX + 21.5, SPK_CY, 2.2, 24.4),
        ("Union_Spk_Chamber_F", SPK_CX, SPK_CY - 12.0, 45.2, 2.2),
        ("Union_Spk_Chamber_B", SPK_CX, SPK_CY + 12.0, 45.2, 2.2),
    ]:
        zf = z_floor_at(sy) + 1.8
        zt = Z_PCB_BOT - 0.8
        wall = create_box(sname, sx, sy, (zf + zt) * 0.5, w, h, max(3.0, zt - zf), col_name="01_Bottom_Case")
        apply_bool(bottom, wall, 'UNION')

    # 1.4 底壳扬声器直出声学格栅（6 条精铣底出音槽，正对音腔正下方，避开实心 PCB 遮挡）
    for idx in range(6):
        sy = SPK_CY - 7.5 + idx * 3.0
        sz = z_floor_at(sy) + 1.8
        slot = create_box(f"Cut_Bottom_SpkSlot_{idx}", SPK_CX, sy, sz, 28.0, 1.6, 8.0, col_name="01_Bottom_Case", bevel=0.35)
        slot.rotation_euler = (-TILT_RAD, 0.0, 0.0)
        bpy.context.view_layer.update()
        apply_bool(bottom, slot, 'DIFFERENCE')

    # 1.5 后侧接口外沉台 + 精确开孔（解决 J1/SW2 过深问题：局部后壁减薄至 1.8mm）
    # 外侧阶梯沉台：X=299..344 (覆盖 J1=310.01 与 SW2=333.50)，Y=134.8..143.0 (剩余壁厚 1.8mm)
    recess_bot = create_box("Cut_Rear_Recess_Bot", 321.5, PCB_H + 6.8, Z_PCB_TOP + 1.2, 45.0, 8.0, 9.0, col_name="01_Bottom_Case", bevel=1.0)
    apply_bool(bottom, recess_bot, 'DIFFERENCE')

    # J1 USB-C 穿透孔 (X=310.01)
    cut_usbc = create_box("Cut_USBC", J1_XY[0], PCB_H + 2.5, Z_PCB_TOP + 1.6, 10.6, 8.0, 5.2, col_name="01_Bottom_Case", bevel=1.5)
    apply_bool(bottom, cut_usbc, 'DIFFERENCE')

    # SW2 电源拨动开关穿透槽 (X=333.50)
    cut_pwr = create_box("Cut_PWR_SW", SW2_XY[0], PCB_H + 2.5, Z_PCB_TOP + 1.5, 9.0, 8.0, 3.8, col_name="01_Bottom_Case", bevel=0.6)
    apply_bool(bottom, cut_pwr, 'DIFFERENCE')

    # 1.6 底部嵌入式黄铜配重凹槽 + 配重块
    w_cx, w_cy = 184.0, 68.0
    w_sx, w_sy, w_t = 230.0, 38.0, 2.4
    cut_weight = create_box("Cut_Weight_Pocket", w_cx, w_cy, z_floor_at(w_cy) + 1.0, w_sx + 0.6, w_sy + 0.6, w_t + 0.8, col_name="01_Bottom_Case", bevel=0.6)
    cut_weight.rotation_euler = (-TILT_RAD, 0.0, 0.0)
    bpy.context.view_layer.update()
    apply_bool(bottom, cut_weight, 'DIFFERENCE')

    weight_obj = create_box("Brass_Weight_Bar", w_cx, w_cy, z_floor_at(w_cy) + 1.0, w_sx, w_sy, w_t, mat=MAT_BRASS, col_name="01_Bottom_Case", bevel=0.6)
    weight_obj.rotation_euler = (-TILT_RAD, 0.0, 0.0)
    weight_obj.parent = ROOT_PIVOT

    # 1.7 6 颗 M2.5 合壳沉头螺丝通孔（底面沉孔 Ø4.8mm，通孔 Ø2.7mm，从底壳锁入上壳螺柱）
    for idx, (sx, sy) in enumerate(CASE_SCREWS, 1):
        zf = z_floor_at(sy)
        # 螺杆通孔
        thru = create_cyl(f"Cut_CaseScrew_Thru_{idx}", sx, sy, zf - 2.0, z_split + 1.0, radius=1.35, segs=20, col_name="01_Bottom_Case")
        apply_bool(bottom, thru, 'DIFFERENCE')
        # 底部沉头孔（留 3.5mm 支撑台阶）
        cbore = create_cyl(f"Cut_CaseScrew_CBore_{idx}", sx, sy, zf - 2.0, zf + 4.5, radius=2.4, segs=24, col_name="01_Bottom_Case")
        apply_bool(bottom, cbore, 'DIFFERENCE')

    # 1.8 4 条宽幅防滑硅胶脚垫（四角对称）
    foot_positions = [
        (36.0,  10.0), (332.0,  10.0),
        (36.0, 122.0), (332.0, 122.0),
    ]
    for idx, (fx, fy) in enumerate(foot_positions, 1):
        fz = z_floor_at(fy) - 0.5
        foot = create_box(f"Silicone_Foot_{idx}", fx, fy, fz, 44.0, 11.0, 1.8, mat=MAT_SILICONE, col_name="01_Bottom_Case", bevel=0.5)
        foot.rotation_euler = (-TILT_RAD, 0.0, 0.0)
        foot.parent = ROOT_PIVOT

    bottom.parent = ROOT_PIVOT
    return bottom


# ---------------------------------------------------------
# 2. 构建内部硬件总成 (02_Internal_Hardware)
# ---------------------------------------------------------
def build_internal_hardware():
    # 2.1 Rev0.13 4 层 PCB (368 x 132 x 1.6 mm)
    pcb = create_box("PCB_Rev013", PCB_W * 0.5, PCB_H * 0.5, -PCB_T * 0.5, PCB_W, PCB_H, PCB_T, mat=MAT_PCB, col_name="02_Internal_Hardware", bevel=0.3)
    pcb.parent = ROOT_PIVOT

    # 关键板载器件实体
    u1 = create_box("IC_U1_ESP32S3", U1_XY[0], U1_XY[1], 1.55, 25.5, 18.0, 3.1, mat=MAT_SILVER, col_name="02_Internal_Hardware", bevel=0.2)
    u1.parent = ROOT_PIVOT
    j1 = create_box("Conn_J1_USBC", J1_XY[0], J1_XY[1] + 1.5, 1.6, 8.9, 7.5, 3.2, mat=MAT_SILVER, col_name="02_Internal_Hardware", bevel=0.3)
    j1.parent = ROOT_PIVOT
    # J3 VH3.96 电池座：改为 PCB 背面焊接（朝向底壳电池仓，彻底消除与 2.8" 屏碰撞，下腔净空 ~15.7mm）
    j3 = create_box("Conn_J3_VH396_BottomMount", J3_XY[0], J3_XY[1], Z_PCB_BOT - 3.9, 12.0, 7.0, 7.8, mat=MAT_KEY_ALPHA, col_name="02_Internal_Hardware", bevel=0.2)
    j3.parent = ROOT_PIVOT
    j2 = create_box("Conn_J2_FPC18P", J2_XY[0], J2_XY[1], 1.0, 12.5, 4.5, 2.0, mat=MAT_IC, col_name="02_Internal_Hardware")
    j2.parent = ROOT_PIVOT
    u12 = create_box("Mic_U12_MSM261", U12_XY[0], U12_XY[1], 0.55, 4.0, 3.0, 1.1, mat=MAT_GOLD, col_name="02_Internal_Hardware")
    u12.parent = ROOT_PIVOT
    u13 = create_box("IC_U13_MAX98357A", U13_XY[0], U13_XY[1], 0.4, 3.0, 3.0, 0.8, mat=MAT_IC, col_name="02_Internal_Hardware")
    u13.parent = ROOT_PIVOT
    j4 = create_box("Conn_J4_Speaker", J4_XY[0], J4_XY[1], 1.8, 5.2, 4.5, 3.6, mat=MAT_KEY_ALPHA, col_name="02_Internal_Hardware")
    j4.parent = ROOT_PIVOT
    # SW2 电源拨动开关本体 + 外置拨动帽（伸入后壁沉台，手指可直接拨动）
    sw2 = create_box("SW2_PowerSwitch", SW2_XY[0], SW2_XY[1] + 2.0, 1.5, 6.7, 4.0, 3.0, mat=MAT_IC, col_name="02_Internal_Hardware")
    sw2.parent = ROOT_PIVOT
    sw2_cap = create_box("SW2_Slider_Cap", SW2_XY[0], PCB_H + 1.4, 1.5, 4.2, 7.6, 2.6, mat=MAT_BRASS, col_name="02_Internal_Hardware", bevel=0.35)
    sw2_cap.parent = ROOT_PIVOT

    # 2.2 1S 6000mAh 锂电池包（置于底壳电池仓内，112 x 58 x 6.5 mm）
    bat_z = z_floor_at(86.0) + 3.8 + 3.25
    bat = create_box("Battery_1S_6000mAh", 115.0, 86.0, bat_z, 112.0, 58.0, 6.5, mat=MAT_BAT, col_name="02_Internal_Hardware", bevel=1.2)
    bat.parent = ROOT_PIVOT

    # 2.3 4Ω 3W 腔体扬声器单元（置于右后独立音腔内，40 x 20 x 7 mm）
    spk_z = z_floor_at(SPK_CY) + 3.8 + 3.5
    spk = create_box("Speaker_4Ohm_3W", SPK_CX, SPK_CY, spk_z, 40.0, 20.0, 7.0, mat=MAT_SPEAKER, col_name="02_Internal_Hardware", bevel=1.0)
    spk.parent = ROOT_PIVOT

    # 2.4 1.5mm 机械轴定位板（Switch Plate：78 颗 MX 轴孔 + 5 组 Cherry PCB 卫星轴开孔）
    plate = create_box("Switch_Plate", 184.0, 66.0, Z_PLATE_BOT + Z_PLATE_T * 0.5, 362.0, 126.0, Z_PLATE_T, mat=MAT_PLATE, col_name="02_Internal_Hardware", bevel=0.2)
    # 挖去右上屏幕与主控区，避免干涉元器件与 FPC
    cut_p_scr = create_box("Cut_Plate_Scr", 333.0, 88.0, Z_PLATE_BOT + 1.0, 74.0, 84.0, 6.0, col_name="02_Internal_Hardware")
    apply_bool(plate, cut_p_scr, 'DIFFERENCE')

    # 78 颗 14.0 x 14.0 mm 标准 MX 轴孔 + 5 组 Cherry PCB 卫星轴避让口（分 3 步无自交布尔穿透）
    pz = Z_PLATE_BOT + Z_PLATE_T * 0.5
    ph = Z_PLATE_T + 4.0

    # 步骤 A: 78 颗互不重叠的 MX 轴孔
    bm_sw_cut = bmesh.new()
    for k in KEYS:
        m_cut = Matrix.Translation((k["x"], k["y"], pz)) @ Matrix.Diagonal((14.0, 14.0, ph, 1.0))
        bmesh.ops.create_cube(bm_sw_cut, size=1.0, matrix=m_cut)
    me_sw_cut = bpy.data.meshes.new("Cut_Plate_Switches")
    bm_sw_cut.to_mesh(me_sw_cut)
    bm_sw_cut.free()
    cut_p_sw = bpy.data.objects.new("Cut_Plate_Switches", me_sw_cut)
    link_obj(cut_p_sw, "02_Internal_Hardware")
    apply_bool(plate, cut_p_sw, 'DIFFERENCE')

    # 步骤 B: 5 组卫星轴左右假轴底座开孔 (7.2 x 15.6 mm，兼容 Cherry / Durock PCB 卫星轴)
    bm_st_cut = bmesh.new()
    for (lx, ly), (rx, ry) in STAB_PAIRS:
        for sx, sy in ((lx, ly), (rx, ry)):
            m_st = Matrix.Translation((sx, sy, pz)) @ Matrix.Diagonal((7.2, 15.6, ph, 1.0))
            bmesh.ops.create_cube(bm_st_cut, size=1.0, matrix=m_st)
    me_st_cut = bpy.data.meshes.new("Cut_Plate_Stab_Housings")
    bm_st_cut.to_mesh(me_st_cut)
    bm_st_cut.free()
    cut_p_st = bpy.data.objects.new("Cut_Plate_Stab_Housings", me_st_cut)
    link_obj(cut_p_st, "02_Internal_Hardware")
    apply_bool(plate, cut_p_st, 'DIFFERENCE')

    # 步骤 C: 2u 桥接贯通槽 & 6.25u 空格键南侧钢丝避让槽 (100 x 4.6 mm)
    bm_br_cut = bmesh.new()
    for (lx, ly), (rx, ry) in STAB_PAIRS:
        span = abs(rx - lx)
        cx, cy = (lx + rx) * 0.5, (ly + ry) * 0.5
        if span < 35.0:
            m_br = Matrix.Translation((cx, cy, pz)) @ Matrix.Diagonal((span, 12.6, ph, 1.0))
            bmesh.ops.create_cube(bm_br_cut, size=1.0, matrix=m_br)
        else:
            m_wr = Matrix.Translation((cx, cy - 5.2, pz)) @ Matrix.Diagonal((span, 4.6, ph, 1.0))
            bmesh.ops.create_cube(bm_br_cut, size=1.0, matrix=m_wr)
    me_br_cut = bpy.data.meshes.new("Cut_Plate_Stab_Bridges")
    bm_br_cut.to_mesh(me_br_cut)
    bm_br_cut.free()
    cut_p_br = bpy.data.objects.new("Cut_Plate_Stab_Bridges", me_br_cut)
    link_obj(cut_p_br, "02_Internal_Hardware")
    apply_bool(plate, cut_p_br, 'DIFFERENCE')
    plate.parent = ROOT_PIVOT

    # 2.5 78 颗机械轴体 + 雕塑级梯形键帽
    bm_alpha = bmesh.new()
    bm_mod = bmesh.new()
    bm_acc = bmesh.new()
    bm_sw = bmesh.new()

    for k in KEYS:
        kx, ky, wu, ry, idx = k["x"], k["y"], k["w_u"], k["row_y"], k["idx"]
        m_sw = Matrix.Translation((kx, ky, (Z_PLATE_TOP + Z_SWITCH_TOP) * 0.5)) @ Matrix.Diagonal((13.8, 13.8, Z_SWITCH_TOP - Z_PLATE_TOP + 1.5, 1.0))
        bmesh.ops.create_cube(bm_sw, size=1.0, matrix=m_sw)

        bw = wu * 19.05 - 1.15
        bd = 18.0
        tw = max(10.0, bw - 3.6)
        td = 13.6
        row_h_map = {116.0: 8.8, 92.0: 8.4, 73.0: 7.4, 54.0: 6.8, 35.0: 7.3, 16.0: 7.8}
        kh = row_h_map.get(ry, 7.6)

        is_accent = (ry == 116.0 and idx == 0) or (ry == 54.0 and wu >= 2.2)
        is_mod = (wu > 1.0 and wu < 6.0) or (ry == 116.0 and (idx in (0, 5, 6, 7, 8))) or (kx > 295.0) or (ry == 16.0 and wu != 6.25)
        target_bm = bm_acc if is_accent else (bm_mod if is_mod else bm_alpha)

        z0, z1 = Z_KEYCAP_BASE, Z_KEYCAP_BASE + kh
        v0 = target_bm.verts.new((kx - bw * 0.5, ky - bd * 0.5, z0))
        v1 = target_bm.verts.new((kx + bw * 0.5, ky - bd * 0.5, z0))
        v2 = target_bm.verts.new((kx + bw * 0.5, ky + bd * 0.5, z0))
        v3 = target_bm.verts.new((kx - bw * 0.5, ky + bd * 0.5, z0))
        v4 = target_bm.verts.new((kx - tw * 0.5, ky - td * 0.5 + 0.4, z1))
        v5 = target_bm.verts.new((kx + tw * 0.5, ky - td * 0.5 + 0.4, z1))
        v6 = target_bm.verts.new((kx + tw * 0.5, ky + td * 0.5 + 0.4, z1))
        v7 = target_bm.verts.new((kx - tw * 0.5, ky + td * 0.5 + 0.4, z1))
        target_bm.faces.new([v3, v2, v1, v0])
        target_bm.faces.new([v4, v5, v6, v7])
        target_bm.faces.new([v0, v1, v5, v4])
        target_bm.faces.new([v1, v2, v6, v5])
        target_bm.faces.new([v2, v3, v7, v6])
        target_bm.faces.new([v3, v0, v4, v7])

    for name, bm_k, mat in [
        ("Keycaps_Alpha", bm_alpha, MAT_KEY_ALPHA),
        ("Keycaps_Mods",  bm_mod,   MAT_KEY_MOD),
        ("Keycaps_Accent", bm_acc,  MAT_KEY_ACC),
        ("Switches_Body", bm_sw,    MAT_SWITCH_STEM),
    ]:
        bmesh.ops.recalc_face_normals(bm_k, faces=bm_k.faces)
        if "Keycaps" in name:
            bmesh.ops.bevel(bm_k, geom=list(bm_k.edges), offset=0.65, segments=2, affect='EDGES', clamp_overlap=True)
        m = bpy.data.meshes.new(name)
        bm_k.to_mesh(m)
        bm_k.free()
        o = bpy.data.objects.new(name, m)
        o.data.materials.append(mat)
        link_obj(o, "02_Internal_Hardware")
        o.parent = ROOT_PIVOT

    return plate


# ---------------------------------------------------------
# 3. 构建上壳 + 屏幕模组（带内托台）+ 麦克风导音腔 (03_Top_Case)
# ---------------------------------------------------------
def build_top_case():
    x0, x1 = -CASE_MARGIN, PCB_W + CASE_MARGIN
    y0, y1 = -CASE_MARGIN, PCB_H + CASE_MARGIN
    z_split = Z_PCB_TOP + 2.0

    # 3.1 上壳外轮廓（带顶部 1.5mm CNC 倒角）
    top = create_rounded_rect_mesh("Top_Case", x0, y0, x1, y1, z_split, Z_TOP_DECK, r=CORNER_R, segs=10, bevel_top=1.5)
    top.data.materials.append(MAT_ALU_DARK)
    link_obj(top, "03_Top_Case")

    # 3.2 挖空内部下腔（保留 5mm 侧壁与 2.8mm 顶板厚）
    cut_inner = create_rounded_rect_mesh(
        "Top_Inner_Cut",
        -CLEARANCE, -CLEARANCE, PCB_W + CLEARANCE, PCB_H + CLEARANCE,
        z_split - 1.0, Z_TOP_DECK - TOP_WALL_T, r=2.0, segs=6
    )
    link_obj(cut_inner, "03_Top_Case")
    apply_bool(top, cut_inner, 'DIFFERENCE')

    # 3.3 先在屏幕区域并入内部支撑裙边（形成 1.8mm 宽内托台，托住 2.8" 屏底面 Z=9.40mm，不挡显示区且距主控 >5mm）
    flange_z0 = SCR_BOT_Z - 1.2  # 8.20 mm above PCB top (clears U1=3.1mm by 5.1mm)
    flange_z1 = Z_TOP_DECK - 0.5
    scr_flange = create_box(
        "Union_Screen_Flange",
        SCR_CX, SCR_CY, (flange_z0 + flange_z1) * 0.5,
        SCR_OUT_W + 4.0, SCR_OUT_H + 4.0, flange_z1 - flange_z0,
        col_name="03_Top_Case"
    )
    apply_bool(top, scr_flange, 'UNION')

    # 3.4 精准键盘开孔：主 74 键区 + 右下 T 型方向键区
    cut_main = create_box("Cut_MainKeys", (6.8 + 294.6) * 0.5, (5.4 + 126.6) * 0.5, Z_TOP_DECK, 294.6 - 6.8, 126.6 - 5.4, 12.0, col_name="03_Top_Case", bevel=1.0)
    apply_bool(top, cut_main, 'DIFFERENCE')

    cut_arr_bot = create_box("Cut_ArrBot", (302.1 + 361.2) * 0.5, (5.4 + 26.5) * 0.5, Z_TOP_DECK, 361.2 - 302.1, 26.5 - 5.4, 12.0, col_name="03_Top_Case", bevel=0.8)
    apply_bool(top, cut_arr_bot, 'DIFFERENCE')

    cut_arr_up = create_box("Cut_ArrUp", (321.1 + 342.2) * 0.5, (24.0 + 45.5) * 0.5, Z_TOP_DECK, 342.2 - 321.1, 45.5 - 24.0, 12.0, col_name="03_Top_Case", bevel=0.8)
    apply_bool(top, cut_arr_up, 'DIFFERENCE')

    # 3.5 2.8" 电容触摸屏两级阶梯开窗：上层沉槽精确容纳屏幕外框，下层缩进 3.0mm 形成内托台
    cut_scr_pocket = create_box(
        "Cut_Screen_Pocket",
        SCR_CX, SCR_CY, (SCR_BOT_Z + Z_TOP_DECK + 2.0) * 0.5,
        SCR_OUT_W + 0.6, SCR_OUT_H + 0.6, (Z_TOP_DECK + 2.0) - SCR_BOT_Z,
        col_name="03_Top_Case", bevel=0.5
    )
    apply_bool(top, cut_scr_pocket, 'DIFFERENCE')

    cut_scr_thru = create_box(
        "Cut_Screen_Thru",
        SCR_CX, SCR_CY, (flange_z0 - 1.0 + Z_TOP_DECK) * 0.5,
        SCR_OUT_W - 3.0, SCR_OUT_H - 3.0, (Z_TOP_DECK - flange_z0) + 2.0,
        col_name="03_Top_Case", bevel=0.5
    )
    apply_bool(top, cut_scr_thru, 'DIFFERENCE')

    # 3.6 U12 顶进音麦克风拾音孔（精确对准 U12 (358.50, 73.99) mm）
    cut_mic = create_cyl("Cut_Mic_Hole", U12_XY[0], U12_XY[1], Z_TOP_DECK - 6.0, Z_TOP_DECK + 2.0, radius=1.1, segs=24, col_name="03_Top_Case")
    apply_bool(top, cut_mic, 'DIFFERENCE')
    mic_ring = create_cyl("Mic_Trim_Ring", U12_XY[0], U12_XY[1], Z_TOP_DECK - 0.15, Z_TOP_DECK + 0.08, radius=2.1, segs=32, mat=MAT_BRASS, col_name="03_Top_Case")
    cut_mr = create_cyl("Cut_Mic_Ring", U12_XY[0], U12_XY[1], Z_TOP_DECK - 1.0, Z_TOP_DECK + 1.0, radius=1.1, segs=24, col_name="03_Top_Case")
    apply_bool(mic_ring, cut_mr, 'DIFFERENCE')
    mic_ring.parent = ROOT_PIVOT

    # 麦克风内部声学密封导音筒（直抵 U12 顶面）
    chimney = create_cyl("Mic_Acoustic_Chimney", U12_XY[0], U12_XY[1], 1.15, Z_TOP_DECK - TOP_WALL_T + 0.5, radius=2.6, segs=24, mat=MAT_SILICONE, col_name="03_Top_Case")
    cut_ch = create_cyl("Cut_Chimney_Bore", U12_XY[0], U12_XY[1], 0.5, Z_TOP_DECK, radius=1.2, segs=24, col_name="03_Top_Case")
    apply_bool(chimney, cut_ch, 'DIFFERENCE')
    chimney.parent = ROOT_PIVOT

    # 3.7 后侧接口外沉台上沿与 USB-C / SW2 避让（与底壳沉台精确对齐）
    recess_top = create_box("Cut_Rear_Recess_Top", 321.5, PCB_H + 6.8, z_split + 1.8, 45.0, 8.0, 5.6, col_name="03_Top_Case", bevel=1.0)
    apply_bool(top, recess_top, 'DIFFERENCE')

    cut_usbc_top = create_box("Cut_USBC_Top", J1_XY[0], PCB_H + 2.5, z_split + 1.1, 10.6, 8.0, 3.6, col_name="03_Top_Case", bevel=0.8)
    apply_bool(top, cut_usbc_top, 'DIFFERENCE')

    cut_pwr_top = create_box("Cut_PWR_Top", SW2_XY[0], PCB_H + 2.5, z_split + 0.8, 9.0, 8.0, 2.8, col_name="03_Top_Case", bevel=0.5)
    apply_bool(top, cut_pwr_top, 'DIFFERENCE')

    # 3.8 6 颗 M2.5 合壳盲孔（上壳侧壁底部开 Ø3.2mm x 7.0mm 深热熔嵌件孔，与底壳沉头孔 1:1 对齐）
    for idx, (sx, sy) in enumerate(CASE_SCREWS, 1):
        blind = create_cyl(f"Cut_TopScrew_Insert_{idx}", sx, sy, z_split - 0.5, z_split + 7.0, radius=1.6, segs=20, col_name="03_Top_Case")
        apply_bool(top, blind, 'DIFFERENCE')

    # 3.9 右侧 ESP32-S3 天线区 RF 透波窗镶件（外表面微沉 0.1mm 与右壁齐平）
    rf_h = Z_TOP_DECK - z_split - 3.2
    rf_zc = z_split + 0.6 + rf_h * 0.5
    cut_rf = create_box("Cut_RF_Window", PCB_W + 4.2, 95.5, rf_zc, 5.8, 26.0, rf_h + 0.4, col_name="03_Top_Case", bevel=0.5)
    apply_bool(top, cut_rf, 'DIFFERENCE')
    rf_insert = create_box("RF_Window_Insert", PCB_W + 3.6, 95.5, rf_zc, 4.6, 25.4, rf_h, mat=MAT_RF_PC, col_name="03_Top_Case", bevel=0.4)
    rf_insert.parent = ROOT_PIVOT

    # 3.10 2.8" 电容触摸屏总成（稳坐于 Z=9.40mm 内托台上）
    scr_body = create_box("Screen_2p8_Glass", SCR_CX, SCR_CY, SCR_GLASS_Z - SCR_MOD_T * 0.5, SCR_OUT_W, SCR_OUT_H, SCR_MOD_T, mat=MAT_GLASS_BEZEL, col_name="03_Top_Case", bevel=0.4)
    scr_body.parent = ROOT_PIVOT

    scr_ui = create_box("Screen_Active_Display", SCR_CX, SCR_CY + 1.5, SCR_GLASS_Z + 0.04, SCR_ACT_W, SCR_ACT_H, 0.1, mat=MAT_SCREEN_UI, col_name="03_Top_Case")
    scr_ui.parent = ROOT_PIVOT

    bezel = create_box("Screen_Accent_Bezel", SCR_CX, SCR_CY, Z_TOP_DECK - 0.1, SCR_OUT_W + 2.2, SCR_OUT_H + 2.2, 0.6, mat=MAT_BRASS, col_name="03_Top_Case", bevel=0.2)
    cut_bz = create_box("Cut_Bezel_In", SCR_CX, SCR_CY, Z_TOP_DECK - 0.1, SCR_OUT_W + 0.2, SCR_OUT_H + 0.2, 2.0, col_name="03_Top_Case")
    apply_bool(bezel, cut_bz, 'DIFFERENCE')
    bezel.parent = ROOT_PIVOT

    top.parent = ROOT_PIVOT
    return top


print("Building Bottom Case...")
OBJ_BOTTOM = build_bottom_case()
print("Building Internal Hardware...")
OBJ_PLATE = build_internal_hardware()
print("Building Top Case & Screen/Audio...")
OBJ_TOP = build_top_case()

# 将根装配体旋转至底面完全水平贴合 Z=0 桌面
ROOT_PIVOT.rotation_euler = (TILT_RAD, 0.0, 0.0)
z_offset = -(Z_FRONT_BASE - CASE_MARGIN * math.tan(TILT_RAD)) * math.cos(TILT_RAD) + 1.0  # +1.0 留出防滑脚垫贴地
ROOT_PIVOT.location = (-PCB_W * 0.5, -PCB_H * 0.5, z_offset)
bpy.context.view_layer.update()


# ---------------------------------------------------------
# 4. 导出 1:1 毫米级可制造 STL 文件（自动归平至 Z=0 打印床面，无倾角）
# ---------------------------------------------------------
def export_stl_flat(obj, filepath, use_world_tilt=False):
    """
    use_world_tilt=True : 保持世界空间水平（用于底壳，其楔形底面在世界系中已完全水平）
    use_world_tilt=False: 脱离 6.5° 展示倾角，按局部平面归平导出（用于上壳与定位板）
    """
    tmp_mesh = obj.data.copy()
    tmp_obj = bpy.data.objects.new(f"TmpExport_{obj.name}", tmp_mesh)
    scene.collection.objects.link(tmp_obj)

    if use_world_tilt:
        tmp_mesh.transform(obj.matrix_world)
    else:
        tmp_mesh.transform(Matrix.Translation((-PCB_W * 0.5, -PCB_H * 0.5, 0.0)))

    # 将最低点归零至 Z = 0.0，便于直接拖入切片/CNC 软件
    min_z = min(v.co.z for v in tmp_mesh.vertices)
    tmp_mesh.transform(Matrix.Translation((0.0, 0.0, -min_z)))
    tmp_mesh.update()

    bpy.ops.object.select_all(action='DESELECT')
    tmp_obj.select_set(True)
    bpy.context.view_layer.objects.active = tmp_obj
    bpy.ops.wm.stl_export(filepath=filepath, export_selected_objects=True, global_scale=1.0, ascii_format=False)
    print(f"Exported flat STL: {filepath} ({os.path.getsize(filepath)} bytes)")

    bpy.data.objects.remove(tmp_obj, do_unlink=True)
    bpy.data.meshes.remove(tmp_mesh, do_unlink=True)


export_stl_flat(OBJ_BOTTOM, os.path.join(EXPORT_DIR, "bottom_case.stl"),  use_world_tilt=True)
export_stl_flat(OBJ_TOP,    os.path.join(EXPORT_DIR, "top_case.stl"),     use_world_tilt=False)
export_stl_flat(OBJ_PLATE,  os.path.join(EXPORT_DIR, "switch_plate.stl"), use_world_tilt=False)


# ---------------------------------------------------------
# 5. 棚拍灯光、桌面与相机配置 (Cycles Metal GPU)
# ---------------------------------------------------------
def setup_studio():
    floor = create_box("Studio_Desk", 0.0, 0.0, -2.0, 2000.0, 2000.0, 4.0,
                       mat=make_mat("Desk_Matte", (0.86, 0.85, 0.83), metallic=0.0, roughness=0.72),
                       col_name="04_Studio_Setup")

    world = bpy.data.worlds.new("Studio_World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.90, 0.91, 0.93, 1.0)
    bg.inputs["Strength"].default_value = 0.45

    def add_area_light(name, loc, target, energy, size_x, size_y, color=(1, 1, 1)):
        ldata = bpy.data.lights.new(name=name, type='AREA')
        ldata.energy = energy
        ldata.shape = 'RECTANGLE'
        ldata.size = size_x
        ldata.size_y = size_y
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = loc
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        link_obj(lobj, "04_Studio_Setup")

    add_area_light("Key_Light",  (-220, -260, 340), (20, 0, 15),   energy=320000, size_x=320, size_y=220, color=(1.0, 0.98, 0.95))
    add_area_light("Fill_Light", (340,  -180, 240), (30, 0, 15),   energy=160000, size_x=340, size_y=200, color=(0.92, 0.96, 1.0))
    add_area_light("Rim_Light",  (80,    360, 260), (0, 20, 20),   energy=220000, size_x=420, size_y=120, color=(1.0, 0.99, 0.97))

    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons.get('cycles')
    if prefs:
        cp = prefs.preferences
        cp.compute_device_type = 'METAL'
        cp.refresh_devices()
        for d in cp.devices:
            d.use = (d.type == 'METAL')
    scene.cycles.device = 'GPU'
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1000
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass


def make_camera(name, loc, target, lens=55.0):
    cdata = bpy.data.cameras.new(name)
    cdata.lens = lens
    cdata.clip_start = 1.0
    cdata.clip_end = 5000.0
    cobj = bpy.data.objects.new(name, cdata)
    cobj.location = loc
    direction = Vector(target) - Vector(loc)
    cobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(cobj, "04_Studio_Setup")
    return cobj


setup_studio()

CAM_HERO  = make_camera("Cam_01_Hero",     (165, -455, 315), (4, -2, 16),    lens=48.0)
CAM_REAR  = make_camera("Cam_03_Rear",     (260,  260, 145), (120, 45, 22),  lens=58.0)
CAM_RIGHT = make_camera("Cam_04_Right",    (245, -155, 135), (142, 10, 22),  lens=62.0)
CAM_EXPL  = make_camera("Cam_02_Exploded", (220, -450, 310), (15, 0, 58),    lens=46.0)

# 保存主装配 .blend 文件
BLEND_PATH = os.path.join(CASE_DIR, "keyboard_case.blend")
bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
print("Saved blend file:", BLEND_PATH)


def render_view(cam, out_name):
    scene.camera = cam
    out_path = os.path.join(RENDER_DIR, out_name)
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print("Rendered:", out_path)


# 渲染 3 张装配状态实拍视角
render_view(CAM_HERO,  "01_hero_iso.png")
render_view(CAM_REAR,  "03_rear_ports_detail.png")
render_view(CAM_RIGHT, "04_right_module_closeup.png")

# 渲染爆炸装配图（临时沿局部 Z 轴分层拉开，不覆盖已保存的装配态 .blend）
for o in COLS["03_Top_Case"].objects:
    o.location.z += 75.0
for o in COLS["02_Internal_Hardware"].objects:
    if o.name.startswith(("Keycaps", "Switches", "Switch_Plate")):
        o.location.z += 42.0
    elif o.name.startswith(("Battery", "Speaker")):
        o.location.z -= 12.0
    else:
        o.location.z += 16.0

render_view(CAM_EXPL, "02_exploded_assembly.png")
print("ALL_DONE")
