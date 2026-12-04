"""Canonical Rāmāyaṇa episodes located on the vulgate spine (`visvarupa align ram-episodes`; 0 LLM tokens).

Each episode is a curated *question*: its name, its kāṇḍa, the figures (registry ids) and/or the Sanskrit stems
(IAST cues) that mark it, and where it sits in the story order. The *answer*, its sarga range, always comes from
the text. A sarga is "hot" when ≥ `min` of its verses name an anchor: a resolved, prior or compound tagger mention,
never an ambiguous one, or a cue stem in the verse's own IAST. Hot sargas form runs, bridging ≤ `gap` cold sargas.
The run picked (densest, first or last, after/before other episodes) becomes a spine section of kind `episode`.
`expand-itihasa` turns sections into `story` nodes with IN_STORY cast. No locus is typed by hand. An episode the
text cannot place is reported as unlocated and is not emitted.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Episode:
    key: str
    label: str
    kanda: int
    anchors: tuple[str, ...] = ()  # registry ids (without the "ram:" prefix)
    cues: tuple[str, ...] = ()  # IAST stems matched inside the verse text
    need_all: bool = False  # a hot sarga must name every anchor/cue group
    min: int = 2
    gap: int = 1
    pick: str = "max"  # max | first | last
    after: str | None = None  # starts after this episode ends
    before: str | None = None  # ends before this episode starts
    why: str = ""
    extra: dict = field(default_factory=dict)


E = Episode
# Story order inside each kāṇḍa; `after` / `before` name earlier keys.
EPISODES: list[Episode] = [
    # ---- 1 Bālakāṇḍa
    E("valmiki", "Nārada's tale and the birth of the śloka", 1, ("person/narada", "person/valmiki")),
    E("rishyashringa", "Ṛṣyaśṛṅga comes to Ayodhyā", 1, ("person/rishyashringa", "person/shanta")),
    E("putrakameshti", "Putrakāmeṣṭi: the rite for sons", 1, cues=("putrīy", "putrakām"), min=1, after="rishyashringa"),
    E("tataka", "Tāṭakā slain", 1, ("person/tataka",)),
    E("ganga", "Sagara's sons and the descent of the Gaṅgā", 1, ("person/bhagiratha", "person/sagara")),
    E("ahalya", "Ahalyā's curse and release", 1, ("person/ahalya", "person/gautama")),
    E("vasishtha", "Viśvāmitra and Vasiṣṭha: the wish-granting cow", 1, ("person/vasishtha",), after="ahalya"),
    E("bow", "Śiva's bow and Sītā's marriage", 1, ("object/shiva-bow", "person/janaka"), after="vasishtha"),
    # ---- 2 Ayodhyākāṇḍa
    E("kaikeyi", "Mantharā's counsel and Kaikeyī's two boons", 2, ("person/manthara", "person/kaikeyi")),
    E("guha", "Guha and the crossing of the Gaṅgā", 2, ("person/guha", "place/shringaverapura"), pick="first"),
    E("chitrakuta", "Rāma settles at Citrakūṭa", 2, ("place/chitrakuta",), pick="first", after="guha"),
    E("dasharatha", "Daśaratha's death and the hermit's curse", 2, ("person/kausalya", "person/dasharatha"),
      cues=("śaśāp", "śāpa"), after="chitrakuta", pick="first",
      why="Daśaratha recounts to Kausalyā the curse of the blind ascetic whose son he killed; the run must "
          "contain a curse cue"),
    E("bharata_return", "Bharata returns and refuses the throne", 2, ("person/bharata", "person/kaikeyi"),
      need_all=True, after="dasharatha", pick="first"),
    E("bharadvaja", "Bharadvāja's feast for Bharata's army", 2, ("person/bharadvaja",), after="bharata_return"),
    E("paduka", "Bharata takes the pādukās and rules from Nandigrāma", 2, ("person/bharata",), cues=("pāduk",),
      need_all=True, min=1, after="bharadvaja", pick="first"),
    E("bharata_chitrakuta", "Bharata's plea at Citrakūṭa", 2, ("person/bharata", "place/chitrakuta"), gap=2,
      after="bharadvaja", before="paduka", pick="first"),
    E("anasuya", "Atri and Anasūyā", 2, ("person/atri", "person/anasuya"), min=1, after="paduka"),
    # ---- 3 Araṇyakāṇḍa
    E("viradha", "Virādha", 3, ("person/viradha",)),
    E("agastya", "Śarabhaṅga, Sutīkṣṇa and Agastya", 3, ("person/sharabhanga", "person/sutikshna", "person/agastya"),
      gap=3, after="viradha", pick="first"),
    E("panchavati", "Pañcavaṭī and Jaṭāyu's friendship", 3, ("place/panchavati", "person/jatayus"), pick="first"),
    E("shurpanakha", "Śūrpaṇakhā", 3, ("person/shurpanakha",), min=1, gap=0, pick="first", after="panchavati"),
    E("maricha", "Mārīca and the golden deer", 3, ("person/maricha",), gap=3, after="shurpanakha"),
    E("khara", "Khara, Dūṣaṇa and Triśiras", 3, ("person/khara", "person/dushana", "person/trishiras"),
      after="shurpanakha", before="maricha"),
    E("sita_harana", "Sītā-haraṇa: Rāvaṇa carries Sītā away", 3, ("person/ravana", "person/sita"), need_all=True,
      after="maricha", pick="first"),
    E("jatayu", "Jaṭāyu's stand against Rāvaṇa", 3, ("person/jatayus",), pick="first", after="maricha"),
    E("jatayu_death", "Jaṭāyu's death and last rites", 3, ("person/jatayus",), pick="last", after="sita_harana"),
    E("kabandha", "Kabandha and Śabarī", 3, ("person/kabandha", "person/shabari")),
    # ---- 4 Kiṣkindhākāṇḍa
    E("hanuman_meets", "Hanumān meets Rāma; the pact with Sugrīva", 4, ("person/hanumat", "place/rishyamuka",
                                                                          "person/sugriva"), need_all=False,
      pick="first", gap=0),
    E("valin_feud", "Sugrīva's feud with Vālin and the first duel", 4, ("person/valin",), gap=0,
      after="hanuman_meets", pick="first"),
    E("valin", "Vālin's fall and the dharma dispute", 4, ("person/valin",), gap=0, after="valin_feud",
      pick="first"),
    E("valin_funeral", "Tārā's lament and Vālin's funeral", 4, ("person/valin",), after="valin", pick="first"),
    E("sampati", "Sampāti and the news of Sītā", 4, ("person/sampati",), min=1),
    E("jambavat", "Jāmbavān rouses Hanumān", 4, ("person/jambavat", "place/mahendra"), after="sampati"),
    # ---- 5 Sundarakāṇḍa
    E("leap", "Hanumān's leap and entry into Laṅkā", 5, ("person/hanumat",), pick="first"),
    E("ashoka", "Hanumān's search and Sītā in the Aśoka grove", 5, ("person/sita",), after="leap", pick="first"),
    E("lanka_fire", "Hanumān burns Laṅkā", 5, ("place/lanka",), cues=("lāṅgūl",), gap=0, after="ashoka",
      pick="first"),
    # ---- 6 Yuddhakāṇḍa
    E("vibhishana", "Vibhīṣaṇa's refuge", 6, ("person/vibhishana",), pick="first"),
    E("setu", "Rāma and the Ocean; Nala builds the bridge", 6, ("person/samudra", "person/nala-vanara"),
      cues=("setu",), min=1, gap=0, after="vibhishana", pick="first"),
    E("kumbhakarna", "Kumbhakarṇa's fall", 6, ("person/kumbhakarna",)),
    E("indrajit", "Lakṣmaṇa and Indrajit at Nikumbhilā", 6, ("person/lakshmana", "person/indrajit"),
      after="kumbhakarna"),
    E("ravana_duel", "Rāma and Rāvaṇa in battle", 6, ("person/ravana",), min=1, after="indrajit"),
    E("ravana_fall", "The last duel and Rāvaṇa's fall", 6, ("person/ravana", "person/vibhishana"), min=1,
      after="ravana_duel", pick="first",
      why="in this edition 6.108 opens the last duel (Mātali, the omens); the run closes on Vibhīṣaṇa's grief"),
    E("agni_pariksha", "Agni restores Sītā: the ordeal by fire", 6, cues=("hutāśan", "pāvak", "vahni", "agni"),
      min=3, gap=0, after="ravana_fall",
      why="the densest run of verses naming the fire-god after Rāvaṇa's fall"),
    E("coronation", "Return in the Puṣpaka and Rāma's coronation", 6, ("place/ayodhya", "place/nandigrama",
                                                                      "person/bharata", "object/pushpaka"),
      after="agni_pariksha", pick="last"),
    # ---- 7 Uttarakāṇḍa
    E("rakshasas", "Origin of the Rākṣasas", 7, ("person/heti", "person/sumalin", "person/malyavat")),
    E("ravana_boon", "Rāvaṇa's birth, tapas and Brahmā's boon", 7, ("person/vishravas", "person/brahma"),
      after="rakshasas", pick="first"),
    E("hanuman_boyhood", "Hanumān's boyhood", 7, ("person/hanumat",), pick="first", after="ravana_boon"),
    E("ravana_conquest", "Rāvaṇa's conquest of the worlds", 7, ("person/ravana",), after="ravana_boon",
      before="hanuman_boyhood", pick="first"),
    E("sita_exile", "Sītā's banishment and Vālmīki's refuge", 7, ("person/sita",), after="hanuman_boyhood"),
    E("lavana", "Śatrughna slays Lavaṇa", 7, ("person/shatrughna",), after="sita_exile"),
    E("shambuka", "Śambūka", 7, ("person/shambuka",), min=1, after="lavana"),
    E("sita_earth", "Sītā returns to the Earth", 7, ("person/sita",), after="shambuka"),
    E("departure", "Lakṣmaṇa's end and Rāma's departure", 7, ("person/lakshmana", "place/sarayu"), min=3,
      after="sita_earth", pick="first"),
]


def _runs(score: dict[int, int], hot: set[int], gap: int) -> list[tuple[int, int, int]]:
    """Maximal runs of hot sargas, bridging ≤ gap non-hot sargas; (first, last, total score)."""
    out, cur = [], None
    for s in sorted(hot):
        if cur and s - cur[1] - 1 <= gap:
            cur = (cur[0], s)
        else:
            if cur:
                out.append(cur)
            cur = (s, s)
    if cur:
        out.append(cur)
    return [(a, b, sum(score.get(x, 0) for x in range(a, b + 1))) for a, b in out]


def locate_episodes(con, pack: str = "ram", corpus: str = "vr") -> tuple[list[dict], dict]:
    nverse = {(b, c): n for b, c, n in con.execute(
        "SELECT book, chapter, max(verse) FROM verses WHERE corpus=? GROUP BY 1, 2", [corpus]).fetchall()}
    # anchor id → (kāṇḍa, sarga) → verses naming it (outright or as a compound member, never ambiguously);
    # `cast` = sargas naming any person, the IN_STORY cast expand-itihasa will draw from the span.
    hits: dict[str, Counter] = defaultdict(Counter)
    cast: set[tuple[int, int]] = set()
    for loc, ids in con.execute("SELECT locus, entity_ids FROM mentions WHERE corpus=? AND status IN "
                                "('resolved', 'prior', 'compound')", [corpus]).fetchall():
        b, c, _ = loc.split(":")[1].split(".")
        for e in set(json.loads(ids)):
            hits[e.split(":", 1)[1]][(int(b), int(c))] += 1
            if ":person/" in e:
                cast.add((int(b), int(c)))
    cue_stems = sorted({c for ep in EPISODES for c in ep.cues})
    cue_hits: dict[str, Counter] = defaultdict(Counter)
    if cue_stems:
        rx = {c: re.compile(re.escape(c)) for c in cue_stems}
        for b, c, iast in con.execute("SELECT book, chapter, iast FROM verses WHERE corpus=?", [corpus]).fetchall():
            for stem, r in rx.items():
                if iast and r.search(iast):
                    cue_hits[stem][(b, c)] += 1

    placed: dict[str, tuple[int, int, int]] = {}
    sections, report = [], {"located": {}, "unlocated": []}
    for ep in EPISODES:
        groups = [hits[a] for a in ep.anchors] + ([sum((cue_hits[c] for c in ep.cues), Counter())] if ep.cues else [])
        lo = placed[ep.after][1] + 1 if ep.after in placed else 1
        hi = placed[ep.before][0] - 1 if ep.before in placed else 10_000
        if (ep.after and ep.after not in placed) or (ep.before and ep.before not in placed):
            report["unlocated"].append({"key": ep.key, "why": "its story-order neighbour was not located"})
            continue
        score: dict[int, int] = {}
        hot: set[int] = set()
        for (b, s) in nverse:
            if b != ep.kanda or not lo <= s <= hi:
                continue
            per = [g.get((b, s), 0) for g in groups]
            n = sum(per)
            score[s] = n
            if n >= ep.min and (not ep.need_all or all(per)):
                hot.add(s)
        runs = _runs(score, hot, ep.gap)
        # a cue-bearing episode with anchors must contain at least one cue hit (e.g. Daśaratha's curse)
        if ep.cues and ep.anchors and not ep.need_all:
            cue_c = groups[-1]
            runs = [r for r in runs if any(cue_c.get((ep.kanda, x), 0) for x in range(r[0], r[1] + 1))]
        if not runs:
            report["unlocated"].append({"key": ep.key, "why": "no sarga run names its anchors"})
            continue
        run = {"max": max(runs, key=lambda r: (r[2], -r[0])), "first": runs[0], "last": runs[-1]}[ep.pick]
        placed[ep.key] = run  # story order holds even if the episode is not emitted below
        a, z, tot = run
        if not any((ep.kanda, x) in cast for x in range(a, z + 1)):  # a story node needs a cast: never an orphan
            report["unlocated"].append({"key": ep.key, "why": f"{ep.kanda}.{a}–{ep.kanda}.{z} names no figure"})
            continue
        frm, to = f"{corpus}:{ep.kanda}.{a}.1", f"{corpus}:{ep.kanda}.{z}.{nverse[(ep.kanda, z)]}"
        what = " · ".join([*(x.split("/")[1] for x in ep.anchors), *(f"‘{c}-’" for c in ep.cues)])
        sections.append({"name": ep.label, "kind": "episode", "slug": ep.key.replace("_", "-"), "from": frm, "to": to,
                         "note": f"located deterministically (visvarupa align ram-episodes): {tot} verses in "
                                 f"sargas {ep.kanda}.{a}–{ep.kanda}.{z} name {what}"
                                 + (f". {ep.why}" if ep.why else "")})
        report["located"][ep.key] = f"{ep.kanda}.{a}–{ep.kanda}.{z} ({tot})"
    report["n_located"] = len(sections)
    report["by_kanda"] = dict(sorted(Counter(s["from"].split(":")[1].split(".")[0] for s in sections).items()))
    return sections, report
