-- Card details, slab certification numbers, and protection against overwriting newer stock.

alter table public.items
  add column set_name text not null default '',
  add column card_number text not null default '',
  add column rarity text not null default '',
  add column variant text not null default '',
  add column grader text not null default '',
  add column grade text not null default '',
  add column cert text not null default '',
  add column condition text not null default '',
  add column acquired_on date,
  add column notes text not null default '',
  -- Identifies the row this came from in an imported file, so importing again updates it.
  add column source_key text not null default '',
  add column version integer not null default 1;

-- A certification number belongs to one physical slab.
create unique index items_cert_key on public.items (grader, cert) where cert <> '';
alter table public.items add constraint items_cert_single check (cert = '' or qty <= 1);

-- The inventory page saves whole items. Without this, saving a price on a page opened before an
-- online sale would put the sold card back in stock. Callers that send the version they loaded
-- are refused if the item has changed since; callers that do not send one are unaffected.
create function public.check_item_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.version <> old.version then
    raise exception using errcode = 'PT409', -- PostgREST answers 409 Conflict
      message = format('%s changed while this page was open. Reload and try again.', old.name);
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;
create trigger items_check_version
  before update on public.items
  for each row execute function public.check_item_version();
