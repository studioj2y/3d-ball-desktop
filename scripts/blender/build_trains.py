"""潮音电车箱 · P2 原创海滨电车与复古小蒸机 Blender 生成脚本 (v2 精雕版)

生成 3 套完全原创的高辨识度淡彩微缩车厢（去除江之电方盒特征）：
1. assets/models/train_tram_car.glb    — 双节对称海滨流线天窗电车（前端流线观景鼻 + 后端折棚贯通道 + 可选单臂受电弓）
2. assets/models/train_tram_single.glb — 单节双头海风观光电车（双端流线观景鼻 + 居中采光天窗 + 居中菱形受电弓）
3. assets/models/train_steam_loco.glb  — 夕阳复古海滨窄轨小蒸机（锥形烟箱 + 黄铜蒸汽包 + 郁金香大烟囱 + 联动导杆 + 拱窗木造驾驶室）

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

TRAIN_SMOOTH_KEYS = {
    "shiooto_train_primary",
    "shiooto_train_secondary",
    "shiooto_train_roof",
    "shiooto_train_accent",
    "shiooto_train_dark",
    "shiooto_train_wheel",
    "shiooto_train_insulator",
    "shiooto_train_window",
}


def _make_buckets(keys: list[str]) -> dict[str, bmesh.types.BMesh]:
    return {k: bmesh.new() for k in keys}


def _add_rounded_prism_hull(
    bm: bmesh.types.BMesh,
    sections: list[tuple],
) -> None:
    """沿 Z 高度放样带柔圆流线车头的闭合壳体。
    每个截面: (z, half_w, y_front, y_back, nose_round_front[, nose_round_back])
    """
    rings = []
    for sec in sections:
        if len(sec) == 5:
            z, hw, yf, yb, rf = sec
            rb = 0.016
        else:
            z, hw, yf, yb, rf, rb = sec
        rf_x = min(rf, hw * 0.55)
        rf_y = min(rf * 1.05, (yb - yf) * 0.22)
        rb_x = min(rb, hw * 0.55)
        rb_y = min(rb * 1.05, (yb - yf) * 0.22)
        # 温和克制的微凸车鼻，确保前灯与窗框紧贴车鼻绝不穿模
        nose_tip = rf_y * 0.12 if rf > 0.025 else 0.0
        back_tip = rb_y * 0.12 if rb > 0.025 else 0.0

        pts = [
            (-hw + rf_x, yf + rf_y * 0.12),
            (0.0, yf - nose_tip),
            (hw - rf_x, yf + rf_y * 0.12),
            (hw - rf_x * 0.24, yf + rf_y * 0.52),
            (hw, yf + rf_y),
            (hw, yb - rb_y),
            (hw - rb_x * 0.24, yb - rb_y * 0.52),
            (hw - rb_x, yb - rb_y * 0.12),
            (0.0, yb + back_tip),
            (-hw + rb_x, yb - rb_y * 0.12),
            (-hw + rb_x * 0.24, yb - rb_y * 0.52),
            (-hw, yb - rb_y),
            (-hw, yf + rf_y),
            (-hw + rf_x * 0.24, yf + rf_y * 0.52),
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
    """精致复古海滨电车转向架（车轮底面严格贴齐 Z=0.000）"""
    add_box(bm_dark, (0.21, 0.12, 0.038), (0.0, y_center, 0.056))
    for sx in (-0.106, 0.106):
        add_box(bm_dark, (0.020, 0.182, 0.030), (sx, y_center, 0.048))
        add_frustum(bm_dark, 0.013, 0.013, 0.032, (sx * 1.05, y_center, 0.049), segs=8)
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
    """给指定车端（y_sign = -1.0 为前端，+1.0 为双头车后端）添加原创观景鼻饰件：
    - 紧贴圆角的环景三片式前挡风玻璃 + 流线遮阳眉檐
    - 独立黄铜独眼头灯罩（包裹 Three.js 头灯球 (0, 0.17, ±0.365)）
    - 纤巧双腮尾灯框（包裹 Three.js 尾灯 (±0.105, 0.145, ±0.364)）
    - 贴合鼻面的潮音海浪黄铜小饰标 + 前裙防撞梁
    """
    bm_pri = buckets["shiooto_train_primary"]
    bm_sec = buckets["shiooto_train_secondary"]
    bm_roof = buckets["shiooto_train_roof"]
    bm_acc = buckets["shiooto_train_accent"]
    bm_dark = buckets["shiooto_train_dark"]
    bm_win = buckets["shiooto_train_window"]

    # 1. 紧贴弧形前鼻的三片式环景挡风窗
    # 中央宽窗（精确贴在 y ≈ 0.346 鼻面，不悬空）
    add_box(bm_dark, (0.172, 0.024, 0.104), (0.0, y_sign * 0.344, 0.312))
    add_box(bm_win, (0.156, 0.026, 0.088), (0.0, y_sign * 0.347, 0.312))
    # 细中柱
    add_box(bm_sec, (0.012, 0.030, 0.094), (0.0, y_sign * 0.348, 0.312))
    # 左右转角小窗（严格沿圆角切线贴合且略微外浮 0.006 彻底杜绝白壳穿角）
    for sx in (-1.0, 1.0):
        ang_z = -sx * y_sign * 0.66
        add_box(
            bm_dark, (0.056, 0.022, 0.100),
            (sx * 0.127, y_sign * 0.323, 0.312), rot_euler=(0.0, 0.0, ang_z),
        )
        add_box(
            bm_win, (0.044, 0.026, 0.084),
            (sx * 0.129, y_sign * 0.325, 0.312), rot_euler=(0.0, 0.0, ang_z),
        )

    # 2. 流线遮阳眉檐（紧贴前顶边缘）与迷你行先灯箱
    add_box(
        bm_roof, (0.248, 0.048, 0.016),
        (0.0, y_sign * 0.352, 0.376), rot_euler=(y_sign * -0.14, 0.0, 0.0),
    )
    add_box(bm_dark, (0.098, 0.018, 0.020), (0.0, y_sign * 0.354, 0.366))

    # 3. 紧贴鼻面的潮音号黄铜翼形小徽章（位于头灯上方、腰线下方，精致不突兀）
    add_frustum(
        bm_acc, 0.022, 0.018, 0.014,
        (0.0, y_sign * 0.358, 0.228),
        segs=10, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    for sx in (-1.0, 1.0):
        add_box(
            bm_acc, (0.056, 0.014, 0.011),
            (sx * 0.036, y_sign * 0.356, 0.226),
            rot_euler=(0.0, sx * -0.12, -sx * y_sign * 0.14),
        )

    # 4. 完整独立黄铜独眼头灯罩（稳稳凸出鼻面，居中包裹 Three.js 头灯球 (0, 0.17, ±0.365)）
    add_frustum(
        bm_acc, 0.038, 0.044, 0.032,
        (0.0, y_sign * 0.356, 0.170),
        segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    # 头灯内衬深色灯碗（避免任何车身绿面穿出）
    add_frustum(
        bm_dark, 0.032, 0.032, 0.008,
        (0.0, y_sign * 0.369, 0.170),
        segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    # 头灯上方小遮光帽檐
    add_box(
        bm_acc, (0.056, 0.024, 0.009),
        (0.0, y_sign * 0.365, 0.205), rot_euler=(y_sign * -0.15, 0.0, 0.0),
    )

    # 5. 双侧纤巧黄铜尾灯座（齐平车腮，对齐 Three.js 双红尾灯 (±0.105, 0.145, ±0.364)）
    for sx in (-0.105, 0.105):
        add_frustum(
            bm_acc, 0.018, 0.020, 0.020,
            (sx, y_sign * 0.348, 0.145),
            segs=10, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )

    # 6. 前下流线排障裙板 + 缓冲防撞梁 + 紧锁车钩
    add_box(bm_dark, (0.23, 0.034, 0.040), (0.0, y_sign * 0.352, 0.078))
    add_box(bm_pri, (0.255, 0.026, 0.028), (0.0, y_sign * 0.349, 0.102))
    add_box(bm_dark, (0.046, 0.044, 0.022), (0.0, y_sign * 0.372, 0.066))

    # 7. 车顶前缘双纤巧黄铜汽笛喇叭
    for sx in (-0.052, 0.052):
        add_frustum(
            bm_acc, 0.006, 0.012, 0.032,
            (sx, y_sign * 0.268, 0.420),
            segs=8, rot_euler=(y_sign * math.pi * 0.5, 0.0, 0.0),
        )


def _add_gangway_rear(buckets: dict[str, bmesh.types.BMesh]) -> None:
    """双节编组后端（+Y 侧）：手风琴折棚贯通道 + 端面联络窗 + 车钩"""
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
        # 低矮精巧菱形受电弓（坐于天窗顶 z=0.456 → 总高 0.528，与单臂齐平不撞隧道）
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
            smooth_creased=(mat_key in TRAIN_SMOOTH_KEYS),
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
    """建造原创「潮音号」流线天窗海滨电车（dual_cab=False 双节端车；True 单节双头观光车）"""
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

    # 1. 底盘与空气储气筒 + 双转向架
    add_box(bm_dark, (0.275, 0.64, 0.034), (0.0, 0.0, 0.074))
    for sx in (-0.105, 0.105):
        add_frustum(
            bm_dark, 0.017, 0.017, 0.12, (sx, 0.0, 0.062),
            segs=8, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
    _add_bogie(bm_dark, bm_wheel, -0.205)
    _add_bogie(bm_dark, bm_wheel, 0.205)

    # 2. 流线内收分层车体壳体
    rb = 0.052 if dual_cab else 0.016
    yb_hull = 0.348 if dual_cab else 0.346

    _add_rounded_prism_hull(bm_dark, [
        (0.084, 0.156, -0.346, yb_hull - 0.002, 0.050, rb),
        (0.104, 0.163, -0.349, yb_hull, 0.052, rb),
    ])
    _add_rounded_prism_hull(bm_pri, [
        (0.102, 0.164, -0.350, yb_hull, 0.052, rb),
        (0.165, 0.167, -0.352, yb_hull, 0.052, rb),
        (0.226, 0.165, -0.350, yb_hull, 0.052, rb),
    ])
    _add_rounded_prism_hull(bm_acc, [
        (0.223, 0.169, -0.353, yb_hull + 0.003, 0.052, rb),
        (0.244, 0.169, -0.352, yb_hull + 0.003, 0.052, rb),
    ])
    _add_rounded_prism_hull(bm_sec, [
        (0.242, 0.163, -0.348, yb_hull - 0.002, 0.052, rb),
        (0.315, 0.160, -0.345, yb_hull - 0.004, 0.054, rb),
        (0.376, 0.155, -0.340, yb_hull - 0.006, 0.056, rb),
    ])

    # 3. 侧面宽景观光窗 + 简洁暗色车门立缝（干净利落无杂线）
    win_ys = (-0.192, 0.0, 0.192) if dual_cab else (-0.192, 0.012, 0.212)
    for wy in win_ys:
        w_len = 0.140 if abs(wy) < 0.05 else 0.128
        add_box(bm_dark, (0.330, w_len + 0.016, 0.102), (0.0, wy, 0.308))
        add_box(bm_win, (0.336, w_len, 0.088), (0.0, wy, 0.308))
        # 上缘柔和横格栏 + 细中柱
        add_box(bm_sec, (0.339, w_len + 0.004, 0.008), (0.0, wy, 0.335))
        add_box(bm_sec, (0.339, 0.010, 0.092), (0.0, wy, 0.308))
        add_box(bm_acc, (0.336, w_len + 0.010, 0.007), (0.0, wy, 0.258))

    door_ys = (-0.098, 0.098) if dual_cab else (-0.094, 0.114)
    for dy in door_ys:
        add_box(bm_dark, (0.338, 0.007, 0.242), (0.0, dy, 0.226))

    # 4. 弧形流线主车顶 + 标志性「采光天窗双层弧顶 (Clerestory)」
    _add_rounded_prism_hull(bm_roof, [
        (0.374, 0.161, -0.344, yb_hull - 0.002, 0.058, rb),
        (0.396, 0.143, -0.330, yb_hull - 0.012, 0.060, rb),
        (0.412, 0.102, -0.308, yb_hull - 0.026, 0.054, rb),
    ])
    for sx in (-0.159, 0.159):
        add_box(bm_dark, (0.009, 0.60, 0.009), (sx, 0.0, 0.378))

    cl_yf = -0.212 if dual_cab else -0.218
    cl_yb = 0.212 if dual_cab else 0.114
    add_box(bm_sec, (0.146, cl_yb - cl_yf, 0.034), (0.0, (cl_yf + cl_yb) * 0.5, 0.425))
    cl_span = cl_yb - cl_yf - 0.040
    add_box(bm_win, (0.152, cl_span, 0.017), (0.0, (cl_yf + cl_yb) * 0.5, 0.428))
    n_ribs = 5 if dual_cab else 4
    for i in range(n_ribs):
        ry = cl_yf + 0.044 + (i / max(1, n_ribs - 1)) * (cl_span - 0.044)
        add_box(bm_dark, (0.156, 0.007, 0.020), (0.0, ry, 0.428))
    _add_rounded_prism_hull(bm_roof, [
        (0.440, 0.086, cl_yf - 0.016, cl_yb + 0.016, 0.024, 0.024),
        (0.451, 0.064, cl_yf - 0.008, cl_yb + 0.008, 0.020, 0.020),
        (0.457, 0.032, cl_yf, cl_yb, 0.014, 0.014),
    ])

    # 5. 前端观景鼻 & 后端
    _add_cab_nose_details(buckets, -1.0)
    if dual_cab:
        _add_cab_nose_details(buckets, 1.0)
        _add_pantograph(panto_buckets, 0.0, 0.454, single_arm=False)
    else:
        _add_gangway_rear(buckets)
        _add_pantograph(panto_buckets, 0.228, 0.412, single_arm=True)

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
            "shiooto_train_primary": ((0.90, 0.58, 0.67, 1.0), 0.72, 0.0),
            "shiooto_train_secondary": ((1.00, 0.97, 0.97, 1.0), 0.76, 0.0),
            "shiooto_train_roof": ((0.52, 0.43, 0.47, 1.0), 0.82, 0.0),
            "shiooto_train_accent": ((0.94, 0.77, 0.43, 1.0), 0.46, 0.0),
        }

    return _export_train_scene(
        scene_name="Shiooto_TramSingle_Studio" if dual_cab else "Shiooto_TramCar_Studio",
        col_name="Shiooto_TramSingle" if dual_cab else "Shiooto_TramCar",
        root_name="TramSingleRoot" if dual_cab else "TramCarRoot",
        prefix="TramSingle" if dual_cab else "TramCar",
        mesh_specs=mesh_specs,
        export_name="train_tram_single.glb" if dual_cab else "train_tram_car.glb",
        preview_name="blender_train_single_preview.png" if dual_cab else "blender_train_car_preview.png",
        anchors={"HeadlightOrigin": (0.0, -0.365, 0.17)},
        preview_overrides=preview_overrides,
    )


def build_steam_loco() -> dict:
    """建造原创「夕阳复古蒸汽」窄轨海滨小蒸机"""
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

    # 1. 铁制主车架 + 走台板 + 前排障牛栏 + 前后车钩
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
    # 前双低位缓冲灯底座（突出防撞梁前端，精准对齐蒸汽尾灯 (±0.105, 0.095, +0.356)）
    for sx in (-0.105, 0.105):
        add_frustum(
            bm_acc, 0.020, 0.020, 0.024, (sx, -0.352, 0.095),
            segs=8, rot_euler=(math.pi * 0.5, 0.0, 0.0),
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
                segs=14, rot_euler=(0.0, math.pi * 0.5, 0.0),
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

    # 3. 卧式圆筒锅炉 + 烟箱盖 + 3 道黄铜箍环 + 蒸汽包 + 郁金香大烟囱
    add_frustum(
        bm_sec, 0.124, 0.124, 0.42, (0.0, -0.115, 0.228),
        segs=16, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    add_sphere(bm_dark, 0.118, (0.0, -0.322, 0.228), scale=(1.0, 0.24, 1.0), segs=14, rings=8)
    for by in (-0.255, -0.115, 0.018):
        add_frustum(
            bm_acc, 0.130, 0.130, 0.018, (0.0, by, 0.228),
            segs=16, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
    for sx in (-0.134, 0.134):
        add_frustum(
            bm_acc, 0.006, 0.006, 0.36, (sx, -0.10, 0.268),
            segs=6, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
    for sx in (-0.122, 0.122):
        add_box(bm_pri, (0.056, 0.22, 0.115), (sx, -0.02, 0.180))

    # 蒸汽头灯罩（清晰前凸于烟箱前端，对齐 Three.js 蒸汽头灯 (0, 0.25, +0.365)）
    add_frustum(
        bm_acc, 0.042, 0.046, 0.036, (0.0, -0.354, 0.250),
        segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    add_frustum(
        bm_dark, 0.034, 0.034, 0.008, (0.0, -0.369, 0.250),
        segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
    )
    add_box(bm_dark, (0.056, 0.034, 0.020), (0.0, -0.348, 0.204))

    # 标志性郁金香喇叭口大烟囱 + 深色中空烟口（精确对齐白烟发射口 (0, -0.24, 0.475)）
    add_frustum(bm_dark, 0.046, 0.034, 0.095, (0.0, -0.240, 0.365), segs=12)
    add_frustum(bm_dark, 0.034, 0.056, 0.068, (0.0, -0.240, 0.438), segs=12)
    add_frustum(bm_acc, 0.058, 0.058, 0.014, (0.0, -0.240, 0.467), segs=12)
    add_frustum(bm_dark, 0.042, 0.042, 0.006, (0.0, -0.240, 0.473), segs=12)

    # 圆润黄铜蒸汽包 + 汽笛管
    add_frustum(bm_acc, 0.054, 0.048, 0.065, (0.0, -0.065, 0.362), segs=14)
    add_sphere(bm_acc, 0.048, (0.0, -0.065, 0.394), scale=(1.0, 1.0, 0.72), segs=14, rings=8)
    for sx in (-0.028, 0.028):
        add_frustum(bm_acc, 0.008, 0.009, 0.062, (sx, 0.042, 0.366), segs=8)

    # 4. 红铜复古木造驾驶室
    add_box(bm_pri, (0.312, 0.255, 0.285), (0.0, 0.215, 0.258))
    add_box(bm_acc, (0.320, 0.262, 0.016), (0.0, 0.215, 0.228))
    add_box(bm_dark, (0.318, 0.148, 0.108), (0.0, 0.215, 0.318))
    add_box(bm_win, (0.324, 0.132, 0.092), (0.0, 0.215, 0.318))
    add_box(bm_pri, (0.327, 0.012, 0.096), (0.0, 0.215, 0.318))
    for sx in (-0.092, 0.092):
        add_frustum(
            bm_acc, 0.036, 0.036, 0.018, (sx, 0.086, 0.338),
            segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
        add_frustum(
            bm_win, 0.026, 0.026, 0.022, (sx, 0.085, 0.338),
            segs=12, rot_euler=(math.pi * 0.5, 0.0, 0.0),
        )
    add_box(bm_dark, (0.14, 0.014, 0.095), (0.0, 0.344, 0.318))
    add_box(bm_win, (0.12, 0.018, 0.078), (0.0, 0.346, 0.318))

    _add_rounded_prism_hull(bm_roof, [
        (0.398, 0.174, 0.068, 0.365, 0.024, 0.024),
        (0.422, 0.146, 0.078, 0.358, 0.022, 0.022),
        (0.436, 0.095, 0.090, 0.348, 0.018, 0.018),
    ])
    add_box(bm_roof, (0.12, 0.11, 0.022), (0.0, 0.215, 0.444))

    mesh_specs = [
        (f"SteamLoco_{k.replace('shiooto_', '')}", bm, k)
        for k, bm in buckets.items()
    ]
    steam_preview = {
        "shiooto_train_primary": ((0.73, 0.27, 0.23, 1.0), 0.72, 0.0),
        "shiooto_train_secondary": ((0.18, 0.20, 0.22, 1.0), 0.74, 0.0),
        "shiooto_train_roof": ((0.29, 0.27, 0.25, 1.0), 0.82, 0.0),
        "shiooto_train_accent": ((0.85, 0.64, 0.29, 1.0), 0.42, 0.0),
    }
    return _export_train_scene(
        scene_name="Shiooto_SteamLoco_Studio",
        col_name="Shiooto_SteamLoco",
        root_name="SteamLocoRoot",
        prefix="SteamLoco",
        mesh_specs=mesh_specs,
        export_name="train_steam_loco.glb",
        preview_name="blender_train_steam_preview.png",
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
