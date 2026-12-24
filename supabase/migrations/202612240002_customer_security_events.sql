create table if not exists public.customer_security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event in (
    'signed_in',
    'passkey_added',
    'passkey_removed',
    'password_changed',
    'two_factor_enabled',
    'two_factor_disabled',
    'devices_signed_out',
    'email_change_requested'
  )),
  device_label text not null default '' check (char_length(device_label) <= 120),
  created_at timestamptz not null default now()
);

create index if not exists customer_security_events_user_created_idx
  on public.customer_security_events (user_id, created_at desc);

alter table public.customer_security_events enable row level security;

create policy "Customers can read their security activity"
  on public.customer_security_events for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Customers can record their security activity"
  on public.customer_security_events for insert
  to authenticated
  with check (user_id = (select auth.uid()));

revoke update, delete on public.customer_security_events from anon, authenticated;
