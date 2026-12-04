"""Smoke test: `visvarupa new-text` adds a Sacred Text that validates, bridges into the canon and compiles, in an
isolated repo root (no network, never touches the real packs). The source verses are taken from the committed Gītā
and Upaniṣad passages at test time, never retyped."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]


def _verses_with_hub_names(slug: str, corpus: str, lex: dict, n: int) -> list[str]:
    """n committed verses that name a shared hub figure/idea (so tagging has something to find)."""
    from visvarupa.itihasa.tag import tok_norm
    from visvarupa.newtext import _TOKEN

    out = []
    for f in sorted((REPO / "packs" / slug / "corpus" / corpus).glob("*.jsonl")):
        for line in f.read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            toks = {tok_norm(m.group()) for m in _TOKEN.finditer((r.get("sa") or "").lower())}
            if toks & lex.keys():
                out.append(r["dev"])  # Devanāgarī: exercises the deterministic transliteration path
            if len(out) == n:
                return out
    return out


def _write_marked(path: Path, verses: list[str], chapter: int = 1) -> None:
    """GRETIL-style plain text: each verse closed by a ‘॥ c.v ॥’ marker."""
    path.write_text("\n".join(f"{v} ॥ {chapter}.{i} ॥" for i, v in enumerate(verses, 1)) + "\n", encoding="utf-8")


@pytest.fixture()
def sandbox(tmp_path, monkeypatch):
    (tmp_path / "pyproject.toml").write_text("[project]\nname='sandbox'\n", encoding="utf-8")
    (tmp_path / "packs").mkdir()
    monkeypatch.chdir(tmp_path)  # repo_root() resolves from the working directory
    return tmp_path


def test_new_text_validates_bridges_and_compiles(sandbox):
    from visvarupa.bridges import build_bridges, validate_bridges
    from visvarupa.contract import load_pack
    from visvarupa.gates import run_gates
    from visvarupa.newtext import hub_lexicon, new_text
    from visvarupa.webdata import compile_all

    lex = hub_lexicon(REPO)  # the real canon's hubs (curated + bridges/hubs.json)
    a = _verses_with_hub_names("bhagavad-gita", "bg", lex, 6)
    b = _verses_with_hub_names("upanishads", "up", lex, 6)
    assert len(a) == 6 and len(b) == 6
    _write_marked(sandbox / "a.txt", a)
    _write_marked(sandbox / "b.txt", b, chapter=2)
    (sandbox / "bridges").mkdir()
    (sandbox / "bridges/hubs.json").write_text((REPO / "bridges/hubs.json").read_text(encoding="utf-8"),
                                               encoding="utf-8")

    ra = new_text("test-text-a", "Test Text A", "tta", from_text=str(sandbox / "a.txt"),
                  licence="Public domain (test fixture)", redistribute=True)
    rb = new_text("test-text-b", "Test Text B", "ttb", from_text=str(sandbox / "b.txt"))
    assert ra["verses"] == 6 and ra["units"] == 1 and ra["passages"] == 6 and ra["hub_nodes"] > 0
    assert rb["verses"] == 6 and rb["passages"] == 0 and rb["redistribute"] is False  # no licence → stays local
    assert (sandbox / "data/raw/test-text-b/b.txt").exists()

    for slug in ("test-text-a", "test-text-b"):
        pack = load_pack(sandbox / "packs" / slug)
        assert not pack.errors, pack.errors
        issues, _ = run_gates(pack)
        errors = [i for i in issues if i.severity == "error"]
        assert not errors, errors

    res = build_bridges()
    issues, _ = validate_bridges()
    assert not [i for i in issues if i["severity"] == "error"], issues
    links = json.loads((sandbox / "bridges/links.json").read_text(encoding="utf-8"))["links"]
    members: dict[str, set] = {}
    for lk in links:
        if lk["kind"] == "hub":
            members.setdefault(lk["t"], set()).add(lk["s"].split(":")[0])
    assert any({"tta", "ttb"} <= m for m in members.values()), "the two new texts must meet at a shared hub"
    assert res["hubs_spanning_2plus_packs"] >= 1

    out = compile_all([sandbox / "packs/test-text-a", sandbox / "packs/test-text-b"], sandbox / "web/public/data")
    assert out["packs"] == 2 and not out["over_budget"], out["over_budget"]
    index = json.loads((sandbox / "web/public/data/index.json").read_text(encoding="utf-8"))
    assert {p["slug"] for p in index["packs"]} == {"test-text-a", "test-text-b"}

    # the cross-canon API index (MCP server / OG cards) and llms.txt come out of the same compile
    from visvarupa.ids import is_locus

    api = json.loads((sandbox / "web/public/data/api-index.json").read_text(encoding="utf-8"))
    assert api["totals"]["texts"] == 2 and api["totals"]["entities"] == len(api["ents"]) > 0
    assert sum(p["n"] for p in api["packs"]) == len(api["ents"])
    n_nodes = len(api["ents"]) + len(api["hubs"]) + len(api["verses"])
    for a, b, p, cost, locus, flags in api["adj"]:
        assert 0 <= a < n_nodes and 0 <= b < n_nodes and 0 <= p < len(api["preds"]) and cost > 0
        assert locus == "" or is_locus(locus), locus  # every path hop stands on a verse
    joined = [h for h in api["hubs"] if len({str(m[0] if isinstance(m[0], str) else api["ents"][m[0]][0]).split(":")[0]
                                            for m in h["m"]}) >= 2]
    assert joined, "a hub shared by both texts reaches the API index"
    assert out["sizes"]["api_index"]["gz"] < 600_000
    llms = (sandbox / "web/public/llms.txt").read_text(encoding="utf-8")
    assert llms.startswith("# Viśvarūpa\n\n> ") and "/api/mcp" in llms and "Test Text A" in llms


def test_new_text_parses_tsv_and_jsonl(sandbox):
    from visvarupa.newtext import parse_text

    assert parse_text("1.1\tdharmaḥ\n1.2\tsatyam\n", "tsv") == [((1, 1), "dharmaḥ"), ((1, 2), "satyam")]
    rows = parse_text('{"path": "2.3", "sa": "yogaḥ"}\n', "jsonl")
    assert rows == [((2, 3), "yogaḥ")]
    # Devanāgarī digits in GRETIL-style markers; a siglum before the number is allowed
    assert parse_text("धर्मः ॥ १.१ ॥\nyogaḥ // YS_1.2 //\n", "text") == [((1, 1), "dharmaḥ"), ((1, 2), "yogaḥ")]
