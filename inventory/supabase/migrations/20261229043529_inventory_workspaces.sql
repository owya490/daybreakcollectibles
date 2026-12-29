-- Run in the separate daybreak-inventory project.
create table public.inventory_workspaces (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  data jsonb not null check (jsonb_typeof(data) = 'object' and data ? 'items' and jsonb_typeof(data->'items') = 'array')
);
alter table public.inventory_workspaces enable row level security;
revoke all on public.inventory_workspaces from anon, authenticated;
grant select, insert, update(data, revision) on public.inventory_workspaces to authenticated;
create policy own_inventory on public.inventory_workspaces for all to authenticated
using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
