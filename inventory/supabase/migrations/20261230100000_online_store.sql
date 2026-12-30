-- Sell inventory online through Stripe Checkout.
--
-- Stock for sale online = quantity on hand
--                       - copies labelled for a card show and not yet sold there
--                       - copies held by a shopper who is paying now
--
-- Money in the online_* tables is integer cents, the unit Stripe uses.

-- 1. Tables ------------------------------------------------------------------

create table public.online_store (
  id text primary key default 'main' check (id = 'main'),
  is_open boolean not null default false,
  notice text not null default '' check (length(notice) <= 200),
  -- Stripe's rate for domestic cards. Built into every online price, see online_price().
  fee_rate numeric(5,4) not null default 0.0165 check (fee_rate >= 0 and fee_rate < 0.2),
  fee_fixed integer not null default 30 check (fee_fixed between 0 and 500),
  updated_at timestamptz not null default now()
);
insert into public.online_store default values;

create table public.online_shipping_rates (
  id text primary key,
  name text not null check (length(btrim(name)) > 0),
  amount integer not null check (amount >= 0),
  free_over integer check (free_over > 0),
  needs_address boolean not null default true,
  active boolean not null default true,
  position integer not null default 0
);
insert into public.online_shipping_rates (id, name, amount, free_over, needs_address, position) values
  ('standard', 'Australia Post Standard (tracked)', 1200, 30000, true, 1),
  ('express', 'Australia Post Express (tracked)', 1800, null, true, 2),
  ('signature', 'Signature on delivery', 2500, null, true, 3),
  ('pickup', 'Pickup at a Sydney card show', 0, null, false, 4);

-- Copies labelled for a show. Copies sold there are subtracted when this is read, so
-- editing or voiding a show sale needs no extra bookkeeping.
create table public.show_stock (
  item_id uuid primary key references public.items (id) on delete cascade,
  show_id uuid not null references public.shows (id) on delete cascade,
  qty integer not null check (qty > 0),
  created_at timestamptz not null default now()
);
create index show_stock_show_id_idx on public.show_stock (show_id);
create index sales_item_show_idx on public.sales (item_id, show_id) where show_id is not null;

-- pending     shopper is on Stripe's page; stock is held until hold_expires_at
-- processing  a delayed payment method was used; stock is held until Stripe reports the result
-- paid        stock deducted, ready to post
-- posted      sent, or collected
-- expired     never paid
-- failed      a delayed payment did not arrive
-- refund_due  paid, but the last copy had already gone; the webhook refunds it at once
-- refunded    money returned in full
create table public.online_orders (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity (start with 1001) unique,
  checkout_key uuid not null unique,
  status text not null default 'pending' check (status in
    ('pending', 'processing', 'paid', 'posted', 'expired', 'failed', 'refund_due', 'refunded')),
  session_expires_at timestamptz not null,
  hold_expires_at timestamptz not null,
  stripe_session_id text unique,
  stripe_payment_intent_id text unique,
  shipping_name text not null,
  shipping_amount integer not null check (shipping_amount >= 0),
  needs_address boolean not null,
  total_amount integer not null check (total_amount > 0),
  refunded_amount integer not null default 0 check (refunded_amount >= 0),
  customer jsonb not null default '{}'::jsonb,
  tracking text not null default '',
  paid_at timestamptz,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index online_orders_created_idx on public.online_orders (created_at desc);
create index online_orders_held_idx on public.online_orders (id) where status in ('pending', 'processing');

create table public.online_order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.online_orders (id) on delete cascade,
  item_id uuid references public.items (id) on delete set null,
  sku text not null,
  name text not null,
  qty integer not null check (qty > 0),
  unit_amount integer not null check (unit_amount > 0),
  unit_fee integer not null check (unit_fee >= 0),
  unique (order_id, item_id)
);
create index online_order_items_item_idx on public.online_order_items (item_id);

alter table public.sales
  add column online_order_id uuid references public.online_orders (id) on delete set null;
create index sales_online_order_idx on public.sales (online_order_id) where online_order_id is not null;

create trigger online_store_set_updated_at
  before update on public.online_store
  for each row execute function public.set_updated_at();
create trigger online_orders_set_updated_at
  before update on public.online_orders
  for each row execute function public.set_updated_at();

-- 2. Access ------------------------------------------------------------------
-- Shoppers never reach these tables. The Edge Functions call the service_role functions below.

do $$
declare
  t text;
begin
  foreach t in array array['online_store', 'online_shipping_rates', 'show_stock',
                           'online_orders', 'online_order_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for all to authenticated
      using ((select public.is_staff())) with check ((select public.is_staff()))', t || '_staff', t);
  end loop;
end;
$$;
grant update (is_open, notice, fee_rate, fee_fixed) on public.online_store to authenticated;
grant insert, update, delete on public.show_stock to authenticated;
grant update (status, tracking, posted_at) on public.online_orders to authenticated;

-- 3. Prices and availability -------------------------------------------------

-- The price that leaves the list price in hand after Stripe's fee, in cents, rounded up.
-- It is one advertised price for everyone. Australia ended card surcharges on 1 October 2026,
-- so the fee must not be added as a separate charge at checkout.
create function public.online_price(p_price numeric, p_rate numeric, p_fixed integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select ceil((p_price * 100 + p_fixed) / (1 - p_rate))::integer;
$$;

create function public.at_show_qty(p_item_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select greatest(0, s.qty - coalesce((
      select sum(x.qty) from public.sales x where x.item_id = s.item_id and x.show_id = s.show_id
    ), 0))::integer
    from public.show_stock s where s.item_id = p_item_id
  ), 0);
$$;

create function public.checkout_held_qty(p_item_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(l.qty), 0)::integer
  from public.online_order_items l
  join public.online_orders o on o.id = l.order_id
  where l.item_id = p_item_id
    and (o.status = 'processing' or (o.status = 'pending' and o.hold_expires_at > now()));
$$;

-- Everything priced above what it cost, with copies free to sell.
create view public.online_listings with (security_invoker = true) as
select l.*
from (
  select i.id, i.sku, i.name, i.category, i.set_name, i.card_number, i.rarity, i.variant,
         i.grader, i.grade, i.cert, i.condition, i.created_at,
         public.online_price(i.price, s.fee_rate, s.fee_fixed) as unit_amount,
         public.online_price(i.price, s.fee_rate, s.fee_fixed) - round(i.price * 100)::integer as unit_fee,
         i.qty - public.at_show_qty(i.id) - public.checkout_held_qty(i.id) as available
  from public.items i
  cross join public.online_store s
  where i.qty > 0 and i.cost is not null and i.price > i.cost
) l
where l.available > 0;
revoke all on public.online_listings from public, anon, authenticated;
grant select on public.online_listings to authenticated, service_role;

-- 4. Shopper functions, called only by the Edge Functions ---------------------

-- Reserve stock and price an order. Calling again with the same key returns the same order.
create function public.begin_online_order(p_checkout_key uuid, p_items jsonb, p_shipping_rate text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_order public.online_orders%rowtype;
  v_rate public.online_shipping_rates%rowtype;
  v_line record;
  v_listing public.online_listings%rowtype;
  v_subtotal integer := 0;
  v_shipping integer;
begin
  -- Two requests with one key (a double tap) must not both create an order.
  perform pg_advisory_xact_lock(hashtextextended(p_checkout_key::text, 0));
  select * into v_order from public.online_orders where checkout_key = p_checkout_key;
  if found then
    if v_order.status <> 'pending' or v_order.session_expires_at < now() + interval '30 minutes' then
      raise exception 'This checkout has ended. Please start again.' using errcode = 'DB001';
    end if;
    return v_order.id;
  end if;

  if not (select is_open from public.online_store) then
    raise exception 'Online sales are closed right now.' using errcode = 'DB001';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Your bag needs between 1 and 20 different items.' using errcode = 'DB001';
  end if;
  select * into v_rate from public.online_shipping_rates where id = p_shipping_rate and active;
  if not found then
    raise exception 'Choose a delivery option.' using errcode = 'DB001';
  end if;

  -- Always lock items in the same order, so two checkouts cannot deadlock.
  perform 1 from public.items
  where id in (select (x->>'itemId')::uuid from jsonb_array_elements(p_items) x)
  order by id for update;

  -- Stripe needs at least 30 minutes. The extra five allow a retry, and the hold outlasts the session.
  -- The amounts are filled in once the lines are priced.
  insert into public.online_orders
    (checkout_key, session_expires_at, hold_expires_at, shipping_name, shipping_amount, needs_address, total_amount)
  values
    (p_checkout_key, now() + interval '35 minutes', now() + interval '40 minutes', v_rate.name, 0, v_rate.needs_address, 1)
  returning * into v_order;

  for v_line in
    select (x->>'itemId')::uuid as item_id, sum((x->>'qty')::integer)::integer as qty, min((x->>'qty')::integer) as smallest
    from jsonb_array_elements(p_items) x group by 1
  loop
    if v_line.qty is null or v_line.smallest < 1 then
      raise exception 'Check the quantities in your bag.' using errcode = 'DB001';
    end if;
    select * into v_listing from public.online_listings where id = v_line.item_id;
    if not found then
      raise exception 'Something in your bag has just sold. Please update it and try again.' using errcode = 'DB001';
    end if;
    if v_listing.available < v_line.qty then
      raise exception 'Only % of % left.', v_listing.available, v_listing.name using errcode = 'DB001';
    end if;
    insert into public.online_order_items (order_id, item_id, sku, name, qty, unit_amount, unit_fee)
    values (v_order.id, v_listing.id, v_listing.sku, v_listing.name, v_line.qty, v_listing.unit_amount, v_listing.unit_fee);
    v_subtotal := v_subtotal + v_listing.unit_amount * v_line.qty;
  end loop;

  v_shipping := case when v_subtotal >= v_rate.free_over then 0 else v_rate.amount end;
  update public.online_orders
  set shipping_amount = v_shipping, total_amount = v_subtotal + v_shipping
  where id = v_order.id;
  return v_order.id;
end;
$$;

-- Move an order on after Stripe reports something. Safe to call repeatedly and in any order:
-- each change is only allowed from the statuses it can follow. Returns the resulting status.
create function public.settle_online_order(p_order_id uuid, p_outcome text, p_details jsonb default '{}'::jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_order public.online_orders%rowtype;
begin
  select * into v_order from public.online_orders where id = p_order_id for update;
  if not found then
    raise exception 'Online order % was not found.', p_order_id;
  end if;

  if p_outcome = 'processing' and v_order.status = 'pending' then
    update public.online_orders set status = 'processing' where id = p_order_id;
    return 'processing';

  elsif p_outcome in ('expired', 'failed') and v_order.status in ('pending', 'processing') then
    update public.online_orders set status = p_outcome where id = p_order_id;
    return p_outcome;

  elsif p_outcome = 'refunded' and v_order.status in ('paid', 'posted', 'refund_due') then
    update public.online_orders
    set refunded_amount = greatest(refunded_amount, (p_details->>'refundedAmount')::integer),
        status = case when (p_details->>'refundedAmount')::integer >= total_amount then 'refunded' else status end
    where id = p_order_id returning status into v_order.status;
    return v_order.status;

  elsif p_outcome = 'paid' and v_order.status in ('pending', 'processing', 'expired', 'failed') then
    if (p_details->>'amountTotal')::integer is distinct from v_order.total_amount then
      raise exception 'Online order % expected % cents but Stripe reported %.',
        v_order.number, v_order.total_amount, p_details->>'amountTotal';
    end if;

    perform 1 from public.items
    where id in (select item_id from public.online_order_items where order_id = p_order_id)
    order by id for update;

    -- The hold normally guarantees stock. It can still be gone if the card was sold in person.
    if exists (
      select 1 from public.online_order_items l left join public.items i on i.id = l.item_id
      where l.order_id = p_order_id and (i.id is null or i.qty - public.at_show_qty(i.id) < l.qty)
    ) then
      v_order.status := 'refund_due';
    else
      v_order.status := 'paid';
      insert into public.sales
        (sale_date, item_id, sku, name, qty, unit_price, unit_cost, unit_fee, payment_method, online_order_id)
      select (now() at time zone 'Australia/Sydney')::date, i.id, l.sku, l.name, l.qty,
             l.unit_amount / 100.0, coalesce(i.cost, 0), l.unit_fee / 100.0, 'card', p_order_id
      from public.online_order_items l join public.items i on i.id = l.item_id
      where l.order_id = p_order_id;
      update public.items i set qty = i.qty - l.qty
      from public.online_order_items l
      where l.order_id = p_order_id and l.item_id = i.id;
    end if;

    update public.online_orders
    set status = v_order.status, paid_at = now(),
        stripe_payment_intent_id = p_details->>'paymentIntentId',
        customer = coalesce(p_details->'customer', '{}'::jsonb)
    where id = p_order_id;
  end if;

  return v_order.status;
end;
$$;

-- 5. Staff functions ----------------------------------------------------------

-- Take labelled copies off the online store. Reprinting a label does not count the copy twice.
-- Copies a shopper is paying for right now stay online. Returns what was set aside.
create function public.pack_for_show(p_show_id uuid, p_items jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_line record;
  v_sold integer;
  v_qty integer;
  v_result jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.shows where id = p_show_id) then
    raise exception 'Choose the show these labels are for.';
  end if;
  -- One statement locks every item in id order, matching begin_online_order.
  perform 1 from public.items
  where id in (select (x->>'itemId')::uuid from jsonb_array_elements(p_items) x)
  order by id for update;

  for v_line in
    select i.id, i.qty, max((x->>'qty')::integer) as labels
    from jsonb_array_elements(p_items) x join public.items i on i.id = (x->>'itemId')::uuid
    group by i.id, i.qty
  loop
    select coalesce(sum(qty), 0) into v_sold
    from public.sales where item_id = v_line.id and show_id = p_show_id;
    -- show_stock counts copies brought, including any already sold at this show.
    v_qty := least(v_line.labels, v_line.qty - public.checkout_held_qty(v_line.id));
    if v_qty > 0 then
      insert into public.show_stock as s (item_id, show_id, qty)
      values (v_line.id, p_show_id, v_qty + v_sold)
      on conflict (item_id) do update
      set qty = case when s.show_id = excluded.show_id then greatest(s.qty, excluded.qty) else excluded.qty end,
          show_id = excluded.show_id;
    end if;
    v_result := v_result || jsonb_build_object(
      'itemId', v_line.id, 'requested', least(v_line.labels, v_line.qty), 'packed', greatest(v_qty, 0));
  end loop;
  return v_result;
end;
$$;

revoke all on function
  public.online_price(numeric, numeric, integer), public.at_show_qty(uuid), public.checkout_held_qty(uuid),
  public.begin_online_order(uuid, jsonb, text), public.settle_online_order(uuid, text, jsonb),
  public.pack_for_show(uuid, jsonb)
from public, anon, authenticated;
grant execute on function
  public.online_price(numeric, numeric, integer), public.at_show_qty(uuid), public.checkout_held_qty(uuid)
to authenticated, service_role;
grant execute on function
  public.begin_online_order(uuid, jsonb, text), public.settle_online_order(uuid, text, jsonb)
to service_role;
grant execute on function public.pack_for_show(uuid, jsonb) to authenticated;
