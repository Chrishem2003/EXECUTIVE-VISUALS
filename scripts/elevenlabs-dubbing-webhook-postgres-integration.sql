-- Disposable PostgreSQL acceptance for the ElevenLabs Dubbing project webhook.
-- Runs only in the clean CI database and rolls every fixture back.
BEGIN;

DO $integration$
DECLARE
 v_changed integer;
 v_ready_count integer;
 v_ambiguous_rejected boolean := false;
BEGIN
 INSERT INTO executive_visuals.provider_audio_submissions
  (owner_id,project_scope_id,provider,operation,request_hash,reservation_id,rate_card_version,state,provider_project_id,provider_language_id)
 VALUES
  ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','elevenlabs','dubbing.language.create',repeat('a',64),'ci-reservation-a','ci-v1','submitted','ci_project_scope_ok','ci_language_a'),
  ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','elevenlabs','dubbing.language.create',repeat('b',64),'ci-reservation-b','ci-v1','submitted','ci_project_scope_ok','ci_language_b');

 SELECT executive_visuals.mark_dubbing_project_state_v1('ci_project_scope_ok','ready') INTO v_changed;
 IF v_changed<>2 THEN
  RAISE EXCEPTION 'Expected project state update to affect both language submissions, got %',v_changed;
 END IF;
 SELECT count(*) INTO v_ready_count
 FROM executive_visuals.provider_audio_submissions
 WHERE provider_project_id='ci_project_scope_ok' AND provider_project_status='ready';
 IF v_ready_count<>2 THEN
  RAISE EXCEPTION 'Expected both same-tenant language submissions to become ready, got %',v_ready_count;
 END IF;

 INSERT INTO executive_visuals.provider_audio_submissions
  (owner_id,project_scope_id,provider,operation,request_hash,reservation_id,rate_card_version,state,provider_project_id,provider_language_id)
 VALUES
  ('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','elevenlabs','dubbing.language.create',repeat('c',64),'ci-reservation-c','ci-v1','submitted','ci_project_scope_ambiguous','ci_language_c'),
  ('55555555-5555-4555-8555-555555555555','66666666-6666-4666-8666-666666666666','elevenlabs','dubbing.language.create',repeat('d',64),'ci-reservation-d','ci-v1','submitted','ci_project_scope_ambiguous','ci_language_d');

 BEGIN
  PERFORM executive_visuals.mark_dubbing_project_state_v1('ci_project_scope_ambiguous','failed');
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM LIKE '%DUBBING_PROJECT_SCOPE_AMBIGUOUS%' THEN
   v_ambiguous_rejected := true;
  ELSE
   RAISE;
  END IF;
 END;
 IF NOT v_ambiguous_rejected THEN
  RAISE EXCEPTION 'Expected ambiguous cross-tenant provider project identity to be rejected';
 END IF;

 SELECT executive_visuals.mark_dubbing_project_state_v1('ci_project_missing','ready') INTO v_changed;
 IF v_changed<>0 THEN
  RAISE EXCEPTION 'Unknown provider project must not update records, got %',v_changed;
 END IF;
END;
$integration$;

ROLLBACK;
