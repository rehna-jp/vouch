import { useState, type FormEvent } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { ShareLinkBox } from "../components/CopyButton";
import { AddressLink, StatusPill } from "../components/DebtBits";
import { useHistory } from "../hooks/useDebt";
import { useWallet } from "../hooks/WalletProvider";
import {
  buyerPaid,
  formatDateTime,
  formatUsdExact,
  shortAddress,
  type Debt,
} from "../lib/contract";
import { debtPath, historyPath, shareUrl } from "../lib/routes";

export function HistoryPage({ address }: { address?: string }) {
  return (
    <section className="container page-section narrow">
      {address === undefined ? (
        <HistoryLookup />
      ) : (
        <HistoryDetail key={address} address={address} />
      )}
    </section>
  );
}

function HistoryLookup() {
  const { address: connected, connecting, connect } = useWallet();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!StrKey.isValidEd25519PublicKey(trimmed)) {
      setError(
        "Enter a valid Stellar address: 56 characters, starting with G.",
      );
      return;
    }
    setError(null);
    window.location.hash = historyPath(trimmed);
  };

  return (
    <>
      <div className="page-head">
        <p className="kicker">Public record · Stellar testnet</p>
        <h1 className="page-title">Check a repayment history.</h1>
        <p className="page-lede">
          Look up any Stellar testnet wallet. A history page lists its accepted
          debts as a buyer, on-time and late payments, open debts and guarantee
          claims. Every page has a shareable link and needs no wallet to read.
        </p>
      </div>

      <form
        className="card action-card form-card lookup-card"
        onSubmit={handleSubmit}
        noValidate
      >
        <p className="card-kicker">Look up a wallet</p>
        <h2>Stellar address</h2>
        <div className="form-stack">
          <div className="field">
            <label className="field-label" htmlFor="history-address">
              Wallet address
            </label>
            <input
              id="history-address"
              className="input input-mono"
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="G…"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError(null);
              }}
              aria-describedby="history-address-hint"
            />
            <p id="history-address-hint" className="field-hint">
              The public key that starts with G and has 56 characters. This
              only reads public on-chain history; it never asks for a secret
              key.
            </p>
          </div>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="button-row">
            <button type="submit" className="button button-primary">
              View history
            </button>
          </div>
        </div>
      </form>

      <section
        className="card action-card connect-prompt lookup-shortcut"
        aria-labelledby="history-shortcut-title"
      >
        <p className="card-kicker">Your own wallet</p>
        <h2 id="history-shortcut-title">Check your history in one click</h2>
        {connected ? (
          <>
            <p>
              You are connected as <code title={connected}>{shortAddress(connected)}</code>.
              Seller debts appear from the moment they are recorded; buyer debts
              appear after you accept them.
            </p>
            <div className="button-row">
              <a
                className="button button-primary"
                href={historyPath(connected)}
              >
                View my history
              </a>
            </div>
          </>
        ) : (
          <>
            <p>
              Connect a Stellar testnet wallet to jump straight to its history
              page. Reading still works without a wallet.
            </p>
            <div className="button-row">
              <button
                type="button"
                className="button button-primary"
                onClick={() => void connect()}
                disabled={connecting}
              >
                {connecting ? "Opening wallet picker…" : "Connect wallet"}
              </button>
            </div>
          </>
        )}
      </section>

      <section
        className="card action-card history-rules"
        aria-labelledby="history-rules-title"
      >
        <p className="card-kicker">How to read it</p>
        <h2 id="history-rules-title">Honest counts</h2>
        <ul className="rule-list">
          <li>
            <strong>As buyer</strong> counts debts you accepted. Pending and
            rejected debts never enter your buyer history.
          </li>
          <li>
            <strong>Paid on time</strong> and <strong>paid late</strong> count
            full payments, whether paid in the app or confirmed as cash.
          </li>
          <li>
            <strong>Open</strong> means accepted and not yet settled by full
            payment or a full guarantee claim.
          </li>
          <li>
            <strong>Guarantee claims</strong> are counted separately. A claim
            pays the seller from the vouchers&apos; locked USDC and is never
            counted as a payment by the buyer.
          </li>
          <li>
            Debts are public on-chain. Names and item details are not stored
            anywhere yet.
          </li>
        </ul>
      </section>
    </>
  );
}

function HistoryDetail({ address }: { address: string }) {
  const { state, reload } = useHistory(address);
  const { address: connected } = useWallet();
  const shareLink = shareUrl(historyPath(address));

  if (state.kind === "loading") {
    return (
      <>
        <p className="history-back">
          <a className="text-link" href="#/history">
            ← Check another wallet
          </a>
        </p>
        <article className="card debt-card debt-loading" aria-busy="true">
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-block" />
          <p className="loading-text" role="status">
            Reading public history from Stellar testnet…
          </p>
        </article>
      </>
    );
  }

  if (state.kind === "error") {
    return (
      <>
        <p className="history-back">
          <a className="text-link" href="#/history">
            ← Check another wallet
          </a>
        </p>
        <article className="card debt-card debt-error" role="alert">
          <p className="card-kicker">History not available</p>
          <h1 className="error-title">We couldn&apos;t load this history.</h1>
          <p className="error-copy">{state.message}</p>
          <div className="button-row">
            <button
              type="button"
              className="button button-primary"
              onClick={reload}
            >
              Try again
            </button>
            <a className="button button-secondary" href="#/history">
              Check another wallet
            </a>
          </div>
        </article>
      </>
    );
  }

  const debts = state.data;
  const asBuyer = debts.filter((debt) => debt.buyer === address);
  const asSeller = debts.filter((debt) => debt.seller === address);
  const paidOnTime = asBuyer.filter(
    (debt) => debt.status === "PaidOnTime",
  ).length;
  const paidLate = asBuyer.filter((debt) => debt.status === "PaidLate").length;
  const openAsBuyer = asBuyer.filter(
    (debt) => debt.status === "Accepted",
  ).length;
  const claims = asBuyer.filter((debt) => debt.guaranteeClaimed).length;

  return (
    <>
      <p className="history-back">
        <a className="text-link" href="#/history">
          ← Check another wallet
        </a>
      </p>

      <header className="history-head">
        <div>
          <p className="kicker">Public repayment history · Stellar testnet</p>
          <h1 className="page-title">
            History for <code title={address}>{shortAddress(address)}</code>
          </h1>
          <p className="history-address">
            <code title={address}>{address}</code>
          </p>
          <p className="page-lede">
            Read live from the Vouch contract. No wallet needed. Every number
            below comes from on-chain debt records.
          </p>
        </div>
        <button
          type="button"
          className="button button-secondary button-compact"
          onClick={reload}
          disabled={state.refreshing}
        >
          {state.refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {debts.length === 0 ? (
        <section className="card action-card history-empty" aria-labelledby="history-empty-title">
          <p className="card-kicker">No records yet</p>
          <h2 id="history-empty-title">
            No Vouch history for {shortAddress(address)} yet
          </h2>
          <p>
            Nothing on-chain references this wallet. As a seller, a debt
            appears here as soon as it is recorded. As a buyer, a debt appears
            only after this wallet accepts it. If you expected to see
            something, check that you are looking at the right testnet address.
          </p>
        </section>
      ) : (
        <>
          <dl className="stat-grid" aria-label="History summary">
            <div>
              <dt>As buyer</dt>
              <dd>{asBuyer.length}</dd>
            </div>
            <div>
              <dt>Paid on time</dt>
              <dd>{paidOnTime}</dd>
            </div>
            <div>
              <dt>Paid late</dt>
              <dd>{paidLate}</dd>
            </div>
            <div>
              <dt>Open now</dt>
              <dd>{openAsBuyer}</dd>
            </div>
            <div>
              <dt>Guarantee claims</dt>
              <dd>{claims}</dd>
            </div>
            <div>
              <dt>As seller</dt>
              <dd>{asSeller.length}</dd>
            </div>
          </dl>
          <p className="fine-print history-summary-note">
            Counts are as buyer unless noted. A guarantee claim pays the seller
            from the vouchers&apos; locked USDC; it is not a payment by the
            buyer and is never added to paid totals.
          </p>

          <ul className="history-list" aria-label="Debts">
            {debts.map((debt) => (
              <HistoryItem key={debt.id.toString()} debt={debt} viewer={address} />
            ))}
          </ul>
        </>
      )}

      <section className="card action-card history-share" aria-labelledby="history-share-title">
        <p className="card-kicker">Share</p>
        <h2 id="history-share-title">Shareable history link</h2>
        <p>
          Send this link to another seller or friend. It opens the same
          read-only page and needs no wallet.
        </p>
        <ShareLinkBox url={shareLink} label="Public history link" />
        <div className="button-row">
          {connected && connected !== address ? (
            <a
              className="button button-secondary button-compact"
              href={historyPath(connected)}
            >
              View my history
            </a>
          ) : null}
          <a className="button button-secondary button-compact" href="#/history">
            Check another wallet
          </a>
        </div>
      </section>
    </>
  );
}

function HistoryItem({ debt, viewer }: { debt: Debt; viewer: string }) {
  const isBuyer = debt.buyer === viewer;
  const counterparty = isBuyer ? debt.seller : debt.buyer;
  const paid = buyerPaid(debt);

  return (
    <li className="card history-item">
      <div className="history-item-top">
        <div>
          <p className="card-kicker">
            Debt #{debt.id.toString()} · {isBuyer ? "as buyer" : "as seller"}
          </p>
          <h3 className="history-amount">
            {formatUsdExact(debt.amount)} <span>owed</span>
          </h3>
          <p className="history-meta">
            Due {formatDateTime(debt.due)}
            {debt.settledAt > 0n
              ? ` · settled ${formatDateTime(debt.settledAt)}`
              : ""}
          </p>
        </div>
        <StatusPill status={debt.status} />
      </div>

      <dl className="facts-grid compact-facts">
        <div>
          <dt>Paid by buyer</dt>
          <dd>{formatUsdExact(paid)}</dd>
        </div>
        <div>
          <dt>Remaining balance</dt>
          <dd>{formatUsdExact(debt.balance)}</dd>
        </div>
        <div>
          <dt>{isBuyer ? "Seller" : "Buyer"}</dt>
          <dd>
            <AddressLink address={counterparty} />
          </dd>
        </div>
      </dl>

      {debt.guaranteeClaimed ? (
        <p className="claim-note">
          Guarantee claim: {formatUsdExact(debt.guaranteeClaimedAmount)} paid to
          the seller from the vouchers&apos; locked USDC — not a buyer payment.
        </p>
      ) : null}
      {debt.pendingCash > 0n ? (
        <p className="pending-note">
          Unconfirmed cash {formatUsdExact(debt.pendingCash)} is recorded but
          does not count yet.
        </p>
      ) : null}

      <div className="button-row">
        <a
          className="button button-secondary button-compact"
          href={debtPath(debt.id)}
        >
          Open debt #{debt.id.toString()} →
        </a>
      </div>
    </li>
  );
}
