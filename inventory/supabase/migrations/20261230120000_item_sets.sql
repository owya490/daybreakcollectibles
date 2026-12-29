-- Sell items as a set: slabs with sequential certs, a pair of ETBs, or any other group.
--
-- A set is an ordinary row in items, so it has its own price, photos, label and sales. set_pieces
-- says what is in it. Every piece stays in stock and can still be sold by itself:
--   items.qty of a set   how many complete sets the pieces in stock can make
--   items.cost of a set  the pieces' costs added up, or null while one is pending
-- Triggers keep both right. Selling a set takes its pieces out of stock, voiding that sale puts
-- them back, and selling a piece by itself lowers every set that needs it.

create table public.set_pieces (
  set_id uuid not null references public.items (id) on delete cascade,
  item_id uuid not null references public.items (id),
  qty integer not null default 1 check (qty > 0),
  primary key (set_id, item_id),
  check (set_id <> item_id)
);
create index set_pieces_item_idx on public.set_pieces (item_id);

alter table public.set_pieces enable row level security;
revoke all on public.set_pieces from public, anon, authenticated;
grant select, insert, delete on public.set_pieces to authenticated;
grant select on public.set_pieces to service_role;
create policy set_pieces_staff on public.set_pieces for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- 1. Keep sets and pieces in step --------------------------------------------

create function public.sync_set(p_set_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.items s
  set qty = made.qty, cost = made.cost
  from (
    select min(i.qty / p.qty) as qty,
           case when bool_or(i.cost is null) then null else sum(i.cost * p.qty) end as cost
    from public.set_pieces p join public.items i on i.id = p.item_id
    where p.set_id = p_set_id
  ) made
  where s.id = p_set_id and made.qty is not null
    and (s.qty, s.cost) is distinct from (made.qty, made.cost);
$$;

create function public.items_sync_sets()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.set_pieces where set_id = new.id) then
    -- Deeper than 1 means sync_set made this change, and the pieces are already right.
    if pg_trigger_depth() = 1 then
      if new.qty <> old.qty then
        update public.items i
        set qty = i.qty + (new.qty - old.qty) * p.qty
        from public.set_pieces p
        where p.set_id = new.id and i.id = p.item_id;
      end if;
      perform public.sync_set(new.id);
    end if;
  else
    perform public.sync_set(p.set_id) from public.set_pieces p where p.item_id = new.id;
  end if;
  return null;
end;
$$;
create trigger items_sync_sets
  after update on public.items
  for each row when (old.qty <> new.qty or old.cost is distinct from new.cost)
  execute function public.items_sync_sets();

create function public.set_pieces_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform public.sync_set(new.set_id);
  return null;
end;
$$;
create trigger set_pieces_sync
  after insert on public.set_pieces
  for each row execute function public.set_pieces_sync();

-- 2. Staff functions ----------------------------------------------------------

-- Create a set, or change one. Its pieces are fixed once it has sold, so that voiding the sale
-- always puts back what was taken.
create function public.save_set(p_set jsonb, p_pieces jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid := (p_set->>'id')::uuid;
  v_new boolean;
  v_row public.items%rowtype;
begin
  if jsonb_typeof(p_pieces) is distinct from 'array'
    or (select count(*) <> count(distinct x->>'item_id') or coalesce(sum((x->>'qty')::integer), 0) not between 2 and 50
          or bool_or(coalesce((x->>'qty')::integer, 0) < 1)
        from jsonb_array_elements(p_pieces) x) then
    raise exception 'A set needs between 2 and 50 pieces.';
  end if;
  if btrim(coalesce(p_set->>'name', '')) = '' or btrim(coalesce(p_set->>'sku', '')) = '' then
    raise exception 'Enter a name for the set.';
  end if;

  perform public.lock_stock(array(select (x->>'item_id')::uuid from jsonb_array_elements(p_pieces) x) || v_id);
  if exists (
    select 1 from jsonb_array_elements(p_pieces) x
    left join public.items i on i.id = (x->>'item_id')::uuid
    where i.id is null or i.id = v_id or exists (select 1 from public.set_pieces p where p.set_id = i.id)
  ) then
    raise exception 'Choose pieces that are in your inventory and are not sets themselves.';
  end if;

  v_new := not exists (select 1 from public.items where id = v_id);
  if v_new then
    insert into public.items (id, sku, name, category, qty, market_price, price, notes, photos)
    values (v_id, btrim(p_set->>'sku'), btrim(p_set->>'name'), btrim(p_set->>'category'), 0,
            (p_set->>'market_price')::numeric, (p_set->>'price')::numeric, coalesce(p_set->>'notes', ''),
            array(select jsonb_array_elements_text(p_set->'photos')));
  else
    if not exists (select 1 from public.set_pieces where set_id = v_id)
      or exists (select 1 from public.set_pieces where item_id = v_id) then
      raise exception 'That item is not a set.';
    end if;
    update public.items
    set sku = btrim(p_set->>'sku'), name = btrim(p_set->>'name'), category = btrim(p_set->>'category'),
        market_price = (p_set->>'market_price')::numeric, price = (p_set->>'price')::numeric,
        notes = coalesce(p_set->>'notes', ''),
        photos = array(select jsonb_array_elements_text(p_set->'photos')),
        version = (p_set->>'version')::integer
    where id = v_id;
  end if;

  if v_new or exists (
    select 1
    from (select item_id, qty from public.set_pieces where set_id = v_id) a
    full join (select (x->>'item_id')::uuid as item_id, (x->>'qty')::integer as qty from jsonb_array_elements(p_pieces) x) b
      using (item_id)
    where a.qty is distinct from b.qty
  ) then
    if exists (select 1 from public.sales where item_id = v_id)
      or exists (
        select 1 from public.online_order_items l join public.online_orders o on o.id = l.order_id
        where l.item_id = v_id and o.status in ('pending', 'processing')
      ) then
      raise exception 'This set has already sold, or someone is paying for it. Make a new set instead.';
    end if;
    delete from public.set_pieces where set_id = v_id;
    insert into public.set_pieces (set_id, item_id, qty)
    select v_id, (x->>'item_id')::uuid, (x->>'qty')::integer from jsonb_array_elements(p_pieces) x;
  end if;

  select * into v_row from public.items where id = v_id;
  return to_jsonb(v_row);
end;
$$;

-- Delete items, or everything when p_ids is null. Sets go first, so a set and its pieces can be
-- deleted together, but a piece cannot be deleted out of a set that stays.
create function public.delete_items(p_ids uuid[] default null)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_name text;
begin
  delete from public.items i
  where (p_ids is null or i.id = any (p_ids)) and exists (select 1 from public.set_pieces p where p.set_id = i.id);

  select i.name into v_name from public.set_pieces p join public.items i on i.id = p.item_id
  where i.id = any (p_ids) limit 1;
  if found then
    raise exception '% is part of a set. Remove the set first.', v_name;
  end if;

  delete from public.items i where p_ids is null or i.id = any (p_ids);
end;
$$;

-- 3. Availability -------------------------------------------------------------

-- Lock items, and the pieces of any that are sets. Always in id order, so two callers cannot deadlock.
create function public.lock_stock(p_ids uuid[])
returns void
language sql
set search_path = ''
as $$
  select 1 from public.items
  where id = any (p_ids) or id in (select item_id from public.set_pieces where set_id = any (p_ids))
  order by id for update;
$$;

-- Copies at a show or in a checkout, counting those inside a set.
create or replace function public.at_show_qty(p_item_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(u.per * greatest(0, s.qty - coalesce((
    select sum(x.qty) from public.sales x where x.item_id = s.item_id and x.show_id = s.show_id
  ), 0))), 0)::integer
  from (
    select p_item_id as id, 1 as per
    union all select set_id, qty from public.set_pieces where item_id = p_item_id
  ) u
  join public.show_stock s on s.item_id = u.id;
$$;

create or replace function public.checkout_held_qty(p_item_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(u.per * l.qty), 0)::integer
  from (
    select p_item_id as id, 1 as per
    union all select set_id, qty from public.set_pieces where item_id = p_item_id
  ) u
  join public.online_order_items l on l.item_id = u.id
  join public.online_orders o on o.id = l.order_id
  where o.status = 'processing' or (o.status = 'pending' and o.hold_expires_at > now());
$$;

-- Copies nobody else has a claim on. A set is only as free as its scarcest piece.
create function public.free_qty(p_item_id uuid, p_skip_shows boolean default true)
returns integer
language sql
stable
set search_path = ''
as $$
  select min(greatest(0, i.qty - public.checkout_held_qty(i.id)
                         - case when p_skip_shows then public.at_show_qty(i.id) else 0 end) / u.per)
  from (
    select item_id as id, qty as per from public.set_pieces where set_id = p_item_id
    union all
    select p_item_id, 1 where not exists (select 1 from public.set_pieces where set_id = p_item_id)
  ) u
  join public.items i on i.id = u.id;
$$;

-- The same listings as before, with what is in each set as the last column.
create or replace view public.online_listings with (security_invoker = true) as
select l.*
from (
  select i.id, i.sku, i.name, i.category, i.set_name, i.card_number, i.rarity, i.variant,
         i.grader, i.grade, i.cert, i.condition, i.created_at,
         public.online_price(i.price, s.fee_rate, s.fee_fixed) as unit_amount,
         public.online_price(i.price, s.fee_rate, s.fee_fixed) - round(i.price * 100)::integer as unit_fee,
         public.free_qty(i.id) as available,
         i.photos,
         (
           select jsonb_agg(jsonb_build_object(
             'name', c.name, 'category', c.category, 'set_name', c.set_name, 'grader', c.grader,
             'grade', c.grade, 'cert', c.cert, 'qty', p.qty, 'photo', c.photos[1]
           ) order by c.grader, length(c.cert), c.cert, c.name)
           from public.set_pieces p join public.items c on c.id = p.item_id
           where p.set_id = i.id
         ) as pieces
  from public.items i
  cross join public.online_store s
  where i.qty > 0 and i.cost is not null and i.price > i.cost
) l
where l.available > 0;

-- 4. The same functions as before, now counting the pieces of sets -------------

create or replace function public.begin_online_order(p_checkout_key uuid, p_items jsonb, p_shipping_rate text)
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
  perform public.lock_stock(array(select (x->>'itemId')::uuid from jsonb_array_elements(p_items) x));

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

create or replace function public.settle_online_order(p_order_id uuid, p_outcome text, p_details jsonb default '{}'::jsonb)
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

    perform public.lock_stock(array(select item_id from public.online_order_items where order_id = p_order_id));

    -- The hold normally guarantees stock. It can still be gone if the card was sold in person.
    if exists (
      select 1 from public.online_order_items where order_id = p_order_id and item_id is null
    ) or exists (
      -- Count single items and the pieces of sets together: one order can hold both.
      select 1
      from (
        select coalesce(p.item_id, l.item_id) as id, sum(l.qty * coalesce(p.qty, 1)) as qty
        from public.online_order_items l left join public.set_pieces p on p.set_id = l.item_id
        where l.order_id = p_order_id group by 1
      ) needed
      join public.items i on i.id = needed.id
      where i.qty - public.at_show_qty(i.id) < needed.qty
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

create or replace function public.pack_for_show(p_show_id uuid, p_items jsonb)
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
  perform public.lock_stock(array(select (x->>'itemId')::uuid from jsonb_array_elements(p_items) x));

  for v_line in
    select i.id, i.qty, max((x->>'qty')::integer) as labels
    from jsonb_array_elements(p_items) x join public.items i on i.id = (x->>'itemId')::uuid
    group by i.id, i.qty
  loop
    select coalesce(sum(qty), 0) into v_sold
    from public.sales where item_id = v_line.id and show_id = p_show_id;
    -- show_stock counts copies brought, including any already sold at this show.
    v_qty := least(v_line.labels, public.free_qty(v_line.id, false));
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
  public.sync_set(uuid), public.items_sync_sets(), public.set_pieces_sync(), public.lock_stock(uuid[]),
  public.free_qty(uuid, boolean), public.save_set(jsonb, jsonb), public.delete_items(uuid[])
from public, anon, authenticated;
grant execute on function
  public.sync_set(uuid), public.lock_stock(uuid[]), public.free_qty(uuid, boolean)
to authenticated, service_role;
grant execute on function public.save_set(jsonb, jsonb), public.delete_items(uuid[]) to authenticated;
