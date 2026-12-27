import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createContext, useContext } from "react";
import { fetchAccountInfo, type AccountInfo } from "../lib/account";
import { messageOf } from "../lib/errors";
import type { WalletSigner } from "../lib/signer";
import {
  connectWallet,
  disconnectWallet,
  ensureWalletKit,
  getRememberedWallet,
  subscribeWalletEvents,
  walletSigner,
} from "../lib/wallet";

export interface WalletContextValue {
  address: string | null;
  connecting: boolean;
  connectError: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  dismissConnectError: () => void;
  account: AccountInfo | null;
  accountLoading: boolean;
  accountError: string | null;
  refreshAccount: () => Promise<AccountInfo | null>;
  signer: WalletSigner;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const addressRef = useRef<string | null>(null);
  addressRef.current = address;
  const accountRequest = useRef(0);

  const refreshAccount = useCallback(async (): Promise<AccountInfo | null> => {
    const current = addressRef.current;
    if (!current) {
      setAccount(null);
      setAccountError(null);
      setAccountLoading(false);
      return null;
    }
    const requestId = ++accountRequest.current;
    setAccountLoading(true);
    try {
      const info = await fetchAccountInfo(current);
      if (accountRequest.current === requestId) {
        setAccount(info);
        setAccountError(null);
        setAccountLoading(false);
      }
      return info;
    } catch (error) {
      if (accountRequest.current === requestId) {
        setAccount(null);
        setAccountError(messageOf(error));
        setAccountLoading(false);
      }
      return null;
    }
  }, []);

  // Restore a remembered wallet session and follow kit address/disconnect events.
  useEffect(() => {
    ensureWalletKit();
    let cancelled = false;

    getRememberedWallet()
      .then((remembered) => {
        if (!cancelled && remembered) {
          setAddress((previous) => previous ?? remembered);
        }
      })
      .catch(() => {
        // No remembered wallet; the user can still connect with the button.
      });

    const unsubscribe = subscribeWalletEvents((next) => {
      setAddress(next);
      if (next) setConnectError(null);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // Whenever the connected address changes, (re)load its testnet account info.
  useEffect(() => {
    accountRequest.current += 1;
    setAccount(null);
    setAccountError(null);
    if (!address) {
      setAccountLoading(false);
      return;
    }
    setAccountLoading(true);
    void refreshAccount();
  }, [address, refreshAccount]);

  const connect = useCallback(async () => {
    setConnecting(true);
    setConnectError(null);
    try {
      const next = await connectWallet();
      setAddress(next);
    } catch (error) {
      setConnectError(messageOf(error));
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    await disconnectWallet();
    accountRequest.current += 1;
    setAddress(null);
    setAccount(null);
    setAccountError(null);
    setAccountLoading(false);
    setConnectError(null);
  }, []);

  const dismissConnectError = useCallback(() => setConnectError(null), []);

  const value = useMemo<WalletContextValue>(
    () => ({
      address,
      connecting,
      connectError,
      connect,
      disconnect,
      dismissConnectError,
      account,
      accountLoading,
      accountError,
      refreshAccount,
      signer: walletSigner,
    }),
    [
      address,
      connecting,
      connectError,
      connect,
      disconnect,
      dismissConnectError,
      account,
      accountLoading,
      accountError,
      refreshAccount,
    ],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const value = useContext(WalletContext);
  if (!value) throw new Error("useWallet must be used inside WalletProvider");
  return value;
}
