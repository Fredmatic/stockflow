-- One-off: re-split EVERY past debt/installment payment into cost vs profit
-- and take the profit part back OUT of the capital balance.
--
-- Run AFTER migrations 017, 018 and 019.
--
-- What it does, per customer:
--   1. Lines up their credit sales (oldest first, skipping refunded sales).
--   2. Replays their payments in date order against those credits, so each
--      payment is split per sale into cost_portion / profit_portion
--      (a payment that spans two sales becomes two rows; the customer's
--      balance is unchanged because the amounts still add up).
--   3. Anything not tied to a sale (opening balances) is treated as pure
--      principal: all cost, no profit.
--   4. Lowers capital_balance by the profit that had been wrongly credited,
--      and records ONE 'adjustment' row per business so it shows on Spending.
--
-- Safe to run more than once: it replays from scratch and only adjusts
-- capital by the *difference* from what the rows currently say.
-- IMPORTANT: if you already corrected capital by hand for these payments,
-- tell me first or lower your manual correction, or you'll be corrected twice.

do $$
declare
  cust record;
  pay record;
  cr record;
  v_left numeric;
  v_slice numeric;
  v_cost numeric;
  v_new_cost numeric;
  b record;
begin
  create temp table _credits (
    seq serial, created_at timestamptz, sale_id uuid, remaining numeric, ratio numeric
  ) on commit drop;
  create temp table _delta (business_id uuid primary key, cost_delta numeric not null default 0) on commit drop;

  for cust in select distinct business_id, customer_id from debt_transactions loop
    truncate _credits;

    insert into _credits (created_at, sale_id, remaining, ratio)
    select t.created_at, t.sale_id, t.amount,
           case when s.id is not null and s.total_amount > 0
                then least(1, greatest(0, coalesce((select sum(si.quantity * si.unit_cost) from sale_items si where si.sale_id = s.id), 0) / s.total_amount))
                else 1 end
    from debt_transactions t
    left join sales s on s.id = t.sale_id
    where t.customer_id = cust.customer_id
      and t.type = 'credit_sale'
      and coalesce(s.is_refunded, false) = false
    order by t.created_at, t.id;

    for pay in
      select p.* from debt_transactions p
      left join sales s on s.id = p.sale_id
      where p.customer_id = cust.customer_id
        and p.type = 'payment'
        and coalesce(p.note, '') not ilike 'Refund%'
        and coalesce(s.is_refunded, false) = false
      order by p.created_at, p.id
    loop
      v_left := pay.amount;
      v_new_cost := 0;

      -- drop the old row; slices (same date/note/staff) replace it below
      delete from debt_transactions where id = pay.id;

      for cr in select * from _credits where remaining > 0 and created_at <= pay.created_at order by seq loop
        exit when v_left <= 0;
        v_slice := least(v_left, cr.remaining);
        v_cost := round(v_slice * cr.ratio);
        insert into debt_transactions (business_id, customer_id, sale_id, type, amount, cost_portion, profit_portion, note, staff_user_id, created_at)
        values (pay.business_id, pay.customer_id, cr.sale_id, 'payment', v_slice, v_cost, v_slice - v_cost, pay.note, pay.staff_user_id, pay.created_at);
        update _credits set remaining = remaining - v_slice where seq = cr.seq;
        v_new_cost := v_new_cost + v_cost;
        v_left := v_left - v_slice;
      end loop;

      if v_left > 0 then
        insert into debt_transactions (business_id, customer_id, sale_id, type, amount, cost_portion, profit_portion, note, staff_user_id, created_at)
        values (pay.business_id, pay.customer_id, null, 'payment', v_left, v_left, 0, pay.note, pay.staff_user_id, pay.created_at);
        v_new_cost := v_new_cost + v_left;
      end if;

      insert into _delta (business_id, cost_delta) values (pay.business_id, v_new_cost - pay.cost_portion)
      on conflict (business_id) do update set cost_delta = _delta.cost_delta + excluded.cost_delta;
    end loop;
  end loop;

  for b in select * from _delta where cost_delta <> 0 loop
    update businesses set capital_balance = capital_balance + b.cost_delta where id = b.business_id;
    insert into capital_transactions (business_id, type, amount, note)
    values (b.business_id, 'adjustment', b.cost_delta,
            'Correction: profit part of past customer payments removed from capital');
    raise notice 'Business %: capital adjusted by %', b.business_id, b.cost_delta;
  end loop;
end $$;