import assert from "node:assert/strict";
import test from "node:test";
import type { Debt, Guarantee } from "./contract";
import { getViewerPermissions } from "./permissions";

const SELLER = "GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ";
const BUYER = "GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A";
const FRIEND = "GCZAXP5MU6QWMSH26ZGHNPPJ7CQ5L6W7XNIS26VHVMFLYX2U46LQHVOW";
const OTHER = "GDIATVLIKH3G2SBOVXAXFY2I5YTNWVLFSZXF7Z3FELO546TAY7UX2C3R";
const GRACE = 30;
const DUE = 1000n;

function debt(overrides: Partial<Debt> = {}): Debt {
  return {
    id: 7n,
    seller: SELLER,
    buyer: BUYER,
    amount: 50_000_000n,
    balance: 50_000_000n,
    pendingCash: 0n,
    guaranteeClaimed: false,
    guaranteeClaimedAmount: 0n,
    createdAt: 900n,
    acceptedAt: 910n,
    due: DUE,
    settledAt: 0n,
    status: "Accepted",
    payments: [],
    ...overrides,
  };
}

function guarantee(voucher: string, amount: bigint, overrides: Partial<Guarantee> = {}): Guarantee {
  return {
    debtId: 7n,
    voucher,
    amount,
    lockedAt: 920n,
    loss: 0n,
    returned: 0n,
    status: "Active",
    ...overrides,
  };
}

test("guest and unconnected viewers get no action buttons", () => {
  const perms = getViewerPermissions(debt(), [], null, 950, GRACE);
  assert.equal(perms.role, "guest");
  assert.deepEqual(perms.actions, []);
  assert.equal(perms.vouchBlocked, "guest");
});

test("pending debt: only the buyer can accept or reject; nobody can vouch yet", () => {
  const pending = debt({ status: "Pending" });
  assert.deepEqual(getViewerPermissions(pending, [], BUYER, 950, GRACE).actions, ["accept", "reject"]);
  assert.deepEqual(getViewerPermissions(pending, [], SELLER, 950, GRACE).actions, []);
  const visitor = getViewerPermissions(pending, [], FRIEND, 950, GRACE);
  assert.deepEqual(visitor.actions, []);
  assert.equal(visitor.vouchBlocked, "not-accepted");
  assert.equal(getViewerPermissions(pending, [], BUYER, 950, GRACE).vouchBlocked, "party");
});

test("accepted debt before due: buyer can pay and record cash; friends can vouch", () => {
  const accepted = debt();
  const buyer = getViewerPermissions(accepted, [], BUYER, 950, GRACE);
  assert.deepEqual(buyer.actions, ["pay", "record_cash"]);
  assert.equal(buyer.availableToPay, 50_000_000n);
  assert.equal(buyer.vouchBlocked, "party");

  const seller = getViewerPermissions(accepted, [], SELLER, 950, GRACE);
  assert.deepEqual(seller.actions, []);
  assert.equal(seller.vouchBlocked, "party");

  const visitor = getViewerPermissions(accepted, [], OTHER, 950, GRACE);
  assert.deepEqual(visitor.actions, ["vouch"]);
  assert.equal(visitor.role, "visitor");
  assert.equal(visitor.vouchBlocked, null);
  assert.equal(visitor.vouchCapacity, 50_000_000n);
  assert.equal(visitor.canAddNewVoucher, true);

  // At the exact due second the contract rejects vouching.
  assert.equal(getViewerPermissions(accepted, [], OTHER, 1000, GRACE).vouchBlocked, "after-due");
});

test("pending cash blocks overlapping on-chain payments and gives seller confirm/reject only", () => {
  const withCash = debt({ pendingCash: 20_000_000n });
  const buyer = getViewerPermissions(withCash, [], BUYER, 950, GRACE);
  assert.deepEqual(buyer.actions, ["pay", "record_cash", "cancel_cash"]);
  assert.equal(buyer.availableToPay, 30_000_000n);
  assert.equal(buyer.availableToRecordCash, 30_000_000n);

  const seller = getViewerPermissions(withCash, [], SELLER, 950, GRACE);
  assert.deepEqual(seller.actions, ["confirm_cash", "reject_cash"]);

  // Vouching capacity depends on the remaining balance, not pending cash.
  assert.equal(getViewerPermissions(withCash, [], OTHER, 950, GRACE).vouchCapacity, 50_000_000n);

  // When unconfirmed cash covers the whole balance, the buyer can only cancel it.
  const fullCash = debt({ pendingCash: 50_000_000n });
  const fullBuyer = getViewerPermissions(fullCash, [], BUYER, 950, GRACE);
  assert.deepEqual(fullBuyer.actions, ["cancel_cash"]);
  assert.equal(fullBuyer.availableToPay, 0n);
});

test("vouching rules: capacity uses remaining balance, 5 slots, existing vouchers can top up", () => {
  const partiallyPaid = debt({ balance: 30_000_000n });
  const four = [
    guarantee(OTHER, 5_000_000n),
    guarantee("GDUMMY1", 5_000_000n),
    guarantee("GDUMMY2", 5_000_000n),
    guarantee("GDUMMY3", 5_000_000n),
  ];
  const existing = getViewerPermissions(partiallyPaid, four, OTHER, 950, GRACE);
  assert.deepEqual(existing.actions, ["vouch"]);
  assert.equal(existing.vouchCapacity, 10_000_000n);
  assert.equal(existing.myVouch, 5_000_000n);
  assert.equal(existing.canAddNewVoucher, false);

  const fifth = getViewerPermissions(partiallyPaid, four, FRIEND, 950, GRACE);
  assert.deepEqual(fifth.actions, ["vouch"]);
  assert.equal(fifth.canAddNewVoucher, true);

  const five = [...four, guarantee(FRIEND, 5_000_000n)];
  const sixth = getViewerPermissions(partiallyPaid, five, "GNEWFRIEND", 950, GRACE);
  assert.deepEqual(sixth.actions, []);
  assert.equal(sixth.vouchBlocked, "slots");

  const stillExisting = getViewerPermissions(partiallyPaid, five, OTHER, 950, GRACE);
  assert.deepEqual(stillExisting.actions, ["vouch"]);
  assert.equal(stillExisting.vouchCapacity, 5_000_000n);

  // Fully backed up to the remaining balance: even existing vouchers cannot add.
  const sixBacked = [...five, guarantee("GSIXTH", 5_000_000n)];
  const full = getViewerPermissions(partiallyPaid, sixBacked, OTHER, 950, GRACE);
  assert.deepEqual(full.actions, []);
  assert.equal(full.vouchBlocked, "full");
  assert.equal(full.vouchCapacity, 0n);
});

test("claim opens strictly after due + grace and only for the seller with backing", () => {
  const guarantees = [guarantee(FRIEND, 10_000_000n)];
  const accepted = debt();

  // Overdue after due, but still inside the grace period.
  const duringGrace = getViewerPermissions(accepted, guarantees, SELLER, 1020, GRACE);
  assert.equal(duringGrace.isOverdue, true);
  assert.equal(duringGrace.claimWindowOpen, false);
  assert.equal(duringGrace.claimEligible, true);
  assert.deepEqual(duringGrace.actions, []);

  // Exactly at due + grace the contract still rejects (now <= claimable_at).
  const atBoundary = getViewerPermissions(accepted, guarantees, SELLER, 1030, GRACE);
  assert.equal(atBoundary.claimWindowOpen, false);
  assert.deepEqual(atBoundary.actions, []);

  const afterGrace = getViewerPermissions(accepted, guarantees, SELLER, 1031, GRACE);
  assert.equal(afterGrace.claimWindowOpen, true);
  assert.deepEqual(afterGrace.actions, ["claim"]);

  // Buyer and friends never get the claim button, even after grace.
  assert.deepEqual(getViewerPermissions(accepted, guarantees, BUYER, 2000, GRACE).actions, ["pay", "record_cash"]);
  assert.deepEqual(getViewerPermissions(accepted, guarantees, OTHER, 2000, GRACE).actions, []);

  // No backing means nothing to claim.
  const noBacking = getViewerPermissions(accepted, [], SELLER, 2000, GRACE);
  assert.equal(noBacking.claimEligible, false);
  assert.deepEqual(noBacking.actions, []);
});

test("claimed, paid, and rejected debts expose no invalid actions", () => {
  const guarantees = [guarantee(FRIEND, 10_000_000n, { status: "Claimed" })];
  const claimedPartial = debt({
    balance: 20_000_000n,
    guaranteeClaimed: true,
    guaranteeClaimedAmount: 10_000_000n,
  });
  const seller = getViewerPermissions(claimedPartial, guarantees, SELLER, 2000, GRACE);
  assert.deepEqual(seller.actions, []);
  assert.equal(seller.claimEligible, false);
  // The buyer can still pay what remains after a partial guarantee claim.
  assert.deepEqual(getViewerPermissions(claimedPartial, guarantees, BUYER, 2000, GRACE).actions, ["pay", "record_cash"]);
  assert.equal(getViewerPermissions(claimedPartial, guarantees, OTHER, 2000, GRACE).vouchBlocked, "claimed");

  const paid = debt({ status: "PaidOnTime", balance: 0n });
  for (const viewer of [SELLER, BUYER, OTHER, null]) {
    assert.deepEqual(getViewerPermissions(paid, guarantees, viewer, 2000, GRACE).actions, []);
  }
  const rejected = debt({ status: "Rejected" });
  for (const viewer of [SELLER, BUYER, OTHER, null]) {
    assert.deepEqual(getViewerPermissions(rejected, [], viewer, 2000, GRACE).actions, []);
  }
});
