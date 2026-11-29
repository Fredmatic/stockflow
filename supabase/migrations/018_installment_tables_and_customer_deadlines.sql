-- Migration 018: bring the installment tables and the customer deadline
-- columns into the repo. The app already uses all of these, but they were
-- never in a migration file. Everything is "if not exists", so this is safe
-- to run on a database that already has them (it will only fill any gaps).

create table if not exists installment_plans (
    id uuid primary key default gen_random_uuid (),
    business_id uuid not null references businesses (id) on delete cascade,
    customer_id uuid not null references customers (id) on delete cascade,
    sale_id uuid references sales (id) on delete set null,
    total_amount numeric(12, 2) not null,
    amount_paid numeric(12, 2) not null default 0,
    installment_amount numeric(12, 2) not null,
    frequency text not null default 'monthly',
    next_due_date date,
    note text,
    is_complete boolean not null default false,
    created_at timestamptz not null default now()
);

create table if not exists installment_payments (
    id uuid primary key default gen_random_uuid (),
    plan_id uuid not null references installment_plans (id) on delete cascade,
    business_id uuid not null references businesses (id) on delete cascade,
    customer_id uuid not null references customers (id) on delete cascade,
    amount numeric(12, 2) not null check (amount > 0),
    staff_user_id uuid references staff_users (id) on delete set null,
    created_at timestamptz not null default now()
);

-- In case the tables already existed with fewer columns:
alter table installment_plans
add column if not exists sale_id uuid references sales (id) on delete set null,
add column if not exists amount_paid numeric(12, 2) not null default 0,
add column if not exists installment_amount numeric(12, 2),
add column if not exists frequency text not null default 'monthly',
add column if not exists next_due_date date,
add column if not exists note text,
add column if not exists is_complete boolean not null default false;

alter table installment_plans
add column if not exists created_at timestamptz not null default now();

alter table installment_payments
add column if not exists business_id uuid references businesses (id) on delete cascade,
add column if not exists customer_id uuid references customers (id) on delete cascade,
add column if not exists staff_user_id uuid references staff_users (id) on delete set null,
add column if not exists created_at timestamptz not null default now();

create index if not exists installment_plans_customer_idx on installment_plans (customer_id, is_complete);

create index if not exists installment_payments_plan_idx on installment_payments (plan_id, created_at desc);

alter table installment_plans enable row level security;

alter table installment_payments enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'installment_plans' and policyname = 'owner_full_access') then
    create policy "owner_full_access" on installment_plans
      for all using (business_id in (select id from businesses where owner_auth_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'installment_payments' and policyname = 'owner_full_access') then
    create policy "owner_full_access" on installment_payments
      for all using (business_id in (select id from businesses where owner_auth_id = auth.uid()));
  end if;
end $$;

-- Customer payment deadlines / penalties (used by the Customers page).
alter table customers
add column if not exists payment_due_date date,
add column if not exists penalty_amount numeric(12, 2),
add column if not exists penalty_note text;