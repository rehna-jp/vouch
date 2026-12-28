import {
  createPublicClient,
  defineChain,
  erc20Abi,
  fallback,
  formatEther,
  http,
  type Hex,
  type PublicClient,
} from "viem";
import type { CctpChainConfig, EvmAddress, EvmCallRequest } from "./cctp";

/**
 * Minimal EIP-1193 surface used by injected EVM wallets (MetaMask, Rabby,
 * Coinbase Wallet extension, etc.). We do not depend on a wallet SDK.
 */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

/** A user-facing EVM wallet / RPC failure with optional technical detail. */
export class EvmWalletError extends Error {
  readonly detail?: string;

  constructor(message: string, options: { detail?: string } = {}) {
    super(message);
    this.name = "EvmWalletError";
    this.detail = options.detail;
  }
}

interface ErrorShape {
  code?: unknown;
  message?: unknown;
  shortMessage?: unknown;
  details?: unknown;
  cause?: unknown;
  name?: unknown;
}

function errorChain(error: unknown): ErrorShape[] {
  const chain: ErrorShape[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth += 1) {
    const shape = current as ErrorShape;
    chain.push(shape);
    current = shape.cause;
  }
  return chain;
}

function findErrorCode(error: unknown): number | null {
  for (const shape of errorChain(error)) {
    const code = Number(shape.code);
    if (Number.isFinite(code)) return code;
  }
  return null;
}

function collectErrorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    parts.push(trimmed);
  };
  for (const shape of errorChain(error)) {
    push(shape.shortMessage);
    push(shape.message);
    push(shape.details);
  }
  if (error instanceof Error) push(error.message);
  else if (typeof error === "string") push(error);
  return parts.join(" | ");
}

function truncateDetail(text: string): string | undefined {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  return normalized.length > 700 ? `${normalized.slice(0, 700)}…` : normalized;
}

/**
 * Maps injected-wallet, viem and public-RPC failures to plain sentences.
 * Rejections always say nothing was sent; never leaks or guesses a tx hash.
 */
export function describeEvmError(error: unknown): EvmWalletError {
  if (error instanceof EvmWalletError) return error;
  const code = findErrorCode(error);
  const text = collectErrorText(error);
  const detail = truncateDetail(text);

  if (
    code === 4001 ||
    /user rejected|user denied|rejected the request|denied transaction signature|request rejected|user cancelled|user canceled|cancelled by user/i.test(
      text,
    )
  ) {
    return new EvmWalletError(
      "You cancelled the wallet request, or the wallet declined it. Nothing was sent.",
      { detail },
    );
  }
  if (code === -32002 || /already pending|request already pending/i.test(text)) {
    return new EvmWalletError(
      "Your EVM wallet already has a pending request. Open the wallet extension and finish or dismiss it first.",
      { detail },
    );
  }
  if (code === 4900 || code === 4901 || /disconnected|not connected/i.test(text)) {
    return new EvmWalletError(
      "The EVM wallet is disconnected. Connect it again and retry.",
      { detail },
    );
  }
  if (code === 4100) {
    return new EvmWalletError(
      "The EVM wallet has not authorized this site. Connect it again and approve the connection.",
      { detail },
    );
  }
  if (
    code === 4902 ||
    /unrecognized chain|unknown chain|chain .* not added|try adding the chain/i.test(text)
  ) {
    return new EvmWalletError(
      "This network is not in your EVM wallet yet. Use the network switch button to add it, then try again.",
      { detail },
    );
  }
  if (
    /insufficient funds|insufficient balance|does not have enough funds|insufficient funds for gas/i.test(
      text,
    )
  ) {
    return new EvmWalletError(
      "Not enough Sepolia ETH to pay the gas fee for this transaction. Add Sepolia ETH to your EVM wallet.",
      { detail },
    );
  }
  if (/nonce too low|nonce has already been used|invalid nonce/i.test(text)) {
    return new EvmWalletError(
      "The wallet's transaction count is out of sync with Sepolia. Wait for any pending transaction, reset the wallet account activity if needed, then try again.",
      { detail },
    );
  }
  if (/replacement transaction underpriced|already known|transaction already imported/i.test(text)) {
    return new EvmWalletError(
      "The wallet still has this transaction pending or already submitted. Check the wallet's activity before trying again.",
      { detail },
    );
  }
  if (
    /fetch failed|failed to fetch|networkerror|network error|econn|timeout|timed out|HTTP request failed|429|502|503|504/i.test(
      text,
    )
  ) {
    return new EvmWalletError(
      "Could not reach a public Ethereum Sepolia RPC. Check your connection and try again.",
      { detail },
    );
  }
  if (/reverted|execution reverted|call reverted/i.test(text)) {
    return new EvmWalletError(
      "The transaction would fail on Sepolia (simulation reverted). Nothing was sent. Check your USDC balance, allowance and Sepolia ETH, then try again.",
      { detail },
    );
  }
  const firstLine = detail?.split(" | ")[0] ?? "";
  return new EvmWalletError(
    firstLine
      ? `The EVM wallet request failed: ${firstLine}`
      : "The EVM wallet request failed. Check your wallet and try again.",
    { detail },
  );
}

/** Returns an injected EVM wallet provider if one is present, else null. */
export function getInjectedEvmProvider(): Eip1193Provider | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { ethereum?: unknown }).ethereum;
  if (
    candidate &&
    typeof candidate === "object" &&
    "request" in candidate &&
    typeof (candidate as { request?: unknown }).request === "function"
  ) {
    return candidate as Eip1193Provider;
  }
  return null;
}

function parseChainId(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string") {
    if (/^0x[0-9a-fA-F]+$/.test(value)) return parseInt(value, 16);
    if (/^\d+$/.test(value)) return Number(value);
  }
  return null;
}

function parseAccounts(value: unknown): EvmAddress[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is EvmAddress =>
        typeof item === "string" && /^0x[0-9a-fA-F]{40}$/.test(item),
    )
    .map((item) => item.toLowerCase() as EvmAddress);
}

/** Reads the current chain id from the injected EVM wallet. */
export async function getEvmChainId(provider: Eip1193Provider): Promise<number> {
  try {
    const result = await provider.request({ method: "eth_chainId" });
    const chainId = parseChainId(result);
    if (chainId === null) throw new Error("The wallet returned an invalid chain id.");
    return chainId;
  } catch (error) {
    throw describeEvmError(error);
  }
}

/** Returns already-authorized EVM accounts without prompting the wallet. */
export async function getAuthorizedEvmAccounts(
  provider: Eip1193Provider,
): Promise<EvmAddress[]> {
  try {
    const result = await provider.request({ method: "eth_accounts" });
    return parseAccounts(result);
  } catch {
    return [];
  }
}

/** Prompts the wallet to connect and returns the selected EVM account. */
export async function requestEvmAccount(
  provider: Eip1193Provider,
): Promise<EvmAddress> {
  let result: unknown;
  try {
    result = await provider.request({ method: "eth_requestAccounts" });
  } catch (error) {
    throw describeEvmError(error);
  }
  const [account] = parseAccounts(result);
  if (!account) {
    throw new EvmWalletError(
      "The EVM wallet did not return an account. Unlock it and try again.",
    );
  }
  return account;
}

async function requestChainSwitch(
  provider: Eip1193Provider,
  chain: CctpChainConfig,
): Promise<void> {
  await provider.request({
    method: "wallet_switchEthereumChain",
    params: [{ chainId: chain.chainIdHex }],
  });
}

function isUnknownChainError(error: unknown): boolean {
  const code = findErrorCode(error);
  const text = collectErrorText(error);
  return (
    code === 4902 ||
    /unrecognized chain|unknown chain|chain .* not added|try adding the chain/i.test(
      text,
    )
  );
}

/**
 * Switches the injected EVM wallet to the CCTP source chain. Adds the chain
 * first when the wallet does not know it (EIP-3085 / error 4902).
 */
export async function switchEvmChain(
  provider: Eip1193Provider,
  chain: CctpChainConfig,
): Promise<number> {
  let switched = false;
  try {
    await requestChainSwitch(provider, chain);
    switched = true;
  } catch (error) {
    if (!isUnknownChainError(error)) throw describeEvmError(error);
  }

  if (!switched) {
    try {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chain.chainIdHex,
            chainName: chain.label,
            nativeCurrency: chain.nativeCurrency,
            rpcUrls: [chain.rpcUrls[0]],
            blockExplorerUrls: [chain.explorerBase],
          },
        ],
      });
    } catch (error) {
      throw describeEvmError(error);
    }
    // Some wallets switch as part of add; others do not. Verify and nudge once.
    const afterAdd = await getEvmChainId(provider);
    if (afterAdd !== chain.chainId) {
      try {
        await requestChainSwitch(provider, chain);
      } catch (error) {
        // The final chain check below reports a clear "still on chain X"
        // message if the wallet still refuses the switch after adding.
        if (!isUnknownChainError(error)) throw describeEvmError(error);
      }
    }
  }

  const current = await getEvmChainId(provider);
  if (current !== chain.chainId) {
    throw new EvmWalletError(
      `The EVM wallet is still on chain ${current}. Switch it to ${chain.label} and try again.`,
    );
  }
  return current;
}

/** Sends one EVM transaction through the wallet; returns the real tx hash. */
export async function sendEvmTransaction(
  provider: Eip1193Provider,
  from: EvmAddress,
  request: EvmCallRequest,
): Promise<EvmAddress> {
  let result: unknown;
  try {
    result = await provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from,
          to: request.to,
          data: request.data,
          value: request.value,
        },
      ],
    });
  } catch (error) {
    throw describeEvmError(error);
  }
  if (typeof result !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(result)) {
    throw new EvmWalletError(
      "The EVM wallet returned an invalid transaction hash. Check the wallet activity before retrying.",
    );
  }
  return result.toLowerCase() as EvmAddress;
}

/** Subscribes to injected-wallet account/chain/disconnect events. */
export function subscribeEvmProvider(
  provider: Eip1193Provider,
  handlers: {
    onAccounts?: (accounts: EvmAddress[]) => void;
    onChain?: (chainId: number) => void;
    onDisconnect?: () => void;
  },
): () => void {
  if (!provider.on) return () => undefined;
  const onAccounts = (...args: unknown[]) => {
    handlers.onAccounts?.(parseAccounts(args[0]));
  };
  const onChain = (...args: unknown[]) => {
    const chainId = parseChainId(args[0]);
    if (chainId !== null) handlers.onChain?.(chainId);
  };
  const onDisconnect = () => {
    handlers.onDisconnect?.();
  };
  provider.on("accountsChanged", onAccounts);
  provider.on("chainChanged", onChain);
  provider.on("disconnect", onDisconnect);
  return () => {
    provider.removeListener?.("accountsChanged", onAccounts);
    provider.removeListener?.("chainChanged", onChain);
    provider.removeListener?.("disconnect", onDisconnect);
  };
}

// ---------------------------------------------------------------------------
// Public read-only RPC (balances, allowance, simulation, receipts)
// ---------------------------------------------------------------------------

const publicClients = new Map<string, PublicClient>();

function toViemChain(chain: CctpChainConfig) {
  return defineChain({
    id: chain.chainId,
    name: chain.label,
    nativeCurrency: chain.nativeCurrency,
    rpcUrls: {
      default: { http: [...chain.rpcUrls] },
    },
    blockExplorers: {
      default: { name: chain.blockExplorerName, url: chain.explorerBase },
    },
    testnet: true,
  });
}

/** Lazily creates one public client per configured chain (ordered fallback). */
export function getEvmPublicClient(chain: CctpChainConfig): PublicClient {
  const existing = publicClients.get(chain.key);
  if (existing) return existing;
  const client = createPublicClient({
    chain: toViemChain(chain),
    transport: fallback(
      chain.rpcUrls.map((url) =>
        http(url, { timeout: 15_000, retryCount: 1 }),
      ),
      { rank: false, retryCount: 1 },
    ),
  }) as PublicClient;
  publicClients.set(chain.key, client);
  return client;
}

export interface EvmAccountSnapshot {
  usdc6: bigint;
  nativeWei: bigint;
  allowance6: bigint;
}

/**
 * Reads USDC balance, native ETH balance and TokenMessengerV2 allowance from
 * public RPC. Read-only; never talks to Circle or the wallet.
 */
export async function readEvmAccountSnapshot(
  chain: CctpChainConfig,
  owner: EvmAddress,
): Promise<EvmAccountSnapshot> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) {
    throw new EvmWalletError("Connect an EVM wallet first.");
  }
  const client = getEvmPublicClient(chain);
  try {
    const [balance, nativeWei, allowance] = await Promise.all([
      client.readContract({
        address: chain.usdc,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [owner],
      }),
      client.getBalance({ address: owner }),
      client.readContract({
        address: chain.usdc,
        abi: erc20Abi,
        functionName: "allowance",
        args: [owner, chain.tokenMessenger],
      }),
    ]);
    return {
      usdc6: BigInt(balance),
      nativeWei: BigInt(nativeWei),
      allowance6: BigInt(allowance),
    };
  } catch (error) {
    const mapped = describeEvmError(error);
    if (mapped.message.startsWith("Could not reach a public Ethereum Sepolia RPC")) {
      throw mapped;
    }
    throw new EvmWalletError(
      `Could not read your USDC balance and allowance on ${chain.label} from a public RPC. Check your connection and try again.`,
      { detail: mapped.detail ?? mapped.message },
    );
  }
}

/**
 * Simulates a read-only call from `from` via `eth_call` before asking the
 * wallet to sign. Reverts become a clear error and never prompt the wallet.
 */
export async function simulateEvmCall(
  chain: CctpChainConfig,
  from: EvmAddress,
  request: EvmCallRequest,
): Promise<void> {
  const client = getEvmPublicClient(chain);
  try {
    await client.call({
      account: from,
      to: request.to,
      data: request.data,
      value: 0n,
    });
  } catch (error) {
    const mapped = describeEvmError(error);
    const reverted =
      /reverted|execution reverted|call reverted/i.test(
        mapped.detail ?? mapped.message,
      ) || /simulation/i.test(mapped.message);
    if (reverted) {
      throw new EvmWalletError(
        `The ${chain.label} simulation failed before any wallet prompt, so nothing was sent. Check your USDC balance, allowance and Sepolia ETH, then try again.`,
        { detail: mapped.detail ?? mapped.message },
      );
    }
    throw new EvmWalletError(
      `Could not simulate this transaction on ${chain.label} with a public RPC. Check your connection and try again.`,
      { detail: mapped.detail ?? mapped.message },
    );
  }
}

export type EvmReceiptStatus =
  | { status: "pending" }
  | { status: "success"; blockNumber: bigint }
  | { status: "reverted"; blockNumber: bigint };

/** Reads one receipt from public RPC. A missing receipt means still pending. */
export async function getEvmReceipt(
  chain: CctpChainConfig,
  txHash: string,
): Promise<EvmReceiptStatus> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new EvmWalletError("Invalid EVM transaction hash.");
  }
  const client = getEvmPublicClient(chain);
  try {
    const receipt = await client.getTransactionReceipt({ hash: txHash as Hex });
    return receipt.status === "success"
      ? { status: "success", blockNumber: receipt.blockNumber }
      : { status: "reverted", blockNumber: receipt.blockNumber };
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    const text = collectErrorText(error);
    if (
      name === "TransactionReceiptNotFoundError" ||
      name === "TransactionNotFoundError" ||
      /could not be found|transaction not found|not found/i.test(text)
    ) {
      return { status: "pending" };
    }
    const mapped = describeEvmError(error);
    throw new EvmWalletError(
      `Could not check this transaction on ${chain.label} with a public RPC. Check your connection and try again.`,
      { detail: mapped.detail ?? mapped.message },
    );
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Polls a public RPC until the receipt appears or `timeoutMs` elapses.
 * Returns `{ status: "pending" }` honestly on timeout rather than throwing,
 * so callers can persist/resume instead of assuming failure.
 */
export async function waitForEvmReceipt(
  chain: CctpChainConfig,
  txHash: string,
  options: { timeoutMs?: number; pollMs?: number; signal?: AbortSignal } = {},
): Promise<EvmReceiptStatus> {
  const timeoutMs = options.timeoutMs ?? 180_000;
  const pollMs = options.pollMs ?? 4_000;
  const startedAt = Date.now();
  for (;;) {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const receipt = await getEvmReceipt(chain, txHash);
    if (receipt.status !== "pending") return receipt;
    if (Date.now() - startedAt >= timeoutMs) return { status: "pending" };
    await sleep(pollMs, options.signal);
  }
}

/** Native gas-token balance display for the card, e.g. `0.0123 ETH`. */
export function formatNativeBalance(
  chain: CctpChainConfig,
  wei: bigint,
): string {
  const symbol = chain.nativeCurrency.symbol;
  if (wei === 0n) return `0 ${symbol}`;
  const [whole, fraction = ""] = formatEther(wei).split(".");
  const shown = (fraction + "0000").slice(0, 4).replace(/0+$/, "");
  if (whole === "0" && shown === "") return `<0.0001 ${symbol}`;
  return `${whole}${shown ? `.${shown}` : ""} ${symbol}`;
}
