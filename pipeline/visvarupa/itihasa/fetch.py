"""`visvarupa fetch`: download Itihāsa sources into data/raw/<source>/ (gitignored) with FETCH.json.

Polite & resumable: generic User-Agent (no personal data), per-file skip-if-present, retries with backoff,
honours HTTP 429 Retry-After. Downloaded files are treated as untrusted data – nothing in them is executed.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from pathlib import Path

from ..util import log, sha256_file, write_json
from . import raw_dir

UA = "visvarupa-fetch/0.1 (+open-source research pipeline)"
IITK = "https://heritage.iitk.ac.in/api"
PG = "https://gutenberg.pglaf.org"

SOURCES: dict[str, dict] = {
    "bori-ce-mbh": {
        "kind": "http", "title": "Mahābhārata, BORI Critical Edition – electronic text (J.D. Smith), Unicode Roman",
        "licence": "Electronic text © Bhandarkar Oriental Research Institute, Pune, 1999 – local use only",
        "redistribute": False,
        "files": [(f"MBh{n:02d}.txt", f"https://indology.info/bombay/mahabharata/text/UR/MBh{n:02d}.txt")
                  for n in range(19)],
    },
    "mbh-align-copy": {
        "kind": "git", "title": "shreevatsa/mahabharata-align-copy (Ganguli clean text + Brodbeck & Black CE↔Ganguli "
                                 "concordance + Ganguli↔Dutt mapping)",
        "url": "https://github.com/shreevatsa/mahabharata-align-copy", "licence": "MIT (repo); texts public domain",
        "redistribute": True,
    },
    "kmg-pg": {
        "kind": "http", "title": "K.M. Ganguli, The Mahabharata (Project Gutenberg #15474–15477)",
        "licence": "Public domain (Project Gutenberg)", "redistribute": True,
        "files": [(f"pg{n}.txt", f"{PG}/{'/'.join(str(n)[:-1])}/{n}/{n}-0.txt") for n in (15474, 15475, 15476, 15477)],
    },
    "mnd-mbh": {
        "kind": "archive", "title": "M.N. Dutt, A Prose English Translation of the Mahabharata (1895–1905), "
                                     "Internet Archive DjVu OCR",
        "licence": "Public domain", "redistribute": True,
        "items": ["in.ernet.dli.2015.142209", "aproseenglishtr00duttgoog", "aproseenglishtr01duttgoog",
                  "dli.ministry.19298", "india.history.resource.94311", "in.ernet.dli.2015.142208",
                  "in.ernet.dli.2015.142210", "india.history.resource.118365", "india.history.resource.118372"],
    },
    "iitk-vram": {
        "kind": "iitk", "title": "Vālmīki Rāmāyaṇa – IIT Kanpur Heritage (RSVP Tirupati edition), mūla Sanskrit only",
        "licence": "HCAL (Heritage Content Access Licence) – mūla text; translations NOT fetched",
        "redistribute": False, "text": "VRAM",
    },
    "mnd-ram": {
        "kind": "archive", "title": "M.N. Dutt, The Ramayana (1891–94), Internet Archive DjVu OCR (all 7 kāṇḍas)",
        "licence": "Public domain (CC PDM 1.0 on the IA item)", "redistribute": True,
        "items": ["Valmiki_Ramayana_English_Prose_Translation_7_volumes_by_Manmatha_Nath_Dutt_1891_to_1894",
                  "TheRamayanaUttaraKandam", "in.ernet.dli.2015.277390", "india.history.resource.78151"],
        "files": [("pg57265.txt", f"{PG}/5/7/2/6/57265/57265-0.txt")],
    },
    "dcs-ram": {
        "kind": "git-sparse", "title": "Digital Corpus of Sanskrit – Rāmāyaṇa (Baroda Critical Edition), CoNLL-U",
        "url": "https://github.com/OliverHellwig/sanskrit", "paths": ["dcs/data/conllu/files/Rāmāyaṇa"],
        "licence": "CC BY 4.0 (stated in DCS README)", "redistribute": True,
    },
}

_lock = threading.Lock()


def _get(url: str, binary: bool = True, tries: int = 6, timeout: int = 60) -> bytes:
    delay = 2.0
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise
            wait = float(exc.headers.get("Retry-After") or delay) if exc.code in (429, 503) else delay
            log(f"  HTTP {exc.code} {url} – retry in {wait:.0f}s")
            time.sleep(min(wait, 120))
        except Exception as exc:  # timeouts, resets
            log(f"  {type(exc).__name__} {url} – retry in {delay:.0f}s")
            time.sleep(delay)
        delay = min(delay * 2, 60)
    raise RuntimeError(f"failed after {tries} tries: {url}")


def _download(url: str, dest: Path) -> dict:
    if dest.exists() and dest.stat().st_size > 0:
        return {"file": dest.name, "bytes": dest.stat().st_size, "cached": True, "url": url}
    data = _get(url)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    tmp.write_bytes(data)
    tmp.replace(dest)
    return {"file": dest.name, "bytes": len(data), "cached": False, "url": url}


def _write_manifest(sid: str, meta: dict, files: list[dict]) -> dict:
    d = raw_dir(sid)
    for f in files:
        p = d / f["file"]
        if p.exists():
            f["sha256"] = sha256_file(p)
    man = {"source": sid, "title": meta["title"], "licence": meta["licence"],
           "redistribute": meta["redistribute"], "retrieved": date.today().isoformat(),
           "files": sorted(files, key=lambda f: f["file"])}
    write_json(d / "FETCH.json", man)
    return {"source": sid, "files": len(files), "bytes": sum(f.get("bytes", 0) for f in files)}


# ---------------------------------------------------------------------------------------------------
def fetch_http(sid: str, meta: dict) -> dict:
    files = []
    for name, url in meta.get("files", []):
        try:
            files.append(_download(url, raw_dir(sid) / name))
        except urllib.error.HTTPError as exc:
            alt = url.replace("-0.txt", ".txt") if "-0.txt" in url else None  # PG: some books lack the -0 variant
            if exc.code == 404 and alt:
                files.append(_download(alt, raw_dir(sid) / name))
            else:
                raise
    return _write_manifest(sid, meta, files)


def fetch_archive(sid: str, meta: dict) -> dict:
    out = []
    for item in meta["items"]:
        try:
            md = json.loads(_get(f"https://archive.org/metadata/{urllib.parse.quote(item)}"))
        except Exception as exc:
            log(f"  archive item {item}: {exc}")
            continue
        for f in md.get("files", []):
            name = f.get("name", "")
            if not name.endswith("_djvu.txt"):
                continue
            safe = f"{item}__{name}".replace("/", "_")
            url = f"https://archive.org/download/{urllib.parse.quote(item)}/{urllib.parse.quote(name)}"
            try:
                rec = _download(url, raw_dir(sid) / safe)
                rec["item"] = item
                rec["title"] = md.get("metadata", {}).get("title")
                out.append(rec)
            except Exception as exc:
                log(f"  {item}/{name}: {exc}")
    for name, url in meta.get("files", []):
        out.append(_download(url, raw_dir(sid) / name))
    return _write_manifest(sid, meta, out)


def fetch_git(sid: str, meta: dict, sparse: list[str] | None = None) -> dict:
    d = raw_dir(sid)
    if not (d / ".git").exists():
        if d.exists():
            shutil.rmtree(d)
        d.parent.mkdir(parents=True, exist_ok=True)
        cmd = ["git", "-c", "core.quotepath=off", "clone", "--depth", "1"]
        if sparse:
            cmd += ["--filter=blob:none", "--sparse"]
        subprocess.run(cmd + [meta["url"], str(d)], check=True)
        if sparse:
            subprocess.run(["git", "-C", str(d), "sparse-checkout", "set", "--no-cone", *sparse], check=True)
    head = subprocess.run(["git", "-C", str(d), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    n = sum(1 for p in d.rglob("*") if p.is_file() and ".git" not in p.parts)
    man = {"source": sid, "title": meta["title"], "licence": meta["licence"], "redistribute": meta["redistribute"],
           "retrieved": date.today().isoformat(), "url": meta["url"], "commit": head, "files_count": n}
    write_json(d.parent / f"{sid}.FETCH.json", man)
    return {"source": sid, "commit": head, "files": n}


def fetch_iitk(sid: str, meta: dict, workers: int = 4) -> dict:
    """Crawl mūla verses: texts/VRAM/sections → kāṇḍa → sarga → per-verse /moolam/. Per-sarga JSON cache."""
    d = raw_dir(sid)
    (d / "sarga").mkdir(parents=True, exist_ok=True)
    tree_p = d / "sections.json"
    if not tree_p.exists():
        kandas = json.loads(_get(f"{IITK}/texts/{meta['text']}/sections/"))
        tree = []
        for k in kandas:
            kd = json.loads(_get(f"{IITK}/sections/{k['id']}/"))
            tree.append({"kanda": k["hierarchical_label"], "title_iast": k.get("title_iast"), "id": k["id"],
                         "verse_count": k.get("verse_count"),
                         "sargas": [{"id": s["id"], "label": s["hierarchical_label"],
                                     "verse_count": s.get("verse_count"), "title_iast": s.get("title_iast")}
                                    for s in kd.get("subsections", [])]})
        write_json(tree_p, tree)
    tree = json.loads(tree_p.read_text(encoding="utf-8"))
    todo = [(k, s) for k in tree for s in k["sargas"] if not (d / "sarga" / f"{s['label']}.json").exists()]
    log(f"  iitk: {sum(len(k['sargas']) for k in tree)} sargas, {len(todo)} to fetch")
    done = 0

    def one_sarga(k: dict, s: dict) -> int:
        sec = json.loads(_get(f"{IITK}/sections/{s['id']}/"))
        verses = sec.get("verses", [])
        out = []
        for v in verses:
            ref = v["ref"]
            path = "/".join(ref.split("."))
            try:
                mv = json.loads(_get(f"{IITK}/{meta['text']}/{path}/moolam/"))
                out.append({"ref": ref, "unit_type": v.get("unit_type"), "text": mv.get("text"),
                            "meter": mv.get("meter"), "script": mv.get("script")})
            except urllib.error.HTTPError as exc:
                out.append({"ref": ref, "unit_type": v.get("unit_type"), "error": exc.code})
        rec = {"label": s["label"], "id": s["id"], "title_iast": s.get("title_iast"),
               "verse_count": s.get("verse_count"), "verses": out}
        p = d / "sarga" / f"{s['label']}.json"
        p.with_suffix(".part").write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
        p.with_suffix(".part").replace(p)
        return len(out)

    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(one_sarga, k, s): s["label"] for k, s in todo}
        for f in as_completed(futs):
            try:
                n = f.result()
                with _lock:
                    done += 1
                    if done % 25 == 0:
                        log(f"  iitk: {done}/{len(todo)} sargas (last {futs[f]}: {n} verses)")
            except Exception as exc:
                log(f"  iitk sarga {futs[f]} failed: {exc}")
    # repair pass: re-request only verses that failed (HTTP errors) in already-cached sargas
    repaired, still = 0, 0
    for p in sorted((d / "sarga").glob("*.json")):
        rec = json.loads(p.read_text(encoding="utf-8"))
        bad = [v for v in rec["verses"] if "error" in v or not v.get("text")]
        if not bad:
            continue
        for v in bad:
            try:
                mv = json.loads(_get(f"{IITK}/{meta['text']}/{'/'.join(v['ref'].split('.'))}/moolam/"))
                v.clear()
                v.update({"ref": mv["verse"]["ref"], "unit_type": mv["verse"].get("unit_type"), "text": mv.get("text"),
                          "meter": mv.get("meter"), "script": mv.get("script")})
                repaired += 1
            except Exception as exc:
                v["error"] = getattr(exc, "code", str(exc))
                still += 1
        if any("error" in v and "incipit" not in v for v in rec["verses"]):
            try:  # keep the edition's own first line for verses whose full text the API does not serve
                sec = json.loads(_get(f"{IITK}/sections/{rec['id']}/"))
                inc = {x["ref"]: x.get("incipit") for x in sec.get("verses", [])}
                for v in rec["verses"]:
                    if "error" in v and inc.get(v["ref"]):
                        v["incipit"] = inc[v["ref"]]
            except Exception as exc:
                log(f"  incipit fetch failed for {rec['label']}: {exc}")
        p.write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    log(f"  iitk repair: {repaired} repaired, {still} still failing")
    files = [{"file": f"sarga/{p.name}", "bytes": p.stat().st_size} for p in sorted((d / "sarga").glob("*.json"))]
    res = _write_manifest(sid, meta, files)
    res.update({"repaired": repaired, "still_failing": still})
    return res


def run_fetch(sources: list[str] | None = None, workers: int = 3) -> dict:
    sel = sources or list(SOURCES)
    results = {}
    for sid in sel:
        meta = SOURCES.get(sid)
        if not meta:
            results[sid] = {"error": f"unknown source; choose from {sorted(SOURCES)}"}
            continue
        log(f"fetch {sid} ({meta['kind']})")
        try:
            k = meta["kind"]
            if k == "http":
                results[sid] = fetch_http(sid, meta)
            elif k == "archive":
                results[sid] = fetch_archive(sid, meta)
            elif k == "git":
                results[sid] = fetch_git(sid, meta)
            elif k == "git-sparse":
                results[sid] = fetch_git(sid, meta, sparse=meta["paths"])
            elif k == "iitk":
                results[sid] = fetch_iitk(sid, meta, workers=max(1, workers))
        except Exception as exc:
            results[sid] = {"error": f"{type(exc).__name__}: {exc}"}
            log(f"  !! {sid}: {exc}")
    return results
