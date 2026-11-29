-- Migration 019: a new debt_transactions type, 'refund_payout', for cash
-- handed back to a customer when a credit sale that was already (partly)
-- paid gets refunded.
--   amount          = cash returned (> 0)
--   cost_portion    = NEGATIVE: the cost part that leaves capital again
--   profit_portion  = NEGATIVE: the profit that is no longer earned
-- It does NOT change what the customer owes (the unpaid part of the sale is
-- cancelled by a normal 'payment' reversal row), so the balance view treats
-- it as 0.

alter table debt_transactions
drop constraint if exists debt_transactions_type_check;

alter table debt_transactions
add constraint debt_transactions_type_check check (
    type in (
        'credit_sale',
        'payment',
        'refund_payout'
    )
);

drop view if exists debtor_summary;

create view debtor_summary as
select
    c.id as customer_id,
    c.business_id,
    c.name,
    c.phone,
    c.note,
    c.payment_due_date,
    c.penalty_amount,
    coalesce(
        sum(
            case t.type
                when 'credit_sale' then t.amount
                when 'payment' then - t.amount
                else 0
            end
        ),
        0
    ) as balance,
    max(t.created_at) as last_activity
from
    customers c
    left join debt_transactions t on t.customer_id = c.id
where
    c.is_active = true
group by
    c.id,
    c.business_id,
    c.name,
    c.phone,
    c.note,
    c.payment_due_date,
    c.penalty_amount;