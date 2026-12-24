#!/usr/bin/env python3
"""Writes public/glyphs.mjs: the letter shapes of Inter as paths, for the print templates.

A PDF with outlines prints the same everywhere and needs no embedded font.
Run it only when the fonts change: pip install fonttools brotli && python3 scripts/glyphs.py
"""
import json
from pathlib import Path

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
UNITS = 1000
# Latin for the languages of Europe and common punctuation. More would only make the file larger.
CHARACTERS = {*range(0x20, 0x7F), *range(0xA0, 0x180), 0x218, 0x219, 0x21A, 0x21B, 0x1E9E, *map(ord, "–—‘’‚“”„•…‹›€™→")}


class PathPen(BasePen):
    """Collects M, L, Q, C and z in whole units with y pointing down."""

    def __init__(self, glyphs, scale):
        super().__init__(glyphs)
        self.scale = scale
        self.path = ""

    def add(self, command, *points):
        self.path += command + " ".join(f"{round(x * self.scale)} {round(-y * self.scale)}" for x, y in points)

    def _moveTo(self, p):
        self.add("M", p)

    def _lineTo(self, p):
        self.add("L", p)

    def _qCurveToOne(self, a, b):
        self.add("Q", a, b)

    def _curveToOne(self, a, b, c):
        self.add("C", a, b, c)

    def _closePath(self):
        self.path += "z"


def outlines(name):
    font = TTFont(ROOT / "public/fonts" / f"{name}.woff2")
    glyphs = font.getGlyphSet()
    scale = UNITS / font["head"].unitsPerEm
    result = {}
    for code, glyph in sorted(font.getBestCmap().items()):
        if code not in CHARACTERS:
            continue
        pen = PathPen(glyphs, scale)
        glyphs[glyph].draw(pen)
        result[chr(code)] = [round(glyphs[glyph].width * scale), pen.path]
    return result


lines = [
    "// Letter shapes of Inter, made by scripts/glyphs.py from the fonts in public/fonts (SIL OFL, see fonts/OFL-inter.txt).",
    f"// Every character has its width and outline, {UNITS} units per em, y pointing down.",
]
for weight in ("bold", "regular"):
    lines.append(f"export const {weight} = {json.dumps(outlines('inter-brand-' + weight), ensure_ascii=False, separators=(',', ':'))};")
(ROOT / "public/glyphs.mjs").write_text("\n".join(lines) + "\n", encoding="utf-8")
