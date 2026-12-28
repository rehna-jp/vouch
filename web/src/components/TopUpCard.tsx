import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActionFeedback } from "./ActionFeedback";
import { useAction } from "../hooks/useAction";
import { useResource } from "../hooks/useResource";
import { fetchAccountInfo, type AccountInfo } from "../lib/account";
import { mintAndForward } from "../lib/actions";
import {
  CCTP_CHAINS,
  FAST_FINALITY_THRESHOLD,
  MAX_SINGLE_BURN_6,
  STELLAR_CCTP,
  attestationWaitingText,
  canShowTopUp,
  defaultTopUpRecipient,
  evmTxUrl,
  fetchIrisFeeQuote,
  formatEvmUsdcInput,
  formatUsd6,
  loadPendingTopUps,
  parseEvmUsdcInput,
  recipientAccountProblem,
  removePendingTopUp,
  savePendingTopUp,
  visibleCctpChains,
  topUpRecipients,
  validateTopUpAmount,
  type CctpChainConfig,
  type CctpChainKey,
  type EvmAddress,
  type IrisFeeQuote,
  type PendingTopUp,
  type PendingTopUpStage,
  type TopUpRecipient,
} from "../lib/cctp";
import {
  formatUsdExact,
  shortAddress,
  txUrl,
  type Debt,
  type Guarantee,
} from "../lib/contract";
import { messageOf } from "../lib/errors";
import {
  EvmWalletError,
  describeEvmError,
  formatNativeBalance,
  getAuthorizedEvmAccounts,
  getEvmChainId,
  getInjectedEvmProvider,
  readEvmAccountSnapshot,
  requestEvmAccount,
  subscribeEvmProvider,
  switchEvmChain,
  type Eip1193Provider,
  type EvmAccountSnapshot,
} from "../lib/evmWallet";
import type { WalletSigner } from "../lib/signer";
import {
  TopUpFlowError,
  executeTopUpBurn,
  markPendingTopUpMinted,
  refreshPendingTopUp,
  topUpFeePreview,
  type TopUpBurnProgress,
} from "../lib/topUpFlow";

const STAGE_LABELS: Record<PendingTopUpStage, string> = {
  burn_submitted: "Burn submitted",
  burn_confirmed: "Waiting for Circle",
  attested: "Ready to mint",
  minted: "Minted on Stellar",
};

interface RowUiState {
  busy?: "checking" | "minting";
  note?: string;
  error?: string;
  detail?: string;
  reverted?: boolean;
}

interface UiError {
  message: string;
  detail?: string;
  txHash?: EvmAddress;
  burnTxHash?: EvmAddress;
  chainKey: CctpChainKey;
}

function shortEvmAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function shortEvmHash(hash: string): string {
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

function shortStellarHash(hash: string): string {
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

function toUiError(error: unknown, fallbackChainKey: CctpChainKey): UiError {
  if (error instanceof TopUpFlowError) {
    return {
      message: error.message,
      detail: error.detail,
      txHash: error.txHash,
      burnTxHash: error.burnTxHash,
      chainKey: fallbackChainKey,
    };
  }
  if (error instanceof EvmWalletError) {
    return {
      message: error.message,
      detail: error.detail,
      chainKey: fallbackChainKey,
    };
  }
  return {
    message: messageOf(error),
    detail: error instanceof Error ? error.name : undefined,
    chainKey: fallbackChainKey,
  };
}

function progressText(progress: TopUpBurnProgress): string {
  switch (progress.phase) {
    case "checking":
      return "Checking your source-chain USDC balance and allowance on public RPC…";
    case "approving":
      return "Simulating the exact USDC approval before opening your EVM wallet…";
    case "approval_wait":
      return "Approving the exact USDC amount. Waiting for confirmation — check your EVM wallet.";
    case "burn_simulating":
      return "Simulating the CCTP burn before opening your EVM wallet…";
    case "burn_signing":
      return "Confirm the burn in your EVM wallet.";
    case "burn_submitted":
      return "Burn submitted. Waiting for confirmation…";
    case "burn_waiting":
      return "The burn is still pending. It is saved below so you can check it again.";
    case "burn_confirmed":
      return "Burn confirmed. Asking Circle for the Fast Transfer attestation…";
    case "attestation_checking":
      return "Asking Circle's Iris service for the Fast Transfer attestation…";
    case "attestation_pending":
      return `${attestationWaitingText(progress.reason)}${
        progress.delayReason
          ? ` (Circle delay reason: ${progress.delayReason.replace(/_/g, " ")})`
          : ""
      }`;
    case "attested":
      return "Circle's attestation is ready. Mint on Stellar below to deliver the USDC.";
  }
}

/**
 * Layer 4 Card: Circle CCTP top-up into the buyer's, a voucher's, or the
 * connected helper's own Stellar account. The Vouch contract is never a CCTP
 * recipient; after the USDC lands, the user still calls Pay or Vouch.
 */
export function TopUpCard(props: {
  debt: Debt;
  guarantees: Guarantee[];
  viewer: string;
  signer: WalletSigner;
  onChanged: () => void;
}) {
  const chains = useMemo(() => visibleCctpChains(), []);
  if (chains.length === 0) return null;
  return <TopUpCardInner {...props} chains={chains} />;
}

function TopUpCardInner({
  debt,
  guarantees,
  viewer,
  signer,
  onChanged,
  chains,
}: {
  debt: Debt;
  guarantees: Guarantee[];
  viewer: string;
  signer: WalletSigner;
  onChanged: () => void;
  chains: CctpChainConfig[];
}) {
  const [chainKey, setChainKey] = useState<CctpChainKey>(chains[0].key);
  const chain =
    CCTP_CHAINS[chainKey] ?? chains[0];

  // Recipient selection (buyer, active vouchers, or the connected viewer).
  const recipients = useMemo(
    () => topUpRecipients(debt, guarantees, viewer),
    [debt, guarantees, viewer],
  );
  const [recipientAddress, setRecipientAddress] = useState(
    () => defaultTopUpRecipient(recipients)?.address ?? "",
  );
  useEffect(() => {
    if (recipients.some((recipient) => recipient.address === recipientAddress)) {
      return;
    }
    setRecipientAddress(defaultTopUpRecipient(recipients)?.address ?? "");
  }, [recipients, recipientAddress]);
  const selectedRecipient: TopUpRecipient | null =
    recipients.find((recipient) => recipient.address === recipientAddress) ??
    defaultTopUpRecipient(recipients);

  // Injected EVM wallet (MetaMask, Rabby, ...).
  const [evmProvider, setEvmProvider] = useState<Eip1193Provider | null>(() =>
    getInjectedEvmProvider(),
  );
  const [evmAccount, setEvmAccount] = useState<EvmAddress | null>(null);
  const [evmChainId, setEvmChainId] = useState<number | null>(null);
  const [evmConnecting, setEvmConnecting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [evmError, setEvmError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const burnAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      burnAbortRef.current?.abort();
    };
  }, []);

  // Re-check briefly for late-injected providers (extension hydration).
  useEffect(() => {
    const detect = () => {
      const provider = getInjectedEvmProvider();
      if (provider) setEvmProvider((current) => current ?? provider);
    };
    detect();
    const timer = window.setTimeout(detect, 800);
    window.addEventListener("ethereum#initialized", detect);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("ethereum#initialized", detect);
    };
  }, []);

  useEffect(() => {
    if (!evmProvider) {
      setEvmAccount(null);
      setEvmChainId(null);
      return;
    }
    let active = true;
    void (async () => {
      const [accounts, chainId] = await Promise.all([
        getAuthorizedEvmAccounts(evmProvider),
        getEvmChainId(evmProvider).catch(() => null),
      ]);
      if (!active) return;
      setEvmAccount(accounts[0] ?? null);
      if (chainId !== null) setEvmChainId(chainId);
    })();
    const unsubscribe = subscribeEvmProvider(evmProvider, {
      onAccounts: (accounts) => {
        if (active) setEvmAccount(accounts[0] ?? null);
      },
      onChain: (chainId) => {
        if (active) setEvmChainId(chainId);
      },
      onDisconnect: () => {
        if (active) {
          setEvmAccount(null);
          setEvmChainId(null);
        }
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [evmProvider]);

  // Read-only on-chain reads (balances, recipient readiness, Circle's fee).
  const snapshotResource = useResource<EvmAccountSnapshot>(
    evmAccount ? `evm-snapshot:${chain.key}:${evmAccount}` : "evm-snapshot:none",
    evmAccount ? () => readEvmAccountSnapshot(chain, evmAccount) : null,
    "Connect an EVM wallet to read its balance.",
  );
  const snapshot =
    snapshotResource.state.kind === "ready" ? snapshotResource.state.data : null;
  const snapshotError =
    snapshotResource.state.kind === "error" ? snapshotResource.state.message : null;

  const recipientResource = useResource<AccountInfo>(
    selectedRecipient
      ? `stellar-recipient:${selectedRecipient.address}`
      : "stellar-recipient:none",
    selectedRecipient
      ? () => fetchAccountInfo(selectedRecipient.address)
      : null,
    "Choose a Stellar recipient.",
  );
  const recipientInfo =
    recipientResource.state.kind === "ready"
      ? recipientResource.state.data
      : null;
  const recipientProblem = recipientInfo
    ? recipientAccountProblem(recipientInfo)
    : null;

  const feeResource = useResource<IrisFeeQuote>(
    `iris-fee:${chain.key}:${chain.domain}:${STELLAR_CCTP.domain}`,
    (signal) =>
      fetchIrisFeeQuote(
        chain.domain,
        STELLAR_CCTP.domain,
        (input, init) => fetch(input, init),
        signal,
      ),
  );
  const feeQuote =
    feeResource.state.kind === "ready" ? feeResource.state.data : null;

  // Amount + fee preview.
  const [amountInput, setAmountInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const amount6 = parseEvmUsdcInput(amountInput);
  const feeBps = feeQuote?.fastFeeBps ?? null;
  const preview = topUpFeePreview(amount6, feeBps);
  const maxAmount =
    snapshot === null
      ? null
      : snapshot.usdc6 > MAX_SINGLE_BURN_6
        ? MAX_SINGLE_BURN_6
        : snapshot.usdc6;
  const amountIssue =
    amountInput.trim() === ""
      ? null
      : amount6 === null
        ? "Enter an amount greater than 0 USDC (up to 6 decimals)."
        : validateTopUpAmount(amount6, {
            balance6: snapshot?.usdc6 ?? null,
            sourceLabel: chain.label,
          });
  const receiveIssue =
    amount6 !== null && preview && preview.receive6 <= 0n
      ? "Circle's fee would consume this whole amount. Enter a larger top-up."
      : null;

  // Top-up state + persisted pending records + per-row UI state.
  const [pending, setPending] = useState<PendingTopUp[]>(() =>
    loadPendingTopUps(debt.id),
  );
  const [rowState, setRowState] = useState<Record<string, RowUiState>>({});
  const [burning, setBurning] = useState(false);
  const [burnProgress, setBurnProgress] = useState<TopUpBurnProgress | null>(null);
  const [burnError, setBurnError] = useState<UiError | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const mintAction = useAction();

  useEffect(() => {
    setPending(loadPendingTopUps(debt.id));
  }, [debt.id]);

  useEffect(() => {
    setBurnError(null);
    setFormError(null);
  }, [chainKey]);

  const persistPendingRecord = useCallback((next: PendingTopUp): boolean => {
    const saved = savePendingTopUp(next);
    if (mountedRef.current) {
      setPending((current) => {
        const others = current.filter(
          (item) => item.burnTxHash !== next.burnTxHash,
        );
        return [next, ...others].sort((a, b) => b.createdAt - a.createdAt);
      });
      if (saved) {
        setStorageWarning(null);
      } else {
        setStorageWarning(
          "This browser blocked local storage, so pending top-ups will disappear on reload. Keep the transaction links below.",
        );
      }
    }
    return saved;
  }, []);

  function updateRow(hash: string, update: RowUiState | ((current: RowUiState) => RowUiState)) {
    if (!mountedRef.current) return;
    setRowState((current) => {
      const previous = current[hash] ?? {};
      const next =
        typeof update === "function" ? update(previous) : update;
      return { ...current, [hash]: next };
    });
  }

  async function handleConnectEvm() {
    setEvmError(null);
    const provider = getInjectedEvmProvider();
    if (!provider) {
      setEvmProvider(null);
      setEvmError(
        "No injected EVM wallet detected. Install MetaMask, Rabby or another browser EVM wallet, then reload.",
      );
      return;
    }
    setEvmProvider(provider);
    setEvmConnecting(true);
    try {
      const account = await requestEvmAccount(provider);
      if (mountedRef.current) setEvmAccount(account);
      const chainId = await getEvmChainId(provider);
      if (mountedRef.current) setEvmChainId(chainId);
    } catch (error) {
      if (mountedRef.current) setEvmError(describeEvmError(error).message);
    } finally {
      if (mountedRef.current) setEvmConnecting(false);
    }
  }

  function handleRecheckEvm() {
    const provider = getInjectedEvmProvider();
    setEvmProvider(provider);
    setEvmError(
      provider
        ? null
        : "Still no injected EVM wallet detected. Install MetaMask, Rabby or another browser EVM wallet and reload.",
    );
  }

  async function handleSwitchChain() {
    if (!evmProvider) return;
    setEvmError(null);
    setSwitching(true);
    try {
      const chainId = await switchEvmChain(evmProvider, chain);
      if (mountedRef.current) setEvmChainId(chainId);
    } catch (error) {
      if (mountedRef.current) setEvmError(describeEvmError(error).message);
    } finally {
      if (mountedRef.current) setSwitching(false);
    }
  }

  const networkOk = evmAccount !== null && evmChainId === chain.chainId;

  let blockReason: string | null = null;
  if (evmProvider && !evmAccount) {
    blockReason = `Connect an EVM wallet on ${chain.label} to continue.`;
  } else if (evmAccount && !networkOk) {
    blockReason = `Switch your EVM wallet to ${chain.label} (chain ID ${chain.chainId}) first.`;
  } else if (evmAccount && snapshotResource.state.kind === "loading") {
    blockReason = `Reading your USDC balance and allowance on ${chain.label}…`;
  } else if (evmAccount && snapshotResource.state.kind === "error") {
    blockReason = "Could not read your EVM balance. Retry the balance check above.";
  } else if (snapshot && snapshot.nativeWei === 0n) {
    blockReason = `This EVM account has 0 ${chain.nativeCurrency.symbol} for gas on ${chain.label}. Add testnet ${chain.nativeCurrency.symbol} first.`;
  } else if (!selectedRecipient) {
    blockReason = "No valid Stellar recipient is available for this debt.";
  } else if (recipientResource.state.kind === "loading") {
    blockReason = "Checking the recipient's Stellar account (funding + USDC trustline)…";
  } else if (recipientResource.state.kind === "error") {
    blockReason = "Could not verify the recipient's Stellar account. Retry the account check above.";
  } else if (recipientProblem) {
    blockReason = recipientProblem;
  } else if (feeResource.state.kind === "loading") {
    blockReason = "Fetching Circle's Fast Transfer fee…";
  } else if (feeResource.state.kind === "error") {
    blockReason = "Could not fetch Circle's fee. Retry the fee check above.";
  } else if (amountInput.trim() === "") {
    blockReason = "Enter a USDC amount to continue.";
  } else if (amountIssue) {
    blockReason = amountIssue;
  } else if (receiveIssue) {
    blockReason = receiveIssue;
  }

  const canBurn =
    !burning &&
    !mintAction.pending &&
    evmProvider !== null &&
    evmAccount !== null &&
    networkOk &&
    selectedRecipient !== null &&
    recipientInfo !== null &&
    recipientProblem === null &&
    feeQuote !== null &&
    snapshot !== null &&
    amount6 !== null &&
    preview !== null &&
    blockReason === null;

  async function handleBurn() {
    if (burning) return;
    setFormError(null);
    setBurnError(null);
    const provider = evmProvider;
    if (!provider || !evmAccount) {
      setFormError("Connect an EVM wallet on the source chain first.");
      return;
    }
    if (!networkOk) {
      setFormError(`Switch your EVM wallet to ${chain.label} first.`);
      return;
    }
    if (!selectedRecipient) {
      setFormError("Choose a valid Stellar G-account recipient first.");
      return;
    }
    if (!feeQuote) {
      setFormError("Wait for Circle's fee quote, then try again.");
      return;
    }
    if (amount6 === null) {
      setFormError("Enter an amount greater than 0 USDC (up to 6 decimals).");
      return;
    }
    if (amountIssue) {
      setFormError(amountIssue);
      return;
    }
    if (receiveIssue) {
      setFormError(receiveIssue);
      return;
    }
    if (!recipientInfo || recipientProblem) {
      setFormError(
        recipientProblem ??
          "Wait for the recipient's Stellar account check to finish.",
      );
      return;
    }

    const controller = new AbortController();
    burnAbortRef.current = controller;
    setBurning(true);
    setBurnProgress({ phase: "checking" });
    try {
      const result = await executeTopUpBurn({
        debtId: debt.id,
        chain,
        recipient: selectedRecipient.address,
        amount6,
        feeBps: feeQuote.fastFeeBps,
        owner: evmAccount,
        provider,
        signal: controller.signal,
        onProgress: (progress) => {
          if (!mountedRef.current) return;
          setBurnProgress(progress);
          if (progress.phase === "burn_submitted") {
            setAmountInput("");
            persistPendingRecord(progress.record);
          }
        },
      });
      if (!mountedRef.current) return;
      persistPendingRecord(result.record);
      setBurnProgress(null);
      if (result.status === "waiting_receipt") {
        updateRow(result.record.burnTxHash, {
          note: "Sepolia has not confirmed this burn yet. Check again in a few seconds.",
        });
      } else if (result.status === "waiting_attestation") {
        const note = result.error
          ? `Burn confirmed, but Circle's attestation check failed: ${result.error} Try again below.`
          : `${attestationWaitingText(result.reason)}${
              result.delayReason
                ? ` (Circle delay reason: ${result.delayReason.replace(/_/g, " ")})`
                : ""
            }`;
        updateRow(result.record.burnTxHash, { note });
      } else {
        updateRow(result.record.burnTxHash, {
          note: "Circle's attestation is ready. Mint on Stellar below to deliver the USDC.",
        });
      }
      snapshotResource.reload();
      recipientResource.reload();
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setBurnProgress(null);
      const uiError = toUiError(error, chain.key);
      setBurnError(uiError);
      if (error instanceof TopUpFlowError) {
        if (error.record) persistPendingRecord(error.record);
        if (error.burnTxHash) {
          updateRow(error.burnTxHash, {
            error: uiError.message,
            detail: uiError.detail,
            reverted: /reverted/i.test(uiError.message),
          });
        }
      }
      snapshotResource.reload();
    } finally {
      if (burnAbortRef.current === controller) burnAbortRef.current = null;
      if (mountedRef.current) setBurning(false);
    }
  }

  async function handleCheck(record: PendingTopUp) {
    const chainForRecord = CCTP_CHAINS[record.chainKey];
    if (!chainForRecord) return;
    const hash = record.burnTxHash;
    updateRow(hash, (current) => ({
      ...current,
      busy: "checking",
      note: undefined,
      error: undefined,
      detail: undefined,
      reverted: false,
    }));
    try {
      const result = await refreshPendingTopUp({
        record,
        chain: chainForRecord,
      });
      if (!mountedRef.current) return;
      persistPendingRecord(result.record);
      switch (result.status) {
        case "burn_pending":
          updateRow(hash, {
            note: "Sepolia has not confirmed this burn yet. Try again in a few seconds.",
          });
          break;
        case "burn_reverted":
          updateRow(hash, {
            error:
              "This burn transaction reverted on Sepolia; no USDC was burned. You can dismiss this record.",
            reverted: true,
          });
          break;
        case "attestation_pending":
          updateRow(hash, {
            note: `${attestationWaitingText(result.reason)}${
              result.delayReason
                ? ` (Circle delay reason: ${result.delayReason.replace(/_/g, " ")})`
                : ""
            }`,
          });
          break;
        case "attestation_error":
          updateRow(hash, {
            error: `Could not check Circle's attestation: ${result.message} Try again below.`,
          });
          break;
        case "attested":
          updateRow(hash, {
            note: "Circle's attestation is ready. Mint on Stellar below to deliver the USDC.",
          });
          recipientResource.reload();
          snapshotResource.reload();
          break;
        case "minted":
          updateRow(hash, {});
          break;
      }
    } catch (error) {
      if (!mountedRef.current) return;
      const mapped = describeEvmError(error);
      updateRow(hash, { error: mapped.message, detail: mapped.detail });
    }
  }

  async function handleMint(record: PendingTopUp) {
    if (!record.message || !record.attestation) return;
    const hash = record.burnTxHash;
    const message = record.message;
    const attestation = record.attestation;
    updateRow(hash, (current) => ({
      ...current,
      busy: "minting",
      note: undefined,
      error: undefined,
      detail: undefined,
      reverted: false,
    }));
    const result = await mintAction.run(
      "Mint on Stellar",
      (onProgress) =>
        mintAndForward(
          viewer,
          signer,
          { message, attestation },
          onProgress,
        ),
      {
        successText: () =>
          `USDC was minted on Stellar and forwarded to ${shortAddress(
            record.recipient,
          )}. It does not pay or vouch automatically — use Pay with USDC or Vouch with USDC on this page.`,
        onSuccess: (tx) => {
          onChanged();
          recipientResource.reload();
          snapshotResource.reload();
          try {
            const marked = markPendingTopUpMinted(record, tx.hash);
            if (!mountedRef.current) return;
            setPending((current) => {
              const others = current.filter(
                (item) => item.burnTxHash !== record.burnTxHash,
              );
              return [marked.record, ...others].sort(
                (a, b) => b.createdAt - a.createdAt,
              );
            });
            updateRow(hash, {});
            if (marked.persisted) {
              setStorageWarning(null);
            } else {
              setStorageWarning(
                "This browser blocked local storage, so pending top-ups will disappear on reload. Keep the transaction links below.",
              );
            }
          } catch (error) {
            updateRow(hash, {
              error: `Minted on Stellar, but saving the local record failed: ${messageOf(
                error,
              )}`,
            });
          }
        },
      },
    );
    if (!result) {
      updateRow(hash, (current) => ({ ...current, busy: undefined }));
    }
  }

  function handleDismiss(record: PendingTopUp) {
    removePendingTopUp(record.burnTxHash);
    if (!mountedRef.current) return;
    setPending((current) =>
      current.filter((item) => item.burnTxHash !== record.burnTxHash),
    );
    setRowState((current) => {
      const next = { ...current };
      delete next[record.burnTxHash];
      return next;
    });
  }

  // Should match the condition in DebtPage; kept here as a defensive guard.
  if (!canShowTopUp(debt, viewer)) return null;

  const evmHash = burnProgress
    ? "txHash" in burnProgress
      ? burnProgress.txHash
      : "record" in burnProgress
        ? burnProgress.record.burnTxHash
        : null
    : null;
  const evmHashLabel =
    burnProgress &&
    (burnProgress.phase === "approval_wait" || burnProgress.phase === "approving")
      ? "Approval transaction"
      : "Burn transaction";

  return (
    <section className="card action-card topup-card" aria-labelledby="topup-title">
      <p className="card-kicker">Cross-chain top-up · Circle CCTP</p>
      <h2 id="topup-title">Top up USDC from Ethereum Sepolia</h2>
      <p>
        Send testnet USDC from Ethereum Sepolia into the buyer&apos;s, a
        voucher&apos;s, or your own Stellar account. Circle burns the USDC on
        Sepolia, issues a Fast Transfer attestation, and Stellar&apos;s
        CctpForwarder mints and forwards native USDC to the selected G account.
        The Vouch contract is never the recipient, and the USDC does not pay or
        vouch automatically — after it arrives, use <strong>Pay with USDC</strong>{" "}
        or <strong>Vouch with USDC</strong>.
      </p>

      <div className="warning-box" role="note">
        <span className="warning-icon" aria-hidden="true">
          !
        </span>
        <div>
          <strong>Wrong CCTP settings can lose funds</strong>
          This app always sets both <code>mintRecipient</code> and{" "}
          <code>destinationCaller</code> to Stellar&apos;s CctpForwarder (
          <code>{shortAddress(STELLAR_CCTP.forwarderId)}</code>) and puts the
          selected Stellar G account in the hook data. Never send a CCTP
          transfer straight to the Vouch contract. Only testnet USDC and
          Circle&apos;s sandbox attestation service are used here.
        </div>
      </div>

      <div className="card-form">
        <div className="field">
          <label className="field-label" htmlFor="topup-chain">
            Source chain (EVM)
          </label>
          <select
            id="topup-chain"
            className="input topup-select"
            value={chain.key}
            onChange={(event) => setChainKey(event.target.value as CctpChainKey)}
            disabled={burning || chains.length <= 1}
          >
            {chains.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label} · domain {option.domain}
              </option>
            ))}
          </select>
          <p className="field-hint">
            Only chains enabled for this build are listed. This route burns on{" "}
            {chain.label} (CCTP domain {chain.domain}) and mints on Stellar
            (domain {STELLAR_CCTP.domain}) with Fast Transfer (finality
            threshold {FAST_FINALITY_THRESHOLD}).
          </p>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="topup-recipient">
            Destination Stellar account
          </label>
          <select
            id="topup-recipient"
            className="input topup-select"
            value={selectedRecipient?.address ?? ""}
            onChange={(event) => setRecipientAddress(event.target.value)}
            disabled={burning || recipients.length === 0}
          >
            {recipients.map((recipient) => (
              <option key={recipient.address} value={recipient.address}>
                {recipient.label} — {shortAddress(recipient.address)}
              </option>
            ))}
          </select>
          {selectedRecipient ? (
            <p className="topup-address-wrap">
              <code className="topup-address" title={selectedRecipient.address}>
                {selectedRecipient.address}
              </code>
            </p>
          ) : null}
          {recipientResource.state.kind === "loading" ? (
            <p className="topup-check" role="status">
              Checking the recipient&apos;s Stellar account on testnet (funded +
              USDC trustline)…
            </p>
          ) : null}
          {recipientResource.state.kind === "error" ? (
            <div className="topup-check-error" role="alert">
              <p>
                Could not check this Stellar account on Horizon:{" "}
                {recipientResource.state.message}
              </p>
              <button
                type="button"
                className="button button-secondary button-compact"
                onClick={recipientResource.reload}
              >
                Retry account check
              </button>
            </div>
          ) : null}
          {recipientInfo && recipientProblem ? (
            <p className="topup-problem" role="alert">
              {recipientProblem}
            </p>
          ) : null}
          {recipientInfo && !recipientProblem ? (
            <p className="topup-ok">
              Recipient is funded and has a USDC trustline. Current USDC
              balance: {formatUsdExact(recipientInfo.usdcBalance)}.
            </p>
          ) : null}
          <p className="field-hint">
            USDC is minted into this G account, never into the Vouch contract.
            The forwarder pays out atomically to this exact address from the
            hook data.
          </p>
        </div>

        <div className="topup-wallet">
          {!evmProvider ? (
            <div className="topup-check-error" role="status">
              <p>
                <strong>No EVM wallet detected.</strong> This top-up needs an
                injected EVM wallet such as MetaMask or Rabby on{" "}
                {chain.label}. A Stellar-only wallet cannot sign the Sepolia
                burn.
              </p>
              <button
                type="button"
                className="button button-secondary button-compact"
                onClick={handleRecheckEvm}
              >
                Check again
              </button>
            </div>
          ) : !evmAccount ? (
            <>
              <p className="field-hint">
                Connect an EVM wallet to read your {chain.label} USDC balance
                and sign the approval and burn. Your Stellar wallet above stays
                separate and signs the final mint.
              </p>
              <div className="button-row topup-wallet-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void handleConnectEvm()}
                  disabled={evmConnecting || burning}
                >
                  {evmConnecting ? "Opening EVM wallet…" : "Connect EVM wallet"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="topup-wallet-row">
                <div className="topup-wallet-id">
                  <span className="topup-mini-label">EVM wallet</span>
                  <code title={evmAccount}>{shortEvmAddress(evmAccount)}</code>
                </div>
                <span
                  className={`topup-network ${networkOk ? "is-ok" : "is-wrong"}`}
                >
                  {networkOk
                    ? `${chain.label} · chain ${chain.chainId}`
                    : `Wrong network${
                        evmChainId !== null ? ` · chain ${evmChainId}` : ""
                      }`}
                </span>
              </div>
              {!networkOk ? (
                <div className="warning-box topup-network-warning" role="note">
                  <span className="warning-icon" aria-hidden="true">
                    !
                  </span>
                  <div>
                    <strong>Switch your EVM wallet to {chain.label} first</strong>
                    The approval and burn must be sent on {chain.label} (chain
                    ID {chain.chainId}). Your wallet may ask you to add the
                    network if it does not know it yet.
                    <div className="button-row">
                      <button
                        type="button"
                        className="button button-primary button-compact"
                        onClick={() => void handleSwitchChain()}
                        disabled={switching || burning}
                      >
                        {switching
                          ? "Switching…"
                          : `Switch to ${chain.label}`}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}
          {evmError ? (
            <p className="field-error topup-error" role="alert">
              {evmError}
            </p>
          ) : null}

          {evmAccount ? (
            <div className="topup-snapshot">
              {snapshotResource.state.kind === "loading" ? (
                <p className="topup-check" role="status">
                  Reading USDC and {chain.nativeCurrency.symbol} balances on{" "}
                  {chain.label} from public RPC…
                </p>
              ) : null}
              {snapshotResource.state.kind === "error" ? (
                <div className="topup-check-error" role="alert">
                  <p>
                    Could not read your {chain.label} balance: {snapshotError}
                  </p>
                  <button
                    type="button"
                    className="button button-secondary button-compact"
                    onClick={snapshotResource.reload}
                  >
                    Retry balance
                  </button>
                </div>
              ) : null}
              {snapshot ? (
                <>
                  <dl className="facts-grid compact-facts topup-facts">
                    <div>
                      <dt>{chain.shortLabel} USDC</dt>
                      <dd>{formatUsd6(snapshot.usdc6)}</dd>
                    </div>
                    <div>
                      <dt>{chain.nativeCurrency.symbol} for gas</dt>
                      <dd>{formatNativeBalance(chain, snapshot.nativeWei)}</dd>
                    </div>
                    <div>
                      <dt>USDC allowance</dt>
                      <dd>{formatUsd6(snapshot.allowance6)}</dd>
                    </div>
                  </dl>
                  {snapshotResource.state.kind === "ready" &&
                  snapshotResource.state.refreshing ? (
                    <p className="fine-print" role="status">
                      Refreshing your {chain.label} balance…
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="topup-amount">
            Amount to send (USDC on {chain.shortLabel})
          </label>
          <div className="input-with-action">
            <input
              id="topup-amount"
              className="input"
              inputMode="decimal"
              placeholder="0.00"
              autoComplete="off"
              value={amountInput}
              onChange={(event) => {
                setAmountInput(event.target.value);
                if (formError) setFormError(null);
              }}
              disabled={burning}
              aria-invalid={Boolean(amountIssue)}
            />
            <button
              type="button"
              className="button button-secondary button-compact"
              onClick={() => {
                if (maxAmount !== null) {
                  setAmountInput(formatEvmUsdcInput(maxAmount));
                  if (formError) setFormError(null);
                }
              }}
              disabled={
                burning ||
                maxAmount === null ||
                maxAmount <= 0n ||
                mintAction.pending
              }
            >
              Max
            </button>
          </div>
          <p className="field-hint">
            Up to 6 decimals on EVM.
            {snapshot
              ? ` You hold ${formatUsd6(snapshot.usdc6)} USDC on ${chain.label}.`
              : ` Connect an EVM wallet on ${chain.label} to see your balance.`}
          </p>
          {amountIssue ? (
            <p className="field-error topup-inline-error" role="alert">
              {amountIssue}
            </p>
          ) : null}
          {!amountIssue && receiveIssue ? (
            <p className="field-error topup-inline-error" role="alert">
              {receiveIssue}
            </p>
          ) : null}
        </div>

        <div className="topup-fee" aria-live="polite">
          {feeResource.state.kind === "loading" ? (
            <p className="topup-check" role="status">
              Fetching Circle&apos;s Fast Transfer fee for {chain.label} →
              Stellar…
            </p>
          ) : null}
          {feeResource.state.kind === "error" ? (
            <div className="topup-check-error" role="alert">
              <p>
                Could not fetch Circle&apos;s fee: {feeResource.state.message}
              </p>
              <button
                type="button"
                className="button button-secondary button-compact"
                onClick={feeResource.reload}
              >
                Retry fee check
              </button>
            </div>
          ) : null}
          {feeQuote ? (
            <>
              <p className="topup-fee-line">
                <strong>Fast Transfer fee:</strong> {feeQuote.fastFeeBps} bps (
                {feeQuote.fastFeeBps / 100}% of the amount, set by Circle).
                {preview
                  ? ` For ${formatUsd6(amount6 as bigint)}: about ${preview.feeLabel} fee, roughly ${preview.receiveLabel} arriving on Stellar. Max fee in the burn: ${formatUsd6(
                      preview.maxFee6,
                    )} (protocol fee + 20% buffer).`
                  : " Enter an amount to preview the fee and what should arrive on Stellar."}
              </p>
              <p className="fine-print">
                Circle keeps its fee before minting. The burn sends the full
                amount and lets Circle take up to the max fee set in the
                transaction. If Circle&apos;s fee changes beyond that cap, the
                transfer may be delayed; check Circle&apos;s status for this
                burn below.
              </p>
            </>
          ) : null}
        </div>

        {burnProgress ? (
          <div className="topup-progress" role="status" aria-live="polite">
            <div className="topup-progress-head">
              <span className="spinner" aria-hidden="true" />
              <p>{progressText(burnProgress)}</p>
            </div>
            <p className="topup-progress-steps">
              Step: {burnProgress.phase === "approving" || burnProgress.phase === "approval_wait"
                ? "1 of 3 · USDC approval"
                : burnProgress.phase === "attested"
                  ? "2 of 3 · Circle attestation ready"
                  : burnProgress.phase === "attestation_checking" ||
                      burnProgress.phase === "attestation_pending"
                    ? "2 of 3 · Circle attestation"
                    : "1 of 3 · Sepolia burn"}
            </p>
            {evmHash ? (
              <p className="topup-progress-link">
                {evmHashLabel}:{" "}
                <a
                  className="tx-link"
                  href={evmTxUrl(chain, evmHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <code title={evmHash}>{shortEvmHash(evmHash)}</code> ↗
                </a>
              </p>
            ) : null}
          </div>
        ) : null}

        {burnError ? (
          <div className="field-error topup-error" role="alert">
            <p>
              <strong>Top-up did not complete.</strong> {burnError.message}
            </p>
            {burnError.txHash ? (
              <p className="topup-error-link">
                Approval transaction:{" "}
                <a
                  className="tx-link"
                  href={evmTxUrl(CCTP_CHAINS[burnError.chainKey], burnError.txHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <code title={burnError.txHash}>
                    {shortEvmHash(burnError.txHash)}
                  </code>{" "}
                  ↗
                </a>
              </p>
            ) : null}
            {burnError.burnTxHash ? (
              <p className="topup-error-link">
                Burn transaction:{" "}
                <a
                  className="tx-link"
                  href={evmTxUrl(
                    CCTP_CHAINS[burnError.chainKey],
                    burnError.burnTxHash,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  <code title={burnError.burnTxHash}>
                    {shortEvmHash(burnError.burnTxHash)}
                  </code>{" "}
                  ↗
                </a>
              </p>
            ) : null}
            {burnError.detail && burnError.detail !== burnError.message ? (
              <details className="tech-details">
                <summary>Technical details</summary>
                <code>{burnError.detail}</code>
              </details>
            ) : null}
          </div>
        ) : null}

        {formError ? (
          <p className="field-error topup-error" role="alert">
            {formError}
          </p>
        ) : null}

        {blockReason &&
        evmProvider &&
        evmAccount &&
        networkOk &&
        !burning ? (
          <p className="gate-note">{blockReason}</p>
        ) : null}

        <div className="button-row">
          <button
            type="button"
            className="button button-primary"
            onClick={() => void handleBurn()}
            disabled={!canBurn || burning}
          >
            {burning
              ? "Top-up in progress…"
              : `Approve & top up${
                  amount6 && preview && !amountIssue && !receiveIssue
                    ? ` ${formatUsd6(amount6)}`
                    : ""
                } from ${chain.shortLabel}`}
          </button>
        </div>
        <p className="fine-print">
          The button first simulates the USDC approval (only if your allowance
          is below the amount) and then simulates the burn. Simulation failures
          stop before any wallet prompt. The burn is signed in your EVM wallet;
          the final mint on Stellar is signed separately in your Stellar
          wallet. Nothing here signs for you or hides a failure.
        </p>

        {storageWarning ? (
          <p className="gate-note" role="status">
            {storageWarning}
          </p>
        ) : null}
      </div>

      {mintAction.feedback ? (
        <div className="topup-feedback">
          <ActionFeedback
            feedback={mintAction.feedback}
            onDismiss={mintAction.reset}
            canDismiss={!mintAction.pending}
          />
        </div>
      ) : null}

      {pending.length > 0 ? (
        <div className="topup-pending">
          <h3 className="topup-subtitle">Your top-ups for this debt</h3>
          <p className="fine-print">
            Saved in this browser from real Sepolia burn transactions. Progress
            is stored locally so you can resume after a reload or a wallet
            prompt. Setup steps before the burn are not persisted.
          </p>
          <ul className="topup-pending-list">
            {pending.map((record) => {
              const recordChain = CCTP_CHAINS[record.chainKey] ?? chain;
              const rs = rowState[record.burnTxHash] ?? {};
              const rowBusy =
                rs.busy !== undefined || burning || mintAction.pending;
              const canCheck =
                (record.stage === "burn_submitted" ||
                  record.stage === "burn_confirmed") &&
                !rowBusy;
              const canMint =
                record.stage === "attested" &&
                Boolean(record.message && record.attestation) &&
                !rowBusy;
              const amountLabel = formatUsd6(BigInt(record.amount6));
              return (
                <li
                  key={record.burnTxHash}
                  className={`topup-row topup-row-${record.stage}`}
                >
                  <div className="topup-row-head">
                    <div className="topup-row-amount">
                      <strong>{amountLabel}</strong>
                      <span> to {shortAddress(record.recipient)}</span>
                    </div>
                    <span
                      className={`topup-stage topup-stage-${record.stage}`}
                    >
                      {STAGE_LABELS[record.stage]}
                    </span>
                  </div>
                  <p className="topup-row-meta">
                    {recordChain.label} burn{" "}
                    <a
                      className="tx-link"
                      href={evmTxUrl(recordChain, record.burnTxHash)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <code title={record.burnTxHash}>
                        {shortEvmHash(record.burnTxHash)}
                      </code>{" "}
                      ↗
                    </a>
                    {record.mintTxHash ? (
                      <>
                        {" "}
                        · Stellar mint{" "}
                        <a
                          className="tx-link"
                          href={txUrl(record.mintTxHash)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <code title={record.mintTxHash}>
                            {shortStellarHash(record.mintTxHash)}
                          </code>{" "}
                          ↗
                        </a>
                      </>
                    ) : null}
                  </p>
                  {record.stage === "minted" ? (
                    <p className="topup-row-note">
                      USDC was minted and forwarded to{" "}
                      <code title={record.recipient}>
                        {shortAddress(record.recipient)}
                      </code>{" "}
                      on Stellar. It does not pay or vouch automatically: use
                      Pay with USDC or Vouch with USDC on this page.
                    </p>
                  ) : null}
                  {rs.note ? (
                    <p className="topup-row-note" role="status">
                      {rs.note}
                    </p>
                  ) : null}
                  {rs.error ? (
                    <div className="topup-row-error" role="alert">
                      <p>{rs.error}</p>
                      {rs.detail ? (
                        <details className="tech-details">
                          <summary>Technical details</summary>
                          <code>{rs.detail}</code>
                        </details>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="button-row">
                    {canCheck ? (
                      <button
                        type="button"
                        className="button button-secondary button-compact"
                        onClick={() => void handleCheck(record)}
                        disabled={rowBusy}
                      >
                        {rs.busy === "checking"
                          ? "Checking…"
                          : record.stage === "burn_submitted"
                            ? "Check Sepolia confirmation"
                            : "Check Circle attestation"}
                      </button>
                    ) : null}
                    {record.stage === "attested" ? (
                      <button
                        type="button"
                        className="button button-primary button-compact"
                        onClick={() => void handleMint(record)}
                        disabled={!canMint}
                      >
                        {rs.busy === "minting"
                          ? "Minting on Stellar…"
                          : `Mint ${amountLabel} on Stellar`}
                      </button>
                    ) : null}
                    {record.stage === "minted" || rs.reverted ? (
                      <button
                        type="button"
                        className="button button-secondary button-compact"
                        onClick={() => handleDismiss(record)}
                        disabled={rowBusy}
                      >
                        Dismiss
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <p className="fine-print topup-footnote">
        Network: Stellar testnet (cross-chain domain {STELLAR_CCTP.domain})
        with Circle&apos;s sandbox attestation API. The forwarder contract is{" "}
        <code title={STELLAR_CCTP.forwarderId}>
          {shortAddress(STELLAR_CCTP.forwarderId)}
        </code>{" "}
        on Stellar testnet. Transactions are linked to their real explorers;
        nothing is shown as complete until the chain confirms it. Build note:
        Sepolia config, live RPC/fee reads and expected-failure checks were
        verified, but a full funded burn → Stellar mint has not been completed
        end-to-end yet.
      </p>
    </section>
  );
}
