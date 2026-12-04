"""Phase-2 engines on synthetic data: karma chains, topology metrics, hub keys, batch handle parsing."""

import networkx as nx

from visvarupa.bridges import hub_key
from visvarupa.itihasa.promote import _is_sub, karma_chains
from visvarupa.itihasa.workqueue import batch_handles
from visvarupa.topology_metrics import topology


def _e(s, p, t, loc, causal="explicit"):
    return {"s": s, "p": p, "t": t, "prov": [{"locus": loc, "quote": "x y"}], "props": {"causal": causal},
            "status": "auto", "conf": 0.9}


def test_karma_chain_orientation_and_provenance():
    edges = {}
    for e in [
        _e("vr:boon/kaikeyi-two-boons", "EARNED_BY", "vr:event/devasura-war", "vr:2.9.16"),   # war → boon
        _e("vr:boon/kaikeyi-two-boons", "INVOKED_IN", "vr:event/boon-demand", "vr:2.11.20"),  # boon → demand
        _e("vr:event/boon-demand", "CAUSES", "vr:event/rama-exile", "vr:2.11.22", "implied"),
        _e("vr:boon/kaikeyi-two-boons", "GRANTED_TO", "vr:person/kaikeyi", "vr:2.9.16"),
    ]:
        edges[(e["s"], e["p"], e["t"])] = e
    nodes = {k: {"label": k.split("/")[-1], "prov": [{"locus": "vr:2.9.1"}]} for k in
             ["vr:boon/kaikeyi-two-boons", "vr:event/devasura-war", "vr:event/boon-demand", "vr:event/rama-exile",
              "vr:person/kaikeyi"]}
    ch = karma_chains(edges, nodes)
    assert ch["count"] == 1
    c = ch["chains"][0]
    assert [s["id"].split("/")[-1] for s in c["steps"]] == ["devasura-war", "kaikeyi-two-boons", "boon-demand",
                                                           "rama-exile"]
    assert [lk["locus"] for lk in c["links"]] == ["vr:2.9.16", "vr:2.11.20", "vr:2.11.22"]
    assert c["explicit_ratio"] == round(2 / 3, 2)
    assert c["steps"][1]["cast"][0]["role"] == "GRANTED_TO"


def test_chain_without_mechanic_is_dropped():
    edges = {("a:event/x", "CAUSES", "a:event/y"): _e("a:event/x", "CAUSES", "a:event/y", "a:1.1.1")}
    assert karma_chains(edges, {})["count"] == 0


def test_subpath():
    assert _is_sub(["b", "c"], ["a", "b", "c", "d"]) and not _is_sub(["c", "b"], ["a", "b", "c"])


def test_topology_star_vs_ring():
    star = nx.star_graph(9)
    ring = nx.cycle_graph(10)
    ts, tr = topology(star, {}), topology(ring, {})
    assert ts["degree_centralization"] == 1.0 and tr["degree_centralization"] == 0.0
    assert ts["top_brokers"][0]["id"] == 0
    assert tr["avg_path_length"] > ts["avg_path_length"]


def test_community_counts_are_seed_medians():
    # two 6-cliques joined by one edge, plus a stray pair: always 2 communities of ≥ 5
    g = nx.disjoint_union(nx.complete_graph(6), nx.complete_graph(6))
    g.add_edge(0, 6)
    g.add_edge(12, 13)
    g.add_edge(13, 0)
    t = topology(g, {})
    lo, hi = t["communities_ge5_range"]
    assert lo <= t["communities_ge5"] <= hi and t["communities_ge5"] == 2
    assert t["communities_range"][0] <= t["communities"] <= t["communities_range"][1]
    assert t == topology(g, {})  # deterministic


def test_hub_key_spelling_independent():
    assert hub_key("Sri Krishna") == hub_key("Śrīkṛṣṇa")
    assert hub_key("Hanūmat") == hub_key("Hanumat")
    assert hub_key("Ātman") == hub_key("atman")


def test_batch_handles():
    md = "## Entity handles\n\n- @1 `mbh:person/arjuna` Arjuna — 7×\n- @12 `mbh:place/lanka` Laṅkā — 0×\n"
    assert batch_handles(md) == {"@1": "mbh:person/arjuna", "@12": "mbh:place/lanka"}
