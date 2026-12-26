#![no_std]

//! Vouch — Layer 1: shared "pay later" debt book.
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

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// SEP-41 token (USDC SAC) used by `pay`. Instance storage.
    Token,
    /// Next debt id (starts at 1). Instance storage.
    NextDebtId,
    /// Debt record keyed by id. Persistent storage.
    Debt(u64),
    /// Ids of every debt where the address is seller or buyer. Persistent.
    PartyDebts(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DebtStatus {
    Pending,
    Accepted,
    Rejected,
    PaidOnTime,
    PaidLate,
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

#[contract]
pub struct Vouch;

#[contractimpl]
impl Vouch {
    /// Binds the contract to the token used for on-chain payments.
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::NextDebtId, &1u64);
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
        Ok(())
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
        DebtStatus::Rejected | DebtStatus::PaidOnTime | DebtStatus::PaidLate => Err(Error::Closed),
    }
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
