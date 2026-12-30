"""潮音电车箱 · P1 新增 3 套微缩装饰小件 Blender 生成脚本

严格遵守性能与美术规范：
1. 全部采用哑光折面昭和手造木构/石雕风格（100% 复用既有 shiooto_* 水彩材质）
2. 全部网格标记 `_NoCast`（0 额外阴影面，静态合批 +0 Draw Call）
3. 面数精悍：每套严格 <= 240 三角面

导出列表：
- assets/models/prop_corner_postbox.glb — 街角昭和圆筒红邮筒 + 绣球木花槽
- assets/models/prop_fishing_pier.glb   — 临海木质小钓台 + 红白救生圈与鱼箱
- assets/models/prop_hillside_jizo.glb  — 山道苔藓石地藏小龛 + 朱红围兜与供花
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
    add_icosphere_rock,
    get_or_create_material,
    link_mesh,
    prepare_clean_scene,
)


def _export_nocast_prop(
    scene_name: str,
    col_name: str,
    root_name: str,
    prefix: str,
    buckets: dict[str, bmesh.types.BMesh],
    export_name: str,
    preview_name: str,
    cam_pos: tuple[float, float, float] = (0.72, -0.95, 0.56),
    cam_target: tuple[float, float, float] = (0.0, 0.0, 0.14),
    cam_lens: float = 55.0,
) -> dict:
    scene, col = prepare_clean_scene(scene_name, col_name)
    root = bpy.data.objects.new(root_name, None)
    col.objects.link(root)

    objs = []
    total_tris = 0
    for mat_key, bm in buckets.items():
        if len(bm.faces) == 0:
            bm.free()
            continue
        mat = get_or_create_material(mat_key)
        short = mat_key.replace("shiooto_", "")
        # 全部 _NoCast 零阴影面
        obj = link_mesh(col, f"{prefix}_NoCast_{short}", bm, mat, smooth_creased=False)
        obj.parent = root
        objs.append(obj)
        total_tris += sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)

    bpy.context.view_layer.update()
    col_names = {o.name for o in col.objects}
    for obj in scene.objects:
        obj.select_set(obj.name in col_names)
    bpy.context.view_layer.objects.active = root

    out_glb = MODELS_DIR / export_name
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        use_selection=True,
        use_active_scene=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_lights=False,
        export_cameras=False,
    )

    # Studio preview render
    world = bpy.data.worlds.get("Shiooto_Prop_World") or bpy.data.worlds.new("Shiooto_Prop_World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.94, 0.90, 0.82, 1.0)
        bg.inputs[1].default_value = 0.55

    ld = bpy.data.lights.new(f"{prefix}_Sun", type="SUN")
    ld.energy = 2.6
    ld.color = (1.0, 0.96, 0.88)
    lo = bpy.data.objects.new(f"{prefix}_Sun", ld)
    lo.location = (2.0, -2.0, 3.0)
    lo.rotation_euler = (Vector((0, 0, 0)) - lo.location).to_track_quat("-Z", "Y").to_euler()
    col.objects.link(lo)

    cd = bpy.data.cameras.new(f"{prefix}_Cam")
    cd.lens = cam_lens
    co = bpy.data.objects.new(f"{prefix}_Cam", cd)
    co.location = Vector(cam_pos)
    co.rotation_euler = (Vector(cam_target) - co.location).to_track_quat("-Z", "Y").to_euler()
    col.objects.link(co)
    scene.camera = co

    for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            continue
    scene.render.resolution_x = 384
    scene.render.resolution_y = 384
    scene.render.image_settings.file_format = "PNG"
    preview_path = TMP_DIR / preview_name
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(preview_path)
    bpy.ops.render.render(write_still=True, scene=scene.name)

    return {
        "file": str(out_glb),
        "bytes": out_glb.stat().st_size,
        "tris": total_tris,
        "preview": str(preview_path),
    }


def _get_bm(buckets: dict[str, bmesh.types.BMesh], key: str) -> bmesh.types.BMesh:
    bm = buckets.get(key)
    if bm is None:
        bm = bmesh.new()
        buckets[key] = bm
    return bm


def build_corner_postbox() -> dict:
    """街角昭和圆筒红邮筒 + 绣球木花槽（<= 190 tris, 全 _NoCast）"""
    b: dict[str, bmesh.types.BMesh] = {}
    # 1. 石墩台座 + 昭和圆筒朱红邮筒
    px, py = -0.055, 0.0
    add_box(_get_bm(b, "shiooto_stone"), (0.10, 0.10, 0.028), (px, py, 0.014))
    add_frustum(_get_bm(b, "shiooto_charcoal"), 0.022, 0.026, 0.088, (px, py, 0.070), segs=8)
    add_frustum(_get_bm(b, "shiooto_vermilion"), 0.044, 0.044, 0.125, (px, py, 0.172), segs=8)
    # 邮筒斜檐顶盖与投递口遮雨檐
    add_frustum(_get_bm(b, "shiooto_vermilion"), 0.050, 0.032, 0.030, (px, py, 0.248), segs=8)
    add_box(_get_bm(b, "shiooto_vermilion"), (0.046, 0.026, 0.014), (px, py - 0.044, 0.214), (0.28, 0.0, 0.0))
    add_box(_get_bm(b, "shiooto_charcoal"), (0.038, 0.010, 0.010), (px, py - 0.043, 0.200))
    # 邮筒白色时刻小牌
    add_box(_get_bm(b, "shiooto_paperWhite"), (0.032, 0.008, 0.038), (px, py - 0.044, 0.155))

    # 2. 旁侧矮木花槽 + 绿叶 + 淡粉/晴蓝绣球花团
    fx, fy = 0.070, 0.008
    add_box(_get_bm(b, "shiooto_woodWarm"), (0.125, 0.090, 0.056), (fx, fy, 0.028))
    add_box(_get_bm(b, "shiooto_woodDark"), (0.135, 0.098, 0.012), (fx, fy, 0.058))
    add_icosphere_rock(_get_bm(b, "shiooto_shrub"), 1.0, (fx - 0.024, fy, 0.086), (0.042, 0.036, 0.032), subdiv=1)
    add_icosphere_rock(_get_bm(b, "shiooto_shrub"), 1.0, (fx + 0.026, fy + 0.005, 0.082), (0.040, 0.036, 0.030), subdiv=1)
    add_icosphere_rock(_get_bm(b, "shiooto_harborBlue"), 1.0, (fx - 0.026, fy - 0.010, 0.106), (0.026, 0.024, 0.024), subdiv=1)
    add_icosphere_rock(_get_bm(b, "shiooto_sakura1"), 1.0, (fx + 0.024, fy - 0.006, 0.102), (0.025, 0.024, 0.022), subdiv=1)

    return _export_nocast_prop(
        "Shiooto_Prop_Postbox",
        "PropPostbox_Col",
        "CornerPostbox_Root",
        "Postbox",
        b,
        "prop_corner_postbox.glb",
        "blender_prop_postbox.png",
        cam_pos=(0.55, -0.78, 0.44),
        cam_target=(0.0, 0.0, 0.12),
    )


def build_fishing_pier() -> dict:
    """临海木质小钓台 + 红白救生圈 + 木鱼箱（<= 220 tris, 全 _NoCast）"""
    b: dict[str, bmesh.types.BMesh] = {}
    # 4 根浸泡海水的深木桩（从 Z=-0.06 伸到 Z=0.14）
    for sx in (-0.15, 0.15):
        for sy in (-0.17, 0.15):
            h = 0.22 if sy < 0 else 0.14
            add_frustum(_get_bm(b, "shiooto_woodDark"), 0.022, 0.020, h, (sx, sy, -0.06 + h * 0.5), segs=6)

    # 纵梁 + 5 块手造木栈板（沿 Y 方向向海延伸）
    for sx in (-0.12, 0.12):
        add_box(_get_bm(b, "shiooto_woodDark"), (0.030, 0.38, 0.022), (sx, -0.01, 0.056))
    for i in range(5):
        py = -0.17 + i * 0.082
        add_box(_get_bm(b, "shiooto_woodLight"), (0.36, 0.068, 0.018), (0.0, py, 0.074))

    # 栈台末端的矮木护桩与系缆绳环 + 挂在立柱上的红白救生圈（8 边简化环）
    add_frustum(_get_bm(b, "shiooto_harborBasket"), 0.028, 0.028, 0.016, (-0.15, -0.17, 0.115), segs=6)
    # 救生圈（立在右侧端柱，用 4 块简洁折面拼出红白相间救生环）
    rx, ry, rz = 0.175, -0.17, 0.105
    add_box(_get_bm(b, "shiooto_vermilion"), (0.018, 0.022, 0.044), (rx, ry - 0.028, rz))
    add_box(_get_bm(b, "shiooto_vermilion"), (0.018, 0.022, 0.044), (rx, ry + 0.028, rz))
    add_box(_get_bm(b, "shiooto_paperWhite"), (0.018, 0.046, 0.020), (rx, ry, rz + 0.028))
    add_box(_get_bm(b, "shiooto_paperWhite"), (0.018, 0.046, 0.020), (rx, ry, rz - 0.028))

    # 栈板上的蓝色渔获箱与竹鱼篓
    add_box(_get_bm(b, "shiooto_harborBlue"), (0.115, 0.082, 0.052), (-0.07, 0.05, 0.108), (0.0, 0.0, 0.14))
    add_frustum(_get_bm(b, "shiooto_harborBasket"), 0.032, 0.040, 0.054, (0.075, 0.07, 0.110), segs=6)

    return _export_nocast_prop(
        "Shiooto_Prop_Pier",
        "PropPier_Col",
        "FishingPier_Root",
        "Pier",
        b,
        "prop_fishing_pier.glb",
        "blender_prop_pier.png",
        cam_pos=(0.74, -0.92, 0.56),
        cam_target=(0.0, 0.0, 0.08),
    )


def build_hillside_jizo() -> dict:
    """山道苔藓石地藏小龛 + 小红围兜与供花（<= 190 tris, 全 _NoCast）"""
    b: dict[str, bmesh.types.BMesh] = {}
    # 1. 两层石座基台 + 苔藓角石
    add_box(_get_bm(b, "shiooto_stoneDark"), (0.20, 0.17, 0.034), (0.0, 0.0, 0.017))
    add_box(_get_bm(b, "shiooto_stone"), (0.155, 0.130, 0.030), (0.0, 0.0, 0.048))
    add_icosphere_rock(_get_bm(b, "shiooto_seaMoss"), 1.0, (-0.085, -0.052, 0.034), (0.028, 0.024, 0.018), subdiv=1)
    add_icosphere_rock(_get_bm(b, "shiooto_seaMoss"), 1.0, (0.082, 0.046, 0.036), (0.030, 0.024, 0.020), subdiv=1)

    # 2. 小石地藏身体、圆头与标志性朱红围兜
    add_frustum(_get_bm(b, "shiooto_stone"), 0.042, 0.034, 0.092, (0.0, 0.005, 0.108), segs=7)
    add_icosphere_rock(_get_bm(b, "shiooto_stone"), 1.0, (0.0, 0.005, 0.174), (0.036, 0.034, 0.036), subdiv=1)
    # 小红围兜（简洁折面贴于胸前）
    add_box(_get_bm(b, "shiooto_vermilion"), (0.056, 0.022, 0.042), (0.0, -0.028, 0.128), (0.18, 0.0, 0.0))

    # 3. 素木小庇檐亭架保护石像（2 根细木柱 + 切妻双坡小木顶）
    for sx in (-0.072, 0.072):
        add_box(_get_bm(b, "shiooto_woodDark"), (0.018, 0.018, 0.185), (sx, -0.005, 0.145))
    add_box(_get_bm(b, "shiooto_woodWarm"), (0.130, 0.155, 0.018), (-0.052, -0.002, 0.256), (0.0, -0.44, 0.0))
    add_box(_get_bm(b, "shiooto_woodWarm"), (0.130, 0.155, 0.018), (0.052, -0.002, 0.256), (0.0, 0.44, 0.0))
    add_box(_get_bm(b, "shiooto_woodDark"), (0.024, 0.165, 0.018), (0.0, -0.002, 0.282))

    # 4. 龛前石花筒与一朵小粉花
    add_frustum(_get_bm(b, "shiooto_stoneDark"), 0.014, 0.016, 0.036, (0.052, -0.055, 0.078), segs=6)
    add_icosphere_rock(_get_bm(b, "shiooto_sakura1"), 1.0, (0.052, -0.055, 0.104), (0.018, 0.018, 0.016), subdiv=1)

    return _export_nocast_prop(
        "Shiooto_Prop_Jizo",
        "PropJizo_Col",
        "HillsideJizo_Root",
        "Jizo",
        b,
        "prop_hillside_jizo.glb",
        "blender_prop_jizo.png",
        cam_pos=(0.56, -0.78, 0.46),
        cam_target=(0.0, 0.0, 0.14),
    )


def main() -> dict:
    return {
        "prop_corner_postbox": build_corner_postbox(),
        "prop_fishing_pier": build_fishing_pier(),
        "prop_hillside_jizo": build_hillside_jizo(),
    }


if __name__ == "__main__":
    result = main()
    print(result)
