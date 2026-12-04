"""Cross-pack bridge engine: `visvarupa build-bridges` and `visvarupa validate bridges`.

Packs never link to each other pairwise. They meet only at
  * hub nodes (bridges/hubs.json: canon:<kind>/<slug>) – shared concepts, figures, places, texts – via
    INSTANCE_OF (concepts) / SAME_AS (persons, places) membership links, and
  * textual links between verse addresses (Gītā ⊂ Bhīṣmaparvan, Rāmopākhyāna, Upaniṣad ↔ Veda/Gītā parallels,
    Trika commentary on the Gītā).
Every endpoint must resolve to a real node or spine verse in its pack (validated in CI).
"""

from __future__ import annotations

import csv
import re
from collections import Counter, defaultdict
from pathlib import Path

from .contract import load_pack
from .gates import SpineIndex, merge_ontology
from .ids import IdError, is_entity, is_locus, parse_locus
from .translit import match_key, readable_fold, slugify
from .util import read_json, read_jsonl, repo_root, write_json

HUB_PREDICATES = {"INSTANCE_OF", "SAME_AS", "AUTHOR_OF"}
TEXT_PREDICATES = {"PARALLEL", "QUOTES", "CITES", "CONTAINS_TEXT", "RETELLS", "COMMENTS_ON", "DERIVED_FROM",
                   "RELATED_TO", "RESONATES_WITH"}
RESONANCE_PACKS = ("bhagavad-gita", "upanishads", "yoga-sutras", "ashtavakra-gita", "devi-mahatmya")
BRIDGE_ONTOLOGY = {
    "contract": "visvarupa.ontology/1", "id": "bridges",
    "predicates": {
        "INSTANCE_OF": {"from": "pack concept", "to": "hub", "notes": "pack concept is an instance of the shared idea"},
        "SAME_AS": {"from": "pack entity", "to": "hub", "notes": "pack person/place is the shared figure/place"},
        "AUTHOR_OF": {"from": "pack person", "to": "hub text", "notes": "the person composed the shared text "
                      "(text hubs have authors, not instances)"},
        "PARALLEL": {"from": "locus", "to": "locus", "notes": "props.kind identical|variant|parallel|echo"},
        "QUOTES": {"from": "locus", "to": "locus"}, "CITES": {"from": "locus", "to": "locus"},
        "CONTAINS_TEXT": {"from": "locus range", "to": "locus range"},
        "RETELLS": {"from": "locus range", "to": "locus range"},
        "COMMENTS_ON": {"from": "hub text", "to": "locus range"},
        "DERIVED_FROM": {"from": "locus", "to": "locus"}, "RELATED_TO": {"from": "any", "to": "any"},
        "RESONATES_WITH": {"from": "locus or range", "to": "locus or range",
                           "notes": "props.relation = doctrinal_resonance: a curated doctrinal resonance, not a verbatim "
                                    "parallel (bridges/textual/resonances.jsonl; every probe verified in its verse)"},
    },
}

# curated hubs: (kind, slug, label, keys, member kinds)
HUBS: list[tuple] = [
    ("concept", "dharma", "Dharma", ["dharma"], ["concept"]),
    ("concept", "atman", "Ātman", ["ātman", "ātmā", "ātma"], ["concept"]),
    ("concept", "brahman", "Brahman", ["brahman", "brahma"], ["concept"]),
    ("concept", "karman", "Karma", ["karman", "karma"], ["concept"]),
    ("concept", "moksha", "Mokṣa", ["mokṣa", "mukti"], ["concept"]),
    ("concept", "maya", "Māyā", ["māyā"], ["concept"]),
    ("concept", "yoga", "Yoga", ["yoga"], ["concept"]),
    ("concept", "shakti", "Śakti", ["śakti"], ["concept"]),
    ("concept", "spanda", "Spanda", ["spanda"], ["concept"]),
    ("concept", "purusha", "Puruṣa", ["puruṣa"], ["concept", "person"]),
    ("concept", "prakriti", "Prakṛti", ["prakṛti"], ["concept"]),
    ("concept", "yajna", "Yajña", ["yajña"], ["concept"]),
    ("person", "hanuman", "Hanumān", ["hanūmat", "hanumat", "hanumān", "hanūmān"], ["person"]),
    ("person", "parashurama", "Paraśurāma", ["paraśurāma", "jāmadagnya"], ["person"]),
    ("person", "vyasa", "Vyāsa", ["vyāsa", "kṛṣṇa dvaipāyana", "bādarāyaṇa"], ["person"]),
    ("person", "narada", "Nārada", ["nārada"], ["person"]),
    ("person", "jambavan", "Jāmbavān", ["jāmbavat", "jāmbavān"], ["person"]),
    ("person", "krishna", "Kṛṣṇa", ["kṛṣṇa", "śrīkṛṣṇa", "sri krishna", "vāsudeva"], ["person"]),
    ("person", "rama", "Rāma", ["rāma", "dāśarathi"], ["person"]),
    ("person", "shiva", "Śiva", ["śiva", "maheśvara", "mahādeva", "rudra"], ["person", "concept"]),
    ("person", "indra", "Indra", ["indra"], ["person"]),
    ("person", "agni", "Agni", ["agni"], ["person"]),
    ("person", "vasishtha", "Vasiṣṭha", ["vasiṣṭha"], ["person"]),
    ("person", "vishvamitra", "Viśvāmitra", ["viśvāmitra"], ["person"]),
    ("person", "vishnu", "Viṣṇu", ["viṣṇu"], ["person"]),
    ("concept", "rita", "Ṛta", ["ṛta", "ṛta, dharma"], ["concept"]),  # the Vedic ṛta; Taittirīya's "ṛtaṃ ca"
    ("place", "ganga", "Gaṅgā", ["gaṅgā"], ["place", "person"]),  # the river and the river-goddess (Bhīṣma's mother)
    ("place", "ayodhya", "Ayodhyā", ["ayodhyā"], ["place"]),
    ("place", "mithila", "Mithilā", ["mithilā"], ["place"]),
    ("place", "kurukshetra", "Kurukṣetra", ["kurukṣetra"], ["place"]),
    ("place", "hastinapura", "Hastināpura", ["hastināpura", "hāstinapura"], ["place"]),
    ("place", "lanka", "Laṅkā", ["laṅkā"], ["place"]),
    ("place", "dandakaranya", "Daṇḍakāraṇya", ["daṇḍaka", "daṇḍakāraṇya"], ["place"]),
    ("place", "kashi", "Kāśī", ["kāśī", "vārāṇasī"], ["place"]),
    ("place", "kailasa", "Kailāsa", ["kailāsa"], ["place"]),
]
# surface forms the new-text hub lexicon must not tag: a curated key's inflection that is, in running text, a
# different word (each entry says which). Ambiguity is never merged: such a form is left to the extractor.
LEXICON_EXCLUDE = {
    "brahmā", "brahmāṇam", "brahmāṇau", "brahmāṇaḥ",  # masculine only: Brahmā the creator god, not Brahman
    "brahmaṇā", "brahmaṇe", "brahmaṇaḥ", "brahmaṇi",  # oblique cases shared by Brahmā (m.) and Brahman (n.)
}
CROSS_KIND_PACKS = {"canon:person/shiva": {"trika", "upan"},  # Trika's Śiva-tattva; the Śvetāśvatara's Rudra
                    "canon:concept/purusha": {"veda"}, "canon:place/ganga": {"mbh"}}

# ---- doctrinal bridges: a Trika concept and the Upaniṣad / Gītā verse that states the same teaching ----------
# (concept, locus, verbatim quote that must occur in that verse's committed Sanskrit, why). build-bridges checks
# every quote against the passage (sa_norm) and refuses a link whose quote is not in its verse. Editorial →
# status "review": the verse is certain, the doctrinal reading is a curator's.
DOCTRINAL = [
    ("trika:concept/pranasamachara", "bg:5.27", "prāṇāpānau samau kṛtvā",
     ("“Making prāṇa and apāna equal”: the Gītā's practice is what Trika names prāṇa-samācāra, the evening-out "
      "of the two breaths into the centre")),
    ("trika:concept/pranasamachara", "bg:4.29", "apāne juhvati",
     "Offering prāṇa into apāna and apāna into prāṇa: the breath-sacrifice behind prāṇa-samācāra"),
    ("trika:concept/pranasamachara", "up:katha.2.2.3", "ūrdhvaṃ prāṇam unnayaty apānaṃ pratyag asyati",
     ("Prāṇa led upward, apāna cast down, and the one seated in the middle: the Kaṭha's map of the central "
      "channel that Trika's breath practice follows")),
    ("trika:concept/prakasha", "up:katha.2.2.15", "tasya bhāsā sarvam idaṃ vibhāti",
     "“By its light all this shines”: the self-luminous light that Trika calls prakāśa"),
    ("trika:concept/prakasha", "bg:15.6", "na tad bhāsayate sūryo",
     "The abode the sun does not illumine: light that needs no other light, Trika's prakāśa"),
    ("trika:concept/hridaya", "bg:18.61", "hṛddeśe",
     ("“The Lord dwells in the heart-region of all beings”: the heart as the seat of the Lord's consciousness, "
      "Trika's hṛdaya")),
    ("trika:concept/hridaya", "bg:15.15", "sarvasya cāhaṃ hṛdi",
     "“I am seated in the heart of all”: the heart as consciousness itself, Trika's hṛdaya"),
    ("trika:concept/spanda", "up:isha.5", "tad ejati tan naijati",
     ("“It stirs; it stirs not”: the motionless that moves, the paradox Trika names spanda, consciousness's "
      "subtle throb")),
    ("trika:concept/maya-tattva", "up:shvetashvatara.4.10", "māyāṃ tu prakṛtiṃ vidyān",
     ("“Know māyā as prakṛti, and its wielder as the Great Lord”: māyā as the power of Maheśvara, the root of "
      "Trika's māyā-tattva")),
    ("trika:concept/anugraha", "up:katha.1.2.23", "yam evaiṣa vṛṇute tena labhyaḥ",
     "“It is gained by the one whom it chooses”: grace, Trika's anugraha"),
]

# ---- identity audit of the automatic person / place hubs (maintainer-curated; each entry says why) ----------
# VERIFIED: the same figure in every member text, as the texts themselves present it → status "approved".
HUB_VERIFIED = {
    # the Gītā's own cast (BG 1) is the Mahābhārata's: the Gītā is Bhīṣmaparvan 23–40
    **{f"canon:person/{s}": "the Gītā is spoken inside the Mahābhārata; BG 1 names the same warrior"
       for s in ("abhimanyu", "arjuna", "bhima", "bhishma", "dhritarashtra", "drona", "drupada", "duryodhana",
                 "karna", "sanjaya", "yudhishthira")},
    "canon:person/ikshvaku": "BG 4.1 names Ikṣvāku, the solar king of the epic genealogies",
    "canon:person/vivasvan": "BG 4.1 names Vivasvān, the Vedic sun-god, father of Manu",
    "canon:person/surya": "Sūrya, the sun-god, hymned in the Veda and invoked in both epics",
    "canon:person/vayu": "Vāyu, the wind-god of the Veda; Bhīma's divine father in the Mahābhārata",
    "canon:person/aditi": "Aditi, mother of the Ādityas, in the Veda and both epics",
    "canon:person/vishvakarman": "Viśvakarman, the All-maker of RV 10.81–82 and the gods' architect",
    "canon:person/hiranyagarbha": "Hiraṇyagarbha, the golden germ of RV 10.121, named again in the epic",
    "canon:person/yajnavalkya": "Yājñavalkya of the Śukla Yajurveda teaches Janaka in the Bṛhadāraṇyaka and in "
                                "the Śāntiparvan",
    "canon:person/shvetaketu": "Śvetaketu, son of Uddālaka, in the Chāndogya (6) and the Ādiparvan",
    "canon:person/sanatkumara": "Sanatkumāra teaches Nārada in the Chāndogya (7) and appears in the epic",
    "canon:person/nachiketa": "Naciketas, who met Yama: the Kaṭha's seeker and the Anuśāsana's Nāciketa",
    "canon:person/virochana": "Virocana, Prahlāda's son, Indra's fellow pupil under Prajāpati (Chāndogya 8)",
    "canon:person/pratardana": "Pratardana Daivodāsi, king of Kāśī (Kauṣītaki 3; the epic's son of Divodāsa)",
    "canon:person/parashara": "Parāśara Śāktya, seer of RV 1.65–73; Vyāsa's father in the epic",
    "canon:person/gritsamada": "Gṛtsamada, seer of the second maṇḍala; his story is told in the Anuśāsana",
    "canon:person/pururavas": "Purūravas and Urvaśī: RV 10.95 and the epic genealogy",
    "canon:person/trita": "Trita Āptya fallen into the well: RV 1.105 and the Śalyaparvan's Trita",
    "canon:person/vishvavasu": "Viśvāvasu the gandharva (RV 10.85; the epics)",
    "canon:person/sita": "Sītā, Rāma's queen, in the Rāmāyaṇa and the Mahābhārata's Rāmopākhyāna",
    "canon:person/ashtavakra": "Aṣṭāvakra, son of Kahoḍa: his debate at Janaka's court is the Āraṇyakaparvan's "
                               "Aṣṭāvakrīya (3.132–134), the Rāmāyaṇa recalls him (Baroda CE 6.107.16), and the "
                               "Aṣṭāvakra Gītā is his teaching to Janaka",
    "canon:person/markandeya": "Mārkaṇḍeya, the long-lived sage: narrator of the Āraṇyakaparvan's Mārkaṇḍeya-samāsyā "
                               "and of the Purāṇa that holds the Devī Māhātmya",
    "canon:person/parvati": "Pārvatī, daughter of Himavat and Śiva's consort, in the epic and the Devī Māhātmya (5.84)",
}
# SPLIT: a member of the same name that is a different figure is dropped from the hub (never silently merged).
HUB_SPLIT = {
    "canon:person/arjuna": {"ram:person/arjuna": "the Rāmāyaṇa's Arjuna is Kārtavīrya Arjuna (Uttara), not the Pāṇḍava"},
    "canon:person/sita": {"veda:person/sita": "the Vedic Sītā is the Furrow, a goddess of the ploughed field"},
    "canon:person/sugriva": {"devi:person/sugriva-duta": "the Devī Māhātmya's Sugrīva is Śumbha's asura messenger "
                                                         "(5.57), not the vānara king"},
    "canon:person/bhima": {"devi:person/bhima-devi": "Bhīmā is a foretold form of the Devī (Devī Māhātmya 11.48), not "
                                                     "the Pāṇḍava Bhīma"},
}
# a verification speaks for the texts it was made on: a member from a pack added later joins a verified hub as
# "review" until a curator checks that it is the same figure there too (entry → packs it covers; default: the six
# packs of the original canon)
HUB_VERIFIED_PACKS = {
    "canon:person/ashtavakra": {"ashta", "mbh", "ram"},
    "canon:person/markandeya": {"devi", "mbh"},
    "canon:person/parvati": {"devi", "mbh"},
}
ORIGINAL_CANON = {"gita", "mbh", "ram", "upan", "veda", "trika"}
# HOMONYMS: epic-only hubs whose members are different figures of one name → "review", never "auto".
HUB_HOMONYMS = {
    "canon:person/sagara": "the Mahābhārata member is Sāgara, the Ocean; the Rāmāyaṇa's is King Sagara",
    "canon:person/guha": "the Mahābhārata's Guha is usually Skanda; the Rāmāyaṇa's is the Niṣāda king",
    "canon:person/ashvapati": "Aśvapati of Madra (Sāvitrī's father) vs Aśvapati of Kekaya (Kaikeyī's kin)",
    "canon:person/sahadeva": "the Pāṇḍava Sahadeva vs a king of the Vaiśālī line (Bālakāṇḍa)",
    "canon:person/janaka": "Janaka is a dynastic title of the Videha kings; the epics name several",
    "canon:person/sushena": "several Suṣeṇas (Karṇa's son; the vānara physician)",
    "canon:person/shaibya": "Śaibya names several descendants of Śibi",
    "canon:person/subahu": "several kings named Subāhu vs the rākṣasa son of Tāṭakā",
    "canon:person/sumda": "the asura Sunda (Sunda–Upasunda) vs Tāṭakā's husband Sunda",
    "canon:person/nikumbha": "the asura Nikumbha vs Kumbhakarṇa's son Nikumbha",
    "canon:person/mahodara": "several figures named Mahodara",
    "canon:person/sharabha": "several figures named Śarabha",
    "canon:person/rohini": "Rohiṇī, Balarāma's mother or the Moon's wife, vs the Rāmāyaṇa's Rohiṇī",
    "canon:person/parva": "a name of uncertain identity in both epics",
    "canon:person/pracheta": "Pracetas names a group and its descendant (Dakṣa's father; Vālmīki's patronymic)",
    "canon:person/gamdharvi": "a generic name (a gandharva woman), not one figure",
    "canon:place/vanaprastha": "a stage of life read as a place name, not one place",
    "canon:person/suratha": "the Devī Māhātmya's Suratha, king of the Caitra line who becomes Manu Sāvarṇi, vs the "
                            "Mahābhārata's Surathas",
    "canon:person/durmukha": "the Devī Māhātmya's asura general vs the Mahābhārata's Durmukhas (a Kaurava and others)",
    "canon:person/karala": "the Devī Māhātmya's asura Karāla vs the Mahābhārata's figures of that name",
}
# EXTRA MEMBERS: a node whose label carries an epithet the label key cannot see ("Janaka of Videha") joins the
# automatic hub of that name. It takes the hub's own status (a homonym stays "review") and the reason is recorded.
HUB_EXTRA_MEMBERS = {
    "canon:person/janaka": {"upan:person/janaka": "the Bṛhadāraṇyaka's Janaka of Videha, Yājñavalkya's royal pupil: "
                                                  "the dynastic name the epics and the Aṣṭāvakra Gītā share"},
}
TEXT_HUBS = [("text", "gitartha-sangraha", "Gītārthasaṅgraha",
              "Abhinavagupta's commentary on the Bhagavad Gītā (Kashmir recension) – the Trika reading of the Gītā")]
TEXT_HUB_AUTHORS = {"canon:text/gitartha-sangraha": ["trika:person/abhinavagupta"]}


AUTO_HUB_KINDS = {"person", "place", "concept"}
AUTO_HUB_MIN_KEY = 4
AUTO_HUB_STOP = {"other", "loka", "deva", "devi", "raja", "rajan", "brahmana", "rishi", "muni", "asura"}
_PAREN_GLOSS = re.compile(r"\s*\([^()]*\)\s*$")
_TATTVA = re.compile(r"\s*(tattva|tattvam)\s*(\(\d+\))?\s*$", re.IGNORECASE)


def hub_key(s: str) -> str:
    return match_key(readable_fold(s))


def _packs() -> dict[str, dict]:
    """pack id → {slug, nodes{id: node}, spine index, corpora, aliases}"""
    out = {}
    for mp in sorted((repo_root() / "packs").glob("*/manifest.json")):
        pk = load_pack(mp.parent, with_passages=False)
        if not pk.manifest:
            continue
        merge_ontology(pk)
        names = defaultdict(set)
        for _, _, n in pk.nodes:
            for x in (n.label, n.en, n.sa):
                if x:
                    names[n.id].add(x)
        if pk.aliases:
            for ae in pk.aliases.entities:
                for a in ae.aliases:
                    if not a.ambiguous:
                        names[ae.id].add(a.a)
        out[pk.manifest.id] = {"slug": pk.manifest.slug, "nodes": {n.id: n for _, _, n in pk.nodes},
                               "spine": SpineIndex(pk), "corpora": {c.id for c in pk.manifest.corpora},
                               "names": names, "edges": [e for _, _, e in pk.edges], "texted": _texted_loci(mp.parent),
                               "edge_loci": _edge_loci(e for _, _, e in pk.edges)}
    return out


def _first_locus(node) -> str | None:
    return next((p.locus for p in node.prov if p.locus), None)


def _anchor_locus(node, pk: dict) -> str | None:
    """The verse a hub member is anchored at (Concept Evolution, Sūtra Path hops): the first of the node's own cited
    verses whose text the pack ships, else the first such verse among the edges that cite the node (non-review edges
    first, in file order), else the node's first cited verse. Always a verse that cites the entity, never invented."""
    texted = pk["texted"]
    own = next((p.locus for p in node.prov if p.locus in texted), None)
    if own or not texted:
        return own or _first_locus(node)
    return next((x for x in pk["edge_loci"].get(node.id, ()) if x in texted), None) or _first_locus(node)


def _edge_loci(edges) -> dict[str, list[str]]:
    """node id → the loci of the edges that cite it: non-review edges first, then review ones, in file order"""
    first: dict[str, list[str]] = defaultdict(list)
    later: dict[str, list[str]] = defaultdict(list)
    for e in edges:
        bucket = later if e.status == "review" else first
        for end in (e.s, e.t):
            bucket[end].extend(p.locus for p in e.prov if p.locus)
    return {k: first.get(k, []) + later.get(k, []) for k in set(first) | set(later)}


def _texted_loci(root) -> set[str]:
    """Loci with committed Sanskrit in a pack (corpus/<corpus>/*.jsonl), read without loading the passages."""
    out: set[str] = set()
    for f in sorted((root / "corpus").glob("*/*.jsonl")):
        out.update(r["locus"] for r in read_jsonl(f) if r.get("locus") and (r.get("sa") or r.get("dev")))
    return out


def build_bridges() -> dict:
    packs = _packs()
    hubs: dict[str, dict] = {}
    links: list[dict] = []
    stats: Counter = Counter()

    # ---- hub membership (curated) -------------------------------------------------------------------
    def members_for(keys: set[str], kinds: list[str], hub_kind: str, hid: str) -> list[tuple[str, str]]:
        res = []
        for pid, P in packs.items():
            for nid, n in P["nodes"].items():
                if n.kind not in kinds:
                    continue
                # cross-kind membership only where intended (Trika's Śiva tattva, the Vedic Puruṣa) – never
                # e.g. a Vedic concept merely glossed "śiva" (auspicious)
                if n.kind != hub_kind and pid not in CROSS_KIND_PACKS.get(hid, set()):
                    continue
                names = P["names"].get(nid, ())
                variants = {x for x in names} | {_TATTVA.sub("", x) for x in names}  # "Śakti Tattva (2)" → Śakti
                if any(hub_key(x) in keys for x in variants if x):
                    res.append((pid, nid))
        return res

    for kind, slug, label, keys, mkinds in HUBS:
        hid = f"canon:{kind}/{slug}"
        mem = members_for({hub_key(k) for k in keys}, mkinds, kind, hid)
        hubs[hid] = {"id": hid, "kind": kind, "label": label, "keys": keys, "origin": "curated",
                     "packs": sorted({p for p, _ in mem})}
        for pid, nid in mem:
            n = packs[pid]["nodes"][nid]
            loc = _anchor_locus(n, packs[pid])
            if not loc:
                continue
            links.append({"s": nid, "p": "INSTANCE_OF" if kind == "concept" else "SAME_AS", "t": hid,
                          "kind": "hub", "basis": "derived", "status": "approved", "prov": [{"locus": loc}],
                          "why": f"{n.label} ({pid}) ↔ shared {kind} {label} (curated hub: maintainer-reviewed "
                                 "identity)", "method": "label-key"})
    # ---- automatic cross-text hubs: a concept / figure / place named in ≥ 2 Sacred Texts --------------------
    # Key = kind + spelling-neutral name (parenthetical gloss and "-tattva" stripped: "prāṇa (breath)" = "Prāṇa").
    # Curated hubs win; a name with two candidates inside one text is skipped (never silently merged). Concept
    # hubs are `auto`; person/place hubs across texts are `review` – the same name in two texts is not proof of
    # one figure (Bharata the Kuru ancestor vs Bharata, Rāma's brother). The two epics keep their own origin.
    order = [x for x in ("mbh", "ram", "veda", "gita", "upan", "trika") if x in packs] + \
        sorted(set(packs) - {"mbh", "ram", "veda", "gita", "upan", "trika"})
    by_key: dict[tuple, dict] = defaultdict(lambda: defaultdict(list))
    for pid in order:
        for nid, n in packs[pid]["nodes"].items():
            if n.kind not in AUTO_HUB_KINDS:
                continue
            if n.kind != "concept" and n.basis == "editorial" and pid in ("mbh", "ram"):
                continue  # extractor-coined epic figures need a text basis to found a hub
            base = _PAREN_GLOSS.sub("", _TATTVA.sub("", n.label)).strip()
            k = hub_key(base)
            if len(k) < AUTO_HUB_MIN_KEY or k in AUTO_HUB_STOP:
                continue
            by_key[(n.kind, k)][pid].append((nid, base))
    taken = {lk["s"] for lk in links}
    for (kind, k), per in sorted(by_key.items()):
        if len(per) < 2 or any(len(v) != 1 for v in per.values()):
            continue
        ids = [v[0][0] for v in per.values()]
        if any(i in taken for i in ids):
            continue
        first_pid = next(pid for pid in order if pid in per)
        base = per[first_pid][0][1]
        label = base[:1].upper() + base[1:] if kind == "concept" else base
        hid = f"canon:{kind}/{slugify(label)}"
        if hid in hubs:
            continue
        split = HUB_SPLIT.get(hid, {})
        per = {pid: v for pid, v in per.items() if v[0][0] not in split}
        for nid, _why in HUB_EXTRA_MEMBERS.get(hid, {}).items():
            pid = nid.split(":")[0]
            if pid not in per and nid in packs.get(pid, {}).get("nodes", {}) and nid not in taken:
                per[pid] = [(nid, packs[pid]["nodes"][nid].label)]
        if len(per) < 2:
            continue
        epics_only = set(per) == {"mbh", "ram"}
        origin = "auto-epics" if epics_only and kind != "concept" else "auto-cross-text"
        status = "auto" if kind == "concept" or epics_only else "review"
        why = f"{label}: named in {len(per)} Sacred Texts" + ("" if status == "auto" else
                                                              " (same name; identity not yet verified)")
        if hid in HUB_VERIFIED:
            status, why = "approved", f"{label}: identity verified across {len(per)} Sacred Texts ({HUB_VERIFIED[hid]})"
        elif hid in HUB_HOMONYMS:
            status, why = "review", f"{label}: same name, different figures? ({HUB_HOMONYMS[hid]})"
        hubs[hid] = {"id": hid, "kind": kind, "label": label, "keys": [label], "origin": origin,
                     "packs": sorted(per), **({"split": split} if split else {})}
        covered = HUB_VERIFIED_PACKS.get(hid, ORIGINAL_CANON)
        for pid in sorted(per):
            nid = per[pid][0][0]
            loc = _anchor_locus(packs[pid]["nodes"][nid], packs[pid])
            if not loc:
                continue
            st, wy = status, why
            if hid in HUB_VERIFIED and pid not in covered:
                st, wy = "review", f"{label}: verified for {', '.join(sorted(covered & set(per)))}; the {pid} member " \
                                   "is the same name, not yet verified"
            elif nid in HUB_EXTRA_MEMBERS.get(hid, {}):
                wy = f"{why} · {HUB_EXTRA_MEMBERS[hid][nid]}"
            links.append({"s": nid, "p": "INSTANCE_OF" if kind == "concept" else "SAME_AS", "t": hid,
                          "kind": "hub", "basis": "derived", "status": st, "prov": [{"locus": loc}],
                          "why": wy, "method": "label-key"})
            taken.add(nid)
        stats["auto_hubs"] += 1
        stats[f"auto_hubs:{origin}:{kind}"] += 1

    # ---- 1. Gītā ⊂ Bhīṣmaparvan ---------------------------------------------------------------------
    tsv = repo_root() / "bridges/align/gita~bhishma.tsv"
    gita_pairs = []
    if tsv.exists():
        with open(tsv, encoding="utf-8") as fh:
            for r in csv.DictReader(fh, delimiter="\t"):
                gita_pairs.append(r)
                links.append({"s": r["bg"], "p": "PARALLEL", "t": r["mbh"], "kind": "textual", "basis": "text",
                              "prov": [{"locus": r["bg"]}, {"locus": r["mbh"]}],
                              "props": {"kind": "identical" if r["method"] == "exact" else "variant",
                                        "score": float(r["score"])}, "method": "gita-bhishma-align"})
    if gita_pairs:
        def sk(x):
            return parse_locus(x).sort_key
        bg_sorted = sorted((r["bg"] for r in gita_pairs), key=sk)
        mb_sorted = sorted((r["mbh"] for r in gita_pairs), key=sk)
        links.append({"s": mb_sorted[0], "s_to": mb_sorted[-1], "p": "CONTAINS_TEXT", "t": bg_sorted[0],
                      "t_to": bg_sorted[-1], "kind": "textual", "basis": "text",
                      "prov": [{"locus": mb_sorted[0]}, {"locus": bg_sorted[0]}],
                      "why": "The Bhagavad Gītā is Bhīṣmaparvan adhyāyas 23–40 of the BORI Critical Edition.",
                      "method": "gita-bhishma-align"})
    # ---- 2. Rāmopākhyāna → Rāmāyaṇa ----------------------------------------------------------------
    ropa = repo_root() / "bridges/textual/ramopakhyana.jsonl"
    if ropa.exists() and "ram" in packs:
        r = next(read_jsonl(ropa))
        vr_units = packs["ram"]["spine"].units.get("vr", {})
        last_unit = max(vr_units, key=lambda u: tuple(int(x) for x in u.split(".")))
        last_v = max(vr_units[last_unit], key=int)
        links.append({"s": r["s"], "s_to": r["s_to"], "p": "RETELLS", "t": "vr:1.1.1",
                      "t_to": f"vr:{last_unit}.{last_v}", "kind": "textual", "basis": "text",
                      "prov": [{"locus": r["s"]}], "why": r["why"], "method": r.get("method"),
                      "status": "auto"})
    # ---- 3. Upaniṣad cross-canon candidates ---------------------------------------------------------
    cand = repo_root() / "packs/upanishads/bridge_candidates.jsonl"
    cstats = Counter()
    if cand.exists():
        for c in read_jsonl(cand):
            s, t = c["s"], c["t_ref"]
            if c.get("inverse"):
                s, t = t, s
            ok, why = _resolves(s, packs), _resolves(t, packs)
            if ok and why:
                links.append({"s": s, "p": c["p"], "t": t, "kind": "textual", "basis": "text",
                              "prov": [{"locus": x} for x in (s, t) if is_locus(x)],
                              "props": {k: c[k] for k in ("kind", "orig") if k in c}, "why": c.get("why"),
                              "method": "upasarathi-candidate"})
                cstats["verified"] += 1
            else:
                cstats["unresolved:" + (t.split(":")[0] if not why else s.split(":")[0])] += 1
    # ---- 3b. parallels found in the Sanskrit itself (visvarupa find-parallels → bridges/textual/parallels.jsonl) --
    # A detected pair that a curated link already states is recorded on that link as textual verification
    # (props.verified); every other pair becomes a PARALLEL link of its own.
    pstats = Counter()
    det = repo_root() / "bridges/textual/parallels.jsonl"
    if det.exists():
        by_pair = {}
        for lk in links:
            if lk["kind"] == "textual" and is_locus(lk["s"]) and is_locus(lk["t"]) and not lk.get("s_to"):
                by_pair[frozenset((lk["s"], lk["t"]))] = lk
        for r in read_jsonl(det):
            if not (_resolves(r["s"], packs) and _resolves(r["t"], packs)):
                pstats["unresolved"] += 1
                continue
            ev = {"method": r["method"], "coverage": r["coverage"], "letters": r["letters"], "kind": r["kind"]}
            hit = by_pair.get(frozenset((r["s"], r["t"])))
            if hit:
                hit.setdefault("props", {})["verified"] = ev
                pstats["verified_curated"] += 1
                continue
            share = "the same verse" if r["kind"] == "identical" else "a shared verse-run"
            links.append({"s": r["s"], "p": "PARALLEL", "t": r["t"], "kind": "textual", "basis": "text",
                          "status": "auto", "prov": [{"locus": r["s"]}, {"locus": r["t"]}],
                          "props": {"kind": r["kind"], "coverage": r["coverage"], "letters": r["letters"]},
                          "why": f"Found in the Sanskrit of both texts: {share} ({r['letters']} matching letters, "
                                 f"{round(100 * r['coverage'])}% of the shorter verse).",
                          "method": r["method"]})
            pstats[f"new:{r['kind']}"] += 1
    # ---- 3c. doctrinal bridges: Trika concepts ↔ the verses that state the same teaching -----------------------
    passages = _passage_text(("bhagavad-gita", "upanishads"))
    refused = []
    for cid, loc, probe, why in DOCTRINAL:
        n = packs.get(cid.split(":")[0], {}).get("nodes", {}).get(cid)
        quote = _verbatim(probe, passages.get(loc, ""))
        if n is None or not quote or not _resolves(loc, packs):
            refused.append(f"{cid} → {loc}")
            continue
        links.append({"s": cid, "p": "RELATED_TO", "t": loc, "kind": "textual", "basis": "editorial",
                      "status": "review", "prov": [{"locus": loc, "quote": quote}] + (
                          [{"locus": _first_locus(n)}] if _first_locus(n) else []),
                      "props": {"kind": "doctrinal"}, "why": why, "method": "curated-doctrinal"})
        pstats["doctrinal"] += 1
    # ---- 3d. doctrinal resonances: verse ↔ verse teachings that answer one another across texts -----------------
    # (bridges/textual/resonances.jsonl). Tagged props.relation = doctrinal_resonance beside the verbatim PARALLEL
    # links, editorial → status "review". Every endpoint must be a spine verse; every probe must occur verbatim in its
    # verse (for a range: in one verse of the range), and the shipped quote is cut from that verse, never retyped.
    resonances, res_refused = _resonances(packs)
    links += resonances
    pstats["resonances"] = len(resonances)
    # ---- 4. Kashmir Śaivism ↔ Gītā: Abhinavagupta's Gītārthasaṅgraha -----------------------------------
    for kind, slug, label, desc in TEXT_HUBS:
        hid = f"canon:{kind}/{slug}"
        hubs[hid] = {"id": hid, "kind": kind, "label": label, "keys": [label], "origin": "curated",
                     "desc": desc, "packs": []}
        if "gita" in packs:
            units = packs["gita"]["spine"].units.get("bg", {})
            last = max(units, key=int)
            links.append({"s": hid, "p": "COMMENTS_ON", "t": "bg:1.1", "t_to": f"bg:{last}.{max(units[last], key=int)}",
                          "kind": "textual", "basis": "editorial", "status": "review",
                          "prov": [{"locus": "bg:1.1"}],
                          "cite": "Abhinavagupta, Gītārthasaṅgraha (comments on the Kashmir recension; verse "
                                  "numbering differs slightly from the vulgate)",
                          "why": "Abhinavagupta reads the Gītā through Trika (Pratyabhijñā) doctrine.",
                          "method": "curated"})
            hubs[hid]["packs"].append("gita")
        if "trika" in packs:
            for nid, n in packs["trika"]["nodes"].items():
                if n.kind == "concept" and any(hub_key(x) in {hub_key("pratyabhijñā"), hub_key("pratyabhijna")}
                                               for x in packs["trika"]["names"].get(nid, ())):
                    links.append({"s": hid, "p": "RELATED_TO", "t": nid, "kind": "textual", "basis": "editorial",
                                  "status": "review", "prov": [{"locus": _first_locus(n)}],
                                  "cite": "Abhinavagupta, Gītārthasaṅgraha",
                                  "why": "The commentary interprets the Gītā as Pratyabhijñā (recognition) doctrine.",
                                  "method": "curated"})
                    hubs[hid]["packs"].append("trika")
                    break
        for aid in TEXT_HUB_AUTHORS.get(hid, []):  # the author is the text hub's member in his own pack
            pid = aid.split(":", 1)[0]
            n = packs.get(pid, {}).get("nodes", {}).get(aid)
            if n is None:
                continue
            links.append({"s": aid, "p": "AUTHOR_OF", "t": hid, "kind": "hub", "basis": "editorial",
                          "status": "review", "prov": [{"locus": _first_locus(n)}],
                          "cite": f"{n.label}, {label} (standard attribution; the work names its author)",
                          "why": f"{n.label} composed the {label}; in this pack he is attested by his own "
                                 "signature verse.", "method": "curated"})
            hubs[hid]["packs"].append(pid)

    # ---- write ---------------------------------------------------------------------------------------
    links = _dedupe(links)
    hubs_out = sorted(hubs.values(), key=lambda h: h["id"])
    for h in hubs_out:
        mem = {lk["s"].split(":")[0] for lk in links if lk["t"] == h["id"]} | set(h["packs"])
        h["packs"] = sorted(mem)
    write_json(repo_root() / "bridges/ontology.json", BRIDGE_ONTOLOGY)
    write_json(repo_root() / "bridges/hubs.json", {"contract": "visvarupa.hubs/1", "hubs": hubs_out})
    write_json(repo_root() / "bridges/links.json", {"contract": "visvarupa.links/1", "links": links})
    kinds = Counter((lk["kind"], lk["p"]) for lk in links)
    # count by actual member nodes (as `validate bridges` and the web do); text hubs such as the
    # Gītārthasaṅgraha join packs through textual links instead and are not counted here
    member_packs: dict[str, set] = defaultdict(set)
    for lk in links:
        if lk["kind"] == "hub":
            member_packs[lk["t"]].add(lk["s"].split(":")[0])
    multi = [h for h in hubs_out if len(member_packs[h["id"]]) >= 2]
    return {"hubs": len(hubs_out), "hubs_spanning_2plus_packs": len(multi), "auto_hubs": stats["auto_hubs"],
            "auto_hubs_by": {k.split(":", 1)[1]: v for k, v in sorted(stats.items()) if k.startswith("auto_hubs:")},
            "links": len(links), "by_kind_predicate": {f"{k}:{p}": n for (k, p), n in sorted(kinds.items())},
            "upanishad_candidates": dict(cstats), "parallels": dict(pstats), "doctrinal_refused": refused,
            "resonances_refused": res_refused,
            "hub_status": dict(Counter(lk.get("status", "-") for lk in links if lk["kind"] == "hub")),
            "hub_packs": {h["id"]: h["packs"] for h in hubs_out if h["origin"] == "curated"}}


def _resonances(packs: dict) -> tuple[list[dict], list[str]]:
    """Curated doctrinal resonances → RESONATES_WITH links (refused: unresolved endpoint or a probe not in its verse)."""
    src = repo_root() / "bridges/textual/resonances.jsonl"
    if not src.exists():
        return [], []
    passages = _passage_text(RESONANCE_PACKS)
    by_corpus: dict[str, list[str]] = defaultdict(list)
    for loc in passages:
        by_corpus[parse_locus(loc).corpus].append(loc)

    def quote_in(start: str, end: str | None, probe: str) -> tuple[str, str] | None:
        a, z = parse_locus(start), parse_locus(end or start)
        for loc in sorted(by_corpus.get(a.corpus, []), key=lambda x: parse_locus(x).sort_key):
            if a.sort_key <= parse_locus(loc).sort_key <= z.sort_key:
                q = _verbatim(probe, passages[loc])
                if q:
                    return loc, q
        return None

    out, refused = [], []
    for r in read_jsonl(src):
        ends = [r[k] for k in ("s", "s_to", "t", "t_to") if r.get(k)]
        if not all(is_locus(x) and _resolves(x, packs) for x in ends):
            refused.append(f"{r['id']}: unresolved endpoint")
            continue
        prov = []
        ok = True
        for side in ("s", "t"):
            probe = r.get(f"{side}_probe")
            if not probe:
                prov.append({"locus": r[side]})
                continue
            hit = quote_in(r[side], r.get(f"{side}_to"), probe)
            if not hit:
                refused.append(f"{r['id']}: probe not verbatim in {r[side]}")
                ok = False
                break
            prov.append({"locus": hit[0], "quote": hit[1]})
        if not ok:
            continue
        lk = {"s": r["s"], "p": "RESONATES_WITH", "t": r["t"], "kind": "textual", "basis": "editorial",
              "status": "review", "prov": prov, "why": r["why"], "method": "curated-resonance",
              "props": {"relation": "doctrinal_resonance", "kind": "doctrinal", "id": r["id"],
                        **({"hubs": r["hubs"]} if r.get("hubs") else {})}}
        for k in ("s_to", "t_to"):
            if r.get(k):
                lk[k] = r[k]
        out.append(lk)
    return out, refused


def _passage_text(slugs: tuple[str, ...]) -> dict[str, str]:
    """locus → committed Sanskrit (IAST) of the named packs' passages."""
    out = {}
    for slug in slugs:
        for f in sorted((repo_root() / "packs" / slug / "corpus").glob("*/*.jsonl")):
            for r in read_jsonl(f):
                if r.get("sa"):
                    out[r["locus"]] = r["sa"]
    return out


_NORM_KEEP = re.compile(r"[a-zāīūṛṝḷḹṃḥṅñṭḍṇśṣ]")


def _verbatim(probe: str, text: str) -> str | None:
    """The verse's own words for a probe, matched spacing- and sandhi-neutrally (translit.sa_norm), expanded to
    whole words. The shipped quote is cut from the passage, never retyped; None when the probe is not there."""
    from .translit import sa_norm
    from .util import nfc

    if not text:
        return None
    src = nfc(text)
    pos, chars = [], []
    for i, ch in enumerate(src):
        c = ch.lower().replace("ṁ", "ṃ")
        if _NORM_KEEP.fullmatch(c):
            pos.append(i)
            chars.append(c)
    norm = sa_norm("".join(chars))  # same length: sa_norm only substitutes letters once non-letters are gone
    key = sa_norm(probe)
    at = norm.find(key) if len(norm) == len(chars) else -1
    if at < 0 or not key:
        return None
    a, z = pos[at], pos[at + len(key) - 1] + 1
    while a > 0 and not src[a - 1].isspace() and src[a - 1] not in "|।॥":
        a -= 1
    while z < len(src) and not src[z].isspace() and src[z] not in "|।॥":
        z += 1
    return src[a:z].strip(" ,;")


def _resolves(ref: str, packs: dict) -> bool:
    if is_locus(ref):
        try:
            c = parse_locus(ref).corpus
        except IdError:
            return False
        return any(c in P["corpora"] and P["spine"].has(str(parse_locus(ref).without_pada())) for P in packs.values())
    if is_entity(ref):
        pid = ref.split(":", 1)[0]
        return pid in packs and ref in packs[pid]["nodes"]
    return False


def _dedupe(links: list[dict]) -> list[dict]:
    seen, out = set(), []
    for lk in links:
        k = (lk["s"], lk["p"], lk["t"], lk.get("s_to"), lk.get("t_to"))
        if k in seen:
            continue
        seen.add(k)
        out.append(lk)
    return sorted(out, key=lambda lk: (lk["kind"], lk["p"], lk["s"], lk["t"]))


# ------------------------------------------------------------------------------------------------ validate
def validate_bridges(root: Path | None = None) -> tuple[list[dict], dict]:
    root = root or repo_root() / "bridges"
    packs = _packs()
    issues: list[dict] = []

    def err(code: str, msg: str, sev: str = "error") -> None:
        issues.append({"gate": "B", "severity": sev, "code": code, "msg": msg})

    hubs_doc = read_json(root / "hubs.json")
    links = read_json(root / "links.json")["links"]
    hub_ids = Counter(h["id"] for h in hubs_doc["hubs"])
    for h, c in hub_ids.items():
        if c > 1:
            err("dup-hub", f"{h} defined {c}×")
        if not re.match(r"^canon:[a-z_]+/[a-z0-9-]+$", h):
            err("hub-id", f"bad hub id {h}")
    seen = Counter()
    members = defaultdict(set)
    for i, lk in enumerate(links):
        p = lk.get("p")
        if p not in HUB_PREDICATES | TEXT_PREDICATES:
            err("predicate", f"link {i}: unknown predicate {p}")
        for end in ("s", "s_to", "t", "t_to"):
            ref = lk.get(end)
            if ref is None:
                continue
            if ref.startswith("canon:"):
                if ref not in hub_ids:
                    err("hub-missing", f"link {i}: {ref} not in hubs.json")
            elif not _resolves(ref, packs):
                err("unresolved", f"link {i}: {end}={ref} does not resolve to a node/verse in its pack")
        for a, b in (("s", "s_to"), ("t", "t_to")):
            if lk.get(b) and lk.get(a) and is_locus(lk[a]) and is_locus(lk[b]):
                if parse_locus(lk[a]).corpus != parse_locus(lk[b]).corpus or \
                        parse_locus(lk[b]).sort_key < parse_locus(lk[a]).sort_key:
                    err("range", f"link {i}: bad range {lk[a]}→{lk[b]}")
        for pr in lk.get("prov", []):
            if pr.get("locus") and not _resolves(pr["locus"], packs):
                err("prov", f"link {i}: prov locus {pr['locus']} not in any spine")
        if not lk.get("prov") and not lk.get("cite"):
            err("no-prov", f"link {i}: needs prov or cite")
        if p in HUB_PREDICATES:
            if not lk["t"].startswith("canon:"):
                err("pairwise", f"link {i}: {p} must target a hub (no pack↔pack identity links)")
            else:
                members[lk["t"]].add(lk["s"].split(":")[0])
        if lk.get("kind") == "textual" and is_locus(lk.get("s", "")) and is_locus(lk.get("t", "")):
            sp = next((pid for pid, P in packs.items() if parse_locus(lk["s"]).corpus in P["corpora"]), None)
            tp = next((pid for pid, P in packs.items() if parse_locus(lk["t"]).corpus in P["corpora"]), None)
            if sp == tp:
                err("same-pack", f"link {i}: textual bridge inside one pack ({sp})", "warn")
        seen[(lk["s"], p, lk["t"], lk.get("s_to"), lk.get("t_to"))] += 1
    for k, c in seen.items():
        if c > 1:
            err("dup-link", f"{k} appears {c}×")
    for h in hub_ids:
        n = len(members.get(h, set()) | {lk["s"].split(":")[0] for lk in links
                                          if lk["s"] == h for _ in [0]})
        if n == 0:
            err("hub-unused", f"{h} has no members", "warn")
    stats = {"hubs": len(hub_ids), "links": len(links),
             "hubs_2plus_packs": sum(1 for h in hub_ids if len(members.get(h, set())) >= 2),
             "by_predicate": dict(Counter(lk["p"] for lk in links)),
             "packs_connected": sorted({x for m in members.values() for x in m})}
    return issues, stats
