-- Campaign Factory immutable project revision history.
-- Apply only to the separately approved Executive Visuals staging database first.

create table if not exists executive_visuals.campaign_delivery_packs (
  id uuid primary key,
  project_id uuid not null references executive_visuals.projects(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  revision integer not null check (revision > 0),
  input_hash text not null check (input_hash ~ '^[a-f0-9]{64}$'),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  input jsonb not null check (jsonb_typeof(input)='object'),
  content jsonb not null check (jsonb_typeof(content)='object'),
  created_at timestamptz not null default now(),
  unique(project_id,revision)
);

create index if not exists ev_campaign_delivery_packs_project_revision_idx
  on executive_visuals.campaign_delivery_packs(project_id,revision desc);
create index if not exists ev_campaign_delivery_packs_creator_created_idx
  on executive_visuals.campaign_delivery_packs(created_by,created_at desc);

alter table executive_visuals.campaign_delivery_packs enable row level security;
revoke all on table executive_visuals.campaign_delivery_packs from public,anon,authenticated;
grant select,insert on table executive_visuals.campaign_delivery_packs to service_role;

create or replace function executive_visuals.prevent_campaign_delivery_pack_mutation()
returns trigger language plpgsql security invoker
set search_path=pg_catalog,executive_visuals
as $$
begin
 raise exception 'CAMPAIGN_DELIVERY_PACKS_IMMUTABLE' using errcode='55000';
end;
$$;

drop trigger if exists ev_campaign_delivery_packs_immutable on executive_visuals.campaign_delivery_packs;
create trigger ev_campaign_delivery_packs_immutable
 before update or delete on executive_visuals.campaign_delivery_packs
 for each row execute function executive_visuals.prevent_campaign_delivery_pack_mutation();

create or replace function executive_visuals.append_campaign_delivery_pack(
 p_id uuid,p_project_id uuid,p_created_by uuid,p_input_hash text,p_content_hash text,p_input jsonb,p_content jsonb
)
returns setof executive_visuals.campaign_delivery_packs
language plpgsql security invoker
set search_path=pg_catalog,executive_visuals
as $$
declare project_owner uuid; next_revision integer;
begin
 if p_input_hash !~ '^[a-f0-9]{64}$' or p_content_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_input)<>'object' or jsonb_typeof(p_content)<>'object'
    or octet_length(p_input::text)>524288 or octet_length(p_content::text)>524288 then
  raise exception 'CAMPAIGN_PACK_INVALID' using errcode='22023';
 end if;
 select owner_id into project_owner from executive_visuals.projects
  where id=p_project_id and archived_at is null for update;
 if not found then raise exception 'CAMPAIGN_PACK_PROJECT_NOT_FOUND' using errcode='23503'; end if;
 if project_owner<>p_created_by and not exists(
  select 1 from executive_visuals.project_members
   where project_id=p_project_id and member_id=p_created_by and role='editor'
 ) then raise exception 'CAMPAIGN_PACK_EDITOR_REQUIRED' using errcode='42501'; end if;
 select coalesce(max(revision),0)+1 into next_revision
  from executive_visuals.campaign_delivery_packs where project_id=p_project_id;
 return query insert into executive_visuals.campaign_delivery_packs(
  id,project_id,created_by,revision,input_hash,content_hash,input,content
 ) values(p_id,p_project_id,p_created_by,next_revision,p_input_hash,p_content_hash,p_input,p_content)
 returning *;
end;
$$;

revoke all on function executive_visuals.append_campaign_delivery_pack(uuid,uuid,uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function executive_visuals.append_campaign_delivery_pack(uuid,uuid,uuid,text,text,jsonb,jsonb) to service_role;
