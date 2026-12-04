"""Phase 5: deterministic epic expansion helpers and cross-text hub keys. No network, no corpora."""

from collections import Counter

from visvarupa.bridges import _PAREN_GLOSS, _TATTVA, hub_key
from visvarupa.expand_itihasa import _classify, sk, stems


def test_skeleton_joins_iast_and_19th_century_english():
    pairs = [("bhīṣma", "Bhishma"), ("yudhiṣṭhira", "Yudhishthira"), ("dhṛtarāṣṭra", "Dhritarashtra"),
             ("vaiśampāyana", "Vaisampayana"), ("śikhaṇḍin", "Sikhandin"), ("ghaṭotkaca", "Ghatotkacha"),
             ("aśvatthāman", "Aswatthaman"), ("subala", "Suvala")]
    for iast, en in pairs:
        assert sk(iast) == sk(en), (iast, en, sk(iast), sk(en))
    assert sk("bhīṣma") != sk("bhīma")


def test_stems_recover_the_citation_form():
    assert "bhīṣma" in stems("bhīṣmeṇa")
    assert "kuntī" in stems("kuntīm")
    assert "aśvatthāman" in stems("aśvatthāmā")  # an-stem nominative
    assert "pāñcāla" in stems("pāñcālānām")


def test_kind_from_context_name_and_speech():
    assert _classify("Ganga", Counter({"river": 3, "banks": 1}), 0.0)[0] == "place"
    assert _classify("Ganga", Counter({"river": 3}), 0.0)[1] == "river"
    assert _classify("Drupada", Counter({"king": 4, "son": 2}), 0.0) == ("person", "human")
    assert _classify("Madhuvana", Counter(), 0.0) == ("place", "forest")  # the name says it
    assert _classify("Kurujangala", Counter(), 0.0) == ("place", "region")
    assert _classify("Panchalas", Counter(), 1.0) == ("group", None)
    assert _classify("Agnishtoma", Counter({"sacrifice": 3}), 0.0) == ("concept", "ritual")
    assert _classify("Nobody", Counter({"the": 9}), 0.0) == (None, None)  # unreadable → skipped, never guessed
    assert _classify("Nobody", Counter(), 0.0, speaker=True) == ("person", "human")  # "X uvāca"


def test_cross_text_hub_key_strips_glosses():
    def key(label: str) -> str:
        return hub_key(_PAREN_GLOSS.sub("", _TATTVA.sub("", label)).strip())

    assert key("prāṇa (breath)") == key("Prāṇa") == key("prana")
    assert key("Śakti Tattva (2)") == key("Śakti")


def test_new_pack_scaffold_is_contract_valid(tmp_path, monkeypatch):
    import visvarupa.newpack as np_mod
    from visvarupa.contract import load_pack

    (tmp_path / "packs").mkdir()
    monkeypatch.setattr(np_mod, "repo_root", lambda: tmp_path)
    res = np_mod.new_pack("arthashastra", "artha", "Kauṭilya's Arthaśāstra", levels=["adhikarana", "adhyaya", "sutra"])
    pack = load_pack(tmp_path / "packs" / "arthashastra", with_passages=False)
    assert res["created"] == "packs/arthashastra" and not pack.errors
    assert pack.manifest.id == "artha" and pack.manifest.corpora[0].levels == ["adhikarana", "adhyaya", "sutra"]
    try:
        np_mod.new_pack("arthashastra", "artha", "again")
        raise AssertionError("must refuse to overwrite an existing pack")
    except FileExistsError:
        pass
