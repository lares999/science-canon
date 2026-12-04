// Global UI state: provenance drawer, highlights (Scholar → explorer), overlays, theme.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type DrawerState =
  | { type: "edge"; slug: string; s: string; p: string; t: string }
  | { type: "node"; slug: string; id: string }
  | { type: "locus"; locus: string }
  | { type: "hub"; id: string };

interface UI {
  drawer: DrawerState | null;
  openDrawer: (d: DrawerState) => void;
  closeDrawer: () => void;
  highlight: string[]; // entity ids / loci highlighted across views (e.g. from Scholar answers)
  setHighlight: (ids: string[]) => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
  scholarOpen: boolean;
  setScholarOpen: (v: boolean) => void;
  /** "Connect Viśvarūpa to your AI" – the remote MCP server modal (nav pill, Open Renaissance card) */
  mcpOpen: boolean;
  setMcpOpen: (v: boolean) => void;
  theme: "dark" | "light";
  toggleTheme: () => void;
}

const Ctx = createContext<UI | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [highlight, setHighlight] = useState<string[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scholarOpen, setScholarOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(
    () => (document.documentElement.dataset.theme as "dark" | "light") || "dark",
  );
  const toggleTheme = useCallback(() => {
    setTheme((t) => {
      const n = t === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = n;
      try {
        localStorage.setItem("vr-theme", n);
      } catch {
        /* private mode */
      }
      return n;
    });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setDrawer(null);
        setMcpOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const value = useMemo<UI>(
    () => ({
      drawer, openDrawer: setDrawer, closeDrawer: () => setDrawer(null), highlight, setHighlight,
      paletteOpen, setPaletteOpen, scholarOpen, setScholarOpen, mcpOpen, setMcpOpen, theme, toggleTheme,
    }),
    [drawer, highlight, paletteOpen, scholarOpen, mcpOpen, theme, toggleTheme],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUI(): UI {
  const v = useContext(Ctx);
  if (!v) throw new Error("useUI outside UIProvider");
  return v;
}
