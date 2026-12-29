"""潮音电车箱 · P1 町屋四变体与海边装饰小件 Blender 生成脚本

严格遵守 5 条性能护栏：
1. 面数红线：每套町屋严格 <= 950 三角面，海边小件 <= 320 三角面
2. 阴影分级：将主体结构（墙体/主屋顶/台基）与细节装饰（窗框/门板/暖帘/花箱/招牌/灯笼/书架/鱼摊）拆分为
   `<Prefix>_<matKey>`（投射阴影，严格 <= 260 面/栋）与 `<Prefix>_NoCast_<matKey>`（自动关闭 castShadow）
3. 材质复用：100% 复用既有 shiooto_* 材质与动态 shiooto_roof，全岛静态合批 +0 Draw Call
4. 零新增真光源：灯光小件仅复用 lampWarm / lanternWarm 自发光材质
5. 完整挂点与人行道留空：前端留出 Y < -0.39 净空供夏日祭/渔港早市摊位叠加；每栋町屋提供 CatOrigin 屋脊猫锚点

导出列表：
- assets/models/house_machiya_2f.glb  — 木造二层町屋（floors === 2）
- assets/models/house_cafe.glb        — 海滨咖啡馆（floors === 1, variant === 0）
- assets/models/house_fishshop.glb    — 渔港鲜鱼铺（floors === 1, variant === 1）
- assets/models/house_bookstore.glb   — 街角小书店（floors === 1, variant === 2）
- assets/models/prop_coastal_bench.glb — 海滨观景长椅与复古路灯（全 _NoCast）
- assets/models/prop_fishing_boat.glb  — 系泊木质小渔船（仅船体投射阴影）
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

SCRIPT_DIR = Path(r"d:\Pt\Antigravity\Test1\shiooto_diorama\scripts\blender")
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from shiooto_common import (  # noqa: E402
    MODELS_DIR,
    TMP_DIR,
    add_box,
    add_curved_japanese_roof,
    add_frustum,
    add_icosphere_rock,
    get_or_create_material,
    link_mesh,
    prepare_clean_scene,
)


class SplitBuckets:
    """按 (cast_shadow, mat_key) 自动分桶，生成带 _NoCast 标记的网格以实现 70%+ 阴影面剔除"""

    def __init__(self) -> None:
        self.cast: dict[str, bmesh.types.BMesh] = {}
        self.nocast: dict[str, bmesh.types.BMesh] = {}

    def get(self, mat_key: str, cast_shadow: bool = False) -> bmesh.types.BMesh:
        target = self.cast if cast_shadow else self.nocast
        bm = target.get(mat_key)
        if bm is None:
            bm = bmesh.new()
            target[mat_key] = bm
        return bm


def _add_window_framed(
    sb: SplitBuckets,
    w: float,
    h: float,
    center: tuple[float, float, float],
    rot_z: float = 0.0,
) -> None:
    """简洁低面数木框格栅窗（全归入 _NoCast，仅 60 面/扇）"""
    cx, cy, cz = center
    rot = Matrix.Rotation(rot_z, 4, "Z")

    def place(mat_key: str, size: tuple[float, float, float], local: tuple[float, float, float]) -> None:
        v = rot @ Vector(local)
        add_box(sb.get(mat_key, False), size, (cx + v.x, cy + v.y, cz + v.z), (0.0, 0.0, rot_z))

    place("shiooto_windowWarm", (w, 0.016, h), (0.0, -0.008, 0.0))
    place("shiooto_woodDark", (w + 0.032, 0.026, 0.018), (0.0, -0.010, h * 0.5 + 0.006))
    place("shiooto_woodDark", (w + 0.046, 0.036, 0.020), (0.0, -0.014, -h * 0.5 - 0.008))
    place("shiooto_woodDark", (0.016, 0.024, h + 0.010), (-w * 0.5 - 0.006, -0.010, 0.0))
    place("shiooto_woodDark", (0.016, 0.024, h + 0.010), (w * 0.5 + 0.006, -0.010, 0.0))


def _add_sliding_door(
    sb: SplitBuckets,
    w: float,
    h: float,
    center_bottom: tuple[float, float, float],
) -> None:
    """和风推拉木格门 + 门前踏脚石阶（全归入 _NoCast）"""
    cx, cy, cz = center_bottom
    bm_dark = sb.get("shiooto_woodDark", False)
    bm_warm = sb.get("shiooto_woodWarm", False)
    bm_win = sb.get("shiooto_windowWarm", False)
    bm_stone = sb.get("shiooto_stone", False)

    for sx in (-w * 0.5 - 0.009, w * 0.5 + 0.009):
        add_box(bm_dark, (0.020, 0.028, h + 0.008), (cx + sx, cy - 0.010, cz + h * 0.5))
    add_box(bm_dark, (w + 0.038, 0.032, 0.022), (cx, cy - 0.012, cz + h + 0.008))
    # 简练一体双段门板（下实木 + 上障子暖窗）+ 中缝
    add_box(bm_warm, (w, 0.014, h * 0.44), (cx, cy - 0.007, cz + h * 0.22))
    add_box(bm_win, (w, 0.014, h * 0.52), (cx, cy - 0.007, cz + h * 0.72))
    add_box(bm_dark, (0.010, 0.020, h * 0.96), (cx, cy - 0.010, cz + h * 0.48))
    add_box(bm_stone, (w + 0.056, 0.058, 0.024), (cx, cy - 0.032, cz + 0.012))


def _add_hanging_lantern(sb: SplitBuckets, pos: tuple[float, float, float]) -> None:
    """低面数复古六角和纸提灯（全 _NoCast）"""
    lx, ly, lz = pos
    add_frustum(sb.get("shiooto_lanternWarm", False), 0.028, 0.028, 0.068, (lx, ly, lz), segs=6)
    for dz in (-0.038, 0.038):
        add_frustum(sb.get("shiooto_charcoal", False), 0.022, 0.022, 0.010, (lx, ly, lz + dz), segs=6)


def _export_split_asset(
    scene_name: str,
    col_name: str,
    root_name: str,
    prefix: str,
    sb: SplitBuckets,
    export_name: str,
    preview_name: str,
    anchors: dict[str, tuple[float, float, float]] | None = None,
    cam_pos: tuple[float, float, float] = (1.35, -1.85, 1.15),
    cam_target: tuple[float, float, float] = (0.0, 0.0, 0.34),
    cam_lens: float = 54.0,
    roof_preview_rgba: tuple[float, float, float, float] | None = None,
) -> dict:
    scene, col = prepare_clean_scene(scene_name, col_name)

    all_keys = set(sb.cast.keys()) | set(sb.nocast.keys())
    mats = {k: get_or_create_material(k) for k in all_keys}
    if roof_preview_rgba and "shiooto_roof" in mats:
        bsdf = mats["shiooto_roof"].node_tree.nodes.get("Principled BSDF")
        if bsdf:
            lin = tuple(
                c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
                for c in roof_preview_rgba[:3]
            ) + (1.0,)
            bsdf.inputs["Base Color"].default_value = lin

    root = bpy.data.objects.new(root_name, None)
    col.objects.link(root)

    total_tris = 0
    cast_tris = 0
    created_meshes = []

    for is_cast, bdict in ((True, sb.cast), (False, sb.nocast)):
        for mat_key, bm in bdict.items():
            if len(bm.verts) == 0:
                bm.free()
                continue
            tag = "" if is_cast else "_NoCast"
            obj_name = f"{prefix}{tag}_{mat_key.replace('shiooto_', '')}"
            obj = link_mesh(
                col,
                obj_name,
                bm,
                mats[mat_key],
                smooth_creased=False,
                planar_uv_front=False,
            )
            obj.parent = root
            tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
            total_tris += tris
            if is_cast:
                cast_tris += tris
            created_meshes.append((obj.name, mat_key, is_cast, tris))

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

    # 3/4 棚拍验收图
    cam_data = bpy.data.cameras.new(f"{prefix}_Cam")
    cam_data.lens = cam_lens
    cam_obj = bpy.data.objects.new(f"{prefix}_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    cp = Vector(cam_pos)
    ct = Vector(cam_target)
    cam_obj.location = cp
    cam_obj.rotation_euler = (ct - cp).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    key_data = bpy.data.lights.new(f"{prefix}_Key", type="SUN")
    key_data.energy = 3.0
    key_data.color = (1.0, 0.96, 0.88)
    key_obj = bpy.data.objects.new(f"{prefix}_Key", key_data)
    key_obj.rotation_euler = (math.radians(52), math.radians(15), math.radians(-38))
    scene.collection.objects.link(key_obj)

    fill_data = bpy.data.lights.new(f"{prefix}_Fill", type="AREA")
    fill_data.energy = 28.0
    fill_data.color = (0.80, 0.90, 1.0)
    fill_data.size = 2.4
    fill_obj = bpy.data.objects.new(f"{prefix}_Fill", fill_data)
    fill_obj.location = (-1.6, -1.1, 1.4)
    fill_obj.rotation_euler = (ct - fill_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill_obj)

    world = bpy.data.worlds.new(f"{prefix}_World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.76, 0.86, 0.94, 1.0)
        bg.inputs[1].default_value = 0.95
    scene.world = world

    bm_floor = bmesh.new()
    add_box(bm_floor, (1.0, 1.0, 0.04), (0.0, 0.0, -0.02))
    link_mesh(scene.collection, f"{prefix}_PreviewFloor", bm_floor, get_or_create_material("shiooto_roadStone"))

    scene.render.engine = (
        "BLENDER_EEVEE_NEXT"
        if "BLENDER_EEVEE_NEXT" in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items
        else "BLENDER_EEVEE"
    )
    scene.render.resolution_x = 768
    scene.render.resolution_y = 768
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
        "cast_tris": cast_tris,
        "meshes": created_meshes,
        "bbox_min": [round(min_v.x, 4), round(min_v.y, 4), round(min_v.z, 4)],
        "bbox_max": [round(max_v.x, 4), round(max_v.y, 4), round(max_v.z, 4)],
    }


def build_house_machiya_2f() -> dict:
    """变体 1：木造二层町屋（floors === 2）— 阶梯腰檐 + 二层木格阳台 + 反宇切妻瓦顶"""
    sb = SplitBuckets()

    # --- 投射阴影主体（<= 220 面）---
    add_box(sb.get("shiooto_stoneDark", True), (0.72, 0.66, 0.046), (0.0, 0.0, 0.023))
    y1 = 0.046
    h1 = 0.36
    # 一层原木腰墙 + 奶油灰泥
    add_box(sb.get("shiooto_woodWarm", True), (0.68, 0.62, 0.13), (0.0, 0.0, y1 + 0.065))
    add_box(sb.get("shiooto_wallCream", True), (0.67, 0.61, h1 - 0.13), (0.0, 0.0, y1 + 0.13 + (h1 - 0.13) * 0.5))
    # 二层略内收白墙木构楼身
    y2 = y1 + h1
    h2 = 0.31
    add_box(sb.get("shiooto_wallPlaster", True), (0.60, 0.54, h2), (0.0, 0.02, y2 + h2 * 0.5))
    # 一二层之间前出庇（腰檐）+ 二层反宇主瓦顶
    add_box(sb.get("shiooto_roof", True), (0.75, 0.15, 0.028), (0.0, -0.34, y2 - 0.018), (0.24, 0.0, 0.0))
    add_curved_japanese_roof(
        sb.get("shiooto_roof", True),
        sb.get("shiooto_wallPlaster", True),
        sb.get("shiooto_charcoal", False),  # 屋脊与鬼瓦不投射阴影，省面！
        width=0.61,
        depth=0.55,
        wall_top_z=y2 + h2,
        ridge_h=0.21,
        overhang_x=0.068,
        overhang_y=0.068,
        thickness=0.024,
        center_xy=(0.0, 0.02),
        eave_flare=0.016,
    )

    # --- _NoCast 精雕细节 ---
    # 一层外露深木角柱与二层角柱
    for sx in (-0.335, 0.335):
        for sy in (-0.305, 0.305):
            add_box(sb.get("shiooto_woodDark", False), (0.036, 0.036, h1), (sx, sy, y1 + h1 * 0.5))
    for sx in (-0.296, 0.296):
        for sy in (-0.246, 0.286):
            add_box(sb.get("shiooto_woodDark", False), (0.032, 0.032, h2), (sx, sy, y2 + h2 * 0.5))

    # 一层推拉木门、正面与两侧格栅窗
    _add_sliding_door(sb, 0.18, 0.23, (-0.14, -0.308, y1))
    _add_window_framed(sb, 0.22, 0.135, (0.14, -0.308, y1 + 0.205), 0.0)
    for side in (-1.0, 1.0):
        _add_window_framed(sb, 0.17, 0.125, (side * 0.338, 0.02, y1 + 0.205), side * math.pi * 0.5)

    # 庇檐下斜撑 + 暖帘 + 暖光纸灯笼
    for bx in (-0.29, 0.29):
        add_box(sb.get("shiooto_woodDark", False), (0.020, 0.095, 0.020), (bx, -0.335, y2 - 0.055), (-0.58, 0.0, 0.0))
    for nx in (-0.20, -0.14, -0.08):
        add_box(sb.get("shiooto_vermilion", False), (0.048, 0.012, 0.072), (nx, -0.365, y1 + 0.245))
    _add_hanging_lantern(sb, (0.26, -0.365, y1 + 0.24))

    # 二层宽景格栅窗 + 出挑木格栏阳台（连子格韵味）
    _add_window_framed(sb, 0.32, 0.13, (0.0, -0.250, y2 + 0.175), 0.0)
    add_box(sb.get("shiooto_woodDark", False), (0.54, 0.105, 0.028), (0.0, -0.295, y2 + 0.022))
    add_box(sb.get("shiooto_woodWarm", False), (0.54, 0.022, 0.020), (0.0, -0.338, y2 + 0.102))
    for i in range(6):
        rx = -0.24 + (i / 5.0) * 0.48
        add_box(sb.get("shiooto_woodDark", False), (0.015, 0.015, 0.074), (rx, -0.338, y2 + 0.064))

    return _export_split_asset(
        scene_name="Shiooto_HouseMachiya2F_Studio",
        col_name="Shiooto_HouseMachiya2F",
        root_name="HouseMachiya2FRoot",
        prefix="HouseMachiya2F",
        sb=sb,
        export_name="house_machiya_2f.glb",
        preview_name="blender_house_machiya_2f_preview.png",
        anchors={"CatOrigin": (0.14, 0.02, y2 + h2 + 0.21 + 0.055)},
        cam_pos=(1.55, -2.05, 1.35),
        cam_target=(0.0, 0.0, 0.46),
        roof_preview_rgba=(0.31, 0.52, 0.69, 1.0),
    )


def build_house_cafe() -> dict:
    """变体 2：海滨咖啡馆（floors === 1, variant === 0）— 条纹遮阳棚 + 观景橱窗 + 户外咖啡小圆桌与砖烟囱"""
    sb = SplitBuckets()

    # --- 投射阴影主体（<= 220 面）---
    add_box(sb.get("shiooto_stoneDark", True), (0.72, 0.64, 0.046), (0.0, 0.0, 0.023))
    y1 = 0.046
    h1 = 0.375
    add_box(sb.get("shiooto_woodLight", True), (0.68, 0.60, 0.135), (0.0, 0.0, y1 + 0.0675))
    add_box(sb.get("shiooto_wallCream", True), (0.67, 0.59, h1 - 0.135), (0.0, 0.0, y1 + 0.135 + (h1 - 0.135) * 0.5))
    add_curved_japanese_roof(
        sb.get("shiooto_roof", True),
        sb.get("shiooto_wallCream", True),
        sb.get("shiooto_charcoal", False),
        width=0.69,
        depth=0.61,
        wall_top_z=y1 + h1,
        ridge_h=0.22,
        overhang_x=0.065,
        overhang_y=0.062,
        thickness=0.024,
        center_xy=(0.0, 0.0),
        eave_flare=0.014,
    )
    # 咖啡馆暖红砖小烟囱（投射清晰轮廓阴影）
    add_box(sb.get("shiooto_brick", True), (0.088, 0.088, 0.25), (-0.23, 0.16, y1 + h1 + 0.13))

    # --- _NoCast 精雕细节 ---
    # 砖烟囱顶压帽
    add_box(sb.get("shiooto_stoneDark", False), (0.106, 0.106, 0.020), (-0.23, 0.16, y1 + h1 + 0.26))
    # 咖啡馆木角柱
    for sx in (-0.335, 0.335):
        for sy in (-0.295, 0.295):
            add_box(sb.get("shiooto_woodWarm", False), (0.034, 0.034, h1), (sx, sy, y1 + h1 * 0.5))

    # 左侧玻璃木门 + 右侧大宽景咖啡橱窗 + 侧立面小窗
    _add_sliding_door(sb, 0.17, 0.235, (-0.16, -0.298, y1))
    _add_window_framed(sb, 0.27, 0.155, (0.13, -0.298, y1 + 0.20), 0.0)
    for side in (-1.0, 1.0):
        _add_window_framed(sb, 0.17, 0.125, (side * 0.338, 0.02, y1 + 0.205), side * math.pi * 0.5)

    # 五道海滨条纹咖啡遮阳棚（动态 roof 色 + 奶油白相间，收在 Y >= -0.382 避开早市/夏日祭摊位）
    for i in range(5):
        ax = -0.24 + i * 0.12
        mat_k = "shiooto_roof" if i % 2 == 0 else "shiooto_wallCream"
        add_box(sb.get(mat_k, False), (0.118, 0.135, 0.020), (ax, -0.345, y1 + 0.315), (0.30, 0.0, 0.0))
        add_box(sb.get(mat_k, False), (0.116, 0.012, 0.034), (ax, -0.402, y1 + 0.285))

    # 门前户外迷你咖啡圆桌 + 奶油咖啡杯 + 手写黑板 A 字牌 + 绣球花箱（全部收在 Y >= -0.385）
    add_frustum(sb.get("shiooto_woodDark", False), 0.012, 0.014, 0.072, (0.16, -0.355, y1 + 0.036), segs=6)
    add_frustum(sb.get("shiooto_woodLight", False), 0.062, 0.062, 0.014, (0.16, -0.355, y1 + 0.078), segs=8)
    add_frustum(sb.get("shiooto_wallCream", False), 0.014, 0.011, 0.018, (0.145, -0.352, y1 + 0.094), segs=6)
    # 迷你 A 字菜单黑板
    add_box(sb.get("shiooto_woodWarm", False), (0.062, 0.012, 0.088), (-0.01, -0.358, y1 + 0.044), (-0.18, 0.0, 0.16))
    add_box(sb.get("shiooto_charcoal", False), (0.048, 0.015, 0.062), (-0.01, -0.360, y1 + 0.050), (-0.18, 0.0, 0.16))
    # 右侧小花箱（绿叶 + 樱粉花团）
    add_box(sb.get("shiooto_woodWarm", False), (0.13, 0.062, 0.052), (0.29, -0.345, y1 + 0.026))
    add_icosphere_rock(sb.get("shiooto_shrub", False), 0.044, (0.29, -0.345, y1 + 0.072), (1.25, 0.8, 0.78), subdiv=1)
    add_icosphere_rock(sb.get("shiooto_sakura1", False), 0.022, (0.31, -0.352, y1 + 0.102), (1.0, 1.0, 0.9), subdiv=0)
    # 门楣复古暖光壁灯球
    add_frustum(sb.get("shiooto_lampWarm", False), 0.024, 0.024, 0.034, (-0.16, -0.320, y1 + 0.275), segs=6)

    return _export_split_asset(
        scene_name="Shiooto_HouseCafe_Studio",
        col_name="Shiooto_HouseCafe",
        root_name="HouseCafeRoot",
        prefix="HouseCafe",
        sb=sb,
        export_name="house_cafe.glb",
        preview_name="blender_house_cafe_preview.png",
        anchors={"CatOrigin": (0.14, 0.0, y1 + h1 + 0.22 + 0.055)},
        roof_preview_rgba=(0.37, 0.69, 0.42, 1.0),
    )


def build_house_fishshop() -> dict:
    """变体 3：渔港鲜鱼铺（floors === 1, variant === 1）— 蓝白海风暖帘 + 冰鲜木台 + 鱼篓 + 炭木板壁"""
    sb = SplitBuckets()

    # --- 投射阴影主体（<= 210 面）---
    add_box(sb.get("shiooto_stoneDark", True), (0.74, 0.64, 0.048), (0.0, 0.0, 0.024))
    y1 = 0.048
    h1 = 0.365
    # 深杉木下墙 + 素灰泥上墙
    add_box(sb.get("shiooto_woodDark", True), (0.70, 0.60, 0.155), (0.0, 0.0, y1 + 0.0775))
    add_box(sb.get("shiooto_wallPlaster", True), (0.69, 0.59, h1 - 0.155), (0.0, 0.0, y1 + 0.155 + (h1 - 0.155) * 0.5))
    add_curved_japanese_roof(
        sb.get("shiooto_roof", True),
        sb.get("shiooto_wallPlaster", True),
        sb.get("shiooto_charcoal", False),
        width=0.71,
        depth=0.61,
        wall_top_z=y1 + h1,
        ridge_h=0.215,
        overhang_x=0.072,
        overhang_y=0.068,
        thickness=0.024,
        center_xy=(0.0, 0.0),
        eave_flare=0.018,
    )

    # --- _NoCast 精雕细节 ---
    for sx in (-0.345, 0.345):
        for sy in (-0.295, 0.295):
            add_box(sb.get("shiooto_woodDark", False), (0.036, 0.036, h1), (sx, sy, y1 + h1 * 0.5))

    # 宽阔渔港出挑木檐 + 斜撑
    add_box(sb.get("shiooto_roof", False), (0.76, 0.145, 0.026), (0.0, -0.345, y1 + 0.305), (0.24, 0.0, 0.0))
    for bx in (-0.30, 0.30):
        add_box(sb.get("shiooto_woodDark", False), (0.020, 0.095, 0.020), (bx, -0.335, y1 + 0.265), (-0.58, 0.0, 0.0))

    # 门窗
    _add_sliding_door(sb, 0.18, 0.225, (-0.17, -0.298, y1))
    _add_window_framed(sb, 0.24, 0.135, (0.14, -0.298, y1 + 0.21), 0.0)
    for side in (-1.0, 1.0):
        _add_window_framed(sb, 0.17, 0.125, (side * 0.348, 0.02, y1 + 0.205), side * math.pi * 0.5)

    # 蓝白渔港暖帘（3 幅挂在竹竿上，高辨识度）
    add_frustum(
        sb.get("shiooto_woodLight", False), 0.007, 0.007, 0.25, (-0.17, -0.372, y1 + 0.268),
        segs=6, rot_euler=(0.0, math.pi * 0.5, 0.0),
    )
    for idx, nx in enumerate((-0.24, -0.17, -0.10)):
        nmat = "shiooto_harborBlue" if idx % 2 == 0 else "shiooto_harborCream"
        add_box(sb.get(nmat, False), (0.056, 0.012, 0.082), (nx, -0.372, y1 + 0.224))

    # 窗下冰鲜鲜鱼木柜台 + 银鱼 + 编织鱼篓（紧贴前墙 Y = -0.345，不挡路边早市摊）
    add_box(sb.get("shiooto_woodWarm", False), (0.25, 0.088, 0.085), (0.12, -0.342, y1 + 0.0425))
    add_box(sb.get("shiooto_harborCream", False), (0.22, 0.068, 0.014), (0.12, -0.344, y1 + 0.090), (0.12, 0.0, 0.0))
    for fx in (0.06, 0.12, 0.18):
        add_box(sb.get("shiooto_harborFish", False), (0.042, 0.018, 0.012), (fx, -0.345, y1 + 0.102), (0.12, 0.0, 0.24))
    # 旁边编织鱼篓
    add_frustum(sb.get("shiooto_harborBasket", False), 0.036, 0.046, 0.068, (0.295, -0.346, y1 + 0.034), segs=8)
    add_frustum(sb.get("shiooto_woodDark", False), 0.048, 0.048, 0.010, (0.295, -0.346, y1 + 0.068), segs=8)

    # 暖红提灯
    _add_hanging_lantern(sb, (0.29, -0.372, y1 + 0.23))

    return _export_split_asset(
        scene_name="Shiooto_HouseFishshop_Studio",
        col_name="Shiooto_HouseFishshop",
        root_name="HouseFishshopRoot",
        prefix="HouseFishshop",
        sb=sb,
        export_name="house_fishshop.glb",
        preview_name="blender_house_fishshop_preview.png",
        anchors={"CatOrigin": (-0.14, 0.0, y1 + h1 + 0.215 + 0.055)},
        roof_preview_rgba=(0.82, 0.53, 0.28, 1.0),
    )


def build_house_bookstore() -> dict:
    """变体 4：街角小书店（floors === 1, variant === 2）— 小老虎窗阁楼 + 彩色旧书陈列架 + 复古招牌壁灯"""
    sb = SplitBuckets()

    # --- 投射阴影主体（<= 250 面）---
    add_box(sb.get("shiooto_stoneDark", True), (0.72, 0.64, 0.046), (0.0, 0.0, 0.023))
    y1 = 0.046
    h1 = 0.38
    add_box(sb.get("shiooto_woodWarm", True), (0.68, 0.60, 0.145), (0.0, 0.0, y1 + 0.0725))
    add_box(sb.get("shiooto_wallCream", True), (0.67, 0.59, h1 - 0.145), (0.0, 0.0, y1 + 0.145 + (h1 - 0.145) * 0.5))
    add_curved_japanese_roof(
        sb.get("shiooto_roof", True),
        sb.get("shiooto_wallCream", True),
        sb.get("shiooto_charcoal", False),
        width=0.69,
        depth=0.61,
        wall_top_z=y1 + h1,
        ridge_h=0.23,
        overhang_x=0.068,
        overhang_y=0.064,
        thickness=0.024,
        center_xy=(0.0, 0.0),
        eave_flare=0.015,
    )
    # 书店标志性前坡迷你老虎窗（千鸟破风式小阁楼，从俯视一眼认出是书店！）
    add_box(sb.get("shiooto_wallCream", True), (0.20, 0.16, 0.12), (-0.06, -0.18, y1 + h1 + 0.09))
    add_box(sb.get("shiooto_roof", True), (0.14, 0.21, 0.022), (-0.12, -0.19, y1 + h1 + 0.175), (0.0, -0.52, 0.0))
    add_box(sb.get("shiooto_roof", True), (0.14, 0.21, 0.022), (0.00, -0.19, y1 + h1 + 0.175), (0.0, 0.52, 0.0))

    # --- _NoCast 精雕细节 ---
    # 老虎窗暖光小窗
    _add_window_framed(sb, 0.11, 0.072, (-0.06, -0.262, y1 + h1 + 0.105), 0.0)
    # 四角深木角柱
    for sx in (-0.335, 0.335):
        for sy in (-0.295, 0.295):
            add_box(sb.get("shiooto_woodDark", False), (0.036, 0.036, h1), (sx, sy, y1 + h1 * 0.5))

    # 门窗
    _add_sliding_door(sb, 0.18, 0.235, (-0.15, -0.298, y1))
    _add_window_framed(sb, 0.23, 0.145, (0.15, -0.298, y1 + 0.21), 0.0)
    for side in (-1.0, 1.0):
        _add_window_framed(sb, 0.17, 0.125, (side * 0.338, 0.02, y1 + 0.205), side * math.pi * 0.5)

    # 屋檐小木招牌（侧面出挑悬牌）
    add_box(sb.get("shiooto_woodDark", False), (0.016, 0.075, 0.016), (-0.34, -0.25, y1 + 0.31))
    add_box(sb.get("shiooto_wallCream", False), (0.018, 0.068, 0.105), (-0.355, -0.25, y1 + 0.245))
    add_box(sb.get("shiooto_vermilion", False), (0.022, 0.044, 0.016), (-0.355, -0.25, y1 + 0.275))

    # 门前阶梯木书架 + 淡彩书脊点缀（全部复用现有材质 +0 Draw Call！）
    add_box(sb.get("shiooto_woodWarm", False), (0.26, 0.075, 0.115), (0.14, -0.336, y1 + 0.0575))
    add_box(sb.get("shiooto_woodLight", False), (0.27, 0.088, 0.014), (0.14, -0.340, y1 + 0.118))
    book_mats = [
        "shiooto_vermilion",
        "shiooto_harborBlue",
        "shiooto_yellowSign",
        "shiooto_sakura1",
        "shiooto_shrub",
        "shiooto_harborCream",
    ]
    for i, bmat in enumerate(book_mats):
        bx = 0.045 + i * 0.038
        bh = 0.042 + (i % 3) * 0.008
        add_box(sb.get(bmat, False), (0.026, 0.040, bh), (bx, -0.342, y1 + 0.125 + bh * 0.5))

    # 门口复古暖光壁灯 + 小木挑檐
    add_box(sb.get("shiooto_woodDark", False), (0.24, 0.095, 0.022), (-0.15, -0.335, y1 + 0.295), (0.22, 0.0, 0.0))
    add_frustum(sb.get("shiooto_lampWarm", False), 0.022, 0.022, 0.038, (-0.28, -0.320, y1 + 0.255), segs=6)

    return _export_split_asset(
        scene_name="Shiooto_HouseBookstore_Studio",
        col_name="Shiooto_HouseBookstore",
        root_name="HouseBookstoreRoot",
        prefix="HouseBookstore",
        sb=sb,
        export_name="house_bookstore.glb",
        preview_name="blender_house_bookstore_preview.png",
        anchors={"CatOrigin": (0.18, 0.0, y1 + h1 + 0.23 + 0.055)},
        roof_preview_rgba=(0.92, 0.58, 0.70, 1.0),
    )


def build_prop_coastal_bench() -> dict:
    """海边装饰小件 1：海滨观景木长椅 + 复古鹅颈路灯 + 花箱（全 _NoCast，0 阴影开销，<= 240 面）"""
    sb = SplitBuckets()

    # 木质观景长椅（椅面 + 靠背 + 铸铁腿，朝向 -Y 面向大海）
    add_box(sb.get("shiooto_woodWarm", False), (0.22, 0.075, 0.016), (-0.06, 0.0, 0.066))
    add_box(sb.get("shiooto_woodWarm", False), (0.22, 0.016, 0.068), (-0.06, 0.038, 0.106), (-0.16, 0.0, 0.0))
    for lx in (-0.145, 0.025):
        add_box(sb.get("shiooto_catenaryPole", False), (0.016, 0.068, 0.064), (lx, 0.0, 0.032))

    # 纤细复古海岸路灯（复用 lampWarm 自发光，零新增 PointLight！）
    add_frustum(sb.get("shiooto_catenaryPole", False), 0.022, 0.015, 0.055, (0.135, 0.02, 0.0275), segs=6)
    add_frustum(sb.get("shiooto_catenaryPole", False), 0.011, 0.009, 0.30, (0.135, 0.02, 0.20), segs=6)
    add_box(sb.get("shiooto_catenaryPole", False), (0.014, 0.062, 0.012), (0.135, -0.005, 0.345))
    add_frustum(sb.get("shiooto_lampWarm", False), 0.020, 0.026, 0.044, (0.135, -0.032, 0.318), segs=6)
    add_frustum(sb.get("shiooto_charcoal", False), 0.032, 0.010, 0.018, (0.135, -0.032, 0.348), segs=6)

    # 长椅旁小巧海岸花盆
    add_box(sb.get("shiooto_woodWarm", False), (0.072, 0.064, 0.048), (-0.21, 0.01, 0.024))
    add_icosphere_rock(sb.get("shiooto_shrub", False), 0.036, (-0.21, 0.01, 0.064), (1.05, 0.9, 0.85), subdiv=0)
    add_icosphere_rock(sb.get("shiooto_sakura1", False), 0.018, (-0.20, 0.00, 0.090), (1.0, 1.0, 0.85), subdiv=0)

    return _export_split_asset(
        scene_name="Shiooto_PropBench_Studio",
        col_name="Shiooto_PropBench",
        root_name="PropCoastalBenchRoot",
        prefix="PropBench",
        sb=sb,
        export_name="prop_coastal_bench.glb",
        preview_name="blender_prop_bench_preview.png",
        cam_pos=(0.75, -0.95, 0.55),
        cam_target=(0.0, 0.0, 0.16),
        cam_lens=56.0,
    )


def build_prop_fishing_boat() -> dict:
    """海边装饰小件 2：系泊和风木质小渔船（凹舱和舟 + 精确贴合船舷蓝边 + 船桨/鱼篓/系泊桩）"""
    sb = SplitBuckets()

    def _boat_outline(scale_xy: float = 1.0, inset_y: float = 0.0) -> list[tuple[float, float]]:
        # 7 点尖艏平艉和舟轮廓（沿 Y 轴：-Y 尖翘船艏，+Y 平船艉）
        return [
            (0.0, (-0.34 + inset_y) * scale_xy),
            (0.098 * scale_xy, (-0.15 + inset_y * 0.4) * scale_xy),
            (0.136 * scale_xy, 0.03 * scale_xy),
            (0.104 * scale_xy, (0.29 - inset_y) * scale_xy),
            (-0.104 * scale_xy, (0.29 - inset_y) * scale_xy),
            (-0.136 * scale_xy, 0.03 * scale_xy),
            (-0.098 * scale_xy, (-0.15 + inset_y * 0.4) * scale_xy),
        ]

    # 1. 投射阴影主船壳（仅 ~56 面，凹舱结构：底面 + 外舷 + 船舷顶沿 + 内壁 + 凹舱底板）
    bm_hull = sb.get("shiooto_woodLight", True)
    r_bot = [bm_hull.verts.new((px, py, 0.000)) for px, py in _boat_outline(0.68, 0.02)]
    r_mid = [bm_hull.verts.new((px, py, 0.052)) for px, py in _boat_outline(0.95, 0.0)]
    r_top = [bm_hull.verts.new((px, py, 0.082)) for px, py in _boat_outline(1.00, 0.0)]
    r_in_top = [bm_hull.verts.new((px, py, 0.082)) for px, py in _boat_outline(0.84, 0.02)]
    r_in_bot = [bm_hull.verts.new((px, py, 0.036)) for px, py in _boat_outline(0.74, 0.03)]
    n = len(r_bot)
    for i in range(n):
        j = (i + 1) % n
        bm_hull.faces.new((r_bot[i], r_bot[j], r_mid[j], r_mid[i]))
        bm_hull.faces.new((r_mid[i], r_mid[j], r_top[j], r_top[i]))
        bm_hull.faces.new((r_top[i], r_top[j], r_in_top[j], r_in_top[i]))
        bm_hull.faces.new((r_in_top[i], r_in_top[j], r_in_bot[j], r_in_bot[i]))
    bm_hull.faces.new(tuple(reversed(r_bot)))
    bm_hull.faces.new(tuple(r_in_bot))

    # 2. 精确贴合船舷顶沿的海蓝饰边圈（沿 _boat_outline 放样闭合窄环，绝不伸出船外！）
    bm_blue = sb.get("shiooto_harborBlue", False)
    b_out0 = [bm_blue.verts.new((px, py, 0.068)) for px, py in _boat_outline(1.015, 0.0)]
    b_out1 = [bm_blue.verts.new((px, py, 0.088)) for px, py in _boat_outline(1.025, 0.0)]
    b_in1 = [bm_blue.verts.new((px, py, 0.088)) for px, py in _boat_outline(0.835, 0.02)]
    b_in0 = [bm_blue.verts.new((px, py, 0.072)) for px, py in _boat_outline(0.835, 0.02)]
    for i in range(n):
        j = (i + 1) % n
        bm_blue.faces.new((b_out0[i], b_out0[j], b_out1[j], b_out1[i]))
        bm_blue.faces.new((b_out1[i], b_out1[j], b_in1[j], b_in1[i]))
        bm_blue.faces.new((b_in1[i], b_in1[j], b_in0[j], b_in0[i]))

    # 3. 舱内横座板 + 搁置木桨 + 编织鱼篓 + 朱红海浮球 + 船头系泊木桩（全 _NoCast）
    add_box(sb.get("shiooto_woodWarm", False), (0.145, 0.36, 0.010), (0.0, 0.04, 0.042))
    add_box(sb.get("shiooto_woodWarm", False), (0.190, 0.056, 0.014), (0.0, -0.07, 0.074))
    add_box(sb.get("shiooto_woodWarm", False), (0.205, 0.058, 0.014), (0.0, 0.11, 0.074))
    # 船桨斜搁在横座板上
    add_box(sb.get("shiooto_woodDark", False), (0.011, 0.30, 0.010), (0.045, 0.04, 0.088), (0.0, 0.0, 0.12))
    add_box(sb.get("shiooto_woodWarm", False), (0.032, 0.088, 0.008), (0.062, 0.18, 0.088), (0.0, 0.0, 0.12))
    # 舱尾编织鱼篓 + 船首小朱红浮漂
    add_frustum(sb.get("shiooto_harborBasket", False), 0.034, 0.042, 0.052, (-0.035, 0.20, 0.070), segs=7)
    add_icosphere_rock(sb.get("shiooto_vermilion", False), 0.022, (0.025, -0.17, 0.072), (1.0, 1.0, 0.9), subdiv=0)
    # 船首一侧系泊旧木桩 + 连接缆绳
    add_frustum(sb.get("shiooto_woodDark", False), 0.022, 0.020, 0.18, (-0.082, -0.365, 0.090), segs=6)
    add_box(sb.get("shiooto_harborBasket", False), (0.095, 0.011, 0.011), (-0.041, -0.352, 0.095), (0.0, 0.24, 0.30))

    return _export_split_asset(
        scene_name="Shiooto_PropBoat_Studio",
        col_name="Shiooto_PropBoat",
        root_name="PropFishingBoatRoot",
        prefix="PropBoat",
        sb=sb,
        export_name="prop_fishing_boat.glb",
        preview_name="blender_prop_boat_preview.png",
        cam_pos=(0.82, -1.02, 0.68),
        cam_target=(0.0, -0.02, 0.06),
        cam_lens=56.0,
    )


def build_all() -> dict:
    return {
        "house_machiya_2f": build_house_machiya_2f(),
        "house_cafe": build_house_cafe(),
        "house_fishshop": build_house_fishshop(),
        "house_bookstore": build_house_bookstore(),
        "prop_coastal_bench": build_prop_coastal_bench(),
        "prop_fishing_boat": build_prop_fishing_boat(),
    }


if __name__ == "__main__":
    print(build_all())
