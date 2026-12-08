-- Quarantine poison cleanup records without claiming that storage deletion succeeded.
-- Existing pending records remain eligible; only explicitly dead-lettered rows leave the retry scan.
begin;

alter table executive_visuals.asset_storage_cleanup
  add column if not exists dead_lettered_at timestamptz;

drop index if exists executive_visuals.ev_asset_storage_cleanup_pending;

create index ev_asset_storage_cleanup_pending
  on executive_visuals.asset_storage_cleanup(next_attempt_at, created_at)
  where completed_at is null and dead_lettered_at is null;

comment on column executive_visuals.asset_storage_cleanup.dead_lettered_at is
  'Timestamp when a permanently unsafe cleanup record was quarantined for operator review; it is not evidence that the object was deleted.';

commit;
