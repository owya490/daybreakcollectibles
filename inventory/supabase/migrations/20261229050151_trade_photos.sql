-- Keep photos outside the frequently loaded stock document. A trade and its
-- reference photograph commit together, with the same revision check as stock.
create table public.inventory_trade_photos (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  jpeg text not null check (length(jpeg) between 24 and 2200000 and jpeg like 'data:image/jpeg;base64,/9j/%')
);
create index inventory_trade_photo_owner on public.inventory_trade_photos(owner_id);
alter table public.inventory_trade_photos enable row level security;
revoke all on public.inventory_trade_photos from anon, authenticated;
grant select, insert on public.inventory_trade_photos to authenticated;
create policy personal_photos on public.inventory_trade_photos for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create function public.save_inventory_trade(p_revision bigint, p_data jsonb, p_photo_id uuid, p_jpeg text)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare saved_revision bigint;
begin
  update public.inventory_workspaces set data=p_data, revision=revision+1
    where owner_id=(select auth.uid()) and revision=p_revision
    returning revision into saved_revision;
  if saved_revision is null then return null; end if;
  insert into public.inventory_trade_photos(id,jpeg) values(p_photo_id,p_jpeg);
  return saved_revision;
end;
$$;
revoke all on function public.save_inventory_trade(bigint,jsonb,uuid,text) from public, anon;
grant execute on function public.save_inventory_trade(bigint,jsonb,uuid,text) to authenticated;
