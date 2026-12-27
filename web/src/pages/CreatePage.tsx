import { useState, type FormEvent } from "react";
import { ActionFeedback } from "../components/ActionFeedback";
import { ShareLinkBox } from "../components/CopyButton";
import { AddressLink } from "../components/DebtBits";
import { useAction, type ActionFeedbackState } from "../hooks/useAction";
import { useNowSeconds } from "../hooks/useNowSeconds";
import { useWallet } from "../hooks/WalletProvider";
import { createDebt, validateCreateDebt } from "../lib/actions";
import {
  NETWORK,
  formatDateTime,
  formatDuration,
  formatUsdExact,
  parseUsdcInput,
} from "../lib/contract";
import { walletGate, type WalletSnapshot } from "../lib/gating";
import { debtPath, shareUrl } from "../lib/routes";

/** A manual due time must be far enough ahead for the tx to confirm first. */
const MIN_MANUAL_DUE_SECONDS = 30;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Converts unix seconds to the local `datetime-local` input value. */
function toDatetimeLocal(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate(),
  )}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Default manual due: tomorrow, rounded up to the next 5 minutes. */
function defaultDueValue(): string {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
  date.setSeconds(0, 0);
  date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5);
  return toDatetimeLocal(Math.floor(date.getTime() / 1000));
}

interface CreatedDebt {
  id: bigint;
  seller: string;
  buyer: string;
  amount: bigint;
  due: bigint;
  demo: boolean;
}

export function CreatePage() {
  return (
    <section className="container page-section narrow">
      <div className="page-head">
        <p className="kicker">Layer 1 · Record a debt</p>
        <h1 className="page-title">Record a debt for a buyer.</h1>
        <p className="page-lede">
          You are the seller. The buyer, amount and due date go on-chain. Names
          and item details stay off-chain, and the off-chain server is not
          built yet, so they are not collected here. Nothing moves until you
          sign in your wallet, and the buyer must accept before the debt counts
          on their public history.
        </p>
      </div>
      <CreateBody />
    </section>
  );
}

function CreateBody() {
  const { address, connecting, connect } = useWallet();

  if (!address) {
    return (
      <section
        className="card action-card connect-prompt"
        aria-labelledby="create-connect-title"
      >
        <p className="card-kicker">Wallet needed</p>
        <h2 id="create-connect-title">
          Connect a testnet wallet to record a debt
        </h2>
        <p>
          You sign the debt from your own wallet as the seller. The wallet bar
          above shows your testnet XLM and USDC balances and points you to
          Friendbot if the account still needs funding.
        </p>
        <div className="button-row">
          <button
            type="button"
            className="button button-primary"
            onClick={() => void connect()}
            disabled={connecting}
          >
            {connecting ? "Opening wallet picker…" : "Connect wallet"}
          </button>
        </div>
      </section>
    );
  }

  // Keyed by address so switching wallets starts a clean form and result.
  return <CreateFlow key={address} />;
}

function CreateFlow() {
  const wallet = useWallet();
  const { address, account, accountLoading, accountError, signer, refreshAccount } =
    wallet;
  const action = useAction();
  const now = useNowSeconds();

  const [buyer, setBuyer] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [dueInput, setDueInput] = useState(defaultDueValue);
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedDebt | null>(null);

  const busy = action.pending;

  if (!address) return null;

  const snapshot: WalletSnapshot = {
    address,
    account,
    accountLoading,
    accountError,
  };
  const gate = walletGate(snapshot);
  const canSubmit = gate === null && !busy;

  const amountPreview = parseUsdcInput(amountInput);
  const demoDuePreview = now + NETWORK.demoDueSeconds;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !address) return;
    setError(null);

    const buyerValue = buyer.trim();
    const amount = parseUsdcInput(amountInput);
    const submitNow = Math.floor(Date.now() / 1000);
    let due: bigint;

    if (demo) {
      due = BigInt(submitNow + NETWORK.demoDueSeconds);
    } else {
      const parsed = dueInput ? new Date(dueInput) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        setError(
          "Pick a due date and time, or tick Demo mode for a short due window.",
        );
        return;
      }
      due = BigInt(Math.floor(parsed.getTime() / 1000));
      if (due < BigInt(submitNow + MIN_MANUAL_DUE_SECONDS)) {
        setError(
          `Choose a due time at least ${MIN_MANUAL_DUE_SECONDS} seconds from now so the transaction can confirm before it is due.`,
        );
        return;
      }
    }

    const validation = validateCreateDebt({
      seller: address,
      buyer: buyerValue,
      amount,
      due,
      nowSeconds: submitNow,
    });
    if (validation || amount === null) {
      setError(validation ?? "Enter an amount greater than 0 USDC.");
      return;
    }

    const demoUsed = demo;
    const result = await action.run(
      "Record debt",
      (onProgress) =>
        createDebt(
          address,
          signer,
          { buyer: buyerValue, amount, due },
          onProgress,
        ),
      {
        successText: (id) =>
          `Debt #${id.toString()} recorded for ${formatUsdExact(amount)} USDC${
            demoUsed
              ? ` with demo timing (due in about ${NETWORK.demoDueSeconds}s)`
              : ""
          }. Share the link with the buyer.`,
        onSuccess: () => {
          void refreshAccount();
        },
      },
    );

    if (result) {
      setCreated({
        id: result.value,
        seller: address,
        buyer: buyerValue,
        amount,
        due,
        demo: demoUsed,
      });
    }
  };

  if (created) {
    return (
      <CreatedPanel
        created={created}
        feedback={action.feedback}
        onDismiss={action.reset}
        onAnother={() => {
          setCreated(null);
          setBuyer("");
          setAmountInput("");
          setDueInput(defaultDueValue());
          setDemo(false);
          setError(null);
          action.reset();
        }}
      />
    );
  }

  return (
    <form className="card action-card form-card" onSubmit={handleSubmit} noValidate>
      <p className="card-kicker">New debt</p>
      <h2>Debt details</h2>

      <div className="form-stack">
        <div className="wallet-readout">
          <span className="field-label">Seller (you)</span>
          <code title={address}>{address}</code>
          <span className="field-hint">
            This connected wallet signs the debt. It cannot also be the buyer.
          </span>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="create-buyer">
            Buyer&apos;s Stellar address
          </label>
          <input
            id="create-buyer"
            className="input input-mono"
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="G…"
            value={buyer}
            onChange={(event) => {
              setBuyer(event.target.value);
              if (error) setError(null);
            }}
            disabled={busy}
            aria-describedby="create-buyer-hint"
          />
          <p id="create-buyer-hint" className="field-hint">
            The buyer must accept the debt from that wallet before it appears
            on their repayment history.
          </p>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="create-amount">
            Amount (USDC)
          </label>
          <input
            id="create-amount"
            className="input"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={amountInput}
            onChange={(event) => {
              setAmountInput(event.target.value);
              if (error) setError(null);
            }}
            disabled={busy}
          />
          <p className="field-hint">
            Up to 7 decimals.
            {amountPreview !== null
              ? ` Records ${formatUsdExact(amountPreview)} USDC.`
              : ""}
          </p>
        </div>

        <label className={`check-card${demo ? " is-checked" : ""}`}>
          <input
            type="checkbox"
            checked={demo}
            onChange={(event) => {
              setDemo(event.target.checked);
              if (error) setError(null);
            }}
            disabled={busy}
          />
          <span className="check-copy">
            <strong>
              Demo mode — short due time ({NETWORK.demoDueSeconds}s)
            </strong>
            <small>
              Sets the due time to {NETWORK.demoDueSeconds} seconds after you
              submit, so you can test vouching, payment and a claim quickly.
              The debt page labels it &ldquo;Demo timing&rdquo;. The grace
              period is {NETWORK.gracePeriodSeconds} seconds.
            </small>
          </span>
        </label>

        <div className="field">
          <label className="field-label" htmlFor="create-due">
            Due date and time (local)
          </label>
          <input
            id="create-due"
            className="input"
            type="datetime-local"
            value={demo ? toDatetimeLocal(demoDuePreview) : dueInput}
            onChange={(event) => {
              setDueInput(event.target.value);
              if (error) setError(null);
            }}
            disabled={demo || busy}
            aria-describedby="create-due-hint"
          />
          <p id="create-due-hint" className="field-hint">
            {demo ? (
              <>
                Demo timing overrides this field: due{" "}
                <strong>
                  about {formatDuration(NETWORK.demoDueSeconds)} after you
                  submit
                </strong>{" "}
                (if you submitted now: {formatDateTime(BigInt(demoDuePreview))}).
              </>
            ) : (
              `Vouching closes at the due time. Choose at least ${MIN_MANUAL_DUE_SECONDS} seconds from now. The seller can claim backing only after the due time plus a ${NETWORK.gracePeriodSeconds}s grace period.`
            )}
          </p>
        </div>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}

        <ActionFeedback
          feedback={action.feedback}
          onDismiss={action.reset}
          canDismiss={!action.pending}
        />

        <div className="button-row">
          <button
            type="submit"
            className="button button-primary"
            disabled={!canSubmit}
          >
            {busy ? "Recording debt…" : "Record debt on testnet"}
          </button>
        </div>
        {!gate ? (
          <p className="fine-print">
            Nothing is paid by recording a debt. Signing costs a small testnet
            XLM network fee.
          </p>
        ) : (
          <p className="gate-note">{gate}</p>
        )}
      </div>
    </form>
  );
}

function CreatedPanel({
  created,
  feedback,
  onDismiss,
  onAnother,
}: {
  created: CreatedDebt;
  feedback: ActionFeedbackState | null;
  onDismiss: () => void;
  onAnother: () => void;
}) {
  const link = shareUrl(debtPath(created.id));

  return (
    <div className="form-stack">
      <section
        className="card action-card created-card"
        aria-labelledby="created-title"
      >
        <p className="card-kicker">Recorded on Stellar testnet</p>
        <h2 id="created-title">Debt #{created.id.toString()} is live</h2>
        <p>
          Share this link with the buyer. Friends can open it too and vouch with
          USDC once the buyer accepts, until the due time.
          {created.demo
            ? ` Demo timing was used: the due time is about ${NETWORK.demoDueSeconds} seconds after recording, which makes the full flow quick to test.`
            : ""}
        </p>

        <ShareLinkBox
          url={link}
          label="Shareable debt link"
          hint="Anyone can open this read-only link. Action buttons appear only for the wallet that is allowed to sign them."
        />

        <dl className="facts-grid">
          <div>
            <dt>Seller (you)</dt>
            <dd>
              <AddressLink address={created.seller} />
            </dd>
          </div>
          <div>
            <dt>Buyer</dt>
            <dd>
              <AddressLink address={created.buyer} />
            </dd>
          </div>
          <div>
            <dt>Amount</dt>
            <dd>{formatUsdExact(created.amount)} USDC</dd>
          </div>
          <div>
            <dt>Due</dt>
            <dd>
              {formatDateTime(created.due)}
              {created.demo ? " · demo timing" : ""}
            </dd>
          </div>
        </dl>

        <ActionFeedback
          feedback={feedback}
          onDismiss={onDismiss}
          canDismiss={feedback?.kind !== "progress"}
        />

        <div className="button-row">
          <a className="button button-primary" href={debtPath(created.id)}>
            Open debt #{created.id.toString()} →
          </a>
          <button
            type="button"
            className="button button-secondary"
            onClick={onAnother}
          >
            Record another debt
          </button>
        </div>
      </section>
    </div>
  );
}
