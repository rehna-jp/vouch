import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData } from "viem";
import {
  CCTP_CHAINS,
  PENDING_TOPUP_STORAGE_KEY,
  STELLAR_CCTP,
  attestationWaitingText,
  buildApproveRequest,
  buildBurnRequest,
  bytesToHex,
  canShowTopUp,
  decodeStellarForwarderHookData,
  defaultTopUpRecipient,
  encodeStellarForwarderHookData,
  evmTxUrl,
  evmUnitsToStellarUnits,
  expectedReceived6,
  fetchIrisFeeQuote,
  fetchIrisMessage,
  formatEvmUsdcInput,
  formatUsd6,
  hexToBytes,
  isHexBytes,
  loadPendingTopUps,
  maxFee6,
  parseEvmUsdcInput,
  parseIrisFeeResponse,
  parseIrisMessageResponse,
  parsePendingTopUp,
  protocolFee6,
  recipientAccountProblem,
  removePendingTopUp,
  savePendingTopUp,
  stellarContractToBytes32,
  visibleCctpChains,
  tokenMessengerV2Abi,
  topUpRecipients,
  validateTopUpAmount,
  type PendingTopUp,
} from "./cctp";

const SELLER = "GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ";
const BUYER = "GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A";
const VOUCHER1 = "GCZAXP5MU6QWMSH26ZGHNPPJ7CQ5L6W7XNIS26VHVMFLYX2U46LQHVOW";
const VOUCHER2 = "GDIATVLIKH3G2SBOVXAXFY2I5YTNWVLFSZXF7Z3FELO546TAY7UX2C3R";
const HELPER = "GDZ6P5M2SJCQS2IGQU5EZME7AUW5VA6MZT3VSMP5QLB3DKHBJ2ZHTWJF";

const SEPOLIA = CCTP_CHAINS["ethereum-sepolia"];

test("CCTP config keeps Sepolia visible and Base Sepolia hidden until verified", () => {
  assert.equal(SEPOLIA.chainId, 11155111);
  assert.equal(SEPOLIA.domain, 0);
  assert.equal(SEPOLIA.usdc, "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238");
  assert.equal(
    SEPOLIA.tokenMessenger,
    "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
  );
  assert.equal(STELLAR_CCTP.domain, 27);
  const visible = visibleCctpChains();
  assert.ok(visible.some((chain) => chain.key === "ethereum-sepolia"));
  assert.ok(!visible.some((chain) => chain.key === "base-sepolia"));
  assert.equal(CCTP_CHAINS["base-sepolia"].visible, false);
  assert.equal(evmTxUrl(SEPOLIA, "0xabc"), "https://sepolia.etherscan.io/tx/0xabc");
});

test("hex and byte helpers round-trip and reject malformed input", () => {
  const bytes = Uint8Array.from([0, 1, 15, 16, 127, 128, 255]);
  const hex = bytesToHex(bytes);
  assert.equal(hex, "0x00010f107f80ff");
  assert.deepEqual(Array.from(hexToBytes(hex)), Array.from(bytes));
  assert.equal(isHexBytes("0x00"), true);
  assert.equal(isHexBytes("0x"), false);
  assert.equal(isHexBytes("0x0"), false);
  assert.equal(isHexBytes("abcd"), false);
  assert.throws(() => hexToBytes("0x0"));
  assert.throws(() => hexToBytes("abcd"));
});

test("6-decimal EVM amounts convert and format against 7-decimal Stellar units", () => {
  assert.equal(parseEvmUsdcInput("1"), 1_000_000n);
  assert.equal(parseEvmUsdcInput("2.5"), 2_500_000n);
  assert.equal(parseEvmUsdcInput(".5"), 500_000n);
  assert.equal(parseEvmUsdcInput("0.000001"), 1n);
  assert.equal(parseEvmUsdcInput("0.0000001"), null);
  assert.equal(parseEvmUsdcInput("0"), null);
  assert.equal(parseEvmUsdcInput("-1"), null);
  assert.equal(parseEvmUsdcInput(""), null);
  assert.equal(formatEvmUsdcInput(2_500_000n), "2.5");
  assert.equal(formatEvmUsdcInput(1_000_000n), "1");
  assert.equal(evmUnitsToStellarUnits(2_500_000n), 25_000_000n);
  assert.equal(formatUsd6(2_500_000n), "$2.50");
  assert.equal(formatUsd6(1_050n), "$0.00105");
});

test("Circle fee quote parsing and fee math follow the documented formula", () => {
  const parsed = parseIrisFeeResponse([
    { finalityThreshold: 1000, minimumFee: 1 },
    { finalityThreshold: 2000, minimumFee: 0 },
  ]);
  assert.deepEqual(parsed, { fastFeeBps: 1, standardFeeBps: 0 });

  const amount = 10_500_000n; // 10.5 USDC at 6 decimals
  assert.equal(protocolFee6(amount, 1), 1_050n);
  assert.equal(maxFee6(amount, 1), 1_260n);
  assert.equal(expectedReceived6(amount, 1), 10_498_950n);
  assert.equal(formatUsd6(expectedReceived6(amount, 1)), "$10.49895");

  assert.throws(() => parseIrisFeeResponse({}), /unexpected response/i);
  assert.throws(
    () => parseIrisFeeResponse([{ finalityThreshold: 2000, minimumFee: 0 }]),
    /did not include a Fast Transfer fee/i,
  );
  assert.throws(
    () => parseIrisFeeResponse([{ finalityThreshold: 1000, minimumFee: "x" }]),
    /invalid fee value/i,
  );
  assert.throws(() => protocolFee6(0n, 1), /greater than zero/i);
  assert.throws(() => protocolFee6(100n, -1), /out of range/i);
});

test("top-up amount validation catches empty, excessive and over-balance amounts", () => {
  assert.match(validateTopUpAmount(null, { balance6: 5_000_000n }) ?? "", /greater than 0/i);
  assert.match(
    validateTopUpAmount(5_000_001n, { balance6: 5_000_000n, sourceLabel: "Ethereum Sepolia" }) ?? "",
    /Ethereum Sepolia USDC balance/i,
  );
  assert.match(
    validateTopUpAmount(10_000_001n * 1_000_000n, { balance6: null }) ?? "",
    /10,000,000 USDC/,
  );
  assert.equal(validateTopUpAmount(5_000_000n, { balance6: 5_000_000n }), null);
});

test("forwarder is decoded to the same bytes32 for mintRecipient and destinationCaller", () => {
  const forwarder = stellarContractToBytes32(STELLAR_CCTP.forwarderId);
  assert.equal(forwarder.length, 66);
  assert.match(forwarder, /^0x[0-9a-f]{64}$/);
  assert.throws(() => stellarContractToBytes32(BUYER), /Invalid Stellar contract/i);
  assert.throws(() => stellarContractToBytes32("nope"), /Invalid Stellar contract/i);
});

test("hook data layout matches Circle's Stellar forwarder spec exactly", () => {
  const hook = encodeStellarForwarderHookData(BUYER);
  const expected = `0x${"00".repeat(24)}${"00000000"}${(56).toString(16).padStart(8, "0")}${Buffer.from(BUYER, "utf8").toString("hex")}`;
  assert.equal(hook, expected);
  assert.equal(hook.length, 2 + (32 + 56) * 2);
  assert.equal(decodeStellarForwarderHookData(hook), BUYER);
  assert.throws(() => encodeStellarForwarderHookData(STELLAR_CCTP.forwarderId), /expected a G account/i);
  assert.throws(() => encodeStellarForwarderHookData("GABC"), /expected a G account/i);

  // Magic must be zero, version 0, length exact and recipient a valid G key.
  const corruptMagic = `0x01${hook.slice(4)}`;
  assert.throws(() => decodeStellarForwarderHookData(corruptMagic), /magic/i);
  const corruptVersion = `0x${hook.slice(2, 2 + 24 * 2)}00000001${hook.slice(2 + 28 * 2)}`;
  assert.throws(() => decodeStellarForwarderHookData(corruptVersion), /version/i);
  const badLength = `0x${hook.slice(2, 2 + 28 * 2)}00000037${hook.slice(2 + 32 * 2)}`;
  assert.throws(() => decodeStellarForwarderHookData(badLength), /length/i);
  const short = hook.slice(0, 2 + (32 + 10) * 2);
  assert.throws(() => decodeStellarForwarderHookData(short), /too short/i);
  const badRecipient = `0x${"00".repeat(24)}0000000000000038${"41".repeat(56)}`;
  assert.throws(() => decodeStellarForwarderHookData(badRecipient), /valid G account/i);
});

test("buildBurnRequest encodes depositForBurnWithHook with the forwarder invariant", () => {
  const built = buildBurnRequest({
    chain: SEPOLIA,
    recipient: BUYER,
    amount6: 10_500_000n,
    maxFee6: 1_260n,
  });
  const forwarder = stellarContractToBytes32(STELLAR_CCTP.forwarderId);
  assert.equal(built.forwarderBytes32, forwarder);
  assert.equal(built.request.to, SEPOLIA.tokenMessenger);
  assert.equal(built.request.value, "0x0");
  assert.equal(built.args.mintRecipient, forwarder);
  assert.equal(built.args.destinationCaller, forwarder);
  assert.notEqual(built.args.mintRecipient, BUYER);
  assert.equal(built.args.destinationDomain, 27);
  assert.equal(built.args.burnToken, SEPOLIA.usdc);
  assert.equal(built.args.amount, 10_500_000n);
  assert.equal(built.args.maxFee, 1_260n);
  assert.equal(built.args.minFinalityThreshold, 1000);
  assert.equal(decodeStellarForwarderHookData(built.hookData), BUYER);

  const decoded = decodeFunctionData({
    abi: tokenMessengerV2Abi,
    data: built.request.data,
  });
  assert.equal(decoded.functionName, "depositForBurnWithHook");
  const [amount, domain, mint, burnToken, caller, maxFee, threshold, hook] =
    decoded.args as [
      bigint,
      number,
      `0x${string}`,
      `0x${string}`,
      `0x${string}`,
      bigint,
      number,
      `0x${string}`,
    ];
  assert.equal(amount, 10_500_000n);
  assert.equal(domain, 27);
  assert.equal(mint, forwarder);
  assert.equal(caller, forwarder);
  assert.equal(burnToken, SEPOLIA.usdc);
  assert.equal(maxFee, 1_260n);
  assert.equal(threshold, 1000);
  assert.equal(decodeStellarForwarderHookData(hook), BUYER);

  // Standard finality (2000) keeps the same forwarder invariant.
  const standard = buildBurnRequest({
    chain: SEPOLIA,
    recipient: VOUCHER1,
    amount6: 2_000_000n,
    maxFee6: 0n,
    minFinalityThreshold: 2000,
  });
  assert.equal(standard.args.minFinalityThreshold, 2000);
  assert.equal(decodeStellarForwarderHookData(standard.hookData), VOUCHER1);
  assert.equal(standard.args.mintRecipient, forwarder);

  // A different recipient must only change hook data, never the mint recipient.
  const other = buildBurnRequest({
    chain: SEPOLIA,
    recipient: VOUCHER2,
    amount6: 2_000_000n,
    maxFee6: 0n,
  });
  assert.equal(other.args.mintRecipient, built.args.mintRecipient);
  assert.equal(other.args.destinationCaller, built.args.destinationCaller);
  assert.notEqual(other.hookData, built.hookData);

  assert.throws(
    () => buildBurnRequest({ chain: SEPOLIA, recipient: SELLER.slice(0, 55), amount6: 1n, maxFee6: 0n }),
    /valid Stellar G account/i,
  );
  assert.throws(
    () => buildBurnRequest({ chain: SEPOLIA, recipient: BUYER, amount6: 0n, maxFee6: 0n }),
    /greater than zero/i,
  );
  assert.throws(
    () => buildBurnRequest({ chain: SEPOLIA, recipient: BUYER, amount6: 100n, maxFee6: 101n }),
    /cannot exceed/i,
  );
  assert.throws(
    () => buildBurnRequest({ chain: SEPOLIA, recipient: BUYER, amount6: 100n, maxFee6: 0n, minFinalityThreshold: 1500 }),
    /Unsupported finality/i,
  );
});

test("buildApproveRequest approves TokenMessengerV2 on the chain's USDC token for the exact amount", () => {
  const request = buildApproveRequest(SEPOLIA, 10_500_000n);
  assert.equal(request.to, SEPOLIA.usdc);
  assert.equal(request.value, "0x0");
  const decoded = decodeFunctionData({ abi: [{
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }],
    outputs: [{ type: "bool" }],
  }], data: request.data });
  assert.equal(decoded.functionName, "approve");
  assert.deepEqual(decoded.args, [SEPOLIA.tokenMessenger, 10_500_000n]);
  assert.throws(() => buildApproveRequest(SEPOLIA, 0n), /greater than zero/i);
});

test("top-up recipients include buyer, active vouchers and self, never the seller", () => {
  const recipients = topUpRecipients(
    { seller: SELLER, buyer: BUYER },
    [
      { voucher: VOUCHER1, status: "Active" },
      { voucher: VOUCHER2, status: "Refunded" },
      { voucher: HELPER, status: "Active" },
    ],
    BUYER,
  );
  assert.deepEqual(
    recipients.map((r) => [r.address, r.kind]),
    [
      [BUYER, "buyer"],
      [VOUCHER1, "voucher"],
      [HELPER, "voucher"],
    ],
  );
  assert.equal(recipients[0].isViewer, true);

  const helperView = topUpRecipients(
    { seller: SELLER, buyer: BUYER },
    [{ voucher: VOUCHER1, status: "Active" }],
    HELPER,
  );
  assert.equal(defaultTopUpRecipient(helperView)?.kind, "self");
  assert.equal(defaultTopUpRecipient(helperView)?.address, HELPER);

  // An active voucher opening the page defaults to topping up their own account.
  const voucherView = topUpRecipients(
    { seller: SELLER, buyer: BUYER },
    [{ voucher: VOUCHER1, status: "Active" }],
    VOUCHER1,
  );
  assert.equal(defaultTopUpRecipient(voucherView)?.address, VOUCHER1);
  assert.equal(defaultTopUpRecipient(voucherView)?.isViewer, true);

  const sellerView = topUpRecipients({ seller: SELLER, buyer: BUYER }, [], SELLER);
  assert.equal(sellerView.some((r) => r.address === SELLER), false);
  assert.equal(sellerView.length, 1);
  assert.equal(defaultTopUpRecipient([]), null);

  assert.equal(
    canShowTopUp({ seller: SELLER, buyer: BUYER, status: "Accepted", balance: 1n }, BUYER),
    true,
  );
  assert.equal(
    canShowTopUp({ seller: SELLER, buyer: BUYER, status: "Pending", balance: 1n }, SELLER),
    false,
  );
  assert.equal(
    canShowTopUp({ seller: SELLER, buyer: BUYER, status: "PaidLate", balance: 0n }, BUYER),
    false,
  );
  assert.equal(
    canShowTopUp({ seller: SELLER, buyer: BUYER, status: "Accepted", balance: 0n }, BUYER),
    false,
  );
});

test("recipient account readiness explains missing funding or trustline", () => {
  assert.match(recipientAccountProblem({ funded: false, hasTrustline: false }) ?? "", /not funded/i);
  assert.match(recipientAccountProblem({ funded: true, hasTrustline: false }) ?? "", /no USDC trustline/i);
  assert.equal(recipientAccountProblem({ funded: true, hasTrustline: true }), null);
});

test("Iris message parsing waits for complete attestations and validates bytes", () => {
  assert.deepEqual(parseIrisMessageResponse({ messages: [] }), {
    status: "pending",
    reason: "not_indexed",
    delayReason: null,
  });
  assert.deepEqual(
    parseIrisMessageResponse({
      messages: [{ status: "pending_confirmations", delayReason: "insufficient_fee" }],
    }),
    { status: "pending", reason: "pending_confirmations", delayReason: "insufficient_fee" },
  );
  assert.deepEqual(
    parseIrisMessageResponse({
      messages: [{ status: "complete", message: "0xAA", attestation: "0xBB" }],
    }),
    { status: "complete", message: "0xaa", attestation: "0xbb", delayReason: null },
  );
  assert.throws(
    () => parseIrisMessageResponse({ messages: [{ status: "complete", message: "0xaa" }] }),
    /missing/i,
  );
  assert.throws(() => parseIrisMessageResponse(null), /unexpected response/i);
  assert.throws(() => parseIrisMessageResponse({ error: "boom" }), /boom/);
  assert.throws(() => parseIrisMessageResponse({ messages: [{ status: 3 }] }), /no status/i);
  assert.match(attestationWaitingText("not_indexed"), /not indexed/i);
  assert.match(attestationWaitingText("pending_confirmations"), /finality/i);
  assert.match(attestationWaitingText("weird_reason"), /weird reason/);
});

test("Iris fetchers use lowercase EVM hashes, treat 404 as not indexed, and surface errors", async () => {
  let requestedUrl = "";
  const feeQuote = await fetchIrisFeeQuote(0, 27, (async (url: string | URL | Request) => {
    requestedUrl = String(url);
    return new Response(
      JSON.stringify([{ finalityThreshold: 1000, minimumFee: 1 }]),
      { status: 200 },
    );
  }) as typeof fetch);
  assert.equal(
    requestedUrl,
    "https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/0/27",
  );
  assert.deepEqual(feeQuote, {
    sourceDomain: 0,
    destinationDomain: 27,
    fastFeeBps: 1,
    standardFeeBps: null,
  });

  const hash = `0x${"AB".repeat(32)}`;
  requestedUrl = "";
  const pending = await fetchIrisMessage(0, hash, (async (url: string | URL | Request) => {
    requestedUrl = String(url);
    return new Response("not found", { status: 404 });
  }) as typeof fetch);
  assert.equal(pending.status, "pending");
  assert.match(requestedUrl, new RegExp(`transactionHash=0x${"ab".repeat(32)}$`));

  const complete = await fetchIrisMessage(0, hash, (async () =>
    new Response(
      JSON.stringify({
        messages: [{ status: "complete", message: "0x1234", attestation: "0xabcd" }],
      }),
      { status: 200 },
    )) as typeof fetch);
  assert.deepEqual(complete, {
    status: "complete",
    message: "0x1234",
    attestation: "0xabcd",
    delayReason: null,
  });

  await assert.rejects(() => fetchIrisMessage(0, "0x1234"), /Invalid EVM burn/);
  await assert.rejects(
    () => fetchIrisMessage(0, hash, (async () => new Response("bad", { status: 500 })) as typeof fetch),
    /HTTP 500/,
  );
  await assert.rejects(
    () => fetchIrisFeeQuote(0, 27, (async () => { throw new TypeError("fetch failed"); }) as typeof fetch),
    /Could not reach Circle's fee service/,
  );
});

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(key: string) { return map.has(key) ? map.get(key)! : null; },
    key(index: number) { return Array.from(map.keys())[index] ?? null; },
    removeItem(key: string) { map.delete(key); },
    setItem(key: string, value: string) { map.set(key, value); },
  };
}

function samplePending(overrides: Partial<PendingTopUp> = {}): PendingTopUp {
  return {
    version: 1,
    debtId: "5",
    chainKey: "ethereum-sepolia",
    sourceDomain: 0,
    recipient: BUYER,
    amount6: "2000000",
    maxFee6: "240",
    feeBps: 1,
    burnTxHash: `0x${"12".repeat(32)}`,
    stage: "burn_submitted",
    message: null,
    attestation: null,
    mintTxHash: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

test("pending top-ups persist per debt, validate strictly, and cap records", () => {
  const storage = memoryStorage();
  const record = samplePending();
  assert.equal(parsePendingTopUp(record)?.burnTxHash, record.burnTxHash);
  assert.equal(savePendingTopUp(record, storage), true);
  assert.equal(savePendingTopUp(samplePending({ burnTxHash: `0x${"34".repeat(32)}`, createdAt: 2000 }), storage), true);
  assert.equal(loadPendingTopUps(5n, storage).length, 2);
  assert.equal(loadPendingTopUps(5n, storage)[0].createdAt, 2000);
  assert.equal(loadPendingTopUps(6n, storage).length, 0);
  assert.equal(storage.getItem(PENDING_TOPUP_STORAGE_KEY)?.includes("vouch"), false);

  // Replacing the same burn tx hash keeps one record.
  assert.equal(savePendingTopUp(samplePending({ stage: "burn_confirmed", updatedAt: 1500 }), storage), true);
  assert.equal(loadPendingTopUps(5n, storage).length, 2);
  assert.equal(loadPendingTopUps(5n, storage).find((r) => r.stage === "burn_confirmed")?.burnTxHash, record.burnTxHash);

  // Attested/minted stages require raw bytes and a Stellar tx hash.
  assert.equal(parsePendingTopUp(samplePending({ stage: "attested" })), null);
  assert.equal(
    parsePendingTopUp(samplePending({ stage: "attested", message: "0xaa", attestation: "0xbb" }))?.stage,
    "attested",
  );
  assert.equal(parsePendingTopUp(samplePending({ stage: "minted", message: "0xaa", attestation: "0xbb" })), null);
  assert.equal(
    parsePendingTopUp(samplePending({
      stage: "minted",
      message: "0xaa",
      attestation: "0xbb",
      mintTxHash: "a".repeat(64),
    }))?.mintTxHash,
    "a".repeat(64),
  );

  // Tampered fields are rejected instead of trusted.
  assert.equal(parsePendingTopUp({ ...record, version: 2 }), null);
  assert.equal(parsePendingTopUp({ ...record, sourceDomain: 6 }), null);
  assert.equal(parsePendingTopUp({ ...record, chainKey: "base-sepolia" }), null);
  assert.equal(parsePendingTopUp({ ...record, chainKey: "toString" }), null);
  assert.equal(parsePendingTopUp({ ...record, recipient: SELLER.slice(0, 10) }), null);
  assert.equal(parsePendingTopUp({ ...record, amount6: "0" }), null);
  assert.equal(parsePendingTopUp({ ...record, amount6: "01" }), null);
  assert.equal(parsePendingTopUp({ ...record, amount6: "-5" }), null);
  assert.equal(parsePendingTopUp({ ...record, feeBps: 10_001 }), null);
  assert.equal(parsePendingTopUp({ ...record, stage: "flying" }), null);
  assert.equal(parsePendingTopUp({ ...record, burnTxHash: "0x1234" }), null);

  // Corrupt raw storage is ignored rather than crashing the page.
  storage.setItem(PENDING_TOPUP_STORAGE_KEY, "{not json");
  assert.deepEqual(loadPendingTopUps(5n, storage), []);

  assert.equal(removePendingTopUp(record.burnTxHash, storage), true);
  assert.equal(loadPendingTopUps(5n, storage).length, 0);
});

test("pending top-ups cap at 12 records and report when storage is unavailable", () => {
  const storage = memoryStorage();
  for (let i = 0; i < 15; i += 1) {
    savePendingTopUp(
      samplePending({
        burnTxHash: `0x${i.toString(16).padStart(64, "0")}`,
        createdAt: 1000 + i,
      }),
      storage,
    );
  }
  const stored = JSON.parse(storage.getItem(PENDING_TOPUP_STORAGE_KEY) as string);
  assert.equal(stored.length, 12);
  assert.equal(savePendingTopUp(samplePending(), null), false);
  assert.deepEqual(loadPendingTopUps(5n, null), []);
});
