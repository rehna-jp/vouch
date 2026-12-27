/** User-facing action failure with optional technical detail / tx hash. */
export class ActionError extends Error {
  readonly detail?: string;
  hash?: string;

  constructor(message: string, options: { detail?: string; hash?: string } = {}) {
    super(message);
    this.name = "ActionError";
    this.detail = options.detail;
    this.hash = options.hash;
  }
}

export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.message === "string") return record.message;
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

/**
 * Turns a Stellar Wallets Kit / browser wallet rejection into a short,
 * non-scary sentence. Wallet error codes vary by module, so this leans on the
 * message plus the kit's normalized errors.
 */
export function describeWalletError(error: unknown): string {
  const message = messageOf(error);
  if (
    /user (rejected|declined|cancell?ed)|rejected by user|declined by user|request (was )?(rejected|cancell?ed|denied)|user closed|modal closed|closed by user|permission denied|access denied|cancell?ed by/i.test(
      message,
    )
  ) {
    return "You cancelled the wallet request, or the wallet declined it. Nothing was sent.";
  }
  if (
    /not (installed|available|connected)|no wallet|select a wallet|wallet not found|no module/i.test(
      message,
    )
  ) {
    return "No wallet is available. Pick a Stellar wallet in the connection dialog first.";
  }
  if (/network|passphrase|wrong chain|mainnet/i.test(message)) {
    return "The wallet is on a different network. Switch it to Stellar testnet and try again.";
  }
  if (/unsupported|not supported/i.test(message)) {
    return "This wallet does not support transaction signing in this app. Try another Stellar wallet.";
  }
  return message
    ? `The wallet could not sign the transaction: ${message}`
    : "The wallet could not sign the transaction.";
}
