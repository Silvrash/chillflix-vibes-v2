-- Watch Together, extended to live football.
--
-- ## RUN THIS BY HAND, ONCE
--
-- Supabase project → SQL Editor → New query → paste → Run. Nothing in the app
-- runs migrations; this is the second and last time this project asks for that.
--
-- Until it is run, films, series and anime carry on working exactly as before —
-- nothing below changes an existing row or an existing column's meaning for
-- them. What will not work is opening a room on a match: the insert is rejected
-- by the `media_type` check constraint and the viewer sees the error Supabase
-- returned, via `partyErrorMessage`. That is the whole blast radius.
--
-- It is a separate file from watch-party.sql deliberately. That one is already
-- deployed, people have run it, and rewriting it would leave no way to tell
-- which half of it a given project has — so it stays as the original and this
-- one is additive, in `alter table`, and safe to run twice.

-- A match is a third kind of thing a room can be about, alongside a film and an
-- episode. The constraint has to be dropped and rewritten because Postgres has
-- no "add a value to a check constraint".
alter table public.watch_rooms
  drop constraint if exists watch_rooms_media_type_check;

alter table public.watch_rooms
  add constraint watch_rooms_media_type_check
  check (media_type in ('movie', 'tv', 'match'));

-- A match has no TMDB id, and storing its fixture id in `tmdb_id` would be a
-- column that lies about what it holds — the next person to read this table
-- would join it against something. So that column becomes nullable and the
-- fixture gets its own.
alter table public.watch_rooms
  alter column tmdb_id drop not null;

-- football-data.org's match id. Integer, like theirs, and the only field needed
-- to identify the match: the competition below is for rebuilding a readable URL,
-- not for finding anything.
alter table public.watch_rooms
  add column if not exists fixture_id integer;

-- "PL", "CL", "BL1". Kept so /together can link a room back to
-- /sports/[competition]/[fixture] without a second API call — which matters
-- because the free plan allows ten requests a minute for the whole deployment,
-- and a listing of twenty rooms would otherwise spend twice that drawing itself.
alter table public.watch_rooms
  add column if not exists competition_code text;

-- Each kind of room keeps its own identifier and nothing else. Written as NOT
-- VALID so that running this on a project with existing rows cannot fail on
-- data that predates the rule: new and updated rows are checked from now on,
-- and the old ones are left alone. To check the whole table as well, run
--   alter table public.watch_rooms validate constraint watch_rooms_subject_check;
-- and fix whatever it reports.
alter table public.watch_rooms
  drop constraint if exists watch_rooms_subject_check;

alter table public.watch_rooms
  add constraint watch_rooms_subject_check
  check (
    (media_type = 'match' and fixture_id is not null and tmdb_id is null)
    or (media_type in ('movie', 'tv') and tmdb_id is not null and fixture_id is null)
  )
  not valid;

-- The existing row-level security policies already cover this table as a whole
-- (select, insert and update are open to anyone — see the note in
-- watch-party.sql about why, and about not copying those policies anywhere that
-- matters). New columns on an existing table inherit them, so there is nothing
-- to add here.
