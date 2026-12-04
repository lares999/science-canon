# Fetch the science-pilot sources

`data/` is gitignored. All four committed editions are public domain worldwide.

```sh
mkdir -p data/raw/science-pilot
```

```sh
# Thibaut, On the Śulvasūtras (JASB 1875)
curl -L -A "Mozilla/5.0" \
  "https://archive.org/download/biostor-281230/biostor-281230_djvu.txt" \
  -o data/raw/science-pilot/thibaut_sulvasutras_1875.txt
# sha256 472ef13d1603f4907f5747d21cc29bb1cb008b587e00e2fd259228838ab1cba5

# Burgess, Translation of the Sūrya-Siddhānta (1860)
curl -L -A "Mozilla/5.0" \
  "https://archive.org/download/bub_gb_AhXKVWQ_1ZsC/bub_gb_AhXKVWQ_1ZsC_djvu.txt" \
  -o data/raw/science-pilot/burgess_suryasiddhanta_1860.txt
# sha256 d0f7f27bb43b35a877afc9825193b0749edec7bb33f0caad8d42f0add6099571

# Todhunter, Euclid (1872), Book I — Wikisource
curl -L -A "Mozilla/5.0" \
  "https://en.wikisource.org/wiki/The_Elements_of_Euclid_for_the_Use_of_Schools_and_Colleges/Book_I" \
  -o data/raw/science-pilot/todhunter_euclid_1872.txt
# sha256 5d548565a03b7fdbf548f1a0ac73c4faf4a7c239c020f632af88b96feaaf5dd0

# Herschel, Outlines of Astronomy (1893)
curl -L -A "Mozilla/5.0" \
  "https://archive.org/download/outlinesofastron00hersuoft/outlinesofastron00hersuoft_djvu.txt" \
  -o data/raw/science-pilot/herschel_outlines_1893.txt
# sha256 ad273cd4da93d41b0ca4f74dd55bf0057b937a6e272c03236db4def3df2b929e
```

The Wikisource file is HTML-rendered text, not the djvu OCR; the quotes still match verbatim after
whitespace folding, and `build_claims.py` verifies that before writing anything.

## Not used, but fetched during the audit

```sh
# Clark, The Āryabhaṭīya (1930) — PD in India/US, not yet in the EU (author d. 1960)
https://archive.org/download/The_Aryabhatiya_of_Aryabhata_Clark_1930/The_Aryabhatiya_of_Aryabhata_Clark_1930_djvu.txt

# Heath, The Works of Archimedes (1897) — the djvu text is the introduction only
https://archive.org/download/abw0362.0001.001.umich.edu/abw0362.0001.001.umich.edu_djvu.txt
```

## Pipeline

```sh
python3 packs/science-pilot/tools/build_claims.py   # -> corpus/**, bridges.jsonl
python3 packs/science-pilot/tools/check_pack.py     # dependency-free pre-check
uv run visvarupa validate packs/science-pilot       # authoritative
```
