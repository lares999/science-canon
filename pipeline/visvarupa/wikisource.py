"""Sanskrit Wikisource → verse passages for packs whose primary e-texts may not be redistributed.

The Vedic Saṃhitās (`vedas`: rv, av, yv) and the Trika texts (`kashmiri-shaivism`: ks) were imported with loci only:
their spines come from GRETIL-derived builds (VedaGraph, Trikakosh) that are reference-only. Sanskrit Wikisource
carries CC BY-SA 4.0 transcriptions of the same public-domain texts (the licence the Upaniṣads, Aṣṭāvakra Gītā, Devī
Māhātmya and Yoga Sūtras packs already ship), so their Devanāgarī can ship wherever it aligns *exactly* to the spine.

`visvarupa fetch-wikisource vedas|trika`   (network; resumable)
    Discovers the pages (non-redirect titles listed by prefix, or fixed titles) and stores each page's wikitext in
    data/raw/wikisource/<text>/<unit>.wiki (gitignored), with FETCH.json: title, pageid, revid (= oldid), sha256 and
    fetch date per page. Polite: descriptive User-Agent without personal data, ≤ 50 titles per request, a pause between
    requests, maxlag, Retry-After honoured. A page already on disk with its recorded sha256 is never fetched again.

`visvarupa ingest-wikisource vedas|trika`  (offline; deterministic – re-running it is byte-identical)
    1. Mantra text only: `<poem>` blocks outside every template (the {{header}}, the Sāyaṇa / Uvaṭa-Mahīdhara bhāṣya
       and the {{टिप्पणी}} notes are templates), or for the two prose pages the sūtra lines / paragraphs themselves.
       Markup, headings, speaker lines (kept as `props.speaker_raw`), counters like {२४} and trailing colophons are
       removed by code; the Sanskrit between them is never touched.
    2. Strict alignment: a unit ships only if the page names the same unit as the spine (title and {{header}}
       section agree) and its verse numbers, in order, equal the spine unit's verses. Any other unit is withheld and
       reported (pack TODO_REPAIR.json + corpus/<corpus>.wikisource.jsonl), never renumbered or guessed.
    3. Text check (on by default): each verse's letter stream is compared with the spine's own edition at the same
       locus (VedaGraph's unaccented saṃhitā text; Trikakosh's Devanāgarī plus, for a unit the pinned GRETIL e-text
       numbers exactly as the spine does, that e-text; all read in place, strictly read-only, never shipped). A
       verse below MIN_SIM is withheld; a unit where most verses fail is withheld whole. Editorial brackets
       (supplied text, variants) and legacy-font residue withhold their verse; markup or stray numbers (a parse
       failure) withhold the unit.
    4. Passages: `dev` = the Wikisource Devanāgarī (NFC; any svara marks stay), `sa` = translit.dev_to_iast(
       strip_svara(dev)). Written to packs/<slug>/corpus/<corpus>/<book>.jsonl (book = first locus segment).
    5. Manifest: one Sanskrit Wikisource source per text (primary-text, redistribute: true); the GRETIL e-texts stay
       as non-redistributed references of the spine (role `reference`); corpus `passages` + coverage summary.
"""

from __future__ import annotations

import datetime as dt
import html
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from rapidfuzz import fuzz

from .ids import parse_locus
from .translit import dev_to_iast, sa_norm
from .util import log, nfc, read_json, read_jsonl, repo_root, sha256_bytes, write_json, write_jsonl

API = "https://sa.wikisource.org/w/api.php"
SITE = "https://sa.wikisource.org"
UA = "visvarupa-wikisource/0.1 (open-source knowledge-graph pipeline; polite batch reader)"
LICENCE = "CC BY-SA 4.0 (Wikisource transcription); underlying text public domain"
BATCH = 50  # titles per API request (the MediaWiki limit for ordinary clients)
PAUSE = 1.5  # seconds between API requests
# letter-stream similarity (0–1) a verse needs against the spine's edition at the same locus. Measured on the fetched
# pages: every verse of an agreeing unit scores ≥ 0.85 (Ṛgveda: all 10,552 ≥ 0.9); an extra or missing half-verse
# (a different verse division) scores ≤ 0.84, a verse shifted by one number 0.3–0.6.
MIN_SIM = 0.85
CONTRACT = "visvarupa.wikisource/1"

_TO_DEV = str.maketrans("0123456789", "०१२३४५६७८९")
_TO_ASC = str.maketrans("०१२३४५६७८९", "0123456789")
_N = r"([0-9०-९]+)"


@dataclass(frozen=True)
class Text:
    key: str  # data/raw/wikisource/<key>/
    group: str  # vedas | trika
    slug: str  # pack folder
    corpus: str
    src: str  # manifest source id
    title: str  # manifest source title
    root: str  # the Wikisource page that heads the text (source url)
    prefix: str = ""  # list=allpages prefix (multi-page texts)
    units: tuple[str, ...] = ()  # spine units a single-page text covers (ks)


# titles stay short: every source is listed in the pack's compiled first-load manifest (6 KB gz budget)
TEXTS: dict[str, Text] = {t.key: t for t in (
    Text("rv", "vedas", "vedas", "rv", "src:wikisource-sa-rv", "Ṛgveda-Saṃhitā, sūkta pages (Sanskrit Wikisource)",
         "ऋग्वेदः", prefix="ऋग्वेदः सूक्तं "),
    Text("av", "vedas", "vedas", "av", "src:wikisource-sa-avs",
         "Atharvaveda-Saṃhitā (Śaunaka), sūkta pages (Sanskrit Wikisource)", "अथर्ववेदः", prefix="अथर्ववेदः/"),
    Text("yv", "vedas", "vedas", "yv", "src:wikisource-sa-vsm",
         "Vājasaneyi-Saṃhitā (Mādhyandina), adhyāya pages (Sanskrit Wikisource)", "शुक्लयजुर्वेदः",
         prefix="शुक्लयजुर्वेदः/अध्यायः "),
    Text("ph", "trika", "kashmiri-shaivism", "ks", "src:wikisource-sa-ph",
         "Pratyabhijñāhṛdayam, sūtras (Sanskrit Wikisource)", "प्रत्यभिज्ञाहृदयम्", units=("ph",)),
    Text("ss", "trika", "kashmiri-shaivism", "ks", "src:wikisource-sa-ss", "Śiva Sūtras (Sanskrit Wikisource)",
         "शिवसूत्र", units=("ss.1", "ss.2", "ss.3")),
    Text("sk", "trika", "kashmiri-shaivism", "ks", "src:wikisource-sa-sk", "Spanda Kārikās (Sanskrit Wikisource)",
         "स्पन्दकारिका", units=("sk.1", "sk.2", "sk.3", "sk.4")),
    Text("vbt", "trika", "kashmiri-shaivism", "ks", "src:wikisource-sa-vbt",
         "Vijñāna Bhairava Tantra (Sanskrit Wikisource)", "विज्ञानभैरवम्", units=("vbt",)),
    Text("bs", "trika", "kashmiri-shaivism", "ks", "src:wikisource-sa-bs", "Bhairava Stava (Sanskrit Wikisource)",
         "भैरवस्तवम्", units=("bs",)),
)}
GROUPS = {"vedas": ("rv", "av", "yv"), "trika": ("ph", "ss", "sk", "vbt", "bs")}
# the GRETIL e-texts the spines were built from: reference-only, kept as the spine's edition (never shipped)
REFERENCE_SOURCES = {"vedas": ("src:gretil-rv-aufrecht", "src:gretil-avs"),
                     "trika": ("src:etext-ph", "src:etext-ss", "src:etext-sk", "src:etext-vbt", "src:etext-bs")}

# page title → spine unit
_TITLE_RE = {
    "rv": re.compile(rf"^ऋग्वेदः सूक्तं {_N}\.{_N}$"),
    "av": re.compile(rf"^अथर्ववेदः/(?:अथर्ववेद: )?काण्ड(?:ं|म्) {_N}/ ?(?:सूक्त(?:ं|म्)? )?(?:{_N}\.)?{_N}$"),
    "yv": re.compile(rf"^शुक्लयजुर्वेदः/अध्यायः {_N}$"),
}
_AV_KANDA_RE = re.compile(rf"^अथर्ववेदः/(?:अथर्ववेद: )?काण्ड(?:ं|म्) {_N}$")  # index pages; 17.1 lives on one
_HEADER_SECTION = {
    "rv": re.compile(rf"सूक्तं\s*{_N}\s*\.\s*{_N}"),
    "av": re.compile(rf"सूक्तं\s*{_N}\s*\.\s*{_N}"),
    "yv": re.compile(rf"अध्यायः\s*{_N}"),
}


def _int(s: str) -> int:
    return int(s.translate(_TO_ASC))


def unit_of_title(key: str, title: str) -> str | None:
    if key == "av":
        m = _TITLE_RE["av"].match(title)
        if m:
            if m[2] and _int(m[2]) != _int(m[1]):
                return None
            return f"{_int(m[1])}.{_int(m[3])}"
        m = _AV_KANDA_RE.match(title)
        return f"k{_int(m[1])}" if m else None
    rx = _TITLE_RE.get(key)
    m = rx.match(title) if rx else None
    if not m:
        return None
    return ".".join(str(_int(g)) for g in m.groups())


def header_unit(key: str, raw: str) -> str | None:
    """The unit the page's {{header}} `section` names (rv/av: 'सूक्तं १.१', yv: 'अध्यायः ०२'), else None."""
    m = re.search(r"\|\s*section\s*=([^\n|}]*)", raw)
    rx = _HEADER_SECTION.get(key)
    if not m or not rx:
        return None
    h = rx.search(m[1])
    return ".".join(str(_int(g)) for g in h.groups()) if h else None


# ------------------------------------------------------------------------------------------------ text helpers
def _cls(*ranges: tuple[int, int]) -> str:
    """A regex character class from code-point ranges (kept as numbers: no invisible characters in the source)."""
    return "[" + "".join(re.escape(chr(a)) + ("-" + re.escape(chr(b)) if b != a else "") for a, b in ranges) + "]"


# udātta, anudātta, grave, acute · Vedic tone marks · tiryak · candra above · atikrama, ring tones · Sāmavedic
# combining digits / letters / avagraha
_SVARA = re.compile(_cls((0x0951, 0x0954), (0x1CD0, 0x1CE8), (0x1CED, 0x1CED), (0x1CF4, 0x1CF4),
                         (0x1CF7, 0x1CF9), (0xA8E0, 0xA8F1)))


def strip_svara(dev: str) -> str:
    """Remove Vedic svara (accent / chant-notation) marks so IAST comes out clean: udātta ॑, anudātta ॒, the
    Devanāgarī grave/acute accents, the Vedic tone marks (U+1CD0–1CE8, tiryak, candra/ring tones) and the Sāmavedic
    combining digits and letters (U+A8E0–A8F1). Letters and nasal signs (ꣳ, ँ, ं) are kept."""
    return nfc(_SVARA.sub("", nfc(dev)))


def iast(dev: str) -> str:
    """The `sa` of a shipped passage: deterministic IAST of the svara-free Devanāgarī (never retyped)."""
    return dev_to_iast(strip_svara(dev))


def _key(iast_text: str) -> str:
    """Edition-agnostic letter stream for the text check (ḻ/ḷ are the same Vedic ḷa; pluti digits dropped)."""
    return sa_norm(iast_text.replace("ḻ", "ḷ").replace("Ḻ", "ḷ"))


def similarity(a_iast: str, b_iast: str) -> float:
    a, b = _key(a_iast), _key(b_iast)
    if not a or not b:
        return 0.0
    return round(fuzz.ratio(a, b) / 100, 3)


# Devanāgarī, Vedic extensions, Devanāgarī extended, ZWNJ/ZWJ, whitespace and the hyphen of āmreḍita compounds
# (दिवे-दिवे) – everything else in a verse is residue
_DEVA_OK = re.compile(_cls((0x0900, 0x097F), (0x1CD0, 0x1CFF), (0xA8E0, 0xA8FF), (0x200C, 0x200D)) + r"|\s|-")
_PUA = re.compile(_cls((0xE000, 0xF8FF)))  # private-use glyphs: legacy-font residue whose letter is unknown
_MARKUP = re.compile(r"[{}<>|*#_~^\\]|https?:|&[a-z]+;")
_EDITORIAL = re.compile(r"[\[\]()]")
# legacy-font / mixed-script residue inside a verse – its letters cannot be recovered by code: '=' sequences
# ('तत्त्वतो =ब्९ अं'), a dot inside a word ('ब्रह्मा.ङ्दगोचरम्' for -ण्ड-), Latin letters ('ऽīडितः' for ऽईडितः)
_DEVA_LETTER = _cls((0x0900, 0x097F))
_LATIN = _cls((0x41, 0x5A), (0x61, 0x7A), (0xC0, 0x24F), (0x1E00, 0x1EFF))
_GARBLE = re.compile(f"=|{_LATIN}|(?<={_DEVA_LETTER})" + r"\." + f"(?={_DEVA_LETTER})")
# a digit that is Vedic notation, not a number: pluti after a vowel (आसी३त्, ओ3ं) and the Vājasaneyi nasal
# numerals after an anusvāra / anunāsika sign or a final n (महाꣳ२ऽ, वनस्पतीꣳ१, देवाꣳ २ऽ, शत्रूꣳन्२)
_NASAL = _cls((0x0901, 0x0902), (0xA8F2, 0xA8F7))
_VEDIC_DIGIT = re.compile("(?:(?<=" + _cls((0x0900, 0x0903), (0x0905, 0x0914), (0x093E, 0x094C), (0xA8F2, 0xA8F7))
                          + f")|(?<={_NASAL} )|(?<=न्))[१२३123](?![०-९0-9])")


def residue(dev: str) -> tuple[str, str, str]:
    """(unit_fatal, verse_fatal, stray) for a parsed verse:
    * unit_fatal – wiki/HTML markup or a number left in the text: a parse failure, so the whole unit is withheld;
    * verse_fatal – an editor's bracket or parenthesis that is not a plain note (supplied text, an expansion of an
      abbreviated mantra or a variant: only a human can say whether it is the saṃhitā's text), or legacy-font
      residue (‘=ब्९’, private-use glyphs) whose letters cannot be read back: that verse is withheld;
    * stray – other non-Devanāgarī characters the transcription prints (‘$’, ‘!’): shipped verbatim and flagged."""
    if _MARKUP.search(dev):
        return "markup", "", ""
    if _EDITORIAL.search(dev):
        return "", "editorial bracket (supplied text, expansion or variant)", ""
    if _GARBLE.search(dev):
        return "", "legacy-font or mixed-script residue", ""
    plain = _VEDIC_DIGIT.sub("", dev)
    if re.search(r"[०-९0-9]", plain):
        return "digits", "", ""
    if _PUA.search(plain):
        return "", "private-use glyph", ""
    return "", "", "".join(sorted({ch for ch in plain if not _DEVA_OK.match(ch)}))


# editorial apparatus printed inside the mantra lines that is demonstrably not Sanskrit text: a parenthetical holding
# a number or an abbreviation (a cross-reference or a range: ‘(तु. ब्रह्मपुराणम् २.५०.१४)’, ‘(अ.वे. 7.12.16)’,
# ‘( ४४-४८)’), a brace note (‘{ईशावा.उप. काण्व1}’, ‘{K२१,१,६४}’) and the asterisk mark. Any other bracket stays and
# withholds its verse (see `residue`).
_COUNTER = re.compile(r"\{\s*[0-9०-९]+\s*\}|\[\s*[0-9०-९]+\s*\]")  # decade / paryāya counters: {२४}, [१]
_APPARATUS = (("paren", re.compile(r"\([^()\n]*[0-9०-९.][^()\n]*\)")), ("brace", re.compile(r"\{[^{}\n]*\}")),
              ("asterisk", re.compile(r"\*")))
_APPARATUS_NOTE = {"paren": "editorial ( … ) cross-reference removed", "brace": "editorial { … } note removed",
                   "asterisk": "editorial * mark removed"}


def strip_apparatus(line: str) -> tuple[str, list[str]]:
    """→ (line without editorial apparatus, kinds removed). Only the apparatus goes; the Sanskrit is untouched."""
    kinds = []
    for kind, rx in _APPARATUS:
        line, n = rx.subn(" ", line)
        if n:
            kinds.append(kind)
    return re.sub(r"\s+", " ", line).strip(), kinds


# ------------------------------------------------------------------------------------------------ wikitext
def _outside_templates(raw: str) -> str:
    """The page text at template depth 0 (every {{…}}, nested or not, removed: header, bhāṣya, notes, {{gap}})."""
    out, depth, i, n = [], 0, 0, len(raw)
    while i < n:
        two = raw[i:i + 2]
        if two == "{{":
            depth += 1
            i += 2
            continue
        if two == "}}":
            depth = max(0, depth - 1)
            i += 2
            continue
        if depth == 0:
            out.append(raw[i])
        i += 1
    return "".join(out)


def _demarkup(s: str) -> str:
    """Inline markup → plain text. Only markup goes; the text between it is never touched."""
    s = re.sub(r"<ref[^>]*/>", "", s)
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.DOTALL)
    s = re.sub(r"\[\[(?:File|Image|चित्रम्|वर्गः|Category):[^\]]*(?:\]\][^\[\]]*)*?\]\]", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", s)
    s = re.sub(r"\[https?://[^\]]*\]", "", s)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.IGNORECASE)
    s = re.sub(r"</?[A-Za-z][^>]*>", "", s)
    s = s.replace("'''", "").replace("''", "")
    return html.unescape(s)


def poem_blocks(raw: str) -> list[str]:
    """The `<poem>` bodies outside every template, in page order, markup removed."""
    body = _outside_templates(re.sub(r"<!--.*?-->", "", raw, flags=re.DOTALL))
    return [_demarkup(m[1]) for m in re.finditer(r"<poem[^>]*>(.*?)</poem>", body, flags=re.DOTALL)]


def page_text(raw: str) -> str:
    """The whole page outside templates, markup removed (pages without <poem>: Śiva Sūtras, Pratyabhijñāhṛdayam)."""
    return _demarkup(_outside_templates(re.sub(r"<!--.*?-->", "", raw, flags=re.DOTALL)))


# ------------------------------------------------------------------------------------------------ parsing
@dataclass
class Verse:
    unit: str  # spine unit (rv '1.1', av '19.53', yv '2', ks 'ss.1')
    n: int  # the number the page prints
    dev: str
    speaker: str | None = None  # verbatim IAST of a speaker line removed from this verse ('bhairava uvāca')
    flags: dict[str, str] = field(default_factory=dict)


@dataclass
class Parsed:
    verses: list[Verse]
    stats: Counter = field(default_factory=Counter)
    concordance: list[str] = field(default_factory=list)  # concordance lines the page prints ('11.8(११.१०)')


def _flag_apparatus(v: Verse, kinds: list[str]) -> None:
    for k in kinds:
        v.flags[f"apparatus-{k}"] = _APPARATUS_NOTE[k]


# ॥१॥ · ॥ १ ॥ · ।। १ ।। · ॥ १ । · and a marker whose first fence lost a stroke: ।११॥ (one side must be double)
_MARK = re.compile(r"(?:॥|।।|\|\|)\s*([0-9०-९]+)\s*(?:॥|।।|\|\||।(?!।))|।\s*([0-9०-९]+)\s*(?:॥|।।|\|\|)")
_NOISE = re.compile(r"^[\s\-_–—=*.·।॥]*$")
_NUMLINE = re.compile(r"^\s*[0-9०-९]+(?:\s*\.\s*[0-9०-९]+)*\s*$")
# a page's own concordance line: '11.8(११.१०)' = this edition's 11.10 is 11.8 in the other numbering
_CONCORDANCE = re.compile(r"^\s*[0-9०-९]+(?:\.[0-9०-९]+)+\s*\(\s*[0-9०-९]+(?:\.[0-9०-९]+)+\s*\)\s*$")
# 'भैरव उवाच ।', 'श्री देवी उवाच ।' and the fused 'श्री देव्युवाच ।' (vowel sign ु, not the letter उ)
_SPEAKER = re.compile(r"^(?:श्री\s*)?(?:[ऀ-ॿ]+\s+){0,2}[ऀ-ॿ]*"
                      r"(?:उवाच|ुवाच|ोवाच|ौवाच|ऊचुः|ूचुः|ऊचतुः|ूचतुः)\s*[।॥]?\s*$")
_HEADING = re.compile(r"^\S+\s+(?:निःष्यन्दः|निष्यन्दः|उन्मेषः)\s*$")


def _clean_line(t: str) -> str:
    return re.sub(r"\s+", " ", t).strip()  # \s covers NBSP


def _join(lines: list[str]) -> str:
    return nfc(re.sub(r"\s+", " ", " ".join(lines)).strip(" ।"))


def parse_marked(blocks: list[str], unit: str | None, st: Counter, sections: bool = False,
                 strip_om: bool = False, speakers: bool = False, concordance: list[str] | None = None) -> list[Verse]:
    """Verse text closed by a numbered marker (॥१॥ · ॥ १ ॥ · ।। १ ।। · ॥ १ । · ।११॥). Lines since the previous marker
    form the verse; headings / dashes / bare numbers / counters are dropped, editorial apparatus is cut out of the
    line (flagged on the verse), text after the last marker (colophons, signatures) is dropped. `speakers`: a
    'X उवाच ।' line opens a turn (kept as the verse's `speaker`, not its text). `sections`: the numbering restarting
    at 1 opens the next section (Spanda Kārikā niḥṣyandas) → '<unit>.<i>'."""
    out: list[Verse] = []
    text = "\n".join(blocks)
    text, n_counter = _COUNTER.subn("", text)
    st["counters_removed"] += n_counter
    pos, section = 0, 1
    speaker: str | None = None
    for m in _MARK.finditer(text):
        seg = text[pos:m.start()]
        pos = m.end()
        lines: list[str] = []
        removed: list[str] = []
        for line in seg.splitlines():
            t = _clean_line(line)
            if not t or _NOISE.match(t):
                continue
            if _CONCORDANCE.match(t):
                st["concordance_lines"] += 1
                if concordance is not None:
                    concordance.append(t.replace(" ", ""))
                continue
            if _NUMLINE.match(t):
                st["number_lines_dropped"] += 1
                continue
            if speakers and _SPEAKER.match(t):
                speaker = dev_to_iast(t.rstrip(" ।॥")).strip()
                st["speaker_lines"] += 1
                if lines:
                    st["speaker_mid_verse"] += 1
                continue
            if _HEADING.match(t):
                st["headings_dropped"] += 1
                continue
            t, kinds = strip_apparatus(t)
            removed += kinds
            st.update(f"apparatus_{k}" for k in kinds)
            if t and not _NOISE.match(t):
                lines.append(t)
        n = _int(m[1] or m[2])
        if not lines:
            st["empty_verses"] += 1
            continue
        if sections and n == 1 and out:
            section += 1
        v = Verse(f"{unit}.{section}" if sections else (unit or ""), n, _join(lines), speaker)
        _flag_apparatus(v, removed)
        if strip_om and not out and v.dev.startswith("ॐ "):
            v.dev, v.flags["om"] = v.dev[2:].strip(), "leading ॐ (invocation, not part of the mantra) removed"
            st["om_removed"] += 1
        speaker = None
        out.append(v)
    tail = [t for t in (_clean_line(x) for x in text[pos:].splitlines()) if t and not _NOISE.match(t)]
    st["trailing_lines_dropped"] += len(tail)
    return out


_YV_NUM = re.compile(r"^\s*([0-9०-९]+)\s*\.\s*([0-9०-९]+)\s*$")


def parse_numbered(blocks: list[str], st: Counter) -> list[Verse]:
    """Vājasaneyi pages: a line 'a.m' opens mantra a.m; its text runs to the first line closed by ॥. Lines before the
    first number (adhyāya title, topic index) and between a closed mantra and the next number are dropped."""
    out: list[Verse] = []
    cur: Verse | None = None
    buf: list[str] = []
    closed = True

    def flush() -> None:
        if cur is not None:
            if not buf:
                st["empty_verses"] += 1
                return
            if not closed:
                cur.flags["open"] = "no closing ॥ before the next mantra number"
                st["unclosed"] += 1
            cur.dev = _join(buf).rstrip(" ॥")
            out.append(cur)

    for line in "\n".join(blocks).splitlines():
        t, kinds = strip_apparatus(_COUNTER.sub(" ", _clean_line(line)))
        if not t:
            continue
        m = _YV_NUM.match(t)  # a number line may carry a note: '3.44 ( ४४-४८)', '40.1 {ईशावा.उप. काण्व1}'
        if m:
            flush()
            cur, buf, closed = Verse(str(_int(m[1])), _int(m[2]), ""), [], False
            continue
        if cur is None or closed:
            st["lines_between_dropped"] += 1
            if t.endswith(("।", "॥")):
                st["lines_between_dropped_daNDa"] += 1
            continue
        buf.append(t)
        _flag_apparatus(cur, kinds)
        st.update(f"apparatus_{k}" for k in kinds)
        if t.endswith("॥"):
            closed = True
    flush()
    return out


_SS_LINE = re.compile(r"^(?P<t>.+?)\s*।\s*(?P<u>[0-9०-९]+)\s*-\s*(?P<n>[0-9०-९]+)\s*।\s*$")


def parse_sutra_lines(text: str, unit: str, st: Counter) -> list[Verse]:
    """Śiva Sūtras: one sūtra per line, 'चैतन्यमात्मा । १-१।' → unit ss.1, sūtra 1."""
    out = []
    for line in text.splitlines():
        t = _clean_line(line)
        m = _SS_LINE.match(t)
        if m:
            out.append(Verse(f"{unit}.{_int(m['u'])}", _int(m["n"]), nfc(m["t"].strip(" ।"))))
        elif re.search(r"[ऀ-ॿ]", t):
            st["other_lines"] += 1
    return out


_PH_MARK = re.compile(r"॥\s*([0-9०-९]+)\s*॥\s*$")


def parse_sutra_paragraphs(text: str, unit: str, st: Counter) -> list[Verse]:
    """Pratyabhijñāhṛdayam: the sūtras stand as their own paragraphs inside Kṣemarāja's commentary, closed by
    '॥ n ॥'. A paragraph (blank-line delimited; ':' indent markup stripped) whose last line carries the number is the
    sūtra; a line broken with a trailing '=' continues on the next without a space (the e-text's wrap mark)."""
    out = []
    paras, cur = [], []
    for line in text.splitlines():
        t = _clean_line(re.sub(r"^\s*:+\s*", "", line))
        if t:
            cur.append(t)
        elif cur:
            paras.append(cur)
            cur = []
    if cur:
        paras.append(cur)
    for p in paras:
        m = _PH_MARK.search(p[-1])
        if not m or any(_PH_MARK.search(x) for x in p[:-1]):
            continue
        lines = p[:-1] + [p[-1][:m.start()]]
        s = ""
        for x in lines:
            if s.endswith("="):
                s = s[:-1] + x
                st["wrap_joins"] += 1
            else:
                s = f"{s} {x}" if s else x
        if len(lines) > 1:
            st["multi_line_sutras"] += 1
        out.append(Verse(unit, _int(m[1]), nfc(s.strip(" ।"))))
    return out


def parse_page(key: str, raw: str, unit: str | None) -> Parsed:
    st: Counter = Counter()
    conc: list[str] = []
    raw = nfc(raw)
    if key in ("rv", "av"):
        blocks = poem_blocks(raw)
        st["poem_blocks"] = len(blocks)
        vs = parse_marked(blocks, unit, st, strip_om=True, concordance=conc)
    elif key == "yv":
        blocks = poem_blocks(raw)
        st["poem_blocks"] = len(blocks)
        vs = parse_numbered(blocks, st)
        if vs and vs[0].dev.startswith("ॐ "):  # never seen on these pages; same rule as rv/av
            vs[0].dev, vs[0].flags["om"] = vs[0].dev[2:].strip(), "leading ॐ removed"
    elif key == "ss":
        vs = parse_sutra_lines(page_text(raw), "ss", st)
    elif key == "ph":
        vs = parse_sutra_paragraphs(page_text(raw), "ph", st)
    elif key == "sk":
        blocks = poem_blocks(raw)
        st["poem_blocks"] = len(blocks)
        vs = parse_marked(blocks, "sk", st, sections=True)
    else:  # vbt (a dialogue: Devī asks, Bhairava answers), bs
        blocks = poem_blocks(raw)
        st["poem_blocks"] = len(blocks)
        vs = parse_marked(blocks, key, st, speakers=key == "vbt")
    st["verses"] = len(vs)
    return Parsed(vs, st, conc)


# ------------------------------------------------------------------------------------------------ fetch
def raw_root() -> Path:
    return repo_root() / "data" / "raw" / "wikisource"


def _api(params: dict, tries: int = 8) -> dict:
    q = urllib.parse.urlencode({**params, "format": "json", "formatversion": "2", "maxlag": "5"}).encode()
    delay = 5.0
    for attempt in range(tries):
        req = urllib.request.Request(API, data=q, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.loads(r.read().decode("utf-8"))
            if d.get("error", {}).get("code") == "maxlag":
                raise urllib.error.HTTPError(API, 503, "maxlag", {}, None)  # type: ignore[arg-type]
            if "error" in d:
                raise RuntimeError(f"Wikisource API error: {d['error']}")
            time.sleep(PAUSE)
            return d
        except urllib.error.HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504) or attempt == tries - 1:
                raise
            wait = float((exc.headers or {}).get("Retry-After") or delay)
            log(f"  wikisource: HTTP {exc.code}, waiting {wait:.0f}s")
            time.sleep(wait)
            delay = min(delay * 2, 120)
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt == tries - 1:
                raise
            log(f"  wikisource: {exc}; retrying in {delay:.0f}s")
            time.sleep(delay)
            delay = min(delay * 2, 120)
    raise RuntimeError("unreachable")


def _list_prefix(prefix: str) -> list[dict]:
    out, cont = [], {}
    while True:
        d = _api({"action": "query", "list": "allpages", "apprefix": prefix, "apnamespace": "0", "aplimit": "500",
                  "apfilterredir": "nonredirects", **cont})
        out += d["query"]["allpages"]
        if "continue" not in d:
            return out
        cont = d["continue"]


def _get_pages(titles: list[str]) -> dict[str, dict]:
    """requested title → {title, pageid, revid, content} (redirects followed; missing pages left out)."""
    out: dict[str, dict] = {}
    for i in range(0, len(titles), BATCH):
        chunk, cont, back = titles[i:i + BATCH], {}, {}
        while True:
            d = _api({"action": "query", "prop": "revisions", "rvprop": "content|ids", "rvslots": "main",
                      "redirects": "1", "titles": "|".join(chunk), **cont})
            q = d.get("query", {})
            for n in q.get("normalized", []) + q.get("redirects", []):
                back[n["to"]] = back.get(n["from"], n["from"])
            for p in q.get("pages", []):
                revs = p.get("revisions") or []
                slot = (revs[0].get("slots") or {}).get("main", {}) if revs else {}
                if "content" in slot:
                    out[back.get(p["title"], p["title"])] = {"title": p["title"], "pageid": p["pageid"],
                                                              "revid": revs[0]["revid"], "content": slot["content"]}
            if "continue" not in d:
                break
            cont = d["continue"]
        log(f"  wikisource: {min(i + BATCH, len(titles))}/{len(titles)} titles")
    return out


def _wanted(t: Text) -> tuple[dict[str, str], dict]:
    """file stem → title to fetch, + the discovery record (prefix listing) for FETCH.json."""
    if t.units:
        return {t.key: t.root}, {"titles": [t.root]}
    listing = _list_prefix(t.prefix)
    by_unit: dict[str, list[dict]] = defaultdict(list)
    for p in listing:
        u = unit_of_title(t.key, p["title"])
        if u:
            by_unit[u].append(p)
    want = {}
    for u, ps in by_unit.items():
        for p in ps:  # a unit listed under two titles: both are kept (ingest compares them; never merged blindly)
            want[u if len(ps) == 1 else f"{u}~{p['pageid']}"] = p["title"]
    return want, {"prefix": t.prefix, "listed": len(listing), "matched": sum(len(v) for v in by_unit.values()),
                  "unmatched": sorted(p["title"] for p in listing if not unit_of_title(t.key, p["title"]))}


def fetch(group: str, refresh: bool = False) -> dict:
    """Fetch every page of a group's texts into data/raw/wikisource/<text>/ (resumable; FETCH.json per text)."""
    res = {}
    for key in GROUPS[group]:
        t = TEXTS[key]
        d = raw_root() / key
        d.mkdir(parents=True, exist_ok=True)
        fp = d / "FETCH.json"
        man = read_json(fp) if fp.exists() else {}
        pages: dict = man.get("pages", {})
        want, disc = _wanted(t)
        todo = {}
        for stem, title in sorted(want.items()):
            rec, f = pages.get(stem), d / f"{stem}.wiki"
            if refresh or not rec or rec.get("title") != title or not f.exists() or \
                    sha256_bytes(f.read_bytes()) != rec.get("sha256"):
                todo[stem] = title
        got = _get_pages(list(todo.values())) if todo else {}
        today = dt.date.today().isoformat()
        missing = []
        for stem, title in todo.items():
            p = got.get(title)
            if p is None:
                missing.append(title)
                continue
            b = p["content"].encode("utf-8")
            (d / f"{stem}.wiki").write_bytes(b)
            pages[stem] = {"title": p["title"], "pageid": p["pageid"], "revid": p["revid"], "sha256": sha256_bytes(b),
                           "fetched": today, "url": f"{SITE}/w/index.php?oldid={p['revid']}"}
        for stem in [s for s in pages if s not in want]:  # no longer listed (renamed / turned into a redirect)
            pages.pop(stem)
            (d / f"{stem}.wiki").unlink(missing_ok=True)
        write_json(fp, {"text": key, "api": API, "user_agent": UA, "licence": LICENCE, "discovery": disc,
                        "pages": dict(sorted(pages.items())), "missing": sorted(missing)})
        res[key] = {"pages": len(pages), "fetched_now": len(todo) - len(missing), "missing": len(missing),
                    "revids": [min((p["revid"] for p in pages.values()), default=None),
                               max((p["revid"] for p in pages.values()), default=None)]}
        log(f"wikisource {key}: {res[key]}")
    return res


# ------------------------------------------------------------------------------------------------ references
def _vedagraph_reference(src: Path) -> dict[str, str]:
    from .parallels import _from_vedagraph

    return {loc: t for rows in _from_vedagraph(src).values() for loc, t in rows}


def _trikakosh_reference(src: Path) -> dict[str, str]:
    from .adapters.trikakosh import TEXTS as TK_TEXTS
    from .adapters.trikakosh import _loc

    out = {}
    for stem, _, _ in TK_TEXTS.values():
        f = src / "src" / "data" / "texts" / f"{stem}.json"
        if f.exists():
            for v in read_json(f).get("verses", []):
                if v.get("devanagari"):
                    out[_loc(v["id"])] = iast(re.sub(r"\s+", " ", v["devanagari"]))
    return out


_GRETIL_PARSERS = {"ph": lambda body, st: parse_sutra_paragraphs(body, "ph", st),
                   "bs": lambda body, st: parse_marked([body], "bs", st)}


def _gretil_witness(src: Path, spine: dict[str, list[str]]) -> tuple[dict[str, str], dict[str, str]]:
    """The sha256-pinned GRETIL e-texts the Trika spine was built from (data/raw/<text>.md in the Trikakosh checkout,
    read in place, never shipped): a second witness of the spine's edition where Trikakosh retyped a verse. Used for
    a unit only when the e-text numbers it exactly as the spine does; parsed with the same code as the Wikisource
    page. → (locus → IAST, unit → how it was used)."""
    out, used = {}, {}
    for key, parse in _GRETIL_PARSERS.items():
        f = src / "data" / "raw" / f"{key}.md"
        if not f.exists():
            continue
        raw = nfc(f.read_text(encoding="utf-8"))
        by: dict[str, list[Verse]] = defaultdict(list)
        for v in parse(raw.split("## पाठः", 1)[-1], Counter()):
            by[v.unit].append(v)
        for u, vs in sorted(by.items()):
            if spine.get(u) and [v.n for v in vs] == [int(x) for x in spine[u]]:
                out.update({f"ks:{u}.{v.n}": iast(v.dev) for v in vs})
                used[u] = f"numbers its {len(vs)} verses as the spine does: second witness"
            else:
                used[u] = f"numbers {len(vs)} verses where the spine has {len(spine.get(u) or [])}: not a witness"
    return out, used


def _git_commit(path: Path) -> str | None:
    from .adapters.common import git_commit

    return git_commit(path)


# ------------------------------------------------------------------------------------------------ ingest
@dataclass
class UnitResult:
    unit: str
    status: str  # aligned | partial | unaligned | missing
    spine: int
    pages: list[dict] = field(default_factory=list)  # [{title, pageid, revid, sha256}]
    printed: int = 0  # verses the page prints for this unit
    shipped: int = 0
    reason: str | None = None
    detail: dict = field(default_factory=dict)


def _spine_units(slug: str, corpus: str) -> dict[str, list[str]]:
    from .contract import Spine

    sp = Spine.model_validate(read_json(repo_root() / "packs" / slug / "corpus" / f"{corpus}.structure.json"))
    return {u.path: sorted(u.verse_set(), key=int) for u in sp.units}


def _numbering_problem(printed: list[int], spine: list[str]) -> dict | None:
    want = [int(x) for x in spine]
    if printed == want:
        return None
    c = Counter(printed)
    return {"printed": len(printed), "spine_verses": len(want),
            "missing": sorted(set(want) - set(printed))[:20], "extra": sorted(set(printed) - set(want))[:20],
            "duplicates": sorted(k for k, v in c.items() if v > 1)[:20],
            "out_of_order": printed != sorted(printed)}


Ref = dict[str, "str | tuple[str, ...]"]  # locus → the spine edition's text there (one or more witnesses, IAST)


def ref_similarity(v: Verse, witnesses: str | tuple[str, ...] | None) -> float | None:
    """Best letter-stream similarity of a printed verse against the spine edition's witnesses at its locus."""
    if witnesses is None:
        return None
    ws = (witnesses,) if isinstance(witnesses, str) else witnesses
    a = iast(v.dev)
    return max(similarity(a, w) for w in ws) if ws else None


def _text_mismatches(verses: list[Verse], ref: Ref, corpus: str) -> list[int]:
    """For a withheld unit: the printed verse numbers whose text does not match the spine verse of the same number
    (a diagnostic for the repair list – where a different division starts; nothing is shipped from it)."""
    out = []
    for v in verses:
        sim = ref_similarity(v, ref.get(f"{corpus}:{v.unit}.{v.n}"))
        if sim is not None and sim < MIN_SIM:
            out.append(v.n)
    return out


def align_unit(corpus: str, unit: str, spine_verses: list[str] | None, got: list[tuple[dict, list[Verse]]],
               ref: Ref | None) -> tuple[UnitResult, list[dict]]:
    """One spine unit: the pages that claim it (`got`: [(page pin, printed verses)]) → (result, passages to ship).
    Ships only when the unit is unambiguous, its printed numbering equals the spine's, no markup survived and – with
    a reference – each verse's text matches the spine edition's verse of the same number."""
    r = UnitResult(unit, "missing", len(spine_verses or []), [dict(pg) for pg, _ in got])
    if spine_verses is None:
        r.status, r.reason, r.printed = "unaligned", "unit not in the spine", sum(len(vs) for _, vs in got)
        return r, []
    if not got:
        r.reason = "no Wikisource page for this unit"
        return r, []
    if any("conflict" in pg for pg, _ in got):
        r.status, r.reason = "unaligned", "page title and {{header}} section name different units"
        return r, []
    if len({tuple(v.dev for v in vs) for _, vs in got}) > 1:
        r.status, r.reason = "unaligned", f"{len(got)} pages for one unit with different text (ambiguous)"
        return r, []
    verses = got[0][1]
    r.printed = len(verses)
    if not verses:
        r.status, r.reason = "unaligned", "no mantra text found on the page"
        return r, []
    prob = _numbering_problem([v.n for v in verses], spine_verses)
    if prob:
        r.status, r.reason, r.detail = "unaligned", "verse numbering differs from the spine", prob
        if ref:
            mm = _text_mismatches(verses, ref, corpus)
            if mm:
                r.detail["text_differs_at"] = mm[:20]
        conc = sorted({c for pg, _ in got for c in pg.get("concordance", [])})
        if conc:
            r.detail["page_prints_concordance"] = conc[:10]
        return r, []
    fatal = sorted({f"{v.n}:{residue(v.dev)[0]}" for v in verses if residue(v.dev)[0]})
    if fatal:
        r.status, r.reason, r.detail = "unaligned", "markup or stray numbers left in the verse text", \
            {"verses": fatal[:20]}
        return r, []
    ok, bad = [], []
    for v in verses:
        loc = f"{corpus}:{unit}.{v.n}"
        unreadable = residue(v.dev)[1]
        if unreadable:
            bad.append({"locus": loc, "reason": unreadable})
            continue
        if ref:
            sim = ref_similarity(v, ref.get(loc))
            if sim is None or sim < MIN_SIM:
                bad.append({"locus": loc, "similarity": sim})
                continue
        ok.append((loc, v))
    if ref and sum("similarity" in b for b in bad) * 2 > len(verses):
        r.status = "unaligned"
        r.reason = "most verses differ from the spine's text at the same number (a different verse division)"
        r.detail = {"failed": len(bad), "of": len(verses), "first": bad[:5]}
        return r, []
    recs = []
    for loc, v in ok:
        rec = {"locus": loc, "dev": v.dev, "sa": iast(v.dev), "quality": _quality(v, bool(ref))}
        if v.speaker:
            rec["props"] = {"speaker_raw": v.speaker}
        recs.append(rec)
    r.shipped = len(ok)
    r.status = "aligned" if not bad else "partial"
    if bad:
        r.reason = "some verses withheld: text differs from the spine's verse of the same number, or unreadable"
        r.detail = {"withheld": bad}
    return r, recs


def _quality(v: Verse, checked: bool) -> dict[str, str]:
    q = {"dev": "sa.wikisource", "sa": "translit-svara-stripped" if _SVARA.search(v.dev) else "translit",
         "align": "number+text" if checked else "number"}
    stray = residue(v.dev)[2]
    if stray:
        q["stray"] = f"non-Devanāgarī characters as printed: {stray}"
    q.update(v.flags)
    return q


def ingest(group: str, xcheck: bool = True, vedagraph: Path | None = None, trikakosh: Path | None = None) -> dict:
    keys = GROUPS[group]
    slug = TEXTS[keys[0]].slug
    pack = repo_root() / "packs" / slug
    corpora = sorted({TEXTS[k].corpus for k in keys})
    spines = {c: _spine_units(slug, c) for c in corpora}
    ref: Ref = {}
    ref_info: dict = {"checked": False}
    if xcheck:
        if group == "vedas":
            from .parallels import VEDAGRAPH

            rp = Path(vedagraph or VEDAGRAPH)
            ref = dict(_vedagraph_reference(rp))
            ref_info = {"checked": True, "reference": "VedaGraph logical export: unaccented saṃhitā text of the "
                        "spine's own edition (read in place, never shipped)", "commit": _git_commit(rp)}
        else:
            from .adapters.trikakosh import DEFAULT_SRC

            rp = Path(trikakosh or DEFAULT_SRC)
            tk = _trikakosh_reference(rp)
            gretil, used = _gretil_witness(rp, spines["ks"])
            ref = {loc: (t, gretil[loc]) if loc in gretil else (t,) for loc, t in tk.items()}
            ref_info = {"checked": True, "reference": "Trikakosh texts/*.json Devanāgarī (the spine's own verse "
                        "division) and, where it numbers a unit as the spine does, the sha256-pinned GRETIL e-text "
                        "the spine was built from (both read in place, never shipped)", "commit": _git_commit(rp),
                        "gretil_witness": used}
        if not ref:
            raise FileNotFoundError(f"text check needs the spine's edition at {rp} (or pass --no-xcheck)")
        ref_info["min_similarity"] = MIN_SIM

    passages: dict[str, list[dict]] = defaultdict(list)  # corpus → records
    results: dict[str, list[UnitResult]] = {}
    stats: dict[str, Counter] = {}
    fetch_meta: dict[str, dict] = {}
    for key in keys:
        t = TEXTS[key]
        d = raw_root() / key
        fp = d / "FETCH.json"
        if not fp.exists():
            raise FileNotFoundError(f"{fp} missing: run `visvarupa fetch-wikisource {group}` first")
        fm = read_json(fp)
        fetch_meta[key] = fm
        st: Counter = Counter()
        spine = spines[t.corpus]
        units = list(t.units) if t.units else list(spine)
        # ---- parse every page; group the printed verses by unit -------------------------------------
        by_unit: dict[str, list[tuple[dict, list[Verse]]]] = defaultdict(list)
        for stem, rec in sorted(fm["pages"].items()):
            raw = (d / f"{stem}.wiki").read_bytes()
            if sha256_bytes(raw) != rec["sha256"]:
                raise ValueError(f"{d / stem}.wiki: sha256 differs from FETCH.json (re-run fetch-wikisource)")
            raw_s = raw.decode("utf-8")
            page = {"title": rec["title"], "pageid": rec["pageid"], "revid": rec["revid"], "sha256": rec["sha256"]}
            if t.units:  # one page, several spine units (Śiva Sūtras unmeṣas, Spanda niḥṣyandas)
                p = parse_page(key, raw_s, None)
                st.update(p.stats)
                grouped: dict[str, list[Verse]] = defaultdict(list)
                for v in p.verses:
                    grouped[v.unit].append(v)
                for u in sorted(set(grouped) | set(t.units)):
                    by_unit[u].append((page, grouped.get(u, [])))
                continue
            u_title = stem.split("~")[0]
            u_head = header_unit(key, raw_s)
            if u_title.startswith("k"):  # an AV kāṇḍa index page: only if its header names a sūkta
                if not u_head:
                    continue
                u_title = u_head
            if u_head and u_head != u_title:
                by_unit[u_title].append(({**page, "conflict": f"header section names {u_head}"}, []))
                st["title_header_conflicts"] += 1
                continue
            p = parse_page(key, raw_s, u_title)
            st.update(p.stats)
            by_unit[u_title].append(({**page, "concordance": p.concordance} if p.concordance else page, p.verses))
        # ---- align --------------------------------------------------------------------------------------
        res: list[UnitResult] = []
        for u in sorted(set(units) | set(by_unit), key=lambda x: parse_locus(f"{t.corpus}:{x}.1").sort_key):
            r, recs = align_unit(t.corpus, u, spine.get(u), by_unit.get(u, []), ref or None)
            res.append(r)
            passages[t.corpus] += recs
        results[key] = res
        stats[key] = st

    # ---- write passages (book = first locus segment) ------------------------------------------------------
    written: dict[str, dict[str, int]] = {}
    for c in corpora:
        cdir = pack / "corpus" / c
        books: dict[str, list[dict]] = defaultdict(list)
        for rec in passages.get(c, []):
            books[parse_locus(rec["locus"]).path[0]].append(rec)
        if cdir.exists():
            for f in cdir.glob("*.jsonl"):
                if f.stem not in books:
                    f.unlink()
        for b, recs in books.items():
            recs.sort(key=lambda x: parse_locus(x["locus"]).sort_key)
            write_jsonl(cdir / f"{b}.jsonl", recs)
        written[c] = {b: len(v) for b, v in sorted(books.items(), key=lambda kv: (len(kv[0]), kv[0]))}

    # ---- per-unit report (page pins + alignment), committed beside the spine ------------------------------
    for c in corpora:
        rows = []
        for key in keys:
            if TEXTS[key].corpus != c:
                continue
            for r in results[key]:
                for pg in r.pages or [{}]:
                    row = {"unit": r.unit, "text": key, "status": r.status, "spine": r.spine, "printed": r.printed,
                           "shipped": r.shipped, **{k: pg[k] for k in ("title", "pageid", "revid", "sha256") if k in pg}}
                    if r.reason:
                        row["reason"] = r.reason
                    if r.detail:
                        row["detail"] = r.detail
                    rows.append(row)
        write_jsonl(pack / "corpus" / f"{c}.wikisource.jsonl", rows)

    summary = _summaries(keys, results, spines)
    _update_manifest(pack, group, keys, results, fetch_meta, summary, ref_info)
    _update_todo(pack, keys, results)
    out = {"pack": slug, "passages": {c: sum(v.values()) for c, v in written.items()}, "files": written,
           "texts": summary, "xcheck": ref_info, "parse": {k: dict(sorted(v.items())) for k, v in stats.items()}}
    return out


def _summaries(keys, results, spines) -> dict:
    out = {}
    for key in keys:
        t = TEXTS[key]
        res = results[key]
        spine_units = set(t.units) if t.units else set(spines[t.corpus])
        mine = [r for r in res if r.unit in spine_units]
        out[key] = {
            "corpus": t.corpus,
            "spine_units": len(mine), "spine_verses": sum(r.spine for r in mine),
            "units_aligned": sum(r.status == "aligned" for r in mine),
            "units_partial": sum(r.status == "partial" for r in mine),
            "units_unaligned": sum(r.status == "unaligned" for r in mine),
            "units_missing": sum(r.status == "missing" for r in mine),
            "verses_shipped": sum(r.shipped for r in mine),
            "pages_not_in_spine": sorted(r.unit for r in res if r.unit not in spine_units),
            "pages_used": len({pg.get("pageid") for r in res for pg in r.pages if pg.get("pageid")}),
        }
    return out


def _source_record(t: Text, fm: dict, s: dict, ref_info: dict) -> dict:
    pages = sorted(fm["pages"].values(), key=lambda p: p["title"])
    revs = [p["revid"] for p in pages]
    digest = sha256_bytes("".join(f"{p['title']}\t{p['revid']}\t{p['sha256']}\n" for p in pages).encode("utf-8"))
    single = len(pages) == 1
    url = pages[0]["url"] if single else f"{SITE}/wiki/{t.root.replace(' ', '_')}"  # IRI: shorter than %-escapes
    check = "number + text checked against the spine's edition" if ref_info.get("checked") else "number only"
    notes = (f"{len(pages)} page{'s' if len(pages) != 1 else ''} via the MediaWiki API "
             f"({'oldid ' + str(revs[0]) if single else f'revids {min(revs)}–{max(revs)}'}); per-unit title, oldid "
             f"and sha256 in corpus/{t.corpus}.wikisource.jsonl. Verse text only (mantras, sūtras, kārikās): "
             f"commentary, headers, notes, headings and speaker lines excluded by code. Aligned to the spine ({check}): "
             f"{s['verses_shipped']} of {s['spine_verses']} spine verses ship; withheld units are listed in "
             f"TODO_REPAIR.json. IAST = translit.dev_to_iast(strip_svara(dev)).")
    return {"id": t.src, "role": "primary-text", "lang": "sa", "title": t.title, "url": url, "licence": LICENCE,
            "redistribute": True, "retrieved": max(p["fetched"] for p in pages), "sha256": digest,
            "author": "Sanskrit Wikisource contributors", "notes": notes}


def _update_manifest(pack: Path, group: str, keys, results, fetch_meta, summary, ref_info) -> None:
    mp = pack / "manifest.json"
    m = read_json(mp)  # re-read right before writing: other tools may edit other fields of this manifest
    srcs = {s["id"]: s for s in m["sources"]}
    order = [s["id"] for s in m["sources"]]
    shipped_corpora = {TEXTS[k].corpus for k in keys if summary[k]["verses_shipped"]}
    for key in keys:
        t = TEXTS[key]
        srcs[t.src] = _source_record(t, fetch_meta[key], summary[key], ref_info)
        if t.src not in order:
            order.append(t.src)
    for sid in REFERENCE_SOURCES[group]:
        if sid in srcs:
            srcs[sid]["role"] = "reference"
            srcs[sid]["notes"] = ("The edition the spine (loci) was built from; reference only, its text is not "
                                  "redistributed. Shipped Sanskrit comes from Sanskrit Wikisource (see the "
                                  "src:wikisource-sa-* sources).")
    m["sources"] = [srcs[i] for i in order]
    for c in m["corpora"]:
        mine = [TEXTS[k] for k in keys if TEXTS[k].corpus == c["id"]]
        if not mine:
            continue
        for t in mine:
            if t.src not in c["sources"]:
                c["sources"].append(t.src)
        if c["id"] in shipped_corpora:
            c["passages"] = f"corpus/{c['id']}"
        else:
            c.pop("passages", None)
    cov = m.setdefault("coverage", {})
    cov["passages"] = {  # replaces the adapter's "none / withheld" note, which no longer holds
        "source": "Sanskrit Wikisource (CC BY-SA 4.0 transcriptions of public-domain texts); visvarupa "
                  "ingest-wikisource",
        "text_check": "verse text compared with the spine's own edition at the same locus "
                      f"(similarity ≥ {MIN_SIM})" if ref_info.get("checked") else "numbering only",
        **{k: {kk: v for kk, v in summary[k].items() if kk not in ("corpus", "pages_not_in_spine")} for k in keys},
    }
    m["licence"]["text"] = ("Sanskrit passages: CC BY-SA 4.0 (Sanskrit Wikisource transcriptions; underlying texts "
                            "public domain), see sources[]; GRETIL e-texts are reference-only and not committed")
    write_json(mp, m)


def _update_todo(pack: Path, keys, results) -> None:
    tp = pack / "TODO_REPAIR.json"
    todo = read_json(tp) if tp.exists() else {"count": 0, "items": []}
    mine = {f"wikisource-{k}" for k in ("unaligned", "partial", "missing")}
    items = [i for i in todo["items"] if i.get("kind") not in mine or i.get("text") not in keys]
    new = []
    for key in keys:
        t = TEXTS[key]
        report = f"per-unit detail and page oldids: corpus/{t.corpus}.wikisource.jsonl"
        missing = [r.unit for r in results[key] if r.status == "missing"]
        if missing:
            new.append({"kind": "wikisource-missing", "text": key, "corpus": t.corpus, "units": missing,
                        "note": "no Sanskrit Wikisource page found for these spine units; no passage ships"})
        groups: dict[str, list[UnitResult]] = defaultdict(list)  # one item per reason, units listed in spine order
        for r in results[key]:
            if r.status == "unaligned":
                groups[r.reason or ""].append(r)
        for reason, rs in groups.items():
            it = {"kind": "wikisource-unaligned", "text": key, "corpus": t.corpus, "reason": reason,
                  "units": [r.unit for r in rs],
                  "note": "withheld whole: never renumbered or guessed. Align by hand against the spine edition or "
                          "fix the Wikisource page, then re-run fetch-wikisource + ingest-wikisource. " + report}
            if len(rs) == 1 and rs[0].detail:
                it["detail"] = rs[0].detail
            new.append(it)
        part = [r for r in results[key] if r.status == "partial"]
        if part:
            new.append({"kind": "wikisource-partial", "text": key, "corpus": t.corpus, "units": [r.unit for r in part],
                        "withheld": [w for r in part for w in r.detail.get("withheld", [])],
                        "note": "the other verses of these units ship; each withheld verse's text differs from the "
                                "spine edition's verse of the same number (similarity < MIN_SIM) or cannot be read "
                                "back (editorial bracket, legacy-font residue). " + report})
    todo["items"] = items + new
    todo["count"] = len(todo["items"])
    write_json(tp, todo)


def shipped_passages(slug: str) -> list[dict]:
    """Every passage this module wrote for a pack (tests and audits)."""
    out = []
    for c in sorted((repo_root() / "packs" / slug / "corpus").glob("*.wikisource.jsonl")):
        cid = c.name.split(".")[0]
        d = c.parent / cid
        out += [r for f in sorted(d.glob("*.jsonl")) for r in read_jsonl(f)] if d.exists() else []
    return out
