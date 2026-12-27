import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionProgress, ProgressFn, TxResult } from "../lib/actions";
import { ActionError, messageOf } from "../lib/errors";

export type ActionFeedbackState =
  | { kind: "progress"; label: string; progress: ActionProgress }
  | { kind: "success"; label: string; message: string; hash: string }
  | { kind: "error"; label: string; error: ActionError };

export interface RunOptions<T> {
  /** Builds the success sentence from the decoded result and tx hash. */
  successText?: (value: T, hash: string) => string;
  /** Runs after confirmation (e.g. reload debt, refresh wallet balances). */
  onSuccess?: (result: TxResult<T>) => void | Promise<void>;
}

/**
 * Runs one wallet-backed action at a time and exposes stage progress,
 * success with a tx hash, and mapped errors. `run` resolves to null on failure.
 */
export function useAction() {
  const [feedback, setFeedback] = useState<ActionFeedbackState | null>(null);
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  const pendingRef = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reset = useCallback(() => {
    if (!pendingRef.current) setFeedback(null);
  }, []);

  const run = useCallback(
    async <T,>(
      label: string,
      task: (onProgress: ProgressFn) => Promise<TxResult<T>>,
      options?: RunOptions<T>,
    ): Promise<TxResult<T> | null> => {
      if (pendingRef.current) return null;
      pendingRef.current = true;
      setPending(true);
      setFeedback({ kind: "progress", label, progress: { stage: "preparing" } });
      try {
        const result = await task((progress) => {
          if (mounted.current) setFeedback({ kind: "progress", label, progress });
        });
        if (mounted.current) {
          setFeedback({
            kind: "success",
            label,
            message: options?.successText
              ? options.successText(result.value, result.hash)
              : `${label} confirmed on testnet.`,
            hash: result.hash,
          });
        }
        if (options?.onSuccess) {
          try {
            void Promise.resolve(options.onSuccess(result)).catch(() => undefined);
          } catch {
            // A follow-up refresh failing never hides the confirmed transaction.
          }
        }
        return result;
      } catch (error) {
        const actionError =
          error instanceof ActionError ? error : new ActionError(messageOf(error));
        if (mounted.current) setFeedback({ kind: "error", label, error: actionError });
        return null;
      } finally {
        pendingRef.current = false;
        if (mounted.current) setPending(false);
      }
    },
    [],
  );

  return { feedback, pending, run, reset };
}
