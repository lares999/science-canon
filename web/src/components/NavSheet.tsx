// The phone / small-tablet menu (< 900 px): a slide-over sheet with every primary route as a full-width row, then the
// two actions the desktop header carries as pills (Connect to AI · Scholar). Ink or parchment with the theme.
// Closes on backdrop tap, ✕, Esc, or any navigation; focus moves into the sheet and back to the ☰ button.
import { useEffect, useRef } from "react";
import { Emblem } from "./Asset";

export interface NavItem { label: string; href: string; on: boolean; /** one plain line: what the page is for */ hint?: string }

export function NavSheet({ items, onClose, onMcp, onScholar, scholarOpen }: {
  items: NavItem[];
  onClose: () => void;
  onMcp: () => void;
  onScholar: () => void;
  scholarOpen: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden"; // the page under the sheet stays put
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>("a, button")];
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      html.style.overflow = prev;
      opener?.focus?.({ preventScroll: true });
    };
  }, [onClose]);

  return (
    <div className="navsheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} className="navsheet" role="dialog" aria-modal="true" aria-label="Site menu" id="site-menu">
        <div className="navsheet-hd">
          <span className="navsheet-brand"><Emblem size={22} /><span className="eyebrow">The cosmic form of Indian knowledge</span></span>
          <button className="btn icon navsheet-x" onClick={onClose} aria-label="Close menu">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden><path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          </button>
        </div>
        <nav className="navsheet-links" aria-label="Primary">
          {items.map((n) => (
            <a key={n.href} href={n.href} className={n.on ? "on" : ""} aria-current={n.on ? "page" : undefined} onClick={onClose}>
              <span className="navsheet-l"><span>{n.label}</span>{n.hint ? <span className="navsheet-hint">{n.hint}</span> : null}</span>
              <span className="navsheet-arr" aria-hidden>›</span>
            </a>
          ))}
        </nav>
        <div className="navsheet-actions">
          <button className={`navsheet-act gilt${scholarOpen ? " on" : ""}`} onClick={() => { onClose(); onScholar(); }} aria-pressed={scholarOpen}>
            <span className="navsheet-act-k mono">✦</span>
            <span className="navsheet-act-t"><b>Ask a question</b><span>A short answer with the verses it rests on · needs a free AI key</span></span>
          </button>
          <button className="navsheet-act" onClick={() => { onClose(); onMcp(); }} aria-haspopup="dialog">
            <span className="navsheet-act-k mono">AI</span>
            <span className="navsheet-act-t"><b>Add to your AI</b><span>Let Claude, Cursor or Codex quote these texts</span></span>
          </button>
        </div>
      </div>
    </div>
  );
}
