-- =============================================================================
-- Daybreak Collectibles: Supabase schema (run once in Supabase > SQL Editor).
--
-- Products, locations, price_history, and settings are stored in Supabase as
-- { id, data jsonb } and guarded by row-level security for public.admins.
-- Inventory (units), holds, checkouts, and transactions are managed by Square.
-- Safe to re-run.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Admin accounts
-- ---------------------------------------------------------------------------
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

drop policy if exists admins_read on public.admins;
create policy admins_read on public.admins for select to authenticated using (public.is_admin());

-- The first signed-in account to call this becomes the owner admin.
-- Afterwards it does nothing; add further admins from the SQL editor.
create or replace function public.claim_first_admin() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  perform pg_advisory_xact_lock(42001);
  if exists (select 1 from public.admins) then return public.is_admin(); end if;
  insert into public.admins (user_id, email) select auth.uid(), email from auth.users where id = auth.uid();
  return true;
end $$;

-- ---------------------------------------------------------------------------
-- Collections (units migrated to Square)
-- ---------------------------------------------------------------------------
drop table if exists public.units cascade;

do $$
declare t text;
begin
  foreach t in array array['products','locations','price_history','settings'] loop
    execute format('create table if not exists public.%I (
                      id text primary key,
                      data jsonb not null,
                      updated_at timestamptz not null default now())', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I replica identity full', t);
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all to authenticated
                      using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

-- Live updates for the admin (Realtime respects the policies above).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['products','locations','settings'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public._iso(ts timestamptz) returns text
language sql immutable as $$ select to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

-- ---------------------------------------------------------------------------
-- Storefront (anonymous) functions
-- ---------------------------------------------------------------------------

-- Public product catalogue & storefront settings (units & stock come from Square).
drop function if exists public.reserve_units(text, jsonb, int);
drop function if exists public.release_units(text);
drop function if exists public.place_order(text, jsonb);
drop function if exists public._available(jsonb, text);
drop function if exists public._valid_holder(text);
drop function if exists public._rid(text);

create or replace function public.store_snapshot(p_holder text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(p.data - array['notes', 'source', 'costBasis'])
      from products p), '[]'::jsonb),
    'settings', coalesce((
      select jsonb_build_object(
        'business', s.data->'business', 'logoDataUrl', s.data->'logoDataUrl', 'banners', s.data->'banners',
        'pricing', s.data->'pricing', 'fx', s.data->'fx', 'shipping', s.data->'shipping',
        'international', s.data->'international',
        'integrations', jsonb_build_object(
          'squareApiUrl', s.data->'integrations'->'squareApiUrl',
          'checkoutApiUrl', s.data->'integrations'->'checkoutApiUrl'))
      from settings s where s.id = 'main'), '{}'::jsonb),
    'at', public._iso(now()))
$$;

create or replace function public.check_discount(p_code text, p_subtotal numeric) returns jsonb
language sql stable security definer set search_path = public as $$
  select d from settings s, jsonb_array_elements(coalesce(s.data->'discounts', '[]'::jsonb)) d
  where s.id = 'main' and coalesce((d->>'active')::boolean, false)
    and upper(d->>'code') = upper(trim(p_code))
  limit 1
$$;

create or replace function public.join_newsletter(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(p_email));
begin
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(e) > 200 then raise exception 'Enter a valid email'; end if;
  update settings set
    data = jsonb_set(data, '{newsletter}', coalesce(data->'newsletter', '[]'::jsonb) || to_jsonb(e)),
    updated_at = now()
  where id = 'main' and not coalesce(data->'newsletter', '[]'::jsonb) ? e;
end $$;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
revoke all on function public.claim_first_admin(), public.is_admin(), public.store_snapshot(text),
  public.check_discount(text, numeric), public.join_newsletter(text), public._iso(timestamptz) from public;
grant execute on function public.store_snapshot(text),
  public.check_discount(text, numeric), public.join_newsletter(text) to anon, authenticated;
grant execute on function public.is_admin(), public.claim_first_admin() to authenticated;
revoke execute on function public._iso(timestamptz) from anon, authenticated;
revoke execute on function public.claim_first_admin(), public.is_admin() from anon;
alter function public._iso(timestamptz) set search_path = public;
