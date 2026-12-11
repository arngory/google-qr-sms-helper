#!/usr/bin/env python3
"""Generate the extension icons: a blue rounded square with a white bolt.

Usage: python3 scripts/make-icons.py
Requires Pillow: pip install pillow
"""
import pathlib

from PIL import Image, ImageDraw

OUT = pathlib.Path(__file__).resolve().parent.parent / "icons"
SIZES = (16, 32, 48, 128)
BLUE = (26, 115, 232, 255)        # Google Blue 600, the same colour as the panel
WHITE = (255, 255, 255, 255)

# Bolt outline in 0..1 coordinates so it scales to any size
BOLT = [
    (0.58, 0.12), (0.30, 0.56), (0.46, 0.56),
    (0.40, 0.88), (0.70, 0.42), (0.53, 0.42),
]


def render(size: int) -> Image.Image:
    # 4x supersampling, then downscale, for smooth corners and edges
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
