import type { Debt, Guarantee } from "./contract";

export type DebtAction =
  | "accept"
  | "reject"
  | "pay"
  | "record_cash"
  | "cancel_cash"
  | "confirm_cash"
  | "reject_cash"
  | "vouch"
  | "claim";

export type ViewerRole = "guest" | "seller" | "buyer" | "visitor";

export type VouchBlockedReason =
  | "guest"
  | "party"
  | "not-accepted"
  | "closed"
  | "claimed"
  | "after-due"
  | "full"
  | "slots"
  | null;

export interface ViewerPermissions {
  role: ViewerRole;
  isSeller: boolean;
  isBuyer: boolean;
  isVoucher: boolean;
  /** Actions this wallet may sign right now. Buttons are gated on this list. */
  actions: DebtAction[];
  /** Largest on-chain payment allowed now: `balance - pending_cash`. */
  availableToPay: bigint;
  /** Largest additional cash record allowed now. */
  availableToRecordCash: bigint;
  /** Total of all vouches on the debt, active or settled. */
  totalBacking: bigint;
  /** Room left under the remaining balance for more backing. */
  vouchCapacity: bigint;
  /** What this viewer has already locked on this debt. */
  myVouch: bigint;
  canAddNewVoucher: boolean;
  /** Unix second after which the seller can claim (`due + grace + 1`). */
  claimableAt: bigint;
  isOverdue: boolean;
  claimWindowOpen: boolean;
  /** Seller with a claimable setup (even if the window is not open yet). */
  claimEligible: boolean;
  vouchBlocked: VouchBlockedReason;
}

export const MAX_VOUCHERS = 5;

/**
 * Pure, role-gated action matrix matching `contracts/vouch/src/lib.rs`.
 * `viewer` is the connected wallet address, or null when nobody is connected.
 */
export function getViewerPermissions(
  debt: Debt,
  guarantees: Guarantee[],
  viewer: string | null,
  nowSeconds: number,
  graceSeconds: number,
): ViewerPermissions {
  const now = BigInt(Math.floor(nowSeconds));
  const isSeller = viewer !== null && viewer === debt.seller;
  const isBuyer = viewer !== null && viewer === debt.buyer;
  const role: ViewerRole =
    viewer === null ? "guest" : isSeller ? "seller" : isBuyer ? "buyer" : "visitor";
  const existing = viewer
    ? guarantees.find((guarantee) => guarantee.voucher === viewer)
    : undefined;
  const isVoucher = existing !== undefined;

  const accepted = debt.status === "Accepted";
  const totalBacking = guarantees.reduce((sum, g) => sum + g.amount, 0n);
  const vouchCapacity =
    accepted && debt.balance > totalBacking ? debt.balance - totalBacking : 0n;
  const availableToPay =
    accepted && debt.balance > debt.pendingCash
      ? debt.balance - debt.pendingCash
      : 0n;
  const availableToRecordCash = availableToPay;
  const claimableAt = debt.due + BigInt(graceSeconds);
  const isOverdue = accepted && debt.balance > 0n && now > debt.due;
  const claimWindowOpen = accepted && now > claimableAt;

  const actions: DebtAction[] = [];

  if (isBuyer && debt.status === "Pending") {
    actions.push("accept", "reject");
  }
  if (isBuyer && accepted) {
    if (availableToPay > 0n) actions.push("pay");
    if (availableToRecordCash > 0n) actions.push("record_cash");
    if (debt.pendingCash > 0n) actions.push("cancel_cash");
  }
  if (isSeller && accepted && debt.pendingCash > 0n) {
    actions.push("confirm_cash", "reject_cash");
  }

  let vouchBlocked: VouchBlockedReason = null;
  if (viewer === null) {
    vouchBlocked = "guest";
  } else if (isSeller || isBuyer) {
    vouchBlocked = "party";
  } else if (!accepted) {
    vouchBlocked = debt.status === "Pending" || debt.status === "Rejected" ? "not-accepted" : "closed";
  } else if (debt.guaranteeClaimed) {
    vouchBlocked = "claimed";
  } else if (now >= debt.due) {
    vouchBlocked = "after-due";
  } else if (vouchCapacity <= 0n) {
    vouchBlocked = "full";
  } else if (!isVoucher && guarantees.length >= MAX_VOUCHERS) {
    vouchBlocked = "slots";
  }
  if (vouchBlocked === null) actions.push("vouch");

  const claimEligible =
    isSeller && accepted && !debt.guaranteeClaimed && guarantees.length > 0;
  if (claimEligible && claimWindowOpen) actions.push("claim");

  return {
    role,
    isSeller,
    isBuyer,
    isVoucher,
    actions,
    availableToPay,
    availableToRecordCash,
    totalBacking,
    vouchCapacity,
    myVouch: existing?.amount ?? 0n,
    canAddNewVoucher: !isVoucher && guarantees.length < MAX_VOUCHERS,
    claimableAt,
    isOverdue,
    claimWindowOpen,
    claimEligible,
    vouchBlocked,
  };
}
