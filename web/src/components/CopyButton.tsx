import { useEffect, useId, useRef, useState } from "react";
import { copyText } from "../lib/clipboard";

type CopyState = "idle" | "copied" | "failed";

export function CopyButton({
  text,
  label = "Copy link",
}: {
  text: string;
  label?: string;
}) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const handleCopy = async () => {
    const copied = await copyText(text);
    setState(copied ? "copied" : "failed");
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2200);
  };

  return (
    <button
      type="button"
      className="button button-secondary button-compact"
      onClick={() => void handleCopy()}
    >
      <span aria-live="polite">
        {state === "copied"
          ? "Copied!"
          : state === "failed"
            ? "Copy failed — select the link"
            : label}
      </span>
    </button>
  );
}

/** Read-only share URL with select-on-focus and a copy button. */
export function ShareLinkBox({
  url,
  label,
  hint,
}: {
  url: string;
  label: string;
  hint?: string;
}) {
  const inputId = useId();
  const hintId = `${inputId}-hint`;

  return (
    <div className="share-box">
      <label className="field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="share-row">
        <input
          id={inputId}
          className="input input-url"
          value={url}
          readOnly
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
          aria-describedby={hint ? hintId : undefined}
        />
        <CopyButton text={url} />
      </div>
      {hint ? (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
