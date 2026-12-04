from visvarupa.itihasa.tag import inflect, tok_norm
from visvarupa.translit import dev_to_iast, iso_to_iast, match_key, sa_norm, slugify


def test_iso_to_iast_bori_marks():
    assert iso_to_iast("śr̥ṇu tat pr̥thivīpate saṁjaya") == "śṛṇu tat pṛthivīpate saṃjaya"


def test_dev_to_iast():
    assert dev_to_iast("धर्मक्षेत्रे कुरुक्षेत्रे") == "dharmakṣetre kurukṣetre"


def test_slugify_readable():
    assert slugify("Yudhiṣṭhira") == "yudhishthira"
    assert slugify("Duḥśāsana") == "duhshasana"
    assert slugify("Kīcaka") == "kichaka"


def test_match_key_folds_spellings():
    assert match_key("Bhīṣma") == match_key("Bhishma")
    assert match_key("Kṛṣṇa") == match_key("Krishna")


def test_sa_norm_is_edition_agnostic():
    a = "māmakāḥ pāṇḍavāś caiva kim akurvata saṁjaya"
    b = "māmakāḥ pāṇḍavāścaiva kimakurvata sañjaya ||"
    assert sa_norm(a) == sa_norm(b)


def test_inflection_covers_cases_and_sandhi():
    f = inflect("Arjuna")
    for s in ("arjunaḥ", "arjuno", "arjunaś", "arjunam", "arjunaṃ", "arjunena", "arjunasya", "arjuna"):
        assert tok_norm(s) in f
    assert tok_norm("hanūmān") in inflect("Hanūmat")
    assert tok_norm("aśvatthāmā") in inflect("Aśvatthāman")
    assert tok_norm("sītāyāḥ") in inflect("Sītā")
    assert "brahmaṇā" not in inflect("Brahmā")  # neuter brahman must not be read as the god


def test_tagger_stopwords_block_common_words():
    from visvarupa.itihasa.tag import Matcher

    m = Matcher([{"id": "x:person/maya", "label": "Maya", "kind": "person", "aliases": []},
                 {"id": "x:lineage/kuru", "label": "Kuru", "kind": "lineage", "aliases": []},
                 {"id": "x:person/arjuna", "label": "Arjuna", "kind": "person", "aliases": []}])
    hits = {h["surface"] for h in m.match_tokens("mayā kuru arjunam arjunaḥ")}
    assert "mayā" not in hits and "kuru" not in hits
    assert {"arjunam", "arjunaḥ"} <= hits  # real names are never blocked


def test_new_ontology_predicates():
    from visvarupa.gates import core_ontology

    o = core_ontology()
    for p in ("LEGAL_FATHER_OF", "FOUNDS", "BESTOWS_RULE", "MANIFESTS_AS", "VIBHUTI_OF", "PROPHESIED_BY"):
        assert p in o["predicates"]
    assert "prophecy" in o["kinds"] and "prophecy" in o["predicates"]["FULFILLED_IN"]["domain"]
    assert o["predicates"]["LEGAL_FATHER_OF"]["inverse_functional"]
