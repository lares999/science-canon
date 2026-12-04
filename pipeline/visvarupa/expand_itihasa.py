"""`visvarupa expand-itihasa` – deterministic, corpus-wide scale-up of the two epics (0 LLM tokens).

Runs after `tag` → `seed-topology` → `promote` and never rewrites their files. Everything it stores stands on a
real verse of the spine, with the verbatim Sanskrit token as the quote.

1. **Mentions become cited edges.** Every tagger mention the alias registry resolves (resolved, prior,
   vocative→addressee, invocation context) becomes `MENTIONS` verse → entity. Ambiguous and compound-only
   mentions stay out (rule 8: ambiguity is never silently merged).
2. **Name discovery.** A new person / place / object / group is admitted only when it is attested twice over: as
   a capitalised mid-sentence proper noun in the public-domain English section (Ganguli / Dutt) aligned to a
   chapter AND as an inflected Sanskrit form in that same chapter, in ≥ MIN_VERSES verses. Forms the registry
   already owns are never rediscovered; names that collide with an existing node label attach to that node.
   A Sanskrit form that is far more widespread than its English name is an ordinary word ("bala" strength)
   and is rejected. The kind comes from the English context ("the river …", "king …", plural → people); names
   whose kind cannot be read from the text are skipped. Identity is by name (homonyms are not split) –
   `props.identity = "by-name"` says so.
3. **Concept lexicon.** A short curated list of doctrinal terms (dharma, tapas, satya …) matched as exact
   inflected forms → `MENTIONS` to concept nodes (reusing existing concept nodes by name).
4. **Co-presence.** `CO_OCCURS_WITH` for pairs involving a discovered entity (≥ 2 shared chapters, top
   partners, span provenance within the chapter), like `seed-topology`.

Writes `nodes/expanded-*.jsonl`, `edges/expanded-*.jsonl`, and appends discovered names to
`alias_registry.json` (note: "discovered by expand-itihasa"). Deterministic and byte-stable.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

from .ids import parse_locus
from .itihasa.stage import connect
from .itihasa.tag import EPICS, STOPWORDS, Matcher, inflect, tok_norm
from .itihasa.topology import _verbatim_token
from .translit import iast_to_dev, match_key, readable_fold, slugify
from .util import nfc, read_json, read_jsonl, repo_root, write_json, write_jsonl

SLUG = {"mbh": "mahabharata", "vr": "ramayana"}
MIN_VERSES = 2  # ≥ 2 co-attested verses …
MIN_EN = 2  # … and ≥ 2 mid-sentence English occurrences;
SINGLE_VERSE_SK = 6  # … or a single verse when the name is specific (skeleton ≥ 6) and named ≥ MIN_EN times
COMMON_RATIO, COMMON_MIN_DF = 4.0, 12  # Sanskrit-form chapter spread vs English-name chapter spread
MIN_SK = 4  # skeleton length (avoid 2–3 letter collisions)
TOP_PARTNERS, MIN_SHARED, MAX_PROV = 25, 2, 5
STORY_CAST = 30  # figures linked to a named episode (most-mentioned within its verse span)
COOC_KINDS = {"person", "group", "place", "lineage", "object"}
RESOLVED_STATUS = ("resolved", "prior")

_TOKEN = re.compile(r"[a-zāīūṛṝḷḹṃṁḥṅñṭḍṇśṣ'’]+")
_ASP = re.compile(r"([bcdgjkpt])h")
_DBL = re.compile(r"(.)\1+")
_MNAS = re.compile(r"m(?=[bcdfgjklpqrstvz])")

# (ending, stem-final) – stems are guessed generously; only real co-attested tokens are ever used
ENDINGS = [
    ("ebhyaḥ", "a"), ("ānām", "a"), ("āṇām", "a"), ("asya", "a"), ("eṇa", "a"), ("ena", "a"), ("āya", "a"),
    ("eṣu", "a"), ("aiḥ", "a"), ("āḥ", "a"), ("ān", "a"), ("āt", "a"), ("ād", "a"), ("aḥ", "a"), ("aṃ", "a"),
    ("am", "a"), ("au", "a"), ("āv", "a"), ("o", "a"), ("e", "a"), ("a", "a"),
    ("āyāḥ", "ā"), ("āyām", "ā"), ("āyai", "ā"), ("ayā", "ā"), ("ām", "ā"), ("ā", "ā"), ("ā", "an"),
    ("īm", "ī"), ("yāḥ", "ī"), ("yām", "ī"), ("yai", "ī"), ("yā", "ī"), ("ī", "ī"),
    ("iḥ", "i"), ("im", "i"), ("iṃ", "i"), ("inā", "i"), ("eḥ", "i"), ("aye", "i"), ("i", "i"),
    ("uḥ", "u"), ("um", "u"), ("uṃ", "u"), ("unā", "u"), ("oḥ", "u"), ("ave", "u"), ("u", "u"),
    ("ānam", "an"), ("āṇam", "an"), ("antam", "at"), ("atā", "at"), ("ataḥ", "at"),
]

# capitalised English words that are classes, titles, pronouns or doctrine – never names on their own
EN_STOP = set("""
O I He She It They We You Thou Thee Thy Thine Ye His Her Him My Me Our Their Its This That These Those The A An And
But Or If When Then There Here What Who Whom Which Why How Having Being Section Chapter Book Parva Lord God Gods
Goddess Goddesses King Kings Queen Brahmana Brahmanas Brahmin Brahmins Kshatriya Kshatriyas Vaisya Vaisyas Sudra
Sudras Rishi Rishis Muni Munis Asura Asuras Rakshasa Rakshasas Daitya Daityas Danava Danavas Naga Nagas Gandharva
Gandharvas Apsara Apsaras Yaksha Yakshas Kinnara Kinnaras Siddha Siddhas Charana Charanas Pisacha Pisachas Deva Devas
Devarshi Devarshis Rajarshi Vedas Veda Purana Puranas Sastra Sastras Smriti Smritis Sruti Srutis Yoga Sankhya Yuga
Yugas Krita Treta Dwapara Heaven Heavens Hell Earth Sun Moon Fire Wind Death Time Fate Destiny Creator Grandsire
Supreme Soul Self Om Mantra Mantras Dharma Artha Kama Moksha Brahman Sir Mahabharata Ramayana Bharata Mahatma
Ganguli Dutt Note Notes Footnote Thus Verily Alas Lo Behold Oh Ah Yea Nay Upon Unto Even Indeed Then Hence
""".split())

PLACE_CUE = {"river", "rivers", "mountain", "mountains", "mount", "hill", "hills", "forest", "forests", "wood",
             "woods", "city", "cities", "town", "capital", "country", "countries", "kingdom", "kingdoms", "realm",
             "land", "lands", "region", "regions", "lake", "lakes", "tirtha", "tirthas", "waters", "shrine",
             "asylum", "retreat", "hermitage", "island", "ocean", "sea", "bank", "banks", "peak", "summit",
             "valley", "province", "territory", "dominions", "stream", "confluence", "mouth", "shores", "plain",
             "dwipa", "varsha", "continent", "division", "quarter", "tank", "fords", "ford"}
CONCEPT_CUE = {"sacrifice", "sacrifices", "rite", "rites", "ritual", "mode", "modes", "metre", "religion",
               "doctrine", "doctrines", "observance", "observances", "penance", "order", "path", "duty",
               "duties", "virtue", "philosophy", "system", "mantra", "hymn", "hymns"}
PERSON_CUE = {"king", "son", "sons", "daughter", "daughters", "wife", "father", "mother", "brother", "sister",
              "sage", "ascetic", "monarch", "prince", "princess", "hero", "warrior", "chief", "god", "goddess",
              "rishi", "muni", "brahmana", "asura", "rakshasa", "naga", "gandharva", "monkey", "ape", "bear",
              "daitya", "danava", "said", "spoke", "replied", "answered", "asked", "slew", "killed", "grandson",
              "preceptor", "disciple", "priest", "charioteer", "queen", "lady", "maiden", "damsel", "seer",
              "demon", "descendant", "offspring", "himself", "herself", "addressed", "lord", "sire", "husband",
              "pierced", "struck", "smote", "fought", "rushed", "afflicted", "encountered", "approached", "beheld",
              "praised", "worshipped", "cursed", "honoured", "ruler", "valiant", "illustrious", "high-souled",
              "car-warrior", "bowman", "grandsire", "uncle", "nephew", "foe", "slayer", "fell", "slain", "wept"}
OBJECT_CUE = {"weapon", "weapons", "bow", "bows", "conch", "conches", "shell", "car", "chariot", "sword",
              "mace", "arrow", "arrows", "jewel", "gem", "discus", "club", "javelin", "dart", "banner", "astra"}
PERSON_CLASS = [("rishi", {"sage", "rishi", "muni", "ascetic", "seer", "hermit"}),
                ("deva", {"god", "goddess", "deity", "celestial"}),
                ("asura", {"asura", "daitya", "danava", "demon"}), ("rakshasa", {"rakshasa", "rakshasas"}),
                ("naga", {"naga", "snake", "serpent"}), ("vanara", {"monkey", "ape", "vanara"})]
PLACE_CLASS = [("river", {"river", "rivers", "stream", "waters", "confluence"}),
               ("mountain", {"mountain", "mountains", "mount", "hill", "peak", "summit"}),
               ("forest", {"forest", "forests", "wood", "woods"}),
               ("city", {"city", "cities", "town", "capital"}),
               ("region", {"country", "countries", "kingdom", "kingdoms", "realm", "land", "region", "province"}),
               ("tirtha", {"tirtha", "tirthas", "shrine"}), ("ashrama", {"asylum", "retreat", "hermitage"}),
               ("ocean", {"ocean", "sea"}), ("lake", {"lake", "lakes"}), ("island", {"island"})]

# doctrinal terms matched as exact inflected forms (stem, english gloss). Deliberately excludes words whose
# commonest use is not the concept (ātman = "oneself", puruṣa = "man", ṛte = "without", brahma- = Brahmā/brāhmaṇa)
CONCEPTS = [
    ("dharma", "righteousness, duty"), ("adharma", "unrighteousness"), ("artha", "wealth, purpose"),
    ("kāma", "desire"), ("mokṣa", "liberation"), ("tapas", "austerity"), ("satya", "truth"),
    ("ahiṃsā", "non-violence"), ("yoga", "discipline, union"), ("bhakti", "devotion"), ("jñāna", "knowledge"),
    ("karman", "action, deed"), ("kāla", "time, death"), ("daiva", "fate"), ("śānti", "peace"),
    ("tejas", "splendour, energy"), ("prāṇa", "breath, life"), ("māyā", "illusion, power"), ("yajña", "sacrifice"),
    ("dāna", "gift, giving"), ("kṣamā", "forbearance"), ("dama", "self-restraint"), ("śauca", "purity"),
    ("svarga", "heaven"), ("naraka", "hell"), ("saṃsāra", "cycle of rebirth"), ("vairāgya", "dispassion"),
    ("śraddhā", "faith"), ("krodha", "anger"), ("lobha", "greed"), ("moha", "delusion"), ("kīrti", "fame"),
    ("puṇya", "merit"), ("pāpa", "sin"), ("dayā", "compassion"), ("ānṛśaṃsya", "non-cruelty"),
    ("sattva", "goodness (guṇa)"), ("rajas", "passion (guṇa)"), ("tamas", "darkness (guṇa)"),
]


PLURAL_ONLY = ("ānām", "āṇām", "aiḥ", "eṣu", "ebhyaḥ", "ān")
SINGULAR_ONLY = ("asya", "ena", "eṇa", "āya", "āt", "aḥ", "am", "aṃ")


def sk(s: str) -> str:
    """Spelling skeleton shared by IAST and 19th-century English transliteration (Bhīṣma / Bhishma → "visma")."""
    s = re.sub(r"[^a-z]", "", readable_fold(nfc(s)).lower())
    s = _ASP.sub(r"\1", s).replace("sh", "s").replace("w", "v").replace("b", "v")
    s = s.replace("ee", "i").replace("oo", "u")
    s = _MNAS.sub("n", s)
    return _DBL.sub(r"\1", s)


def stems(tok: str) -> set[str]:
    out = {tok.rstrip("ḥṃ")}
    for end, rep in ENDINGS:
        if tok.endswith(end) and len(tok) - len(end) >= 3:
            out.add(tok[: -len(end)] + rep)
    return out


def _cap(s: str) -> str:
    return s[:1].upper() + s[1:]


def _english_names(con, gloss_corpora: list[str]):
    """→ {ref: Counter(name → mid-sentence count)}, per-name context-word counters, vocative and plural counts."""
    per_ref: dict[tuple[str, str], Counter] = {}
    ctx: dict[str, Counter] = defaultdict(Counter)
    voc: Counter = Counter()
    total: Counter = Counter()
    word = re.compile(r"[A-Za-z][A-Za-z'’-]*")
    for gc in gloss_corpora:
        for ref, text in con.execute("SELECT ref, text FROM gloss WHERE gloss_corpus=?", [gc]).fetchall():
            text = text or ""
            ws = [(m.start(), m.group()) for m in word.finditer(text)]
            cnt: Counter = Counter()
            for i, (pos, w) in enumerate(ws):
                if not w[0].isupper():
                    continue
                name = re.split(r"['’]", w)[0].replace("-", "")
                if len(name) < 3 or name in EN_STOP or not name[1:].islower():
                    continue
                j = pos - 1
                while j >= 0 and text[j].isspace():
                    j -= 1
                if j < 0 or text[j] in ".!?:;\"“”‘’(—":
                    continue  # sentence-initial: capitalisation proves nothing
                cnt[name] += 1
                total[name] += 1
                prev = [x[1].lower() for x in ws[max(0, i - 3):i]]
                nxt = [x[1].lower() for x in ws[i + 1:i + 4]]
                if prev[-1:] == ["o"]:
                    voc[name] += 1
                ctx[name].update(prev + nxt)
            if cnt:
                per_ref[(gc, ref)] = cnt
    return per_ref, ctx, voc, total


PLACE_SUFFIX = [("vana", "forest"), ("giri", "mountain"), ("parvata", "mountain"), ("pura", "city"),
                ("puri", "city"), ("nagara", "city"), ("nagari", "city"), ("tirtha", "tirtha"), ("kshetra", "tirtha"),
                ("desa", "region"), ("jangala", "region"), ("prastha", "city"), ("dwipa", "island"),
                ("sagara", "ocean"), ("kunda", "lake"), ("asrama", "ashrama"), ("ashrama", "ashrama"),
                ("sthala", "region"), ("vata", "tirtha")]


def _classify(name: str, ctx: Counter, plural_share: float, speaker: bool = False) -> tuple[str | None, str | None]:
    if plural_share >= 0.6:
        return "group", None
    low = name.lower()
    for suf, cls in PLACE_SUFFIX:  # the name itself says what it is (Madhu-vana, Kuru-jāṅgala, Indra-prastha)
        if low.endswith(suf) and len(low) > len(suf) + 2:
            return "place", cls
    score = {"place": sum(ctx[w] for w in PLACE_CUE), "person": sum(ctx[w] for w in PERSON_CUE),
             "object": sum(ctx[w] for w in OBJECT_CUE), "concept": sum(ctx[w] for w in CONCEPT_CUE)}
    kind, best = max(score.items(), key=lambda kv: (kv[1], kv[0]))
    tot = sum(score.values())
    if best < 2 or best < 0.6 * tot:
        if speaker and score["place"] == 0:  # "X uvāca" in the Sanskrit: a speaking person
            return "person", "human"
        return None, None
    if kind == "concept":
        ritual = any(ctx[w] for w in ("sacrifice", "sacrifices", "rite", "rites", "ritual"))
        return "concept", "ritual" if ritual else "other"
    classes = PERSON_CLASS if kind == "person" else PLACE_CLASS if kind == "place" else []
    cls = None
    if classes:
        cs = sorted(((sum(ctx[w] for w in ws), c) for c, ws in classes), reverse=True)
        if cs and cs[0][0] >= 2:
            cls = cs[0][1]
    return kind, cls or ("human" if kind == "person" else None)


def expand_epic(epic: str) -> dict:
    cfg = EPICS[epic]
    corpus, pack, slug = cfg["corpus"], cfg["pack"], SLUG[epic]
    root = repo_root() / "packs" / slug
    con = connect(read_only=True)
    reg_doc = read_json(root / "alias_registry.json")
    reg_doc["entities"] = [e for e in reg_doc["entities"] if "expand-itihasa" not in (e.get("note") or "")]
    reg = {e["id"]: e for e in reg_doc["entities"]}
    matcher = Matcher(reg_doc["entities"])
    known_forms = set(matcher.forms)

    # existing nodes (seed / extracted) – discovered names that match one of these attach to it
    nodes: dict[str, dict] = {}
    for f in sorted((root / "nodes").glob("*.jsonl")):
        if f.name.startswith("expanded-"):
            continue
        for n in read_jsonl(f):
            nodes[n["id"]] = n
    by_label = {match_key(n["label"]): i for i, n in nodes.items()}
    alias_owner: dict[str, set] = defaultdict(set)  # every registry name/epithet → owners
    for e in reg_doc["entities"]:
        for a in [e["label"]] + [x["a"] for x in e.get("aliases", [])]:
            alias_owner[match_key(a)].add(e["id"])
            alias_owner[sk(a)].add(e["id"])

    verses = con.execute("SELECT book, chapter, verse, locus, iast FROM verses WHERE corpus=? ORDER BY book, chapter, "
                         "verse", [corpus]).fetchall()
    text_of = {r[3]: r[4] or "" for r in verses}
    speakers = {sk(nm) for (nm,) in con.execute(
        "SELECT DISTINCT name_raw FROM speaker_lines WHERE corpus=? AND name_raw IS NOT NULL", [corpus]).fetchall()
        for nm in [nm.split()[0] if nm else ""] if nm}
    chap_of = {r[3]: (r[0], r[1]) for r in verses}

    # ---- 1. registry mentions → MENTIONS --------------------------------------------------------------
    mentions: dict[tuple[str, str], str] = {}  # (locus, entity) → verbatim token
    method: dict[tuple[str, str], str] = {}
    compound_named: set[tuple[str, str]] = set()  # (locus, person) named only as a compound member: cast fallback
    for loc, surf, ids, status in con.execute(
            "SELECT locus, surface, entity_ids, status FROM mentions WHERE corpus=?", [corpus]).fetchall():
        if status == "compound":
            cid = json.loads(ids)[0]
            if cid in reg and ":person/" in cid:
                compound_named.add((loc, cid))
        if status not in RESOLVED_STATUS:
            continue
        eid = json.loads(ids)[0]
        if eid not in reg:
            continue
        q = _verbatim_token(text_of.get(loc, ""), surf) or surf
        mentions.setdefault((loc, eid), q)
        method.setdefault((loc, eid), "registry")

    # ---- 2. name discovery ---------------------------------------------------------------------------
    per_ref, ctx, voc, en_total = _english_names(con, cfg["gloss"])
    ref_chapters: dict[tuple[str, str], list[tuple[int, int]]] = defaultdict(list)
    for kind_, a_c, a_ref, b_c, b_ref in con.execute(
            "SELECT kind, a_corpus, a_ref, b_corpus, b_ref FROM align WHERE level IN ('chapter', 'verse-range') "
            "AND kind IN ('mbh-kmg', 'mnd-vr')").fetchall():
        if a_c == corpus:  # mbh:B.C (or mbh:B.C.V for a section starting mid-chapter) ↔ kmg ref
            L = parse_locus(a_ref if a_ref.count(".") >= 2 else a_ref + ".1")
            ref_chapters[(b_c, b_ref)].append((int(L.path[0]), int(L.path[1])))
        elif b_c == corpus:  # vr-mnd ref ↔ vr:K.S
            L = parse_locus(b_ref + ".1")
            ref_chapters[(a_c, a_ref)].append((int(L.path[0]), int(L.path[1])))
    if epic == "mbh":  # Dutt's MBh sections reach the CE through Ganguli's numbering
        for a_ref, b_ref in con.execute("SELECT a_ref, b_ref FROM align WHERE kind='mnd-kmg' AND level='chapter'")\
                .fetchall():
            ref_chapters[("mbh-mnd", a_ref)] += ref_chapters.get(("mbh-kmg", b_ref), [])

    # only skeletons some English name could need are indexed (keeps memory small on 73k verses)
    wanted = {k for cnt in per_ref.values() for n in cnt for k in (sk(n), sk(n[:-1]) if n.endswith("s") else sk(n))
              if len(k) >= MIN_SK}
    # Sanskrit side: per chapter, skeleton → [(locus, raw token, stem)]; spread of each skeleton across chapters
    chap_index: dict[tuple[int, int], dict[str, list]] = defaultdict(lambda: defaultdict(list))
    sk_df: dict[str, set] = defaultdict(set)
    stem_cache: dict[str, list[tuple[str, str]]] = {}
    for b, c, v, loc, text in verses:
        for m in _TOKEN.finditer((text or "").lower()):
            raw = m.group()
            t = tok_norm(raw)
            if len(t) < 4 or t in STOPWORDS or t in known_forms:
                continue
            cands = stem_cache.get(t)
            if cands is None:
                cands = [(st, k) for st in stems(t) for k in [sk(st)] if k in wanted]
                stem_cache[t] = cands
            for st, k in cands:
                chap_index[(b, c)][k].append((loc, raw.strip("'’"), st))
                sk_df[k].add((b, c))

    # attest each English name in its aligned chapters
    hits: dict[str, list] = defaultdict(list)  # english name → [(locus, raw, stem)]
    en_chapters: dict[str, set] = defaultdict(set)
    plural: Counter = Counter()
    for (gc, ref), cnt in per_ref.items():
        for ch in ref_chapters.get((gc, ref), []):
            idx = chap_index.get(ch)
            if not idx:
                continue
            for name in cnt:
                key = sk(name)
                found = idx.get(key) if len(key) >= MIN_SK else None
                if not found and name.endswith("s") and len(name) > 4:  # English plural → people/clan
                    found = idx.get(sk(name[:-1]))
                    if found:
                        plural[name] += 1
                if found:
                    hits[name].extend(found)
                    en_chapters[name].add(ch)

    stats: Counter = Counter()
    samples: dict[str, list] = defaultdict(list)  # diagnostics: a few names per decision
    discovered: dict[str, dict] = {}  # eid → node
    owned_by: dict[str, str] = {}  # english name → entity id
    by_stem: dict[str, str] = {}  # skeleton of the Sanskrit stem → discovered entity
    for name in sorted(hits):
        loci = {h[0] for h in hits[name]}
        specific = len(sk(name)) >= SINGLE_VERSE_SK
        if en_total[name] < MIN_EN or (len(loci) < MIN_VERSES and not (specific and loci)):
            stats["rejected:thin"] += 1
            samples["thin"].append([name, en_total[name], len(loci)])
            continue
        if voc[name] >= 0.7 * en_total[name]:
            stats["rejected:vocative-epithet"] += 1
            continue
        key = sk(name[:-1]) if plural[name] else sk(name)
        df = len(sk_df.get(key, ()))
        if df > COMMON_MIN_DF and df > COMMON_RATIO * max(len(en_chapters[name]), 1):
            stats["rejected:common-word"] += 1
            samples["common"].append([name, df, len(en_chapters[name])])
            continue
        pl = sum(1 for h in hits[name] if h[1].endswith(PLURAL_ONLY))
        sg = sum(1 for h in hits[name] if h[1].endswith(SINGULAR_ONLY))
        is_group = pl >= 2 and pl / (pl + sg) >= 0.6
        st = Counter(h[2] for h in hits[name])
        stem = max(st.items(), key=lambda kv: (kv[1], kv[0].endswith("a"), -len(kv[0])))[0]
        label = _cap(stem) + ("s" if is_group else "")
        existing = by_label.get(match_key(label)) or by_label.get(match_key(_cap(stem)))
        owners_ = alias_owner.get(match_key(label), set()) | alias_owner.get(sk(name), set())
        if not existing and owners_:
            if len(owners_) == 1 and next(iter(owners_)) in nodes:
                existing = next(iter(owners_))  # a known name of one entity → its mentions
            else:
                stats["skipped:registry-epithet"] += 1  # shared epithet (Pārtha, Bhārata …): never a new person
                continue
        if not existing and sk(stem) in by_stem:  # same stem already discovered (singular/plural, spellings)
            existing = by_stem[sk(stem)]
            stats["attached:same-stem"] += 1
        if existing:  # a node we already have (seed / extracted): just add its mentions
            eid = existing
            if existing not in by_stem.values():
                stats["attached:existing-node"] += 1
        else:
            kind, cls = _classify(name, ctx[name], 1.0 if is_group else 0.0, sk(name) in speakers)
            if not kind:
                stats["skipped:kind-unreadable"] += 1
                samples["unreadable"].append([name, en_total[name], len(loci)])
                continue
            eid = f"{pack}:{kind}/{slugify(label)}"
            if eid in nodes or (eid in discovered and discovered[eid]["props"]["english"] != name):
                eid = f"{eid}-{slugify(name)}"
                if eid in nodes or eid in discovered:
                    stats["skipped:id-collision"] += 1
                    continue
            if eid not in discovered:
                discovered[eid] = {"id": eid, "kind": kind, "label": label, "basis": "text",
                                   "sa": iast_to_dev(stem), "props": {
                                       "layer": "structural", "discovered": "expand-itihasa", "english": name,
                                       "identity": "by-name", "en_occurrences": en_total[name]}}
                if cls:
                    discovered[eid]["class"] = cls
                by_label[match_key(label)] = eid
                by_stem[sk(stem)] = eid
                stats[f"discovered:{kind}"] += 1
        owned_by[name] = eid
        for loc, raw, _ in hits[name]:
            if (loc, eid) not in mentions:
                mentions[(loc, eid)] = raw
                method[(loc, eid)] = "name-discovery"

    # ---- 3. concept lexicon --------------------------------------------------------------------------
    concept_ids: dict[str, str] = {}
    for stem, gloss in CONCEPTS:
        existing = by_label.get(match_key(stem))
        eid = existing if existing and nodes.get(existing, {}).get("kind", discovered.get(existing, {}).get("kind"))\
            == "concept" else f"{pack}:concept/{slugify(stem)}"
        concept_ids[stem] = eid
        if eid not in nodes and eid not in discovered:
            discovered[eid] = {"id": eid, "kind": "concept", "label": stem, "basis": "text", "en": gloss,
                               "props": {"layer": "structural", "discovered": "expand-itihasa:concept-lexicon"}}
    form_of: dict[str, str] = {}
    for stem, _ in CONCEPTS:
        for f in inflect(stem):
            if len(f) >= 4 and f not in STOPWORDS and f not in known_forms:
                form_of.setdefault(f, stem)
    n_concept = 0
    for b, c, v, loc, text in verses:
        for m in _TOKEN.finditer((text or "").lower()):
            stem = form_of.get(tok_norm(m.group()))
            if stem:
                key = (loc, concept_ids[stem])
                if key not in mentions:
                    mentions[key] = m.group().strip("'’")
                    method[key] = "concept-lexicon"
                    n_concept += 1

    # ---- registry entities without a node yet (seed-topology keeps only co-present / speaking ones) --------
    mentioned = {e for (_, e) in mentions}
    for eid in sorted(mentioned):
        if eid in nodes or eid in discovered:
            continue
        r = reg.get(eid)
        if not r:
            continue
        discovered[eid] = {"id": eid, "kind": r["kind"], "label": r["label"], "basis": "text",
                           "props": {"layer": "structural", "discovered": "expand-itihasa:registry"}}
        if r.get("class"):
            discovered[eid]["class"] = r["class"]
        if r["kind"] != "concept":
            discovered[eid]["sa"] = iast_to_dev(r["label"])
        stats["materialised:registry"] += 1

    # first-mention provenance + counts for discovered nodes
    first: dict[str, tuple] = {}
    chapters_of: dict[str, set] = defaultdict(set)
    count: Counter = Counter()
    for (loc, eid), q in mentions.items():
        count[eid] += 1
        chapters_of[eid].add(chap_of.get(loc))
        k = parse_locus(loc).sort_key
        if eid not in first or k < first[eid][0]:
            first[eid] = (k, loc, q)
    for eid, n in discovered.items():
        if eid in first:
            n["prov"] = [{"locus": first[eid][1], "quote": first[eid][2], "by": "expand-itihasa"}]
            n["props"]["mentions"] = count[eid]
            n["props"]["chapters"] = len(chapters_of[eid])
    discovered = {k: v for k, v in discovered.items() if k in first or v.get("prov")}  # never without a cited verse

    # ---- 3b. named episodes: spine sections (upaparvans, embedded texts) → story nodes -----------------------
    spine = read_json(root / "corpus" / f"{corpus}.structure.json")
    order = {r[3]: i for i, r in enumerate(verses)}
    stories: list[tuple[str, str, str]] = []  # (story id, from, to)
    for sec in spine.get("sections", []):
        f, t = sec.get("from"), sec.get("to")
        if f not in order or t not in order:
            continue
        name = re.sub(r"\s*\((?:upaparvan|embedded text)\)\s*$", "", sec["name"]).strip()
        sid = f"{pack}:story/{sec.get('slug') or slugify(name)}"  # English episode names carry an explicit slug
        if sid in nodes or sid in discovered or not name:
            continue
        discovered[sid] = {"id": sid, "kind": "story", "label": name, "basis": "text",
                           "prov": [{"locus": f, "to": t, "by": "expand-itihasa"}],
                           "props": {"layer": "structural", "discovered": "expand-itihasa:spine-section",
                                     "section_kind": sec.get("kind"), "label_source": sec.get("note") or "spine section",
                                     "verses": order[t] - order[f] + 1}}
        stories.append((sid, f, t))
    in_story: list[dict] = []
    person_kind = {**{k: v["kind"] for k, v in nodes.items()}, **{k: v["kind"] for k, v in discovered.items()}}
    for sid, f, t in stories:
        lo, hi = order[f], order[t]
        firsts: dict[str, str] = {}
        cnt: Counter = Counter()
        how = "named in the episode's verse span"
        for pool in (mentions, compound_named):  # compound members only when nobody is named outright
            for (loc, eid) in pool:
                i = order.get(loc)
                if i is not None and lo <= i <= hi and person_kind.get(eid) == "person":
                    cnt[eid] += 1
                    if eid not in firsts or order[loc] < order[firsts[eid]]:
                        firsts[eid] = loc
            if cnt:
                break
            how = "named in the episode's verse span (as a compound member)"
        for eid, k in sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))[:STORY_CAST]:
            in_story.append({"s": eid, "p": "IN_STORY", "t": sid, "basis": "derived", "status": "auto",
                             "prov": [{"locus": firsts[eid], "by": "expand-itihasa"}],
                             "props": {"layer": "structural", "mentions_in_span": k, "method": how}})

    # ---- 4. co-presence for discovered entities ------------------------------------------------------------
    all_kind = {**{k: v["kind"] for k, v in nodes.items()}, **{k: v["kind"] for k, v in discovered.items()}}
    per_ch: dict[tuple, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for (loc, eid) in mentions:
        if all_kind.get(eid) in COOC_KINDS:
            per_ch[chap_of[loc]][eid].append(loc)
    new_ids = {k for k, v in discovered.items() if v["props"].get("discovered") == "expand-itihasa"}
    pair_ch: dict[tuple, list] = defaultdict(list)
    for ch, ents in per_ch.items():
        present = sorted(ents)
        for x, y in combinations(present, 2):
            if x not in new_ids and y not in new_ids:
                continue
            lo, hi = sorted((min(ents[x], key=lambda q: parse_locus(q).sort_key),
                             min(ents[y], key=lambda q: parse_locus(q).sort_key)), key=lambda q: parse_locus(q).sort_key)
            pair_ch[(x, y)].append((ch, lo, hi))
    strong = {k: v for k, v in pair_ch.items() if len(v) >= MIN_SHARED}
    partners: dict[str, list] = defaultdict(list)
    for (x, y), v in strong.items():
        partners[x].append((len(v), y))
        partners[y].append((len(v), x))
    keep: set[tuple] = set()
    for e in new_ids:
        for _, o in sorted(partners.get(e, []), key=lambda z: (-z[0], z[1]))[:TOP_PARTNERS]:
            keep.add(tuple(sorted((e, o))))

    # ---- write ---------------------------------------------------------------------------------------
    for d in ("nodes", "edges"):
        for f in (root / d).glob("expanded-*.jsonl"):
            f.unlink()
    by_kind: dict[str, list] = defaultdict(list)
    for n in discovered.values():
        by_kind[n["kind"]].append(n)
    for k, ns in by_kind.items():
        write_jsonl(root / "nodes" / f"expanded-{k}.jsonl", ns, sort_key="id")
    m_edges = [{"s": loc, "p": "MENTIONS", "t": eid, "basis": "derived", "status": "auto",
                "prov": [{"locus": loc, "quote": q, "by": "expand-itihasa"}],
                "props": {"layer": "structural", "method": method[(loc, eid)]}}
               for (loc, eid), q in mentions.items() if eid in nodes or eid in discovered]
    m_edges.sort(key=lambda e: (parse_locus(e["s"]).sort_key, e["t"]))
    write_jsonl(root / "edges" / "expanded-mentions.jsonl", m_edges)
    c_edges = []
    for (x, y) in sorted(keep):
        v = sorted(strong[(x, y)])
        c_edges.append({"s": x, "p": "CO_OCCURS_WITH", "t": y, "basis": "derived", "status": "auto",
                        "prov": [{"locus": lo, "by": "expand-itihasa", **({"to": hi} if hi != lo else {})}
                                 for _, lo, hi in v[:MAX_PROV]],
                        "props": {"layer": "structural", "weight": len(v), "chapters": [f"{b}.{c}" for (b, c), *_ in v[:8]]}})
    write_jsonl(root / "edges" / "expanded-co-occurs-with.jsonl", c_edges)
    in_story.sort(key=lambda e: (e["t"], e["s"]))
    write_jsonl(root / "edges" / "expanded-in-story.jsonl", in_story)

    # registry: discovered names join the alias registry (ambiguity flagged against every existing key)
    owners: dict[str, set] = defaultdict(set)
    for e in reg_doc["entities"]:
        owners[match_key(e["label"])].add(e["id"])
        for a in e.get("aliases", []):
            owners[match_key(a["a"])].add(e["id"])
    for name, eid in owned_by.items():
        if eid in discovered and discovered[eid]["props"].get("discovered") == "expand-itihasa":
            owners[match_key(name)].add(eid)
    for eid, n in sorted(discovered.items()):
        if n["props"].get("discovered") != "expand-itihasa":
            continue
        en = n["props"]["english"]
        als = [] if match_key(en) == match_key(n["label"]) else [
            {"a": en, "t": "gloss-name", "lang": "en", **({"ambiguous": True} if len(owners[match_key(en)]) > 1 else {})}]
        reg_doc["entities"].append({"id": eid, "label": n["label"], "kind": n["kind"],
                                    **({"class": n["class"]} if n.get("class") else {}), "sa": n.get("sa"),
                                    "aliases": als, "note": "discovered by expand-itihasa (name attested in Sanskrit "
                                                            "and in the aligned public-domain English)"})
    reg_doc["entities"].sort(key=lambda e: e["id"])
    write_json(root / "alias_registry.json", reg_doc)
    con.close()
    return {"epic": epic, "discovered_entities": sum(1 for n in discovered.values()
                                                    if n["props"].get("discovered") == "expand-itihasa"),
            "registry_materialised": stats["materialised:registry"],
            "concept_nodes": sum(1 for n in discovered.values() if n["kind"] == "concept"),
            "mention_edges": len(m_edges), "concept_mentions": n_concept,
            "cooc_edges": len(c_edges), "story_nodes": len(stories), "in_story_edges": len(in_story),
            "by_method": dict(Counter(method[k] for k in mentions)),
            "stats": dict(sorted(stats.items())),
            "english_candidates": len(en_total), "english_attested_in_sanskrit": len(hits),
            "samples": {k: sorted(v, key=lambda x: -x[1])[:25] for k, v in samples.items()}}


def expand(epics: list[str]) -> dict:
    return {SLUG[e]: expand_epic(e) for e in epics}
