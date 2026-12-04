"""The Sacred Text pack pipeline end to end, as a contributor runs it: Wikisource wikitext → `new-text` (cleaning,
verse markers, speaker lines, colophons, renumbering) → `queue build` → an agent's output → `queue complete` →
`promote` (speakers resolved, SPOKE edges) → every gate. Isolated repo root, no network. The Sanskrit is taken from
the committed Devī Māhātmya passages at test time (never retyped); only wiki markup and a colophon are written here."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]


def _dm(loci: list[str]) -> dict[str, dict]:
    rows = {}
    for f in sorted((REPO / "packs/devi-mahatmya/corpus/dm").glob("*.jsonl")):
        for line in f.read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            if r["locus"] in loci:
                rows[r["locus"]] = r
    assert len(rows) == len(loci), "fixture verses missing from the committed Devī Māhātmya"
    return rows


def _wikitext() -> tuple[str, dict]:
    """Two chapters numbered as a host work numbers them (81, 82), a marker that drops its chapter, a speaker line
    before each turn, a <ref> note, templates, headings and a colophon – everything clean_wikitext must strip."""
    from visvarupa.translit import iast_to_dev

    v = _dm(["dm:1.18", "dm:1.19", "dm:1.22"])
    spk1 = iast_to_dev(v["dm:1.18"]["props"]["speaker_raw"])  # 'vaiśya uvāca' as the source prints it
    spk2 = iast_to_dev(v["dm:1.22"]["props"]["speaker_raw"])  # 'rājovāca'
    colophon = iast_to_dev("iti parīkṣā nāma prathamo'dhyāyaḥ")
    text = "\n".join([
        "{{header", " | title = test", "}}", "<poem><span style=\"font-size: 14pt\">81(78)",
        "== १ ==", "'''प्रथमः'''", spk1,
        f"{v['dm:1.18']['dev']} ॥८१- १॥<br><ref>a note [http://example.org link]</ref>",
        f"{v['dm:1.19']['dev']} ॥ २ ॥<br>",  # the chapter is missing from this marker
        colophon, "", "== २ ==", spk2,
        f"{v['dm:1.22']['dev']} ।। ८२.१ ।।", "</span></poem>", "[[वर्गः:test]]",
    ])
    return text, v


def test_wikitext_markers_speakers_colophons_renumber():
    from visvarupa.newtext import parse_source, renumber_top, speaker_name
    from visvarupa.translit import sa_norm

    text, v = _wikitext()
    p = parse_source(text, "text")
    assert [x.path for x in p.verses] == [(81, 1), (81, 2), (82, 1)]
    assert p.stats["repaired"] == 1 and p.stats["wikitext"] == 1 and p.stats["colophons"] == 1
    for got, loc in zip(p.verses, ["dm:1.18", "dm:1.19", "dm:1.22"]):  # no markup, heading or note leaked in
        assert sa_norm(got.text) == sa_norm(v[loc]["sa"])
    assert [speaker_name(x.speaker_raw) if x.speaker_raw else None for x in p.verses] == ["vaiśya", None, "rājā"]
    assert p.names[(81,)] == "Parīkṣā"
    assert renumber_top(p) == {81: 1, 82: 2} and [x.path for x in p.verses] == [(1, 1), (1, 2), (2, 1)]


def test_gloss_aligns_by_the_sanskrit_it_reprints():
    from visvarupa.newtext import align_gloss, parse_gloss

    v = _dm(["dm:1.18", "dm:1.19", "dm:1.22"])
    loci = [(k, v[k]["sa"]) for k in ("dm:1.18", "dm:1.19", "dm:1.22")]
    # a translation that numbers on its own (7, 8, 9) and splits the second verse in two
    raw = "\n".join([f"{v['dm:1.18']['dev']} ॥७॥", "7. First.", f"{v['dm:1.19']['dev']} ॥८॥", "8. Second, a.",
                     f"{v['dm:1.19']['dev']} ॥८॥", "8. Second, b.", f"{v['dm:1.22']['dev']} ॥९॥", "9. Third."])
    en, st = align_gloss(parse_gloss(raw), loci)
    assert [en[k]["en"] for k, _ in loci] == ["First.", "Second, a. Second, b.", "Third."]
    assert st["aligned"] == 3 and st["merged"] == 1 and st["verses_without_gloss"] == 0


@pytest.fixture()
def sandbox(tmp_path, monkeypatch):
    (tmp_path / "pyproject.toml").write_text("[project]\nname='sandbox'\n", encoding="utf-8")
    (tmp_path / "packs").mkdir()
    (tmp_path / "bridges").mkdir()
    (tmp_path / "bridges/hubs.json").write_text((REPO / "bridges/hubs.json").read_text(encoding="utf-8"), encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    return tmp_path


def test_text_pack_queue_complete_promote_gates(sandbox):
    from visvarupa.contract import load_pack
    from visvarupa.gates import run_gates
    from visvarupa.itihasa.workqueue import claim, complete
    from visvarupa.newtext import new_text
    from visvarupa.textqueue import build, promote

    text, v = _wikitext()
    (sandbox / "src.wiki").write_text(text, encoding="utf-8")
    res = new_text("test-text-c", "Test Text C", "ttc", from_text=[str(sandbox / "src.wiki")], renumber=True,
                   licence="Public domain (test fixture)", redistribute=True, levels=["adhyaya", "shloka"])
    assert res["verses"] == 3 and res["units"] == 2 and res["speaker_turns"] == 2 and res["passages"] == 3

    q = build("test-text-c")
    assert q["batches"] == 2
    got = claim("test-text-c", 2, "test")["claimed"]
    bid = next(b["batch"] for b in got if b["batch"].endswith("001"))
    md = (sandbox / "workqueue/test-text-c/batches" / f"{bid}.md").read_text(encoding="utf-8")
    assert "## Speaker turns" in md and "‘vaiśya uvāca’ → unresolved" in md
    words = " ".join(v["dm:1.18"]["sa"].split()[:2])
    out = {"batch": bid, "prompt_version": "text-v1", "extractor": "pytest",
           "claims": [{"s": "ttc:1.1", "p": "TEACHES", "t": "new:concept/pariksha", "locus": "ttc:1.1", "quote": words,
                       "conf": 0.9, "why": "fixture"}],
           "new_entities": [{"handle": "new:concept/pariksha", "label": "Parīkṣā", "kind": "concept", "locus": "ttc:1.1",
                             "quote": words},
                            {"handle": "new:person/samadhi-vaishya", "label": "Samādhi (vaiśya)", "kind": "person",
                             "locus": "ttc:1.1", "quote": words}],
           "speakers": [{"raw": "vaiśya uvāca", "who": "new:person/samadhi-vaishya", "conf": 0.9}]}
    (sandbox / "workqueue/test-text-c/out" / f"{bid}.json").write_text(json.dumps(out, ensure_ascii=False),
                                                                        encoding="utf-8")
    c = complete("test-text-c", bid)
    assert c["ok"], c["problems"]
    p = promote("test-text-c")
    assert p["claims_promoted"] == 1 and p["passage_speakers"] == 2 and p["speaker_aliases"] == 1

    pack = load_pack(sandbox / "packs/test-text-c")
    spoke = [e for *_, e in pack.edges if e.p == "SPOKE"]
    assert {(e.s, e.t) for e in spoke} == {("ttc:person/samadhi-vaishya", "ttc:1.1"),
                                          ("ttc:person/samadhi-vaishya", "ttc:1.2")}
    assert pack.passages["ttc:1.1"].speaker == "ttc:person/samadhi-vaishya"
    issues, _ = run_gates(pack)
    assert not [i for i in issues if i.severity == "error"], [i for i in issues if i.severity == "error"]

    # re-ingest in place: the agent's speaker resolution survives (alias t=speaker), extracted files are kept
    again = new_text("test-text-c", "Test Text C", "ttc", from_text=[str(sandbox / "src.wiki")], renumber=True,
                     licence="Public domain (test fixture)", redistribute=True, refresh=True)
    assert again["speakers_resolved"] == 1
    assert (sandbox / "packs/test-text-c/nodes/extracted-concept.jsonl").exists()
