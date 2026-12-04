# ROADMAP — how the canon grows, and what blocks it

The canon grows by **procuring sources**, not by writing more code. The machinery is complete: packs,
claims, typed relations, hash-verified exchange, CI. What is missing is public-domain text.

## Done

1. **Pilot pack** — six historical claims, three relation types, one cross-canon bundle.
2. **Normative pack** — seven SI defining constants, seven base-unit definitions, seven `DEFINES`.
3. **Exchange** — canon-wide publish, hash-verified ingest, protocol self-test.
4. **CI** — rebuild must be byte-identical; both checkers and the exchange test on every push.
5. **Sources** — committed under `packs/*/sources/`, so every check runs offline.

## Blocked on sources

| pair | what is missing | why it is not done |
| --- | --- | --- |
| π: Āryabhaṭa ↔ Archimedes | an Āryabhaṭīya translation usable in the EU, and a clean Archimedes text | Clark 1930 is © in the EU until 2031; the Heath 1897 scan renders the fractions as `3|` and `3|f`, so the enunciation cannot be quoted |
| √2: Baudhāyana ↔ Euclid X | an English Euclid with Book X | the Todhunter school edition lacks Book X; Wikisource links only external scans (Barrow 1714, Cooley 1840, Heath 1908 vol. 3) |
| zero: Brahmagupta ↔ West | a Western claim to point at | Brahmagupta is the origin, not a parallel; the honest relation is `PRECURSOR_OF`, and a precursor needs a successor claim that a public-domain text supports |

**Next procurement steps, in order of expected yield**

1. Heath, *The Thirteen Books of Euclid's Elements*, vol. 3 (1908) — archive.org; check that X.2 is
   clean OCR, then add `we:euclid.10.2` and a `PRECURSOR_OF` from `in:baudhayana.1.61`.
2. *The Works of Archimedes* (Heath 1897) in a better scan, or the 1912 edition — the current scan's
   fractions are unusable.
3. A licensed Āryabhaṭīya (Sengupta 1927 or Clark 1930 with permission) — the single text that would
   unlock π and the rotating-earth claim with primary wording.
4. Colebrooke, *Algebra* (1817) — already identified and public domain; useful once a Western
   successor claim exists for the zero rules.

## Blocked on a decision

- **Deployment.** `web/scripts/build.sh` is self-contained (uv + compile + pnpm). A Vercel or
  Cloudflare project on this repository needs no team authorisation, but it is a deploy and may incur
  cost — explicit approval required before it runs.
- **Repository topics** — cosmetic, applied through the web UI.

## Not planned

- A "canon of famous papers". The unit is a claim with a locus; a paper is a container, not a claim.
- Automatic equivalence detection. Equivalence is an editorial judgement; the harness checks it, it
  does not invent it.
