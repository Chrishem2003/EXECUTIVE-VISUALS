-- Batch 368: persist the exact provider cost ceiling with every audio task so
-- dubbing completion can settle against the same approved quote after a restart.
begin;
alter table executive_visuals.provider_audio_submissions
  add column if not exists provider_cost_ceiling_usd numeric(12,6);
alter table executive_visuals.provider_audio_submissions
  drop constraint if exists provider_audio_submissions_provider_cost_ceiling_check;
alter table executive_visuals.provider_audio_submissions
  add constraint provider_audio_submissions_provider_cost_ceiling_check
  check (provider_cost_ceiling_usd is null or (provider_cost_ceiling_usd > 0 and provider_cost_ceiling_usd <= 1000000));
commit;
