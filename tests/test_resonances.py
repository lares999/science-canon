"""Phase 10B: the curated doctrinal resonances (bridges/textual/resonances.jsonl) are grounded and transparent, and the
Sūtra Path presets are joined by verse-cited paths in the compiled graph."""

from __future__ import annotations

import json
import re
from collections import deque
from pathlib import Path

import pytest

from visvarupa.util import read_jsonl

REPO = Path(__file__).resolve().parents[1]
RES = REPO / "bridges/textual/resonances.jsonl"
NEW = {"ys", "ag", "dm"}  # the three texts that carry no verbatim epic parallels


def test_resonances_are_grounded_in_the_spines_and_the_sanskrit(monkeypatch):
    from visvarupa.bridges import _packs, _resonances

    monkeypatch.chdir(REPO)
    recs = list(read_jsonl(RES))
    assert 35 <= len(recs) <= 50
    ids = [r["id"] for r in recs]
    assert ids == sorted(ids) and len(set(ids)) == len(ids)
    links, refused = _resonances(_packs())
    assert refused == [], refused  # every endpoint is a spine verse, every probe is verbatim in its verse
    assert len(links) == len(recs)
    joined: dict[str, set[str]] = {c: set() for c in NEW}
    for lk in links:
        assert lk["p"] == "RESONATES_WITH" and lk["props"]["relation"] == "doctrinal_resonance"
        assert lk["basis"] == "editorial" and lk["status"] == "review" and len(lk["why"]) > 40
        a, b = lk["s"].split(":")[0], lk["t"].split(":")[0]
        assert a != b and {a, b} & NEW, lk["props"]["id"]
        # the verse's own words, cut from the committed passage (never retyped)
        assert any(p.get("quote") for p in lk["prov"]), lk["props"]["id"]
        for c in NEW & {a, b}:
            joined[c].add(b if c == a else a)
    # each of the three texts is joined to at least three other corpora
    assert all(len(v) >= 3 for v in joined.values()), joined


def test_links_json_carries_every_resonance():
    links = json.loads((REPO / "bridges/links.json").read_text(encoding="utf-8"))["links"]
    res = [lk for lk in links if lk["p"] == "RESONATES_WITH"]
    assert {lk["props"]["id"] for lk in res} == {r["id"] for r in read_jsonl(RES)}


API = REPO / "web/public/data/api-index.json"


@pytest.mark.skipif(not API.exists(), reason="run `uv run visvarupa compile` first")
def test_presets_are_joined_by_verse_cited_paths():
    api = json.loads(API.read_text(encoding="utf-8"))
    presets = re.findall(r'from: "([^"]+)", to: "([^"]+)"', (REPO / "web/src/lib/presets.ts").read_text(encoding="utf-8"))
    assert len(presets) >= 5
    n_ent = len(api["ents"])
    node = {e[0]: i for i, e in enumerate(api["ents"])} | {h["id"]: n_ent + i for i, h in enumerate(api["hubs"])}
    nbr: dict[int, list[int]] = {}
    for a, b, _p, _c, locus, _f in api["adj"]:
        assert locus == "" or ":" in locus
        nbr.setdefault(a, []).append(b)
        nbr.setdefault(b, []).append(a)
    for src, dst in presets:
        assert src in node and dst in node, (src, dst)
        seen, q = {node[src]: 0}, deque([node[src]])
        while q and node[dst] not in seen:
            u = q.popleft()
            for v in nbr.get(u, []):
                if v not in seen:
                    seen[v] = seen[u] + 1
                    q.append(v)
        assert node[dst] in seen and seen[node[dst]] <= 10, (src, dst)
    assert api["totals"]["resonances"] == sum(1 for _ in read_jsonl(RES))
