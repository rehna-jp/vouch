import type { MouseEvent, ReactNode } from "react";
import { LiveDebtCard } from "../components/LiveDebtCard";
import { useDebt } from "../hooks/useDebt";
import { NETWORK } from "../lib/contract";
import { debtPath } from "../lib/routes";

function scrollToSection(id: string) {
  const node = document.getElementById(id);
  if (!node) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  node.focus({ preventScroll: true });
}

/**
 * In-page jump link. Hash routing owns `window.location.hash`, so these
 * buttons scroll with JS and keep the real `#id` as the accessible href.
 */
function JumpLink({
  target,
  className,
  children,
}: {
  target: string;
  className: string;
  children: ReactNode;
}) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    scrollToSection(target);
  };
  return (
    <a className={className} href={`#${target}`} onClick={handleClick}>
      {children}
    </a>
  );
}

export function HomePage() {
  const debtId = BigInt(NETWORK.demoDebtId);
  const { state, reload } = useDebt(String(debtId));

  return (
    <>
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
            <a className="button button-primary" href="#/create">
              Record a debt
            </a>
            <JumpLink className="button button-secondary" target="live-debt">
              See the live testnet debt
            </JumpLink>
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
            <span className="hero-card-label">On Stellar testnet</span>
            <strong>USDC backing, settled on-chain</strong>
            <div className="hero-progress">
              <span />
            </div>
            <small>Record → accept → vouch → settle</small>
          </div>
          <div className="hero-chip hero-chip-top">Up to 5 friends</div>
          <div className="hero-chip hero-chip-bottom">Real tx links</div>
        </div>
      </section>

      <section
        id="live-debt"
        className="section container"
        aria-labelledby="live-title"
        tabIndex={-1}
      >
        <div className="section-heading">
          <p className="kicker">Live from testnet</p>
          <h2 id="live-title">Group guarantee, settled on-chain.</h2>
          <p>
            Debt #{debtId.toString()} was backed by three friends and claimed
            after the grace period. This card reads the real contract state;
            nothing here is mocked.
          </p>
        </div>

        <div className="live-grid">
          <LiveDebtCard debtId={debtId} state={state} onRetry={reload} />

          <aside
            className="side-stack"
            aria-label="How Vouch works and risk warning"
          >
            <section
              id="how-it-works"
              className="card steps-card"
              aria-labelledby="steps-title"
              tabIndex={-1}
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

            <section
              className="card warning-card"
              aria-labelledby="warning-title"
            >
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

      <section
        className="section container flow-section"
        aria-labelledby="flow-title"
      >
        <div className="section-heading compact">
          <p className="kicker">Try the full flow</p>
          <h2 id="flow-title">One judge, six wallets, every action.</h2>
          <p>
            Every action below is a real Stellar testnet transaction signed in
            your wallet, with a transaction link you can check. The demo debt is
            already settled; record a new one to walk the whole flow yourself.
          </p>
        </div>
        <div className="card flow-card">
          <ol className="steps">
            <li>
              <span className="step-num" aria-hidden="true">
                1
              </span>
              <div>
                <h3>Prepare test wallets</h3>
                <p>
                  Use separate testnet accounts for the seller, buyer and three
                  friends. The top-right wallet menu shows XLM and USDC
                  balances, and an inline notice can add a missing USDC
                  trustline. Fund XLM with Friendbot and get testnet USDC from
                  Circle&apos;s faucet.
                </p>
              </div>
            </li>
            <li>
              <span className="step-num" aria-hidden="true">
                2
              </span>
              <div>
                <h3>Seller records a debt</h3>
                <p>
                  Tick <strong>Demo mode</strong> on the record form for a
                  short {NETWORK.demoDueSeconds}-second due window, then share
                  the debt link with the buyer. A &ldquo;Demo timing&rdquo;
                  tag makes short due windows easy to spot.
                </p>
              </div>
            </li>
            <li>
              <span className="step-num" aria-hidden="true">
                3
              </span>
              <div>
                <h3>Buyer accepts, friends vouch</h3>
                <p>
                  On the debt page only the buyer sees accept and reject. Once
                  accepted, up to five other wallets can vouch with USDC before
                  the due time, each after ticking the risk warning.
                </p>
              </div>
            </li>
            <li>
              <span className="step-num" aria-hidden="true">
                4
              </span>
              <div>
                <h3>Buyer pays in parts or records cash</h3>
                <p>
                  On-chain payments move USDC straight to the seller. Cash
                  counts only after the seller confirms it; the buyer can cancel
                  unconfirmed cash and the seller can reject it.
                </p>
              </div>
            </li>
            <li>
              <span className="step-num" aria-hidden="true">
                5
              </span>
              <div>
                <h3>Settle: refund or claim</h3>
                <p>
                  Paying the full balance refunds every voucher. If the buyer
                  hasn&apos;t paid in full {NETWORK.gracePeriodSeconds} seconds
                  after the due time, the seller can claim the backing once.
                  Each voucher loses a proportional share; any remainder stays
                  owed by the buyer.
                </p>
              </div>
            </li>
            <li>
              <span className="step-num" aria-hidden="true">
                6
              </span>
              <div>
                <h3>Check public history</h3>
                <p>
                  Each wallet has a shareable history page listing accepted
                  debts, on-time and late payments, open debts and guarantee
                  claims. A claim is never counted as a buyer payment.
                </p>
              </div>
            </li>
          </ol>
          <div className="button-row flow-actions">
            <a className="button button-primary" href="#/create">
              Record a demo debt
            </a>
            <a className="button button-secondary" href="#/history">
              Check a wallet&apos;s history
            </a>
            <a className="button button-secondary" href={debtPath(debtId)}>
              Open settled debt #{debtId.toString()}
            </a>
          </div>
        </div>
      </section>

      <section
        className="section container principles-section"
        aria-labelledby="principles-title"
      >
        <div className="section-heading compact">
          <p className="kicker">Clear rules</p>
          <h2 id="principles-title">
            Small group. Exact math. Public record.
          </h2>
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
              On a claim, each voucher loses in proportion to what they locked.
              Leftover base units are handed out one at a time so the totals
              always match.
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
    </>
  );
}
