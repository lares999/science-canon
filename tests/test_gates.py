"""Gate behaviour on a tiny synthetic pack (no network, no real data)."""

import copy
from pathlib import Path

import pytest
from visvarupa.gates import validate_path
from visvarupa.util import write_json, write_jsonl

MANIFEST = {
    "contract": "visvarupa.pack/1", "id": "tst", "slug": "tiny", "version": "0.0.1", "title": {"en": "Tiny"},
    "tradition": "test", "thesis": "t",
    "corpora": [{"id": "tc", "title": "T", "edition": "e", "levels": ["chapter", "verse"],
                 "structure": "corpus/tc.structure.json", "passages": "corpus/tc/", "sources": ["src:t"]}],
    "sources": [{"id": "src:t", "role": "primary-text", "lang": "sa", "title": "t", "licence": "PD",
                 "redistribute": True}],
    "licence": {"graph": "CC-BY-4.0"},
}
NODES = [
    {"id": "tst:person/rama", "kind": "person", "label": "Rāma", "basis": "text", "prov": [{"locus": "tc:1.1"}]},
    {"id": "tst:person/sita", "kind": "person", "label": "Sītā", "basis": "text", "prov": [{"locus": "tc:1.2"}]},
]
EDGES = [{"s": "tst:person/rama", "p": "SPOUSE_OF", "t": "tst:person/sita", "basis": "text",
          "prov": [{"locus": "tc:1.2", "quote": "sītā rāmasya"}], "why": "w"}]
ALIASES = {"contract": "visvarupa.aliases/1", "entities": [
    {"id": "tst:person/rama", "label": "Rāma", "kind": "person", "aliases": [{"a": "Rāghava"}]},
    {"id": "tst:person/sita", "label": "Sītā", "kind": "person", "aliases": [{"a": "Vaidehī"}]}]}


def build(tmp: Path, nodes=None, edges=None, aliases=None) -> Path:
    root = tmp / "tiny"
    write_json(root / "manifest.json", MANIFEST)
    write_json(root / "ontology.json", {"extends": "core", "kinds": {}, "predicates": {}})
    write_json(root / "corpus/tc.structure.json",
               {"corpus": "tc", "levels": ["chapter", "verse"], "units": [{"path": "1", "n": 3}]})
    write_jsonl(root / "corpus/tc/1.jsonl", [{"locus": "tc:1.1", "sa": "rāmo nāma"},
                                            {"locus": "tc:1.2", "sa": "sītā rāmasya bhāryā"},
                                            {"locus": "tc:1.3", "sa": "iti"}])
    write_jsonl(root / "nodes/person.jsonl", nodes if nodes is not None else NODES)
    write_jsonl(root / "edges/e.jsonl", edges if edges is not None else EDGES)
    write_json(root / "alias_registry.json", aliases if aliases is not None else ALIASES)
    return root


def codes(issues, sev="error"):
    return {i.code for i in issues if i.severity == sev}


def test_clean_pack_passes(tmp_path):
    _, issues, stats = validate_path(build(tmp_path))
    assert not codes(issues), [i.msg for i in issues]
    assert stats["grounding"] == {"exact": 1}
    assert stats["compiled"]["first_load_gz"] > 0


def test_edge_without_verse_fails(tmp_path):
    e = copy.deepcopy(EDGES)
    e[0]["prov"] = [{"cite": "some book"}]
    _, issues, _ = validate_path(build(tmp_path, edges=e))
    assert "no-verse-provenance" in codes(issues)


def test_locus_outside_spine_fails(tmp_path):
    e = copy.deepcopy(EDGES)
    e[0]["prov"] = [{"locus": "tc:1.9"}]
    _, issues, _ = validate_path(build(tmp_path, edges=e))
    assert "locus-not-in-spine" in codes(issues)


def test_dangling_and_orphan(tmp_path):
    e = copy.deepcopy(EDGES)
    e[0]["t"] = "tst:person/ghost"
    _, issues, _ = validate_path(build(tmp_path, edges=e))
    assert {"dangling", "orphan"} <= codes(issues)


def test_ungrounded_quote_fails(tmp_path):
    e = copy.deepcopy(EDGES)
    e[0]["prov"][0]["quote"] = "rāvaṇo hataḥ"
    _, issues, _ = validate_path(build(tmp_path, edges=e))
    assert "ungrounded-quote" in codes(issues)


def test_ontology_domain_enforced(tmp_path):
    e = copy.deepcopy(EDGES)
    e[0]["p"] = "WIELDS"  # person → object only
    _, issues, _ = validate_path(build(tmp_path, edges=e))
    assert "range" in codes(issues)


def test_unflagged_shared_alias_fails_and_flag_fixes(tmp_path):
    a = copy.deepcopy(ALIASES)
    a["entities"][1]["aliases"].append({"a": "Rāghava"})
    _, issues, _ = validate_path(build(tmp_path, aliases=a))
    assert "unflagged-ambiguity" in codes(issues)
    for ent in a["entities"]:
        for al in ent["aliases"]:
            if al["a"] == "Rāghava":
                al["ambiguous"] = True
    _, issues, _ = validate_path(build(tmp_path / "b", aliases=a))
    assert "unflagged-ambiguity" not in codes(issues)


def test_low_confidence_must_be_review(tmp_path):
    e = copy.deepcopy(EDGES)
    e[0]["conf"] = 0.5
    _, issues, _ = validate_path(build(tmp_path, edges=e))
    assert "low-conf-auto" in codes(issues)


def test_causal_edges_need_basis(tmp_path):
    n = NODES + [{"id": "tst:curse/c1", "kind": "curse", "label": "c", "basis": "text", "prov": [{"locus": "tc:1.1"}]},
                 {"id": "tst:event/e1", "kind": "event", "label": "e", "basis": "text", "prov": [{"locus": "tc:1.2"}]}]
    e = EDGES + [{"s": "tst:curse/c1", "p": "FULFILLED_IN", "t": "tst:event/e1", "basis": "text",
                  "prov": [{"locus": "tc:1.2"}], "why": "w"}]
    _, issues, _ = validate_path(build(tmp_path, nodes=n, edges=e))
    assert "causal-basis" in codes(issues)


@pytest.mark.parametrize("author", ["R.T.H. Griffith", "J.A.B. van Buitenen"])
def test_western_translation_rejected(tmp_path, author):
    import visvarupa.gates as g

    m = copy.deepcopy(MANIFEST)
    m["sources"][0].update(author=author, lang="en", role="gloss")
    root = build(tmp_path)
    write_json(root / "manifest.json", m)
    _, issues, _ = g.validate_path(root)
    assert "authenticity" in codes(issues)
