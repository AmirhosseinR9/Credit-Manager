-- =====================================================================
-- SHOP CREDIT MANAGER — Supabase SQL Schema (Production)
-- Run this entire script once in: Supabase Dashboard > SQL Editor
-- =====================================================================

-- Required for gen_random_uuid()
create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------
-- 1. TABLE: customers
-- ---------------------------------------------------------------------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone text not null,
  credit_limit numeric(14,2) not null default 0 check (credit_limit >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_customers_full_name on public.customers (full_name);
create index if not exists idx_customers_phone on public.customers (phone);

-- ---------------------------------------------------------------------
-- 2. TABLE: transactions
-- ---------------------------------------------------------------------
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  type text not null check (type in ('debt', 'payment')),
  description text not null default '',
  date date not null default current_date,
  is_correction boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_transactions_customer_id on public.transactions (customer_id);
create index if not exists idx_transactions_date on public.transactions (date);
create index if not exists idx_transactions_customer_date on public.transactions (customer_id, date);

-- ---------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY
-- This app has no per-user login (single shop owner uses the device).
-- We enable RLS (required for any exposed table) and allow the public
-- anon/authenticated roles full access, since access control happens
-- at the "who has the PWA installed on their phone" level, not per-row.
-- If you later add multi-user login, replace these policies with
-- auth.uid()-scoped ones.
-- ---------------------------------------------------------------------
alter table public.customers enable row level security;
alter table public.transactions enable row level security;

drop policy if exists "customers_select_all" on public.customers;
create policy "customers_select_all"
  on public.customers for select
  to anon, authenticated
  using (true);

drop policy if exists "customers_insert_all" on public.customers;
create policy "customers_insert_all"
  on public.customers for insert
  to anon, authenticated
  with check (true);

drop policy if exists "customers_update_all" on public.customers;
create policy "customers_update_all"
  on public.customers for update
  to anon, authenticated
  using (true)
  with check (true);

-- No delete policy is created intentionally: the app never deletes
-- customers, matching the "no hard deletes" business rule.

drop policy if exists "transactions_select_all" on public.transactions;
create policy "transactions_select_all"
  on public.transactions for select
  to anon, authenticated
  using (true);

drop policy if exists "transactions_insert_all" on public.transactions;
create policy "transactions_insert_all"
  on public.transactions for insert
  to anon, authenticated
  with check (true);

-- No update/delete policies on transactions: transactions are
-- immutable. Mistakes are fixed via offsetting "correction" entries
-- (is_correction = true), never by editing or deleting history.

-- ---------------------------------------------------------------------
-- 4. VIEW: customer_balances
-- Computes each customer's current outstanding balance
-- (sum of debts minus sum of payments). Uses security_invoker so the
-- view obeys the querying role's RLS rather than the view creator's.
-- ---------------------------------------------------------------------
create or replace view public.customer_balances
  with (security_invoker = true) as
select
  c.id as customer_id,
  c.full_name,
  c.phone,
  c.credit_limit,
  coalesce(sum(case when t.type = 'debt' then t.amount else 0 end), 0)
    - coalesce(sum(case when t.type = 'payment' then t.amount else 0 end), 0)
    as balance
from public.customers c
left join public.transactions t on t.customer_id = c.id
group by c.id, c.full_name, c.phone, c.credit_limit;

-- ---------------------------------------------------------------------
-- 5. FUNCTION: get_oldest_unpaid_debt_date
-- Implements FIFO allocation: payments offset the oldest debts first.
-- Returns the date of the oldest debt that is still not fully covered
-- by payments applied in FIFO order. Returns null if there is no
-- outstanding (unpaid) debt for the customer.
-- This is calculated server-side so the React app and any future
-- client share one source of truth for the color-coding logic.
-- ---------------------------------------------------------------------
create or replace function public.get_oldest_unpaid_debt_date(p_customer_id uuid)
returns date
language plpgsql
security invoker
stable
as $$
declare
  v_payment_pool numeric(14,2) := 0;
  v_debt record;
begin
  -- Total of all payments (including correction payments) ever made.
  select coalesce(sum(amount), 0) into v_payment_pool
  from public.transactions
  where customer_id = p_customer_id
    and type = 'payment';

  -- Walk debts oldest-first, consuming the payment pool against each.
  for v_debt in
    select amount, date
    from public.transactions
    where customer_id = p_customer_id
      and type = 'debt'
    order by date asc, created_at asc
  loop
    if v_payment_pool >= v_debt.amount then
      v_payment_pool := v_payment_pool - v_debt.amount;
    else
      -- This debt is only partially (or not at all) covered.
      -- It is the oldest unpaid debt — return its date.
      return v_debt.date;
    end if;
  end loop;

  -- Every debt has been fully covered by payments.
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. GRANTS (only needed if your project's Data API does not already
-- expose these roles by default — safe to run regardless).
-- ---------------------------------------------------------------------
grant select, insert, update on public.customers to anon, authenticated;
grant select, insert on public.transactions to anon, authenticated;
grant select on public.customer_balances to anon, authenticated;
grant execute on function public.get_oldest_unpaid_debt_date(uuid) to anon, authenticated;

-- =====================================================================
-- END OF SCRIPT
-- =====================================================================
