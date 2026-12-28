# Vouch

A shared "pay later" book on Stellar: a seller records a debt, the buyer confirms it, pays in parts (on-chain USDC or confirmed cash) and builds a repayment history another seller can check. Up to five friends can vouch for an accepted debt by each locking part of the amount in USDC until the buyer pays.

## Status (honest)

- **Layer 1 (debt flow): built, unit-tested, and deployed to testnet.** Live create → accept → pay run recorded below on the original Layer 1 deployment from commit `bd936c5`; the full Layer 1 flow (accept, reject, partial payments, record/confirm/cancel/reject cash) was also exercised on the current deployment through the web action layer (debts #2–#4 below).
- **Layer 2 (group guarantee, up to 5 vouchers): built, unit-tested (34 Rust tests pass), and deployed to testnet** from commit `fdcded4`. The live group-guarantee contract has `vouch`, `claim` and `get_guarantees` with proportional loss and exact rounding. Live runs on the current deployment cover three real vouchers vouch → partial payments → cash paths → claim with unconfirmed cash pending → late final payment (debt #3), and two vouchers refunded in full after payment (debt #4). Buyer/seller/late-vouch rejections, sixth-voucher rejection, five-voucher rounding and double claim are covered by unit tests and (except the 5-voucher/rounding cases) by live expected-failure checks.
- **Layer 3 (AI entry with Groq, including voice input): built server-side, wired into the create form, and live-verified with Groq.** `server/` is a small Node/TypeScript API (`POST /api/parse-debt`, `POST /api/transcribe`, `GET /api/health`) whose AI routes are stateless: it calls Groq with the strict structured-outputs model `openai/gpt-oss-20b`, validates and normalizes `{buyer, amount, currency, item, due}` server-side, asks for missing fields, and never signs or moves money. Voice input records up to 30 seconds in the browser, sends the clip to the server for Groq speech-to-text (`whisper-large-v3-turbo`, checked against current docs), and puts the transcript into the editable message box — it never parses or creates a debt automatically. The `#/create` page shows an AI card, asks the server through Vite's `/api` proxy, prefills the editable form, and creates nothing until the seller confirms and signs in their wallet. `GROQ_API_KEY` is read only from `server/.env` (gitignored; `server/.env.example` committed). A live run with a real key returned valid drafts and a live transcription (details below).
- **Off-chain item/name notes and WhatsApp reminders: built.** The create form has optional item, seller-name and buyer-name fields. After the on-chain debt confirms, the browser saves them with `PUT /api/debts/:id/note` to a local JSON file (`server/data/notes.json`, gitignored; override with `VOUCH_DATA_FILE`), with saving / saved / failed-and-retry states; a note failure never undoes or hides the recorded on-chain debt. `GET /api/debts/:id/note` loads the note on the debt page, labelled honestly as seller-provided off-chain metadata that is not on-chain and not verified by the contract, with distinct absent and server-unavailable states. Unpaid Pending/Accepted debts show a **Send reminder on WhatsApp** button that opens `https://wa.me/?text=...` with a ready-written reminder including the debt link; nothing is sent until the user presses send in WhatsApp.
- **Layer 4 (cross-chain top-up with Circle CCTP): built and unit-tested; partially live-verified (no funded end-to-end burn yet).** The debt page has a **Cross-chain top-up** card for the buyer, active vouchers and helpers on unpaid Pending/Accepted debts. It sends testnet USDC from **Ethereum Sepolia** (CCTP domain 0) through Circle's CCTP V2 with Fast Transfer and Stellar's `CctpForwarder` (domain 27) into the buyer's, a voucher's, or the connected helper's own Stellar G account; the user then still calls **Pay with USDC** or **Vouch with USDC** separately. `mintRecipient` and `destinationCaller` are always the forwarder and the Stellar recipient is in the hook data (details below). Base Sepolia is configured but hidden in the UI until it is verified. **Honest gap:** live Sepolia public-RPC reads, the live Circle fee quote, and the forwarder's expected-failure path were checked, and the full UI was smoke-tested at 320/390px with an injected fake EIP-1193 wallet and temporary local pending records; a real funded Sepolia burn → Circle attestation → Stellar `mint_and_forward` has **not** been completed yet because no funded Sepolia ETH/USDC wallet was available (faucets required a captcha, which was not bypassed). No CCTP transaction hashes are claimed or shown as complete. See the Layer 4 section for the exact boundary.
- **Web app (`web/`): built and wired to the live testnet contract** (Vite + React 19 + TypeScript, mobile-first, branded per `AGENTS.md`). It connects Stellar Wallets Kit (`3.0.0-beta.2`, testnet), reads live contract state over Soroban RPC and Horizon account balances, and exposes real transactions: record debt, accept/reject, pay USDC, record/cancel/reject/confirm cash, vouch with a required loss-risk checkbox, claim after grace, and (Layer 4) a CCTP top-up card using an injected EVM wallet plus a separate Stellar mint transaction. Includes a shareable debt link, a public shareable history page per wallet, a clearly labelled demo mode (120-second due window), transaction links to stellar.expert, an AI entry card (Layer 3) that fills an editable draft, off-chain item/name notes, and a WhatsApp reminder button. Failed on-chain transactions map the real contract error from Soroban diagnostic events (for example `VouchAfterDue` becomes "Friends can only vouch before the due time.") instead of surfacing an SDK TypeError. 76 web unit tests pass and `npm run build` passes.
- **Server and remaining app features (honest):** the local server exists in `server/` (AI entry plus the note store). The note store is unauthenticated local demo metadata in a JSON file, not a database or app-level security boundary: anyone who can reach the server can overwrite a note for any debt id. Names and item details stay off-chain by design. The cross-chain top-up needs an injected EVM wallet in the browser and a separate Stellar wallet signature for the final mint; it is not a single-click bridge and does not auto-pay or auto-vouch the debt.
- **Signing note (honest):** the 26 live testnet transactions listed below were submitted by `npm run flow:live`, which calls the same `web/src/lib/actions.ts` action layer the UI buttons use, signed with local Stellar CLI test keys (`basicNodeSigner`). Browser signing through the Stellar Wallets Kit picker was verified up to opening the branded picker and restoring a connected session in headless Chrome (with Horizon balances and role-gated UI checked for seller, buyer, voucher and guest); no browser-extension-signed transaction is recorded here yet.

## Testnet deployment (Layer 2 group guarantee build)

- **Contract ID:** `CD3FXWZR4H66QTIDWRZUJ646BV27HOAI3YZPIHDQCY7GEJCS2L6W4L3O`
- **Deployed from commit:** `fdcded4` (Layer 2 group guarantee)
- **Network:** testnet (`Test SDF Network ; September 2015`, Protocol 30)
- **WASM hash:** `959283af34a55c671960ceb2bd30531e03b5bb2ea7dd508d7a64cd26d5a16d2f` (27,710 bytes)
- **Constructor:** `token = CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (USDC SAC), `grace_period = 30` seconds
- **Public test accounts (keys are not in the repo):**
  - seller / deployer: `GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ`
  - buyer: `GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A`
  - voucher 1: `GCZAXP5MU6QWMSH26ZGHNPPJ7CQ5L6W7XNIS26VHVMFLYX2U46LQHVOW`
  - voucher 2: `GDIATVLIKH3G2SBOVXAXFY2I5YTNWVLFSZXF7Z3FELO546TAY7UX2C3R`
  - voucher 3: `GDZ6P5M2SJCQS2IGQU5EZME7AUW5VA6MZT3VSMP5QLB3DKHBJ2ZHTWJF`

Voucher accounts were funded with test XLM via Friendbot, given a USDC trustline, and sent 2 USDC each from the buyer. Debt #1 is 5 USDC (`50,000,000` base units), due `1798293708`, with a 30-second grace period (claim allowed strictly after `1798293738`).

| Step | Transaction hash (testnet) | Ledger | Result |
| --- | --- | --- | --- |
| Upload WASM | `3beef12de06b82287eced0f206c24ebc77f8f370f043661d185a968019c1c4ca` | 6453970 | SUCCESS |
| Deploy contract (token + grace period) | `b503c9c9942b3074d59b9d8bdb9ee4c721257191ecc6104ce5fd262a1bd0ebe8` | 6453972 | SUCCESS |
| `create_debt` (seller): debt #1, 5 USDC, due `1798293708` | `4fdce496357be6bbb588e7cff897e0ed5437bcdc0e7e5be851a10a4cba20c4b6` | 6453975 | SUCCESS |
| `accept` (buyer): debt #1 | `7bc57a3fdda424a7a5395d283dab9ee0afa9dd6e091a85f0256801141c7f1370` | 6453976 | SUCCESS |
| `pay` (buyer, partial): `10,000,001` base units (1.0000001 USDC), remaining `39,999,999` | `e8445f2fa8760708a65704ecc699d419bbc8f4fcd9e825e3d1757b7769222777` | 6453979 | SUCCESS |
| `vouch` (voucher 1): `12,000,000` base units (1.2 USDC), total locked `12,000,000` | `32037f0e40fecc55f9a7f405fb23f775d4d1998efcfa52d3a8629534886a2958` | 6453983 | SUCCESS |
| `vouch` (voucher 2): `10,000,000` base units (1.0 USDC), total locked `22,000,000` | `c4b8299ce92edc1060d0c55cc1380254ffe85e51d75293402233af303165d0c0` | 6453984 | SUCCESS |
| `vouch` (voucher 3): `8,000,000` base units (0.8 USDC), total locked `30,000,000` | `52320ce01568f0d4dc537eb76266cea3bfec5d17305989b7faabf6ba4e55d6b1` | 6453985 | SUCCESS |
| `pay` (buyer, partial): `12,000,000` base units (1.2 USDC), remaining `27,999,999` | `c01743b020537c59fc1c3be88e6353522569101d37495f809366f2712d945817` | 6453987 | SUCCESS |
| `claim` (seller): after `due + 30s`, at `1798293750` | `2170eeb554141a31a37f534b295976122d8a66be04dcff3c5bf3266d0bfeeb48` | 6454018 | SUCCESS |

All ten transactions were re-checked with testnet RPC `getTransaction` and returned `status: SUCCESS`.

After the run:

- `get_debt(1)` returned `status: Claimed`, `balance: 0`, `pending_cash: 0`, `guarantee_claimed: true`, `guarantee_claimed_amount: 27999999`, `settled_at: 1798293750`, and two `OnChain` payments (`10000001` and `12000000`).
- `claim` paid the seller `27,999,999` base units (the remaining balance, which was less than the `30,000,000` total backing) and cleared pending cash `0`.
- `get_guarantees(1)` returned all three entries as `Claimed`:

| Voucher | Locked | Loss | Returned |
| --- | --- | --- | --- |
| 1 | `12,000,000` | `11,200,000` | `800,000` |
| 2 | `10,000,000` | `9,333,333` | `666,667` |
| 3 | `8,000,000` | `7,466,666` | `533,334` |

Losses sum to `27,999,999` (exactly the payout) and returns sum to `2,000,001`; losses + returns = `30,000,000` locked. In base units the floor shares were `11,199,999`, `9,333,333`, `7,466,666` (sum `27,999,998`); the one leftover base unit went to voucher 1, making `11,200,000`.

Final USDC balances: seller `70,000,000` (7 USDC), buyer `897,999,999` (89.7999999 USDC), voucher 1 `8,800,000`, voucher 2 `10,666,667`, voucher 3 `12,533,334`, contract `0`. Raw transactions are viewable at `https://stellar.expert/explorer/testnet/tx/<hash>`.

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

This is the older Layer 1 deployment only (constructor `__constructor(token)`); it has no `vouch` / `claim`. The current group-guarantee contract is the Layer 2 deployment above.

## Toolchain

- Protocol 30 (testnet RPC reports `protocolVersion: 30`)
- Stellar CLI 30.0.1
- Soroban Rust SDK 30.0.0 (`soroban-sdk = "=30.0.0"`)
- Rust 1.98.0 with the `wasm32v1-none` target
- Node 22.12+ (web app in `web/`; verified with Node 24.20)

## Layer 1: debt flow

USDC on testnet has 7 decimals. All amounts in the contract are integer base units (`1 USDC = 10_000_000`).

The contract is deployed with the token address and the claim grace period (seconds after `due`) in its constructor:

```text
__constructor(token: Address, grace_period: u64)
```

For the demo the contract was deployed with a 30-second grace period (the brief allows 3 days; tests use `3 * 24 * 60 * 60`).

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

## Layer 3: AI entry (Groq)

The helper is a small server in `server/` (Node 22.12+, TypeScript, `node:http`). It holds no wallet keys and cannot sign or move funds; the AI route is stateless and does not store the typed message.

- `POST /api/parse-debt` accepts `{ "message": "...", "timeZone": "Europe/Berlin" }` (message 1–2000 characters, request body ≤ 8 KiB) and returns `{ draft: { buyer, amount, currency, item, due }, missing, question, notes, model }`.
- **Voice input (added 2026-12-28):** `POST /api/transcribe` accepts raw audio (`webm`, `ogg`, `mp4`, `m4a`, `mp3`, `wav` or `flac`, ≤ 2 MiB) with no JSON wrapper, and calls Groq speech-to-text at `https://api.groq.com/openai/v1/audio/transcriptions` using the same server-side `GROQ_API_KEY`. The default model is `whisper-large-v3-turbo`, one of the two speech-to-text models currently listed at https://console.groq.com/docs/speech-to-text (checked 2026-12-28; the other is `whisper-large-v3`), overridable with `GROQ_TRANSCRIBE_MODEL`. The server sends Groq a multipart form with `file`, `model`, `response_format=json`, `temperature=0`, trims the transcript, caps it at 2000 characters, and returns only `{ text, model }`. Audio is not stored, logged or written to disk.
- On `#/create`, the AI card has a **Record voice message** button. The browser uses `MediaRecorder` + `getUserMedia` to record locally, shows elapsed time, stops automatically at 30 seconds (or when the seller taps **Stop and transcribe**), releases the microphone immediately, and sends the clip to `/api/transcribe`. The transcript is appended to the editable **Your message** box; the seller can edit it and then press the existing **Fill the form with AI** button to use the existing parsing flow. Voice input never triggers parsing, signing, or debt creation by itself. The app handles unsupported browsers, missing microphones, busy microphones and denied microphone permission with plain-language messages while keeping manual typing available; the server caps audio size and validates content type, and Groq errors map to honest messages without exposing the key.
- It calls Groq at `https://api.groq.com/openai/v1/chat/completions` using `GROQ_API_KEY` from `server/.env` only. The default model is `openai/gpt-oss-20b` (overridable with `GROQ_MODEL`) with strict structured outputs: `response_format.json_schema.strict = true`, all five fields required, nullable union types `["string", "null"]`, and `additionalProperties: false`, following https://console.groq.com/docs/structured-outputs. The single user message supplies the server's current UTC time plus the user's timezone/local time so relative dates such as "tomorrow at 6pm" resolve in the user's timezone, and treats the typed message as untrusted data.
- The server validates the model output before returning it: `buyer` must be a checksum-valid Stellar G address (otherwise dropped with a note), `amount` must be a positive decimal with at most 7 decimals and is canonicalized, `currency` is normalized to an uppercase code (`$`/`€`/`£` map to USD/EUR/GBP), `item` is whitespace-collapsed and limited to 200 characters, and `due` must be an ISO date-time with an explicit timezone offset in the future (normalized to UTC; past or ambiguous dates are dropped with a note). Any missing or dropped field appears in `missing`, and `question` asks the seller for it in plain language.
- On the web app, `#/create` shows the AI card after the wallet connects. It displays the assistant's question, warnings from server validation, and the parsed draft, then copies the values into the editable form fields: buyer address, amount, currency, item, and due date/time (converted to local time). The currency field is editable but must be `USDC` before recording because the testnet contract only accepts USDC; the optional item field (plus optional seller/buyer names) is labelled off-chain and saved to the note store after recording. AI never fills the transaction or signs: the seller must review/edit the fields, click **Record debt on testnet**, and sign in their own wallet.
- Honest failure states: if the local server is not running, Vite's `/api` proxy returns a JSON 503 saying which URL it could not reach and how to start it (`npm run demo` or `npm --prefix server start`), instead of a blank HTTP 500. Without `GROQ_API_KEY` the endpoint returns HTTP 503 with a clear message and the UI shows it while the manual form still works. Upstream errors (bad key, rate limit, missing model, timeout, malformed output) map to plain messages without exposing the key or raw upstream text. The key is never sent to the browser; the message is not logged or stored by the server.
- Verification status: 39 server unit/HTTP tests pass in total; the Groq portion covers request schema/prompt, normalization, missing-field questions, invalid-value dropping, upstream error mapping, body/method validation, honest 503 without a key, and voice transcription (MIME/content-type normalization, multipart form fields, transcript trimming/capping/empty-speech handling, timeout/network/upstream error mapping, 2 MiB limit, and honest 503) using an injected fetch for Groq. Web tests add voice helpers (recorder MIME choice, denied/missing/busy microphone messages, transcript append/cap, upload/error/response validation). Headless-Chrome smoke tests covered the real server's 503 state, a temporary local mock for success/missing/EUR-blocked paths at 320px and 390px, and—after a real `GROQ_API_KEY` was added to `server/.env`—live Groq calls through the Vite `/api` proxy with no horizontal overflow or console errors.

### Live Groq check (2026-12-27, model `openai/gpt-oss-20b`)

With `GROQ_API_KEY` in `server/.env` (never committed; `GET /api/health` reported `aiConfigured: true`), real requests to `POST /api/parse-debt` returned:

- **Full draft** — message `"Sam owes me 25.50 USDC for lunch, due tomorrow at 6pm. Buyer address: GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A"`, `timeZone: "Europe/Berlin"` → HTTP 200 in ~0.9s; `buyer` exact testnet buyer address, `amount: "25.5"`, `currency: "USDC"`, `item: "lunch"`, `due: "2026-12-28T17:00:00.000Z"` (Dec 28 6:00 PM Berlin time), `missing: []`, `notes: []`, `model: "openai/gpt-oss-20b"`. In the real `#/create` UI through the Vite proxy, the same message prefilled Buyer, Amount `25.5`, Currency `USDC`, Item `lunch`, and the local Due field, showed the review question, and left Record debt disabled only by normal wallet/network gates until the seller signs (no transaction was submitted).
- **Missing fields** — message `"Lunch with Sam tomorrow"` → all five fields `null`, `missing: ["buyer","amount","currency","item","due"]`, and the plain-language question asking for each. In the 320px UI, the missing fields were left blank/dashed in the draft summary, no alert appeared, and nothing was recorded.
- **Non-USDC currency** — message `"Rent is 25 euro, due Jan 2 2027 at 6pm. Buyer GABC"` → `buyer: null` (invalid partial address not accepted; `missing: ["buyer"]`), `amount: "25"`, `currency: "EUR"`, `item: "Rent"`, `due: "2027-01-02T18:00:00.000Z"`.
- **Past due date** — message with `"due yesterday at 6pm"` → the model's past due timestamp was dropped server-side, `due: null`, `missing: ["due"]`, and a note: `"The due time found in the message is already in the past. Pick a future date and time."`

### Live Groq speech-to-text check (2026-12-28, model `whisper-large-v3-turbo`)

With the same server-side `GROQ_API_KEY`, a generated WAV clip of the sentence `"Sam owes me twenty five USDC for laptop repair, due tomorrow at six pm."` was posted as raw `audio/wav` to `POST /api/transcribe` and returned HTTP 200 in about a second: `{"text":"Sam owes me 25 USDC for laptop repair. Due tomorrow at 6 PM.","model":"whisper-large-v3-turbo"}`. Posting that transcript to `POST /api/parse-debt` returned the existing draft (`amount: "25"`, `currency: "USDC"`, `item: "laptop repair"`, `missing: ["buyer"]`) — proving the audio → transcript → existing parsing path without creating any debt. The browser's actual `MediaRecorder` + microphone-permission UI path is covered by unit-tested helpers and the production build, but a real microphone recording inside the browser was not automated here; the live check posted the WAV directly to the same endpoint the browser calls.

The live smoke tests did not create any debt or send any transaction; they only exercised the read-only draft endpoint and the form prefill.

## Layer 4: cross-chain top-up (Circle CCTP)

**Built, unit-tested, partially live-verified.** The card appears on `#/debt/:id` for a connected Stellar wallet that is not the seller when the debt is Pending or Accepted with a balance above zero. It lets the buyer, an active voucher, or a helper top up USDC from an injected EVM wallet on **Ethereum Sepolia** into a Stellar G account (buyer, active voucher, or the connected viewer's own account). USDC lands in that G account, never in the Vouch contract, and then the user must still press **Pay with USDC** or **Vouch with USDC** in the app; a top-up never pays or vouches automatically.

### Route, addresses and the fund-loss invariant

- **Stellar testnet CCTP addresses (domain 27)**, checked against Circle's Stellar contract reference and with `stellar contract info interface` on testnet (2026-12-27):
  - CctpForwarder: `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` (`mint_and_forward(message, attestation)`)
  - MessageTransmitter: `CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY`
  - TokenMessengerMinter: `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`
- **Source chain config** (`web/src/lib/cctp.ts`): **Ethereum Sepolia** (`chainId 11155111`, CCTP domain `0`) is visible with USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, TokenMessengerV2 `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA`, MessageTransmitterV2 `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275`, and public RPC endpoints `https://ethereum-sepolia-rpc.publicnode.com` / `https://sepolia.drpc.org`. **Base Sepolia** (`chainId 84532`, domain `6`, USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, same V2 messenger/transmitter) is configured with `visible: false` and is not rendered or selectable. The app only renders chains whose `visible` flag is `true`; `visibleCctpChains()` currently returns Ethereum Sepolia only.
- **Fund-loss-critical invariant:** every burn sets **both** `mintRecipient` and `destinationCaller` to the 32-byte value of the Stellar `CctpForwarder` contract ID (decoded from its contract strkey), and puts the selected Stellar recipient in Circle's inbound hook data: bytes `0..23` zero, bytes `24..27` big-endian u32 version `0`, bytes `28..31` big-endian u32 UTF-8 length `56`, bytes `32+` the 56-byte G-account strkey. Only ed25519 G accounts are accepted (no C or muxed accounts). The Vouch contract is never a CCTP recipient. Unit tests decode the exact `depositForBurnWithHook` calldata and hook data and check that both recipient fields equal the forwarder and that the hook recipient round-trips to the chosen G account.
- **Burn call:** `depositForBurnWithHook(amount, destinationDomain, mintRecipient, burnToken, destinationCaller, maxFee, minFinalityThreshold, hookData)` on TokenMessengerV2 with Fast Transfer (`minFinalityThreshold = 1000`; Standard `2000` is defined in constants but not used by the UI). Circle's fee formula used for the preview/cap is `protocolFee6 = amount6 * round(minimumFeeBps * 100) / 1_000_000` (integer division in EVM 6-decimal units) and `maxFee6 = protocolFee6 * 120 / 100` (protocol fee plus the 20% buffer). Live Iris sandbox quote on 2026-12-28 for Sepolia → Stellar returned `fastFeeBps: 1`, `standardFeeBps: 0`; the fee is read live rather than hard-coded.
- **Decimals:** EVM USDC has 6 decimals and Stellar USDC has 7; `web/src/lib/cctp.ts` converts between them (`evmUnitsToStellarUnits` multiplies by 10) and formats/validates EVM input to 6 decimals. Amounts must be positive, within the connected EVM USDC balance, at most Circle's `$10,000,000` single-burn cap, and not swallowed by the fee.

### What the card does

1. **Recipient check (live):** reads the selected Stellar G account from Horizon testnet (`fetchAccountInfo`) and shows whether it is funded and has a USDC trustline; a missing account/trustline blocks the burn with a plain warning. The buyer is the default recipient; an active voucher opening the page defaults to topping up their own account.
2. **EVM wallet (injected EIP-1193 only):** detects `window.ethereum`, asks for authorization with `eth_requestAccounts`, shows the EVM address and network pill, and blocks on the wrong chain. **Switch to Ethereum Sepolia** uses `wallet_switchEthereumChain`, adds the chain via `wallet_addEthereumChain` when the wallet returns `4902`, then verifies the chain ID and reports if the wallet is still on another chain. Wallet rejection, pending requests, disconnects, unauthorized accounts, unknown chains, insufficient gas, nonce sync and RPC failures map to plain messages.
3. **Balance snapshot (live):** reads Sepolia USDC balance, ETH for gas, and the TokenMessengerV2 allowance through viem `createPublicClient` against the public RPC fallback list. The UI reports the real values and blocks burning when the snapshot fails or when the EVM account has `0 ETH` for gas; it never substitutes mocked balances.
4. **Fee and amount preview:** fetches Circle's Iris sandbox fee quote (`https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/{sourceDomain}/27`), shows bps, estimated fee, expected arrival and the `maxFee` cap with the 20% buffer, and flags amounts over balance or swallowed by fees.
5. **Approval + burn:** `executeTopUpBurn` first validates the amount/recipient/chain and re-reads the snapshot, simulates the exact USDC approval (only when existing allowance is below the amount; approval is for the exact amount, not unlimited) and the burn **before any wallet prompt** so simulation failures stop early. It sends the approval, waits for its receipt, sends the burn with the exact calldata above, and records the real burn hash in browser `localStorage` (`vouch.cctp.pending.v1`). A receipt that is still pending, reverted, or unreachable keeps the real burn hash and reports the stage honestly rather than inventing success.
6. **Circle attestation (live):** polls Circle's sandbox Iris API `/v2/messages/{sourceDomain}?transactionHash=0x...`. Only `status === "complete"` with valid hex `message` and `attestation` bytes produces an attested record. HTTP 404, `pending_confirmations`, empty/malformed bytes, or network failures stay in an honest waiting/error state; the UI never fabricates attestation bytes.
7. **Final Stellar mint (separate wallet signature):** only an `attested` record enables **Mint … on Stellar**, which calls `mint_and_forward(message, attestation)` on the Stellar `CctpForwarder` through `web/src/lib/actions.ts` using the connected Stellar wallet (`mintAndForward`). This is permissionless: any connected Stellar wallet can submit it and pays the Soroban fee; the EVM owner does not have to be the same wallet. Forwarder/yield errors (`6000`–`7314`, including `7303` message-format rejection) are mapped to plain explanations. On success the record is marked `minted` with the real Stellar tx hash and linked on stellar.expert, and the debt page reloads; if no real Stellar hash confirms, the record stays un-minted.
8. **Pending records:** `localStorage` key `vouch.cctp.pending.v1` stores up to 12 validated records per browser with stages `burn_submitted`, `burn_confirmed`, `attested`, `minted`, real burn/mint hashes and optional Circle bytes. Records are validated on read (corrupt or unknown-chain entries are ignored), never invented, and can be re-checked with **Check Sepolia confirmation** / **Check Circle attestation**, minted when attested, or dismissed once minted/reverted. Setup steps before the burn are not persisted. Local storage is browser-local and not synced; clearing it loses the saved list (transaction hashes already on chain remain).

### Layer 4 verification status (honest)

- **Unit tests (32 new tests):** `web/src/lib/cctp.test.ts` (15 tests) covers chain visibility (Sepolia visible, Base Sepolia hidden), hex/byte helpers, 6↔7 decimal conversion, fee parsing/formula/validation, recipient list/default, forwarder bytes32 equality, hook-data encoding/decoding and rejection of invalid recipients, Iris response parsing/limbo states, pending record parsing/caps/storage failure, and calldata encode/decode. `web/src/lib/evmWallet.test.ts` (7 tests) covers injected-provider detection, chain/account parsing, chain switching (direct, add after `4902`, nudge, still-wrong error), tx sending, event subscriptions, error mapping and native balance formatting. `web/src/lib/topUpFlow.test.ts` (10 tests) covers approval-only-when-needed, exact approval, pre-prompt rejection of bad inputs/gas/fees/recipients, approval/burn failure handling, pending/reverted receipt handling, Iris pending/error/complete handling, never marking attested without real bytes, pending refresh/mint/dismiss helpers, mint only with valid bytes and real Stellar hash, fee preview and unknown-chain records.
- **Live read/expected-failure checks (2026-12-27/28, no transaction sent):** a temporary unfunded Sepolia EVM address was read via the real `readEvmAccountSnapshot` (returned `usdc6: 0`, `nativeWei: 0`, `allowance6: 0`), real `fetchIrisFeeQuote(0, 27)` returned `{fastFeeBps: 1, standardFeeBps: 0}`, and a testnet Soroban call to the forwarder with dummy bytes returned the expected `HostError #7303` (mapped to a plain message). The Stellar CCTP contract specs were read with `stellar contract info interface`.
- **Headless Chrome smoke (2026-12-28, live debt #5, 320px and 390px):** verified guest sees no card; buyer sees the honest **No EVM wallet detected** state with disabled burn, live recipient check and live 1 bps fee; active voucher defaults to their own recipient; an injected fake EIP-1193 wallet tests connect, wrong-chain warning, explicit switch to Sepolia and live public-RPC snapshot showing `0 ETH` with burn disabled; the risk warning and forwarder/hook invariant text render; amount-over-balance validation blocks burning; temporary `localStorage` records for all four stages render honest labels, Check buttons perform real public-RPC/Iris reads on fake hashes and stay pending, and Dismiss removes a minted record. No horizontal overflow at 320px and no unexpected console errors (the only expected one was the deliberate Iris 404 for a fake hash). These smoke tests used a fake EVM provider and temporary pending records only; no EVM transaction was signed or broadcast.
- **Not completed / honest limits:** **a live funded Ethereum Sepolia burn → Circle Fast Transfer attestation → Stellar `mint_and_forward` → recipient USDC balance has NOT been run end-to-end.** The temporary EVM account had `0 ETH` and `0 USDC`; the Sepolia PoW faucet reported `captcha.requiredForStart: true` and its session API returned `INVALID_CAPTCHA`, and other faucets required captcha/mainnet login/social checks. The captcha was not bypassed. Therefore no CCTP transaction hashes are presented as successful, Base Sepolia stays hidden/unverified, and the UI/README state this gap plainly. Also: only injected EIP-1193 EVM wallets are supported (no WalletConnect/mobile EVM deeplink or WalletConnect EVM QR); only Circle's sandbox Iris API is called; fees and attestation delays are controlled by Circle; the EVM wallet and Stellar wallet are separate signatures; pending records are local to one browser; and the forwarder mint pays a Soroban fee from the Stellar wallet that submits it.

## Off-chain notes and WhatsApp reminders

These are the two "quick wins" from the brief; names and item details stay off-chain and never gate contract state.

### Off-chain note API and storage

- `GET /api/debts/:id/note` returns `{ "note": null }` when nothing was saved, or `{ "note": { "debtId", "item", "sellerName", "buyerName", "updatedAt" } }`.
- `PUT /api/debts/:id/note` accepts a JSON object with any of `item` (≤ 200 chars), `sellerName` (≤ 80) and `buyerName` (≤ 80); at least one must be non-empty. Strings are trimmed and whitespace-collapsed, control characters are replaced, unknown keys are rejected, and values of `null` are stored as absent. Invalid ids/bodies return 400, bodies over 8 KiB return 413, wrong methods return 405.
- Notes are keyed by canonical positive `u64` debt id and stored in `server/data/notes.json` (gitignored, created on first save; override with `VOUCH_DATA_FILE`). Writes are serialized in-process and use a temp file + rename. A corrupt store file is reported as an honest 500 (`note_store_error`) rather than silently overwritten.
- The note is deliberately local and unauthenticated: there is no login or wallet-signature check on the note endpoint, and anyone with server access can read or overwrite notes. The debt page says this plainly ("seller-provided", "not on-chain", "not verified by the contract"). If the server is down, the on-chain debt page still works and the note card shows an unavailable state with Retry.
- On `#/create`, the optional item/seller-name/buyer-name fields are saved after the on-chain transaction succeeds; the confirmation panel shows saving, saved, or failed with **Retry saving note**. A note failure never rolls back or hides the recorded debt, and leaving all three fields blank saves nothing.

### WhatsApp reminder

- On debt pages with status `Pending` or `Accepted`, a **Send reminder on WhatsApp** button opens `https://wa.me/?text=<encoded reminder>` in a new tab (with `rel="noreferrer"`). The reminder text is built client-side from the live debt: debt id, amount / remaining balance, due date, item and names when a note was loaded, and the shareable debt link. Pending reminders ask the buyer to review and accept or reject; accepted reminders show how much is still unpaid.
- The app never sends a message or contacts WhatsApp itself: it only opens WhatsApp with the text pre-filled, and the user must press send. Closed/paid/rejected debts do not show the button.

### Verification

- Server tests cover note validation, persistence, isolation by debt id, concurrent writes, corruption handling, HTTP status codes, and oversized bodies. Web tests cover the note client (load/absent/save/error/timeout/validation) and the reminder generator/URL.
- Headless-Chrome smoke at 320px and 390px on live testnet debt #5 verified the note card (item/names with off-chain caveat), a present WhatsApp button with an encoded reminder, no horizontal overflow, and no console errors. Debt #4 verified both the absent-note state and that the WhatsApp button is hidden on a paid debt. With the local server stopped, debt #5 still rendered the live on-chain debt and showed the note error state with **Retry note** and no console errors. (The smoke test wrote only to a temporary `VOUCH_DATA_FILE`, not the repo.)

## Run the web app (demo)

The mobile-first web app lives in `web/` and needs Node 22.12+. It reads the live Layer 2 testnet deployment above.

### One command for the demo

```bash
cd server && npm install && cd ..    # once
cd web && npm install && cd ..       # once
cp server/.env.example server/.env   # optional: add GROQ_API_KEY for AI entry (never commit server/.env)
npm run demo                         # starts the local server on 127.0.0.1:8787 and app on 127.0.0.1:5173, opens browser
```

`npm run demo` runs `scripts/demo.mjs`, which starts the AI server (`server/`) and `web`'s Vite demo server together and stops both on Ctrl-C. Without `GROQ_API_KEY`, the manual create form works and the AI card reports honestly that AI entry is not configured. The Vite dev and preview servers proxy `/api` to `http://127.0.0.1:8787` (override with `VOUCH_SERVER_URL` in `web/.env.local` if you change the server port).

Individual commands:

```bash
cd server && npm run dev   # AI server with watch (default http://127.0.0.1:8787)
cd server && npm start     # AI server once
cd web && npm run dev      # web app without opening a browser
```

From `web/`:

```bash
npm test             # 76 web unit tests (CCTP config/calldata/fee/Iris/pending, EVM wallet, top-up flow, AI client, voice helpers, notes client, reminders, parsing, errors, failed-tx diagnostics, permissions, routes, wallet gates)
npm run build        # type-check + production build into web/dist
npm run preview      # serve web/dist locally (also proxies /api to 127.0.0.1:8787)
npm run flow:live    # real testnet walkthrough with local Stellar CLI keys (see below)
```

From `server/`:

```bash
npm test             # 39 server tests (notes store + mocked Groq fetch for parse and voice transcription; no network)
npm run typecheck    # TypeScript check
```

Routes (hash routing, works from any static host):

- `#/` — home: live debt #1 read from the contract, how it works, risk warning, six-step "one judge, six wallets" guide.
- `#/create` — seller records a debt (wallet required): an AI entry card asks Groq through the local server to fill an editable draft or asks for missing fields, then the seller reviews/signs and gets a shareable debt link, facts and the real transaction hash. The AI never signs or moves money.
- `#/debt/:id` — live debt page: status, parties, paid-by-buyer total, group-guarantee progress and voucher list, timing/settlement card, the action cards for the connected role, and (for connected non-sellers on unpaid Pending/Accepted debts) the Layer 4 cross-chain top-up card.
- `#/history` — look up any Stellar testnet address; `#/history/:address` is the public shareable repayment history page (no wallet needed).

What is wired on testnet:

- **Wallet:** Stellar Wallets Kit `3.0.0-beta.2` with `defaultModules()` on testnet. The wallet menu opened from the top-right address button reads XLM and USDC balances from Horizon testnet, reports unfunded/missing-trustline states with inline warnings, can add the USDC trustline (classic `changeTrust`, needs XLM for the fee), and links to Friendbot and Circle's faucet.
- **Role-gated actions:** buttons appear only for the wallet that can sign them. Buyer: accept/reject (pending), pay USDC, record cash, cancel unconfirmed cash. Seller: confirm or reject unconfirmed cash, claim the guarantee after due + grace. Friends (not buyer or seller): vouch with USDC after ticking an explicit "I can lose the USDC I lock" checkbox, with the loss warning shown before locking. Every successful action shows its transaction hash linked to stellar.expert; the page re-reads contract state and wallet balances afterwards.
- **Honest state and errors:** all numbers come from Soroban RPC or Horizon; read failures show an error with Retry, never a mocked fallback. Wallet and contract errors are mapped to plain messages (e.g. wrong wallet `#8`, overpay `#9`, buyer/seller vouch `#13`, claim too early `#15`, already claimed `#16`). Simulation-only failures never prompt the wallet.
- **AI entry (Layer 3, Groq via local server, with voice input):** described in the Layer 3 section above. The AI card has a 30-second voice recorder that sends audio to the server for Groq transcription and places the text in the editable message box; the existing parse button still fills the form, and nothing is parsed or created automatically. The form also has editable Currency (USDC-only guard before submit) and optional off-chain item/seller-name/buyer-name fields, saved to the local note store after the on-chain debt confirms. The AI routes stay stateless and keep `GROQ_API_KEY` server-side.
- **Off-chain notes and WhatsApp reminders:** item and names are saved keyed by debt id in a local JSON file on the server and shown on the debt page with an off-chain/unverified label; unpaid debts get a pre-filled WhatsApp reminder link. See the section above.
- **Cross-chain top-up (Layer 4, Circle CCTP):** a card on the debt page lets the buyer, a voucher or a helper top up testnet USDC from Ethereum Sepolia into a Stellar G account through a separate injected EVM wallet (approval + burn) and a separate Stellar mint signature. Only Ethereum Sepolia is visible; Base Sepolia is configured but hidden. The card shows the explicit wrong-setup fund-loss warning, the forwarder/hook invariant, live recipient readiness, live public-RPC balances/allowance, Circle fee quote, and browser-local pending records with real tx links. **See the Layer 4 section for the honest live-verification gap (no funded end-to-end burn yet).**
- **Demo mode:** the record form has a labelled "Demo mode — short due time (120s)" checkbox that sets `due = submit time + 120 seconds`. Debt pages tag short due windows (≤600s) as "Demo timing". Grace period is the deployed 30 seconds.
- **Guarantee claim stays separate:** a claim is shown as a guarantee payout, never as a buyer payment, on the debt page and in history counts ("Guarantee claims"), and late-payment wording distinguishes a debt settled after a claim from one where vouchers were refunded.
- **Ledger lag:** countdowns subtract 3 seconds for testnet ledger close time. `scripts/live-flow.ts` waits `due + grace + 4s` and retries contract code `#15` for up to 30 seconds because testnet ledger time trailed wall-clock time in the live run.
- **Brand:** tokens are CSS custom properties at the top of `web/src/styles.css` (primary `#0F5C46`, accent `#F2A93B`, background `#F4F8F6`, cards `#FFFFFF`, ink `#10241D`). Headings use self-hosted Space Grotesk (`@fontsource-variable/space-grotesk`). `vouch-mark.svg` is the header/footer logo and favicon (`web/public/vouch-mark.svg`, byte-identical to the root file). Base styles are single-column mobile-first; grids and side columns are added with `min-width` media queries.

Honest limits of the web app:

- Names and item details stay off-chain. The quick-win note store exists, but it is an unauthenticated local JSON file for the demo, not a shared multi-user database and not on-chain verified; anyone with server access can overwrite notes.
- Cross-chain top-up (Layer 4) is built and unit/smoke-tested, but a live funded Sepolia burn → Circle attestation → Stellar mint has not been completed end-to-end (no funded Sepolia ETH/USDC wallet; captcha faucets were not bypassed), Base Sepolia is configured but hidden, and only injected EVM wallets are supported. See the Layer 4 section above for exact verification details.
- AI entry (Layer 3) was live-verified with a real `GROQ_API_KEY` via the API and the browser form (see the live check above). Voice input's server transcription was live-verified through `POST /api/transcribe`, and its browser helpers are unit-tested, but an actual in-browser microphone recording / permission prompt was not automated (it needs a real microphone or a fake capture device); automated server tests still use an injected mock fetch so they stay offline. Live model wording/casing (for example `"lunch"`) can vary and the AI sometimes returns `null` for an item when unsure, which is why the form stays editable and asks for missing fields.
- The note save after creating a debt was covered by server/client unit tests and API checks, not by a real browser-signed `create_debt` transaction (no such transaction was submitted in the smoke run).
- The AI draft is not trusted: the server validates/normalizes fields and drops invalid ones with notes, and the seller must review the editable form before anything is signed or recorded. AI entry is not available without the local server.
- Browser signing through the Stellar Wallets Kit picker was verified to open the branded modal and restore the connected session; the real transactions below were signed through the same action layer using local Stellar CLI test keys (`npm run flow:live`), not a browser extension in an automated test.
- The "Connect wallet / disconnect" happy path with a real extension (e.g. Varial on testnet) needs a manual check by a judge with the extension installed.

### Live testnet run through the web action layer (debts #2–#5)

`web/scripts/live-flow.ts` (`npm run flow:live` from `web/`) drives the same `src/lib/actions.ts` functions the UI buttons call. It reads local key names from `stellar keys` (`vouch-seller`, `vouch-buyer`, `vouch-voucher1..3`; override with `VOUCH_SELLER_KEY`, `VOUCH_BUYER_KEY`, `VOUCH_VOUCHER1_KEY`, `VOUCH_VOUCHER2_KEY`, `VOUCH_VOUCHER3_KEY`), never prints or stores secrets, and submits real testnet transactions. Debts #3 and #4 were completed across two runs because the first run stopped at the claim boundary (testnet ledger time was behind wall clock); a one-off continuation finished claim, late payment, debt #4 and the reject of debt #2. The committed script now includes that wait/retry fix.

All 26 hashes below were re-checked with testnet RPC `getTransaction` and returned `status: SUCCESS`; raw transactions are at `https://stellar.expert/explorer/testnet/tx/<hash>`.

**Debt #2 — first `flow:live` run, rejected.** This run created a 5 USDC demo-timing debt, then exposed a real bug: the SDK simulates lazily when `isReadCall` is read, so the contract error `#8` from a wrong-wallet accept was not mapped. `runAction` was fixed to catch and map it (no transaction was signed or submitted). The pending debt was later rejected by the buyer.

| Step | Tx hash | Ledger |
| --- | --- | --- |
| `create_debt` (5 USDC, demo due) | `4f7e401d79200f1e36226bd22d72b674c716bece5709c64c6b95b1930d145119` | 6471669 |
| `reject` (buyer, tidied history) | `85a2185582c9fbf928337bfbf938dc0343e8f210d9747bda312767d6c6b534b6` | 6471731 |

**Debt #3 — group guarantee, cash paths, claim with pending cash, late final payment.** 5 USDC, demo timing (`due` = create + 120s), three vouchers (0.50 / 0.30 / 0.20), partial on-chain payments, confirmed cash, cancelled cash, rejected cash, an unconfirmed cash record before the claim, then a claim after grace, then the buyer paid the remaining 2.00 late.

| Step | Tx hash | Ledger |
| --- | --- | --- |
| `create_debt` (5 USDC) | `e3b04171fc908933058dba85e2cf2533d6e037922d11f9505b995e400ba25765` | 6471676 |
| `accept` (buyer) | `d9a5256f636e5d4424f987a1aa9fd8f45ab4f8c90cf3642084981afddf42de33` | 6471678 |
| `vouch` voucher 1: 0.50 | `66b6eca5d46f62a488b187e1ff30b730bda7244056b41cffd835d4459c743832` | 6471680 |
| `vouch` voucher 2: 0.30 | `48c100f7e58c1e67f149d97183c27974ebe0bde9d9c6cce74199e2819d906a1b` | 6471681 |
| `vouch` voucher 3: 0.20 | `9f6c3c92183c73ebeed7dbdc38fe54c0ec075d721ce9ede362b20461aa18f164` | 6471682 |
| `pay` buyer: 1.00 | `6452c298c650fbfe4deeaa8c3802d8aff3ccbe33b45aec29c78422f65ed84b43` | 6471683 |
| `record_cash` buyer: 0.50 | `3a7cf4d5162d85603f90c7ea00a91e8facdc0979f146330c7e9be14fb26bcfe9` | 6471684 |
| `confirm_cash` seller: 0.50 | `60c78307c79f23c4b56fd799cb93c53b56b060150b0e9e3af1f8dbf391181aef` | 6471686 |
| `record_cash` buyer: 0.40 (to cancel) | `3b89a39e74b6378054344753b6bc55c3b3f295a634f6ae11086a8bc407a58166` | 6471687 |
| `cancel_cash` buyer: 0.40 | `1ae9e442b0842c509a568313db7e0cbf909e84a195778785823454a80e1227a6` | 6471688 |
| `record_cash` buyer: 0.40 (to reject) | `e3f94633796811bebe89095b387f3262924d2e5343b003060bbf76fdcf059ce5` | 6471690 |
| `reject_cash` seller: 0.40 | `ab969e34bdf9608b5796284296c3d2d434d04b7e5d1bb975a81776c2827d30ba` | 6471691 |
| `pay` buyer: 0.50 | `33a7b6bd2e9cdc8319d870313170a4cdc1e62b66a5274733da41ebce5b6df0c5` | 6471692 |
| `record_cash` buyer: 0.25 before claim | `06e22dc18f492161d1f502739abbef7ce346969e8a8f7022ed2a25c6e5b20eb4` | 6471701 |
| `claim` seller: 1.00 (strictly after due + 30s grace) | `d3cd4ff6948f92d6e8f718fd28a5ab7ba511929823b3fef256fc7ffa4382eed8` | 6471723 |
| `pay` buyer: remaining 2.00 | `f562a46e5702405332d4598885a1db4d6533125df48e078ce190c7c0ee78f7a5` | 6471724 |

Contract state read back after the run:

- After claim: `status: Accepted`, `guarantee_claimed: true`, `guarantee_claimed_amount: 1.0000000`, `balance: 2.0000000`, `pending_cash: 0` (the unconfirmed 0.25 was cleared and never counted), `paidByBuyer` still `2.0000000` (the claim is not a buyer payment).
- After final payment: `status: PaidLate`, `balance: 0`, `paidByBuyer: 4.0000000` across 4 payment entries (on-chain 1.00, confirmed cash 0.50, on-chain 0.50, on-chain 2.00), `guarantee_claimed: true` with `1.0000000`.
- Guarantees (all `Claimed`): voucher 1 locked 0.50 → loss 0.50, returned 0.00; voucher 2 locked 0.30 → loss 0.30, returned 0.00; voucher 3 locked 0.20 → loss 0.20, returned 0.00.
- Expected failures confirmed live (simulation-only, nothing signed): wrong wallet accepts (`#8`), buyer overpays (`#9`), buyer vouches for own debt (`#13`), claim during grace (`#15`), claim right at grace end before ledger time (`#15` — this is why the script now retries), second claim (`#16`).

**Debt #4 — two vouchers, full payment before due, full refunds.** 2 USDC, demo timing.

| Step | Tx hash | Ledger |
| --- | --- | --- |
| `create_debt` (2 USDC) | `5db2bdd1ecb2b4a3f593ca76e2a8e6249b6538943edad906980d2e9989281c79` | 6471725 |
| `accept` (buyer) | `6749533a3ad98d63cb05be84d803f6d5a3cb423d37d17220f9ef97f6476acc2c` | 6471726 |
| `vouch` voucher 1: 0.20 | `e88ab9ad4f375f13a39e4fe5598d13c632ea546c9df5af63559df3635fe24d36` | 6471727 |
| `vouch` voucher 2: 0.30 | `379c50390dbd197cf795af7f721d9a3deea69d187104ed49cafb7aa2dac6458a` | 6471728 |
| `pay` buyer: 2.00 in full | `9d850d4beb763a57c7f2d51d87d67058136a53359ee77fc0a4da48e00695d0a7` | 6471729 |

Final state: `status: PaidOnTime`, `balance: 0`, `paidByBuyer: 2.0000000`; both guarantees `Refunded` with loss 0 and returned 0.20 / 0.30 respectively.

**Debt #5 — open accepted debt left on testnet for the UI demo.** 2 USDC, due 2 hours after recording (normal timing, no demo tag). Left in `Accepted` with one active vouch so judges can open `#/debt/5` and see the buyer pay/cash cards, the seller waiting claim card, and the friend vouch card with the risk warning.

| Step | Tx hash | Ledger |
| --- | --- | --- |
| `create_debt` (2 USDC, seller) | `36ff99f5befb5b8d370c4bd40e4339610547af65acd6730ee0c71bd7a626b14b` | 6471745 |
| `accept` (buyer) | `8cb0d62398884126e36112d06b9ec1eb5f3a2e4a07cf0f7d8b004dc88ff74865` | 6471746 |
| `vouch` voucher 3: 0.50 | `20f8c8872ad843b9a422d4adf53838d92fe7bd8fd504f1729241c060d9e6056c` | 6471747 |

State at last check: `status: Accepted`, `balance: 2.0000000`, `paidByBuyer: 0`, `guarantee_claimed: false`, one `Active` guarantee from voucher 3 for 0.50. If you read this much later the debt may be overdue; the vouch stays locked until the buyer pays in full or the seller claims after grace.

Addresses for the demo (public keys; secret keys are local CLI keys and never committed): seller `GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ`, buyer `GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A`, voucher 1 `GCZAXP5MU6QWMSH26ZGHNPPJ7CQ5L6W7XNIS26VHVMFLYX2U46LQHVOW`, voucher 2 `GDIATVLIKH3G2SBOVXAXFY2I5YTNWVLFSZXF7Z3FELO546TAY7UX2C3R`, voucher 3 `GDZ6P5M2SJCQS2IGQU5EZME7AUW5VA6MZT3VSMP5QLB3DKHBJ2ZHTWJF`.

## Run tests and build

```bash
cargo test
stellar contract build
cd server && npm test && npm run typecheck
cd web && npm test && npm run build
# or from the repo root: npm test
```

Last verified locally: 34 Rust unit tests, 39 server tests, and 76 web unit tests pass; WASM builds to 27,710 bytes (`target/wasm32v1-none/release/vouch.wasm`), SHA-256 `959283af34a55c671960ceb2bd30531e03b5bb2ea7dd508d7a64cd26d5a16d2f`; server TypeScript check and web production build succeed; the 26 live testnet transactions above are `SUCCESS`; a live Groq check with `openai/gpt-oss-20b` returned valid drafts, missing-field questions, and server-side past-due/invalid-buyer handling (no debt created by the AI check); and Layer 4 was verified by unit tests, live public-RPC/Iris/forwarder expected-failure checks, and headless-Chrome smoke tests with a fake EIP-1193 wallet, while a funded live burn → attestation → Stellar mint remains unverified (see the Layer 4 section). Layer 2 Rust tests cover one and five vouchers, sixth-voucher rejection, a voucher topping up, buyer/seller rejection, vouching at/after `due`, proportional loss with base-unit rounding leftovers (three and five vouchers), partial payment before a claim, pending cash ignored and cleared, partial claim leaving the debt open, full refunds on on-chain and confirmed-cash settlement, double claim, claim timing and authorization, guarantee TTL, and a custom grace period. Layer 1 tests confirm `cancel_cash`, seller cash rejection (`reject_cash`), and buyer history only on acceptance. Server tests cover the Groq request/schema/prompt, amount/currency/due normalization, semantic validation drops, missing-field questions, upstream error mapping, HTTP request validation, honest 503 without a key (mocked Groq fetch, not a live call), voice transcription MIME/format handling, multipart form construction, transcript validation/capping, 2 MiB size limit, timeout/upstream error mapping, and off-chain note validation, persistence, concurrency, corruption handling and HTTP routes. Web tests cover the AI client contract, voice-input helpers and transcription client, the note client, WhatsApp reminder generation, USDC parsing, formatting, contract error parsing and failed-transaction diagnostic error mapping, buyer-paid totals excluding claims, debt validation, wallet gates, role/time permissions, routes, duration formatting, and Layer 4 CCTP config/calldata/hook/fee/Iris/pending records, EVM wallet handling and top-up flow.
