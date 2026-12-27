import type { ActionFeedbackState } from "../hooks/useAction";
import type { ActionStage } from "../lib/actions";
import { txUrl } from "../lib/contract";

const STAGES: Array<{ stage: ActionStage; label: string }> = [
  { stage: "preparing", label: "Prepare" },
  { stage: "simulating", label: "Simulate" },
  { stage: "signing", label: "Wallet signature" },
  { stage: "submitting", label: "Submit" },
  { stage: "confirming", label: "Confirm on-chain" },
];

export function shortHash(hash: string): string {
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export function TxLink({
  hash,
  label = "View transaction",
}: {
  hash: string;
  label?: string;
}) {
  return (
    <a className="tx-link" href={txUrl(hash)} target="_blank" rel="noreferrer">
      {label} <code title={hash}>{shortHash(hash)}</code> ↗
    </a>
  );
}

/**
 * One consistent panel for transaction progress, confirmation, and errors.
 * Success and errors always carry the real Stellar testnet transaction link.
 */
export function ActionFeedback({
  feedback,
  onDismiss,
  canDismiss = true,
}: {
  feedback: ActionFeedbackState | null;
  onDismiss?: () => void;
  canDismiss?: boolean;
}) {
  if (!feedback) return null;

  const dismiss =
    canDismiss && onDismiss ? (
      <button type="button" className="feedback-dismiss" onClick={onDismiss}>
        Dismiss
      </button>
    ) : null;

  if (feedback.kind === "progress") {
    const currentIndex = STAGES.findIndex(
      (item) => item.stage === feedback.progress.stage,
    );
    return (
      <div className="action-feedback feedback-progress" role="status" aria-live="polite">
        <div className="feedback-head">
          <div className="feedback-main">
            <span className="spinner" aria-hidden="true" />
            <div>
              <p className="feedback-title">{feedback.label}…</p>
              <p>Follow the prompts in your wallet. Nothing moves until you sign.</p>
            </div>
          </div>
        </div>
        <ol className="stage-list" aria-label="Transaction progress">
          {STAGES.map((item, index) => (
            <li
              key={item.stage}
              className={
                index < currentIndex
                  ? "stage-done"
                  : index === currentIndex
                    ? "stage-current"
                    : ""
              }
              aria-current={index === currentIndex ? "step" : undefined}
            >
              {item.label}
            </li>
          ))}
        </ol>
        {feedback.progress.hash ? (
          <p className="feedback-link-row">
            <TxLink
              hash={feedback.progress.hash}
              label="Submitted — view transaction"
            />
          </p>
        ) : null}
      </div>
    );
  }

  if (feedback.kind === "success") {
    return (
      <div className="action-feedback feedback-success" role="status" aria-live="polite">
        <div className="feedback-head">
          <div className="feedback-main">
            <span className="feedback-icon" aria-hidden="true">
              ✓
            </span>
            <div>
              <p className="feedback-title">{feedback.label} confirmed</p>
              <p>{feedback.message}</p>
              <p className="feedback-link-row">
                <TxLink hash={feedback.hash} />
              </p>
            </div>
          </div>
          {dismiss}
        </div>
      </div>
    );
  }

  const { error } = feedback;
  return (
    <div className="action-feedback feedback-error" role="alert">
      <div className="feedback-head">
        <div className="feedback-main">
          <span className="feedback-icon" aria-hidden="true">
            !
          </span>
          <div>
            <p className="feedback-title">{feedback.label} failed</p>
            <p>{error.message}</p>
            {error.hash ? (
              <p className="feedback-link-row">
                <TxLink hash={error.hash} label="Submitted — check transaction" />
              </p>
            ) : null}
            {error.detail && error.detail !== error.message ? (
              <details className="tech-details">
                <summary>Technical details</summary>
                <code>{error.detail}</code>
              </details>
            ) : null}
          </div>
        </div>
        {dismiss}
      </div>
    </div>
  );
}
