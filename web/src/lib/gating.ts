import type { AccountInfo } from "./account";

export interface WalletSnapshot {
  address: string | null;
  account: AccountInfo | null;
  accountLoading: boolean;
  accountError: string | null;
}

/**
 * Returns a short, user-facing reason why the connected wallet cannot sign
 * right now, or null when it is ready. `needsTrustline` is for actions that
 * move USDC (`pay`, `vouch`, `claim`); classic XLM-only actions such as
 * accepting a debt or recording cash do not need a USDC trustline.
 */
export function walletGate(
  snapshot: WalletSnapshot,
  options: { needsTrustline?: boolean } = {},
): string | null {
  const { address, account, accountLoading, accountError } = snapshot;
  if (!address) {
    return "Connect a Stellar testnet wallet first.";
  }
  if (!account) {
    if (accountError) {
      return "Could not check this wallet on testnet. Use Refresh in the wallet menu at the top right and try again.";
    }
    if (accountLoading) {
      return "Checking this wallet on testnet…";
    }
    return "Checking this wallet on testnet…";
  }
  if (!account.funded) {
    return "This wallet is not funded on testnet yet. Add testnet XLM with Friendbot from the notice above.";
  }
  if (options.needsTrustline && !account.hasTrustline) {
    return "Add a USDC trustline from the notice above first — this action moves USDC.";
  }
  return null;
}

/** Larger of two non-negative amounts (used for Max buttons and previews). */
export function minBigInt(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}
