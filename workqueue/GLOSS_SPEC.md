# Gloss spec: `gloss-v1` (study renderings)

**Audience:** a coding-agent subagent (Claude Code, Cursor, Codex, OpenCode) translating ONE batch file.
**No external API calls.** You are the translator. Everything you need is in the batch file.

A **study rendering** is plain English written fresh from the Sanskrit committed in this repo. It is shown only on
verses no public-domain Indian translator covers, labelled *"Study rendering · Viśvarūpa (CC BY 4.0)"*, with
`status: review`, and never as a translator's work (CLAUDE.md rule 3, Phase 11 amendment).

## Loop (one batch per subagent)

```powershell
uv run visvarupa gloss claim <pack-slug> --n 1 --agent <your-name>   # prints the batch file + out path
# read ONLY that batch file → write workqueue/gloss-<pack-slug>/out/<batch>.json (schema: workqueue/gloss.schema.json)
uv run visvarupa gloss complete <pack-slug> <batch>                  # gate: loci, English only, sane length
uv run visvarupa gloss promote <pack-slug>                           # done batches → packs/<slug>/english/visvarupa-study/
```

- **The main session never reads batch files itself.** It dispatches one subagent per batch, in parallel.
- Fix every problem `gloss complete` lists and run it again; a batch is `done` only when it passes.

<!-- rules:start -->
## Rules for the translator

1. **Translate fresh from the Sanskrit given** (Devanāgarī and IAST, both in the batch). Never reproduce, adapt or
   paraphrase any modern translation (Swarupananda, Vivekananda, Gambhirananda, Nikhilananda, Radhakrishnan,
   Prabhupāda, Easwaran, Olivelle, …) from memory. If a phrase of a known translation comes to mind, write your own.
2. **Faithful and plain.** Render what the verse says, in clear modern English; keep its order of thought where English
   allows. Reverent in tone, never archaic for effect (no "thee/thou" unless the verse is a hymn of praise and it
   reads naturally), never casual.
3. **Concise.** One rendering per verse, usually one to three sentences; a long prose mantra may take a short
   paragraph or two. Do not pad, summarise or merge verses: every locus gets its own rendering of its own words.
4. **Key technical terms stay in IAST** with a short English gloss in parentheses **at their first use in the batch**
   — e.g. *ātman (the Self)*, *dharma (right order, duty)*, *guṇa (strand of nature)*, *citta (mind-field)* — then
   the IAST term alone. Proper names in IAST (Kṛṣṇa, Arjuna, Janaka, Caṇḍikā), without glosses.
5. **No commentary, no added theology.** Do not explain, interpret, cite a school or a commentator (Śaṅkara,
   Rāmānuja, …), or resolve a debated reading. Do not add words the verse does not imply; a minimal connective
   ("then", "for") is fine. Where the Sanskrit is elliptical, keep the English as close as sense allows.
6. **Speakers as given.** The batch names the speaker of a verse when the pack knows it. Use it to get person and
   address right (who is "I", who is "you"); do **not** write "X said:" (the reader shows the speaker), and never
   assign a speaker the batch does not give.
7. **No headings, no markup, no placeholders.** Plain sentences only: no Markdown, no HTML, no square brackets, no
   "TODO", no ellipses ("…" or "..."), no Devanāgarī, no transliterated Sanskrit sentences in place of English.
   Parentheses are only for the IAST-term glosses of rule 4 or a word English needs to make sense.
8. **Mantra syllables** (om, svāhā, vaṣaṭ, hrīṃ …) stay in IAST as they are. A verse that is only an invocation
   is rendered as one ("Om. Peace, peace, peace.").

## Output (exactly this shape; nothing else in the file)

```json
{
  "batch": "<batch id>",
  "renderings": [
    {"locus": "<locus>", "en": "<your English rendering>"}
  ]
}
```

- Exactly the batch's loci, each once, in the batch's order. `en` is a JSON string (use `\n\n` only to separate
  short paragraphs of a long prose mantra).
- The gate rejects: a missing, unknown or repeated locus; Devanāgarī; markup, brackets, ellipses or placeholders; English
  shorter than 0.35× or longer than 7× the verse's IAST characters (with floors of 8 and 240 characters for very
  short sūtras); output that is mostly transliteration.
<!-- rules:end -->
