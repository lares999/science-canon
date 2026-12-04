"""Script handling: ISO-15919 → IAST, Devanāgarī ↔ IAST, ASCII folding for ids and matching."""

from __future__ import annotations

import re
import unicodedata

from indic_transliteration import sanscript

from .util import nfc

# ISO-15919 marks used by the Smith/BORI electronic text → IAST
_ISO = [
    ("r̥̄", "ṝ"), ("R̥̄", "Ṝ"),
    ("l̥̄", "ḹ"), ("L̥̄", "Ḹ"),
    ("r̥", "ṛ"), ("R̥", "Ṛ"),
    ("l̥", "ḷ"), ("L̥", "Ḷ"),
    ("ṁ", "ṃ"), ("Ṁ", "Ṃ"),
]


def iso_to_iast(s: str) -> str:
    s = unicodedata.normalize("NFD", s)
    s = unicodedata.normalize("NFC", s)  # recompose ā etc.; r̥ stays decomposed (no precomposed form)
    for a, b in _ISO:
        s = s.replace(unicodedata.normalize("NFC", a), b)
    return nfc(s)


def dev_to_iast(s: str) -> str:
    out = sanscript.transliterate(nfc(s), sanscript.DEVANAGARI, sanscript.IAST)
    return nfc(out.replace("ṁ", "ṃ"))


def iast_to_dev(s: str) -> str:
    return nfc(sanscript.transliterate(nfc(s), sanscript.IAST, sanscript.DEVANAGARI))


# --- ASCII folds -----------------------------------------------------------------------------------
# "readable" fold for slugs / English matching: ṣ,ś→sh  ṛ→ri  c→ch
_READABLE = [
    ("ṝ", "ri"), ("ṛ", "ri"), ("ḹ", "li"), ("ḷ", "li"),
    ("ś", "sh"), ("ṣ", "sh"), ("ṃ", "m"), ("ṁ", "m"), ("ḥ", "h"),
    ("ṅ", "n"), ("ñ", "n"), ("ṇ", "n"), ("ṭ", "t"), ("ḍ", "d"),
    ("ā", "a"), ("ī", "i"), ("ū", "u"),
]


def readable_fold(s: str) -> str:
    s = nfc(s).lower()
    for a, b in _READABLE:
        s = s.replace(a, b)
    s = re.sub(r"c(?!h)", "ch", s)
    s = unicodedata.normalize("NFKD", s)
    return "".join(ch for ch in s if not unicodedata.combining(ch))


def slugify(s: str) -> str:
    s = readable_fold(s)
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return re.sub(r"-{2,}", "-", s) or "x"


def match_key(s: str) -> str:
    """Aggressive key used to compare names across spellings (Bhīṣma/Bhishma/bhiSma → bhisma)."""
    s = nfc(s).lower()
    for a, b in (("ṛ", "r"), ("ṝ", "r"), ("ś", "s"), ("ṣ", "s"), ("sh", "s"), ("ri", "r"),
                 ("ch", "c"), ("ṃ", "m"), ("ṁ", "m"), ("ḥ", ""), ("aa", "a"), ("ee", "i"), ("oo", "u")):
        s = s.replace(a, b)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]", "", s)


_NASAL_BEFORE_CONS = re.compile(r"[ṅñṇnm](?=[kgcjṭḍtdpbśṣsh])")
_NON_LETTER = re.compile(r"[^a-zāīūṛṝḷḹṃḥṅñṭḍṇśṣ]")


def sa_norm(s: str) -> str:
    """Edition-agnostic Sanskrit match key: lower IAST, no spaces/punctuation/avagraha; anusvāra, word-final m
    and homorganic nasals before a consonant all collapse to m (sandhi-neutral, so a quote ending in '…avyayam'
    still matches a source that continues '…avyayam anuttamam').
    'pāṇḍavāś caiva kim akurvata saṁjaya' ≈ 'pāṇḍavāścaiva kimakurvata sañjaya'."""
    s = nfc(s).lower().replace("ṁ", "ṃ")
    s = _NON_LETTER.sub("", s)
    s = _NASAL_BEFORE_CONS.sub("m", s)
    return s.replace("ṃ", "m")


def english_variants(iast: str) -> set[str]:
    """Plausible 19th-c. Indian-English spellings of an IAST name (Ganguli/Dutt style)."""
    base = nfc(iast)
    out = set()
    for sh_s in ("s", "sh"):  # Ganguli: Vaisampayana (ś→s) but Bhishma (ṣ→sh)
        t = base.lower()
        t = t.replace("ś", sh_s).replace("ṣ", "sh")
        for a, b in (("ṝ", "ri"), ("ṛ", "ri"), ("ṃ", "m"), ("ṁ", "m"), ("ḥ", "h"), ("ṅ", "n"), ("ñ", "n"),
                     ("ṇ", "n"), ("ṭ", "t"), ("ḍ", "d"), ("ā", "a"), ("ī", "i"), ("ū", "u")):
            t = t.replace(a, b)
        t = re.sub(r"c(?!h)", "ch", t)
        out.add(t)
        out.add(t.replace("ḥ", ""))
    return {o for o in out if o}
