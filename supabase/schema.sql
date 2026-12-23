-- MyClothAI schema — paste into Supabase → SQL Editor → Run

-- ── Clothing items ─────────────────────────────────────────────
create table if not exists public.items (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  image_path   text not null,
  name         text not null default 'Untitled piece',
  category     text not null check (category in ('top','bottom','dress','outerwear','shoes','bag','accessory')),
  subcategory  text not null default '',
  colors       text[] not null default '{}',
  pattern      text not null default 'solid',
  material     text not null default '',
  style_tags   text[] not null default '{}',
  seasons      text[] not null default '{}',
  formality    int  not null default 3 check (formality between 1 and 5),
  notes        text not null default '',
  created_at   timestamptz not null default now()
);
create index if not exists items_user_idx on public.items(user_id, created_at desc);

-- ── Saved outfits ──────────────────────────────────────────────
create table if not exists public.outfits (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name          text not null,
  occasion      text not null default '',
  item_ids      uuid[] not null,
  why_it_works  text not null default '',
  styling_tip   text not null default '',
  created_at    timestamptz not null default now()
);
create index if not exists outfits_user_idx on public.outfits(user_id, created_at desc);

-- ── Row level security: each user only sees their own wardrobe ─
alter table public.items   enable row level security;
alter table public.outfits enable row level security;

drop policy if exists "own items" on public.items;
create policy "own items" on public.items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own outfits" on public.outfits;
create policy "own outfits" on public.outfits
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ── Storage: private bucket, files stored under <user_id>/... ──
insert into storage.buckets (id, name, public)
values ('wardrobe', 'wardrobe', false)
on conflict (id) do nothing;

drop policy if exists "wardrobe read own"   on storage.objects;
drop policy if exists "wardrobe insert own" on storage.objects;
drop policy if exists "wardrobe delete own" on storage.objects;

create policy "wardrobe read own" on storage.objects for select
  using (bucket_id = 'wardrobe' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "wardrobe insert own" on storage.objects for insert
  with check (bucket_id = 'wardrobe' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "wardrobe delete own" on storage.objects for delete
  using (bucket_id = 'wardrobe' and (storage.foldername(name))[1] = auth.uid()::text);

-- ── Profiles ───────────────────────────────────────────────────
create table if not exists public.profiles (
  id               uuid primary key references auth.users(id) on delete cascade,
  display_name     text not null default '',
  avatar_url       text,                       -- picture from Google sign-in, if any
  avatar_path      text,                       -- uploaded picture in the "wardrobe" bucket (wins over avatar_url)
  style_focus      text not null default 'any' check (style_focus in ('any', 'womenswear', 'menswear')),
  favorite_styles  text[] not null default '{}',
  sizes            jsonb not null default '{}'::jsonb,   -- {"top":"M","bottom":"32","shoes":"9"}
  city             text not null default '',
  studio_default   boolean not null default true,       -- studio shots switch starts on/off
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

alter table public.profiles enable row level security;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

-- Keep updated_at current.
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Create a profile automatically for every new account (name + photo come from Google when available).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1), ''),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Profiles for accounts that already exist.
insert into public.profiles (id, display_name, avatar_url)
select u.id,
       coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1), ''),
       u.raw_user_meta_data->>'avatar_url'
from auth.users u
on conflict (id) do nothing;

-- Brand + wear-for tags
alter table public.items add column if not exists brand text not null default '';
alter table public.items add column if not exists wear_tags text[] not null default '{}';
