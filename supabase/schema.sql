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
