# Vouch

A shared "pay later" book on Stellar: a seller records a debt, the buyer confirms it, pays in parts (on-chain USDC or confirmed cash) and builds a repayment history another seller can check. Up to five friends can vouch for an accepted debt by each locking part of the amount in USDC until the buyer pays.

**Live app (Vercel, AI enabled):** https://vouch-five-chi.vercel.app/ — production web app plus the `/api` serverless function on Vercel. Live on-chain reads, wallet actions, shareable debt/history links, the Circle CCTP top-up card, AI entry and voice transcription work there (`GROQ_API_KEY` is stored server-side in Vercel environment variables, never in the repo). Off-chain item/name notes return HTTP 503 (`notes_unavailable`) on Vercel because there is no persistent notes database; the UI presents this as a neutral "not available on this hosted demo" notice and on-chain debt data is unaffected. **Static GitHub Pages preview (no API):** https://rehna-jp.github.io/vouch/ — same web app on a static host, where AI/notes cards show an honest error (HTTP 404).  
**Demo video:** https://youtu.be/Mov0rqUfxIk

## Judge verification (60 seconds)

**Network:** Stellar Testnet (`Test SDF Network ; September 2015`), Protocol 30.
**Vouch contract:** `CD3FXWZR4H66QTIDWRZUJ646BV27HOAI3YZPIHDQCY7GEJCS2L6W4L3O`
**USDC (Stellar Asset Contract):** `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
**WASM hash:** `959283af34a55c671960ceb2bd30531e03b5bb2ea7dd508d7a64cd26d5a16d2f`
**Repo:** https://github.com/rehna-jp/vouch

### What is proven on-chain

All transactions below are real and returned `SUCCESS` when checked with RPC `getTransaction` / Sepolia receipts.

| What it proves | Transactions |
| --- | --- |
| Current contract deployment (`token` + `grace_period = 30`) | [`b503c9c9…`](https://stellar.expert/explorer/testnet/tx/b503c9c9942b3074d59b9d8bdb9ee4c721257191ecc6104ce5fd262a1bd0ebe8) |
| **Debt #9**: 2 USDC debt, one 0.2 USDC voucher, partial payments, grace claim, late final payment | [create `b1f3d4e9…`](https://stellar.expert/explorer/testnet/tx/b1f3d4e9139e03a88d12e4077c179a1d130c29e583df52d40a04fd4ea810adbd) · [accept `dc550045…`](https://stellar.expert/explorer/testnet/tx/dc550045ab1cd918a5397c7f1cf9614950329955fdcbed3859482635304eba4e) · [vouch `aaa74fcb…`](https://stellar.expert/explorer/testnet/tx/aaa74fcb023bed21032f5524b124e7ad722e89e3def813cd6ca88bea7978c521) · [pay 1.00 `9729cea9…`](https://stellar.expert/explorer/testnet/tx/9729cea988934cbf8f94c1a8b14e532c35b996dac6c3e1542d7ea0025357e179) · [pay 0.50 `76f5a445…`](https://stellar.expert/explorer/testnet/tx/76f5a44520fea86ed87e5150efbfeb6da963328b074f27dbe35124fe77a3a69d) · [claim 0.20 `a2e2d8a9…`](https://stellar.expert/explorer/testnet/tx/a2e2d8a9d894550bbf0c05ef3cb8d17f3ca099d6b296e73aa1c493e07e87f51c) · [pay 0.30 `2498b781…`](https://stellar.expert/explorer/testnet/tx/2498b781a5c80d75d86ed4ababbca33ed4ab5abbd7904eb06b48de1160ce1814) |
| **Debt #1**: three vouchers (1.2 / 1.0 / 0.8 USDC), partial payments, proportional claim with exact base-unit rounding | [create `4fdce496…`](https://stellar.expert/explorer/testnet/tx/4fdce496357be6bbb588e7cff897e0ed5437bcdc0e7e5be851a10a4cba20c4b6) · [accept `7bc57a3f…`](https://stellar.expert/explorer/testnet/tx/7bc57a3fdda424a7a5395d283dab9ee0afa9dd6e091a85f0256801141c7f1370) · [vouch1 `32037f0e…`](https://stellar.expert/explorer/testnet/tx/32037f0e40fecc55f9a7f405fb23f775d4d1998efcfa52d3a8629534886a2958) · [vouch2 `c4b8299c…`](https://stellar.expert/explorer/testnet/tx/c4b8299ce92edc1060d0c55cc1380254ffe85e51d75293402233af303165d0c0) · [vouch3 `52320ce0…`](https://stellar.expert/explorer/testnet/tx/52320ce01568f0d4dc537eb76266cea3bfec5d17305989b7faabf6ba4e55d6b1) · [pay1 `e8445f2f…`](https://stellar.expert/explorer/testnet/tx/e8445f2fa8760708a65704ecc699d419bbc8f4fcd9e825e3d1757b7769222777) · [pay2 `c01743b0…`](https://stellar.expert/explorer/testnet/tx/c01743b020537c59fc1c3be88e6353522569101d37495f809366f2712d945817) · [claim `2170eeb5…`](https://stellar.expert/explorer/testnet/tx/2170eeb554141a31a37f534b295976122d8a66be04dcff3c5bf3266d0bfeeb48) |
| **Debt #4**: two vouchers refunded in full when the buyer pays | [create `5db2bdd1…`](https://stellar.expert/explorer/testnet/tx/5db2bdd1ecb2b4a3f593ca76e2a8e6249b6538943edad906980d2e9989281c79) · [accept `6749533a…`](https://stellar.expert/explorer/testnet/tx/6749533a3ad98d63cb05be84d803f6d5a3cb423d37d17220f9ef97f6476acc2c) · [vouch1 `e88ab9ad…`](https://stellar.expert/explorer/testnet/tx/e88ab9ad4f375f13a39e4fe5598d13c632ea546c9df5af63559df3635fe24d36) · [vouch2 `379c5039…`](https://stellar.expert/explorer/testnet/tx/379c50390dbd197cf795af7f721d9a3deea69d187104ed49cafb7aa2dac6458a) · [pay `9d850d4b…`](https://stellar.expert/explorer/testnet/tx/9d850d4beb763a57c7f2d51d87d67058136a53359ee77fc0a4da48e00695d0a7) |
| **Circle CCTP #1**: Ethereum Sepolia burn 0.5 USDC → Circle attestation → Stellar mint 0.49995 USDC | [Sepolia burn `0x0387efe7…`](https://sepolia.etherscan.io/tx/0x0387efe704a8f71605d8d96c4f6ba91c1fbf99843b6dea3c8017988452c6f3bd) → [Stellar mint `829aba9c…`](https://stellar.expert/explorer/testnet/tx/829aba9cec954f16b5f325b3f464b393d158ebda091ff03dd2f2a90960b7ab94) |
| **Circle CCTP #2**: second 0.5 USDC burn → Stellar mint 0.49995 USDC | [Sepolia burn `0xecad6a4b…`](https://sepolia.etherscan.io/tx/0xecad6a4b56512f32703e3527c511dcd87e6383c99c6215bdb266ac5c69d19d08) → [Stellar mint `5e2ad656…`](https://stellar.expert/explorer/testnet/tx/5e2ad65673fd4f9aee6d2f1ea65119c8dc70564de315d1d224e94afa82815e97) |

**CCTP proof details:** both burns are confirmed on Sepolia (status `1`), both return `status: "complete"` from Circle's sandbox Iris API with the hook recipient `GD5TM576QX7M5WD6FQRUBOWHQAZ526CKFC3FJTQDO7QPYRADTOF5KBIU`, and both Stellar mints delivered `4,999,500` base units (0.49995 USDC) into that account. The account's USDC balance moved from `20.0000000` to `20.9999000` (+0.9999 = 2 × 0.49995). The Vouch contract is never a CCTP recipient; see [Layer 4](#layer-4-cross-chain-top-up-circle-cctp).

### Verify and run it yourself

1. **Read-only live pages** (no wallet needed):
   - `https://vouch-five-chi.vercel.app/#/debt/9` (or local `http://127.0.0.1:5173/#/debt/9`, or the static preview at `https://rehna-jp.github.io/vouch/#/debt/9`) — PaidLate after a grace claim; shows the guarantee payout separately from buyer payments.
   - `#/debt/1` — three-voucher claim with rounding.
   - `#/debt/4` — two vouchers refunded in full.
   - `#/history/GC2BYDONZLRCMOBQ5DLUQIIVRMXSAR4JB6Z7AKYQH75EHNTZKQXLVSA4` — public shareable repayment history for a buyer, no wallet needed.
2. **Run from a fresh clone:**

   ```bash
   git clone https://github.com/rehna-jp/vouch.git
   cd vouch
   npm --prefix server ci
   npm --prefix web ci
   npm run demo
   ```

   `npm run demo` starts the AI/notes server on `http://127.0.0.1:8787` and the Vite web app on `http://127.0.0.1:5173` (or the next free port) and opens the browser. Stop both with Ctrl-C. Requires **Node 22.12+** (verified with Node 24.20).

   Optional AI entry: `cp server/.env.example server/.env`, put your own `GROQ_API_KEY` in `server/.env`, and restart. `server/.env` is gitignored and the key stays server-side. Without it, the manual flow works and the AI card reports honestly that AI is not configured. The off-chain note API works without any key.
3. **Tests:**

   ```bash
   cargo test                       # 34 Rust contract tests
   npm test                         # 43 server + 77 web tests
   npm --prefix server run typecheck
   npm --prefix web run build
   ```

   Rust and Stellar CLI are only needed to build/test the contract or run the optional live flow; the demo uses the already-deployed testnet contract.

### What is unfinished (honest)

- **Testnet only; no audit.** Not a licensed lender, no mainnet deployment, no KYC/credit model, and no fiat on/off ramp.
- **30-second grace period** on the deployed contract is a deliberate demo setting passed to the constructor (`__constructor(token, grace_period)`). The contract supports any grace period; the Rust tests use 3 days. Production should deploy with days, not seconds; there is no UI to change it without redeploying.
- **CCTP top-up:** the burn → Circle attestation → Stellar mint is proven end-to-end with the transactions above, but it is **not** a one-click bridge into Vouch: USDC lands in the selected Stellar G account and the buyer/voucher still presses **Pay with USDC** or **Vouch with USDC** as a separate transaction. Base Sepolia is configured but hidden (not live-verified). Only Ethereum Sepolia is visible. Only injected EIP-1193 EVM wallets are supported (no WalletConnect EVM). Pending top-up records live in browser `localStorage`. A recorded run where bridged USDC is then vouched on a fresh debt is not included.
- **AI entry / voice** needs the Node server (`npm run demo` locally, or the Vercel serverless wrapper at `api/index.ts` plus a Groq key saved in Vercel's server-side environment variables). Real browser microphone recording was not automated in tests; the live speech-to-text check posted a WAV to the same endpoint the browser calls. On the static preview, AI/notes fail honestly because there is no `/api` server. On Vercel, AI/voice work once `GROQ_API_KEY` is configured there. **Rate limiting:** `/api/parse-debt` and `/api/transcribe` share an in-memory per-IP fixed window (default 20 requests per 60 s, configurable with `VOUCH_AI_RATE_LIMIT_MAX` / `VOUCH_AI_RATE_LIMIT_WINDOW_MS`, 429 + `Retry-After`). On serverless hosts this only limits requests handled by the same warm instance, so it is abuse friction, not a hard distributed quota.
- **Off-chain notes** are an unauthenticated local JSON file (`server/data/notes.json`), not a shared multi-user store and not verified on-chain. Anyone who can reach the server can overwrite notes. On Vercel they are intentionally disabled with HTTP 503 (`notes_unavailable`) because serverless filesystems are not persistent; the debt/create UI shows this as a neutral hosted-demo notice without a retry prompt, and on-chain debt data is unaffected. A real hosted note store would need a database. **License:** MIT (`LICENSE`). **CI:** `.github/workflows/ci.yml` runs Rust tests plus server tests/typecheck and web tests/build on push and pull request (local runs remain the verified proof).
- **A static GitHub Pages preview is provided, not a hosted AI server.** The Groq key is never published; AI/voice/notes need the local server or the Vercel deployment with `/api`. On the static preview those routes return an honest HTTP 404 error.
- **Demo video:** https://youtu.be/Mov0rqUfxIk (5:39 walkthrough on an unlisted YouTube link; no video file is stored in the repo).
- **Known scale limit:** `get_history` loops over one address's debts; fine for this demo, but very long histories could hit transaction footprint limits. Pagination or per-party summaries would be the next step.

## What it does and who it is for

**Users:** a neighborhood smartphone/device seller, a delivery rider or other gig worker who needs equipment now and earns later, and the buyer's friends.

- **Seller:** records the agreed item, price and due date on-chain; the buyer accepts, so both sides have a public record. Up to five friends can lock their own USDC behind the buyer, reducing what the seller loses if the buyer defaults. Payment history is portable, so another seller can check it before trusting the buyer.
- **Buyer:** accepts the debt, pays in parts on-chain (or records cash, which only counts after the seller confirms), and builds a repayment record they can share.
- **Friends (vouchers):** each locks a small amount of USDC. They get it back automatically (plus any leftover) if the buyer pays, or lose a proportional share if the buyer defaults and the seller claims after the grace period. The app shows an explicit "you can lose the USDC you lock" warning before they vouch.
- **What happens if the buyer refuses to pay:** after `due + grace_period`, the seller calls `claim` once. The seller receives `min(total backing, remaining balance)`. Each voucher loses `floor(amount_i * payout / total_backing)` plus leftover base units handed out one at a time in voucher order, so losses equal the payout exactly and `loss + returned = locked`. Unconfirmed cash does not block a claim. The debt records `guarantee_claimed` so history does not count the claim as a buyer payment.
- **Why Stellar / what's new:** the twist is combining group-backed credit with a portable on-chain repayment history on USDC rails, plus a Circle CCTP top-up from Ethereum Sepolia for cases where a buyer or voucher holds funds on another chain. It is a practical twist on known ideas (receivables, social collateral, on-chain escrow), not a frontier-tech claim.
- **Business/regulatory reality (honest):** this is a testnet prototype, not a financial product. A real launch would need a licensed structure, KYC/AML and dispute policy for larger amounts, merchant integration, and a production grace period measured in days. Small, trusted circles and capped amounts are the intended starting wedge.

## Layer status (honest)

- **Layer 1 (debt flow): built, unit-tested, and deployed to testnet.** Create/accept/reject, partial on-chain USDC payments, cash record/confirm/cancel/reject, on-time vs late settlement and public history all work on the current contract.
- **Layer 2 (group guarantee, up to 5 vouchers): built, unit-tested (34 Rust tests pass), and deployed to testnet.** Live runs cover three real vouchers → partial payments → cash paths → claim with unconfirmed cash pending → late final payment (debt #3), two vouchers refunded in full (debt #4), and a browser-UI walkthrough with a 0.2 USDC voucher and grace claim (debt #9). Buyer/seller vouch rejection, sixth-voucher rejection, five-voucher rounding, double claim and custom grace are covered by unit tests and (except five-voucher rounding) live expected-failure checks.
- **Layer 3 (AI entry with Groq, including voice): built server-side, wired into the create form, and live-verified.** `server/` exposes `POST /api/parse-debt`, `POST /api/transcribe` and `GET /api/health`. It calls Groq `openai/gpt-oss-20b` with strict structured outputs, validates/normalizes `{buyer, amount, currency, item, due}` server-side, asks when fields are missing, and never signs or moves money. Voice input records up to 30 seconds in the browser, sends the clip to Groq `whisper-large-v3-turbo` via the server, and puts the transcript into the editable message box; it never creates a debt by itself.
- **Off-chain item/name notes and WhatsApp reminders: built.** Notes live in a local JSON file (`server/data/notes.json`); the debt page labels them as seller-provided, off-chain metadata that is not verified by the contract. On the hosted Vercel deployment, notes are unavailable and the UI explains that neutrally as a hosted-demo limitation (on-chain data is unaffected). Unpaid Pending/Accepted debts have a **Send reminder on WhatsApp** button that opens `https://wa.me/?text=...` with a ready-written reminder including the debt link; nothing is sent until the user presses send.
- **Layer 4 (cross-chain top-up with Circle CCTP): built, unit-tested, and live-verified end-to-end** for burn → attestation → Stellar mint into the selected Stellar G account (two 0.5 USDC transfers, Sepolia → Stellar testnet). See the Layer 4 section for the exact boundary and what remains manual.
- **Web app (`web/`): built and wired to the live testnet contract** (Vite + React 19 + TypeScript, mobile-first, branded per `AGENTS.md`). It uses Stellar Wallets Kit (`3.0.0-beta.2`, testnet), reads live contract state over Soroban RPC and Horizon account balances, and exposes real transactions: record debt, accept/reject, pay USDC, record/cancel/reject/confirm cash, vouch with a required loss-risk checkbox, claim after grace, and a CCTP top-up card using an injected EVM wallet plus a separate Stellar mint transaction. Includes shareable debt/history links, a clearly labelled demo due-time mode, transaction links to stellar.expert, AI entry, off-chain notes and WhatsApp reminders. Failed on-chain transactions map the real contract error from Soroban diagnostics (for example `VouchAfterDue` becomes "Friends can only vouch before the due time.") instead of surfacing an SDK TypeError. 77 web unit tests pass and the production build succeeds.
- **Signing note:** the 26 transactions in the `flow:live` walkthrough (debts #2–#5) and the deployment/earlier runs used local Stellar CLI keys through the same `web/src/lib/actions.ts` action layer. **Real browser-wallet signing is also live:** debt #9 was driven through the web UI with test wallets, and both CCTP mints were signed in the browser with the connected Stellar wallet (an earlier mismatched-wallet attempt returned `tx_bad_auth` and never landed). Automated headless tests cover the Stellar Wallets Kit picker open/session restore, not an extension signature. The real "Connect wallet" flow needs a Stellar testnet wallet extension (e.g. Varial).

## Toolchain

- Protocol 30 (testnet RPC reports `protocolVersion: 30`)
- Stellar CLI 30.0.1, Soroban Rust SDK 30.0.0 (`soroban-sdk = "=30.0.0"`), Rust 1.98.0 with `wasm32v1-none`
- Node 22.12+ (verified with Node 24.20), JavaScript SDK 17.4.0

## Testnet deployment (current build, Layer 2 group guarantee)

- **Contract ID:** `CD3FXWZR4H66QTIDWRZUJ646BV27HOAI3YZPIHDQCY7GEJCS2L6W4L3O`
- **Deployed from commit:** `fdcded4` (Layer 2 group guarantee)
- **Network:** testnet (`Test SDF Network ; September 2015`), Protocol 30
- **WASM hash:** `959283af34a55c671960ceb2bd30531e03b5bb2ea7dd508d7a64cd26d5a16d2f` (27,710 bytes)
- **Constructor:** `token = CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (USDC SAC), `grace_period = 30` seconds
- **Demo public accounts (keys are not in the repo):**
  - seller / deployer: `GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ`
  - buyer: `GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A`
  - voucher 1: `GCZAXP5MU6QWMSH26ZGHNPPJ7CQ5L6W7XNIS26VHVMFLYX2U46LQHVOW`
  - voucher 2: `GDIATVLIKH3G2SBOVXAXFY2I5YTNWVLFSZXF7Z3FELO546TAY7UX2C3R`
  - voucher 3: `GDZ6P5M2SJCQS2IGQU5EZME7AUW5VA6MZT3VSMP5QLB3DKHBJ2ZHTWJF`

Voucher accounts were funded with test XLM via Friendbot, given a USDC trustline, and sent 2 USDC each from the buyer. The table records the deployment and first full group-guarantee run (debt #1, 5 USDC, due `1798293708`, 30-second grace; claim allowed strictly after `1798293738`).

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
- `claim` paid the seller `27,999,999` base units (the remaining balance, less than the `30,000,000` total backing) and cleared pending cash `0`.
- `get_guarantees(1)` returned all three entries as `Claimed`: voucher 1 locked `12,000,000` → loss `11,200,000`, returned `800,000`; voucher 2 locked `10,000,000` → loss `9,333,333`, returned `666,667`; voucher 3 locked `8,000,000` → loss `7,466,666`, returned `533,334`.
- Losses sum to `27,999,999` (exactly the payout) and returns sum to `2,000,001`; losses + returns = `30,000,000` locked. In base units the floor shares were `11,199,999`, `9,333,333`, `7,466,666` (sum `27,999,998`); the one leftover base unit went to voucher 1, making `11,200,000`.

### Debt #9 — browser UI walkthrough on the current deployment

2 USDC debt from seller `GCGXD7K2W6LFC4B5OCNVNT4LMAOH35FMX4J2J5BMELN3P3DUZ5TXQK2K` to buyer `GC2BYDONZLRCMOBQ5DLUQIIVRMXSAR4JB6Z7AKYQH75EHNTZKQXLVSA4`; voucher `GD4SBTFTUGJI2LGDGKP4C7DRYXIHLPO7ABEUYD5N4QHA36KNJWM2Q2OL` locked 0.2 USDC. The buyer paid 1.00 then 0.50 USDC; the seller claimed the 0.20 USDC backing after the 30-second grace period with 0.30 USDC still owed; the buyer later paid the remaining 0.30 USDC, settling as `PaidLate`.

| Step | Transaction hash | Ledger |
| --- | --- | --- |
| `create_debt` (2 USDC, due 2026-12-28T14:40:00Z) | `b1f3d4e9139e03a88d12e4077c179a1d130c29e583df52d40a04fd4ea810adbd` | 6488323 |
| `accept` (buyer) | `dc550045ab1cd918a5397c7f1cf9614950329955fdcbed3859482635304eba4e` | 6488365 |
| `vouch` (voucher, 0.2 USDC) | `aaa74fcb023bed21032f5524b124e7ad722e89e3def813cd6ca88bea7978c521` | 6488487 |
| `pay` (buyer, 1.00 USDC) | `9729cea988934cbf8f94c1a8b14e532c35b996dac6c3e1542d7ea0025357e179` | 6488504 |
| `pay` (buyer, 0.50 USDC) | `76f5a44520fea86ed87e5150efbfeb6da963328b074f27dbe35124fe77a3a69d` | 6488795 |
| `claim` (seller, 0.20 USDC payout; voucher loss 0.20, returned 0; remaining 0.30) | `a2e2d8a9d894550bbf0c05ef3cb8d17f3ca099d6b296e73aa1c493e07e87f51c` | 6493422 |
| `pay` (buyer, final 0.30 USDC → `PaidLate`) | `2498b781a5c80d75d86ed4ababbca33ed4ab5abbd7904eb06b48de1160ce1814` | 6504500 |

Final state: `status: PaidLate`, `balance: 0`, `paidByBuyer: 2.0000000` across three `OnChain` payments, `guaranteeClaimed: true` with `guaranteeClaimedAmount: 0.2000000`, voucher guarantee `Claimed` with loss `0.2000000` and returned `0`.

## Layer 1: debt flow

USDC on testnet has 7 decimals. All amounts in the contract are integer base units (`1 USDC = 10_000_000`). The contract is deployed with the token address and the claim grace period (seconds after `due`) in its constructor:

```text
__constructor(token: Address, grace_period: u64)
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
| `cancel_cash(debt_id, buyer)` | buyer | Buyer withdraws unconfirmed cash; `pending_cash` returns to 0; balance untouched. |
| `reject_cash(debt_id, seller)` | seller | Seller rejects unconfirmed cash; `pending_cash` returns to 0; balance untouched. |
| `confirm_cash(debt_id, seller)` | seller | Seller confirms all pending cash. It now counts, reduces the balance, and is stored as a Cash payment. |
| `get_debt(debt_id) -> Debt` | none (public view) | Full public record: parties, amounts, dates, status, payments. |
| `get_history(address) -> Vec<Debt>` | none (public view) | Debts where `address` is seller (from creation) or buyer (from acceptance). |
| `is_overdue(debt_id) -> bool` | none (public view) | `true` only when Accepted, balance > 0, and `now > due`. |

### Layer 2: group guarantee (vouch / claim)

Up to **five distinct vouchers** can back one accepted debt. Each voucher locks USDC in the contract; a voucher that vouches again adds to its own amount instead of taking a new slot. **A voucher can lose the locked USDC if the buyer does not pay** (after `due` plus the grace period the seller can claim it), so the app warns each voucher before they lock funds.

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

- **Statuses:** `Pending`, `Accepted`, `Rejected`, `PaidOnTime`, `PaidLate`, `Claimed` (the guarantee covered the whole remaining balance; not a buyer payment). Overdue is never stored; it is computed from `due`.
- **On-time cutoff:** a final payment (on-chain or confirmed cash) at `timestamp <= due` is `PaidOnTime`; after `due` it is `PaidLate`.
- **Cash counts only after both sides confirm:** the buyer calls `record_cash`, the seller calls `confirm_cash`. Unconfirmed cash does not reduce the balance. The buyer can withdraw it with `cancel_cash`; the seller can reject it with `reject_cash`. Both clear `pending_cash` without moving tokens.
- **Buyer history starts at acceptance:** a new debt is added to the seller's history on creation, and to the buyer's history only when the buyer calls `accept`. Rejected debts never enter the buyer's history (the seller still sees them as rejected).
- **Pending cash is reserved:** `pay` will not accept USDC that would collide with pending cash (available room is `balance - pending_cash`), and `record_cash` cannot make `pending_cash` exceed `balance`.
- **Closed debts** (rejected, paid on time, paid late, or claimed in full) reject every further action.
- **Authorization:** every state-changing call requires the acting party's signature and checks that the address is the stored seller/buyer/voucher. `pay` carries the buyer's nested USDC `transfer`; `vouch` carries the voucher's nested USDC `transfer`; `claim` needs only the seller's signature because the contract's own token transfers need no extra auth.
- **Storage lifetime:** debt records, per-party history indexes and guarantee lists live in persistent storage. Instance and touched persistent entries bump from a 30-day threshold to 120 days on state changes and on `get_debt` / `get_history` / `is_overdue` / `get_guarantees`. ~17,280 ledgers per day.
- **Events:** `debt_created`, `debt_accepted`, `debt_rejected`, `payment_made`, `cash_recorded`, `cash_cancelled`, `cash_rejected`, `cash_confirmed`, `debt_settled`, `vouched`, `guarantee_refunded`, `guarantee_claimed`, `voucher_settled`.

## Layer 3: AI entry (Groq)

The helper is a small server in `server/` (Node 22.12+, TypeScript, `node:http`). It holds no wallet keys and cannot sign or move funds; the AI routes are stateless and do not store the typed message.

- `POST /api/parse-debt` accepts `{ "message": "...", "timeZone": "Europe/Berlin" }` (message 1–2000 characters, request body ≤ 8 KiB) and returns `{ draft: { buyer, amount, currency, item, due }, missing, question, notes, model }`.
- It calls Groq at `https://api.groq.com/openai/v1/chat/completions` using `GROQ_API_KEY` from `server/.env` locally or from Vercel's server-side environment variables on the hosted deployment. The key is never sent to the browser. The default model is `openai/gpt-oss-20b` (overridable with `GROQ_MODEL`) with strict structured outputs: `response_format.json_schema.strict = true`, all five fields required, nullable union types `["string", "null"]`, and `additionalProperties: false`, following https://console.groq.com/docs/structured-outputs. The single user message supplies the server's current UTC time plus the user's timezone/local time so relative dates such as "tomorrow at 6pm" resolve in the user's timezone, and treats the typed message as untrusted data.
- The server validates the model output before returning it: `buyer` must be a checksum-valid Stellar G address (otherwise dropped with a note), `amount` must be a positive decimal with at most 7 decimals and is canonicalized, `currency` is normalized to an uppercase code (`$`/`€`/`£` map to USD/EUR/GBP), `item` is whitespace-collapsed and limited to 200 characters, and `due` must be an ISO date-time with an explicit timezone offset in the future (normalized to UTC; past or ambiguous dates are dropped with a note). Any missing or dropped field appears in `missing`, and `question` asks the seller for it in plain language.
- **Voice input:** `POST /api/transcribe` accepts raw audio (`webm`, `ogg`, `mp4`, `m4a`, `mp3`, `wav` or `flac`, ≤ 2 MiB) with no JSON wrapper, and calls Groq speech-to-text at `https://api.groq.com/openai/v1/audio/transcriptions` using the same server-side `GROQ_API_KEY`. The default model is `whisper-large-v3-turbo` (overridable with `GROQ_TRANSCRIBE_MODEL`), one of the two speech-to-text models listed at https://console.groq.com/docs/speech-to-text (checked 2026-12-28). The server sends a multipart form with `file`, `model`, `response_format=json`, `temperature=0`, trims the transcript, caps it at 2000 characters, and returns only `{ text, model }`. Audio is not stored, logged or written to disk.
- On `#/create`, the AI card has a **Record voice message** button: the browser uses `MediaRecorder` + `getUserMedia`, shows elapsed time, stops automatically at 30 seconds (or on **Stop and transcribe**), releases the microphone immediately, and sends the clip to `/api/transcribe`. The transcript is appended to the editable **Your message** box; the seller can edit it and press **Fill the form with AI**. Voice input never triggers parsing, signing, or debt creation by itself.
- The AI card copies the parsed values into the editable form (buyer address, amount, currency, item, local due date/time) and displays the assistant's question, warnings and parsed draft. The currency field is editable but must be `USDC` before recording because the testnet contract only accepts USDC; optional item/seller/buyer names are labelled off-chain and saved after recording. AI never signs: the seller reviews/edits and signs in their own wallet.
- **Rate limiting:** both AI routes share an in-memory per-IP fixed window keyed by `x-forwarded-for` / `x-real-ip` / socket address. The default is 20 requests per 60 seconds, configurable with `VOUCH_AI_RATE_LIMIT_MAX` and `VOUCH_AI_RATE_LIMIT_WINDOW_MS` (set max to `0` to disable). Over-limit calls return HTTP 429 with `error.code = "rate_limited"` and a `Retry-After` header without calling Groq. On Vercel/serverless this state is per warm instance and is not a durable distributed quota.
- Honest failure states: if the local server is not running, Vite's `/api` proxy returns a JSON 503 saying which URL it could not reach and how to start it (`npm run demo` or `npm --prefix server start`), instead of a blank HTTP 500. Without `GROQ_API_KEY` the endpoint returns HTTP 503 with a clear message and the UI shows it while the manual form still works. On Vercel, off-chain note requests return HTTP 503 (`notes_unavailable`) because there is no persistent notes database, and the UI shows a neutral hosted-demo notice; AI/voice work when `GROQ_API_KEY` is set. Upstream errors (bad key, rate limit, missing model, timeout, malformed output) map to plain messages without exposing the key or raw upstream text. The key is never sent to the browser; the message is not logged or stored by the server.
- Tests cover request schema/prompt, normalization, missing-field questions, invalid-value dropping, upstream error mapping, body/method validation, honest 503 without a key, per-IP AI rate limiting (including shared parse/transcribe bucket, reset window and env config), voice transcription MIME handling, multipart form fields, transcript trimming/capping, timeout/network/upstream error mapping, the 2 MiB limit, and web voice helpers. Automated server tests use an injected mock fetch; live Groq checks are recorded below.

### Live Groq check (2026-12-27, model `openai/gpt-oss-20b`)

With `GROQ_API_KEY` in `server/.env` (`GET /api/health` reported `aiConfigured: true`), real requests to `POST /api/parse-debt` returned:

- **Full draft** — message `"Sam owes me 25.50 USDC for lunch, due tomorrow at 6pm. Buyer address: GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A"`, `timeZone: "Europe/Berlin"` → HTTP 200 in ~0.9s; exact testnet buyer address, `amount: "25.5"`, `currency: "USDC"`, `item: "lunch"`, `due: "2026-12-28T17:00:00.000Z"`, `missing: []`, `notes: []`, `model: "openai/gpt-oss-20b"`. In the `#/create` UI through the Vite proxy, the same message prefilled Buyer, Amount `25.5`, Currency `USDC`, Item `lunch`, and the local Due field, showed the review question, and created nothing (no transaction).
- **Missing fields** — `"Lunch with Sam tomorrow"` → all five fields `null`, `missing: ["buyer","amount","currency","item","due"]`, and a plain-language question asking for each.
- **Non-USDC currency** — `"Rent is 25 euro, due Jan 2 2027 at 6pm. Buyer GABC"` → `buyer: null` (partial address rejected), `amount: "25"`, `currency: "EUR"`, `item: "Rent"`, `due: "2027-01-02T18:00:00.000Z"`.
- **Past due date** — `"due yesterday at 6pm"` → the model's past due timestamp was dropped server-side, `due: null`, `missing: ["due"]`, with a note to pick a future date and time.

### Live Groq speech-to-text check (2026-12-28, model `whisper-large-v3-turbo`)

With the same server-side `GROQ_API_KEY`, a generated WAV clip of `"Sam owes me twenty five USDC for laptop repair, due tomorrow at six pm."` was posted as raw `audio/wav` to `POST /api/transcribe` and returned HTTP 200 in about a second: `{"text":"Sam owes me 25 USDC for laptop repair. Due tomorrow at 6 PM.","model":"whisper-large-v3-turbo"}`. Posting that transcript to `POST /api/parse-debt` returned the existing draft (`amount: "25"`, `currency: "USDC"`, `item: "laptop repair"`, `missing: ["buyer"]`) — proving the audio → transcript → parsing path without creating any debt. The browser's actual `MediaRecorder` + microphone-permission UI path is covered by unit-tested helpers and the production build, but a real microphone recording inside the browser was not automated here; the live check posted the WAV directly to the same endpoint the browser calls.

## Layer 4: cross-chain top-up (Circle CCTP)

**Built, unit-tested, and live-verified end-to-end for burn → attestation → Stellar mint into the selected Stellar G account.** The card appears on `#/debt/:id` for a connected Stellar wallet that is not the seller when the debt is Pending or Accepted with a balance above zero. It lets the buyer, an active voucher, or a helper top up USDC from an injected EVM wallet on **Ethereum Sepolia** into a Stellar G account (buyer, active voucher, or the connected viewer's own account). USDC lands in that G account, never in the Vouch contract, and then the user must still press **Pay with USDC** or **Vouch with USDC** in the app; a top-up never pays or vouches automatically.

### Route, addresses and the fund-loss invariant

- **Stellar testnet CCTP addresses (domain 27)**, checked against Circle's Stellar contract reference and with `stellar contract info interface` on testnet (2026-12-27):
  - CctpForwarder: `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` (`mint_and_forward(message, attestation)`)
  - MessageTransmitter: `CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY`
  - TokenMessengerMinter: `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`
- **Source chain config** (`web/src/lib/cctp.ts`): **Ethereum Sepolia** (`chainId 11155111`, CCTP domain `0`) is visible with USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, TokenMessengerV2 `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA`, MessageTransmitterV2 `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275`, and public RPC endpoints `https://ethereum-sepolia-rpc.publicnode.com` / `https://sepolia.drpc.org`. **Base Sepolia** (`chainId 84532`, domain `6`, USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, same V2 messenger/transmitter) is configured with `visible: false` and is not rendered or selectable. `visibleCctpChains()` currently returns Ethereum Sepolia only.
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
7. **Final Stellar mint (separate wallet signature):** only an `attested` record enables **Mint … on Stellar**, which calls `mint_and_forward(message, attestation)` on the Stellar `CctpForwarder` through `web/src/lib/actions.ts` using the connected Stellar wallet (`mintAndForward`). This is permissionless: any connected Stellar wallet can submit it and pays the Soroban fee; the EVM owner does not have to be the same wallet. Forwarder/yield errors (`6000`–`7314`, including `7303` message-format rejection) map to plain explanations. On success the record is marked `minted` with the real Stellar tx hash and linked on stellar.expert, and the debt page reloads; if no real Stellar hash confirms, the record stays un-minted.
8. **Pending records:** `localStorage` key `vouch.cctp.pending.v1` stores up to 12 validated records per browser with stages `burn_submitted`, `burn_confirmed`, `attested`, `minted`, real burn/mint hashes and optional Circle bytes. Records are validated on read, never invented, and can be re-checked with **Check Sepolia confirmation** / **Check Circle attestation**, minted when attested, or dismissed once minted/reverted. Local storage is browser-local and not synced. Setup steps before the burn are not persisted.

### Layer 4 verification status (honest)

- **Live end-to-end proof (2026-12-28/29):** two funded burns of 0.5 USDC each on Ethereum Sepolia were attested by Circle and minted on Stellar testnet into `GD5TM576QX7M5WD6FQRUBOWHQAZ526CKFC3FJTQDO7QPYRADTOF5KBIU` (the hook `forwardRecipient`). Both mints were submitted by the connected Stellar wallet `GC2BYDONZLRCMOBQ5DLUQIIVRMXSAR4JB6Z7AKYQH75EHNTZKQXLVSA4` and paid the Soroban fee.

  | Step | Burn (Sepolia) | Stellar mint (testnet) | Amount received |
  | --- | --- | --- | --- |
  | Transfer 1 | [`0x0387efe704a8f71605d8d96c4f6ba91c1fbf99843b6dea3c8017988452c6f3bd`](https://sepolia.etherscan.io/tx/0x0387efe704a8f71605d8d96c4f6ba91c1fbf99843b6dea3c8017988452c6f3bd) (block 12430246, status 1) | [`829aba9cec954f16b5f325b3f464b393d158ebda091ff03dd2f2a90960b7ab94`](https://stellar.expert/explorer/testnet/tx/829aba9cec954f16b5f325b3f464b393d158ebda091ff03dd2f2a90960b7ab94) (ledger 6504471, 2026-12-29T12:06:56Z) | `4,999,500` base units = `0.49995` USDC |
  | Transfer 2 | [`0xecad6a4b56512f32703e3527c511dcd87e6383c99c6215bdb266ac5c69d19d08`](https://sepolia.etherscan.io/tx/0xecad6a4b56512f32703e3527c511dcd87e6383c99c6215bdb266ac5c69d19d08) (block 12430260, status 1) | [`5e2ad65673fd4f9aee6d2f1ea65119c8dc70564de315d1d224e94afa82815e97`](https://stellar.expert/explorer/testnet/tx/5e2ad65673fd4f9aee6d2f1ea65119c8dc70564de315d1d224e94afa82815e97) (ledger 6504490, 2026-12-29T12:08:31Z) | `4,999,500` base units = `0.49995` USDC |

  - Both burns are `status: "complete"` on Circle's Iris sandbox API (`https://iris-api-sandbox.circle.com/v2/messages/0?transactionHash=<burnHash>`), with hook data decoding to `GD5TM576…KBIU` as the forward recipient. The transaction form sets `mintRecipient` and `destinationCaller` to the forwarder, and the forwarder delivers to the hook recipient.
  - Recipient `GD5TM576QX7M5WD6FQRUBOWHQAZ526CKFC3FJTQDO7QPYRADTOF5KBIU` went from `20.0000000` USDC to `20.9999000` USDC (`+0.9999`, i.e. 2 × 0.49995). Burn fee was `0.00005` USDC per 0.5 USDC burn (1 bps Fast Transfer fee).
  - An earlier mint attempt with a mismatched wallet returned `tx_bad_auth`; that transaction (`732d33a0…d41c`) never landed on the ledger. Re-connecting the correct wallet let both mints succeed.
  - **Still manual / not covered:** after the USDC arrives in the selected Stellar account, the user separately signs **Pay with USDC** or **Vouch with USDC**. A recorded run of bridged USDC being vouched on a fresh debt is not yet included. The burn and mint are two separate wallet signatures. Only injected EIP-1193 EVM wallets and only Ethereum Sepolia are supported; Base Sepolia is hidden. Pending records live only in the browser that started the burn; clearing storage loses the list (on-chain hashes remain). Circle controls fees and attestation timing.
- **Unit tests (32 new tests):** `web/src/lib/cctp.test.ts` (15) covers chain visibility, hex/byte helpers, 6↔7 decimal conversion, fee parsing/formula/validation, recipient list/default, forwarder bytes32 equality, hook-data encoding/decoding and invalid recipients, Iris parsing/limbo states, pending record parsing/caps/storage failure, and calldata encode/decode. `evmWallet.test.ts` (7) covers injected-provider detection, chain/account parsing, chain switching (direct, add after `4902`, nudge, still-wrong error), tx sending, subscriptions, error mapping and native balance formatting. `topUpFlow.test.ts` (10) covers approval-only-when-needed, exact approval, pre-prompt rejection of bad inputs/gas/fees/recipients, approval/burn failure handling, pending/reverted receipt handling, Iris pending/error/complete handling, never marking attested without real bytes, pending refresh/mint/dismiss helpers, mint only with valid bytes and real Stellar hash, fee preview and unknown-chain records.
- **Earlier live read/expected-failure checks (2026-12-27/28, no transaction sent):** an unfunded Sepolia address read via `readEvmAccountSnapshot` returned `usdc6: 0`, `nativeWei: 0`, `allowance6: 0`; `fetchIrisFeeQuote(0, 27)` returned `{fastFeeBps: 1, standardFeeBps: 0}`; a testnet Soroban call to the forwarder with dummy bytes returned the expected `HostError #7303` (mapped to a plain message); Stellar CCTP contract specs were read with `stellar contract info interface`.
- **Headless Chrome smoke (2026-12-28, live debt #5, 320px and 390px):** guest sees no card; buyer sees the honest **No EVM wallet detected** state with disabled burn, live recipient check and live 1 bps fee; active voucher defaults to their own recipient; an injected fake EIP-1193 wallet tests connect, wrong-chain warning, explicit switch to Sepolia and live public-RPC snapshot showing `0 ETH` with burn disabled; the risk warning and forwarder/hook invariant text render; amount-over-balance validation blocks burning; temporary `localStorage` records for all four stages render honest labels, Check buttons perform real public-RPC/Iris reads on fake hashes and stay pending, and Dismiss removes a minted record. No horizontal overflow at 320px and no unexpected console errors.

## Off-chain notes and WhatsApp reminders

These are the two "quick wins" from the brief; names and item details stay off-chain and never gate contract state.

### Off-chain note API and storage

- `GET /api/debts/:id/note` returns `{ "note": null }` when nothing was saved, or `{ "note": { "debtId", "item", "sellerName", "buyerName", "updatedAt" } }`.
- `PUT /api/debts/:id/note` accepts a JSON object with any of `item` (≤ 200 chars), `sellerName` (≤ 80) and `buyerName` (≤ 80); at least one must be non-empty. Strings are trimmed and whitespace-collapsed, control characters are replaced, unknown keys are rejected, and values of `null` are stored as absent. Invalid ids/bodies return 400, bodies over 8 KiB return 413, wrong methods return 405.
- Notes are keyed by canonical positive `u64` debt id and stored in `server/data/notes.json` (gitignored, created on first save; override with `VOUCH_DATA_FILE`). Writes are serialized in-process and use a temp file + rename. A corrupt store file is reported as an honest 500 (`note_store_error`) rather than silently overwritten.
- The note is deliberately local and unauthenticated: there is no login or wallet-signature check on the note endpoint, and anyone with server access can read or overwrite notes. The debt page says this plainly ("seller-provided", "not on-chain", "not verified by the contract"). If the local server is down, the on-chain debt page still works and the note card shows an unavailable state with Retry. On the hosted Vercel deployment (`503 notes_unavailable`), the note card instead shows a neutral notice explaining that hosted notes are unavailable and the on-chain debt is live and authoritative, with no Retry button. The create form's field hints also state that off-chain fields are not saved on the hosted demo.
- On `#/create`, the optional item/seller-name/buyer-name fields are saved after the on-chain transaction succeeds; the confirmation panel shows saving, saved, or failed with **Retry saving note**. A note failure never rolls back or hides the recorded debt, and leaving all three fields blank saves nothing. On the hosted Vercel deployment, where notes are unavailable, the confirmation panel shows a neutral notice instead of an error/retry.

### WhatsApp reminder

- On debt pages with status `Pending` or `Accepted`, a **Send reminder on WhatsApp** button opens `https://wa.me/?text=<encoded reminder>` in a new tab (with `rel="noreferrer"`). The reminder text is built client-side from the live debt: debt id, amount / remaining balance, due date, item and names when a note was loaded, and the shareable debt link. Pending reminders ask the buyer to review and accept or reject; accepted reminders show how much is still unpaid.
- The app never sends a message or contacts WhatsApp itself: it only opens WhatsApp with the text pre-filled, and the user must press send. Closed/paid/rejected debts do not show the button.

### Verification

- Server tests cover note validation, persistence, isolation by debt id, concurrent writes, corruption handling, HTTP status codes, and oversized bodies. Web tests cover the note client (load/absent/save/error/timeout/validation and mapping hosted `notes_unavailable` to an `unavailable` state) and the reminder generator/URL.
- Headless-Chrome smoke at 320px and 390px on live testnet debt #5 verified the note card (item/names with off-chain caveat), a present WhatsApp button with an encoded reminder, no horizontal overflow, and no console errors. Debt #4 verified both the absent-note state and that the WhatsApp button is hidden on a paid debt. With the local server stopped, debt #5 still rendered the live on-chain debt and showed the note error state with **Retry note** and no console errors. (The smoke test wrote only to a temporary `VOUCH_DATA_FILE`, not the repo.)

## Run the web app (demo)

The mobile-first web app lives in `web/` and needs Node 22.12+. It reads the live testnet deployment above.

### One command for the demo

```bash
cd server && npm ci && cd ..    # once
cd web && npm ci && cd ..       # once
cp server/.env.example server/.env   # optional: add GROQ_API_KEY for AI entry (never commit server/.env)
npm run demo                         # starts server on 127.0.0.1:8787 and web on 127.0.0.1:5173, opens browser
```

`npm run demo` runs `scripts/demo.mjs`, which starts the AI server (`server/`) and `web`'s Vite demo server together and stops both on Ctrl-C. If port 5173 is busy, Vite picks the next free port and opens it; the `/api` proxy still targets `http://127.0.0.1:8787` (override with `VOUCH_SERVER_URL` in `web/.env.local`). Without `GROQ_API_KEY`, the manual create form works and the AI card reports honestly that AI entry is not configured.

Individual commands:

```bash
cd server && npm run dev   # AI server with watch (default http://127.0.0.1:8787)
cd server && npm start     # AI server once
cd web && npm run dev      # web app without opening a browser
```

From `web/`:

```bash
npm test             # 77 web unit tests
npm run build        # type-check + production build into web/dist
npm run preview      # serve web/dist locally (also proxies /api to 127.0.0.1:8787)
npm run flow:live    # optional real testnet walkthrough with local Stellar CLI keys (see below)
```

From `server/`:

```bash
npm test             # 43 server tests (notes store, AI rate limit + mocked Groq fetch for parse/voice; no network)
npm run typecheck    # TypeScript check
```

From the repo root:

```bash
npm test             # runs server + web unit tests
```

The live app at https://vouch-five-chi.vercel.app/ is the Vercel production deployment of the repo (project `vouch`) and includes the `/api` serverless function, so AI entry and voice work there. The static preview at https://rehna-jp.github.io/vouch/ is built with `npm --prefix web run build -- --base=/vouch/` and published from the `gh-pages` branch; hash routing lets every page work from a static host, but `/api` routes only exist when the Node server is running (locally or on Vercel).

### Host on Vercel

Production deployment: https://vouch-five-chi.vercel.app/ (Vercel project `vouch`; `GROQ_API_KEY` saved as a sensitive Production and Preview environment variable). The repo includes `vercel.json` and `api/index.ts`. Vercel builds the web app from `web/` and runs the same server handler as a Node serverless function at `/api/*` (`api/index.ts` imports `server/src/app.ts`; `vercel.json` rewrites `/api/:path*` to that function). The Groq key stays server-side in Vercel environment variables and is never bundled into the web build. Verified on the hosted deployment: `/api/health` returns `aiConfigured: true`, `notesAvailable: false`; live `POST /api/parse-debt` returned a parsed draft and live `POST /api/transcribe` returned a transcript.

1. Log in (or create a free Vercel account):

   ```bash
   npx vercel@latest login
   ```

   Or create a token at https://vercel.com/account/tokens and set `VERCEL_TOKEN` yourself.

2. Link the repo root to a Vercel project:

   ```bash
   npx vercel@latest link
   ```

3. Add the Groq key for production (paste it when prompted; it is not printed or committed). Optional model overrides use the same names as `server/.env.example`:

   ```bash
   npx vercel@latest env add GROQ_API_KEY production
   # optional:
   # npx vercel@latest env add GROQ_MODEL production
   # npx vercel@latest env add GROQ_TRANSCRIBE_MODEL production
   ```

   You can also add them in the Vercel dashboard under **Project Settings → Environment Variables** (add `GROQ_API_KEY` for Production and, if you use preview deployments, Preview).

4. Deploy:

   ```bash
   npx vercel@latest --prod
   ```

5. Check the deployed API:

   ```bash
   curl -s https://<your-vercel-url>/api/health
   ```

   Expect `"aiConfigured": true` and `"notesAvailable": false`. Then open `#/create` on the Vercel URL: **Fill the form with AI** and voice transcription call `/api/parse-debt` and `/api/transcribe` on the same deployment. Off-chain item/name notes show a neutral "not available on this hosted demo" notice there because Vercel has no persistent notes database and the UI maps `notes_unavailable` to that state; the on-chain debt flow is unaffected. Optional Vercel env vars: `VOUCH_AI_RATE_LIMIT_MAX` (default 20) and `VOUCH_AI_RATE_LIMIT_WINDOW_MS` (default 60000); the limit is per warm serverless instance.

Local Vercel emulation without logging in: `npx vercel@latest dev --local` (it runs the Vite dev server through `vercel.json` and serves `/api/*` from `api/index.ts`). For local AI testing, export `GROQ_API_KEY` in that shell (for example `set -a; source server/.env; set +a; npx vercel@latest dev --local`) without committing or printing it.

Routes (hash routing, works from any static host):

- `#/` — home: live debt #1 read from the contract, how it works, risk warning, six-step "one judge, six wallets" guide.
- `#/create` — seller records a debt (wallet required): an AI entry card fills an editable draft from typed text or a 30-second voice recording, or asks for missing fields; the seller reviews/signs and gets a shareable debt link, facts and the real transaction hash. The AI never signs or moves money.
- `#/debt/:id` — live debt page: status, parties, paid-by-buyer total, group-guarantee progress and voucher list, timing/settlement card, role-gated action cards, and (for connected non-sellers on unpaid Pending/Accepted debts) the Layer 4 cross-chain top-up card.
- `#/history` — look up any Stellar testnet address; `#/history/:address` is the public shareable repayment history page (no wallet needed).

What is wired on testnet:

- **Wallet:** Stellar Wallets Kit `3.0.0-beta.2` with `defaultModules()` on testnet. The header wallet menu reads XLM and USDC balances from Horizon testnet, reports unfunded/missing-trustline states with inline warnings, can add the USDC trustline (classic `changeTrust`, needs XLM for the fee), and links to Friendbot and Circle's faucet.
- **Role-gated actions:** buttons appear only for the wallet that can sign them. Buyer: accept/reject (pending), pay USDC, record cash, cancel unconfirmed cash. Seller: confirm or reject unconfirmed cash, claim the guarantee after due + grace. Friends (not buyer or seller): vouch with USDC after ticking an explicit "I can lose the USDC I lock" checkbox, with the loss warning shown before locking. Every successful action shows its transaction hash linked to stellar.expert; the page re-reads contract state and wallet balances afterwards.
- **Honest state and errors:** all numbers come from Soroban RPC or Horizon; read failures show an error with Retry, never a mocked fallback. Wallet and contract errors are mapped to plain messages (e.g. wrong wallet `#8`, overpay `#9`, buyer/seller vouch `#13`, claim too early `#15`, already claimed `#16`). Simulation-only failures never prompt the wallet.
- **Off-chain notes and WhatsApp reminders:** described above.
- **Cross-chain top-up (Layer 4, Circle CCTP):** described above; only Ethereum Sepolia is visible; Base Sepolia is configured but hidden.
- **Demo mode:** the record form has a labelled "Demo mode — short due time (120s)" checkbox that sets `due = submit time + 120 seconds`. Debt pages tag short due windows (≤600s) as "Demo timing". Grace period is the deployed 30 seconds. For a live demo, prefer a manual due time a few hours ahead so the debt cannot expire mid-flow.
- **Guarantee claim stays separate:** a claim is shown as a guarantee payout, never as a buyer payment, on the debt page and in history counts ("Guarantee claims"), and late-payment wording distinguishes a debt settled after a claim from one where vouchers were refunded.
- **Ledger lag:** countdowns subtract 3 seconds for testnet ledger close time. `scripts/live-flow.ts` waits `due + grace + 4s` and retries contract code `#15` for up to 30 seconds because testnet ledger time trailed wall-clock time in the live run.
- **Brand:** tokens are CSS custom properties at the top of `web/src/styles.css` (primary `#0F5C46`, accent `#F2A93B`, background `#F4F8F6`, cards `#FFFFFF`, ink `#10241D`). Headings use self-hosted Space Grotesk (`@fontsource-variable/space-grotesk`). `vouch-mark.svg` is the header/footer logo and favicon (`web/public/vouch-mark.svg`, byte-identical to the root file). Base styles are single-column mobile-first; grids and side columns are added with `min-width` media queries.

Honest limits of the web app:

- Names and item details stay off-chain in an unauthenticated local JSON file (see above).
- Cross-chain top-up is live-verified for burn → mint into the selected Stellar account; the final Pay/Vouch click remains a separate signature, Base Sepolia is hidden, and only injected EVM wallets are supported.
- AI entry needs the Node server (local `npm run demo`, or the Vercel deployment with `GROQ_API_KEY` set server-side) and a Groq key; live model wording/casing can vary and the form stays editable because of that.
- The note save after creating a debt was covered by server/client unit tests and API checks; the browser-signed create flow saves notes client-side after confirmation, and the code path is unit-tested rather than recorded in a specific smoke run.
- Browser-wallet signing through Stellar Wallets Kit was manually verified with real test wallets (debt #9 and the CCTP mints). Automated headless tests cover opening the branded picker and restoring the connected session. The happy path with a specific extension (e.g. Varial on testnet) needs the extension installed.

### Live testnet run through the web action layer (debts #2–#5)

`web/scripts/live-flow.ts` (`npm run flow:live` from `web/`) drives the same `src/lib/actions.ts` functions the UI buttons call. It reads local key names from `stellar keys` (`vouch-seller`, `vouch-buyer`, `vouch-voucher1..3`; override with `VOUCH_SELLER_KEY`, `VOUCH_BUYER_KEY`, `VOUCH_VOUCHER1_KEY`, `VOUCH_VOUCHER2_KEY`, `VOUCH_VOUCHER3_KEY`), never prints or stores secrets, and submits real testnet transactions. Debts #3 and #4 were completed across two runs because the first run stopped at the claim boundary (testnet ledger time was behind wall clock); a one-off continuation finished claim, late payment, debt #4 and the reject of debt #2. The committed script includes that wait/retry fix.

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
- Expected failures confirmed live (simulation-only, nothing signed): wrong wallet accepts (`#8`), buyer overpays (`#9`), buyer vouches for own debt (`#13`), claim during grace (`#15`), claim right at grace end before ledger time (`#15` — why the script retries), second claim (`#16`).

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

State at last check: `status: Accepted`, `balance: 2.0000000`, `paidByBuyer: 0`, `guarantee_claimed: false`, one `Active` guarantee from voucher 3 for 0.50. If read much later the debt may be overdue; the vouch stays locked until the buyer pays in full or the seller claims after grace.

## Historical Layer 1 deployment

- **Contract ID:** `CDS7GSNOWUOYGW3MBN4N3DMNKL6I7VZ6XO7O3WMC2ZAYLPRSEO7JVJKT`
- **WASM hash:** `eb8c2946a7454119404fbf8df0b760a6fe8bb132b714cbf00e639f7e07aa7189`
- **Constructor token:** USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- **Public test accounts (keys are not in the repo):** seller/deployer `GAYSE3S5Q3C5V5Q5QSXG3R4OA5F7NG2HYSS66KXI2P5TH6S3ZCCH6DFJ`, buyer `GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A`.

| Step | Transaction hash (testnet) | Ledger | Result |
| --- | --- | --- | --- |
| Upload WASM | `af83fbf63d1a4add13a1c734d23da43b0c3d02bcc1d2ca494cb3ec3f773d4a06` | 6453720 | SUCCESS |
| Deploy contract (with USDC constructor arg) | `0ed9d05f9afbe80e03e8d54b6ca6518305e6e413052a395d4eb1590a13734ca7` | 6453721 | SUCCESS |
| `create_debt` (seller): debt #1, 2 USDC, due `1798897071` | `6bdd51cbc35ecfa3e2cb0a1b72064e971f9c237c7fee480a9242700ae130e7b1` | 6453723 | SUCCESS |
| `accept` (buyer): debt #1 | `7e119d0200e8bdd5d6d1c23712eba1711155fa00eeb156bad862117d309fe343` | 6453725 | SUCCESS |
| `pay` (buyer): 2 USDC in full | `ab509a84b723bd12991789e2ced75951f4f3c86527514bcafa3fec4857fec66e` | 6453727 | SUCCESS |

After the run, `get_debt(1)` returned `status: PaidOnTime`, `balance: 0`, one `OnChain` payment of `20000000` base units (2 USDC); the buyer/seller USDC balances were 98 and 2. This is the older Layer 1 deployment only (`__constructor(token)`); it has no `vouch` / `claim`. The current group-guarantee contract is the deployment at the top.

## Run tests and build

```bash
cargo test
stellar contract build
cd server && npm test && npm run typecheck
cd web && npm test && npm run build
# or from the repo root: npm test
```

Last verified locally (2026-12-30): 34 Rust unit tests pass; 43 server tests and server typecheck pass; 77 web unit tests pass; web production build succeeds (`web/dist`); `vercel dev --local` serves the Vite app and `/api` function, returning `aiConfigured: true` with a live `POST /api/parse-debt` and `POST /api/transcribe` through the serverless entry; the live testnet transactions above are `SUCCESS`; the two Circle CCTP transfers were verified complete on Iris and minted on Stellar; and Groq `openai/gpt-oss-20b` plus `whisper-large-v3-turbo` live checks passed. Layer 2 Rust tests cover one and five vouchers, sixth-voucher rejection, voucher top-ups, buyer/seller rejection, vouching at/after `due`, proportional loss with base-unit rounding leftovers (three and five vouchers), partial payment before a claim, pending cash ignored and cleared, partial claim leaving the debt open, full refunds on on-chain and confirmed-cash settlement, double claim, claim timing and authorization, guarantee TTL, and a custom grace period. Layer 1 tests confirm `cancel_cash`, seller cash rejection (`reject_cash`), and buyer history only on acceptance.

## Secrets and safety

- No secret keys, seed phrases, API keys or `.env` files are committed. `server/.env` is gitignored; `server/.env.example` is committed with empty values.
- `GROQ_API_KEY` is read only by the Node server and never sent to the browser or bundled into the web app.
- On-chain wallet keys never reach the app; signing happens inside the user's Stellar wallet extension (Stellar Wallets Kit) or EVM wallet (injected EIP-1193), and the app never asks for a seed phrase.
- AI routes have an in-memory per-IP rate limit (default 20 requests/min, `429` + `Retry-After`) to reduce accidental quota abuse; see the limitations above about serverless instances.

## License

MIT — see [`LICENSE`](LICENSE). Copyright (c) 2026 Vouch contributors.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests:
- `cargo test --locked` for the Rust contract tests.
- `npm --prefix server ci && npm --prefix server test && npm --prefix server run typecheck`.
- `npm --prefix web ci && npm --prefix web test && npm --prefix web run build`.
