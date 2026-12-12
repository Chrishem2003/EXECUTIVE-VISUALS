-- Durable append-only creative project artifacts for the isolated staging workspace.
begin;

create table if not exists executive_visuals.creative_project_artifacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references executive_visuals.projects(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  artifact_type text not null check (artifact_type in ('creative_direction','storyboard')),
  revision integer not null check (revision > 0),
  input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  input jsonb not null check (jsonb_typeof(input) = 'object' and octet_length(input::text) <= 524288),
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 524288),
  model text check (model is null or char_length(model) <= 200),
  usage jsonb not null default '{}'::jsonb check (jsonb_typeof(usage) = 'object' and octet_length(usage::text) <= 524288),
  created_at timestamptz not null default now(),
  constraint creative_project_artifacts_project_type_revision_key unique(project_id,artifact_type,revision)
);

create index if not exists creative_project_artifacts_project_created_idx
  on executive_visuals.creative_project_artifacts(project_id,artifact_type,created_at desc,id desc);

alter table executive_visuals.creative_project_artifacts enable row level security;
revoke all on executive_visuals.creative_project_artifacts from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger
  on executive_visuals.creative_project_artifacts from service_role;
grant select on executive_visuals.creative_project_artifacts to service_role;

create or replace function executive_visuals.prevent_creative_project_artifact_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  raise exception 'creative project artifacts are append-only'
    using errcode = '55000';
end
$function$;
revoke all on function executive_visuals.prevent_creative_project_artifact_mutation() from public, anon, authenticated, service_role;
drop trigger if exists creative_project_artifacts_immutable on executive_visuals.creative_project_artifacts;
create trigger creative_project_artifacts_immutable
  before update or delete on executive_visuals.creative_project_artifacts
  for each row execute function executive_visuals.prevent_creative_project_artifact_mutation();

create or replace function executive_visuals.append_creative_project_artifact(
  p_id uuid,
  p_project_id uuid,
  p_created_by uuid,
  p_artifact_type text,
  p_input_hash text,
  p_content_hash text,
  p_input jsonb,
  p_content jsonb,
  p_model text default null,
  p_usage jsonb default '{}'::jsonb
)
returns setof executive_visuals.creative_project_artifacts
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  project_owner uuid;
  project_archived_at timestamptz;
  next_revision integer;
  inserted_row executive_visuals.creative_project_artifacts%rowtype;
begin
  if p_id is null or p_project_id is null or p_created_by is null then
    raise exception 'CREATIVE_ARTIFACT_PROJECT_REQUIRED' using errcode = '22023';
  end if;
  if p_artifact_type not in ('creative_direction','storyboard') then
    raise exception 'CREATIVE_ARTIFACT_TYPE_INVALID' using errcode = '22023';
  end if;
  if p_input_hash !~ '^[0-9a-f]{64}$' or p_content_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'CREATIVE_ARTIFACT_HASH_INVALID' using errcode = '22023';
  end if;
  if jsonb_typeof(p_input) <> 'object' or jsonb_typeof(p_content) <> 'object'
     or jsonb_typeof(coalesce(p_usage,'{}'::jsonb)) <> 'object'
     or octet_length(p_input::text) > 524288
     or octet_length(p_content::text) > 524288
     or octet_length(coalesce(p_usage,'{}'::jsonb)::text) > 524288 then
    raise exception 'CREATIVE_ARTIFACT_INVALID' using errcode = '22023';
  end if;
  if p_model is not null and char_length(p_model) > 200 then
    raise exception 'CREATIVE_ARTIFACT_MODEL_INVALID' using errcode = '22023';
  end if;

  select owner_id,archived_at
    into project_owner,project_archived_at
    from executive_visuals.projects
    where id=p_project_id
    for update;

  if not found then
    raise exception 'CREATIVE_ARTIFACT_PROJECT_NOT_FOUND' using errcode = '23503';
  end if;
  if project_archived_at is not null then
    raise exception 'CREATIVE_ARTIFACT_PROJECT_ARCHIVED' using errcode = '42501';
  end if;
  if p_created_by <> project_owner and not exists (
    select 1
      from executive_visuals.project_members m
      where m.project_id=p_project_id
        and m.member_id=p_created_by
        and m.role='editor'
  ) then
    raise exception 'CREATIVE_ARTIFACT_EDITOR_REQUIRED' using errcode = '42501';
  end if;

  select coalesce(max(revision),0)+1
    into next_revision
    from executive_visuals.creative_project_artifacts
    where project_id=p_project_id and artifact_type=p_artifact_type;

  insert into executive_visuals.creative_project_artifacts(
    id,project_id,created_by,artifact_type,revision,input_hash,content_hash,input,content,model,usage
  ) values (
    p_id,p_project_id,p_created_by,p_artifact_type,next_revision,p_input_hash,p_content_hash,
    p_input,p_content,p_model,coalesce(p_usage,'{}'::jsonb)
  )
  returning * into inserted_row;

  return next inserted_row;
end
$function$;

revoke all on function executive_visuals.append_creative_project_artifact(uuid,uuid,uuid,text,text,text,jsonb,jsonb,text,jsonb)
  from public, anon, authenticated;
grant execute on function executive_visuals.append_creative_project_artifact(uuid,uuid,uuid,text,text,text,jsonb,jsonb,text,jsonb)
  to service_role;

comment on table executive_visuals.creative_project_artifacts is
  'Immutable, revisioned creative-direction and storyboard artifacts stored durably for Executive Visuals projects.';

commit;
