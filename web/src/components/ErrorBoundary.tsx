// Catches what a page throws while rendering, so one failure never blanks the whole site. A missing lazy chunk
// (a new deployment replaced the hashed files while this tab was open) reloads the page once by itself; anything
// else shows a calm "could not open" page with Reload and Home. The boundary resets when the path changes.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { revealApp } from "../lib/boot";

const CHUNK = /dynamically imported module|Importing a module script failed|error loading dynamically|Unable to preload CSS/i;
const KEY = "vr-chunk-reload";

/** reload once (per path, per minute) when a lazy chunk vanished after a new deployment */
export function reloadForStaleChunk(): boolean {
  try {
    const last = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { p: string; t: number } | null;
    if (last && last.p === location.pathname && Date.now() - last.t < 60_000) return false;
    sessionStorage.setItem(KEY, JSON.stringify({ p: location.pathname, t: Date.now() }));
  } catch { /* private mode: still try once */ }
  location.reload();
  return true;
}

export class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Viśvarūpa: a page failed to render", error, info.componentStack);
    revealApp(); // never leave the opening screen over a failure
    if (CHUNK.test(error.message)) reloadForStaleChunk();
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const stale = CHUNK.test(error.message);
    return (
      <div className="route-fail" role="alert">
        <div className="eyebrow">{stale ? "A newer version is live" : "Something went wrong"}</div>
        <h1 className="display-2">This page could not open.</h1>
        <p className="lede">
          {stale
            ? "Viśvarūpa was updated while this tab was open, so part of this page is no longer on the server. Reloading fetches the current version."
            : "An unexpected error stopped this page from rendering. Reloading usually fixes it; every other page still works."}
        </p>
        <div className="row">
          <button className="btn solid" onClick={() => location.reload()}>Reload this page</button>
          <a className="btn" href="/">Return to Viśvarūpa</a>
        </div>
        <p className="mono small muted route-fail-msg">{error.message}</p>
      </div>
    );
  }
}
