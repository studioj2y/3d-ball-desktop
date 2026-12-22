"""将 assets/intro/ 中的双画风开场主视觉插画对齐尺寸并压缩为紧凑 WebP 内联生成 js/introArtData.js"""

from __future__ import annotations

import base64
import io
import json
import shutil
from pathlib import Path
from PIL import Image, ImageDraw, ImageOps


BASE_DIR = Path(__file__).resolve().parent
INTRO_SRC_DIR = BASE_DIR / "assets" / "intro"
OUT_JS = BASE_DIR / "js" / "introArtData.js"

ARTIFACT_DIR = Path(
    r"C:\Users\hasee\.gemini\antigravity\brain\e8a45f06-fc00-4615-becb-5758c4206161"
)
SCRATCH_SPLIT_CHECK = ARTIFACT_DIR / "scratch" / "split_check.png"

SOURCE_MAPPING = {
    "intro_hero_ss.jpg": "coastal_terrarium_pixel_twilight_v2_1795176297759.jpg",
}


def sync_sources_to_workspace() -> None:
    INTRO_SRC_DIR.mkdir(parents=True, exist_ok=True)
    for dst_name, src_name in SOURCE_MAPPING.items():
        dst = INTRO_SRC_DIR / dst_name
        src = ARTIFACT_DIR / src_name
        if src.exists():
            if not dst.exists() or src.stat().st_mtime > dst.stat().st_mtime or src.stat().st_size != dst.stat().st_size:
                shutil.copy2(src, dst)
        if not dst.exists():
            raise FileNotFoundError(f"缺少开场主视觉源文件: {dst} / {src}")


def encode_webp_data_url(img: Image.Image, quality: int = 84) -> str:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="WEBP", quality=quality, method=6)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{b64}"


def save_split_check(im3d: Image.Image, imss: Image.Image, out_path: Path) -> None:
    w, h = im3d.size
    splits = [0.68, 0.58]
    canvas = Image.new("RGB", (w, h * len(splits)))
    draw = ImageDraw.Draw(canvas)
    for idx, ratio in enumerate(splits):
        sx = int(round(w * ratio))
        y0 = idx * h
        canvas.paste(im3d.crop((0, 0, sx, h)), (0, y0))
        canvas.paste(imss.crop((sx, 0, w, h)), (sx, y0))
        draw.line([(sx, y0), (sx, y0 + h - 1)], fill=(210, 246, 255), width=2)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format="PNG")
    print(f"已生成对齐对比图: {out_path}")


def main() -> int:
    sync_sources_to_workspace()

    target_size_3d = (1920, 1080)
    target_size_ss = (1280, 720)
    with Image.open(INTRO_SRC_DIR / "intro_hero_3d.jpg") as src3d:
        im3d = ImageOps.exif_transpose(src3d).convert("RGB")
        im3d = ImageOps.fit(im3d, target_size_3d, method=Image.Resampling.LANCZOS)

    with Image.open(INTRO_SRC_DIR / "intro_hero_ss.jpg") as srcss:
        imss = ImageOps.exif_transpose(srcss).convert("RGB")
        imss = ImageOps.fit(imss, target_size_ss, method=Image.Resampling.LANCZOS)

    data_3d = encode_webp_data_url(im3d, quality=90)
    data_ss = encode_webp_data_url(imss, quality=86)

    save_split_check(
        im3d.resize(target_size_ss, Image.Resampling.LANCZOS),
        imss,
        SCRATCH_SPLIT_CHECK,
    )

    payload = {
        "3d": data_3d,
        "ss": data_ss,
    }

    js_text = (
        "// 自动生成：开场双画风主视觉图集（由 pack_intro_art.py 生成）\n"
        f"export const INTRO_ART_DATA = {json.dumps(payload, ensure_ascii=False)};\n"
    )
    OUT_JS.write_text(js_text, encoding="utf-8")
    size_kb = OUT_JS.stat().st_size / 1024
    print(f"已生成开场主视觉图集: {OUT_JS} ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
