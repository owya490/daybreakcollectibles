-- Photos of the slab, card or sealed product itself, shown in the inventory and on the shop.
--
-- The bucket is public because shoppers are not signed in. Paths contain random ids, and only
-- staff can list, add or remove files. Trade reference photos stay in their own private bucket.

alter table public.items
  add column photos text[] not null default '{}'
    constraint items_photos_limit check (cardinality(photos) <= 6);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-photos', 'item-photos', true, 2097152, array['image/jpeg'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy item_photos_staff_select on storage.objects for select to authenticated
  using (bucket_id = 'item-photos' and (select public.is_staff()));
create policy item_photos_staff_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'item-photos' and (select public.is_staff()));
create policy item_photos_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'item-photos' and (select public.is_staff()));

-- The same listings as before, with photos as the last column.
create or replace view public.online_listings with (security_invoker = true) as
select l.*
from (
  select i.id, i.sku, i.name, i.category, i.set_name, i.card_number, i.rarity, i.variant,
         i.grader, i.grade, i.cert, i.condition, i.created_at,
         public.online_price(i.price, s.fee_rate, s.fee_fixed) as unit_amount,
         public.online_price(i.price, s.fee_rate, s.fee_fixed) - round(i.price * 100)::integer as unit_fee,
         i.qty - public.at_show_qty(i.id) - public.checkout_held_qty(i.id) as available,
         i.photos
  from public.items i
  cross join public.online_store s
  where i.qty > 0 and i.cost is not null and i.price > i.cost
) l
where l.available > 0;
