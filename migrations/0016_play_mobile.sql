-- Optional mobile on a play. Not required.
alter table play_sessions add column if not exists mobile text;
