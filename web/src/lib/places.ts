// Where a verse address lives, in words: "mbh:6.24.1" → "Mahābhārata 6.24.1", "rv:1.164.20" → "Ṛgveda Saṃhitā 1.164.20",
// "up:katha.1.2.19" → "Principal Upaniṣads · katha 1.2.19". Multi-corpus packs (Vedas, Rāmāyaṇa) name the corpus,
// single-corpus packs the Sacred Text. Shared by the Scholar sources, the Reader and the cross-text panels.
import type { PackIndexEntry } from "./types";

/** label = name + where; where = the address inside the text in words ("6.24.1", "katha 1.2.19") */
export interface Place { pack: PackIndexEntry; corpus: string; label: string; name: string; path: string; where: string }

/** How a verse relates to one in another text, as words that read before that text's name:
 *  "Same verse in" the Mahābhārata, "Part of" the Mahābhārata, "Quoted in" the Gītā … (`inverse` = seen from the far end) */
export function bridgePhrase(p: string, kind: string | undefined, inverse: boolean): string {
  if (p === "PARALLEL") {
    return kind === "identical" ? "Same verse in" : kind === "variant" ? "A variant of this verse in" : kind === "echo" ? "Echoed in"
      : kind === "doctrinal" ? "A similar teaching in" : "Shared passage in";
  }
  if (kind === "doctrinal" || p === "RESONATES_WITH") return "A similar teaching in";
  if (p === "QUOTES") return inverse ? "Quoted in" : "Quotes";
  if (p === "CONTAINS_TEXT") return inverse ? "Part of" : "Contains";
  if (p === "RETELLS") return inverse ? "Retold in" : "Retells";
  if (p === "COMMENTS_ON") return inverse ? "Commented on in" : "Comments on";
  return "Related to";
}

export function locusPlace(packs: readonly PackIndexEntry[], locus: string): Place | null {
  const [corpus, path = ""] = locus.split(":");
  for (const pack of packs) {
    const c = pack.corpora.find((x) => x.id === corpus);
    if (!c) continue;
    const name = pack.corpora.length > 1 ? c.title : (pack.title.en ?? pack.slug).replace(/^The\s+/, "");
    const [first, ...rest] = path.split(".");
    const named = /^[a-z]/i.test(first) && rest.length > 0;
    const where = named ? `${first} ${rest.join(".")}` : path;
    const label = !path ? name : named ? `${name} · ${where}` : `${name} ${path}`;
    return { pack, corpus, label, name, path, where };
  }
  return null;
}
