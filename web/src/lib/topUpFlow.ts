import {
  CCTP_CHAINS,
  FAST_FINALITY_THRESHOLD,
  buildApproveRequest,
  buildBurnRequest,
  expectedReceived6,
  fetchIrisMessage,
  formatUsd6,
  maxFee6,
  parsePendingTopUp,
  protocolFee6,
  removePendingTopUp,
  savePendingTopUp,
  validateTopUpAmount,
  type CctpChainConfig,
  type EvmAddress,
  type PendingTopUp,
} from "./cctp";
import { messageOf } from "./errors";
import {
  describeEvmError,
  getEvmReceipt,
  readEvmAccountSnapshot,
  sendEvmTransaction,
  simulateEvmCall,
  waitForEvmReceipt,
  type Eip1193Provider,
  type EvmAccountSnapshot,
  type EvmReceiptStatus,
} from "./evmWallet";

/**
 * Flow-level failure (validation, approval, receipt, or storage) that may
 * carry real transaction hashes and/or a persisted pending record so the UI
 * can link to what actually happened instead of losing track of a burn.
 */
export class TopUpFlowError extends Error {
  readonly detail?: string;
  readonly txHash?: EvmAddress;
  readonly burnTxHash?: EvmAddress;
  readonly record?: PendingTopUp;

  constructor(
    message: string,
    options: {
      detail?: string;
      txHash?: EvmAddress;
      burnTxHash?: EvmAddress;
      record?: PendingTopUp;
    } = {},
  ) {
    super(message);
    this.name = "TopUpFlowError";
    this.detail = options.detail;
    this.txHash = options.txHash;
    this.burnTxHash = options.burnTxHash;
    this.record = options.record;
  }
}

export type TopUpBurnProgress =
  | { phase: "checking" }
  | { phase: "approving" }
  | { phase: "approval_wait"; txHash: EvmAddress }
  | { phase: "burn_simulating" }
  | { phase: "burn_signing" }
  | { phase: "burn_submitted"; record: PendingTopUp; persisted: boolean }
  | { phase: "burn_waiting"; record: PendingTopUp }
  | { phase: "burn_confirmed"; record: PendingTopUp }
  | { phase: "attestation_checking"; record: PendingTopUp }
  | {
      phase: "attestation_pending";
      record: PendingTopUp;
      reason: string;
      delayReason: string | null;
    }
  | { phase: "attested"; record: PendingTopUp };

export interface ExecuteTopUpBurnInput {
  debtId: bigint;
  chain: CctpChainConfig;
  recipient: string;
  amount6: bigint;
  feeBps: number;
  owner: EvmAddress;
  provider: Eip1193Provider;
  signal?: AbortSignal;
  onProgress?: (progress: TopUpBurnProgress) => void;
  /** Test seams; the app uses the exported real implementations. */
  readSnapshot?: typeof readEvmAccountSnapshot;
  simulate?: typeof simulateEvmCall;
  send?: typeof sendEvmTransaction;
  waitReceipt?: typeof waitForEvmReceipt;
  fetchMessage?: typeof fetchIrisMessage;
  save?: typeof savePendingTopUp;
  now?: () => number;
  approveReceiptTimeoutMs?: number;
  burnReceiptTimeoutMs?: number;
  pollMs?: number;
}

export type ExecuteTopUpBurnResult =
  | { status: "waiting_receipt"; record: PendingTopUp; persisted: boolean }
  | {
      status: "waiting_attestation";
      record: PendingTopUp;
      persisted: boolean;
      reason: string;
      delayReason: string | null;
      error?: string;
    }
  | { status: "attested"; record: PendingTopUp; persisted: boolean };

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
}

/**
 * Full EVM side of a top-up: verify amount/recipient/fee, approve the exact
 * USDC amount only when allowance is insufficient, simulate, ask the wallet
 * to burn, persist the real burn hash immediately, wait for the receipt, then
 * check Circle's attestation once.
 *
 * Fund-loss invariant: buildBurnRequest runs before any wallet prompt and
 * enforces `mintRecipient === destinationCaller === CctpForwarder bytes32`
 * with the selected G account encoded in hook data.
 */
export async function executeTopUpBurn(
  input: ExecuteTopUpBurnInput,
): Promise<ExecuteTopUpBurnResult> {
  const {
    debtId,
    chain,
    recipient,
    amount6,
    feeBps,
    owner,
    provider,
    signal,
    onProgress,
  } = input;
  const readSnapshot = input.readSnapshot ?? readEvmAccountSnapshot;
  const simulate = input.simulate ?? simulateEvmCall;
  const send = input.send ?? sendEvmTransaction;
  const waitReceipt = input.waitReceipt ?? waitForEvmReceipt;
  const fetchMessage = input.fetchMessage ?? fetchIrisMessage;
  const save = input.save ?? savePendingTopUp;
  const now = input.now ?? (() => Date.now());
  const approveTimeout = input.approveReceiptTimeoutMs ?? 150_000;
  const burnTimeout = input.burnReceiptTimeoutMs ?? 90_000;
  const pollMs = input.pollMs ?? 4_000;

  onProgress?.({ phase: "checking" });
  assertNotAborted(signal);

  let snapshot: EvmAccountSnapshot;
  try {
    snapshot = await readSnapshot(chain, owner);
  } catch (error) {
    throw describeEvmError(error);
  }

  const amountError = validateTopUpAmount(amount6, {
    balance6: snapshot.usdc6,
    sourceLabel: chain.label,
  });
  if (amountError) throw new TopUpFlowError(amountError);

  if (snapshot.nativeWei === 0n) {
    throw new TopUpFlowError(
      `This EVM account has 0 ${chain.nativeCurrency.symbol} for gas on ${chain.label}. Add testnet ${chain.nativeCurrency.symbol} before topping up.`,
    );
  }

  if (expectedReceived6(amount6, feeBps) <= 0n) {
    throw new TopUpFlowError(
      "Circle's fee would consume this whole amount. Enter a larger top-up.",
    );
  }

  const maxFee = maxFee6(amount6, feeBps);
  if (maxFee > amount6) {
    throw new TopUpFlowError(
      "Circle's maximum fee is larger than the amount. Enter a larger top-up.",
    );
  }

  // Build + validate the burn calldata before any approval or wallet prompt.
  let burnRequest: ReturnType<typeof buildBurnRequest>;
  try {
    burnRequest = buildBurnRequest({
      chain,
      recipient,
      amount6,
      maxFee6: maxFee,
      minFinalityThreshold: FAST_FINALITY_THRESHOLD,
    });
  } catch (error) {
    throw new TopUpFlowError(messageOf(error));
  }

  if (snapshot.allowance6 < amount6) {
    assertNotAborted(signal);
    const approveRequest = buildApproveRequest(chain, amount6);
    onProgress?.({ phase: "approving" });
    try {
      await simulate(chain, owner, approveRequest);
    } catch (error) {
      throw describeEvmError(error);
    }
    assertNotAborted(signal);
    let approvalHash: EvmAddress;
    try {
      approvalHash = await send(provider, owner, approveRequest);
    } catch (error) {
      throw describeEvmError(error);
    }
    onProgress?.({ phase: "approval_wait", txHash: approvalHash });
    const approvalReceipt = await waitReceipt(chain, approvalHash, {
      timeoutMs: approveTimeout,
      pollMs,
      signal,
    });
    if (approvalReceipt.status === "reverted") {
      throw new TopUpFlowError(
        `The USDC approval transaction reverted on ${chain.label}. Nothing was burned.`,
        { txHash: approvalHash },
      );
    }
    if (approvalReceipt.status === "pending") {
      throw new TopUpFlowError(
        `The USDC approval is still pending on ${chain.label}. Nothing was burned yet; wait for it to confirm, then try again.`,
        { txHash: approvalHash },
      );
    }
  }

  assertNotAborted(signal);
  onProgress?.({ phase: "burn_simulating" });
  try {
    await simulate(chain, owner, burnRequest.request);
  } catch (error) {
    throw describeEvmError(error);
  }
  assertNotAborted(signal);
  onProgress?.({ phase: "burn_signing" });

  // Real burn transaction hash from the wallet. Throws on rejection.
  let burnHash: EvmAddress;
  try {
    burnHash = await send(provider, owner, burnRequest.request);
  } catch (error) {
    throw describeEvmError(error);
  }

  const createdAt = now();
  let record: PendingTopUp = {
    version: 1,
    debtId: debtId.toString(),
    chainKey: chain.key,
    sourceDomain: chain.domain,
    recipient,
    amount6: amount6.toString(),
    maxFee6: maxFee.toString(),
    feeBps,
    burnTxHash: burnHash,
    stage: "burn_submitted",
    message: null,
    attestation: null,
    mintTxHash: null,
    createdAt,
    updatedAt: createdAt,
  };
  let persisted = save(record);
  onProgress?.({ phase: "burn_submitted", record, persisted });

  let burnReceipt: EvmReceiptStatus;
  try {
    burnReceipt = await waitReceipt(chain, burnHash, {
      timeoutMs: burnTimeout,
      pollMs,
      signal,
    });
  } catch (error) {
    if (signal?.aborted || error instanceof DOMException) throw error;
    const mapped = describeEvmError(error);
    throw new TopUpFlowError(
      `The burn transaction was submitted, but checking its receipt failed: ${mapped.message}`,
      {
        detail: mapped.detail ?? mapped.message,
        burnTxHash: burnHash,
        record,
      },
    );
  }

  if (burnReceipt.status === "reverted") {
    throw new TopUpFlowError(
      `The burn transaction reverted on ${chain.label}. No USDC was burned by it.`,
      { burnTxHash: burnHash, record },
    );
  }
  if (burnReceipt.status === "pending") {
    onProgress?.({ phase: "burn_waiting", record });
    return { status: "waiting_receipt", record, persisted };
  }

  record = { ...record, stage: "burn_confirmed", updatedAt: now() };
  persisted = save(record) && persisted;
  onProgress?.({ phase: "burn_confirmed", record });

  assertNotAborted(signal);
  onProgress?.({ phase: "attestation_checking", record });
  let iris;
  try {
    iris = await fetchMessage(chain.domain, burnHash, undefined, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      status: "waiting_attestation",
      record,
      persisted,
      reason: "error",
      delayReason: null,
      error: messageOf(error),
    };
  }

  if (iris.status === "pending") {
    onProgress?.({
      phase: "attestation_pending",
      record,
      reason: iris.reason,
      delayReason: iris.delayReason,
    });
    return {
      status: "waiting_attestation",
      record,
      persisted,
      reason: iris.reason,
      delayReason: iris.delayReason,
    };
  }

  record = {
    ...record,
    stage: "attested",
    message: iris.message,
    attestation: iris.attestation,
    updatedAt: now(),
  };
  persisted = save(record) && persisted;
  onProgress?.({ phase: "attested", record });
  return { status: "attested", record, persisted };
}

export interface RefreshPendingTopUpInput {
  record: PendingTopUp;
  chain: CctpChainConfig;
  signal?: AbortSignal;
  getReceipt?: typeof getEvmReceipt;
  fetchMessage?: typeof fetchIrisMessage;
  save?: typeof savePendingTopUp;
  now?: () => number;
}

export type RefreshPendingTopUpResult =
  | { status: "burn_pending"; record: PendingTopUp; persisted: boolean }
  | { status: "burn_reverted"; record: PendingTopUp; persisted: boolean }
  | {
      status: "attestation_pending";
      record: PendingTopUp;
      persisted: boolean;
      reason: string;
      delayReason: string | null;
    }
  | {
      status: "attestation_error";
      record: PendingTopUp;
      persisted: boolean;
      message: string;
    }
  | { status: "attested"; record: PendingTopUp; persisted: boolean }
  | { status: "minted"; record: PendingTopUp; persisted: boolean };

/**
 * Advances one stored pending top-up as far as possible without signing:
 * checks the Sepolia receipt, then Circle's Iris attestation once. Never
 * invents bytes: `attested` only when Circle returned valid hex message and
 * attestation bytes.
 */
export async function refreshPendingTopUp(
  input: RefreshPendingTopUpInput,
): Promise<RefreshPendingTopUpResult> {
  const getReceipt = input.getReceipt ?? getEvmReceipt;
  const fetchMessage = input.fetchMessage ?? fetchIrisMessage;
  const save = input.save ?? savePendingTopUp;
  const now = input.now ?? (() => Date.now());
  let record = input.record;
  let persisted = true;

  if (record.stage === "minted") {
    return { status: "minted", record, persisted };
  }
  if (record.stage === "attested") {
    return { status: "attested", record, persisted };
  }

  if (record.stage === "burn_submitted") {
    let receipt: EvmReceiptStatus;
    try {
      receipt = await getReceipt(input.chain, record.burnTxHash);
    } catch (error) {
      throw describeEvmError(error);
    }
    if (receipt.status === "pending") {
      return { status: "burn_pending", record, persisted };
    }
    if (receipt.status === "reverted") {
      return { status: "burn_reverted", record, persisted };
    }
    record = { ...record, stage: "burn_confirmed", updatedAt: now() };
    persisted = save(record);
  }

  assertNotAborted(input.signal);
  let iris;
  try {
    iris = await fetchMessage(
      record.sourceDomain,
      record.burnTxHash,
      undefined,
      input.signal,
    );
  } catch (error) {
    if (input.signal?.aborted) throw error;
    return {
      status: "attestation_error",
      record,
      persisted,
      message: messageOf(error),
    };
  }

  if (iris.status === "pending") {
    return {
      status: "attestation_pending",
      record,
      persisted,
      reason: iris.reason,
      delayReason: iris.delayReason,
    };
  }

  record = {
    ...record,
    stage: "attested",
    message: iris.message,
    attestation: iris.attestation,
    updatedAt: now(),
  };
  persisted = save(record) && persisted;
  return { status: "attested", record, persisted };
}

/**
 * Records a real Stellar mint transaction hash on a pending top-up after
 * `mintAndForward` confirms. Rejects invalid hashes and records that don't
 * already carry Circle's attested bytes.
 */
export function markPendingTopUpMinted(
  record: PendingTopUp,
  mintTxHash: string,
  options: { save?: typeof savePendingTopUp; now?: () => number } = {},
): { record: PendingTopUp; persisted: boolean } {
  if (record.stage !== "attested") {
    throw new Error("Only an attested top-up can be marked minted.");
  }
  if (!record.message || !record.attestation) {
    throw new Error("Circle's message and attestation bytes are required.");
  }
  if (!/^[0-9a-f]{64}$/.test(mintTxHash)) {
    throw new Error("Invalid Stellar mint transaction hash.");
  }
  const updated: PendingTopUp = {
    ...record,
    stage: "minted",
    mintTxHash,
    updatedAt: (options.now ?? Date.now)(),
  };
  const parsed = parsePendingTopUp(updated);
  if (!parsed) {
    throw new Error("The minted top-up record is invalid.");
  }
  const save = options.save ?? savePendingTopUp;
  const persisted = save(parsed);
  return { record: parsed, persisted };
}

/** Small helper used by the UI for fee previews. */
export function topUpFeePreview(
  amount6: bigint | null,
  feeBps: number | null,
): {
  fee6: bigint;
  maxFee6: bigint;
  receive6: bigint;
  feeLabel: string;
  receiveLabel: string;
} | null {
  if (amount6 === null || amount6 <= 0n || feeBps === null) return null;
  const fee6 = protocolFee6(amount6, feeBps);
  const maxFee = maxFee6(amount6, feeBps);
  const receive6 = expectedReceived6(amount6, feeBps);
  return {
    fee6,
    maxFee6: maxFee,
    receive6,
    feeLabel: formatUsd6(fee6),
    receiveLabel: formatUsd6(receive6),
  };
}

/** True when a pending record belongs to a chain still enabled in config. */
export function pendingRecordIsKnown(record: PendingTopUp): boolean {
  return CCTP_CHAINS[record.chainKey]?.domain === record.sourceDomain;
}

export { removePendingTopUp };
