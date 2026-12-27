import { contract, StrKey } from "@stellar/stellar-sdk";
import {
  CONTRACT_ERROR_MESSAGES,
  NETWORK,
  formatUsdExact,
  getRpcServer,
  parseContractErrorCode,
  unwrapResult,
} from "./contract";
import { ActionError, describeWalletError, messageOf } from "./errors";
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

function mapActionError(error: unknown, actionName: string): ActionError {
  if (error instanceof ActionError) return error;
  const message = messageOf(error);
  const code = parseContractErrorCode(message);

  if (code !== null) {
    const mapped = CONTRACT_ERROR_MESSAGES[code];
    if (mapped) return new ActionError(mapped, { detail: message });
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
    /timed out|timeout|still ?pending|not found after|TransactionStillPending/i.test(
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
): Promise<TxResult<T>> {
  onProgress?.({ stage: "preparing" });

  let client: VouchClient;
  try {
    client = await contract.Client.from<VouchContract>({
      contractId: NETWORK.contractId,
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
    hash = sent.sendTransactionResponse?.hash ?? hash;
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
