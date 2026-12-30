import { useCallback, useEffect, useRef, useState } from "react";
import { messageOf } from "../lib/errors";

export type ResourceState<T> =
  | { kind: "loading" }
  | { kind: "error"; message: string; code?: string }
  | { kind: "ready"; data: T; refreshing: boolean };

function errorCodeOf(error: unknown): string | undefined {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.trim()) return code;
  }
  return undefined;
}

/**
 * Loads async data keyed by `key`. Keeps showing ready data while a reload is
 * in flight (`refreshing`), resets to loading when the key changes, and treats
 * a null loader as an invalid key with `invalidMessage`.
 */
export function useResource<T>(
  key: string,
  loader: ((signal: AbortSignal) => Promise<T>) | null,
  invalidMessage?: string,
): { state: ResourceState<T>; reload: () => void } {
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const [entry, setEntry] = useState<{ key: string; state: ResourceState<T> } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const currentLoader = loaderRef.current;
    if (!currentLoader) return;

    const controller = new AbortController();
    let active = true;

    setEntry((prev) =>
      prev && prev.key === key && prev.state.kind === "ready"
        ? { key, state: { ...prev.state, refreshing: true } }
        : { key, state: { kind: "loading" } },
    );

    currentLoader(controller.signal)
      .then((data) => {
        if (active) setEntry({ key, state: { kind: "ready", data, refreshing: false } });
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        setEntry({
          key,
          state: {
            kind: "error",
            message: messageOf(error),
            code: errorCodeOf(error),
          },
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  let state: ResourceState<T>;
  if (!loader) {
    state = { kind: "error", message: invalidMessage ?? "This link is not valid." };
  } else if (!entry || entry.key !== key) {
    state = { kind: "loading" };
  } else {
    state = entry.state;
  }

  return { state, reload };
}
