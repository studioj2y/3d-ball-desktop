"""潮音电车箱 · 潮音岬灯塔 (Shio-oto Cape Lighthouse v2) Blender 程序化建模与 GLB 导出脚本

风格规范（Shio-oto Watercolor Miniature v2）：
- 色彩与全岛吉卜力淡彩调色板完全统一：温润奶油白灰泥塔身（wallCream）+ 一道柔和珊瑚陶红彩带与弧形钟罩顶（roof_vermilion，复用陶瓷瓦微纹理）+ 海蓝瓦守塔人小屋（roof_slate）+ 原木暖棕门窗（woodWarm）+ 浅灰蓝纤细铁艺护栏（catenaryPole，摒弃厚重纯黑）
- 曲面使用 16 段平滑法线 + 38° 锐边自动折分（消除立面棱线，完美契合墨线后处理）
- UV 密度按 1.05× 对齐程序化建筑贴图密度，保证灰泥/石砌/木纹/瓦片质感无缝融合
- 包含名为 `BeaconOrigin` 的空物体节点，供 Three.js 挂载旋转体积探照光束（永不投射阴影）
"""

from __future__ import annotations

import math
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix, Vector

REPO_ROOT = Path(r"d:\Pt\Antigravity\Test1\shiooto_diorama")
EXPORT_GLB_PATH = REPO_ROOT / "assets" / "models" / "lighthouse.glb"
PREVIEW_PNG_PATH = REPO_ROOT / "tmp" / "blender_lighthouse_preview.png"

SCENE_NAME = "Shiooto_Lighthouse_Studio"
COLLECTION_NAME = "Shiooto_Lighthouse"

# 与 js/meshMaterials.js 1:1 对应的淡彩预览色板（Three.js 运行时按材质名映射真实水彩材质与贴图）
MATERIAL_SPECS = {
    "shiooto_stone": ((0.83, 0.78, 0.71, 1.0), 0.92, 0.0),
    "shiooto_roadStone": ((0.87, 0.85, 0.80, 1.0), 0.90, 0.0),
    "shiooto_stoneDark": ((0.70, 0.65, 0.59, 1.0), 0.94, 0.0),
    "shiooto_wallCream": ((0.98, 0.96, 0.91, 1.0), 0.88, 0.0),
    "shiooto_roof_vermilion": ((0.90, 0.42, 0.34, 1.0), 0.86, 0.0),
    "shiooto_roof_slate": ((0.35, 0.55, 0.70, 1.0), 0.86, 0.0),
    "shiooto_woodWarm": ((0.65, 0.44, 0.28, 1.0), 0.88, 0.0),
    "shiooto_woodDark": ((0.43, 0.28, 0.19, 1.0), 0.90, 0.0),
    "shiooto_catenaryPole": ((0.37, 0.42, 0.46, 1.0), 0.76, 0.0),
    "shiooto_copper": ((0.66, 0.50, 0.29, 1.0), 0.52, 0.0),
    "shiooto_windowWarm": ((0.94, 0.89, 0.76, 1.0), 0.55, 0.25),
    "shiooto_lampWarm": ((1.00, 0.94, 0.77, 1.0), 0.30, 1.1),
}

SMOOTH_BUCKETS = {
    "shiooto_wallCream",
    "shiooto_roof_vermilion",
    "shiooto_stone",
    "shiooto_roadStone",
    "shiooto_stoneDark",
    "shiooto_catenaryPole",
    "shiooto_copper",
    "shiooto_lampWarm",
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


def prepare_clean_scene() -> tuple[bpy.types.Scene, bpy.types.Collection]:
    old_scene = bpy.data.scenes.get(SCENE_NAME)
    if old_scene is not None:
        for obj in list(old_scene.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.scenes.remove(old_scene)

    old_col = bpy.data.collections.get(COLLECTION_NAME)
    if old_col is not None:
        for obj in list(old_col.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.collections.remove(old_col)

    scene = bpy.data.scenes.new(SCENE_NAME)
    if bpy.context.window:
        bpy.context.window.scene = scene

    col = bpy.data.collections.new(COLLECTION_NAME)
    scene.collection.children.link(col)
    return scene, col


def link_mesh(
    col: bpy.types.Collection,
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    smooth_creased: bool = False,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if smooth_creased:
        # 仅在夹角 > 38° 的水平檐口/棱角拆边，圆柱与穹顶侧面保持完全丝滑法线，避免墨线画出竖条棱痕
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

    # 按 1.05× 世界尺度铺设盒式 UV，与程序化建筑的灰泥/瓦片/木纹密度保持一致
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer.data[loop_idx].uv = (v.x * 1.15 + 0.5, v.y * 1.15 + 0.5)
            elif ax >= ay:
                uv_layer.data[loop_idx].uv = (v.y * 1.15 + 0.5, v.z * 1.15)
            else:
                uv_layer.data[loop_idx].uv = (v.x * 1.15 + 0.5, v.z * 1.15)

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
    segs: int = 16,
    rot_z: float = 0.0,
    cap_ends: bool = True,
) -> None:
    mat = Matrix.Translation(center) @ Matrix.Rotation(rot_z, 4, "Z")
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


def add_lathe(
    bm: bmesh.types.BMesh,
    profile_rz: list[tuple[float, float]],
    center_xy: tuple[float, float],
    segs: int = 16,
    cap_top: bool = True,
    cap_bottom: bool = True,
) -> None:
    cx, cy = center_xy
    rings: list[list[bmesh.types.BMVert]] = []
    for r, z in profile_rz:
        ring = []
        for i in range(segs):
            a = (i / segs) * math.tau
            ring.append(bm.verts.new((cx + math.cos(a) * r, cy + math.sin(a) * r, z)))
        rings.append(ring)
    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    if cap_bottom and profile_rz[0][0] > 1e-4:
        bm.faces.new(list(reversed(rings[0])))
    if cap_top and profile_rz[-1][0] > 1e-4:
        bm.faces.new(rings[-1])


def add_torus_ring(
    bm: bmesh.types.BMesh,
    major_r: float,
    minor_r: float,
    center: tuple[float, float, float],
    major_segs: int = 14,
    minor_segs: int = 5,
    rot_x: float = 0.0,
    rot_z: float = 0.0,
) -> None:
    mat = Matrix.Translation(center) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(rot_x, 4, "X")
    rings = []
    for i in range(major_segs):
        theta = (i / major_segs) * math.tau
        ct, st = math.cos(theta), math.sin(theta)
        ring = []
        for j in range(minor_segs):
            phi = (j / minor_segs) * math.tau
            cp, sp = math.cos(phi), math.sin(phi)
            rr = major_r + minor_r * cp
            p = mat @ Vector((rr * ct, rr * st, minor_r * sp))
            ring.append(bm.verts.new(p))
        rings.append(ring)
    for i in range(major_segs):
        ni = (i + 1) % major_segs
        for j in range(minor_segs):
            nj = (j + 1) % minor_segs
            bm.faces.new((rings[i][j], rings[ni][j], rings[ni][nj], rings[i][nj]))


def add_gable_roof(
    bm: bmesh.types.BMesh,
    width: float,
    depth: float,
    wall_top_z: float,
    ridge_h: float,
    overhang: float,
    thickness: float,
    center_xy: tuple[float, float],
) -> None:
    cx, cy = center_xy
    hw = width * 0.5 + overhang
    hd = depth * 0.5 + overhang
    slope_len = math.hypot(hw, ridge_h)
    slope_angle = math.atan2(ridge_h, hw)
    mid_z = wall_top_z + ridge_h * 0.5
    for side in (-1.0, 1.0):
        mat = (
            Matrix.Translation((cx + side * hw * 0.5, cy, mid_z + thickness * 0.35))
            @ Matrix.Rotation(side * slope_angle, 4, "Y")
            @ Matrix.Diagonal((slope_len + 0.014, hd * 2.0, thickness, 1.0))
        )
        bmesh.ops.create_cube(bm, size=1.0, matrix=mat)


def add_gable_triangles(
    bm: bmesh.types.BMesh,
    width: float,
    depth: float,
    wall_top_z: float,
    ridge_h: float,
    center_xy: tuple[float, float],
) -> None:
    cx, cy = center_xy
    hw = width * 0.5
    hd = depth * 0.5
    for sy in (-1.0, 1.0):
        y = cy + sy * hd
        v0 = bm.verts.new((cx - hw, y, wall_top_z))
        v1 = bm.verts.new((cx + hw, y, wall_top_z))
        v2 = bm.verts.new((cx, y, wall_top_z + ridge_h))
        if sy > 0:
            bm.faces.new((v1, v0, v2))
        else:
            bm.faces.new((v0, v1, v2))


def build_lighthouse_asset() -> dict:
    scene, col = prepare_clean_scene()
    mats = {k: get_or_create_material(k) for k in MATERIAL_SPECS}
    buckets: dict[str, bmesh.types.BMesh] = {k: bmesh.new() for k in MATERIAL_SPECS}

    # 柔和海滨不对称箱庭构图：左侧素白优雅灯塔主塔 + 右侧蓝瓦日式守塔人小屋
    tx, ty = -0.09, 0.05
    cx, cy = 0.20, -0.04

    # 1. 柔和圆润砌石基座（与小车站/石板路同色调的暖石+石板顶面 + 正面两级登台小石阶）
    add_frustum(buckets["shiooto_stone"], 0.355, 0.325, 0.095, (tx, ty, 0.0475), segs=12, rot_z=math.pi / 12)
    add_frustum(buckets["shiooto_roadStone"], 0.335, 0.320, 0.022, (tx, ty, 0.106), segs=12, rot_z=math.pi / 12)
    add_box(buckets["shiooto_stone"], (0.34, 0.33, 0.095), (cx, cy, 0.0475))
    add_box(buckets["shiooto_roadStone"], (0.355, 0.345, 0.022), (cx, cy, 0.106))
    # 两级温柔石阶
    add_box(buckets["shiooto_roadStone"], (0.17, 0.072, 0.072), (tx, ty - 0.335, 0.036))
    add_box(buckets["shiooto_stone"], (0.18, 0.068, 0.040), (tx, ty - 0.392, 0.020))

    # 2. 日式白灰泥灯塔主塔（16 段丝滑曲面 + 仅中上段一道柔和珊瑚陶红彩带 + 温润石线脚）
    #    视觉比例：75% 阳光奶油白灰泥，避免刺眼红白条纹块感
    add_lathe(
        buckets["shiooto_wallCream"],
        [(0.220, 0.115), (0.192, 0.42), (0.172, 0.625)],
        (tx, ty),
        segs=16,
        cap_bottom=True,
        cap_top=False,
    )
    # 柔和珊瑚陶红单彩带（复用 roof_vermilion 淡彩质感）
    add_lathe(
        buckets["shiooto_roof_vermilion"],
        [(0.172, 0.625), (0.154, 0.805)],
        (tx, ty),
        segs=16,
        cap_bottom=False,
        cap_top=False,
    )
    # 彩带上方再次收归温暖白灰泥至观景台底部
    add_lathe(
        buckets["shiooto_wallCream"],
        [(0.154, 0.805), (0.138, 0.985)],
        (tx, ty),
        segs=16,
        cap_bottom=False,
        cap_top=True,
    )
    # 两道温润细线脚饰环（托起彩带边缘）
    for rz, rr in ((0.625, 0.173), (0.805, 0.155)):
        add_lathe(
            buckets["shiooto_roadStone"],
            [(rr, rz - 0.007), (rr + 0.009, rz - 0.003), (rr + 0.009, rz + 0.006), (rr - 0.001, rz + 0.010)],
            (tx, ty),
            segs=16,
            cap_bottom=False,
            cap_top=False,
        )

    # 3. 温暖木造小门廊（白灰泥门框 + 海蓝瓦小人字雨檐 + 蜂蜜原木门 + 黄铜圆拉手）
    door_y = ty - 0.208
    add_box(buckets["shiooto_wallCream"], (0.145, 0.088, 0.205), (tx, door_y, 0.218))
    add_gable_triangles(buckets["shiooto_wallCream"], 0.145, 0.088, 0.320, 0.054, (tx, door_y))
    add_gable_roof(buckets["shiooto_roof_slate"], 0.145, 0.088, 0.319, 0.055, 0.024, 0.018, (tx, door_y))
    add_box(buckets["shiooto_woodDark"], (0.102, 0.020, 0.168), (tx, door_y - 0.041, 0.200))
    add_box(buckets["shiooto_woodWarm"], (0.082, 0.022, 0.152), (tx, door_y - 0.046, 0.194))
    add_box(buckets["shiooto_copper"], (0.013, 0.016, 0.013), (tx + 0.023, door_y - 0.056, 0.194))

    # 4. 塔身三扇精致黄铜圆舷窗（与岛屿窗户一致：白天温润淡米色，夜晚泛柔和琥珀暖光）
    portholes = [
        (0.470, 0.187, -math.pi * 0.5),
        (0.715, 0.163, -math.pi * 0.5),
        (0.560, 0.178, math.pi),
    ]
    for pz, pr, ang in portholes:
        px = tx + math.cos(ang) * (pr + 0.004)
        py = ty + math.sin(ang) * (pr + 0.004)
        add_torus_ring(
            buckets["shiooto_copper"],
            0.030,
            0.0072,
            (px, py, pz),
            major_segs=10,
            minor_segs=5,
            rot_x=math.pi / 2,
            rot_z=ang + math.pi / 2,
        )
        gmat = (
            Matrix.Translation((tx + math.cos(ang) * (pr + 0.002), ty + math.sin(ang) * (pr + 0.002), pz))
            @ Matrix.Rotation(ang + math.pi / 2, 4, "Z")
            @ Matrix.Rotation(math.pi / 2, 4, "X")
        )
        bmesh.ops.create_cone(
            buckets["shiooto_lampWarm"],
            cap_ends=True,
            cap_tris=False,
            segments=10,
            radius1=0.026,
            radius2=0.026,
            depth=0.012,
            matrix=gmat,
        )

    # 5. 守塔人附建海滨小屋（与邻近町屋/小车站完全一致的灰泥+原木腰墙+海蓝陶瓷瓦双坡顶+木格栅暖窗）
    cot_z0 = 0.117
    cot_w, cot_d, cot_h = 0.265, 0.275, 0.220
    add_box(buckets["shiooto_woodWarm"], (cot_w + 0.006, cot_d + 0.006, 0.080), (cx, cy, cot_z0 + 0.040))
    add_box(buckets["shiooto_wallCream"], (cot_w, cot_d, cot_h - 0.080), (cx, cy, cot_z0 + 0.080 + (cot_h - 0.080) * 0.5))
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_box(
                buckets["shiooto_woodDark"],
                (0.020, 0.020, cot_h + 0.004),
                (cx + sx * (cot_w * 0.5), cy + sy * (cot_d * 0.5), cot_z0 + cot_h * 0.5),
            )
    # 柔和切妻山墙与宽檐海蓝陶瓷瓦屋顶（roof_slate，完全融入海岸小镇）
    add_gable_triangles(buckets["shiooto_wallCream"], cot_w, cot_d, cot_z0 + cot_h, 0.128, (cx, cy))
    add_gable_roof(buckets["shiooto_roof_slate"], cot_w, cot_d, cot_z0 + cot_h, 0.128, 0.040, 0.022, (cx, cy))
    add_box(buckets["shiooto_woodWarm"], (0.022, cot_d + 0.088, 0.020), (cx, cy, cot_z0 + cot_h + 0.136))
    # 奶油白小石烟囱
    add_box(buckets["shiooto_wallCream"], (0.048, 0.048, 0.125), (cx + 0.062, cy + 0.052, cot_z0 + cot_h + 0.125))
    add_box(buckets["shiooto_stoneDark"], (0.060, 0.060, 0.016), (cx + 0.062, cy + 0.052, cot_z0 + cot_h + 0.194))
    # 正面与右侧木格栅窗（复用 windowWarm：白天雅致柔和，夜晚亮起温暖格窗光）
    win_y = cy - cot_d * 0.5 - 0.005
    add_box(buckets["shiooto_woodWarm"], (0.122, 0.018, 0.102), (cx + 0.008, win_y, cot_z0 + 0.142))
    add_box(buckets["shiooto_windowWarm"], (0.098, 0.014, 0.078), (cx + 0.008, win_y - 0.004, cot_z0 + 0.142))
    add_box(buckets["shiooto_woodWarm"], (0.138, 0.028, 0.016), (cx + 0.008, win_y - 0.007, cot_z0 + 0.088))
    win_x = cx + cot_w * 0.5 + 0.005
    add_box(buckets["shiooto_woodWarm"], (0.018, 0.096, 0.088), (win_x, cy - 0.008, cot_z0 + 0.142))
    add_box(buckets["shiooto_windowWarm"], (0.014, 0.074, 0.066), (win_x + 0.004, cy - 0.008, cot_z0 + 0.142))

    # 6. 轻盈白灰泥悬挑观景台 + 浅暖石托架 + 纤细灰蓝铁艺护栏（摒弃厚重纯黑）
    gal_z = 0.985
    add_lathe(
        buckets["shiooto_wallCream"],
        [(0.138, gal_z - 0.016), (0.180, gal_z + 0.012), (0.212, gal_z + 0.024), (0.212, gal_z + 0.052), (0.130, gal_z + 0.052)],
        (tx, ty),
        segs=16,
        cap_bottom=False,
        cap_top=True,
    )
    add_lathe(
        buckets["shiooto_roadStone"],
        [(0.212, gal_z + 0.052), (0.215, gal_z + 0.062), (0.128, gal_z + 0.062)],
        (tx, ty),
        segs=16,
        cap_bottom=False,
        cap_top=True,
    )
    # 8 个细腻石质持送り小托架
    for i in range(8):
        a = (i / 8) * math.tau
        bx = tx + math.cos(a) * 0.156
        by = ty + math.sin(a) * 0.156
        bmat = (
            Matrix.Translation((bx, by, gal_z - 0.006))
            @ Matrix.Rotation(a, 4, "Z")
            @ Matrix.Rotation(-0.56, 4, "Y")
            @ Matrix.Diagonal((0.050, 0.016, 0.020, 1.0))
        )
        bmesh.ops.create_cube(buckets["shiooto_stoneDark"], size=1.0, matrix=bmat)
    # 轻盈灰蓝细铁护栏（catenaryPole，视觉通透不发黑）
    rail_r = 0.200
    add_torus_ring(buckets["shiooto_catenaryPole"], rail_r, 0.0065, (tx, ty, gal_z + 0.142), major_segs=16, minor_segs=5)
    add_torus_ring(buckets["shiooto_catenaryPole"], rail_r, 0.0042, (tx, ty, gal_z + 0.102), major_segs=16, minor_segs=5)
    for i in range(8):
        a = (i / 8) * math.tau
        sx = tx + math.cos(a) * rail_r
        sy = ty + math.sin(a) * rail_r
        add_frustum(buckets["shiooto_catenaryPole"], 0.0058, 0.0052, 0.084, (sx, sy, gal_z + 0.102), segs=5)

    # 7. 优雅灯室（白灰泥矮墙 + 平滑暖光玻璃柱 + 6 根纤细灰蓝立柱）
    lan_base_z = gal_z + 0.062
    add_frustum(buckets["shiooto_wallCream"], 0.128, 0.128, 0.044, (tx, ty, lan_base_z + 0.022), segs=16)
    glass_z0 = lan_base_z + 0.044
    glass_h = 0.150
    add_frustum(buckets["shiooto_lampWarm"], 0.112, 0.112, glass_h, (tx, ty, glass_z0 + glass_h * 0.5), segs=16)
    for i in range(6):
        a = (i / 6) * math.tau
        mx = tx + math.cos(a) * 0.116
        my = ty + math.sin(a) * 0.116
        add_box(buckets["shiooto_catenaryPole"], (0.0085, 0.0085, glass_h + 0.010), (mx, my, glass_z0 + glass_h * 0.5), (0.0, 0.0, a))
    add_torus_ring(buckets["shiooto_catenaryPole"], 0.120, 0.0065, (tx, ty, glass_z0 + glass_h), major_segs=16, minor_segs=5)

    # 8. 丝滑弧形珊瑚陶红钟罩穹顶（roof_vermilion）+ 温润黄铜宝珠与风向标
    dome_z0 = glass_z0 + glass_h + 0.003
    add_lathe(
        buckets["shiooto_roof_vermilion"],
        [
            (0.152, dome_z0),
            (0.144, dome_z0 + 0.028),
            (0.118, dome_z0 + 0.066),
            (0.076, dome_z0 + 0.104),
            (0.032, dome_z0 + 0.130),
            (0.010, dome_z0 + 0.142),
        ],
        (tx, ty),
        segs=16,
        cap_bottom=True,
        cap_top=True,
    )
    fin_z = dome_z0 + 0.142
    add_lathe(
        buckets["shiooto_copper"],
        [
            (0.012, fin_z),
            (0.026, fin_z + 0.014),
            (0.026, fin_z + 0.030),
            (0.010, fin_z + 0.044),
            (0.005, fin_z + 0.112),
            (0.002, fin_z + 0.126),
        ],
        (tx, ty),
        segs=10,
        cap_bottom=True,
        cap_top=True,
    )
    add_box(buckets["shiooto_copper"], (0.068, 0.007, 0.009), (tx, ty, fin_z + 0.078))
    add_box(buckets["shiooto_copper"], (0.018, 0.007, 0.020), (tx - 0.028, ty, fin_z + 0.080))

    # 落地网格与根节点
    root = bpy.data.objects.new("Lighthouse_Root", None)
    col.objects.link(root)

    total_tris = 0
    created_meshes = []
    for mat_key, bm in buckets.items():
        if len(bm.verts) == 0:
            bm.free()
            continue
        obj = link_mesh(
            col,
            f"LH_{mat_key}",
            bm,
            mats[mat_key],
            smooth_creased=(mat_key in SMOOTH_BUCKETS),
        )
        obj.parent = root
        tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
        total_tris += tris
        created_meshes.append((obj.name, tris))

    beacon = bpy.data.objects.new("BeaconOrigin", None)
    beacon.empty_display_type = "SPHERE"
    beacon.empty_display_size = 0.06
    beacon.location = (tx, ty, glass_z0 + glass_h * 0.5)
    beacon.parent = root
    col.objects.link(beacon)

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

    # 仅导出当前场景内本集合对象
    EXPORT_GLB_PATH.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.view_layer.update()
    col_names = {o.name for o in col.objects}
    for obj in scene.objects:
        obj.select_set(obj.name in col_names)
    bpy.context.view_layer.objects.active = root

    bpy.ops.export_scene.gltf(
        filepath=str(EXPORT_GLB_PATH),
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

    # 柔和晴空 3/4 棚拍预览图
    cam_data = bpy.data.cameras.new("LH_Preview_Cam")
    cam_data.lens = 54.0
    cam_obj = bpy.data.objects.new("LH_Preview_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_pos = Vector((1.75, -2.25, 1.58))
    target = Vector((0.0, 0.0, 0.74))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    key_data = bpy.data.lights.new("LH_Key", type="SUN")
    key_data.energy = 3.0
    key_data.color = (1.0, 0.96, 0.88)
    key_obj = bpy.data.objects.new("LH_Key", key_data)
    key_obj.rotation_euler = (math.radians(52), math.radians(15), math.radians(-38))
    scene.collection.objects.link(key_obj)

    fill_data = bpy.data.lights.new("LH_Fill", type="AREA")
    fill_data.energy = 32.0
    fill_data.color = (0.80, 0.90, 1.0)
    fill_data.size = 2.6
    fill_obj = bpy.data.objects.new("LH_Fill", fill_data)
    fill_obj.location = (-1.8, -1.2, 1.5)
    fill_obj.rotation_euler = (target - fill_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill_obj)

    world = bpy.data.worlds.new("LH_World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.76, 0.86, 0.94, 1.0)
        bg.inputs[1].default_value = 0.95
    scene.world = world

    bm_floor = bmesh.new()
    add_box(bm_floor, (1.0, 1.0, 0.04), (0.0, 0.0, -0.02))
    floor_mat = get_or_create_material("shiooto_roadStone")
    link_mesh(scene.collection, "Preview_TileBase", bm_floor, floor_mat, smooth_creased=False)

    scene.render.engine = (
        "BLENDER_EEVEE_NEXT"
        if "BLENDER_EEVEE_NEXT" in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items
        else "BLENDER_EEVEE"
    )
    scene.render.resolution_x = 960
    scene.render.resolution_y = 960
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    PREVIEW_PNG_PATH.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(PREVIEW_PNG_PATH)
    bpy.ops.render.render(write_still=True)

    return {
        "glb_path": str(EXPORT_GLB_PATH),
        "glb_bytes": EXPORT_GLB_PATH.stat().st_size,
        "preview_path": str(PREVIEW_PNG_PATH),
        "total_tris": total_tris,
        "meshes": created_meshes,
        "beacon_blender_xyz": [round(tx, 4), round(ty, 4), round(glass_z0 + glass_h * 0.5, 4)],
        "bbox_min": [round(min_v.x, 4), round(min_v.y, 4), round(min_v.z, 4)],
        "bbox_max": [round(max_v.x, 4), round(max_v.y, 4), round(max_v.z, 4)],
    }


if __name__ == "__main__":
    info = build_lighthouse_asset()
    print("LIGHTHOUSE_EXPORT_OK:", info)
