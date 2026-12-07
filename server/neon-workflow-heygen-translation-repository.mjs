const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const rowOf=result=>result?.rows?.[0]||null;

export function createNeonWorkflowHeyGenTranslationRepository({pool}={}){
 if(typeof pool?.query!=="function")throw new TypeError("HeyGen translation repository requires a PostgreSQL pool.");
 return Object.freeze({
  async registerTask(input={}){
   const result=await pool.query("select * from executive_visuals.register_workflow_video_translation_task_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9::integer,$10::numeric,$11,$12::numeric)",
    [input.runId,input.jobId,input.nodeId,input.ownerId,input.projectId,input.sourceAssetId,input.providerTranslationId,input.targetLanguage,input.targetLanguageCount,input.sourceVideoSeconds,input.requestHash,input.maximumUsd]);
   const row=rowOf(result);
   if(!row||!UUID.test(String(row.task_id||"")))throw fail("Neon did not confirm durable HeyGen translation task registration.","WORKFLOW_VIDEO_TRANSLATION_TASK_JOURNAL_FAILED");
   return Object.freeze({recorded:true,taskId:row.task_id,replayed:row.replayed===true});
  },
  async getTasksByNode({runId,nodeId,ownerId,projectId}={}){
   const result=await pool.query("select executive_visuals.get_workflow_video_translation_tasks_by_node_v1($1::uuid,$2,$3::uuid,$4::uuid) as tasks",
    [runId,nodeId,ownerId,projectId]);
   const tasks=rowOf(result)?.tasks;
   return Array.isArray(tasks)?Object.freeze(tasks.map(task=>Object.freeze(task))):Object.freeze([]);
  },
  async getTask({providerTranslationId,ownerId,projectId}={}){
   const result=await pool.query("select executive_visuals.get_workflow_video_translation_task_v1($1,$2::uuid,$3::uuid) as task",
    [providerTranslationId,ownerId,projectId]);
   const task=rowOf(result)?.task;
   return task&&typeof task==="object"?Object.freeze(task):null;
  },
  async claimNextCompletion(workerId,leaseSeconds=90){
   const result=await pool.query("select * from executive_visuals.claim_next_workflow_video_translation_completion_v1($1,$2)",[workerId,leaseSeconds]);
   const row=rowOf(result);
   if(!row)return null;
   if(!UUID.test(String(row.task_id||""))||!UUID.test(String(row.owner_id||""))||!UUID.test(String(row.project_id||""))||!UUID.test(String(row.claim_token||"")))
    throw fail("Neon returned an invalid HeyGen translation completion lease.","WORKFLOW_VIDEO_TRANSLATION_LEASE_INVALID");
   return Object.freeze({taskId:row.task_id,providerTranslationId:row.provider_translation_id,ownerId:row.owner_id,
    projectScopeId:row.project_id,claimToken:row.claim_token,attemptCount:Number(row.attempt_count)||0});
  },
  async renewCompletion({taskId,ownerId,projectScopeId,workerId,claimToken,leaseSeconds=90}={}){
   if(!UUID.test(String(claimToken||"")))throw fail("HeyGen translation completion claim token is invalid.","WORKFLOW_VIDEO_TRANSLATION_LEASE_INVALID");
   const result=await pool.query("select executive_visuals.renew_workflow_video_translation_completion_v1($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6) as renewed",
    [taskId,ownerId,projectScopeId,workerId,claimToken,leaseSeconds]);
   return rowOf(result)?.renewed===true;
  },
  async checkpointOutput({taskId,ownerId,projectScopeId,workerId,claimToken,assetId,subtitleAssetId=null}={}){
   const result=await pool.query("select executive_visuals.checkpoint_workflow_video_translation_output_v1($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6::uuid,$7::uuid) as checkpointed",
    [taskId,ownerId,projectScopeId,workerId,claimToken,assetId,subtitleAssetId]);
   if(rowOf(result)?.checkpointed!==true)throw fail("HeyGen translation output checkpoint lost its lease or tenant scope.","WORKFLOW_VIDEO_TRANSLATION_CHECKPOINT_REJECTED");
   return true;
  },
  async finishNodeSettlement({runId,nodeId,ownerId,projectId,settlementId,settlementReference,nodeActualAmount,currency="USD"}={}){
   const result=await pool.query("select executive_visuals.finish_workflow_video_translation_node_settlement_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6,$7::numeric,$8) as finished",
    [runId,nodeId,ownerId,projectId,settlementId,settlementReference,nodeActualAmount,currency]);
   return rowOf(result)?.finished===true;
  },
  async finishCompletion({taskId,ownerId,projectScopeId,workerId,claimToken,state,errorCode=null,actualAmount=null,currency=null,
   evidenceType=null,evidenceId=null,evidenceReference=null,providerTaskId=null}={}){
   const result=await pool.query("select executive_visuals.finish_workflow_video_translation_completion_v1($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8::numeric,$9,$10,$11,$12,$13) as updated",
    [taskId,ownerId,projectScopeId,workerId,claimToken,state,errorCode,actualAmount,currency,evidenceType,evidenceId,evidenceReference,providerTaskId]);
   if(rowOf(result)?.updated!==true)throw fail("HeyGen translation completion lost its lease or settlement evidence was rejected.","WORKFLOW_VIDEO_TRANSLATION_FINISH_REJECTED");
   return true;
  },
  async finishNodeSettlement({runId,nodeId,ownerId,projectId,settlementId,settlementReference,actualAmount,currency="USD"}={}){
   const result=await pool.query("select executive_visuals.finish_workflow_video_translation_node_settlement_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6,$7::numeric,$8) as settled",
    [runId,nodeId,ownerId,projectId,settlementId,settlementReference,actualAmount,currency]);
   if(rowOf(result)?.settled!==true)throw fail("HeyGen translation node settlement did not match all durable language tasks or its approved reservation.","WORKFLOW_VIDEO_TRANSLATION_NODE_SETTLEMENT_REJECTED");
   return true;
  },
  async checkReadiness(){
   const result=await pool.query(`select
    to_regclass('executive_visuals.workflow_video_translation_tasks') is not null as tasks_ready,
    to_regprocedure('executive_visuals.register_workflow_video_translation_task_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,integer,numeric,text,numeric)') is not null as register_ready,
    to_regprocedure('executive_visuals.get_workflow_video_translation_tasks_by_node_v1(uuid,text,uuid,uuid)') is not null as node_lookup_ready,
    to_regprocedure('executive_visuals.get_workflow_video_translation_task_v1(text,uuid,uuid)') is not null as lookup_ready,
    to_regprocedure('executive_visuals.claim_next_workflow_video_translation_completion_v1(text,integer)') is not null as claim_ready,
    to_regprocedure('executive_visuals.renew_workflow_video_translation_completion_v1(uuid,uuid,uuid,text,uuid,integer)') is not null as renew_ready,
    to_regprocedure('executive_visuals.checkpoint_workflow_video_translation_output_v1(uuid,uuid,uuid,text,uuid,uuid,uuid)') is not null as checkpoint_ready,
    to_regprocedure('executive_visuals.finish_workflow_video_translation_completion_v1(uuid,uuid,uuid,text,uuid,text,text,numeric,text,text,text,text,text)') is not null as finish_ready,
    to_regprocedure('executive_visuals.finish_workflow_video_translation_node_settlement_v1(uuid,text,uuid,uuid,text,text,numeric,text)') is not null as node_settlement_ready,
    to_regprocedure('executive_visuals.finish_workflow_video_translation_node_settlement_v1(uuid,text,uuid,uuid,text,text,numeric,text)') is not null as node_settlement_ready`);
   const row=rowOf(result)||{};
   const checks={tasks:row.tasks_ready===true,register:row.register_ready===true,nodeLookup:row.node_lookup_ready===true,
    lookup:row.lookup_ready===true,claim:row.claim_ready===true,renew:row.renew_ready===true,
    checkpoint:row.checkpoint_ready===true,finish:row.finish_ready===true,nodeSettlement:row.node_settlement_ready===true};
   return Object.freeze({ready:Object.values(checks).every(Boolean),checks:Object.freeze(checks)});
  }
 });
}
