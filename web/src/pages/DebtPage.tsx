import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActionFeedback } from "../components/ActionFeedback";
import { ShareLinkBox } from "../components/CopyButton";
import { TopUpCard } from "../components/TopUpCard";
import {
  AddressLink,
  GuaranteeProgress,
  StatusPill,
  VoucherList,
} from "../components/DebtBits";
import { useAction } from "../hooks/useAction";
import { useDebt } from "../hooks/useDebt";
import { useNowSeconds } from "../hooks/useNowSeconds";
import { useResource, type ResourceState } from "../hooks/useResource";
import { useWallet } from "../hooks/WalletProvider";
import {
  acceptDebt,
  cancelCash,
  claimGuarantee,
  confirmCash,
  payDebt,
  recordCash,
  rejectCash,
  rejectDebt,
  validatePositiveAmount,
  vouchDebt,
} from "../lib/actions";
import {
  LEDGER_LAG_SECONDS,
  NETWORK,
  buyerPaid,
  formatDateTime,
  formatDuration,
  formatUsdExact,
  formatUsdcInput,
  parseUsdcInput,
  totalBacked,
  totalLocked,
  type LiveDebt,
} from "../lib/contract";
import { canShowTopUp } from "../lib/cctp";
import { walletGate, type WalletSnapshot } from "../lib/gating";
import { fetchDebtNote, type DebtNote } from "../lib/notes";
import {
  getViewerPermissions,
  type VouchBlockedReason,
} from "../lib/permissions";
import { whatsAppReminderUrl } from "../lib/reminder";
import { debtPath, historyPath, shareUrl } from "../lib/routes";

/**
 * Debt page: live read of one debt plus role-gated actions. Action buttons
 * appear only for the connected wallet that can sign them.
 */
export function DebtPage({ rawId }: { rawId: string }) {
  return (
    <section className="container page-section">
      <DebtRoute rawId={rawId} />
    </section>
  );
}

function DebtRoute({ rawId }: { rawId: string }) {
  const { state, reload } = useDebt(rawId);

  if (state.kind === "loading") {
    return (
      <article className="card debt-card debt-loading" aria-busy="true">
        <div className="skeleton skeleton-title" />
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-block" />
        <p className="loading-text" role="status">
          Reading debt from Stellar testnet…
        </p>
      </article>
    );
  }

  if (state.kind === "error") {
    return (
      <article className="card debt-card debt-error" role="alert">
        <p className="card-kicker">Debt not available</p>
        <h1 className="error-title">We couldn&apos;t load that debt.</h1>
        <p className="error-copy">{state.message}</p>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={reload}>
            Try again
          </button>
          <a className="button button-secondary" href="#/">
            Back home
          </a>
        </div>
      </article>
    );
  }

  return (
    <DebtDetail
      key={rawId}
      data={state.data}
      refreshing={state.refreshing}
      reload={reload}
    />
  );
}

function blockedVouchText(
  reason: VouchBlockedReason,
  debt: LiveDebt["debt"],
  grace: number,
  isVoucher: boolean,
  myVouch: bigint,
  status: "Active" | "Refunded" | "Claimed" | undefined,
): string {
  switch (reason) {
    case "not-accepted":
      return debt.status === "Rejected"
        ? "The buyer rejected this debt. It is closed and no vouches are possible."
        : "Friends can vouch only after the buyer accepts this debt. It is still pending.";
    case "closed":
      if (debt.status === "PaidOnTime" || debt.status === "PaidLate") {
        if (debt.guaranteeClaimed) {
          return "This debt was settled after a guarantee claim and a late final payment. No new vouches are possible; each voucher's loss and return is listed under Group guarantee.";
        }
        return "The buyer paid in full. This debt is closed and every voucher was refunded.";
      }
      if (debt.status === "Claimed") {
        return "The guarantee was claimed and the debt is settled. No more vouches are possible.";
      }
      return "This debt is closed. No vouches are possible.";
    case "claimed":
      return "The guarantee has already been claimed. No new vouches can be added.";
    case "after-due":
      return `Vouching closed at the due time. The seller can claim the guarantee after the ${grace}s grace period unless the buyer pays in full first${
        isVoucher ? ` — your ${formatUsdExact(myVouch)} stays at risk until then` : ""
      }.`;
    case "full":
      return `This debt is already backed up to the remaining balance, so no more USDC can be locked.${
        isVoucher
          ? status === "Active"
            ? ` Your ${formatUsdExact(myVouch)} is still at risk.`
            : ""
          : ""
      }`;
    case "slots":
      return "Five friends are already vouching for this debt, so no new voucher can join. Existing vouchers can still add to their own amount.";
    case "party":
      return "Buyers and sellers cannot vouch for their own debt.";
    case "guest":
      return "Connect a Stellar testnet wallet to see whether you can vouch.";
    default:
      return "No vouch action is available for this wallet right now.";
  }
}

function DebtDetail({
  data,
  refreshing,
  reload,
}: {
  data: LiveDebt;
  refreshing: boolean;
  reload: () => void;
}) {
  const { debt, guarantees } = data;
  const nowSeconds = useNowSeconds();
  // Allow for testnet ledger close time trailing the wall clock.
  const chainNow = nowSeconds - LEDGER_LAG_SECONDS;

  const {
    address,
    account,
    accountLoading,
    accountError,
    connect,
    connecting,
    signer,
    refreshAccount,
  } = useWallet();
  const snapshot: WalletSnapshot = {
    address,
    account,
    accountLoading,
    accountError,
  };
  const perms = getViewerPermissions(
    debt,
    guarantees,
    address,
    chainNow,
    NETWORK.gracePeriodSeconds,
  );
  const baseGate = walletGate(snapshot);
  const usdcGate = walletGate(snapshot, { needsTrustline: true });
  const canBase = baseGate === null;
  const canUsdc = usdcGate === null;
  const action = useAction();
  const busy = action.pending;
  const noteResource = useResource<DebtNote | null>(
    `note:${debt.id.toString()}`,
    (signal) => fetchDebtNote(debt.id, { signal }),
  );

  const [confirmingReject, setConfirmingReject] = useState(false);
  const [payInput, setPayInput] = useState("");
  const [payError, setPayError] = useState<string | null>(null);
  const [cashInput, setCashInput] = useState("");
  const [cashError, setCashError] = useState<string | null>(null);
  const [vouchInput, setVouchInput] = useState("");
  const [vouchAgreed, setVouchAgreed] = useState(false);
  const [vouchError, setVouchError] = useState<string | null>(null);

  const feedbackRef = useRef<HTMLDivElement | null>(null);
  const feedbackKey = action.feedback
    ? `${action.feedback.kind}:${action.feedback.label}`
    : "none";
  useEffect(() => {
    if (feedbackKey === "none") return;
    const node = feedbackRef.current;
    if (!node) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  }, [feedbackKey]);

  const paid = buyerPaid(debt);
  const myGuarantee = address
    ? guarantees.find((guarantee) => guarantee.voucher === address)
    : undefined;
  const activeBacking = totalLocked(guarantees);
  const claimPayout = activeBacking < debt.balance ? activeBacking : debt.balance;
  const claimRemaining = debt.balance > claimPayout ? debt.balance - claimPayout : 0n;
  const isShortDue = debt.due > debt.createdAt && debt.due - debt.createdAt <= 600n;
  const shortWindow = debt.due > debt.createdAt ? Number(debt.due - debt.createdAt) : 0;
  const dueIn = Number(debt.due) - chainNow;
  const claimOpensIn = Number(perms.claimableAt) + 1 - chainNow;
  const payMax = account
    ? account.usdcBalance < perms.availableToPay
      ? account.usdcBalance
      : perms.availableToPay
    : perms.availableToPay;
  const vouchMax = account
    ? account.usdcBalance < perms.vouchCapacity
      ? account.usdcBalance
      : perms.vouchCapacity
    : perms.vouchCapacity;
  const activeVoucherCount = guarantees.filter((g) => g.status === "Active").length;

  async function handleAccept() {
    if (!address || baseGate) return;
    const result = await action.run(
      "Accept debt",
      (onProgress) => acceptDebt(address, signer, debt.id, onProgress),
      {
        successText: () =>
          "Debt accepted. It is now on your public repayment history and friends can vouch until the due time.",
        onSuccess: reload,
      },
    );
    if (!result) reload();
  }

  async function handleReject() {
    if (!address || baseGate) return;
    const result = await action.run(
      "Reject debt",
      (onProgress) => rejectDebt(address, signer, debt.id, onProgress),
      {
        successText: () =>
          "Debt rejected. It is closed and no payments, vouches or claims are possible.",
        onSuccess: () => {
          setConfirmingReject(false);
          reload();
        },
      },
    );
    if (!result) reload();
  }

  async function handlePay() {
    if (!address || usdcGate) return;
    setPayError(null);
    const amount = parseUsdcInput(payInput);
    if (amount === null) {
      setPayError("Enter an amount greater than 0 USDC (up to 7 decimals).");
      return;
    }
    const maxError = validatePositiveAmount(
      amount,
      perms.availableToPay,
      "you can pay right now (balance minus unconfirmed cash).",
    );
    if (maxError) {
      setPayError(maxError);
      return;
    }
    if (account && amount > account.usdcBalance) {
      setPayError(
        `Your wallet holds ${formatUsdExact(account.usdcBalance)} USDC, but this payment needs ${formatUsdExact(amount)}. Top up testnet USDC with Circle's faucet (in the top-right wallet menu) or pay a smaller amount.`,
      );
      return;
    }
    const paysOff = amount === debt.balance;
    const alreadyClaimed = debt.guaranteeClaimed;
    const result = await action.run(
      "Pay with USDC",
      (onProgress) => payDebt(address, signer, { debtId: debt.id, amount }, onProgress),
      {
        successText: () =>
          paysOff
            ? alreadyClaimed
              ? `Payment of ${formatUsdExact(amount)} confirmed. That clears the remaining balance after the guarantee claim.`
              : `Payment of ${formatUsdExact(amount)} confirmed. The debt is paid in full and every active voucher is refunded.`
            : `Payment of ${formatUsdExact(amount)} confirmed on testnet.`,
        onSuccess: () => {
          setPayInput("");
          reload();
          void refreshAccount();
        },
      },
    );
    if (!result) reload();
  }

  async function handleRecordCash() {
    if (!address || baseGate) return;
    setCashError(null);
    const amount = parseUsdcInput(cashInput);
    if (amount === null) {
      setCashError("Enter an amount greater than 0 USDC (up to 7 decimals).");
      return;
    }
    const maxError = validatePositiveAmount(
      amount,
      perms.availableToRecordCash,
      "you can record as cash right now.",
    );
    if (maxError) {
      setCashError(maxError);
      return;
    }
    const result = await action.run(
      "Record cash",
      (onProgress) => recordCash(address, signer, { debtId: debt.id, amount }, onProgress),
      {
        successText: () =>
          `Cash of ${formatUsdExact(amount)} recorded as unconfirmed. It counts only after the seller confirms it.`,
        onSuccess: () => {
          setCashInput("");
          reload();
        },
      },
    );
    if (!result) reload();
  }

  async function handleCancelCash() {
    if (!address || baseGate) return;
    setCashError(null);
    const cancelled = debt.pendingCash;
    const result = await action.run(
      "Cancel unconfirmed cash",
      (onProgress) => cancelCash(address, signer, debt.id, onProgress),
      {
        successText: () =>
          `Unconfirmed cash of ${formatUsdExact(cancelled)} was cancelled. Nothing was paid or written off.`,
        onSuccess: reload,
      },
    );
    if (!result) reload();
  }

  async function handleConfirmCash() {
    if (!address || baseGate) return;
    const amount = debt.pendingCash;
    const closesDebt = amount === debt.balance;
    const result = await action.run(
      "Confirm cash",
      (onProgress) => confirmCash(address, signer, debt.id, onProgress),
      {
        successText: () =>
          closesDebt
            ? `Cash of ${formatUsdExact(amount)} confirmed. That pays the debt in full and refunds any active vouchers.`
            : `Cash of ${formatUsdExact(amount)} confirmed and applied to the balance.`,
        onSuccess: reload,
      },
    );
    if (!result) reload();
  }

  async function handleRejectCash() {
    if (!address || baseGate) return;
    const amount = debt.pendingCash;
    const result = await action.run(
      "Reject cash",
      (onProgress) => rejectCash(address, signer, debt.id, onProgress),
      {
        successText: () =>
          `Cash of ${formatUsdExact(amount)} rejected. The balance is unchanged; the buyer can pay in the app or record cash again.`,
        onSuccess: reload,
      },
    );
    if (!result) reload();
  }

  async function handleVouch() {
    if (!address || usdcGate) return;
    setVouchError(null);
    if (!vouchAgreed) {
      setVouchError(
        "Tick the box to confirm you understand you can lose the USDC you lock.",
      );
      return;
    }
    const amount = parseUsdcInput(vouchInput);
    if (amount === null) {
      setVouchError("Enter an amount greater than 0 USDC (up to 7 decimals).");
      return;
    }
    const maxError = validatePositiveAmount(
      amount,
      perms.vouchCapacity,
      "more can be added — total backing cannot exceed the remaining balance.",
    );
    if (maxError) {
      setVouchError(maxError);
      return;
    }
    if (account && amount > account.usdcBalance) {
      setVouchError(
        `Your wallet holds ${formatUsdExact(account.usdcBalance)} USDC, but this vouch needs ${formatUsdExact(amount)}. Top up testnet USDC with Circle's faucet (in the top-right wallet menu) or vouch a smaller amount.`,
      );
      return;
    }
    const isTopUp = perms.isVoucher;
    const newTotal = perms.totalBacking + amount;
    const result = await action.run(
      "Vouch with USDC",
      (onProgress) => vouchDebt(address, signer, { debtId: debt.id, amount }, onProgress),
      {
        successText: () =>
          `You locked ${formatUsdExact(amount)} as backing${
            isTopUp ? " (added to your existing stake)" : ""
          }. Total backing is now ${formatUsdExact(newTotal)}. If the buyer pays in full you get it back; if the seller claims after grace you lose your share.`,
        onSuccess: () => {
          setVouchInput("");
          setVouchAgreed(false);
          reload();
          void refreshAccount();
        },
      },
    );
    if (!result) reload();
  }

  async function handleClaim() {
    if (!address || usdcGate) return;
    const payout = claimPayout;
    const clearedCash = debt.pendingCash;
    const remaining = debt.balance - payout;
    const result = await action.run(
      "Claim guarantee",
      (onProgress) => claimGuarantee(address, signer, debt.id, onProgress),
      {
        successText: () =>
          `Guarantee claimed: ${formatUsdExact(payout)} was sent to your wallet.${
            clearedCash > 0n
              ? ` Unconfirmed cash of ${formatUsdExact(clearedCash)} was cleared and never counted.`
              : ""
          }${
            remaining > 0n
              ? ` The buyer still owes ${formatUsdExact(remaining)}.`
              : " The remaining balance is fully covered."
          }`,
        onSuccess: () => {
          reload();
          void refreshAccount();
        },
      },
    );
    if (!result) reload();
  }

  // --- Timing card ---------------------------------------------------------
  let timingHeadline: string;
  let timingBody: string;
  let timingExtra: string | null = null;

  if (debt.status === "Pending") {
    timingHeadline = "Waiting for the buyer";
    timingBody = `This debt is pending. Only the buyer can accept or reject it. Nobody can pay, vouch or claim until it is accepted. Due ${formatDateTime(debt.due)}.`;
  } else if (debt.status === "Rejected") {
    timingHeadline = "Rejected — closed";
    timingBody =
      "The buyer rejected this debt. No payments, vouches or claims are possible.";
  } else if (debt.status === "PaidOnTime") {
    timingHeadline = "Paid on time";
    timingBody = `The buyer paid the full ${formatUsdExact(debt.amount)}${
      debt.settledAt > 0n ? ` (settled ${formatDateTime(debt.settledAt)})` : ""
    }. Every voucher was refunded in full.`;
  } else if (debt.status === "PaidLate") {
    if (debt.guaranteeClaimed) {
      timingHeadline = "Paid late after a guarantee claim";
      timingBody = `The seller claimed ${formatUsdExact(
        debt.guaranteeClaimedAmount,
      )} from the group guarantee after the grace period. The buyer went on to pay the rest of the debt late (${formatUsdExact(
        paid,
      )} paid by the buyer in total${
        debt.settledAt > 0n
          ? `, settled ${formatDateTime(debt.settledAt)}`
          : ""
      }). Vouchers keep the losses and returns recorded at claim time.`;
    } else {
      timingHeadline = "Paid late";
      timingBody = `The buyer paid the full ${formatUsdExact(debt.amount)} after the due time${
        debt.settledAt > 0n ? ` (settled ${formatDateTime(debt.settledAt)})` : ""
      }. Vouchers were refunded in full.`;
    }
  } else if (debt.status === "Claimed") {
    timingHeadline = "Guarantee claimed in full";
    timingBody = `After the grace period, the seller claimed ${formatUsdExact(debt.guaranteeClaimedAmount)} from the group guarantee${
      debt.settledAt > 0n ? ` on ${formatDateTime(debt.settledAt)}` : ""
    }. The debt is settled; each voucher's loss and return is listed under Group guarantee.`;
  } else if (debt.guaranteeClaimed) {
    timingHeadline = "Guarantee partially claimed";
    timingBody = `The seller claimed ${formatUsdExact(debt.guaranteeClaimedAmount)} from the group guarantee. The buyer still owes ${formatUsdExact(debt.balance)}; a second claim is not possible.`;
    timingExtra =
      "The buyer can still pay the remaining balance in USDC or record cash for the seller to confirm.";
  } else if (chainNow < Number(debt.due)) {
    timingHeadline = `Due in ${formatDuration(Math.max(0, dueIn))}`;
    timingBody = `Due ${formatDateTime(debt.due)}. Vouching closes at the due time. If the buyer hasn't paid in full by then, the seller can claim the guarantee after a ${NETWORK.gracePeriodSeconds}s grace period (from ${formatDateTime(perms.claimableAt)}).`;
  } else if (!perms.claimWindowOpen) {
    timingHeadline = "Overdue — grace period";
    timingBody = `The due time passed${
      dueIn < 0 ? ` ${formatDuration(-dueIn)} ago` : ""
    }. The claim window opens in ${formatDuration(
      Math.max(0, claimOpensIn),
    )} (strictly after ${formatDateTime(perms.claimableAt)}). The buyer can still pay in full, which refunds every voucher.`;
  } else if (guarantees.length === 0) {
    timingHeadline = "Overdue — no backing to claim";
    timingBody = `The claim window is open, but nobody vouched, so there is no guarantee to claim. The buyer still owes ${formatUsdExact(debt.balance)}.`;
  } else {
    timingHeadline = "Overdue — claim window open";
    timingBody = `The due time and grace period have passed. The seller can claim ${formatUsdExact(claimPayout)} from the group guarantee. The buyer can still pay the remaining balance; paying in full before a claim refunds every voucher.`;
  }

  // --- Side panel: role-gated actions -------------------------------------
  const cards: ReactNode[] = [];

  if (perms.role === "guest") {
    cards.push(
      <section key="connect" className="card action-card" aria-labelledby="connect-action-title">
        <p className="card-kicker">Read-only for you</p>
        <h2 id="connect-action-title">Connect to act on this debt</h2>
        <p>
          This page reads live for everyone. Only the buyer can accept, reject,
          pay or record cash; only the seller can confirm cash or claim the
          guarantee; other friends can vouch. Connect the wallet you want to act
          with — buttons appear only for the wallet that can use them.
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
      </section>,
    );
  }

  if (perms.role === "seller") {
    if (debt.status === "Pending") {
      cards.push(
        <section key="seller-pending" className="card action-card">
          <p className="card-kicker">Seller</p>
          <h2>Waiting for the buyer</h2>
          <p>
            Only the buyer can accept or reject this debt. Nobody can vouch,
            pay or claim until it is accepted. Share the debt link above with
            the buyer.
          </p>
        </section>,
      );
    } else if (debt.status === "Accepted") {
      if (debt.pendingCash > 0n) {
        cards.push(
          <section key="confirm-cash" className="card action-card" aria-labelledby="confirm-cash-title">
            <p className="card-kicker">Cash waiting for you</p>
            <h2 id="confirm-cash-title">Confirm cash received</h2>
            <p>
              The buyer recorded <strong>{formatUsdExact(debt.pendingCash)}</strong>{" "}
              in cash handed to you. It does not count yet. Confirm only if you
              actually received it: confirming applies it as a payment and
              reduces the remaining balance.
            </p>
            {debt.pendingCash === debt.balance ? (
              <p>
                That would pay the remaining balance in full
                {activeVoucherCount > 0
                  ? " and refund every active voucher"
                  : ""}
                .
              </p>
            ) : null}
            <div className="button-row">
              <button
                type="button"
                className="button button-primary"
                onClick={() => void handleConfirmCash()}
                disabled={busy || !canBase}
              >
                {busy ? "Working…" : `Confirm ${formatUsdExact(debt.pendingCash)} received`}
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => void handleRejectCash()}
                disabled={busy || !canBase}
              >
                Reject cash
              </button>
            </div>
            {!canBase && baseGate ? <p className="gate-note">{baseGate}</p> : null}
            <p className="fine-print">
              Rejecting clears the unconfirmed cash and leaves the balance
              unchanged. Unconfirmed cash never counts unless you confirm it.
            </p>
          </section>,
        );
      }

      if (perms.claimEligible && claimPayout > 0n) {
        if (perms.claimWindowOpen) {
          cards.push(
            <section key="claim-open" className="card action-card claim-card" aria-labelledby="claim-title">
              <p className="card-kicker">Claim window open</p>
              <h2 id="claim-title">Claim the group guarantee</h2>
              <p>
                The buyer has not paid in full and the due time plus{" "}
                {NETWORK.gracePeriodSeconds}s grace period has passed. Claiming
                moves <strong>{formatUsdExact(claimPayout)}</strong> from the
                vouchers&apos; locked USDC to you and reduces the balance
                {claimRemaining > 0n
                  ? ` to ${formatUsdExact(claimRemaining)}, which the buyer still owes`
                  : " to $0.00, settling the debt"}
                .
              </p>
              <p>
                Each voucher loses a proportional share of the{" "}
                {formatUsdExact(activeBacking)} backing; the rest is returned to
                them. A claim can happen only once.
                {claimRemaining > 0n
                  ? " Because backing is smaller than the balance, the claim only covers part of it."
                  : ""}
              </p>
              {debt.pendingCash > 0n ? (
                <div className="warning-box">
                  <span className="warning-icon" aria-hidden="true">!</span>
                  <div>
                    <strong>Unconfirmed cash does not block a claim</strong>
                    Claiming clears the{" "}
                    {formatUsdExact(debt.pendingCash)} the buyer recorded as
                    cash. It will never count. If you received that cash, reject
                    it before claiming or ask the buyer to pay in the app.
                  </div>
                </div>
              ) : null}
              <div className="button-row">
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => void handleClaim()}
                  disabled={busy || !canUsdc}
                >
                  {busy ? "Working…" : `Claim ${formatUsdExact(claimPayout)} guarantee`}
                </button>
              </div>
              {!canUsdc && usdcGate ? <p className="gate-note">{usdcGate}</p> : null}
              <p className="fine-print">
                If the buyer pays the full balance before you claim, every
                voucher is refunded and there is nothing left to claim.
              </p>
            </section>,
          );
        } else {
          cards.push(
            <section key="claim-wait" className="card action-card" aria-labelledby="claim-wait-title">
              <p className="card-kicker">Seller</p>
              <h2 id="claim-wait-title">Guarantee claim</h2>
              <p>
                If the buyer still hasn&apos;t paid in full, you can claim up to{" "}
                {formatUsdExact(claimPayout)} from the group&apos;s{" "}
                {formatUsdExact(activeBacking)} backing after the{" "}
                {NETWORK.gracePeriodSeconds}s grace period. Claiming reduces the
                remaining balance and pays you from the vouchers&apos; USDC.
              </p>
              <p>
                Claim window opens in{" "}
                <strong>{formatDuration(Math.max(0, claimOpensIn))}</strong>{" "}
                (strictly after {formatDateTime(perms.claimableAt)}).
              </p>
              {debt.pendingCash > 0n ? (
                <p>
                  Unconfirmed cash of {formatUsdExact(debt.pendingCash)} does not
                  block a claim after grace; it would be cleared and never count.
                </p>
              ) : null}
              <div className="button-row">
                <button type="button" className="button button-primary" disabled>
                  Claim opens in {formatDuration(Math.max(0, claimOpensIn))}
                </button>
              </div>
              <p className="fine-print">
                Paying in full at any point before you claim refunds every
                voucher.
              </p>
            </section>,
          );
        }
      }

      if (debt.pendingCash === 0n && !(perms.claimEligible && claimPayout > 0n)) {
        let text: string;
        if (debt.guaranteeClaimed && debt.balance > 0n) {
          text = `You already claimed ${formatUsdExact(
            debt.guaranteeClaimedAmount,
          )} from the group guarantee. The buyer still owes ${formatUsdExact(
            debt.balance,
          )} and can pay it in the app or record cash for you to confirm.`;
        } else if (debt.balance === 0n) {
          text = "The debt is paid in full. Nothing is left to sign.";
        } else if (guarantees.length === 0) {
          text = `Nothing for you to sign right now. Nobody has vouched, so there is no guarantee to claim if the buyer doesn't pay. The buyer still owes ${formatUsdExact(
            debt.balance,
          )}.`;
        } else {
          text = `Nothing for you to sign right now. When the buyer pays or records cash you'll see it here. You can claim the group guarantee only if the buyer hasn't paid in full after the due time plus the ${NETWORK.gracePeriodSeconds}s grace period.`;
        }
        cards.push(
          <section key="seller-idle" className="card action-card">
            <p className="card-kicker">Seller</p>
            <h2>Nothing to sign right now</h2>
            <p>{text}</p>
          </section>,
        );
      }
    } else {
      const closedText =
        debt.status === "Rejected"
          ? "The buyer rejected this debt. It is closed."
          : debt.status === "Claimed"
            ? `The group guarantee covered the remaining balance (${formatUsdExact(
                debt.guaranteeClaimedAmount,
              )} was sent to you). The debt is settled.`
            : debt.status === "PaidOnTime"
              ? "The buyer paid in full on time. Every voucher was refunded."
              : debt.guaranteeClaimed
                ? `The buyer paid the rest of the debt late. You already claimed ${formatUsdExact(
                    debt.guaranteeClaimedAmount,
                  )} from the group guarantee; vouchers were not refunded.`
                : "The buyer paid in full late. Every voucher was refunded.";
      cards.push(
        <section key="seller-closed" className="card action-card">
          <p className="card-kicker">Seller</p>
          <h2>This debt is closed</h2>
          <p>{closedText}</p>
        </section>,
      );
    }
  }

  if (perms.role === "buyer") {
    if (debt.status === "Pending") {
      cards.push(
        <section key="buyer-decision" className="card action-card" aria-labelledby="decision-title">
          <p className="card-kicker">Seller recorded this debt for you</p>
          <h2 id="decision-title">Accept or reject this debt</h2>
          <p>
            Accepting puts this debt on your public repayment history and lets
            friends vouch until the due time. Rejecting closes it permanently.
            Nothing is paid by accepting.
          </p>
          <dl className="facts-grid compact-facts">
            <div>
              <dt>Amount</dt>
              <dd>{formatUsdExact(debt.amount)}</dd>
            </div>
            <div>
              <dt>Seller</dt>
              <dd>
                <AddressLink address={debt.seller} />
              </dd>
            </div>
            <div>
              <dt>Due</dt>
              <dd>{formatDateTime(debt.due)}</dd>
            </div>
          </dl>
          {confirmingReject ? (
            <div className="confirm-box" role="group" aria-label="Confirm rejecting the debt">
              <p>
                <strong>Reject this debt?</strong> It closes the record
                permanently. No payment, vouch or claim will be possible.
              </p>
              <div className="button-row">
                <button
                  type="button"
                  className="button button-danger-solid"
                  onClick={() => void handleReject()}
                  disabled={busy || !canBase}
                >
                  {busy ? "Working…" : "Yes, reject debt"}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setConfirmingReject(false)}
                  disabled={busy}
                >
                  Keep it pending
                </button>
              </div>
            </div>
          ) : (
            <div className="button-row">
              <button
                type="button"
                className="button button-primary"
                onClick={() => void handleAccept()}
                disabled={busy || !canBase}
              >
                {busy ? "Working…" : `Accept ${formatUsdExact(debt.amount)} debt`}
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => setConfirmingReject(true)}
                disabled={busy || !canBase}
              >
                Reject debt
              </button>
            </div>
          )}
          {!canBase && baseGate ? <p className="gate-note">{baseGate}</p> : null}
        </section>,
      );
    } else if (debt.status === "Accepted") {
      if (perms.availableToPay > 0n) {
        cards.push(
          <section key="buyer-pay" className="card action-card" aria-labelledby="pay-title">
            <p className="card-kicker">Pay with USDC</p>
            <h2 id="pay-title">Pay part or all on-chain</h2>
            <p>
              USDC moves straight from your wallet to the seller the moment you
              sign. You can pay up to{" "}
              <strong>{formatUsdExact(perms.availableToPay)}</strong> right now
              {debt.pendingCash > 0n
                ? ` (the ${formatUsdExact(
                    debt.balance,
                  )} balance minus ${formatUsdExact(
                    debt.pendingCash,
                  )} in unconfirmed cash)`
                : ""}
              .
            </p>
            {debt.guaranteeClaimed ? (
              <p>
                The guarantee claim already reduced the balance. Paying{" "}
                {formatUsdExact(debt.balance)} settles the remainder.
              </p>
            ) : (
              <p>
                Paying the full remaining balance closes the debt
                {chainNow <= Number(debt.due) ? " as paid on time" : " as paid late"}{" "}
                and refunds every active voucher in full.
              </p>
            )}
            <div className="card-form">
              <div className="field">
                <label className="field-label" htmlFor="pay-amount">
                  Amount (USDC)
                </label>
                <div className="input-with-action">
                  <input
                    id="pay-amount"
                    className="input"
                    inputMode="decimal"
                    placeholder="0.00"
                    autoComplete="off"
                    value={payInput}
                    onChange={(event) => {
                      setPayInput(event.target.value);
                      if (payError) setPayError(null);
                    }}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="button button-secondary button-compact"
                    onClick={() => {
                      setPayInput(formatUsdcInput(payMax));
                      setPayError(null);
                    }}
                    disabled={busy || payMax <= 0n}
                  >
                    Max
                  </button>
                </div>
                <p className="field-hint">
                  Max fills {formatUsdExact(payMax)}
                  {account
                    ? ` — your wallet holds ${formatUsdExact(account.usdcBalance)} USDC`
                    : ""}
                  .
                </p>
              </div>
              {payError ? (
                <p className="field-error" role="alert">
                  {payError}
                </p>
              ) : null}
              <div className="button-row">
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => void handlePay()}
                  disabled={busy || !canUsdc}
                >
                  {busy ? "Working…" : "Pay with USDC"}
                </button>
              </div>
              {!canUsdc && usdcGate ? <p className="gate-note">{usdcGate}</p> : null}
            </div>
          </section>,
        );
      } else {
        cards.push(
          <section key="buyer-pay-blocked" className="card action-card">
            <p className="card-kicker">Pay with USDC</p>
            <h2>Unconfirmed cash covers the whole balance</h2>
            <p>
              You&apos;ve recorded {formatUsdExact(debt.pendingCash)} as cash,
              which is all that&apos;s left. The seller needs to confirm it, or
              you can cancel it below and pay with USDC instead.
            </p>
          </section>,
        );
      }

      cards.push(
        <section key="buyer-cash" className="card action-card" aria-labelledby="cash-title">
          <p className="card-kicker">Cash</p>
          <h2 id="cash-title">
            {debt.pendingCash > 0n ? "Unconfirmed cash" : "Paid cash to the seller?"}
          </h2>
          {debt.pendingCash > 0n ? (
            <>
              <div className="pending-box">
                <p>
                  <strong>{formatUsdExact(debt.pendingCash)}</strong> in cash is
                  waiting for the seller to confirm.
                </p>
                <p>
                  It doesn&apos;t count toward the balance until then. The
                  seller can confirm or reject it, or you can cancel it.
                  Unconfirmed cash does not block a guarantee claim after grace.
                </p>
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void handleCancelCash()}
                  disabled={busy || !canBase}
                >
                  {busy
                    ? "Working…"
                    : `Cancel ${formatUsdExact(debt.pendingCash)} unconfirmed cash`}
                </button>
              </div>
            </>
          ) : (
            <p>
              Record cash you handed the seller directly. It doesn&apos;t count
              yet: the seller must confirm it. You can cancel it any time before
              they confirm. Recording cash needs no USDC transfer.
            </p>
          )}

          {perms.availableToRecordCash > 0n ? (
            <div className="card-form">
              <div className="field">
                <label className="field-label" htmlFor="cash-amount">
                  {debt.pendingCash > 0n ? "Add more cash (USDC)" : "Cash amount (USDC)"}
                </label>
                <div className="input-with-action">
                  <input
                    id="cash-amount"
                    className="input"
                    inputMode="decimal"
                    placeholder="0.00"
                    autoComplete="off"
                    value={cashInput}
                    onChange={(event) => {
                      setCashInput(event.target.value);
                      if (cashError) setCashError(null);
                    }}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="button button-secondary button-compact"
                    onClick={() => {
                      setCashInput(formatUsdcInput(perms.availableToRecordCash));
                      setCashError(null);
                    }}
                    disabled={busy}
                  >
                    Max
                  </button>
                </div>
                <p className="field-hint">
                  Up to {formatUsdExact(perms.availableToRecordCash)}
                  {debt.pendingCash > 0n ? " more" : ""} right now.{" "}
                  {debt.pendingCash > 0n
                    ? "Adding more cash increases the same unconfirmed amount."
                    : "This records an unconfirmed amount for the seller to confirm."}
                </p>
              </div>
              {cashError ? (
                <p className="field-error" role="alert">
                  {cashError}
                </p>
              ) : null}
              <div className="button-row">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void handleRecordCash()}
                  disabled={busy || !canBase}
                >
                  {busy
                    ? "Working…"
                    : debt.pendingCash > 0n
                      ? "Add cash record"
                      : "Record cash"}
                </button>
              </div>
              {!canBase && baseGate ? <p className="gate-note">{baseGate}</p> : null}
            </div>
          ) : null}
          <p className="fine-print">
            Cash counts only after the seller confirms it. Unconfirmed cash is
            never treated as paid.
          </p>
        </section>,
      );
    } else {
      const closedText =
        debt.status === "Rejected"
          ? "You rejected this debt. It is closed and nothing is owed."
          : debt.status === "PaidOnTime"
            ? "You paid this debt in full on time. Thank you!"
            : debt.status === "PaidLate"
              ? debt.guaranteeClaimed
                ? `You paid the rest of this debt late. The guarantee claim of ${formatUsdExact(
                    debt.guaranteeClaimedAmount,
                  )} had already been paid to the seller. It is settled.`
                : "You paid this debt in full late. It is settled."
              : debt.status === "Claimed"
                ? `The group guarantee covered the remaining balance (${formatUsdExact(
                    debt.guaranteeClaimedAmount,
                  )} paid to the seller). This debt is settled.`
                : "This debt is closed. Nothing is left to pay.";
      cards.push(
        <section key="buyer-closed" className="card action-card">
          <p className="card-kicker">Buyer</p>
          <h2>This debt is closed</h2>
          <p>{closedText}</p>
        </section>,
      );
    }
  }

  if (perms.role === "visitor") {
    if (perms.actions.includes("vouch")) {
      cards.push(
        <section key="vouch" className="card action-card vouch-card" aria-labelledby="vouch-title">
          <p className="card-kicker">Vouch with USDC</p>
          <h2 id="vouch-title">Back this debt with your own USDC</h2>
          <p>
            You are not the buyer or seller. You can lock testnet USDC as
            backing for{" "}
            <strong>{formatUsdExact(debt.amount)}</strong> owed by{" "}
            <AddressLink address={debt.buyer} />. Up to five friends can vouch;{" "}
            {guarantees.length} of 5 {guarantees.length === 1 ? "slot is" : "slots are"}{" "}
            used. Total backing is {formatUsdExact(perms.totalBacking)} of the{" "}
            {formatUsdExact(debt.balance)} still owed.
          </p>
          <div className="warning-box" role="note">
            <span className="warning-icon" aria-hidden="true">!</span>
            <div>
              <strong>Your USDC is at risk</strong>
              You lock USDC in the contract until this debt is settled. If the
              buyer doesn&apos;t pay in full and the seller claims after the due
              time plus the {NETWORK.gracePeriodSeconds}s grace period, you lose
              part of what you locked. If the buyer pays in full, you get all of
              it back — even if that happens late, as long as the seller hasn&apos;t
              claimed yet.
            </div>
          </div>
          {perms.isVoucher ? (
            <p className="your-stake">
              You already locked {formatUsdExact(perms.myVouch)} on this debt.
              Adding more increases your stake, and your whole stake is at risk.
            </p>
          ) : null}
          <div className="card-form">
            <label className={`check-card${vouchAgreed ? " is-checked" : ""}`}>
              <input
                type="checkbox"
                checked={vouchAgreed}
                onChange={(event) => {
                  setVouchAgreed(event.target.checked);
                  if (vouchError) setVouchError(null);
                }}
                disabled={busy}
              />
              <span className="check-copy">
                <strong>I understand I can lose the USDC I lock</strong>
                <small>
                  Backing is only refunded in full if the debt is paid in full
                  before a claim. Rounding of losses follows the contract exactly.
                </small>
              </span>
            </label>
            <div className="field">
              <label className="field-label" htmlFor="vouch-amount">
                Amount to lock (USDC)
              </label>
              <div className="input-with-action">
                <input
                  id="vouch-amount"
                  className="input"
                  inputMode="decimal"
                  placeholder="0.00"
                  autoComplete="off"
                  value={vouchInput}
                  onChange={(event) => {
                    setVouchInput(event.target.value);
                    if (vouchError) setVouchError(null);
                  }}
                  disabled={busy}
                />
                <button
                  type="button"
                  className="button button-secondary button-compact"
                  onClick={() => {
                    setVouchInput(formatUsdcInput(vouchMax));
                    setVouchError(null);
                  }}
                  disabled={busy || vouchMax <= 0n}
                >
                  Max
                </button>
              </div>
              <p className="field-hint">
                You can add up to {formatUsdExact(perms.vouchCapacity)} more
                before total backing reaches the remaining balance
                {account
                  ? ` · your wallet holds ${formatUsdExact(account.usdcBalance)} USDC`
                  : ""}
                .
              </p>
            </div>
            {vouchError ? (
              <p className="field-error" role="alert">
                {vouchError}
              </p>
            ) : null}
            <div className="button-row">
              <button
                type="button"
                className="button button-primary"
                onClick={() => void handleVouch()}
                disabled={busy || !canUsdc || !vouchAgreed}
              >
                {busy
                  ? "Working…"
                  : parseUsdcInput(vouchInput)
                    ? `Lock ${formatUsdExact(parseUsdcInput(vouchInput) as bigint)} as backing`
                    : "Vouch with USDC"}
              </button>
            </div>
            {!canUsdc && usdcGate ? <p className="gate-note">{usdcGate}</p> : null}
            {!vouchAgreed && canUsdc ? (
              <p className="fine-print">
                Tick the risk box to enable vouching. Vouching closes at the due
                time.
              </p>
            ) : null}
          </div>
        </section>,
      );
    } else {
      const blockedText = blockedVouchText(
        perms.vouchBlocked,
        debt,
        NETWORK.gracePeriodSeconds,
        perms.isVoucher,
        perms.myVouch,
        myGuarantee?.status,
      );
      cards.push(
        <section key="visitor-info" className="card action-card">
          <p className="card-kicker">Friend watching</p>
          <h2>No vouch action right now</h2>
          <p>{blockedText}</p>
          {myGuarantee ? (
            <p className="your-stake">
              {myGuarantee.status === "Active"
                ? `You have ${formatUsdExact(myGuarantee.amount)} locked and at risk.`
                : myGuarantee.status === "Refunded"
                  ? `Your ${formatUsdExact(myGuarantee.amount)} was returned in full.`
                  : `You lost ${formatUsdExact(myGuarantee.loss)} and received ${formatUsdExact(myGuarantee.returned)} back.`}
            </p>
          ) : null}
        </section>,
      );
    }
  }

  const activeGuarantees = totalBacked(guarantees);
  const noteData = noteResource.state.kind === "ready" ? noteResource.state.data : null;
  const unpaidStatus: "Pending" | "Accepted" | null =
    debt.status === "Pending" || debt.status === "Accepted" ? debt.status : null;

  return (
    <>
      <article className="card debt-card" aria-labelledby="debt-title">
        <div className="detail-top">
          <p className="card-kicker">Debt #{debt.id.toString()} on Stellar testnet</p>
          <div className="detail-actions">
            <StatusPill status={debt.status} />
            <button
              type="button"
              className="button button-secondary button-compact"
              onClick={reload}
              disabled={refreshing}
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        <div className="debt-headline">
          <h1 id="debt-title" className="debt-amount">
            {formatUsdExact(debt.amount)}
            <span className="debt-amount-note"> owed</span>
          </h1>
          {isShortDue ? <span className="demo-tag">Demo timing</span> : null}
        </div>
        <p className="debt-due">
          Due {formatDateTime(debt.due)} · {NETWORK.gracePeriodSeconds}s grace
          period after due
        </p>
        {isShortDue ? (
          <p className="debt-due">
            Short due window: {formatDuration(shortWindow)} after recording
            (demo-style timing, then {NETWORK.gracePeriodSeconds}s grace).
          </p>
        ) : null}

        <dl className="parties">
          <div className="party">
            <dt>Seller</dt>
            <dd>
              <AddressLink address={debt.seller} />
              {perms.isSeller ? <span className="you-tag">You</span> : null}
            </dd>
          </div>
          <div className="party">
            <dt>Buyer</dt>
            <dd>
              <AddressLink address={debt.buyer} />
              {perms.isBuyer ? <span className="you-tag">You</span> : null}
            </dd>
          </div>
          <div className="party">
            <dt>Paid by buyer</dt>
            <dd>{formatUsdExact(paid)}</dd>
          </div>
        </dl>

        {debt.guaranteeClaimed ? (
          <p className="claim-note">
            Guarantee claim: {formatUsdExact(debt.guaranteeClaimedAmount)} was
            paid to the seller from the vouchers&apos; locked USDC. It is not a
            buyer payment.
          </p>
        ) : null}

        <div className="detail-share">
          <ShareLinkBox
            url={shareUrl(debtPath(debt.id))}
            label="Shareable link"
            hint="Anyone can open this read-only link. Action buttons appear only for the wallet that is allowed to sign them."
          />
          {unpaidStatus ? (
            <div className="reminder-box">
              <a
                className="button button-whatsapp"
                href={whatsAppReminderUrl({
                  debtId: debt.id,
                  status: unpaidStatus,
                  amount: debt.amount,
                  balance: debt.balance,
                  due: debt.due,
                  item: noteData?.item ?? null,
                  sellerName: noteData?.sellerName ?? null,
                  buyerName: noteData?.buyerName ?? null,
                  link: shareUrl(debtPath(debt.id)),
                })}
                target="_blank"
                rel="noreferrer"
              >
                Send reminder on WhatsApp
              </a>
              <p className="fine-print">
                Opens WhatsApp with a ready-written{" "}
                {unpaidStatus === "Pending"
                  ? "message asking the buyer to review and accept or reject this debt"
                  : `message showing ${formatUsdExact(debt.balance)} still unpaid (due ${formatDateTime(debt.due)})`}
                . Nothing is sent until you press send in WhatsApp.
              </p>
            </div>
          ) : null}
        </div>

        <div className="debt-links detail-links">
          <a className="text-link" href={historyPath(debt.seller)}>
            Seller history ↗
          </a>
          {debt.acceptedAt > 0n ? (
            <a className="text-link" href={historyPath(debt.buyer)}>
              Buyer history ↗
            </a>
          ) : null}
          <a
            className="text-link"
            href={`${NETWORK.explorer}/contract/${NETWORK.contractId}`}
            target="_blank"
            rel="noreferrer"
          >
            Contract ↗
          </a>
        </div>
      </article>

      <div
        ref={feedbackRef}
        className={action.feedback ? "feedback-anchor has-feedback" : "feedback-anchor"}
      >
        <ActionFeedback
          feedback={action.feedback}
          onDismiss={action.reset}
          canDismiss={!action.pending}
        />
      </div>

      <div className="debt-layout">
        <aside className="debt-side" aria-label="Actions for your wallet">
          {cards}
        </aside>

        <div className="debt-main">
          {address && canShowTopUp(debt, address) ? (
            <TopUpCard
              debt={debt}
              guarantees={guarantees}
              viewer={address}
              signer={signer}
              onChanged={() => {
                reload();
                void refreshAccount();
              }}
            />
          ) : null}
          <OffChainNoteCard state={noteResource.state} onRetry={noteResource.reload} />

          <section className="card action-card" aria-labelledby="guarantee-title">
            <p className="card-kicker">Group guarantee</p>
            <h2 id="guarantee-title">Friends who back this debt</h2>
            <p>
              Up to five friends can lock USDC as backing before the due time.
              Paying in full refunds everyone. If the buyer hasn&apos;t paid in
              full after the due time plus the {NETWORK.gracePeriodSeconds}s
              grace period, the seller can claim the backing; vouchers then lose
              a proportional share.
            </p>
            <GuaranteeProgress debt={debt} guarantees={guarantees} />
            {myGuarantee ? (
              <p className="your-stake">
                {myGuarantee.status === "Active"
                  ? `You have ${formatUsdExact(myGuarantee.amount)} locked and at risk.`
                  : myGuarantee.status === "Refunded"
                    ? `Your ${formatUsdExact(myGuarantee.amount)} was returned in full.`
                    : `You lost ${formatUsdExact(myGuarantee.loss)} and received ${formatUsdExact(myGuarantee.returned)} back.`}
              </p>
            ) : null}
            <div className="vouchers">
              <div className="vouchers-head">
                <h3>Voucher list</h3>
                <span>
                  {guarantees.length} of 5{" "}
                  {guarantees.length === 1 ? "slot used" : "slots used"} ·{" "}
                  {formatUsdExact(activeGuarantees)} backed
                </span>
              </div>
              <VoucherList guarantees={guarantees} viewer={address} />
            </div>
          </section>

          <section className="card action-card" aria-labelledby="timing-title">
            <p className="card-kicker">Timing &amp; settlement</p>
            <h2 id="timing-title">{timingHeadline}</h2>
            <p>{timingBody}</p>
            {timingExtra ? <p>{timingExtra}</p> : null}
            {debt.pendingCash > 0n ? (
              <p className="pending-note">
                Unconfirmed cash {formatUsdExact(debt.pendingCash)} is recorded.
                It does not count yet and does not block a guarantee claim after
                grace.
              </p>
            ) : null}
            <p className="fine-print">
              Read live from the contract; this page refreshes when you press
              Refresh or after an action. Countdowns allow {LEDGER_LAG_SECONDS}s
              for testnet ledger close time so actions never open before the
              ledger accepts them.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}

function OffChainNoteCard({
  state,
  onRetry,
}: {
  state: ResourceState<DebtNote | null>;
  onRetry: () => void;
}) {
  return (
    <section className="card action-card note-card" aria-labelledby="offchain-note-title">
      <p className="card-kicker">Off-chain note · seller-provided</p>
      <h2 id="offchain-note-title">Item and names</h2>

      {state.kind === "loading" ? (
        <p className="note-status" role="status">
          Looking for an off-chain note on the Vouch server…
        </p>
      ) : null}

      {state.kind === "error" && state.code === "unavailable" ? (
        <p className="note-empty">
          Off-chain item and names are not available on this hosted demo
          because it has no persistent notes database. The on-chain debt above
          is live and authoritative. Run locally with{" "}
          <code>npm run demo</code> to use optional off-chain notes.
        </p>
      ) : null}

      {state.kind === "error" && state.code !== "unavailable" ? (
        <div className="warning-box" role="alert">
          <span className="warning-icon" aria-hidden="true">!</span>
          <div>
            <strong>Off-chain note unavailable</strong>
            <p>Could not load off-chain item and names: {state.message}</p>
            <p>
              The on-chain debt above is live and authoritative; only this
              optional off-chain note is missing.
            </p>
            <div className="button-row">
              <button
                type="button"
                className="button button-secondary button-compact"
                onClick={onRetry}
              >
                Retry note
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {state.kind === "ready" && state.data === null ? (
        <p className="note-empty">
          No off-chain item or names were saved for this debt. Only the
          on-chain fields above are available.
        </p>
      ) : null}

      {state.kind === "ready" && state.data !== null ? (
        <>
          <dl className="facts-grid compact-facts note-facts">
            {state.data.item ? (
              <div>
                <dt>Item</dt>
                <dd>{state.data.item}</dd>
              </div>
            ) : null}
            {state.data.sellerName ? (
              <div>
                <dt>Seller name</dt>
                <dd>{state.data.sellerName}</dd>
              </div>
            ) : null}
            {state.data.buyerName ? (
              <div>
                <dt>Buyer name</dt>
                <dd>{state.data.buyerName}</dd>
              </div>
            ) : null}
          </dl>
          <p className="fine-print">
            Seller-provided off-chain metadata from the local Vouch server note
            file, saved{" "}
            {new Date(state.data.updatedAt).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
            . It is not on-chain, not verified by the contract, and anyone with
            server access can change it.
          </p>
        </>
      ) : null}

      {state.kind !== "ready" || state.data === null ? (
        <p className="fine-print">
          Notes are optional local metadata stored by the Vouch server, not on
          Stellar and not verified by the contract.
        </p>
      ) : null}
    </section>
  );
}
