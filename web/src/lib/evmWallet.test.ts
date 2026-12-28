import assert from "node:assert/strict";
import test from "node:test";
import { CCTP_CHAINS, buildBurnRequest } from "./cctp";
import {
  EvmWalletError,
  describeEvmError,
  formatNativeBalance,
  getAuthorizedEvmAccounts,
  getEvmChainId,
  getInjectedEvmProvider,
  requestEvmAccount,
  sendEvmTransaction,
  subscribeEvmProvider,
  switchEvmChain,
  type Eip1193Provider,
} from "./evmWallet";

const SEPOLIA = CCTP_CHAINS["ethereum-sepolia"];
const OWNER = `0x${"11".repeat(20)}` as `0x${string}`;
const OTHER = `0x${"22".repeat(20)}` as `0x${string}`;
const TX_HASH = `0x${"ab".repeat(32)}` as `0x${string}`;
const BUYER = "GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A";

type Listener = (...args: unknown[]) => void;

function makeProvider(
  handlers: Record<string, (params?: unknown) => unknown>,
): {
  provider: Eip1193Provider;
  calls: Array<{ method: string; params?: unknown }>;
  emit: (event: string, ...args: unknown[]) => void;
  listenerCount: (event: string) => number;
} {
  const listeners = new Map<string, Set<Listener>>();
  const calls: Array<{ method: string; params?: unknown }> = [];
  const provider: Eip1193Provider = {
    async request({ method, params }) {
      calls.push({ method, params });
      const handler = handlers[method];
      if (!handler) {
        throw Object.assign(new Error(`Unsupported method ${method}`), {
          code: 4200,
        });
      }
      return handler(params);
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    removeListener(event, listener) {
      listeners.get(event)?.delete(listener);
    },
  };
  return {
    provider,
    calls,
    emit(event, ...args) {
      for (const listener of listeners.get(event) ?? []) listener(...args);
    },
    listenerCount(event) {
      return listeners.get(event)?.size ?? 0;
    },
  };
}

test("describeEvmError maps wallet rejection, pending, chain, gas, nonce and RPC errors", () => {
  const rejected = describeEvmError({ code: 4001, message: "User denied transaction signature" });
  assert.ok(rejected instanceof EvmWalletError);
  assert.match(rejected.message, /cancelled/i);
  assert.match(rejected.message, /Nothing was sent/i);
  assert.match(rejected.detail ?? "", /User denied/);

  assert.match(describeEvmError({ code: -32002, message: "already pending" }).message, /already has a pending request/i);
  assert.match(describeEvmError({ code: 4900, message: "disconnected" }).message, /disconnected/i);
  assert.match(describeEvmError({ code: 4100, message: "unauthorized" }).message, /has not authorized/i);
  assert.match(
    describeEvmError({ code: 4902, message: "Unrecognized chain ID" }).message,
    /not in your EVM wallet yet/i,
  );
  assert.match(
    describeEvmError({ message: "insufficient funds for gas" }).message,
    /Not enough Sepolia ETH/i,
  );
  assert.match(
    describeEvmError({ message: "nonce too low" }).message,
    /transaction count is out of sync/i,
  );
  assert.match(
    describeEvmError({ message: "replacement transaction underpriced" }).message,
    /still has this transaction pending/i,
  );
  assert.match(
    describeEvmError(new TypeError("fetch failed")).message,
    /public Ethereum Sepolia RPC/i,
  );
  assert.match(
    describeEvmError({ shortMessage: "execution reverted: ERC20: transfer amount exceeds balance" }).message,
    /simulation reverted/i,
  );

  // Nested viem-style cause codes are discovered.
  const nested = describeEvmError({
    message: "outer failure",
    cause: { code: 4001, shortMessage: "user rejected" },
  });
  assert.match(nested.message, /cancelled/i);

  const passthrough = new EvmWalletError("Already friendly", { detail: "x" });
  assert.equal(describeEvmError(passthrough), passthrough);

  const unknown = describeEvmError({ message: "whatever happened" });
  assert.match(unknown.message, /whatever happened/);
  assert.match(describeEvmError("plain failure").message, /plain failure/);
  assert.match(describeEvmError(null).message, /request failed/i);
});

test("getInjectedEvmProvider reads window.ethereum only when it has a request function", () => {
  const scope = globalThis as { window?: unknown };
  const original = scope.window;
  try {
    delete scope.window;
    assert.equal(getInjectedEvmProvider(), null);
    scope.window = {};
    assert.equal(getInjectedEvmProvider(), null);
    scope.window = { ethereum: { request: "nope" } };
    assert.equal(getInjectedEvmProvider(), null);
    const provider = { request: async () => null };
    scope.window = { ethereum: provider };
    assert.equal(getInjectedEvmProvider(), provider);
  } finally {
    if (original === undefined) delete scope.window;
    else scope.window = original;
  }
});

test("chain id and account reads parse valid values and normalize addresses", async () => {
  const hex = makeProvider({ eth_chainId: () => "0xaa36a7" });
  assert.equal(await getEvmChainId(hex.provider), 11155111);
  const dec = makeProvider({ eth_chainId: () => 84532 });
  assert.equal(await getEvmChainId(dec.provider), 84532);
  const str = makeProvider({ eth_chainId: () => "11155111" });
  assert.equal(await getEvmChainId(str.provider), 11155111);
  const bad = makeProvider({ eth_chainId: () => "nope" });
  await assert.rejects(() => getEvmChainId(bad.provider), /invalid chain id/i);

  const accounts = makeProvider({
    eth_accounts: () => [`0x${"AB".repeat(20)}`, "not-an-address", 123],
  });
  assert.deepEqual(await getAuthorizedEvmAccounts(accounts.provider), [
    `0x${"ab".repeat(20)}`,
  ]);
  const failing = makeProvider({
    eth_accounts: () => {
      throw new Error("locked");
    },
  });
  assert.deepEqual(await getAuthorizedEvmAccounts(failing.provider), []);

  const requested = makeProvider({
    eth_requestAccounts: () => [`0x${"CD".repeat(20)}`],
  });
  assert.equal(await requestEvmAccount(requested.provider), `0x${"cd".repeat(20)}`);

  const empty = makeProvider({ eth_requestAccounts: () => [] });
  await assert.rejects(() => requestEvmAccount(empty.provider), /did not return an account/i);

  const denied = makeProvider({
    eth_requestAccounts: () => {
      throw { code: 4001, message: "User rejected" };
    },
  });
  await assert.rejects(() => requestEvmAccount(denied.provider), /cancelled/i);
});

test("switchEvmChain switches directly, or adds the chain after 4902 and verifies", async () => {
  let chainId = SEPOLIA.chainId;
  const direct = makeProvider({
    wallet_switchEthereumChain: (params) => {
      const requested = (params as Array<{ chainId: string }>)[0].chainId;
      chainId = parseInt(requested, 16);
      return null;
    },
    eth_chainId: () => `0x${chainId.toString(16)}`,
  });
  assert.equal(await switchEvmChain(direct.provider, SEPOLIA), SEPOLIA.chainId);
  assert.deepEqual(
    direct.calls.map((call) => call.method),
    ["wallet_switchEthereumChain", "eth_chainId"],
  );

  // Wallet does not know the chain: add it, and the wallet switches during add.
  let added = false;
  const addSwitches = makeProvider({
    wallet_switchEthereumChain: () => {
      throw Object.assign(new Error("Unrecognized chain ID"), { code: 4902 });
    },
    wallet_addEthereumChain: (params) => {
      added = true;
      const config = (params as Array<Record<string, unknown>>)[0];
      assert.equal(config.chainId, SEPOLIA.chainIdHex);
      assert.equal(config.chainName, SEPOLIA.label);
      assert.deepEqual(config.rpcUrls, [SEPOLIA.rpcUrls[0]]);
      chainId = SEPOLIA.chainId;
      return null;
    },
    eth_chainId: () => `0x${chainId.toString(16)}`,
  });
  assert.equal(await switchEvmChain(addSwitches.provider, SEPOLIA), SEPOLIA.chainId);
  assert.equal(added, true);
  assert.deepEqual(
    addSwitches.calls.map((call) => call.method),
    [
      "wallet_switchEthereumChain",
      "wallet_addEthereumChain",
      "eth_chainId",
      "eth_chainId",
    ],
  );

  // Some wallets do not switch on add: verify and nudge with a second switch.
  chainId = 1;
  let switchAttempts = 0;
  const addWithoutSwitch = makeProvider({
    wallet_switchEthereumChain: (params) => {
      switchAttempts += 1;
      const requested = (params as Array<{ chainId: string }>)[0].chainId;
      if (switchAttempts === 1) {
        throw { code: 4902, message: "unknown chain" };
      }
      chainId = parseInt(requested, 16);
      return null;
    },
    wallet_addEthereumChain: () => null,
    eth_chainId: () => `0x${chainId.toString(16)}`,
  });
  assert.equal(await switchEvmChain(addWithoutSwitch.provider, SEPOLIA), SEPOLIA.chainId);
  assert.equal(switchAttempts, 2);

  // Still on the wrong chain after all attempts: explicit error.
  const stuck = makeProvider({
    wallet_switchEthereumChain: () => {
      throw { code: 4902, message: "unknown chain" };
    },
    wallet_addEthereumChain: () => null,
    eth_chainId: () => "0x1",
  });
  await assert.rejects(
    () => switchEvmChain(stuck.provider, SEPOLIA),
    /still on chain 1/i,
  );

  // Rejection during switch is reported as a cancellation, not an add attempt.
  const cancelled = makeProvider({
    wallet_switchEthereumChain: () => {
      throw { code: 4001, message: "User rejected" };
    },
    wallet_addEthereumChain: () => {
      throw new Error("must not add after rejection");
    },
  });
  await assert.rejects(() => switchEvmChain(cancelled.provider, SEPOLIA), /cancelled/i);
});

test("sendEvmTransaction forwards the exact call, validates the hash and maps errors", async () => {
  const built = buildBurnRequest({
    chain: SEPOLIA,
    recipient: BUYER,
    amount6: 2_000_000n,
    maxFee6: 240n,
  });
  const fake = makeProvider({ eth_sendTransaction: () => TX_HASH });
  const hash = await sendEvmTransaction(fake.provider, OWNER, built.request);
  assert.equal(hash, TX_HASH);
  assert.deepEqual(fake.calls[0], {
    method: "eth_sendTransaction",
    params: [
      {
        from: OWNER,
        to: SEPOLIA.tokenMessenger,
        data: built.request.data,
        value: "0x0",
      },
    ],
  });

  const upper = makeProvider({ eth_sendTransaction: () => `0x${"AB".repeat(32)}` });
  assert.equal(await sendEvmTransaction(upper.provider, OWNER, built.request), TX_HASH);

  const invalid = makeProvider({ eth_sendTransaction: () => "0x1234" });
  await assert.rejects(
    () => sendEvmTransaction(invalid.provider, OWNER, built.request),
    /invalid transaction hash/i,
  );

  const rejected = makeProvider({
    eth_sendTransaction: () => {
      throw { code: 4001, message: "User rejected" };
    },
  });
  await assert.rejects(
    () => sendEvmTransaction(rejected.provider, OWNER, built.request),
    /cancelled/i,
  );
});

test("subscribeEvmProvider forwards normalized events and unsubscribes cleanly", () => {
  const fake = makeProvider({});
  const seen: unknown[] = [];
  const unsubscribe = subscribeEvmProvider(fake.provider, {
    onAccounts: (accounts) => seen.push(["accounts", accounts]),
    onChain: (chainId) => seen.push(["chain", chainId]),
    onDisconnect: () => seen.push(["disconnect"]),
  });
  assert.equal(fake.listenerCount("accountsChanged"), 1);
  assert.equal(fake.listenerCount("chainChanged"), 1);
  assert.equal(fake.listenerCount("disconnect"), 1);

  fake.emit("accountsChanged", [`0x${"AB".repeat(20)}`, "bad"]);
  fake.emit("chainChanged", "0xaa36a7");
  fake.emit("chainChanged", "invalid");
  fake.emit("disconnect");

  unsubscribe();
  assert.equal(fake.listenerCount("accountsChanged"), 0);
  assert.equal(fake.listenerCount("chainChanged"), 0);
  assert.equal(fake.listenerCount("disconnect"), 0);
  fake.emit("accountsChanged", [OTHER]);
  fake.emit("chainChanged", 1);

  assert.deepEqual(seen, [
    ["accounts", [`0x${"ab".repeat(20)}`]],
    ["chain", 11155111],
    ["disconnect"],
  ]);

  // Providers without event support are fine.
  const noEvents: Eip1193Provider = { request: async () => null };
  assert.doesNotThrow(() => subscribeEvmProvider(noEvents, {})());
});

test("formatNativeBalance trims trailing zeros and keeps the chain symbol", () => {
  assert.equal(formatNativeBalance(SEPOLIA, 0n), "0 ETH");
  assert.equal(formatNativeBalance(SEPOLIA, 1_000_000_000_000_000_000n), "1 ETH");
  assert.equal(formatNativeBalance(SEPOLIA, 12_345_678_900_000_000n), "0.0123 ETH");
  assert.equal(formatNativeBalance(SEPOLIA, 1n), "<0.0001 ETH");
  assert.equal(
    formatNativeBalance(CCTP_CHAINS["base-sepolia"], 1_234_500_000_000_000n),
    "0.0012 ETH",
  );
  assert.equal(formatNativeBalance(SEPOLIA, 2_000_000_000_000_000_000n), "2 ETH");
});
