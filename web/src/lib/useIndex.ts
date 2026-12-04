// The site index for components that only need its figures (the number of Sacred Texts in copy, for instance).
import { useEffect, useState } from "react";
import { loadIndex } from "./data";
import type { SiteIndex } from "./types";

export function useIndex(): SiteIndex | null {
  const [idx, setIdx] = useState<SiteIndex | null>(null);
  useEffect(() => {
    let live = true;
    loadIndex().then((i) => live && setIdx(i)).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return idx;
}
