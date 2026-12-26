# Vouch

A shared "pay later" book on Stellar: a seller records a debt, the buyer confirms it, pays in parts (on-chain USDC or confirmed cash) and builds a repayment history another seller can check. A friend can vouch by locking part of the amount in USDC until the buyer pays.

## Status (honest)

- **Layer 1 (debt flow): built, unit-tested, and deployed to testnet** with a live create → accept → pay run (details below). The deployed build is the Layer 1 commit `bd936c5`.
- **Layer 2 (guarantee / vouch): built and unit-tested locally** (29 tests pass), but **not yet deployed to testnet**. The live contract below is still the Layer 1 build and does not include `vouch` / `claim`.
- **Layer 3 (AI entry with Groq): not started.**
- **Layer 4 (cross-chain top-up): not started.**
- **Web app and server: not started.**
- Names and item details are intentionally off-chain; nothing in this repo stores them yet.

## Testnet deployment (Layer 1 build)

- **Contract ID:** `CDS7GSNOWUOYGW3MBN4N3DMNKL6I7VZ6XO7O3WMC2ZAYLPRSEO7JVJKT`
- **Network:** testnet (`Test SDF Network ; September 2015`)
- **WASM hash:** `eb8c2946a7454119404fbf8df0b760a6fe8bb132b714cbf00e639f7e07aa7189`
- **Constructor token:** USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- **Public test accounts (keys are not in the repo):**
  - seller / deployer: `GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ`
  - buyer: `GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A`

| Step | Transaction hash (testnet) | Ledger | Result |
| --- | --- | --- | --- |
| Upload WASM | `af83fbf63d1a4add13a1c734d23da43b0c3d02bcc1d2ca494cb3ec3f773d4a06` | 6453720 | SUCCESS |
| Deploy contract (with USDC constructor arg) | `0ed9d05f9afbe80e03e8d54b6ca6518305e6e413052a395d4eb1590a13734ca7` | 6453721 | SUCCESS |
| `create_debt` (seller): debt #1, 2 USDC, due `1798897071` | `6bdd51cbc35ecfa3e2cb0a1b72064e971f9c237c7fee480a9242700ae130e7b1` | 6453723 | SUCCESS |
| `accept` (buyer): debt #1 | `7e119d0200e8bdd5d6d1c23712eba1711155fa00eeb156bad862117d309fe343` | 6453725 | SUCCESS |
| `pay` (buyer): 2 USDC in full | `ab509a84b723bd12991789e2ced75951f4f3c86527514bcafa3fec4857fec66e` | 6453727 | SUCCESS |

After the run, `get_debt(1)` returned `status: PaidOnTime`, `balance: 0`, one `OnChain` payment of `20000000` base units (2 USDC), and the buyer/seller USDC balances were 98 and 2 respectively. Raw transactions are viewable at `https://stellar.expert/explorer/testnet/tx/<hash>`.

This deployment is the Layer 1 build only. Layer 2 adds `grace_period` to the constructor, so Layer 2 needs its own deployment and fresh transaction hashes; none have been recorded yet.

## Toolchain

- Protocol 30 (testnet RPC reports `protocolVersion: 30`)
- Stellar CLI 30.0.1
- Soroban Rust SDK 30.0.0 (`soroban-sdk = "=30.0.0"`)
- Rust 1.98.0 with the `wasm32v1-none` target
- Node 22.12+ (only needed for the app/server in later layers)

## Layer 1: debt flow

USDC on testnet has 7 decimals. All amounts in the contract are integer base units (`1 USDC = 10_000_000`).

The contract is deployed with the token address and the claim grace period (seconds after `due`) in its constructor:

```text
__constructor(token: Address, grace_period: u64)
```

For the demo, a short grace period is fine (the brief allows 3 days; tests use `3 * 24 * 60 * 60`).

Testnet USDC SAC (verified in the Stellar docs): `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`

### Functions

| Function | Who signs | What it does |
| --- | --- | --- |
| `create_debt(seller, buyer, amount, due) -> u64` | seller | Records a pending debt. Rejects `seller == buyer`, `amount <= 0`, and `due <= now`. Returns the debt id. |
| `accept(debt_id, buyer)` | buyer | Pending -> Accepted. |
| `reject(debt_id, buyer)` | buyer | Pending -> Rejected (closed). |
| `pay(debt_id, buyer, amount)` | buyer (+ nested USDC transfer auth) | Moves USDC from buyer to seller. Partial payments allowed. Rejects closed, unaccepted, zero/negative, and overpayment. |
| `record_cash(debt_id, buyer, amount)` | buyer | Buyer says they paid cash. Stored as `pending_cash`; does not reduce the balance yet. |
| `cancel_cash(debt_id, buyer)` | buyer | Buyer withdraws unconfirmed cash. `pending_cash` returns to 0; balance untouched. |
| `reject_cash(debt_id, seller)` | seller | Seller rejects unconfirmed cash. `pending_cash` returns to 0; balance untouched. |
| `confirm_cash(debt_id, seller)` | seller | Seller confirms all pending cash. It now counts, reduces the balance, and is stored as a Cash payment. |
| `get_debt(debt_id) -> Debt` | none (public view) | Full public record: parties, amounts, dates, status, payments. |
| `get_history(address) -> Vec<Debt>` | none (public view) | Debt where `address` is seller (from creation) or buyer (from acceptance). |
| `is_overdue(debt_id) -> bool` | none (public view) | `true` only when Accepted, balance > 0, and `now > due`. |

### Layer 2: guarantee (vouch / claim)

| Function | Who signs | What it does |
| --- | --- | --- |
| `vouch(debt_id, voucher, amount)` | voucher (+ nested USDC transfer auth) | Locks `amount` USDC from the voucher in the contract for an accepted debt. Requires the debt to be Accepted and `0 < amount <= balance`; one guarantee per debt (`AlreadyVouched`). **The voucher can lose this money if the buyer does not pay.** |
| `claim(debt_id, seller)` | seller | Available only after `due + grace_period` while a guarantee is Active. Pays the seller `min(guarantee, balance)`, returns any excess to the voucher, clears `pending_cash`, reduces the balance, marks the debt `guarantee_claimed`, and records `guarantee_claimed_amount`. One claim per debt (`AlreadyClaimed`). If the guarantee covers the whole balance the debt becomes `Claimed`; otherwise it stays `Accepted` (overdue) and the buyer can still pay the rest. |
| `get_guarantee(debt_id) -> Guarantee` | none (public view) | Voucher, locked amount, status (`Active`, `Refunded`, `Claimed`) and `locked_at`. |

### Rules

- **Statuses:** `Pending`, `Accepted`, `Rejected`, `PaidOnTime`, `PaidLate`, `Claimed` (the guarantee covered the whole remaining balance; not a buyer payment). Overdue is never stored; it is computed from `due`. A claimed debt that is only partly covered stays `Accepted` with a reduced balance.
- **On-time cutoff:** a final payment (on-chain or confirmed cash) at `timestamp <= due` is `PaidOnTime`; after `due` it is `PaidLate`.
- **Cash counts only after both sides confirm:** the buyer calls `record_cash`, the seller calls `confirm_cash`. Unconfirmed cash does not reduce the balance. The buyer can withdraw it with `cancel_cash`; the seller can reject it with `reject_cash`. Both clear `pending_cash` without moving tokens.
- **Buyer history starts at acceptance:** a new debt is added to the seller's history on creation, and to the buyer's history only when the buyer calls `accept`. Rejected debts never enter the buyer's history (the seller still sees them as rejected).
- **Pending cash is reserved:** `pay` will not accept USDC that would collide with pending cash (available room is `balance - pending_cash`), and `record_cash` cannot make `pending_cash` exceed `balance`. This prevents an overpaid state when the seller later confirms.
- **Guarantee refunds:** paying the debt in full (on-chain or confirmed cash) returns an Active guarantee in full to the voucher (`GuaranteeStatus::Refunded`) and emits `guarantee_refunded`. Partial payments do not touch it.
- **Claim timing:** a claim is allowed only strictly after `due + grace_period` (at `due + grace_period` it is still `NotClaimable`). Missing guarantee -> `NoGuarantee`; wrong caller -> `Unauthorized`; second claim -> `AlreadyClaimed`. Claiming pays the seller the smaller of the guarantee and the balance owed; the rest returns to the voucher immediately.
- **A claim ignores and clears unconfirmed cash:** pending cash does not reduce the balance the seller can claim and does not block the claim. It is wiped to zero and recorded in the `guarantee_claimed` event; it never becomes a Cash payment and can no longer be confirmed. Buyers should get cash confirmed or pay in the app.
- **Claim is recorded as a guarantee, not a buyer payment:** the debt stores `guarantee_claimed = true` and `guarantee_claimed_amount`, and a paid-in-full claim sets status `Claimed` with no payment entry, so history never shows the buyer paying. A partly covered debt remains payable by the buyer; later payments settle it as `PaidLate` and do not refund the already-consumed guarantee.
- **Closed debts** (rejected, paid on time, paid late, or claimed in full) reject every further action.
- **Authorization:** every state-changing call requires the acting party's signature and checks that the address is the stored seller/buyer. `pay` carries the buyer's nested USDC `transfer`; `vouch` carries the voucher's nested USDC `transfer`; `claim` needs only the seller's signature because the contract's own token transfers need no extra auth.
- **Storage lifetime:** debt records, per-party history indexes and guarantees live in persistent storage. Instance and touched persistent entries bump from a 30-day threshold to 120 days on state changes and on `get_debt` / `get_history` / `is_overdue` / `get_guarantee`. ~17,280 ledgers per day.
- **Events:** `debt_created`, `debt_accepted`, `debt_rejected`, `payment_made`, `cash_recorded`, `cash_cancelled`, `cash_rejected`, `cash_confirmed`, `debt_settled`, `vouched`, `guarantee_refunded`, `guarantee_claimed`.
- **Known limitation:** `get_history` loops over the debts of a single address. That is fine for a demo, but a very long history could eventually exceed per-transaction footprint limits. Pagination or per-party summary storage can be added later if needed.

## Run tests and build

```bash
cargo test
stellar contract build
```

Last verified locally: 29 unit tests pass; WASM builds to 21,575 bytes (`target/wasm32v1-none/release/vouch.wasm`), 15 exported functions. Layer 2 tests cover vouch validation/locking, full refunds on on-chain and confirmed-cash settlement, partial payments, claim timing and auth, guarantee smaller/larger than the balance, and pending cash being ignored and cleared by a claim.
