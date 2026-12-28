import { contract, StrKey } from "@stellar/stellar-sdk";
import {
  CONTRACT_ERROR_MESSAGES,
  NETWORK,
  formatUsdExact,
  getRpcServer,
  parseContractErrorCode,
  parseDiagnosticContractErrorCode,
  unwrapResult,
} from "./contract";
import { ActionError, describeWalletError, messageOf } from "./errors";
import { STELLAR_CCTP, hexToBytes, isHexBytes } from "./cctp";
import type { WalletSigner } from "./signer";

export type ActionStage =
  | "preparing"
  | "simulating"
  | "signing"
  | "submitting"
  | "confirming";

export interface ActionProgress {
  stage: ActionStage;
  /** Present once the transaction is accepted by RPC for submission. */
  hash?: string;
}

export type ProgressFn = (progress: ActionProgress) => void;

export interface TxResult<T = null> {
  hash: string;
  value: T;
}

/**
 * Contract interface for the SDK's generated `contract.Client`. Argument names
 * must match the deployed contract spec exactly.
 */
interface VouchContract {
  create_debt(
    args: { seller: string; buyer: string; amount: bigint; due: bigint },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<bigint>>>;
  accept(
    args: { debt_id: bigint; buyer: string },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  reject(
    args: { debt_id: bigint; buyer: string },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  pay(
    args: { debt_id: bigint; buyer: string; amount: bigint },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  record_cash(
    args: { debt_id: bigint; buyer: string; amount: bigint },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  cancel_cash(
    args: { debt_id: bigint; buyer: string },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  confirm_cash(
    args: { debt_id: bigint; seller: string },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  reject_cash(
    args: { debt_id: bigint; seller: string },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  vouch(
    args: { debt_id: bigint; voucher: string; amount: bigint },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
  claim(
    args: { debt_id: bigint; seller: string },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
}

type VouchClient = contract.Client & VouchContract;

/** Stellar CctpForwarder `mint_and_forward(message, attestation)` surface. */
interface ForwarderContract {
  mint_and_forward(
    args: { message: Uint8Array; attestation: Uint8Array },
    opts?: contract.MethodOptions,
  ): Promise<contract.AssembledTransaction<contract.Ok<null>>>;
}

/** Verified error codes from the testnet forwarder and its CCTP dependencies. */
const FORWARDER_ERROR_MESSAGES: Record<number, string> = {
  6000: "Circle's attestation has an invalid length, so the Stellar forwarder rejected it.",
  6001: "Circle's attestation signatures are not in the required order, so the Stellar forwarder rejected it.",
  6002: "An attestation signer is not a current Circle attester for testnet.",
  6003: "Circle's attestation signature could not be recovered.",
  6004: "Circle's attestation does not meet the required signature threshold.",
  6013: "Circle's attestation contains an invalid recovery id.",
  6906: "The CCTP message's destinationCaller is not the Stellar forwarder, so the forwarder cannot submit it.",
  6908: "This Circle attestation was already used to mint on Stellar. It cannot be submitted twice; check the recipient's USDC history before retrying.",
  7105: "The Circle fee exceeded maxFee, so the transfer fell back or was rejected. Refresh the fee quote and try again.",
  7113: "The Circle fee is greater than or equal to the burn amount. Top up a larger amount.",
  7114: "The Circle fee exceeds the maxFee in the attestation.",
  7116: "The requested finality threshold is not supported for this route.",
  7118: "The burn amount was too small for Circle CCTP after fees.",
  7300: "The CCTP hook data is too short to contain a Stellar recipient. Nothing was minted.",
  7301: "The CCTP message was not addressed to the Stellar CctpForwarder. This app always sets the forwarder; if another tool made the burn, its recipient setup is wrong.",
  7302: "The CCTP hook data does not contain a valid Stellar recipient, so the forwarder rejected the mint.",
  7303: "The Stellar forwarder rejected the CCTP message format. Nothing was minted.",
  7304: "The Stellar forwarder does not support this CCTP message version.",
  7305: "The Stellar forwarder rejected the CCTP burn message format. Nothing was minted.",
  7306: "The Stellar forwarder does not support this CCTP burn message version.",
  7307: "The forward recipient in the CCTP hook data is invalid, so the forwarder rejected the mint.",
  7308: "The Stellar forwarder is missing its MessageTransmitter configuration.",
  7309: "The Stellar forwarder is missing its TokenMessengerMinter configuration.",
  7310: "The Stellar forwarder is missing its expected message version.",
  7311: "The Stellar forwarder is missing its expected burn message version.",
  7312: "The Stellar forwarder could not resolve the local USDC token.",
  7313: "The CCTP hook data version is not supported by the Stellar forwarder.",
  7314: "The forwarder did not mint any USDC (the amount may be zero after fees).",
};

function mapKnownContractError(
  code: number,
  actionName: string,
  detail: string,
): ActionError | null {
  if (actionName === "mint_and_forward") {
    const forwarderMapped = FORWARDER_ERROR_MESSAGES[code];
    if (forwarderMapped) return new ActionError(forwarderMapped, { detail });
    if (code >= 6000 && code <= 6013) {
      return new ActionError(
        `Circle's attestation was rejected by Stellar (error #${code}). Refresh Circle's status and try again; nothing was minted by this attempt.`,
        { detail },
      );
    }
  }
  const mapped = CONTRACT_ERROR_MESSAGES[code];
  if (mapped) return new ActionError(mapped, { detail });
  return null;
}

/**
 * Turns an on-chain failed transaction (status FAILED from RPC) into a clear
 * ActionError. Soroban keeps the real contract error in diagnostic events, so
 * mapping it here avoids surfacing the SDK's raw "reading 'type'" TypeError.
 */
export function describeOnChainFailure(
  actionName: string,
  hash: string,
  diagnosticEvents: unknown,
): ActionError {
  const code = parseDiagnosticContractErrorCode(diagnosticEvents);
  const detail =
    code !== null
      ? `Transaction ${hash} failed on-chain: Error(Contract, #${code})`
      : `Transaction ${hash} failed on-chain (status FAILED).`;
  const failure =
    (code !== null ? mapKnownContractError(code, actionName, detail) : null) ??
    (code !== null
      ? new ActionError(`The contract rejected this action (error #${code}).`, {
          detail,
        })
      : new ActionError(
          "The transaction failed on-chain, so its contract changes were rolled back. Only the XLM network fee was charged.",
          { detail },
        ));
  if (hash) failure.hash = hash;
  return failure;
}

function mapActionError(error: unknown, actionName: string): ActionError {
  if (error instanceof ActionError) return error;
  const message = messageOf(error);
  const code = parseContractErrorCode(message);

  if (code !== null) {
    const known = mapKnownContractError(code, actionName, message);
    if (known) return known;
    if (actionName === "pay" || actionName === "vouch" || actionName === "claim") {
      return new ActionError(
        "The USDC transfer failed. Check that this wallet has a USDC trustline and enough testnet USDC, then try again.",
        { detail: message },
      );
    }
    return new ActionError(
      `The contract rejected this action (error #${code}).`,
      { detail: message },
    );
  }

  if (
    /account not found|account does not exist|not funded|missing account|does not exist/i.test(
      message,
    )
  ) {
    return new ActionError(
      "This wallet is not funded on testnet yet. Add testnet XLM with Friendbot first.",
      { detail: message },
    );
  }
  if (
    /insufficient (balance|funds|fee)|txInsufficientBalance|tx_insufficient_(balance|fee)|balance is not sufficient/i.test(
      message,
    )
  ) {
    return new ActionError(
      "Not enough XLM to pay the network fee. Add testnet XLM with Friendbot and try again.",
      { detail: message },
    );
  }
  if (/expired|txTooLate|tx_too_late|tx_too_early/i.test(message)) {
    return new ActionError(
      "The transaction expired before it could be confirmed. Please try again.",
      { detail: message },
    );
  }
  if (
    /timed out|timeout|still ?pending|not found after|TransactionStillPending|waited \d+ seconds for transaction/i.test(
      message,
    )
  ) {
    return new ActionError(
      "The transaction was submitted, but confirmation is taking longer than expected. Check the transaction link before retrying.",
      { detail: message },
    );
  }
  if (
    /failed to fetch|fetch failed|networkerror|network error|econn|socket|load failed/i.test(
      message,
    )
  ) {
    return new ActionError(
      "Could not reach Stellar testnet RPC. Check your connection and try again.",
      { detail: message },
    );
  }
  if (/UserRejected|declined|rejected/i.test(message)) {
    return new ActionError(describeWalletError(error), { detail: message });
  }
  return new ActionError(`The action failed: ${message}`, { detail: message });
}

async function runAction<T>(
  actionName: string,
  address: string,
  signTransaction: WalletSigner,
  call: (client: VouchClient) => Promise<contract.AssembledTransaction<contract.Ok<T>>>,
  onProgress?: ProgressFn,
  contractId: string = NETWORK.contractId,
): Promise<TxResult<T>> {
  onProgress?.({ stage: "preparing" });

  let client: VouchClient;
  try {
    client = await contract.Client.from<VouchContract>({
      contractId,
      rpcUrl: NETWORK.rpcUrl,
      server: getRpcServer(),
      networkPassphrase: NETWORK.passphrase,
      publicKey: address,
      signTransaction: async (xdr, opts) => {
        onProgress?.({ stage: "signing" });
        try {
          const signed = await signTransaction(xdr, {
            address,
            networkPassphrase: opts?.networkPassphrase ?? NETWORK.passphrase,
          });
          onProgress?.({ stage: "submitting" });
          return { signedTxXdr: signed.signedTxXdr };
        } catch (error) {
          throw new ActionError(describeWalletError(error), {
            detail: messageOf(error),
          });
        }
      },
    });
  } catch (error) {
    throw mapActionError(error, actionName);
  }

  onProgress?.({ stage: "simulating" });
  let assembled: contract.AssembledTransaction<contract.Ok<T>>;
  try {
    assembled = await call(client);
  } catch (error) {
    throw mapActionError(error, actionName);
  }

  // Simulation is lazy in the SDK: reading `isReadCall` triggers it, and a
  // contract error surfaces here (before any wallet prompt or submission).
  let isReadCall: boolean;
  try {
    isReadCall = assembled.isReadCall;
  } catch (error) {
    throw mapActionError(error, actionName);
  }
  if (isReadCall) {
    throw new ActionError(
      "The network treated this as a read-only call, so nothing was submitted. Refresh and try again.",
    );
  }

  let hash = "";
  try {
    const sent = await assembled.signAndSend({
      watcher: {
        onSubmitted: (response) => {
          const submittedHash = response?.hash;
          if (submittedHash) {
            hash = submittedHash;
            onProgress?.({ stage: "confirming", hash: submittedHash });
          }
        },
      },
    });
    hash =
      sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? hash;
    // A failed transaction is returned by the SDK watcher with `status:
    // FAILED`. Reading `sent.result` in that case hits the SDK's undefined
    // `returnValue` and throws a TypeError ("reading 'type'") instead of the
    // contract error, so handle failure before touching the result.
    const txResponse = sent.getTransactionResponse;
    if (txResponse?.status === "FAILED") {
      throw describeOnChainFailure(
        actionName,
        hash,
        txResponse.diagnosticEventsXdr,
      );
    }
    return { hash, value: unwrapResult<T>(sent.result) };
  } catch (error) {
    const mapped = mapActionError(error, actionName);
    if (hash) mapped.hash = hash;
    throw mapped;
  }
}

export function createDebt(
  address: string,
  signTransaction: WalletSigner,
  input: { buyer: string; amount: bigint; due: bigint },
  onProgress?: ProgressFn,
): Promise<TxResult<bigint>> {
  return runAction<bigint>(
    "create_debt",
    address,
    signTransaction,
    (client) =>
      client.create_debt({
        seller: address,
        buyer: input.buyer,
        amount: input.amount,
        due: input.due,
      }),
    onProgress,
  );
}

export function acceptDebt(
  address: string,
  signTransaction: WalletSigner,
  debtId: bigint,
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "accept",
    address,
    signTransaction,
    (client) => client.accept({ debt_id: debtId, buyer: address }),
    onProgress,
  );
}

export function rejectDebt(
  address: string,
  signTransaction: WalletSigner,
  debtId: bigint,
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "reject",
    address,
    signTransaction,
    (client) => client.reject({ debt_id: debtId, buyer: address }),
    onProgress,
  );
}

export function payDebt(
  address: string,
  signTransaction: WalletSigner,
  input: { debtId: bigint; amount: bigint },
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "pay",
    address,
    signTransaction,
    (client) =>
      client.pay({
        debt_id: input.debtId,
        buyer: address,
        amount: input.amount,
      }),
    onProgress,
  );
}

export function recordCash(
  address: string,
  signTransaction: WalletSigner,
  input: { debtId: bigint; amount: bigint },
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "record_cash",
    address,
    signTransaction,
    (client) =>
      client.record_cash({
        debt_id: input.debtId,
        buyer: address,
        amount: input.amount,
      }),
    onProgress,
  );
}

export function cancelCash(
  address: string,
  signTransaction: WalletSigner,
  debtId: bigint,
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "cancel_cash",
    address,
    signTransaction,
    (client) => client.cancel_cash({ debt_id: debtId, buyer: address }),
    onProgress,
  );
}

export function confirmCash(
  address: string,
  signTransaction: WalletSigner,
  debtId: bigint,
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "confirm_cash",
    address,
    signTransaction,
    (client) => client.confirm_cash({ debt_id: debtId, seller: address }),
    onProgress,
  );
}

export function rejectCash(
  address: string,
  signTransaction: WalletSigner,
  debtId: bigint,
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "reject_cash",
    address,
    signTransaction,
    (client) => client.reject_cash({ debt_id: debtId, seller: address }),
    onProgress,
  );
}

export function vouchDebt(
  address: string,
  signTransaction: WalletSigner,
  input: { debtId: bigint; amount: bigint },
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "vouch",
    address,
    signTransaction,
    (client) =>
      client.vouch({
        debt_id: input.debtId,
        voucher: address,
        amount: input.amount,
      }),
    onProgress,
  );
}

export function claimGuarantee(
  address: string,
  signTransaction: WalletSigner,
  debtId: bigint,
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  return runAction<null>(
    "claim",
    address,
    signTransaction,
    (client) => client.claim({ debt_id: debtId, seller: address }),
    onProgress,
  );
}

/**
 * Submits Circle's raw `message` and `attestation` bytes to the Stellar
 * CctpForwarder. Permissionless: any connected Stellar wallet pays the
 * Soroban fee; USDC is minted and forwarded atomically to the G-account
 * encoded in the burn's hook data. The EVM burn must already be attested.
 */
export function mintAndForward(
  address: string,
  signTransaction: WalletSigner,
  input: { message: string; attestation: string },
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  if (!isHexBytes(input.message) || !isHexBytes(input.attestation)) {
    return Promise.reject(
      new ActionError(
        "Circle's message or attestation bytes are missing or invalid. Nothing was sent to Stellar.",
      ),
    );
  }
  let message: Uint8Array;
  let attestation: Uint8Array;
  try {
    message = hexToBytes(input.message);
    attestation = hexToBytes(input.attestation);
  } catch (error) {
    return Promise.reject(
      new ActionError(
        "Circle's message or attestation bytes are invalid. Nothing was sent to Stellar.",
        { detail: messageOf(error) },
      ),
    );
  }
  return runAction<null>(
    "mint_and_forward",
    address,
    signTransaction,
    (client) =>
      (client as unknown as ForwarderContract).mint_and_forward({
        message,
        attestation,
      }),
    onProgress,
    STELLAR_CCTP.forwarderId,
  );
}

/** Client-side validation for the create-debt form (mirrors contract rules). */
export function validateCreateDebt(input: {
  seller: string;
  buyer: string;
  amount: bigint | null;
  due: bigint;
  nowSeconds: number;
}): string | null {
  if (!StrKey.isValidEd25519PublicKey(input.buyer.trim())) {
    return "Enter a valid Stellar buyer address (starts with G, 56 characters).";
  }
  if (input.buyer.trim() === input.seller) {
    return "The buyer must be a different wallet from the seller.";
  }
  if (input.amount === null || input.amount <= 0n) {
    return "Enter an amount greater than 0 USDC (up to 7 decimals).";
  }
  if (input.due <= BigInt(Math.floor(input.nowSeconds))) {
    return "The due time must be in the future.";
  }
  return null;
}

/** Shared validation for pay / record-cash / vouch amounts. */
export function validatePositiveAmount(
  amount: bigint | null,
  max: bigint,
  maxLabel: string,
): string | null {
  if (amount === null || amount <= 0n) {
    return "Enter an amount greater than 0 USDC (up to 7 decimals).";
  }
  if (amount > max) {
    return `That is more than the ${formatUsdExact(max)} ${maxLabel}.`;
  }
  return null;
}
