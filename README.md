# Vouch

A shared "pay later" book on Stellar: a seller records a debt, the buyer confirms it, pays in parts (on-chain USDC or confirmed cash) and builds a repayment history another seller can check. Friends will be able to vouch by locking part of the amount.

## Status (honest)

- **Layer 1 (debt flow): built and unit-tested.** Contract at `contracts/vouch`. Not yet deployed to testnet, so there is **no contract ID or transaction hash yet**.
- **Layer 2 (guarantee / vouch): not started.**
- **Layer 3 (AI entry with Groq): not started.**
- **Layer 4 (cross-chain top-up): not started.**
- **Web app and server: not started.**
- Names and item details are intentionally off-chain; nothing in this repo stores them yet.

## Toolchain

- Protocol 30 (testnet RPC reports `protocolVersion: 30`)
- Stellar CLI 30.0.1
- Soroban Rust SDK 30.0.0 (`soroban-sdk = "=30.0.0"`)
- Rust 1.98.0 with the `wasm32v1-none` target
- Node 22.12+ (only needed for the app/server in later layers)

## Layer 1: debt flow

USDC on testnet has 7 decimals. All amounts in the contract are integer base units (`1 USDC = 10_000_000`).

The contract is deployed with one token address in its constructor:

```text
__constructor(token: Address)
```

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

### Rules

- **Statuses:** `Pending`, `Accepted`, `Rejected`, `PaidOnTime`, `PaidLate`. Overdue is never stored; it is computed from `due`.
- **On-time cutoff:** a final payment (on-chain or confirmed cash) at `timestamp <= due` is `PaidOnTime`; after `due` it is `PaidLate`.
- **Cash counts only after both sides confirm:** the buyer calls `record_cash`, the seller calls `confirm_cash`. Unconfirmed cash does not reduce the balance. The buyer can withdraw it with `cancel_cash`; the seller can reject it with `reject_cash`. Both clear `pending_cash` without moving tokens.
- **Buyer history starts at acceptance:** a new debt is added to the seller's history on creation, and to the buyer's history only when the buyer calls `accept`. Rejected debts never enter the buyer's history (the seller still sees them as rejected).
- **Pending cash is reserved:** `pay` will not accept USDC that would collide with pending cash (available room is `balance - pending_cash`), and `record_cash` cannot make `pending_cash` exceed `balance`. This prevents an overpaid state when the seller later confirms.
- **Closed debts** (rejected, paid on time, paid late) reject every further action.
- **Authorization:** every state-changing call requires the acting party's signature and checks that the address is the stored seller/buyer. `pay` also carries the buyer's authorization for the nested USDC `transfer`.
- **Storage lifetime:** debt records and per-party history indexes live in persistent storage. Instance and touched persistent entries bump from a 30-day threshold to 120 days on state changes and on `get_debt` / `get_history` / `is_overdue`. ~17,280 ledgers per day.
- **Events:** `debt_created`, `debt_accepted`, `debt_rejected`, `payment_made`, `cash_recorded`, `cash_cancelled`, `cash_rejected`, `cash_confirmed`, `debt_settled`.
- **Known limitation:** `get_history` loops over the debts of a single address. That is fine for a demo, but a very long history could eventually exceed per-transaction footprint limits. Pagination or per-party summary storage can be added later if needed.

## Run tests and build

```bash
cargo test
stellar contract build
```

Last verified locally: 20 unit tests pass; WASM builds to 14,872 bytes (`target/wasm32v1-none/release/vouch.wasm`).
