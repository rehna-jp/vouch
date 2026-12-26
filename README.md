# Vouch

A shared "pay later" book on Stellar: a seller records a debt, the buyer confirms it, pays in parts (on-chain USDC or confirmed cash) and builds a repayment history another seller can check. Up to five friends can vouch for an accepted debt by each locking part of the amount in USDC until the buyer pays.

## Status (honest)

- **Layer 1 (debt flow): built, unit-tested, and deployed to testnet** with a live create → accept → pay run (details below). The Layer 1 deployment is from commit `bd936c5`.
- **Layer 2 (group guarantee, up to 5 vouchers): built and unit-tested locally** (34 tests pass). The group-guarantee build includes `vouch`, `claim` and `get_guarantees` with proportional loss and exact rounding; the testnet deployment section is updated once the new build is live. The old Layer 1 contract does not include Layer 2.
- **Layer 3 (AI entry with Groq): not started.**
- **Layer 4 (cross-chain top-up): not started.**
- **Web app and server: not started.**
- Names and item details are intentionally off-chain; nothing in this repo stores them yet.

## Testnet deployment (Layer 1 build — historical)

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

This deployment is the Layer 1 build only (constructor `__constructor(token)`). The Layer 2 group-guarantee build adds `grace_period` to the constructor and needs its own deployment and fresh transaction hashes.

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

### Layer 2: group guarantee (vouch / claim)

Up to **five distinct vouchers** can back one accepted debt. Each voucher locks USDC in the contract; a voucher that vouches again adds to its own amount instead of taking a new slot. **A voucher can lose the locked USDC if the buyer does not pay** (after `due` plus the grace period the seller can claim it), so the app must warn each voucher before they lock funds.

| Function | Who signs | What it does |
| --- | --- | --- |
| `vouch(debt_id, voucher, amount)` | voucher (+ nested USDC transfer auth) | Locks `amount` USDC from the voucher for an accepted, unpaid debt strictly before `due`. Rejects the buyer and the seller (`InvalidVoucher`), zero/negative amounts (`InvalidAmount`), a sixth distinct voucher (`TooManyVouchers`), and any total backing above what is owed (`VouchExceedsOwed`). A voucher that backs again increases its own amount (`Vouched.total_locked` reports the debt's total). |
| `claim(debt_id, seller)` | seller | Available only strictly after `due + grace_period` while guarantees are Active. Pays the seller `min(total backing, balance owed)`. Each voucher loses in proportion to its locked amount and gets the rest back; rounding leftovers are given out one base unit at a time in voucher order so losses sum to the payout exactly. Clears `pending_cash`, reduces the balance, and marks the debt `guarantee_claimed`. One claim per debt (`AlreadyClaimed`). |
| `get_guarantees(debt_id) -> Vec<Guarantee>` | none (public view) | All guarantees for a debt in the order vouchers first backed it. Each entry has `debt_id`, `voucher`, `amount`, `status` (`Active`, `Refunded`, `Claimed`), `locked_at`, `loss` and `returned`. Unknown debt -> `DebtNotFound`; no vouchers -> empty list. |

Vouching rules:

- Only accepted, unpaid debts can be backed, and only before `due` (`VouchAfterDue` at or after `due`; `Closed` once paid, rejected or after a claim).
- The buyer and the seller cannot vouch for their own debt (`InvalidVoucher`).
- The sum of all locked amounts can never exceed the balance still owed (`VouchExceedsOwed`).
- A sixth distinct voucher is rejected (`TooManyVouchers`). An existing voucher can still add more, up to what is owed.

Full payment and claim rules:

- **Full payment refunds every voucher in full:** when `pay` or `confirm_cash` settles the debt, every Active guarantee becomes `Refunded` (`loss = 0`, `returned = amount`) and each gets a `GuaranteeRefunded` event with its full amount. Partial payments do not release guarantees.
- **Proportional loss with exact rounding:** on a claim the payout is `min(total_backing, balance)`. Each voucher's loss starts at `floor(amount_i * payout / total_backing)`; the remaining base-unit leftovers are handed out `+1` each in voucher-list order, so the sum of losses equals the payout exactly and `loss + returned = locked` for every voucher. A `VoucherSettled { debt_id, voucher, locked, loss, returned }` event is emitted per voucher after `GuaranteeClaimed`.
- **Claim timing and authorization:** only the seller can claim, only strictly after `due + grace_period` (at exactly `due + grace_period` it is `NotClaimable`), and only once (`AlreadyClaimed` on a second attempt). No guarantees -> `NoGuarantee`; wrong caller -> `Unauthorized`.
- **Pending cash never blocks a claim:** unconfirmed cash is ignored, cleared to zero (reported in `GuaranteeClaimed.pending_cash_cleared`) and can never be confirmed afterwards. Buyers should get cash confirmed or pay in the app.
- **A claim is recorded as a guarantee, not a buyer payment:** the debt keeps `guarantee_claimed = true` and `guarantee_claimed_amount`. If backing covered the whole remaining balance the debt becomes `Claimed` with no payment entry; otherwise it stays `Accepted` (overdue) with the reduced balance and the buyer can still pay the rest, which settles as `PaidLate` without refunding the consumed guarantees.
- **Storage lifetime:** guarantee lists live in persistent storage under `DataKey::Guarantees(debt_id)`; `vouch`, `claim`, `get_debt`, `get_guarantees` and the refund path extend their TTL to 120 days.

### Rules

- **Statuses:** `Pending`, `Accepted`, `Rejected`, `PaidOnTime`, `PaidLate`, `Claimed` (the guarantee covered the whole remaining balance; not a buyer payment). Overdue is never stored; it is computed from `due`. A claimed debt that is only partly covered stays `Accepted` with a reduced balance.
- **On-time cutoff:** a final payment (on-chain or confirmed cash) at `timestamp <= due` is `PaidOnTime`; after `due` it is `PaidLate`.
- **Cash counts only after both sides confirm:** the buyer calls `record_cash`, the seller calls `confirm_cash`. Unconfirmed cash does not reduce the balance. The buyer can withdraw it with `cancel_cash`; the seller can reject it with `reject_cash`. Both clear `pending_cash` without moving tokens.
- **Buyer history starts at acceptance:** a new debt is added to the seller's history on creation, and to the buyer's history only when the buyer calls `accept`. Rejected debts never enter the buyer's history (the seller still sees them as rejected).
- **Pending cash is reserved:** `pay` will not accept USDC that would collide with pending cash (available room is `balance - pending_cash`), and `record_cash` cannot make `pending_cash` exceed `balance`. This prevents an overpaid state when the seller later confirms.
- **Claim status:** the `Claimed` status means the guarantee covered the whole remaining balance; it is not a buyer payment. A claimed debt that was only partly covered stays `Accepted` with a reduced balance.
- **Closed debts** (rejected, paid on time, paid late, or claimed in full) reject every further action.
- **Authorization:** every state-changing call requires the acting party's signature and checks that the address is the stored seller/buyer/voucher. `pay` carries the buyer's nested USDC `transfer`; `vouch` carries the voucher's nested USDC `transfer`; `claim` needs only the seller's signature because the contract's own token transfers need no extra auth.
- **Storage lifetime:** debt records, per-party history indexes and guarantee lists live in persistent storage. Instance and touched persistent entries bump from a 30-day threshold to 120 days on state changes and on `get_debt` / `get_history` / `is_overdue` / `get_guarantees`. ~17,280 ledgers per day.
- **Events:** `debt_created`, `debt_accepted`, `debt_rejected`, `payment_made`, `cash_recorded`, `cash_cancelled`, `cash_rejected`, `cash_confirmed`, `debt_settled`, `vouched`, `guarantee_refunded`, `guarantee_claimed`, `voucher_settled`.
- **Known limitation:** `get_history` loops over the debts of a single address. That is fine for a demo, but a very long history could eventually exceed per-transaction footprint limits. Pagination or per-party summary storage can be added later if needed.

## Run tests and build

```bash
cargo test
stellar contract build
```

Last verified locally: 34 unit tests pass; WASM builds to 27,710 bytes (`target/wasm32v1-none/release/vouch.wasm`), SHA-256 `959283af34a55c671960ceb2bd30531e03b5bb2ea7dd508d7a64cd26d5a16d2f`. Layer 2 tests cover one and five vouchers, sixth-voucher rejection, a voucher topping up, buyer/seller rejection, vouching at/after `due`, proportional loss with base-unit rounding leftovers (three and five vouchers), partial payment before a claim, pending cash ignored and cleared, partial claim leaving the debt open, full refunds on on-chain and confirmed-cash settlement, double claim, claim timing and authorization, guarantee TTL, and a custom grace period. Layer 1 tests confirm `cancel_cash`, seller cash rejection (`reject_cash`), and buyer history only on acceptance.
