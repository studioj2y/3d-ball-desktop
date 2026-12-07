"""生成潮音电车箱 Windows 多尺寸应用图标 (assets/shiooto.ico)"""

from pathlib import Path
from PIL import Image, ImageDraw


def draw_icon_frame(size: int) -> Image.Image:
    base = 256
    img = Image.new("RGBA", (base, base), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # 外圈玻璃球底景（柔和天蓝）
    cx, cy, r = 128, 128, 114
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(116, 198, 245, 255), outline=(255, 255, 255, 240), width=8)

    # 下方岩石浮空锥
    d.polygon([(54, 152), (202, 152), (128, 224)], fill=(138, 108, 84, 255))
    d.polygon([(128, 152), (202, 152), (128, 224)], fill=(112, 86, 66, 255))

    # 碧海环带 + 翠绿草岛
    d.ellipse((34, 128, 222, 168), fill=(52, 162, 196, 255))
    d.ellipse((50, 124, 206, 158), fill=(122, 194, 102, 255))

    # 车站小屋 + 红屋顶
    d.rectangle((72, 96, 122, 134), fill=(246, 234, 210, 255))
    d.polygon([(64, 98), (97, 74), (130, 98)], fill=(208, 86, 72, 255))

    # 小电车（江之电绿+奶油白）
    d.rounded_rectangle((116, 114, 194, 142), radius=7, fill=(62, 122, 88, 255))
    d.rectangle((116, 125, 194, 132), fill=(244, 232, 200, 255))
    d.rectangle((124, 118, 136, 124), fill=(255, 228, 140, 255))
    d.rectangle((144, 118, 156, 124), fill=(255, 228, 140, 255))
    d.rectangle((164, 118, 176, 124), fill=(255, 228, 140, 255))

    # 樱花树冠点缀
    d.ellipse((168, 82, 200, 114), fill=(247, 170, 198, 255))
    d.ellipse((182, 90, 208, 114), fill=(252, 202, 219, 255))

    # 玻璃球高光月牙 + 黄铜赤道装饰弧
    d.arc((cx - r + 14, cy - r + 14, cx + r - 14, cy + r - 14), start=205, end=255, fill=(255, 255, 255, 215), width=10)
    d.ellipse((cx - r + 4, cy - 22, cx + r - 4, cy + 28), outline=(218, 176, 86, 180), width=4)

    if size != base:
        return img.resize((size, size), Image.Resampling.LANCZOS)
    return img


def generate_icon(out_path: str | Path | None = None) -> Path:
    base_dir = Path(__file__).resolve().parent
    target = Path(out_path) if out_path else (base_dir / "assets" / "shiooto.ico")
    target.parent.mkdir(parents=True, exist_ok=True)
    master = draw_icon_frame(256)
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    master.save(str(target), format="ICO", sizes=sizes)
    return target


if __name__ == "__main__":
    p = generate_icon()
    print(f"已生成桌面图标: {p} ({p.stat().st_size} bytes)")
