"""`visvarupa queue build <pack-slug>` + `visvarupa promote <pack-slug>`: the in-agent extraction protocol for any
Sacred Text pack (one built by `new-text`: Aṣṭāvakra Gītā, Devī Māhātmya, Yoga Sūtras, …), with no staging database.

One batch per chapter (windowed above MAX_VERSES). A batch file holds everything one subagent needs: the pack's
figures and ideas as @handles, the deterministic hub tags to verify, the speaker turns to resolve, the canon's own
labels for the ideas and figures this chapter names (so a shared idea gets the label that bridges it), the Sanskrit
with loci, and the aligned public-domain English (orientation only). `queue claim|complete|status` are the epics'
commands unchanged; `complete` gates schema, loci, verbatim quotes, speakers and rejects.

Verses come from the committed passages, or from data/raw/<slug>/verses.parsed.jsonl (written by new-text) when the
licence keeps the Sanskrit local. Batch files live in the gitignored workqueue/<slug>/.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from pathlib import Path

from .ids import parse_locus
from .itihasa.workqueue import MAX_VERSES, OVERLAP, WINDOW, _now, qdir
from .translit import match_key, sa_norm
from .util import read_json, read_jsonl, repo_root, write_json

PROMPT_VERSION = "text-v1"
VOCAB_KINDS = ("concept", "person", "place")


def is_text_pack(name: str) -> bool:
    from .itihasa.workqueue import EPIC

    return name not in EPIC and (repo_root() / "packs" / name / "manifest.json").exists()


def _verses(root: Path, slug: str, corpus: str) -> list[dict]:
    d = root / "packs" / slug / "corpus" / corpus
    if d.exists() and any(d.glob("*.jsonl")):
        recs = [r for f in sorted(d.glob("*.jsonl")) for r in read_jsonl(f)]
    else:
        cache = root / "data/raw" / slug / "verses.parsed.jsonl"
        if not cache.exists():
            raise FileNotFoundError(f"no passages for {slug}: run `visvarupa new-text {slug} --refresh --from-text …`")
        recs = list(read_jsonl(cache))
    return sorted(recs, key=lambda r: parse_locus(r["locus"]).sort_key)


def _stem(label: str) -> str:
    """Letter-stream stem of a name, for 'does this chapter name it?' (inflection- and compound-neutral)."""
    s = sa_norm(re.sub(r"\s*\([^()]*\)\s*$", "", label))
    s = re.sub(r"(aḥ|āḥ|iḥ|uḥ|am|ā|a|ī|i|u|ḥ|m)$", "", s)
    return s if len(s) >= 5 else ""  # shorter stems match inside unrelated compounds


def _canon_vocab(root: Path, own: str) -> list[tuple[str, str, str]]:
    """(kind, label, where) for every hub and every concept/person/place another pack names."""
    from .contract import load_pack

    out: dict[tuple[str, str], tuple[str, str, str]] = {}
    hp = root / "bridges/hubs.json"
    if hp.exists():
        for h in read_json(hp)["hubs"]:
            if h["kind"] in VOCAB_KINDS:
                out[(h["kind"], match_key(h["label"]))] = (h["kind"], h["label"], "hub: " + ", ".join(h.get("packs", [])))
    for mp in sorted((root / "packs").glob("*/manifest.json")):
        if mp.parent.name == own:
            continue
        pk = load_pack(mp.parent, with_passages=False)
        if not pk.manifest:
            continue
        for _, _, n in pk.nodes:
            if n.kind in VOCAB_KINDS and n.label:
                out.setdefault((n.kind, match_key(n.label)), (n.kind, n.label, pk.manifest.id))
    return list(out.values())


def build(slug: str) -> dict:
    root = repo_root()
    pack = root / "packs" / slug
    man = read_json(pack / "manifest.json")
    pid, corpus = man["id"], man["corpora"][0]["id"]
    spine = read_json(pack / "corpus" / f"{corpus}.structure.json")
    uname = {u["path"]: u.get("name") for u in spine["units"]}
    levels = spine["levels"]
    verses = _verses(root, slug, corpus)
    by_unit: dict[str, list[dict]] = defaultdict(list)
    for r in verses:
        by_unit[r["locus"].split(":")[1].rsplit(".", 1)[0]].append(r)
    nodes = {}
    for f in sorted((pack / "nodes").glob("*.jsonl")):
        for n in read_jsonl(f):
            nodes[n["id"]] = n
    ments: dict[str, list[tuple[str, str]]] = defaultdict(list)  # locus → [(node, surface)]
    mp = pack / "edges" / "mentions.jsonl"
    for e in read_jsonl(mp) if mp.exists() else []:
        ments[e["s"]].append((e["t"], (e.get("prov") or [{}])[0].get("quote", "")))
    segp = pack / "segments.jsonl"
    segs = list(read_jsonl(segp)) if segp.exists() else []
    vocab = [(k, lab, w, _stem(lab)) for k, lab, w in _canon_vocab(root, slug)]
    edition = next((s["title"] for s in man["sources"] if s["role"] == "primary-text"), corpus)
    gl = next((s for s in man["sources"] if s["role"] == "gloss"), None)
    d = qdir(slug)
    (d / "batches").mkdir(parents=True, exist_ok=True)
    (d / "out").mkdir(parents=True, exist_ok=True)
    old = d / "state.json"
    prev = read_json(old)["batches"] if old.exists() else {}
    state = {"epic": slug, "pack_slug": slug, "pack": pid, "corpus": corpus, "prompt_version": PROMPT_VERSION,
             "created": _now(), "spec": "workqueue/EXTRACTION_SPEC.md", "schema": "workqueue/claims.schema.json",
             "batches": {}}
    tok_total = 0
    for unit in sorted(by_unit, key=lambda u: tuple(int(x) for x in u.split("."))):
        vs = by_unit[unit]
        windows = [vs] if len(vs) <= MAX_VERSES else [vs[i:i + WINDOW + OVERLAP] for i in range(0, len(vs), WINDOW)]
        for wi, wv in enumerate(windows):
            parts = [int(x) for x in unit.split(".")]
            bid = f"{corpus}-" + "-".join(f"{p:03d}" if i == len(parts) - 1 else f"{p:02d}" for i, p in enumerate(parts)) \
                + (f"-{chr(97 + wi)}" if len(windows) > 1 else "")
            p = prev.get(bid, {})
            frozen = p.get("status") not in (None, "pending")
            if frozen and (d / "batches" / f"{bid}.md").exists():
                est = p.get("est_tokens", 0)
            else:
                md, est = _render(bid, slug, man, levels, unit, uname.get(unit), wv, nodes, ments, segs, vocab,
                                  edition, gl, len(windows) > 1)
                (d / "batches" / f"{bid}.md").write_text(md, encoding="utf-8")
            tok_total += est
            state["batches"][bid] = {
                "file": f"workqueue/{slug}/batches/{bid}.md", "out": f"workqueue/{slug}/out/{bid}.json",
                "book": parts[0], "chapter": parts[-1], "from": wv[0]["locus"], "to": wv[-1]["locus"],
                "verses": len(wv), "est_tokens": est, "triggers": {}, "priority": "normal",
                "status": p.get("status", "pending"), "claimed_by": p.get("claimed_by"),
                "claimed_at": p.get("claimed_at"), "done_at": p.get("done_at"),
                **({"checked": p["checked"]} if p.get("checked") else {}),
            }
    state["counts"] = dict(Counter(x["status"] for x in state["batches"].values()))
    state["totals"] = {"batches": len(state["batches"]), "est_tokens": tok_total, "verses": len(verses)}
    write_json(d / "state.json", state)
    return {"pack": slug, **state["totals"], "counts": state["counts"],
            "next": [f"uv run visvarupa queue claim {slug} --n 4 --agent <name>",
                     "one subagent per batch: read ONLY its batch file, follow workqueue/EXTRACTION_SPEC.md",
                     f"uv run visvarupa queue complete {slug} <batch>", f"uv run visvarupa promote {slug}"]}


def _render(bid, slug, man, levels, unit, name, wv, nodes, ments, segs, vocab, edition, gl, windowed):
    pid, corpus = man["id"], man["corpora"][0]["id"]
    first, last = wv[0]["locus"], wv[-1]["locus"]
    lo, hi = parse_locus(first).sort_key, parse_locus(last).sort_key
    cnt: Counter = Counter()
    where: dict[str, list[str]] = defaultdict(list)
    tags = []
    for r in wv:
        for nid, surf in ments.get(r["locus"], []):
            cnt[nid] += 1
            where[nid].append(r["locus"].split(":")[1])
            tags.append((r["locus"], surf, nid))
    turns = []
    for sg in segs:
        a, b = parse_locus(sg["from"]).sort_key, parse_locus(sg["to"]).sort_key
        if b >= lo and a <= hi:
            turns.append(sg)
            if sg.get("speaker") in nodes:
                cnt[sg["speaker"]] += 0
    # every pack node is addressable: tagged here first, then the rest of the pack (for consistency across batches)
    order = sorted(cnt, key=lambda x: (-cnt[x], x)) + sorted(n for n in nodes if n not in cnt)
    handles = {eid: f"@{k + 1}" for k, eid in enumerate(order)}
    lab = lambda i: nodes.get(i, {}).get("label", i)  # noqa: E731
    L = [f"# Viśvarūpa extraction batch `{bid}`\n",
         (f"- pack: **{slug}** (`{pid}`) · {man['title'].get('en')} · corpus `{corpus}` · prompt_version "
          f"`{PROMPT_VERSION}` (a Sacred Text pack – read §Text packs of the spec)"),
         f"- range: `{first}` → `{last}` ({len(wv)} verses){' · windowed chapter' if windowed else ''}",
         f"- {levels[0]} {unit}" + (f" — {name}" if name else ""),
         f"- follow: `workqueue/EXTRACTION_SPEC.md` · write JSON to `workqueue/{slug}/out/{bid}.json`",
         f"- then: `uv run visvarupa queue complete {slug} {bid}` (fix every problem it lists)\n",
         "## Entity handles (use the @handle in claims; declare anything else in new_entities)\n"]
    if cnt:
        L.append("### tagged in this batch\n")
    for eid in order:
        if eid == next((x for x in order if x not in cnt), None):
            L.append("\n### the pack's other figures and ideas (tagged elsewhere)\n")
        loc = ", ".join(where[eid][:4]) + ("…" if len(where[eid]) > 4 else "")
        L.append(f"- {handles[eid]} `{eid}` {lab(eid)}" + (f" — {cnt[eid]}× {loc}" if cnt[eid] else ""))
    if tags:
        L.append("\n## Pre-tagged mentions (deterministic hub lexicon – VERIFY each; reject a form that, in that verse, "
                 "is not this figure/idea)\n")
        for loc, surf, nid in tags:
            L.append(f"- `{loc.split(':')[1]}` *{surf}* → {handles[nid]} {lab(nid)}")
    if turns:
        L.append("\n## Speaker turns (deterministic, from the ‘X uvāca’ lines – resolve each unresolved speaker "
                 "the verses identify)\n")
        for sg in turns:
            who = f"→ {handles[sg['speaker']]} {lab(sg['speaker'])}" if sg.get("speaker") in handles else \
                "→ unresolved"
            L.append(f"- {sg['from'].split(':')[1]}–{sg['to'].split(':')[1]} ‘{sg['speaker_raw']}’ {who}")
    text = sa_norm(" ".join(r.get("sa") or "" for r in wv))
    hits = sorted({(k, lb, w) for k, lb, w, st in vocab if st and st in text}, key=lambda x: (x[0], x[1]))
    if hits:
        L.append("\n## Canon vocabulary named in this chapter — for a SHARED idea / figure / place use EXACTLY this "
                 "label (the bridge forms on the label); a different figure of the same name gets a qualified label\n")
        for k in VOCAB_KINDS:  # shared hubs first, then names one other text uses
            row = sorted(((lb, w) for kk, lb, w in hits if kk == k), key=lambda x: (not x[1].startswith("hub"), x[0]))
            if row:
                L.append(f"- {k}: " + " · ".join(f"{lb} ({w})" for lb, w in row[:60]))
    L.append(f"\n## Sanskrit — {edition} (quote verbatim from here; cite the [locus])\n")
    sa_chars = 0
    cur = None
    for r in wv:
        tag = ""
        raw = (r.get("props") or {}).get("speaker_raw")
        if raw and raw != cur:
            tag, cur = f"({raw}) ", raw
        line = f"[{r['locus'].split(':')[1]}] {tag}{r.get('sa') or ''}"
        sa_chars += len(line)
        L.append(line)
    ens = [r for r in wv if r.get("en")]
    if ens:
        L.append(f"\n## English — {gl['author'] if gl and gl.get('author') else 'gloss'} (orientation only; NEVER "
                 "quote it as provenance)\n")
        for r in ens:
            L.append(f"- {r['locus'].split(':')[1]}: {r['en']}")
    md = "\n".join(L) + "\n"
    return md, int(sa_chars / 3.2 + (len(md) - sa_chars) / 4.0)


def promote(slug: str) -> dict:
    from .itihasa.promote import promote_into

    root = repo_root() / "packs" / slug
    man = read_json(root / "manifest.json")
    return promote_into(slug, root, man["id"], man["corpora"][0]["id"], qdir(slug), text=True)
