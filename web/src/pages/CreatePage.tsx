import { useRef, useState, type FormEvent } from "react";
import { ActionFeedback } from "../components/ActionFeedback";
import { ShareLinkBox } from "../components/CopyButton";
import { AddressLink } from "../components/DebtBits";
import { useAction, type ActionFeedbackState } from "../hooks/useAction";
import { useNowSeconds } from "../hooks/useNowSeconds";
import {
  useVoiceRecorder,
  type VoiceRecorder,
} from "../hooks/useVoiceRecorder";
import { useWallet } from "../hooks/WalletProvider";
import { createDebt, validateCreateDebt } from "../lib/actions";
import { MAX_RECORDING_SECONDS, appendTranscript } from "../lib/audio";
import { messageOf } from "../lib/errors";
import {
  NoteError,
  buildNoteInput,
  saveDebtNote,
  type DebtNote,
  type NoteInput,
} from "../lib/notes";
import {
  AiError,
  DRAFT_FIELD_LABELS,
  DRAFT_FIELDS,
  MAX_AI_MESSAGE_LENGTH,
  dueIsoToLocalInput,
  isUsdcCurrency,
  parseDebtMessage,
  type ParseDebtResponse,
} from "../lib/ai";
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
  item: string | null;
  sellerName: string | null;
  buyerName: string | null;
}

type NoteSaveState =
  | { kind: "none" }
  | { kind: "saving" }
  | { kind: "saved"; note: DebtNote }
  | { kind: "error"; message: string; code?: string };

export function CreatePage() {
  return (
    <section className="container page-section narrow">
      <div className="page-head">
        <p className="kicker">Layer 1 · Record a debt</p>
        <h1 className="page-title">Record a debt for a buyer.</h1>
        <p className="page-lede">
          You are the seller. The buyer, amount and due date go on-chain. Item
          and names stay off-chain: after the on-chain debt confirms, a local
          Vouch server saves the optional note to its off-chain store (the
          hosted demo has no persistent notes store, so these fields are not
          saved there). They are never written to Stellar or verified by the
          contract. Nothing moves until you sign in your wallet, and the buyer
          must accept before the debt counts on their public history.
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
          You sign the debt from your own wallet as the seller. The wallet
          button at the top right opens your testnet XLM and USDC balances; if
          the account still needs funding or a USDC trustline, an inline notice
          shows what to do.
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
  const [currency, setCurrency] = useState("USDC");
  const [item, setItem] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [dueInput, setDueInput] = useState(defaultDueValue);
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedDebt | null>(null);
  const [noteState, setNoteState] = useState<NoteSaveState>({ kind: "none" });
  const noteRequestRef = useRef(0);
  const [aiMessage, setAiMessage] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<ParseDebtResponse | null>(null);

  const busy = action.pending;
  const voice = useVoiceRecorder({
    onTranscript: (text) => {
      setAiMessage((previous) => appendTranscript(previous, text));
      setAiError(null);
    },
    disabled: busy || aiBusy,
  });

  if (!address) return null;

  const snapshot: WalletSnapshot = {
    address,
    account,
    accountLoading,
    accountError,
  };
  const gate = walletGate(snapshot);
  const fieldsBusy = busy || aiBusy || voice.busy;
  const canSubmit = gate === null && !fieldsBusy;

  const amountPreview = parseUsdcInput(amountInput);
  const demoDuePreview = now + NETWORK.demoDueSeconds;

  const saveCreatedNote = async (id: bigint, input: NoteInput) => {
    const requestId = ++noteRequestRef.current;
    setNoteState({ kind: "saving" });
    try {
      const note = await saveDebtNote(id, input);
      if (noteRequestRef.current === requestId) {
        setNoteState({ kind: "saved", note });
      }
    } catch (saveError) {
      if (noteRequestRef.current === requestId) {
        setNoteState({
          kind: "error",
          message: messageOf(saveError),
          code: saveError instanceof NoteError ? saveError.code : undefined,
        });
      }
    }
  };

  const handleParse = async () => {
    if (aiBusy || busy || voice.busy) return;
    setAiError(null);
    setAiBusy(true);
    try {
      const result = await parseDebtMessage(aiMessage);
      setAiResult(result);
      const draft = result.draft;
      setBuyer(draft.buyer ?? "");
      setAmountInput(draft.amount ?? "");
      setCurrency(draft.currency ?? "");
      setItem(draft.item ?? "");
      setDueInput(draft.due ? (dueIsoToLocalInput(draft.due) ?? "") : "");
      setDemo(false);
      setError(null);
    } catch (parseError) {
      setAiResult(null);
      setAiError(
        parseError instanceof AiError
          ? parseError.message
          : "AI entry failed. You can still fill in the form manually.",
      );
    } finally {
      setAiBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || aiBusy || voice.busy || !address) return;
    setError(null);

    if (!isUsdcCurrency(currency)) {
      setError(
        "Vouch records USDC on testnet only. Change the currency to USDC (or correct the amount) before recording.",
      );
      return;
    }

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
      const noteInput = buildNoteInput({ item, sellerName, buyerName });
      setCreated({
        id: result.value,
        seller: address,
        buyer: buyerValue,
        amount,
        due,
        demo: demoUsed,
        item: noteInput?.item ?? null,
        sellerName: noteInput?.sellerName ?? null,
        buyerName: noteInput?.buyerName ?? null,
      });
      if (noteInput) {
        void saveCreatedNote(result.value, noteInput);
      } else {
        noteRequestRef.current += 1;
        setNoteState({ kind: "none" });
      }
    }
  };

  if (created) {
    return (
      <CreatedPanel
        created={created}
        feedback={action.feedback}
        noteState={noteState}
        onRetryNote={() => {
          const input = buildNoteInput({
            item: created.item ?? "",
            sellerName: created.sellerName ?? "",
            buyerName: created.buyerName ?? "",
          });
          if (input) void saveCreatedNote(created.id, input);
        }}
        onDismiss={action.reset}
        onAnother={() => {
          noteRequestRef.current += 1;
          setNoteState({ kind: "none" });
          setCreated(null);
          setBuyer("");
          setAmountInput("");
          setCurrency("USDC");
          setItem("");
          setSellerName("");
          setBuyerName("");
          setDueInput(defaultDueValue());
          setDemo(false);
          setError(null);
          setAiMessage("");
          setAiError(null);
          setAiResult(null);
          action.reset();
        }}
      />
    );
  }

  return (
    <div className="form-stack create-flow">
      <AiEntryCard
        message={aiMessage}
        onMessageChange={(value) => {
          setAiMessage(value);
          if (aiError) setAiError(null);
          if (voice.error) voice.clearError();
        }}
        busy={aiBusy}
        formBusy={busy}
        result={aiResult}
        error={aiError}
        onParse={() => void handleParse()}
        voice={voice}
      />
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
            disabled={fieldsBusy}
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
            disabled={fieldsBusy}
          />
          <p className="field-hint">
            Up to 7 decimals.
            {amountPreview !== null
              ? ` Records ${formatUsdExact(amountPreview)} USDC.`
              : ""}
          </p>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="create-currency">
            Currency
          </label>
          <input
            id="create-currency"
            className="input"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="USDC"
            value={currency}
            onChange={(event) => {
              setCurrency(event.target.value);
              if (error) setError(null);
            }}
            disabled={fieldsBusy}
            aria-describedby="create-currency-hint"
          />
          <p id="create-currency-hint" className="field-hint">
            Vouch records USDC on testnet only. An AI draft copies the currency
            from your message; change it to USDC before recording.
          </p>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="create-item">
            Item or description (optional, off-chain)
          </label>
          <input
            id="create-item"
            className="input"
            type="text"
            autoComplete="off"
            maxLength={200}
            placeholder="e.g. Lunch, design work, rent"
            value={item}
            onChange={(event) => setItem(event.target.value)}
            disabled={fieldsBusy}
            aria-describedby="create-item-hint"
          />
          <p id="create-item-hint" className="field-hint">
            Saved after recording to the local off-chain note store when you
            run the Vouch server locally. On the hosted demo (no persistent
            notes database) this field is not saved. It is never written to
            Stellar and the contract cannot verify it.
          </p>
        </div>

        <div className="field-pair">
          <div className="field">
            <label className="field-label" htmlFor="create-seller-name">
              Your name (optional, off-chain)
            </label>
            <input
              id="create-seller-name"
              className="input"
              type="text"
              autoComplete="name"
              maxLength={80}
              placeholder="e.g. Alex"
              value={sellerName}
              onChange={(event) => setSellerName(event.target.value)}
              disabled={fieldsBusy}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="create-buyer-name">
              Buyer&apos;s name (optional, off-chain)
            </label>
            <input
              id="create-buyer-name"
              className="input"
              type="text"
              autoComplete="off"
              maxLength={80}
              placeholder="e.g. Sam"
              value={buyerName}
              onChange={(event) => setBuyerName(event.target.value)}
              disabled={fieldsBusy}
            />
          </div>
        </div>
        <p className="field-hint field-pair-hint">
          Names stay off-chain with the item note and are saved after the
          on-chain debt confirms when a local notes server is running. They are
          not saved on the hosted demo.
        </p>

        <label className={`check-card${demo ? " is-checked" : ""}`}>
          <input
            type="checkbox"
            checked={demo}
            onChange={(event) => {
              setDemo(event.target.checked);
              if (error) setError(null);
            }}
            disabled={fieldsBusy}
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
            disabled={demo || fieldsBusy}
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
    </div>
  );
}

function AiEntryCard({
  message,
  onMessageChange,
  busy,
  formBusy,
  result,
  error,
  onParse,
  voice,
}: {
  message: string;
  onMessageChange: (value: string) => void;
  busy: boolean;
  formBusy: boolean;
  result: ParseDebtResponse | null;
  error: string | null;
  onParse: () => void;
  voice: VoiceRecorder;
}) {
  const voiceLabel =
    voice.state === "starting"
      ? "Requesting microphone…"
      : voice.state === "transcribing"
        ? "Transcribing…"
        : "Record voice message";
  return (
    <section className="card action-card ai-card" aria-labelledby="ai-entry-title">
      <p className="card-kicker">Layer 3 · AI entry (Groq)</p>
      <h2 id="ai-entry-title">Describe the debt in your own words</h2>
      <p>
        Type the buyer address, amount, currency, item and due date/time. The
        local server asks Groq to turn it into a draft and fills the editable
        form below. AI only fills the form: it never signs or moves money, and
        nothing is recorded on-chain until you review the fields and sign with
        your wallet.
      </p>

      <div className="form-stack ai-form-stack">
        <div className="field">
          <label className="field-label" htmlFor="ai-message">
            Your message
          </label>
          <textarea
            id="ai-message"
            className="input ai-textarea"
            rows={4}
            maxLength={MAX_AI_MESSAGE_LENGTH}
            placeholder="e.g. Sam owes me 25 USDC for lunch, due tomorrow at 6pm. Buyer address: G…"
            value={message}
            onChange={(event) => onMessageChange(event.target.value)}
            disabled={busy || formBusy}
            aria-describedby="ai-message-hint"
          />
          <p id="ai-message-hint" className="field-hint">
            Include the buyer&apos;s Stellar address (starts with G), amount,
            currency, what it is for, and the due date and time. If something
            is missing, the assistant asks for it. The message is sent to Groq
            through the local server and is not stored by Vouch. You can also
            record a voice message (up to {MAX_RECORDING_SECONDS}s): the clip is
            sent to the local server and transcribed by Groq, and the transcript
            is placed in this box for you to edit before pressing Fill the form
            with AI. Nothing is parsed or recorded automatically.
          </p>
        </div>
        <div className="button-row ai-actions">
          <button
            type="button"
            className="button button-primary"
            onClick={onParse}
            disabled={busy || formBusy || voice.busy || !message.trim()}
          >
            {busy ? "Asking Groq…" : "Fill the form with AI"}
          </button>
          {voice.state === "recording" ? (
            <button
              type="button"
              className="button button-secondary"
              onClick={voice.stop}
            >
              Stop and transcribe
            </button>
          ) : (
            <button
              type="button"
              className="button button-secondary"
              onClick={voice.start}
              disabled={busy || formBusy || voice.state !== "idle"}
              aria-describedby="ai-voice-status"
            >
              {voiceLabel}
            </button>
          )}
        </div>
        <p id="ai-voice-status" className="field-hint ai-voice-status" role="status" aria-live="polite">
          {voice.state === "recording"
            ? `Recording… ${voice.elapsedSeconds}s / ${MAX_RECORDING_SECONDS}s. Tap Stop and transcribe when done; recording stops automatically at ${MAX_RECORDING_SECONDS}s.`
            : voice.state === "starting"
              ? "Waiting for microphone permission. If your browser asks, allow microphone access."
              : voice.state === "transcribing"
                ? "Transcribing with Groq… The transcript will appear in the message box for you to edit."
                : `Voice input records up to ${MAX_RECORDING_SECONDS}s in your browser. The clip goes to the local server and Groq only for transcription; Vouch does not store it.`}
        </p>
      </div>

      {error ? (
        <p className="field-error ai-feedback" role="alert">
          {error}
        </p>
      ) : null}

      {voice.error ? (
        <p className="field-error ai-feedback" role="alert">
          {voice.error}
        </p>
      ) : null}

      {result ? (
        <div className="ai-result" role="status" aria-live="polite">
          <p className="ai-question">{result.question}</p>
          {result.notes.length > 0 ? (
            <ul className="ai-notes">
              {result.notes.map((note, index) => (
                <li key={index}>{note}</li>
              ))}
            </ul>
          ) : null}
          <dl className="ai-draft-list">
            {DRAFT_FIELDS.map((field) => {
              const value = result.draft[field];
              let displayValue = value ?? "Missing — needs your input";
              if (field === "due" && value !== null) {
                const dueMs = Date.parse(value);
                if (!Number.isNaN(dueMs)) {
                  displayValue = `${formatDateTime(
                    BigInt(Math.floor(dueMs / 1000)),
                  )} (your local time)`;
                }
              }
              return (
                <div
                  key={field}
                  className={`ai-field${value === null ? " ai-field-missing" : ""}`}
                >
                  <dt>{DRAFT_FIELD_LABELS[field]}</dt>
                  <dd>{displayValue}</dd>
                </div>
              );
            })}
          </dl>
          <p className="fine-print">
            Draft from Groq model <code>{result.model}</code>. The fields were
            copied into the editable form below; check them before recording.
            AI can misread dates, amounts or addresses.
          </p>
        </div>
      ) : null}
    </section>
  );
}

function CreatedPanel({
  created,
  feedback,
  noteState,
  onRetryNote,
  onDismiss,
  onAnother,
}: {
  created: CreatedDebt;
  feedback: ActionFeedbackState | null;
  noteState: NoteSaveState;
  onRetryNote: () => void;
  onDismiss: () => void;
  onAnother: () => void;
}) {
  const link = shareUrl(debtPath(created.id));
  const hasNote = Boolean(created.item || created.sellerName || created.buyerName);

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
          {created.item ? (
            <div>
              <dt>Item (off-chain)</dt>
              <dd>{created.item}</dd>
            </div>
          ) : null}
          {created.sellerName ? (
            <div>
              <dt>Seller name (off-chain)</dt>
              <dd>{created.sellerName}</dd>
            </div>
          ) : null}
          {created.buyerName ? (
            <div>
              <dt>Buyer name (off-chain)</dt>
              <dd>{created.buyerName}</dd>
            </div>
          ) : null}
        </dl>
        {noteState.kind === "saving" ? (
          <p className="note-status" role="status">
            Saving item and names to the local off-chain note store…
          </p>
        ) : null}
        {noteState.kind === "saved" ? (
          <p className="note-status note-status-ok" role="status">
            Off-chain note saved. It is not on-chain and the contract does not
            verify it. Saved{" "}
            {new Date(noteState.note.updatedAt).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
            .
          </p>
        ) : null}
        {noteState.kind === "error" && noteState.code === "unavailable" ? (
          <p className="note-status" role="status">
            On-chain debt recorded. Off-chain item and names were not saved
            because this hosted demo has no persistent notes database. The
            on-chain debt is complete and unaffected; run locally with{" "}
            <code>npm run demo</code> to use optional off-chain notes.
          </p>
        ) : null}
        {noteState.kind === "error" && noteState.code !== "unavailable" ? (
          <div className="warning-box note-save-error" role="alert">
            <span className="warning-icon" aria-hidden="true">!</span>
            <div>
              <strong>On-chain debt recorded, off-chain note not saved</strong>
              {noteState.message}
              <div className="button-row">
                <button
                  type="button"
                  className="button button-secondary button-compact"
                  onClick={onRetryNote}
                >
                  Retry saving note
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {hasNote && !(noteState.kind === "error" && noteState.code !== "unavailable") ? (
          <p className="fine-print">
            Item and names are stored separately from the Stellar transaction in
            the server&apos;s local note file. They never go on-chain and are not
            verified by the contract.
          </p>
        ) : null}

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
