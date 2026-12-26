begin;

-- Support settings are validated in functions/admin/support.js using
-- online/busy/offline availability and an email notification address. The
-- earlier check constraints rejected those values, so every save that included
-- an online status or a notification email failed. Align the table with the
-- application rules.
alter table public.support_settings
  drop constraint if exists support_settings_agent_status;

update public.support_settings
   set agent_status = 'online'
 where agent_status = 'available';

alter table public.support_settings
  add constraint support_settings_agent_status
  check (agent_status in ('online', 'busy', 'offline'));

alter table public.support_settings
  drop constraint if exists support_settings_default_contact_format;

alter table public.support_settings
  add constraint support_settings_default_contact_format
  check (
    default_contact is null
    or (
      char_length(default_contact) <= 254
      and default_contact ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    )
  );

commit;
