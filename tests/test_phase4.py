"""Phase 4: full-pack 2D layout shard, IAST labels from source Devanāgarī, signature-attested authorship,
layer labels. No network, no corpora."""

from types import SimpleNamespace as NS

from visvarupa.adapters.gitagraph import _chapter_name, _person_label
from visvarupa.adapters.trikakosh import _signature
from visvarupa.compile import _fullgraph, layer_labels


def _node(kind: str, label: str) -> NS:
    return NS(kind=kind, label=label, prov=[])


def _edge(s: str, t: str, p: str = "ALLY_OF", status: str = "auto", layer: str | None = "causal") -> NS:
    return NS(s=s, t=t, p=p, status=status, props={"layer": layer} if layer else {}, prov=[])


def _toy():
    ids = [f"x:person/a{i}" for i in range(12)] + ["x:person/pair1", "x:person/pair2", "x:person/alone"]
    nodes = {i: _node("person", i.split("/")[1]) for i in ids}
    edges = []
    for grp in (range(0, 6), range(6, 12)):  # two dense communities…
        g = list(grp)
        edges += [_edge(f"x:person/a{a}", f"x:person/a{b}") for k, a in enumerate(g) for b in g[k + 1:]]
    edges.append(_edge("x:person/a0", "x:person/a6", status="review"))  # …joined by one review edge
    edges.append(_edge("x:person/pair1", "x:person/pair2", p="CO_OCCURS_WITH", layer="structural"))
    idx = {i: k for k, i in enumerate(ids)}
    pr = {i: 1.0 / (1 + k) for k, i in enumerate(ids)}
    return nodes, edges, idx, pr


def test_fullgraph_every_entity_deterministic_and_bounded():
    nodes, edges, idx, pr = _toy()
    fg = _fullgraph(nodes, edges, idx, pr, {})
    assert fg == _fullgraph(nodes, edges, idx, pr, {})  # byte-stable across runs
    assert len(fg["nodes"]) == len(nodes) == len(fg["labels"])
    assert all(abs(x) <= 1000 and abs(y) <= 1000 for x, y, *_ in fg["nodes"])
    assert fg["stats"]["isolates"] == 1 and fg["stats"]["satellite_components"] == 1
    lone = fg["nodes"][idx["x:person/alone"]]
    main = [fg["nodes"][idx[f"x:person/a{i}"]] for i in range(12)]
    inside = min(m[0] for m in main) <= lone[0] <= max(m[0] for m in main) and         min(m[1] for m in main) <= lone[1] <= max(m[1] for m in main)
    assert not inside  # isolates sit on the halo around the main constellation, never inside it or in a row
    n = len(nodes)
    assert all(0 <= a < n and 0 <= b < n for a, b, *_ in fg["edges"])
    review = [e for e in fg["edges"] if {e[0], e[1]} == {idx["x:person/a0"], idx["x:person/a6"]}]
    assert review and review[0][4] == 1  # review-only ties are flagged, not hidden
    assert set(fg["layers"]) == {"causal", "structural"}
    assert 0 <= min(r[4] for r in fg["nodes"]) and max(r[4] for r in fg["nodes"]) == 1000


def test_gita_labels_from_source_devanagari():
    assert _chapter_name({"name": "सांख्ययोग"}, 2) == "Sāṅkhya Yoga"
    assert _chapter_name({"name": "मोक्षसंन्यासयोग"}, 18) == "Mokṣasaṃnyāsa Yoga"  # anusvāra before n stays ṃ
    assert _person_label({"sa": "श्रीकृष्ण", "label": "Sri Krishna"}) == "Śrī Kṛṣṇa"
    assert _person_label({"sa": "भीष्म", "label": "Bhishma"}) == "Bhīṣma"
    assert _person_label({"label": "Unknown"}) == "Unknown"


def test_signature_only_when_the_work_names_its_author():
    head = "# Header mentions अभिनवगुप्त editorially\n## पाठः\n"
    verses = "\n".join(f"श्लोकः {k} ॥ {k} ॥" for k in range(1, 30))
    closing = head + verses + "\nवसुरसपौषे अभिनवगुप्तः स्तवमिममकरोत् ॥\n"
    sig = _signature(closing, "अभिनवगुप्त", [])
    assert sig == {"verse": None, "quote": "अभिनवगुप्तः स्तवमिममकरोत्"}
    early = head + "अभिनवगुप्तः इति\n" + verses  # named early, not a closing signature → not attested
    assert _signature(early, "अभिनवगुप्त", []) is None
    assert _signature(head + verses, "अभिनवगुप्त", []) is None  # the header never counts
    in_verse = head + "शिवाय वसुगुप्तवच्छिवाय हि भवति ॥ ५२ ॥\n" + verses
    v = [{"id": "SK.4.2", "devanagari": "शिवाय वसुगुप्तवच्छिवाय हि भवति"}]
    assert _signature(in_verse, "वसुगुप्त", v)["verse"] == "SK.4.2"


def test_layer_labels_never_call_doctrine_causal():
    assert layer_labels("veda")["semantic"] == "Anukramaṇī"
    for pid in ("trika", "gita", "upan"):
        assert layer_labels(pid)["semantic"] == "Doctrinal"
    assert layer_labels("mbh")["causal"] == "Causal" and layer_labels("mbh")["structural"] == "Structural"
