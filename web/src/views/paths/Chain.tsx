// The traced Sūtra Path, revealed hop by hop: every node with its Sacred Text's colour, every hop with the kind of tie
// that joins it (shared hub · verse parallel · doctrinal resonance · causal · doctrinal · structural) and the verse it
// stands on, a click from the Reader. Review hops (a curator's reading) are drawn dashed.
import type { CSSProperties } from "react";
import type { Canon, NodeRef, PathHop, PathResult } from "../../lib/canon";
import { kindNoun } from "../../lib/format";
import { appPath, BRIDGE_TEXT, cap } from "./bridge";

const key = (l: string) => (l.split(":")[1] ?? "").split(".").map((x) => (/^\d+$/.test(x) ? x.padStart(5, "0") : x)).join(".");
/** the verbatim words quoted for one side of a resonance (a range is quoted from the verse that carries them) */
function quoteOf(quotes: Record<string, string>, locus: string, to: string | null): string | null {
  if (quotes[locus]) return quotes[locus];
  if (!to) return null;
  const c = locus.split(":")[0], a = key(locus), z = key(to);
  const hit = Object.keys(quotes).find((k) => k.split(":")[0] === c && key(k) >= a && key(k) <= z);
  return hit ? quotes[hit] : null;
}

/** pack slug of a node (entities by their pack, verses by their corpus); null for hubs */
export function slugOfNode(canon: Canon, n: NodeRef): string | null {
  if (n.type === "entity") return n.text_id ? canon.packById.get(n.text_id)?.slug ?? null : null;
  if (n.type === "verse") {
    const c = n.id.split(":")[0];
    return canon.packs.find((p) => p.corpora.some((x) => x.id === c))?.slug ?? null;
  }
  return null;
}
/** the engine's sentence for a step, said for readers (the MCP server keeps the engine's own wording) */
export function plainStatement(s: string): string {
  return s
    .replace(/ \(cross-text hub\)/g, " (shared across texts)")
    .replace(/ is an instance of /g, " is the same idea as ")
    .replace(/ co occurs with /g, " appears with ")
    .replace(/ mentions character /g, " mentions ");
}

export function textOfNode(canon: Canon, n: NodeRef): string {
  if (n.type === "hub") return `Shared across ${n.texts ?? 0} ${n.texts === 1 ? "Sacred Text" : "Sacred Texts"}`;
  if (n.type === "verse") {
    const s = slugOfNode(canon, n);
    return s ? canon.packBySlug.get(s)?.title ?? "verse" : "verse";
  }
  return n.text ?? "";
}

function Node({ canon, n, k, last }: { canon: Canon; n: NodeRef; k: number; last: boolean }) {
  const slug = slugOfNode(canon, n);
  const color = n.type === "hub" ? "var(--gilt-2)" : slug ? `var(--pk-${slug})` : "var(--text-3)";
  return (
    <div className={`sp-node is-${n.type}${k === 0 ? " is-start" : ""}${last ? " is-end" : ""}`} style={{ "--nc": color } as CSSProperties}>
      <span className="sp-node-n" aria-hidden>{String(k + 1).padStart(2, "0")}</span>
      <div className="sp-node-b">
        <a className="sp-node-l" href={appPath(n.url)}>{n.type === "verse" ? n.label : cap(n.label)}</a>
        <span className="sp-node-t"><i className="sp-dot" aria-hidden />{textOfNode(canon, n)}{n.type === "entity" && n.kind ? <span className="sp-node-kind"> · {kindNoun(n.kind)}</span> : null}</span>
      </div>
    </div>
  );
}

function Hop({ h }: { h: PathHop }) {
  const r = h.resonance;
  return (
    <div className={`sp-hop b-${h.bridge}${h.review ? " is-review" : ""}${h.cross_text ? " is-cross" : ""}`}>
      <span className="sp-hop-line" aria-hidden />
      <div className="sp-hop-b">
        <div className="sp-hop-hd">
          <span className="sp-bridge">{BRIDGE_TEXT[h.bridge] ?? h.bridge}</span>
          {h.cross_text ? <span className="sp-cross" title="This step crosses from one Sacred Text to another">↔ into another text</span> : null}
          {h.review ? <span className="sp-review" title="A scholar's reading, still being checked">under review</span> : null}
          {h.locus ? <a className="sp-locus mono" href={appPath(h.verse_url)} title={`Read ${h.locus}`}>{h.locus}</a> : null}
        </div>
        <p className="sp-stmt">{plainStatement(h.statement)}</p>
        {r ? (
          <div className="sp-res">
            {r.why ? <p className="sp-res-why">{r.why}</p> : null}
            <div className="sp-res-q">
              {[r.a, r.b].map((side) => (
                <a key={side.locus} className="sp-res-side" href={appPath(side.url)}>
                  <span className="mono">{side.locus}{side.to ? `–${side.to.split(".").pop()}` : ""}</span>
                  {quoteOf(r.quotes, side.locus, side.to) ? <span className="iast" lang="sa-Latn">“{quoteOf(r.quotes, side.locus, side.to)}”</span> : null}
                </a>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Chain({ canon, res, animate }: { canon: Canon; res: PathResult; animate: boolean }) {
  return (
    <ol className={`sp-chain${animate ? " is-anim" : ""}`} aria-label={`The connection, ${res.hops.length} steps`}>
      {res.nodes.map((n, k) => (
        <li key={`${n.type}:${n.id}:${k}`} className="sp-step" style={{ "--i": k } as CSSProperties}>
          {k > 0 ? <Hop h={res.hops[k - 1]} /> : null}
          <Node canon={canon} n={n} k={k} last={k === res.nodes.length - 1} />
        </li>
      ))}
    </ol>
  );
}
