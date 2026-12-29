"""潮音电车箱 · P2 原创海滨电车与复古小蒸机 Blender 生成脚本 (v3 折角手造木韵味版)

设计语言与全岛建筑（昭和车站、温泉、神社、町屋）高度统一：
- 弃用过于圆润的塑料弧面，改用「大正/昭和折角三面观景车头（45° 利落倒角切面）」+ 外露立柱 + 折面挑檐采光天窗顶
- 车体、屋顶、天窗、窗框与装饰全面采用利落平直折面着色（flat faceted），仅蒸汽卧式锅炉保留曲面平滑，自然咬合水彩三阶着色与手绘墨线
- 暗部采用与全岛一致的暖炭墨色（#3c3634）与哑光水彩质感，彻底杜绝塑料反光

坐标系与对齐契约（导出 export_yup=True）：
- Blender -Y → Three.js +Z（车头前进方向）
- Blender +Z → Three.js +Y（高度，车轮底面贴齐 Z=0）
- 车灯对齐 _trAttachEndLights：
  - 电车头灯 (0, -0.365, 0.17)，双红尾灯 (±0.105, -0.364, 0.145)
  - 蒸汽头灯 (0, -0.365, 0.25)，双红尾灯 (±0.105, -0.356, 0.095)
  - 蒸汽烟囱口 (0, -0.24, 0.475) 对齐 trainInstance.js 白烟发射点 (0, 0.48, +0.24)
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

SCRIPT_DIR = Path(r"d:\Pt\Antigravity\Test1\shiooto_diorama\scripts\blender")
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from shiooto_common import (  # noqa: E402
    MODELS_DIR,
    TMP_DIR,
    add_box,
    add_frustum,
    add_sphere,
    get_or_create_material,
    link_mesh,
    prepare_clean_scene,
)

# 仅蒸汽锅炉滚筒保留平滑法线；其余车身/屋顶/窗框/饰件全部采用利落手造折面（与车站/神社一致）
TRAM_SMOOTH_KEYS: set[str] = set()
STEAM_SMOOTH_KEYS: set[str] = {"shiooto_train_secondary"}


def _make_buckets(keys: list[str]) -> dict[str, bmesh.types.BMesh]:
    return {k: bmesh.new() for k in keys}


def _add_chamfered_prism_hull(
    bm: bmesh.types.BMesh,
    sections: list[tuple],
) -> None:
    """沿 Z 高度放样利落 8 点折角切面闭合车体（经典大正/昭和三面折角观景车头，无多余圆弧感）。
    每个截面: (z, half_w, y_front, y_back, chamfer_front[, chamfer_back])
    """
    rings = []
    for sec in sections:
        if len(sec) == 5:
            z, hw, yf, yb, cf = sec
            cb = 0.012
        else:
            z, hw, yf, yb, cf, cb = sec
        cf_x = min(cf, hw * 0.46)
        cf_y = min(cf * 1.08, (yb - yf) * 0.20)
        cb_x = min(cb, hw * 0.46)
        cb_y = min(cb * 1.08, (yb - yf) * 0.20)

        # 严格 8 点利落倒角八边形（平直前鼻 + 45° 清晰斜切腮面 + 平直车侧 + 利落后端）
        pts = [
            (-hw + cf_x, yf),
            (hw - cf_x, yf),
            (hw, yf + cf_y),
            (hw, yb - cb_y),
            (hw - cb_x, yb),
            (-hw + cb_x, yb),
            (-hw, yb - cb_y),
            (-hw, yf + cf_y),
        ]
        ring = [bm.verts.new((px, py, z)) for (px, py) in pts]
        rings.append(ring)

    n_pts = len(rings[0])
    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        for i in range(n_pts):
            j = (i + 1) % n_pts
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    bm.faces.new(tuple(reversed(rings[0])))
    bm.faces.new(tuple(rings[-1]))


def _add_bogie(
    bm_dark: bmesh.types.BMesh,
    bm_wheel: bmesh.types.BMesh,
    y_center: float,
) -> None:
    """利落铸铁转向架（车轮底面严格贴齐 Z=0.000）"""
    add_box(bm_dark, (0.21, 0.12, 0.038), (0.0, y_center, 0.056))
    for sx in (-0.106, 0.106):
        add_box(bm_dark, (0.020, 0.184, 0.030), (sx, y_center, 0.048))
        add_box(bm_dark, (0.026, 0.038, 0.032), (sx * 1.03, y_center, 0.048))
    for ay in (-0.052, 0.052):
        add_frustum(
            bm_dark, 0.008, 0.008, 0.236, (0.0, y_center + ay, 0.036),
            segs=6, rot_euler=(0.0, math.pi * 0.5, 0.0),
        )
        for sx in (-0.120, 0.120):
            add_frustum(
                bm_wheel, 0.036, 0.036, 0.022, (sx, y_center + ay, 0.036),
                segs=10, rot_euler=(0.0, math.pi * 0.5, 0.0),
            )


def _add_cab_nose_details(
    buckets: dict[str, bmesh.types.BMesh],
    y_sign: float,
) -> None:
    """折角三面观景车头饰件（与昭和木造小车站同源的手造韵味）：
    - 平直正面双开观景窗 + 45° 精确斜切双角窗 + 外露折角窗柱
    - 三段折角飞檐遮阳眉（与车站雨棚呼应）+ 迷你木框行先牌
    - 八角复古黄铜头灯罩 + 精致折角翼形铭牌 + 双腮方圆尾灯座
    - 传统斜格排障器 + 紧锁车钩
    """
    bm_pri = buckets["shiooto_train_primary"]
    bm_sec = buckets["shiooto_train_secondary"]
    bm_roof = buckets["shiooto_train_roof"]
    bm_acc = buckets["shiooto_train_accent"]
    bm_dark = buckets["shiooto_train_dark"]
    bm_win = buckets["shiooto_train_window"]

    # 1. 正面双联观景前窗（完全贴平 y = ±0.346 前平面）
    add_box(bm_dark, (0.174, 0.018, 0.104), (0.0, y_sign * 0.345, 0.310))
    add_box(bm_win, (0.158, 0.022, 0.088), (0.0, y_sign * 0.347, 0.310))
    # 细立中柱 + 上沿横框条（昭和木框韵味）
    add_box(bm_sec, (0.012, 0.026, 0.094), (0.0, y_sign * 0.348, 0.310))
    add_box(bm_sec, (0.162, 0.025, 0.008), (0.0, y_sign * 0.348, 0.338))
    # 窗台下精致木/黄铜小窗台棱线
    add_box(bm_acc, (0.184, 0.022, 0.009), (0.0, y_sign * 0.349, 0.256))

    # 2. 左右 45° 折角斜窗（严格与 8 点倒角切面平行，角度 exact ±47°）
    for sx in (-1.0, 1.0):
        ang_z = -sx * y_sign * 0.82
        add_box(
            bm_dark, (0.056, 0.018, 0.100),
            (sx * 0.130, y_sign * 0.316, 0.310), rot_euler=(0.0, 0.0, ang_z),
        )
        add_box(
            bm_win, (0.044, 0.022, 0.084),
            (sx * 0.132, y_sign * 0.318, 0.310), rot_euler=(0.0, 0.0, ang_z),
        )
        # 外露折角角柱（连接窗下腰线与屋檐，极具手造木构节奏感）
        add_box(
            bm_dark, (0.014, 0.014, 0.134),
            (sx * 0.102, y_sign * 0.344, 0.308),
        )

    # 3. 折角三段挑檐遮阳眉（平直出挑 + 两侧 45° 折翼，呼应车站出檐）
    add_box(
        bm_roof, (0.214, 0.044, 0.014),
        (0.0, y_sign * 0.354, 0.376), rot_euler=(y_sign * -0.16, 0.0, 0.0),
    )
    for sx in (-1.0, 1.0):
        add_box(
            bm_roof, (0.068, 0.036, 0.013),
            (sx * 0.132, y_sign * 0.326, 0.376),
            rot_euler=(y_sign * -0.10, sx * 0.10, -sx * y_sign * 0.82),
        )
    # 檐下迷你行先灯箱
    add_box(bm_dark, (0.096, 0.016, 0.020), (0.0, y_sign * 0.353, 0.365))

    # 4. 利落折角黄铜铭牌（菱形/六角铭牌 + 细长翼条，精致复古）
    add_box(
        bm_acc, (0.030, 0.012, 0.022),
        (0.0, y_sign * 0.355, 0.228),
    )
    add_box(
        bm_acc, (0.118, 0.010, 0.009),
        (0.0, y_sign * 0.353, 0.228),
    )

    # 5. 八角复古黄铜独眼头灯罩（精准包裹 Three.js 头灯球 (0, 0.17, ±0.365)）
    add_frustum(
        bm_acc, 0.036, 0.041, 0.030,
        (0.0, y_sign * 0.355, 0.170),
        segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
    )
    add_frustum(
        bm_dark, 0.029, 0.029, 0.008,
        (0.0, y_sign * 0.368, 0.170),
        segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
    )
    # 头灯小折檐遮光罩
    add_box(
        bm_acc, (0.052, 0.022, 0.008),
        (0.0, y_sign * 0.364, 0.203), rot_euler=(y_sign * -0.14, 0.0, 0.0),
    )

    # 6. 双侧八角小巧尾灯座（对齐 Three.js 双红尾灯 (±0.105, 0.145, ±0.364)）
    for sx in (-0.105, 0.105):
        add_frustum(
            bm_acc, 0.017, 0.019, 0.020,
            (sx, y_sign * 0.348, 0.145),
            segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
        )

    # 7. 前下防撞横梁 + 竖栅排障板 + 紧锁车钩
    add_box(bm_dark, (0.244, 0.034, 0.036), (0.0, y_sign * 0.352, 0.082))
    add_box(bm_pri, (0.256, 0.022, 0.022), (0.0, y_sign * 0.350, 0.104))
    # 排障下栅条（经典有轨电车质感）
    for gx in (-0.075, -0.045, 0.045, 0.075):
        add_box(bm_dark, (0.009, 0.014, 0.030), (gx, y_sign * 0.354, 0.052))
    add_box(bm_dark, (0.046, 0.044, 0.022), (0.0, y_sign * 0.372, 0.068))

    # 8. 车顶前缘双细长方口黄铜海风哨
    for sx in (-0.050, 0.050):
        add_frustum(
            bm_acc, 0.006, 0.010, 0.030,
            (sx, y_sign * 0.270, 0.422),
            segs=6, rot_euler=(y_sign * math.pi * 0.5, 0.0, 0.0),
        )


def _add_gangway_rear(buckets: dict[str, bmesh.types.BMesh]) -> None:
    """双节编组后端（+Y 侧）：折棚贯通道 + 端面联络窗 + 车钩"""
    bm_dark = buckets["shiooto_train_dark"]
    bm_win = buckets["shiooto_train_window"]
    for i, gy in enumerate((0.356, 0.369, 0.382)):
        w = 0.172 if i % 2 == 0 else 0.158
        h = 0.244 if i % 2 == 0 else 0.230
        add_box(bm_dark, (w, 0.011, h), (0.0, gy, 0.238))
    for sx in (-0.118, 0.118):
        add_box(bm_dark, (0.046, 0.014, 0.088), (sx, 0.346, 0.305))
        add_box(bm_win, (0.034, 0.018, 0.072), (sx, 0.348, 0.305))
    add_box(bm_dark, (0.050, 0.050, 0.022), (0.0, 0.376, 0.068))


def _add_pantograph(
    panto_buckets: dict[str, bmesh.types.BMesh],
    y_center: float,
    z_base: float,
    single_arm: bool = True,
) -> None:
    """精致受电弓（独立 Pantograph_* 网格，蒸汽客厢自动隐藏；总高严格 <= 0.528）"""
    bm_dark = panto_buckets["Pantograph_Frame"]
    bm_acc = panto_buckets["Pantograph_Bow"]
    bm_ins = panto_buckets["Pantograph_Insulator"]

    add_box(bm_dark, (0.130, 0.120, 0.012), (0.0, y_center, z_base + 0.014))
    for ix in (-0.050, 0.050):
        for iy in (-0.046, 0.046):
            add_frustum(bm_ins, 0.010, 0.008, 0.018, (ix, y_center + iy, z_base + 0.007), segs=6)

    if single_arm:
        add_box(
            bm_dark, (0.014, 0.078, 0.010),
            (0.0, y_center - 0.020, z_base + 0.040), rot_euler=(0.66, 0.0, 0.0),
        )
        for sx in (-0.036, 0.036):
            add_box(
                bm_dark, (0.009, 0.082, 0.009),
                (sx, y_center - 0.016, z_base + 0.076), rot_euler=(-0.56, 0.0, 0.0),
            )
        add_box(bm_dark, (0.088, 0.010, 0.010), (0.0, y_center - 0.048, z_base + 0.061))
        top_y = y_center + 0.012
        top_z = z_base + 0.098
    else:
        for sx in (-0.042, 0.042):
            for sy_dir in (-1.0, 1.0):
                add_box(
                    bm_dark, (0.008, 0.048, 0.008),
                    (sx, y_center + sy_dir * 0.018, z_base + 0.030),
                    rot_euler=(sy_dir * -0.68, 0.0, 0.0),
                )
                add_box(
                    bm_dark, (0.008, 0.048, 0.008),
                    (sx, y_center + sy_dir * 0.018, z_base + 0.056),
                    rot_euler=(sy_dir * 0.68, 0.0, 0.0),
                )
        top_y = y_center
        top_z = z_base + 0.072

    for dy in (-0.013, 0.013):
        add_box(bm_acc, (0.190, 0.008, 0.007), (0.0, top_y + dy, top_z))
        for sx in (-1.0, 1.0):
            add_box(
                bm_acc, (0.024, 0.008, 0.006),
                (sx * 0.104, top_y + dy, top_z - 0.005),
                rot_euler=(0.0, sx * 0.45, 0.0),
            )


def _export_train_scene(
    scene_name: str,
    col_name: str,
    root_name: str,
    prefix: str,
    mesh_specs: list[tuple[str, bmesh.types.BMesh, str]],
    export_name: str,
    preview_name: str,
    smooth_keys: set[str],
    anchors: dict[str, tuple[float, float, float]] | None = None,
    preview_overrides: dict[str, tuple[tuple[float, float, float, float], float, float]] | None = None,
) -> dict:
    scene, col = prepare_clean_scene(scene_name, col_name)

    mat_cache: dict[str, bpy.types.Material] = {}
    for _, bm, mat_key in mesh_specs:
        if len(bm.verts) == 0:
            continue
        if mat_key not in mat_cache:
            mat = get_or_create_material(mat_key)
            if preview_overrides and mat_key in preview_overrides:
                rgba, rough, emit = preview_overrides[mat_key]
                bsdf = mat.node_tree.nodes.get("Principled BSDF")
                if bsdf:
                    lin = tuple(
                        c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
                        for c in rgba[:3]
                    ) + (1.0,)
                    bsdf.inputs["Base Color"].default_value = lin
                    bsdf.inputs["Roughness"].default_value = rough
                    if emit > 0 and "Emission Strength" in bsdf.inputs:
                        bsdf.inputs["Emission Color"].default_value = lin
                        bsdf.inputs["Emission Strength"].default_value = emit
            mat_cache[mat_key] = mat

    root = bpy.data.objects.new(root_name, None)
    col.objects.link(root)

    total_tris = 0
    created_meshes = []
    for obj_name, bm, mat_key in mesh_specs:
        if len(bm.verts) == 0:
            bm.free()
            continue
        obj = link_mesh(
            col,
            obj_name,
            bm,
            mat_cache[mat_key],
            smooth_creased=(mat_key in smooth_keys),
            planar_uv_front=False,
        )
        obj.parent = root
        tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
        total_tris += tris
        created_meshes.append((obj.name, mat_key, tris))

    if anchors:
        for aname, aloc in anchors.items():
            emp = bpy.data.objects.new(aname, None)
            emp.empty_display_type = "SPHERE"
            emp.empty_display_size = 0.04
            emp.location = aloc
            emp.parent = root
            col.objects.link(emp)

    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    for obj in col.objects:
        if obj.type != "MESH":
            continue
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)

    export_path = MODELS_DIR / export_name
    export_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.view_layer.update()
    col_names = {o.name for o in col.objects}
    for obj in scene.objects:
        obj.select_set(obj.name in col_names)
    bpy.context.view_layer.objects.active = root

    bpy.ops.export_scene.gltf(
        filepath=str(export_path),
        export_format="GLB",
        use_selection=True,
        use_active_scene=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
    )

    cam_data = bpy.data.cameras.new(f"{prefix}_Cam")
    cam_data.lens = 58.0
    cam_obj = bpy.data.objects.new(f"{prefix}_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    cp = Vector((0.88, -1.12, 0.54))
    ct = Vector((0.0, -0.02, 0.23))
    cam_obj.location = cp
    cam_obj.rotation_euler = (ct - cp).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    key_data = bpy.data.lights.new(f"{prefix}_Key", type="SUN")
    key_data.energy = 3.2
    key_data.color = (1.0, 0.96, 0.88)
    key_obj = bpy.data.objects.new(f"{prefix}_Key", key_data)
    key_obj.rotation_euler = (math.radians(48), math.radians(16), math.radians(-42))
    scene.collection.objects.link(key_obj)

    fill_data = bpy.data.lights.new(f"{prefix}_Fill", type="AREA")
    fill_data.energy = 26.0
    fill_data.color = (0.82, 0.91, 1.0)
    fill_data.size = 2.0
    fill_obj = bpy.data.objects.new(f"{prefix}_Fill", fill_data)
    fill_obj.location = (-1.2, -0.8, 1.0)
    fill_obj.rotation_euler = (ct - fill_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill_obj)

    world = bpy.data.worlds.new(f"{prefix}_World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.78, 0.87, 0.94, 1.0)
        bg.inputs[1].default_value = 0.95
    scene.world = world

    bm_floor = bmesh.new()
    add_box(bm_floor, (1.1, 1.2, 0.04), (0.0, 0.0, -0.02))
    link_mesh(scene.collection, f"{prefix}_PreviewFloor", bm_floor, get_or_create_material("shiooto_roadStone"))
    bm_rail = bmesh.new()
    for rx in (-0.118, 0.118):
        add_box(bm_rail, (0.014, 1.1, 0.012), (rx, 0.0, 0.004))
    link_mesh(scene.collection, f"{prefix}_PreviewRail", bm_rail, get_or_create_material("shiooto_catenaryPole"))

    scene.render.engine = (
        "BLENDER_EEVEE_NEXT"
        if "BLENDER_EEVEE_NEXT" in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items
        else "BLENDER_EEVEE"
    )
    scene.render.resolution_x = 960
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    preview_path = TMP_DIR / preview_name
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(preview_path)
    bpy.ops.render.render(write_still=True)

    return {
        "glb_path": str(export_path),
        "glb_bytes": export_path.stat().st_size,
        "preview_path": str(preview_path),
        "total_tris": total_tris,
        "meshes": created_meshes,
        "bbox_min": [round(min_v.x, 4), round(min_v.y, 4), round(min_v.z, 4)],
        "bbox_max": [round(max_v.x, 4), round(max_v.y, 4), round(max_v.z, 4)],
    }


def build_coastal_tram(dual_cab: bool = False) -> dict:
    """建造原创「潮音号」折角木韵采光天窗海滨电车"""
    buckets = _make_buckets([
        "shiooto_train_primary",
        "shiooto_train_secondary",
        "shiooto_train_roof",
        "shiooto_train_accent",
        "shiooto_train_dark",
        "shiooto_train_wheel",
        "shiooto_train_window",
    ])
    panto_buckets = {
        "Pantograph_Frame": bmesh.new(),
        "Pantograph_Bow": bmesh.new(),
        "Pantograph_Insulator": bmesh.new(),
    }

    bm_pri = buckets["shiooto_train_primary"]
    bm_sec = buckets["shiooto_train_secondary"]
    bm_roof = buckets["shiooto_train_roof"]
    bm_acc = buckets["shiooto_train_accent"]
    bm_dark = buckets["shiooto_train_dark"]
    bm_wheel = buckets["shiooto_train_wheel"]
    bm_win = buckets["shiooto_train_window"]

    # 1. 底盘、储气筒与双转向架
    add_box(bm_dark, (0.275, 0.64, 0.034), (0.0, 0.0, 0.074))
    for sx in (-0.105, 0.105):
        add_frustum(
            bm_dark, 0.017, 0.017, 0.12, (sx, 0.0, 0.062),
            segs=8, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
    _add_bogie(bm_dark, bm_wheel, -0.205)
    _add_bogie(bm_dark, bm_wheel, 0.205)

    # 2. 利落折角八边形车体（大正/昭和木造电车韵味：清晰立面 + 45° 斜切车角 + 精致腰线台阶）
    cb = 0.048 if dual_cab else 0.012
    yb_hull = 0.348 if dual_cab else 0.346

    # 下裙暗边与阶梯收口
    _add_chamfered_prism_hull(bm_dark, [
        (0.084, 0.158, -0.346, yb_hull - 0.002, 0.046, cb),
        (0.102, 0.164, -0.348, yb_hull, 0.048, cb),
    ])
    # 下半主色木质涂装围板（垂直立面，扎实干脆）
    _add_chamfered_prism_hull(bm_pri, [
        (0.100, 0.165, -0.349, yb_hull, 0.048, cb),
        (0.226, 0.165, -0.349, yb_hull, 0.048, cb),
    ])
    # 外凸阶梯腰线饰条（双层台阶感：下细暗线 + 主黄铜/金带）
    _add_chamfered_prism_hull(bm_acc, [
        (0.223, 0.170, -0.352, yb_hull + 0.003, 0.049, cb),
        (0.244, 0.170, -0.352, yb_hull + 0.003, 0.049, cb),
    ])
    # 上半奶油色车厢（略微内退 4mm 形成真实阶梯腰台，直挺有建筑感）
    _add_chamfered_prism_hull(bm_sec, [
        (0.242, 0.161, -0.345, yb_hull - 0.002, 0.048, cb),
        (0.376, 0.160, -0.344, yb_hull - 0.003, 0.048, cb),
    ])

    # 3. 侧面宽景木格窗 + 立体窗台 + 车侧木构竖肋（呼应昭和车站外露木柱）
    win_ys = (-0.192, 0.0, 0.192) if dual_cab else (-0.192, 0.012, 0.212)
    for wy in win_ys:
        w_len = 0.140 if abs(wy) < 0.05 else 0.128
        add_box(bm_dark, (0.328, w_len + 0.016, 0.104), (0.0, wy, 0.308))
        add_box(bm_win, (0.334, w_len, 0.088), (0.0, wy, 0.308))
        # 上缘细横棂 + 中柱（昭和经典「田」字上气窗感）
        add_box(bm_sec, (0.337, w_len + 0.004, 0.008), (0.0, wy, 0.335))
        add_box(bm_sec, (0.337, 0.011, 0.092), (0.0, wy, 0.308))
        # 外凸立体窗台
        add_box(bm_acc, (0.338, w_len + 0.014, 0.009), (0.0, wy, 0.256))

    # 车门立缝 + 下裙立柱木肋（轻描淡写刻出厢板节律）
    door_ys = (-0.098, 0.098) if dual_cab else (-0.094, 0.114)
    for dy in door_ys:
        add_box(bm_dark, (0.335, 0.009, 0.268), (0.0, dy, 0.236))
        # 车门下方微凸脚踏板
        add_box(bm_dark, (0.346, 0.058, 0.010), (0.0, dy, 0.082))

    # 4. 利落折面出挑屋顶（3 折斜坡屋面 + 清晰出檐雨槽，绝非软塌圆包）
    # 屋顶檐口下沿外挑 8mm，产生与小车站同款利落屋檐阴影！
    _add_chamfered_prism_hull(bm_roof, [
        (0.372, 0.171, -0.352, yb_hull + 0.004, 0.050, cb),
        (0.384, 0.168, -0.349, yb_hull + 0.001, 0.050, cb),
        (0.408, 0.122, -0.320, yb_hull - 0.020, 0.044, cb),
        (0.415, 0.072, -0.296, yb_hull - 0.036, 0.032, cb),
    ])
    for sx in (-0.168, 0.168):
        add_box(bm_dark, (0.010, 0.60, 0.010), (sx, 0.0, 0.374))

    # 标志性「折角挑檐采光天窗顶 (Clerestory)」—— 利落平板檐口 + 小立柱格栅 + 发光天窗
    cl_yf = -0.214 if dual_cab else -0.218
    cl_yb = 0.214 if dual_cab else 0.114
    cl_mid = (cl_yf + cl_yb) * 0.5
    cl_len = cl_yb - cl_yf
    add_box(bm_sec, (0.146, cl_len, 0.036), (0.0, cl_mid, 0.427))
    cl_span = cl_len - 0.036
    add_box(bm_win, (0.152, cl_span, 0.018), (0.0, cl_mid, 0.429))
    n_ribs = 5 if dual_cab else 4
    for i in range(n_ribs):
        ry = cl_yf + 0.042 + (i / max(1, n_ribs - 1)) * (cl_span - 0.042)
        add_box(bm_dark, (0.156, 0.008, 0.024), (0.0, ry, 0.429))
    # 天窗前后小端窗
    add_box(bm_win, (0.104, cl_len + 0.006, 0.016), (0.0, cl_mid, 0.429))
    # 利落折面出挑天窗小檐顶（与日式建筑重檐屋顶形成韵律呼应！）
    _add_chamfered_prism_hull(bm_roof, [
        (0.443, 0.094, cl_yf - 0.020, cl_yb + 0.020, 0.018, 0.018),
        (0.451, 0.088, cl_yf - 0.016, cl_yb + 0.016, 0.016, 0.016),
        (0.460, 0.044, cl_yf - 0.004, cl_yb + 0.004, 0.010, 0.010),
    ])

    # 5. 前端折角观景鼻 & 后端
    _add_cab_nose_details(buckets, -1.0)
    if dual_cab:
        _add_cab_nose_details(buckets, 1.0)
        _add_pantograph(panto_buckets, 0.0, 0.456, single_arm=False)
    else:
        _add_gangway_rear(buckets)
        _add_pantograph(panto_buckets, 0.228, 0.414, single_arm=True)

    mesh_specs = [
        (f"{'TramSingle' if dual_cab else 'TramCar'}_{k.replace('shiooto_', '')}", bm, k)
        for k, bm in buckets.items()
    ]
    mesh_specs.extend([
        ("Pantograph_Frame", panto_buckets["Pantograph_Frame"], "shiooto_train_dark"),
        ("Pantograph_Bow", panto_buckets["Pantograph_Bow"], "shiooto_train_accent"),
        ("Pantograph_Insulator", panto_buckets["Pantograph_Insulator"], "shiooto_train_insulator"),
    ])

    preview_overrides = None
    if dual_cab:
        preview_overrides = {
            "shiooto_train_primary": ((0.90, 0.58, 0.67, 1.0), 0.90, 0.0),
            "shiooto_train_secondary": ((1.00, 0.97, 0.97, 1.0), 0.92, 0.0),
            "shiooto_train_roof": ((0.52, 0.43, 0.47, 1.0), 0.92, 0.0),
            "shiooto_train_accent": ((0.94, 0.77, 0.43, 1.0), 0.80, 0.0),
        }

    return _export_train_scene(
        scene_name="Shiooto_TramSingle_Studio" if dual_cab else "Shiooto_TramCar_Studio",
        col_name="Shiooto_TramSingle" if dual_cab else "Shiooto_TramCar",
        root_name="TramSingleRoot" if dual_cab else "TramCarRoot",
        prefix="TramSingle" if dual_cab else "TramCar",
        mesh_specs=mesh_specs,
        export_name="train_tram_single.glb" if dual_cab else "train_tram_car.glb",
        preview_name="blender_train_single_preview.png" if dual_cab else "blender_train_car_preview.png",
        smooth_keys=TRAM_SMOOTH_KEYS,
        anchors={"HeadlightOrigin": (0.0, -0.365, 0.17)},
        preview_overrides=preview_overrides,
    )


def build_steam_loco() -> dict:
    """建造原创「夕阳复古蒸汽」窄轨海滨小蒸机（利落手造木构驾驶室 + 折面黄铜饰件）"""
    buckets = _make_buckets([
        "shiooto_train_primary",
        "shiooto_train_secondary",
        "shiooto_train_roof",
        "shiooto_train_accent",
        "shiooto_train_dark",
        "shiooto_train_wheel",
        "shiooto_train_window",
    ])
    bm_pri = buckets["shiooto_train_primary"]
    bm_sec = buckets["shiooto_train_secondary"]
    bm_roof = buckets["shiooto_train_roof"]
    bm_acc = buckets["shiooto_train_accent"]
    bm_dark = buckets["shiooto_train_dark"]
    bm_wheel = buckets["shiooto_train_wheel"]
    bm_win = buckets["shiooto_train_window"]

    # 1. 铁制主车架 + 红铜走台板 + 斜栅排障牛栏
    add_box(bm_dark, (0.26, 0.66, 0.056), (0.0, 0.0, 0.088))
    add_box(bm_pri, (0.315, 0.67, 0.018), (0.0, 0.0, 0.118))
    add_box(bm_dark, (0.26, 0.042, 0.044), (0.0, -0.340, 0.088))
    for sx in (-1.0, 1.0):
        add_box(
            bm_dark, (0.145, 0.022, 0.056),
            (sx * 0.062, -0.358, 0.046), rot_euler=(0.35, 0.0, sx * -0.36),
        )
    for y_end in (-0.368, 0.365):
        add_box(bm_dark, (0.052, 0.046, 0.026), (0.0, y_end, 0.072))
    for sx in (-0.105, 0.105):
        add_frustum(
            bm_acc, 0.019, 0.019, 0.024, (sx, -0.352, 0.095),
            segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
        )

    # 2. 两对大动轮 + 前后小轮 + 汽缸与黄铜联动导杆
    for dy in (-0.155, 0.025):
        add_frustum(
            bm_dark, 0.012, 0.012, 0.26, (0.0, dy, 0.066),
            segs=6, rot_euler=(0.0, math.pi * 0.5, 0.0),
        )
        for sx in (-0.132, 0.132):
            add_frustum(
                bm_wheel, 0.066, 0.066, 0.022, (sx, dy, 0.066),
                segs=12, rot_euler=(0.0, math.pi * 0.5, 0.0),
            )
            add_frustum(
                bm_pri, 0.050, 0.050, 0.026, (sx, dy, 0.066),
                segs=12, rot_euler=(0.0, math.pi * 0.5, 0.0),
            )
            add_frustum(
                bm_acc, 0.016, 0.016, 0.032, (sx, dy, 0.066),
                segs=8, rot_euler=(0.0, math.pi * 0.5, 0.0),
            )
    for py in (-0.285, 0.215):
        for sx in (-0.128, 0.128):
            add_frustum(
                bm_wheel, 0.038, 0.038, 0.020, (sx, py, 0.038),
                segs=10, rot_euler=(0.0, math.pi * 0.5, 0.0),
            )
    for sx in (-0.146, 0.146):
        add_frustum(
            bm_sec, 0.036, 0.036, 0.115, (sx, -0.255, 0.088),
            segs=10, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
        add_box(bm_acc, (0.012, 0.275, 0.016), (sx * 1.03, -0.105, 0.066))

    # 3. 卧式圆筒锅炉 + 利落折面烟箱盖 + 3 道黄铜箍环 + 阶梯黄铜蒸汽包 + 郁金香大烟囱
    add_frustum(
        bm_sec, 0.124, 0.124, 0.42, (0.0, -0.115, 0.228),
        segs=16, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    # 利落斜面烟箱盖（12 边平直切面）
    add_frustum(
        bm_dark, 0.120, 0.102, 0.028, (0.0, -0.332, 0.228),
        segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    for by in (-0.255, -0.115, 0.018):
        add_frustum(
            bm_acc, 0.130, 0.130, 0.018, (0.0, by, 0.228),
            segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
    for sx in (-0.134, 0.134):
        add_frustum(
            bm_acc, 0.006, 0.006, 0.36, (sx, -0.10, 0.268),
            segs=6, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
    for sx in (-0.122, 0.122):
        add_box(bm_pri, (0.056, 0.22, 0.115), (sx, -0.02, 0.180))

    # 八角黄铜头灯罩（对齐 Three.js 蒸汽头灯 (0, 0.25, +0.365)）
    add_frustum(
        bm_acc, 0.040, 0.044, 0.036, (0.0, -0.354, 0.250),
        segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
    )
    add_frustum(
        bm_dark, 0.032, 0.032, 0.008, (0.0, -0.369, 0.250),
        segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
    )
    add_box(bm_dark, (0.056, 0.034, 0.020), (0.0, -0.348, 0.204))

    # 标志性郁金香喇叭口大烟囱（10 边折面更有手作金属韵味，精确对齐 (0, -0.24, 0.475)）
    add_frustum(bm_dark, 0.046, 0.034, 0.095, (0.0, -0.240, 0.365), segs=10)
    add_frustum(bm_dark, 0.034, 0.056, 0.068, (0.0, -0.240, 0.438), segs=10)
    add_frustum(bm_acc, 0.058, 0.058, 0.014, (0.0, -0.240, 0.467), segs=10)
    add_frustum(bm_dark, 0.042, 0.042, 0.006, (0.0, -0.240, 0.473), segs=10)

    # 折面黄铜蒸汽包（底座环 + 10 边筒 + 阶梯顶盖，告别圆球塑料感）
    add_frustum(bm_acc, 0.058, 0.052, 0.016, (0.0, -0.065, 0.336), segs=10)
    add_frustum(bm_acc, 0.050, 0.046, 0.056, (0.0, -0.065, 0.368), segs=10)
    add_frustum(bm_acc, 0.046, 0.028, 0.026, (0.0, -0.065, 0.408), segs=10)
    for sx in (-0.028, 0.028):
        add_frustum(bm_acc, 0.008, 0.009, 0.062, (sx, 0.042, 0.366), segs=6)

    # 4. 红铜手造木构驾驶室（外露暗木角柱 + 立体窗框 + 利落三折挑檐顶）
    add_box(bm_pri, (0.312, 0.255, 0.285), (0.0, 0.215, 0.258))
    add_box(bm_acc, (0.320, 0.262, 0.016), (0.0, 0.215, 0.228))
    # 四角外露暗炭角柱（与车站同款木构节奏）
    for sx in (-0.154, 0.154):
        for sy in (0.090, 0.340):
            add_box(bm_dark, (0.018, 0.018, 0.288), (sx, sy, 0.258))
    add_box(bm_dark, (0.318, 0.148, 0.108), (0.0, 0.215, 0.318))
    add_box(bm_win, (0.324, 0.132, 0.092), (0.0, 0.215, 0.318))
    add_box(bm_pri, (0.327, 0.012, 0.096), (0.0, 0.215, 0.318))
    for sx in (-0.092, 0.092):
        add_frustum(
            bm_acc, 0.036, 0.036, 0.018, (sx, 0.086, 0.338),
            segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
        )
        add_frustum(
            bm_win, 0.026, 0.026, 0.022, (sx, 0.085, 0.338),
            segs=8, rot_euler=(math.pi * 0.5, math.pi / 8.0, 0.0),
        )
    add_box(bm_dark, (0.14, 0.014, 0.095), (0.0, 0.344, 0.318))
    add_box(bm_win, (0.12, 0.018, 0.078), (0.0, 0.346, 0.318))

    # 利落折面出挑驾驶室屋顶 + 迷你木格屋顶采光帽
    _add_chamfered_prism_hull(bm_roof, [
        (0.396, 0.180, 0.062, 0.370, 0.014, 0.014),
        (0.408, 0.174, 0.066, 0.366, 0.014, 0.014),
        (0.432, 0.118, 0.080, 0.354, 0.012, 0.012),
        (0.438, 0.062, 0.092, 0.344, 0.010, 0.010),
    ])
    add_box(bm_roof, (0.126, 0.116, 0.022), (0.0, 0.215, 0.445))

    mesh_specs = [
        (f"SteamLoco_{k.replace('shiooto_', '')}", bm, k)
        for k, bm in buckets.items()
    ]
    steam_preview = {
        "shiooto_train_primary": ((0.73, 0.27, 0.23, 1.0), 0.90, 0.0),
        "shiooto_train_secondary": ((0.22, 0.21, 0.21, 1.0), 0.90, 0.0),
        "shiooto_train_roof": ((0.29, 0.27, 0.25, 1.0), 0.92, 0.0),
        "shiooto_train_accent": ((0.85, 0.64, 0.29, 1.0), 0.80, 0.0),
    }
    return _export_train_scene(
        scene_name="Shiooto_SteamLoco_Studio",
        col_name="Shiooto_SteamLoco",
        root_name="SteamLocoRoot",
        prefix="SteamLoco",
        mesh_specs=mesh_specs,
        export_name="train_steam_loco.glb",
        preview_name="blender_train_steam_preview.png",
        smooth_keys=STEAM_SMOOTH_KEYS,
        anchors={
            "SmokeOrigin": (0.0, -0.240, 0.475),
            "HeadlightOrigin": (0.0, -0.365, 0.250),
        },
        preview_overrides=steam_preview,
    )


def build_all() -> dict:
    return {
        "train_tram_car": build_coastal_tram(dual_cab=False),
        "train_tram_single": build_coastal_tram(dual_cab=True),
        "train_steam_loco": build_steam_loco(),
    }


if __name__ == "__main__":
    print(build_all())
