-- Migration 017: split every debt/installment payment into the part that
-- is COST recovered (goes back into capital) and the part that is PROFIT
-- earned (never touches capital).
--
-- Before: a customer's payment was credited 100% to capital_balance, so
-- profit was showing up as "recovered spending". Cash sales already only
-- returned the cost portion; this makes collections behave the same way.
--
-- Only meaningful on rows where type = 'payment'.
--   cost_portion   + profit_portion = amount  (for real collections)
--   refund reversals keep both at 0 — they are not cash coming in.

alter table debt_transactions
add column if not exists cost_portion numeric(12, 2) not null default 0,
add column if not exists profit_portion numeric(12, 2) not null default 0;

-- Back-fill history. Every payment recorded so far was credited in full to
-- capital, so treat the whole amount as cost_portion — that keeps these old
-- rows consistent with what the capital ledger already shows. (Refund
-- reversals are left at 0/0.)
update debt_transactions
set
    cost_portion = amount
where
    type = 'payment'
    and cost_portion = 0
    and profit_portion = 0
    and coalesce(note, '') not ilike 'Refund%';

create index if not exists debt_transactions_payment_date_idx
  on debt_transactions (business_id, created_at desc)
  where type = 'payment';