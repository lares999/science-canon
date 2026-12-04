"""The Vedic verses that get a study rendering (Phase 11): packs/vedas/english/study-scope.json.

Every Vedic verse the rest of the canon points at — textual parallels and doctrinal resonances, cross-text hub anchors
(the Concept Evolution columns and the Sūtra Path hops stand on these) — plus the flagship hymns, expanded to every ṛc
the spine holds, then the most-linked verses of the Anukramaṇī graph until ~TARGET. Only verses whose Sanskrit the pack ships are chosen
(a study rendering is written from the committed text). The selection is deterministic:
re-running it on the same compiled data writes the same file. All other Vedic verses show Devanāgarī + IAST and a
one-line Anukramaṇī summary (seer · deity · metre) built from their own links.

    uv run python pipeline/scripts/vedic_study_scope.py          # after `uv run visvarupa compile`
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TARGET = 450
VEDIC = ("rv", "av", "yv")
# flagship hymns (corpus:unit → why); every verse of the unit that the spine holds is included
HYMNS = {
    "rv:1.1": "the first hymn of the Ṛgveda (to Agni)",
    "rv:1.89": "'bhadraṃ karṇebhiḥ' – a śānti hymn",
    "rv:1.164": "Dīrghatamas' riddle hymn (the two birds, 'ekaṃ sad viprā bahudhā vadanti')",
    "rv:3.62": "the Gāyatrī (Sāvitrī) mantra, 3.62.10",
    "rv:7.59": "the Mahāmṛtyuñjaya mantra, 7.59.12",
    "rv:10.90": "the Puruṣa Sūkta",
    "rv:10.121": "the Hiraṇyagarbha Sūkta",
    "rv:10.125": "the Devī Sūkta (Vāk Āmbhṛṇī)",
    "rv:10.129": "the Nāsadīya Sūkta (hymn of creation)",
    "yv:1": "Vājasaneyi Saṃhitā, adhyāya 1 (the opening of the Yajurveda)",
    "yv:31": "the Vājasaneyi Puruṣa Sūkta",
    "yv:36": "'dyauḥ śāntiḥ' – the Śānti adhyāya",
    "yv:40": "the Īśā Upaniṣad (Vājasaneyi Saṃhitā 40)",
    "av:12.1": "the Bhūmi Sūkta (hymn to the Earth)",
}


def main() -> None:
    api = json.loads((ROOT / "web/public/data/api-index.json").read_text(encoding="utf-8"))
    spine: dict[str, dict[str, int]] = {}
    for c in VEDIC:
        st = json.loads((ROOT / f"packs/vedas/corpus/{c}.structure.json").read_text(encoding="utf-8"))
        spine[c] = {u["path"]: int(u.get("n") or 0) for u in st["units"]}  # unit path → verse count
    # a study rendering is written from the committed Sanskrit, so only verses that ship it can be chosen (the
    # Wikisource ingest withholds units whose numbering or text does not match the spine)
    has_sa: set[str] = set()
    for c in VEDIC:
        for f in sorted((ROOT / f"packs/vedas/corpus/{c}").glob("*.jsonl")):
            for line in f.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    r = json.loads(line)
                    if r.get("sa"):
                        has_sa.add(r["locus"])
    reasons: dict[str, str] = {}

    def add(locus: str, why: str) -> None:
        if locus.split(":")[0] in VEDIC and locus in has_sa:
            reasons.setdefault(locus, why)

    for t in api["textual"]:  # parallels, quotations, doctrinal resonances (ranges expanded)
        for a, b in ((t[0], t[3]), (t[1], t[4])):
            if a.split(":")[0] not in VEDIC:
                continue
            if b and b.startswith(a.rsplit(".", 1)[0] + "."):
                lo, hi = int(a.rsplit(".", 1)[1]), int(b.rsplit(".", 1)[1])
                for v in range(lo, hi + 1):
                    add(f"{a.rsplit('.', 1)[0]}.{v}", "named by a textual bridge or doctrinal resonance")
            else:
                add(a, "named by a textual bridge or doctrinal resonance")
    for h in api["hubs"]:  # the verse each cross-text hub member is anchored at (Concept Evolution, Sūtra Path)
        for _g, locus, _st in h["m"]:
            if locus:
                add(locus, f"anchors {h['label']} in a cross-text hub")
    for unit, why in HYMNS.items():
        c, path = unit.split(":")
        n = spine[c].get(path, 0)
        for v in range(1, n + 1):
            add(f"{c}:{path}.{v}", why)
    # a verse that already carries a study rendering stays in scope (re-running never orphans a promoted rendering)
    for f in sorted((ROOT / "packs/vedas/english/visvarupa-study").glob("*.jsonl")):
        for line in f.read_text(encoding="utf-8").splitlines():
            if line.strip():
                add(json.loads(line)["locus"], "among the most-linked Vedic verses")
    # top up with the most-linked Vedic verses (Anukramaṇī graph degree), deterministic order
    deg: dict[str, int] = {}
    for a, b, _p, _c, locus, _f in api["adj"]:
        if locus and locus.split(":")[0] in VEDIC:
            deg[locus] = deg.get(locus, 0) + 1
    for locus, _n in sorted(deg.items(), key=lambda kv: (-kv[1], kv[0])):
        if len(reasons) >= TARGET:
            break
        add(locus, "among the most-linked Vedic verses")
    out = ROOT / "packs/vedas/english/study-scope.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    loci = sorted(reasons, key=lambda x: (x.split(":")[0], [int(p) if p.isdigit() else p for p in x.split(":")[1].split(".")]))
    out.write_text(json.dumps({"contract": "visvarupa.study-scope/1", "target": TARGET, "count": len(loci),
                               "hymns": HYMNS, "loci": [{"locus": x, "why": reasons[x]} for x in loci]},
                              ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps({"count": len(loci), "by_corpus": {c: sum(1 for x in loci if x.startswith(c + ":")) for c in VEDIC}}))


if __name__ == "__main__":
    main()
