# Vouch: build brief

Entry for Stellar Hacks: Full Orbit. **Deadline: December 29, 2026** (the DoraHacks countdown is official).

## What it is
A shared "pay later" book. A seller records a debt, the buyer confirms it, pays in parts and builds a repayment history another seller can check. Up to five friends can vouch by each locking part of the amount.

## Rules for the agent
- Commit after each working step with a clear message, then push. Before every commit, check that no secret keys, API keys or `.env` files are staged; add `.env` to `.gitignore` first.
- Before writing code, read the docs for that layer (links below). Do not guess APIs.
- Testnet only. Never commit secret keys or API keys. Use `.env` and commit `.env.example`.
- Build one layer at a time. Do not start the next until tests pass.
- The README states plainly what is unfinished or mocked. Never fake transaction hashes.

## Versions
Protocol 30, Stellar CLI 30.0.1, Soroban Rust SDK 30.0.0, JavaScript SDK 17.4.0, Node 22.12+.
Check: https://developers.stellar.org/docs/networks/software-versions

## Stack
Rust contract, TypeScript web app (mobile first), Stellar Wallets Kit, small server for off-chain text and the AI call.
USDC testnet contract: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (7 decimals). Verify it in the docs. Accounts need a USDC trustline.

## Brand and frontend UI
- **Colors:** primary `#0F5C46`, accent `#F2A93B`, background `#F4F8F6`, cards `#FFFFFF`. Define them once as CSS custom properties in the frontend (`web/src/styles.css`) and use those tokens everywhere.
- **Typography:** use **Space Grotesk** for headings (and the wordmark), matching the logo. The frontend self-hosts it with `@fontsource-variable/space-grotesk`; body copy uses a readable system sans.
- **Logo and favicon:** use `vouch-mark.svg` as the logo and as the favicon (`<link rel="icon" type="image/svg+xml" href="/vouch-mark.svg">`). The web app copy is `web/public/vouch-mark.svg`; keep it identical to the repo-root `vouch-mark.svg`.
- **Mobile first:** write single-column base styles, then add columns/grids with `min-width` media queries. Keep touch targets at least 44–48px, body text at least 16px, and avoid horizontal overflow at 320px wide.
- **Readable contrast:** body text `#10241D` on cards `#FFFFFF` (16.25:1) or background `#F4F8F6` (15.17:1); muted text `#4B625B` stays above 6:1 on both. Primary `#0F5C46` on white is 7.96:1 and white on primary is 7.96:1. Accent `#F2A93B` is for fills, highlights and warnings: put dark ink `#10241D` on top (8.14:1); never use accent as small text on white/background or white text on accent.
- **Honesty:** label read-only previews and unwired actions plainly in the UI. Never show mocked balances or state as live; the frontend reads the real testnet contract and reports failures instead of falling back to fake data.

## Layer 1: debt flow
Functions: `create_debt(seller, buyer, amount, due)`, `accept`, `reject`, `pay(amount)`, `record_cash(amount)`, `confirm_cash`, `get_debt`, `get_history(address)`.
- Each action requires the right party's authorization. `pay` moves USDC from buyer to seller.
- Cash counts only after both sides confirm.
- Status: pending, accepted, rejected, paid on time, paid late. Overdue is computed from the due time.
- Reject zero or negative amounts, overpayment, paying a closed or unaccepted debt, seller = buyer.
- Extend storage TTL so records do not expire.
- Names and item details stay off-chain. Addresses, amounts and dates are public.

## Layer 2: group guarantee
The contract holds a list of vouchers per debt, up to 5.
- `vouch(debt, voucher, amount)`: locks USDC. Requires the voucher's authorization. Reject the buyer or seller, zero amounts, a sixth voucher, or a total above what is owed. Adding again increases that voucher's amount.
- Only accepted, unpaid debts can be backed, and only before the due date.
- Paid in full: every voucher gets their full amount back.
- Unpaid after due date plus grace period (3 days; make it short for the demo): `claim` sends the seller the smaller of total backing and balance owed. Each voucher loses in proportion to their amount and gets the rest back. Integer math: give rounding leftovers out one unit at a time so the total matches exactly. A claim happens once and reduces the balance.
- Unconfirmed cash does not block a claim. Tell buyers to get cash confirmed, or pay in the app.
- Record on the debt that a guarantee was claimed, so history does not show it as the buyer paying.
- Before locking, warn each voucher that they can lose the money.
- UI: progress bar and list, for example "$10 of $30 backed by 3 friends".
- Tests: one and five vouchers, rounding, partial payment before a claim, double claim, release after full payment.

## Layer 3: AI entry
Use Groq. Check https://console.groq.com/docs for a current model and structured JSON output. Keep `GROQ_API_KEY` in server-side `.env` only.
Server turns a typed message into `{buyer, amount, currency, item, due}`. Validate the output, show it in an editable form, and create nothing until the seller confirms. The AI never signs or moves money. Ask when a field is missing.

## Layer 4: cross-chain top-up
- For buyers, vouchers or someone helping them. USDC lands in the buyer's or voucher's own Stellar account (that address is `forwardRecipient`), then they call `pay` or `vouch`.
- Source chains: keep them in a config list of CCTP chains. Build and test Ethereum Sepolia first (domain 0, Fast Transfer), then add Base Sepolia. Show only tested chains in the app.
- Use Circle CCTP with Stellar's `CctpForwarder`. Both `mintRecipient` and `destinationCaller` must be the forwarder. The payer's Stellar address (buyer or voucher) goes in hook data as `forwardRecipient`. **A wrong setup can lose funds. Read Circle's guide first.**
- Testnet forwarder: `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` (verify).
- Do not send it straight to the Vouch contract: the forwarder transfers funds but does not tell a contract which debt they belong to.

## Test wallets and funds
- Varial (formerly Freighter) on testnet: separate accounts for seller, buyer, three vouchers and second seller.
- XLM: Friendbot, via https://lab.stellar.org
- USDC: add the trustline first, then https://faucet.circle.com

## Demo
- Sample debt with funded test accounts, so one judge can act as seller, buyer, three vouchers and second seller.
- History page shareable by link.
- WhatsApp button with a ready-written reminder.

## Submission checklist
- [ ] Public repo, README: what it does, who it is for, how to run
- [ ] One command starts the demo
- [ ] Contract ID and transaction hashes
- [ ] Only work done in the submission period
- [ ] Honest trader feedback
- [ ] Demo video (optional)

## Docs
Start
- https://developers.stellar.org/llms.txt
- https://github.com/stellar/stellar-dev-skill
- https://skills.stellar.org/
- https://developers.stellar.org/docs/build/building-with-ai
- https://raven.stellar.org/mcp (MCP server, connect it to the agent)

Contract and app
- https://developers.stellar.org/docs/tools/cli
- https://developers.stellar.org/docs/tools/sdks
- https://developers.stellar.org/docs/tools/scaffold-stellar
- https://developers.stellar.org/docs/tokens/token-interface
- https://stellarwalletskit.dev
- https://lab.stellar.org

Cross-chain (layer 4)
- https://developers.stellar.org/docs/tokens/cross-chain-transfers
- https://developers.circle.com/cctp/references/stellar
- https://developers.circle.com/cctp/references/stellar-contracts

Later, only if all else works (passkeys, sponsored fees)
- https://github.com/stellar/smart-account-kit
- https://developers.stellar.org/docs/tools/openzeppelin-relayer