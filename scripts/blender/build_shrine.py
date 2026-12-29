"""潮音电车箱 · 海岬朱红神社与明神鸟居 (Shio-oto Coastal Shrine) Blender 建模与 GLB 导出脚本

坐标系约定（Y-up 导出后）：
- Blender -Y 对应 Three.js +Z（反翘明神鸟居与石板参道朝向正面，高台社殿坐落于后侧）
- 鸟居采用柔和日光朱红 `shiooto_roof_vermilion`（拒绝刺眼荧光平涂红）+ 暗灰瓦压顶 `shiooto_roof_charcoal`
- 社殿采用温润桧木与反宇曲檐灰瓦顶 + 黄铜千木/坚鱼木/神乐铃
"""

from __future__ import annotations

import math
import sys
from pathlib import Path
import bmesh
from mathutils import Matrix

sys.path.insert(0, str(Path(__file__).resolve().parent))
from shiooto_common import (
    MODELS_DIR,
    TMP_DIR,
    MATERIAL_SPECS,
    prepare_clean_scene,
    add_box,
    add_frustum,
    add_sphere,
    add_curved_japanese_roof,
    finalize_export_and_preview,
)


def build_shrine_asset() -> dict:
    scene, col = prepare_clean_scene("Shiooto_Shrine_Studio", "Shiooto_Shrine")
    buckets = {k: bmesh.new() for k in MATERIAL_SPECS}

    # 1. 石板参道 + 两侧精致缘石（沿 Y 轴贯通）
    add_box(buckets["shiooto_roadStone"], (0.31, 0.84, 0.026), (0.0, 0.0, 0.013))
    for sx in (-0.175, 0.175):
        add_box(buckets["shiooto_stoneDark"], (0.042, 0.84, 0.036), (sx, 0.0, 0.018))

    # 2. 反翘明神鸟居（前侧 y = -0.28 => Three.js +Z = +0.28）
    ty = -0.28
    # 龟腹石台座 + 微微内倾的圆木朱红鸟居柱（柔和日光朱红 roof_vermilion）
    for side in (-1.0, 1.0):
        px = side * 0.21
        add_frustum(buckets["shiooto_stoneDark"], 0.056, 0.044, 0.088, (px, ty, 0.044), segs=12)
        add_frustum(buckets["shiooto_roof_vermilion"], 0.036, 0.030, 0.49, (px - side * 0.008, ty, 0.295), segs=12, rot_euler=(0.0, -side * 0.035, 0.0))
        # 柱头楔木装饰环（台轮）
        add_frustum(buckets["shiooto_roof_charcoal"], 0.037, 0.037, 0.022, (px - side * 0.014, ty, 0.505), segs=12)

    # 贯木（横穿两柱）+ 两侧木楔
    add_box(buckets["shiooto_roof_vermilion"], (0.55, 0.040, 0.040), (0.0, ty, 0.422))
    for side in (-1.0, 1.0):
        add_box(buckets["shiooto_roof_charcoal"], (0.022, 0.046, 0.052), (side * 0.20, ty, 0.422))
    # 中央金铜扁额（额束）
    add_box(buckets["shiooto_copper"], (0.082, 0.054, 0.102), (0.0, ty - 0.004, 0.478))
    add_box(buckets["shiooto_woodDark"], (0.062, 0.058, 0.082), (0.0, ty - 0.005, 0.478))

    # 优雅反翘五段式岛木（朱红）+ 笠木（暗灰瓦压顶）
    add_box(buckets["shiooto_roof_vermilion"], (0.43, 0.068, 0.046), (0.0, ty, 0.532))
    add_box(buckets["shiooto_roof_charcoal"], (0.45, 0.082, 0.024), (0.0, ty, 0.564))
    for side in (-1.0, 1.0):
        add_box(buckets["shiooto_roof_vermilion"], (0.145, 0.068, 0.044), (side * 0.270, ty, 0.548), (0.0, -side * 0.24, 0.0))
        add_box(buckets["shiooto_roof_charcoal"], (0.155, 0.082, 0.024), (side * 0.276, ty, 0.580), (0.0, -side * 0.24, 0.0))

    # 稻草注连绳（微垂弧度）+ 三片白纸垂
    add_frustum(buckets["shiooto_woodLight"], 0.018, 0.012, 0.18, (-0.09, ty - 0.028, 0.394), segs=8, rot_euler=(0.0, math.pi / 2 + 0.10, 0.0))
    add_frustum(buckets["shiooto_woodLight"], 0.018, 0.012, 0.18, (0.09, ty - 0.028, 0.394), segs=8, rot_euler=(0.0, -math.pi / 2 - 0.10, 0.0))
    for px in (-0.105, 0.0, 0.105):
        add_box(buckets["shiooto_paperWhite"], (0.024, 0.008, 0.054), (px, ty - 0.032, 0.354), (0.0, 0.16, 0.0))

    # 3. 高架桧木神道社殿（后侧 y = +0.22 => Three.js -Z = -0.22）
    sy = 0.22
    # 石砌基础 + 高架木台 + 前廊高栏扶手 + 三级木阶
    add_box(buckets["shiooto_stone"], (0.48, 0.44, 0.042), (0.0, sy, 0.021))
    add_box(buckets["shiooto_woodDark"], (0.46, 0.42, 0.052), (0.0, sy, 0.068))
    add_box(buckets["shiooto_woodWarm"], (0.22, 0.075, 0.048), (0.0, sy - 0.235, 0.024))
    add_box(buckets["shiooto_woodWarm"], (0.22, 0.050, 0.074), (0.0, sy - 0.205, 0.037))
    # 两侧前廊精致木栏杆（高栏）
    for side in (-1.0, 1.0):
        add_box(buckets["shiooto_woodWarm"], (0.115, 0.016, 0.016), (side * 0.165, sy - 0.195, 0.145))
        add_box(buckets["shiooto_woodDark"], (0.020, 0.020, 0.068), (side * 0.215, sy - 0.195, 0.125))
        add_box(buckets["shiooto_copper"], (0.022, 0.022, 0.018), (side * 0.215, sy - 0.195, 0.164))

    # 社殿木构主体 + 温润奶油壁板 + 暖光神殿格栅门 + 赛钱箱 + 垂挂摇铃
    z0 = 0.094
    add_box(buckets["shiooto_woodWarm"], (0.38, 0.30, 0.235), (0.0, sy + 0.015, z0 + 0.1175))
    add_box(buckets["shiooto_wallCream"], (0.34, 0.306, 0.145), (0.0, sy + 0.015, z0 + 0.150))
    for sx in (-0.185, 0.185):
        for dy in (-0.145, 0.145):
            add_box(buckets["shiooto_woodDark"], (0.028, 0.028, 0.240), (sx, sy + 0.015 + dy, z0 + 0.120))
    # 正面神殿格门（夜晚透出暖光）
    add_box(buckets["shiooto_woodDark"], (0.155, 0.020, 0.175), (0.0, sy - 0.138, z0 + 0.092))
    add_box(buckets["shiooto_windowWarm"], (0.122, 0.014, 0.140), (0.0, sy - 0.142, z0 + 0.092))
    # 赛钱箱 + 摇铃绳与黄铜神乐铃
    add_box(buckets["shiooto_woodLight"], (0.125, 0.068, 0.056), (0.0, sy - 0.175, z0 + 0.028))
    add_box(buckets["shiooto_woodDark"], (0.118, 0.052, 0.012), (0.0, sy - 0.175, z0 + 0.058))
    add_sphere(buckets["shiooto_copper"], 0.022, (0.0, sy - 0.172, z0 + 0.205), segs=10, rings=6)
    add_frustum(buckets["shiooto_paperWhite"], 0.011, 0.008, 0.105, (0.0, sy - 0.172, z0 + 0.135), segs=8)

    # 社殿反宇灰瓦大顶 + 传统黄铜千木与三根坚鱼木
    add_curved_japanese_roof(
        buckets["shiooto_roof_charcoal"],
        buckets["shiooto_woodWarm"],
        buckets["shiooto_copper"],
        width=0.42,
        depth=0.33,
        wall_top_z=z0 + 0.235,
        ridge_h=0.185,
        overhang_x=0.068,
        overhang_y=0.072,
        thickness=0.024,
        center_xy=(0.0, sy + 0.015),
        eave_flare=0.022,
    )
    ridge_top_z = z0 + 0.235 + 0.185
    for sx in (-0.175, 0.175):
        for tilt in (-0.42, 0.42):
            add_box(buckets["shiooto_copper"], (0.018, 0.022, 0.145), (sx, sy + 0.015, ridge_top_z + 0.032), (tilt, 0.0, 0.0))
    for kx in (-0.095, 0.0, 0.095):
        add_frustum(buckets["shiooto_copper"], 0.017, 0.017, 0.088, (kx, sy + 0.015, ridge_top_z + 0.042), segs=8, rot_euler=(math.pi / 2, 0.0, 0.0))

    # 4. 参道两侧对称六角和风石灯笼（带铜宝珠顶饰）
    for lx in (-0.32, 0.32):
        ly = -0.045
        add_frustum(buckets["shiooto_stoneDark"], 0.056, 0.044, 0.036, (lx, ly, 0.018), segs=6)
        add_frustum(buckets["shiooto_stone"], 0.026, 0.022, 0.118, (lx, ly, 0.092), segs=6)
        add_frustum(buckets["shiooto_stoneDark"], 0.048, 0.032, 0.024, (lx, ly, 0.158), segs=6)
        add_frustum(buckets["shiooto_lanternWarm"], 0.034, 0.034, 0.056, (lx, ly, 0.196), segs=6)
        add_frustum(buckets["shiooto_stoneDark"], 0.076, 0.016, 0.050, (lx, ly, 0.248), segs=6)
        add_sphere(buckets["shiooto_copper"], 0.015, (lx, ly, 0.280), segs=8, rings=5)

    return finalize_export_and_preview(
        scene,
        col,
        root_name="Shrine_Root",
        prefix="SH",
        buckets=buckets,
        export_glb_path=MODELS_DIR / "shrine.glb",
        preview_png_path=TMP_DIR / "blender_shrine_preview.png",
        cam_pos=(1.55, -1.95, 1.20),
        cam_target=(0.0, 0.0, 0.32),
        cam_lens=54.0,
    )


if __name__ == "__main__":
    print("SHRINE_EXPORT_OK:", build_shrine_asset())
