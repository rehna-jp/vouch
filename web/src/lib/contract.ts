import { Networks, rpc } from "@stellar/stellar-sdk";

/** Live Layer 2 group-guarantee deployment on Stellar testnet. */
export const NETWORK = {
  name: "Stellar testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: Networks.TESTNET,
  contractId: "CD3FXWZR4H66QTIDWRZUJ646BV27HOAI3YZPIHDQCY7GEJCS2L6W4L3O",
  usdcContractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  explorer: "https://stellar.expert/explorer/testnet",
  demoDebtId: 1,
  claimTx:
    "2170eeb554141a31a37f534b295976122d8a66be04dcff3c5bf3266d0bfeeb48",
} as const;

/** USDC on testnet has 7 decimals. */
export const USDC_DECIMALS = 7;
const BASE = 10n ** BigInt(USDC_DECIMALS);

type Numeric = bigint | number | string;

type RawStatus = string | { tag?: string };

interface RawDebt {
  id: Numeric;
  seller: string;
  buyer: string;
  amount: Numeric;
  balance: Numeric;
  pending_cash: Numeric;
  guarantee_claimed: boolean;
  guarantee_claimed_amount: Numeric;
  created_at: Numeric;
  accepted_at: Numeric;
  due: Numeric;
  settled_at: Numeric;
  status: RawStatus;
  payments: Array<{ amount: Numeric; at: Numeric; kind: RawStatus }>;
}

interface RawGuarantee {
  debt_id: Numeric;
  voucher: string;
  amount: Numeric;
  locked_at: Numeric;
  loss: Numeric;
  returned: Numeric;
  status: RawStatus;
}

export type DebtStatus =
  | "Pending"
  | "Accepted"
  | "Rejected"
  | "PaidOnTime"
  | "PaidLate"
  | "Claimed";

export type GuaranteeStatus = "Active" | "Refunded" | "Claimed";

export interface Debt {
  id: bigint;
  seller: string;
  buyer: string;
  amount: bigint;
  balance: bigint;
  pendingCash: bigint;
  guaranteeClaimed: boolean;
  guaranteeClaimedAmount: bigint;
  createdAt: bigint;
  acceptedAt: bigint;
  due: bigint;
  settledAt: bigint;
  status: DebtStatus;
  payments: Array<{ amount: bigint; at: bigint; kind: string }>;
}

export interface Guarantee {
  debtId: bigint;
  voucher: string;
  amount: bigint;
  lockedAt: bigint;
  loss: bigint;
  returned: bigint;
  status: GuaranteeStatus;
}

export interface LiveDebt {
  debt: Debt;
  guarantees: Guarantee[];
}

function toBigInt(value: Numeric): bigint {
  if (typeof value === "bigint") return value;
  return BigInt(value);
}

function statusTag(status: RawStatus): string {
  return typeof status === "string" ? status : (status.tag ?? "Unknown");
}

/**
 * The generated contract client decodes Rust `Result<T, Error>` returns as an
 * object carrying `value` for the Ok payload. Unwrap it when present.
 */
function unwrapResult<T>(result: unknown): T {
  if (
    result !== null &&
    typeof result === "object" &&
    "value" in result &&
    result.value !== undefined
  ) {
    return (result as { value: T }).value;
  }
  return result as T;
}

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (
    value !== null &&
    typeof value === "object" &&
    "value" in value &&
    Array.isArray((value as { value: unknown }).value)
  ) {
    return (value as { value: T[] }).value;
  }
  return [];
}

export async function fetchLiveDebt(
  debtId: number = NETWORK.demoDebtId,
  signal?: AbortSignal,
): Promise<LiveDebt> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const server = new rpc.Server(NETWORK.rpcUrl);
  const [debtResponse, guaranteesResponse] = await Promise.all([
    server.queryContract(NETWORK.contractId, "get_debt", { debt_id: debtId }, NETWORK.passphrase),
    server.queryContract(
      NETWORK.contractId,
      "get_guarantees",
      { debt_id: debtId },
      NETWORK.passphrase,
    ),
  ]);

  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const rawDebt = unwrapResult<RawDebt>(debtResponse.result);
  const rawGuarantees = asArray<RawGuarantee>(
    unwrapResult<unknown>(guaranteesResponse.result),
  );

  const debt: Debt = {
    id: toBigInt(rawDebt.id),
    seller: rawDebt.seller,
    buyer: rawDebt.buyer,
    amount: toBigInt(rawDebt.amount),
    balance: toBigInt(rawDebt.balance),
    pendingCash: toBigInt(rawDebt.pending_cash),
    guaranteeClaimed: Boolean(rawDebt.guarantee_claimed),
    guaranteeClaimedAmount: toBigInt(rawDebt.guarantee_claimed_amount),
    createdAt: toBigInt(rawDebt.created_at),
    acceptedAt: toBigInt(rawDebt.accepted_at),
    due: toBigInt(rawDebt.due),
    settledAt: toBigInt(rawDebt.settled_at),
    status: statusTag(rawDebt.status) as DebtStatus,
    payments: (rawDebt.payments ?? []).map((payment) => ({
      amount: toBigInt(payment.amount),
      at: toBigInt(payment.at),
      kind: statusTag(payment.kind),
    })),
  };

  const guarantees: Guarantee[] = rawGuarantees.map((raw) => ({
    debtId: toBigInt(raw.debt_id),
    voucher: raw.voucher,
    amount: toBigInt(raw.amount),
    lockedAt: toBigInt(raw.locked_at),
    loss: toBigInt(raw.loss),
    returned: toBigInt(raw.returned),
    status: statusTag(raw.status) as GuaranteeStatus,
  }));

  return { debt, guarantees };
}

/** Fixed-decimal USD display, e.g. `$3.00`. */
export function formatUsd(baseUnits: bigint, decimals = 2): string {
  const negative = baseUnits < 0n;
  const abs = negative ? -baseUnits : baseUnits;
  const whole = abs / BASE;
  const fraction = abs % BASE;
  const padded = fraction.toString().padStart(USDC_DECIMALS, "0");
  const shown = padded.slice(0, decimals).padEnd(decimals, "0");
  return `${negative ? "-" : ""}$${whole.toLocaleString("en-US")}.${shown}`;
}

/** Exact USD display with trailing zeros trimmed (minimum 2 decimals). */
export function formatUsdExact(baseUnits: bigint): string {
  const negative = baseUnits < 0n;
  const abs = negative ? -baseUnits : baseUnits;
  const whole = abs / BASE;
  const fraction = abs % BASE;
  const trimmed = fraction
    .toString()
    .padStart(USDC_DECIMALS, "0")
    .replace(/0+$/, "")
    .padEnd(2, "0");
  return `${negative ? "-" : ""}$${whole.toLocaleString("en-US")}.${trimmed}`;
}

export function backingPercent(backing: bigint, amount: bigint): number {
  if (amount <= 0n) return 0;
  const scaled = (backing * 10_000n) / amount;
  return Math.min(100, Math.max(0, Number(scaled) / 100));
}

export function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function formatDate(unixSeconds: bigint): string {
  return new Date(Number(unixSeconds) * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function debtStatusLabel(status: DebtStatus): string {
  switch (status) {
    case "Pending":
      return "Pending acceptance";
    case "Accepted":
      return "Accepted";
    case "Rejected":
      return "Rejected";
    case "PaidOnTime":
      return "Paid on time";
    case "PaidLate":
      return "Paid late";
    case "Claimed":
      return "Guarantee claimed";
  }
}

export function guaranteeStatusLabel(status: GuaranteeStatus): string {
  switch (status) {
    case "Active":
      return "Active";
    case "Refunded":
      return "Refunded";
    case "Claimed":
      return "Settled";
  }
}
