# Vouch: build brief

Entry for Stellar Hacks: Full Orbit. **Deadline: December 29, 2026** (the DoraHacks countdown is official).

## What it is
A shared "pay later" book. A seller records a debt, the buyer confirms it, pays in parts and builds a repayment history another seller can check. A friend can vouch by locking part of the amount.

## Rules for the agent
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

## Layer 1: debt flow
Functions: `create_debt(seller, buyer, amount, due)`, `accept`, `reject`, `pay(amount)`, `record_cash(amount)`, `confirm_cash`, `get_debt`, `get_history(address)`.
- Each action requires the right party's authorization. `pay` moves USDC from buyer to seller.
- Cash counts only after both sides confirm.
- Status: pending, accepted, rejected, paid on time, paid late. Overdue is computed from the due time.
- Reject zero or negative amounts, overpayment, paying a closed or unaccepted debt, seller = buyer.
- Extend storage TTL so records do not expire.
- Names and item details stay off-chain. Addresses, amounts and dates are public.

## Layer 2: guarantee
- `vouch(debt, voucher, amount)`: locks USDC in the contract. Amount cannot exceed what is owed.
- Paid in full: the full guarantee returns to the voucher.
- Unpaid after due date plus grace period (3 days; make it short for the demo): `claim` sends the seller the smaller of guarantee and balance owed, and the rest returns to the voucher. A claim happens once and reduces the balance.
- Unconfirmed cash does not block a claim. Tell buyers to get cash confirmed, or pay in the app.
- Record on the debt that a guarantee was claimed, so history does not show it as the buyer paying.
- Before locking, warn the voucher that they can lose the money.

## Layer 3: AI entry
Use Groq. Check https://console.groq.com/docs for a current model and structured JSON output. Keep `GROQ_API_KEY` in server-side `.env` only.
Server turns a typed message into `{buyer, amount, currency, item, due}`. Validate the output, show it in an editable form, and create nothing until the seller confirms. The AI never signs or moves money. Ask when a field is missing.

## Layer 4: cross-chain top-up (one source chain)
- Use Circle CCTP with Stellar's `CctpForwarder`. Both `mintRecipient` and `destinationCaller` must be the forwarder. The buyer's Stellar address goes in hook data as `forwardRecipient`. **A wrong setup can lose funds. Read Circle's guide first.**
- Testnet forwarder: `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` (verify).
- Flow: USDC arrives in the buyer's own Stellar account, then the buyer calls `pay`.
- Do not send it straight to the Vouch contract: the forwarder transfers funds but does not tell a contract which debt they belong to.

## Test wallets and funds
- Varial (formerly Freighter) on testnet: separate accounts for seller, buyer, voucher and second seller.
- XLM: Friendbot, via https://lab.stellar.org
- USDC: add the trustline first, then https://faucet.circle.com

## Demo
- Sample debt with funded test accounts, so one judge can act as seller, buyer, voucher and second seller.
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
