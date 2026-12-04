"""Slice and optimise the Phase 4 copperplate assets: web/public/images/* → web/public/assets/**.webp

    uv run python pipeline/scripts/process_assets.py

Originals are never modified. Deterministic: same inputs → byte-identical outputs.

* sheet-mechanics-icons (4×3)      → assets/icons/<name>.webp      256×256, transparent gold (un-blended from black)
* sheet-figures-medallions (4×2)   → assets/figures/<name>.webp    320×320, circular alpha mask
* visvarupa-emblem                 → assets/visvarupa-emblem{,-160}.webp (transparent) + web/public/favicon.png,
                                     apple-touch-icon.png
* hero / arch / banners            → assets/<name>.webp (≤ 1600 w) and <name>-800.webp (mobile srcset)
* plates (every images/plate-*)    → assets/plate-*.webp (≤ 900 w, < 120 KB) + plate-*-480.webp
* images/about/* (personal photos) → assets/about/<name>.webp (≤ 1200 px, EXIF-orientation applied, metadata
                                     dropped) and <name>-600.webp (gallery srcset) for the #/about colophon
* assets/assets.json               → {path: {w, h, bytes, q}} so the web app can reserve space (no layout shift)

Each file is encoded at quality 84 / method 6 and stepped down only if it would exceed its size budget.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "web/public/images"
OUT = ROOT / "web/public/assets"
PUBLIC = ROOT / "web/public"
EXTS = {".png", ".jpg", ".jpeg", ".webp"}

ICONS = [["curse", "boon", "vow", "conflict"], ["prophecy", "person", "place", "object"],
         ["concept", "text", "bridge", "event"]]
FIGURES = [["vyasa", "valmiki", "krishna", "rama"], ["bhishma", "draupadi", "hanuman", "abhinavagupta"]]
WIDE = ["hero-visvarupa", "arch-torana-frame", "banner-comparator", "banner-karma-chains", "banner-renaissance"]
# every images/plate-<name>.(png|jpg|webp) is a Sacred Text's bookplate (manifest ui.plate = "plate-<name>"): a
# contributor drops the art in and re-runs this script; a pack without a plate gets an engraved title plate in the app
PLATES = sorted({p.stem for p in SRC.iterdir() if p.suffix.lower() in EXTS and p.stem.startswith("plate-")}) \
    if SRC.exists() else []
ABOUT = ["portrait-main", "art-shiva-nandi", "art-dhyana-neon", "art-dhyana-meadow"]

KB = 1024
BUDGET = {"icon": 15 * KB, "figure": 40 * KB, "plate": 120 * KB, "wide": 220 * KB, "emblem": 60 * KB,
          "photo": 180 * KB, "photo-600": 70 * KB}
DARK = 56  # max-channel threshold separating engraving from the black ground (after a median filter)

manifest: dict[str, dict] = {}


def find(stem: str, base: Path = SRC) -> Path:
    for p in sorted(base.iterdir()):
        if p.suffix.lower() in EXTS and p.stem.lower() == stem.lower():
            return p
    raise FileNotFoundError(f"{stem}.(png|jpg|jpeg|webp) not found in {base}")


def fit_box(img: Image.Image, maxd: int) -> Image.Image:
    """Longest side ≤ maxd, aspect kept."""
    if max(img.size) <= maxd:
        return img
    s = maxd / max(img.size)
    return img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)


LADDER = [(84, 100), (84, 80), (84, 70), (80, 60), (76, 50), (72, 45), (68, 40), (64, 35), (60, 30), (56, 30), (52, 30)]


def save(img: Image.Image, rel: str, budget: int) -> None:
    """Quality 84 / method 6 first; step down (colour quality, alpha quality) only as far as the budget needs."""
    path = OUT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    steps = LADDER if img.mode == "RGBA" else [(q, 100) for q in range(84, 47, -4)]
    for q, aq in steps:
        img.save(path, "WEBP", quality=q, method=6, alpha_quality=aq, exact=False)
        size = path.stat().st_size
        if size <= budget:
            break
    manifest[rel] = {"w": img.width, "h": img.height, "bytes": size, "q": q,
                     **({"alpha_q": aq} if img.mode == "RGBA" else {}), "ok": size <= budget}


def content_bbox(img: Image.Image) -> tuple[int, int, int, int] | None:
    """Bounding box of the engraving: max channel > DARK after a 5-px median filter (drops stray specks)."""
    lum = Image.fromarray(np.asarray(img.convert("RGB")).max(axis=2).astype(np.uint8))
    mask = lum.filter(ImageFilter.MedianFilter(5)).point(lambda v: 255 if v > DARK else 0)
    return mask.getbbox()


def square_around(img: Image.Image, box: tuple[int, int, int, int], pad: float) -> Image.Image:
    """Square crop centred on box with relative padding; areas outside the source are filled with black."""
    x0, y0, x1, y1 = box
    side = int(round(max(x1 - x0, y1 - y0) * (1 + 2 * pad)))
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    left, top = int(round(cx - side / 2)), int(round(cy - side / 2))
    canvas = Image.new("RGB", (side, side), (0, 0, 0))
    canvas.paste(img.crop((max(left, 0), max(top, 0), min(left + side, img.width), min(top + side, img.height))),
                 (max(-left, 0), max(-top, 0)))
    return canvas


def unblend_from_black(img: Image.Image, lo: int = 18, hi: int = 190) -> Image.Image:
    """Gold-on-black → gold with alpha. observed = colour·α over black, so α = clip((L-lo)/(hi-lo)) and
    colour = observed/α. Works on obsidian and parchment alike."""
    a = np.asarray(img.convert("RGB")).astype(np.float32)
    lum = a.max(axis=2)
    alpha = np.clip((lum - lo) / (hi - lo), 0, 1)
    rgb = np.where(alpha[..., None] > 0, np.clip(a / np.maximum(alpha[..., None], 1e-3), 0, 255), 0)
    out = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def detail_in_alpha(rgba: Image.Image, blur: float = 8) -> Image.Image:
    """Line art: the engraving's detail lives in α; a smoothed gold RGB costs almost nothing to encode."""
    a = np.asarray(rgba).copy()
    a[..., :3] = np.asarray(Image.fromarray(a[..., :3]).filter(ImageFilter.GaussianBlur(blur)))
    return Image.fromarray(a, "RGBA")


def circle_mask(size: int, inset: float = 1.0, ss: int = 4) -> Image.Image:
    big = size * ss
    yy, xx = np.mgrid[0:big, 0:big]
    r = big / 2 - inset * ss
    m = ((xx - big / 2 + 0.5) ** 2 + (yy - big / 2 + 0.5) ** 2 <= r * r).astype(np.uint8) * 255
    return Image.fromarray(m, "L").resize((size, size), Image.LANCZOS)


def grid_cells(img: Image.Image, cols: int, rows: int):
    cw, ch = img.width / cols, img.height / rows
    for r in range(rows):
        for c in range(cols):
            yield r, c, img.crop((round(c * cw), round(r * ch), round((c + 1) * cw), round((r + 1) * ch)))


def fit_width(img: Image.Image, maxw: int) -> Image.Image:
    if img.width <= maxw:
        return img
    return img.resize((maxw, round(img.height * maxw / img.width)), Image.LANCZOS)


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)

    # 1. mechanics icons — trimmed, padded square, transparent gold
    sheet = Image.open(find("sheet-mechanics-icons")).convert("RGB")
    for r, c, cell in grid_cells(sheet, 4, 3):
        box = content_bbox(cell)
        if not box:
            raise RuntimeError(f"icon cell {r},{c} is empty")
        sq = square_around(cell, box, pad=0.07).resize((256, 256), Image.LANCZOS)
        save(detail_in_alpha(unblend_from_black(sq)), f"icons/{ICONS[r][c]}.webp", BUDGET["icon"])

    # 2. figure medallions — trimmed to the gold ring, circular alpha
    sheet = Image.open(find("sheet-figures-medallions")).convert("RGB")
    for r, c, cell in grid_cells(sheet, 4, 2):
        box = content_bbox(cell)
        if not box:
            raise RuntimeError(f"figure cell {r},{c} is empty")
        sq = square_around(cell, box, pad=0.01).resize((320, 320), Image.LANCZOS).convert("RGBA")
        sq.putalpha(circle_mask(320, inset=1.0))
        save(sq, f"figures/{FIGURES[r][c]}.webp", BUDGET["figure"])

    # 3. emblem (transparent) + favicons
    em = Image.open(find("visvarupa-emblem")).convert("RGB")
    em = square_around(em, content_bbox(em), pad=0.02)
    for size, rel in ((512, "visvarupa-emblem.webp"), (160, "visvarupa-emblem-160.webp")):
        save(unblend_from_black(em.resize((size, size), Image.LANCZOS)), rel, BUDGET["emblem"])
    # small marks (header 28 px, footer, favicon): the hairline engraving vanishes when downscaled, so the
    # strokes are dilated first (a bolder "mark" cut of the same emblem)
    bold = em.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MaxFilter(7))
    save(unblend_from_black(bold.resize((96, 96), Image.LANCZOS), lo=10, hi=150), "visvarupa-mark.webp", BUDGET["icon"])
    fav = unblend_from_black(bold.resize((64, 64), Image.LANCZOS), lo=10, hi=150)
    fav.save(PUBLIC / "favicon.png", optimize=True)
    touch = Image.new("RGB", (180, 180), (9, 8, 7))
    touch.paste(em.resize((160, 160), Image.LANCZOS), (10, 10))
    touch.save(PUBLIC / "apple-touch-icon.png", optimize=True)
    manifest["../favicon.png"] = {"w": 64, "h": 64, "bytes": (PUBLIC / "favicon.png").stat().st_size, "q": None, "ok": True}

    # 4. hero, arch and banners (≤ 1600 w) + 800 w mobile variants
    for stem in WIDE:
        im = Image.open(find(stem)).convert("RGB")
        save(fit_width(im, 1600), f"{stem}.webp", BUDGET["wide"])
        save(fit_width(im, 800), f"{stem}-800.webp", BUDGET["wide"] // 3)

    # 5. plates (≤ 900 w) + 480 w cuts for thumbnails / card srcsets. Every plate frame in the app is landscape
    #    (object-fit: cover at 50% 42%), so art taller than 4:3 is cut to 4:3 around that same focal point: nothing
    #    that is ever shown is lost, and a portrait plate costs no more bytes than the rest
    for stem in PLATES:
        im = Image.open(find(stem)).convert("RGB")
        if im.height > im.width * 0.75:
            h = round(im.width * 0.75)
            top = round((im.height - h) * 0.42)
            im = im.crop((0, top, im.width, top + h))
        # very finely engraved art can miss the budget even at the quality floor: narrow it a little, never overshoot
        for w in (900, 860, 820, 780):
            save(fit_width(im, w), f"{stem}.webp", BUDGET["plate"])
            if manifest[f"{stem}.webp"]["ok"]:
                break
        save(fit_width(im, 480), f"{stem}-480.webp", BUDGET["plate"] // 3)

    # 6. personal photos for the #/about colophon: orientation from EXIF first (portraits never lie sideways), then
    #    ≤ 1200 px; WebP is written without EXIF, so camera/location metadata never ships
    about = SRC / "about"
    if about.exists():
        for stem in ABOUT:
            im = ImageOps.exif_transpose(Image.open(find(stem, about))).convert("RGB")
            save(fit_box(im, 1200), f"about/{stem}.webp", BUDGET["photo"])
            save(fit_box(im, 600), f"about/{stem}-600.webp", BUDGET["photo-600"])

    (OUT / "assets.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n", encoding="utf-8",
                                     newline="\n")
    # typed width/height table for the web app (reserve space → zero layout shift); generated, do not edit
    dims = {k[:-5]: [v["w"], v["h"]] for k, v in sorted(manifest.items()) if k.endswith(".webp")}
    (ROOT / "web/src/lib/assets.gen.ts").write_text(
        "// GENERATED by pipeline/scripts/process_assets.py – do not edit.\n"
        "// Optimised WebP under public/assets/: path (without .webp) → [width, height].\n"
        f"export const ASSET_DIMS: Record<string, [number, number]> = {json.dumps(dims, ensure_ascii=False)};\n",
        encoding="utf-8", newline="\n")
    bad = {k: v for k, v in manifest.items() if not v["ok"]}
    total = sum(v["bytes"] for v in manifest.values())
    print(json.dumps({"files": len(manifest), "total_kb": round(total / KB, 1), "over_budget": bad,
                      "sizes_kb": {k: round(v["bytes"] / KB, 1) for k, v in sorted(manifest.items())},
                      "quality": {k: v["q"] for k, v in sorted(manifest.items()) if v["q"] != 84}}, ensure_ascii=False))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
