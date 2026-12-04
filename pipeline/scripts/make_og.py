"""Render the social share card (Open Graph / Twitter) → web/public/og.jpg (1200×630 JPEG).

Built from the site's own art (toraṇa arch, cosmic centrepiece, emblem) and type. Every figure on the card is a sum
over the compiled web/public/data/index.json, so run `uv run visvarupa compile` first; nothing is typed by hand.

    uv run --with playwright python pipeline/scripts/make_og.py          # uses Playwright's Chromium
    CHROME=/path/to/chrome uv run --with playwright python pipeline/scripts/make_og.py
"""
from __future__ import annotations

import io
import json
import os
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web" / "public"
OUT = WEB / "og.jpg"
W, H = 1200, 630

NAMES = {"mbh": "Mahābhārata", "ram": "Rāmāyaṇa", "veda": "Vedas", "gita": "Gītā", "upan": "Upaniṣads",
         "trika": "Kashmir Śaivism"}
ORDER = ["mbh", "ram", "veda", "upan", "gita", "trika"]


def page_html() -> str:
    idx = json.loads((WEB / "data" / "index.json").read_text(encoding="utf-8"))
    packs = {p["id"]: p for p in idx["packs"]}
    tot = lambda k: sum(int(p.get("counts", {}).get(k, 0)) for p in idx["packs"])  # noqa: E731
    verses, entities, edges = tot("spine_verses"), tot("entities"), tot("edges")
    a = lambda n: (WEB / "assets" / n).as_uri()  # noqa: E731
    texts = "".join(
        f'<li><i style="background:{packs[k]["accent"]}"></i>{NAMES[k]}</li>' for k in ORDER if k in packs)
    return f"""<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;1,500&family=Inter:wght@500;600&family=IBM+Plex+Mono:wght@500&family=Tiro+Devanagari+Sanskrit&display=block" rel="stylesheet">
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{ width: {W}px; height: {H}px; background: #090807; overflow: hidden; }}
  .card {{ position: relative; width: {W}px; height: {H}px; overflow: hidden; color: #f1e6cf; }}
  .arch {{ position: absolute; inset: -40px -60px; background: url("{a('arch-torana-frame.webp')}") center 38% / cover;
          opacity: .95; }}
  .centre {{ position: absolute; left: 50%; top: 36%; width: 1180px; height: 506px; transform: translate(-50%, -50%);
            background: url("{a('hero-visvarupa.webp')}") center / contain no-repeat; opacity: .62; mix-blend-mode: screen; }}
  .scrim {{ position: absolute; inset: 0;
           background: radial-gradient(ellipse 44% 52% at 50% 52%, rgba(9,8,7,.86) 0%, rgba(9,8,7,.55) 55%, rgba(9,8,7,0) 100%),
                       linear-gradient(180deg, rgba(9,8,7,0) 62%, rgba(9,8,7,.92) 100%); }}
  .frame {{ position: absolute; inset: 18px; border: 1px solid rgba(201,164,92,.42); }}
  .tick {{ position: absolute; width: 22px; height: 22px; border: 0 solid #c9a45c; }}
  .tl {{ top: -1px; left: -1px; border-top-width: 2px; border-left-width: 2px; }}
  .tr {{ top: -1px; right: -1px; border-top-width: 2px; border-right-width: 2px; }}
  .bl {{ bottom: -1px; left: -1px; border-bottom-width: 2px; border-left-width: 2px; }}
  .br {{ bottom: -1px; right: -1px; border-bottom-width: 2px; border-right-width: 2px; }}
  .inner {{ position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
           padding-bottom: 6px; }}
  .emblem {{ width: 78px; height: 78px; filter: drop-shadow(0 0 18px rgba(201,164,92,.35)); }}
  h1 {{ margin-top: 2px; font: 500 150px/1 "Cormorant Garamond", serif; letter-spacing: -.005em;
        text-shadow: 0 2px 30px rgba(0,0,0,.65); }}
  .sub {{ margin-top: 10px; display: flex; align-items: baseline; gap: 14px; font: italic 500 35px/1.2 "Cormorant Garamond", serif;
          color: #e6d8b8; text-shadow: 0 1px 14px rgba(0,0,0,.8); }}
  .deva {{ font: 400 33px/1.2 "Tiro Devanagari Sanskrit", serif; font-style: normal; color: #d9b36a; }}
  .dash {{ color: #c9a45c; font-style: normal; }}
  .rule {{ margin: 26px 0 22px; display: flex; align-items: center; gap: 12px; }}
  .rule b {{ display: block; width: 150px; height: 1px; background: linear-gradient(90deg, transparent, #c9a45c); }}
  .rule b + b {{ background: linear-gradient(90deg, #c9a45c, transparent); }}
  .rule s {{ display: block; width: 8px; height: 8px; border: 1px solid #c9a45c; transform: rotate(45deg); }}
  .lede {{ font: 500 18px/1 "Inter", sans-serif; letter-spacing: .26em; text-transform: uppercase; color: #efe2c4;
           text-shadow: 0 1px 10px rgba(0,0,0,.9); }}
  .stats {{ margin-top: 16px; font: 500 17px/1 "IBM Plex Mono", monospace; color: #d9b36a; letter-spacing: .02em;
            text-shadow: 0 1px 10px rgba(0,0,0,.9); }}
  .stats em {{ font-style: normal; color: #8f7c58; padding: 0 10px; }}
  ul {{ margin-top: 40px; padding: 15px 30px; display: flex; justify-content: center; gap: 26px; list-style: none;
        border-top: 1px solid rgba(201,164,92,.28); border-bottom: 1px solid rgba(201,164,92,.28);
        background: rgba(9,8,7,.55); font: 600 14px/1 "Inter", sans-serif; letter-spacing: .14em; text-transform: uppercase;
        color: #d6c8a6; }}
  li {{ display: flex; align-items: center; gap: 9px; }}
  li i {{ width: 8px; height: 8px; border-radius: 50%; box-shadow: 0 0 10px currentColor; }}
</style></head><body><div class="card">
  <div class="arch"></div><div class="centre"></div><div class="scrim"></div>
  <div class="frame"><span class="tick tl"></span><span class="tick tr"></span><span class="tick bl"></span><span class="tick br"></span></div>
  <div class="inner">
    <img class="emblem" src="{a('visvarupa-emblem.webp')}" alt="">
    <h1>Viśvarūpa</h1>
    <p class="sub"><span class="deva" lang="sa">विश्वरूप</span><span class="dash">—</span><span>The Cosmic Form of Indian Knowledge</span></p>
    <div class="rule"><b></b><s></s><b></b></div>
    <p class="lede">Every connection cites its verse</p>
    <p class="stats">{len(packs)} Sacred Texts<em>·</em>{verses:,} verses<em>·</em>{entities:,} entities<em>·</em>{edges:,} cited connections</p>
    <ul>{texts}</ul>
  </div>
</div></body></html>"""


def main() -> None:
    html = ROOT / "build" / "og.html"
    html.parent.mkdir(parents=True, exist_ok=True)
    html.write_text(page_html(), encoding="utf-8")
    exe = os.environ.get("CHROME")
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=exe or None, headless=True)
        page = browser.new_page(viewport={"width": W, "height": H}, device_scale_factor=2)
        page.goto(html.as_uri())
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(800)
        png = page.screenshot(type="png")
        browser.close()
    img = Image.open(io.BytesIO(png)).convert("RGB").resize((W, H), Image.LANCZOS)
    img.save(OUT, "JPEG", quality=88, optimize=True, progressive=True)
    print(json.dumps({"out": str(OUT.relative_to(ROOT)), "size": [W, H], "kb": OUT.stat().st_size // 1024}))


if __name__ == "__main__":
    main()
