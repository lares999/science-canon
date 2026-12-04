// Tab titles in the same "X · Viśvarūpa" pattern the crawler cards use (api/_lib/meta.js). The shell sets a
// route-level default on every page change; a page that knows a better name (a pack, a chapter, a concept) claims
// its path with useTitle, and the shell's default never overwrites a claimed path afterwards.
import { useEffect } from "react";

export const SITE = "Viśvarūpa";
export const HOME_TITLE = "Viśvarūpa · The Cosmic Form of Indian Knowledge";

let owner: string | null = null; // the path whose page has set its own title

/** "A · B · Viśvarūpa" (empty parts dropped) */
export const titled = (...parts: (string | null | undefined | false)[]): string => [...parts.filter(Boolean), SITE].join(" · ");

/** the shell's route-level title; a page that claimed this path keeps its own */
export function setDefaultTitle(t: string): void {
  if (owner !== location.pathname) document.title = t;
}

/** a page's own title (null / undefined while its data is still loading: the default stays) */
export function useTitle(t: string | null | undefined): void {
  useEffect(() => {
    if (!t) return;
    owner = location.pathname;
    document.title = t;
  }, [t]);
}
