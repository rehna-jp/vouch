import { useState, type ReactNode } from "react";
import { useAction } from "../hooks/useAction";
import { useWallet } from "../hooks/WalletProvider";
import { addUsdcTrustline, friendbotUrl } from "../lib/account";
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

function HeaderWallet() {
  const { address, connecting, connect } = useWallet();

  if (address) {
    return (
      <button
        type="button"
        className="wallet-chip"
        title={`${address} — open wallet status below`}
        onClick={() =>
          document
            .getElementById("wallet")
            ?.scrollIntoView({ block: "start" })
        }
      >
        <span className="wallet-chip-dot" aria-hidden="true" />
        {shortAddress(address)}
      </button>
    );
  }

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
            src="/vouch-mark.svg"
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

type BannerTone = "neutral" | "ready" | "warning" | "error";

/**
 * Global wallet status bar. Reads the real Horizon account: funded?,
 * USDC trustline?, USDC/XLM balance. Missing trustline is fixed with a
 * classic signed `changeTrust` transaction and a link to its real tx hash.
 */
export function WalletBanner() {
  const wallet = useWallet();
  const trustlineAction = useAction();
  const [refreshing, setRefreshing] = useState(false);
  const {
    address,
    connecting,
    connectError,
    dismissConnectError,
    connect,
    disconnect,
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

  let tone: BannerTone = "neutral";
  let body: ReactNode;

  if (!address) {
    body = (
      <div className="wallet-row">
        <div className="wallet-info">
          <span className="wallet-dot" aria-hidden="true" />
          <div>
            <strong>Read-only preview</strong>
            <p>
              Connect a Stellar testnet wallet to record a debt, accept, pay,
              vouch or claim. Nothing is signed without your approval in the
              wallet.
            </p>
          </div>
        </div>
        <div className="wallet-controls">
          <button
            type="button"
            className="button button-primary button-compact"
            onClick={() => void connect()}
            disabled={connecting}
          >
            {connecting ? "Opening wallet picker…" : "Connect wallet"}
          </button>
        </div>
      </div>
    );
  } else if (accountError) {
    tone = "error";
    body = (
      <div className="wallet-row">
        <div className="wallet-info">
          <span className="wallet-dot wallet-dot-error" aria-hidden="true" />
          <div>
            <strong>Couldn&apos;t check this wallet on testnet</strong>
            <p>{accountError}</p>
          </div>
        </div>
        <div className="wallet-controls">
          <button
            type="button"
            className="button button-primary button-compact"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
          >
            {refreshing ? "Checking…" : "Retry"}
          </button>
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void disconnect()}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  } else if (!account) {
    body = (
      <div className="wallet-row">
        <div className="wallet-info">
          <span className="spinner" aria-hidden="true" />
          <div>
            <strong>Checking wallet on testnet…</strong>
            <p>
              <code title={address}>{shortAddress(address)}</code> — reading
              XLM and USDC balances from Horizon.
            </p>
          </div>
        </div>
        <div className="wallet-controls">
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void disconnect()}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  } else if (!account.funded) {
    tone = "warning";
    body = (
      <div className="wallet-row">
        <div className="wallet-info">
          <span className="wallet-dot wallet-dot-warn" aria-hidden="true" />
          <div>
            <strong>This wallet isn&apos;t funded on testnet yet</strong>
            <p>
              <code title={address}>{shortAddress(address)}</code> needs free
              testnet XLM for network fees. Open Friendbot to fund it, then
              press Refresh.
            </p>
          </div>
        </div>
        <div className="wallet-controls">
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
            disabled={refreshing}
          >
            {refreshing ? "Checking…" : "Refresh"}
          </button>
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void disconnect()}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  } else if (!account.hasTrustline) {
    tone = "warning";
    body = (
      <div className="wallet-row">
        <div className="wallet-info">
          <span className="wallet-dot wallet-dot-warn" aria-hidden="true" />
          <div>
            <strong>Add a USDC trustline to use this wallet</strong>
            <p>
              <code title={address}>{shortAddress(address)}</code> has no USDC
              trustline yet, so it can&apos;t hold testnet USDC to pay, vouch or
              receive a claim. Adding one is a one-time classic Stellar
              transaction (small XLM fee). Accepting, rejecting and cash records
              work without it.
            </p>
          </div>
        </div>
        <div className="wallet-controls">
          <button
            type="button"
            className="button button-primary button-compact"
            onClick={() => void handleAddTrustline(address)}
            disabled={trustlineAction.pending}
          >
            {trustlineAction.pending ? "Adding trustline…" : "Add USDC trustline"}
          </button>
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void handleRefresh()}
            disabled={refreshing || trustlineAction.pending}
          >
            {refreshing ? "Checking…" : "Refresh"}
          </button>
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void disconnect()}
            disabled={trustlineAction.pending}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  } else {
    tone = "ready";
    body = (
      <div className="wallet-row">
        <div className="wallet-info">
          <span className="wallet-dot wallet-dot-ready" aria-hidden="true" />
          <div>
            <strong>Wallet ready on testnet</strong>
            <p>
              <code title={address}>{shortAddress(address)}</code> · USDC{" "}
              <strong>{formatUsdExact(account.usdcBalance)}</strong> · XLM{" "}
              {formatXlm(account.xlmBalance)}
            </p>
          </div>
        </div>
        <div className="wallet-controls">
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void handleRefresh()}
            disabled={refreshing || accountLoading}
          >
            {refreshing || accountLoading ? "Refreshing…" : "Refresh"}
          </button>
          <a
            className="button button-secondary button-compact"
            href={NETWORK.usdcFaucet}
            target="_blank"
            rel="noreferrer"
          >
            Get testnet USDC ↗
          </a>
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void disconnect()}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="container wallet-wrap">
      <section
        id="wallet"
        className={`wallet-banner wallet-${tone}`}
        aria-label="Wallet status"
      >
        {body}
        {connectError ? (
          <div className="inline-alert" role="alert">
            <span>{connectError}</span>
            <button
              type="button"
              className="text-button"
              onClick={dismissConnectError}
            >
              Dismiss
            </button>
          </div>
        ) : null}
        {address ? (
          <ActionFeedback
            feedback={trustlineAction.feedback}
            onDismiss={trustlineAction.reset}
            canDismiss={!trustlineAction.pending}
          />
        ) : null}
      </section>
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
            src="/vouch-mark.svg"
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
