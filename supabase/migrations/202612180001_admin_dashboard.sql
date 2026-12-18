begin;

create table if not exists public.store_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(trim(name)) between 1 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  description text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.store_categories (name, slug, sort_order)
values ('Food & Groceries', 'food-groceries', 10), ('Beverages', 'beverages', 20),
  ('Fruits & Vegetables', 'fruits-vegetables', 30), ('Household Products', 'household-products', 40),
  ('Personal Care', 'personal-care', 50), ('Dairy Products', 'dairy-products', 60),
  ('Bakery', 'bakery', 70), ('Snacks', 'snacks', 80), ('Other', 'other', 90)
on conflict (slug) do nothing;

alter table public.store_products
  add column if not exists purchase_cost integer check (purchase_cost is null or purchase_cost >= 0),
  add column if not exists sku text,
  add column if not exists barcode text,
  add column if not exists is_featured boolean not null default false;
create unique index if not exists store_products_sku_unique_idx on public.store_products (sku) where sku is not null and sku <> '';
create unique index if not exists store_products_barcode_unique_idx on public.store_products (barcode) where barcode is not null and barcode <> '';

alter table public.store_settings
  add column if not exists store_name text not null default 'FAIDI STORES',
  add column if not exists contact_email text,
  add column if not exists phone_number text,
  add column if not exists business_address text,
  add column if not exists support_details text,
  add column if not exists delivery_enabled boolean not null default true,
  add column if not exists pickup_enabled boolean not null default true,
  add column if not exists currency text not null default 'KES',
  add column if not exists timezone text not null default 'Africa/Nairobi',
  add column if not exists opening_hours jsonb not null default '{}'::jsonb,
  add column if not exists notification_preferences jsonb not null default '{}'::jsonb;

create table if not exists public.admin_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('manager', 'inventory_staff', 'order_staff')),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.store_products(id) on delete set null,
  product_name text not null,
  previous_quantity integer not null check (previous_quantity >= 0),
  new_quantity integer not null check (new_quantity >= 0),
  adjustment integer not null check (adjustment <> 0),
  reason text not null check (char_length(trim(reason)) between 1 and 300),
  administrator_id uuid not null references auth.users(id) on delete restrict,
  administrator_email text not null,
  created_at timestamptz not null default now()
);
create index if not exists inventory_movements_product_created_idx on public.inventory_movements (product_id, created_at desc);

create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text not null default '',
  promotion_type text not null check (promotion_type in ('banner', 'percentage', 'fixed')),
  code text,
  discount_value integer,
  minimum_order integer not null default 0 check (minimum_order >= 0),
  banner_url text,
  starts_at timestamptz,
  ends_at timestamptz,
  usage_limit integer check (usage_limit is null or usage_limit >= 0),
  usage_count integer not null default 0 check (usage_count >= 0),
  is_active boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((promotion_type = 'banner' and code is null and discount_value is null) or (promotion_type = 'percentage' and code is not null and discount_value between 1 and 100) or (promotion_type = 'fixed' and code is not null and discount_value > 0)),
  check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create unique index if not exists promotions_code_unique_idx on public.promotions (lower(code)) where code is not null;
create index if not exists promotions_active_dates_idx on public.promotions (is_active, starts_at, ends_at);

create table if not exists public.customer_account_controls (
  user_id uuid primary key references auth.users(id) on delete cascade,
  is_suspended boolean not null default false,
  reason text not null default '',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_activity_logs (
  id uuid primary key default gen_random_uuid(),
  administrator_id uuid references auth.users(id) on delete set null,
  administrator_email text not null,
  action text not null check (char_length(trim(action)) between 1 and 100),
  entity_type text not null check (char_length(trim(entity_type)) between 1 and 80),
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_activity_logs_created_idx on public.admin_activity_logs (created_at desc);

create or replace function public.prevent_admin_activity_log_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Administrator activity logs are append-only';
end;
$$;
drop trigger if exists admin_activity_logs_immutable on public.admin_activity_logs;
create trigger admin_activity_logs_immutable before update or delete on public.admin_activity_logs
for each row execute function public.prevent_admin_activity_log_mutation();

create or replace function public.admin_adjust_inventory(
  p_product_id uuid,
  p_delta integer,
  p_reason text,
  p_administrator_id uuid,
  p_administrator_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.store_products%rowtype;
  v_new_quantity integer;
begin
  if p_delta is null or p_delta = 0 or abs(p_delta::bigint) > 100000 then
    raise exception 'Enter a valid stock adjustment';
  end if;
  if p_reason is null or char_length(trim(p_reason)) not between 1 and 300 then
    raise exception 'Enter an adjustment reason';
  end if;
  if p_administrator_id is null or p_administrator_email is null then
    raise exception 'Administrator identity is required';
  end if;

  select * into v_product from public.store_products where id = p_product_id for update;
  if not found then raise exception 'Product not found'; end if;
  v_new_quantity := v_product.stock_quantity + p_delta;
  if v_new_quantity < 0 then raise exception 'Stock cannot be negative'; end if;

  update public.store_products set stock_quantity = v_new_quantity, updated_at = now() where id = p_product_id;
  insert into public.inventory_movements (product_id, product_name, previous_quantity, new_quantity, adjustment, reason, administrator_id, administrator_email)
  values (p_product_id, v_product.name, v_product.stock_quantity, v_new_quantity, p_delta, trim(p_reason), p_administrator_id, lower(trim(p_administrator_email)));
  return jsonb_build_object('product_id', p_product_id, 'previous_quantity', v_product.stock_quantity, 'new_quantity', v_new_quantity);
end;
$$;

create or replace function public.admin_dashboard_metrics(p_start timestamptz, p_end timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := coalesce(p_start, now() - interval '30 days');
  v_end timestamptz := coalesce(p_end, now());
  v_result jsonb;
begin
  if v_end <= v_start or v_end - v_start > interval '367 days' then
    raise exception 'Choose a valid reporting period of 367 days or less';
  end if;

  select jsonb_build_object(
    'total_sales', coalesce((select sum(o.amount) from public.customer_orders o where o.payment_status = 'completed' and o.created_at >= v_start and o.created_at < v_end), 0),
    'today_sales', coalesce((select sum(o.amount) from public.customer_orders o where o.payment_status = 'completed' and o.created_at >= (date_trunc('day', now() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi')), 0),
    'total_orders', (select count(*) from public.customer_orders o where o.created_at >= v_start and o.created_at < v_end),
    'pending_orders', (select count(*) from public.customer_orders o where o.payment_status = 'pending' and o.created_at >= v_start and o.created_at < v_end),
    'total_customers', (select count(*) from public.customer_profiles),
    'total_products', (select count(*) from public.store_products where is_active),
    'low_stock_products', (select count(*) from public.store_products where is_active and stock_quantity <= 5),
    'out_of_stock_products', (select count(*) from public.store_products where is_active and stock_quantity = 0),
    'daily_sales', coalesce((
      select jsonb_agg(jsonb_build_object('date', to_char(days.day, 'YYYY-MM-DD'), 'sales', coalesce(sales.total, 0)) order by days.day)
      from generate_series((v_start at time zone 'Africa/Nairobi')::date, ((v_end - interval '1 microsecond') at time zone 'Africa/Nairobi')::date, interval '1 day') as days(day)
      left join lateral (
        select sum(o.amount) as total from public.customer_orders o
        where o.payment_status = 'completed' and (o.created_at at time zone 'Africa/Nairobi')::date = days.day::date
      ) sales on true
    ), '[]'::jsonb),
    'best_selling_products', coalesce((
      select jsonb_agg(jsonb_build_object('name', products.name, 'quantity', products.quantity, 'sales', products.sales) order by products.quantity desc)
      from (
        select item.value->>'name' as name,
          sum(case when coalesce(item.value->>'quantity', '') ~ '^[0-9]+$' then (item.value->>'quantity')::integer else 0 end) as quantity,
          sum(case when coalesce(item.value->>'quantity', '') ~ '^[0-9]+$' and coalesce(item.value->>'price', '') ~ '^[0-9]+$' then (item.value->>'quantity')::integer * (item.value->>'price')::integer else 0 end) as sales
        from public.customer_orders o cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end) item(value)
        where o.payment_status = 'completed' and o.created_at >= v_start and o.created_at < v_end
        group by item.value->>'name' order by quantity desc limit 5
      ) products
    ), '[]'::jsonb),
    'payment_totals', coalesce((
      select jsonb_object_agg(status.payment_status, status.total)
      from (select payment_status, count(*) as total from public.customer_orders where created_at >= v_start and created_at < v_end group by payment_status) status
    ), '{}'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

alter table public.store_categories enable row level security;
alter table public.admin_staff enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.promotions enable row level security;
alter table public.customer_account_controls enable row level security;
alter table public.admin_activity_logs enable row level security;

revoke all on public.store_categories, public.admin_staff, public.inventory_movements, public.promotions, public.customer_account_controls, public.admin_activity_logs from anon, authenticated;
grant all on public.store_categories, public.admin_staff, public.inventory_movements, public.promotions, public.customer_account_controls, public.admin_activity_logs to service_role;
grant select, insert, update, delete on public.store_categories, public.promotions to service_role;
grant select, insert on public.inventory_movements, public.admin_activity_logs to service_role;
grant select, insert, update on public.admin_staff, public.customer_account_controls to service_role;

revoke all on function public.admin_adjust_inventory(uuid, integer, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_adjust_inventory(uuid, integer, text, uuid, text) to service_role;
revoke all on function public.admin_dashboard_metrics(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_dashboard_metrics(timestamptz, timestamptz) to service_role;

commit;
