-- Replace single-document inventory_workspaces + inventory_trade_photos
-- with a normalized 4-table schema, private Storage bucket, and atomic RPCs.

-- 1. Tables ------------------------------------------------------------------

create table public.shows (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  event_date date not null,
  table_fee numeric(10,2) not null default 0 check (table_fee >= 0),
  km numeric(8,2) not null default 0 check (km >= 0),
  litres_per_100km numeric(6,2) not null default 0 check (litres_per_100km >= 0),
  fuel_price numeric(6,3) not null default 0 check (fuel_price >= 0),
  extras jsonb not null default '[]'::jsonb check (jsonb_typeof(extras) = 'array'),
  day_costs jsonb not null default '[]'::jsonb check (jsonb_typeof(day_costs) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  sku text not null check (length(btrim(sku)) > 0),
  name text not null check (length(btrim(name)) > 0),
  category text not null default 'Pokémon' check (length(btrim(category)) > 0),
  qty integer not null default 0 check (qty >= 0),
  cost numeric(10,2) not null default 0 check (cost >= 0),
  cost_pending boolean not null default false,
  msrp numeric(10,2) not null default 0 check (msrp >= 0),
  market_price numeric(10,2) not null default 0 check (market_price >= 0),
  suggested_price numeric(10,2) not null default 0 check (suggested_price >= 0),
  trade_sale_id uuid,
  trade_initial_qty integer check (trade_initial_qty is null or trade_initial_qty > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  sale_date date not null,
  channel text not null default 'direct',
  show_id uuid references public.shows(id) on delete set null,
  item_id uuid references public.items(id) on delete set null,
  order_ref text,
  sku text not null default '',
  name text not null check (length(btrim(name)) > 0),
  qty integer not null check (qty > 0),
  unit_price numeric(10,2) not null default 0 check (unit_price >= 0),
  unit_cost numeric(10,2) not null default 0 check (unit_cost >= 0),
  unit_fee numeric(10,2) not null default 0 check (unit_fee >= 0),
  payment_method text not null default 'cash' check (payment_method in ('cash', 'trade', 'mixed', 'card')),
  deducted boolean not null default true,
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.items
  add constraint items_trade_sale_id_fkey
  foreign key (trade_sale_id) references public.sales(id) on delete set null;

create table public.settings (
  id text primary key default 'main' check (id = 'main'),
  fees jsonb not null default '[]'::jsonb check (jsonb_typeof(fees) = 'array'),
  options jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  categories text[] not null default array['Pokémon', 'Supplies', 'Other'],
  vehicle jsonb not null default '{}'::jsonb check (jsonb_typeof(vehicle) = 'object'),
  updated_at timestamptz not null default now()
);

-- 2. Indexes -----------------------------------------------------------------

create unique index items_sku_lower_uidx on public.items (lower(sku));
create index items_trade_sale_id_idx on public.items (trade_sale_id);
create index items_cost_pending_idx on public.items (id) where cost_pending = true;

create index sales_item_id_idx on public.sales (item_id);
create index sales_show_id_idx on public.sales (show_id);
create index sales_sale_date_desc_idx on public.sales (sale_date desc);

-- 3. updated_at triggers -----------------------------------------------------

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger shows_set_updated_at
  before update on public.shows
  for each row execute function public.set_updated_at();

create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

create trigger sales_set_updated_at
  before update on public.sales
  for each row execute function public.set_updated_at();

create trigger settings_set_updated_at
  before update on public.settings
  for each row execute function public.set_updated_at();

-- 4. Row-Level Security & Privileges -----------------------------------------

alter table public.shows enable row level security;
alter table public.items enable row level security;
alter table public.sales enable row level security;
alter table public.settings enable row level security;

revoke all on public.shows from public, anon, authenticated;
revoke all on public.items from public, anon, authenticated;
revoke all on public.sales from public, anon, authenticated;
revoke all on public.settings from public, anon, authenticated;

grant select, insert, update, delete on public.shows to authenticated;
grant select, insert, update, delete on public.items to authenticated;
grant select, insert, update, delete on public.sales to authenticated;
grant select, insert, update on public.settings to authenticated;

create policy shows_authenticated_all on public.shows
  for all to authenticated
  using ((select auth.uid()) is not null)
  with check ((select auth.uid()) is not null);

create policy items_authenticated_all on public.items
  for all to authenticated
  using ((select auth.uid()) is not null)
  with check ((select auth.uid()) is not null);

create policy sales_authenticated_all on public.sales
  for all to authenticated
  using ((select auth.uid()) is not null)
  with check ((select auth.uid()) is not null);

create policy settings_authenticated_all on public.settings
  for all to authenticated
  using ((select auth.uid()) is not null)
  with check ((select auth.uid()) is not null);

-- 5. Private Storage Bucket: trade-photos ------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'trade-photos',
  'trade-photos',
  false,
  2097152,
  array['image/jpeg']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists trade_photos_authenticated_select on storage.objects;
create policy trade_photos_authenticated_select on storage.objects
  for select to authenticated
  using (bucket_id = 'trade-photos' and (select auth.uid()) is not null);

drop policy if exists trade_photos_authenticated_insert on storage.objects;
create policy trade_photos_authenticated_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'trade-photos' and (select auth.uid()) is not null);

drop policy if exists trade_photos_authenticated_update on storage.objects;
create policy trade_photos_authenticated_update on storage.objects
  for update to authenticated
  using (bucket_id = 'trade-photos' and (select auth.uid()) is not null)
  with check (bucket_id = 'trade-photos' and (select auth.uid()) is not null);

drop policy if exists trade_photos_authenticated_delete on storage.objects;
create policy trade_photos_authenticated_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'trade-photos' and (select auth.uid()) is not null);

-- 6. Atomic RPC Functions ----------------------------------------------------

create function public.record_sale_or_trade(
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
  v_channel text;
  v_item_id uuid;
  v_order_ref text;
  v_sku text;
  v_name text;
  v_qty integer;
  v_unit_price numeric(10,2);
  v_unit_cost numeric(10,2);
  v_unit_fee numeric(10,2);
  v_payment_method text;
  v_deducted boolean;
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
  v_inc_cost_pending boolean;
  v_inc_msrp numeric(10,2);
  v_inc_market numeric(10,2);
  v_inc_suggested numeric(10,2);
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
  v_channel := coalesce(
    nullif(btrim(p_sale->>'channel'), ''),
    case when v_show_id is not null then 'show' else 'direct' end
  );
  v_item_id := nullif(p_sale->>'item_id', '')::uuid;
  v_order_ref := nullif(btrim(p_sale->>'order_ref'), '');
  v_sku := coalesce(btrim(p_sale->>'sku'), '');
  v_name := btrim(coalesce(p_sale->>'name', ''));
  v_qty := (p_sale->>'qty')::integer;
  v_unit_price := round(coalesce((p_sale->>'unit_price')::numeric, 0), 2);
  v_unit_cost := round(coalesce((p_sale->>'unit_cost')::numeric, 0), 2);
  v_unit_fee := round(coalesce((p_sale->>'unit_fee')::numeric, 0), 2);
  v_payment_method := coalesce(nullif(btrim(p_sale->>'payment_method'), ''), 'cash');
  v_deducted := coalesce((p_sale->>'deducted')::boolean, true);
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
    v_delta := (case when v_prev.deducted then v_prev.qty else 0 end)
             - (case when v_deducted then v_qty else 0 end);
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
    -- Lock affected outgoing items in ascending UUID order to avoid deadlocks.
    for v_lock_id in
      select distinct u_id
      from (
        select v_prev.item_id as u_id where v_is_update and v_prev.deducted and v_prev.item_id is not null
        union all
        select v_item_id as u_id where v_deducted and v_item_id is not null
      ) t
      order by u_id
    loop
      select * into v_outgoing_row from public.items where id = v_lock_id for update;
      if not found then
        raise exception 'A linked item is no longer in stock. Restore it or leave stock unchanged.';
      end if;
      if v_is_update and v_prev.deducted and v_prev.item_id = v_lock_id then
        update public.items set qty = qty + v_prev.qty where id = v_lock_id;
      end if;
      if v_deducted and v_item_id = v_lock_id then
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
      channel = v_channel,
      show_id = v_show_id,
      item_id = v_item_id,
      order_ref = v_order_ref,
      sku = v_sku,
      name = v_name,
      qty = v_qty,
      unit_price = v_unit_price,
      unit_cost = v_unit_cost,
      unit_fee = v_unit_fee,
      payment_method = v_payment_method,
      deducted = v_deducted,
      photo_path = v_photo_path
    where id = v_sale_id
    returning * into v_sale;
  else
    insert into public.sales (
      id, sale_date, channel, show_id, item_id, order_ref, sku, name,
      qty, unit_price, unit_cost, unit_fee, payment_method, deducted, photo_path
    )
    values (
      v_sale_id, v_sale_date, v_channel, v_show_id, v_item_id, v_order_ref, v_sku, v_name,
      v_qty, v_unit_price, v_unit_cost, v_unit_fee, v_payment_method, v_deducted, v_photo_path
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
      v_inc_cost_pending := coalesce((v_inc->>'cost_pending')::boolean, false);
      v_inc_cost := case when v_inc_cost_pending then 0 else round(coalesce((v_inc->>'cost')::numeric, 0), 2) end;
      v_inc_msrp := round(coalesce((v_inc->>'msrp')::numeric, 0), 2);
      v_inc_market := round(coalesce((v_inc->>'market_price')::numeric, 0), 2);
      v_inc_suggested := round(coalesce((v_inc->>'suggested_price')::numeric, 0), 2);

      if v_inc_name = '' or v_inc_sku = '' then
        raise exception 'Check the trade items.';
      end if;
      if v_inc_qty is null or v_inc_qty < 1 then
        raise exception 'Check the trade item quantity.';
      end if;
      if v_inc_cost < 0 then
        raise exception 'Check the trade item cost.';
      end if;
      if exists (select 1 from public.items where id = v_inc_id) then
        raise exception '% already exists in stock.', v_inc_name;
      end if;

      insert into public.items (
        id, sku, name, category, qty, cost, cost_pending,
        msrp, market_price, suggested_price, trade_sale_id, trade_initial_qty
      )
      values (
        v_inc_id, v_inc_sku, v_inc_name, v_inc_category, v_inc_qty, v_inc_cost, v_inc_cost_pending,
        v_inc_msrp, v_inc_market, v_inc_suggested, v_sale_id, v_inc_qty
      );
    end loop;
  else
    select count(*) into v_existing_count
    from public.items
    where trade_sale_id = v_sale_id;

    if v_existing_count <> v_incoming_count then
      raise exception 'Incoming trade quantities cannot be changed after recording. Void and re-enter the trade instead.';
    end if;

    for v_inc in select value from jsonb_array_elements(v_incoming_list)
    loop
      v_inc_id := nullif(v_inc->>'id', '')::uuid;
      v_inc_sku := btrim(coalesce(v_inc->>'sku', ''));
      v_inc_name := btrim(coalesce(v_inc->>'name', ''));
      v_inc_category := coalesce(nullif(btrim(v_inc->>'category'), ''), 'Singles');
      v_inc_qty := (v_inc->>'qty')::integer;
      v_inc_cost_pending := coalesce((v_inc->>'cost_pending')::boolean, false);
      v_inc_cost := case when v_inc_cost_pending then 0 else round(coalesce((v_inc->>'cost')::numeric, 0), 2) end;
      v_inc_msrp := round(coalesce((v_inc->>'msrp')::numeric, 0), 2);
      v_inc_market := round(coalesce((v_inc->>'market_price')::numeric, 0), 2);
      v_inc_suggested := round(coalesce((v_inc->>'suggested_price')::numeric, 0), 2);

      if v_inc_id is null or v_inc_name = '' or v_inc_sku = '' then
        raise exception 'Check the trade items.';
      end if;
      if v_inc_qty is null or v_inc_qty < 1 then
        raise exception 'Check the trade item quantity.';
      end if;
      if v_inc_cost < 0 then
        raise exception 'Check the trade item cost.';
      end if;

      select * into v_existing_inc
      from public.items
      where id = v_inc_id and trade_sale_id = v_sale_id
      for update;

      if not found or coalesce(v_existing_inc.trade_initial_qty, v_existing_inc.qty) <> v_inc_qty then
        raise exception 'Incoming trade quantities cannot be changed after recording. Void and re-enter the trade instead.';
      end if;

      -- Preserve current in-stock qty while updating metadata & allocated cost.
      update public.items
      set
        sku = v_inc_sku,
        name = v_inc_name,
        category = v_inc_category,
        cost = v_inc_cost,
        cost_pending = v_inc_cost_pending,
        msrp = v_inc_msrp,
        market_price = v_inc_market,
        suggested_price = v_inc_suggested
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

create function public.void_sale(p_sale_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_outgoing public.items%rowtype;
  v_inc public.items%rowtype;
  v_remove_qty integer;
begin
  select * into v_sale
  from public.sales
  where id = p_sale_id
  for update;

  if not found then
    raise exception 'Sale not found.';
  end if;

  -- Verify all incoming trade-in items still have enough stock before mutating.
  for v_inc in
    select *
    from public.items
    where trade_sale_id = p_sale_id
    order by id
    for update
  loop
    v_remove_qty := coalesce(v_inc.trade_initial_qty, v_inc.qty);
    if v_inc.qty < v_remove_qty then
      raise exception '% has already been sold or adjusted. Restore its stock before voiding this trade.', v_inc.name;
    end if;
  end loop;

  -- Restore outgoing stock if deducted.
  if v_sale.deducted and v_sale.item_id is not null then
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

  -- Remove or reduce incoming trade-in items.
  for v_inc in
    select *
    from public.items
    where trade_sale_id = p_sale_id
    order by id
  loop
    v_remove_qty := coalesce(v_inc.trade_initial_qty, v_inc.qty);
    if v_inc.qty = v_remove_qty then
      delete from public.items where id = v_inc.id;
    else
      update public.items
      set
        qty = qty - v_remove_qty,
        trade_sale_id = null,
        trade_initial_qty = null
      where id = v_inc.id;
    end if;
  end loop;

  delete from public.sales where id = p_sale_id;

  return jsonb_build_object(
    'sale_id', p_sale_id,
    'photo_path', v_sale.photo_path
  );
end;
$$;

revoke all on function public.void_sale(uuid) from public, anon;
grant execute on function public.void_sale(uuid) to authenticated;

create function public.deduct_pending_sales(
  p_scope text default 'all',
  p_show_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rec record;
  v_item public.items%rowtype;
  v_sale_count integer := 0;
  v_unit_count integer := 0;
begin
  if p_scope not in ('all', 'direct', 'show') then
    raise exception 'Invalid scope. Expected all, direct, or show.';
  end if;
  if p_scope = 'show' and p_show_id is null then
    raise exception 'show_id is required when scope is show.';
  end if;

  -- Lock matching pending sales first so totals stay consistent.
  perform 1
  from public.sales
  where item_id is not null
    and deducted = false
    and (
      p_scope = 'all'
      or (p_scope = 'direct' and show_id is null)
      or (p_scope = 'show' and show_id = p_show_id)
    )
  for update;

  for v_rec in
    select item_id, sum(qty)::integer as total_qty
    from public.sales
    where item_id is not null
      and deducted = false
      and (
        p_scope = 'all'
        or (p_scope = 'direct' and show_id is null)
        or (p_scope = 'show' and show_id = p_show_id)
      )
    group by item_id
    order by item_id
  loop
    select * into v_item
    from public.items
    where id = v_rec.item_id
    for update;

    if not found then
      raise exception 'A linked item is no longer in stock. Restore it or leave stock unchanged.';
    end if;
    if v_item.qty < v_rec.total_qty then
      raise exception '% has only % units available.', v_item.name, v_item.qty;
    end if;

    update public.items
    set qty = qty - v_rec.total_qty
    where id = v_rec.item_id;

    v_unit_count := v_unit_count + v_rec.total_qty;
  end loop;

  update public.sales
  set deducted = true
  where item_id is not null
    and deducted = false
    and (
      p_scope = 'all'
      or (p_scope = 'direct' and show_id is null)
      or (p_scope = 'show' and show_id = p_show_id)
    );

  get diagnostics v_sale_count = row_count;

  return jsonb_build_object(
    'deducted_sales', v_sale_count,
    'deducted_units', v_unit_count
  );
end;
$$;

revoke all on function public.deduct_pending_sales(text, uuid) from public, anon;
grant execute on function public.deduct_pending_sales(text, uuid) to authenticated;

create function public.allocate_item_cost(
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
  set
    cost = round(p_cost, 2),
    cost_pending = false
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

-- 7. Backfill from inventory_workspaces (dropping sessions & scans) ----------

do $$
declare
  v_data jsonb;
  v_expected_items integer := 0;
  v_expected_shows integer := 0;
  v_expected_sales integer := 0;
  v_actual_items integer := 0;
  v_actual_shows integer := 0;
  v_actual_sales integer := 0;
begin
  if to_regclass('public.inventory_workspaces') is not null then
    select data into v_data
    from public.inventory_workspaces
    limit 1;
  end if;

  if v_data is not null then
    v_expected_items := coalesce(jsonb_array_length(v_data->'items'), 0);
    v_expected_shows := coalesce(jsonb_array_length(v_data->'shows'), 0);
    v_expected_sales := coalesce(jsonb_array_length(v_data->'sales'), 0);

    -- Settings
    insert into public.settings (id, fees, options, categories, vehicle)
    values (
      'main',
      case when jsonb_typeof(v_data->'fees') = 'array' then v_data->'fees' else '[]'::jsonb end,
      case when jsonb_typeof(v_data->'options') = 'object' then v_data->'options' else '{}'::jsonb end,
      case
        when jsonb_typeof(v_data->'categories') = 'array' then
          coalesce(
            (select array_agg(elem) from jsonb_array_elements_text(v_data->'categories') as elem),
            array['Pokémon', 'Supplies', 'Other']
          )
        else array['Pokémon', 'Supplies', 'Other']
      end,
      case when jsonb_typeof(v_data->'vehicle') = 'object' then v_data->'vehicle' else '{}'::jsonb end
    )
    on conflict (id) do update
    set
      fees = excluded.fees,
      options = excluded.options,
      categories = excluded.categories,
      vehicle = excluded.vehicle;

    -- Shows
    insert into public.shows (
      id, name, event_date, table_fee, km, litres_per_100km, fuel_price, extras, day_costs
    )
    select
      coalesce(nullif(s->>'id', '')::uuid, gen_random_uuid()),
      coalesce(nullif(btrim(s->>'name'), ''), 'Show ' || coalesce(nullif(s->>'date', ''), current_date::text)),
      coalesce(nullif(s->>'date', '')::date, current_date),
      greatest(0, round(coalesce((s->>'fee')::numeric, 0), 2)),
      greatest(0, round(coalesce((s->>'km')::numeric, 0), 2)),
      greatest(0, round(coalesce((s->>'litres')::numeric, 0), 2)),
      greatest(0, round(coalesce((s->>'fuelPrice')::numeric, 0), 3)),
      case
        when coalesce((s->>'expenses')::numeric, 0) > 0 then
          (case when jsonb_typeof(s->'extras') = 'array' then s->'extras' else '[]'::jsonb end)
          || jsonb_build_array(jsonb_build_object('label', 'Other expenses', 'amount', (s->>'expenses')::numeric))
        when jsonb_typeof(s->'extras') = 'array' then s->'extras'
        else '[]'::jsonb
      end,
      case when jsonb_typeof(s->'dayCosts') = 'array' then s->'dayCosts' else '[]'::jsonb end
    from jsonb_array_elements(coalesce(v_data->'shows', '[]'::jsonb)) as s;

    -- Items (trade_sale_id linked after sales are inserted)
    insert into public.items (
      id, sku, name, category, qty, cost, cost_pending, msrp, market_price, suggested_price
    )
    select
      coalesce(nullif(i->>'id', '')::uuid, gen_random_uuid()),
      coalesce(nullif(btrim(i->>'sku'), ''), 'DB-' || upper(left(coalesce(i->>'id', gen_random_uuid()::text), 8))),
      coalesce(nullif(btrim(i->>'name'), ''), 'Unnamed item'),
      coalesce(nullif(btrim(i->>'category'), ''), 'Pokémon'),
      greatest(0, coalesce((i->>'qty')::integer, 0)),
      greatest(0, round(coalesce((i->>'cost')::numeric, 0), 2)),
      coalesce((i->>'costPending')::boolean, false),
      greatest(0, round(coalesce((i->>'msrp')::numeric, 0), 2)),
      greatest(0, round(coalesce((i->>'market')::numeric, 0), 2)),
      greatest(0, round(coalesce((i->>'suggested')::numeric, 0), 2))
    from jsonb_array_elements(coalesce(v_data->'items', '[]'::jsonb)) as i;

    -- Sales
    insert into public.sales (
      id, sale_date, channel, show_id, item_id, sku, name,
      qty, unit_price, unit_cost, unit_fee, payment_method, deducted
    )
    select
      coalesce(nullif(s->>'id', '')::uuid, gen_random_uuid()),
      coalesce(nullif(s->>'date', '')::date, current_date),
      case when nullif(s->>'showId', '') is not null then 'show' else 'direct' end,
      (select sh.id from public.shows sh where sh.id = nullif(s->>'showId', '')::uuid),
      (select it.id from public.items it where it.id = nullif(s->>'itemId', '')::uuid),
      coalesce(btrim(s->>'sku'), ''),
      coalesce(nullif(btrim(s->>'name'), ''), 'Unnamed item'),
      greatest(1, coalesce((s->>'qty')::integer, 1)),
      greatest(0, round(coalesce((s->>'price')::numeric, 0), 2)),
      greatest(0, round(coalesce((s->>'cost')::numeric, 0), 2)),
      greatest(0, round(coalesce((s->>'fee')::numeric, 0), 2)),
      case
        when s->>'payment' in ('cash', 'trade', 'mixed', 'card') then s->>'payment'
        else 'cash'
      end,
      coalesce((s->>'deducted')::boolean, true)
    from jsonb_array_elements(coalesce(v_data->'sales', '[]'::jsonb)) as s;

    -- Link trade-in items to their originating trade sale if present
    update public.items it
    set
      trade_sale_id = link.sale_id,
      trade_initial_qty = greatest(1, link.initial_qty)
    from (
      select
        (s->>'id')::uuid as sale_id,
        (inc->>'id')::uuid as item_id,
        coalesce((inc->>'qty')::integer, 1) as initial_qty
      from jsonb_array_elements(coalesce(v_data->'sales', '[]'::jsonb)) as s,
           jsonb_array_elements(coalesce(s->'incoming', '[]'::jsonb)) as inc
      where nullif(s->>'id', '') is not null and nullif(inc->>'id', '') is not null
    ) as link
    where it.id = link.item_id
      and exists (select 1 from public.sales sa where sa.id = link.sale_id);

    -- Verify backfilled counts before dropping legacy tables
    select count(*) into v_actual_items from public.items;
    select count(*) into v_actual_shows from public.shows;
    select count(*) into v_actual_sales from public.sales;

    if v_actual_items <> v_expected_items
       or v_actual_shows <> v_expected_shows
       or v_actual_sales <> v_expected_sales then
      raise exception 'Backfill count mismatch (items %/%, shows %/%, sales %/%).',
        v_actual_items, v_expected_items,
        v_actual_shows, v_expected_shows,
        v_actual_sales, v_expected_sales;
    end if;
  else
    insert into public.settings (id) values ('main') on conflict (id) do nothing;
  end if;
end;
$$;

-- 8. Drop legacy single-document tables and RPC ------------------------------

drop function if exists public.save_inventory_trade(bigint, jsonb, uuid, text);
drop table if exists public.inventory_trade_photos;
drop table if exists public.inventory_workspaces;
