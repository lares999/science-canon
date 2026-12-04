"""Vendor the fonts and emblem the server-side Open Graph cards (api/og.js → api/_lib/ogcard.js) render with.

The cards are drawn by resvg (Rust, rustybuzz shaping) inside a Vercel function. It loads no system fonts, so the
site's typefaces are committed as small static subsets under api/_og/fonts/ (all SIL Open Font Licence 1.1; each
family's OFL text sits beside it). Variable fonts are pinned to the one instance the cards use, then subset to Latin +
IAST diacritics (and, for Tiro, all of Devanāgarī with every layout feature kept, so conjuncts shape correctly).

    uv run --with fonttools python pipeline/scripts/make_og_fonts.py

Re-run only to change a typeface or a subset; the outputs are deterministic for a given google/fonts revision.
"""

from __future__ import annotations

import io
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "api" / "_og"
FONTS = OUT / "fonts"
GF = "https://raw.githubusercontent.com/google/fonts/main/ofl"

# Latin + IAST: Basic Latin, Latin-1, Latin Extended-A, combining diacritics (decomposed r̥ / l̥), Latin Extended
# Additional (ṛ ṣ ṭ ḍ ṇ ḥ ṃ ḷ …), general punctuation, arrows (→ ↔), dotted circle
LATIN = [*range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x300, 0x370), *range(0x1E00, 0x1F00),
         *range(0x2000, 0x2070), *range(0x2190, 0x2200), 0x2032, 0x25CC, 0x25CF]
DEVANAGARI = [*range(0x900, 0x980), *range(0xA8E0, 0xA900), *range(0x1CD0, 0x1D00), 0x200C, 0x200D]

# (output file, unique family name, google/fonts path, OFL dir, variable-axis pins, unicodes)
SPECS = [
    ("cormorant-500.ttf", "VR Cormorant", "cormorantgaramond/CormorantGaramond%5Bwght%5D.ttf", "cormorantgaramond",
     {"wght": 500}, LATIN),
    ("cormorant-italic-500.ttf", "VR Cormorant Italic", "cormorantgaramond/CormorantGaramond-Italic%5Bwght%5D.ttf",
     "cormorantgaramond", {"wght": 500}, LATIN),
    ("source-serif-4-400.ttf", "VR Source Serif", "sourceserif4/SourceSerif4%5Bopsz,wght%5D.ttf", "sourceserif4",
     {"wght": 400, "opsz": 20}, LATIN),
    ("ibm-plex-mono-500.ttf", "VR Plex Mono", "ibmplexmono/IBMPlexMono-Medium.ttf", "ibmplexmono", None, LATIN),
    ("tiro-devanagari-sanskrit.ttf", "VR Tiro", "tirodevanagarisanskrit/TiroDevanagariSanskrit-Regular.ttf",
     "tirodevanagarisanskrit", None, LATIN + DEVANAGARI),
]


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "visvarupa-font-vendor"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def rename(font: TTFont, family: str) -> None:
    """One unique family per file, style Regular: the card SVG names the exact face it wants (no style matching)."""
    name = font["name"]
    ps = family.replace(" ", "")
    for rec in list(name.names):
        if rec.nameID in (1, 2, 3, 4, 6, 16, 17, 21, 22):
            name.removeNames(nameID=rec.nameID)
    for nid, val in ((1, family), (2, "Regular"), (3, f"{ps}-og"), (4, family), (6, ps)):
        name.setName(val, nid, 3, 1, 0x409)
        name.setName(val, nid, 1, 0, 0)
    os2 = font["OS/2"]
    os2.fsSelection = (os2.fsSelection & ~0b1100001) | 0b1000000  # clear ITALIC/BOLD/REGULAR, set REGULAR
    font["head"].macStyle = 0


def build(spec) -> int:
    fname, family, path, ofl, pins, unicodes = spec
    font = TTFont(io.BytesIO(fetch(f"{GF}/{path}")))
    if pins:
        font = instancer.instantiateVariableFont(font, pins)
        if "wght" in pins:
            font["OS/2"].usWeightClass = int(pins["wght"])
    opts = subset.Options()
    # fontTools' default feature list keeps every Indic shaping feature (akhn, rphf, half, pres, abvs, blws …) and
    # kerning / marks; stylistic sets and swashes (most of Cormorant's bulk) are dropped. Lining figures for stats.
    opts.layout_features = [*subset.Options().layout_features, "lnum", "pnum", "tnum"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.notdef_outline = True
    opts.hinting = False
    opts.glyph_names = False
    opts.drop_tables += ["DSIG"]
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=unicodes)
    sub.subset(font)
    rename(font, family)
    FONTS.mkdir(parents=True, exist_ok=True)
    font.save(FONTS / fname)
    (FONTS / f"OFL-{ofl}.txt").write_bytes(fetch(f"{GF}/{ofl}/OFL.txt"))
    return (FONTS / fname).stat().st_size


def emblem() -> int:
    src = ROOT / "web" / "public" / "assets" / "visvarupa-emblem-160.webp"
    im = Image.open(src).convert("RGBA")
    p = OUT / "emblem.png"
    im.save(p, optimize=True)
    return p.stat().st_size


def main() -> None:
    total = 0
    for spec in SPECS:
        n = build(spec)
        total += n
        print(f"{spec[0]:34s} {n:>8,d} B  ({spec[1]})")
    e = emblem()
    print(f"{'emblem.png':34s} {e:>8,d} B")
    print(f"total {total + e:,d} B")


if __name__ == "__main__":
    main()
