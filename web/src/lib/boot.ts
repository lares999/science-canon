// The opening screen (#boot in index.html) covers the page from the first paint until the first page is ready, so a
// reload goes from the seal straight to the finished page: never a half-built shell, a placeholder block or a footer
// jumping up. "Ready" = the page's lazy chunk has rendered (PageReady), no placeholder on it is still waiting for its
// data (every <Loading> holds the screen while it is mounted), and the type is not mid-load – at most HOLD_CAP ms
// after the page rendered, so a slow shard shows its own placeholder instead of an endless seal.
// Paced by animation frames, never timers: Chrome starves timer tasks while a page is still loading resources.
const HOLD_CAP = 2500; // ms after the page rendered
const FONT_WAIT = 200; // ms the type may take on top of that

let requested = false;
let gone = false;
let holds = 0;
let since = 0;

type Fonts = { status: string };
const fonts = () => (document as Document & { fonts?: Fonts }).fonts;

function go() {
  if (gone) return;
  gone = true;
  const boot = document.getElementById("boot");
  if (!boot) return;
  boot.classList.add("is-done");
  const remove = () => {
    boot.remove();
    document.documentElement.classList.remove("boot-obsidian");
  };
  boot.addEventListener("transitionend", remove, { once: true });
  setTimeout(remove, 700); // reduced motion: no transition fires (the screen is already invisible)
}

function tick() {
  if (gone) return;
  const waited = performance.now() - since;
  const f = fonts();
  const typeOk = !f || f.status !== "loading" || waited > FONT_WAIT;
  if ((holds === 0 && typeOk) || waited > HOLD_CAP) go();
  else requestAnimationFrame(tick);
}

/** the first page has rendered: lift the opening screen as soon as nothing on it is still loading */
export function revealApp(): void {
  if (requested) return;
  requested = true;
  if (!document.getElementById("boot")) {
    gone = true;
    return;
  }
  since = performance.now();
  tick();
}

/** keep the opening screen up while a placeholder waits for its data; returns the release (a no-op once lifted) */
export function holdBoot(): () => void {
  if (gone) return () => {};
  holds++;
  let released = false;
  // the release only counts down: the frame loop decides on the next frame, because within one commit a placeholder
  // unmounts (release) before the next placeholder mounts (hold), and a synchronous check would see a false zero
  return () => {
    if (released) return;
    released = true;
    holds--;
  };
}
