"""将 assets/traveler_art/ 中 36 张旅人头像与风景插画裁剪压缩为紧凑 WebP 并内联生成 js/travelerArtData.js"""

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
    "wish_loop_bridge_3d_avatar.jpg": "wish_loop_bridge_3d_avatar_ghibli_1795170207959.jpg",
    "wish_loop_bridge_3d_scene.jpg": "wish_loop_bridge_3d_scene_1795170191118.jpg",
    "wish_loop_bridge_ss_avatar.jpg": "wish_loop_bridge_ss_avatar_1795170434868.jpg",
    "wish_loop_bridge_ss_scene.jpg": "wish_loop_bridge_ss_scene_1795170495096.jpg",
    "wish_crossing_sakura_3d_avatar.jpg": "wish_crossing_sakura_3d_avatar_1795170186361.jpg",
    "wish_crossing_sakura_3d_scene.jpg": "wish_crossing_sakura_3d_scene_1795170199775.jpg",
    "wish_crossing_sakura_ss_avatar.jpg": "wish_crossing_sakura_ss_avatar_1795170419228.jpg",
    "wish_crossing_sakura_ss_scene.jpg": "wish_crossing_sakura_ss_scene_1795170424900.jpg",
    "wish_first_switch_3d_avatar.jpg": "wish_first_switch_3d_avatar_1795170188991.jpg",
    "wish_first_switch_3d_scene.jpg": "wish_first_switch_3d_scene_v3_1795170241948.jpg",
    "wish_first_switch_ss_avatar.jpg": "wish_first_switch_ss_avatar_1795170424575.jpg",
    "wish_first_switch_ss_scene.jpg": "wish_first_switch_ss_scene_1795170431633.jpg",
    "wish_tunnel_sea_3d_avatar.jpg": "wish_tunnel_sea_3d_avatar_1795170343948.jpg",
    "wish_tunnel_sea_3d_scene.jpg": "wish_tunnel_sea_3d_scene_1795170285462.jpg",
    "wish_tunnel_sea_ss_avatar.jpg": "wish_tunnel_sea_ss_avatar_1795170478348.jpg",
    "wish_tunnel_sea_ss_scene.jpg": "wish_tunnel_sea_ss_scene_1795170499283.jpg",
    "wish_ramen_station_3d_avatar.jpg": "wish_ramen_station_3d_avatar_1795170322625.jpg",
    "wish_ramen_station_3d_scene.jpg": "wish_ramen_station_3d_scene_notext_1795170320706.jpg",
    "wish_ramen_station_ss_avatar.jpg": "wish_ramen_station_ss_avatar_1795170584566.jpg",
    "wish_ramen_station_ss_scene.jpg": "wish_ramen_station_ss_scene_1795170478152.jpg",
    "wish_onsen_lighthouse_3d_avatar.jpg": "wish_onsen_lighthouse_3d_avatar_1795170274591.jpg",
    "wish_onsen_lighthouse_3d_scene.jpg": "wish_onsen_lighthouse_3d_scene_1795170277815.jpg",
    "wish_onsen_lighthouse_ss_avatar.jpg": "wish_onsen_lighthouse_ss_avatar_1795170482312.jpg",
    "wish_onsen_lighthouse_ss_scene.jpg": "wish_onsen_lighthouse_ss_scene_1795170501392.jpg",
    "wish_dual_loop_3d_avatar.jpg": "wish_dual_loop_3d_avatar_1795170397834.jpg",
    "wish_dual_loop_3d_scene.jpg": "wish_dual_loop_3d_scene_1795170335372.jpg",
    "wish_dual_loop_ss_avatar.jpg": "wish_dual_loop_ss_avatar_1795170564764.jpg",
    "wish_dual_loop_ss_scene.jpg": "wish_dual_loop_ss_scene_clean_1795170564246.jpg",
    "wish_four_flora_3d_avatar.jpg": "wish_four_flora_3d_avatar_1795170413473.jpg",
    "wish_four_flora_3d_scene.jpg": "wish_four_flora_3d_scene_1795170340031.jpg",
    "wish_four_flora_ss_avatar.jpg": "wish_four_flora_ss_avatar_1795170563628.jpg",
    "wish_four_flora_ss_scene.jpg": "wish_four_flora_ss_scene_1795170551826.jpg",
    "wish_grand_town_3d_avatar.jpg": "wish_grand_town_3d_avatar_1795170375482.jpg",
    "wish_grand_town_3d_scene.jpg": "wish_grand_town_3d_scene_1795170342388.jpg",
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
    "wish_grand_town",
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
            # 略裁去极边缘留白，保留帽檐、围巾与完整水彩背景氛围
            mx, my = int(w * 0.025), int(h * 0.025)
            cropped = im.crop((mx, my, w - mx, h - my))
            out = ImageOps.fit(cropped, (384, 384), method=Image.Resampling.LANCZOS, centering=(0.5, 0.46))
            return encode_webp_data_url(out, quality=85)
        if kind == "ss_avatar":
            mx, my = int(w * 0.03), int(h * 0.03)
            cropped = im.crop((mx, my, w - mx, h - my))
            out = ImageOps.fit(cropped, (112, 112), method=Image.Resampling.BOX, centering=(0.5, 0.46))
            return encode_webp_data_url(out, quality=88)
        if kind == "3d_scene":
            out = ImageOps.fit(im, (620, 348), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
            return encode_webp_data_url(out, quality=82)
        if kind == "ss_scene":
            out = ImageOps.fit(im, (340, 192), method=Image.Resampling.BOX, centering=(0.5, 0.5))
            return encode_webp_data_url(out, quality=88)
    raise ValueError(f"未知素材类别: {kind}")


def build_traveler_art_js() -> Path:
    sync_sources_to_workspace()
    data: dict[str, dict[str, dict[str, str]]] = {}

    for wid in WISH_IDS:
        data[wid] = {
            "3d": {
                "avatar": process_image(ART_SRC_DIR / f"{wid}_3d_avatar.jpg", "3d_avatar"),
                "scene": process_image(ART_SRC_DIR / f"{wid}_3d_scene.jpg", "3d_scene"),
            },
            "ss": {
                "avatar": process_image(ART_SRC_DIR / f"{wid}_ss_avatar.jpg", "ss_avatar"),
                "scene": process_image(ART_SRC_DIR / f"{wid}_ss_scene.jpg", "ss_scene"),
            },
        }

    header = (
        "/**\n"
        " * 自动生成的 9 位旅人双画风头像与明信片插画内嵌资源（由 pack_traveler_art.py 压缩生成）\n"
        " */\n\n"
    )
    js_body = f"export const TRAVELER_ART_DATA = {json.dumps(data, ensure_ascii=False)};\n"
    OUT_JS.write_text(header + js_body, encoding="utf-8")
    size_kb = OUT_JS.stat().st_size / 1024
    print(f"已打包生成旅人双画风插画资源模块: {OUT_JS} ({size_kb:.1f} KB)")
    return OUT_JS


if __name__ == "__main__":
    build_traveler_art_js()
