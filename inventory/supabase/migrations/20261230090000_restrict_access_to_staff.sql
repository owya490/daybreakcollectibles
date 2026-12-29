-- Limit the inventory to named staff accounts.
--
-- The original policies let any signed-in account read and change everything. Sign-ups are
-- open on this project and its publishable key is in the repository, so that was not enough.
-- Add another person with: insert into public.staff (user_id) select id from auth.users where email = '...';

create table public.staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.staff enable row level security;
revoke all on public.staff from public, anon, authenticated;

insert into public.staff (user_id)
select id from auth.users where email = 'inventory@daybreak.invalid';

-- Stop here rather than lock everyone out.
do $$
begin
  if not exists (select 1 from public.staff) then
    raise exception 'The inventory account was not found, so no staff could be added.';
  end if;
end;
$$;

create function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff where user_id = (select auth.uid()));
$$;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

alter policy shows_authenticated_all on public.shows
  using ((select public.is_staff())) with check ((select public.is_staff()));
alter policy items_authenticated_all on public.items
  using ((select public.is_staff())) with check ((select public.is_staff()));
alter policy sales_authenticated_all on public.sales
  using ((select public.is_staff())) with check ((select public.is_staff()));
alter policy settings_authenticated_all on public.settings
  using ((select public.is_staff())) with check ((select public.is_staff()));

alter policy trade_photos_authenticated_select on storage.objects
  using (bucket_id = 'trade-photos' and (select public.is_staff()));
alter policy trade_photos_authenticated_insert on storage.objects
  with check (bucket_id = 'trade-photos' and (select public.is_staff()));
alter policy trade_photos_authenticated_update on storage.objects
  using (bucket_id = 'trade-photos' and (select public.is_staff()))
  with check (bucket_id = 'trade-photos' and (select public.is_staff()));
alter policy trade_photos_authenticated_delete on storage.objects
  using (bucket_id = 'trade-photos' and (select public.is_staff()));
