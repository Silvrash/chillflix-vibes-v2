-- Watch Together: the one table the feature needs.
--
-- Run this once in your Supabase project (SQL Editor → New query → paste → Run),
-- then put the project URL and anon key in .env.local. Until you do, the feature
-- hides itself and the rest of the site is unaffected.
--
-- Rooms are ephemeral by nature — the live state (position, who is watching,
-- chat) travels over Realtime and is never written here. This table exists for
-- two narrower reasons: so /together can list rooms that are open right now, and
-- so the project registers database activity. A free Supabase project is paused
-- after a week of inactivity, and that inactivity is measured in database terms;
-- a party that only ever broadcast would be invisible to it.

create table if not exists public.watch_rooms (
  -- A short code, generated client-side, that is also the invite link. Not a
  -- uuid: this goes in a URL people read out to each other.
  id text primary key,
  host_name text not null default 'Someone',
  media_type text not null check (media_type in ('movie', 'tv')),
  tmdb_id integer not null,
  season integer,
  episode integer,
  title text not null,
  poster_path text,
  -- Unlisted rooms are reachable by link but never appear on /together.
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  -- Bumped by the host every half minute. A room whose host closed the tab stops
  -- being bumped and drops off the listing on its own, which is why there is no
  -- delete to get wrong.
  last_active_at timestamptz not null default now()
);

-- The listing query: public rooms touched recently, newest first.
create index if not exists watch_rooms_live_idx
  on public.watch_rooms (last_active_at desc)
  where is_public;

alter table public.watch_rooms enable row level security;

-- Anonymous and deliberately so: the site has no accounts of its own, and a
-- watch party is a link you share. Nothing here is private — a room row is a
-- title, an episode and a display name somebody typed.
--
-- The one thing worth noting is that update is open, so anyone could in
-- principle rename a room that is not theirs. The cost of that is cosmetic and
-- the alternative is an auth system this project does not have. Do not copy
-- these policies onto a table that holds anything that matters.
drop policy if exists "watch_rooms are readable by anyone" on public.watch_rooms;
create policy "watch_rooms are readable by anyone"
  on public.watch_rooms for select using (true);

drop policy if exists "anyone can open a watch room" on public.watch_rooms;
create policy "anyone can open a watch room"
  on public.watch_rooms for insert with check (true);

drop policy if exists "anyone can keep a watch room alive" on public.watch_rooms;
create policy "anyone can keep a watch room alive"
  on public.watch_rooms for update using (true) with check (true);
