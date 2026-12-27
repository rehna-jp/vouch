import type { ResourceState } from "../hooks/useResource";
import {
  NETWORK,
  buyerPaid,
  debtStatusLabel,
  formatDate,
  formatUsdExact,
  type LiveDebt,
} from "../lib/contract";
import { debtPath } from "../lib/routes";
import {
  AddressLink,
  GuaranteeProgress,
  StatusPill,
  VoucherSummary,
} from "./DebtBits";

/** Home-page live summary of a debt read straight from the contract. */
export function LiveDebtCard({
  debtId,
  state,
  onRetry,
}: {
  debtId: bigint;
  state: ResourceState<LiveDebt>;
  onRetry: () => void;
}) {
  if (state.kind === "loading") {
    return (
      <article className="card debt-card debt-loading" aria-busy="true">
        <div className="skeleton skeleton-title" />
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-block" />
        <p className="loading-text" role="status">
          Reading live debt #{debtId.toString()} from Stellar testnet…
        </p>
      </article>
    );
  }

  if (state.kind === "error") {
    return (
      <article className="card debt-card debt-error" role="alert">
        <p className="card-kicker">Live testnet read failed</p>
        <h3 className="error-title">We couldn&apos;t read the on-chain debt.</h3>
        <p className="error-copy">{state.message}</p>
        <button type="button" className="button button-primary" onClick={onRetry}>
          Try again
        </button>
      </article>
    );
  }

  const { debt, guarantees } = state.data;
  const paid = buyerPaid(debt);

  return (
    <article className="card debt-card" aria-labelledby="live-debt-title">
      <header className="debt-header">
        <div>
          <p className="card-kicker">Testnet debt #{debt.id.toString()}</p>
          <h3 id="live-debt-title" className="debt-amount">
            {formatUsdExact(debt.amount)}
            <span className="debt-amount-note"> owed</span>
          </h3>
          <p className="debt-due">
            Due {formatDate(debt.due)} · {debtStatusLabel(debt.status)}
          </p>
        </div>
        <StatusPill status={debt.status} />
      </header>

      <dl className="parties">
        <div className="party">
          <dt>Seller</dt>
          <dd>
            <AddressLink address={debt.seller} />
          </dd>
        </div>
        <div className="party">
          <dt>Buyer</dt>
          <dd>
            <AddressLink address={debt.buyer} />
          </dd>
        </div>
        <div className="party">
          <dt>Paid by buyer</dt>
          <dd>{formatUsdExact(paid)}</dd>
        </div>
      </dl>

      <GuaranteeProgress debt={debt} guarantees={guarantees} />
      <VoucherSummary guarantees={guarantees} />

      <footer className="debt-footer">
        <a className="button button-primary button-compact" href={debtPath(debt.id)}>
          Open debt #{debt.id.toString()} →
        </a>
        <div className="debt-links">
          <a
            className="text-link"
            href={`${NETWORK.explorer}/contract/${NETWORK.contractId}`}
            target="_blank"
            rel="noreferrer"
          >
            Contract ↗
          </a>
          {debt.id === BigInt(NETWORK.demoDebtId) ? (
            <a
              className="text-link"
              href={`${NETWORK.explorer}/tx/${NETWORK.claimTx}`}
              target="_blank"
              rel="noreferrer"
            >
              Claim transaction ↗
            </a>
          ) : null}
        </div>
      </footer>
    </article>
  );
}
