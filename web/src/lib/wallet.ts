import {
  KitEventType,
  Networks,
  StellarWalletsKit,
  SwkAppLightTheme,
  parseError,
} from "@stellar-wallets-kit/kit";
import { defaultModules } from "@stellar-wallets-kit/kit/modules/utils";
import { NETWORK } from "./contract";
import { describeWalletError, messageOf } from "./errors";
import type { WalletSigner } from "./signer";

let initialized = false;

/** Initializes the shared Stellar Wallets Kit facade once (browser only). */
export function ensureWalletKit(): void {
  if (initialized || typeof window === "undefined") return;
  StellarWalletsKit.init({
    modules: defaultModules(),
    network: Networks.TESTNET,
    theme: {
      ...SwkAppLightTheme,
      primary: "#0F5C46",
      "primary-hover": "#0A4433",
      "primary-foreground": "#FFFFFF",
      "focus-ring": "#BFE0D2",
      background: "#FFFFFF",
      "background-secondary": "#F4F8F6",
      foreground: "#10241D",
      "foreground-strong": "#10241D",
      "foreground-secondary": "#4B625B",
      border: "#D8E6E0",
      "font-family":
        'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    },
  });
  initialized = true;
}

function friendlyKitError(error: unknown): string {
  const parsed = parseError(error);
  const raw = parsed.message || messageOf(error);
  if (parsed.code === -4 || /reject|declin|cancel|closed/i.test(raw)) {
    return "You cancelled the wallet request, or the wallet declined it.";
  }
  return describeWalletError(new Error(raw));
}

/** Opens the Stellar Wallets Kit picker and returns the connected address. */
export async function connectWallet(): Promise<string> {
  ensureWalletKit();
  try {
    const { address } = await StellarWalletsKit.authModal();
    if (!address) {
      throw new Error(
        "No wallet address was returned. Pick a Stellar testnet wallet and try again.",
      );
    }
    return address;
  } catch (error) {
    const parsed = parseError(error);
    const raw = parsed.message || messageOf(error);
    if (parsed.code === -4 || /reject|declin|cancel|closed/i.test(raw)) {
      throw new Error(friendlyKitError(error));
    }
    if (/no address|empty/i.test(raw)) {
      throw new Error(
        "No wallet address was returned. Pick a Stellar testnet wallet and try again.",
      );
    }
    throw new Error(describeWalletError(new Error(raw)));
  }
}

export async function disconnectWallet(): Promise<void> {
  ensureWalletKit();
  try {
    await StellarWalletsKit.disconnect();
  } catch {
    // The local session is cleared even if a wallet module cannot disconnect.
  }
}

/** Reads the address currently remembered by the kit, if any. */
export async function getRememberedWallet(): Promise<string | null> {
  ensureWalletKit();
  try {
    const { address } = await StellarWalletsKit.getAddress();
    return address || null;
  } catch {
    return null;
  }
}

/** Subscribes to Stellar Wallets Kit address/disconnect events. */
export function subscribeWalletEvents(
  onChange: (address: string | null) => void,
): () => void {
  ensureWalletKit();
  const unsubscribeState = StellarWalletsKit.on(
    KitEventType.STATE_UPDATED,
    (event) => {
      onChange(event.payload.address ?? null);
    },
  );
  const unsubscribeDisconnect = StellarWalletsKit.on(
    KitEventType.DISCONNECT,
    () => onChange(null),
  );
  return () => {
    unsubscribeState();
    unsubscribeDisconnect();
  };
}

/** Wallet-backed signer passed to contract actions and classic transactions. */
export const walletSigner: WalletSigner = async (xdr, opts) => {
  ensureWalletKit();
  const result = await StellarWalletsKit.signTransaction(xdr, {
    networkPassphrase: opts.networkPassphrase ?? NETWORK.passphrase,
    address: opts.address,
  });
  if (!result?.signedTxXdr) {
    throw new Error("The wallet returned an empty signature.");
  }
  return { signedTxXdr: result.signedTxXdr };
};
