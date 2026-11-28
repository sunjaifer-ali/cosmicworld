-- Hourly play. Three stations. The charge is the rate times the time played.
alter table shop_settings
  add column if not exists hourly_rate integer not null default 80;

create table if not exists play_sessions (
  id serial primary key,
  station smallint not null,
  customer text not null,
  hourly_rate integer not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  amount numeric(12, 2),
  payment text,
  sale_id integer,
  constraint play_station_chk check (station between 1 and 3),
  constraint play_rate_chk check (hourly_rate > 0 and hourly_rate <= 500),
  constraint play_payment_chk check (payment is null or payment in ('cash', 'gpay')),
  constraint play_amount_chk check (amount is null or amount > 0)
);

create unique index if not exists play_open_station_idx
  on play_sessions (station)
  where ended_at is null;
