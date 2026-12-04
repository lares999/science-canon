# Workqueues: in-agent extraction (no paid API)

`uv run visvarupa queue build` writes one self-contained batch per adhyāya/sarga into
`workqueue/mahabharata/` and `workqueue/ramayana/`, plus a `state.json` tracker.

**These folders are gitignored**, because batches embed staged source text (including © BORI e-text). Regenerate them locally:

```powershell
uv run visvarupa fetch; uv run visvarupa stage; uv run visvarupa align; uv run visvarupa tag; uv run visvarupa queue build
```

**Process:**
1. Claim batches (pilot batches come first).
2. Run one subagent per batch, following [`EXTRACTION_SPEC.md`](EXTRACTION_SPEC.md).
3. Gate each result with `queue complete`.

Promotion of gated claims into `packs/*/edges/` is Phase 2 (`visvarupa promote`).

## Gloss workqueues (study renderings, Phase 11)

`uv run visvarupa gloss build <pack-slug>` batches the verses that have Sanskrit but no English (after the
public-domain overlays in `packs/<slug>/english/`) into the gitignored `workqueue/gloss-<slug>/`. One subagent per
batch follows [`GLOSS_SPEC.md`](GLOSS_SPEC.md) and writes `out/<batch>.json` ([`gloss.schema.json`](gloss.schema.json));
`gloss complete` gates it and `gloss promote` writes `packs/<slug>/english/visvarupa-study/<corpus>.jsonl`.
