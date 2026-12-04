-- =============================================================================
-- Daybreak Collectibles: Supabase schema (run once in Supabase > SQL Editor).
--
-- Each collection the app keeps (products, units, orders ...) is a table of
-- { id, data jsonb }. The admin app reads and writes these directly, guarded by
-- row-level security that only lets accounts in public.admins through.
-- Customers never touch the tables: the storefront calls the security-definer
-- functions at the bottom, which expose published stock only (no cost, sources
-- or notes) and do holds and orders inside a locked transaction.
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
-- Collections
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['products','units','locations','customers','ledger','transactions',
                           'orders','audit','price_history','snapshots','outbox','settings'] loop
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

create index if not exists units_product_idx on public.units ((data->>'productId'));
create index if not exists customers_email_idx on public.customers (lower(data->>'email'));

-- Live updates for the admin (Realtime respects the policies above).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['products','units','locations','customers','ledger','transactions','orders','settings'] loop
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

create or replace function public._rid(prefix text) returns text
language sql volatile as $$ select prefix || substr(md5(random()::text || clock_timestamp()::text), 1, 10) $$;

-- Mirrors availableQty() in frontend/src/data/db.js
create or replace function public._available(u jsonb, except_holder text) returns int
language sql stable as $$
  select case when coalesce(u->>'status', '') <> 'available' then 0 else
    greatest(0, coalesce((u->>'qty')::int, 0) - coalesce((
      select sum((r->>'qty')::int) from jsonb_array_elements(coalesce(u->'reservations', '[]'::jsonb)) r
      where (r->>'until')::timestamptz > now() and r->>'holder' is distinct from except_holder), 0))::int
  end
$$;

create or replace function public._valid_holder(h text) returns boolean
language sql immutable as $$ select h ~ '^h-[A-Za-z0-9_-]{4,60}$' $$;

-- ---------------------------------------------------------------------------
-- Storefront (anonymous) functions
-- ---------------------------------------------------------------------------

-- Everything the storefront needs, with private fields removed. Other shoppers'
-- hold IDs are masked so they cannot be released by someone else.
create or replace function public.store_snapshot(p_holder text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with pub_units as (
    select u.id, u.data from units u
    where coalesce((u.data->>'published')::boolean, false) and coalesce(u.data->>'status', '') <> 'archived'
  )
  select jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(p.data - array['notes', 'source', 'costBasis'])
      from products p where exists (select 1 from pub_units u where u.data->>'productId' = p.id)), '[]'::jsonb),
    'units', coalesce((
      select jsonb_agg(
        (u.data - array['cost', 'sources', 'sourceRefs', 'notes', 'locationId', 'acquiredAt', 'labelPrintedAt', 'supplier', 'purchase'])
        || jsonb_build_object('reservations', coalesce((
             select jsonb_agg(jsonb_build_object(
               'holder', case when r->>'holder' = p_holder then p_holder else 'other' end,
               'qty', r->'qty', 'until', r->'until'))
             from jsonb_array_elements(coalesce(u.data->'reservations', '[]'::jsonb)) r
             where (r->>'until')::timestamptz > now()), '[]'::jsonb)))
      from pub_units u), '[]'::jsonb),
    'settings', coalesce((
      select jsonb_build_object(
        'business', s.data->'business', 'logoDataUrl', s.data->'logoDataUrl', 'banners', s.data->'banners',
        'pricing', s.data->'pricing', 'fx', s.data->'fx', 'shipping', s.data->'shipping',
        'international', s.data->'international', 'reservationMinutes', s.data->'reservationMinutes',
        'integrations', jsonb_build_object(
          'stripePublishableKey', s.data->'integrations'->'stripePublishableKey',
          'checkoutApiUrl', s.data->'integrations'->'checkoutApiUrl'))
      from settings s where s.id = 'main'), '{}'::jsonb),
    'at', public._iso(now()))
$$;

-- Hold stock while a shopper checks out (at most 30 minutes).
create or replace function public.reserve_units(p_holder text, p_items jsonb, p_minutes int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  it jsonb; u record; avail int; want int; mins int; until_ts timestamptz;
  errs jsonb := '[]'::jsonb;
begin
  if not public._valid_holder(p_holder) then raise exception 'invalid holder'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'invalid items';
  end if;
  select coalesce((data->>'reservationMinutes')::int, 15) into mins from settings where id = 'main';
  mins := least(greatest(coalesce(p_minutes, mins, 15), 1), 30);
  until_ts := now() + make_interval(mins => mins);

  perform 1 from units where id in (select x->>'unitId' from jsonb_array_elements(p_items) x) order by id for update;

  for it in select * from jsonb_array_elements(p_items) loop
    want := greatest(coalesce((it->>'qty')::int, 1), 1);
    select * into u from units where id = it->>'unitId';
    if not found or not coalesce((u.data->>'published')::boolean, false) then
      errs := errs || jsonb_build_object('unitId', it->>'unitId', 'message', 'Item no longer available');
      continue;
    end if;
    avail := public._available(u.data, p_holder);
    if avail < want then
      errs := errs || jsonb_build_object('unitId', it->>'unitId', 'message',
        case when avail <= 0 then 'Just sold or held by another customer' else format('Only %s available', avail) end);
    end if;
  end loop;
  if jsonb_array_length(errs) > 0 then return jsonb_build_object('ok', false, 'errors', errs); end if;

  for it in select * from jsonb_array_elements(p_items) loop
    update units set
      data = jsonb_set(data, '{reservations}',
        coalesce((select jsonb_agg(r) from jsonb_array_elements(coalesce(data->'reservations', '[]'::jsonb)) r
                  where r->>'holder' is distinct from p_holder and (r->>'until')::timestamptz > now()), '[]'::jsonb)
        || jsonb_build_array(jsonb_build_object('holder', p_holder, 'qty', greatest(coalesce((it->>'qty')::int, 1), 1), 'until', public._iso(until_ts)))),
      updated_at = now()
    where id = it->>'unitId';
  end loop;
  return jsonb_build_object('ok', true, 'until', public._iso(until_ts));
end $$;

create or replace function public.release_units(p_holder text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._valid_holder(p_holder) then return; end if;
  update units set
    data = jsonb_set(data, '{reservations}', coalesce((
      select jsonb_agg(r) from jsonb_array_elements(data->'reservations') r where r->>'holder' is distinct from p_holder), '[]'::jsonb)),
    updated_at = now()
  where data->'reservations' @> jsonb_build_array(jsonb_build_object('holder', p_holder));
end $$;

create or replace function public.check_discount(p_code text, p_subtotal numeric) returns jsonb
language sql stable security definer set search_path = public as $$
  select d from settings s, jsonb_array_elements(coalesce(s.data->'discounts', '[]'::jsonb)) d
  where s.id = 'main' and coalesce((d->>'active')::boolean, false)
    and upper(d->>'code') = upper(trim(p_code))
  limit 1
$$;

-- Place an online order. Prices, discount and shipping are recalculated here from
-- the database; nothing the browser sends about money is trusted. Orders start as
-- awaiting payment (bank transfer, or a Stripe session the webhook confirms) and
-- the stock stays held for 3 days under the order's ID.
create or replace function public.place_order(p_holder text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  hold jsonb; cfg jsonb; it jsonb; u record; p record;
  items jsonb := '[]'::jsonb; subtotal numeric := 0; disc jsonb; discount numeric := 0;
  ship jsonb; shipping numeric := 0; total numeric;
  cust jsonb := p_order->'customer'; email text := lower(trim(p_order->'customer'->>'email'));
  cust_id text; order_id text := public._rid('o-'); num text; provider text; ord jsonb; t text := public._iso(now());
begin
  if not public._valid_holder(p_holder) then raise exception 'invalid holder'; end if;
  if email is null or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(email) > 200 then raise exception 'Enter a valid email'; end if;
  if coalesce(length(cust->>'name'), 0) = 0 or length(cust::text) > 4000 then raise exception 'Name is required'; end if;
  provider := case when p_order->'payment'->>'provider' = 'stripe' then 'stripe' else 'bank_transfer' end;

  hold := public.reserve_units(p_holder, (select jsonb_agg(jsonb_build_object('unitId', x->>'unitId', 'qty', x->'qty')) from jsonb_array_elements(p_order->'items') x));
  if not (hold->>'ok')::boolean then raise exception '%', hold->'errors'->0->>'message'; end if;

  select data into cfg from settings where id = 'main';
  for it in select * from jsonb_array_elements(p_order->'items') loop
    select * into u from units where id = it->>'unitId';
    select * into p from products where id = u.data->>'productId';
    items := items || jsonb_build_object(
      'unitId', u.id, 'productId', p.id,
      'name', (p.data->>'name') || case when coalesce(u.data->>'grade', '') <> '' then ' PSA ' || (u.data->>'grade') else '' end
              || case when coalesce(u.data->>'variant', '') <> '' and p.data->>'type' = 'guard' then ' (' || (u.data->>'variant') || ')' else '' end,
      'sku', u.data->>'sku', 'qty', greatest(coalesce((it->>'qty')::int, 1), 1), 'price', (u.data->>'ask')::numeric,
      'image', coalesce(u.data->'images'->0->>'url', p.data->'images'->0->>'url'));
    subtotal := subtotal + (u.data->>'ask')::numeric * greatest(coalesce((it->>'qty')::int, 1), 1);
  end loop;

  if coalesce(p_order->>'discountCode', '') <> '' then
    disc := public.check_discount(p_order->>'discountCode', subtotal);
    if disc is not null and subtotal >= coalesce((disc->>'minSpend')::numeric, 0) then
      discount := round(case when disc->>'type' = 'percent' then subtotal * (disc->>'value')::numeric / 100
                             else least((disc->>'value')::numeric, subtotal) end, 2);
    end if;
  end if;
  select s into ship from jsonb_array_elements(coalesce(cfg->'shipping', '[]'::jsonb)) s
  where s->>'name' = p_order->>'shippingMethod' and coalesce((s->>'active')::boolean, true) limit 1;
  if ship is null then raise exception 'Choose a shipping method'; end if;
  shipping := case when (ship->>'freeOver') is not null and subtotal - discount >= (ship->>'freeOver')::numeric then 0
                   else coalesce((ship->>'price')::numeric, 0) end;
  total := round(subtotal - discount + shipping, 2);

  -- customer record (matched on email)
  select id into cust_id from customers where lower(data->>'email') = email limit 1;
  if cust_id is null then
    cust_id := public._rid('c-');
    insert into customers (id, data) values (cust_id, jsonb_build_object(
      'id', cust_id, 'name', cust->>'name', 'email', email, 'phone', coalesce(cust->>'phone', ''), 'notes', '', 'createdAt', t, 'source', 'online'));
  end if;

  perform pg_advisory_xact_lock(42002);
  select 'DB' || (coalesce(max(nullif(regexp_replace(data->>'number', '\D', '', 'g'), '')::int), 1000) + 1) into num from orders;

  ord := jsonb_build_object(
    'id', order_id, 'number', num, 'customerId', cust_id, 'customer', cust || jsonb_build_object('email', email),
    'items', items, 'shippingMethod', ship->>'name', 'shipping', shipping,
    'discountCode', case when discount > 0 then disc->>'code' end, 'discount', discount, 'creditApplied', 0, 'total', total,
    'status', 'awaiting_payment', 'payment', jsonb_build_object('provider', provider, 'status', 'pending', 'reference', null),
    'tracking', null, 'txId', null, 'createdAt', t,
    'history', jsonb_build_array(jsonb_build_object('at', t, 'status', 'awaiting_payment',
      'note', case when provider = 'stripe' then 'Awaiting card payment' else 'Awaiting bank transfer' end)));
  insert into orders (id, data) values (order_id, ord);

  -- move the shopper's hold onto the order for 3 days
  update units set
    data = jsonb_set(data, '{reservations}', coalesce((
      select jsonb_agg(case when r->>'holder' = p_holder
                            then jsonb_build_object('holder', order_id, 'qty', r->'qty', 'until', public._iso(now() + interval '3 days'))
                            else r end)
      from jsonb_array_elements(data->'reservations') r), '[]'::jsonb)),
    updated_at = now()
  where data->'reservations' @> jsonb_build_array(jsonb_build_object('holder', p_holder));

  insert into audit (id, data) values (public._rid('a-'), jsonb_build_object(
    'id', public._rid('a-'), 'at', t, 'actor', 'storefront', 'action', 'order.create', 'entity', 'order', 'entityId', num,
    'detail', format('awaiting_payment %s', total)));
  return ord;
end $$;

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
  public.reserve_units(text, jsonb, int), public.release_units(text), public.check_discount(text, numeric),
  public.place_order(text, jsonb), public.join_newsletter(text),
  public._available(jsonb, text), public._valid_holder(text), public._iso(timestamptz), public._rid(text) from public;
grant execute on function public.store_snapshot(text), public.reserve_units(text, jsonb, int), public.release_units(text),
  public.check_discount(text, numeric), public.place_order(text, jsonb), public.join_newsletter(text) to anon, authenticated;
grant execute on function public.is_admin(), public.claim_first_admin() to authenticated;
-- Supabase grants new functions to anon and authenticated by default; keep the
-- internal helpers and the admin functions off the public API.
revoke execute on function public._available(jsonb, text), public._valid_holder(text), public._iso(timestamptz), public._rid(text) from anon, authenticated;
revoke execute on function public.claim_first_admin(), public.is_admin() from anon;
alter function public._available(jsonb, text) set search_path = public;
alter function public._valid_holder(text) set search_path = public;
alter function public._iso(timestamptz) set search_path = public;
alter function public._rid(text) set search_path = public;
