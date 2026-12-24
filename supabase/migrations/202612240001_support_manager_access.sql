begin;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.customer_admins
    where lower(email) = lower(coalesce(auth.email(), ''))
  );
$$;

create or replace function public.has_support_access()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_super_admin()
    or exists (
      select 1
      from public.admin_staff
      where user_id = auth.uid()
        and is_active
        and role = 'manager'
    );
$$;

revoke all on function public.is_super_admin() from public;
revoke all on function public.has_support_access() from public;
grant execute on function public.is_super_admin() to authenticated, service_role;
grant execute on function public.has_support_access() to authenticated, service_role;

-- Every Super Admin automatically gets an active support manager record so the
-- role is explicit in admin_staff as well as through the allowlist.
insert into public.admin_staff (user_id, role, is_active)
select u.id, 'manager', true
from auth.users u
join public.customer_admins a on lower(a.email) = lower(u.email)
on conflict (user_id) do update
  set role = 'manager',
      is_active = true,
      updated_at = now();

-- Signed-in Super Admins and active support managers may read/write support
-- data through RLS. Anonymous visitors and customers keep no privileges.
revoke all on public.support_conversations, public.support_messages, public.support_settings from anon, authenticated;
grant select, update on public.support_conversations to authenticated;
grant select, insert on public.support_messages to authenticated;
grant select, update on public.support_settings to authenticated;
grant select, insert, update, delete on public.support_conversations, public.support_messages, public.support_settings to service_role;

drop policy if exists "support access reads conversations" on public.support_conversations;
create policy "support access reads conversations" on public.support_conversations
  for select to authenticated using (public.has_support_access());
drop policy if exists "support access updates conversations" on public.support_conversations;
create policy "support access updates conversations" on public.support_conversations
  for update to authenticated using (public.has_support_access()) with check (public.has_support_access());

drop policy if exists "support access reads messages" on public.support_messages;
create policy "support access reads messages" on public.support_messages
  for select to authenticated using (public.has_support_access());
drop policy if exists "support access writes messages" on public.support_messages;
create policy "support access writes messages" on public.support_messages
  for insert to authenticated with check (public.has_support_access());

drop policy if exists "support access reads settings" on public.support_settings;
create policy "support access reads settings" on public.support_settings
  for select to authenticated using (public.has_support_access());
drop policy if exists "support access updates settings" on public.support_settings;
create policy "support access updates settings" on public.support_settings
  for update to authenticated using (public.has_support_access()) with check (public.has_support_access());

commit;
