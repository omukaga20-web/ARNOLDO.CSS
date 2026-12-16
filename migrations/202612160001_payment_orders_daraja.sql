begin;

create table if not exists public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  external_reference text not null unique,
  phone_number text not null,
  amount integer not null,
  items jsonb not null,
  status text not null default 'pending',
  provider_reference text,
  mpesa_receipt text,
  checkout_request_id text,
  callback_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  provider text not null default 'daraja',
  merchant_request_id text
);

alter table public.payment_orders
  add column if not exists provider text,
  add column if not exists merchant_request_id text;

update public.payment_orders
set provider = 'legacy_payhero'
where provider is null;

alter table public.payment_orders
  alter column provider set default 'daraja',
  alter column provider set not null;

do $$
begin
  if to_regclass('public.payhero_orders') is not null then
    insert into public.payment_orders (
      id,
      external_reference,
      phone_number,
      amount,
      items,
      status,
      provider_reference,
      mpesa_receipt,
      checkout_request_id,
      callback_payload,
      created_at,
      updated_at,
      provider
    )
    select
      id,
      external_reference,
      phone_number,
      amount,
      items,
      status,
      provider_reference,
      mpesa_receipt,
      checkout_request_id,
      callback_payload,
      created_at,
      updated_at,
      'legacy_payhero'
    from public.payhero_orders
    on conflict (external_reference) do nothing;
  end if;
end;
$$;

create index if not exists payment_orders_phone_created_idx
  on public.payment_orders (phone_number, created_at desc);

commit;
