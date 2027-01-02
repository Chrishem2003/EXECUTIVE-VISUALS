-- Batch 486: durable, recipient-scoped customer delivery grants.
-- Migration is staged as source only. Do not apply to production or shared staging
-- until the isolated staging review and explicit operator approval are complete.

create table if not exists executive_visuals.customer_delivery_handoff_grants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references executive_visuals.projects(id) on delete cascade,
  campaign_id text not null check (char_length(campaign_id) between 1 and 256),
  delivery_package_id text not null check (char_length(delivery_package_id) between 1 and 256),
  manifest_digest text not null check (manifest_digest ~ '^[a-f0-9]{64}$'),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  recipient_email text,
  asset_bindings jsonb not null check (jsonb_typeof(asset_bindings) = 'array'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint customer_delivery_grant_expiry check (expires_at > created_at),
  constraint customer_delivery_grant_revocation_pair check ((revoked_at is null) = (revoked_by is null))
);

create index if not exists customer_delivery_grants_project_created_idx
  on executive_visuals.customer_delivery_handoff_grants(project_id, created_at desc);
create index if not exists customer_delivery_grants_owner_created_idx
  on executive_visuals.customer_delivery_handoff_grants(owner_id, created_at desc);
create index if not exists customer_delivery_grants_active_expiry_idx
  on executive_visuals.customer_delivery_handoff_grants(expires_at)
  where revoked_at is null;

create table if not exists executive_visuals.customer_delivery_handoff_events (
  id bigint generated always as identity primary key,
  grant_id uuid not null references executive_visuals.customer_delivery_handoff_grants(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references executive_visuals.projects(id) on delete cascade,
  event_type text not null check (event_type in (
    'created','download_authorized','download_denied','revoked','expired'
  )),
  actor_id uuid references auth.users(id) on delete set null,
  event_metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(event_metadata) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists customer_delivery_handoff_events_grant_idx
  on executive_visuals.customer_delivery_handoff_events(grant_id, created_at desc);
create index if not exists customer_delivery_handoff_events_project_idx
  on executive_visuals.customer_delivery_handoff_events(project_id, created_at desc);

alter table executive_visuals.customer_delivery_handoff_grants enable row level security;
alter table executive_visuals.customer_delivery_handoff_events enable row level security;
revoke all on executive_visuals.customer_delivery_handoff_grants from public, anon, authenticated;
revoke all on executive_visuals.customer_delivery_handoff_events from public, anon, authenticated;
grant select, insert, update on executive_visuals.customer_delivery_handoff_grants to service_role;
grant select, insert on executive_visuals.customer_delivery_handoff_events to service_role;
grant usage, select on sequence executive_visuals.customer_delivery_handoff_events_id_seq to service_role;

-- Event history is append-only, including for service-role clients.
create or replace function executive_visuals.reject_delivery_event_mutation()
returns trigger language plpgsql set search_path = pg_catalog
as $$
begin
  raise exception 'CUSTOMER_DELIVERY_EVENT_IMMUTABLE';
end;
$$;
revoke all on function executive_visuals.reject_delivery_event_mutation() from public, anon, authenticated;
create trigger customer_delivery_handoff_events_immutable
before update or delete on executive_visuals.customer_delivery_handoff_events
for each row execute function executive_visuals.reject_delivery_event_mutation();
