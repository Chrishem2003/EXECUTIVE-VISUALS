-- Secure owner identity registry and verified-email bootstrap.
-- The owner email is seeded out-of-band in the private registry table.
-- Do not place an owner email, password, key, or token in this migration.

begin;

create table if not exists executive_visuals.platform_owner_identity (
  singleton boolean primary key default true check (singleton is true),
  email text not null unique check (email = lower(btrim(email))),
  created_at timestamptz not null default now()
);
alter table executive_visuals.platform_owner_identity enable row level security;
revoke all on executive_visuals.platform_owner_identity from public, anon, authenticated;

create unique index if not exists platform_admins_single_owner_idx
  on executive_visuals.platform_admins(role)
  where role='owner';

create or replace function executive_visuals.bootstrap_verified_platform_owner()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  configured_owner_email text;
  inserted_rows integer := 0;
begin
  select lower(btrim(email))
    into configured_owner_email
    from executive_visuals.platform_owner_identity
    where singleton is true;

  if configured_owner_email is null
     or new.email_confirmed_at is null
     or lower(btrim(coalesce(new.email,''))) <> configured_owner_email then
    return new;
  end if;

  insert into executive_visuals.platform_admins(user_id,role,granted_by,reason)
  values(new.id,'owner',null,'Verified platform owner email bootstrap')
  on conflict(user_id) do nothing;

  get diagnostics inserted_rows = row_count;

  if inserted_rows > 0 then
    insert into executive_visuals.financial_admin_audit(
      actor_id,actor_role,action,resource_type,resource_id,reason,metadata
    ) values (
      new.id,
      'owner',
      'platform_admin.owner_bootstrap',
      'platform_admin',
      new.id::text,
      'Verified owner email matched the configured platform owner identity',
      jsonb_build_object(
        'owner_email',configured_owner_email,
        'bootstrap_source','auth_email_confirmation'
      )
    );
  end if;

  return new;
end
$function$;

revoke all on function executive_visuals.bootstrap_verified_platform_owner() from public, anon, authenticated;

drop trigger if exists bootstrap_executive_visuals_platform_owner on auth.users;
create trigger bootstrap_executive_visuals_platform_owner
  after insert or update of email, email_confirmed_at on auth.users
  for each row
  execute function executive_visuals.bootstrap_verified_platform_owner();

commit;
