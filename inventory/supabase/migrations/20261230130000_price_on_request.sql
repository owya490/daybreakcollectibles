-- Items with no price yet are shown in the shop as "Price on request".
-- They are only in this view. Checkout sells from online_listings, which still
-- needs a price above cost, so nothing here can be bought until it is priced.
create view public.online_catalogue with (security_invoker = true) as
select l.id, l.sku, l.name, l.category, l.set_name, l.card_number, l.rarity, l.variant,
       l.grader, l.grade, l.cert, l.condition, l.created_at, l.unit_amount, l.available, l.photos, l.pieces
from public.online_listings l
union all
select r.*
from (
  select i.id, i.sku, i.name, i.category, i.set_name, i.card_number, i.rarity, i.variant,
         i.grader, i.grade, i.cert, i.condition, i.created_at,
         null::integer as unit_amount,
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
  where i.qty > 0 and i.price = 0
) r
where r.available > 0;

revoke all on public.online_catalogue from public, anon, authenticated;
grant select on public.online_catalogue to authenticated, service_role;
