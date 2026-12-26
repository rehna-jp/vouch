#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events as _, Ledger as _, MockAuth,
        MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    Address, Env, Event as _, IntoVal, Symbol,
};

/// 1 USDC in Stellar's 7-decimal base units.
const USDC: i128 = 10_000_000;
const START: u64 = 1_800_000_000;
const DAY: u64 = 24 * 60 * 60;
const WEEK: u64 = 7 * DAY;
/// Grace period after `due` before a guarantee can be claimed.
const GRACE: u64 = 3 * DAY;

fn setup() -> (Env, Address, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);

    let token_admin = Address::generate(&env);
    let token_id = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let contract_id = env.register(Vouch, (token_id.clone(), GRACE));

    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);
    StellarAssetClient::new(&env, &token_id).mint(&buyer, &(1_000 * USDC));

    (env, contract_id, token_id, seller, buyer)
}

fn client<'a>(env: &'a Env, contract_id: &Address) -> VouchClient<'a> {
    VouchClient::new(env, contract_id)
}

/// A funded voucher address (500 USDC) and its token balance.
fn funded_voucher(env: &Env, token_id: &Address) -> Address {
    let voucher = Address::generate(env);
    StellarAssetClient::new(env, token_id).mint(&voucher, &(500 * USDC));
    voucher
}

// --- create_debt ------------------------------------------------------------

#[test]
fn create_debt_stores_public_record_and_history() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;

    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    assert_eq!(id, 1);

    let expected = DebtCreated {
        debt_id: 1,
        seller: seller.clone(),
        buyer: buyer.clone(),
        amount: 100 * USDC,
        due,
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let debt = c.get_debt(&id);
    assert_eq!(debt.id, 1);
    assert_eq!(debt.seller, seller);
    assert_eq!(debt.buyer, buyer);
    assert_eq!(debt.amount, 100 * USDC);
    assert_eq!(debt.balance, 100 * USDC);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.due, due);
    assert_eq!(debt.status, DebtStatus::Pending);
    assert_eq!(debt.created_at, START);
    assert_eq!(debt.accepted_at, 0);
    assert_eq!(debt.settled_at, 0);
    assert_eq!(debt.payments.len(), 0);

    // The seller's history has the debt immediately; the buyer's history
    // stays empty until the buyer accepts.
    let seller_history = c.get_history(&seller);
    assert_eq!(seller_history.len(), 1);
    assert_eq!(seller_history.get(0).unwrap().id, 1);
    assert_eq!(c.get_history(&buyer).len(), 0);
    let stranger = Address::generate(&env);
    assert_eq!(c.get_history(&stranger).len(), 0);

    // Ids increment. A second buyer also has no history until acceptance.
    let buyer2 = Address::generate(&env);
    let id2 = c.create_debt(&seller, &buyer2, &(5 * USDC), &(due + WEEK));
    assert_eq!(id2, 2);
    assert_eq!(c.get_history(&buyer2).len(), 0);
    let seller_history = c.get_history(&seller);
    assert_eq!(seller_history.len(), 2);
    assert_eq!(seller_history.get(0).unwrap().id, 1);
    assert_eq!(seller_history.get(1).unwrap().id, 2);

    // Accepting puts the debt in that buyer's history.
    c.accept(&id, &buyer);
    let buyer_history = c.get_history(&buyer);
    assert_eq!(buyer_history.len(), 1);
    assert_eq!(buyer_history.get(0).unwrap().id, 1);
    assert_eq!(c.get_history(&buyer2).len(), 0);

    // Rejecting does not put a debt in the buyer's history.
    c.reject(&id2, &buyer2);
    assert_eq!(c.get_history(&buyer2).len(), 0);
    let seller_history = c.get_history(&seller);
    assert_eq!(seller_history.len(), 2);
    assert_eq!(seller_history.get(1).unwrap().status, DebtStatus::Rejected);
}

#[test]
fn buyer_history_gets_debts_only_on_accept() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;

    let rejected_id = c.create_debt(&seller, &buyer, &(10 * USDC), &due);
    assert_eq!(c.get_history(&buyer).len(), 0);
    c.reject(&rejected_id, &buyer);
    assert_eq!(c.get_history(&buyer).len(), 0);

    let accepted_id = c.create_debt(&seller, &buyer, &(20 * USDC), &due);
    assert_eq!(c.get_history(&buyer).len(), 0);
    c.accept(&accepted_id, &buyer);
    // Accepted debt is added exactly once, even after later payments.
    c.pay(&accepted_id, &buyer, &(5 * USDC));
    c.pay(&accepted_id, &buyer, &(15 * USDC));

    let history = c.get_history(&buyer);
    assert_eq!(history.len(), 1);
    assert_eq!(history.get(0).unwrap().id, accepted_id);
    assert_eq!(history.get(0).unwrap().status, DebtStatus::PaidOnTime);
    // The seller still sees both debts.
    assert_eq!(c.get_history(&seller).len(), 2);
}

#[test]
fn create_debt_rejects_bad_input() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;

    assert_eq!(
        c.try_create_debt(&seller, &buyer, &0, &due),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_create_debt(&seller, &buyer, &-1, &due),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_create_debt(&seller, &buyer, &USDC, &START),
        Err(Ok(Error::InvalidDue))
    );
    assert_eq!(
        c.try_create_debt(&seller, &buyer, &USDC, &(START - 1)),
        Err(Ok(Error::InvalidDue))
    );
    assert_eq!(
        c.try_create_debt(&seller, &seller, &USDC, &due),
        Err(Ok(Error::SameParty))
    );

    // Nothing was stored and the id counter did not move.
    assert_eq!(c.try_get_debt(&1), Err(Ok(Error::DebtNotFound)));
    assert_eq!(c.try_is_overdue(&1), Err(Ok(Error::DebtNotFound)));
    assert_eq!(c.get_history(&seller).len(), 0);
    assert_eq!(c.get_history(&buyer).len(), 0);

    let id = c.create_debt(&seller, &buyer, &USDC, &due);
    assert_eq!(id, 1);
}

// --- accept / reject --------------------------------------------------------

#[test]
fn accept_sets_status_and_rejects_wrong_party_or_repeat() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);

    // Seller cannot accept on the buyer's behalf.
    assert_eq!(c.try_accept(&id, &seller), Err(Ok(Error::Unauthorized)));
    let stranger = Address::generate(&env);
    assert_eq!(c.try_accept(&id, &stranger), Err(Ok(Error::Unauthorized)));
    assert_eq!(c.get_debt(&id).status, DebtStatus::Pending);

    env.ledger().set_timestamp(START + 3_600);
    c.accept(&id, &buyer);

    let expected = DebtAccepted {
        debt_id: id,
        buyer: buyer.clone(),
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(debt.accepted_at, START + 3_600);

    // No longer pending: accepting or rejecting again fails.
    assert_eq!(c.try_accept(&id, &buyer), Err(Ok(Error::NotPending)));
    assert_eq!(c.try_reject(&id, &buyer), Err(Ok(Error::NotPending)));
}

#[test]
fn reject_closes_pending_debt() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);

    // Seller cannot reject on the buyer's behalf.
    assert_eq!(c.try_reject(&id, &seller), Err(Ok(Error::Unauthorized)));

    c.reject(&id, &buyer);
    let expected = DebtRejected {
        debt_id: id,
        buyer: buyer.clone(),
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Rejected);
    assert_eq!(debt.balance, 100 * USDC);

    // Closed: no later accept, reject, pay or cash operations.
    env.ledger().set_timestamp(due + WEEK);
    assert_eq!(c.try_accept(&id, &buyer), Err(Ok(Error::NotPending)));
    assert_eq!(c.try_reject(&id, &buyer), Err(Ok(Error::NotPending)));
    assert_eq!(c.try_pay(&id, &buyer, &USDC), Err(Ok(Error::Closed)));
    assert_eq!(
        c.try_record_cash(&id, &buyer, &USDC),
        Err(Ok(Error::Closed))
    );
    assert_eq!(c.try_confirm_cash(&id, &seller), Err(Ok(Error::Closed)));
    assert!(!c.is_overdue(&id));
}

// --- pay --------------------------------------------------------------------

#[test]
fn pay_in_parts_moves_usdc_and_settles_on_time() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    let buyer_start = token.balance(&buyer);
    let seller_start = token.balance(&seller);

    // Pending debt cannot be paid.
    assert_eq!(c.try_pay(&id, &buyer, &USDC), Err(Ok(Error::NotAccepted)));

    c.accept(&id, &buyer);
    env.ledger().set_timestamp(START + 86_400);
    c.pay(&id, &buyer, &(40 * USDC));

    let expected = PaymentMade {
        debt_id: id,
        buyer: buyer.clone(),
        amount: 40 * USDC,
        remaining: 60 * USDC,
    };
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );
    assert_eq!(token.balance(&buyer), buyer_start - 40 * USDC);
    assert_eq!(token.balance(&seller), seller_start + 40 * USDC);

    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 60 * USDC);
    assert_eq!(debt.amount, 100 * USDC);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(debt.settled_at, 0);
    assert_eq!(debt.payments.len(), 1);
    assert_eq!(
        debt.payments.get(0).unwrap(),
        Payment {
            kind: PaymentKind::OnChain,
            amount: 40 * USDC,
            at: START + 86_400,
        }
    );

    // Paying the rest exactly at the due time is still on time.
    env.ledger().set_timestamp(due);
    c.pay(&id, &buyer, &(60 * USDC));
    let expected_events = std::vec![
        PaymentMade {
            debt_id: id,
            buyer: buyer.clone(),
            amount: 60 * USDC,
            remaining: 0,
        }
        .to_xdr(&env, &contract_id),
        DebtSettled {
            debt_id: id,
            status: DebtStatus::PaidOnTime,
            settled_at: due,
        }
        .to_xdr(&env, &contract_id),
    ];
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        expected_events
    );

    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidOnTime);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.settled_at, due);
    assert_eq!(debt.payments.len(), 2);
    assert_eq!(token.balance(&buyer), buyer_start - 100 * USDC);
    assert_eq!(token.balance(&seller), seller_start + 100 * USDC);
    assert!(!c.is_overdue(&id));

    // Closed afterwards.
    assert_eq!(c.try_pay(&id, &buyer, &1), Err(Ok(Error::Closed)));
    assert_eq!(c.try_record_cash(&id, &buyer, &1), Err(Ok(Error::Closed)));
    assert_eq!(c.try_confirm_cash(&id, &seller), Err(Ok(Error::Closed)));
}

#[test]
fn overdue_is_computed_and_late_payment_closes_as_paid_late() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    // A pending debt is never overdue, even after its due date passes.
    let pending_due = START + WEEK;
    let pending_id = c.create_debt(&seller, &buyer, &(10 * USDC), &pending_due);

    c.accept(&id, &buyer);
    assert!(!c.is_overdue(&id));
    c.pay(&id, &buyer, &(30 * USDC));

    // Exactly at due is not overdue; one second later it is.
    env.ledger().set_timestamp(due);
    assert!(!c.is_overdue(&id));
    env.ledger().set_timestamp(due + 1);
    assert!(c.is_overdue(&id));
    assert!(!c.is_overdue(&pending_id));

    c.pay(&id, &buyer, &(70 * USDC));
    let expected_events = std::vec![
        PaymentMade {
            debt_id: id,
            buyer: buyer.clone(),
            amount: 70 * USDC,
            remaining: 0,
        }
        .to_xdr(&env, &contract_id),
        DebtSettled {
            debt_id: id,
            status: DebtStatus::PaidLate,
            settled_at: due + 1,
        }
        .to_xdr(&env, &contract_id),
    ];
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        expected_events
    );

    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidLate);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.settled_at, due + 1);
    assert!(!c.is_overdue(&id));
}

#[test]
fn pay_rejects_bad_amounts_wrong_parties_and_overpayment() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);

    let stranger = Address::generate(&env);
    let buyer_start = token.balance(&buyer);
    let seller_start = token.balance(&seller);

    // Only the buyer can pay, and only with the buyer's address.
    assert_eq!(c.try_pay(&id, &seller, &USDC), Err(Ok(Error::Unauthorized)));
    assert_eq!(
        c.try_pay(&id, &stranger, &USDC),
        Err(Ok(Error::Unauthorized))
    );

    // Zero and negative amounts.
    assert_eq!(c.try_pay(&id, &buyer, &0), Err(Ok(Error::InvalidAmount)));
    assert_eq!(
        c.try_pay(&id, &buyer, &-USDC),
        Err(Ok(Error::InvalidAmount))
    );

    // One unit over the balance is rejected.
    assert_eq!(
        c.try_pay(&id, &buyer, &(100 * USDC + 1)),
        Err(Ok(Error::Overpayment))
    );
    assert_eq!(
        c.try_pay(&id, &buyer, &(i128::MAX)),
        Err(Ok(Error::Overpayment))
    );

    // Nothing moved and the debt is untouched.
    assert_eq!(token.balance(&buyer), buyer_start);
    assert_eq!(token.balance(&seller), seller_start);
    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 100 * USDC);
    assert_eq!(debt.payments.len(), 0);

    // Buyer without enough USDC: the token transfer aborts and state rolls back.
    let big_id = c.create_debt(&seller, &buyer, &(5_000 * USDC), &due);
    c.accept(&big_id, &buyer);
    let result = c.try_pay(&big_id, &buyer, &(5_000 * USDC));
    assert!(result.is_err());
    assert_eq!(c.get_debt(&big_id).balance, 5_000 * USDC);
    assert_eq!(c.get_debt(&big_id).payments.len(), 0);
    assert_eq!(token.balance(&buyer), buyer_start);
    assert_eq!(token.balance(&seller), seller_start);
}

// --- cash -------------------------------------------------------------------

#[test]
fn cash_counts_only_after_both_sides_confirm() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);

    // Unaccepted debt cannot take cash records.
    assert_eq!(
        c.try_record_cash(&id, &buyer, &USDC),
        Err(Ok(Error::NotAccepted))
    );
    c.accept(&id, &buyer);

    // Seller cannot record cash as the buyer.
    assert_eq!(
        c.try_record_cash(&id, &seller, &USDC),
        Err(Ok(Error::Unauthorized))
    );

    env.ledger().set_timestamp(START + 100);
    c.record_cash(&id, &buyer, &(40 * USDC));
    let expected = CashRecorded {
        debt_id: id,
        buyer: buyer.clone(),
        amount: 40 * USDC,
        pending_cash: 40 * USDC,
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    // Buyer's word alone does not reduce the debt or move tokens.
    let debt = c.get_debt(&id);
    assert_eq!(debt.pending_cash, 40 * USDC);
    assert_eq!(debt.balance, 100 * USDC);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(debt.payments.len(), 0);
    assert_eq!(token.balance(&buyer), 1_000 * USDC);
    assert_eq!(token.balance(&seller), 0);

    // Buyer cannot confirm their own cash; only the seller can.
    assert_eq!(
        c.try_confirm_cash(&id, &buyer),
        Err(Ok(Error::Unauthorized))
    );

    env.ledger().set_timestamp(START + 200);
    c.confirm_cash(&id, &seller);
    let expected = CashConfirmed {
        debt_id: id,
        seller: seller.clone(),
        amount: 40 * USDC,
        remaining: 60 * USDC,
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 60 * USDC);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(debt.payments.len(), 1);
    assert_eq!(
        debt.payments.get(0).unwrap(),
        Payment {
            kind: PaymentKind::Cash,
            amount: 40 * USDC,
            at: START + 200,
        }
    );
    // Cash never touches the token balance.
    assert_eq!(token.balance(&buyer), 1_000 * USDC);
    assert_eq!(token.balance(&seller), 0);

    // Nothing pending: confirming again fails.
    assert_eq!(
        c.try_confirm_cash(&id, &seller),
        Err(Ok(Error::NoPendingCash))
    );

    // Buyer records the rest in two parts; one confirmation settles the debt.
    c.record_cash(&id, &buyer, &(20 * USDC));
    c.record_cash(&id, &buyer, &(40 * USDC));
    assert_eq!(c.get_debt(&id).pending_cash, 60 * USDC);

    env.ledger().set_timestamp(START + 300);
    c.confirm_cash(&id, &seller);
    let expected_events = std::vec![
        CashConfirmed {
            debt_id: id,
            seller: seller.clone(),
            amount: 60 * USDC,
            remaining: 0,
        }
        .to_xdr(&env, &contract_id),
        DebtSettled {
            debt_id: id,
            status: DebtStatus::PaidOnTime,
            settled_at: START + 300,
        }
        .to_xdr(&env, &contract_id),
    ];
    assert_eq!(env.events().all(), expected_events);

    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidOnTime);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.settled_at, START + 300);
    // Each confirmation records one Cash payment (40, then 60).
    assert_eq!(debt.payments.len(), 2);
    assert_eq!(debt.payments.get(0).unwrap().amount, 40 * USDC);
    assert_eq!(debt.payments.get(1).unwrap().amount, 60 * USDC);
    assert_eq!(debt.payments.get(1).unwrap().at, START + 300);
}

#[test]
fn record_cash_rejects_bad_amounts_and_overpayment() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);

    assert_eq!(
        c.try_record_cash(&id, &buyer, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_record_cash(&id, &buyer, &-USDC),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_record_cash(&id, &buyer, &(100 * USDC + 1)),
        Err(Ok(Error::Overpayment))
    );

    // Cumulative pending cash cannot exceed the balance.
    c.record_cash(&id, &buyer, &(80 * USDC));
    assert_eq!(
        c.try_record_cash(&id, &buyer, &(21 * USDC)),
        Err(Ok(Error::Overpayment))
    );
    assert_eq!(c.get_debt(&id).pending_cash, 80 * USDC);
    c.record_cash(&id, &buyer, &(20 * USDC));
    assert_eq!(c.get_debt(&id).pending_cash, 100 * USDC);
    assert_eq!(
        c.try_record_cash(&id, &buyer, &1),
        Err(Ok(Error::Overpayment))
    );

    // Confirming everything settles the debt as paid on time, and the two
    // recorded cash amounts become one confirmed Cash payment of 100.
    c.confirm_cash(&id, &seller);
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidOnTime);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.payments.len(), 1);
    assert_eq!(debt.payments.get(0).unwrap().amount, 100 * USDC);
    assert_eq!(debt.payments.get(0).unwrap().kind, PaymentKind::Cash);

    // Extreme values use checked arithmetic rather than wrapping.
    let big = i128::MAX;
    let big_id = c.create_debt(&seller, &buyer, &big, &due);
    c.accept(&big_id, &buyer);
    c.record_cash(&big_id, &buyer, &big);
    assert_eq!(
        c.try_record_cash(&big_id, &buyer, &1),
        Err(Ok(Error::Overpayment))
    );
    assert_eq!(c.get_debt(&big_id).pending_cash, big);
}

#[test]
fn onchain_payment_cannot_collide_with_pending_cash() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);

    // Buyer says they paid 60 in cash; it is still pending.
    c.record_cash(&id, &buyer, &(60 * USDC));

    // On-chain payment cannot eat into what is reserved for pending cash.
    assert_eq!(
        c.try_pay(&id, &buyer, &(41 * USDC)),
        Err(Ok(Error::Overpayment))
    );
    assert_eq!(token.balance(&seller), 0);

    // Paying the unreserved 40 works; 60 stays reserved for the cash claim.
    c.pay(&id, &buyer, &(40 * USDC));
    assert_eq!(token.balance(&seller), 40 * USDC);
    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 60 * USDC);
    assert_eq!(debt.pending_cash, 60 * USDC);
    assert_eq!(c.try_pay(&id, &buyer, &1), Err(Ok(Error::Overpayment)));

    // Seller confirms the cash; the debt settles with only 40 USDC moved.
    c.confirm_cash(&id, &seller);
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidOnTime);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(token.balance(&seller), 40 * USDC);
    assert_eq!(token.balance(&buyer), 960 * USDC);
    assert_eq!(debt.payments.len(), 2);
    assert_eq!(debt.payments.get(0).unwrap().kind, PaymentKind::OnChain);
    assert_eq!(debt.payments.get(1).unwrap().kind, PaymentKind::Cash);
}

#[test]
fn cancel_cash_lets_buyer_withdraw_unconfirmed_cash() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;

    // A pending debt cannot take or cancel cash records.
    let pending_id = c.create_debt(&seller, &buyer, &(10 * USDC), &due);
    assert_eq!(
        c.try_cancel_cash(&pending_id, &buyer),
        Err(Ok(Error::NotAccepted))
    );
    c.accept(&pending_id, &buyer);
    assert_eq!(
        c.try_cancel_cash(&pending_id, &buyer),
        Err(Ok(Error::NoPendingCash))
    );

    // Recording then cancelling returns pending cash to zero.
    c.record_cash(&pending_id, &buyer, &(4 * USDC));
    assert_eq!(c.get_debt(&pending_id).pending_cash, 4 * USDC);
    // Seller cannot cancel the buyer's record (seller rejects it instead).
    assert_eq!(
        c.try_cancel_cash(&pending_id, &seller),
        Err(Ok(Error::Unauthorized))
    );
    c.cancel_cash(&pending_id, &buyer);
    let expected = CashCancelled {
        debt_id: pending_id,
        buyer: buyer.clone(),
        amount: 4 * USDC,
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let debt = c.get_debt(&pending_id);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.balance, 10 * USDC);
    assert_eq!(debt.payments.len(), 0);
    assert_eq!(debt.status, DebtStatus::Accepted);
    // Cancelling moves no tokens, and the seller has nothing to confirm.
    assert_eq!(token.balance(&buyer), 1_000 * USDC);
    assert_eq!(token.balance(&seller), 0);
    assert_eq!(
        c.try_confirm_cash(&pending_id, &seller),
        Err(Ok(Error::NoPendingCash))
    );

    // With the reservation gone, the buyer can pay the whole balance on-chain.
    c.pay(&pending_id, &buyer, &(10 * USDC));
    assert_eq!(token.balance(&seller), 10 * USDC);
    assert_eq!(c.get_debt(&pending_id).status, DebtStatus::PaidOnTime);
    // A closed debt cannot cancel cash.
    assert_eq!(
        c.try_cancel_cash(&pending_id, &buyer),
        Err(Ok(Error::Closed))
    );
}

#[test]
fn reject_cash_lets_seller_reject_unconfirmed_cash() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;

    // A pending debt has no accepted cash to reject.
    let pending_id = c.create_debt(&seller, &buyer, &(10 * USDC), &due);
    assert_eq!(
        c.try_reject_cash(&pending_id, &seller),
        Err(Ok(Error::NotAccepted))
    );
    c.accept(&pending_id, &buyer);
    assert_eq!(
        c.try_reject_cash(&pending_id, &seller),
        Err(Ok(Error::NoPendingCash))
    );

    c.record_cash(&pending_id, &buyer, &(6 * USDC));
    // Buyer cannot reject the seller's side of the confirmation.
    assert_eq!(
        c.try_reject_cash(&pending_id, &buyer),
        Err(Ok(Error::Unauthorized))
    );
    // Buyer cannot cancel and then expect a rejection to succeed.
    c.cancel_cash(&pending_id, &buyer);
    assert_eq!(
        c.try_reject_cash(&pending_id, &seller),
        Err(Ok(Error::NoPendingCash))
    );

    // Seller rejection clears pending cash, leaves balance untouched.
    c.record_cash(&pending_id, &buyer, &(6 * USDC));
    c.reject_cash(&pending_id, &seller);
    let expected = CashRejected {
        debt_id: pending_id,
        seller: seller.clone(),
        amount: 6 * USDC,
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let debt = c.get_debt(&pending_id);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.balance, 10 * USDC);
    assert_eq!(debt.payments.len(), 0);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(token.balance(&buyer), 1_000 * USDC);
    assert_eq!(token.balance(&seller), 0);
    assert_eq!(
        c.try_confirm_cash(&pending_id, &seller),
        Err(Ok(Error::NoPendingCash))
    );

    // Freed from the reservation, the buyer pays the full balance on-chain.
    c.pay(&pending_id, &buyer, &(10 * USDC));
    assert_eq!(token.balance(&seller), 10 * USDC);
    assert_eq!(c.get_debt(&pending_id).status, DebtStatus::PaidOnTime);
    assert_eq!(
        c.try_reject_cash(&pending_id, &seller),
        Err(Ok(Error::Closed))
    );
}

#[test]
fn cash_confirmed_after_due_is_paid_late() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);

    // Recorded before due, confirmed after due: confirmation time decides.
    env.ledger().set_timestamp(due - 10);
    c.record_cash(&id, &buyer, &(100 * USDC));
    env.ledger().set_timestamp(due + 60);
    assert!(c.is_overdue(&id));

    c.confirm_cash(&id, &seller);
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidLate);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.settled_at, due + 60);
    assert!(!c.is_overdue(&id));
}

// --- authorization ----------------------------------------------------------

#[test]
fn create_debt_auth_is_seller_bound_to_exact_args() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    assert_eq!(id, 1);

    assert_eq!(
        env.auths(),
        std::vec![(
            seller.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    contract_id.clone(),
                    Symbol::new(&env, "create_debt"),
                    (seller.clone(), buyer.clone(), 100 * USDC, due).into_val(&env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
}

#[test]
fn actions_fail_without_signatures_and_state_stays_unchanged() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;

    // create_debt needs the seller's signature.
    env.mock_auths(&[]);
    assert!(c
        .try_create_debt(&seller, &buyer, &(100 * USDC), &due)
        .is_err());
    assert_eq!(c.try_get_debt(&1), Err(Ok(Error::DebtNotFound)));

    // Set up a pending debt and an accepted debt with auth mocked.
    env.mock_all_auths();
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);

    env.mock_auths(&[]);
    assert!(c.try_accept(&id, &buyer).is_err());
    assert!(c.try_reject(&id, &buyer).is_err());
    assert_eq!(c.get_debt(&id).status, DebtStatus::Pending);

    env.mock_all_auths();
    c.accept(&id, &buyer);

    env.mock_auths(&[]);
    assert!(c.try_pay(&id, &buyer, &USDC).is_err());
    assert!(c.try_record_cash(&id, &buyer, &USDC).is_err());
    let pending_id = {
        env.mock_all_auths();
        let id2 = c.create_debt(&seller, &buyer, &(50 * USDC), &due);
        c.accept(&id2, &buyer);
        c.record_cash(&id2, &buyer, &(10 * USDC));
        env.mock_auths(&[]);
        id2
    };
    assert!(c.try_confirm_cash(&pending_id, &seller).is_err());
    assert!(c.try_cancel_cash(&pending_id, &buyer).is_err());
    assert!(c.try_reject_cash(&pending_id, &seller).is_err());

    // No tokens moved and no state changed from the unsigned attempts.
    assert_eq!(token.balance(&seller), 0);
    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 100 * USDC);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.payments.len(), 0);
    let cash_debt = c.get_debt(&pending_id);
    assert_eq!(cash_debt.balance, 50 * USDC);
    assert_eq!(cash_debt.pending_cash, 10 * USDC);
}

#[test]
fn accept_and_confirm_only_authorize_the_given_invocation() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);

    // A buyer signature for accept does not authorize reject or other args.
    env.mock_auths(&[MockAuth {
        address: &buyer,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "accept",
            args: (id, buyer.clone()).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(c.try_reject(&id, &buyer).is_err());
    c.accept(&id, &buyer);
    assert_eq!(c.get_debt(&id).status, DebtStatus::Accepted);

    // Buyer's signature for record_cash is accepted exactly once for that call.
    env.mock_auths(&[MockAuth {
        address: &buyer,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "record_cash",
            args: (id, buyer.clone(), 25 * USDC).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(c.try_record_cash(&id, &buyer, &(30 * USDC)).is_err());
    c.record_cash(&id, &buyer, &(25 * USDC));

    // Seller authorizes confirm_cash on the exact debt.
    env.mock_auths(&[MockAuth {
        address: &seller,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "confirm_cash",
            args: (id, seller.clone()).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    c.confirm_cash(&id, &seller);

    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 75 * USDC);
    assert_eq!(debt.payments.len(), 1);
    assert_eq!(debt.payments.get(0).unwrap().kind, PaymentKind::Cash);
}

#[test]
fn pay_authorizes_the_nested_token_transfer() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);

    // Without buyer auth, pay fails.
    env.mock_auths(&[]);
    assert!(c.try_pay(&id, &buyer, &(30 * USDC)).is_err());
    assert_eq!(token.balance(&seller), 0);

    // A buyer auth for pay with the nested token transfer succeeds.
    env.mock_auths(&[MockAuth {
        address: &buyer,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "pay",
            args: (id, buyer.clone(), 30 * USDC).into_val(&env),
            sub_invokes: &[MockAuthInvoke {
                contract: &token_id,
                fn_name: "transfer",
                args: (buyer.clone(), seller.clone(), 30 * USDC).into_val(&env),
                sub_invokes: &[],
            }],
        },
    }]);
    c.pay(&id, &buyer, &(30 * USDC));
    assert_eq!(c.get_debt(&id).balance, 70 * USDC);
    assert_eq!(token.balance(&seller), 30 * USDC);

    // Buyer auth for pay alone (no nested token transfer) is not enough.
    env.mock_auths(&[MockAuth {
        address: &buyer,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "pay",
            args: (id, buyer.clone(), 20 * USDC).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(c.try_pay(&id, &buyer, &(20 * USDC)).is_err());
    assert_eq!(c.get_debt(&id).balance, 70 * USDC);
    assert_eq!(token.balance(&seller), 30 * USDC);
}

// --- Layer 2: vouch / claim -------------------------------------------------

#[test]
fn vouch_locks_usdc_and_validates() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let voucher = funded_voucher(&env, &token_id);
    let other_voucher = funded_voucher(&env, &token_id);
    let due = START + WEEK;

    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    // Pending debt cannot be vouched.
    assert_eq!(
        c.try_vouch(&id, &voucher, &(40 * USDC)),
        Err(Ok(Error::NotAccepted))
    );
    assert_eq!(c.try_get_guarantee(&id), Err(Ok(Error::NoGuarantee)));
    c.accept(&id, &buyer);

    // Bad amounts, unknown debt and over-owing are rejected.
    assert_eq!(
        c.try_vouch(&id, &voucher, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_vouch(&id, &voucher, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_vouch(&id, &voucher, &(101 * USDC)),
        Err(Ok(Error::VouchExceedsOwed))
    );
    assert_eq!(
        c.try_vouch(&999, &voucher, &USDC),
        Err(Ok(Error::DebtNotFound))
    );
    assert_eq!(token.balance(&voucher), 500 * USDC);
    assert_eq!(token.balance(&contract_id), 0);

    // Locking USDC moves it from the voucher to the contract.
    c.vouch(&id, &voucher, &(60 * USDC));
    let expected = Vouched {
        debt_id: id,
        voucher: voucher.clone(),
        amount: 60 * USDC,
    };
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let guarantee = c.get_guarantee(&id);
    assert_eq!(guarantee.debt_id, id);
    assert_eq!(guarantee.voucher, voucher);
    assert_eq!(guarantee.amount, 60 * USDC);
    assert_eq!(guarantee.status, GuaranteeStatus::Active);
    assert_eq!(guarantee.locked_at, START);
    assert_eq!(token.balance(&voucher), 440 * USDC);
    assert_eq!(token.balance(&contract_id), 60 * USDC);

    // One guarantee per debt.
    assert_eq!(
        c.try_vouch(&id, &other_voucher, &(10 * USDC)),
        Err(Ok(Error::AlreadyVouched))
    );
    assert_eq!(
        c.try_vouch(&id, &voucher, &(10 * USDC)),
        Err(Ok(Error::AlreadyVouched))
    );
    assert_eq!(token.balance(&other_voucher), 500 * USDC);

    // Paying the debt in full returns the guarantee in full to the voucher.
    c.pay(&id, &buyer, &(100 * USDC));
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![
            PaymentMade {
                debt_id: id,
                buyer: buyer.clone(),
                amount: 100 * USDC,
                remaining: 0,
            }
            .to_xdr(&env, &contract_id),
            DebtSettled {
                debt_id: id,
                status: DebtStatus::PaidOnTime,
                settled_at: START,
            }
            .to_xdr(&env, &contract_id),
            GuaranteeRefunded {
                debt_id: id,
                voucher: voucher.clone(),
                amount: 60 * USDC,
            }
            .to_xdr(&env, &contract_id),
        ]
    );
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidOnTime);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.guarantee_claimed, false);
    assert_eq!(debt.guarantee_claimed_amount, 0);
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Refunded);
    assert_eq!(token.balance(&voucher), 500 * USDC);
    assert_eq!(token.balance(&contract_id), 0);
    assert_eq!(token.balance(&seller), 100 * USDC);
    assert_eq!(token.balance(&buyer), 900 * USDC);

    // A paid debt is closed: no more vouching or claiming.
    assert_eq!(
        c.try_vouch(&id, &other_voucher, &USDC),
        Err(Ok(Error::Closed))
    );
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::Closed)));
}

#[test]
fn confirmed_cash_and_partial_payments_refund_guarantee_only_when_paid_in_full() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let voucher = funded_voucher(&env, &token_id);
    let due = START + WEEK;

    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);
    c.vouch(&id, &voucher, &(40 * USDC));
    assert_eq!(token.balance(&voucher), 460 * USDC);
    assert_eq!(token.balance(&contract_id), 40 * USDC);

    // Partial on-chain payment does not release the guarantee.
    c.pay(&id, &buyer, &(30 * USDC));
    assert_eq!(c.get_debt(&id).balance, 70 * USDC);
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Active);
    assert_eq!(token.balance(&voucher), 460 * USDC);
    assert_eq!(token.balance(&contract_id), 40 * USDC);

    // Partial confirmed cash does not release the guarantee either.
    c.record_cash(&id, &buyer, &(20 * USDC));
    c.confirm_cash(&id, &seller);
    let events = env.events().all().filter_by_contract(&contract_id);
    assert_eq!(events.events().len(), 1);
    assert_eq!(
        events.events()[0],
        CashConfirmed {
            debt_id: id,
            seller: seller.clone(),
            amount: 20 * USDC,
            remaining: 50 * USDC,
        }
        .to_xdr(&env, &contract_id)
    );
    assert_eq!(c.get_debt(&id).balance, 50 * USDC);
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Active);
    assert_eq!(token.balance(&voucher), 460 * USDC);
    assert_eq!(token.balance(&contract_id), 40 * USDC);

    // Confirmed cash that settles the debt releases the guarantee in full.
    c.record_cash(&id, &buyer, &(50 * USDC));
    c.confirm_cash(&id, &seller);
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![
            CashConfirmed {
                debt_id: id,
                seller: seller.clone(),
                amount: 50 * USDC,
                remaining: 0,
            }
            .to_xdr(&env, &contract_id),
            DebtSettled {
                debt_id: id,
                status: DebtStatus::PaidOnTime,
                settled_at: START,
            }
            .to_xdr(&env, &contract_id),
            GuaranteeRefunded {
                debt_id: id,
                voucher: voucher.clone(),
                amount: 40 * USDC,
            }
            .to_xdr(&env, &contract_id),
        ]
    );
    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.status, DebtStatus::PaidOnTime);
    assert_eq!(debt.payments.len(), 3);
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Refunded);
    assert_eq!(token.balance(&voucher), 500 * USDC);
    assert_eq!(token.balance(&contract_id), 0);
    // Only the on-chain part moved tokens; cash was settled outside the contract.
    assert_eq!(token.balance(&seller), 30 * USDC);
    assert_eq!(token.balance(&buyer), 970 * USDC);
}

#[test]
fn claim_requires_grace_period_and_right_party() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let voucher = funded_voucher(&env, &token_id);
    let due = START + WEEK;
    let claimable_at = due + GRACE;

    // A pending debt cannot be claimed.
    let pending_id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    assert_eq!(
        c.try_claim(&pending_id, &seller),
        Err(Ok(Error::NotAccepted))
    );

    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);
    // An accepted debt without a guarantee cannot be claimed.
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::NoGuarantee)));

    c.vouch(&id, &voucher, &(100 * USDC));
    assert_eq!(token.balance(&voucher), 400 * USDC);
    assert_eq!(token.balance(&contract_id), 100 * USDC);

    // Only the seller can claim.
    assert_eq!(c.try_claim(&id, &buyer), Err(Ok(Error::Unauthorized)));
    let stranger = Address::generate(&env);
    assert_eq!(c.try_claim(&id, &stranger), Err(Ok(Error::Unauthorized)));

    // At due and at due + grace it is still too early.
    env.ledger().set_timestamp(due);
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::NotClaimable)));
    env.ledger().set_timestamp(claimable_at);
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::NotClaimable)));

    // Nothing moved before the claim window.
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(debt.balance, 100 * USDC);
    assert_eq!(debt.guarantee_claimed, false);
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Active);
    assert_eq!(token.balance(&seller), 0);
    assert_eq!(token.balance(&voucher), 400 * USDC);
    assert_eq!(token.balance(&contract_id), 100 * USDC);

    // One second past due + grace a claim works, but it needs the seller's auth.
    let now = claimable_at + 1;
    env.ledger().set_timestamp(now);
    env.mock_auths(&[]);
    assert!(c.try_claim(&id, &seller).is_err());
    assert_eq!(token.balance(&seller), 0);
    assert_eq!(c.get_debt(&id).balance, 100 * USDC);

    env.mock_all_auths();
    c.claim(&id, &seller);
    assert_eq!(token.balance(&seller), 100 * USDC);
    assert_eq!(token.balance(&voucher), 400 * USDC);
    assert_eq!(token.balance(&contract_id), 0);

    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Claimed);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.settled_at, now);
    assert_eq!(debt.guarantee_claimed, true);
    assert_eq!(debt.guarantee_claimed_amount, 100 * USDC);
    assert_eq!(debt.payments.len(), 0);
    assert!(!c.is_overdue(&id));
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Claimed);
}

#[test]
fn claim_ignores_pending_cash_that_covers_the_whole_balance() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let voucher = funded_voucher(&env, &token_id);
    let due = START + WEEK;

    let id = c.create_debt(&seller, &buyer, &(50 * USDC), &due);
    c.accept(&id, &buyer);
    c.vouch(&id, &voucher, &(50 * USDC));
    // The buyer records cash for the whole balance before the due date, but
    // the seller never confirms it.
    c.record_cash(&id, &buyer, &(50 * USDC));
    let debt = c.get_debt(&id);
    assert_eq!(debt.pending_cash, 50 * USDC);
    assert_eq!(debt.balance, 50 * USDC);

    let now = due + GRACE + 1;
    env.ledger().set_timestamp(now);
    c.claim(&id, &seller);

    let expected = GuaranteeClaimed {
        debt_id: id,
        seller: seller.clone(),
        voucher: voucher.clone(),
        paid_to_seller: 50 * USDC,
        returned_to_voucher: 0,
        pending_cash_cleared: 50 * USDC,
        remaining_balance: 0,
    };
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Claimed);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.settled_at, now);
    assert_eq!(debt.guarantee_claimed, true);
    assert_eq!(debt.guarantee_claimed_amount, 50 * USDC);
    // Unconfirmed cash was wiped, not recorded as a payment.
    assert_eq!(debt.payments.len(), 0);
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Claimed);
    assert_eq!(token.balance(&seller), 50 * USDC);
    assert_eq!(token.balance(&voucher), 450 * USDC);
    assert_eq!(token.balance(&contract_id), 0);

    // The cleared cash can never be confirmed or cancelled afterwards.
    assert_eq!(c.try_confirm_cash(&id, &seller), Err(Ok(Error::Closed)));
    assert_eq!(c.try_cancel_cash(&id, &buyer), Err(Ok(Error::Closed)));
    assert_eq!(c.try_reject_cash(&id, &seller), Err(Ok(Error::Closed)));
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::AlreadyClaimed)));
}

#[test]
fn claim_uses_partial_payment_balance_and_clears_pending_cash() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let voucher = funded_voucher(&env, &token_id);
    let due = START + WEEK;

    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);
    c.vouch(&id, &voucher, &(80 * USDC));
    // Buyer pays 30 on-chain, then records 20 cash the seller never confirms.
    c.pay(&id, &buyer, &(30 * USDC));
    c.record_cash(&id, &buyer, &(20 * USDC));
    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 70 * USDC);
    assert_eq!(debt.pending_cash, 20 * USDC);
    assert_eq!(token.balance(&voucher), 420 * USDC);
    assert_eq!(token.balance(&contract_id), 80 * USDC);

    let now = due + GRACE + 1;
    env.ledger().set_timestamp(now);
    c.claim(&id, &seller);
    let expected = GuaranteeClaimed {
        debt_id: id,
        seller: seller.clone(),
        voucher: voucher.clone(),
        paid_to_seller: 70 * USDC,
        returned_to_voucher: 10 * USDC,
        pending_cash_cleared: 20 * USDC,
        remaining_balance: 0,
    };
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![expected.to_xdr(&env, &contract_id)]
    );

    // Payout is the smaller of guarantee (80) and balance (70): 70 to the
    // seller, 10 back to the voucher. Pending cash does not reduce the payout.
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Claimed);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.settled_at, now);
    assert_eq!(debt.guarantee_claimed, true);
    assert_eq!(debt.guarantee_claimed_amount, 70 * USDC);
    assert_eq!(debt.payments.len(), 1);
    assert_eq!(debt.payments.get(0).unwrap().kind, PaymentKind::OnChain);
    assert_eq!(debt.payments.get(0).unwrap().amount, 30 * USDC);
    assert_eq!(debt.payments.get(0).unwrap().at, START);
    assert!(!c.is_overdue(&id));

    let guarantee = c.get_guarantee(&id);
    assert_eq!(guarantee.status, GuaranteeStatus::Claimed);
    assert_eq!(guarantee.amount, 80 * USDC);
    assert_eq!(token.balance(&seller), 100 * USDC);
    assert_eq!(token.balance(&voucher), 430 * USDC);
    assert_eq!(token.balance(&contract_id), 0);
    assert_eq!(token.balance(&buyer), 970 * USDC);

    // History shows the claim, not a buyer payment.
    let history = c.get_history(&buyer);
    assert_eq!(history.len(), 1);
    assert_eq!(history.get(0).unwrap().status, DebtStatus::Claimed);
    assert_eq!(history.get(0).unwrap().guarantee_claimed, true);

    // A claim happens once, and the debt is closed to every party action.
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::AlreadyClaimed)));
    assert_eq!(c.try_confirm_cash(&id, &seller), Err(Ok(Error::Closed)));
    assert_eq!(c.try_cancel_cash(&id, &buyer), Err(Ok(Error::Closed)));
    assert_eq!(c.try_pay(&id, &buyer, &USDC), Err(Ok(Error::Closed)));
    assert_eq!(
        c.try_record_cash(&id, &buyer, &USDC),
        Err(Ok(Error::Closed))
    );
    let other_voucher = funded_voucher(&env, &token_id);
    assert_eq!(
        c.try_vouch(&id, &other_voucher, &USDC),
        Err(Ok(Error::Closed))
    );
}

#[test]
fn claim_short_of_balance_leaves_debt_open_and_paid_late_later() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let voucher = funded_voucher(&env, &token_id);
    let due = START + WEEK;

    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);
    c.vouch(&id, &voucher, &(40 * USDC));
    c.record_cash(&id, &buyer, &(20 * USDC));

    let now = due + GRACE + 1;
    env.ledger().set_timestamp(now);
    c.claim(&id, &seller);
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![GuaranteeClaimed {
            debt_id: id,
            seller: seller.clone(),
            voucher: voucher.clone(),
            paid_to_seller: 40 * USDC,
            returned_to_voucher: 0,
            pending_cash_cleared: 20 * USDC,
            remaining_balance: 60 * USDC,
        }
        .to_xdr(&env, &contract_id)]
    );

    // Guarantee (40) is smaller than the balance (100).
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(debt.balance, 60 * USDC);
    assert_eq!(debt.pending_cash, 0);
    assert_eq!(debt.settled_at, 0);
    assert_eq!(debt.guarantee_claimed, true);
    assert_eq!(debt.guarantee_claimed_amount, 40 * USDC);
    assert_eq!(debt.payments.len(), 0);
    assert!(c.is_overdue(&id));
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Claimed);
    assert_eq!(token.balance(&seller), 40 * USDC);
    assert_eq!(token.balance(&voucher), 460 * USDC);
    assert_eq!(token.balance(&contract_id), 0);

    // A second claim is rejected; the wiped cash cannot be confirmed.
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::AlreadyClaimed)));
    assert_eq!(
        c.try_confirm_cash(&id, &seller),
        Err(Ok(Error::NoPendingCash))
    );

    // The buyer can still pay the rest, but late and with no refund.
    c.pay(&id, &buyer, &(20 * USDC));
    let events = env.events().all().filter_by_contract(&contract_id);
    assert_eq!(events.events().len(), 1);
    assert_eq!(
        events.events()[0],
        PaymentMade {
            debt_id: id,
            buyer: buyer.clone(),
            amount: 20 * USDC,
            remaining: 40 * USDC,
        }
        .to_xdr(&env, &contract_id)
    );
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::Accepted);
    assert_eq!(debt.balance, 40 * USDC);
    assert_eq!(debt.guarantee_claimed, true);
    assert_eq!(token.balance(&seller), 60 * USDC);
    assert_eq!(token.balance(&voucher), 460 * USDC);

    c.pay(&id, &buyer, &(40 * USDC));
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        std::vec![
            PaymentMade {
                debt_id: id,
                buyer: buyer.clone(),
                amount: 40 * USDC,
                remaining: 0,
            }
            .to_xdr(&env, &contract_id),
            DebtSettled {
                debt_id: id,
                status: DebtStatus::PaidLate,
                settled_at: now,
            }
            .to_xdr(&env, &contract_id),
        ]
    );
    let debt = c.get_debt(&id);
    assert_eq!(debt.status, DebtStatus::PaidLate);
    assert_eq!(debt.balance, 0);
    assert_eq!(debt.settled_at, now);
    assert_eq!(debt.guarantee_claimed, true);
    assert_eq!(debt.guarantee_claimed_amount, 40 * USDC);
    assert_eq!(debt.payments.len(), 2);
    assert_eq!(token.balance(&seller), 100 * USDC);
    assert_eq!(token.balance(&voucher), 460 * USDC);
    assert_eq!(token.balance(&buyer), 940 * USDC);
    // The guarantee was already consumed, so paying late does not refund it.
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Claimed);
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::AlreadyClaimed)));
    assert_eq!(c.try_confirm_cash(&id, &seller), Err(Ok(Error::Closed)));
}

#[test]
fn vouch_authorizes_nested_transfer_and_claim_authorizes_seller() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let token = TokenClient::new(&env, &token_id);
    let voucher = funded_voucher(&env, &token_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);

    // Without the voucher's signature, vouch fails.
    env.mock_auths(&[]);
    assert!(c.try_vouch(&id, &voucher, &(60 * USDC)).is_err());
    assert_eq!(token.balance(&voucher), 500 * USDC);
    assert_eq!(token.balance(&contract_id), 0);

    // The voucher auth for vouch alone (no nested transfer) is not enough.
    env.mock_auths(&[MockAuth {
        address: &voucher,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "vouch",
            args: (id, voucher.clone(), 60 * USDC).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(c.try_vouch(&id, &voucher, &(60 * USDC)).is_err());
    assert_eq!(token.balance(&voucher), 500 * USDC);

    // Voucher auth for vouch with the nested token transfer succeeds.
    env.mock_auths(&[MockAuth {
        address: &voucher,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "vouch",
            args: (id, voucher.clone(), 60 * USDC).into_val(&env),
            sub_invokes: &[MockAuthInvoke {
                contract: &token_id,
                fn_name: "transfer",
                args: (voucher.clone(), contract_id.clone(), 60 * USDC).into_val(&env),
                sub_invokes: &[],
            }],
        },
    }]);
    c.vouch(&id, &voucher, &(60 * USDC));
    assert_eq!(c.get_guarantee(&id).amount, 60 * USDC);
    assert_eq!(token.balance(&voucher), 440 * USDC);
    assert_eq!(token.balance(&contract_id), 60 * USDC);

    // After due + grace, the seller's auth for claim alone is enough: the
    // contract's own token transfers need no extra signature.
    env.ledger().set_timestamp(due + GRACE + 1);
    env.mock_auths(&[]);
    assert!(c.try_claim(&id, &seller).is_err());
    assert_eq!(token.balance(&seller), 0);

    env.mock_auths(&[MockAuth {
        address: &seller,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "claim",
            args: (id, seller.clone()).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    c.claim(&id, &seller);
    assert_eq!(token.balance(&seller), 60 * USDC);
    assert_eq!(token.balance(&voucher), 440 * USDC);
    assert_eq!(token.balance(&contract_id), 0);
    let debt = c.get_debt(&id);
    assert_eq!(debt.balance, 40 * USDC);
    assert_eq!(debt.status, DebtStatus::Accepted);
}

#[test]
fn guarantee_ttl_is_extended_and_entry_stays_alive() {
    let (env, contract_id, token_id, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);
    let voucher = funded_voucher(&env, &token_id);
    c.vouch(&id, &voucher, &(40 * USDC));

    let guarantee_ttl = || -> u32 {
        env.as_contract(&contract_id, || {
            env.storage().persistent().get_ttl(&DataKey::Guarantee(id))
        })
    };
    let initial = guarantee_ttl();
    assert!(initial > 0);

    // ~100 days pass with no calls.
    let start_seq = env.ledger().sequence();
    env.ledger()
        .set_sequence_number(start_seq + 100 * DAY_IN_LEDGERS);
    let aged = guarantee_ttl();
    assert!(aged < TTL_THRESHOLD);
    assert!(aged > 0);

    // Reading the guarantee bumps its TTL back up.
    c.get_guarantee(&id);
    let bumped = guarantee_ttl();
    assert!(bumped >= TTL_EXTEND_TO - 5);
    assert!(bumped > aged);
}

#[test]
fn constructor_uses_given_grace_period() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let token_admin = Address::generate(&env);
    let token_id = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    // Grace period of zero: claimable right after `due`, not at `due`.
    let contract_id = env.register(Vouch, (token_id.clone(), 0u64));
    let c = VouchClient::new(&env, &contract_id);

    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);
    StellarAssetClient::new(&env, &token_id).mint(&buyer, &(100 * USDC));
    let voucher = funded_voucher(&env, &token_id);
    let due = START + DAY;
    let id = c.create_debt(&seller, &buyer, &(50 * USDC), &due);
    c.accept(&id, &buyer);
    c.vouch(&id, &voucher, &(50 * USDC));

    env.ledger().set_timestamp(due);
    assert_eq!(c.try_claim(&id, &seller), Err(Ok(Error::NotClaimable)));
    env.ledger().set_timestamp(due + 1);
    c.claim(&id, &seller);
    assert_eq!(c.get_debt(&id).status, DebtStatus::Claimed);
    assert_eq!(c.get_guarantee(&id).status, GuaranteeStatus::Claimed);
}

// --- storage lifetime -------------------------------------------------------

#[test]
fn storage_ttl_is_extended_and_entries_stay_alive() {
    let (env, contract_id, _, seller, buyer) = setup();
    let c = client(&env, &contract_id);
    let due = START + WEEK;
    let id = c.create_debt(&seller, &buyer, &(100 * USDC), &due);
    c.accept(&id, &buyer);

    let read_ttls = || -> (u32, u32, u32) {
        env.as_contract(&contract_id, || {
            (
                env.storage().persistent().get_ttl(&DataKey::Debt(id)),
                env.storage().instance().get_ttl(),
                env.storage()
                    .persistent()
                    .get_ttl(&DataKey::PartyDebts(buyer.clone())),
            )
        })
    };

    let (debt_ttl, instance_ttl, party_ttl) = read_ttls();
    assert!(debt_ttl > 0);
    assert!(instance_ttl > 0);
    assert!(party_ttl > 0);

    // Simulate ~100 days of ledgers passing with no calls: remaining TTL
    // falls below the 30-day threshold.
    let start_seq = env.ledger().sequence();
    env.ledger()
        .set_sequence_number(start_seq + 100 * DAY_IN_LEDGERS);
    let (debt_ttl, instance_ttl, party_ttl) = read_ttls();
    assert!(debt_ttl < TTL_THRESHOLD);
    assert!(instance_ttl < TTL_THRESHOLD);
    assert!(party_ttl < TTL_THRESHOLD);
    assert!(debt_ttl > 0 && instance_ttl > 0 && party_ttl > 0);

    // A read bumps the debt, party index and instance TTLs back up.
    let history = c.get_history(&buyer);
    assert_eq!(history.len(), 1);
    let (debt_ttl_after, instance_ttl_after, party_ttl_after) = read_ttls();
    assert!(debt_ttl_after >= TTL_EXTEND_TO - 5);
    assert!(instance_ttl_after >= TTL_EXTEND_TO - 5);
    assert!(party_ttl_after >= TTL_EXTEND_TO - 5);
    assert!(debt_ttl_after > debt_ttl);
    assert!(instance_ttl_after > instance_ttl);
    assert!(party_ttl_after > party_ttl);

    // The other party's index is extended by get_history too.
    let seller_key = DataKey::PartyDebts(seller.clone());
    env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .extend_ttl(&seller_key, TTL_THRESHOLD, TTL_EXTEND_TO);
    });
    let _ = c.get_history(&seller);
    let seller_ttl = env.as_contract(&contract_id, || {
        env.storage().persistent().get_ttl(&seller_key)
    });
    assert!(seller_ttl >= TTL_EXTEND_TO - 5);
}

#[test]
fn view_of_unknown_debt_returns_not_found() {
    let (env, contract_id, _, _, _) = setup();
    let c = client(&env, &contract_id);
    assert_eq!(c.try_get_debt(&42), Err(Ok(Error::DebtNotFound)));
    assert_eq!(c.try_is_overdue(&42), Err(Ok(Error::DebtNotFound)));
    assert_eq!(c.try_get_guarantee(&42), Err(Ok(Error::NoGuarantee)));
}
