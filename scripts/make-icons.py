#!/usr/bin/env python3
"""Draws the extension icons (a picture frame on a rounded square).

No dependencies: shapes are signed-distance functions, supersampled, and
written out as PNGs by hand. Run from the repo root: python3 scripts/make-icons.py
"""
import struct
import zlib
from pathlib import Path

SIZES = (16, 32, 48, 128)
SAMPLES = 4
TOP, BOTTOM = (92, 110, 240), (58, 78, 196)
WHITE = (255, 255, 255)


def rounded_box(x, y, cx, cy, hw, hh, r):
    dx, dy = abs(x - cx) - (hw - r), abs(y - cy) - (hh - r)
    outside = (max(dx, 0) ** 2 + max(dy, 0) ** 2) ** 0.5
    return outside + min(max(dx, dy), 0) - r


def in_triangle(x, y, a, b, c):
    def side(p, q):
        return (x - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (y - q[1])

    d1, d2, d3 = side(a, b), side(b, c), side(c, a)
    return not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0))


def sample(x, y):
    """Colour and alpha at a point in the unit square."""
    if rounded_box(x, y, 0.5, 0.5, 0.5, 0.5, 0.22) > 0:
        return (0, 0, 0), 0.0
    background = tuple(t + (b - t) * y for t, b in zip(TOP, BOTTOM))
    frame = rounded_box(x, y, 0.5, 0.5, 0.31, 0.25, 0.07)
    if frame > 0:
        return background, 1.0
    if frame > -0.075:
        return WHITE, 1.0
    sun = (x - 0.375) ** 2 + (y - 0.42) ** 2 < 0.058 ** 2
    hill = in_triangle(x, y, (0.30, 0.70), (0.56, 0.42), (0.80, 0.70))
    return (WHITE if sun or hill else background), 1.0


def render(size):
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            r = g = b = a = 0.0
            for sy in range(SAMPLES):
                for sx in range(SAMPLES):
                    colour, alpha = sample((px + (sx + 0.5) / SAMPLES) / size, (py + (sy + 0.5) / SAMPLES) / size)
                    r, g, b, a = r + colour[0] * alpha, g + colour[1] * alpha, b + colour[2] * alpha, a + alpha
            n = SAMPLES * SAMPLES
            row += bytes((*(round(c / a) if a else 0 for c in (r, g, b)), round(255 * a / n)))
        rows.append(bytes(row))
    return b"".join(rows)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def png(size):
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(render(size), 9)) + chunk(b"IEND", b"")


if __name__ == "__main__":
    out = Path("icons")
    out.mkdir(exist_ok=True)
    for size in SIZES:
        (out / f"icon-{size}.png").write_bytes(png(size))
        print(f"icons/icon-{size}.png")
