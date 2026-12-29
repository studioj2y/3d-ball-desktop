"""潮音电车箱 · 昭和海滨小车站 (Shio-oto Seaside Station) Blender 建模与 GLB 导出脚本

坐标系约定（Y-up 导出后）：
- Blender -Y 对应 Three.js +Z（月台前缘面向铁道）
- 屋顶与雨棚使用 `shiooto_roof`，运行时自动跟随玩家所选屋顶色板（蓝瓦/珊瑚/原木/抹茶/樱粉）
- 「潮音町」站牌与复古自动贩卖机使用精确 [0..1] 平面 UV，无缝对接程序化贴图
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


def build_station_asset() -> dict:
    scene, col = prepare_clean_scene("Shiooto_Station_Studio", "Shiooto_Station")
    buckets = {k: bmesh.new() for k in MATERIAL_SPECS}

    # 1. 砌石月台基座 + 石板顶面 + 柔和警示黄线 + 左侧登台石阶与细扶手
    #    注意：Blender -Y => Three.js +Z（朝向铁道）
    add_box(buckets["shiooto_stone"], (0.90, 0.84, 0.105), (0.0, -0.04, 0.0525))
    add_box(buckets["shiooto_roadStone"], (0.91, 0.85, 0.022), (0.0, -0.04, 0.116))
    # 贴近铁道一侧的月台黄色警示缘线（-Y 侧）
    add_box(buckets["shiooto_yellowSign"], (0.86, 0.048, 0.012), (0.0, -0.432, 0.130))
    # 左侧三级柔和石阶（贴合 1×1 地块 [-0.47, +0.47] 范围）
    add_box(buckets["shiooto_roadTrim"], (0.055, 0.24, 0.088), (-0.455, -0.22, 0.044))
    add_box(buckets["shiooto_roadStone"], (0.050, 0.24, 0.050), (-0.458, -0.22, 0.025))
    # 候车台边缘轻量灰蓝防护小栏杆（左侧靠后）
    for rx in (-0.42, -0.42):
        pass
    for ry in (-0.04, 0.14, 0.32):
        add_frustum(buckets["shiooto_catenaryPole"], 0.006, 0.0055, 0.09, (-0.435, ry, 0.172), segs=6)
    add_box(buckets["shiooto_catenaryPole"], (0.010, 0.37, 0.010), (-0.435, 0.14, 0.214))

    # 2. 昭和木造候车小屋（原木腰墙 + 温润奶油白灰泥 + 四角原木立柱 + 反宇曲檐切妻瓦顶）
    base_z = 0.127
    cx, cy = -0.07, 0.145
    hw, hd, hh = 0.62, 0.40, 0.37
    add_box(buckets["shiooto_woodWarm"], (hw + 0.010, hd + 0.010, 0.130), (cx, cy, base_z + 0.065))
    add_box(buckets["shiooto_wallCream"], (hw, hd, hh - 0.130), (cx, cy, base_z + 0.130 + (hh - 0.130) * 0.5))
    # 精致腰线木压条 + 顶梁 + 四角木构柱
    add_box(buckets["shiooto_woodDark"], (hw + 0.018, hd + 0.018, 0.016), (cx, cy, base_z + 0.132))
    add_box(buckets["shiooto_woodDark"], (hw + 0.016, hd + 0.016, 0.018), (cx, cy, base_z + hh - 0.008))
    for sx in (-hw * 0.5, hw * 0.5):
        for sy in (-hd * 0.5, hd * 0.5):
            add_box(buckets["shiooto_woodDark"], (0.032, 0.032, hh + 0.004), (cx + sx, cy + sy, base_z + hh * 0.5))

    # 立体木格栅暖光售票窗（左侧）+ 复古推拉木门（右侧）
    front_y = cy - hd * 0.5 - 0.006
    # 格窗框 + 暖窗玻璃 + 窗台
    add_box(buckets["shiooto_woodDark"], (0.23, 0.020, 0.140), (cx - 0.145, front_y, base_z + 0.205))
    add_box(buckets["shiooto_windowWarm"], (0.195, 0.014, 0.108), (cx - 0.145, front_y - 0.004, base_z + 0.205))
    add_box(buckets["shiooto_woodWarm"], (0.25, 0.034, 0.018), (cx - 0.145, front_y - 0.008, base_z + 0.132))
    # 推拉门框 + 双扇温润木门 + 上半格窗
    add_box(buckets["shiooto_woodDark"], (0.195, 0.022, 0.220), (cx + 0.135, front_y, base_z + 0.110))
    add_box(buckets["shiooto_woodWarm"], (0.168, 0.016, 0.100), (cx + 0.135, front_y - 0.004, base_z + 0.052))
    add_box(buckets["shiooto_windowWarm"], (0.160, 0.014, 0.092), (cx + 0.135, front_y - 0.005, base_z + 0.156))
    add_box(buckets["shiooto_woodDark"], (0.014, 0.024, 0.212), (cx + 0.135, front_y - 0.007, base_z + 0.110))
    # 复古圆挂钟（黄铜外圈 + 奶油表盘 + 门楣上方）
    add_frustum(buckets["shiooto_copper"], 0.044, 0.044, 0.018, (cx + 0.135, front_y - 0.004, base_z + 0.278), segs=12, rot_euler=(math.pi / 2, 0.0, 0.0))
    add_frustum(buckets["shiooto_wallCream"], 0.034, 0.034, 0.022, (cx + 0.135, front_y - 0.006, base_z + 0.278), segs=12, rot_euler=(math.pi / 2, 0.0, 0.0))
    add_box(buckets["shiooto_charcoal"], (0.006, 0.006, 0.022), (cx + 0.135, front_y - 0.018, base_z + 0.285))
    add_box(buckets["shiooto_charcoal"], (0.018, 0.006, 0.006), (cx + 0.143, front_y - 0.018, base_z + 0.278))

    # 侧面小格窗（增强 360° 观赏细节）
    add_box(buckets["shiooto_woodDark"], (0.020, 0.15, 0.12), (cx - hw * 0.5 - 0.005, cy, base_z + 0.205))
    add_box(buckets["shiooto_windowWarm"], (0.014, 0.12, 0.092), (cx - hw * 0.5 - 0.009, cy, base_z + 0.205))

    # 柔和微翘日式切妻瓦顶（使用 shiooto_roof 响应玩家屋顶调色板）
    add_curved_japanese_roof(
        buckets["shiooto_roof"],
        buckets["shiooto_wallCream"],
        buckets["shiooto_woodDark"],
        width=hw,
        depth=hd,
        wall_top_z=base_z + hh,
        ridge_h=0.205,
        overhang_x=0.055,
        overhang_y=0.055,
        thickness=0.024,
        center_xy=(cx, cy),
        eave_flare=0.016,
    )

    # 3. 月台前延斜雨棚（向 -Y 铁道方向柔和前倾下坡 + 檐口横梁 + 石础木柱 + 肘木斜撑 + 昭和吊灯）
    awn_mat = (
        Matrix.Translation((0.0, -0.235, base_z + 0.312))
        @ Matrix.Rotation(0.18, 4, "X")
        @ Matrix.Diagonal((0.84, 0.37, 0.026, 1.0))
    )
    bmesh.ops.create_cube(buckets["shiooto_roof"], size=1.0, matrix=awn_mat)
    # 雨棚前缘木檐条与横梁（严丝合缝托住斜棚前缘）
    trim_mat = (
        Matrix.Translation((0.0, -0.415, base_z + 0.278))
        @ Matrix.Rotation(0.18, 4, "X")
        @ Matrix.Diagonal((0.848, 0.020, 0.030, 1.0))
    )
    bmesh.ops.create_cube(buckets["shiooto_woodDark"], size=1.0, matrix=trim_mat)
    add_box(buckets["shiooto_woodDark"], (0.72, 0.026, 0.026), (0.0, -0.325, base_z + 0.278))

    for px in (-0.33, 0.33):
        add_frustum(buckets["shiooto_stoneDark"], 0.036, 0.028, 0.042, (px, -0.325, base_z + 0.021), segs=8)
        add_frustum(buckets["shiooto_woodDark"], 0.022, 0.020, 0.260, (px, -0.325, base_z + 0.155), segs=8)
        # 优雅肘木斜撑（向后与向内轻托雨棚横梁）
        strut_y = (
            Matrix.Translation((px, -0.285, base_z + 0.252))
            @ Matrix.Rotation(-0.65, 4, "X")
            @ Matrix.Diagonal((0.018, 0.095, 0.018, 1.0))
        )
        bmesh.ops.create_cube(buckets["shiooto_woodDark"], size=1.0, matrix=strut_y)

    # 居中悬垂搪瓷小吊灯（挂在雨棚正下方）
    add_frustum(buckets["shiooto_catenaryPole"], 0.005, 0.005, 0.036, (0.0, -0.27, base_z + 0.285), segs=6)
    add_frustum(buckets["shiooto_catenaryPole"], 0.040, 0.012, 0.020, (0.0, -0.27, base_z + 0.264), segs=10)
    add_sphere(buckets["shiooto_lampWarm"], 0.022, (0.0, -0.27, base_z + 0.250), segs=10, rings=6)

    # 4. 月台叙事小件：带弧度木长椅 + 圆筒复古小红邮筒 + 「潮音町」双柱站牌 + 发光自动贩卖机
    # 木长椅（双板靠背 + 温润木座 + 细柱脚）
    add_box(buckets["shiooto_woodWarm"], (0.27, 0.090, 0.020), (0.04, -0.23, base_z + 0.056))
    add_box(buckets["shiooto_woodWarm"], (0.27, 0.016, 0.044), (0.04, -0.190, base_z + 0.095), (0.14, 0.0, 0.0))
    for lx in (-0.065, 0.145):
        add_box(buckets["shiooto_woodDark"], (0.020, 0.082, 0.052), (lx, -0.23, base_z + 0.026))

    # 昭和复古圆柱邮筒（柔和珊瑚红 roof_vermilion，圆润顶盖与投信口）
    mx, my = 0.365, -0.055
    add_frustum(buckets["shiooto_stoneDark"], 0.040, 0.036, 0.024, (mx, my, base_z + 0.012), segs=10)
    add_frustum(buckets["shiooto_roof_vermilion"], 0.032, 0.030, 0.155, (mx, my, base_z + 0.100), segs=12)
    add_frustum(buckets["shiooto_roof_vermilion"], 0.038, 0.026, 0.032, (mx, my, base_z + 0.188), segs=12)
    add_box(buckets["shiooto_catenaryPole"], (0.036, 0.012, 0.010), (mx, my - 0.030, base_z + 0.152))

    # 复古「潮音町」站名立牌（双柱 + 边框 + 精确平面 UV 招牌面）
    for sx in (-0.415, -0.265):
        add_frustum(buckets["shiooto_catenaryPole"], 0.009, 0.009, 0.255, (sx, -0.175, base_z + 0.1275), segs=6)
    add_box(buckets["shiooto_catenaryPole"], (0.242, 0.016, 0.116), (-0.34, -0.175, base_z + 0.212))
    add_box(buckets["shiooto_stationSignMat"], (0.230, 0.006, 0.104), (-0.34, -0.185, base_z + 0.212))

    # 复古饮品自动贩卖机（右侧靠后 + 发光前展柜精确 UV）
    add_box(buckets["shiooto_wallCream"], (0.145, 0.102, 0.245), (0.355, 0.155, base_z + 0.1225))
    add_box(buckets["shiooto_vendingGlow"], (0.136, 0.008, 0.236), (0.355, 0.102, base_z + 0.1225))

    return finalize_export_and_preview(
        scene,
        col,
        root_name="Station_Root",
        prefix="ST",
        buckets=buckets,
        export_glb_path=MODELS_DIR / "station.glb",
        preview_png_path=TMP_DIR / "blender_station_preview.png",
        planar_uv_keys={"shiooto_stationSignMat", "shiooto_vendingGlow"},
        cam_pos=(1.45, -1.85, 1.15),
        cam_target=(0.0, 0.0, 0.34),
        cam_lens=54.0,
    )


if __name__ == "__main__":
    print("STATION_EXPORT_OK:", build_station_asset())
