"""`visvarupa gloss build|status|claim|complete|promote <pack-slug>`: the in-agent study-rendering workqueue.

Some verses have Sanskrit but no public-domain Indian translation that can be aligned to them. For those, a subagent
writes a **study rendering**: English made fresh from the committed Sanskrit, following workqueue/GLOSS_SPEC.md (no
external API, CLAUDE.md rules 3 and 5, Phase 11). The protocol mirrors the extraction queue (`visvarupa queue …`):

- `build` batches every verse that has Sanskrit and no English after the overlay merge (or only the loci of
  `--loci-file`), by spine unit, ≤ 60 verses and ≤ ~7,000 IAST characters per batch. A batch file is self-contained:
  the spec's rules, then each verse's locus, Devanāgarī, IAST, speaker / turn and unit. Re-running keeps every
  claimed, done or needs-fix batch and its file.
- `claim`, `status`: as `queue`. State is workqueue/gloss-<slug>/state.json, guarded by a lock file.
- `complete` gates out/<id>.json (workqueue/gloss.schema.json + the checks of `validate_output`); failures become
  `needs-fix` with their reasons in the state.
- `promote` writes every done batch into packs/<slug>/english/visvarupa-study/<corpus>.jsonl and declares the
  study source in the manifest. Idempotent: a second run changes nothing.

Batch files embed the Sanskrit and live in the gitignored workqueue/gloss-<slug>/.
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

from .english import (
    DEVANAGARI_RE,
    ONLY_ELLIPSIS_RE,
    STUDY_KEY,
    STUDY_SOURCE,
    STUDY_SRC,
    overlay_path,
    read_overlay,
    write_overlay,
)
from .ids import parse_locus
from .util import read_json, repo_root, write_json

PROMPT_VERSION = "gloss-v1"
MAX_VERSES, MAX_CHARS = 60, 7000
RATIO_LO, RATIO_HI = 0.35, 7.0
FLOOR_LO, FLOOR_HI = 8, 240  # very short sūtras: at least this much English is always allowed / required
SPEC, SCHEMA = "workqueue/GLOSS_SPEC.md", "workqueue/gloss.schema.json"
MARKUP_RE = re.compile(r"<[A-Za-z/!]|```|\*\*|__|[\[\]{}]|^\s*(#|[-*>] )", re.MULTILINE)
PLACEHOLDER_RE = re.compile(r"\b(TODO|TBD|FIXME|XXX)\b|lorem ipsum|\b(verse|translation) here\b", re.IGNORECASE)
IAST_MARKS = set("āīūṛṝḷḹṃṁḥṅñṭḍṇśṣĀĪŪṚṜḶṂḤṄÑṬḌṆŚṢ")


def qdir(slug: str) -> Path:
    return repo_root() / "workqueue" / f"gloss-{slug}"


def _now() -> str:
    from .itihasa.workqueue import _now as now

    return now()


def _lock(p: Path):
    from .itihasa.workqueue import _Lock

    return _Lock(p)


def _rules() -> str:
    """The translator rules every batch embeds (between the spec's rules markers)."""
    for root in (repo_root(), Path(__file__).resolve().parents[2]):
        p = root / SPEC
        if p.exists():
            t = p.read_text(encoding="utf-8")
            m = re.search(r"<!-- rules:start -->\n(.*?)<!-- rules:end -->", t, re.DOTALL)
            return (m.group(1) if m else t).strip()
    raise FileNotFoundError(SPEC)


def _iast(ps) -> str:
    if ps.sa:
        return ps.sa
    from .translit import dev_to_iast

    return dev_to_iast(ps.dev or "")


def _unit(locus: str) -> str:
    return parse_locus(locus).unit or "_"


def _bid(corpus: str, unit: str) -> str:
    parts = [f"{int(p):02d}" if p.isdigit() else p for p in unit.split(".")] if unit != "_" else ["all"]
    return "-".join([corpus, *parts])


def _chunks(vs: list[tuple[str, int]]) -> list[list[tuple[str, int]]]:
    """Greedy split under both limits, then evened out (78 verses → 39 + 39, not 60 + 18) when that keeps the
    same number of batches."""
    def greedy(cap: int) -> list[list[tuple[str, int]]]:
        out, cur, chars = [], [], 0
        for loc, n in vs:
            if cur and (len(cur) >= cap or chars + n > MAX_CHARS):
                out.append(cur)
                cur, chars = [], 0
            cur.append((loc, n))
            chars += n
        return out + ([cur] if cur else [])

    first = greedy(MAX_VERSES)
    if len(first) > 1:
        even = greedy(math.ceil(len(vs) / len(first)))
        if len(even) == len(first):
            return even
    return first


def _read_loci_file(path: Path) -> list[str]:
    toks = re.split(r"[\s,]+", "\n".join(ln.split("#", 1)[0] for ln in Path(path).read_text(encoding="utf-8")
                                          .splitlines()))
    return [t for t in toks if t]


# ------------------------------------------------------------------------------------------------ build
def build(slug: str, loci_file: Path | None = None) -> dict:
    from .contract import load_pack

    root = repo_root()
    pack_root = root / "packs" / slug
    pk = load_pack(pack_root)
    if pk.manifest is None:
        raise FileNotFoundError(f"packs/{slug}/manifest.json missing or invalid")
    m = pk.manifest
    labels = {n.id: n.label for _, _, n in pk.nodes}
    names: dict[tuple[str, str], str] = {}
    books: dict[tuple[str, str], str] = {}
    for cid, sp in pk.spines.items():
        names.update({(cid, u.path): u.name for u in sp.units if u.name})
        books.update({(cid, k): v for k, v in sp.books.items()})
    turns = {}
    for sg in pk.segments:
        turns[sg.from_] = sg
    want: list[str] | None = _read_loci_file(loci_file) if loci_file else None
    report: dict = {}
    if want is not None:
        report["loci_file"] = {"listed": len(want), "unknown": [x for x in want if x not in pk.passages][:20],
                               "already_english": [x for x in want if x in pk.passages and pk.passages[x].en][:20]}
    keep = set(want) if want is not None else None
    cand = [ps for ps in pk.passages.values() if (ps.sa or ps.dev) and not ps.en
            and (keep is None or ps.locus in keep)]
    cand.sort(key=lambda ps: parse_locus(ps.locus).sort_key)

    d = qdir(slug)
    (d / "batches").mkdir(parents=True, exist_ok=True)
    (d / "out").mkdir(parents=True, exist_ok=True)
    sp_ = d / "state.json"
    prev = read_json(sp_)["batches"] if sp_.exists() else {}
    frozen = {b: x for b, x in prev.items() if x.get("status") not in (None, "pending")
              and (root / x["file"]).exists()}
    frozen_loci = {loc for x in frozen.values() for loc in x["loci"]}
    rules = _rules()
    state = {"pack_slug": slug, "pack": m.id, "kind": "gloss", "prompt_version": PROMPT_VERSION, "created": _now(),
             "spec": SPEC, "schema": SCHEMA, "batches": dict(frozen)}
    by_unit: dict[tuple[str, str], list] = defaultdict(list)
    for ps in cand:
        if ps.locus not in frozen_loci:
            by_unit[(parse_locus(ps.locus).corpus, _unit(ps.locus))].append(ps)

    def where(corpus: str, unit: str) -> str:
        top = unit.split(".")[0]
        return " · ".join(dict.fromkeys(x for x in (books.get((corpus, top)) if top != unit else None,
                                                    books.get((corpus, unit)), names.get((corpus, unit))) if x))

    # batches follow the spine units: a unit over the limits is split (evenly); consecutive small units of the same
    # book (the short sections of one Upaniṣad) share a batch while it stays within the limits
    groups: list[dict] = []  # {corpus, units, rows: [(locus, chars)], part: 'a'… for a split unit}
    for (corpus, unit), vs in by_unit.items():
        rows = [(ps.locus, len(_iast(ps))) for ps in vs]
        chunks = _chunks(rows)
        if len(chunks) > 1:
            groups += [{"corpus": corpus, "units": [unit], "rows": ch, "part": chr(97 + k)} for k, ch in enumerate(chunks)]
            continue
        last = groups[-1] if groups else None
        if last and not last.get("part") and last["corpus"] == corpus \
                and last["units"][0].split(".")[0] == unit.split(".")[0] \
                and len(last["rows"]) + len(rows) <= MAX_VERSES \
                and sum(n for _, n in last["rows"]) + sum(n for _, n in rows) <= MAX_CHARS:
            last["units"].append(unit)
            last["rows"].extend(rows)
        else:
            groups.append({"corpus": corpus, "units": [unit], "rows": rows})
    written = set()
    for g in groups:
        corpus, units, ch = g["corpus"], g["units"], g["rows"]
        tail = [f"{int(p):02d}" if p.isdigit() else p for p in units[-1].split(".")[1:]]
        bid = _bid(corpus, units[0]) + (f"--{'-'.join(tail) or units[-1]}" if len(units) > 1 else "") \
            + (f"-{g['part']}" if g.get("part") else "")
        while bid in frozen:  # never reuse the id of a batch an agent already holds
            bid += "x"
        byloc = {ps.locus: ps for (c, u), vs in by_unit.items() if c == corpus and u in units for ps in vs}
        md = _render(bid, slug, m, corpus, units, {u: where(corpus, u) for u in units},
                     [byloc[loc] for loc, _ in ch], labels, turns, rules)
        (d / "batches" / f"{bid}.md").write_text(md, encoding="utf-8")
        written.add(f"{bid}.md")
        state["batches"][bid] = {
            "file": f"workqueue/gloss-{slug}/batches/{bid}.md", "out": f"workqueue/gloss-{slug}/out/{bid}.json",
            "corpus": corpus, "unit": units[0], "units": units, "from": ch[0][0], "to": ch[-1][0],
            "verses": len(ch), "loci": [loc for loc, _ in ch], "chars": {loc: n for loc, n in ch},
            "iast_chars": sum(n for _, n in ch), "status": "pending", "claimed_by": None, "claimed_at": None,
            "done_at": None,
        }
    for f in (d / "batches").glob("*.md"):  # files of pending batches that no longer exist
        if f.name not in written and f.stem not in frozen:
            f.unlink()
    state["batches"] = dict(sorted(state["batches"].items(),
                                   key=lambda kv: parse_locus(kv[1]["from"]).sort_key))
    state["counts"] = dict(Counter(x["status"] for x in state["batches"].values()))
    state["totals"] = {"batches": len(state["batches"]), "verses": sum(x["verses"] for x in state["batches"].values()),
                       "iast_chars": sum(x["iast_chars"] for x in state["batches"].values())}
    write_json(sp_, state)
    return {"pack": slug, **state["totals"], "counts": state["counts"], "kept": len(frozen),
            "verses_with_sanskrit": sum(1 for ps in pk.passages.values() if ps.sa or ps.dev),
            "verses_with_english": sum(1 for ps in pk.passages.values() if (ps.sa or ps.dev) and ps.en), **report,
            "next": [f"uv run visvarupa gloss claim {slug} --n 4 --agent <name>",
                     f"one subagent per batch: read ONLY its batch file, follow {SPEC}",
                     f"uv run visvarupa gloss complete {slug} <batch>", f"uv run visvarupa gloss promote {slug}"]}


def _render(bid, slug, m, corpus, units, wheres, vs, labels, turns, rules) -> str:
    out = f"workqueue/gloss-{slug}/out/{bid}.json"
    L = [f"# Viśvarūpa gloss batch `{bid}`\n",
         f"- pack: **{slug}** (`{m.id}`) · {m.title.get('en')} · corpus `{corpus}` · prompt_version `{PROMPT_VERSION}`",
         *[f"- unit: `{u}`" + (f" — {wheres[u]}" if wheres.get(u) else "") for u in units],
         f"- {len(vs)} verses: `{vs[0].locus}` → `{vs[-1].locus}`",
         (f"- write JSON to `{out}` (schema `{SCHEMA}`), then run `uv run visvarupa gloss complete {slug} {bid}` "
          "and fix every problem it lists\n"),
         rules, "",
         "## Your output for this batch\n",
         "```json",
         json.dumps({"batch": bid, "renderings": [{"locus": ps.locus, "en": "<your English rendering>"}
                                                  for ps in vs[:2]]}, ensure_ascii=False),
         "```\n",
         f"Exactly these {len(vs)} loci, each once, in this order: " + ", ".join(f"`{ps.locus}`" for ps in vs) + "\n",
         "## Verses\n"]
    cur = None
    for ps in vs:
        u = _unit(ps.locus)
        if len(units) > 1 and u != cur:
            L.append(f"## Unit `{u}`" + (f" — {wheres[u]}" if wheres.get(u) else "") + "\n")
            cur = u
        L.append(f"### `{ps.locus}`\n")
        raw = (ps.props or {}).get("speaker_raw")
        sg = turns.get(ps.locus)
        if ps.speaker:
            L.append(f"- speaker: {labels.get(ps.speaker, ps.speaker.split('/')[-1])}"
                     + (f" (to {labels.get(sg.addressee, sg.addressee)})" if sg and sg.addressee else ""))
        if raw or (sg and sg.speaker_raw):
            L.append(f"- a new turn opens here in the source: ‘{raw or sg.speaker_raw}’ (not part of the verse)")
        if ps.dev:
            L.append(f"- Devanāgarī: {ps.dev.strip()}")
        L.append(f"- IAST: {_iast(ps).strip()}\n")
    return "\n".join(L) + "\n"


# ------------------------------------------------------------------------------------------------ state ops
def status(slug: str) -> dict:
    st = read_json(qdir(slug) / "state.json")
    b = st["batches"]
    per: dict[str, Counter] = defaultdict(Counter)
    for x in b.values():
        top = x["unit"].split(".")[0]
        per[top]["batches"] += 1
        per[top]["verses"] += x["verses"]
        per[top][x["status"]] += 1
        if x["status"] == "done":
            per[top]["verses_done"] += x["verses"]
    done = sum(x["verses"] for x in b.values() if x["status"] == "done")
    tot = sum(x["verses"] for x in b.values())
    return {"pack": slug, "prompt_version": st["prompt_version"], "counts": dict(Counter(x["status"] for x in b.values())),
            "verses": tot, "verses_done": done, "pct_done": round(100 * done / max(tot, 1), 2),
            "needs_fix": {k: x.get("problems", [])[:5] for k, x in b.items() if x["status"] == "needs-fix"},
            "by_unit": {k: dict(v) for k, v in per.items()}}


def claim(slug: str, n: int, agent: str, ids: list[str] | None = None) -> dict:
    p = qdir(slug) / "state.json"
    with _lock(p):
        st = read_json(p)
        got, skipped = [], {}
        order = ids if ids else list(st["batches"])
        for bid in order:
            x = st["batches"].get(bid)
            if not x:
                skipped[bid] = "unknown batch"
                continue
            if x["status"] != "pending":
                if ids:
                    skipped[bid] = x["status"]
                continue
            x.update(status="claimed", claimed_by=agent, claimed_at=_now())
            got.append({"batch": bid, "file": x["file"], "out": x["out"], "verses": x["verses"]})
            if not ids and len(got) >= n:
                break
        st["counts"] = dict(Counter(v["status"] for v in st["batches"].values()))
        write_json(p, st)
    return {"claimed": got, **({"skipped": skipped} if skipped else {})}


def validate_output(data, bid: str, loci: list[str], chars: dict[str, int]) -> tuple[list[str], dict[str, str]]:
    """Problems with one subagent's output, and the accepted renderings (locus → English)."""
    problems: list[str] = []
    if not isinstance(data, dict):
        return ["output must be a JSON object {batch, renderings}"], {}
    extra = set(data) - {"batch", "renderings", "agent"}
    if extra:
        problems.append(f"unexpected top-level keys {sorted(extra)} (schema: batch, renderings, agent)")
    if data.get("batch") != bid:
        problems.append(f"batch must be {bid!r}, got {data.get('batch')!r}")
    rs = data.get("renderings")
    if not isinstance(rs, list) or not rs:
        return problems + ["renderings must be a non-empty list"], {}
    want, seen, good = set(loci), Counter(), {}
    for i, r in enumerate(rs):
        if not isinstance(r, dict) or set(r) != {"locus", "en"}:
            problems.append(f"rendering {i}: must be exactly {{locus, en}}")
            continue
        loc, en = r["locus"], r["en"]
        seen[loc] += 1
        if loc not in want:
            problems.append(f"rendering {i}: locus {loc!r} is not in this batch")
            continue
        if seen[loc] > 1:
            problems.append(f"{loc}: rendered {seen[loc]}× (one rendering per verse)")
            continue
        bad = _check_en(en, chars.get(loc, 0))
        if bad:
            problems.append(f"{loc}: {bad}")
            continue
        good[loc] = en.strip()
    missing = [x for x in loci if x not in seen]
    if missing:
        problems.append(f"missing {len(missing)} loci: {', '.join(missing[:8])}" + ("…" if len(missing) > 8 else ""))
    return problems, good


def _check_en(en, n: int) -> str | None:
    if not isinstance(en, str) or not en.strip() or ONLY_ELLIPSIS_RE.match(en):
        return "en is empty"
    en = en.strip()
    if DEVANAGARI_RE.search(en):
        return "en contains Devanāgarī (write English)"
    if MARKUP_RE.search(en):
        return "en contains markup, brackets or a heading/list line (plain sentences only)"
    if PLACEHOLDER_RE.search(en) or "…" in en or "..." in en:
        return "en contains a placeholder or an ellipsis standing in for words"
    if len(re.split(r"\n\s*\n", en)) > 4:
        return "en has too many paragraphs (one rendering, at most a few short paragraphs)"
    letters = [c for c in en if c.isalpha()]
    if letters and sum(c in IAST_MARKS for c in letters) / len(letters) > 0.12:
        return "en is mostly transliteration (translate into English; keep IAST only for key terms)"
    lo, hi = max(FLOOR_LO, RATIO_LO * n), max(FLOOR_HI, RATIO_HI * n)
    if not lo <= len(en) <= hi:
        return f"en has {len(en)} characters; for this verse ({n} IAST characters) write between {int(lo)} and {int(hi)}"
    return None


def complete(slug: str, bid: str) -> dict:
    p = qdir(slug) / "state.json"
    st = read_json(p)
    x = st["batches"].get(bid)
    if not x:
        return {"ok": False, "error": f"unknown batch {bid}"}
    outp = repo_root() / x["out"]
    if not outp.exists():
        return {"ok": False, "batch": bid, "error": f"missing {x['out']}"}
    try:
        data = json.loads(outp.read_text(encoding="utf-8"))
        problems, good = validate_output(data, bid, x["loci"], x["chars"])
    except json.JSONDecodeError as exc:
        problems, good = [f"invalid JSON: {exc}"], {}
    with _lock(p):
        st = read_json(p)
        b = st["batches"][bid]
        b.update(status="done" if not problems else "needs-fix", done_at=_now(),
                 checked={"renderings_ok": len(good), "problems": len(problems)})
        if problems:
            b["problems"] = problems[:30]
        else:
            b.pop("problems", None)
        st["counts"] = dict(Counter(v["status"] for v in st["batches"].values()))
        write_json(p, st)
    return {"ok": not problems, "batch": bid, "renderings_ok": len(good), "problems": problems[:30]}


# ------------------------------------------------------------------------------------------------ promote
def promote(slug: str) -> dict:
    """Done batches → packs/<slug>/english/visvarupa-study/<corpus>.jsonl (+ the study source in the manifest).
    A verse a translator already covers is not written (the translator wins); a re-done batch replaces its verses."""
    from .contract import load_pack

    root = repo_root()
    pack_root = root / "packs" / slug
    sp_ = qdir(slug) / "state.json"
    st = read_json(sp_) if sp_.exists() else {"batches": {}}
    new: dict[str, str] = {}
    failed = {}
    for bid, x in st["batches"].items():
        if x["status"] != "done":
            continue
        outp = root / x["out"]
        try:
            problems, good = validate_output(json.loads(outp.read_text(encoding="utf-8")), bid, x["loci"], x["chars"])
        except (OSError, json.JSONDecodeError) as exc:
            problems, good = [str(exc)], {}
        if problems:  # edited after `complete`: never promote what the gate has not passed
            failed[bid] = problems[:3]
            continue
        new.update(good)
    pk = load_pack(pack_root)
    translated = {loc for loc, ps in pk.passages.items() if ps.en and (ps.gloss or {}).get("kind") != "study"}
    by_corpus: dict[str, dict[str, dict]] = defaultdict(dict)
    for c in pk.manifest.corpora:
        for r in read_overlay(overlay_path(pack_root, STUDY_KEY, c.id)):
            by_corpus[c.id][r["locus"]] = r
    shadowed = 0
    for loc, en in new.items():
        if loc in translated:
            shadowed += 1
            continue
        by_corpus[parse_locus(loc).corpus][loc] = {"locus": loc, "en": en, "src": STUDY_SRC}
    written = {}
    for corpus, recs in sorted(by_corpus.items()):
        if recs:
            written[corpus] = write_overlay(overlay_path(pack_root, STUDY_KEY, corpus), list(recs.values()))
    added = False
    if written:
        mp = pack_root / "manifest.json"
        man = read_json(mp)
        if not any(s["id"] == STUDY_SRC for s in man["sources"]):
            man["sources"].append(dict(STUDY_SOURCE))
            added = True
        for c in man["corpora"]:
            if c["id"] in written and STUDY_SRC not in c.get("sources", []):
                c.setdefault("sources", []).append(STUDY_SRC)
                added = True
        if added:
            write_json(mp, man)
    return {"pack": slug, "done_batches": sum(1 for x in st["batches"].values() if x["status"] == "done"),
            "renderings": len(new), "written": written, "shadowed_by_translator": shadowed,
            "source_added": added, **({"not_promoted": failed} if failed else {}),
            "next": [f"uv run visvarupa validate packs/{slug}", "uv run visvarupa compile"]}
