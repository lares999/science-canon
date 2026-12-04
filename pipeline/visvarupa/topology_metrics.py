"""Graph-theoretic metrics precomputed at compile time (zero browser CPU): the Topology Comparator.

The entity graph of a pack = direct entity–entity edges (auto/approved) + entity pairs that share a verse
(projection through loci, ≤ 12 entities per verse). Computed on the largest connected component where a
metric needs connectivity. Deterministic (fixed seeds, fixed sampling).
"""

from __future__ import annotations

from collections import defaultdict
from statistics import mean, median, median_low

import networkx as nx

from .ids import is_locus

MAX_PER_VERSE = 12
BETWEENNESS_K = 300
PATH_SAMPLES = 300
LOUVAIN_SEEDS = 11


def entity_graph(edges, nodes: dict, kinds: set[str] | None = None) -> nx.Graph:
    g = nx.Graph()
    keep = {i for i, n in nodes.items() if kinds is None or n.kind in kinds}
    g.add_nodes_from(keep)
    by_locus: dict[str, set[str]] = defaultdict(set)
    for e in edges:
        a, b = e.s, e.t
        if a in keep and b in keep and a != b:
            w = float(e.props.get("weight", 1)) if isinstance(e.props.get("weight", 1), (int, float)) else 1.0
            g.add_edge(a, b, weight=g.get_edge_data(a, b, {"weight": 0})["weight"] + w)
        for x, y in ((a, b), (b, a)):
            if x in keep and is_locus(y):
                by_locus[y].add(x)
    for ents in by_locus.values():
        if 1 < len(ents) <= MAX_PER_VERSE:
            el = sorted(ents)
            for i, x in enumerate(el):
                for y in el[i + 1:]:
                    g.add_edge(x, y, weight=g.get_edge_data(x, y, {"weight": 0})["weight"] + 1)
    return g


def topology(g: nx.Graph, labels: dict[str, str]) -> dict:
    n, m = g.number_of_nodes(), g.number_of_edges()
    if n < 3 or m == 0:
        return {"nodes": n, "edges": m, "note": "too small for topology metrics"}
    comps = sorted(nx.connected_components(g), key=len, reverse=True)
    lcc = g.subgraph(comps[0]).copy()
    nl = lcc.number_of_nodes()
    deg = dict(g.degree())
    dmax = max(deg.values())
    freeman = sum(dmax - d for d in deg.values()) / ((n - 1) * (n - 2)) if n > 2 else 0.0
    # Louvain depends on its seed (and on input order), so a single run is not a statistic: run LOUVAIN_SEEDS
    # fixed seeds, report medians and ranges, and display the median run's partition (highest Q among ties)
    runs = []
    for s in range(LOUVAIN_SEEDS):
        cs = nx.community.louvain_communities(g, seed=s, weight="weight")
        runs.append((cs, nx.community.modularity(g, cs, weight="weight"), sum(1 for c in cs if len(c) >= 5)))
    med_ge5 = int(median_low([r[2] for r in runs]))
    comms, q, _ = max((r for r in runs if r[2] == med_ge5), key=lambda r: r[1])
    n_comms = [len(r[0]) for r in runs]
    qs = [r[1] for r in runs]
    k = min(BETWEENNESS_K, nl)
    bc = nx.betweenness_centrality(lcc, k=k, seed=7, normalized=True)
    bmax = max(bc.values()) if bc else 0.0
    b_central = sum(bmax - v for v in bc.values()) / (nl - 1) if nl > 1 else 0.0
    srcs = sorted(lcc.nodes)
    if nl > PATH_SAMPLES:
        step = nl / PATH_SAMPLES
        srcs = [srcs[int(i * step)] for i in range(PATH_SAMPLES)]
    dists = []
    for s in srcs:
        dists.extend(d for t, d in nx.single_source_shortest_path_length(lcc, s).items() if t != s)
    top_b = sorted(bc.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    top_d = sorted(deg.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    big = sorted(comms, key=len, reverse=True)[:6]
    return {
        "nodes": n, "edges": m, "density": round(2 * m / (n * (n - 1)), 5),
        "avg_degree": round(2 * m / n, 2), "components": len(comps), "lcc_nodes": nl,
        "degree_centralization": round(freeman, 4),
        "betweenness_centralization": round(b_central, 4),
        "modularity": round(median(qs), 4), "modularity_range": [round(min(qs), 4), round(max(qs), 4)],
        "communities": int(median_low(n_comms)), "communities_range": [min(n_comms), max(n_comms)],
        # communities of ≥ 5 members: ignores isolates/tiny fragments (median over seeds)
        "communities_ge5": med_ge5, "communities_ge5_range": [min(r[2] for r in runs), max(r[2] for r in runs)],
        "avg_path_length": round(mean(dists), 3) if dists else None,
        "diameter_sampled": max(dists) if dists else None,
        "avg_clustering": round(nx.average_clustering(lcc, weight=None), 4) if nl <= 3000 else None,
        "top_brokers": [{"id": i, "label": labels.get(i, i), "betweenness": round(v, 4)} for i, v in top_b],
        "top_hubs": [{"id": i, "label": labels.get(i, i), "degree": d} for i, d in top_d],
        "largest_communities": [{"size": len(c), "core": [labels.get(i, i) for i in
                                                          sorted(c, key=lambda x: -deg[x])[:4]]} for c in big],
        "method": {"betweenness_k": k, "path_sources": len(srcs), "louvain_seeds": LOUVAIN_SEEDS,
                   "projection": f"entity edges + shared-verse pairs (≤{MAX_PER_VERSE}/verse)"},
    }
