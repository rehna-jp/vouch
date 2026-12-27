/** A wallet-backed transaction signer, shared by browser and test flows. */
export type WalletSigner = (
  xdr: string,
  opts: { address: string; networkPassphrase?: string },
) => Promise<{ signedTxXdr: string }>;
