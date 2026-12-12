-- Batch 408: expose immutable dubbing quote evidence to the dedicated completion worker.
-- This is a read-only, tenant-scoped SECURITY DEFINER lookup. No provider or financial state is mutated.
BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_dubbing_financial_evidence_v1(
 p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_reservation_id uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT jsonb_build_object(
  'runId',r.run_id,'jobId',r.job_id,'nodeId',r.node_id,
  'ownerId',r.owner_id,'projectId',r.project_id,
  'reservationId',r.id,'provider',r.provider,'model',r.model,'currency',r.currency,
  'requestHash',a.request_hash,'reservedAmount',r.reserved_amount,
  'reservationState',r.state,'quoteState',q.state,'quoteExpiresAt',q.expires_at,
  'approvalId',r.approval_id,'approvalConsumedAt',a.consumed_at,
  'pricingEvidence',line.value->'pricingEvidence'
 )
 FROM executive_visuals.workflow_provider_budget_reservations r
 JOIN executive_visuals.workflow_financial_quotes q ON q.run_id=r.run_id
 JOIN executive_visuals.workflow_provider_budget_approvals a ON a.id=r.approval_id
 CROSS JOIN LATERAL jsonb_array_elements(q.quote_snapshot->'providerLines') AS line(value)
 WHERE r.id=p_reservation_id
  AND r.run_id=p_run_id AND r.node_id=p_node_id
  AND r.owner_id=p_owner_id AND r.project_id=p_project_id
  AND r.provider='elevenlabs' AND r.model='dubbing_v2' AND r.currency='USD'
  AND r.state IN ('reserved','settled')
  AND q.owner_id=p_owner_id AND q.project_id=p_project_id
  AND q.state IN ('reserved','settled')
  AND a.owner_id=p_owner_id AND a.project_id=p_project_id
  AND a.provider=r.provider AND a.model=r.model AND a.node_id=r.node_id
  AND a.request_hash=line.value->>'requestHash'
  AND a.request_hash ~ '^[a-f0-9]{64}$'
  AND line.value->>'nodeId'=r.node_id
  AND line.value->>'provider'=r.provider
  AND line.value->>'model'=r.model
  AND line.value->>'currency'='USD'
  AND line.value->>'approvalId'=r.approval_id::text
  AND (line.value->>'reservedAmount')::numeric=r.reserved_amount
  AND a.consumed_at IS NOT NULL
 LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.get_workflow_dubbing_financial_evidence_v1(uuid,text,uuid,uuid,uuid)
 FROM PUBLIC,executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_dubbing_financial_evidence_v1(uuid,text,uuid,uuid,uuid)
 TO executive_visuals_worker_login;

COMMIT;
