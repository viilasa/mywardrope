-- MyClothAI · user profiles. Safe to run more than once (also included in schema.sql).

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
