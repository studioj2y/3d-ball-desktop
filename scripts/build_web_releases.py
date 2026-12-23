"""一键生成双版本 Web 产物：
1. dist/web-demo/   —— 锁定公开试玩版（已物理裁剪第 2/3 章与隐藏场景美术，附 manifest 与 itch.io 可直接上传的 zip）
2. dist/web-preview/ —— 自测完整 Web 单文件版（含全部 10 位旅人、隐藏场景与多槽位/导入导出）
3. 同步刷新根目录 diorama_3d_standalone.html
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from build_standalone import DEMO_WISH_ALLOWLIST, build_3d


def _git_short_sha() -> str:
    try:
        out = subprocess.check_output(
            ["git", "-C", str(ROOT), "rev-parse", "--short", "HEAD"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        return out or "unknown"
    except Exception:
        return "unknown"


def build_web_releases(demo_version: str = "demo-v0.1.0", wishlist_url: str = "") -> dict:
    sha = _git_short_sha()
    built_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    demo_dir = ROOT / "dist" / "web-demo"
    preview_dir = ROOT / "dist" / "web-preview"
    demo_dir.mkdir(parents=True, exist_ok=True)
    preview_dir.mkdir(parents=True, exist_ok=True)

    # 1. 构建锁定公开试玩版（Demo）
    demo_html = build_3d(
        edition="demo",
        version=demo_version,
        out_path=demo_dir / "index.html",
        wishlist_url=wishlist_url,
    )
    demo_manifest = {
        "edition": "demo",
        "version": demo_version,
        "gitSha": sha,
        "builtAt": built_at,
        "maxChapter": 1,
        "includedWishes": list(DEMO_WISH_ALLOWLIST),
        "savePrefix": "shiooto_demo_",
        "sizeBytes": demo_html.stat().st_size,
    }
    manifest_path = demo_dir / "demo_manifest.json"
    manifest_path.write_text(json.dumps(demo_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    zip_path = demo_dir / "shiooto-demo-web.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        zf.write(demo_html, arcname="index.html")
        zf.write(manifest_path, arcname="demo_manifest.json")

    # 2. 构建完整自测 Web 版（并同步根目录 diorama_3d_standalone.html）
    preview_version = f"preview-{sha}"
    preview_html = build_3d(
        edition="full",
        version=preview_version,
        out_path=preview_dir / "index.html",
    )
    root_standalone = build_3d(
        edition="full",
        version=preview_version,
        out_path=ROOT / "diorama_3d_standalone.html",
    )

    saved_kb = (preview_html.stat().st_size - demo_html.stat().st_size) / 1024
    print(
        f"\nWeb 双版本构建完成 (git={sha}):\n"
        f"  - 公开试玩版 Demo: {demo_html} ({demo_html.stat().st_size / 1024:.1f} KB, 较完整版瘦身 {saved_kb:.1f} KB)\n"
        f"  - itch.io 上传包 : {zip_path} ({zip_path.stat().st_size / 1024:.1f} KB)\n"
        f"  - 自测完整 Web 版: {preview_html} ({preview_html.stat().st_size / 1024:.1f} KB)\n"
        f"  - 根目录单文件版 : {root_standalone}"
    )
    return {
        "gitSha": sha,
        "demoHtml": str(demo_html),
        "demoZip": str(zip_path),
        "previewHtml": str(preview_html),
        "demoBytes": demo_html.stat().st_size,
        "previewBytes": preview_html.stat().st_size,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="生成锁定 Demo Web 版与自测完整 Web 版")
    parser.add_argument("--demo-version", default="demo-v0.1.0", help="Demo 版本号标签")
    parser.add_argument("--wishlist-url", default="", help="可选：完整版心愿单链接")
    args = parser.parse_args(argv)
    build_web_releases(demo_version=args.demo_version, wishlist_url=args.wishlist_url)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
