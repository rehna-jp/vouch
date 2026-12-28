import { Networks, rpc, scValToNative } from "@stellar/stellar-sdk";

/** Live Layer 2 group-guarantee deployment on Stellar testnet. */
export const NETWORK = {
  name: "Stellar testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  passphrase: Networks.TESTNET,
  contractId: "CD3FXWZR4H66QTIDWRZUJ646BV27HOAI3YZPIHDQCY7GEJCS2L6W4L3O",
  usdcContractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  usdcCode: "USDC",
  explorer: "https://stellar.expert/explorer/testnet",
  friendbot: "https://friendbot.stellar.org",
  usdcFaucet: "https://faucet.circle.com",
  demoDebtId: 1,
  claimTx:
    "2170eeb554141a31a37f534b295976122d8a66be04dcff3c5bf3266d0bfeeb48",
  /** Grace period configured on the deployed testnet contract (`__constructor` arg). */
  gracePeriodSeconds: 30,
  /** Due window used by the explicitly labelled demo mode in the create form. */
  demoDueSeconds: 120,
} as const;

/** USDC on testnet has 7 decimals. */
export const USDC_DECIMALS = 7;
const BASE = 10n ** BigInt(USDC_DECIMALS);

/**
 * Testnet ledger close time can trail the wall clock by a few seconds. UI
 * countdowns and role gating use `wall clock - this lag` so a button never
 * opens earlier than the ledger will accept it.
 */
export const LEDGER_LAG_SECONDS = 3;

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

export interface Payment {
  amount: bigint;
  at: bigint;
  kind: "OnChain" | "Cash";
}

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
  payments: Payment[];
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

/**
 * Contract `Error` enum values, in declaration order. Mirrors
 * `contracts/vouch/src/lib.rs`. Keep messages friendly and specific.
 */
export const CONTRACT_ERROR_MESSAGES: Record<number, string> = {
  1: "Amount must be greater than zero.",
  2: "The due time must be in the future.",
  3: "The seller and buyer must be different wallets.",
  4: "That debt does not exist on testnet.",
  5: "This debt is no longer waiting for the buyer to accept or reject it.",
  6: "The buyer must accept this debt first.",
  7: "This debt is closed and can no longer be changed.",
  8: "That wallet is not allowed to do this for this debt.",
  9: "That amount is more than what is left to pay (or would overlap with unconfirmed cash).",
  10: "There is no unconfirmed cash on this debt.",
  11: "The contract is not initialized.",
  12: "That amount is too large for the contract to handle.",
  13: "The seller and buyer cannot vouch for their own debt.",
  14: "No friends have vouched for this debt yet.",
  15: "The claim window is not open yet: wait until the due time plus the 30-second grace period.",
  16: "The group guarantee has already been claimed for this debt.",
  17: "That vouch would make total backing exceed what is still owed.",
  18: "This debt already has five vouchers.",
  19: "Friends can only vouch before the due time.",
};

export function parseContractErrorCode(message: string): number | null {
  const match = /Error\(Contract,\s*#(\d+)\)/.exec(message);
  return match ? Number(match[1]) : null;
}

/**
 * Reads a contract `Error` code from the Soroban diagnostic events on a failed
 * `getTransaction` response. On-chain failures encode `invoke_host_function:
 * trapped` in `resultXdr`; the real contract error lives in a diagnostic event
 * topic such as `error` -> `contract: 19`.
 */
export function parseDiagnosticContractErrorCode(events: unknown): number | null {
  if (!Array.isArray(events)) return null;
  for (const entry of events) {
    const topics = (
      entry as {
        event?: { body?: { v0?: { topics?: unknown[] } } };
      } | null
    )?.event?.body?.v0?.topics;
    if (!Array.isArray(topics)) continue;
    for (const topic of topics) {
      let native: unknown;
      try {
        native = scValToNative(topic as Parameters<typeof scValToNative>[0]);
      } catch {
        continue;
      }
      if (
        native !== null &&
        typeof native === "object" &&
        (native as { type?: unknown }).type === "contract" &&
        typeof (native as { code?: unknown }).code === "number"
      ) {
        return (native as { code: number }).code;
      }
    }
  }
  return null;
}

export function contractErrorFromMessage(
  message: string,
  context: "read" | "write" = "write",
): { code: number | null; text: string } {
  const code = parseContractErrorCode(message);
  if (code === null) return { code: null, text: "" };
  const mapped = CONTRACT_ERROR_MESSAGES[code];
  if (!mapped) return { code, text: "" };
  if (context === "write" && code === 4) {
    return { code, text: "That debt does not exist on testnet." };
  }
  return { code, text: mapped };
}

export class ContractReadError extends Error {
  readonly code: number | null;

  constructor(message: string, code: number | null = null) {
    super(message);
    this.name = "ContractReadError";
    this.code = code;
  }
}

export function describeReadError(
  error: unknown,
  debtId?: bigint | string,
): { message: string; code: number | null } {
  const raw = error instanceof Error ? error.message : String(error);
  const code = parseContractErrorCode(raw);
  if (code === 4) {
    return {
      message: `Debt #${debtId ?? "?"} was not found on Stellar testnet.`,
      code,
    };
  }
  const mapped = code !== null ? CONTRACT_ERROR_MESSAGES[code] : undefined;
  if (mapped) return { message: mapped, code };
  if (/fetch failed|network|econn|timeout|timed out|429|503/i.test(raw)) {
    return {
      message:
        "Could not reach Stellar testnet RPC. Check your connection and try again.",
      code: null,
    };
  }
  const cleaned = raw
    .replace(/^Transaction simulation failed:\s*/i, "")
    .replace(/^HostError:\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .trim();
  return { message: cleaned || "Could not read from Stellar testnet.", code };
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
 * `Ok` object carrying `value`. Unwrap it when present.
 */
export function unwrapResult<T>(result: unknown): T {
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

function parseDebt(raw: RawDebt): Debt {
  return {
    id: toBigInt(raw.id),
    seller: raw.seller,
    buyer: raw.buyer,
    amount: toBigInt(raw.amount),
    balance: toBigInt(raw.balance),
    pendingCash: toBigInt(raw.pending_cash),
    guaranteeClaimed: Boolean(raw.guarantee_claimed),
    guaranteeClaimedAmount: toBigInt(raw.guarantee_claimed_amount),
    createdAt: toBigInt(raw.created_at),
    acceptedAt: toBigInt(raw.accepted_at),
    due: toBigInt(raw.due),
    settledAt: toBigInt(raw.settled_at),
    status: statusTag(raw.status) as DebtStatus,
    payments: (raw.payments ?? []).map((payment) => ({
      amount: toBigInt(payment.amount),
      at: toBigInt(payment.at),
      kind: statusTag(payment.kind) as Payment["kind"],
    })),
  };
}

function parseGuarantee(raw: RawGuarantee): Guarantee {
  return {
    debtId: toBigInt(raw.debt_id),
    voucher: raw.voucher,
    amount: toBigInt(raw.amount),
    lockedAt: toBigInt(raw.locked_at),
    loss: toBigInt(raw.loss),
    returned: toBigInt(raw.returned),
    status: statusTag(raw.status) as GuaranteeStatus,
  };
}

let sharedRpc: rpc.Server | null = null;

export function getRpcServer(): rpc.Server {
  if (!sharedRpc) sharedRpc = new rpc.Server(NETWORK.rpcUrl);
  return sharedRpc;
}

const aborted = () => new DOMException("Aborted", "AbortError");

export async function fetchLiveDebt(
  debtId: number | bigint = NETWORK.demoDebtId,
  signal?: AbortSignal,
): Promise<LiveDebt> {
  if (signal?.aborted) throw aborted();

  const server = getRpcServer();
  const id = typeof debtId === "bigint" ? debtId : BigInt(debtId);
  try {
    const [debtResponse, guaranteesResponse] = await Promise.all([
      server.queryContract(
        NETWORK.contractId,
        "get_debt",
        { debt_id: id },
        NETWORK.passphrase,
      ),
      server.queryContract(
        NETWORK.contractId,
        "get_guarantees",
        { debt_id: id },
        NETWORK.passphrase,
      ),
    ]);

    if (signal?.aborted) throw aborted();

    const rawDebt = unwrapResult<RawDebt>(debtResponse.result);
    const rawGuarantees = asArray<RawGuarantee>(
      unwrapResult<unknown>(guaranteesResponse.result),
    );

    return {
      debt: parseDebt(rawDebt),
      guarantees: rawGuarantees.map(parseGuarantee),
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    const described = describeReadError(error, debtId.toString());
    throw new ContractReadError(described.message, described.code);
  }
}

/** Every debt where `address` is seller or (after acceptance) buyer, oldest first. */
export async function fetchHistory(
  address: string,
  signal?: AbortSignal,
): Promise<Debt[]> {
  if (signal?.aborted) throw aborted();

  const server = getRpcServer();
  try {
    const response = await server.queryContract(
      NETWORK.contractId,
      "get_history",
      { address },
      NETWORK.passphrase,
    );
    if (signal?.aborted) throw aborted();
    const raw = asArray<RawDebt>(unwrapResult<unknown>(response.result));
    return raw.map(parseDebt);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    const described = describeReadError(error);
    throw new ContractReadError(described.message, described.code);
  }
}

/** Fixed-decimal USD display, e.g. `$3.00` (truncated, not rounded). */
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

/**
 * Parses a positive decimal USDC amount with at most 7 decimal places into
 * base units. Returns null for empty, negative, zero, or over-precise input.
 */
export function parseUsdcInput(input: string): bigint | null {
  const trimmed = input.trim().replace(/,/g, "");
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const normalized = trimmed.startsWith(".") ? `0${trimmed}` : trimmed;
  const [wholePart, fractionPart = ""] = normalized.split(".");
  if (fractionPart.length > USDC_DECIMALS) return null;
  const whole = BigInt(wholePart === "" ? "0" : wholePart);
  const fraction = BigInt((fractionPart + "0".repeat(USDC_DECIMALS)).slice(0, USDC_DECIMALS));
  const amount = whole * BASE + fraction;
  return amount > 0n ? amount : null;
}

/** Formats base units for an editable USDC input (no `$` or grouping). */
export function formatUsdcInput(baseUnits: bigint): string {
  const whole = baseUnits / BASE;
  const fraction = baseUnits % BASE;
  if (fraction === 0n) return whole.toString();
  const trimmed = fraction
    .toString()
    .padStart(USDC_DECIMALS, "0")
    .replace(/0+$/, "");
  return `${whole}.${trimmed}`;
}

export function backingPercent(backing: bigint, amount: bigint): number {
  if (amount <= 0n) return 0;
  const scaled = (backing * 10_000n) / amount;
  return Math.min(100, Math.max(0, Number(scaled) / 100));
}

export function totalLocked(guarantees: Guarantee[]): bigint {
  return guarantees.reduce(
    (sum, item) => sum + (item.status === "Active" ? item.amount : 0n),
    0n,
  );
}

export function totalBacked(guarantees: Guarantee[]): bigint {
  return guarantees.reduce((sum, item) => sum + item.amount, 0n);
}

export function buyerPaid(debt: Debt): bigint {
  return debt.payments.reduce((sum, payment) => sum + payment.amount, 0n);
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

export function formatDateTime(unixSeconds: bigint): string {
  return new Date(Number(unixSeconds) * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Human-friendly duration like `1m 58s`, `2d 3h`, or `14s`. */
export function formatDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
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
      return "At risk";
    case "Refunded":
      return "Refunded";
    case "Claimed":
      return "Settled";
  }
}

export function txUrl(hash: string): string {
  return `${NETWORK.explorer}/tx/${hash}`;
}

export function contractUrl(): string {
  return `${NETWORK.explorer}/contract/${NETWORK.contractId}`;
}
