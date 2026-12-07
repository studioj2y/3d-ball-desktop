"""一键打包 Windows 独立桌面程序（潮音电车箱.exe）"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from build_standalone import build as build_standalone_htmls, build_3d as build_3d_standalone
from desktop_app import ENABLE_SPRITE_STACK
from make_icon import generate_icon


BASE_DIR = Path(__file__).resolve().parent


def main() -> int:
    print("1/3 正在生成最新单文件前端...")
    if ENABLE_SPRITE_STACK:
        build_standalone_htmls()
    else:
        build_3d_standalone()

    print("2/3 正在生成多尺寸 Windows 应用图标...")
    icon_path = generate_icon(BASE_DIR / "assets" / "shiooto.ico")
    print(f"图标就绪: {icon_path}")

    print("3/3 正在调用 PyInstaller 打包绿色免服务 Windows 可执行文件...")
    dist_dir = BASE_DIR / "dist"
    work_dir = BASE_DIR / "build_pyinstaller"
    spec_dir = BASE_DIR / "build_pyinstaller"
    dist_dir.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--windowed",
        "--onefile",
        "--name",
        "潮音电车箱",
        "--icon",
        str(icon_path),
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(work_dir),
        "--specpath",
        str(spec_dir),
        "--add-data",
        f"{BASE_DIR / 'diorama_3d_standalone.html'};web_bundle",
        *(["--add-data", f"{BASE_DIR / 'sprite_stack_standalone.html'};web_bundle"] if ENABLE_SPRITE_STACK else []),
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

    exe_path = dist_dir / "潮音电车箱.exe"
    if not exe_path.exists():
        print(f"未找到预期输出文件: {exe_path}", file=sys.stderr)
        return 2

    size_mb = exe_path.stat().st_size / (1024 * 1024)
    print(f"打包完成！可执行程序: {exe_path} ({size_mb:.2f} MB)")
    print("用户存档将持久保存在 %APPDATA%\\ShiootoDiorama\\ ，后续升级替换 .exe 自动共用。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
