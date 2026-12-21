begin;

alter table public.customer_orders
  add column if not exists mpesa_checkout_request_id text,
  add column if not exists mpesa_transaction_date timestamptz;

create table if not exists public.support_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  session_hash text,
  status text not null default 'active' check (status in ('active', 'open', 'resolved')),
  escalated boolean not null default false,
  contact_email text,
  contact_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint support_conversation_owner_check check ((user_id is not null) <> (session_hash is not null)),
  constraint support_conversation_contact_email_check check (contact_email is null or char_length(contact_email) <= 254),
  constraint support_conversation_contact_phone_check check (contact_phone is null or char_length(contact_phone) <= 24)
);

create index if not exists support_conversations_user_updated_idx
  on public.support_conversations (user_id, updated_at desc);
create index if not exists support_conversations_session_updated_idx
  on public.support_conversations (session_hash, updated_at desc);
create index if not exists support_conversations_status_updated_idx
  on public.support_conversations (status, updated_at desc);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 5000),
  created_at timestamptz not null default now()
);

create index if not exists support_messages_conversation_created_idx
  on public.support_messages (conversation_id, created_at desc);

create table if not exists public.support_settings (
  id boolean primary key default true check (id),
  ai_enabled boolean not null default true,
  greeting text not null default 'Hi there. How can we help with your shop today?',
  whatsapp_number text,
  updated_at timestamptz not null default now(),
  constraint support_settings_greeting_length check (char_length(greeting) between 1 and 240),
  constraint support_settings_whatsapp_format check (whatsapp_number is null or whatsapp_number ~ '^254[17][0-9]{8}$')
);

insert into public.support_settings (id)
values (true)
on conflict (id) do nothing;

alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_settings enable row level security;

revoke all on public.support_conversations, public.support_messages, public.support_settings from anon, authenticated;
grant select, insert, update, delete on public.support_conversations, public.support_messages, public.support_settings to service_role;

grant select, update on public.customer_orders to service_role;

commit;
