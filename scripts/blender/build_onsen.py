"""潮音电车箱 · 海滨露天温泉旅馆 (Shio-oto Seaside Onsen Ryokan) Blender 建模与 GLB 导出脚本

坐标系约定（Y-up 导出后）：
- Blender -Y 对应 Three.js +Z（前庭露天汤池与石灯笼朝向正面，主汤屋坐落于后侧）
- 屋顶与汤气楼使用 `shiooto_roof`，运行时跟随玩家屋顶调色板
- 「ゆ」字暖帘使用精确 [0..1] 平面 UV 对接 `onsenNorenMat`
- 导出 `SteamOrigin` 空物体锚点供温泉热气粒子对齐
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
    add_icosphere_rock,
    add_curved_japanese_roof,
    finalize_export_and_preview,
)


def build_onsen_asset() -> dict:
    scene, col = prepare_clean_scene("Shiooto_Onsen_Studio", "Shiooto_Onsen")
    buckets = {k: bmesh.new() for k in MATERIAL_SPECS}

    # 1. 石砌主楼台基 + 温润缘侧木廊 + 原木与奶油灰泥汤屋主楼（后半区 +Y => Three.js -Z）
    hy = 0.195
    add_box(buckets["shiooto_stone"], (0.80, 0.44, 0.048), (0.0, hy, 0.024))
    z0 = 0.048
    # 前出木缘侧小踏台
    add_box(buckets["shiooto_woodWarm"], (0.76, 0.095, 0.032), (0.0, hy - 0.215, z0 + 0.016))
    # 汤屋主墙（原木下腰 + 温润木板与白灰泥立面 + 深木角柱与梁枋）
    add_box(buckets["shiooto_woodLight"], (0.74, 0.38, 0.34), (0.0, hy, z0 + 0.17))
    add_box(buckets["shiooto_wallCream"], (0.72, 0.39, 0.16), (0.0, hy, z0 + 0.24))
    for sx in (-0.365, 0.0, 0.365):
        for sy in (-0.185, 0.185):
            if sx == 0.0 and sy > 0:
                continue
            add_box(buckets["shiooto_woodDark"], (0.032, 0.032, 0.345), (sx, hy + sy, z0 + 0.1725))
    add_box(buckets["shiooto_woodDark"], (0.77, 0.41, 0.022), (0.0, hy, z0 + 0.155))

    # 左侧大木格暖窗 + 右侧拉门与「ゆ」字红暖帘 + 檐下温暖红灯笼
    front_y = hy - 0.196
    add_box(buckets["shiooto_woodDark"], (0.24, 0.020, 0.138), (-0.175, front_y, z0 + 0.212))
    add_box(buckets["shiooto_windowWarm"], (0.205, 0.014, 0.106), (-0.175, front_y - 0.004, z0 + 0.212))
    # 入口木拉门
    add_box(buckets["shiooto_woodDark"], (0.195, 0.022, 0.225), (0.175, front_y, z0 + 0.112))
    add_box(buckets["shiooto_woodWarm"], (0.168, 0.016, 0.196), (0.175, front_y - 0.004, z0 + 0.102))
    # 暖帘横竹竿 + 「ゆ」字精确平面 UV 暖帘
    add_frustum(buckets["shiooto_woodLight"], 0.007, 0.007, 0.23, (0.175, front_y - 0.024, z0 + 0.232), segs=6, rot_euler=(0.0, math.pi / 2, 0.0))
    add_box(buckets["shiooto_onsenNorenMat"], (0.195, 0.010, 0.125), (0.175, front_y - 0.026, z0 + 0.170))
    # 檐下温暖纸提灯（chochin）
    add_frustum(buckets["shiooto_woodDark"], 0.014, 0.014, 0.014, (-0.01, front_y - 0.032, z0 + 0.308), segs=8)
    add_sphere(buckets["shiooto_lanternWarm"], 0.032, (-0.01, front_y - 0.032, z0 + 0.275), scale=(0.88, 0.88, 1.18), segs=10, rings=6)
    add_frustum(buckets["shiooto_woodDark"], 0.014, 0.014, 0.012, (-0.01, front_y - 0.032, z0 + 0.242), segs=8)

    # 2. 反宇微翘主瓦顶 + 屋顶精巧排烟阁楼（汤气楼）
    add_curved_japanese_roof(
        buckets["shiooto_roof"],
        buckets["shiooto_woodLight"],
        buckets["shiooto_woodDark"],
        width=0.76,
        depth=0.40,
        wall_top_z=z0 + 0.34,
        ridge_h=0.205,
        overhang_x=0.065,
        overhang_y=0.065,
        thickness=0.024,
        center_xy=(0.0, hy),
        eave_flare=0.020,
    )
    # 汤气楼（透风百叶阁楼 + 迷你反宇双坡瓦顶）
    cup_z = z0 + 0.515
    add_box(buckets["shiooto_woodDark"], (0.24, 0.17, 0.105), (0.0, hy, cup_z + 0.052))
    add_box(buckets["shiooto_windowWarm"], (0.19, 0.176, 0.052), (0.0, hy, cup_z + 0.055))
    add_curved_japanese_roof(
        buckets["shiooto_roof"],
        buckets["shiooto_woodDark"],
        buckets["shiooto_woodDark"],
        width=0.25,
        depth=0.18,
        wall_top_z=cup_z + 0.102,
        ridge_h=0.095,
        overhang_x=0.045,
        overhang_y=0.045,
        thickness=0.018,
        center_xy=(0.0, hy),
        eave_flare=0.012,
    )

    # 3. 露天天然溪石温泉池（前庭 -Y => Three.js +Z，严格收敛于 1×1 地块与 Z>=0）
    px, py = -0.05, -0.198
    # 润泽淡青碧汤水面（平滑椭圆水面）
    water_mat = Matrix.Translation((px, py, 0.052)) @ Matrix.Diagonal((1.20, 0.80, 1.0, 1.0))
    bmesh.ops.create_cone(
        buckets["shiooto_onsenWater"],
        cap_ends=True,
        cap_tris=False,
        segments=18,
        radius1=0.255,
        radius2=0.255,
        depth=0.102,
        matrix=water_mat,
    )
    # 12 块有机雕塑溪石围砌池岸 + 3 簇柔和苔藓点缀
    for i in range(12):
        a = (i / 12) * math.tau + (i % 2) * 0.09
        rx = px + math.cos(a) * 0.312
        ry = py + math.sin(a) * 0.208
        rad = 0.058 + (i % 3) * 0.012
        bkey = "shiooto_stone" if i % 2 == 0 else "shiooto_stoneDark"
        add_icosphere_rock(
            buckets[bkey],
            rad,
            (rx, ry, 0.064 + (i % 2) * 0.012),
            scale=(1.18, 0.94, 0.74),
            rot_z=a,
            subdiv=1,
        )
        if i in (2, 7, 10):
            add_sphere(
                buckets["shiooto_seaMoss"],
                0.032,
                (rx + math.cos(a) * 0.015, ry + math.sin(a) * 0.015, 0.092),
                scale=(1.15, 0.9, 0.55),
                segs=8,
                rings=5,
            )

    # 精致竹制引水挂樋（笕）+ 漂浮桧木小汤桶
    add_frustum(buckets["shiooto_woodLight"], 0.016, 0.018, 0.165, (-0.23, -0.125, 0.145), segs=8, rot_euler=(-1.05, 0.0, 0.18))
    add_frustum(buckets["shiooto_woodDark"], 0.012, 0.012, 0.14, (-0.245, -0.075, 0.085), segs=6)
    # 桧木小圆汤桶 + 黄铜箍圈
    add_frustum(buckets["shiooto_woodWarm"], 0.032, 0.038, 0.036, (0.075, -0.225, 0.112), segs=10)
    add_frustum(buckets["shiooto_copper"], 0.036, 0.037, 0.008, (0.075, -0.225, 0.114), segs=10)

    # 4. 右侧和风竹篱笆围栏 + 前角五段式雪见石灯笼
    for i in range(8):
        by = -0.04 - (i / 7) * 0.36
        add_frustum(buckets["shiooto_woodLight"], 0.012, 0.013, 0.25, (0.405, by, 0.125), segs=6)
    for rz in (0.075, 0.195):
        add_box(buckets["shiooto_woodWarm"], (0.018, 0.39, 0.016), (0.405, -0.22, rz))

    # 雕塑感庭院石灯笼（右前角）
    lx, ly = 0.315, -0.375
    add_frustum(buckets["shiooto_stoneDark"], 0.056, 0.046, 0.032, (lx, ly, 0.016), segs=6)
    add_frustum(buckets["shiooto_stone"], 0.026, 0.022, 0.115, (lx, ly, 0.088), segs=6)
    add_frustum(buckets["shiooto_stoneDark"], 0.048, 0.032, 0.024, (lx, ly, 0.152), segs=6)
    add_frustum(buckets["shiooto_lanternWarm"], 0.034, 0.034, 0.056, (lx, ly, 0.190), segs=6)
    add_frustum(buckets["shiooto_stoneDark"], 0.074, 0.016, 0.048, (lx, ly, 0.240), segs=6)
    add_sphere(buckets["shiooto_copper"], 0.014, (lx, ly, 0.270), segs=8, rings=5)

    return finalize_export_and_preview(
        scene,
        col,
        root_name="Onsen_Root",
        prefix="ON",
        buckets=buckets,
        export_glb_path=MODELS_DIR / "onsen.glb",
        preview_png_path=TMP_DIR / "blender_onsen_preview.png",
        planar_uv_keys={"shiooto_onsenNorenMat"},
        anchors={"SteamOrigin": (px, py, 0.18)},
        cam_pos=(1.55, -1.95, 1.25),
        cam_target=(0.0, 0.0, 0.32),
        cam_lens=54.0,
    )


if __name__ == "__main__":
    print("ONSEN_EXPORT_OK:", build_onsen_asset())
