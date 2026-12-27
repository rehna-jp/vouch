import assert from "node:assert/strict";
import test from "node:test";
import { minBigInt, walletGate } from "./gating";

const ADDRESS = "GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ";
const ready = { funded: true, hasTrustline: true, usdcBalance: 5_000_000n, xlmBalance: "10" };

test("walletGate blocks disconnected, loading, errored and unfunded wallets", () => {
  assert.match(
    walletGate({ address: null, account: null, accountLoading: false, accountError: null }) ?? "",
    /Connect/,
  );
  assert.match(
    walletGate({ address: ADDRESS, account: null, accountLoading: true, accountError: null }) ?? "",
    /Checking/,
  );
  assert.match(
    walletGate({ address: ADDRESS, account: null, accountLoading: false, accountError: "offline" }) ?? "",
    /Refresh/,
  );
  assert.match(
    walletGate({
      address: ADDRESS,
      account: { ...ready, funded: false },
      accountLoading: false,
      accountError: null,
    }) ?? "",
    /Friendbot/,
  );
});

test("walletGate only requires a USDC trustline for USDC-moving actions", () => {
  const noTrustline = { ...ready, hasTrustline: false };
  const snapshot = { address: ADDRESS, account: noTrustline, accountLoading: false, accountError: null };
  assert.equal(walletGate(snapshot), null);
  assert.match(walletGate(snapshot, { needsTrustline: true }) ?? "", /trustline/);
  assert.equal(
    walletGate({ address: ADDRESS, account: ready, accountLoading: false, accountError: null }, { needsTrustline: true }),
    null,
  );
});

test("minBigInt picks the smaller amount", () => {
  assert.equal(minBigInt(5n, 3n), 3n);
  assert.equal(minBigInt(2n, 9n), 2n);
});
