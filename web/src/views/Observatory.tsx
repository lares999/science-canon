// The 3D Cosmos route: /cosmos[/<slug>][?focus=<entity or hub id>][&path=<from>|<to>] (old /observatory links still
// parse). Full-bleed studio (canvas + docked Study Inspector). The galaxy chosen in the camera bar and the selection
// are mirrored into the URL (history.replaceState) so every view of the sky is a shareable link; a Sūtra Path (path=)
// stays in the URL until the user leaves it. three loads only inside Stage's effect.
import { useCallback, useRef } from "react";
import { navigate, type Route } from "../lib/router";
import Stage from "./observatory/Stage";

export default function Observatory({ route }: { route: Extract<Route, { view: "observatory" }> }) {
  const pathRef = useRef(route.path);
  pathRef.current = route.path;
  const onRoute = useCallback((slug: string | undefined, focus: string | undefined) => {
    navigate({ view: "observatory", slug, focus, path: pathRef.current }, { replace: true });
  }, []);
  const onPathClear = useCallback(() => {
    pathRef.current = undefined; // before the selection's own URL echo, which must not write the path back
    navigate({ view: "observatory", slug: route.slug, focus: route.focus }, { replace: true });
  }, [route.slug, route.focus]);
  return (
    <div className="page full">
      <Stage variant="page" slug={route.slug} focus={route.focus} path={route.path} onRoute={onRoute} onPathClear={onPathClear} />
    </div>
  );
}
