-- Brand and "wear for" tags (work, home, outside, ...) on each clothing item.
-- Run once in the Supabase SQL Editor. Safe to run again.
alter table public.items add column if not exists brand text not null default '';
alter table public.items add column if not exists wear_tags text[] not null default '{}';
