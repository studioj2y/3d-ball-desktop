"""将 assets/traveler_art/ 中旅人头像、风景插画与场景明信片裁剪压缩为紧凑 WebP 并内联生成 js/travelerArtData.js"""

from __future__ import annotations

import base64
import io
import json
import shutil
from pathlib import Path
from PIL import Image, ImageOps


BASE_DIR = Path(__file__).resolve().parent
ART_SRC_DIR = BASE_DIR / "assets" / "traveler_art"
OUT_JS = BASE_DIR / "js" / "travelerArtData.js"

ARTIFACT_DIR = Path(
    r"C:\Users\hasee\.gemini\antigravity\brain\e8a45f06-fc00-4615-becb-5758c4206161"
)

SOURCE_MAPPING = {
    "wish_loop_bridge_3d_avatar.jpg": "wish_loop_bridge_3d_avatar_1796723482217.jpg",
    "wish_loop_bridge_3d_scene.jpg": "art_style_test/new_scene_v3.jpg",
    "wish_loop_bridge_ss_avatar.jpg": "wish_loop_bridge_ss_avatar_1795170434868.jpg",
    "wish_loop_bridge_ss_scene.jpg": "wish_loop_bridge_ss_scene_1795170495096.jpg",
    "wish_crossing_sakura_3d_avatar.jpg": "wish_crossing_sakura_3d_avatar_1796723505153.jpg",
    "wish_crossing_sakura_3d_scene.jpg": "wish_crossing_sakura_3d_scene_1796723519803.jpg",
    "wish_crossing_sakura_ss_avatar.jpg": "wish_crossing_sakura_ss_avatar_1795170419228.jpg",
    "wish_crossing_sakura_ss_scene.jpg": "wish_crossing_sakura_ss_scene_1795170424900.jpg",
    "wish_first_switch_3d_avatar.jpg": "wish_first_switch_3d_avatar_1796723588273.jpg",
    "wish_first_switch_3d_scene.jpg": "wish_first_switch_3d_scene_1796723605407.jpg",
    "wish_first_switch_ss_avatar.jpg": "wish_first_switch_ss_avatar_1795170424575.jpg",
    "wish_first_switch_ss_scene.jpg": "wish_first_switch_ss_scene_1795170431633.jpg",
    "wish_tunnel_sea_3d_avatar.jpg": "wish_tunnel_sea_3d_avatar_1796723479709.jpg",
    "wish_tunnel_sea_3d_scene.jpg": "wish_tunnel_sea_3d_scene_1796723501942.jpg",
    "wish_tunnel_sea_ss_avatar.jpg": "wish_tunnel_sea_ss_avatar_1795170478348.jpg",
    "wish_tunnel_sea_ss_scene.jpg": "wish_tunnel_sea_ss_scene_1795170499283.jpg",
    "wish_ramen_station_3d_avatar.jpg": "wish_ramen_station_3d_avatar_1796723644887.jpg",
    "wish_ramen_station_3d_scene.jpg": "wish_ramen_station_3d_scene_1796723659165.jpg",
    "wish_ramen_station_ss_avatar.jpg": "wish_ramen_station_ss_avatar_1795170584566.jpg",
    "wish_ramen_station_ss_scene.jpg": "wish_ramen_station_ss_scene_1795170478152.jpg",
    "wish_onsen_lighthouse_3d_avatar.jpg": "wish_onsen_lighthouse_3d_avatar_1796723674357.jpg",
    "wish_onsen_lighthouse_3d_scene.jpg": "wish_onsen_lighthouse_3d_scene_1796723528842.jpg",
    "wish_onsen_lighthouse_ss_avatar.jpg": "wish_onsen_lighthouse_ss_avatar_1795170482312.jpg",
    "wish_onsen_lighthouse_ss_scene.jpg": "wish_onsen_lighthouse_ss_scene_1795170501392.jpg",
    "wish_dual_loop_3d_avatar.jpg": "wish_dual_loop_3d_avatar_1796723479302.jpg",
    "wish_dual_loop_3d_scene.jpg": "wish_dual_loop_3d_scene_1796723713781.jpg",
    "wish_dual_loop_ss_avatar.jpg": "wish_dual_loop_ss_avatar_1795170564764.jpg",
    "wish_dual_loop_ss_scene.jpg": "wish_dual_loop_ss_scene_clean_1795170564246.jpg",
    "wish_four_flora_3d_avatar.jpg": "wish_four_flora_3d_avatar_1796723647045.jpg",
    "wish_four_flora_3d_scene.jpg": "wish_four_flora_3d_scene_1796723530628.jpg",
    "wish_four_flora_ss_avatar.jpg": "wish_four_flora_ss_avatar_1795170563628.jpg",
    "wish_four_flora_ss_scene.jpg": "wish_four_flora_ss_scene_1795170551826.jpg",
    "wish_summer_festival_3d_avatar.jpg": "natsu_portrait_1796955031890.jpg",
    "wish_summer_festival_3d_scene.jpg": "summer_festival_postcard_1796955033037.jpg",
    "scene_summer_festival_3d.jpg": "summer_festival_night_postcard_1796955030095.jpg",
    "scene_sakura_approach_3d.jpg": "sakura_shrine_steps_postcard_v2_1796955056865.jpg",
    "scene_harbor_market_3d.jpg": "harbor_market_postcard_1797500493902.jpg",
    "scene_snow_onsen_3d.jpg": "snow_onsen_postcard_1797500492334.jpg",
    "scene_starlight_cape_3d.jpg": "starlight_cape_postcard_1797500495670.jpg",
    "wish_grand_town_3d_avatar.jpg": "wish_grand_town_3d_avatar_1796723544940.jpg",
    "wish_grand_town_3d_scene.jpg": "wish_grand_town_3d_scene_1796723561068.jpg",
    "wish_grand_town_ss_avatar.jpg": "wish_grand_town_ss_avatar_1795170573422.jpg",
    "wish_grand_town_ss_scene.jpg": "wish_grand_town_ss_scene_1795170554423.jpg",
}

WISH_IDS = [
    "wish_loop_bridge",
    "wish_crossing_sakura",
    "wish_first_switch",
    "wish_tunnel_sea",
    "wish_ramen_station",
    "wish_onsen_lighthouse",
    "wish_dual_loop",
    "wish_four_flora",
    "wish_summer_festival",
    "wish_grand_town",
]

SCENE_IDS = [
    "summer_festival",
    "sakura_approach",
    "harbor_market",
    "snow_onsen",
    "starlight_cape",
]


def sync_sources_to_workspace() -> None:
    ART_SRC_DIR.mkdir(parents=True, exist_ok=True)
    for dst_name, src_name in SOURCE_MAPPING.items():
        dst = ART_SRC_DIR / dst_name
        src = ARTIFACT_DIR / src_name
        if not dst.exists() and src.exists():
            shutil.copy2(src, dst)
        if not dst.exists():
            raise FileNotFoundError(f"缺少旅人美术源文件: {dst} / {src}")


def encode_webp_data_url(img: Image.Image, quality: int = 84) -> str:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="WEBP", quality=quality, method=6)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{b64}"


def process_image(path: Path, kind: str) -> str:
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        w, h = im.size
        if kind == "3d_avatar":
            # 轻裁极边缘以保留淡彩留白与水晕呼吸感
            mx, my = int(w * 0.015), int(h * 0.015)
            cropped = im.crop((mx, my, w - mx, h - my))
            out = ImageOps.fit(cropped, (384, 384), method=Image.Resampling.LANCZOS, centering=(0.5, 0.46))
            return encode_webp_data_url(out, quality=85)
        if kind == "ss_avatar":
            mx, my = int(w * 0.03), int(h * 0.03)
            cropped = im.crop((mx, my, w - mx, h - my))
            out = ImageOps.fit(cropped, (112, 112), method=Image.Resampling.BOX, centering=(0.5, 0.46))
            return encode_webp_data_url(out, quality=88)
        if kind == "3d_scene":
            out = ImageOps.fit(im, (688, 388), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
            return encode_webp_data_url(out, quality=84)
        if kind == "ss_scene":
            out = ImageOps.fit(im, (340, 192), method=Image.Resampling.BOX, centering=(0.5, 0.5))
            return encode_webp_data_url(out, quality=88)
    raise ValueError(f"未知素材类别: {kind}")


def build_traveler_art_js() -> Path:
    sync_sources_to_workspace()
    data: dict[str, dict[str, dict[str, str]]] = {}

    for wid in WISH_IDS:
        avatar_3d = ART_SRC_DIR / f"{wid}_3d_avatar.jpg"
        scene_3d = ART_SRC_DIR / f"{wid}_3d_scene.jpg"
        avatar_ss = ART_SRC_DIR / f"{wid}_ss_avatar.jpg"
        scene_ss = ART_SRC_DIR / f"{wid}_ss_scene.jpg"
        data[wid] = {
            "3d": {
                "avatar": process_image(avatar_3d, "3d_avatar"),
                "scene": process_image(scene_3d, "3d_scene"),
            },
            "ss": {
                "avatar": process_image(avatar_ss if avatar_ss.exists() else avatar_3d, "ss_avatar"),
                "scene": process_image(scene_ss if scene_ss.exists() else scene_3d, "ss_scene"),
            },
        }

    scene_data: dict[str, dict[str, str]] = {}
    for sid in SCENE_IDS:
        scene_data[sid] = {
            "3d": process_image(ART_SRC_DIR / f"scene_{sid}_3d.jpg", "3d_scene"),
        }

    header = (
        "/**\n"
        " * 自动生成的 10 位旅人双画风头像、明信片插画与场景涌现明信片内嵌资源（由 pack_traveler_art.py 压缩生成）\n"
        " */\n\n"
    )
    js_body = (
        f"export const TRAVELER_ART_DATA = {json.dumps(data, ensure_ascii=False)};\n"
        f"export const SCENE_ART_DATA = {json.dumps(scene_data, ensure_ascii=False)};\n"
    )
    OUT_JS.write_text(header + js_body, encoding="utf-8")
    size_kb = OUT_JS.stat().st_size / 1024
    print(f"已打包生成旅人及场景插画资源模块: {OUT_JS} ({size_kb:.1f} KB)")
    return OUT_JS


if __name__ == "__main__":
    build_traveler_art_js()
