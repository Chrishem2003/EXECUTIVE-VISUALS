-- Owner-only administration security foundation for the isolated staging project.
-- Applied to Supabase project ceqghiznfcwntvhmtfkm on 2026-11-29.
-- All authenticated reads require the verified owner role and AAL2.
-- Authenticated and anonymous users receive no write privileges.

begin;

alter table executive_visuals.platform_admins enable row level security;
drop policy if exists platform_admins_self_select on executive_visuals.platform_admins;
drop policy if exists platform_admins_require_aal2 on executive_visuals.platform_admins;
drop policy if exists platform_admins_owner_select on executive_visuals.platform_admins;
create policy platform_admins_owner_select
  on executive_visuals.platform_admins
  for select to authenticated
  using ((select auth.uid()) = user_id and role = 'owner');
create policy platform_admins_require_aal2
  on executive_visuals.platform_admins
  as restrictive for select to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2');
grant select on executive_visuals.platform_admins to authenticated;
revoke insert, update, delete, truncate, references, trigger
  on executive_visuals.platform_admins from authenticated, anon;

alter table executive_visuals.financial_admin_audit enable row level security;
drop policy if exists financial_admin_audit_admin_select on executive_visuals.financial_admin_audit;
drop policy if exists financial_admin_audit_require_aal2 on executive_visuals.financial_admin_audit;
drop policy if exists financial_admin_audit_owner_select on executive_visuals.financial_admin_audit;
create policy financial_admin_audit_owner_select
  on executive_visuals.financial_admin_audit
  for select to authenticated
  using (exists (
    select 1 from executive_visuals.platform_admins a
    where a.user_id = (select auth.uid()) and a.role = 'owner'
  ));
create policy financial_admin_audit_require_aal2
  on executive_visuals.financial_admin_audit
  as restrictive for select to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2');
grant select on executive_visuals.financial_admin_audit to authenticated;
revoke insert, update, delete, truncate, references, trigger
  on executive_visuals.financial_admin_audit from authenticated, anon;

create table if not exists executive_visuals.owner_security_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_.-]{2,95}$'),
  subject_id text not null default '',
  assurance_level text not null default 'aal1' check (assurance_level in ('aal1','aal2','unknown')),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists owner_security_events_created_idx
  on executive_visuals.owner_security_events(created_at desc);
create index if not exists owner_security_events_actor_idx
  on executive_visuals.owner_security_events(actor_id, created_at desc);
alter table executive_visuals.owner_security_events enable row level security;
drop policy if exists owner_security_events_owner_select on executive_visuals.owner_security_events;
drop policy if exists owner_security_events_require_aal2 on executive_visuals.owner_security_events;
create policy owner_security_events_owner_select
  on executive_visuals.owner_security_events
  for select to authenticated
  using (exists (
    select 1 from executive_visuals.platform_admins a
    where a.user_id = (select auth.uid()) and a.role = 'owner'
  ));
create policy owner_security_events_require_aal2
  on executive_visuals.owner_security_events
  as restrictive for select to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2');
grant select on executive_visuals.owner_security_events to authenticated;
revoke insert, update, delete, truncate, references, trigger
  on executive_visuals.owner_security_events from authenticated, anon;
create or replace function executive_visuals.prevent_owner_security_event_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  raise exception 'owner security events are append-only';
end
$function$;
drop trigger if exists owner_security_events_immutable on executive_visuals.owner_security_events;
create trigger owner_security_events_immutable
  before update or delete on executive_visuals.owner_security_events
  for each row execute function executive_visuals.prevent_owner_security_event_mutation();

revoke create on schema executive_visuals from authenticated, anon;

commit;
