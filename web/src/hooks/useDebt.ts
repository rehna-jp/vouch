import { StrKey } from "@stellar/stellar-sdk";
import { fetchHistory, fetchLiveDebt, type Debt, type LiveDebt } from "../lib/contract";
import { useResource } from "./useResource";

/** Parses a positive decimal debt id from a URL segment. */
export function normalizeDebtId(raw: string): bigint | null {
  if (!/^\d{1,20}$/.test(raw)) return null;
  const id = BigInt(raw);
  return id > 0n ? id : null;
}

export function useDebt(rawId: string) {
  const id = normalizeDebtId(rawId);
  const key = id !== null ? `debt:${id.toString()}` : `debt-invalid:${rawId}`;
  return useResource<LiveDebt>(
    key,
    id !== null ? (signal) => fetchLiveDebt(id, signal) : null,
    "That debt link is not valid. Debt links look like #/debt/1.",
  );
}

export function useHistory(address: string) {
  const valid = StrKey.isValidEd25519PublicKey(address);
  const key = valid ? `history:${address}` : `history-invalid:${address}`;
  return useResource<Debt[]>(
    key,
    valid ? (signal) => fetchHistory(address, signal) : null,
    "That is not a valid Stellar address. Paste a 56-character address starting with G.",
  );
}
