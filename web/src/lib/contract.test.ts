import assert from "node:assert/strict";
import test from "node:test";
import { xdr } from "@stellar/stellar-sdk";
import {
  buyerPaid,
  contractErrorFromMessage,
  formatDuration,
  formatUsd,
  formatUsdExact,
  parseContractErrorCode,
  parseDiagnosticContractErrorCode,
  parseUsdcInput,
  type Debt,
} from "./contract";
import {
  describeOnChainFailure,
  validateCreateDebt,
  validatePositiveAmount,
} from "./actions";

test("USDC input parsing enforces 7 decimals and positive amounts", () => {
  assert.equal(parseUsdcInput("1"), 10_000_000n);
  assert.equal(parseUsdcInput("0.0000001"), 1n);
  assert.equal(parseUsdcInput("2.5"), 25_000_000n);
  assert.equal(parseUsdcInput(".5"), 5_000_000n);
  assert.equal(parseUsdcInput("1,000.25"), 10_002_500_000n);
  assert.equal(parseUsdcInput("1.2345678"), 12_345_678n);
  assert.equal(parseUsdcInput("1.23456789"), null);
  assert.equal(parseUsdcInput("0"), null);
  assert.equal(parseUsdcInput("0.0000000"), null);
  assert.equal(parseUsdcInput(""), null);
  assert.equal(parseUsdcInput("-1"), null);
  assert.equal(parseUsdcInput("abc"), null);
});

test("USD formatting is exact or fixed-decimal as requested", () => {
  assert.equal(formatUsdExact(30_000_000n), "$3.00");
  assert.equal(formatUsdExact(10_000_001n), "$1.0000001");
  assert.equal(formatUsd(27_999_999n), "$2.79");
  assert.equal(formatUsd(0n), "$0.00");
});

test("contract error codes are parsed and described", () => {
  const raw =
    'Transaction simulation failed: "HostError: Error(Contract, #15)"';
  assert.equal(parseContractErrorCode(raw), 15);
  const described = contractErrorFromMessage(raw);
  assert.equal(described.code, 15);
  assert.match(described.text, /claim window is not open/i);
  assert.match(contractErrorFromMessage("Error(Contract, #4)", "read").text, /does not exist/i);
  assert.equal(parseContractErrorCode("plain failure"), null);
});

test("failed on-chain transactions surface the contract error, not an SDK TypeError", () => {
  const diagnosticEvents = [
    {
      event: {
        body: {
          v0: {
            topics: [
              xdr.ScVal.scvSymbol("error"),
              xdr.ScVal.scvError(xdr.ScError.sceContract(19)),
            ],
          },
        },
      },
    },
  ];
  assert.equal(parseDiagnosticContractErrorCode(diagnosticEvents), 19);
  assert.equal(parseDiagnosticContractErrorCode([]), null);
  assert.equal(parseDiagnosticContractErrorCode("not-an-array"), null);

  const hash =
    "f42b5890c44d6124286342261639613d67a3216351958946565614410b65cd4f";
  const failure = describeOnChainFailure("vouch", hash, diagnosticEvents);
  assert.equal(failure.message, "Friends can only vouch before the due time.");
  assert.equal(failure.hash, hash);
  assert.match(failure.detail ?? "", /Error\(Contract, #19\)/);

  const generic = describeOnChainFailure("vouch", hash, []);
  assert.match(generic.message, /failed on-chain/i);
  assert.equal(generic.hash, hash);
});

test("duration formatting reads naturally for demo countdowns", () => {
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(14), "14s");
  assert.equal(formatDuration(118), "1m 58s");
  assert.equal(formatDuration(3660), "1h 1m");
  assert.equal(formatDuration(90061), "1d 1h");
});

test("buyerPaid only counts real payments, never a guarantee claim", () => {
  const debt = {
    amount: 50_000_000n,
    balance: 15_000_000n,
    guaranteeClaimed: true,
    guaranteeClaimedAmount: 20_000_000n,
    payments: [
      { amount: 5_000_000n, at: 1n, kind: "OnChain" },
      { amount: 10_000_000n, at: 2n, kind: "Cash" },
    ],
  } as unknown as Debt;
  assert.equal(buyerPaid(debt), 15_000_000n);
});

test("create-debt validation catches bad wallets, amounts, and past due times", () => {
  const seller = "GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ";
  const buyer = "GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A";
  const now = 1_800_000_000;
  const base = {
    seller,
    buyer,
    amount: 10_000_000n,
    due: BigInt(now + 120),
    nowSeconds: now,
  };
  assert.equal(validateCreateDebt(base), null);
  assert.match(validateCreateDebt({ ...base, buyer: "not-an-address" }) ?? "", /valid Stellar buyer/);
  assert.match(validateCreateDebt({ ...base, buyer: seller }) ?? "", /different wallet/);
  assert.match(validateCreateDebt({ ...base, amount: null }) ?? "", /greater than 0/);
  assert.match(validateCreateDebt({ ...base, amount: 0n }) ?? "", /greater than 0/);
  assert.match(validateCreateDebt({ ...base, due: BigInt(now) }) ?? "", /future/);
});

test("positive amount validation respects the maximum", () => {
  assert.equal(validatePositiveAmount(10_000_000n, 20_000_000n, "you can pay right now."), null);
  assert.match(validatePositiveAmount(null, 20_000_000n, "you can pay right now.") ?? "", /greater than 0/);
  assert.match(
    validatePositiveAmount(30_000_000n, 20_000_000n, "you can pay right now.") ?? "",
    /\$2\.00/,
  );
});
