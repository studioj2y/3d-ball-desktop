"""一键打包 Windows 独立桌面程序（潮音电车箱.exe / 潮音电车箱_Demo.exe）"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

from build_standalone import build as build_standalone_htmls, build_3d as build_3d_standalone
from desktop_app import ENABLE_SPRITE_STACK
from make_icon import generate_icon


BASE_DIR = Path(__file__).resolve().parent


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="打包 Windows 独立可执行程序（完整版或锁定 Demo 版）")
    parser.add_argument("--edition", choices=("full", "demo"), default="full", help="打包完整版或第 1 章试玩版")
    parser.add_argument("--version", default="", help="版本标识（例如 demo-v0.1.0）")
    args = parser.parse_args(argv)

    is_demo = args.edition == "demo"
    exe_name = "潮音电车箱_Demo" if is_demo else "潮音电车箱"
    bundle_3d_path = BASE_DIR / ("dist/web-demo/index.html" if is_demo else "diorama_3d_standalone.html")

    print(f"1/3 正在生成最新单文件前端（edition={args.edition}）...")
    if is_demo:
        build_3d_standalone(edition="demo", version=args.version or "demo-v0.1.0", out_path=bundle_3d_path)
    elif ENABLE_SPRITE_STACK:
        build_standalone_htmls()
    else:
        build_3d_standalone(edition="full", version=args.version)

    print("2/3 正在生成多尺寸 Windows 应用图标...")
    icon_path = generate_icon(BASE_DIR / "assets" / "shiooto.ico")
    print(f"图标就绪: {icon_path}")

    print(f"3/3 正在调用 PyInstaller 打包绿色免服务 Windows 可执行文件 ({exe_name}.exe)...")
    dist_dir = BASE_DIR / "dist"
    work_dir = BASE_DIR / "build_pyinstaller"
    spec_dir = BASE_DIR / "build_pyinstaller"
    dist_dir.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    # PyWebView desktop_app.py 固定加载 web_bundle/diorama_3d_standalone.html；Demo 版写入 edition.json 隔离 %APPDATA%
    staged_html = bundle_3d_path
    edition_meta_path = None
    if is_demo:
        import json as _json
        staged_html = work_dir / "diorama_3d_standalone.html"
        staged_html.write_bytes(bundle_3d_path.read_bytes())
        edition_meta_path = work_dir / "edition.json"
        edition_meta_path.write_text(
            _json.dumps({"mode": "demo", "version": args.version or "demo-v0.1.0"}, ensure_ascii=False),
            encoding="utf-8",
        )

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--windowed",
        "--onefile",
        "--name",
        exe_name,
        "--icon",
        str(icon_path),
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(work_dir),
        "--specpath",
        str(spec_dir),
        "--add-data",
        f"{staged_html};web_bundle",
        *(["--add-data", f"{edition_meta_path};web_bundle"] if edition_meta_path else []),
        *(["--add-data", f"{BASE_DIR / 'sprite_stack_standalone.html'};web_bundle"] if (ENABLE_SPRITE_STACK and not is_demo) else []),
        "--add-data",
        f"{icon_path};assets",
        "--collect-all",
        "webview",
        "--collect-all",
        "pythonnet",
        "--collect-all",
        "clr_loader",
        str(BASE_DIR / "desktop_app.py"),
    ]

    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    proc = subprocess.run(cmd, cwd=str(BASE_DIR), env=env)
    if proc.returncode != 0:
        print(f"PyInstaller 打包失败，退出码: {proc.returncode}", file=sys.stderr)
        return proc.returncode

    exe_path = dist_dir / f"{exe_name}.exe"
    if not exe_path.exists():
        print(f"未找到预期输出文件: {exe_path}", file=sys.stderr)
        return 2

    size_mb = exe_path.stat().st_size / (1024 * 1024)
    print(f"打包完成！可执行程序: {exe_path} ({size_mb:.2f} MB)")
    print("用户存档将持久保存在 %APPDATA%\\ShiootoDiorama\\ ，后续升级替换 .exe 自动共用。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
