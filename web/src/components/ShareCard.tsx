// Save Card + Copy Link: the subtle share pair on every verse, karma chain and entity.
// "Save Card" opens a small popover – format toggle (Story 4:5 · Landscape 1.91:1), a live miniature of the exact PNG,
// Download (and Share… where the browser can share files). "Copy Link" copies the canonical production URL.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  bookplateBlob, bookplateFilename, downloadBookplate, FORMATS, renderBookplate, type BookplateSpec, type CardFormat,
} from "../lib/bookplateCard";
import "./sharecard.css";

const FORMAT_KEY = "vr-card-format";
const readFormat = (): CardFormat => {
  try {
    return localStorage.getItem(FORMAT_KEY) === "landscape" ? "landscape" : "story";
  } catch {
    return "story";
  }
};

export function CardIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden>
      <rect x="2.5" y="1.5" width="11" height="13" rx="0.6" />
      <rect x="4.3" y="3.3" width="7.4" height="9.4" rx="0.2" strokeOpacity="0.55" />
      <path d="M6 6.4h4M6.6 8.4h2.8" strokeLinecap="round" />
    </svg>
  );
}
export function LinkIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden>
      <path d="M6.6 9.4l2.8-2.8" />
      <path d="M7.4 4.6l1.1-1.1a2.6 2.6 0 0 1 3.7 3.7l-1.1 1.1" />
      <path d="M8.6 11.4l-1.1 1.1a2.6 2.6 0 0 1-3.7-3.7l1.1-1.1" />
    </svg>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the selection fallback */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:-1000px;left:-1000px;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** The pair. `spec` is built lazily (it may need a fetch, e.g. the pack title) the first time the popover opens. */
export function ShareActions({ spec, url, compact, what = "card", saveLabel = "Save as image", copyLabel = "Copy link" }: {
  spec: () => BookplateSpec | Promise<BookplateSpec>;
  /** absolute canonical URL (router canonicalUrl) */
  url: string;
  /** icon-only, for dense lists (verse rows) */
  compact?: boolean;
  /** accessible noun: "verse", "chain", "entity" */
  what?: string;
  /** button words (default "Save Card" / "Copy Link"), e.g. "Save Path Card" / "Copy Path Link" */
  saveLabel?: string;
  copyLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => setCopied((await copyText(url)) ? "ok" : "fail");
  return (
    <span className={`share-actions${compact ? " compact" : ""}`}>
      <button ref={btn} type="button" className={`btn share-btn${open ? " on" : ""}`} aria-haspopup="dialog" aria-expanded={open}
        title={`Save this ${what} as a picture you can share (PNG)`} aria-label={compact ? `Save ${what} card` : undefined}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>
        <CardIcon />{compact ? null : <span>{saveLabel}</span>}
      </button>
      <button type="button" className={`btn share-btn${copied === "ok" ? " done" : ""}`} onClick={(e) => { e.stopPropagation(); void copy(); }}
        title={copied === "fail" ? url : `Copy the link to this ${what}`} aria-label={compact ? `Copy ${what} link` : undefined}>
        <LinkIcon />{compact ? null : <span>{copied === "ok" ? "Copied ✓" : copied === "fail" ? "Copy failed" : copyLabel}</span>}
      </button>
      {compact && copied ? <span className="share-toast" role="status">{copied === "ok" ? "Link copied ✓" : "Copy failed"}</span> : null}
      {open ? <SharePopover anchor={btn} spec={spec} onClose={() => { setOpen(false); btn.current?.focus({ preventScroll: true }); }} /> : null}
    </span>
  );
}

const NARROW = 560;

function SharePopover({ anchor, spec, onClose }: {
  anchor: RefObject<HTMLButtonElement | null>; spec: () => BookplateSpec | Promise<BookplateSpec>; onClose: () => void;
}) {
  const [format, setFormatS] = useState<CardFormat>(readFormat);
  const [data, setData] = useState<BookplateSpec | null>(null);
  const [status, setStatus] = useState<{ kind: "busy" | "ok" | "err"; text: string } | null>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });
  const [sheet, setSheet] = useState(() => window.innerWidth <= NARROW);
  const pop = useRef<HTMLDivElement>(null);
  const prev = useRef<HTMLCanvasElement>(null);
  const [canShare] = useState(() => {
    try {
      return !!navigator.canShare?.({ files: [new File([new Uint8Array(1)], "x.png", { type: "image/png" })] });
    } catch {
      return false;
    }
  });
  const setFormat = (f: CardFormat) => {
    setFormatS(f);
    try {
      localStorage.setItem(FORMAT_KEY, f);
    } catch {
      /* private mode */
    }
  };

  // the spec is read once, when the popover opens (callers pass inline closures)
  const specRef = useRef(spec);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(specRef.current).then((s) => live && setData(s))
      .catch((e: unknown) => live && setStatus({ kind: "err", text: String(e) }));
    return () => { live = false; };
  }, []);

  // live miniature: the same renderer at a fraction of the export density
  useEffect(() => {
    if (!data || !prev.current) return;
    const { w } = FORMATS[format];
    const cssW = format === "story" ? 196 : 268;
    const c = prev.current;
    let live = true;
    renderBookplate(c, data, format, (cssW / w) * Math.min(2, window.devicePixelRatio || 1)).then(() => {
      if (live) c.style.width = `${cssW}px`;
    }).catch(() => undefined);
    return () => { live = false; };
  }, [data, format]);

  // anchor under (or above) the button inside the viewport; a bottom sheet on phones
  const place = useCallback(() => {
    const el = pop.current, a = anchor.current;
    if (!el || !a) return;
    const narrow = window.innerWidth <= NARROW;
    setSheet(narrow);
    if (narrow) {
      setPos({});
      return;
    }
    const r = a.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, g = 8;
    const left = Math.max(g, Math.min(vw - w - g, r.right - w));
    let top = r.bottom + g;
    if (top + h > vh - g) top = r.top - h - g >= g ? r.top - h - g : Math.max(g, vh - h - g);
    setPos({ left, top });
  }, [anchor]);
  useLayoutEffect(() => { place(); }, [place, format, data]);
  useEffect(() => {
    const onWin = () => place();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    window.addEventListener("resize", onWin);
    window.addEventListener("scroll", onWin, true);
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    pop.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("resize", onWin);
      window.removeEventListener("scroll", onWin, true);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [place, onClose, anchor]);

  const save = async () => {
    if (!data) return;
    setStatus({ kind: "busy", text: "Engraving the plate…" });
    try {
      const b = await downloadBookplate(data, format);
      setStatus({ kind: "ok", text: `Saved ✓ · ${FORMATS[format].w * 2}×${FORMATS[format].h * 2} PNG · ${Math.round(b.size / 1024)} KB` });
    } catch (e) {
      setStatus({ kind: "err", text: `Could not render the card (${String(e)})` });
    }
  };
  const share = async () => {
    if (!data) return;
    setStatus({ kind: "busy", text: "Engraving the plate…" });
    try {
      const b = await bookplateBlob(data, format);
      const file = new File([b], bookplateFilename(data, format), { type: "image/png" });
      await navigator.share({ files: [file] });
      setStatus(null);
    } catch (e) {
      if ((e as DOMException)?.name === "AbortError") setStatus(null);
      else setStatus({ kind: "err", text: `Sharing failed (${String(e)})` });
    }
  };

  return createPortal(
    <div ref={pop} className={`share-pop${sheet ? " sheet" : ""}`} style={pos} role="dialog" aria-label="Save a bookplate card"
      onClick={(e) => e.stopPropagation()}>
      <div className="share-pop-hd">
        <span className="eyebrow">Picture to share</span>
        <button type="button" className="btn icon share-x" onClick={onClose} aria-label="Close">✕</button>
      </div>
      <div className="seg share-seg" role="radiogroup" aria-label="Card format">
        {(Object.keys(FORMATS) as CardFormat[]).map((f, i) => (
          <button key={f} type="button" role="radio" aria-checked={format === f} className={format === f ? "on" : ""}
            data-autofocus={i === 0 ? "" : undefined} onClick={() => setFormat(f)}>
            <b>{FORMATS[f].label}</b><span>{FORMATS[f].hint}</span>
          </button>
        ))}
      </div>
      <div className={`share-prev ${format}`}>
        {data ? <canvas ref={prev} aria-label="Card preview" /> : <div className="skeleton share-prev-sk" />}
      </div>
      <div className="share-pop-ft">
        <button type="button" className="btn solid" onClick={save} disabled={!data || status?.kind === "busy"}>Download picture</button>
        {canShare ? <button type="button" className="btn" onClick={share} disabled={!data || status?.kind === "busy"}>Share…</button> : null}
      </div>
      {status ? <p className={`share-status ${status.kind}`} role="status">{status.text}</p> : null}
    </div>,
    document.body,
  );
}
