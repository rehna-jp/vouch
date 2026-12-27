/**
 * Live testnet walk through the full Vouch flow using the same action layer
 * the web app uses. It reads local Stellar CLI key names (never prints or
 * stores secrets) and submits real testnet transactions.
 *
 * Usage (from web/): npm run flow:live
 * Optional: VOUCH_SELLER_KEY / VOUCH_BUYER_KEY / VOUCH_VOUCHER1_KEY ... name
 * overrides for `stellar keys`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { contract, Keypair } from "@stellar/stellar-sdk";
import {
  acceptDebt,
  cancelCash,
  claimGuarantee,
  confirmCash,
  createDebt,
  payDebt,
  recordCash,
  rejectCash,
  vouchDebt,
} from "../src/lib/actions";
import {
  NETWORK,
  buyerPaid,
  fetchHistory,
  fetchLiveDebt,
  formatUsdExact,
  parseUsdcInput,
  totalBacked,
  totalLocked,
  type LiveDebt,
} from "../src/lib/contract";
import { ActionError } from "../src/lib/errors";
import type { WalletSigner } from "../src/lib/signer";

function usdc(value: string): bigint {
  const parsed = parseUsdcInput(value);
  if (parsed === null) throw new Error(`Invalid USDC amount: ${value}`);
  return parsed;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cliKeypair(envName: string, defaultKeyName: string): Keypair {
  const keyName = process.env[envName] || defaultKeyName;
  const secret = execFileSync("stellar", ["keys", "secret", keyName], {
    encoding: "utf8",
  }).trim();
  return Keypair.fromSecret(secret);
}

const roles = {
  seller: cliKeypair("VOUCH_SELLER_KEY", "vouch-seller"),
  buyer: cliKeypair("VOUCH_BUYER_KEY", "vouch-buyer"),
  voucher1: cliKeypair("VOUCH_VOUCHER1_KEY", "vouch-voucher1"),
  voucher2: cliKeypair("VOUCH_VOUCHER2_KEY", "vouch-voucher2"),
  voucher3: cliKeypair("VOUCH_VOUCHER3_KEY", "vouch-voucher3"),
} as const;

type Role = keyof typeof roles;

const address = Object.fromEntries(
  Object.entries(roles).map(([role, kp]) => [role, kp.publicKey()]),
) as Record<Role, string>;

const signers = Object.fromEntries(
  Object.entries(roles).map(([role, kp]) => [
    role,
    contract.basicNodeSigner(kp, NETWORK.passphrase).signTransaction as WalletSigner,
  ]),
) as Record<Role, WalletSigner>;

const hashes: Array<{ step: string; hash: string }> = [];

function record(step: string, hash: string): void {
  hashes.push({ step, hash });
  console.log(`  tx [${step}] ${hash}`);
}

function showDebt(tag: string, live: LiveDebt): void {
  const { debt, guarantees } = live;
  console.log(
    `[${tag}] debt #${debt.id} status=${debt.status} amount=${formatUsdExact(
      debt.amount,
    )} balance=${formatUsdExact(debt.balance)} paidByBuyer=${formatUsdExact(
      buyerPaid(debt),
    )} pendingCash=${formatUsdExact(debt.pendingCash)} claimed=${
      debt.guaranteeClaimed
    }(${formatUsdExact(debt.guaranteeClaimedAmount)}) activeBacking=${formatUsdExact(
      totalLocked(guarantees),
    )} totalBacked=${formatUsdExact(totalBacked(guarantees))}`,
  );
  for (const g of guarantees) {
    console.log(
      `   voucher ${g.voucher.slice(0, 4)}…${g.voucher.slice(
        -4,
      )} locked=${formatUsdExact(g.amount)} status=${g.status} loss=${formatUsdExact(
        g.loss,
      )} returned=${formatUsdExact(g.returned)}`,
    );
  }
}

/** Asserts that an action fails in simulation (no signature, no submission). */
async function expectActionError(
  label: string,
  run: () => Promise<unknown>,
): Promise<ActionError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ActionError) {
      console.log(`  expected failure [${label}]: ${error.message}`);
      return error;
    }
    throw error;
  }
  throw new Error(`${label}: expected the action to fail, but it succeeded`);
}

async function waitUntil(unixSeconds: number, label: string): Promise<void> {
  const targetMs = unixSeconds * 1000;
  let lastLog = 0;
  while (Date.now() < targetMs) {
    const remaining = Math.ceil((targetMs - Date.now()) / 1000);
    if (Date.now() - lastLog > 15000) {
      console.log(`  waiting for ${label}: ${remaining}s left`);
      lastLog = Date.now();
    }
    await sleep(Math.min(1000, Math.max(100, targetMs - Date.now())));
  }
  console.log(`  reached ${label} (${new Date().toISOString()})`);
}

/**
 * Testnet ledger close time trails wall-clock time by a few seconds, so a
 * claim submitted right at `due + grace` can still be rejected with code 15
 * (simulation-only, nothing signed). Retry briefly until the ledger agrees.
 */
async function claimWhenWindowOpen(debtId: bigint): Promise<string> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      return (await claimGuarantee(address.seller, signers.seller, debtId)).hash;
    } catch (error) {
      const ledgerLagging =
        error instanceof ActionError && (error.detail ?? "").includes("#15");
      if (!ledgerLagging || Date.now() >= deadline) throw error;
      console.log("  claim window not open on the ledger yet; retrying in 2s");
      await sleep(2000);
    }
  }
}

async function main(): Promise<void> {
  console.log("Vouch live testnet flow — real transactions on Stellar testnet");
  console.log(`contract: ${NETWORK.contractId}`);
  console.log(`seller:   ${address.seller}`);
  console.log(`buyer:    ${address.buyer}`);
  console.log(
    `vouchers: ${address.voucher1}\n          ${address.voucher2}\n          ${address.voucher3}`,
  );

  // ------------------------------------------------------------------
  // Debt A: accept, 3 vouches, partial payments, cash confirm / cancel /
  // reject, claim after grace (with unconfirmed cash pending), then the
  // buyer pays the remainder late.
  // ------------------------------------------------------------------
  console.log("\n=== Debt A: group guarantee, cash paths and claim ===");
  const dueA = nowSeconds() + NETWORK.demoDueSeconds;
  const createdA = await createDebt(address.seller, signers.seller, {
    buyer: address.buyer,
    amount: usdc("5"),
    due: BigInt(dueA),
  });
  record("A create_debt 5 USDC", createdA.hash);
  const idA = createdA.value;
  let live = await fetchLiveDebt(idA);
  showDebt("A after create", live);
  assert.equal(live.debt.status, "Pending");
  assert.equal(live.debt.balance, usdc("5"));

  await expectActionError("wrong wallet tries to accept", () =>
    acceptDebt(address.seller, signers.seller, idA),
  );

  record("A accept", (await acceptDebt(address.buyer, signers.buyer, idA)).hash);
  live = await fetchLiveDebt(idA);
  showDebt("A after accept", live);
  assert.equal(live.debt.status, "Accepted");
  assert.equal(live.debt.acceptedAt > 0n, true);

  await expectActionError("buyer tries to overpay", () =>
    payDebt(address.buyer, signers.buyer, {
      debtId: idA,
      amount: usdc("5.0000001"),
    }),
  );
  await expectActionError("buyer tries to vouch for own debt", () =>
    vouchDebt(address.buyer, signers.buyer, { debtId: idA, amount: usdc("0.1") }),
  );

  record(
    "A vouch voucher1 0.50",
    (
      await vouchDebt(address.voucher1, signers.voucher1, {
        debtId: idA,
        amount: usdc("0.50"),
      })
    ).hash,
  );
  record(
    "A vouch voucher2 0.30",
    (
      await vouchDebt(address.voucher2, signers.voucher2, {
        debtId: idA,
        amount: usdc("0.30"),
      })
    ).hash,
  );
  record(
    "A vouch voucher3 0.20",
    (
      await vouchDebt(address.voucher3, signers.voucher3, {
        debtId: idA,
        amount: usdc("0.20"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after 3 vouches", live);
  assert.equal(totalBacked(live.guarantees), usdc("1"));
  assert.equal(totalLocked(live.guarantees), usdc("1"));

  record(
    "A pay 1.00 on-chain",
    (
      await payDebt(address.buyer, signers.buyer, {
        debtId: idA,
        amount: usdc("1.00"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after pay 1.00", live);
  assert.equal(live.debt.balance, usdc("4"));

  // Cash path 1: buyer records cash, seller confirms it.
  record(
    "A record_cash 0.50",
    (
      await recordCash(address.buyer, signers.buyer, {
        debtId: idA,
        amount: usdc("0.50"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after record_cash 0.50 (unconfirmed)", live);
  assert.equal(live.debt.pendingCash, usdc("0.50"));
  assert.equal(live.debt.balance, usdc("4"));
  assert.equal(buyerPaid(live.debt), usdc("1"));

  record(
    "A confirm_cash 0.50",
    (await confirmCash(address.seller, signers.seller, idA)).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after confirm_cash", live);
  assert.equal(live.debt.pendingCash, 0n);
  assert.equal(live.debt.balance, usdc("3.50"));
  assert.equal(buyerPaid(live.debt), usdc("1.50"));

  // Cash path 2: buyer records cash, then cancels it.
  record(
    "A record_cash 0.40 (to cancel)",
    (
      await recordCash(address.buyer, signers.buyer, {
        debtId: idA,
        amount: usdc("0.40"),
      })
    ).hash,
  );
  record(
    "A cancel_cash 0.40",
    (await cancelCash(address.buyer, signers.buyer, idA)).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after cancel_cash", live);
  assert.equal(live.debt.pendingCash, 0n);
  assert.equal(live.debt.balance, usdc("3.50"));

  // Cash path 3: buyer records cash, seller rejects it.
  record(
    "A record_cash 0.40 (to reject)",
    (
      await recordCash(address.buyer, signers.buyer, {
        debtId: idA,
        amount: usdc("0.40"),
      })
    ).hash,
  );
  record(
    "A reject_cash 0.40",
    (await rejectCash(address.seller, signers.seller, idA)).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after reject_cash", live);
  assert.equal(live.debt.pendingCash, 0n);
  assert.equal(live.debt.balance, usdc("3.50"));

  record(
    "A pay 0.50 on-chain",
    (
      await payDebt(address.buyer, signers.buyer, {
        debtId: idA,
        amount: usdc("0.50"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after pay 0.50", live);
  assert.equal(live.debt.balance, usdc("3"));
  assert.equal(buyerPaid(live.debt), usdc("2"));

  // Wait for the due time, prove a claim is rejected during grace, then
  // record unconfirmed cash (which must not block the claim).
  await waitUntil(dueA + 2, "debt A due time");
  await expectActionError("claim during grace period", () =>
    claimGuarantee(address.seller, signers.seller, idA),
  );
  record(
    "A record_cash 0.25 before claim",
    (
      await recordCash(address.buyer, signers.buyer, {
        debtId: idA,
        amount: usdc("0.25"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idA);
  assert.equal(live.debt.pendingCash, usdc("0.25"));

  await waitUntil(dueA + NETWORK.gracePeriodSeconds + 4, "grace period end");
  record("A claim", await claimWhenWindowOpen(idA));
  live = await fetchLiveDebt(idA);
  showDebt("A after claim", live);
  assert.equal(live.debt.guaranteeClaimed, true);
  assert.equal(live.debt.guaranteeClaimedAmount, usdc("1"));
  assert.equal(live.debt.balance, usdc("2"));
  assert.equal(live.debt.pendingCash, 0n);
  assert.equal(live.debt.status, "Accepted");
  assert.equal(buyerPaid(live.debt), usdc("2")); // claim is not a buyer payment
  assert.equal(live.debt.payments.length, 3); // 1.00 + confirmed cash 0.50 + 0.50
  const afterClaim = new Map(live.guarantees.map((g) => [g.voucher, g]));
  const expectedLosses: Array<[Role, string]> = [
    ["voucher1", "0.50"],
    ["voucher2", "0.30"],
    ["voucher3", "0.20"],
  ];
  for (const [role, amount] of expectedLosses) {
    const g = afterClaim.get(address[role]);
    assert.ok(g, `missing guarantee for ${role}`);
    assert.equal(g.status, "Claimed");
    assert.equal(g.amount, usdc(amount));
    assert.equal(g.loss, usdc(amount));
    assert.equal(g.returned, 0n);
  }

  await expectActionError("second claim on the same debt", () =>
    claimGuarantee(address.seller, signers.seller, idA),
  );

  record(
    "A pay remaining 2.00",
    (
      await payDebt(address.buyer, signers.buyer, {
        debtId: idA,
        amount: usdc("2.00"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idA);
  showDebt("A after final payment", live);
  assert.equal(live.debt.status, "PaidLate");
  assert.equal(live.debt.balance, 0n);
  assert.equal(buyerPaid(live.debt), usdc("4"));
  assert.equal(live.debt.guaranteeClaimed, true);
  assert.equal(live.debt.guaranteeClaimedAmount, usdc("1"));

  // ------------------------------------------------------------------
  // Debt B: accepted, two vouches, buyer pays in full before due.
  // Vouchers are refunded in full and the debt is PaidOnTime.
  // ------------------------------------------------------------------
  console.log("\n=== Debt B: full payment before due (voucher refunds) ===");
  const dueB = nowSeconds() + NETWORK.demoDueSeconds;
  const createdB = await createDebt(address.seller, signers.seller, {
    buyer: address.buyer,
    amount: usdc("2"),
    due: BigInt(dueB),
  });
  record("B create_debt 2 USDC", createdB.hash);
  const idB = createdB.value;
  live = await fetchLiveDebt(idB);
  showDebt("B after create", live);

  record("B accept", (await acceptDebt(address.buyer, signers.buyer, idB)).hash);
  record(
    "B vouch voucher1 0.20",
    (
      await vouchDebt(address.voucher1, signers.voucher1, {
        debtId: idB,
        amount: usdc("0.20"),
      })
    ).hash,
  );
  record(
    "B vouch voucher2 0.30",
    (
      await vouchDebt(address.voucher2, signers.voucher2, {
        debtId: idB,
        amount: usdc("0.30"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idB);
  showDebt("B after vouches", live);
  assert.equal(totalBacked(live.guarantees), usdc("0.50"));

  record(
    "B pay 2.00 in full",
    (
      await payDebt(address.buyer, signers.buyer, {
        debtId: idB,
        amount: usdc("2.00"),
      })
    ).hash,
  );
  live = await fetchLiveDebt(idB);
  showDebt("B after full payment", live);
  assert.equal(live.debt.status, "PaidOnTime");
  assert.equal(live.debt.balance, 0n);
  assert.equal(buyerPaid(live.debt), usdc("2"));
  for (const g of live.guarantees) {
    assert.equal(g.status, "Refunded");
    assert.equal(g.loss, 0n);
    assert.equal(g.returned, g.amount);
  }
  const refunds = new Map(live.guarantees.map((g) => [g.voucher, g]));
  assert.equal(refunds.get(address.voucher1)?.returned, usdc("0.20"));
  assert.equal(refunds.get(address.voucher2)?.returned, usdc("0.30"));

  // ------------------------------------------------------------------
  // History checks
  // ------------------------------------------------------------------
  const buyerHistory = await fetchHistory(address.buyer);
  const sellerHistory = await fetchHistory(address.seller);
  console.log(
    `\nbuyer history:  ${buyerHistory
      .map((d) => `#${d.id}:${d.status}`)
      .join(", ")}`,
  );
  console.log(
    `seller history: ${sellerHistory
      .map((d) => `#${d.id}:${d.status}`)
      .join(", ")}`,
  );
  assert.ok(buyerHistory.some((d) => d.id === idA && d.status === "PaidLate"));
  assert.ok(buyerHistory.some((d) => d.id === idB && d.status === "PaidOnTime"));
  assert.ok(sellerHistory.some((d) => d.id === idA && d.status === "PaidLate"));
  assert.ok(sellerHistory.some((d) => d.id === idB && d.status === "PaidOnTime"));

  console.log("\nLIVE FLOW OK");
  console.log(
    JSON.stringify({ debtA: idA.toString(), debtB: idB.toString(), transactions: hashes }, null, 2),
  );
}

main().catch((error: unknown) => {
  if (error instanceof ActionError) {
    console.error(
      `LIVE FLOW FAILED: ${error.message} | detail=${error.detail ?? ""} | hash=${error.hash ?? ""}`,
    );
  } else {
    console.error("LIVE FLOW FAILED:", error);
  }
  process.exit(1);
});
