import { useEffect, useRef, useState } from "react";
import { useAction } from "../hooks/useAction";
import { useWallet } from "../hooks/WalletProvider";
import { addUsdcTrustline, friendbotUrl } from "../lib/account";
import { copyText } from "../lib/clipboard";
import { NETWORK, formatUsdExact, shortAddress } from "../lib/contract";
import type { Route } from "../lib/routes";
import { ActionFeedback } from "./ActionFeedback";

function formatXlm(value: string): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return value;
  return numeric.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

type CopyState = "idle" | "copied" | "failed";

function CopyIcon() {
  return (
    <svg
      className="wallet-copy-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      className="wallet-copy-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function WalletAddress({ address }: { address: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const handleCopy = async () => {
    const copied = await copyText(address);
    setState(copied ? "copied" : "failed");
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2200);
  };

  const label =
    state === "copied"
      ? "Address copied"
      : state === "failed"
        ? "Copy address failed"
        : "Copy wallet address";

  return (
    <>
      <code className="wallet-menu-address" title={address}>
        {address}
      </code>
      <button
        type="button"
        className="wallet-copy-button"
        onClick={() => void handleCopy()}
        aria-label={label}
        title={label}
      >
        {state === "copied" ? <CheckIcon /> : <CopyIcon />}
      </button>
      <span className="sr-only" aria-live="polite">
        {state === "copied"
          ? "Address copied"
          : state === "failed"
            ? "Copy failed"
            : ""}
      </span>
    </>
  );
}

function HeaderWallet() {
  const {
    address,
    connecting,
    connect,
    disconnect,
    account,
    accountLoading,
    accountError,
    refreshAccount,
  } = useWallet();
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!address) setOpen(false);
  }, [address]);

  useEffect(() => {
    if (!open) return;
    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("click", onDocumentClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onDocumentClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAccount();
    } finally {
      setRefreshing(false);
    }
  };

  if (!address) {
    return (
      <button
        type="button"
        className="button button-primary button-compact"
        onClick={() => void connect()}
        disabled={connecting}
      >
        {connecting ? "Connecting…" : "Connect"}
      </button>
    );
  }

  return (
    <div className="wallet-menu" ref={menuRef}>
      <button
        ref={triggerRef}
        type="button"
        className="wallet-chip"
        title="Open wallet menu"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="wallet-menu"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="wallet-chip-dot" aria-hidden="true" />
        {shortAddress(address)}
      </button>
      {open ? (
        <div
          id="wallet-menu"
          className="wallet-dropdown"
          aria-label="Wallet menu"
        >
          <div className="wallet-menu-address-row">
            <WalletAddress address={address} />
          </div>
          <dl
            className="wallet-menu-balances"
            aria-label="Wallet balances"
            aria-busy={accountLoading || undefined}
          >
            <div className="wallet-menu-row">
              <dt>USDC</dt>
              <dd>
                {account
                  ? formatUsdExact(account.usdcBalance)
                  : accountError
                    ? "Unavailable"
                    : "Checking"}
              </dd>
            </div>
            <div className="wallet-menu-row">
              <dt>XLM</dt>
              <dd>
                {account
                  ? formatXlm(account.xlmBalance)
                  : accountError
                    ? "Unavailable"
                    : "Checking"}
              </dd>
            </div>
          </dl>
          <div className="wallet-menu-actions">
            <button
              type="button"
              className="wallet-menu-action"
              onClick={() => void handleRefresh()}
              disabled={refreshing || accountLoading}
            >
              {refreshing || accountLoading ? "Refreshing…" : "Refresh"}
            </button>
            <a
              className="wallet-menu-action"
              href={NETWORK.usdcFaucet}
              target="_blank"
              rel="noreferrer"
              onClick={() => setOpen(false)}
            >
              Get testnet USDC <span aria-hidden="true">↗</span>
            </a>
            <button
              type="button"
              className="wallet-menu-action wallet-menu-action-danger"
              onClick={() => {
                setOpen(false);
                void disconnect();
              }}
            >
              Disconnect
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function Header({ route }: { route: Route }) {
  const navItem = (name: "home" | "create" | "history"): { className: string; current?: "page" } => {
    const isActive = route.name === name;
    return {
      className: `nav-link${isActive ? " is-active" : ""}`,
      current: isActive ? "page" : undefined,
    };
  };

  return (
    <header className="site-header">
      <div className="container header-inner">
        <a className="brand" href="#/" aria-label="Vouch home">
          <img
            className="brand-mark"
            src={`${import.meta.env.BASE_URL}vouch-mark.svg`}
            alt=""
            width={38}
            height={38}
          />
          <span className="brand-name">Vouch</span>
        </a>
        <div className="header-actions">
          <span className="network-pill">
            <span className="network-dot" aria-hidden="true" />
            Testnet
          </span>
          <HeaderWallet />
        </div>
      </div>
      <nav className="container main-nav" aria-label="Primary">
        <a href="#/" {...navItem("home")}>
          Home
        </a>
        <a href="#/create" {...navItem("create")}>
          Record debt
        </a>
        <a href="#/history" {...navItem("history")}>
          History
        </a>
      </nav>
    </header>
  );
}

/**
 * Shows an inline notice only when the connected wallet needs attention:
 * funding, a USDC trustline, or an account/connection error. Ready wallets
 * render nothing here; their balances live in the header dropdown.
 */
export function WalletNotice() {
  const wallet = useWallet();
  const trustlineAction = useAction();
  const [refreshing, setRefreshing] = useState(false);
  const {
    address,
    connectError,
    dismissConnectError,
    account,
    accountLoading,
    accountError,
    refreshAccount,
    signer,
  } = wallet;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAccount();
    } finally {
      setRefreshing(false);
    }
  };

  const handleAddTrustline = async (walletAddress: string) => {
    await trustlineAction.run(
      "Add USDC trustline",
      (onProgress) => addUsdcTrustline(walletAddress, signer, onProgress),
      {
        successText: () =>
          "USDC trustline added. This wallet can now hold testnet USDC to pay, vouch or receive a claim.",
        onSuccess: async () => {
          // Horizon can trail the ledger by a moment; poll briefly until it shows the trustline.
          for (let attempt = 0; attempt < 6; attempt += 1) {
            const info = await refreshAccount();
            if (!info || info.hasTrustline) break;
            await new Promise((resolve) => window.setTimeout(resolve, 900));
          }
        },
      },
    );
  };

  if (!address) {
    if (!connectError) return null;
    return (
      <div className="container wallet-notice-wrap">
        <div className="wallet-notice wallet-notice-error" role="alert">
          <p className="wallet-notice-copy">{connectError}</p>
          <button
            type="button"
            className="text-button"
            onClick={dismissConnectError}
          >
            Dismiss
          </button>
        </div>
      </div>
    );
  }

  const needsFunds = Boolean(account && !account.funded);
  const needsTrustline = Boolean(
    account && account.funded && !account.hasTrustline,
  );
  const hasNotice = Boolean(
    connectError ||
      accountError ||
      needsFunds ||
      needsTrustline ||
      trustlineAction.feedback,
  );

  if (!hasNotice) return null;

  return (
    <div className="container wallet-notice-wrap">
      {connectError ? (
        <div className="wallet-notice wallet-notice-error" role="alert">
          <p className="wallet-notice-copy">{connectError}</p>
          <button
            type="button"
            className="text-button"
            onClick={dismissConnectError}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {accountError ? (
        <div className="wallet-notice wallet-notice-error" role="alert">
          <p className="wallet-notice-copy">
            <strong>Couldn&apos;t check this wallet on testnet.</strong>{" "}
            {accountError}
          </p>
          <div className="wallet-notice-actions">
            <button
              type="button"
              className="button button-primary button-compact"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
            >
              {refreshing ? "Checking…" : "Retry"}
            </button>
          </div>
        </div>
      ) : null}

      {needsFunds ? (
        <div className="wallet-notice wallet-notice-warning" role="status">
          <p className="wallet-notice-copy">
            <strong>This wallet isn&apos;t funded on testnet yet.</strong> It
            needs free testnet XLM for network fees. Open Friendbot to fund it,
            then refresh.
          </p>
          <div className="wallet-notice-actions">
            <a
              className="button button-primary button-compact"
              href={friendbotUrl(address)}
              target="_blank"
              rel="noreferrer"
            >
              Open Friendbot ↗
            </a>
            <button
              type="button"
              className="button button-secondary button-compact"
              onClick={() => void handleRefresh()}
              disabled={refreshing || accountLoading}
            >
              {refreshing ? "Checking…" : "Refresh"}
            </button>
          </div>
        </div>
      ) : null}

      {needsTrustline ? (
        <div className="wallet-notice wallet-notice-warning" role="status">
          <p className="wallet-notice-copy">
            <strong>Add a USDC trustline to use this wallet.</strong> It
            can&apos;t hold testnet USDC to pay, vouch or receive a claim until
            you add one (a one-time classic Stellar transaction with a small
            XLM fee). Accepting, rejecting and cash records work without it.
          </p>
          <div className="wallet-notice-actions">
            <button
              type="button"
              className="button button-primary button-compact"
              onClick={() => void handleAddTrustline(address)}
              disabled={trustlineAction.pending}
            >
              {trustlineAction.pending
                ? "Adding trustline…"
                : "Add USDC trustline"}
            </button>
          </div>
        </div>
      ) : null}

      {trustlineAction.feedback ? (
        <ActionFeedback
          feedback={trustlineAction.feedback}
          onDismiss={trustlineAction.reset}
          canDismiss={!trustlineAction.pending}
        />
      ) : null}
    </div>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div className="footer-brand">
          <img
            className="brand-mark"
            src={`${import.meta.env.BASE_URL}vouch-mark.svg`}
            alt=""
            width={32}
            height={32}
          />
          <span className="brand-name">Vouch</span>
        </div>
        <p className="footer-note">
          Testnet only. Contract state is read live from Stellar testnet over
          Soroban RPC; transactions are real testnet transactions with real
          explorer links. AI entry (Layer 3) and optional item/name notes run
          through the local server: notes are unauthenticated off-chain
          metadata, not on-chain and not verified by the contract. WhatsApp
          reminders open WhatsApp with ready-written text and send nothing until
          you press send. Cross-chain top-up (Layer 4) uses Circle CCTP from
          Ethereum Sepolia only; its config, live reads and expected-failure
          checks were verified, but a full funded burn to Stellar mint has not
          been completed end-to-end yet.
        </p>
        <div className="footer-links">
          <a
            className="text-link"
            href={`${NETWORK.explorer}/contract/${NETWORK.contractId}`}
            target="_blank"
            rel="noreferrer"
          >
            Contract ↗
          </a>
          <a
            className="text-link"
            href="https://github.com/rehna-jp/vouch"
            target="_blank"
            rel="noreferrer"
          >
            Source ↗
          </a>
          <a
            className="text-link"
            href="https://stellarwalletskit.dev"
            target="_blank"
            rel="noreferrer"
          >
            Stellar Wallets Kit ↗
          </a>
        </div>
      </div>
    </footer>
  );
}
