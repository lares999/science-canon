"""Verse-level English (Phase 11): overlay merge precedence, the G10 overlay gates, the gloss workqueue
(build → claim → complete → promote, idempotent), and the Swarupananda parser/aligner on an inline fixture.

Isolated repo root, no network. The Sanskrit comes from the committed Yoga Sūtras passages at test time (never
retyped); the English here is written for the tests (it is no translator's text)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
PD = {"id": "src:pd-test", "role": "gloss", "lang": "en", "title": "A public-domain Indian translation (test)",
      "licence": "Public domain (test)", "redistribute": True, "author": "Swami Test"}


def _ys(n: int) -> list[dict]:
    rows = [json.loads(x) for x in (REPO / "packs/yoga-sutras/corpus/ys/1.jsonl").read_text(encoding="utf-8")
            .splitlines()][:n]
    assert len(rows) == n and all(r["sa"] and r["dev"] for r in rows)
    return rows


@pytest.fixture()
def sandbox(tmp_path, monkeypatch):
    (tmp_path / "pyproject.toml").write_text("[project]\nname='sandbox'\n", encoding="utf-8")
    (tmp_path / "packs").mkdir()
    monkeypatch.chdir(tmp_path)  # repo_root() resolves from the working directory
    return tmp_path


def _mini(root: Path, extra_sources: list[dict] | None = None) -> Path:
    """packs/mini: 4 sūtras with Sanskrit; ys:1.1 keeps its public-domain English (Vivekananda) in the passage."""
    from visvarupa.util import write_json, write_jsonl

    p = root / "packs" / "mini"
    rows = _ys(4)
    keep = rows[0]
    recs = [{"locus": keep["locus"], "sa": keep["sa"], "dev": keep["dev"], "en": keep["en"], "gloss": keep["gloss"]}]
    recs += [{"locus": r["locus"], "sa": r["sa"], "dev": r["dev"]} for r in rows[1:]]
    write_jsonl(p / "corpus/ys/1.jsonl", recs)
    write_json(p / "corpus/ys.structure.json", {"corpus": "ys", "levels": ["pada", "sutra"], "units": [
        {"path": "1", "n": 4, "name": "Samādhipāda"}]})
    srcs = [{"id": "src:yoga-sutras-gloss-en", "role": "gloss", "lang": "en", "title": "Raja Yoga", "author":
             "Swami Vivekananda", "licence": "Public domain (1896)", "redistribute": True},
            {"id": "src:mini-text", "role": "primary-text", "lang": "sa", "title": "Yoga Sūtras (Wikisource)",
             "licence": "CC BY-SA 4.0", "redistribute": True}, *(extra_sources or [])]
    write_json(p / "manifest.json", {
        "contract": "visvarupa.pack/1", "id": "mini", "slug": "mini", "version": "0.1.0", "title": {"en": "Mini"},
        "tradition": "test", "thesis": "A test pack.", "licence": {"graph": "CC-BY-4.0", "text": "see sources"},
        "corpora": [{"id": "ys", "title": "Mini", "edition": "test", "levels": ["pada", "sutra"],
                     "structure": "corpus/ys.structure.json", "passages": "corpus/ys",
                     "sources": ["src:mini-text"]}],
        "sources": srcs})
    write_json(p / "ontology.json", {"extends": "core", "kinds": {}, "predicates": {}})
    write_json(p / "alias_registry.json", {"contract": "visvarupa.aliases/1", "entities": []})
    (p / "nodes").mkdir()
    (p / "edges").mkdir()
    return p


def _overlay(p: Path, key: str, recs: list[dict]) -> None:
    from visvarupa.english import overlay_path, write_overlay

    write_overlay(overlay_path(p, key, "ys"), recs)


def _codes(pack) -> dict[str, list]:
    from visvarupa.gates import run_gates

    issues, _ = run_gates(pack, budgets=False)
    out: dict[str, list] = {}
    for i in issues:
        out.setdefault(i.code, []).append(i)
    return out


def test_overlay_merge_precedence(sandbox):
    from visvarupa.contract import load_pack
    from visvarupa.english import STUDY_KEY, STUDY_SOURCE, STUDY_SRC

    p = _mini(sandbox, [PD, dict(STUDY_SOURCE)])
    # the study file is written first and its folder sorts first: precedence must not depend on load order
    _overlay(p, STUDY_KEY, [{"locus": "ys:1.2", "en": "A study rendering that a translator outranks.", "src": STUDY_SRC},
                            {"locus": "ys:1.3", "en": "A study rendering of the third sūtra.", "src": STUDY_SRC}])
    _overlay(p, "zz-pd-test", [{"locus": "ys:1.1", "en": "A translator who must not displace the passage.",
                                "src": "src:pd-test"},
                               {"locus": "ys:1.2", "en": "The translator's English of the second sūtra.",
                                "src": "src:pd-test"}])
    pk = load_pack(p)
    ps = pk.passages
    assert ps["ys:1.1"].en == _ys(1)[0]["en"] and ps["ys:1.1"].gloss["src"] == "src:yoga-sutras-gloss-en"
    assert ps["ys:1.2"].en.startswith("The translator's") and \
        ps["ys:1.2"].gloss == {"src": "src:pd-test", "kind": "translation", "status": "auto"}
    assert ps["ys:1.3"].gloss == {"src": STUDY_SRC, "kind": "study", "status": "review"}
    assert ps["ys:1.4"].en is None and ps["ys:1.4"].gloss is None
    assert pk.english_merged == {"src:pd-test": 1, STUDY_SRC: 1}
    assert load_pack(p, with_passages=False).english == []  # no passages → nothing to merge into
    c = _codes(pk)
    assert not [i for v in c.values() for i in v if i.severity == "error"]
    assert c["study-rendering"][0].severity == "review" and "1 verses" in c["study-rendering"][0].msg
    assert c["overlay-shadowed"][0].severity == "info"


def test_overlay_gates_reject_bad_records(sandbox):
    from visvarupa.contract import load_pack
    from visvarupa.english import STUDY_KEY, STUDY_SOURCE, STUDY_SRC

    bad_study = {**STUDY_SOURCE, "licence": "All rights reserved"}
    western = {**PD, "id": "src:western", "author": "R. T. H. Griffith"}
    not_gloss = {**PD, "id": "src:ref", "role": "reference"}
    p = _mini(sandbox, [PD, bad_study, western, not_gloss])
    deva = _ys(1)[0]["dev"][:3]  # Devanāgarī taken from the committed passage, not typed
    _overlay(p, "pd-test", [
        {"locus": "ys:1.2", "en": "Fine English.", "src": "src:pd-test"},
        {"locus": "ys:1.2", "en": "The same verse again.", "src": "src:pd-test"},
        {"locus": "ys:1.3", "en": f"Mixed {deva} script.", "src": "src:pd-test"},
        {"locus": "ys:1.4", "en": "TODO", "src": "src:pd-test"},
        {"locus": "ys:1.9", "en": "No such verse in the pack.", "src": "src:pd-test"},
    ])
    _overlay(p, "others", [{"locus": "ys:1.2", "en": "Undeclared source.", "src": "src:nobody"},
                           {"locus": "ys:1.3", "en": "Not a gloss source.", "src": "src:ref"},
                           {"locus": "ys:1.4", "en": "A Western translator.", "src": "src:western"}])
    _overlay(p, STUDY_KEY, [{"locus": "ys:1.4", "en": "A study rendering.", "src": STUDY_SRC}])
    c = _codes(load_pack(p))
    for code in ("overlay-duplicate", "overlay-devanagari", "placeholder", "overlay-locus", "overlay-src",
                 "study-source", "authenticity"):
        assert code in c and c[code][0].severity == "error", code
    assert any("licence" in i.msg for i in c["study-source"])


def test_gloss_queue_build_complete_promote(sandbox):
    from visvarupa import glossqueue as gq
    from visvarupa.contract import load_pack
    from visvarupa.english import STUDY_SRC, overlay_path
    from visvarupa.util import read_json

    p = _mini(sandbox, [PD])
    _overlay(p, "pd-test", [{"locus": "ys:1.2", "en": "The translator's English.", "src": "src:pd-test"}])
    res = gq.build("mini")
    assert res["batches"] == 1 and res["verses"] == 2  # 1.1 (passage) and 1.2 (translator) need no study rendering
    st = read_json(sandbox / "workqueue/gloss-mini/state.json")
    (bid, b), = st["batches"].items()
    assert b["loci"] == ["ys:1.3", "ys:1.4"] and b["status"] == "pending"
    md = (sandbox / b["file"]).read_text(encoding="utf-8")
    assert "Rules for the translator" in md and _ys(3)[2]["dev"] in md and _ys(3)[2]["sa"] in md
    assert "Samādhipāda" in md
    assert gq.claim("mini", 4, "tester")["claimed"][0]["batch"] == bid
    assert gq.complete("mini", bid)["ok"] is False  # no output yet
    out = sandbox / b["out"]
    deva = _ys(1)[0]["dev"][:3]
    out.write_text(json.dumps({"batch": "wrong", "renderings": [
        {"locus": "ys:1.3", "en": f"Now {deva}."}, {"locus": "ys:1.3", "en": "Twice."},
        {"locus": "ys:1.1", "en": "Not in this batch."}, {"locus": "ys:1.4", "en": "x"}]}), encoding="utf-8")
    r = gq.complete("mini", bid)
    probs = " | ".join(r["problems"])
    assert r["ok"] is False and "batch must be" in probs and "Devanāgarī" in probs
    assert "rendered 2×" in probs and "not in this batch" in probs and "characters" in probs
    st = read_json(sandbox / "workqueue/gloss-mini/state.json")
    assert st["batches"][bid]["status"] == "needs-fix" and st["batches"][bid]["problems"]
    for en in ("[the seer] abides.", "Yoga is … the mind.", "## Heading"):
        out.write_text(json.dumps({"batch": bid, "renderings": [{"locus": "ys:1.3", "en": en},
                                                                {"locus": "ys:1.4", "en": "Otherwise, it takes on "
                                                                 "the form of the fluctuations."}]}), encoding="utf-8")
        assert gq.complete("mini", bid)["ok"] is False, en
    good = {"batch": bid, "renderings": [
        {"locus": "ys:1.3", "en": "Then the seer (draṣṭṛ, the witness) abides in its own form."},
        {"locus": "ys:1.4", "en": "Otherwise, it takes on the form of the fluctuations (vṛtti)."}]}
    out.write_text(json.dumps(good, ensure_ascii=False), encoding="utf-8")
    assert gq.complete("mini", bid) == {"ok": True, "batch": bid, "renderings_ok": 2, "problems": []}
    assert gq.status("mini")["pct_done"] == 100.0

    r1 = gq.promote("mini")
    assert r1["written"] == {"ys": 2} and r1["source_added"] is True
    ov = overlay_path(p, "visvarupa-study", "ys")
    snap = (ov.read_bytes(), (p / "manifest.json").read_bytes())
    r2 = gq.promote("mini")
    assert r2["source_added"] is False and (ov.read_bytes(), (p / "manifest.json").read_bytes()) == snap
    pk = load_pack(p)
    assert pk.passages["ys:1.3"].gloss == {"src": STUDY_SRC, "kind": "study", "status": "review"}
    c = _codes(pk)
    assert not [i for v in c.values() for i in v if i.severity == "error"]
    assert "2 verses" in c["study-rendering"][0].msg
    # a rebuild keeps the done batch and finds nothing new to translate
    res = gq.build("mini")
    assert res["batches"] == 1 and res["kept"] == 1 and res["counts"] == {"done": 1}
    lf = sandbox / "loci.txt"
    lf.write_text("ys:1.4  # already rendered\nys:1.99\n", encoding="utf-8")
    rep = gq.build("mini", lf)["loci_file"]
    assert rep["already_english"] == ["ys:1.4"] and rep["unknown"] == ["ys:1.99"]


def test_gloss_batches_split_units_and_keep_limits(sandbox):
    from visvarupa import glossqueue as gq

    rows = [(f"x:1.{i}", 150) for i in range(1, 79)]  # 78 verses × 150 chars: over both limits
    ch = gq._chunks(rows)
    assert [len(c) for c in ch] == [39, 39]  # greedy would give 46 + 32
    assert all(len(c) <= gq.MAX_VERSES and sum(n for _, n in c) <= gq.MAX_CHARS for c in ch)
    assert gq._check_en("Then the seer abides in its own form.", 18) is None
    assert "characters" in gq._check_en("Yes.", 18)
    assert "transliteration" in gq._check_en("tadā draṣṭuḥ svarūpe 'vasthānam ātmā", 18)


# ------------------------------------------------------------------------------------------------ Swarupananda
CH1 = """<html><head><title>x</title></head><body><nav><p>Sacred Texts Hinduism Index Next</p></nav>
<h1>SRIMAD-BHAGAVAD-GITA</h1>
<h3>FIRST CHAPTER</h3>
<p>Dhritar&acirc;shtra said:</p>
<p>1. Tell me, O friend, what they did. <a></a><a href="#fn-p7-sbg06-1" id="fnref-p7-sbg06-1" data-footnote-ref="1:1">1</a></p>
<p> </p><p><a>p. 2</a></p>
<p>Sanjaya said:</p>
<p>2-3. Having seen the host, the king spoke to his teacher,</p>
<p><a>p. 3</a></p>
<p>[paragraph continues] and said these words.</p>
<p>[ </p>
<p>4. "Look at that army." <A HREF="#fn_2"><FONT SIZE="1">2</FONT></A></p>
<p>The end of chapter first, designated The Test.</p>
<h2 id="reader-footnotes-heading">Footnotes</h2>
<ol><li id="fn-p7-sbg06-1"><p>1:1 A NOTE THAT MUST NEVER BE IMPORTED.</p></li></ol>
</body></html>"""

CH13 = """<body><h3>THIRTEENTH CHAPTER</h3><p>Arjuna said:</p><p>The question, asked unnumbered.</p>
<p>The Blessed Lord said:</p><p>1. The first answer.</p><p>2. The second answer.</p>
<p align="center">Thus in the Upanishad.</p><p>9. After the colophon: never a verse.</p></body>"""


def test_swarupananda_parser_keeps_only_the_translation():
    from visvarupa.swarupananda import parse_chapter

    p = parse_chapter(CH1.encode("utf-8"))
    assert p["chapter"] == 1
    assert [(x["from"], x["to"], x["speaker"]) for x in p["items"]] == [
        (1, 1, "Dhritarâshtra"), (2, 3, "Sanjaya"), (4, 4, None)]
    assert p["items"][0]["en"] == "Tell me, O friend, what they did."  # no note number, no page number
    assert p["items"][1]["en"] == "Having seen the host, the king spoke to his teacher, and said these words."
    assert p["items"][2]["en"] == '"Look at that army."'
    assert "NOTE" not in json.dumps(p) and p["stats"]["continued"] == 1
    q = parse_chapter(CH13)
    assert [(x["from"], x["speaker"]) for x in q["items"]] == [(0, "Arjuna"), (1, "The Blessed Lord"), (2, None)]


def test_swarupananda_alignment_is_by_number_and_confirmed_by_speakers():
    from visvarupa.swarupananda import align, parse_chapter

    ch1, ch13 = parse_chapter(CH1)["items"], parse_chapter(CH13)["items"]
    spk = {"bg:1.1": "gita:person/dhritarashtra", "bg:1.2": "gita:person/sanjaya",
           "bg:13.1": "gita:person/arjuna", "bg:13.2": "gita:person/krishna", "bg:13.3": "gita:person/krishna"}
    recs, rep = align({1: ch1, 13: ch13}, {1: [1, 2, 3, 4], 13: [1, 2, 3]}, spk)
    by = {r["locus"]: r for r in recs}
    assert sorted(by) == ["bg:1.1", "bg:1.2", "bg:1.3", "bg:1.4", "bg:13.1", "bg:13.2", "bg:13.3"]
    assert by["bg:1.2"]["en"] == by["bg:1.3"]["en"] and by["bg:1.3"]["span"] == ["bg:1.2", "bg:1.3"]
    assert by["bg:13.1"]["en"] == "The question, asked unnumbered." and rep["chapters"]["13"]["offset"] == 1
    assert by["bg:13.2"]["en"] == "The first answer." and rep["unaligned"] == []
    # a chapter whose speaker lines contradict the pack, or whose count does not fit, is left unaligned
    recs, rep = align({1: ch1}, {1: [1, 2, 3, 4]}, {**spk, "bg:1.2": "gita:person/arjuna"})
    assert recs == [] and rep["unaligned"] == ["bg:1.1", "bg:1.2", "bg:1.3", "bg:1.4"]
    recs, rep = align({1: ch1}, {1: [1, 2, 3, 4, 5, 6]}, spk)
    assert recs == [] and "renders 4 verses" in rep["chapters"]["1"]["why"]
    # a number the edition skips stays unaligned; the rest align by their own numbers
    gap = [dict(x) for x in ch1[:1]] + [{"from": 3, "to": 4, "speaker": None, "en": "Joined."}]
    recs, rep = align({1: gap}, {1: [1, 2, 3, 4]}, spk)
    assert [r["locus"] for r in recs] == ["bg:1.1", "bg:1.3", "bg:1.4"] and rep["unaligned"] == ["bg:1.2"]


def test_adapter_rebuild_keeps_english_overlays(tmp_path):
    from visvarupa.adapters.common import _english_overlays
    from visvarupa.util import write_json

    out = tmp_path / "pack"
    (out / "english/pd-test").mkdir(parents=True)
    (out / "english/pd-test/ys.jsonl").write_text('{"en":"x","locus":"ys:1.1","src":"src:pd-test"}\n',
                                                 encoding="utf-8")
    write_json(out / "manifest.json", {"sources": [PD, {"id": "src:a", "role": "primary-text"}]})
    files, srcs = _english_overlays(out, {"sources": [{"id": "src:a", "role": "primary-text"}]})
    assert list(files) == ["english/pd-test/ys.jsonl"] and [s["id"] for s in srcs] == ["src:pd-test"]


def test_hub_anchor_prefers_a_verse_whose_text_ships():
    from types import SimpleNamespace as NS

    from visvarupa.bridges import _anchor_locus, _edge_loci

    P = lambda *ls: [NS(locus=x) for x in ls]
    node = NS(id="trika:concept/x", prov=P("ks:bs.4"))
    edges = [NS(s="ks:sk.1.2", t="trika:concept/x", prov=P("ks:sk.1.2"), status="review"),
             NS(s="ks:bs.4", t="trika:concept/x", prov=P("ks:bs.4"), status="auto"),
             NS(s="ks:ph.1", t="trika:concept/x", prov=P("ks:ph.1"), status="auto")]
    pk = {"texted": {"ks:ph.1", "ks:sk.1.2"}, "edge_loci": _edge_loci(edges)}
    # own locus withheld → the first non-review edge verse with text (review edges come last)
    assert _anchor_locus(node, pk) == "ks:ph.1"
    # an own cited verse with text always wins; with no text anywhere the first own locus stays
    assert _anchor_locus(NS(id="trika:concept/x", prov=P("ks:bs.4", "ks:sk.1.2")), pk) == "ks:sk.1.2"
    assert _anchor_locus(node, {"texted": set(), "edge_loci": pk["edge_loci"]}) == "ks:bs.4"
