-- Batch 180: grant only the Neon runtime RPCs required by the isolated API and worker login roles.
-- Table access remains denied for the queue/financial core; privileged operations stay behind SECURITY DEFINER RPCs.
begin;

-- The API needs a readiness probe and owner-scoped queued-job cancellation.
grant execute on function executive_visuals.get_video_financial_readiness_v1()
  to executive_visuals_api_login;
grant execute on function executive_visuals.cancel_queued_video_generation_job_v1(uuid,uuid)
  to executive_visuals_api_login;

-- Both server roles may read the non-mutating financial readiness result.
grant execute on function executive_visuals.get_video_financial_readiness_v1()
  to executive_visuals_worker_login;

-- Worker-only queue lifecycle. The functions validate the current worker ID and
-- per-attempt lease token; no direct queue-table privileges are granted.
grant execute on function executive_visuals.claim_next_job_v2(text,integer,text[])
  to executive_visuals_worker_login;
grant execute on function executive_visuals.renew_job_lease_v2(uuid,text,uuid,integer)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.assert_job_lease_v2(uuid,text,uuid)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.defer_job_v1(uuid,text,uuid,integer,jsonb)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.quarantine_job_v1(uuid,text,uuid,jsonb)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.recover_expired_jobs(integer)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.finish_job_v2(uuid,text,uuid,text,jsonb,jsonb)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.get_job_cancellation_requested_v1(uuid,text,uuid)
  to executive_visuals_worker_login;

-- Worker-only provider submission state machine.
grant execute on function executive_visuals.prepare_video_generation_submission_v2(uuid,uuid,text,uuid,text,text,text)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.begin_video_generation_submission_v2(uuid,text,uuid)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.record_video_generation_submission_v2(uuid,text,uuid,text,jsonb)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.mark_video_generation_submission_unknown_v2(uuid,text,uuid,text)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.retry_video_generation_submission_v1(uuid,text,uuid,text)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.finish_video_generation_submission_v2(uuid,text,uuid,text,jsonb)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_generation_submission(uuid)
  to executive_visuals_worker_login;

-- Worker-only actual-cost settlement and atomic job/financial finalization.
grant execute on function executive_visuals.settle_video_generation_customer_credits_v1(uuid,uuid,text,bigint,jsonb)
  to executive_visuals_worker_login;
grant execute on function executive_visuals.finish_video_generation_job_v1(uuid,uuid,text,uuid,text,jsonb,jsonb,numeric,bigint,jsonb)
  to executive_visuals_worker_login;

commit;
