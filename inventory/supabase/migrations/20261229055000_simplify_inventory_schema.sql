-- Simplify the 4-table inventory schema and atomic RPCs:
-- - shows: single expenses jsonb array + notes text
-- - items: rename suggested_price -> price, nullable cost (null = pending), drop msrp/cost_pending/trade_initial_qty
-- - sales: drop channel/order_ref/deducted (always deducts immediately)
-- - settings: drop vehicle/options (keep id, categories, fees, updated_at)

-- 1. public.shows ------------------------------------------------------------

alter table public.shows
  add column expenses jsonb not null default '[]'::jsonb check (jsonb_typeof(expenses) = 'array'),
  add column notes text not null default '';

update public.shows
set expenses = (
  case
    when table_fee > 0 then jsonb_build_array(jsonb_build_object('label', 'Table fee', 'amount', table_fee))
    else '[]'::jsonb
  end
  || case
    when round(km * litres_per_100km * fuel_price / 100, 2) > 0 then
      jsonb_build_array(jsonb_build_object('label', 'Fuel', 'amount', round(km * litres_per_100km * fuel_price / 100, 2)))
    else '[]'::jsonb
  end
  || coalesce(extras, '[]'::jsonb)
  || coalesce(day_costs, '[]'::jsonb)
);

alter table public.shows
  drop column table_fee,
  drop column km,
  drop column litres_per_100km,
  drop column fuel_price,
  drop column extras,
  drop column day_costs;

-- 2. public.items ------------------------------------------------------------

alter table public.items
  rename column suggested_price to price;

alter table public.items
  drop constraint if exists items_cost_check;

alter table public.items
  alter column cost drop not null,
  alter column cost drop default;

alter table public.items
  add constraint items_cost_check check (cost is null or cost >= 0);

update public.items
set cost = null
where cost_pending = true;

drop index if exists public.items_cost_pending_idx;

alter table public.items
  drop column msrp,
  drop column cost_pending,
  drop column trade_initial_qty;

create index items_cost_pending_idx on public.items (id) where cost is null;

-- 3. public.sales ------------------------------------------------------------

alter table public.sales
  drop column channel,
  drop column order_ref,
  drop column deducted;

-- 4. public.settings ---------------------------------------------------------

alter table public.settings
  drop column vehicle,
  drop column options;

-- 5. Atomic RPC Functions ----------------------------------------------------

drop function if exists public.deduct_pending_sales(text, uuid);

create or replace function public.record_sale_or_trade(
  p_sale jsonb,
  p_incoming jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale_id uuid;
  v_prev public.sales%rowtype;
  v_sale public.sales%rowtype;
  v_is_update boolean := false;

  v_sale_date date;
  v_show_id uuid;
  v_item_id uuid;
  v_sku text;
  v_name text;
  v_qty integer;
  v_unit_price numeric(10,2);
  v_unit_cost numeric(10,2);
  v_unit_fee numeric(10,2);
  v_payment_method text;
  v_photo_path text;

  v_outgoing_row public.items%rowtype;
  v_delta integer;
  v_inc jsonb;
  v_inc_id uuid;
  v_inc_sku text;
  v_inc_name text;
  v_inc_category text;
  v_inc_qty integer;
  v_inc_cost numeric(10,2);
  v_inc_market numeric(10,2);
  v_inc_price numeric(10,2);
  v_existing_inc public.items%rowtype;
  v_incoming_list jsonb;
  v_incoming_count integer;
  v_existing_count integer;
  v_lock_id uuid;
begin
  if p_sale is null or jsonb_typeof(p_sale) <> 'object' then
    raise exception 'Invalid sale payload.';
  end if;

  v_incoming_list := coalesce(p_incoming, '[]'::jsonb);
  if jsonb_typeof(v_incoming_list) <> 'array' then
    raise exception 'Invalid trade items.';
  end if;

  v_sale_id := coalesce(nullif(p_sale->>'id', '')::uuid, gen_random_uuid());
  v_sale_date := coalesce(nullif(p_sale->>'sale_date', '')::date, current_date);
  v_show_id := nullif(p_sale->>'show_id', '')::uuid;
  v_item_id := nullif(p_sale->>'item_id', '')::uuid;
  v_sku := coalesce(btrim(p_sale->>'sku'), '');
  v_name := btrim(coalesce(p_sale->>'name', ''));
  v_qty := (p_sale->>'qty')::integer;
  v_unit_price := round(coalesce((p_sale->>'unit_price')::numeric, 0), 2);
  v_unit_cost := round(coalesce((p_sale->>'unit_cost')::numeric, 0), 2);
  v_unit_fee := round(coalesce((p_sale->>'unit_fee')::numeric, 0), 2);
  v_payment_method := coalesce(nullif(btrim(p_sale->>'payment_method'), ''), 'cash');
  v_photo_path := nullif(btrim(p_sale->>'photo_path'), '');

  if v_name = '' then
    raise exception 'Enter the product name.';
  end if;
  if v_qty is null or v_qty < 1 or v_unit_price < 0 or v_unit_cost < 0 or v_unit_fee < 0 then
    raise exception 'Check the sale quantity and amounts.';
  end if;
  if v_payment_method not in ('cash', 'trade', 'mixed', 'card') then
    raise exception 'Invalid payment method.';
  end if;

  select * into v_prev
  from public.sales
  where id = v_sale_id
  for update;

  v_is_update := found;

  -- Reconcile outgoing inventory quantity with deterministic lock order.
  if v_is_update and v_prev.item_id is not null and v_item_id is not null and v_prev.item_id = v_item_id then
    v_delta := v_prev.qty - v_qty;
    if v_delta <> 0 then
      select * into v_outgoing_row from public.items where id = v_item_id for update;
      if not found then
        raise exception 'A linked item is no longer in stock. Restore it or leave stock unchanged.';
      end if;
      if v_outgoing_row.qty + v_delta < 0 then
        raise exception '% has only % units available.', v_outgoing_row.name, v_outgoing_row.qty;
      end if;
      update public.items set qty = qty + v_delta where id = v_item_id;
    end if;
  else
    for v_lock_id in
      select distinct u_id
      from (
        select v_prev.item_id as u_id where v_is_update and v_prev.item_id is not null
        union all
        select v_item_id as u_id where v_item_id is not null
      ) t
      order by u_id
    loop
      select * into v_outgoing_row from public.items where id = v_lock_id for update;
      if not found then
        raise exception 'A linked item is no longer in stock. Restore it or leave stock unchanged.';
      end if;
      if v_is_update and v_prev.item_id = v_lock_id then
        update public.items set qty = qty + v_prev.qty where id = v_lock_id;
      end if;
      if v_item_id = v_lock_id then
        if v_outgoing_row.qty < v_qty then
          raise exception '% has only % units available.', v_outgoing_row.name, v_outgoing_row.qty;
        end if;
        update public.items set qty = qty - v_qty where id = v_lock_id;
      end if;
    end loop;
  end if;

  if v_is_update then
    update public.sales
    set
      sale_date = v_sale_date,
      show_id = v_show_id,
      item_id = v_item_id,
      sku = v_sku,
      name = v_name,
      qty = v_qty,
      unit_price = v_unit_price,
      unit_cost = v_unit_cost,
      unit_fee = v_unit_fee,
      payment_method = v_payment_method,
      photo_path = v_photo_path
    where id = v_sale_id
    returning * into v_sale;
  else
    insert into public.sales (
      id, sale_date, show_id, item_id, sku, name,
      qty, unit_price, unit_cost, unit_fee, payment_method, photo_path
    )
    values (
      v_sale_id, v_sale_date, v_show_id, v_item_id, v_sku, v_name,
      v_qty, v_unit_price, v_unit_cost, v_unit_fee, v_payment_method, v_photo_path
    )
    returning * into v_sale;
  end if;

  -- Reconcile incoming trade-in items.
  v_incoming_count := jsonb_array_length(v_incoming_list);

  if not v_is_update then
    for v_inc in select value from jsonb_array_elements(v_incoming_list)
    loop
      v_inc_id := coalesce(nullif(v_inc->>'id', '')::uuid, gen_random_uuid());
      v_inc_sku := btrim(coalesce(v_inc->>'sku', ''));
      v_inc_name := btrim(coalesce(v_inc->>'name', ''));
      v_inc_category := coalesce(nullif(btrim(v_inc->>'category'), ''), 'Singles');
      v_inc_qty := (v_inc->>'qty')::integer;
      v_inc_cost := case
        when v_inc->'cost' is null or v_inc->'cost' = 'null'::jsonb or nullif(btrim(v_inc->>'cost'), '') is null then null
        else round((v_inc->>'cost')::numeric, 2)
      end;
      v_inc_market := round(coalesce((v_inc->>'market_price')::numeric, 0), 2);
      v_inc_price := round(coalesce((v_inc->>'price')::numeric, 0), 2);

      if v_inc_name = '' or v_inc_sku = '' then
        raise exception 'Check the trade items.';
      end if;
      if v_inc_qty is null or v_inc_qty < 1 then
        raise exception 'Check the trade item quantity.';
      end if;
      if v_inc_cost is not null and v_inc_cost < 0 then
        raise exception 'Check the trade item cost.';
      end if;
      if exists (select 1 from public.items where id = v_inc_id) then
        raise exception '% already exists in stock.', v_inc_name;
      end if;

      insert into public.items (
        id, sku, name, category, qty, cost, market_price, price, trade_sale_id
      )
      values (
        v_inc_id, v_inc_sku, v_inc_name, v_inc_category, v_inc_qty, v_inc_cost, v_inc_market, v_inc_price, v_sale_id
      );
    end loop;
  else
    select count(*) into v_existing_count
    from public.items
    where trade_sale_id = v_sale_id;

    if v_existing_count <> v_incoming_count then
      raise exception 'Incoming trade items cannot be added or removed after recording. Void and re-enter the trade instead.';
    end if;

    for v_inc in select value from jsonb_array_elements(v_incoming_list)
    loop
      v_inc_id := nullif(v_inc->>'id', '')::uuid;
      v_inc_sku := btrim(coalesce(v_inc->>'sku', ''));
      v_inc_name := btrim(coalesce(v_inc->>'name', ''));
      v_inc_category := coalesce(nullif(btrim(v_inc->>'category'), ''), 'Singles');
      v_inc_cost := case
        when v_inc->'cost' is null or v_inc->'cost' = 'null'::jsonb or nullif(btrim(v_inc->>'cost'), '') is null then null
        else round((v_inc->>'cost')::numeric, 2)
      end;
      v_inc_market := round(coalesce((v_inc->>'market_price')::numeric, 0), 2);
      v_inc_price := round(coalesce((v_inc->>'price')::numeric, 0), 2);

      if v_inc_id is null or v_inc_name = '' or v_inc_sku = '' then
        raise exception 'Check the trade items.';
      end if;
      if v_inc_cost is not null and v_inc_cost < 0 then
        raise exception 'Check the trade item cost.';
      end if;

      select * into v_existing_inc
      from public.items
      where id = v_inc_id and trade_sale_id = v_sale_id
      for update;

      if not found then
        raise exception 'Incoming trade items cannot be added or removed after recording. Void and re-enter the trade instead.';
      end if;

      -- Preserve current in-stock qty while updating metadata, cost, and price.
      update public.items
      set
        sku = v_inc_sku,
        name = v_inc_name,
        category = v_inc_category,
        cost = v_inc_cost,
        market_price = v_inc_market,
        price = v_inc_price
      where id = v_inc_id;
    end loop;
  end if;

  return jsonb_build_object(
    'sale', to_jsonb(v_sale),
    'incoming_items', coalesce(
      (
        select jsonb_agg(to_jsonb(i) order by i.created_at, i.id)
        from public.items i
        where i.trade_sale_id = v_sale_id
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.record_sale_or_trade(jsonb, jsonb) from public, anon;
grant execute on function public.record_sale_or_trade(jsonb, jsonb) to authenticated;

create or replace function public.void_sale(p_sale_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_outgoing public.items%rowtype;
  v_inc public.items%rowtype;
begin
  select * into v_sale
  from public.sales
  where id = p_sale_id
  for update;

  if not found then
    raise exception 'Sale not found.';
  end if;

  -- Verify linked incoming trade-in items still have stock before mutating.
  for v_inc in
    select *
    from public.items
    where trade_sale_id = p_sale_id
    order by id
    for update
  loop
    if v_inc.qty < 1 then
      raise exception '% has already been sold or adjusted. Restore its stock before voiding this trade.', v_inc.name;
    end if;
  end loop;

  -- Always restore outgoing stock when linked to an inventory item.
  if v_sale.item_id is not null then
    select * into v_outgoing
    from public.items
    where id = v_sale.item_id
    for update;

    if not found then
      raise exception 'A linked item is no longer in stock. Restore it or leave stock unchanged.';
    end if;

    update public.items
    set qty = qty + v_sale.qty
    where id = v_sale.item_id;
  end if;

  delete from public.items where trade_sale_id = p_sale_id;
  delete from public.sales where id = p_sale_id;

  return jsonb_build_object(
    'sale_id', p_sale_id,
    'photo_path', v_sale.photo_path
  );
end;
$$;

revoke all on function public.void_sale(uuid) from public, anon;
grant execute on function public.void_sale(uuid) to authenticated;

create or replace function public.allocate_item_cost(
  p_item_id uuid,
  p_cost numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item public.items%rowtype;
begin
  if p_cost is null or p_cost < 0 then
    raise exception 'Enter a valid non-negative cost.';
  end if;

  update public.items
  set cost = round(p_cost, 2)
  where id = p_item_id
  returning * into v_item;

  if not found then
    raise exception 'Item not found in stock.';
  end if;

  return to_jsonb(v_item);
end;
$$;

revoke all on function public.allocate_item_cost(uuid, numeric) from public, anon;
grant execute on function public.allocate_item_cost(uuid, numeric) to authenticated;
