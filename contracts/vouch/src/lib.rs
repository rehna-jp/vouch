#![no_std]

//! Vouch — shared "pay later" debt book with a vouch guarantee.
//!
//! One contract instance is bound to one SEP-41 token (testnet USDC in
//! production, a test SAC in unit tests). All amounts are in the token's
//! smallest unit (USDC has 7 decimals).
//!
//! Names and item details stay off-chain. This contract stores only
//! addresses, amounts, timestamps and statuses.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    Address, Env, Vec,
};

#[cfg(test)]
mod test;

/// ~5 seconds per ledger.
pub const DAY_IN_LEDGERS: u32 = 17_280;
/// Extend an entry once its remaining TTL drops to 30 days or less.
pub const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
/// Target TTL after extension: 120 days (well below the 180-day network max).
pub const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;
/// Maximum number of distinct vouchers per debt.
pub const MAX_VOUCHERS: u32 = 5;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// SEP-41 token (USDC SAC) used by `pay`, `vouch` and `claim`. Instance.
    Token,
    /// Seconds after `due` before a guarantee can be claimed. Instance storage.
    GracePeriod,
    /// Next debt id (starts at 1). Instance storage.
    NextDebtId,
    /// Debt record keyed by id. Persistent storage.
    Debt(u64),
    /// Ids of debts where the address is seller, or buyer after acceptance.
    /// Persistent storage.
    PartyDebts(Address),
    /// The list of guarantees (one per voucher) attached to a debt.
    /// Persistent storage.
    Guarantees(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DebtStatus {
    Pending,
    Accepted,
    Rejected,
    PaidOnTime,
    PaidLate,
    /// The guarantee covered the whole remaining balance. Not a buyer payment.
    Claimed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum GuaranteeStatus {
    Active,
    /// Returned in full to the voucher after the buyer paid in full.
    Refunded,
    /// Consumed by a claim: part paid the seller, any excess returned to voucher.
    Claimed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Guarantee {
    pub debt_id: u64,
    pub voucher: Address,
    /// Amount this voucher has locked in the contract.
    pub amount: i128,
    pub status: GuaranteeStatus,
    /// When the voucher first locked funds on this debt.
    pub locked_at: u64,
    /// Loss taken by this voucher on a claim (0 until claimed).
    pub loss: i128,
    /// Amount returned to this voucher on refund or claim (0 while active).
    pub returned: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PaymentKind {
    OnChain,
    Cash,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub kind: PaymentKind,
    pub amount: i128,
    /// Ledger timestamp when the payment was confirmed.
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Debt {
    pub id: u64,
    pub seller: Address,
    pub buyer: Address,
    /// Original amount owed.
    pub amount: i128,
    /// Remaining amount owed after confirmed payments (on-chain + cash).
    pub balance: i128,
    /// Cash the buyer says they paid but the seller has not confirmed yet.
    /// It does not reduce `balance` and does not count as paid.
    pub pending_cash: i128,
    /// Unix timestamp (seconds) after which the debt is overdue.
    pub due: u64,
    pub status: DebtStatus,
    pub created_at: u64,
    /// 0 while not accepted.
    pub accepted_at: u64,
    /// 0 while not fully paid.
    pub settled_at: u64,
    pub payments: Vec<Payment>,
    /// True once the seller has claimed a guarantee on this debt.
    pub guarantee_claimed: bool,
    /// Amount the seller received from the guarantee claim (0 if none).
    pub guarantee_claimed_amount: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidDue = 2,
    SameParty = 3,
    DebtNotFound = 4,
    NotPending = 5,
    NotAccepted = 6,
    Closed = 7,
    Unauthorized = 8,
    Overpayment = 9,
    NoPendingCash = 10,
    NotInitialized = 11,
    Overflow = 12,
    /// The buyer or seller of the debt cannot vouch for it.
    InvalidVoucher = 13,
    NoGuarantee = 14,
    NotClaimable = 15,
    AlreadyClaimed = 16,
    VouchExceedsOwed = 17,
    /// The debt already has 5 distinct vouchers.
    TooManyVouchers = 18,
    /// Vouching is only allowed strictly before `due`.
    VouchAfterDue = 19,
}

// --- Events -----------------------------------------------------------------

#[contractevent]
pub struct DebtCreated {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub seller: Address,
    #[topic]
    pub buyer: Address,
    pub amount: i128,
    pub due: u64,
}

#[contractevent]
pub struct DebtAccepted {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub buyer: Address,
}

#[contractevent]
pub struct DebtRejected {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub buyer: Address,
}

#[contractevent]
pub struct PaymentMade {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub buyer: Address,
    pub amount: i128,
    pub remaining: i128,
}

#[contractevent]
pub struct CashRecorded {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub buyer: Address,
    pub amount: i128,
    pub pending_cash: i128,
}

#[contractevent]
pub struct CashRejected {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub seller: Address,
    pub amount: i128,
}

#[contractevent]
pub struct CashCancelled {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub buyer: Address,
    pub amount: i128,
}

#[contractevent]
pub struct CashConfirmed {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub seller: Address,
    pub amount: i128,
    pub remaining: i128,
}

#[contractevent]
pub struct DebtSettled {
    #[topic]
    pub debt_id: u64,
    pub status: DebtStatus,
    pub settled_at: u64,
}

#[contractevent]
pub struct Vouched {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub voucher: Address,
    /// Amount added by this call.
    pub amount: i128,
    /// Total backing on the debt after this call.
    pub total_locked: i128,
}

#[contractevent]
pub struct GuaranteeRefunded {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub voucher: Address,
    pub amount: i128,
}

#[contractevent]
pub struct GuaranteeClaimed {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub seller: Address,
    pub paid_to_seller: i128,
    pub total_backing: i128,
    pub pending_cash_cleared: i128,
    pub remaining_balance: i128,
}

/// Per-voucher result of a claim: how much of the locked amount was lost to
/// the seller and how much was returned.
#[contractevent]
pub struct VoucherSettled {
    #[topic]
    pub debt_id: u64,
    #[topic]
    pub voucher: Address,
    pub locked: i128,
    pub loss: i128,
    pub returned: i128,
}

#[contract]
pub struct Vouch;

#[contractimpl]
impl Vouch {
    /// Binds the contract to the token used for payments and guarantees, and
    /// sets how many seconds after `due` a claim becomes available.
    pub fn __constructor(env: Env, token: Address, grace_period: u64) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::NextDebtId, &1u64);
        env.storage()
            .instance()
            .set(&DataKey::GracePeriod, &grace_period);
        extend_instance(&env);
    }

    /// Seller records a debt owed by `buyer`. Seller must authorize.
    /// `due` is a Unix timestamp in seconds and must be in the future.
    pub fn create_debt(
        env: Env,
        seller: Address,
        buyer: Address,
        amount: i128,
        due: u64,
    ) -> Result<u64, Error> {
        seller.require_auth();

        if seller == buyer {
            return Err(Error::SameParty);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        if due <= now {
            return Err(Error::InvalidDue);
        }

        let next: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextDebtId)
            .ok_or(Error::NotInitialized)?;
        let debt_id = next;
        let following = next.checked_add(1).ok_or(Error::Overflow)?;
        env.storage()
            .instance()
            .set(&DataKey::NextDebtId, &following);

        let debt = Debt {
            id: debt_id,
            seller: seller.clone(),
            buyer: buyer.clone(),
            amount,
            balance: amount,
            pending_cash: 0,
            due,
            status: DebtStatus::Pending,
            created_at: now,
            accepted_at: 0,
            settled_at: 0,
            payments: Vec::new(&env),
            guarantee_claimed: false,
            guarantee_claimed_amount: 0,
        };
        save_debt(&env, &debt);
        push_party_debt(&env, &seller, debt_id);
        extend_instance(&env);

        DebtCreated {
            debt_id,
            seller,
            buyer,
            amount,
            due,
        }
        .publish(&env);

        Ok(debt_id)
    }

    /// Buyer accepts a pending debt.
    pub fn accept(env: Env, debt_id: u64, buyer: Address) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&buyer, &debt.buyer)?;
        if debt.status != DebtStatus::Pending {
            return Err(Error::NotPending);
        }

        debt.status = DebtStatus::Accepted;
        debt.accepted_at = env.ledger().timestamp();
        save_debt(&env, &debt);
        // A debt enters the buyer's history only once the buyer accepts it.
        push_party_debt(&env, &buyer, debt_id);
        extend_instance(&env);

        DebtAccepted { debt_id, buyer }.publish(&env);
        Ok(())
    }

    /// Buyer rejects a pending debt. A rejected debt is closed.
    pub fn reject(env: Env, debt_id: u64, buyer: Address) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&buyer, &debt.buyer)?;
        if debt.status != DebtStatus::Pending {
            return Err(Error::NotPending);
        }

        debt.status = DebtStatus::Rejected;
        save_debt(&env, &debt);
        extend_instance(&env);

        DebtRejected { debt_id, buyer }.publish(&env);
        Ok(())
    }

    /// Buyer pays part or all of the debt in the contract's token (USDC).
    /// Tokens move from buyer to seller immediately. Overpayment is rejected,
    /// including amounts that would collide with unconfirmed cash.
    pub fn pay(env: Env, debt_id: u64, buyer: Address, amount: i128) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&buyer, &debt.buyer)?;
        ensure_accepted(&debt.status)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let available = debt
            .balance
            .checked_sub(debt.pending_cash)
            .ok_or(Error::Overpayment)?;
        if amount > available {
            return Err(Error::Overpayment);
        }

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .ok_or(Error::NotInitialized)?;
        TokenClient::new(&env, &token_addr).transfer(&debt.buyer, &debt.seller, &amount);

        apply_payment(&env, &mut debt, PaymentKind::OnChain, amount)?;
        save_debt(&env, &debt);
        extend_instance(&env);

        PaymentMade {
            debt_id,
            buyer,
            amount,
            remaining: debt.balance,
        }
        .publish(&env);
        publish_settled_if_paid(&env, &debt);
        // Paying in full releases every active guarantee in full.
        let refunded = refund_guarantees_if_paid(&env, &debt)?;
        for (voucher, amount) in refunded.iter() {
            GuaranteeRefunded {
                debt_id,
                voucher,
                amount,
            }
            .publish(&env);
        }
        Ok(())
    }

    /// Buyer records cash paid directly to the seller. This does not reduce
    /// the balance and does not count as paid until the seller confirms it.
    pub fn record_cash(env: Env, debt_id: u64, buyer: Address, amount: i128) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&buyer, &debt.buyer)?;
        ensure_accepted(&debt.status)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let new_pending = debt
            .pending_cash
            .checked_add(amount)
            .ok_or(Error::Overpayment)?;
        if new_pending > debt.balance {
            return Err(Error::Overpayment);
        }

        debt.pending_cash = new_pending;
        save_debt(&env, &debt);
        extend_instance(&env);

        CashRecorded {
            debt_id,
            buyer,
            amount,
            pending_cash: debt.pending_cash,
        }
        .publish(&env);
        Ok(())
    }

    /// Buyer withdraws the cash they recorded before the seller confirms it.
    /// Pending cash returns to zero and the balance is untouched.
    pub fn cancel_cash(env: Env, debt_id: u64, buyer: Address) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&buyer, &debt.buyer)?;
        ensure_accepted(&debt.status)?;

        let amount = debt.pending_cash;
        if amount <= 0 {
            return Err(Error::NoPendingCash);
        }

        debt.pending_cash = 0;
        save_debt(&env, &debt);
        extend_instance(&env);

        CashCancelled {
            debt_id,
            buyer,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Seller rejects the cash the buyer recorded. Pending cash returns to
    /// zero, the balance is untouched, and the buyer can pay in the app instead.
    pub fn reject_cash(env: Env, debt_id: u64, seller: Address) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&seller, &debt.seller)?;
        ensure_accepted(&debt.status)?;

        let amount = debt.pending_cash;
        if amount <= 0 {
            return Err(Error::NoPendingCash);
        }

        debt.pending_cash = 0;
        save_debt(&env, &debt);
        extend_instance(&env);

        CashRejected {
            debt_id,
            seller,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Seller confirms all cash the buyer has recorded. Confirmed cash reduces
    /// the balance and is stored as a Cash payment. Cash counts only here.
    pub fn confirm_cash(env: Env, debt_id: u64, seller: Address) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&seller, &debt.seller)?;
        ensure_accepted(&debt.status)?;

        let amount = debt.pending_cash;
        if amount <= 0 {
            return Err(Error::NoPendingCash);
        }

        debt.pending_cash = 0;
        apply_payment(&env, &mut debt, PaymentKind::Cash, amount)?;
        save_debt(&env, &debt);
        extend_instance(&env);

        CashConfirmed {
            debt_id,
            seller,
            amount,
            remaining: debt.balance,
        }
        .publish(&env);
        publish_settled_if_paid(&env, &debt);
        // Confirmed cash that pays the debt in full releases every guarantee.
        let refunded = refund_guarantees_if_paid(&env, &debt)?;
        for (voucher, amount) in refunded.iter() {
            GuaranteeRefunded {
                debt_id,
                voucher,
                amount,
            }
            .publish(&env);
        }
        Ok(())
    }

    /// A voucher locks USDC in the contract as backing for an accepted debt,
    /// strictly before `due`. Up to 5 distinct vouchers can back a debt, and a
    /// voucher that backs again increases its amount. The voucher can lose the
    /// locked amount if the buyer does not pay: after `due` plus the grace
    /// period the seller can claim it. Buyer and seller cannot vouch.
    /// debt. The voucher can lose the locked amount if the buyer does not pay:
    /// after `due` plus the grace period the seller can claim it.
    pub fn vouch(env: Env, debt_id: u64, voucher: Address, amount: i128) -> Result<(), Error> {
        let debt = load_debt(&env, debt_id)?;
        voucher.require_auth();
        if voucher == debt.buyer || voucher == debt.seller {
            return Err(Error::InvalidVoucher);
        }
        ensure_accepted(&debt.status)?;
        if debt.guarantee_claimed {
            return Err(Error::Closed);
        }
        let now = env.ledger().timestamp();
        if now >= debt.due {
            return Err(Error::VouchAfterDue);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut list = load_guarantees(&env, debt_id);
        let mut total: i128 = 0;
        let mut existing: Option<u32> = None;
        for i in 0..list.len() {
            let g = list.get(i).ok_or(Error::NotInitialized)?;
            total = total.checked_add(g.amount).ok_or(Error::Overflow)?;
            if g.voucher == voucher {
                existing = Some(i);
            }
        }
        let new_total = total.checked_add(amount).ok_or(Error::Overflow)?;
        if new_total > debt.balance {
            return Err(Error::VouchExceedsOwed);
        }
        if existing.is_none() && list.len() >= MAX_VOUCHERS {
            return Err(Error::TooManyVouchers);
        }

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .ok_or(Error::NotInitialized)?;
        TokenClient::new(&env, &token_addr).transfer(
            &voucher,
            &env.current_contract_address(),
            &amount,
        );

        match existing {
            Some(i) => {
                let mut g = list.get(i).ok_or(Error::NotInitialized)?;
                g.amount = g.amount.checked_add(amount).ok_or(Error::Overflow)?;
                list.set(i, g);
            }
            None => {
                list.push_back(Guarantee {
                    debt_id,
                    voucher: voucher.clone(),
                    amount,
                    status: GuaranteeStatus::Active,
                    locked_at: now,
                    loss: 0,
                    returned: 0,
                });
            }
        }
        save_guarantees(&env, debt_id, &list);
        extend_instance(&env);

        Vouched {
            debt_id,
            voucher,
            amount,
            total_locked: new_total,
        }
        .publish(&env);
        Ok(())
    }

    /// Seller claims the group guarantee after `due` plus the grace period
    /// while the debt is still unpaid. Pays the seller the smaller of total
    /// backing and the remaining balance. Each voucher loses in proportion to
    /// its amount and gets the rest back; integer rounding leftovers are given
    /// out one base unit at a time so losses add up to the payout exactly.
    /// A claim can happen once and reduces the balance. Unconfirmed cash does
    /// not block a claim; it is cleared and never counts.
    pub fn claim(env: Env, debt_id: u64, seller: Address) -> Result<(), Error> {
        let mut debt = load_debt(&env, debt_id)?;
        require_party(&seller, &debt.seller)?;
        if debt.guarantee_claimed {
            return Err(Error::AlreadyClaimed);
        }
        ensure_accepted(&debt.status)?;

        let mut list = load_guarantees(&env, debt_id);
        if list.is_empty() {
            return Err(Error::NoGuarantee);
        }
        let mut total_backing: i128 = 0;
        for i in 0..list.len() {
            let g = list.get(i).ok_or(Error::NotInitialized)?;
            if g.status != GuaranteeStatus::Active {
                return Err(Error::AlreadyClaimed);
            }
            total_backing = total_backing.checked_add(g.amount).ok_or(Error::Overflow)?;
        }
        if total_backing <= 0 {
            return Err(Error::NoGuarantee);
        }

        let now = env.ledger().timestamp();
        let grace: u64 = env
            .storage()
            .instance()
            .get(&DataKey::GracePeriod)
            .ok_or(Error::NotInitialized)?;
        let claimable_at = debt.due.checked_add(grace).ok_or(Error::Overflow)?;
        if now <= claimable_at {
            return Err(Error::NotClaimable);
        }

        let paid_to_seller = if total_backing < debt.balance {
            total_backing
        } else {
            debt.balance
        };

        // Unconfirmed cash is wiped: it does not reduce what the seller can
        // claim, and it will never count once the debt is claimed.
        let pending_cash_cleared = debt.pending_cash;
        debt.pending_cash = 0;
        debt.balance -= paid_to_seller;
        debt.guarantee_claimed = true;
        debt.guarantee_claimed_amount = paid_to_seller;
        if debt.balance == 0 {
            debt.status = DebtStatus::Claimed;
            debt.settled_at = now;
        }

        // Proportional loss per voucher, rounded down first.
        let mut losses: Vec<i128> = Vec::new(&env);
        let mut distributed: i128 = 0;
        for i in 0..list.len() {
            let g = list.get(i).ok_or(Error::NotInitialized)?;
            let share = g
                .amount
                .checked_mul(paid_to_seller)
                .ok_or(Error::Overflow)?
                .checked_div(total_backing)
                .ok_or(Error::Overflow)?;
            losses.push_back(share);
            distributed = distributed.checked_add(share).ok_or(Error::Overflow)?;
        }
        // Hand out leftover base units one at a time (in voucher order) so the
        // sum of losses equals the payout exactly.
        let mut leftover = paid_to_seller
            .checked_sub(distributed)
            .ok_or(Error::Overflow)?;
        let mut i: u32 = 0;
        while leftover > 0 && i < list.len() {
            let current = losses.get(i).ok_or(Error::NotInitialized)?;
            losses.set(i, current + 1);
            leftover -= 1;
            i += 1;
        }
        if leftover != 0 {
            return Err(Error::Overflow);
        }

        // voucher, locked, loss, returned
        let mut shares: Vec<(Address, i128, i128, i128)> = Vec::new(&env);
        for i in 0..list.len() {
            let mut g = list.get(i).ok_or(Error::NotInitialized)?;
            let loss = losses.get(i).ok_or(Error::NotInitialized)?;
            if loss > g.amount {
                return Err(Error::Overflow);
            }
            let returned = g.amount - loss;
            g.status = GuaranteeStatus::Claimed;
            g.loss = loss;
            g.returned = returned;
            shares.push_back((g.voucher.clone(), g.amount, loss, returned));
            list.set(i, g);
        }

        save_debt(&env, &debt);
        save_guarantees(&env, debt_id, &list);
        extend_instance(&env);

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .ok_or(Error::NotInitialized)?;
        let token = TokenClient::new(&env, &token_addr);
        let contract = env.current_contract_address();
        if paid_to_seller > 0 {
            token.transfer(&contract, &debt.seller, &paid_to_seller);
        }

        GuaranteeClaimed {
            debt_id,
            seller,
            paid_to_seller,
            total_backing,
            pending_cash_cleared,
            remaining_balance: debt.balance,
        }
        .publish(&env);

        for i in 0..shares.len() {
            let (voucher, locked, loss, returned) = shares.get(i).ok_or(Error::NotInitialized)?;
            if returned > 0 {
                token.transfer(&contract, &voucher, &returned);
            }
            VoucherSettled {
                debt_id,
                voucher,
                locked,
                loss,
                returned,
            }
            .publish(&env);
        }
        Ok(())
    }

    /// Public view of all guarantees attached to a debt, in the order the
    /// vouchers first backed it. Empty if nobody has vouched yet.
    pub fn get_guarantees(env: Env, debt_id: u64) -> Result<Vec<Guarantee>, Error> {
        let debt_key = DataKey::Debt(debt_id);
        if !env.storage().persistent().has(&debt_key) {
            return Err(Error::DebtNotFound);
        }
        env.storage()
            .persistent()
            .extend_ttl(&debt_key, TTL_THRESHOLD, TTL_EXTEND_TO);
        let key = DataKey::Guarantees(debt_id);
        let list: Vec<Guarantee> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Vec::new(&env));
        if env.storage().persistent().has(&key) {
            env.storage()
                .persistent()
                .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        }
        extend_instance(&env);
        Ok(list)
    }

    /// Public view of one debt. Extends the record's TTL.
    pub fn get_debt(env: Env, debt_id: u64) -> Result<Debt, Error> {
        let key = DataKey::Debt(debt_id);
        let debt: Debt = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::DebtNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        extend_instance(&env);
        Ok(debt)
    }

    /// Every debt where `address` is seller, or buyer once the buyer accepted
    /// it, oldest first. Public: another seller can check a buyer's history.
    pub fn get_history(env: Env, address: Address) -> Vec<Debt> {
        let party_key = DataKey::PartyDebts(address);
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&party_key)
            .unwrap_or_else(|| Vec::new(&env));
        let mut history = Vec::new(&env);

        if env.storage().persistent().has(&party_key) {
            env.storage()
                .persistent()
                .extend_ttl(&party_key, TTL_THRESHOLD, TTL_EXTEND_TO);
        }
        for id in ids.iter() {
            let key = DataKey::Debt(id);
            if let Some(debt) = env.storage().persistent().get::<_, Debt>(&key) {
                env.storage()
                    .persistent()
                    .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
                history.push_back(debt);
            }
        }
        extend_instance(&env);
        history
    }

    /// Overdue is computed from the due time: an accepted debt with a
    /// remaining balance is overdue strictly after `due`.
    pub fn is_overdue(env: Env, debt_id: u64) -> Result<bool, Error> {
        let key = DataKey::Debt(debt_id);
        let debt: Debt = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::DebtNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        extend_instance(&env);
        Ok(debt.status == DebtStatus::Accepted
            && debt.balance > 0
            && env.ledger().timestamp() > debt.due)
    }
}

// --- Internals --------------------------------------------------------------

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load_debt(env: &Env, debt_id: u64) -> Result<Debt, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Debt(debt_id))
        .ok_or(Error::DebtNotFound)
}

fn save_debt(env: &Env, debt: &Debt) {
    let key = DataKey::Debt(debt.id);
    env.storage().persistent().set(&key, debt);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn push_party_debt(env: &Env, party: &Address, debt_id: u64) {
    let key = DataKey::PartyDebts(party.clone());
    let mut ids: Vec<u64> = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Vec::new(env));
    ids.push_back(debt_id);
    env.storage().persistent().set(&key, &ids);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// Requires the actor's signature and checks it is the expected party.
fn require_party(actor: &Address, expected: &Address) -> Result<(), Error> {
    actor.require_auth();
    if actor != expected {
        return Err(Error::Unauthorized);
    }
    Ok(())
}

fn ensure_accepted(status: &DebtStatus) -> Result<(), Error> {
    match status {
        DebtStatus::Accepted => Ok(()),
        DebtStatus::Pending => Err(Error::NotAccepted),
        DebtStatus::Rejected
        | DebtStatus::PaidOnTime
        | DebtStatus::PaidLate
        | DebtStatus::Claimed => Err(Error::Closed),
    }
}

fn load_guarantees(env: &Env, debt_id: u64) -> Vec<Guarantee> {
    env.storage()
        .persistent()
        .get(&DataKey::Guarantees(debt_id))
        .unwrap_or_else(|| Vec::new(env))
}

fn save_guarantees(env: &Env, debt_id: u64, list: &Vec<Guarantee>) {
    let key = DataKey::Guarantees(debt_id);
    env.storage().persistent().set(&key, list);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// When a debt is paid in full, returns every active guarantee to its voucher
/// in full and marks it refunded. Returns the refunded `(voucher, amount)`
/// pairs so the caller can emit one event per voucher.
fn refund_guarantees_if_paid(env: &Env, debt: &Debt) -> Result<Vec<(Address, i128)>, Error> {
    let mut refunded: Vec<(Address, i128)> = Vec::new(env);
    if !matches!(debt.status, DebtStatus::PaidOnTime | DebtStatus::PaidLate) {
        return Ok(refunded);
    }
    let key = DataKey::Guarantees(debt.id);
    let mut list: Vec<Guarantee> = match env.storage().persistent().get(&key) {
        Some(l) => l,
        None => return Ok(refunded),
    };
    if list.is_empty() {
        return Ok(refunded);
    }

    let mut changed = false;
    for i in 0..list.len() {
        let mut g = list.get(i).ok_or(Error::NotInitialized)?;
        if g.status != GuaranteeStatus::Active {
            continue;
        }
        g.status = GuaranteeStatus::Refunded;
        g.loss = 0;
        g.returned = g.amount;
        refunded.push_back((g.voucher.clone(), g.amount));
        list.set(i, g);
        changed = true;
    }
    if !changed {
        return Ok(refunded);
    }
    save_guarantees(env, debt.id, &list);

    let token_addr: Address = env
        .storage()
        .instance()
        .get(&DataKey::Token)
        .ok_or(Error::NotInitialized)?;
    let token = TokenClient::new(env, &token_addr);
    let contract = env.current_contract_address();
    for i in 0..refunded.len() {
        let (voucher, amount) = refunded.get(i).ok_or(Error::NotInitialized)?;
        token.transfer(&contract, &voucher, &amount);
    }
    Ok(refunded)
}

fn apply_payment(env: &Env, debt: &mut Debt, kind: PaymentKind, amount: i128) -> Result<(), Error> {
    let now = env.ledger().timestamp();
    debt.balance = debt.balance.checked_sub(amount).ok_or(Error::Overpayment)?;
    debt.payments.push_back(Payment {
        kind,
        amount,
        at: now,
    });
    if debt.balance == 0 {
        debt.settled_at = now;
        debt.status = if now <= debt.due {
            DebtStatus::PaidOnTime
        } else {
            DebtStatus::PaidLate
        };
    }
    Ok(())
}

fn publish_settled_if_paid(env: &Env, debt: &Debt) {
    if matches!(debt.status, DebtStatus::PaidOnTime | DebtStatus::PaidLate) {
        DebtSettled {
            debt_id: debt.id,
            status: debt.status.clone(),
            settled_at: debt.settled_at,
        }
        .publish(env);
    }
}
