import {
  backingPercent,
  debtStatusLabel,
  formatUsdExact,
  guaranteeStatusLabel,
  shortAddress,
  totalBacked,
  type Debt,
  type DebtStatus,
  type Guarantee,
} from "../lib/contract";
import { historyPath } from "../lib/routes";

export function statusClass(status: DebtStatus): string {
  return `status-${status.toLowerCase()}`;
}

export function StatusPill({ status }: { status: DebtStatus }) {
  return (
    <span className={`status-pill ${statusClass(status)}`}>
      {debtStatusLabel(status)}
    </span>
  );
}

/** Wallet address that links to that wallet's public history page. */
export function AddressLink({
  address,
  label,
}: {
  address: string;
  label?: string;
}) {
  return (
    <a className="address-link" href={historyPath(address)} title={address}>
      <code>{label ?? shortAddress(address)}</code>
    </a>
  );
}

function VoucherRow({
  guarantee,
  index,
  isViewer,
}: {
  guarantee: Guarantee;
  index: number;
  isViewer: boolean;
}) {
  const result =
    guarantee.status === "Claimed"
      ? `Lost ${formatUsdExact(guarantee.loss)} · returned ${formatUsdExact(guarantee.returned)}`
      : guarantee.status === "Refunded"
        ? `Returned in full (${formatUsdExact(guarantee.returned || guarantee.amount)})`
        : "At risk until paid in full";

  return (
    <li className={`voucher-row${isViewer ? " is-mine" : ""}`}>
      <div className="voucher-person">
        <span className="voucher-avatar" aria-hidden="true">
          {index + 1}
        </span>
        <div className="voucher-who">
          <AddressLink address={guarantee.voucher} />
          <span className={`mini-pill mini-${guarantee.status.toLowerCase()}`}>
            {guaranteeStatusLabel(guarantee.status)}
          </span>
          {isViewer ? <span className="you-tag">You</span> : null}
        </div>
      </div>
      <div className="voucher-amounts">
        <strong>
          {formatUsdExact(guarantee.amount)} <span>locked</span>
        </strong>
        <span className="voucher-result">{result}</span>
      </div>
    </li>
  );
}

export function VoucherList({
  guarantees,
  viewer,
}: {
  guarantees: Guarantee[];
  viewer?: string | null;
}) {
  if (guarantees.length === 0) {
    return (
      <p className="empty-vouchers">
        Nobody has vouched for this debt yet. Up to five friends can back it
        before the due time.
      </p>
    );
  }
  return (
    <ul className="voucher-list">
      {guarantees.map((guarantee, index) => (
        <VoucherRow
          key={guarantee.voucher}
          guarantee={guarantee}
          index={index}
          isViewer={Boolean(viewer && viewer === guarantee.voucher)}
        />
      ))}
    </ul>
  );
}

export function GuaranteeProgress({
  debt,
  guarantees,
}: {
  debt: Debt;
  guarantees: Guarantee[];
}) {
  const backed = totalBacked(guarantees);
  const percent = backingPercent(backed, debt.amount);
  const friendsLabel = `${guarantees.length} ${
    guarantees.length === 1 ? "friend" : "friends"
  }`;
  const progressLabel =
    guarantees.length === 0
      ? `${formatUsdExact(backed)} of ${formatUsdExact(debt.amount)} backed — no friends yet`
      : `${formatUsdExact(backed)} of ${formatUsdExact(debt.amount)} backed by ${friendsLabel}`;

  return (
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
          ? `Guarantee claim paid ${formatUsdExact(
              debt.guaranteeClaimedAmount,
            )} to the seller · remaining balance ${formatUsdExact(debt.balance)}`
          : debt.balance === 0n
            ? "Paid in full · remaining balance $0.00"
            : `Remaining balance ${formatUsdExact(debt.balance)}`}
        {debt.pendingCash > 0n
          ? ` · unconfirmed cash ${formatUsdExact(debt.pendingCash)} (not counted yet)`
          : ""}
      </p>
    </section>
  );
}

export function VoucherSummary({
  guarantees,
  viewer,
}: {
  guarantees: Guarantee[];
  viewer?: string | null;
}) {
  return (
    <div className="vouchers">
      <div className="vouchers-head">
        <h4>Friends behind it</h4>
        <span>
          {guarantees.length} of 5 {guarantees.length === 1 ? "slot used" : "slots used"}
        </span>
      </div>
      <VoucherList guarantees={guarantees} viewer={viewer} />
    </div>
  );
}
