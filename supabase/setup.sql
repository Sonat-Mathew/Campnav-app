-- Campnav database setup. Paste the whole file into Supabase > SQL Editor and run it once.

-- Profiles: one per account. Roles change only through the functions below.
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  role text not null default 'user' check (role in ('user', 'admin', 'superadmin')),
  admin_status text not null default 'none' check (admin_status in ('none', 'pending', 'approved', 'rejected')),
  admin_note text,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin', 'superadmin'));
$$;
create or replace function public.is_superadmin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'superadmin');
$$;

create policy "own profile, or all for super-admin" on public.profiles
  for select using (id = auth.uid() or public.is_superadmin());

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (new.id, coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.set_display_name(name text) returns void
language sql security definer set search_path = public as $$
  update profiles set display_name = left(trim(name), 60) where id = auth.uid();
$$;

create or replace function public.request_admin(note text) returns void
language sql security definer set search_path = public as $$
  update profiles set admin_status = 'pending', admin_note = left(note, 500)
  where id = auth.uid() and role = 'user';
$$;

create or replace function public.decide_admin(uid uuid, approve boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_superadmin() then raise exception 'Only the super-admin can do this'; end if;
  update profiles
  set role = case when approve then 'admin' else 'user' end,
      admin_status = case when approve then 'approved' else 'rejected' end
  where id = uid and role <> 'superadmin';
end $$;

-- Accounts waiting for approval, with their email, for the super-admin page.
create or replace function public.admin_requests()
returns table (id uuid, email text, display_name text, admin_note text, admin_status text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_superadmin() then raise exception 'Only the super-admin can do this'; end if;
  return query
    select p.id, u.email::text, p.display_name, p.admin_note, p.admin_status, p.role, p.created_at
    from profiles p join auth.users u on u.id = p.id
    where p.admin_status in ('pending', 'approved') or p.role <> 'user'
    order by p.admin_status = 'pending' desc, p.created_at desc;
end $$;

-- Campuses. Anyone can see published ones; owners see their own; the super-admin sees all.
create table public.campuses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
  name text not null check (length(name) between 2 and 120),
  place text check (length(place) <= 120),
  owner uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  published_version int,
  published_at timestamptz,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.campuses enable row level security;
create index campuses_name_idx on public.campuses (lower(name));

create policy "published, own, or super-admin" on public.campuses for select
  using ((published_version is not null and not hidden) or owner = auth.uid() or public.is_superadmin());
create policy "approved admins create campuses" on public.campuses for insert
  with check (public.is_admin() and owner = auth.uid());
create policy "owner or super-admin edits" on public.campuses for update
  using (owner = auth.uid() or public.is_superadmin());
create policy "owner or super-admin deletes" on public.campuses for delete
  using (owner = auth.uid() or public.is_superadmin());

-- Owners can't hide/unhide or change owner; they can only point published_version at an existing version or unpublish.
create or replace function public.protect_campus() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_superadmin() then
    new.hidden := old.hidden;
    new.owner := old.owner;
  end if;
  if new.published_version is distinct from old.published_version and new.published_version is not null
     and not exists (select 1 from map_versions v where v.campus_id = new.id and v.version = new.published_version) then
    raise exception 'No such version';
  end if;
  return new;
end $$;

-- Draft being edited in the studio: owner only.
create table public.campus_drafts (
  campus_id uuid primary key references public.campuses on delete cascade,
  map jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.campus_drafts enable row level security;
create policy "owner only" on public.campus_drafts for all
  using (exists (select 1 from campuses c where c.id = campus_id and c.owner = auth.uid()))
  with check (exists (select 1 from campuses c where c.id = campus_id and c.owner = auth.uid()));

-- Published versions. Readable when published (or by the owner / super-admin). Written only by publish().
create table public.map_versions (
  campus_id uuid references public.campuses on delete cascade,
  version int not null,
  map jsonb not null,
  note text,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (campus_id, version)
);
alter table public.map_versions enable row level security;
create policy "published, own, or super-admin" on public.map_versions for select
  using (exists (select 1 from campuses c where c.id = campus_id
    and ((c.published_version = version and not c.hidden) or c.owner = auth.uid() or public.is_superadmin())));

create trigger protect_campus before update on public.campuses
  for each row execute function public.protect_campus();

create or replace function public.publish(campus uuid, map jsonb, note text default null) returns int
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  if not exists (select 1 from campuses c where c.id = campus and c.owner = auth.uid()) or not is_admin() then
    raise exception 'Only the campus owner can publish';
  end if;
  select coalesce(max(version), 0) + 1 into v from map_versions where campus_id = campus;
  insert into map_versions (campus_id, version, map, note) values (campus, v, map, note);
  update campuses set published_version = v, published_at = now() where id = campus;
  return v;
end $$;

-- Bookmarks: each user's own.
create table public.bookmarks (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  campus_id uuid not null references public.campuses on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, campus_id)
);
alter table public.bookmarks enable row level security;
create policy "own bookmarks" on public.bookmarks for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Floor images: public bucket "maps", files under <campus id>/. Only the campus owner uploads or deletes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('maps', 'maps', true, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
create policy "campus owner uploads floor images" on storage.objects for insert to authenticated
  with check (bucket_id = 'maps' and exists (select 1 from public.campuses c
    where c.id::text = (storage.foldername(objects.name))[1] and c.owner = auth.uid()));
create policy "campus owner or super-admin lists floor images" on storage.objects for select to authenticated
  using (bucket_id = 'maps' and (public.is_superadmin() or exists (select 1 from public.campuses c
    where c.id::text = (storage.foldername(objects.name))[1] and c.owner = auth.uid())));
create policy "campus owner or super-admin deletes floor images" on storage.objects for delete to authenticated
  using (bucket_id = 'maps' and (public.is_superadmin() or exists (select 1 from public.campuses c
    where c.id::text = (storage.foldername(objects.name))[1] and c.owner = auth.uid())));

revoke execute on function public.decide_admin(uuid, boolean), public.admin_requests(), public.publish(uuid, jsonb, text),
  public.request_admin(text), public.set_display_name(text) from public, anon;
grant execute on function public.decide_admin(uuid, boolean), public.admin_requests(), public.publish(uuid, jsonb, text),
  public.request_admin(text), public.set_display_name(text) to authenticated;

-- Table access for the API roles (newer Supabase projects don't grant it by default). The row rules above still apply.
grant usage on schema public to anon, authenticated;
grant select on public.campuses, public.map_versions to anon, authenticated;
grant select on public.profiles to authenticated;
grant insert, update, delete on public.campuses to authenticated;
grant select, insert, update, delete on public.campus_drafts to authenticated;
grant select, insert, delete on public.bookmarks to authenticated;
grant execute on function public.is_admin(), public.is_superadmin() to anon, authenticated;
