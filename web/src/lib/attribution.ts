// Who a verse's English is by. A verse-level English layer is either a public-domain translator's (Swami
// Vivekananda's Yoga Sūtras, Swami Swarupananda's Gītā …) or a study rendering written from the committed Sanskrit
// through Viśvarūpa's gloss workqueue – which is always labelled as such and never presented as a translator's work.
// Used by the Reader (verse rows, the "Cited verse" card, share cards) and the Concept Evolution columns.
import type { PassageGloss } from "./types";

export const STUDY_SRC = "src:visvarupa-study-en";
export const STUDY_LABEL = "Study rendering · Viśvarūpa";
export const STUDY_NOTE = "Written from the Sanskrit through Viśvarūpa’s gloss workqueue · CC BY 4.0 · under review";

/** a manifest source as the compiled manifest carries it (`author` only on gloss sources) */
export interface SourceLike { id: string; title: string; author?: string | null; licence?: string | null }

/** section-aligned public-domain glosses of the epics, by source id */
export const TRANSLATOR: Record<string, string> = { "src:kmg-en": "K. M. Ganguli", "src:mnd-ram-en": "M. N. Dutt", "src:mnd-mbh-en": "M. N. Dutt" };

export interface EnglishBy {
  /** the tag under the English: "Swami Vivekananda · 1896" or "Study rendering · Viśvarūpa" */
  label: string;
  /** the translator's name alone (share cards), or the study label */
  name: string;
  /** tooltip: the source's title and licence, or the study rendering's note */
  title: string;
  study: boolean;
  /** the name is a translator's (not a fallback to the source title) */
  translator: boolean;
}

export const isStudy = (g: PassageGloss | null | undefined): boolean => !!g && (g.kind === "study" || g.src === STUDY_SRC);

/** "Swami Vivekananda" from the source's author, else from "… tr. Swami Vivekananda; …" in its title */
function translatorName(src: string, s: SourceLike | undefined): string | null {
  if (TRANSLATOR[src]) return TRANSLATOR[src];
  if (s?.author?.trim()) return s.author.trim();
  const m = s?.title ? /\btr(?:ans)?\.\s+([^;,()]+)/.exec(s.title) : null;
  return m ? m[1].trim() : null;
}

/** the edition's year: "(1909)" in the title, else "published 1896" in the licence */
function yearOf(s: SourceLike | undefined): string | null {
  const m = (s?.title && /\((1[5-9]\d\d)\)/.exec(s.title)) || (s?.licence && /\bpublished\s+(1[5-9]\d\d)\b/i.exec(s.licence));
  return m ? m[1] : null;
}

/** a translator's grouped rendering ("verses 1.4–1.6"), or null when the English belongs to this verse alone */
export function spanOf(gloss: PassageGloss | null | undefined): { first: string; last: string; label: string } | null {
  const sp = gloss?.span;
  if (!Array.isArray(sp) || sp.length !== 2 || sp[0] === sp[1]) return null;
  const path = (l: string) => l.slice(l.indexOf(":") + 1);
  return { first: sp[0], last: sp[1], label: `verses ${path(sp[0])}–${path(sp[1])}` };
}

/** the attribution of a verse's English (`gloss` from the text shard, `sources` from the pack manifest) */
export function englishBy(gloss: PassageGloss | null | undefined, sources: readonly SourceLike[] | undefined): EnglishBy | null {
  if (!gloss) return null;
  if (isStudy(gloss)) return { label: STUDY_LABEL, name: STUDY_LABEL, title: STUDY_NOTE, study: true, translator: false };
  const src = gloss.src ?? "";
  const s = sources?.find((x) => x.id === src);
  const name = translatorName(src, s);
  const year = yearOf(s);
  const title = [s?.title, s?.licence].filter(Boolean).join(" · ") || src;
  if (name) return { label: year ? `${name} · ${year}` : name, name, title, study: false, translator: true };
  if (s?.title) return { label: s.title, name: s.title, title, study: false, translator: false };
  return src ? { label: "Public-domain English", name: "Public-domain English", title, study: false, translator: false } : null;
}
