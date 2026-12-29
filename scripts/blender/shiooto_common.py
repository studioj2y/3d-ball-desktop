"""潮音电车箱 · Blender 淡彩箱庭资产共享工具库 (Shio-oto Blender Asset Toolkit v1)

统一规范：
- 1 Blender 单位 = 1 箱庭地块（占地严格落在 X/Y ∈ [-0.48, +0.48]，底面贴齐 Z = 0）
- 导出 Y-up GLB（Blender -Y 对应 Three.js +Z 正面朝向）
- 材质名严格遵循 `shiooto_<matKey>`，Three.js 自动映射到 `SceneAssets` 水彩材质与贴图
- 曲面桶使用 38° 锐边自动折分 + 平滑法线，既杜绝立面棱线，又保持檐口干脆利落
"""

from __future__ import annotations

import math
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix, Vector

REPO_ROOT = Path(r"d:\Pt\Antigravity\Test1\shiooto_diorama")
MODELS_DIR = REPO_ROOT / "assets" / "models"
TMP_DIR = REPO_ROOT / "tmp"

# 与 js/meshMaterials.js 1:1 对应的淡彩预览色板 (sRGB RGBA, roughness, emission)
MATERIAL_SPECS: dict[str, tuple[tuple[float, float, float, float], float, float]] = {
    "shiooto_stone": ((0.83, 0.78, 0.71, 1.0), 0.92, 0.0),
    "shiooto_roadStone": ((0.87, 0.85, 0.80, 1.0), 0.90, 0.0),
    "shiooto_stoneDark": ((0.70, 0.65, 0.59, 1.0), 0.94, 0.0),
    "shiooto_roadTrim": ((0.74, 0.71, 0.65, 1.0), 0.92, 0.0),
    "shiooto_wallCream": ((0.98, 0.96, 0.91, 1.0), 0.88, 0.0),
    "shiooto_wallPlaster": ((0.97, 0.94, 0.88, 1.0), 0.90, 0.0),
    "shiooto_white": ((0.96, 0.94, 0.89, 1.0), 0.88, 0.0),
    "shiooto_paperWhite": ((0.98, 0.96, 0.93, 1.0), 0.92, 0.0),
    "shiooto_vermilion": ((0.88, 0.36, 0.30, 1.0), 0.88, 0.0),
    "shiooto_brick": ((0.75, 0.36, 0.28, 1.0), 0.92, 0.0),
    "shiooto_shrub": ((0.39, 0.68, 0.33, 1.0), 0.92, 0.0),
    "shiooto_sakura1": ((0.96, 0.69, 0.78, 1.0), 0.88, 0.0),
    "shiooto_harborBlue": ((0.30, 0.49, 0.66, 1.0), 0.88, 0.0),
    "shiooto_harborCream": ((0.96, 0.95, 0.90, 1.0), 0.90, 0.0),
    "shiooto_harborFish": ((0.72, 0.80, 0.86, 1.0), 0.72, 0.0),
    "shiooto_harborBasket": ((0.77, 0.62, 0.42, 1.0), 0.92, 0.0),
    "shiooto_roof": ((0.35, 0.55, 0.70, 1.0), 0.86, 0.0),
    "shiooto_roof_slate": ((0.35, 0.55, 0.70, 1.0), 0.86, 0.0),
    "shiooto_roof_vermilion": ((0.90, 0.42, 0.34, 1.0), 0.86, 0.0),
    "shiooto_roof_charcoal": ((0.27, 0.31, 0.37, 1.0), 0.84, 0.0),
    "shiooto_woodLight": ((0.82, 0.69, 0.52, 1.0), 0.88, 0.0),
    "shiooto_woodWarm": ((0.65, 0.44, 0.28, 1.0), 0.88, 0.0),
    "shiooto_woodDark": ((0.43, 0.28, 0.19, 1.0), 0.90, 0.0),
    "shiooto_catenaryPole": ((0.37, 0.42, 0.46, 1.0), 0.76, 0.0),
    "shiooto_charcoal": ((0.24, 0.21, 0.20, 1.0), 0.80, 0.0),
    "shiooto_copper": ((0.66, 0.50, 0.29, 1.0), 0.52, 0.0),
    "shiooto_yellowSign": ((0.97, 0.79, 0.24, 1.0), 0.85, 0.0),
    "shiooto_seaMoss": ((0.42, 0.64, 0.38, 1.0), 0.90, 0.0),
    "shiooto_onsenWater": ((0.46, 0.80, 0.84, 1.0), 0.35, 0.0),
    "shiooto_windowWarm": ((0.94, 0.89, 0.76, 1.0), 0.55, 0.25),
    "shiooto_lampWarm": ((1.00, 0.94, 0.77, 1.0), 0.30, 1.1),
    "shiooto_lanternWarm": ((1.00, 0.61, 0.37, 1.0), 0.40, 0.9),
    "shiooto_stationSignMat": ((0.95, 0.95, 0.92, 1.0), 0.65, 0.0),
    "shiooto_vendingGlow": ((0.92, 0.95, 0.98, 1.0), 0.40, 0.45),
    "shiooto_onsenNorenMat": ((0.88, 0.34, 0.26, 1.0), 0.88, 0.0),
    # 原创海滨电车 / 蒸汽机车动态涂装材质槽（哑光水彩手感，与全岛建筑统一）
    "shiooto_train_primary": ((0.25, 0.46, 0.32, 1.0), 0.90, 0.0),
    "shiooto_train_secondary": ((0.96, 0.93, 0.84, 1.0), 0.92, 0.0),
    "shiooto_train_roof": ((0.43, 0.47, 0.49, 1.0), 0.92, 0.0),
    "shiooto_train_accent": ((0.84, 0.64, 0.28, 1.0), 0.80, 0.0),
    "shiooto_train_dark": ((0.24, 0.21, 0.20, 1.0), 0.90, 0.0),
    "shiooto_train_wheel": ((0.33, 0.34, 0.36, 1.0), 0.86, 0.0),
    "shiooto_train_insulator": ((0.96, 0.94, 0.91, 1.0), 0.88, 0.0),
    "shiooto_train_window": ((1.00, 0.93, 0.76, 1.0), 0.55, 0.75),
}

DEFAULT_SMOOTH_KEYS = {
    "shiooto_wallCream",
    "shiooto_white",
    "shiooto_roof_vermilion",
    "shiooto_stone",
    "shiooto_roadStone",
    "shiooto_stoneDark",
    "shiooto_catenaryPole",
    "shiooto_copper",
    "shiooto_lampWarm",
    "shiooto_onsenWater",
    "shiooto_seaMoss",
}


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def get_or_create_material(name: str) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    rgba, rough, emit = MATERIAL_SPECS[name]
    lin = (srgb_to_linear(rgba[0]), srgb_to_linear(rgba[1]), srgb_to_linear(rgba[2]), 1.0)
    bsdf.inputs["Base Color"].default_value = lin
    bsdf.inputs["Roughness"].default_value = rough
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.08
    if emit > 0.0 and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = lin
        bsdf.inputs["Emission Strength"].default_value = emit
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def prepare_clean_scene(scene_name: str, col_name: str) -> tuple[bpy.types.Scene, bpy.types.Collection]:
    old_scene = bpy.data.scenes.get(scene_name)
    if old_scene is not None:
        for obj in list(old_scene.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.scenes.remove(old_scene)

    old_col = bpy.data.collections.get(col_name)
    if old_col is not None:
        for obj in list(old_col.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.collections.remove(old_col)

    scene = bpy.data.scenes.new(scene_name)
    if bpy.context.window:
        bpy.context.window.scene = scene

    col = bpy.data.collections.new(col_name)
    scene.collection.children.link(col)
    return scene, col


def link_mesh(
    col: bpy.types.Collection,
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    smooth_creased: bool = False,
    planar_uv_front: bool = False,
    uv_scale: float = 1.15,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if smooth_creased:
        sharp_edges = [
            e for e in bm.edges
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(38.0)
        ]
        if sharp_edges:
            bmesh.ops.split_edges(bm, edges=sharp_edges)
        for f in bm.faces:
            f.smooth = True
    else:
        for f in bm.faces:
            f.smooth = False

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)

    uv_layer = mesh.uv_layers.new(name="UVMap")
    if planar_uv_front and len(mesh.vertices) > 0:
        # 面向镜头（-Y）的专用招牌/暖帘/贩卖机贴图使用精确 [0..1] 归一化平面 UV
        xs = [v.co.x for v in mesh.vertices]
        zs = [v.co.z for v in mesh.vertices]
        min_x, max_x = min(xs), max(xs)
        min_z, max_z = min(zs), max(zs)
        dx = max(1e-5, max_x - min_x)
        dz = max(1e-5, max_z - min_z)
        for poly in mesh.polygons:
            for loop_idx in poly.loop_indices:
                v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
                u = (v.x - min_x) / dx
                vv = (v.z - min_z) / dz
                uv_layer.data[loop_idx].uv = (u, vv)
    else:
        for poly in mesh.polygons:
            n = poly.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop_idx in poly.loop_indices:
                v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
                if az >= ax and az >= ay:
                    uv_layer.data[loop_idx].uv = (v.x * uv_scale + 0.5, v.y * uv_scale + 0.5)
                elif ax >= ay:
                    uv_layer.data[loop_idx].uv = (v.y * uv_scale + 0.5, v.z * uv_scale)
                else:
                    uv_layer.data[loop_idx].uv = (v.x * uv_scale + 0.5, v.z * uv_scale)

    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


def add_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    sx, sy, sz = size
    mat = (
        Matrix.Translation(center)
        @ Matrix.Rotation(rot_euler[2], 4, "Z")
        @ Matrix.Rotation(rot_euler[1], 4, "Y")
        @ Matrix.Rotation(rot_euler[0], 4, "X")
        @ Matrix.Diagonal((sx, sy, sz, 1.0))
    )
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat)


def add_frustum(
    bm: bmesh.types.BMesh,
    r_bot: float,
    r_top: float,
    height: float,
    center: tuple[float, float, float],
    segs: int = 12,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    cap_ends: bool = True,
) -> None:
    mat = (
        Matrix.Translation(center)
        @ Matrix.Rotation(rot_euler[2], 4, "Z")
        @ Matrix.Rotation(rot_euler[1], 4, "Y")
        @ Matrix.Rotation(rot_euler[0], 4, "X")
    )
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=height,
        matrix=mat,
    )


def add_sphere(
    bm: bmesh.types.BMesh,
    radius: float,
    center: tuple[float, float, float],
    scale: tuple[float, float, float] = (1.0, 1.0, 1.0),
    segs: int = 10,
    rings: int = 6,
    rot_z: float = 0.0,
) -> None:
    mat = (
        Matrix.Translation(center)
        @ Matrix.Rotation(rot_z, 4, "Z")
        @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    )
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius, matrix=mat)


def add_icosphere_rock(
    bm: bmesh.types.BMesh,
    radius: float,
    center: tuple[float, float, float],
    scale: tuple[float, float, float] = (1.2, 0.9, 0.8),
    rot_z: float = 0.0,
    subdiv: int = 1,
) -> None:
    mat = (
        Matrix.Translation(center)
        @ Matrix.Rotation(rot_z, 4, "Z")
        @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    )
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius, matrix=mat)


def add_curved_japanese_roof(
    bm_roof: bmesh.types.BMesh,
    bm_gable: bmesh.types.BMesh | None,
    bm_ridge: bmesh.types.BMesh | None,
    width: float,
    depth: float,
    wall_top_z: float,
    ridge_h: float,
    overhang_x: float = 0.055,
    overhang_y: float = 0.055,
    thickness: float = 0.022,
    center_xy: tuple[float, float] = (0.0, 0.0),
    eave_flare: float = 0.018,
) -> None:
    """建造带微微起翘反宇曲线的日式切妻瓦顶（沿 X 轴为屋脊，向 ±Y 前后下坡）"""
    cx, cy = center_xy
    half_x = width * 0.5 + overhang_x
    half_y = depth * 0.5 + overhang_y

    # 两侧坡面分上下两段构造柔和微凹反宇屋面（日式古建特征）
    for sy in (-1.0, 1.0):
        # 上坡段（从屋脊到中腹）
        p0 = (0.0, ridge_h)
        p1 = (half_y * 0.56, ridge_h * 0.40 - eave_flare * 0.35)
        p2 = (half_y, -eave_flare * 0.20)
        for (y_a, z_a), (y_b, z_b) in ((p0, p1), (p1, p2)):
            dy = y_b - y_a
            dz = z_b - z_a
            seg_len = math.hypot(dy, dz) + 0.012
            ang_x = math.atan2(dz, dy) * sy
            mid_y = cy + sy * (y_a + y_b) * 0.5
            mid_z = wall_top_z + (z_a + z_b) * 0.5 + thickness * 0.42
            mat = (
                Matrix.Translation((cx, mid_y, mid_z))
                @ Matrix.Rotation(ang_x, 4, "X")
                @ Matrix.Diagonal((half_x * 2.0, seg_len, thickness, 1.0))
            )
            bmesh.ops.create_cube(bm_roof, size=1.0, matrix=mat)

    # 封闭三棱柱山墙阁楼（闭合流形绝不会被 recalc_face_normals 翻转法线）
    if bm_gable is not None:
        hx = width * 0.5
        hy = depth * 0.5
        v_fl = bm_gable.verts.new((cx - hx, cy - hy, wall_top_z))
        v_bl = bm_gable.verts.new((cx - hx, cy + hy, wall_top_z))
        v_tl = bm_gable.verts.new((cx - hx, cy, wall_top_z + ridge_h))
        v_fr = bm_gable.verts.new((cx + hx, cy - hy, wall_top_z))
        v_br = bm_gable.verts.new((cx + hx, cy + hy, wall_top_z))
        v_tr = bm_gable.verts.new((cx + hx, cy, wall_top_z + ridge_h))
        # 左/右山墙三角 + 前/后坡面 + 底面（全外向法线）
        bm_gable.faces.new((v_bl, v_fl, v_tl))
        bm_gable.faces.new((v_fr, v_br, v_tr))
        bm_gable.faces.new((v_fl, v_fr, v_tr, v_tl))
        bm_gable.faces.new((v_br, v_bl, v_tl, v_tr))
        bm_gable.faces.new((v_bl, v_br, v_fr, v_fl))

    # 屋脊压梁 + 两端精致鬼瓦收头
    if bm_ridge is not None:
        add_box(bm_ridge, (half_x * 2.0 + 0.014, 0.036, 0.028), (cx, cy, wall_top_z + ridge_h + 0.016))
        for sx in (-1.0, 1.0):
            add_box(bm_ridge, (0.022, 0.044, 0.038), (cx + sx * (half_x + 0.004), cy, wall_top_z + ridge_h + 0.022))


def finalize_export_and_preview(
    scene: bpy.types.Scene,
    col: bpy.types.Collection,
    root_name: str,
    prefix: str,
    buckets: dict[str, bmesh.types.BMesh],
    export_glb_path: Path,
    preview_png_path: Path,
    smooth_keys: set[str] | None = None,
    planar_uv_keys: set[str] | None = None,
    anchors: dict[str, tuple[float, float, float]] | None = None,
    cam_pos: tuple[float, float, float] = (1.55, -2.05, 1.25),
    cam_target: tuple[float, float, float] = (0.0, 0.0, 0.32),
    cam_lens: float = 54.0,
) -> dict:
    smooth_set = smooth_keys if smooth_keys is not None else DEFAULT_SMOOTH_KEYS
    planar_set = planar_uv_keys or set()
    mats = {k: get_or_create_material(k) for k in buckets if len(buckets[k].verts) > 0}

    root = bpy.data.objects.new(root_name, None)
    col.objects.link(root)

    total_tris = 0
    created_meshes = []
    for mat_key, bm in buckets.items():
        if len(bm.verts) == 0:
            bm.free()
            continue
        obj = link_mesh(
            col,
            f"{prefix}_{mat_key}",
            bm,
            mats[mat_key],
            smooth_creased=(mat_key in smooth_set),
            planar_uv_front=(mat_key in planar_set),
        )
        obj.parent = root
        tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
        total_tris += tris
        created_meshes.append((obj.name, tris))

    if anchors:
        for aname, aloc in anchors.items():
            emp = bpy.data.objects.new(aname, None)
            emp.empty_display_type = "SPHERE"
            emp.empty_display_size = 0.05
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

    export_glb_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.view_layer.update()
    col_names = {o.name for o in col.objects}
    for obj in scene.objects:
        obj.select_set(obj.name in col_names)
    bpy.context.view_layer.objects.active = root

    bpy.ops.export_scene.gltf(
        filepath=str(export_glb_path),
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

    # 3/4 棚拍验收图（放在场景主集合，绝不进导出集合）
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
    fill_data.energy = 32.0
    fill_data.color = (0.80, 0.90, 1.0)
    fill_data.size = 2.6
    fill_obj = bpy.data.objects.new(f"{prefix}_Fill", fill_data)
    fill_obj.location = (-1.8, -1.2, 1.5)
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
    floor_mat = get_or_create_material("shiooto_roadStone")
    link_mesh(scene.collection, f"{prefix}_PreviewFloor", bm_floor, floor_mat, smooth_creased=False)

    scene.render.engine = (
        "BLENDER_EEVEE_NEXT"
        if "BLENDER_EEVEE_NEXT" in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items
        else "BLENDER_EEVEE"
    )
    scene.render.resolution_x = 960
    scene.render.resolution_y = 960
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    preview_png_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(preview_png_path)
    bpy.ops.render.render(write_still=True)

    return {
        "glb_path": str(export_glb_path),
        "glb_bytes": export_glb_path.stat().st_size,
        "preview_path": str(preview_png_path),
        "total_tris": total_tris,
        "meshes": created_meshes,
        "bbox_min": [round(min_v.x, 4), round(min_v.y, 4), round(min_v.z, 4)],
        "bbox_max": [round(max_v.x, 4), round(max_v.y, 4), round(max_v.z, 4)],
    }
