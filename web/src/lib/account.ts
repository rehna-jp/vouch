import {
  Asset,
  BASE_FEE,
  Horizon,
  NotFoundError,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import type { ProgressFn, TxResult } from "./actions";
import { NETWORK, parseUsdcInput } from "./contract";
import { ActionError, describeWalletError, messageOf } from "./errors";
import type { WalletSigner } from "./signer";

export interface AccountInfo {
  funded: boolean;
  hasTrustline: boolean;
  usdcBalance: bigint;
  xlmBalance: string;
}

let horizonServer: Horizon.Server | null = null;

export function getHorizon(): Horizon.Server {
  if (!horizonServer) horizonServer = new Horizon.Server(NETWORK.horizonUrl);
  return horizonServer;
}

/**
 * Reads testnet account state from Horizon: funded?, USDC trustline?, USDC
 * balance (base units), XLM balance. An unfunded account is a normal result,
 * not an error.
 */
export async function fetchAccountInfo(address: string): Promise<AccountInfo> {
  try {
    const account = await getHorizon().loadAccount(address);
    let hasTrustline = false;
    let usdcBalance = 0n;
    let xlmBalance = "0";
    for (const balance of account.balances) {
      if (balance.asset_type === "native") {
        xlmBalance = balance.balance;
        continue;
      }
      if (
        "asset_code" in balance &&
        balance.asset_code === NETWORK.usdcCode &&
        "asset_issuer" in balance &&
        balance.asset_issuer === NETWORK.usdcIssuer
      ) {
        hasTrustline = true;
        usdcBalance = parseUsdcInput(balance.balance) ?? 0n;
      }
    }
    return { funded: true, hasTrustline, usdcBalance, xlmBalance };
  } catch (error) {
    if (error instanceof NotFoundError) {
      return { funded: false, hasTrustline: false, usdcBalance: 0n, xlmBalance: "0" };
    }
    throw new Error(describeHorizonError(error));
  }
}

export function friendbotUrl(address: string): string {
  return `${NETWORK.friendbot}/?addr=${encodeURIComponent(address)}`;
}

interface HorizonErrorShape {
  response?: {
    data?: {
      extras?: {
        result_codes?: {
          transaction?: string;
          operations?: string[];
        };
      };
      detail?: string;
      title?: string;
    };
  };
}

/** Turns Horizon result codes into a readable error message. */
export function describeHorizonError(error: unknown): string {
  const shaped = error as HorizonErrorShape;
  const data = shaped?.response?.data;
  const codes = data?.extras?.result_codes;
  const opCodes = codes?.operations ?? [];
  const tx = codes?.transaction;

  if (opCodes.includes("op_low_reserve")) {
    return "Not enough XLM for the USDC trustline reserve (Stellar reserves 1 XLM plus the fee). Add testnet XLM with Friendbot first.";
  }
  if (tx === "tx_insufficient_balance" || tx === "tx_insufficient_fee") {
    return "Not enough XLM to pay the network fee. Add testnet XLM with Friendbot and try again.";
  }
  if (tx === "tx_bad_seq") {
    return "Your account changed while the transaction was being prepared. Refresh and try again.";
  }
  if (tx === "tx_too_late" || tx === "tx_too_early") {
    return "The transaction expired before it was submitted. Please try again.";
  }
  if (opCodes.includes("op_already_exists")) {
    return "This wallet already has a USDC trustline.";
  }
  if (tx) {
    return `Stellar rejected the transaction (${[tx, ...opCodes].join(", ")}).`;
  }
  if (/failed to fetch|fetch failed|network|timeout|econn/i.test(messageOf(error))) {
    return "Could not reach Stellar testnet. Check your connection and try again.";
  }
  return data?.detail || data?.title || messageOf(error) || "Stellar rejected the transaction.";
}

/**
 * Adds a USDC trustline with a classic `changeTrust` transaction signed by the
 * connected wallet and submitted through Horizon. Returns the tx hash.
 */
export async function addUsdcTrustline(
  address: string,
  signTransaction: WalletSigner,
  onProgress?: ProgressFn,
): Promise<TxResult<null>> {
  onProgress?.({ stage: "preparing" });
  let account;
  try {
    account = await getHorizon().loadAccount(address);
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw new ActionError(
        "This account is not funded on testnet yet. Add testnet XLM with Friendbot first.",
      );
    }
    throw new ActionError(describeHorizonError(error));
  }

  const asset = new Asset(NETWORK.usdcCode, NETWORK.usdcIssuer);
  const transaction = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK.passphrase,
  })
    .addOperation(Operation.changeTrust({ asset }))
    .setTimeout(180)
    .build();

  onProgress?.({ stage: "signing" });
  let signedTxXdr: string;
  try {
    const signed = await signTransaction(transaction.toXdr(), {
      address,
      networkPassphrase: NETWORK.passphrase,
    });
    signedTxXdr = signed.signedTxXdr;
  } catch (error) {
    throw new ActionError(describeWalletError(error), {
      detail: messageOf(error),
    });
  }

  onProgress?.({ stage: "submitting" });
  try {
    const submitted = TransactionBuilder.fromXDR(
      signedTxXdr,
      NETWORK.passphrase,
    );
    const response = await getHorizon().submitTransaction(submitted);
    return { hash: response.hash, value: null };
  } catch (error) {
    throw new ActionError(describeHorizonError(error), {
      detail: messageOf(error),
    });
  }
}
