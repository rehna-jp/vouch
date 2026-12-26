import { useCallback, useEffect, useRef, useState } from "react";
import {
  NETWORK,
  backingPercent,
  debtStatusLabel,
  fetchLiveDebt,
  formatDate,
  formatUsd,
  formatUsdExact,
  guaranteeStatusLabel,
  shortAddress,
  type DebtStatus,
  type Guarantee,
  type LiveDebt,
} from "./lib/contract";

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: LiveDebt };

function useLiveDebt() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const controllerRef = useRef<AbortController | null>(null);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;

    fetchLiveDebt(NETWORK.demoDebtId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ kind: "ready", data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof Error ? error.message : "Could not reach testnet RPC.";
        setState({ kind: "error", message });
      });

    return () => controller.abort();
  }, [attempt]);

  return { state, retry };
}

function statusClass(status: DebtStatus): string {
  return `status-${status.toLowerCase()}`;
}

function VoucherRow({ guarantee, index }: { guarantee: Guarantee; index: number }) {
  const result =
    guarantee.status === "Claimed"
      ? `Lost ${formatUsdExact(guarantee.loss)} · returned ${formatUsdExact(guarantee.returned)}`
      : guarantee.status === "Refunded"
        ? "Returned in full"
        : "At risk until paid";

  return (
    <li className="voucher-row">
      <div className="voucher-person">
        <span className="voucher-avatar" aria-hidden="true">
          {index + 1}
        </span>
        <div className="voucher-who">
          <code title={guarantee.voucher}>{shortAddress(guarantee.voucher)}</code>
          <span className={`mini-pill mini-${guarantee.status.toLowerCase()}`}>
            {guaranteeStatusLabel(guarantee.status)}
          </span>
        </div>
      </div>
      <div className="voucher-amounts">
        <strong>
          {formatUsd(guarantee.amount)} <span>locked</span>
        </strong>
        <span className="voucher-result">{result}</span>
      </div>
    </li>
  );
}

function LiveDebtCard() {
  const { state, retry } = useLiveDebt();

  if (state.kind === "loading") {
    return (
      <article className="card debt-card debt-loading" aria-busy="true">
        <div className="skeleton skeleton-title" />
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-block" />
        <p className="loading-text" role="status">
          Reading live debt from Stellar testnet…
        </p>
      </article>
    );
  }

  if (state.kind === "error") {
    return (
      <article className="card debt-card debt-error" role="alert">
        <p className="card-kicker">Live testnet read failed</p>
        <h3 className="error-title">We couldn't read the on-chain debt.</h3>
        <p className="error-copy">{state.message}</p>
        <button type="button" className="button button-primary" onClick={retry}>
          Try again
        </button>
      </article>
    );
  }

  const { debt, guarantees } = state.data;
  const backing = guarantees.reduce((sum, item) => sum + item.amount, 0n);
  const percent = backingPercent(backing, debt.amount);
  const friendsLabel = `${guarantees.length} ${guarantees.length === 1 ? "friend" : "friends"}`;
  const progressLabel = `${formatUsd(backing)} of ${formatUsd(debt.amount)} backed by ${friendsLabel}`;

  return (
    <article className="card debt-card" aria-labelledby="debt-title">
      <header className="debt-header">
        <div>
          <p className="card-kicker">Testnet debt #{debt.id.toString()}</p>
          <h3 id="debt-title" className="debt-amount">
            {formatUsd(debt.amount)}
            <span className="debt-amount-note"> owed</span>
          </h3>
          <p className="debt-due">Due {formatDate(debt.due)}</p>
        </div>
        <span className={`status-pill ${statusClass(debt.status)}`}>
          {debtStatusLabel(debt.status)}
        </span>
      </header>

      <dl className="parties">
        <div className="party">
          <dt>Seller</dt>
          <dd>
            <code title={debt.seller}>{shortAddress(debt.seller)}</code>
          </dd>
        </div>
        <div className="party">
          <dt>Buyer</dt>
          <dd>
            <code title={debt.buyer}>{shortAddress(debt.buyer)}</code>
          </dd>
        </div>
        <div className="party">
          <dt>Paid so far</dt>
          <dd>{formatUsdExact(debt.amount - debt.balance)}</dd>
        </div>
      </dl>

      <section className="backing" aria-label="Group guarantee progress">
        <div className="backing-top">
          <div>
            <p className="label">Group backing</p>
            <p className="backing-summary">{progressLabel}</p>
          </div>
          <strong className="backing-percent">{Math.round(percent)}%</strong>
        </div>
        <div
          className="progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percent)}
          aria-valuetext={progressLabel}
        >
          <span className="progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <p className="backing-meta">
          {debt.guaranteeClaimed
            ? `Claim paid ${formatUsdExact(debt.guaranteeClaimedAmount)} to the seller · balance ${formatUsd(debt.balance)}`
            : `Remaining balance ${formatUsdExact(debt.balance)}`}
          {debt.pendingCash > 0n
            ? ` · unconfirmed cash ${formatUsdExact(debt.pendingCash)}`
            : ""}
        </p>
      </section>

      <section className="vouchers" aria-labelledby="vouchers-title">
        <div className="vouchers-head">
          <h4 id="vouchers-title">Friends behind it</h4>
          <span>
            {guarantees.length} of 5 slots {guarantees.length === 0 ? "used" : "backed"}
          </span>
        </div>
        {guarantees.length === 0 ? (
          <p className="empty-vouchers">Nobody has vouched for this debt yet.</p>
        ) : (
          <ul className="voucher-list">
            {guarantees.map((guarantee, index) => (
              <VoucherRow
                key={guarantee.voucher}
                guarantee={guarantee}
                index={index}
              />
            ))}
          </ul>
        )}
      </section>

      <footer className="debt-footer">
        <p className="read-note">Read live from the contract. No wallet needed.</p>
        <div className="debt-links">
          <a
            className="text-link"
            href={`${NETWORK.explorer}/contract/${NETWORK.contractId}`}
            target="_blank"
            rel="noreferrer"
          >
            Contract {shortAddress(NETWORK.contractId)} ↗
          </a>
          <a
            className="text-link"
            href={`${NETWORK.explorer}/tx/${NETWORK.claimTx}`}
            target="_blank"
            rel="noreferrer"
          >
            Claim transaction ↗
          </a>
        </div>
      </footer>
    </article>
  );
}

function App() {
  return (
    <div className="page" id="top">
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="site-header">
        <div className="container header-inner">
          <a className="brand" href="#top" aria-label="Vouch home">
            <img
              className="brand-mark"
              src="/vouch-mark.svg"
              alt=""
              width={40}
              height={40}
            />
            <span className="brand-name">Vouch</span>
          </a>
          <div className="header-actions">
            <span className="network-pill">
              <span className="network-dot" aria-hidden="true" />
              Testnet
            </span>
            <a className="header-link" href="#live-debt">
              Live debt
            </a>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="hero container" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow">Pay later, together</p>
            <h1 id="hero-title">A shared pay-later book you can vouch for.</h1>
            <p className="lede">
              Record a debt, confirm it, pay in parts, and build a repayment
              history another seller can check. Up to five friends can back each
              debt with USDC on Stellar.
            </p>
            <div className="hero-actions">
              <a className="button button-primary" href="#live-debt">
                See the live testnet debt
              </a>
              <a className="button button-secondary" href="#how-it-works">
                How vouching works
              </a>
            </div>
            <dl className="hero-facts">
              <div>
                <dt>Backing per debt</dt>
                <dd>Up to 5 friends</dd>
              </div>
              <div>
                <dt>Claim window</dt>
                <dd>After due + grace</dd>
              </div>
              <div>
                <dt>Network</dt>
                <dd>Stellar testnet</dd>
              </div>
            </dl>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-orbit hero-orbit-one" />
            <div className="hero-orbit hero-orbit-two" />
            <div className="hero-card hero-card-main">
              <span className="hero-card-label">Group backing</span>
              <strong>$3.00 of $5.00</strong>
              <div className="hero-progress">
                <span />
              </div>
              <small>3 friends · USDC locked</small>
            </div>
            <div className="hero-chip hero-chip-top">Vouch</div>
            <div className="hero-chip hero-chip-bottom">Paid in parts</div>
          </div>
        </section>

        <section id="live-debt" className="section container" aria-labelledby="live-title">
          <div className="section-heading">
            <p className="kicker">Live from testnet</p>
            <h2 id="live-title">Group guarantee, settled on-chain.</h2>
            <p>
              Debt #1 was backed by three friends and claimed after the grace
              period. This card reads the real contract state; nothing here is
              mocked.
            </p>
          </div>

          <div className="live-grid">
            <LiveDebtCard />

            <aside className="side-stack" aria-label="How Vouch works and risk warning">
              <section
                id="how-it-works"
                className="card steps-card"
                aria-labelledby="steps-title"
              >
                <p className="card-kicker">How it works</p>
                <h2 id="steps-title" className="side-title">
                  Built around trust, not IOUs.
                </h2>
                <ol className="steps">
                  <li>
                    <span className="step-num" aria-hidden="true">
                      1
                    </span>
                    <div>
                      <h3>Seller records the debt</h3>
                      <p>
                        Buyer, amount and due date go on-chain. Names and item
                        details stay off-chain.
                      </p>
                    </div>
                  </li>
                  <li>
                    <span className="step-num" aria-hidden="true">
                      2
                    </span>
                    <div>
                      <h3>Buyer accepts</h3>
                      <p>
                        Only then does the debt enter the buyer&apos;s public
                        repayment history.
                      </p>
                    </div>
                  </li>
                  <li>
                    <span className="step-num" aria-hidden="true">
                      3
                    </span>
                    <div>
                      <h3>Up to 5 friends vouch</h3>
                      <p>
                        Each locks USDC before the due date. Vouching again adds
                        to your own stake; a sixth friend is rejected.
                      </p>
                    </div>
                  </li>
                  <li>
                    <span className="step-num" aria-hidden="true">
                      4
                    </span>
                    <div>
                      <h3>Pay in parts, or claim after grace</h3>
                      <p>
                        Full payment refunds everyone. Otherwise vouchers share
                        the loss proportionally, rounded exactly in base units.
                      </p>
                    </div>
                  </li>
                </ol>
              </section>

              <section className="card warning-card" aria-labelledby="warning-title">
                <div className="warning-icon" aria-hidden="true">
                  !
                </div>
                <div>
                  <h2 id="warning-title" className="side-title">
                    Vouching can cost you money.
                  </h2>
                  <p>
                    If the buyer misses the due date and the grace period, the
                    seller can claim your locked USDC. You lose a proportional
                    share, and unconfirmed cash does not block the claim.
                  </p>
                </div>
              </section>
            </aside>
          </div>
        </section>

        <section className="section container principles-section" aria-labelledby="principles-title">
          <div className="section-heading compact">
            <p className="kicker">Clear rules</p>
            <h2 id="principles-title">Small group. Exact math. Public record.</h2>
          </div>
          <div className="principle-grid">
            <article className="card principle-card">
              <span className="principle-mark" aria-hidden="true" />
              <h3>Up to five friends</h3>
              <p>
                A debt can be backed by at most five distinct vouchers. Adding
                more increases your own amount instead of taking a new slot.
              </p>
            </article>
            <article className="card principle-card">
              <span className="principle-mark" aria-hidden="true" />
              <h3>Losses add up exactly</h3>
              <p>
                On a claim, each voucher loses in proportion to what they
                locked. Leftover base units are handed out one at a time so the
                totals always match.
              </p>
            </article>
            <article className="card principle-card">
              <span className="principle-mark" aria-hidden="true" />
              <h3>History stays honest</h3>
              <p>
                Paying in full returns every voucher&apos;s USDC. A claim is
                recorded as a guarantee, never as a payment from the buyer.
              </p>
            </article>
          </div>
        </section>
      </main>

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
            Read-only frontend preview on Stellar testnet. Wallet connection and
            on-chain actions are not wired up yet.
          </p>
          <div className="footer-links">
            <a
              className="text-link"
              href={`${NETWORK.explorer}/contract/${NETWORK.contractId}`}
              target="_blank"
              rel="noreferrer"
            >
              View contract ↗
            </a>
            <a
              className="text-link"
              href="https://github.com/rehna-jp/vouch"
              target="_blank"
              rel="noreferrer"
            >
              Source ↗
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
