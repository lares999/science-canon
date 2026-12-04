"""`visvarupa` command-line interface. Every command prints compact JSON on stdout (logs → stderr)."""

from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path
from typing import Annotated

import typer

from .util import emit, log, repo_root, write_json

app = typer.Typer(add_completion=False, no_args_is_help=True,
                  help="Viśvarūpa: build, validate and compile Tradition Packs.")
queue_app = typer.Typer(no_args_is_help=True, help="Claude Code / agent extraction workqueues.")
app.add_typer(queue_app, name="queue")

for stream in (sys.stdout, sys.stderr):  # IAST-safe console on Windows (cp1252)
    try:
        stream.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass


def _pack_dirs(paths: list[Path]) -> list[Path]:
    out: list[Path] = []
    for p in paths:
        if (p / "manifest.json").exists():
            out.append(p)
        elif p.is_dir():
            out.extend(sorted(d for d in p.iterdir() if (d / "manifest.json").exists()))
    return out


@app.command()
def validate(
    paths: Annotated[list[Path], typer.Argument(help="Pack dir(s), or packs/ for all")],
    human: Annotated[bool, typer.Option("--human", help="Readable table instead of JSON")] = False,
    no_budgets: Annotated[bool, typer.Option("--no-budgets", help="Skip compile/budget gate G9")] = False,
    staged: Annotated[bool, typer.Option("--staged", help="Ground quotes against data/staged DuckDB")] = False,
    max_issues: int = 40,
) -> None:
    """Run gates G0–G10. Exit 0 clean · 1 errors · 2 passed with review items."""
    from .gates import validate_path

    lookup = None
    if staged:
        from .itihasa.stage import staged_text_lookup
        lookup = staged_text_lookup()
    worst = 0
    for p in [p for p in paths if p.name == "bridges" and (p / "links.json").exists()]:
        from .bridges import validate_bridges

        b_issues, b_stats = validate_bridges(p)
        sev = Counter(i["severity"] for i in b_issues)
        worst = max(worst, 1 if sev["error"] else 0)
        if human:
            log(f"\n== bridges: {'PASS' if not sev['error'] else 'FAIL'} (errors={sev['error']} warn={sev['warn']}) "
                f"hubs={b_stats['hubs']} links={b_stats['links']}")
            for i in b_issues[:15]:
                log(f"   [{i['severity']}] {i['code']}: {i['msg']}")
        emit({"bridges": True, "ok": not sev["error"], "errors": sev["error"], "warnings": sev["warn"],
              "stats": b_stats, "issues": b_issues[:max_issues]})
    paths = [p for p in paths if p.name != "bridges"]
    for d in _pack_dirs(paths):
        _, issues, stats = validate_path(d, d.parent, budgets=not no_budgets, grounding_lookup=lookup)
        sev = Counter(i.severity for i in issues)
        code = 1 if sev["error"] else 2 if sev["review"] else 0
        worst = max(worst, code) if worst != 1 else 1
        order = {"error": 0, "review": 1, "warn": 2, "info": 3}
        top = sorted(issues, key=lambda i: (order[i.severity], i.gate))[:max_issues]
        by_code = Counter(f"{i.gate}:{i.severity}:{i.code}" for i in issues)
        result = {"pack": d.name, "ok": code != 1, "exit": code, "errors": sev["error"], "review": sev["review"],
                  "warnings": sev["warn"], "issue_codes": dict(by_code), "stats": stats,
                  "issues": [i.as_dict() for i in top]}
        if human:
            log(f"\n== {d.name}: {'PASS' if code != 1 else 'FAIL'} (errors={sev['error']} review={sev['review']} "
                f"warn={sev['warn']}) nodes={stats.get('nodes')} edges={stats.get('edges')}")
            for c, n in by_code.most_common():
                log(f"   {n:>6}  {c}")
            for i in top[:15]:
                log(f"   [{i.gate} {i.severity}] {i.code}: {i.msg}" + (f"  ({i.file}:{i.line})" if i.file else ""))
        emit(result)
    raise typer.Exit(worst)


@app.command()
def build(
    paths: Annotated[list[Path], typer.Argument(help="Pack dir(s), or packs/ for all")],
    out: Annotated[Path, typer.Option(help="Output dir for compiled artefacts")] = Path("web/public/packs"),
) -> None:
    """Compile packs into lazily-loaded web artefacts (+ budget report)."""
    from .compile import compile_pack
    from .contract import load_pack
    from .gates import merge_ontology

    bad = False
    for d in _pack_dirs(paths):
        pack = load_pack(d)
        merge_ontology(pack)
        res = compile_pack(pack, out)
        over = res.over_budget(pack.manifest.budgets if pack.manifest else None)
        bad |= bool(over)
        emit({"pack": d.name, "summary": res.summary(), "over_budget": [[f.name, f.gz, f.budget] for f in over]})
    raise typer.Exit(1 if bad else 0)


@app.command()
def stats(paths: Annotated[list[Path], typer.Argument()]) -> None:
    """Counts per pack (use these numbers in docs; never hand-type counts)."""
    from .contract import load_pack

    for d in _pack_dirs(paths):
        p = load_pack(d, with_passages=True)
        ps = list(p.passages.values())
        kind = Counter((x.gloss or {}).get("kind") or "translation" for x in ps if x.en)
        emit({"pack": d.name, "nodes": len(p.nodes), "edges": len(p.edges), "passages": len(p.passages),
              "segments": len(p.segments), "kinds": dict(Counter(n.kind for *_, n in p.nodes)),
              "predicates": dict(Counter(e.p for *_, e in p.edges)),
              "spine_verses": sum(len(u.verse_set()) for s in p.spines.values() for u in s.units),
              # the reading layers each verse carries (verse-level English: a PD translator's, or a study rendering)
              "layers": {"devanagari": sum(1 for x in ps if x.dev), "iast": sum(1 for x in ps if x.sa),
                         "english": sum(1 for x in ps if x.en), "english_translation": kind.get("translation", 0),
                         "english_study": kind.get("study", 0)}})


@app.command("new-pack")
def new_pack_cmd(slug: Annotated[str, typer.Argument(help="folder slug, e.g. arthashastra")],
                 id: Annotated[str, typer.Option("--id", help="short pack id (2–12 chars), e.g. artha")],
                 title: Annotated[str, typer.Option(help="English title, e.g. \"Kauṭilya's Arthaśāstra\"")],
                 corpus: Annotated[str | None, typer.Option(help="corpus id for loci (default: --id)")] = None,
                 tradition: Annotated[str, typer.Option(help="e.g. shastra-polity")] = "",
                 levels: Annotated[str, typer.Option(help="comma-separated spine levels")] = "book,chapter,verse",
                 ) -> None:
    """Scaffold a new Sacred Text pack (packs/<slug>/) that validates from day one."""
    from .newpack import new_pack

    emit(new_pack(slug, id, title, corpus, tradition, [x.strip() for x in levels.split(",") if x.strip()]))


@app.command("new-text")
def new_text_cmd(
    slug: Annotated[str, typer.Argument(help="folder slug, e.g. yoga-sutra")],
    title: Annotated[str, typer.Option(help="English title, e.g. \"Patañjali's Yoga Sūtras\" (required for a new "
                                            "pack; --refresh reuses the recorded one)")] = "",
    id: Annotated[str | None, typer.Option(help="short pack id (default: from the slug)")] = None,
    from_text: Annotated[list[str] | None, typer.Option(
        "--from-text", help="Sanskrit source: text with ‘॥ 1.1 ॥’ markers (plain or Wikisource wikitext), .tsv "
        "(path<TAB>text), .jsonl or DCS .conllu; a local file or URL. Repeat for a text split over pages.")] = None,
    corpus: Annotated[str | None, typer.Option(help="corpus id (default = pack id)")] = None,
    levels: Annotated[str, typer.Option(help="comma-separated spine levels (default: from the verse numbering)")] = "",
    tradition: str = "",
    licence: Annotated[str, typer.Option(help="the source's licence, as its publisher states it")] = "",
    redistribute: Annotated[bool, typer.Option(help="commit the passages (only if the licence allows)")] = False,
    author: Annotated[str | None, typer.Option(help="editor / transcriber of the source")] = None,
    source_title: Annotated[str | None, typer.Option(help="edition title for manifest.sources[]")] = None,
    source_url: Annotated[str | None, typer.Option(help="canonical URL of the source")] = None,
    renumber_top: Annotated[bool, typer.Option(help="number the top level 1…N in order of appearance (a text "
                                                    "embedded in a larger work, e.g. Purāṇa chapters 81–93)")] = False,
    gloss: Annotated[list[str] | None, typer.Option(help="public-domain Indian English translation printed with "
                                                         "its Sanskrit (‘…॥N॥’ then ‘N. English’); repeatable")] = None,
    gloss_author: Annotated[str | None, typer.Option(help="translator (Indian, public domain – gate G10)")] = None,
    gloss_title: Annotated[str | None, typer.Option(help="edition of the translation")] = None,
    gloss_licence: Annotated[str, typer.Option(help="the translation's licence (e.g. 'Public domain (1896)')")] = "",
    gloss_url: Annotated[str | None, typer.Option(help="canonical URL of the translation")] = None,
    refresh: Annotated[bool, typer.Option(help="re-ingest an existing pack in place (keeps README, ontology and "
                                               "every extracted-* file); alone, it replays packs/<slug>/ingest.json")] = False,
    retag: Annotated[bool, typer.Option(help="with --refresh: tag against today's hubs, not the ones recorded at "
                                             "the first ingest (then re-verify the new tags: queue build <slug>)")] = False,
) -> None:
    """Add a Sacred Text in one command: scaffold the pack, ingest its Sanskrit (spine + optional passages, speaker
    turns, optional PD English), and tag the figures and ideas it shares with the canon so `build-bridges` links it
    in. Never writes outside packs/<slug>/ (and data/raw/<slug>/ for the local copy of the source)."""
    from .newtext import new_text

    emit(new_text(slug, title, id, corpus, [x.strip() for x in levels.split(",") if x.strip()] or None, tradition,
                  from_text, licence, redistribute, author, source_title, source_url, renumber_top, gloss,
                  gloss_author, gloss_title, gloss_licence, gloss_url, refresh, retag))


@app.command()
def schemas(out: Path = Path("schemas")) -> None:
    """Regenerate JSON Schemas from the pydantic contract (never hand-edit schemas/)."""
    from .contract import json_schemas

    for name, sch in json_schemas().items():
        write_json(out / f"{name}.schema.json", sch)
    emit({"written": sorted(json_schemas())})


@app.command()
def adapt(
    source: Annotated[str, typer.Argument(help="gitagraph | upasarathi | vedagraph | trikakosh")],
    src: Annotated[Path | None, typer.Option(help="Path to the sibling repo (read-only)")] = None,
    out: Annotated[Path | None, typer.Option(help="Pack output dir")] = None,
) -> None:
    """Wrap an existing graph repo as a Tradition Pack (reads the source strictly read-only)."""
    from .adapters import ADAPTERS

    if source not in ADAPTERS:
        raise typer.BadParameter(f"unknown adapter {source}; choose from {sorted(ADAPTERS)}")
    mod = ADAPTERS[source]()
    root = repo_root()
    result = mod.run(src or Path(mod.DEFAULT_SRC), out or root / "packs" / mod.DEFAULT_SLUG)
    emit(result)


@app.command()
def fetch(
    sources: Annotated[list[str] | None, typer.Argument(help="Source ids (default: all itihasa sources)")] = None,
    workers: int = 3,
) -> None:
    """Fetch Itihāsa sources into data/raw/<source>/ with FETCH.json (sha256, url, date). Resumable."""
    from .itihasa.fetch import run_fetch

    emit(run_fetch(sources or None, workers=workers))


@app.command()
def stage(which: Annotated[list[str] | None, typer.Argument(help="mbh | vr (default both)")] = None) -> None:
    """Parse raw sources into data/staged/itihasa.duckdb and write corpus spines into packs/."""
    from .itihasa.stage import run_stage

    emit(run_stage(which or ["mbh", "vr"]))


@app.command()
def align(which: Annotated[list[str] | None, typer.Argument(
        help="mbh-kmg | gita-bhishma | vr-ce | mnd | ramopakhyana | ram-episodes")] = None) -> None:
    """Build alignment tables (CE↔Ganguli, Gītā↔Bhīṣma, vulgate↔Baroda CE, Dutt glosses) and locate embedded
    texts and canonical Rāmāyaṇa episodes on the spines."""
    from .itihasa.align import run_align

    emit(run_align(which or ["mbh-kmg", "gita-bhishma", "vr-ce", "mnd", "ramopakhyana", "ram-episodes"]))


@app.command()
def tag(which: Annotated[list[str] | None, typer.Argument(help="mbh | vr")] = None) -> None:
    """Deterministic Layer-1 tagging: speakers/frames, alias mentions, Layer-3 trigger flags."""
    from .itihasa.tag import run_tag

    emit(run_tag(which or ["mbh", "vr"]))


@app.command("seed-topology")
def seed_topology_cmd(epics: Annotated[list[str] | None, typer.Argument(help="mahabharata | ramayana")] = None) -> None:
    """Deterministic structural layer (nodes + ADDRESSED_TO / NARRATED_BY / CO_OCCURS_WITH) – 0 LLM tokens."""
    from .itihasa.topology import seed_topology

    m = {"mahabharata": "mbh", "ramayana": "vr", "mbh": "mbh", "vr": "vr", "ram": "vr"}
    emit({e: seed_topology(m[e]) for e in (epics or ["mahabharata", "ramayana"])})


@app.command("expand-itihasa")
def expand_itihasa_cmd(epics: Annotated[list[str] | None, typer.Argument(help="mahabharata | ramayana")] = None) -> None:
    """Deterministic corpus-wide scale-up (0 LLM tokens): registry mentions → MENTIONS edges, names attested in
    Sanskrit AND the aligned public-domain English → new entities, concept lexicon, co-presence. Run after promote."""
    from .expand_itihasa import expand

    m = {"mahabharata": "mbh", "ramayana": "vr", "mbh": "mbh", "vr": "vr", "ram": "vr"}
    emit(expand([m[e] for e in (epics or ["mahabharata", "ramayana"])]))


@app.command()
def promote(epics: Annotated[list[str] | None, typer.Argument(
        help="mahabharata | ramayana | any Sacred Text pack slug (e.g. yoga-sutras)")] = None) -> None:
    """Promote gated workqueue outputs into packs (dedupe via alias registry) + karma_chains.json. A Sacred Text
    pack's agent speaker resolutions and rejected hub tags are applied too."""
    from .itihasa.promote import promote_epic
    from .textqueue import is_text_pack
    from .textqueue import promote as promote_text

    emit({e: promote_text(e) if is_text_pack(e) else promote_epic(e) for e in (epics or ["mahabharata", "ramayana"])})


@app.command("export-gloss")
def export_gloss_cmd() -> None:
    """Public-domain Ganguli / Dutt glosses → packs/*/gloss/ (committed; compile never reads data/)."""
    from .itihasa.gloss import export_gloss

    emit(export_gloss())


@app.command("export-passages")
def export_passages_cmd() -> None:
    """Redistributable Sanskrit (every primary source `redistribute: true`, e.g. the Baroda CE Rāmāyaṇa from DCS,
    CC BY 4.0) → packs/<slug>/corpus/<corpus>/*.jsonl. Licence-gated; BORI and RSVP texts never leave data/."""
    from .itihasa.gloss import export_passages

    emit(export_passages())


@app.command("find-parallels")
def find_parallels_cmd(
    vedagraph: Annotated[Path, typer.Option(help="VedaGraph checkout (read-only) for the Veda saṃhitā text")] =
    Path(r"D:\VedaGraph"),
) -> None:
    """Verse-to-verse parallels across Sacred Texts, found in the Sanskrit (0 LLM tokens) → bridges/textual/
    parallels.jsonl (loci + coverage only). Needs the local corpora; build-bridges then reads the committed file."""
    from .parallels import run

    emit(run(vedagraph))


@app.command("fetch-wikisource")
def fetch_wikisource_cmd(
    groups: Annotated[list[str], typer.Argument(help="vedas | trika")],
    refresh: Annotated[bool, typer.Option(help="fetch every page again (default: only pages not yet on disk)")] = False,
) -> None:
    """Sanskrit Wikisource pages (CC BY-SA 4.0) for the Vedic Saṃhitās / Trika texts → data/raw/wikisource/<text>/
    with FETCH.json (title, oldid, sha256). Polite and resumable."""
    from .wikisource import GROUPS, fetch

    bad = [g for g in groups if g not in GROUPS]
    if bad:
        raise typer.BadParameter(f"unknown group(s) {bad}; choose from {sorted(GROUPS)}")
    emit({g: fetch(g, refresh) for g in groups})


@app.command("ingest-wikisource")
def ingest_wikisource_cmd(
    groups: Annotated[list[str], typer.Argument(help="vedas | trika")],
    no_xcheck: Annotated[bool, typer.Option("--no-xcheck", help="align by verse numbers only (skip the text check "
                                                               "against the spine's own edition)")] = False,
    vedagraph: Annotated[Path | None, typer.Option(help="VedaGraph checkout (read-only): the Vedas' spine edition")]
    = None,
    trikakosh: Annotated[Path | None, typer.Option(help="Trikakosh checkout (read-only): the Trika spine edition")]
    = None,
) -> None:
    """Offline, deterministic: fetched Wikisource pages → Devanāgarī + IAST passages for every spine verse that
    aligns exactly (packs/vedas, packs/kashmiri-shaivism); withheld units → TODO_REPAIR.json."""
    from .wikisource import GROUPS, ingest

    bad = [g for g in groups if g not in GROUPS]
    if bad:
        raise typer.BadParameter(f"unknown group(s) {bad}; choose from {sorted(GROUPS)}")
    emit({g: ingest(g, not no_xcheck, vedagraph, trikakosh) for g in groups})


@app.command("build-bridges")
def build_bridges_cmd() -> None:
    """Hub nodes + verified cross-pack links → bridges/hubs.json, bridges/links.json."""
    from .bridges import build_bridges

    emit(build_bridges())


@app.command()
def compile(
    paths: Annotated[list[Path] | None, typer.Argument(help="Pack dirs (default: packs/)")] = None,
    out: Annotated[Path, typer.Option(help="Output dir")] = Path("web/public/data"),
) -> None:
    """Compile all packs + bridges + topology comparator into lazy, pre-laid-out static JSON (budget-enforced)."""
    from .webdata import compile_all

    res = compile_all(_pack_dirs(paths or [Path("packs")]), out)
    emit(res)
    raise typer.Exit(1 if res.get("over_budget") else 0)


@queue_app.command("build")
def queue_build(which: Annotated[list[str] | None, typer.Argument(
        help="mahabharata | ramayana | any Sacred Text pack slug (e.g. devi-mahatmya)")] = None) -> None:
    """Write self-contained chapter batch files + state.json under workqueue/<epic-or-slug>/. A Sacred Text pack
    needs no staging database: its batches come from the pack's own passages."""
    from .textqueue import build as build_text
    from .textqueue import is_text_pack

    names = which or ["mahabharata", "ramayana"]
    out = {n: build_text(n) for n in names if is_text_pack(n)}
    epics = [n for n in names if not is_text_pack(n)]
    if epics:
        from .itihasa.workqueue import build_queues

        out.update(build_queues(epics))
    emit(out)


@queue_app.command("status")
def queue_status(epic: str) -> None:
    from .itihasa.workqueue import status

    emit(status(epic))


@queue_app.command("claim")
def queue_claim(epic: str, n: int = 1, agent: str = "agent",
                priority: Annotated[str, typer.Option(help="pilot | causal (pilot → curse/boon/vow → rest)")] = "pilot",
                ids: Annotated[str | None, typer.Option(help="comma-separated batch ids to claim exactly "
                                                              "(targeted sprint); overrides --n/--priority")] = None,
                book: Annotated[int | None, typer.Option(help="only this parvan / kāṇḍa (e.g. 7 = Droṇaparvan)")] = None,
                ) -> None:
    """Atomically claim the next N pending batches – or exactly --ids – and print their file paths."""
    from .itihasa.workqueue import claim

    emit(claim(epic, n, agent, priority, [x.strip() for x in ids.split(",") if x.strip()] if ids else None, book))


@queue_app.command("complete")
def queue_complete(epic: str, batch: str) -> None:
    """Mark a batch done after its out/<batch>.json passes the claims schema check."""
    from .itihasa.workqueue import complete

    emit(complete(epic, batch))


# ---- gloss: verse-level English (public-domain overlays + the study-rendering workqueue, Phase 11) ------------
gloss_app = typer.Typer(no_args_is_help=True, help="Verse-level English: PD translator overlays and the in-agent "
                                                   "study-rendering workqueue (workqueue/GLOSS_SPEC.md).")
app.add_typer(gloss_app, name="gloss")


@gloss_app.command("build")
def gloss_build(slugs: Annotated[list[str], typer.Argument(help="pack slug(s), e.g. devi-mahatmya")],
                loci_file: Annotated[Path | None, typer.Option(help="only these loci (one per line / comma-"
                                                                    "separated; # comments)")] = None) -> None:
    """Batch every verse with Sanskrit but no English (after the overlay merge) into workqueue/gloss-<slug>/.
    Re-running keeps claimed, done and needs-fix batches. Never run it while workers are active."""
    from .glossqueue import build

    emit({s: build(s, loci_file) for s in slugs})


@gloss_app.command("status")
def gloss_status(slug: str) -> None:
    from .glossqueue import status

    emit(status(slug))


@gloss_app.command("claim")
def gloss_claim(slug: str, n: int = 1, agent: str = "agent",
                ids: Annotated[str | None, typer.Option(help="comma-separated batch ids to claim exactly")] = None,
                ) -> None:
    """Atomically claim the next N pending gloss batches (or exactly --ids) and print their file paths."""
    from .glossqueue import claim

    emit(claim(slug, n, agent, [x.strip() for x in ids.split(",") if x.strip()] if ids else None))


@gloss_app.command("complete")
def gloss_complete(slug: str, batch: str) -> None:
    """Gate out/<batch>.json (workqueue/gloss.schema.json + loci, English-only and length checks): done | needs-fix."""
    from .glossqueue import complete

    emit(complete(slug, batch))


@gloss_app.command("promote")
def gloss_promote(slug: str) -> None:
    """Done batches → packs/<slug>/english/visvarupa-study/<corpus>.jsonl + the study source in the manifest."""
    from .glossqueue import promote

    emit(promote(slug))


@gloss_app.command("swarupananda")
def gloss_swarupananda(no_fetch: Annotated[bool, typer.Option(help="parse only the pages already in "
                                                                   "data/raw/swarupananda-1909/")] = False) -> None:
    """Swami Swarupananda's Gītā (1909, public domain) → packs/bhagavad-gita/english/swarupananda-1909/bg.jsonl,
    aligned by chapter + verse number (notes and word-glosses never imported)."""
    from .swarupananda import run

    emit(run(do_fetch=not no_fetch))


if __name__ == "__main__":
    app()
