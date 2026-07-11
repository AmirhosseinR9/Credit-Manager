-- =====================================================================
-- SHOP CREDIT MANAGER — SCHEMA UPDATE (run after the original schema.sql)
-- Run this entire script once in: Supabase Dashboard > SQL Editor
-- Adds: customer deletion (with cascading transaction wipe).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Confirm/repair the CASCADE relationship between transactions and
-- customers. The original schema.sql already created this foreign key
-- with ON DELETE CASCADE, so this step only matters if your project's
-- foreign key was ever altered manually. It is safe to run regardless.
-- ---------------------------------------------------------------------
alter table public.transactions
  drop constraint if exists transactions_customer_id_fkey;

alter table public.transactions
  add constraint transactions_customer_id_fkey
  foreign key (customer_id)
  references public.customers (id)
  on delete cascade;

-- ---------------------------------------------------------------------
-- 2. Allow customer deletion at the database level.
-- IMPORTANT: This RLS policy allows ANY request using the public anon
-- key to delete a customer — the 4-digit Owner PIN in the app is a
-- client-side convenience lock only, NOT real server-side security.
-- Anyone with your Supabase URL + anon key and basic technical
-- knowledge could bypass the PIN screen and call this endpoint
-- directly. If that risk matters to you, the only real fix is adding
-- proper Supabase Auth (per-user login) and rewriting these policies
-- to check auth.uid(). For a single-device shop app this is usually
-- an acceptable trade-off, but you should know about it.
-- ---------------------------------------------------------------------
drop policy if exists "customers_delete_all" on public.customers;
create policy "customers_delete_all"
  on public.customers for delete
  to anon, authenticated
  using (true);

grant delete on public.customers to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Make the phone column OPTIONAL.
-- Previously `phone` was `not null` with no uniqueness requirement.
-- Now we:
--   a) drop the not-null constraint, so a customer can be saved with
--      no phone number at all (phone = NULL).
--   b) add a UNIQUE constraint so the same phone number can't be used
--      for two different customers by mistake.
-- IMPORTANT: a UNIQUE constraint in PostgreSQL allows any number of
-- NULL phone values (NULL is never considered equal to another NULL),
-- but it will reject a second customer with an empty string ('') —
-- because '' IS a real, comparable value, not a NULL. This is exactly
-- why the app must send NULL (not '') when the phone field is left
-- blank. See the matching App.jsx change in step 2 of this guide.
-- ---------------------------------------------------------------------
alter table public.customers
  alter column phone drop not null;

-- Defensive cleanup: if any existing rows already have phone = '',
-- convert them to NULL first so the new UNIQUE constraint below
-- doesn't fail on a collision between two blank-phone rows.
update public.customers
  set phone = null
  where phone = '';

alter table public.customers
  drop constraint if exists customers_phone_key;

alter table public.customers
  add constraint customers_phone_key unique (phone);

-- ---------------------------------------------------------------------
-- 4. Owner PIN storage (hashed) for the new security model.
-- The PIN is no longer "client-side only" — it is hashed (SHA-256)
-- and stored here so multiple devices/browsers used by the same shop
-- can share one PIN. The app also keeps a LOCAL CACHE of this hash in
-- localStorage so PIN verification still works while fully offline
-- (see pin.js). This table is intentionally a single row.
--
-- SECURITY NOTE: same caveat as the delete policy above — anyone with
-- your anon key can read this row directly. A SHA-256 hash without a
-- per-installation secret/salt is NOT meant to resist a determined
-- attacker; it only prevents the PIN from being stored or transmitted
-- in plain text and prevents a casual "open dev tools and read the
-- PIN" lookup. Treat it the same way as the rest of this app's PIN
-- system: a staff-deterrent, not a vault.
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  id boolean primary key default true,
  owner_pin_hash text not null default
    -- SHA-256 of the default PIN '1234', so a brand-new project still
    -- has a working default PIN without any manual setup step.
    '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4',
  updated_at timestamptz not null default now(),
  constraint app_settings_singleton check (id)
);

alter table public.app_settings enable row level security;

drop policy if exists "app_settings_select_all" on public.app_settings;
create policy "app_settings_select_all"
  on public.app_settings for select
  to anon, authenticated
  using (true);

drop policy if exists "app_settings_update_all" on public.app_settings;
create policy "app_settings_update_all"
  on public.app_settings for update
  to anon, authenticated
  using (true)
  with check (true);

grant select, update on public.app_settings to anon, authenticated;

-- Seed the single settings row if it doesn't exist yet (safe to
-- re-run; does nothing if the row is already there).
insert into public.app_settings (id)
  values (true)
  on conflict (id) do nothing;

-- =====================================================================
-- END OF UPDATE SCRIPT
-- =====================================================================
