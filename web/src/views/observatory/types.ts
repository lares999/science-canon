// Contract between the React shell (Stage.tsx, three-free) and the WebGL scene (scene.ts, the only module that
// imports three). Type-only: importing this file never pulls three into a chunk.
import type { Model, Palette } from "./model";

/** what the pointer is on: an entity (global node index into universe.nodes) or a shared hub (index into hubs) */
export type Pick = { type: "node"; index: number } | { type: "hub"; index: number };

/** star colour: by Sacred Text ("tradition" is the internal key) or by entity kind */
export type ColorBy = "tradition" | "kind";

export interface ViewState {
  /** pack index (universe.packs order) of the galaxy the camera is flown into; null = all the Sacred Texts */
  isolate: number | null;
  colorBy: ColorBy;
  /** by kind index (universe.kinds); true = filtered out (not drawn, not pickable) */
  hiddenKinds: readonly boolean[];
  /** intra-pack edges */
  edges: boolean;
  /** pack ↔ pack arcs (verse-level textual bridges) */
  bridges: boolean;
  /** node → shared-hub arcs */
  hubArcs: boolean;
}

export interface SceneOptions {
  /** element that receives the <canvas> (fills it) */
  host: HTMLElement;
  /** absolutely positioned layer for the projected HTML labels */
  labels: HTMLElement;
  /** elements (HUD, title, camera bar, a bottom-sheet inspector) that labels must not run underneath; `inset`
   *  ones also reserve a horizontal band the camera frames around (lens shift). Re-read on relayout(). */
  obstacles: () => { el: HTMLElement; inset: boolean }[];
  model: Model;
  palette: Palette;
  view: ViewState;
  selection: Pick | null;
  reducedMotion: boolean;
  onPick: (p: Pick | null) => void;
  /** a galaxy header was clicked (pack index) */
  onGalaxy?: (pack: number) => void;
  /** the user grabbed the camera while the cinematic auto-orbit was on (it is now off) */
  onAutoOrbitStop: () => void;
}

export interface SceneApi {
  setView(v: ViewState, fly: boolean): void;
  select(p: Pick | null, fly: boolean): void;
  /** light a Sūtra Path (its stars / hubs in order) and draw its thread; null clears it. fly: sweep the camera to frame it */
  setPath(nodes: Pick[] | null, fly: boolean): void;
  setAutoOrbit(on: boolean): void;
  /** fly to the framing of the current mode (all of them, or the chosen galaxy) */
  fit(): void;
  /** the opening glide from deep space to the current framing (selection › chosen galaxy › overview) */
  entry(): void;
  /** HUD / title moved or resized: re-read label obstacles */
  relayout(): void;
  dispose(): void;
}
