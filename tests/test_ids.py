import pytest
from visvarupa.ids import IdError, is_entity, is_locus, make_locus, parse_entity, parse_locus


@pytest.mark.parametrize("s,corpus,path,pada", [
    ("mbh:6.24.47", "mbh", ("6", "24", "47"), ""),
    ("mbh:6.24.47ab", "mbh", ("6", "24", "47"), "ab"),
    ("vr:2.64.53", "vr", ("2", "64", "53"), ""),
    ("vr-ce:7.100.1", "vr-ce", ("7", "100", "1"), ""),
    ("rv:1.164.20", "rv", ("1", "164", "20"), ""),
    ("bg:2.47", "bg", ("2", "47"), ""),
    ("up:katha.1.2.19", "up", ("katha", "1", "2", "19"), ""),
    ("up:katha.0", "up", ("katha", "0"), ""),
    ("ks:ss.1.1", "ks", ("ss", "1", "1"), ""),
    ("ks:vbt.24", "ks", ("vbt", "24"), ""),
])
def test_locus_ok(s, corpus, path, pada):
    L = parse_locus(s)
    assert (L.corpus, L.path, L.pada) == (corpus, path, pada)
    assert str(L) == s


@pytest.mark.parametrize("s", ["mbh:06.024.047", "MBH:6.24.47", "mbh:", "mbh:6..24", "6.24.47", "mbh:6.24.x9",
                               "mbh:person/bhishma", "up:katha.ab"])
def test_locus_bad(s):
    with pytest.raises(IdError):
        parse_locus(s)


def test_locus_fields_and_order():
    L = parse_locus("mbh:6.24.47")
    assert L.as_fields() == {"corpus": "mbh", "book": "6", "chapter": "24", "verse": "47"}
    assert L.unit == "6.24" and L.verse == "47"
    assert parse_locus("mbh:6.9.1").sort_key < parse_locus("mbh:6.10.1").sort_key  # numeric, not lexical
    assert make_locus("mbh", 1, 2, 3) == "mbh:1.2.3"


def test_entity_ids():
    e = parse_entity("mbh:person/bhishma")
    assert (e.pack, e.kind, e.slug) == ("mbh", "person", "bhishma")
    assert is_entity("canon:concept/dharma") and not is_entity("mbh:6.24.47")
    assert is_locus("mbh:6.24.47") and not is_locus("mbh:person/bhishma")
    for bad in ("mbh:Person/bhishma", "mbh/person/bhishma", "m:person/x", "mbh:person/"):
        with pytest.raises(IdError):
            parse_entity(bad)
