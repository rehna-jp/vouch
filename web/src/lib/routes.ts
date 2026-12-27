export type Route =
  | { name: "home" }
  | { name: "create" }
  | { name: "debt"; id: string }
  | { name: "history"; address?: string }
  | { name: "notFound" };

/** Parses a hash route such as `#/debt/3` into a small typed route. */
export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "") || "/";
  const path = raw.split("?")[0] ?? "/";
  const segments = path
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  if (segments.length === 0) return { name: "home" };
  if (segments.length === 1 && segments[0] === "create") return { name: "create" };
  if (segments.length === 2 && segments[0] === "debt") {
    return { name: "debt", id: segments[1] };
  }
  if (segments[0] === "history") {
    if (segments.length === 1) return { name: "history" };
    if (segments.length === 2) return { name: "history", address: segments[1] };
  }
  return { name: "notFound" };
}

export function debtPath(id: bigint | number | string): string {
  return `#/debt/${encodeURIComponent(String(id))}`;
}

export function historyPath(address: string): string {
  return `#/history/${encodeURIComponent(address)}`;
}

/** Absolute, shareable URL for a hash route (works on static hosting). */
export function shareUrl(hashPath: string): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  const path = hashPath.startsWith("#") ? hashPath : `#${hashPath}`;
  return `${base}${path}`;
}
