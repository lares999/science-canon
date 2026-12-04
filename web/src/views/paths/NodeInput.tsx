// A diacritic-insensitive autocomplete over every entity and cross-text hub of the canon (krishna → Kṛṣṇa, Devanāgarī
// too), backed by the same search the MCP server's search_canon runs. ↑ ↓ choose · Enter picks · Esc closes.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Canon, SearchHit } from "../../lib/canon";
import { kindNoun } from "../../lib/format";
import { cap } from "./bridge";

export interface Chosen { id: string; label: string }

const slugOfHit = (canon: Canon, h: SearchHit): string | null => {
  const tid = (h as SearchHit & { text_id?: string }).text_id;
  return tid ? canon.packById.get(tid)?.slug ?? null : null;
};

export function NodeInput({ canon, value, onChoose, placeholder, label, autoFocus }: {
  canon: Canon | null; value: Chosen | null; onChoose: (c: Chosen | null) => void; placeholder: string; label: string; autoFocus?: boolean;
}) {
  const [text, setText] = useState(value ? cap(value.label) : "");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const lid = useId();
  // the chosen value changed from outside (a preset, swap, a deep link resolved)
  useEffect(() => { setText(value ? cap(value.label) : ""); }, [value?.id, value?.label]);
  const hits = useMemo(() => {
    const q = text.trim();
    if (!canon || !q || (value && cap(value.label) === text)) return [];
    try {
      return canon.search(q, { limit: 14 }).filter((h) => h.type === "entity" || h.type === "hub").slice(0, 8);
    } catch {
      return [];
    }
  }, [canon, text, value]);
  useEffect(() => { setAt(0); }, [hits]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);
  const choose = (h: SearchHit) => {
    onChoose({ id: h.id, label: h.label });
    setText(cap(h.label));
    setOpen(false);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setAt((i) => Math.min(hits.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") {
      if (open && hits[at]) { e.preventDefault(); choose(hits[at]); }
      else if (text.trim() && !value) { e.preventDefault(); onChoose({ id: text.trim(), label: text.trim() }); setOpen(false); }
    } else if (e.key === "Escape") setOpen(false);
  };
  const show = open && hits.length > 0;
  return (
    <div className={`sp-input${show ? " is-open" : ""}`} ref={box}>
      <label className="sp-input-k" htmlFor={`${lid}-in`}>{label}</label>
      <input id={`${lid}-in`} type="text" value={text} placeholder={placeholder} autoComplete="off" spellCheck={false} autoFocus={autoFocus}
        role="combobox" aria-expanded={show} aria-controls={`${lid}-list`} aria-autocomplete="list"
        aria-activedescendant={show && hits[at] ? `${lid}-o${at}` : undefined}
        onChange={(e) => { setText(e.target.value); setOpen(true); if (value) onChoose(null); }}
        onFocus={() => setOpen(true)} onKeyDown={onKey} disabled={!canon} />
      {text ? (
        <button type="button" className="sp-input-x" aria-label={`Clear ${label}`} onClick={() => { setText(""); onChoose(null); }}>✕</button>
      ) : null}
      {show ? (
        <ul className="sp-options" role="listbox" id={`${lid}-list`}>
          {hits.map((h, i) => {
            const slug = h.type === "entity" && canon ? slugOfHit(canon, h) : null;
            return (
              <li key={h.id} id={`${lid}-o${i}`} role="option" aria-selected={i === at} className={i === at ? "on" : ""}
                onMouseDown={(e) => { e.preventDefault(); choose(h); }} onMouseEnter={() => setAt(i)}>
                <span className="sp-opt-dot" style={{ background: h.type === "hub" ? "var(--gilt-2)" : slug ? `var(--pk-${slug})` : "var(--text-3)" }} aria-hidden />
                <span className="sp-opt-l">{cap(h.label)}</span>
                <span className="sp-opt-m">
                  {h.type === "hub" ? `shared across ${(h.texts ?? []).length} texts` : `${kindNoun(h.kind ?? "concept")} · ${h.text ?? ""}`}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
