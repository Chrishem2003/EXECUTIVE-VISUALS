const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const rowOf=result=>result?.rows?.[0]||null;

export function createNeonWorkflowDubbingRepository({pool}={}){
 if(typeof pool?.query!=="function")throw new TypeError("Workflow dubbing repository requires a PostgreSQL pool.");
 return Object.freeze({
  async registerTask(input={}){
   const billableAudioSeconds=input.billableAudioSeconds===undefined||input.billableAudioSeconds===null?null:Number(input.billableAudioSeconds);
   const sourceAudioSeconds=Number(input.sourceAudioSeconds);
   const operation=input.operation||"dubbing";
   if((operation==="dubbing.language.regenerate")!==(billableAudioSeconds!==null)||
      billableAudioSeconds!==null&&(!Number.isFinite(billableAudioSeconds)||billableAudioSeconds<0||billableAudioSeconds>10800||
       !Number.isFinite(sourceAudioSeconds)||billableAudioSeconds>sourceAudioSeconds))
    throw fail("Dubbing billable audio seconds are outside the verified source-duration and operation bounds.","WORKFLOW_DUBBING_USAGE_INVALID");
   const result=await pool.query("select * from executive_visuals.register_workflow_dubbing_task_v2($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9,$10,$11::numeric,$12,$13::numeric,$14,$15::numeric)",
    [input.runId,input.jobId,input.nodeId,input.ownerId,input.projectId,input.sourceAssetId,input.providerProjectId,input.providerLanguageId,input.targetLanguage,input.sourceLanguage||null,input.sourceAudioSeconds,input.requestHash,input.maximumUsd,input.operation||"dubbing",billableAudioSeconds]);
   const row=rowOf(result);
   if(!row||!UUID.test(String(row.task_id||"")))throw fail("Neon did not confirm durable dubbing task registration.","WORKFLOW_DUBBING_TASK_JOURNAL_FAILED");
   return Object.freeze({recorded:true,taskId:row.task_id,replayed:row.replayed===true});
  },
  async getDubbingTask({providerProjectId,providerLanguageId,ownerId,projectScopeId}={}){
   const result=await pool.query("select executive_visuals.get_workflow_dubbing_task_v1($1,$2,$3::uuid,$4::uuid) as task",
    [providerProjectId,providerLanguageId,ownerId,projectScopeId]);
   const task=rowOf(result)?.task;
   return task&&typeof task==="object"?Object.freeze(task):null;
  },
  async getDubbingTaskByNode({runId,nodeId,ownerId,projectId}={}){
   const result=await pool.query("select executive_visuals.get_workflow_dubbing_task_by_node_v1($1::uuid,$2,$3::uuid,$4::uuid) as task",[runId,nodeId,ownerId,projectId]);
   const task=rowOf(result)?.task;
   return task&&typeof task==="object"?Object.freeze(task):null;
  },
  async claimDubbingCompletion({providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,leaseSeconds=90}={}){
   const result=await pool.query("select * from executive_visuals.claim_workflow_dubbing_completion_v1($1,$2,$3::uuid,$4::uuid,$5,$6)",
    [providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,leaseSeconds]);
   const row=rowOf(result);
   if(!row)return Object.freeze({claimed:false});
   return Object.freeze({claimed:row.claimed===true,claimToken:row.claim_token||null,attemptCount:Number(row.attempt_count)||0,outputAssetId:row.output_asset_id||null,subtitleAssetId:row.subtitle_asset_id||null});
  },
  async renewDubbingLease({providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,claimToken,leaseSeconds=90}={}){
   if(!UUID.test(String(claimToken||"")))throw fail("Dubbing completion claim token is invalid.","WORKFLOW_DUBBING_LEASE_INVALID");
   const result=await pool.query("select executive_visuals.renew_workflow_dubbing_completion_v1($1,$2,$3::uuid,$4::uuid,$5,$6::uuid,$7) as renewed",
    [providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,claimToken,leaseSeconds]);
   return rowOf(result)?.renewed===true;
  },
  async checkpointDubbingOutput({providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,claimToken,assetId,subtitleAssetId=null,checkpoint="audio_ingested"}={}){
   const result=await pool.query("select executive_visuals.checkpoint_workflow_dubbing_output_v1($1,$2,$3::uuid,$4::uuid,$5,$6::uuid,$7::uuid,$8::uuid,$9) as checkpointed",
    [providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,claimToken,assetId,subtitleAssetId,checkpoint]);
   if(rowOf(result)?.checkpointed!==true)throw fail("Dubbing output checkpoint lost its completion lease or asset scope.","WORKFLOW_DUBBING_CHECKPOINT_REJECTED");
   return true;
  },
  async markDubbingState({providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,claimToken,state,errorCode=null,providerRevision=null,outputRevision=null,actualAmount=null,currency=null,evidenceType=null,evidenceId=null,evidenceReference=null,providerTaskId=null}={}){
   const result=await pool.query("select executive_visuals.finish_workflow_dubbing_completion_v1($1,$2,$3::uuid,$4::uuid,$5,$6::uuid,$7,$8,$9,$10,$11::numeric,$12,$13,$14,$15,$16) as updated",
    [providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,claimToken,state,errorCode,providerRevision,outputRevision,actualAmount??null,currency??null,evidenceType??null,evidenceId??null,evidenceReference??null,providerTaskId??null]);
   if(rowOf(result)?.updated!==true)throw fail("Dubbing state transition lost its completion lease.","WORKFLOW_DUBBING_STATE_LEASE_LOST");
   return true;
  },
  async ingest(event={}){
   if(event.provider!=="elevenlabs"||typeof event.eventHash!=="string"||typeof event.providerProjectId!=="string"||typeof event.eventType!=="string"||!Number.isSafeInteger(event.eventTimestamp)||!event.eventData||typeof event.eventData!=="object")
    throw fail("Verified ElevenLabs webhook event is malformed.","WORKFLOW_DUBBING_WEBHOOK_INVALID");
   const result=await pool.query("select * from executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1($1,$2,$3,$4,$5,$6::jsonb)",
    [event.eventHash,event.eventType,event.providerProjectId,event.providerLanguageId||null,event.eventTimestamp,JSON.stringify(event.eventData)]);
   const row=rowOf(result);
   if(!row||row.accepted!==true||!UUID.test(String(row.event_id||"")))throw fail("Neon did not confirm durable webhook inbox insertion.","WORKFLOW_DUBBING_WEBHOOK_INBOX_UNAVAILABLE");
   return Object.freeze({accepted:true,replayed:row.replayed===true,eventId:row.event_id});
  },
  async claimWebhook(workerId,leaseSeconds=90){
   const result=await pool.query("select * from executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1($1,$2)",[workerId,leaseSeconds]);
   const row=rowOf(result);
   if(!row)return null;
   if(!UUID.test(String(row.id||""))||!UUID.test(String(row.claim_token||""))||!UUID.test(String(row.owner_id||""))||!UUID.test(String(row.project_id||"")))
    throw fail("Neon returned an invalid dubbing webhook lease.","WORKFLOW_DUBBING_WEBHOOK_CLAIM_INVALID");
   return Object.freeze({id:row.id,claimToken:row.claim_token,ownerId:row.owner_id,projectScopeId:row.project_id,eventType:row.event_type,providerProjectId:row.provider_project_id,providerLanguageId:row.provider_language_id,attemptCount:Number(row.attempt_count)||0});
  },
  async renewWebhook({eventId,workerId,claimToken,leaseSeconds=90}={}){
   const result=await pool.query("select executive_visuals.renew_workflow_elevenlabs_dubbing_webhook_v1($1::uuid,$2,$3::uuid,$4) as renewed",[eventId,workerId,claimToken,leaseSeconds]);
   return rowOf(result)?.renewed===true;
  },
  async finishWebhook({eventId,workerId,claimToken,state,errorCode=null,retrySeconds=0}={}){
   const result=await pool.query("select executive_visuals.finish_workflow_elevenlabs_dubbing_webhook_v1($1::uuid,$2,$3::uuid,$4,$5,$6) as finished",[eventId,workerId,claimToken,state,errorCode,retrySeconds]);
   if(rowOf(result)?.finished!==true)throw fail("Dubbing webhook inbox completion lost its claim lease.","WORKFLOW_DUBBING_WEBHOOK_LEASE_LOST");
   return true;
  },
  async getDubbingFinancialEvidence({runId,nodeId,ownerId,projectId,reservationId}={}){
   if(!UUID.test(String(runId||""))||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
    !UUID.test(String(reservationId||""))||typeof nodeId!=="string"||!nodeId.trim()||nodeId.length>256)
    throw fail("Dubbing financial evidence lookup requires canonical run, tenant, node and reservation scope.","WORKFLOW_DUBBING_FINANCIAL_SCOPE_INVALID");
   const result=await pool.query("select executive_visuals.get_workflow_dubbing_financial_evidence_v1($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid) as evidence",
    [runId,nodeId,ownerId,projectId,reservationId]);
   const evidence=rowOf(result)?.evidence??null;
   if(evidence===null)return null;
   if(typeof evidence!=="object"||Array.isArray(evidence)||evidence.runId!==runId||evidence.nodeId!==nodeId||
    evidence.ownerId!==ownerId||evidence.projectId!==projectId||evidence.reservationId!==reservationId||
    evidence.provider!=="elevenlabs"||evidence.model!=="dubbing_v2"||evidence.currency!=="USD"||
    !/^[a-f0-9]{64}$/.test(String(evidence.requestHash||""))||
    !Number.isFinite(Number(evidence.reservedAmount))||Number(evidence.reservedAmount)<=0||
    !["reserved","settled"].includes(evidence.reservationState)||!["reserved","settled"].includes(evidence.quoteState)||
    !evidence.approvalConsumedAt||!evidence.pricingEvidence||typeof evidence.pricingEvidence!=="object")
    throw fail("Neon returned incomplete or cross-tenant immutable dubbing quote evidence.","WORKFLOW_DUBBING_FINANCIAL_EVIDENCE_INVALID");
   return Object.freeze(evidence);
  },
  async checkReadiness(){
   const result=await pool.query(`select
    to_regclass('executive_visuals.workflow_dubbing_tasks') is not null as tasks_ready,
    to_regclass('executive_visuals.workflow_dubbing_webhook_inbox') is not null as inbox_ready,
    to_regclass('executive_visuals.ev_workflow_dubbing_one_active_language_task') is not null as active_language_index_ready,
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='executive_visuals' AND table_name='workflow_dubbing_tasks' AND column_name='billable_audio_seconds') as billable_usage_ready,
    to_regprocedure('executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric)') is not null as register_ready,
    to_regprocedure('executive_visuals.get_workflow_dubbing_task_v1(text,text,uuid,uuid)') is not null as lookup_ready,
    to_regprocedure('executive_visuals.get_workflow_dubbing_task_by_node_v1(uuid,text,uuid,uuid)') is not null as node_lookup_ready,
    to_regprocedure('executive_visuals.get_workflow_dubbing_financial_evidence_v1(uuid,text,uuid,uuid,uuid)') is not null as financial_evidence_ready,
    to_regprocedure('executive_visuals.claim_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,integer)') is not null as completion_ready,
    to_regprocedure('executive_visuals.renew_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,integer)') is not null as completion_renew_ready,
    to_regprocedure('executive_visuals.checkpoint_workflow_dubbing_output_v1(text,text,uuid,uuid,text,uuid,uuid,uuid,text)') is not null as checkpoint_ready,
    to_regprocedure('executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer,numeric,text,text,text,text,text)') is not null as completion_finish_ready,
    to_regprocedure('executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1(text,text,text,text,bigint,jsonb)') is not null as webhook_ingest_ready,
    to_regprocedure('executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1(text,integer)') is not null as webhook_claim_ready,
    to_regprocedure('executive_visuals.renew_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,integer)') is not null as webhook_renew_ready,
    to_regprocedure('executive_visuals.finish_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,text,text,integer)') is not null as webhook_finish_ready`);
   const row=rowOf(result)||{};
   const checks={tasks:row.tasks_ready===true,inbox:row.inbox_ready===true,activeLanguageIndex:row.active_language_index_ready===true,billableUsage:row.billable_usage_ready===true,register:row.register_ready===true,lookup:row.lookup_ready===true,nodeLookup:row.node_lookup_ready===true,financialEvidence:row.financial_evidence_ready===true,completion:row.completion_ready===true,completionRenew:row.completion_renew_ready===true,checkpoint:row.checkpoint_ready===true,completionFinish:row.completion_finish_ready===true,webhookIngest:row.webhook_ingest_ready===true,webhookClaim:row.webhook_claim_ready===true,webhookRenew:row.webhook_renew_ready===true,webhookFinish:row.webhook_finish_ready===true};
   return Object.freeze({ready:Object.values(checks).every(Boolean),checks:Object.freeze(checks)});
  }
 });
}
