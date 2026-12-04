"""`visvarupa queue …`: self-contained chapter batches for in-agent extraction (Claude Code / Cursor / Codex).

No external API is ever called. A batch file holds everything a subagent needs: pre-resolved entity handles,
ambiguous mentions with candidates, speaker turns, the Sanskrit text with loci, and the aligned public-domain
English gloss (orientation only). Results go to workqueue/<epic>/out/<batch>.json and are checked on
`queue complete` (schema + loci inside the batch + every quote verbatim in the batch's Sanskrit).
"""

from __future__ import annotations

import json
import os
import re
import time
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path

from ..ids import parse_locus
from ..translit import sa_norm
from ..util import read_json, repo_root, write_json
from .stage import connect

PROMPT_VERSION = "itihasa-v1"
MAX_VERSES = 120  # longer chapters are windowed
WINDOW, OVERLAP = 80, 4
GLOSS_CAP = 2.5  # English gloss ≤ 2.5 × Sanskrit chars (orientation only)
EPIC = {
    "mahabharata": {"corpus": "mbh", "pack": "mbh", "gloss": "mbh-kmg", "gloss_name": "K.M. Ganguli",
                    "text_name": "BORI Critical Edition (e-text J.D. Smith)"},
    "ramayana": {"corpus": "vr", "pack": "ram", "gloss": "vr-mnd", "gloss_name": "M.N. Dutt",
                 "text_name": "Vālmīki Rāmāyaṇa, RSVP Tirupati ed. (IIT Kanpur)"},
}
PILOT = {
    "mahabharata": [(6, c) for c in range(23, 41)] + [(3, c) for c in range(258, 277)] + [(1, c) for c in (57, 90, 91)],
    "ramayana": [(1, c) for c in range(1, 6)] + [(2, c) for c in range(9, 13)] + [(2, c) for c in range(63, 65)],
}


def qdir(epic: str) -> Path:
    return repo_root() / "workqueue" / epic


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


# ------------------------------------------------------------------------------------------------ build
def build_queues(epics: list[str]) -> dict:
    con = connect(read_only=True)
    out = {}
    for epic in epics:
        cfg = EPIC[epic]
        out[epic] = _build(con, epic, cfg)
    con.close()
    return out


def _build(con, epic: str, cfg: dict) -> dict:
    corpus = cfg["corpus"]
    d = qdir(epic)
    (d / "batches").mkdir(parents=True, exist_ok=True)
    (d / "out").mkdir(parents=True, exist_ok=True)
    reg = read_json(repo_root() / "packs" / ("mahabharata" if corpus == "mbh" else "ramayana") / "alias_registry.json")
    label = {e["id"]: e["label"] for e in reg["entities"]}
    books = {b: n for b, n in con.execute("SELECT book, name FROM books WHERE corpus=?", [corpus]).fetchall()}
    titles = {(b, c): t for b, c, t in con.execute("SELECT book, chapter, title FROM chapters WHERE corpus=?",
                                                   [corpus]).fetchall()}
    spine = read_json(repo_root() / "packs" / ("mahabharata" if corpus == "mbh" else "ramayana") / "corpus" /
                      f"{corpus}.structure.json")
    sections = spine.get("sections", [])

    verses = defaultdict(list)
    for b, c, v, loc, t, spk in con.execute("""SELECT book, chapter, verse, locus, iast, speaker_raw FROM verses
                                               WHERE corpus=? ORDER BY book, chapter, verse""", [corpus]).fetchall():
        verses[(b, c)].append((v, loc, t, spk))
    ments = defaultdict(list)
    for b, c, v, loc, surf, ids, status, w in con.execute(
            """SELECT book, chapter, verse, locus, surface, entity_ids, status, weights FROM mentions
               WHERE corpus=?""", [corpus]).fetchall():
        ments[(b, c)].append((v, loc, surf, json.loads(ids), status, json.loads(w or "{}")))
    segs = defaultdict(list)
    for f, t, sp, sraw, ad in con.execute("""SELECT from_locus, to_locus, speaker_id, speaker_raw, addressee_id
                                             FROM segments WHERE corpus=?""", [corpus]).fetchall():
        L = parse_locus(f)
        segs[(int(L.path[0]), int(L.path[1]))].append((f, t, sp, sraw, ad))
    trig = defaultdict(dict)
    for b, c, k, n in con.execute("SELECT book, chapter, mechanic, hits FROM triggers WHERE corpus=?",
                                  [corpus]).fetchall():
        trig[(b, c)][k] = n
    gloss_for = _gloss_map(con, corpus, cfg["gloss"])

    state = {"epic": epic, "corpus": corpus, "prompt_version": PROMPT_VERSION, "created": _now(),
             "spec": "workqueue/EXTRACTION_SPEC.md", "schema": "workqueue/claims.schema.json", "batches": {}}
    old = d / "state.json"
    prev = read_json(old)["batches"] if old.exists() else {}
    pilot = set(PILOT.get(epic, []))
    tok_total = 0
    for (b, c), vs in sorted(verses.items()):
        windows = [vs] if len(vs) <= MAX_VERSES else [
            vs[i:i + WINDOW + OVERLAP] for i in range(0, len(vs), WINDOW)]
        for wi, wv in enumerate(windows):
            bid = f"{corpus}-{b:02d}-{c:03d}" + (f"-{chr(97 + wi)}" if len(windows) > 1 else "")
            p = prev.get(bid, {})
            frozen = p.get("status") not in (None, "pending")  # claimed/done batches keep their handle table
            if frozen and (d / "batches" / f"{bid}.md").exists():
                est = p.get("est_tokens", 0)
            else:
                md, est = _render(bid, epic, cfg, b, c, wv, books, titles, sections, ments[(b, c)], segs[(b, c)],
                                  trig[(b, c)], gloss_for.get((b, c), []), label, len(windows) > 1)
                (d / "batches" / f"{bid}.md").write_text(md, encoding="utf-8")
            tok_total += est
            causal = bool(set(trig[(b, c)]) & {"curse", "boon", "vow"})
            state["batches"][bid] = {
                "file": f"workqueue/{epic}/batches/{bid}.md", "out": f"workqueue/{epic}/out/{bid}.json",
                "book": b, "chapter": c,
                "from": wv[0][1], "to": wv[-1][1], "verses": len(wv), "est_tokens": est,
                "triggers": trig[(b, c)],
                "priority": "pilot" if (b, c) in pilot else "causal" if causal else "normal",
                "status": p.get("status", "pending"), "claimed_by": p.get("claimed_by"),
                "claimed_at": p.get("claimed_at"), "done_at": p.get("done_at"),
            }
            if p.get("checked"):
                state["batches"][bid]["checked"] = p["checked"]
    state["counts"] = dict(Counter(x["status"] for x in state["batches"].values()))
    state["totals"] = {"batches": len(state["batches"]), "est_tokens": tok_total,
                       "pilot": sum(1 for x in state["batches"].values() if x["priority"] == "pilot"),
                       "with_layer3_triggers": sum(1 for x in state["batches"].values()
                                                   if set(x["triggers"]) & {"curse", "boon", "vow"})}
    write_json(d / "state.json", state)
    return state["totals"] | {"counts": state["counts"]}


def _gloss_map(con, corpus: str, gc: str) -> dict:
    out = defaultdict(list)
    if corpus == "mbh":
        rows = con.execute("""SELECT c.book, c.chapter, g.ref, g.title, g.text FROM concordance c
                              JOIN gloss g ON g.gloss_corpus='mbh-kmg' AND g.ref = c.gloss_ref
                              WHERE c.src='brodbeck-black' ORDER BY c.book, c.chapter, g.section""").fetchall()
        for b, c, ref, title, text in rows:
            if all(r[0] != ref for r in out[(b, c)]):
                out[(b, c)].append((ref, title, text, None))
    else:
        rows = con.execute("""SELECT a.b_ref, g.ref, g.title, g.text, a.score, g.quality FROM align a
                              JOIN gloss g ON g.gloss_corpus='vr-mnd' AND g.ref = a.a_ref
                              WHERE a.kind='mnd-vr'""").fetchall()
        for sarga, ref, title, text, score, q in rows:
            L = sarga.split(":")[1].split(".")
            out[(int(L[0]), int(L[1]))].append((ref, title, text, {"name_overlap": score, "quality": q}))
    return out


def _render(bid, epic, cfg, b, c, wv, books, titles, sections, ments, segs, trig, gloss, label, windowed):
    corpus = cfg["corpus"]
    vset = {v for v, *_ in wv}
    first, last = wv[0][1], wv[-1][1]
    sec_names = []
    for s in sections:
        try:
            if parse_locus(s["from"]).sort_key <= parse_locus(last).sort_key and \
                    parse_locus(s["to"]).sort_key >= parse_locus(first).sort_key:
                sec_names.append(s["name"])
        except Exception:
            continue
    # handles
    cnt: Counter[str] = Counter()
    where: dict[str, list[str]] = defaultdict(list)
    amb_lines = []
    for v, loc, surf, ids, status, w in sorted(ments):
        if v not in vset:
            continue
        if status == "resolved":
            cnt[ids[0]] += 1
            where[ids[0]].append(loc.split(":")[1])
        else:
            for i in ids:
                cnt[i] += 0
            amb_lines.append((loc, surf, ids, status, w))
    for f, t, sp, _sraw, ad in segs:  # speakers/listeners are always addressable (e.g. śrībhagavān → Kṛṣṇa)
        if parse_locus(t).sort_key >= parse_locus(first).sort_key and \
                parse_locus(f).sort_key <= parse_locus(last).sort_key:
            for who in (sp, ad):
                if who and who in label:
                    cnt[who] += 0
    handles = {eid: f"@{k + 1}" for k, eid in enumerate(sorted(cnt, key=lambda x: (-cnt[x], x)))}
    L = []
    L.append(f"# Viśvarūpa extraction batch `{bid}`\n")
    L.append(f"- epic: **{epic}** · corpus `{corpus}` · prompt_version `{PROMPT_VERSION}`")
    L.append(f"- range: `{first}` → `{last}` ({len(wv)} verses){' · windowed chapter' if windowed else ''}")
    L.append(f"- book: {b} {books.get(b, '')} · chapter {c}" + (f" — {titles.get((b, c))}" if titles.get((b, c))
                                                                 else ""))
    if sec_names:
        L.append(f"- sections: {'; '.join(sec_names)}")
    if trig:
        L.append("- layer-3 cues (regex, may be false positives): " + ", ".join(f"{k}×{n}" for k, n in sorted(trig.items())))
    L.append(f"- follow: `workqueue/EXTRACTION_SPEC.md` · write JSON to `workqueue/{epic}/out/{bid}.json`\n")
    L.append("## Entity handles (pre-resolved – use the @handle in claims)\n")
    for eid, h in handles.items():
        loci = ", ".join(where[eid][:4]) + ("…" if len(where[eid]) > 4 else "")
        L.append(f"- {h} `{eid}` {label.get(eid, '')} — {cnt[eid]}× {loci}")
    if amb_lines:
        L.append("\n## Ambiguous / compound mentions (resolve to a handle, or ignore)\n")
        for loc, surf, ids, status, w in amb_lines[:60]:
            opts = " | ".join(f"{handles[i]} {label.get(i, i)}" + (f" ({w[i]})" if w.get(i) not in (None, 1.0)
                                                                       else "") for i in ids)
            L.append(f"- `{loc.split(':')[1]}` *{surf}* [{status}] → {opts}")
        if len(amb_lines) > 60:
            L.append(f"- … {len(amb_lines) - 60} more (same patterns)")
    if segs:
        L.append("\n## Speaker turns (deterministic)\n")
        for f, t, sp, sraw, ad in sorted(segs, key=lambda x: parse_locus(x[0]).sort_key):
            if parse_locus(t).sort_key < parse_locus(first).sort_key or \
                    parse_locus(f).sort_key > parse_locus(last).sort_key:
                continue
            who = label.get(sp or "", sraw or "narration")
            to = f" → {label.get(ad, ad)}" if ad else ""
            L.append(f"- {f.split(':')[1]}–{t.split(':')[1]} {who}{to}")
    L.append(f"\n## Sanskrit — {cfg['text_name']} (quote verbatim from here; cite the [locus])\n")
    sa_chars = 0
    cur_spk = None
    for v, loc, text, spk in wv:
        tag = ""
        if spk and spk != cur_spk:
            tag = f"({spk}) "
            cur_spk = spk
        line = f"[{loc.split(':')[1]}] {tag}{text}"
        sa_chars += len(line)
        L.append(line)
    if gloss:
        L.append(f"\n## English gloss — {cfg['gloss_name']} (orientation only; NEVER quote it as provenance)\n")
        budget = int(sa_chars * GLOSS_CAP) + 400
        for ref, title, text, meta in gloss:
            note = f" — alignment {meta}" if meta else ""
            body = (text or "").strip()
            if len(body) > budget:
                body = body[:budget].rsplit(" ", 1)[0] + " … [truncated]"
            budget = max(0, budget - len(body))
            L.append(f"### {cfg['gloss'].replace('-', ' ')} {ref} {title or ''}{note}\n\n{body}\n")
            if budget <= 0:
                break
    md = "\n".join(L) + "\n"
    est = int(sa_chars / 3.2 + (len(md) - sa_chars) / 4.0)
    return md, est


# ------------------------------------------------------------------------------------------------ state ops
class _Lock:
    def __init__(self, path: Path):
        self.path = path.with_suffix(".lock")

    def __enter__(self):
        for _ in range(200):
            try:
                self.fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                return self
            except FileExistsError:
                time.sleep(0.05)
        raise TimeoutError(f"lock busy: {self.path}")

    def __exit__(self, *a):
        os.close(self.fd)
        self.path.unlink(missing_ok=True)


def _qkey(quote: str) -> str:
    """Quote match key: a quote may stop on a word whose final nasal the source sandhi-assimilates to the next
    word (śrīmān + d… → śrīmāṃ d…), so the trailing nasal of the quote is not significant."""
    k = sa_norm(quote)
    return k.rstrip("mnṅñṇ") or k


def batch_handles(md: str) -> dict[str, str]:
    return {m[1]: m[2] for m in re.finditer(r"^- (@\d+) `([^`]+)`", md, re.MULTILINE)}


def status(epic: str) -> dict:
    """Overall + per-parvan/kāṇḍa completion (exposed in README/UI for contributors)."""
    st = read_json(qdir(epic) / "state.json")
    b = list(st["batches"].values())
    per = defaultdict(lambda: Counter())
    for x in b:
        bk = x.get("book") or int(x["from"].split(":")[1].split(".")[0])
        per[bk]["total"] += 1
        per[bk][x["status"]] += 1
    by_book = {str(k): {"done": v["done"], "total": v["total"], "pct": round(100 * v["done"] / v["total"], 1),
                        "claimed": v["claimed"], "needs_fix": v["needs-fix"]} for k, v in sorted(per.items())}
    prio = Counter((x["priority"], x["status"]) for x in b)
    done = sum(1 for x in b if x["status"] == "done")
    return {"epic": epic, "prompt_version": st["prompt_version"], "counts": dict(Counter(x["status"] for x in b)),
            "pct_done": round(100 * done / max(len(b), 1), 2), "totals": st.get("totals"),
            "by_priority": {p: {s: n for (pp, s), n in prio.items() if pp == p} for p in _PRIO},
            "by_book": by_book}


_PRIO = {"pilot": 0, "causal": 1, "normal": 2}


def claim(epic: str, n: int, agent: str, priority: str = "pilot", ids: list[str] | None = None,
          book: int | None = None) -> dict:
    """pilot (default): pilot batches first, then the rest in order.
    causal: pilot → batches with curse/boon/vow cues → the rest.
    ids: claim exactly these pending batches (targeted sprints, e.g. the chapters of one famous episode).
    book: only batches of this parvan / kāṇḍa (deepen one book; the Open Renaissance per-book prompts use it)."""
    p = qdir(epic) / "state.json"
    with _Lock(p):
        st = read_json(p)
        if ids:
            got, skipped = [], {}
            for bid in ids:
                x = st["batches"].get(bid)
                if not x:
                    skipped[bid] = "unknown batch"
                elif x["status"] != "pending":
                    skipped[bid] = x["status"]
                else:
                    x.update(status="claimed", claimed_by=agent, claimed_at=_now())
                    got.append({"batch": bid, "file": x["file"], "out": x["out"], "est_tokens": x["est_tokens"]})
            write_json(p, st)
            return {"claimed": got, "skipped": skipped}
        if priority == "causal":
            key = lambda kv: (_PRIO.get(kv[1]["priority"], 2), kv[0])  # noqa: E731
        else:
            key = lambda kv: (kv[1]["priority"] != "pilot", kv[0])  # noqa: E731
        order = sorted(st["batches"].items(), key=key)
        got = []
        for bid, x in order:
            if x["status"] == "pending" and (book is None or x.get("book") == book):
                x.update(status="claimed", claimed_by=agent, claimed_at=_now())
                got.append({"batch": bid, "file": x["file"], "out": x["out"], "est_tokens": x["est_tokens"]})
                if len(got) >= n:
                    break
        write_json(p, st)
    return {"claimed": got}


def complete(epic: str, bid: str) -> dict:
    """Gate the subagent's output: schema, loci within batch, verbatim Sanskrit quotes."""
    p = qdir(epic) / "state.json"
    st = read_json(p)
    x = st["batches"].get(bid)
    if not x:
        return {"ok": False, "error": f"unknown batch {bid}"}
    outp = repo_root() / x["out"]
    if not outp.exists():
        return {"ok": False, "error": f"missing {x['out']}"}
    try:
        data = json.loads(outp.read_text(encoding="utf-8"))
    except Exception as exc:
        return {"ok": False, "error": f"invalid JSON: {exc}"}
    md = (repo_root() / x["file"]).read_text(encoding="utf-8")
    corpus = st["corpus"]
    sa = {f"{corpus}:{k}": v for k, v in ((m.group(1), m.group(2)) for m in
                                          re.finditer(r"^\[([^\]]+)\] (?:\([^)]*\) )?(.*)$", md, re.MULTILINE))}
    handles = batch_handles(md)
    write_json(outp.with_suffix(".handles.json"), handles)  # snapshot: promote never depends on re-rendered batches
    from ..gates import core_ontology

    onto = core_ontology()
    preds, kinds = onto["predicates"], set(onto["kinds"])
    if st.get("pack_slug"):  # a Sacred Text pack's queue: its own ontology extends core
        op = repo_root() / "packs" / st["pack_slug"] / "ontology.json"
        po = read_json(op) if op.exists() else {}
        preds, kinds = {**preds, **po.get("predicates", {})}, kinds | set(po.get("kinds", {}))
    new_kind = {}
    problems, ok_claims = [], 0
    for i, e in enumerate(data.get("new_entities", [])):
        h = e.get("handle", "")
        m = re.match(r"^new:([a-z_]+)/[a-z0-9-]+$", h)
        if not m or m[1] not in kinds:
            problems.append(f"new_entity {i}: bad handle/kind {h!r} (kinds: {sorted(kinds)})")
            continue
        new_kind[h] = m[1]
        if e.get("locus") not in sa:
            problems.append(f"new_entity {i}: locus {e.get('locus')} not in batch")
        elif len(_qkey(e.get("quote", ""))) < 3 or _qkey(e.get("quote", "")) not in sa_norm(sa[e["locus"]]):
            problems.append(f"new_entity {i}: quote not verbatim in {e.get('locus')}")

    def kind_of(ref: str) -> str | None:
        if ref in handles:
            return handles[ref].split(":", 1)[1].split("/", 1)[0]
        if ref in new_kind:
            return new_kind[ref]
        if ref in sa:
            return "verse"
        return None

    for i, c in enumerate(data.get("claims", [])):
        missing = [k for k in ("s", "p", "t", "locus", "quote", "conf") if k not in c]
        if missing:
            problems.append(f"claim {i}: missing {missing}")
            continue
        pm = preds.get(c["p"])
        if pm is None:
            problems.append(f"claim {i}: unknown predicate {c['p']} (use proposals[])")
            continue
        ks, kt = kind_of(c["s"]), kind_of(c["t"])
        if ks is None or kt is None:
            problems.append(f"claim {i}: unresolved endpoint {c['s'] if ks is None else c['t']} "
                            "(use an @handle from this batch, a declared new: entity, or a locus in range)")
            continue
        for k, allowed, role in ((ks, pm.get("domain", ["*"]), "domain"), (kt, pm.get("range", ["*"]), "range")):
            if "*" not in allowed and k not in allowed:
                problems.append(f"claim {i}: {c['p']} {role} must be {allowed}, got {k}")
        if pm.get("causal") and (c.get("props") or {}).get("causal") not in ("explicit", "implied"):
            problems.append(f"claim {i}: {c['p']} needs props.causal explicit|implied")
        loc = c["locus"]
        if loc not in sa:
            problems.append(f"claim {i}: locus {loc} not in batch")
            continue
        q = _qkey(c.get("quote", ""))
        if len(q) < 6 or q not in sa_norm(sa[loc] + " " + sa.get(c.get("to") or "", "")):
            problems.append(f"claim {i}: quote not verbatim in {loc}")
            continue
        ok_claims += 1
    # text packs: explicit speaker resolutions and rejected pre-tags (both optional, both gated)
    raws = set(re.findall(r"^- \S+ ‘([^’]+)’", md.split("## Speaker turns", 1)[1], re.M)) \
        if "## Speaker turns" in md else set()
    tagged = set(re.findall(r"^- `([^`]+)` \*[^*]+\* → (@\d+)", md, re.M))
    for i, sp in enumerate(data.get("speakers", [])):
        who = sp.get("who", "")
        if sp.get("raw") not in raws:
            problems.append(f"speaker {i}: raw {sp.get('raw')!r} is not a speaker line of this batch")
        elif kind_of(who) not in ("person", "group"):
            problems.append(f"speaker {i}: who {who!r} must be a person/group @handle or declared new: entity")
    for i, rj in enumerate(data.get("rejects", [])):
        loc = rj.get("locus", "")
        if (loc.split(":", 1)[-1], rj.get("handle")) not in tagged:
            problems.append(f"reject {i}: ({loc}, {rj.get('handle')}) is not a pre-tagged mention of this batch")
        elif not rj.get("why"):
            problems.append(f"reject {i}: needs why (what the word means in that verse)")
    # a figure rejected in a verse cannot be the subject of a claim in that same verse (a homonym gets its own entity)
    rejected = {(rj.get("locus"), rj.get("handle")) for rj in data.get("rejects", [])}
    for i, c in enumerate(data.get("claims", [])):
        for end in (c.get("s"), c.get("t")):
            if (c.get("locus"), end) in rejected:
                problems.append(f"claim {i}: uses {end} at {c.get('locus')}, where this batch rejects it as not that "
                                "figure/idea – declare the homonym as a new: entity")
    with _Lock(p):
        st = read_json(p)
        st["batches"][bid].update(status="done" if not problems else "needs-fix", done_at=_now(),
                                  checked={"claims_ok": ok_claims, "problems": len(problems)})
        st["counts"] = dict(Counter(v["status"] for v in st["batches"].values()))
        write_json(p, st)
    return {"ok": not problems, "batch": bid, "claims_ok": ok_claims, "problems": problems[:30]}
