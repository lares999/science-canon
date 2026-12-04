"""`visvarupa tag`: deterministic Layer-1/Layer-2 pre-pass (no LLM).

1. Alias registry  : seed_aliases → packs/<epic>/alias_registry.json (ambiguity auto-flagged, strict G7).
2. Mentions        : inflected Sanskrit surface forms per stem class (+ visarga/anusvāra sandhi variants) matched
                     against every verse token; ambiguous / common-word / compound hits are kept as candidates,
                     never auto-merged. English glosses (Ganguli, Dutt) are tagged by capitalised-name lookup.
3. Speakers/frames : BORI `X uvāca` speaker lines → segments with addressee (turn-taking) + narrator frame stack;
                     Rāmāyaṇa: speech-introduction heuristics (… abravīt / uvāca with a nominative name).
4. Triggers        : Layer-3 cue lemmas per chapter (curse / boon / vow / dharma-conflict / killing).
5. Pack skeletons  : packs/mahabharata, packs/ramayana (manifest, ontology, registry, segments) – no edges yet.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict

from ..translit import english_variants, match_key, slugify
from ..util import log, nfc, read_json, repo_root, write_json, write_jsonl
from .seed_aliases import MBH, RAM, parse_seed
from .stage import _replace, connect

EPICS = {
    "mbh": {"pack": "mbh", "slug": "mahabharata", "seed": MBH, "corpus": "mbh", "gloss": ["mbh-kmg", "mbh-mnd"]},
    "vr": {"pack": "ram", "slug": "ramayana", "seed": RAM, "corpus": "vr", "gloss": ["vr-mnd"]},
}
NARRATORS_MBH = {  # outer frames first; depth of the narration they introduce
    "mbh:person/ugrashravas": 0, "mbh:person/vaishampayana": 1, "mbh:person/sanjaya": 2,
    "mbh:person/markandeya": 2, "mbh:person/lomasha": 2, "mbh:person/bhishma": 2, "mbh:person/narada": 2,
}
FRAME_LISTENER = {  # narrator → listener of that frame (by parvan)
    "mbh:person/ugrashravas": lambda b: "mbh:person/shaunaka",
    "mbh:person/vaishampayana": lambda b: "mbh:person/janamejaya",
    "mbh:person/sanjaya": lambda b: "mbh:person/dhritarashtra",
    "mbh:person/markandeya": lambda b: "mbh:person/yudhishthira",
    "mbh:person/lomasha": lambda b: "mbh:person/yudhishthira",
    "mbh:person/bhishma": lambda b: "mbh:person/yudhishthira",
}
FRAME_ASKER = {  # frame listener → the narrator they question (by parvan)
    "mbh:person/janamejaya": lambda b: "mbh:person/vaishampayana",
    "mbh:person/shaunaka": lambda b: "mbh:person/ugrashravas",
    "mbh:person/dhritarashtra": lambda b: "mbh:person/sanjaya" if 6 <= b <= 10 else None,
}
TRIGGERS = {
    "curse": r"(śaśāpa|śāpa|śapta|śapsy|abhiśaśāpa|abhiśap|śapasva|śapāmi)",
    "boon": (r"(vara[mṃ] ?(dadau|dadāmi|dāsyāmi|dattvā|prādāt|vṛṇ|varaya|labdhv|prāpy|yāc|vavre)|varado|varadaḥ"
             r"|varadān|vriyatāṃ|varān ?(dadau|labdhv|prāpy|vṛṇ)|varāṃś|varaṃ vṛṇ|varaṃ varaya)"),
    "vow": r"(pratijñā|pratijajñe|pratijānāmi|śapatha|vratam|vrataṃ|satyaṃ te pratijāne)",
    "conflict": r"(adharma|dharmasaṃśaya|kiṃ kartavya|saṃśayaḥ|dharmasaṃkaṭ)",
    "killing": r"(jaghāna|nijaghāna|hataḥ|nihataḥ|vadhāya|vadhaṃ|hanyāt|jahi )",
}
EN_TRIGGERS = {"curse": r"\bcurs", "boon": r"\bboon", "vow": r"\b(vow|oath|swore|promise)",
               "conflict": r"\b(righteous|unrighteous|duty)", "killing": r"\b(slew|slain|killed)"}
SPEECH = re.compile(r"\b(uvāca|abravīt|abhāṣata|pratyuvāca|provāca|pratyabhāṣata|abravīd|uvāca ha)\b")

_NASAL = re.compile(r"[ṅñṇnm](?=[kgcjṭḍtdpbśṣsh])")
_TOK = re.compile(r"[a-zāīūṛṝḷḹṃḥṅñṭḍṇśṣ'’]+")

# Explicit IAST blocklist: surface forms that are overwhelmingly ordinary words (pronouns, verb forms,
# particles, body/common nouns) yet coincide with an inflected name form. Reported by the Phase-2 pilot
# extractors (mayā "by me" ≠ Maya, kuru "do!" ≠ Kuru, yamau "the twins" ≠ Yama, aṅga "dear/limb" ≠ Aṅga).
# Names that are merely *also* words (bhīma, śiva, agni, hari …) are NOT blocked: they stay `ambiguous`
# via the common-word flag in seed_aliases and are resolved in context by the extractor.
_STOP_RAW = """
mayā mayi mama maya bhavān bhavataḥ bhavatā bhavate bhavati bhavet bhavanti bhavatu bhava
kuru kuruṣva kurute kuruta kurvan kurvanti kuryāt yamau yamābhyām
aṅga aṅgam aṅgāni aṅge aṅgaiḥ śukram
"""
STOPWORDS: set[str] = set()  # filled once tok_norm is defined (below)


def tok_norm(t: str) -> str:
    t = nfc(t).lower().replace("ṁ", "ṃ").replace("’", "").replace("'", "")
    return _NASAL.sub("ṃ", t)


STOPWORDS.update(tok_norm(w) for w in _STOP_RAW.split())
GODDESS_CTX = {tok_norm(w) for w in ("devīṃ", "devīm", "devī", "devyāḥ", "devyai", "devyā", "devi")}


# ---------------------------------------------------------------------------------------- inflection
def _visarga(form: str) -> set[str]:
    if not form.endswith("ḥ"):
        if form.endswith("m"):
            return {form, form[:-1] + "ṃ"}
        return {form}
    base, pre = form[:-1], form[-2] if len(form) > 1 else ""
    out = {form, base + "s", base + "ś", base + "ṣ", base + "r"}
    if pre == "a":
        out |= {base[:-1] + "o", base}
    else:
        out.add(base)
    return out


def inflect(stem: str) -> dict[str, str]:
    """IAST citation/stem → {surface: case-tag}. Over-generation is harmless (we match real tokens only)."""
    s = tok_norm(stem.replace(" ", ""))
    f: dict[str, str] = {}

    def add(sfx: str, tag: str, base: str | None = None) -> None:
        for v in _visarga((base if base is not None else s) + sfx):
            f.setdefault(tok_norm(v), tag)
            if "n" in sfx:  # ṇatva variant
                f.setdefault(tok_norm(v.replace("n", "ṇ")), tag)

    if s.endswith("ān") or s.endswith("at"):  # hanumat / hanumān, jāmbavat
        b = s[:-2]
        for sfx, tag in (("ān", "nom"), ("an", "voc"), ("antam", "acc"), ("atā", "ins"), ("ate", "dat"),
                         ("ataḥ", "gen"), ("ati", "loc"), ("at", "stem"), ("antau", "du")):
            add(sfx, tag, b)
    elif s.endswith("in"):
        b = s[:-2]
        for sfx, tag in (("ī", "nom"), ("in", "voc"), ("inam", "acc"), ("inā", "ins"), ("ine", "dat"),
                         ("inaḥ", "gen"), ("ini", "loc"), ("i", "stem")):
            add(sfx, tag, b)
    elif s.endswith("an") and len(s) > 4:  # aśvatthāman, maghavan
        b = s[:-2]
        for sfx, tag in (("ā", "nom"), ("an", "voc"), ("ānam", "acc"), ("nā", "ins"), ("ne", "dat"),
                         ("naḥ", "gen"), ("ni", "loc"), ("a", "stem")):
            add(sfx, tag, b)
    elif s.endswith("as") and len(s) > 4:  # durvāsas, ugraśravas
        b = s[:-2]
        for sfx, tag in (("āḥ", "nom"), ("as", "voc"), ("asam", "acc"), ("asā", "ins"), ("ase", "dat"),
                         ("asaḥ", "gen"), ("asi", "loc")):
            add(sfx, tag, b)
    elif s.endswith("ṛ"):
        b = s[:-1]
        for sfx, tag in (("ā", "nom"), ("ar", "voc"), ("āram", "acc"), ("rā", "ins"), ("re", "dat"),
                         ("uḥ", "gen"), ("ari", "loc")):
            add(sfx, tag, b)
    elif s.endswith("it") or s.endswith("ij"):  # indrajit, parikṣit
        for sfx, tag in (("", "nom"), ("am", "acc"), ("ā", "ins"), ("e", "dat"), ("aḥ", "gen"), ("i", "loc")):
            add(sfx, tag, s)
        add("", "nom", s[:-1] + "d")
    elif s.endswith("ā"):  # fem ā-stem (sītā, kuntī handled below); brahmā is an an-stem nominative
        b = s[:-1]
        if s == "brahmā":  # masc. Brahmā only by its distinctive forms; brahma/brahmaṇā/… are mostly neuter brahman
            return {"brahmā": "nom", "brahmāṇam": "acc", "brahmāṇaṃ": "acc", "brahman": "voc"}
        for sfx, tag in (("ā", "nom"), ("e", "voc"), ("ām", "acc"), ("ayā", "ins"), ("āyai", "dat"),
                         ("āyāḥ", "gen"), ("āyām", "loc"), ("āḥ", "pl")):
            add(sfx, tag, b)
    elif s.endswith("ī"):
        b = s[:-1]
        for sfx, tag in (("ī", "nom"), ("i", "voc"), ("īm", "acc"), ("yā", "ins"), ("yai", "dat"),
                         ("yāḥ", "gen"), ("yām", "loc"), ("yau", "du")):
            add(sfx, tag, b)
    elif s.endswith("i"):
        b = s[:-1]
        for sfx, tag in (("iḥ", "nom"), ("e", "voc"), ("im", "acc"), ("inā", "ins"), ("aye", "dat"),
                         ("eḥ", "gen"), ("au", "loc"), ("ī", "du"), ("i", "stem")):
            add(sfx, tag, b)
    elif s.endswith("u"):
        b = s[:-1]
        for sfx, tag in (("uḥ", "nom"), ("o", "voc"), ("um", "acc"), ("unā", "ins"), ("ave", "dat"),
                         ("oḥ", "gen"), ("au", "loc"), ("u", "stem")):
            add(sfx, tag, b)
    elif s.endswith("a"):
        b = s[:-1]
        for sfx, tag in (("aḥ", "nom"), ("a", "voc"), ("am", "acc"), ("ena", "ins"), ("āya", "dat"),
                         ("āt", "abl"), ("ād", "abl"), ("asya", "gen"), ("e", "loc"), ("au", "du"), ("āv", "du"),
                         ("āḥ", "pl"), ("ān", "acc.pl"), ("aiḥ", "ins.pl"), ("ānām", "gen.pl"), ("eṣu", "loc.pl"),
                         ("ebhyaḥ", "dat.pl")):
            add(sfx, tag, b)
    else:
        f[s] = "stem"
    return f


# ---------------------------------------------------------------------------------------- registry
def build_registry(epic: str) -> list[dict]:
    cfg = EPICS[epic]
    ents = parse_seed(cfg["seed"], cfg["pack"])
    owners: dict[str, set[str]] = defaultdict(set)
    for e in ents:
        owners[match_key(e["label"])].add(e["id"])
        for a in e["aliases"]:
            owners[match_key(a["a"])].add(e["id"])
    for e in ents:  # strict: any shared key is ambiguous on every non-label entry
        lk = match_key(e["label"])
        e["aliases"] = [a for a in e["aliases"] if match_key(a["a"]) != lk or a.get("note")]
        for a in e["aliases"]:
            if len(owners[match_key(a["a"])]) > 1:
                a["ambiguous"] = True
    return ents


class Matcher:
    def __init__(self, ents: list[dict]):
        self.forms: dict[str, list[tuple[str, str, float, bool]]] = defaultdict(list)  # surface → (id,tag,w,amb)
        self.stems: dict[str, set[str]] = defaultdict(set)
        self.label = {e["id"]: e["label"] for e in ents}
        for e in ents:
            if e["kind"] in ("concept",):
                continue
            names = [(e["label"], 1.0, False, None)] + [
                (a["a"], a.get("w", 0.6 if a.get("ambiguous") else 1.0), bool(a.get("ambiguous")), a.get("note"))
                for a in e["aliases"] if a.get("tradition") != "later"]
            for name, w, amb, note in names:
                common = note == "common-word"
                for surf, tag in inflect(name).items():
                    if len(surf) < 3:
                        continue
                    self.forms[surf].append((e["id"], tag, w, amb or common, common))
                st = tok_norm(name.replace(" ", ""))
                if len(st) >= 6 and not common:
                    self.stems[st[:-1] if st[-1] in "aāiīu" else st].add(e["id"])

    def match_tokens(self, text: str) -> list[dict]:
        out = []
        toks = [tok_norm(t) for t in _TOK.findall(text.lower())]
        for i, t in enumerate(toks):
            if t in STOPWORDS:  # ordinary Sanskrit words that collide with inflected names (mayā "by me" ≠ Maya)
                continue
            hits = self.forms.get(t)
            if hits:
                ids = sorted({h[0] for h in hits})
                tag = hits[0][1]
                best: dict[str, float] = {}
                flagged: dict[str, bool] = {}
                for h in hits:  # h = (id, case-tag, prior, ambiguous-or-common, common-word)
                    best[h[0]] = max(best.get(h[0], 0.0), h[2])
                    flagged[h[0]] = flagged.get(h[0], False) or h[4]
                # a surface that maps to exactly one entity resolves (Vāsudeva ≠ Vasudeva in IAST) unless it is
                # also an ordinary word (bhīma "terrible", hari "monkey")
                amb = len(ids) > 1 or any(flagged.values())
                status, method = ("ambiguous" if amb else "resolved"), "inflected-form"
                if len(ids) > 1:  # soft resolution by curated priors (e.g. rāma → Rāma, not Paraśurāma, in vr)
                    rank = sorted(best.items(), key=lambda kv: -kv[1])
                    if rank[0][1] >= 0.8 and rank[1][1] <= 0.25 and not flagged.get(rank[0][0]):
                        status, method, ids = "prior", "prior", [rank[0][0]] + [i for i, _ in rank[1:]]
                out.append({"surface": t, "ids": ids, "tag": tag, "status": status, "method": method, "w": best})
                continue
            if len(t) >= 9:  # compound-initial name (yudhiṣṭhiraputra …) – kept as a weaker candidate
                for L in range(min(len(t) - 3, 16), 5, -1):
                    ids = self.stems.get(t[:L])
                    if ids:
                        out.append({"surface": t, "ids": sorted(ids), "tag": "cpd", "status": "compound",
                                    "method": "compound-initial", "w": {}})
                        break
        return out


def english_index(ents: list[dict]) -> dict[str, set[str]]:
    idx: dict[str, set[str]] = defaultdict(set)
    for e in ents:
        if e["kind"] == "concept":
            continue
        for n in [e["label"]] + [a["a"] for a in e["aliases"] if not a.get("note")]:
            for v in english_variants(n):
                if len(v) >= 4:
                    idx[v.lower()].add(e["id"])
    return idx


# ---------------------------------------------------------------------------------------- main
def run_tag(which: list[str]) -> dict:
    con = connect()
    con.execute("""CREATE TABLE IF NOT EXISTS mentions(corpus VARCHAR, book INTEGER, chapter INTEGER, verse INTEGER,
        locus VARCHAR, surface VARCHAR, entity_ids VARCHAR, tag VARCHAR, status VARCHAR, method VARCHAR,
        weights VARCHAR)""")
    con.execute("""CREATE TABLE IF NOT EXISTS gloss_mentions(gloss_corpus VARCHAR, ref VARCHAR, entity_id VARCHAR,
        n INTEGER, ambiguous BOOLEAN)""")
    con.execute("""CREATE TABLE IF NOT EXISTS triggers(corpus VARCHAR, book INTEGER, chapter INTEGER,
        mechanic VARCHAR, hits INTEGER, loci VARCHAR)""")
    con.execute("""CREATE TABLE IF NOT EXISTS segments(seg_id VARCHAR, corpus VARCHAR, from_locus VARCHAR,
        to_locus VARCHAR, speaker_id VARCHAR, speaker_raw VARCHAR, addressee_id VARCHAR, depth INTEGER,
        parent VARCHAR, method VARCHAR)""")
    report: dict = {}
    for epic in which:
        cfg = EPICS[epic]
        corpus = cfg["corpus"]
        ents = build_registry(epic)
        m = Matcher(ents)
        log(f"tag {epic}: {len(ents)} seeded entities, {len(m.forms)} surface forms")
        verses = con.execute("""SELECT book, chapter, verse, locus, iast, speaker_raw, speaker_line FROM verses
                                WHERE corpus=? ORDER BY book, chapter, verse""", [corpus]).fetchall()
        rows, trig = [], defaultdict(lambda: defaultdict(list))
        trig_re = {k: re.compile(v) for k, v in TRIGGERS.items()}
        speech_hint: dict[str, str] = {}
        addressee_at: dict[str, str] = {}
        if epic == "mbh":  # discourse context first: vocatives resolve to the turn's addressee
            pos = {row[3]: i for i, row in enumerate(verses)}  # segments are contiguous runs over ordered verses
            for s in build_segments(epic, verses, m, {}):
                if s.get("addressee") and s["from"] in pos and s["to"] in pos:
                    for i in range(pos[s["from"]], pos[s["to"]] + 1):
                        addressee_at[verses[i][3]] = s["addressee"]
        n_voc = 0
        river, goddess = f"{cfg['pack']}:place/sarasvati", f"{cfg['pack']}:person/sarasvati-devi"
        has_goddess = any(e["id"] == goddess for e in ents)
        for b, c, v, loc, text, *_ in verses:
            ms = m.match_tokens(text or "")
            ad = addressee_at.get(loc)
            low_ctx = tok_norm(text or "")
            for x in ms:
                # Sarasvatī: the river by default, the goddess in an invocation (maṅgala verse 0, or "devīṃ
                # sarasvatīṃ" – Devī named beside her). Context, never a silent merge.
                if has_goddess and river in x["ids"] and (v == 0 or any(
                        f"{g} {x['surface']}" in low_ctx or f"{x['surface']} {g}" in low_ctx for g in GODDESS_CTX)):
                    x.update(ids=[goddess] + [i for i in x["ids"] if i != goddess], status="resolved",
                             method="context:invocation")
                # bare a-stem forms (pārtha, bhārata, kaunteya) are vocative or sandhi-nominative; inside a turn
                # addressed to one of the candidates they are, in practice, the address itself
                vocative = x["tag"] == "voc" or (x["tag"] == "nom" and x["surface"][-1:] in "aā")
                if ad and x["status"] in ("ambiguous", "prior") and vocative and ad in x["ids"]:
                    x.update(status="resolved", method="vocative-addressee", ids=[ad] + [i for i in x["ids"] if i != ad])
                    n_voc += 1
                rows.append((corpus, b, c, v, loc, x["surface"], json.dumps(x["ids"]), x["tag"], x["status"],
                             x["method"], json.dumps(x["w"], ensure_ascii=False)))
            low = tok_norm(text or "")
            for k, rx in trig_re.items():
                if rx.search(low):
                    trig[(b, c)][k].append(loc)
            if epic == "vr" and SPEECH.search(low):
                ok = [x for x in ms if x["status"] in ("resolved", "prior")]
                noms = [x["ids"][0] for x in ok if x["tag"] == "nom"]
                if noms:  # listener = first accusative person ≠ speaker in the same speech-intro verse
                    accs = [x["ids"][0] for x in ok if x["tag"] in ("acc", "voc") and x["ids"][0] != noms[0]]
                    speech_hint[loc] = (noms[0], accs[0] if accs else None)
        _replace(con, "mentions", rows, f"corpus = '{corpus}'")
        trows = [(corpus, b, c, k, len(v), json.dumps(v[:12])) for (b, c), d in trig.items() for k, v in d.items()]
        _replace(con, "triggers", trows, f"corpus = '{corpus}'")

        # ---- English gloss mentions ------------------------------------------------------------------
        eidx = english_index(ents)
        grows = []
        for gc in cfg["gloss"]:
            for ref, text in con.execute("SELECT ref, text FROM gloss WHERE gloss_corpus=?", [gc]).fetchall():
                cnt: Counter[str] = Counter()
                amb: set[str] = set()
                for w in re.findall(r"\b[A-Z][a-z]+(?:-[a-z]+)?\b", text or ""):
                    ids = eidx.get(w.lower().replace("-", ""))
                    if ids:
                        for i in ids:
                            cnt[i] += 1
                        if len(ids) > 1:
                            amb |= ids
                grows += [(gc, ref, i, n, i in amb) for i, n in cnt.items()]
        _replace(con, "gloss_mentions", grows, "gloss_corpus IN (" + ",".join(f"'{g}'" for g in cfg["gloss"]) + ")")

        # ---- speakers & segments -----------------------------------------------------------------------
        segs = build_segments(epic, verses, m, speech_hint)
        _replace(con, "segments", [(s["id"], corpus, s["from"], s["to"], s.get("speaker"), s.get("speaker_raw"),
                                    s.get("addressee"), s["depth"], s.get("parent"), s["method"]) for s in segs],
                 f"corpus = '{corpus}'")

        # ---- pack skeleton -----------------------------------------------------------------------------
        write_skeleton(epic, ents, segs, con)

        st = Counter(r[8] for r in rows)
        res_ids = Counter(i for r in rows if r[8] == "resolved" for i in json.loads(r[6]))
        found = {i for r in rows for i in json.loads(r[6])}
        report[epic] = {
            "verses": len(verses), "mentions": len(rows), "by_status": dict(st),
            "resolved_pct": round(100 * st["resolved"] / max(len(rows), 1), 1),
            "seed_entities": len(ents), "entities_found": len(found & {e["id"] for e in ents}),
            "never_found": sorted({e["id"] for e in ents} - found)[:40],
            "top_resolved": [[i.split("/")[-1], n] for i, n in res_ids.most_common(12)],
            "segments": len(segs), "segments_with_speaker_id": sum(1 for s in segs if s.get("speaker")),
            "trigger_chapters": dict(Counter(k for (bc), d in trig.items() for k in d)),
            "gloss_mention_rows": len(grows), "vocatives_resolved_by_addressee": n_voc,
        }
    con.close()
    return report


def build_segments(epic: str, verses: list[tuple], m: Matcher, speech_hint: dict[str, str]) -> list[dict]:
    corpus = EPICS[epic]["corpus"]
    segs: list[dict] = []
    if epic == "mbh":
        cur = None
        last_by_chapter_speaker = None
        frame_stack: list[dict] = []
        for b, c, v, loc, _text, sraw, sline in verses:
            if cur is None or sline or (sraw != cur.get("speaker_raw")):
                if cur:
                    segs.append(cur)
                name = re.sub(r"\s*(uvāca|ūcuḥ|ūcatuḥ)\s*$", "", sraw or "").strip()
                if name.endswith("y"):  # sandhi: draupadī + uvāca → draupady uvāca
                    name = name[:-1] + "ī"
                sid = None
                hits = m.forms.get(tok_norm(name.replace(" ", ""))) or m.forms.get(tok_norm(name.split(" ")[-1]))
                if name == "sūta":  # frame narrator: Ugraśravas (outer frame) vs Sañjaya (war books)
                    hits = [("mbh:person/sanjaya" if 6 <= b <= 10 else "mbh:person/ugrashravas", "nom", 1, False, False)]
                if hits:
                    ids = sorted({h[0] for h in hits})
                    if len(ids) == 1 or name.startswith("śrībhagavān"):
                        sid = ids[0]
                if name.startswith("śrībhagavān") or name == "bhagavān":
                    sid = "mbh:person/krishna" if b in (6, 14) else sid
                depth = NARRATORS_MBH.get(sid or "", None)
                frame_narr = sid in FRAME_LISTENER and not (sid == "mbh:person/bhishma" and b not in (12, 13))
                asker = FRAME_ASKER.get(sid or "", lambda _b: None)(b)
                if frame_narr:  # narrators address their frame listener (Sañjaya → Dhṛtarāṣṭra …)
                    addressee = FRAME_LISTENER[sid](b)
                elif asker:  # frame listeners ask their narrator (Janamejaya → Vaiśaṃpāyana …)
                    addressee = asker
                    frame_narr = True  # …and never become an inner character's dialogue partner
                else:  # characters address their last dialogue partner (turn-taking)
                    addressee = last_by_chapter_speaker if last_by_chapter_speaker != sid else None
                if depth is not None:
                    frame_stack = [f for f in frame_stack if f["depth"] < depth]
                parent = frame_stack[-1]["id"] if frame_stack else None
                pdepth = frame_stack[-1]["depth"] if frame_stack else -1
                cur = {"id": f"mbh:seg/{b}.{c}.{v}", "corpus": corpus, "from": loc, "to": loc,
                       "speaker": sid, "speaker_raw": sraw, "addressee": addressee,
                       "depth": depth if depth is not None else pdepth + 1, "parent": parent,
                       "method": "speaker-line"}
                if depth is not None:
                    frame_stack.append({"id": cur["id"], "depth": depth})
                if sid and not frame_narr:
                    last_by_chapter_speaker = sid
            else:
                cur["to"] = loc
        if cur:
            segs.append(cur)
        _refine_addressees(segs)
    else:
        cur = None
        for b, c, v, loc, *_ in verses:
            if loc in speech_hint or cur is None or not cur["to"].startswith(f"{corpus}:{b}.{c}."):
                if cur:
                    segs.append(cur)
                sp, ad = speech_hint.get(loc) or (None, None)
                cur = {"id": f"ram:seg/{b}.{c}.{v}", "corpus": corpus, "from": loc, "to": loc, "speaker": sp,
                       "speaker_raw": None, "addressee": ad, "depth": 1 if sp else 0,
                       "parent": None, "method": "speech-intro-heuristic" if sp else "narration"}
            else:
                cur["to"] = loc
        if cur:
            segs.append(cur)
    return segs


def _refine_addressees(segs: list[dict]) -> None:
    """Post-pass on MBh turns: (1) a character speaking next to a narrator who narrates *to them* is addressing
    that narrator (Yudhiṣṭhira ↔ Mārkaṇḍeya); (2) a character with no known listener addresses the next
    character who speaks (Kṛṣṇa 6.24.2 → Arjuna 6.24.4)."""
    narrators = set(FRAME_LISTENER) | set(FRAME_ASKER)
    for i, s in enumerate(segs):
        sp = s.get("speaker")
        if not sp or sp in narrators:
            continue
        b = int(s["from"].split(":")[1].split(".")[0])
        for j in (i - 1, i + 1):
            if 0 <= j < len(segs):
                n = segs[j].get("speaker")
                if n in FRAME_LISTENER and FRAME_LISTENER[n](b) == sp:
                    s["addressee"] = n
                    break
        else:
            if not s.get("addressee"):
                for j in range(i + 1, min(i + 4, len(segs))):
                    n = segs[j].get("speaker")
                    if n and n != sp and n not in narrators:
                        s["addressee"] = n
                        break


ITIHASA_ONTOLOGY = {"extends": "core", "notes": "Itihāsa packs use the core 4-layer ontology "
                    "(docs/ARCHITECTURE.md §4) unchanged; propose additions via proposals.jsonl.",
                    "kinds": {}, "predicates": {}}


def write_skeleton(epic: str, ents: list[dict], segs: list[dict], con) -> None:
    cfg = EPICS[epic]
    root = repo_root() / "packs" / cfg["slug"]
    (root / "nodes").mkdir(parents=True, exist_ok=True)
    (root / "edges").mkdir(parents=True, exist_ok=True)
    for d in ("nodes", "edges"):
        (root / d / ".gitkeep").touch()
    write_json(root / "alias_registry.json", {"contract": "visvarupa.aliases/1",
                                              "entities": sorted(ents, key=lambda e: e["id"])})
    write_jsonl(root / "segments.jsonl", [{k: v for k, v in s.items() if v is not None and k != "method"}
                                          | {"from": s["from"], "to": s["to"]} for s in segs], sort_key="id")
    write_json(root / "ontology.json", ITIHASA_ONTOLOGY)
    srcs = {r[0]: r for r in con.execute("SELECT * FROM sources").fetchall()}

    def src(sid, role, lang, title, licence, redistribute, author=None, url=None):
        r = srcs.get(sid.replace("src:", "").replace("-en", "").replace("-sa", ""))
        d = {"id": sid, "role": role, "lang": lang, "title": title, "licence": licence,
             "redistribute": redistribute, "retrieved": r[4] if r else None, "url": url, "author": author}
        if r and r[5] and len(r[5]) == 40:
            d["commit"] = r[5]
        return {k: v for k, v in d.items() if v is not None}

    if epic == "mbh":
        man = {
            "contract": "visvarupa.pack/1", "id": "mbh", "slug": "mahabharata", "version": "0.1.0",
            "title": {"en": "Mahābhārata", "iast": "mahābhārata", "sa": "महाभारतम्"}, "tradition": "itihasa",
            "thesis": "Dharma under pressure: every boon, curse and vow is a debt that comes due on the field.",
            "corpora": [{"id": "mbh", "title": "Mahābhārata", "edition": "BORI Critical Edition (Poona 1933–66), "
                         "e-text J.D. Smith", "levels": ["parvan", "adhyaya", "shloka"],
                         "structure": "corpus/mbh.structure.json", "sources": ["src:bori-ce-mbh", "src:kmg-en",
                                                                              "src:mnd-mbh-en"]}],
            "sources": [
                src("src:bori-ce-mbh", "primary-text", "sa", "Mahābhārata, BORI Critical Edition – electronic text",
                    "© BORI 1999 (electronic text) – local use only; packs cite loci + short quotes", False,
                    "Bhandarkar Oriental Research Institute; e-text J.D. Smith",
                    "https://indology.info/bombay/mahabharata/welcome.html"),
                src("src:kmg-en", "gloss", "en", "The Mahabharata, tr. Kisari Mohan Ganguli (1883–96), clean text "
                    "via shreevatsa/mahabharata-align-copy", "Public domain (repo MIT)", True, "K.M. Ganguli",
                    "https://github.com/shreevatsa/mahabharata-align-copy"),
                src("src:mnd-mbh-en", "gloss", "en", "A Prose English Translation of the Mahabharata, tr. M.N. Dutt "
                    "(1895–1905), Internet Archive OCR (partial: Ādi, Bhīṣma, Śānti, Anuśāsana, Āśvamedhika)",
                    "Public domain", True, "M.N. Dutt", "https://archive.org"),
                src("src:ce-kmg-concordance", "alignment", "en", "Brodbeck & Black, Concordance of the Critical "
                    "Edition and the Ganguli translation (digitised)", "MIT (repo)", True, "S. Brodbeck; B. Black",
                    "https://github.com/shreevatsa/mahabharata-align-copy"),
            ],
            "ontology": "ontology.json", "licence": {"graph": "CC-BY-4.0", "text": "see sources[]"},
            "coverage": {"layers": ["L1 spine+segments", "L2 alias registry (seed)"],
                         "pending": "L2 relations + L3 mechanics via workqueue/mahabharata",
                         "excluded": "star passages, appendices, Harivaṃśa"},
            "ui": {"accent": "#8a3b12", "default_view": "overview", "featured": ["mbh:person/bhishma"]},
            "maintainers": [],
        }
    else:
        man = {
            "contract": "visvarupa.pack/1", "id": "ram", "slug": "ramayana", "version": "0.1.0",
            "title": {"en": "Vālmīki Rāmāyaṇa", "iast": "rāmāyaṇa", "sa": "रामायणम्"}, "tradition": "itihasa",
            "thesis": "The ideal tested: what a promise, a boon and an exile cost a kingdom.",
            "corpora": [
                {"id": "vr", "title": "Vālmīki Rāmāyaṇa (southern vulgate)", "edition": "Rashtriya Sanskrit "
                 "Vidyapeetha, Tirupati – via IIT Kanpur Heritage (VRAM)", "levels": ["kanda", "sarga", "shloka"],
                 "structure": "corpus/vr.structure.json", "sources": ["src:iitk-vram", "src:mnd-ram-en"]},
                {"id": "vr-ce", "title": "Vālmīki Rāmāyaṇa (Baroda Critical Edition)", "edition": "Baroda CE via "
                 "Digital Corpus of Sanskrit", "levels": ["kanda", "sarga", "shloka"],
                 "structure": "corpus/vr-ce.structure.json", "passages": "corpus/vr-ce",
                 "sources": ["src:dcs-ram", "src:mnd-ram-en"]},
            ],
            "sources": [
                src("src:iitk-vram", "primary-text", "sa", "Vālmīki Rāmāyaṇa mūla – IIT Kanpur Heritage (RSVP ed.)",
                    "HCAL – local use; packs cite loci + short quotes", False, "IIT Kanpur / RSVP Tirupati",
                    "https://heritage.iitk.ac.in/VRAM"),
                src("src:mnd-ram-en", "gloss", "en", "The Ramayana, tr. Manmatha Nath Dutt (1891–94): PG #57265 "
                    "(vols 1–2) + Internet Archive OCR (vols 3–7)", "Public domain", True, "M.N. Dutt",
                    "https://archive.org/details/Valmiki_Ramayana_English_Prose_Translation_7_volumes_by_Manmatha_"
                    "Nath_Dutt_1891_to_1894"),
                src("src:dcs-ram", "primary-text", "sa", "Digital Corpus of Sanskrit – Rāmāyaṇa (Baroda CE), CoNLL-U",
                    "CC BY 4.0 (dcs/data/conllu/readme.md). Cite: Oliver Hellwig, Digital Corpus of Sanskrit (DCS), "
                    "2010–2024. Devanāgarī derived by deterministic transliteration of the DCS IAST", True,
                    "O. Hellwig", "https://github.com/OliverHellwig/sanskrit"),
            ],
            "ontology": "ontology.json", "licence": {"graph": "CC-BY-4.0", "text": "see sources[]"},
            "coverage": {"layers": ["L1 spine+segments (heuristic speakers)", "L2 alias registry (seed)"],
                         "pending": "L2 relations + L3 mechanics via workqueue/ramayana",
                         "known_gaps": "213 IITK verse refs without text (listed in data/staged)"},
            "ui": {"accent": "#2f6b3a", "default_view": "overview", "featured": ["ram:person/rama"]},
            "maintainers": [],
        }
    write_json(root / "manifest.json", man)
    readme = root / "README.md"
    if not readme.exists():
        readme.write_text(f"# {man['title']['en']}\n\n{man['thesis']}\n\nGenerated by `visvarupa tag`; graph "
                          "edges arrive from the extraction workqueue (see workqueue/EXTRACTION_SPEC.md).\n",
                          encoding="utf-8")
    _ = slugify, read_json
