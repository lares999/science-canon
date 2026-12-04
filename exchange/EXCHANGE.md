# EXCHANGE — how two independent canons talk

The science canon is **not** part of the Sacred Texts canon. It is a separate repository with the
same engine, and the two never share a working tree, a `bridges/` directory or a pack. What crosses
between them crosses **electronically**: a signed-by-hash bundle fetched over HTTPS.

## 1. Global reference

Inside a canon a locus is `<corpus>:<path>` (`bg:2.47`). Across canons it needs the canon:

```
<canon>/<corpus>:<path>          visvarupa/bg:2.47      science/we:euclid.1.47
```

- `canon` — the publishing canon's id, stable and unique (`visvarupa`, `science`).
- `corpus` — as declared in that canon's manifest.
- `path` — the same dotted path the canon uses internally.

A canon may only assert relations about **its own** loci. It cannot mint a locus in another canon;
it can point at one.

## 2. Bundle

One bundle covers the whole canon: `publish.py --all` collects every `bridges.jsonl`
under `packs/` and exports only the relations that cross a canon boundary. A relation
whose two ends are both local is internal and is not sent — the other canon would
ignore it anyway.

A bundle is two files:

```
science-2026-12-04.jsonl     one relation per line
science-2026-12-04.json      manifest: contract, canon, generated, records, sha256, file, url
```

Record:

```json
{"contract": "visvarupa.exchange/1",
 "canon": "science",
 "s": "science/we:euclid.1.47",
 "t": "visvarupa/bg:2.47",
 "relation": "analogy",
 "why": "…why the relation holds and where it stops…",
 "status": "review"}
```

`relation` is one of `equivalent`, `precursor`, `analogy`, `contradicts` — the same four the pack
specification uses. `why` is mandatory: an exchange relation without an argument is noise.

Manifest:

```json
{"contract": "visvarupa.exchange/1",
 "canon": "science",
 "generated": "2026-12-04T12:00:00Z",
 "records": 1,
 "file": "science-2026-12-04.jsonl",
 "sha256": "…sha256 of the .jsonl bytes…",
 "url": "https://science.example.org/exchange/science-2026-12-04.jsonl"}
```

The `sha256` is over the exact bytes of the JSONL. HTTPS gives transport integrity; the hash gives
content integrity after the fact and lets a bundle be mirrored. There is no shared secret and no
central registry: the manifest is the whole contract.

## 3. Ingestion rules

The receiving canon:

1. fetches the manifest, then the file it names;
2. recomputes the sha256 and **rejects the bundle** on mismatch, before parsing anything;
3. for each record, splits the two references by canon;
4. keeps a record only if **exactly one** endpoint is local. Zero local endpoints: not our argument,
   ignore. Two local endpoints: it is the sender's internal business, ignore.
5. verifies the local endpoint exists in its own spine; a relation to a locus it does not have is
   rejected, not stored;
6. stores the accepted relation under `bridges/electronic/<remote-canon>.jsonl` with the bundle hash,
   the receipt time and `status: review`.

The text never travels. Only addresses and the argument.

## 4. What ingestion does not do

- It does not merge entities. `science/we:euclid.1.47` and any local node stay separate; a human
  decides whether a hub link or bridge is warranted.
- It does not approve. Every ingested relation enters as `review`.
- It does not trust the sender's `status`. A remote `approved` is downgraded to `review` on receipt.

## 5. Why not a shared file or a shared pack

A shared `bridges/` directory couples the two canons' release cycles, their licences and their
schemas. A shared pack would put one canon's text inside the other's repository, which is exactly
what "standalone" forbids. The bundle is the smallest thing that can carry an argument without
carrying a corpus.
