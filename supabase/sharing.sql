-- Live location sharing. Paste into Supabase > SQL Editor and run once, after setup.sql.
-- Positions are never stored: they travel over Realtime broadcast while the app or site is open.
-- Topics (private channels):
--   share:<user id>     that user's position, received only by the people they chose
--   campus:<campus id>  positions of everyone sharing with the whole campus, received by signed-in users

create table public.shares (
  owner uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  viewer uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner, viewer),
  check (owner <> viewer)
);
alter table public.shares enable row level security;
create policy "either side sees" on public.shares for select to authenticated using (owner = auth.uid() or viewer = auth.uid());
create policy "share my own" on public.shares for insert to authenticated with check (owner = auth.uid());
create policy "either side stops" on public.shares for delete to authenticated using (owner = auth.uid() or viewer = auth.uid());
grant select, insert, delete on public.shares to authenticated;

-- An account by its exact email, to share with. Gives only the id and display name.
create or replace function public.find_person(p_email text) returns table (id uuid, display_name text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name from profiles p join auth.users u on u.id = p.id
  where auth.uid() is not null and lower(u.email) = lower(trim(p_email)) and p.id <> auth.uid();
$$;
-- My shares in both directions, with names.
create or replace function public.my_shares() returns table (owner uuid, viewer uuid, owner_name text, viewer_name text)
language sql stable security definer set search_path = public as $$
  select s.owner, s.viewer, po.display_name, pv.display_name
  from shares s join profiles po on po.id = s.owner join profiles pv on pv.id = s.viewer
  where s.owner = auth.uid() or s.viewer = auth.uid();
$$;
revoke execute on function public.find_person(text), public.my_shares() from public, anon;
grant execute on function public.find_person(text), public.my_shares() to authenticated;

create policy "receive shared positions" on realtime.messages for select to authenticated using (
  realtime.messages.extension = 'broadcast' and (
    (select realtime.topic()) = 'share:' || auth.uid()::text
    or exists (select 1 from public.shares s where s.viewer = auth.uid() and (select realtime.topic()) = 'share:' || s.owner::text)
    or exists (select 1 from public.campuses c where (select realtime.topic()) = 'campus:' || c.id::text and c.published_version is not null and not c.hidden)
  ));
create policy "send own position" on realtime.messages for insert to authenticated with check (
  realtime.messages.extension = 'broadcast' and (
    (select realtime.topic()) = 'share:' || auth.uid()::text
    or exists (select 1 from public.campuses c where (select realtime.topic()) = 'campus:' || c.id::text and c.published_version is not null and not c.hidden)
  ));
