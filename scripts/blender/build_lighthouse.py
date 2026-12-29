"""潮音电车箱 · 潮音岬灯塔 (Shio-oto Cape Lighthouse) Blender 程序化建模与 GLB 导出脚本

运行方式：
1. 在 Blender MCP (`execute_blender_code`) 中执行，或
2. 命令行无头运行：`blender --background --python scripts/blender/build_lighthouse.py`

规范约定（Shio-oto Blender Asset Spec v1）：
- 1 Blender 单位 = 1 箱庭地块（footprint 严格落在 X/Y ∈ [-0.46, +0.46] 内，底面贴齐 Z = 0）
- 导出使用 Y-up GLB (`export_yup=True`)，Blender -Y 对应 Three.js +Z（面向默认镜头）
- 材质名严格采用 `shiooto_<matKey>`，Three.js 加载时自动映射到 `SceneAssets.mat(<matKey>)` 水彩材质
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

# 与 js/meshMaterials.js 一致的预览色板（Three.js 运行时会按材质名映射到真实水彩材质）
MATERIAL_SPECS = {
    "shiooto_stone": ((0.76, 0.71, 0.64, 1.0), 0.92, 0.0),
    "shiooto_stoneDark": ((0.58, 0.53, 0.48, 1.0), 0.94, 0.0),
    "shiooto_white": ((0.96, 0.94, 0.89, 1.0), 0.88, 0.0),
    "shiooto_wallCream": ((0.98, 0.96, 0.90, 1.0), 0.88, 0.0),
    "shiooto_vermilion": ((0.88, 0.28, 0.22, 1.0), 0.82, 0.0),
    "shiooto_woodWarm": ((0.64, 0.42, 0.26, 1.0), 0.86, 0.0),
    "shiooto_woodDark": ((0.38, 0.24, 0.16, 1.0), 0.88, 0.0),
    "shiooto_charcoal": ((0.20, 0.18, 0.17, 1.0), 0.78, 0.0),
    "shiooto_copper": ((0.62, 0.46, 0.24, 1.0), 0.55, 0.0),
    "shiooto_lampWarm": ((1.00, 0.88, 0.58, 1.0), 0.25, 1.8),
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
        bsdf.inputs["Specular IOR Level"].default_value = 0.12
    if emit > 0.0 and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = lin
        bsdf.inputs["Emission Strength"].default_value = emit
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def prepare_clean_scene() -> tuple[bpy.types.Scene, bpy.types.Collection]:
    old_scene = bpy.data.scenes.get(SCENE_NAME)
    if old_scene is not None:
        # 仅清理我们自己的专用预览场景，绝不触碰用户其他项目的场景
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


def link_mesh(col: bpy.types.Collection, name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, smooth: bool = False) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if not smooth:
        for f in bm.faces:
            f.smooth = False
    else:
        for f in bm.faces:
            f.smooth = True
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    # 添加简易盒式 UV 以便程序化微纹理贴图（stone/plaster/wood）在 Three.js 正常采样
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer.data[loop_idx].uv = (v.x * 2.2 + 0.5, v.y * 2.2 + 0.5)
            elif ax >= ay:
                uv_layer.data[loop_idx].uv = (v.y * 2.2 + 0.5, v.z * 2.2)
            else:
                uv_layer.data[loop_idx].uv = (v.x * 2.2 + 0.5, v.z * 2.2)
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


def add_box(bm: bmesh.types.BMesh, size: tuple[float, float, float], center: tuple[float, float, float], rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0)) -> None:
    sx, sy, sz = size
    mat = Matrix.Translation(center) @ Matrix.Rotation(rot_euler[2], 4, "Z") @ Matrix.Rotation(rot_euler[1], 4, "Y") @ Matrix.Rotation(rot_euler[0], 4, "X") @ Matrix.Diagonal((sx, sy, sz, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat)


def add_frustum(bm: bmesh.types.BMesh, r_bot: float, r_top: float, height: float, center: tuple[float, float, float], segs: int = 12, rot_z: float = 0.0, cap_ends: bool = True) -> None:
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


def add_lathe(bm: bmesh.types.BMesh, profile_rz: list[tuple[float, float]], center_xy: tuple[float, float], segs: int = 12, cap_top: bool = True, cap_bottom: bool = True) -> None:
    cx, cy = center_xy
    rings: list[list[bmesh.types.BMVert]] = []
    for r, z in profile_rz:
        ring = []
        for i in range(segs):
            a = (i / segs) * math.tau + math.pi / segs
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


def add_torus_ring(bm: bmesh.types.BMesh, major_r: float, minor_r: float, center: tuple[float, float, float], major_segs: int = 16, minor_segs: int = 6, rot_x: float = 0.0, rot_z: float = 0.0) -> None:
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


def add_gable_roof(bm: bmesh.types.BMesh, width: float, depth: float, wall_top_z: float, ridge_h: float, overhang: float, thickness: float, center_xy: tuple[float, float]) -> None:
    cx, cy = center_xy
    hw = width * 0.5 + overhang
    hd = depth * 0.5 + overhang
    # 沿 Y 轴作屋脊，两侧向 ±X 下坡（与灯塔侧立面协调）
    slope_len = math.hypot(hw, ridge_h)
    slope_angle = math.atan2(ridge_h, hw)
    mid_z = wall_top_z + ridge_h * 0.5
    for side in (-1.0, 1.0):
        # 坡面瓦板
        mat = (
            Matrix.Translation((cx + side * hw * 0.5, cy, mid_z + thickness * 0.35))
            @ Matrix.Rotation(side * slope_angle, 4, "Y")
            @ Matrix.Diagonal((slope_len + 0.015, hd * 2.0, thickness, 1.0))
        )
        bmesh.ops.create_cube(bm, size=1.0, matrix=mat)


def add_gable_triangles(bm: bmesh.types.BMesh, width: float, depth: float, wall_top_z: float, ridge_h: float, center_xy: tuple[float, float]) -> None:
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

    # 按材质分桶构建 bmesh（自动实现最小 Draw Call 与 Three.js staticWorldBatch 零损耗合批）
    buckets: dict[str, bmesh.types.BMesh] = {k: bmesh.new() for k in MATERIAL_SPECS}

    # 核心构图坐标：灯塔主塔略偏左后，守塔人小屋依偎在右前侧，形成不对称绘本箱庭剪影
    tx, ty = -0.09, 0.05
    cx, cy = 0.20, -0.05

    # 1. 双层砌石台基（八边形塔座 + 小屋石台 + 正面三级小石阶）
    add_frustum(buckets["shiooto_stone"], 0.36, 0.33, 0.11, (tx, ty, 0.055), segs=8, rot_z=math.pi / 8)
    add_frustum(buckets["shiooto_stoneDark"], 0.34, 0.32, 0.025, (tx, ty, 0.1225), segs=8, rot_z=math.pi / 8)
    # 小屋台基
    add_box(buckets["shiooto_stone"], (0.35, 0.35, 0.11), (cx, cy, 0.055))
    add_box(buckets["shiooto_stoneDark"], (0.365, 0.365, 0.024), (cx, cy, 0.122))
    # 正面石阶（向 -Y 延伸，导出 Y-up 后朝向 +Z 正前镜头）
    add_box(buckets["shiooto_stoneDark"], (0.18, 0.08, 0.09), (tx, ty - 0.34, 0.045))
    add_box(buckets["shiooto_stone"], (0.19, 0.075, 0.055), (tx, ty - 0.40, 0.0275))
    # 台基角边海岬装饰礁石块（低模切面）
    add_frustum(buckets["shiooto_stoneDark"], 0.065, 0.045, 0.065, (-0.37, -0.22, 0.0325), segs=6, rot_z=0.4)
    add_frustum(buckets["shiooto_stone"], 0.055, 0.036, 0.05, (0.39, 0.18, 0.025), segs=6, rot_z=1.1)

    # 2. 灯塔主体（12 棱锥形塔身：红白相间四段 + 凸起微倒角石腰线）
    band_z = [0.135, 0.375, 0.595, 0.805, 1.005]
    band_r = [0.225, 0.198, 0.174, 0.153, 0.136]
    band_mats = ["shiooto_white", "shiooto_vermilion", "shiooto_white", "shiooto_vermilion"]
    for i in range(4):
        z0, z1 = band_z[i], band_z[i + 1]
        r0, r1 = band_r[i], band_r[i + 1]
        add_lathe(
            buckets[band_mats[i]],
            [(r0, z0), (r1, z1)],
            (tx, ty),
            segs=12,
            cap_bottom=(i == 0),
            cap_top=(i == 3),
        )
        # 优雅微凸带状腰线（强化轮廓光影与微缩手工感）
        if i > 0:
            add_lathe(
                buckets["shiooto_stone"],
                [(r0, z0 - 0.008), (r0 + 0.011, z0 - 0.004), (r0 + 0.011, z0 + 0.008), (r0 - 0.002, z0 + 0.012)],
                (tx, ty),
                segs=12,
                cap_bottom=False,
                cap_top=False,
            )

    # 3. 灯塔入口门廊（凸出门框 + 小人字雨檐 + 朱红木门 + 黄铜拉手）
    door_y = ty - 0.215
    add_box(buckets["shiooto_wallCream"], (0.145, 0.09, 0.215), (tx, door_y, 0.242))
    add_gable_triangles(buckets["shiooto_wallCream"], 0.145, 0.09, 0.349, 0.055, (tx, door_y))
    add_gable_roof(buckets["shiooto_vermilion"], 0.145, 0.09, 0.348, 0.056, 0.022, 0.020, (tx, door_y))
    add_box(buckets["shiooto_woodDark"], (0.105, 0.025, 0.175), (tx, door_y - 0.042, 0.223))
    add_box(buckets["shiooto_vermilion"], (0.082, 0.022, 0.158), (tx, door_y - 0.048, 0.216))
    add_box(buckets["shiooto_copper"], (0.014, 0.018, 0.014), (tx + 0.024, door_y - 0.060, 0.215))

    # 4. 塔身三扇黄铜圆舷窗（正面两扇 + 左侧一扇，带暖光玻璃）
    portholes = [
        (0.485, 0.186, -math.pi * 0.5),
        (0.700, 0.163, -math.pi * 0.5),
        (0.595, 0.174, math.pi),
    ]
    for pz, pr, ang in portholes:
        px = tx + math.cos(ang) * (pr - 0.004)
        py = ty + math.sin(ang) * (pr - 0.004)
        add_torus_ring(buckets["shiooto_copper"], 0.032, 0.0085, (px, py, pz), major_segs=10, minor_segs=5, rot_x=math.pi / 2, rot_z=ang + math.pi / 2)
        # 暖光圆玻璃
        gmat = (
            Matrix.Translation((tx + math.cos(ang) * (pr - 0.009), ty + math.sin(ang) * (pr - 0.009), pz))
            @ Matrix.Rotation(ang + math.pi / 2, 4, "Z")
            @ Matrix.Rotation(math.pi / 2, 4, "X")
        )
        bmesh.ops.create_cone(buckets["shiooto_lampWarm"], cap_ends=True, cap_tris=False, segments=10, radius1=0.027, radius2=0.027, depth=0.014, matrix=gmat)

    # 5. 守塔人附建海滨小屋（原木腰墙 + 白灰泥墙 + 角柱 + 双坡红瓦顶 + 小烟囱 + 暖光格子窗）
    cot_z0 = 0.134
    cot_w, cot_d, cot_h = 0.27, 0.28, 0.23
    # 原木腰墙 + 奶油白泥上墙
    add_box(buckets["shiooto_woodWarm"], (cot_w + 0.008, cot_d + 0.008, 0.085), (cx, cy, cot_z0 + 0.0425))
    add_box(buckets["shiooto_wallCream"], (cot_w, cot_d, cot_h - 0.085), (cx, cy, cot_z0 + 0.085 + (cot_h - 0.085) * 0.5))
    # 四角深木柱
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_box(buckets["shiooto_woodDark"], (0.024, 0.024, cot_h + 0.005), (cx + sx * (cot_w * 0.5), cy + sy * (cot_d * 0.5), cot_z0 + cot_h * 0.5))
    # 山墙三角 + 双坡悬挑瓦顶 + 屋脊深木压梁
    add_gable_triangles(buckets["shiooto_wallCream"], cot_w, cot_d, cot_z0 + cot_h, 0.135, (cx, cy))
    add_gable_roof(buckets["shiooto_vermilion"], cot_w, cot_d, cot_z0 + cot_h, 0.135, 0.036, 0.024, (cx, cy))
    add_box(buckets["shiooto_woodDark"], (0.026, cot_d + 0.082, 0.024), (cx, cy, cot_z0 + cot_h + 0.145))
    # 小石烟囱（右侧坡顶伸出）
    add_box(buckets["shiooto_stone"], (0.052, 0.052, 0.14), (cx + 0.065, cy + 0.055, cot_z0 + cot_h + 0.135))
    add_box(buckets["shiooto_stoneDark"], (0.066, 0.066, 0.018), (cx + 0.065, cy + 0.055, cot_z0 + cot_h + 0.212))
    # 正面暖光格子窗 + 窗台
    win_y = cy - cot_d * 0.5 - 0.006
    add_box(buckets["shiooto_woodDark"], (0.125, 0.020, 0.105), (cx + 0.01, win_y, cot_z0 + 0.145))
    add_box(buckets["shiooto_lampWarm"], (0.098, 0.014, 0.078), (cx + 0.01, win_y - 0.004, cot_z0 + 0.145))
    add_box(buckets["shiooto_woodDark"], (0.012, 0.022, 0.088), (cx + 0.01, win_y - 0.007, cot_z0 + 0.145))
    add_box(buckets["shiooto_woodDark"], (0.105, 0.022, 0.012), (cx + 0.01, win_y - 0.007, cot_z0 + 0.145))
    add_box(buckets["shiooto_woodWarm"], (0.142, 0.032, 0.016), (cx + 0.01, win_y - 0.008, cot_z0 + 0.090))
    # 右侧面小暖光窗
    win_x = cx + cot_w * 0.5 + 0.006
    add_box(buckets["shiooto_woodDark"], (0.020, 0.10, 0.09), (win_x, cy - 0.01, cot_z0 + 0.145))
    add_box(buckets["shiooto_lampWarm"], (0.014, 0.074, 0.066), (win_x + 0.004, cy - 0.01, cot_z0 + 0.145))
    # 露台右侧低矮海滨木栅栏（不遮挡正面格子窗与花台）
    add_box(buckets["shiooto_woodWarm"], (0.145, 0.036, 0.022), (cx + 0.01, win_y - 0.010, cot_z0 + 0.088))
    fence_y = cy - 0.168
    for fx in (cx - 0.125, cx - 0.04, cx + 0.045, cx + 0.13):
        add_box(buckets["shiooto_white"], (0.015, 0.015, 0.052), (fx, fence_y, cot_z0 + 0.026))
    add_box(buckets["shiooto_white"], (0.27, 0.013, 0.012), (cx + 0.002, fence_y, cot_z0 + 0.044))

    # 6. 悬挑观景平台（8 个精致放射状托架持送り + 铁艺平台 + 双圈细栏杆 + 8 根立柱）
    gal_z = 1.005
    add_lathe(
        buckets["shiooto_stoneDark"],
        [(0.138, gal_z - 0.020), (0.185, gal_z + 0.008), (0.218, gal_z + 0.022), (0.218, gal_z + 0.056), (0.130, gal_z + 0.056)],
        (tx, ty),
        segs=12,
        cap_bottom=False,
        cap_top=True,
    )
    # 8 根斜撑托架（贴合悬挑底缘）
    for i in range(8):
        a = (i / 8) * math.tau
        bx = tx + math.cos(a) * 0.158
        by = ty + math.sin(a) * 0.158
        bmat = (
            Matrix.Translation((bx, by, gal_z - 0.010))
            @ Matrix.Rotation(a, 4, "Z")
            @ Matrix.Rotation(-0.58, 4, "Y")
            @ Matrix.Diagonal((0.058, 0.017, 0.022, 1.0))
        )
        bmesh.ops.create_cube(buckets["shiooto_charcoal"], size=1.0, matrix=bmat)
    # 双圈铁艺护栏与 8 根立柱
    rail_r = 0.205
    add_torus_ring(buckets["shiooto_charcoal"], rail_r, 0.0085, (tx, ty, gal_z + 0.145), major_segs=12, minor_segs=5)
    add_torus_ring(buckets["shiooto_charcoal"], rail_r, 0.0055, (tx, ty, gal_z + 0.102), major_segs=12, minor_segs=5)
    for i in range(8):
        a = (i / 8) * math.tau
        sx = tx + math.cos(a) * rail_r
        sy = ty + math.sin(a) * rail_r
        add_frustum(buckets["shiooto_charcoal"], 0.008, 0.007, 0.092, (sx, sy, gal_z + 0.100), segs=5)

    # 7. 灯室（下矮墙 + 发光玻璃柱 + 8 根斜交/竖向黑色细窗棱）
    lan_base_z = gal_z + 0.056
    add_frustum(buckets["shiooto_white"], 0.132, 0.132, 0.048, (tx, ty, lan_base_z + 0.024), segs=12)
    glass_z0 = lan_base_z + 0.048
    glass_h = 0.155
    add_frustum(buckets["shiooto_lampWarm"], 0.114, 0.114, glass_h, (tx, ty, glass_z0 + glass_h * 0.5), segs=12)
    for i in range(8):
        a = (i / 8) * math.tau
        mx = tx + math.cos(a) * 0.120
        my = ty + math.sin(a) * 0.120
        add_box(buckets["shiooto_charcoal"], (0.013, 0.013, glass_h + 0.012), (mx, my, glass_z0 + glass_h * 0.5), (0.0, 0.0, a))
    # 灯室上下铁檐圈
    add_torus_ring(buckets["shiooto_charcoal"], 0.124, 0.009, (tx, ty, glass_z0 + glass_h), major_segs=14, minor_segs=5)

    # 8. 弧形钟罩红穹顶 + 黄铜透气球宝珠 + 避雷风向标
    dome_z0 = glass_z0 + glass_h + 0.004
    add_lathe(
        buckets["shiooto_vermilion"],
        [
            (0.156, dome_z0),
            (0.148, dome_z0 + 0.032),
            (0.122, dome_z0 + 0.072),
            (0.080, dome_z0 + 0.112),
            (0.036, dome_z0 + 0.140),
            (0.012, dome_z0 + 0.152),
        ],
        (tx, ty),
        segs=12,
        cap_bottom=True,
        cap_top=True,
    )
    # 铜宝珠与风向避雷尖
    fin_z = dome_z0 + 0.152
    add_lathe(
        buckets["shiooto_copper"],
        [
            (0.014, fin_z),
            (0.030, fin_z + 0.016),
            (0.030, fin_z + 0.034),
            (0.012, fin_z + 0.050),
            (0.006, fin_z + 0.125),
            (0.002, fin_z + 0.140),
        ],
        (tx, ty),
        segs=8,
        cap_bottom=True,
        cap_top=True,
    )
    # 小风向标横箭
    add_box(buckets["shiooto_copper"], (0.075, 0.008, 0.010), (tx, ty, fin_z + 0.086))
    add_box(buckets["shiooto_copper"], (0.020, 0.008, 0.024), (tx - 0.032, ty, fin_z + 0.088))

    # 将非空材质桶落地成独立网格对象并挂在统一根节点下
    root = bpy.data.objects.new("Lighthouse_Root", None)
    col.objects.link(root)

    total_tris = 0
    created_meshes = []
    for mat_key, bm in buckets.items():
        if len(bm.verts) == 0:
            bm.free()
            continue
        smooth = mat_key in ("shiooto_lampWarm",)
        obj = link_mesh(col, f"LH_{mat_key}", bm, mats[mat_key], smooth=smooth)
        obj.parent = root
        # 统计三角面数
        tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
        total_tris += tris
        created_meshes.append((obj.name, tris))

    # 探照光束锚点空物体（位于灯室中心）
    beacon = bpy.data.objects.new("BeaconOrigin", None)
    beacon.empty_display_type = "SPHERE"
    beacon.empty_display_size = 0.06
    beacon.location = (tx, ty, glass_z0 + glass_h * 0.5)
    beacon.parent = root
    col.objects.link(beacon)

    # 计算整体包围盒（Blender Z-up）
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

    # 仅导出当前新建场景中的本集合对象（绝不带入其他场景的选中物体）
    EXPORT_GLB_PATH.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.view_layer.update()
    for obj in scene.objects:
        obj.select_set(obj.name in {o.name for o in col.objects})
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

    # 配置干净的 3/4 棚拍灯光与相机渲染验收图（放在场景主集合，不进导出集合）
    cam_data = bpy.data.cameras.new("LH_Preview_Cam")
    cam_data.lens = 54.0
    cam_obj = bpy.data.objects.new("LH_Preview_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_pos = Vector((1.78, -2.28, 1.62))
    target = Vector((0.0, 0.0, 0.78))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    key_data = bpy.data.lights.new("LH_Key", type="SUN")
    key_data.energy = 3.2
    key_data.color = (1.0, 0.96, 0.88)
    key_obj = bpy.data.objects.new("LH_Key", key_data)
    key_obj.rotation_euler = (math.radians(52), math.radians(15), math.radians(-38))
    scene.collection.objects.link(key_obj)

    fill_data = bpy.data.lights.new("LH_Fill", type="AREA")
    fill_data.energy = 28.0
    fill_data.color = (0.78, 0.88, 1.0)
    fill_data.size = 2.4
    fill_obj = bpy.data.objects.new("LH_Fill", fill_data)
    fill_obj.location = (-1.8, -1.2, 1.5)
    fill_obj.rotation_euler = (target - fill_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill_obj)

    # 柔和浅海蓝晴空背景
    world = bpy.data.worlds.new("LH_World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.72, 0.84, 0.94, 1.0)
        bg.inputs[1].default_value = 0.9
    scene.world = world

    # 小木底盘仅用于预览构图（不在 EXPORT 集合内）
    bm_floor = bmesh.new()
    add_box(bm_floor, (1.0, 1.0, 0.04), (0.0, 0.0, -0.02))
    floor_mat = get_or_create_material("shiooto_stone")
    link_mesh(scene.collection, "Preview_TileBase", bm_floor, floor_mat, smooth=False)

    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items else "BLENDER_EEVEE"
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
