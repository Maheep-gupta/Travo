-- Index for the session list (no schema change: schema_version stays 4).
--
-- The app lists an owner's sessions newest first: order by updated_at desc,
-- id, limit 501, with RLS (sessions_owner_read) keeping owner_id =
-- owner_uid(). v1's sessions_owner_idx (owner_id) finds the rows but not in
-- that order, so every list read sorted all of the owner's sessions. This
-- index returns them already ordered. It also starts with owner_id, so it
-- serves everything sessions_owner_idx did (owner filters, the auth.users
-- cascade) and that index is dropped rather than kept as a second write on
-- every session upsert.
--
-- The connector's loadKnownSessions (host_id, provider, status <> 'ended')
-- already uses the v1 unique constraint's index (host_id, provider,
-- external_id), so nothing is added for it.
--
-- No grants, policies or data change. Plain (not concurrent) build: the
-- migration runs in a transaction and the table is small.

create index if not exists sessions_owner_updated_idx
  on public.sessions (owner_id, updated_at desc, id);
drop index if exists public.sessions_owner_idx;
