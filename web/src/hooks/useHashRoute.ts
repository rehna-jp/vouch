import { useEffect, useMemo, useState } from "react";
import { parseRoute, type Route } from "../lib/routes";

/** Current hash route, updated on `hashchange`. */
export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return useMemo(() => parseRoute(hash), [hash]);
}

/** Stable key for a route, used for scroll reset and document titles. */
export function routeKey(route: Route): string {
  switch (route.name) {
    case "debt":
      return `debt:${route.id}`;
    case "history":
      return `history:${route.address ?? ""}`;
    default:
      return route.name;
  }
}
