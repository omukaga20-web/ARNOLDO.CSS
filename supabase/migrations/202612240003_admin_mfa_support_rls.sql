begin;

-- Admin and support tools already require a session that completed two-step
-- verification (aal2). Mirror that requirement in row level security so a
-- stolen aal1 session token cannot read or change support data directly
-- through the PostgREST API.
create or replace function public.has_support_access()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (select auth.jwt() ->> 'aal') = 'aal2'
    and (
      public.is_super_admin()
      or exists (
        select 1
        from public.admin_staff
        where user_id = auth.uid()
          and is_active
          and role = 'manager'
      )
    );
$$;

revoke all on function public.has_support_access() from public;
grant execute on function public.has_support_access() to authenticated, service_role;

commit;
