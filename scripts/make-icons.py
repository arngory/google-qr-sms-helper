#!/usr/bin/env python3
"""生成扩展图标（蓝底圆角 + 白色闪电）。

用法：python3 scripts/make-icons.py
需要 Pillow：pip install pillow
"""
import pathlib

from PIL import Image, ImageDraw

OUT = pathlib.Path(__file__).resolve().parent.parent / "icons"
SIZES = (16, 32, 48, 128)
BLUE = (26, 115, 232, 255)        # Google Blue 600，与面板同色
WHITE = (255, 255, 255, 255)

# 闪电轮廓，坐标按 0..1 的比例给出，便于任意尺寸缩放
BOLT = [
    (0.58, 0.12), (0.30, 0.56), (0.46, 0.56),
    (0.40, 0.88), (0.70, 0.42), (0.53, 0.42),
]


def render(size: int) -> Image.Image:
    # 4 倍超采样后再缩小，得到平滑的圆角和斜边
    scale = 4
    box = size * scale
    img = Image.new("RGBA", (box, box), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    radius = int(box * 0.22)
    draw.rounded_rectangle([0, 0, box - 1, box - 1], radius=radius, fill=BLUE)
    draw.polygon([(x * box, y * box) for x, y in BOLT], fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        path = OUT / f"icon{size}.png"
        render(size).save(path, optimize=True)
        print(f"wrote {path.relative_to(OUT.parent)} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
