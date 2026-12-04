// The Observatory inside another view (the pack workspace's "3D Universe" tab lazy-imports this default export).
// Keep this signature stable. Three-free: Stage fetches the WebGL scene with a dynamic import() from an effect.
import Stage from "./Stage";

export interface ObservatoryEmbedProps {
  /** fly into one Sacred Text's galaxy (pack slug); undefined = all of them */
  slug?: string;
  /** entity id to fly to and select on open */
  focus?: string;
  /** called when the user selects an entity (or null) inside the 3D view */
  onSelect?: (id: string | null, slug: string | null) => void;
  /** CSS height of the embed (default "100%") */
  height?: string;
}

export default function ObservatoryEmbed({ slug, focus, onSelect, height = "100%" }: ObservatoryEmbedProps) {
  return <Stage variant="embed" slug={slug} focus={focus} onSelect={onSelect} height={height} />;
}
