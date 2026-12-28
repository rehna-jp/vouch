import assert from "node:assert/strict";
import test from "node:test";
import {
  CCTP_CHAINS,
  buildApproveRequest,
  buildBurnRequest,
  type EvmAddress,
  type PendingTopUp,
} from "./cctp";
import { EvmWalletError, type Eip1193Provider } from "./evmWallet";
import {
  TopUpFlowError,
  executeTopUpBurn,
  markPendingTopUpMinted,
  pendingRecordIsKnown,
  refreshPendingTopUp,
  topUpFeePreview,
  type ExecuteTopUpBurnInput,
} from "./topUpFlow";

const SEPOLIA = CCTP_CHAINS["ethereum-sepolia"];
const OWNER = `0x${"11".repeat(20)}` as EvmAddress;
const BUYER = "GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A";
const APPROVAL_HASH = `0x${"a1".repeat(32)}` as EvmAddress;
const BURN_HASH = `0x${"b2".repeat(32)}` as EvmAddress;
const MINT_HASH = "c".repeat(64);
const PROVIDER: Eip1193Provider = { request: async () => null };

function sampleRecord(overrides: Partial<PendingTopUp> = {}): PendingTopUp {
  return {
    version: 1,
    debtId: "5",
    chainKey: "ethereum-sepolia",
    sourceDomain: 0,
    recipient: BUYER,
    amount6: "2500000",
    maxFee6: "300",
    feeBps: 1,
    burnTxHash: BURN_HASH,
    stage: "burn_submitted",
    message: null,
    attestation: null,
    mintTxHash: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function harness(overrides: Partial<ExecuteTopUpBurnInput> = {}) {
  const simulated: Array<{ to: string; data: string }> = [];
  const sent: Array<{ to: string; data: string }> = [];
  const saved: PendingTopUp[] = [];
  const waits: string[] = [];
  const fetches: string[] = [];
  const progress: string[] = [];
  let clock = 10_000;

  const base: ExecuteTopUpBurnInput = {
    debtId: 5n,
    chain: SEPOLIA,
    recipient: BUYER,
    amount6: 2_500_000n,
    feeBps: 1,
    owner: OWNER,
    provider: PROVIDER,
    onProgress: (p) => {
      progress.push(p.phase);
    },
    now: () => {
      clock += 1;
      return clock;
    },
    readSnapshot: async () => ({
      usdc6: 10_000_000n,
      nativeWei: 1_000_000_000_000_000n,
      allowance6: 0n,
    }),
    simulate: async (_chain, _from, request) => {
      simulated.push(request);
    },
    send: async (_provider, _from, request) => {
      sent.push(request);
      return request.to === SEPOLIA.usdc ? APPROVAL_HASH : BURN_HASH;
    },
    waitReceipt: async (_chain, hash) => {
      waits.push(hash);
      return hash === APPROVAL_HASH
        ? { status: "success", blockNumber: 10n }
        : { status: "success", blockNumber: 11n };
    },
    fetchMessage: async (domain, hash) => {
      fetches.push(`${domain}:${hash}`);
      return { status: "pending", reason: "pending_confirmations", delayReason: null };
    },
    save: (record) => {
      saved.push(record);
      return true;
    },
  };

  return {
    input: { ...base, ...overrides },
    simulated,
    sent,
    saved,
    waits,
    fetches,
    progress,
  };
}

test("executeTopUpBurn approves the exact amount only when allowance is low, then burns and waits for Circle", async () => {
  const h = harness();
  const result = await executeTopUpBurn(h.input);

  assert.equal(result.status, "waiting_attestation");
  assert.equal(result.persisted, true);
  assert.equal(result.record.stage, "burn_confirmed");
  assert.equal(result.record.message, null);
  assert.equal(result.record.attestation, null);
  assert.equal(result.record.burnTxHash, BURN_HASH);
  assert.equal(result.record.maxFee6, "300"); // 1 bps of 2.5 USDC = 250, +20% = 300

  // Approval exactly matches TokenMessengerV2 allowance request, then burn.
  const approve = buildApproveRequest(SEPOLIA, 2_500_000n);
  const burn = buildBurnRequest({
    chain: SEPOLIA,
    recipient: BUYER,
    amount6: 2_500_000n,
    maxFee6: 300n,
  });
  assert.deepEqual(h.simulated, [approve, burn.request]);
  assert.deepEqual(h.sent, [approve, burn.request]);
  assert.deepEqual(h.waits, [APPROVAL_HASH, BURN_HASH]);
  assert.deepEqual(h.fetches, [`0:${BURN_HASH}`]);

  // Record is persisted before receipt, then updated after receipt.
  assert.deepEqual(h.saved.map((r) => r.stage), ["burn_submitted", "burn_confirmed"]);
  assert.equal(h.saved[0].burnTxHash, BURN_HASH);
  assert.equal(h.saved[0].updatedAt > h.saved[0].createdAt, false);
  assert.ok(h.saved[1].updatedAt > h.saved[0].updatedAt);

  // Progress phases include approval, burn, confirmation and attestation wait.
  assert.deepEqual(h.progress, [
    "checking",
    "approving",
    "approval_wait",
    "burn_simulating",
    "burn_signing",
    "burn_submitted",
    "burn_confirmed",
    "attestation_checking",
    "attestation_pending",
  ]);
});

test("executeTopUpBurn skips approval when allowance already covers the amount", async () => {
  const h = harness({
    readSnapshot: async () => ({
      usdc6: 10_000_000n,
      nativeWei: 1_000_000_000_000_000n,
      allowance6: 2_500_000n,
    }),
  });
  const result = await executeTopUpBurn(h.input);
  assert.equal(result.status, "waiting_attestation");
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].to, SEPOLIA.tokenMessenger);
  assert.deepEqual(h.waits, [BURN_HASH]);
  assert.equal(h.progress.includes("approving"), false);
});

test("executeTopUpBurn rejects bad amount, zero gas, fee-swallowed amounts and invalid recipients before any prompt", async () => {
  const overBalance = harness({
    amount6: 11_000_000n,
    readSnapshot: async () => ({
      usdc6: 10_000_000n,
      nativeWei: 1n,
      allowance6: 0n,
    }),
  });
  await assert.rejects(() => executeTopUpBurn(overBalance.input), /more than your Ethereum Sepolia USDC balance/i);
  assert.equal(overBalance.simulated.length, 0);
  assert.equal(overBalance.sent.length, 0);

  const noGas = harness({
    readSnapshot: async () => ({ usdc6: 10_000_000n, nativeWei: 0n, allowance6: 0n }),
  });
  await assert.rejects(() => executeTopUpBurn(noGas.input), /0 ETH for gas/i);
  assert.equal(noGas.simulated.length, 0);

  const swallowed = harness({ feeBps: 10_000, amount6: 2_500_000n });
  await assert.rejects(() => executeTopUpBurn(swallowed.input), /consume this whole amount/i);
  assert.equal(swallowed.simulated.length, 0);

  const maxFeeTooBig = harness({ feeBps: 9_000, amount6: 2_500_000n });
  await assert.rejects(() => executeTopUpBurn(maxFeeTooBig.input), /maximum fee is larger/i);
  assert.equal(maxFeeTooBig.sent.length, 0);

  const badRecipient = harness({ recipient: "not-a-stellar-account" });
  await assert.rejects(() => executeTopUpBurn(badRecipient.input), /valid Stellar G account/i);
  assert.equal(badRecipient.simulated.length, 0);
  assert.equal(badRecipient.sent.length, 0);

  const preAborted = harness({ signal: AbortSignal.abort() });
  await assert.rejects(
    () => executeTopUpBurn(preAborted.input),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(preAborted.simulated.length, 0);
});

test("executeTopUpBurn stops before burning when approval simulation, signature or receipt fails", async () => {
  const simFails = harness({
    simulate: async () => {
      throw new EvmWalletError("The simulation failed before any wallet prompt.");
    },
  });
  await assert.rejects(() => executeTopUpBurn(simFails.input), /simulation failed/i);
  assert.equal(simFails.sent.length, 0);
  assert.equal(simFails.saved.length, 0);

  const rejectApprove = harness({
    send: async () => {
      throw { code: 4001, message: "User rejected" };
    },
  });
  await assert.rejects(() => executeTopUpBurn(rejectApprove.input), /cancelled/i);
  assert.equal(rejectApprove.saved.length, 0);

  const approvalReverted = harness({
    waitReceipt: async () => ({ status: "reverted", blockNumber: 9n }),
  });
  await assert.rejects(
    () => executeTopUpBurn(approvalReverted.input),
    (error: unknown) =>
      error instanceof TopUpFlowError &&
      /approval transaction reverted/i.test(error.message) &&
      error.txHash === APPROVAL_HASH &&
      error.burnTxHash === undefined,
  );
  assert.equal(approvalReverted.sent.length, 1); // only the approval
  assert.equal(approvalReverted.saved.length, 0);

  const approvalPending = harness({
    waitReceipt: async () => ({ status: "pending" }),
  });
  await assert.rejects(
    () => executeTopUpBurn(approvalPending.input),
    /approval is still pending/i,
  );
  assert.equal(approvalPending.sent.length, 1);
  assert.equal(approvalPending.saved.length, 0);
});

test("executeTopUpBurn handles a rejected or simulated-failing burn without persisting a fake record", async () => {
  const snapshotCovered = {
    usdc6: 10_000_000n,
    nativeWei: 1_000_000_000_000_000n,
    allowance6: 2_500_000n,
  };

  const rejectedBurn = harness({
    readSnapshot: async () => snapshotCovered,
    send: async () => {
      throw new EvmWalletError("You cancelled the wallet request. Nothing was sent.");
    },
  });
  await assert.rejects(() => executeTopUpBurn(rejectedBurn.input), /Nothing was sent/i);
  assert.equal(rejectedBurn.saved.length, 0);

  const burnSimFails = harness({
    readSnapshot: async () => snapshotCovered,
    simulate: async () => {
      throw new EvmWalletError("The simulation reverted. Nothing was sent.");
    },
  });
  await assert.rejects(() => executeTopUpBurn(burnSimFails.input), /Nothing was sent/i);
  assert.equal(burnSimFails.sent.length, 0);
  assert.equal(burnSimFails.saved.length, 0);
});

test("executeTopUpBurn keeps the real burn hash when receipt is pending, reverted or unreachable", async () => {
  const covered = {
    usdc6: 10_000_000n,
    nativeWei: 1_000_000_000_000_000n,
    allowance6: 2_500_000n,
  };

  const pending = harness({
    readSnapshot: async () => covered,
    waitReceipt: async () => ({ status: "pending" }),
  });
  const pendingResult = await executeTopUpBurn(pending.input);
  assert.equal(pendingResult.status, "waiting_receipt");
  assert.equal(pendingResult.record.stage, "burn_submitted");
  assert.deepEqual(pending.saved.map((r) => r.stage), ["burn_submitted"]);

  const reverted = harness({
    readSnapshot: async () => covered,
    waitReceipt: async () => ({ status: "reverted", blockNumber: 12n }),
  });
  await assert.rejects(
    () => executeTopUpBurn(reverted.input),
    (error: unknown) =>
      error instanceof TopUpFlowError &&
      /burn transaction reverted/i.test(error.message) &&
      error.burnTxHash === BURN_HASH &&
      error.record?.stage === "burn_submitted",
  );
  assert.deepEqual(reverted.saved.map((r) => r.stage), ["burn_submitted"]);
  assert.equal(reverted.fetches.length, 0);

  const unreachable = harness({
    readSnapshot: async () => covered,
    waitReceipt: async () => {
      throw new EvmWalletError("Could not reach a public RPC.");
    },
  });
  await assert.rejects(
    () => executeTopUpBurn(unreachable.input),
    (error: unknown) =>
      error instanceof TopUpFlowError &&
      /checking its receipt failed/i.test(error.message) &&
      error.burnTxHash === BURN_HASH &&
      /public RPC/i.test(error.detail ?? ""),
  );
  assert.deepEqual(unreachable.saved.map((r) => r.stage), ["burn_submitted"]);
});

test("executeTopUpBurn only marks attested when Iris returns real bytes", async () => {
  const covered = {
    usdc6: 10_000_000n,
    nativeWei: 1_000_000_000_000_000n,
    allowance6: 2_500_000n,
  };

  const complete = harness({
    readSnapshot: async () => covered,
    fetchMessage: async () => ({
      status: "complete",
      message: "0xaa",
      attestation: "0xbb",
      delayReason: null,
    }),
  });
  const completeResult = await executeTopUpBurn(complete.input);
  assert.equal(completeResult.status, "attested");
  assert.equal(completeResult.record.stage, "attested");
  assert.equal(completeResult.record.message, "0xaa");
  assert.equal(completeResult.record.attestation, "0xbb");
  assert.deepEqual(complete.saved.map((r) => r.stage), [
    "burn_submitted",
    "burn_confirmed",
    "attested",
  ]);

  const delayed = harness({
    readSnapshot: async () => covered,
    fetchMessage: async () => ({
      status: "pending",
      reason: "pending_confirmations",
      delayReason: "insufficient_fee",
    }),
  });
  const delayedResult = await executeTopUpBurn(delayed.input);
  assert.equal(delayedResult.status, "waiting_attestation");
  assert.equal(delayedResult.reason, "pending_confirmations");
  assert.equal(delayedResult.delayReason, "insufficient_fee");
  assert.equal(delayedResult.record.stage, "burn_confirmed");
  assert.equal(delayedResult.record.message, null);

  const irisDown = harness({
    readSnapshot: async () => covered,
    fetchMessage: async () => {
      throw new Error("Could not reach Circle's attestation service.");
    },
  });
  const downResult = await executeTopUpBurn(irisDown.input);
  assert.equal(downResult.status, "waiting_attestation");
  assert.equal(downResult.reason, "error");
  assert.match(downResult.error ?? "", /Could not reach Circle/i);
  assert.equal(downResult.record.message, null);

  const storageBlocked = harness({
    readSnapshot: async () => covered,
    save: () => false,
    fetchMessage: async () => ({
      status: "complete",
      message: "0xaa",
      attestation: "0xbb",
      delayReason: null,
    }),
  });
  const blockedResult = await executeTopUpBurn(storageBlocked.input);
  assert.equal(blockedResult.status, "attested");
  assert.equal(blockedResult.persisted, false);
});

test("refreshPendingTopUp advances burn -> Circle attestation without ever inventing bytes", async () => {
  const minted = await refreshPendingTopUp({
    record: sampleRecord({ stage: "minted", message: "0xaa", attestation: "0xbb", mintTxHash: MINT_HASH }),
    chain: SEPOLIA,
    getReceipt: async () => {
      throw new Error("must not be called");
    },
    fetchMessage: async () => {
      throw new Error("must not be called");
    },
    save: () => {
      throw new Error("must not be called");
    },
  });
  assert.equal(minted.status, "minted");

  const attested = await refreshPendingTopUp({
    record: sampleRecord({ stage: "attested", message: "0xaa", attestation: "0xbb" }),
    chain: SEPOLIA,
    getReceipt: async () => {
      throw new Error("must not be called");
    },
    fetchMessage: async () => {
      throw new Error("must not be called");
    },
  });
  assert.equal(attested.status, "attested");

  const pendingReceipt = await refreshPendingTopUp({
    record: sampleRecord(),
    chain: SEPOLIA,
    getReceipt: async () => ({ status: "pending" }),
    fetchMessage: async () => {
      throw new Error("must not fetch before receipt");
    },
    save: () => {
      throw new Error("must not save on pending receipt");
    },
  });
  assert.equal(pendingReceipt.status, "burn_pending");

  const reverted = await refreshPendingTopUp({
    record: sampleRecord(),
    chain: SEPOLIA,
    getReceipt: async () => ({ status: "reverted", blockNumber: 2n }),
    fetchMessage: async () => {
      throw new Error("must not fetch reverted burn");
    },
  });
  assert.equal(reverted.status, "burn_reverted");

  const saved: PendingTopUp[] = [];
  const waiting = await refreshPendingTopUp({
    record: sampleRecord(),
    chain: SEPOLIA,
    now: () => 2000,
    getReceipt: async () => ({ status: "success", blockNumber: 3n }),
    fetchMessage: async () => ({
      status: "pending",
      reason: "not_indexed",
      delayReason: null,
    }),
    save: (record) => {
      saved.push(record);
      return true;
    },
  });
  assert.equal(waiting.status, "attestation_pending");
  assert.equal(waiting.reason, "not_indexed");
  assert.equal(waiting.record.stage, "burn_confirmed");
  assert.equal(waiting.record.updatedAt, 2000);
  assert.deepEqual(saved.map((r) => r.stage), ["burn_confirmed"]);

  saved.length = 0;
  const ready = await refreshPendingTopUp({
    record: sampleRecord({ stage: "burn_confirmed" }),
    chain: SEPOLIA,
    now: () => 3000,
    getReceipt: async () => {
      throw new Error("burn_confirmed must not re-check receipt");
    },
    fetchMessage: async () => ({
      status: "complete",
      message: "0xdead",
      attestation: "0xbeef",
      delayReason: null,
    }),
    save: (record) => {
      saved.push(record);
      return true;
    },
  });
  assert.equal(ready.status, "attested");
  assert.equal(ready.record.stage, "attested");
  assert.equal(ready.record.message, "0xdead");
  assert.equal(ready.record.attestation, "0xbeef");
  assert.equal(ready.persisted, true);
  assert.deepEqual(saved.map((r) => r.stage), ["attested"]);

  const irisError = await refreshPendingTopUp({
    record: sampleRecord({ stage: "burn_confirmed" }),
    chain: SEPOLIA,
    fetchMessage: async () => {
      throw new Error("Iris HTTP 503");
    },
  });
  assert.equal(irisError.status, "attestation_error");
  assert.match(irisError.message, /Iris HTTP 503/);

  await assert.rejects(
    () =>
      refreshPendingTopUp({
        record: sampleRecord(),
        chain: SEPOLIA,
        getReceipt: async () => {
          throw new EvmWalletError("RPC unreachable");
        },
      }),
    /RPC unreachable/,
  );

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    () =>
      refreshPendingTopUp({
        record: sampleRecord({ stage: "burn_confirmed" }),
        chain: SEPOLIA,
        signal: aborted.signal,
        fetchMessage: async () => {
          throw new Error("must not fetch");
        },
      }),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
});

test("markPendingTopUpMinted requires attested bytes and a real Stellar tx hash", () => {
  const saved: PendingTopUp[] = [];
  const base = sampleRecord({
    stage: "attested",
    message: "0xaa",
    attestation: "0xbb",
  });

  assert.throws(
    () => markPendingTopUpMinted(sampleRecord(), MINT_HASH),
    /Only an attested top-up/i,
  );
  assert.throws(
    () => markPendingTopUpMinted(sampleRecord({ stage: "attested" }), MINT_HASH),
    /message and attestation bytes are required/i,
  );
  assert.throws(
    () => markPendingTopUpMinted(base, "0x" + MINT_HASH),
    /Invalid Stellar mint/i,
  );
  assert.throws(
    () => markPendingTopUpMinted(base, MINT_HASH.toUpperCase()),
    /Invalid Stellar mint/i,
  );

  const marked = markPendingTopUpMinted(base, MINT_HASH, {
    now: () => 9999,
    save: (record) => {
      saved.push(record);
      return true;
    },
  });
  assert.equal(marked.record.stage, "minted");
  assert.equal(marked.record.mintTxHash, MINT_HASH);
  assert.equal(marked.record.updatedAt, 9999);
  assert.equal(marked.record.burnTxHash, BURN_HASH);
  assert.equal(marked.persisted, true);
  assert.deepEqual(saved, [marked.record]);

  const blocked = markPendingTopUpMinted(base, MINT_HASH, { save: () => false });
  assert.equal(blocked.persisted, false);
});

test("topUpFeePreview and pendingRecordIsKnown stay honest about fees and unknown chains", () => {
  assert.equal(topUpFeePreview(null, 1), null);
  assert.equal(topUpFeePreview(0n, 1), null);
  assert.equal(topUpFeePreview(1_000_000n, null), null);
  const preview = topUpFeePreview(2_500_000n, 1);
  assert.ok(preview);
  assert.equal(preview.fee6, 250n);
  assert.equal(preview.maxFee6, 300n);
  assert.equal(preview.receive6, 2_499_750n);
  assert.equal(preview.feeLabel, "$0.00025");
  assert.equal(preview.receiveLabel, "$2.49975");

  assert.equal(pendingRecordIsKnown(sampleRecord()), true);
  assert.equal(
    pendingRecordIsKnown({
      ...sampleRecord(),
      chainKey: "base-sepolia",
      sourceDomain: 6,
    }),
    true,
  );
  assert.equal(
    pendingRecordIsKnown({
      ...sampleRecord(),
      chainKey: "base-sepolia",
      sourceDomain: 0,
    }),
    false,
  );
});
