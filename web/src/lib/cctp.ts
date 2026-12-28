import { StrKey } from "@stellar/stellar-sdk";
import { encodeFunctionData, erc20Abi, isAddress, type Hex } from "viem";
import { formatUsdExact, type Debt, type Guarantee } from "./contract";

/**
 * Circle CCTP V2 on Stellar testnet (domain 27).
 * Verified contract addresses from Circle's Stellar contract reference and
 * on-chain checks on 2026-12-27. Do not change without re-verifying on-chain.
 */
export const STELLAR_CCTP = {
  domain: 27,
  forwarderId: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
  messageTransmitterId: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
  tokenMessengerMinterId: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
} as const;

export const IRIS_API_BASE = "https://iris-api-sandbox.circle.com";
export const FAST_FINALITY_THRESHOLD = 1000;
export const STANDARD_FINALITY_THRESHOLD = 2000;
export const EVM_USDC_DECIMALS = 6;
export const MAX_SINGLE_BURN_6 = 10_000_000n * 1_000_000n; // Circle's $10M burn cap
export const FEE_BUFFER_PERCENT = 120n; // protocol fee + 20% buffer, per Circle docs

export type EvmAddress = `0x${string}`;

export type CctpChainKey = "ethereum-sepolia" | "base-sepolia";

export interface CctpChainConfig {
  key: CctpChainKey;
  label: string;
  shortLabel: string;
  chainId: number;
  chainIdHex: EvmAddress;
  /** CCTP domain ID assigned by Circle. Stellar is 27. */
  domain: number;
  usdc: EvmAddress;
  tokenMessenger: EvmAddress;
  messageTransmitter: EvmAddress;
  /** Public read-only RPCs tried in order (balance, allowance, receipt, simulation). */
  rpcUrls: readonly string[];
  explorerBase: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  blockExplorerName: string;
  /** Live Circle Fast Transfer attestation can take a while on Ethereum L1. */
  attestationNote: string;
  /**
   * Whether this chain is shown in the app. A chain is made visible after its
   * config addresses, live public-RPC reads, live Circle fee/attestation
   * behavior, and expected-failure checks were verified. A complete funded
   * burn -> attestation -> mint has NOT been completed on testnet yet (no
   * funded Sepolia wallet was available); see the README and the card footnote.
   */
  visible: boolean;
  testNote: string;
}

export const CCTP_CHAINS: Record<CctpChainKey, CctpChainConfig> = {
  "ethereum-sepolia": {
    key: "ethereum-sepolia",
    label: "Ethereum Sepolia",
    shortLabel: "Sepolia",
    chainId: 11155111,
    chainIdHex: "0xaa36a7",
    domain: 0,
    usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
    messageTransmitter: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    rpcUrls: [
      "https://ethereum-sepolia-rpc.publicnode.com",
      "https://sepolia.drpc.org",
    ],
    explorerBase: "https://sepolia.etherscan.io",
    nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
    blockExplorerName: "Etherscan Sepolia",
    attestationNote:
      "Fast Transfer attestation usually takes seconds to a couple of minutes on Sepolia.",
    visible: true,
    testNote:
      "Visible for testnet testing: config, live RPC/fee reads and expected-failure checks passed; a full funded burn -> mint is still unverified.",
  },
  "base-sepolia": {
    key: "base-sepolia",
    label: "Base Sepolia",
    shortLabel: "Base Sepolia",
    chainId: 84532,
    chainIdHex: "0x14a34",
    domain: 6,
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
    messageTransmitter: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    rpcUrls: ["https://sepolia.base.org"],
    explorerBase: "https://sepolia.basescan.org",
    nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
    blockExplorerName: "BaseScan Sepolia",
    attestationNote:
      "Fast Transfer attestation is normally faster on Base Sepolia, but this demo has not verified it live yet.",
    visible: false,
    testNote: "Configured but hidden: not verified yet.",
  },
};

/** Chains the app is allowed to show: only those verified to the documented level. */
export function visibleCctpChains(): CctpChainConfig[] {
  return Object.values(CCTP_CHAINS).filter((chain) => chain.visible);
}

// ---------------------------------------------------------------------------
// Hex / bytes helpers
// ---------------------------------------------------------------------------

export function bytesToHex(bytes: Uint8Array): EvmAddress {
  let out = "0x";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out as EvmAddress;
}

export function hexToBytes(value: string): Uint8Array {
  if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(value)) {
    throw new Error("Expected a 0x-prefixed, even-length hex string.");
  }
  const out = new Uint8Array((value.length - 2) / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(value.slice(2 + i * 2, 4 + i * 2), 16);
  }
  return out;
}

export function isHexBytes(value: unknown): value is EvmAddress {
  return typeof value === "string" && /^0x(?:[0-9a-fA-F]{2})+$/.test(value);
}

function isValidEvmAddress(value: unknown): value is EvmAddress {
  return typeof value === "string" && isAddress(value);
}

// ---------------------------------------------------------------------------
// USDC amount helpers (EVM = 6 decimals, Stellar = 7 decimals)
// ---------------------------------------------------------------------------

/** Converts a 6-decimal EVM USDC amount to 7-decimal Stellar base units. */
export function evmUnitsToStellarUnits(amount6: bigint): bigint {
  if (amount6 < 0n) throw new Error("USDC amount cannot be negative.");
  return amount6 * 10n;
}

/** Fixed USD display for a 6-decimal EVM amount. */
export function formatUsd6(amount6: bigint): string {
  return formatUsdExact(evmUnitsToStellarUnits(amount6));
}

/**
 * Parses a positive decimal amount with at most 6 decimals into EVM USDC
 * subunits. Returns null for empty, zero, negative or over-precise input.
 */
export function parseEvmUsdcInput(input: string): bigint | null {
  const trimmed = input.trim().replace(/,/g, "");
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const normalized = trimmed.startsWith(".") ? `0${trimmed}` : trimmed;
  const [wholePart, fractionPart = ""] = normalized.split(".");
  if (fractionPart.length > EVM_USDC_DECIMALS) return null;
  const whole = BigInt(wholePart === "" ? "0" : wholePart);
  const fraction = BigInt(
    (fractionPart + "0".repeat(EVM_USDC_DECIMALS)).slice(0, EVM_USDC_DECIMALS),
  );
  const amount = whole * 10n ** BigInt(EVM_USDC_DECIMALS) + fraction;
  return amount > 0n ? amount : null;
}

/** Formats a 6-decimal EVM amount for an editable input (no `$` or grouping). */
export function formatEvmUsdcInput(amount6: bigint): string {
  const base = 10n ** BigInt(EVM_USDC_DECIMALS);
  const whole = amount6 / base;
  const fraction = amount6 % base;
  if (fraction === 0n) return whole.toString();
  const digits = fraction
    .toString()
    .padStart(EVM_USDC_DECIMALS, "0")
    .replace(/0+$/, "");
  return `${whole}.${digits}`;
}

/**
 * Parses Circle's fee response. `minimumFee` is in basis points (1 = 0.01%),
 * not fixed token units. The Fast Transfer entry has finalityThreshold 1000.
 */
export function parseIrisFeeResponse(raw: unknown): {
  fastFeeBps: number;
  standardFeeBps: number | null;
} {
  if (!Array.isArray(raw)) {
    throw new Error("Circle's fee service returned an unexpected response.");
  }
  const entries = raw.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object",
  );
  const readFee = (threshold: number): number | null => {
    const entry = entries.find(
      (item) => Number(item.finalityThreshold) === threshold,
    );
    if (!entry) return null;
    const value =
      typeof entry.minimumFee === "number"
        ? entry.minimumFee
        : typeof entry.minimumFee === "string"
          ? Number(entry.minimumFee)
          : NaN;
    if (!Number.isFinite(value) || value < 0 || value > 10_000) {
      throw new Error("Circle's fee service returned an invalid fee value.");
    }
    return value;
  };
  const fastFeeBps = readFee(FAST_FINALITY_THRESHOLD);
  if (fastFeeBps === null) {
    throw new Error(
      "Circle's fee response did not include a Fast Transfer fee for this route.",
    );
  }
  const standardFeeBps = readFee(STANDARD_FINALITY_THRESHOLD);
  return { fastFeeBps, standardFeeBps };
}

/**
 * Circle's fee formula from its docs: fee = amount * round(bps * 100) / 1e6.
 * Integer division truncates toward zero in EVM too.
 */
export function protocolFee6(amount6: bigint, feeBps: number): bigint {
  if (amount6 <= 0n) throw new Error("Amount must be greater than zero.");
  if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps > 10_000) {
    throw new Error("Fee basis points are out of range.");
  }
  return (amount6 * BigInt(Math.round(feeBps * 100))) / 1_000_000n;
}

/** Estimated fee Circle keeps when USDC is minted on Stellar (6-decimal units). */
export function expectedReceived6(amount6: bigint, feeBps: number): bigint {
  return amount6 - protocolFee6(amount6, feeBps);
}

/** `maxFee` passed to the burn: protocol fee plus a 20% buffer (6-dec units). */
export function maxFee6(amount6: bigint, feeBps: number): bigint {
  return (protocolFee6(amount6, feeBps) * FEE_BUFFER_PERCENT) / 100n;
}

export function validateTopUpAmount(
  amount6: bigint | null,
  options: { balance6: bigint | null; sourceLabel?: string },
): string | null {
  if (amount6 === null || amount6 <= 0n) {
    return "Enter an amount greater than 0 USDC (up to 6 decimals).";
  }
  if (amount6 > MAX_SINGLE_BURN_6) {
    return "Circle limits a single CCTP transfer to 10,000,000 USDC.";
  }
  if (options.balance6 !== null && amount6 > options.balance6) {
    return `That is more than your ${
      options.sourceLabel ?? "source-chain"
    } USDC balance (${formatUsd6(options.balance6)}).`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// CCTP recipient encoding (fund-loss critical)
// ---------------------------------------------------------------------------

/**
 * Decodes the Stellar CctpForwarder contract strkey into the raw 32-byte
 * value used for BOTH `mintRecipient` and `destinationCaller`.
 */
export function stellarContractToBytes32(strkey: string): EvmAddress {
  if (!StrKey.isValidContract(strkey)) {
    throw new Error(`Invalid Stellar contract ID: ${strkey}`);
  }
  return bytesToHex(Uint8Array.from(StrKey.decodeContract(strkey)));
}

/**
 * Encodes Circle's Stellar inbound hook data for the G-account recipient:
 *   bytes 0-23  : 24 zero magic bytes
 *   bytes 24-27 : uint32 BE version = 0
 *   bytes 28-31 : uint32 BE length of utf8 strkey (56)
 *   bytes 32+   : utf8 strkey
 *
 * Only G accounts are accepted here: Vouch never routes CCTP funds to a
 * contract or muxed account, and a typo here permanently loses funds.
 */
export function encodeStellarForwarderHookData(recipient: string): EvmAddress {
  if (!StrKey.isValidEd25519PublicKey(recipient)) {
    throw new Error(
      `Invalid Stellar recipient: expected a G account, got ${recipient}`,
    );
  }
  const recipientBytes = new TextEncoder().encode(recipient);
  const hook = new Uint8Array(32 + recipientBytes.length);
  const view = new DataView(hook.buffer);
  view.setUint32(24, 0, false);
  view.setUint32(28, recipientBytes.length, false);
  hook.set(recipientBytes, 32);
  return bytesToHex(hook);
}

/** Decodes and validates hook data. Used for invariant checks and tests. */
export function decodeStellarForwarderHookData(hookHex: string): string {
  const bytes = hexToBytes(hookHex);
  if (bytes.length < 32 + 56) {
    throw new Error("Hook data is too short to contain a Stellar recipient.");
  }
  for (let i = 0; i < 24; i += 1) {
    if (bytes[i] !== 0) throw new Error("Hook data magic must be all zero.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(24, false);
  if (version !== 0) throw new Error(`Unsupported hook version ${version}.`);
  const length = view.getUint32(28, false);
  if (length !== 56 || bytes.length !== 32 + length) {
    throw new Error("Hook data recipient length is invalid.");
  }
  const recipient = new TextDecoder("utf-8", { fatal: true }).decode(
    bytes.subarray(32),
  );
  if (!StrKey.isValidEd25519PublicKey(recipient)) {
    throw new Error("Hook data does not contain a valid G account.");
  }
  return recipient;
}

// ---------------------------------------------------------------------------
// Recipient options for the Vouch top-up card
// ---------------------------------------------------------------------------

export interface TopUpRecipient {
  address: string;
  kind: "buyer" | "voucher" | "self";
  label: string;
  /** True when the connected Stellar wallet is this recipient. */
  isViewer: boolean;
}

/**
 * Only the buyer and active vouchers (plus the connected viewer's own wallet,
 * if it isn't the seller) may receive a top-up. The Vouch contract, the
 * forwarder and the seller are never valid recipients.
 */
export function topUpRecipients(
  debt: Pick<Debt, "seller" | "buyer">,
  guarantees: Array<Pick<Guarantee, "voucher" | "status">>,
  viewer: string | null,
): TopUpRecipient[] {
  const recipients: TopUpRecipient[] = [];
  const seen = new Set<string>();
  const add = (
    address: string,
    kind: TopUpRecipient["kind"],
    label: string,
  ) => {
    if (seen.has(address)) return;
    if (!StrKey.isValidEd25519PublicKey(address)) return;
    if (address === debt.seller) return;
    seen.add(address);
    recipients.push({ address, kind, label, isViewer: viewer === address });
  };

  add(debt.buyer, "buyer", "Buyer's Stellar account");
  let voucherIndex = 0;
  for (const guarantee of guarantees) {
    if (guarantee.status !== "Active") continue;
    voucherIndex += 1;
    add(
      guarantee.voucher,
      "voucher",
      `Voucher ${voucherIndex}'s Stellar account`,
    );
  }
  if (viewer && StrKey.isValidEd25519PublicKey(viewer) && viewer !== debt.seller) {
    add(viewer, "self", "My connected Stellar wallet (to pay or vouch)");
  }
  return recipients;
}

export function defaultTopUpRecipient(
  recipients: TopUpRecipient[],
): TopUpRecipient | null {
  return (
    recipients.find((recipient) => recipient.isViewer) ??
    recipients.find((recipient) => recipient.kind === "self") ??
    recipients.find((recipient) => recipient.kind === "buyer") ??
    recipients[0] ??
    null
  );
}

/** The connected viewer cannot top up a debt where they are the seller. */
export function canShowTopUp(
  debt: Pick<Debt, "seller" | "buyer" | "status" | "balance">,
  viewer: string | null,
): boolean {
  if (debt.status !== "Pending" && debt.status !== "Accepted") return false;
  if (debt.balance <= 0n) return false;
  if (viewer !== null && viewer === debt.seller) return false;
  return true;
}

/** Explains why a recipient's Stellar account isn't ready, or null if it is. */
export function recipientAccountProblem(info: {
  funded: boolean;
  hasTrustline: boolean;
}): string | null {
  if (!info.funded) {
    return "This Stellar account is not funded on testnet yet. It needs testnet XLM and a USDC trustline before USDC can arrive.";
  }
  if (!info.hasTrustline) {
    return "This Stellar account has no USDC trustline yet. Add a USDC trustline from that wallet before topping up, or the Stellar mint will fail.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// EVM ABI + burn/approve calldata
// ---------------------------------------------------------------------------

export const tokenMessengerV2Abi = [
  {
    type: "function",
    name: "depositForBurnWithHook",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "destinationDomain", type: "uint32" },
      { name: "mintRecipient", type: "bytes32" },
      { name: "burnToken", type: "address" },
      { name: "destinationCaller", type: "bytes32" },
      { name: "maxFee", type: "uint256" },
      { name: "minFinalityThreshold", type: "uint32" },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

export interface EvmCallRequest {
  to: EvmAddress;
  data: Hex;
  value: "0x0";
}

export interface BurnArgs {
  amount: bigint;
  destinationDomain: number;
  mintRecipient: EvmAddress;
  burnToken: EvmAddress;
  destinationCaller: EvmAddress;
  maxFee: bigint;
  minFinalityThreshold: number;
  hookData: EvmAddress;
}

export interface BuiltBurnRequest {
  chain: CctpChainConfig;
  request: EvmCallRequest;
  args: BurnArgs;
  forwarderBytes32: EvmAddress;
  hookData: EvmAddress;
  recipient: string;
}

/**
 * Builds the single `depositForBurnWithHook` call to Circle's TokenMessengerV2.
 * This function is the last line of defense for the fund-loss invariant:
 *   mintRecipient === destinationCaller === CctpForwarder bytes32
 * and hookData decodes back to the exact G-account recipient.
 */
export function buildBurnRequest(input: {
  chain: CctpChainConfig;
  recipient: string;
  amount6: bigint;
  maxFee6: bigint;
  minFinalityThreshold?: number;
}): BuiltBurnRequest {
  const { chain, recipient, amount6, maxFee6 } = input;
  const minFinalityThreshold =
    input.minFinalityThreshold ?? FAST_FINALITY_THRESHOLD;

  if (!isValidEvmAddress(chain.usdc) || !isValidEvmAddress(chain.tokenMessenger)) {
    throw new Error("CCTP chain configuration has invalid contract addresses.");
  }
  if (!StrKey.isValidEd25519PublicKey(recipient)) {
    throw new Error("The top-up recipient must be a valid Stellar G account.");
  }
  if (amount6 <= 0n) throw new Error("Top-up amount must be greater than zero.");
  if (maxFee6 < 0n) throw new Error("maxFee cannot be negative.");
  if (maxFee6 > amount6) throw new Error("maxFee cannot exceed the burned amount.");
  if (
    minFinalityThreshold !== FAST_FINALITY_THRESHOLD &&
    minFinalityThreshold !== STANDARD_FINALITY_THRESHOLD
  ) {
    throw new Error("Unsupported finality threshold.");
  }

  const forwarderBytes32 = stellarContractToBytes32(STELLAR_CCTP.forwarderId);
  if (!isHexBytes(forwarderBytes32) || forwarderBytes32.length !== 66) {
    throw new Error("CctpForwarder did not decode to 32 bytes.");
  }
  const hookData = encodeStellarForwarderHookData(recipient);
  if (decodeStellarForwarderHookData(hookData) !== recipient) {
    throw new Error("Hook data recipient check failed.");
  }

  const args: BurnArgs = {
    amount: amount6,
    destinationDomain: STELLAR_CCTP.domain,
    mintRecipient: forwarderBytes32,
    burnToken: chain.usdc,
    destinationCaller: forwarderBytes32,
    maxFee: maxFee6,
    minFinalityThreshold,
    hookData,
  };

  // Assert the invariant on the exact object handed to the ABI encoder.
  if (
    args.mintRecipient !== args.destinationCaller ||
    args.mintRecipient !== forwarderBytes32 ||
    args.destinationDomain !== 27 ||
    args.burnToken !== chain.usdc
  ) {
    throw new Error("Refusing to build a burn with an unsafe CCTP configuration.");
  }

  const data = encodeFunctionData({
    abi: tokenMessengerV2Abi,
    functionName: "depositForBurnWithHook",
    args: [
      args.amount,
      args.destinationDomain,
      args.mintRecipient,
      args.burnToken,
      args.destinationCaller,
      args.maxFee,
      args.minFinalityThreshold,
      args.hookData,
    ],
  });

  return {
    chain,
    request: { to: chain.tokenMessenger, data, value: "0x0" },
    args,
    forwarderBytes32,
    hookData,
    recipient,
  };
}

/** Exact-amount ERC-20 approval of TokenMessengerV2 as USDC spender. */
export function buildApproveRequest(
  chain: CctpChainConfig,
  amount6: bigint,
): EvmCallRequest {
  if (!isValidEvmAddress(chain.usdc) || !isValidEvmAddress(chain.tokenMessenger)) {
    throw new Error("CCTP chain configuration has invalid contract addresses.");
  }
  if (amount6 <= 0n) throw new Error("Approval amount must be greater than zero.");
  return {
    to: chain.usdc,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [chain.tokenMessenger, amount6],
    }),
    value: "0x0",
  };
}

export function evmTxUrl(chain: CctpChainConfig, hash: string): string {
  return `${chain.explorerBase}/tx/${hash}`;
}

// ---------------------------------------------------------------------------
// Iris fee + attestation API
// ---------------------------------------------------------------------------

export interface IrisFeeQuote {
  sourceDomain: number;
  destinationDomain: number;
  fastFeeBps: number;
  standardFeeBps: number | null;
}

async function readJsonResponse(response: Response, what: string): Promise<unknown> {
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(
      `${what} returned HTTP ${response.status}. Try again in a moment.`,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${what} returned an unreadable response.`);
  }
}

export async function fetchIrisFeeQuote(
  sourceDomain: number,
  destinationDomain: number,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<IrisFeeQuote> {
  let response: Response;
  try {
    response = await fetchImpl(
      `${IRIS_API_BASE}/v2/burn/USDC/fees/${sourceDomain}/${destinationDomain}`,
      { signal, headers: { Accept: "application/json" } },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(
      "Could not reach Circle's fee service. Check your connection and try again.",
    );
  }
  const raw = await readJsonResponse(response, "Circle's fee service");
  if (raw === null) {
    throw new Error("Circle's fee service did not find a fee for this route.");
  }
  const { fastFeeBps, standardFeeBps } = parseIrisFeeResponse(raw);
  return { sourceDomain, destinationDomain, fastFeeBps, standardFeeBps };
}

export type IrisMessageResult =
  | {
      status: "pending";
      reason: string;
      delayReason: string | null;
    }
  | {
      status: "complete";
      message: EvmAddress;
      attestation: EvmAddress;
      delayReason: string | null;
    };

/** Validates Iris's `/v2/messages` JSON. Only `complete` exposes bytes. */
export function parseIrisMessageResponse(raw: unknown): IrisMessageResult {
  if (raw === null || typeof raw !== "object") {
    throw new Error("Circle's attestation service returned an unexpected response.");
  }
  const body = raw as { messages?: unknown; error?: unknown };
  if (typeof body.error === "string" && body.error) {
    throw new Error(`Circle's attestation service error: ${body.error}`);
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return { status: "pending", reason: "not_indexed", delayReason: null };
  }
  const first = body.messages[0];
  if (first === null || typeof first !== "object") {
    throw new Error("Circle's attestation service returned an invalid message.");
  }
  const record = first as Record<string, unknown>;
  const status = typeof record.status === "string" ? record.status : null;
  if (!status) {
    throw new Error("Circle's attestation message has no status.");
  }
  const delayReason =
    typeof record.delayReason === "string" ? record.delayReason : null;
  if (status !== "complete") {
    return { status: "pending", reason: status, delayReason };
  }
  if (!isHexBytes(record.message) || !isHexBytes(record.attestation)) {
    throw new Error(
      "Circle reported the attestation as complete but its message or attestation bytes are missing.",
    );
  }
  return {
    status: "complete",
    message: record.message.toLowerCase() as EvmAddress,
    attestation: record.attestation.toLowerCase() as EvmAddress,
    delayReason,
  };
}

/**
 * Fetches the Iris attestation for one EVM burn. EVM hashes are lowercase
 * normalized; 404/empty means Circle hasn't indexed the burn yet.
 */
export async function fetchIrisMessage(
  sourceDomain: number,
  burnTxHash: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<IrisMessageResult> {
  if (!Number.isInteger(sourceDomain) || sourceDomain < 0) {
    throw new Error("Invalid CCTP source domain.");
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(burnTxHash)) {
    throw new Error("Invalid EVM burn transaction hash.");
  }
  const hash = burnTxHash.toLowerCase();
  let response: Response;
  try {
    response = await fetchImpl(
      `${IRIS_API_BASE}/v2/messages/${sourceDomain}?transactionHash=${hash}`,
      { signal, headers: { Accept: "application/json" } },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(
      "Could not reach Circle's attestation service. Check your connection and try again.",
    );
  }
  if (response.status === 404) {
    return { status: "pending", reason: "not_indexed", delayReason: null };
  }
  const raw = await readJsonResponse(response, "Circle's attestation service");
  return parseIrisMessageResponse(raw);
}

export function attestationWaitingText(reason: string): string {
  switch (reason) {
    case "not_indexed":
      return "Circle has not indexed the burn transaction yet.";
    case "pending_confirmations":
      return "Circle is waiting for the burn to reach the requested finality.";
    case "complete":
      return "Circle's attestation is ready.";
    default:
      return `Circle's status: ${reason.replace(/_/g, " ")}.`;
  }
}

// ---------------------------------------------------------------------------
// Pending top-up records persisted in localStorage
// ---------------------------------------------------------------------------

export const PENDING_TOPUP_STORAGE_KEY = "vouch.cctp.pending.v1";

export type PendingTopUpStage =
  | "burn_submitted"
  | "burn_confirmed"
  | "attested"
  | "minted";

export interface PendingTopUp {
  version: 1;
  debtId: string;
  chainKey: CctpChainKey;
  sourceDomain: number;
  recipient: string;
  amount6: string;
  maxFee6: string;
  feeBps: number;
  burnTxHash: EvmAddress;
  stage: PendingTopUpStage;
  message: EvmAddress | null;
  attestation: EvmAddress | null;
  mintTxHash: string | null;
  createdAt: number;
  updatedAt: number;
}

function isCanonicalUintString(value: unknown): value is string {
  return typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value);
}

export function parsePendingTopUp(raw: unknown): PendingTopUp | null {
  if (raw === null || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record.version !== 1) return null;
  if (!isCanonicalUintString(record.debtId)) return null;
  if (
    typeof record.chainKey !== "string" ||
    !Object.prototype.hasOwnProperty.call(CCTP_CHAINS, record.chainKey)
  ) {
    return null;
  }
  const chain = CCTP_CHAINS[record.chainKey as CctpChainKey];
  if (record.sourceDomain !== chain.domain) return null;
  if (
    typeof record.recipient !== "string" ||
    typeof record.burnTxHash !== "string" ||
    !/^0x[0-9a-fA-F]{64}$/.test(record.burnTxHash)
  ) {
    return null;
  }
  if (!StrKey.isValidEd25519PublicKey(record.recipient)) return null;
  if (!isCanonicalUintString(record.amount6) || BigInt(record.amount6) <= 0n) {
    return null;
  }
  if (!isCanonicalUintString(record.maxFee6)) return null;
  if (
    typeof record.feeBps !== "number" ||
    !Number.isFinite(record.feeBps) ||
    record.feeBps < 0 ||
    record.feeBps > 10_000
  ) {
    return null;
  }
  const stages: PendingTopUpStage[] = [
    "burn_submitted",
    "burn_confirmed",
    "attested",
    "minted",
  ];
  if (
    typeof record.stage !== "string" ||
    !stages.includes(record.stage as PendingTopUpStage)
  ) {
    return null;
  }
  const stage = record.stage as PendingTopUpStage;
  const messageOk = isHexBytes(record.message) || record.message === null;
  const attestationOk =
    isHexBytes(record.attestation) || record.attestation === null;
  if (!messageOk || !attestationOk) return null;
  if (
    (stage === "attested" || stage === "minted") &&
    (!isHexBytes(record.message) || !isHexBytes(record.attestation))
  ) {
    return null;
  }
  const mintOk =
    record.mintTxHash === null ||
    (typeof record.mintTxHash === "string" &&
      /^[0-9a-f]{64}$/.test(record.mintTxHash));
  if (!mintOk) return null;
  if (stage === "minted" && record.mintTxHash === null) return null;
  if (
    typeof record.createdAt !== "number" ||
    !Number.isFinite(record.createdAt) ||
    typeof record.updatedAt !== "number" ||
    !Number.isFinite(record.updatedAt)
  ) {
    return null;
  }
  return {
    version: 1,
    debtId: record.debtId,
    chainKey: chain.key,
    sourceDomain: chain.domain,
    recipient: record.recipient,
    amount6: record.amount6,
    maxFee6: record.maxFee6,
    feeBps: record.feeBps,
    burnTxHash: record.burnTxHash.toLowerCase() as EvmAddress,
    stage,
    message: isHexBytes(record.message)
      ? (record.message.toLowerCase() as EvmAddress)
      : null,
    attestation: isHexBytes(record.attestation)
      ? (record.attestation.toLowerCase() as EvmAddress)
      : null,
    mintTxHash: typeof record.mintTxHash === "string" ? record.mintTxHash : null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function storageOrNull(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Access to localStorage can throw in private/sandboxed contexts.
  }
  return null;
}

function readAllPending(storage: Storage | null): PendingTopUp[] {
  if (!storage) return [];
  let raw: string | null;
  try {
    raw = storage.getItem(PENDING_TOPUP_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const records: PendingTopUp[] = [];
  for (const item of parsed) {
    const record = parsePendingTopUp(item);
    if (record) records.push(record);
  }
  return records;
}

function writeAllPending(storage: Storage | null, records: PendingTopUp[]): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      PENDING_TOPUP_STORAGE_KEY,
      JSON.stringify(records.slice(0, 12)),
    );
    return true;
  } catch {
    return false;
  }
}

/** Pending top-ups for one debt, newest first. Invalid records are ignored. */
export function loadPendingTopUps(
  debtId: bigint,
  storage: Storage | null = storageOrNull(),
): PendingTopUp[] {
  return readAllPending(storage)
    .filter((record) => record.debtId === debtId.toString())
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function loadAllPendingTopUps(
  storage: Storage | null = storageOrNull(),
): PendingTopUp[] {
  return readAllPending(storage).sort((a, b) => b.createdAt - a.createdAt);
}

/** Inserts or replaces a pending top-up. Returns false if storage is unavailable. */
export function savePendingTopUp(
  record: PendingTopUp,
  storage: Storage | null = storageOrNull(),
): boolean {
  const valid = parsePendingTopUp(record);
  if (!valid) return false;
  const others = readAllPending(storage).filter(
    (item) => item.burnTxHash !== valid.burnTxHash,
  );
  return writeAllPending(storage, [valid, ...others]);
}

export function removePendingTopUp(
  burnTxHash: string,
  storage: Storage | null = storageOrNull(),
): boolean {
  const hash = burnTxHash.toLowerCase();
  const remaining = readAllPending(storage).filter(
    (item) => item.burnTxHash !== hash,
  );
  return writeAllPending(storage, remaining);
}
