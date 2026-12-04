"""Sanskrit Wikisource ingest (pipeline/visvarupa/wikisource.py): page-shape parsing, strict alignment and the
invariants of every committed passage it wrote. No network. The fixture "verses" are synthetic syllable strings (not
scripture, so nothing is retyped) wrapped in the markup the real pages carry: {{header}}, a <poem> block, the bhāṣya
template with its own accented copy and numbers, counters like {२४}, topic lines, speaker lines and headings."""

from __future__ import annotations

from pathlib import Path

import pytest
from visvarupa import wikisource as ws
from visvarupa.ids import parse_locus
from visvarupa.translit import dev_to_iast

REPO = Path(__file__).resolve().parents[1]
_C = "कखगघचजटडतदनपबमयरलवशसह"
_V = ["", "ा", "ि", "ी", "ु", "े", "ो"]


def syl(i: int, n: int = 5) -> str:
    """A deterministic, distinct Devanāgarī word string for fixture verse i (meaningless syllables)."""
    return " ".join("".join(_C[(i * 7 + j * 3 + k) % len(_C)] + _V[(i + j + k) % len(_V)] for k in range(3))
                    for j in range(n))


def dnum(n: int) -> str:
    return str(n).translate(ws._TO_DEV)


# ------------------------------------------------------------------------------------------------ text helpers
UDATTA, ANUDATTA, TONE, CANDRABINDU_VIRAMA, PUA = chr(0x0951), chr(0x0952), chr(0x1CDA), chr(0xA8F3), chr(0xF15C)


def test_strip_svara_and_iast():
    plain = syl(1)
    accented = plain[:2] + UDATTA + plain[2:5] + ANUDATTA + plain[5:] + TONE
    assert ws.strip_svara(accented) == plain
    assert ws.iast(accented) == dev_to_iast(plain)
    assert not any(ch in ws.iast(accented) for ch in (UDATTA, ANUDATTA, chr(0x0331), chr(0x032D)))
    assert ws.strip_svara("म" + CANDRABINDU_VIRAMA) == "म" + CANDRABINDU_VIRAMA  # a nasal sign, not a svara


def test_similarity_and_residue():
    a = syl(3)
    assert ws.similarity(dev_to_iast(a), dev_to_iast(a)) == 1.0
    assert ws.similarity(dev_to_iast(a), dev_to_iast(syl(40))) < ws.MIN_SIM
    assert ws.residue(a) == ("", "", "")
    assert ws.residue(a + " {{x}}")[0] == "markup"
    assert ws.residue(a + " १२")[0] == "digits"
    assert ws.residue("आसी३त्") == ("", "", "")  # pluti, not a stray number
    assert ws.residue("महा" + CANDRABINDU_VIRAMA + "२ऽ आ") == ("", "", "")  # Vājasaneyi nasal numeral
    assert ws.residue(a + " [ " + syl(4) + " ]")[1].startswith("editorial")  # supplied text: verse withheld
    assert ws.residue(a + "(" + syl(5) + ")")[1].startswith("editorial")
    assert ws.residue(a + PUA)[1] == "private-use glyph"
    assert ws.residue(a + " !") == ("", "", "!")
    for garbled in (a[:4] + "." + a[4:], a + chr(0x012B) + syl(4), a + " =" + syl(5)[:2] + "९"):  # '.ङ्', Latin ī, '=…'
        assert ws.residue(garbled)[1].startswith("legacy"), garbled
    assert ws.residue("दिवे-दिवे") == ("", "", "")  # āmreḍita hyphen is text


def test_strip_apparatus_keeps_the_sanskrit():
    a, b = syl(1), syl(2)
    assert ws.strip_apparatus(f"{a} ।* {b}") == (f"{a} । {b}", ["asterisk"])
    assert ws.strip_apparatus(f"{a} (तु. {syl(3)} २.५०.१४) {b}") == (f"{a} {b}", ["paren"])
    assert ws.strip_apparatus(f"{a} {{K२१,१,६४}}") == (a, ["brace"])
    assert ws.strip_apparatus(f"{a} ({syl(3)}) {b}")[1] == []  # Sanskrit in parentheses is never cut out


def test_unit_of_title_and_header():
    assert ws.unit_of_title("rv", "ऋग्वेदः सूक्तं १०.१२९") == "10.129"
    assert ws.unit_of_title("av", "अथर्ववेदः/काण्डं १९/सूक्तम् ०५३") == "19.53"
    assert ws.unit_of_title("av", "अथर्ववेदः/अथर्ववेद: काण्डं १/सूक्तं १.०१") == "1.1"
    assert ws.unit_of_title("av", "अथर्ववेदः/काण्डं १/सूक्तं २.०१") is None  # kāṇḍa digits disagree
    assert ws.unit_of_title("av", "अथर्ववेदः/काण्डं १७") == "k17"
    assert ws.unit_of_title("yv", "शुक्लयजुर्वेदः/अध्यायः ०२") == "2"
    assert ws.unit_of_title("yv", "शुक्लयजुर्वेदः/ऋषिसूची") is None
    assert ws.header_unit("av", "{{header\n | section    = सूक्तं १७.१\n}}") == "17.1"
    assert ws.header_unit("yv", "{{header\n | section    = अध्यायः ०२\n}}") == "2"


# ------------------------------------------------------------------------------------------------ page shapes
def rv_page(n: int, accent_copy: bool = True) -> str:
    """Ṛgveda sūkta page shape: header, an image link, the saṃhitā <poem> (ॐ before the first ṛc), then the
    Sāyaṇa template with an accented copy, padapāṭha numbers and its own nested <poem>, then notes."""
    poem = "\n".join(f"{syl(i)} ।\n{syl(i + 50)} ॥{dnum(i)}॥" for i in range(1, n + 1))
    poem = "ॐ " + poem
    bhashya = "\n".join(f"{syl(i)[:4]}{UDATTA}{syl(i)[4:]} ॥ {dnum(i)}\n<poem>{syl(i + 9)} ॥{dnum(i)}॥</poem>"
                        for i in range(1, n + 1)) if accent_copy else ""
    return ("{{header\n | title = [[ऋग्वेदः]] - [[ऋग्वेदः मण्डल १|मण्डल १]]\n | section    = सूक्तं १.१\n"
            " | notes = दे. अग्निः।\n}}\n\n[[File:Agni.jpg|thumb|[[नारदपुराणम्|अग्निः]]]]\n"
            f"<poem><span style=\"font-size: 14pt; line-height:200%\">\n{poem}\n</span></poem>\n\n"
            f"{{{{सायणभाष्यम्|\n{bhashya}\n}}}}\n== ==\n{{{{टिप्पणी|<ref>x</ref>}}}}\n")


def test_rv_page_mantra_only():
    p = ws.parse_page("rv", rv_page(3), "1.1")
    assert [v.n for v in p.verses] == [1, 2, 3]
    assert {v.unit for v in p.verses} == {"1.1"}
    assert p.verses[0].dev == f"{syl(1)} । {syl(51)}"  # ॐ removed, lines joined, marker gone
    assert "om" in p.verses[0].flags
    assert p.verses[2].dev == f"{syl(3)} । {syl(53)}"
    assert all(UDATTA not in v.dev for v in p.verses)  # the bhāṣya's accented copy never leaks in
    assert ws.header_unit("rv", rv_page(1)) == "1.1"


def test_av_counters_concordance_and_trailing_lines():
    poem = (f"11.8(११.१०)\n[१] {syl(1)} ॥१॥\n{syl(2)} ।२॥ {{२४}}\n{syl(3)} ॥३॥ {{३}}\n____\nइति {syl(9)}")
    raw = f"{{{{header\n | section = सूक्तं ११.१०\n}}}}\n<poem><span>{poem}\n</span></poem>"
    p = ws.parse_page("av", raw, "11.10")
    assert [(v.n, v.dev) for v in p.verses] == [(1, syl(1)), (2, syl(2)), (3, syl(3))]  # '।२॥' is a marker too
    assert p.stats["counters_removed"] == 3 and p.stats["trailing_lines_dropped"] == 1
    assert p.concordance == ["11.8(११.१०)"]


def test_yv_numbered_mantras():
    poem = (f"अध्याय 2 \n{syl(30)} 2.1-2.28, {syl(31)} 2.29-2.34\n\n2.1 \n{syl(1)} । \n{syl(2)} ॥ \n\n"
            f"2.2 ( २-४)\n{syl(3)} ॥ \n{syl(32)} 2.3-2.5\n\n2.3 {{{syl(33)} काण्व1}}\n{syl(4)} ॥ ")
    raw = (f"{{{{header\n | section    = अध्यायः ०२\n}}}}\n<poem><span>{poem}</span></poem>\n"
           f"{{{{भाष्यम्(उवट-महीधर)|<poem>2.1\n{syl(40)} ॥</poem>}}}}")
    p = ws.parse_page("yv", raw, "2")
    assert [(v.unit, v.n) for v in p.verses] == [("2", 1), ("2", 2), ("2", 3)]
    assert p.verses[0].dev == f"{syl(1)} । {syl(2)}"
    assert p.verses[1].dev == syl(3)  # the topic line after the closing ॥ is dropped
    assert p.stats["lines_between_dropped"] == 3


def test_shiva_sutra_lines():
    raw = (f";    {syl(20)}\n\n== {syl(21)} ==\n\n{syl(1)} । १-१।\n\n{syl(2)} । १-२।\n\n== {syl(22)} ==\n\n"
           f"{syl(3)} । २-१।\n\nॐ तत् सत्\n\n== इमानि अपि पश्यतु ==\n*[[शिवसूत्रवार्तिका]]")
    p = ws.parse_page("ss", raw, None)
    assert [(v.unit, v.n, v.dev) for v in p.verses] == [("ss.1", 1, syl(1)), ("ss.1", 2, syl(2)),
                                                         ("ss.2", 1, syl(3))]


def test_pratyabhijna_sutra_paragraphs():
    raw = (f": {syl(20)} ॥ [१]\n\n: {syl(21)}\n: {syl(22)}\n\n: {syl(1)} ॥ १ ॥\n\n\n: {syl(23)}\n"
           f": {syl(24)} ॥ इति ।\n\n: {syl(2)}\n: {syl(3)}=\n: {syl(4)} ॥ २ ॥\n\n== स्रोत ==\n")
    p = ws.parse_page("ph", raw, None)
    assert [(v.unit, v.n) for v in p.verses] == [("ph", 1), ("ph", 2)]
    assert p.verses[0].dev == syl(1)
    assert p.verses[1].dev == f"{syl(2)} {syl(3)}{syl(4)}"  # '=' wrap mark joins without a space
    assert p.stats["wrap_joins"] == 1


def test_spanda_sections_restart_numbering():
    poem = (f"\nप्रथमो निःष्यन्दः\n\n{syl(1)} ।\n{syl(2)} ॥ १ ॥\n\n{syl(3)} ॥ २ ॥\n\n\n"
            f"द्वितीयो निःष्यन्दः\n\n{syl(4)} ॥ १ ।\n\n{syl(5)} ॥ २ ॥\n\n____\n{syl(6)}\n")
    p = ws.parse_page("sk", f"{{{{header\n | title = x\n}}}}\n<poem>{poem}</poem>\n[[वर्गः:शैवागमः]]", None)
    assert [(v.unit, v.n) for v in p.verses] == [("sk.1", 1), ("sk.1", 2), ("sk.2", 1), ("sk.2", 2)]
    assert p.stats["headings_dropped"] == 2 and p.stats["trailing_lines_dropped"] == 1


def test_vbt_speaker_lines_are_not_verse_text():
    poem = (f"\nश्री देव्युवाच ।\n\n{syl(1)} ।\n{syl(2)} ॥ १ ॥\n\n{syl(3)} ।\n\nभैरव उवाच ।\n\n{syl(4)} ॥ २ ॥\n"
            "-------\n")
    p = ws.parse_page("vbt", f"<poem>{poem}</poem>", None)
    assert [v.dev for v in p.verses] == [f"{syl(1)} । {syl(2)}", f"{syl(3)} । {syl(4)}"]
    assert p.verses[0].speaker == dev_to_iast("श्री देव्युवाच")
    assert p.verses[1].speaker == dev_to_iast("भैरव उवाच")
    assert p.stats["speaker_mid_verse"] == 1


# ------------------------------------------------------------------------------------------------ alignment
PAGE = {"title": "t", "pageid": 1, "revid": 2, "sha256": "x"}


def _verses(unit: str, nums: list[int], offset: int = 0) -> list[ws.Verse]:
    return [ws.Verse(unit, n, syl(n + offset)) for n in nums]


def _ref(corpus: str, unit: str, nums: list[int]) -> dict[str, str]:
    return {f"{corpus}:{unit}.{n}": dev_to_iast(syl(n)) for n in nums}


def test_align_exact_unit_ships_every_verse():
    r, recs = ws.align_unit("rv", "1.1", ["1", "2", "3"], [(PAGE, _verses("1.1", [1, 2, 3]))],
                            _ref("rv", "1.1", [1, 2, 3]))
    assert r.status == "aligned" and r.shipped == 3
    assert [x["locus"] for x in recs] == ["rv:1.1.1", "rv:1.1.2", "rv:1.1.3"]
    assert all(x["sa"] == dev_to_iast(ws.strip_svara(x["dev"])) for x in recs)
    assert recs[0]["quality"]["align"] == "number+text"


@pytest.mark.parametrize("nums", [[1, 2], [1, 2, 3, 4], [1, 3, 2], [1, 2, 2]])
def test_align_numbering_mismatch_withholds_the_unit(nums):
    r, recs = ws.align_unit("av", "7.5", ["1", "2", "3"], [(PAGE, _verses("7.5", nums))], None)
    assert r.status == "unaligned" and recs == [] and r.reason == "verse numbering differs from the spine"


def test_align_text_check_per_verse_and_per_unit():
    ref = _ref("ks", "vbt", [1, 2, 3, 4])
    vs = _verses("vbt", [1, 2, 3, 4])
    vs[3].dev = syl(77)  # verse 4 printed with other text (a different division)
    r, recs = ws.align_unit("ks", "vbt", ["1", "2", "3", "4"], [(PAGE, vs)], ref)
    assert r.status == "partial" and r.shipped == 3 and [b["locus"] for b in r.detail["withheld"]] == ["ks:vbt.4"]
    shifted = _verses("vbt", [1, 2, 3, 4], offset=1)  # same count, every text one verse off
    r, recs = ws.align_unit("ks", "vbt", ["1", "2", "3", "4"], [(PAGE, shifted)], ref)
    assert r.status == "unaligned" and recs == []


def test_align_ambiguous_missing_and_conflicting_pages():
    a, b = _verses("1.1", [1, 2]), _verses("1.1", [1, 2], offset=5)
    r, _ = ws.align_unit("av", "1.1", ["1", "2"], [(PAGE, a), ({**PAGE, "pageid": 9}, b)], None)
    assert r.status == "unaligned" and "ambiguous" in r.reason
    r, recs = ws.align_unit("av", "1.1", ["1", "2"], [(PAGE, a), ({**PAGE, "pageid": 9}, list(a))], None)
    assert r.status == "aligned" and len(recs) == 2  # two titles, identical text: not ambiguous
    r, _ = ws.align_unit("av", "17.1", ["1"], [], None)
    assert r.status == "missing"
    r, _ = ws.align_unit("av", "1.1", ["1", "2"], [({**PAGE, "conflict": "header names 1.2"}, [])], None)
    assert r.status == "unaligned"
    r, _ = ws.align_unit("av", "7.119", None, [(PAGE, a)], None)
    assert r.status == "unaligned" and r.reason == "unit not in the spine"


def test_align_markup_residue_withholds_the_unit():
    vs = _verses("1.2", [1, 2])
    vs[1].dev += " <ref>"
    r, recs = ws.align_unit("rv", "1.2", ["1", "2"], [(PAGE, vs)], None)
    assert r.status == "unaligned" and recs == []


def test_align_editorial_bracket_withholds_only_that_verse():
    vs = _verses("8", [1, 2, 3])
    vs[1].dev += f" [ {syl(9)} ]"
    r, recs = ws.align_unit("yv", "8", ["1", "2", "3"], [(PAGE, vs)], _ref("yv", "8", [1, 2, 3]))
    assert r.status == "partial" and [x["locus"] for x in recs] == ["yv:8.1", "yv:8.3"]
    assert r.detail["withheld"][0]["reason"].startswith("editorial")


# ------------------------------------------------------------------------------------------------ committed data
def _spine_index(slug: str) -> dict[str, set[str]]:
    from visvarupa.contract import load_pack

    pack = load_pack(REPO / "packs" / slug, with_passages=False)
    return {f"{cid}:{u.path}": u.verse_set() for cid, sp in pack.spines.items() for u in sp.units}


@pytest.mark.parametrize("slug", ["vedas", "kashmiri-shaivism"])
def test_shipped_passages_are_spine_verses_with_deterministic_iast(slug):
    recs = ws.shipped_passages(slug)
    if not recs:
        pytest.skip(f"no Wikisource passages committed for {slug}")
    spine = _spine_index(slug)
    seen = set()
    for r in recs:
        L = parse_locus(r["locus"])
        assert L.verse in spine.get(f"{L.corpus}:{L.unit}", set()), f"{r['locus']} is not a spine verse"
        assert r["locus"] not in seen
        seen.add(r["locus"])
        assert r["sa"] == dev_to_iast(ws.strip_svara(r["dev"])), r["locus"]
        assert r["quality"]["dev"] == "sa.wikisource"
        assert ws.residue(r["dev"])[:2] == ("", ""), r["locus"]


def test_g10_placeholder_check_spares_the_iast_word_todo():
    """'todo' is Sanskrit (todaḥ in sandhi); only an upper-case TODO marks a placeholder in a passage's IAST."""
    from visvarupa.gates import PLACEHOLDER_RE, SA_PLACEHOLDER_RE

    iast_line = f"{dev_to_iast(syl(1))} todo {dev_to_iast(syl(2))}"
    assert PLACEHOLDER_RE.search(iast_line)  # the English / label check is unchanged
    assert not SA_PLACEHOLDER_RE.search(iast_line)
    for marker in ("TODO", "TBD", "Lorem ipsum", "verse 12", "..."):
        assert SA_PLACEHOLDER_RE.search(marker), marker
