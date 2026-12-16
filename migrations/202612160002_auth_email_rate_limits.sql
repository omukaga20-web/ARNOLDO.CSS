begin;

create table if not exists public.auth_email_rate_limits (
  key_hash text primary key,
  attempts integer not null check (attempts > 0),
  reset_at timestamptz not null,
  updated_at timestamptz not null default now()
);

revoke all on table public.auth_email_rate_limits from public;

commit;
