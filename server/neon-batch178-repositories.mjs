import { createHash,randomUUID } from "node:crypto";
import { sanitizeSvg } from "./svg-artifact-sanitizer.mjs";
const fail=(message,code="BATCH178_PERSISTENCE_INVALID")=>Object.assign(new Error(message),{code});
const stages=["transcribe","translate","glossary_review","dub","subtitle_timing","graphics_localize","human_review","export"];
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const parseJson=value=>typeof value==="string"?JSON.parse(value):value;
function audioRow(r){return r?{id:r.id,ownerId:r.owner_id,projectId:r.project_scope_id,projectScopeId:r.project_scope_id,provider:r.provider,operation:r.operation,requestHash:r.request_hash,sourceAssetId:r.source_asset_id,targetLanguage:r.target_language,sourceLanguage:r.source_language,sourceAudioSeconds:Number(r.source_audio_seconds),quoteId:r.quote_id,reservationId:r.reservation_id,rateCardVersion:r.rate_card_version,parentRequestHash:r.parent_request_hash||null,retryAttempt:Number(r.retry_attempt)||0,prepaidRetryCount:Number(r.prepaid_retry_count)||0,prepaidRetryActive:r.prepaid_retry_active===true,prepaidRetryCompleted:r.prepaid_retry_completed===true,state:r.state,providerProjectId:r.provider_project_id,providerLanguageId:r.provider_language_id,outputAssetId:r.output_asset_id,errorCode:r.error_code,completionClaimWorker:r.completion_claim_worker,completionClaimToken:r.completion_claim_token,completionLeaseExpiresAt:r.completion_lease_expires_at,completionAttemptCount:Number(r.completion_attempt_count)||0,completionCheckpoint:r.completion_checkpoint||"none",createdAt:r.created_at,updatedAt:r.updated_at}:null;}
function localeRow(r){return r?{id:r.id,ownerId:r.owner_id,projectId:r.project_id,sourceAssetId:r.source_asset_id,sourceLocale:r.source_locale,targetLocale:r.target_locale,glossaryVersion:r.glossary_version,voiceConsentRef:r.voice_consent_ref,stages:parseJson(r.stages_json)||[],stageOutputs:parseJson(r.stage_outputs_json)||{},revision:Number(r.revision),createdAt:r.created_at,updatedAt:r.updated_at}:null;}
function vectorRow(r){return r?{id:r.id,projectId:r.project_id,title:r.title,revision:Number(r.revision),svg:r.svg_text,contentHash:r.content_hash,width:Number(r.width),height:Number(r.height),createdAt:r.created_at}:null;}
function assertUuid(value,label){if(!UUID.test(String(value||"")))throw fail(label+" must be a UUID.","BATCH178_ID_INVALID");}
export function createNeonBatch178Repositories({pool,now=()=>new Date()}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("A Neon PostgreSQL query pool is required.");
 async function tx(ownerId,work){
  assertUuid(ownerId,"Owner ID");
  if(typeof pool.connect!=="function")throw new TypeError("A Neon PostgreSQL pool with transaction connections is required for owner-scoped access.");
  const client=await pool.connect();
  try{await client.query("BEGIN");await client.query("select pg_catalog.set_config('app.owner_id',$1,true)",[ownerId]);const result=await work(client);await client.query("COMMIT");return result;}
  catch(error){try{await client.query("ROLLBACK");}catch{}throw error;}finally{client.release();}
 }
 async function scopedQuery(ownerId,sql,values=[]){return tx(ownerId,client=>client.query(sql,values));}
 const audio=Object.freeze({
  async recordDubbingSubmission(a={}){
   assertUuid(a.ownerId,"Owner ID");if(a.projectScopeId)assertUuid(a.projectScopeId,"Project ID");
   const operation=a.operation||"dubbing.create",retryAttempt=Number(a.retryAttempt)||0,parentRequestHash=a.parentRequestHash||null;
   if(operation==="dubbing.language.retry"){
    if(typeof parentRequestHash!=="string"||!/^[a-f0-9]{64}$/.test(parentRequestHash)||!Number.isInteger(retryAttempt)||retryAttempt<1||retryAttempt>20)
     throw fail("Prepaid retry requires its original request hash and a bounded retry attempt.","ELEVENLABS_PREPAID_RETRY_INVALID");
   }else if(parentRequestHash!==null||retryAttempt!==0)throw fail("Only prepaid first-language retry records may reference a parent request.","ELEVENLABS_PREPAID_RETRY_INVALID");
   try{const r=await scopedQuery(a.ownerId,`INSERT INTO executive_visuals.provider_audio_submissions(id,owner_id,project_scope_id,provider,operation,request_hash,source_asset_id,target_language,source_language,source_audio_seconds,quote_id,reservation_id,rate_card_version,parent_request_hash,retry_attempt,state)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'submitting') RETURNING id,state`,
    [randomUUID(),a.ownerId,a.projectScopeId||null,a.provider,operation,a.requestHash,a.sourceAssetId,a.targetLanguage,a.sourceLanguage||null,a.sourceAudioSeconds,a.quoteId,a.reservationId,a.rateCardVersion,parentRequestHash,retryAttempt]);
    return {created:true,id:r.rows[0].id,state:r.rows[0].state};
   }catch(error){if(error.code==="23505")throw fail("This exact dubbing request or prepaid retry already has a durable submission record; reconcile it instead of submitting again.","ELEVENLABS_SUBMISSION_REPLAY");throw error;}
  },
  async markDubbingSubmissionFailure({ownerId,requestHash,state="failed",errorCode="ELEVENLABS_SUBMISSION_FAILED"}={}){
   assertUuid(ownerId,"Owner ID");
   if(typeof requestHash!=="string"||!/^[a-f0-9]{64}$/.test(requestHash))throw fail("Dubbing request hash is invalid.","ELEVENLABS_REQUEST_HASH_INVALID");
   if(!["failed","reconciliation_required"].includes(state))throw fail("Dubbing submission failure state is invalid.","ELEVENLABS_SUBMISSION_STATE_INVALID");
   if(typeof errorCode!=="string"||! /^[A-Z0-9_:-]{1,120}$/.test(errorCode))throw fail("Dubbing submission error code is invalid.","ELEVENLABS_ERROR_CODE_INVALID");
   const r=await scopedQuery(ownerId,"UPDATE executive_visuals.provider_audio_submissions SET state=$1,error_code=$2,updated_at=clock_timestamp() WHERE owner_id=$3 AND request_hash=$4 AND state='submitting' RETURNING id,state",[state,errorCode,ownerId,requestHash]);
   if(r.rowCount!==1)throw fail("Dubbing submission failure could not be applied to its pre-submission journal.","ELEVENLABS_SUBMISSION_STATE_CONFLICT");
   return Object.freeze({id:r.rows[0].id,state:r.rows[0].state});
  },
  async persistDubbingTask(a={}){
   const r=await scopedQuery(a.ownerId,`UPDATE executive_visuals.provider_audio_submissions SET provider_project_id=$1,provider_language_id=$2,state='submitted',updated_at=clock_timestamp()
    WHERE owner_id=$3 AND provider='elevenlabs' AND request_hash=$4 AND state='submitting' RETURNING *`,[a.projectId,a.languageId,a.ownerId,a.requestHash]);
   if(r.rowCount!==1)throw fail("Dubbing task could not be linked to its durable pre-submission journal.","ELEVENLABS_TASK_PERSISTENCE_FAILED");
   return audioRow(r.rows[0]);
  },
  async getDubbingProject({providerProjectId,ownerId,projectScopeId}={}){
   assertUuid(ownerId,"Owner ID");assertUuid(projectScopeId,"Project ID");
   if(typeof providerProjectId!=="string"||! /^[A-Za-z0-9_-]{1,120}$/.test(providerProjectId))throw fail("Provider dubbing project ID is invalid.","ELEVENLABS_PROJECT_INVALID");
   const r=await scopedQuery(ownerId,"SELECT p.*,(SELECT count(*)::integer FROM executive_visuals.provider_audio_submissions retry WHERE retry.owner_id=p.owner_id AND retry.provider=p.provider AND retry.parent_request_hash=p.request_hash AND retry.operation='dubbing.language.retry') AS prepaid_retry_count,EXISTS(SELECT 1 FROM executive_visuals.provider_audio_submissions retry WHERE retry.owner_id=p.owner_id AND retry.provider=p.provider AND retry.parent_request_hash=p.request_hash AND retry.operation='dubbing.language.retry' AND retry.state IN ('submitting','submitted','processing','reconciliation_required')) AS prepaid_retry_active,EXISTS(SELECT 1 FROM executive_visuals.provider_audio_submissions retry WHERE retry.owner_id=p.owner_id AND retry.provider=p.provider AND retry.parent_request_hash=p.request_hash AND retry.operation='dubbing.language.retry' AND retry.state='completed') AS prepaid_retry_completed FROM executive_visuals.provider_audio_submissions p WHERE p.owner_id=$1 AND p.project_scope_id=$2 AND p.provider='elevenlabs' AND p.provider_project_id=$3 ORDER BY p.created_at ASC LIMIT 1",[ownerId,projectScopeId,providerProjectId]);
   const row=audioRow(r.rows[0]);
   return row?Object.freeze({...row,authorized:true}):null;
  },
  async getDubbingTask({projectId,languageId,ownerId,projectScopeId}={}){
   const r=await scopedQuery(ownerId,"SELECT * FROM executive_visuals.provider_audio_submissions WHERE owner_id=$1 AND provider='elevenlabs' AND provider_project_id=$2 AND provider_language_id=$3 AND ($4::uuid IS NULL OR project_scope_id=$4) LIMIT 1",[ownerId,projectId,languageId,projectScopeId||null]);return audioRow(r.rows[0]);
  },
  async claimDubbingCompletion({projectId,languageId,ownerId,projectScopeId,workerId,leaseSeconds=90}={}){
   if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw fail("Dubbing completion worker lease is invalid.","ELEVENLABS_COMPLETION_LEASE_INVALID");
   const claimToken=randomUUID();
   const r=await scopedQuery(ownerId,`UPDATE executive_visuals.provider_audio_submissions
    SET state='processing',completion_claim_worker=$5,completion_claim_token=$6::uuid,
     completion_lease_expires_at=clock_timestamp()+make_interval(secs=>$7),
     completion_attempt_count=completion_attempt_count+1,updated_at=clock_timestamp()
    WHERE owner_id=$1 AND provider='elevenlabs' AND provider_project_id=$2 AND provider_language_id=$3
     AND ($4::uuid IS NULL OR project_scope_id=$4)
     AND (state='submitted' OR (state='processing' AND completion_lease_expires_at<=clock_timestamp()))
    RETURNING id,completion_checkpoint,output_asset_id,completion_attempt_count`,
    [ownerId,projectId,languageId,projectScopeId||null,workerId,claimToken,leaseSeconds]);
   const row=r.rows?.[0];
   return row?{claimed:true,claimToken,attemptCount:Number(row.completion_attempt_count)||1,checkpoint:row.completion_checkpoint||"none",outputAssetId:row.output_asset_id||null}
    :{claimed:false,reason:"active_lease_or_terminal"};
  },
  async renewDubbingCompletion({projectId,languageId,ownerId,projectScopeId,workerId,claimToken,leaseSeconds=90}={}){
   if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128||!UUID.test(String(claimToken||""))||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw fail("Dubbing completion renewal arguments are invalid.","ELEVENLABS_COMPLETION_RENEW_INVALID");
   const r=await scopedQuery(ownerId,`UPDATE executive_visuals.provider_audio_submissions
    SET completion_lease_expires_at=clock_timestamp()+make_interval(secs=>$7),updated_at=clock_timestamp()
    WHERE owner_id=$1 AND provider='elevenlabs' AND provider_project_id=$2 AND provider_language_id=$3
     AND ($4::uuid IS NULL OR project_scope_id=$4) AND state='processing'
     AND completion_claim_worker=$5 AND completion_claim_token=$6::uuid
     AND completion_lease_expires_at>clock_timestamp() RETURNING id`,
    [ownerId,projectId,languageId,projectScopeId||null,workerId,claimToken,leaseSeconds]);
   return r.rowCount===1;
  },
  async checkpointDubbingOutput({projectId,languageId,ownerId,projectScopeId,workerId,claimToken,assetId}={}){
   if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128||!UUID.test(String(claimToken||""))||!UUID.test(String(assetId||"")))throw fail("Dubbing output checkpoint arguments are invalid.","ELEVENLABS_OUTPUT_CHECKPOINT_INVALID");
   const r=await scopedQuery(ownerId,`UPDATE executive_visuals.provider_audio_submissions
    SET output_asset_id=coalesce(output_asset_id,$1::uuid),completion_checkpoint='output_ingested',updated_at=clock_timestamp()
    WHERE owner_id=$2 AND provider='elevenlabs' AND provider_project_id=$3 AND provider_language_id=$4
     AND ($5::uuid IS NULL OR project_scope_id=$5) AND state='processing'
     AND completion_claim_worker=$6 AND completion_claim_token=$7::uuid
     AND completion_lease_expires_at>clock_timestamp()
     AND (output_asset_id IS NULL OR output_asset_id=$1::uuid) RETURNING output_asset_id`,
    [assetId,ownerId,projectId,languageId,projectScopeId||null,workerId,claimToken]);
   if(r.rowCount!==1)throw fail("Dubbing output checkpoint lost its completion lease or conflicts with an existing asset.","ELEVENLABS_COMPLETION_LEASE_LOST");
   return {assetId:r.rows[0].output_asset_id};
  },
  async listDubbingTasks({ownerId,projectId,limit=50}={}){
   const boundedLimit=Math.max(1,Math.min(100,Number(limit)||50));
   const r=projectId?await scopedQuery(ownerId,"SELECT * FROM executive_visuals.provider_audio_submissions WHERE owner_id=$1 AND project_scope_id=$2 AND provider='elevenlabs' ORDER BY created_at DESC LIMIT $3",[ownerId,projectId,boundedLimit]):await scopedQuery(ownerId,"SELECT * FROM executive_visuals.provider_audio_submissions WHERE owner_id=$1 AND provider='elevenlabs' ORDER BY created_at DESC LIMIT $2",[ownerId,boundedLimit]);return r.rows.map(audioRow);
  },
  async markDubbingState({ownerId,projectId,projectScopeId,languageId,state,assetId,errorCode,workerId,claimToken}={}){
   if(!["completed","failed","reconciliation_required"].includes(state))throw fail("Dubbing terminal state is invalid.");
   if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128||!UUID.test(String(claimToken||"")))throw fail("Dubbing terminal transition requires its completion lease.","ELEVENLABS_COMPLETION_LEASE_INVALID");
   const checkpoint=state==="completed"?"settled":state==="failed"?"failed":null;
   const r=await scopedQuery(ownerId,`UPDATE executive_visuals.provider_audio_submissions
    SET state=$1,output_asset_id=coalesce($2,output_asset_id),error_code=$3,
     completion_checkpoint=coalesce($4,completion_checkpoint),
     completion_claim_worker=NULL,completion_claim_token=NULL,completion_lease_expires_at=NULL,
     updated_at=clock_timestamp()
    WHERE owner_id=$5 AND provider='elevenlabs' AND provider_project_id=$6 AND provider_language_id=$7
     AND ($8::uuid IS NULL OR project_scope_id=$8) AND state='processing'
     AND completion_claim_worker=$9 AND completion_claim_token=$10::uuid
     AND completion_lease_expires_at>clock_timestamp()
     AND ($2::uuid IS NULL OR output_asset_id IS NULL OR output_asset_id=$2::uuid) RETURNING *`,
    [state,assetId||null,errorCode||null,checkpoint,ownerId,projectId,languageId,projectScopeId||null,workerId,claimToken]);
   if(r.rowCount!==1)throw fail("Dubbing terminal transition lost its completion lease.","ELEVENLABS_COMPLETION_LEASE_LOST");return audioRow(r.rows[0]);
  }
 });
 const localization=Object.freeze({
  async createLocale(a={}){
   for(const [v,l] of [[a.ownerId,"Owner ID"],[a.projectId,"Project ID"],[a.sourceAssetId,"Source asset ID"],[a.voiceConsentRef,"Voice consent reference"]])assertUuid(v,l);
   if(typeof a.targetLocale!=="string"||!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(a.targetLocale))throw fail("Localization target locale is invalid.","LOCALIZATION_TARGET_INVALID");
   if(typeof a.glossaryVersion!=="string"||!a.glossaryVersion.trim()||a.glossaryVersion.length>100)throw fail("A bounded glossary version is required.","LOCALIZATION_GLOSSARY_REQUIRED");
   if(!Array.isArray(a.stages)||a.stages.length!==stages.length||a.stages.some((item,index)=>!item||item.name!==stages[index]||
      (index===stages.indexOf("human_review")?!["awaiting_review","completed"].includes(item.status):item.status!=="queued"))){
    throw fail("Localization stages must follow the complete ordered workflow and start in a safe queued/review state.","LOCALIZATION_STAGE_PLAN_INVALID");
   }
   const initialStages=a.stages.map(item=>({name:item.name,status:item.status}));
   const r=await scopedQuery(a.ownerId,`INSERT INTO executive_visuals.localization_locales(id,owner_id,project_id,source_asset_id,source_locale,target_locale,glossary_version,voice_consent_ref,stages_json)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) ON CONFLICT(project_id,target_locale) DO NOTHING RETURNING *`,
    [randomUUID(),a.ownerId,a.projectId,a.sourceAssetId,a.sourceLocale||null,a.targetLocale,a.glossaryVersion,a.voiceConsentRef||null,JSON.stringify(initialStages)]);
   const row=r.rows[0]|| (await scopedQuery(a.ownerId,"SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3",[a.ownerId,a.projectId,a.targetLocale])).rows[0];
   if(!row||row.source_asset_id!==a.sourceAssetId||row.glossary_version!==a.glossaryVersion||row.voice_consent_ref!==(a.voiceConsentRef||null))throw fail("A localization target already exists with different source, glossary or consent inputs.","LOCALIZATION_TARGET_CONFLICT");
   return localeRow(row);
  },
  async getLocale({ownerId,projectId,targetLocale}={}){const r=await scopedQuery(ownerId,"SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3",[ownerId,projectId,targetLocale]);return localeRow(r.rows[0]);},
  async listLocales({ownerId,projectId}={}){const r=await scopedQuery(ownerId,"SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 ORDER BY created_at,target_locale",[ownerId,projectId]);return r.rows.map(localeRow);},
  async claimStage({ownerId,projectId,targetLocale,stage,workerId}={}){
   return tx(ownerId,async c=>{
    const q=await c.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3 FOR UPDATE",[ownerId,projectId,targetLocale]);const row=q.rows[0];if(!row)return {claimed:false,reason:"not_found"};
    const items=parseJson(row.stages_json)||[];if(row.claim_stage&&row.lease_expires_at&&new Date(row.lease_expires_at)<=now()){const expired=items.find(x=>x.name===row.claim_stage);if(expired?.status==="running")expired.status="queued";}
    const item=items.find(x=>x.name===stage);if(!item||item.status!=="queued")return {claimed:false,reason:"not_queued"};
    const token=randomUUID(),expires=new Date(now().getTime()+5*60*1000);item.status="running";item.claimedAt=now().toISOString();
    await c.query("UPDATE executive_visuals.localization_locales SET stages_json=$1::jsonb,claim_stage=$2,claim_token=$3,claim_worker=$4,lease_expires_at=$5,revision=revision+1,updated_at=clock_timestamp() WHERE id=$6",[JSON.stringify(items),stage,token,String(workerId||"worker").slice(0,100),expires,row.id]);
    return {claimed:true,token,stage,leaseExpiresAt:expires.toISOString()};
   });
  },
  async finishStage({ownerId,projectId,targetLocale,stage,claim,reviewerId,approved,result}={}){
   return tx(ownerId,async c=>{
    const q=await c.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3 FOR UPDATE",[ownerId,projectId,targetLocale]);const row=q.rows[0];if(!row)throw fail("Localization target not found.","LOCALIZATION_TARGET_NOT_FOUND");
    const items=parseJson(row.stages_json)||[];
    if(stage==="human_review"){const i=items.findIndex(x=>x.name==="human_review");if(!reviewerId||approved!==true||i<0||items[i].status!=="awaiting_review"||items.slice(0,i).some(x=>x.status!=="completed"))throw fail("All localization stages must finish before explicit human review approval.","LOCALIZATION_REVIEW_REQUIRED");}
    else if(!claim?.token||row.claim_stage!==stage||row.claim_token!==claim.token||!row.lease_expires_at||new Date(row.lease_expires_at)<=now())throw fail("Localization stage lease is stale.","LOCALIZATION_STAGE_LEASE_STALE");
    const item=items.find(x=>x.name===stage);if(!item)throw fail("Localization stage is invalid.");item.status="completed";item.completedAt=now().toISOString();if(reviewerId)item.reviewerId=reviewerId;
    const outputs=parseJson(row.stage_outputs_json)||{};outputs[stage]=result??{approved:true};
    const updated=await c.query("UPDATE executive_visuals.localization_locales SET stages_json=$1::jsonb,stage_outputs_json=$2::jsonb,claim_stage=NULL,claim_token=NULL,claim_worker=NULL,lease_expires_at=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE id=$3 RETURNING *",[JSON.stringify(items),JSON.stringify(outputs),row.id]);return localeRow(updated.rows[0]);
   });
  },
  async failStage({ownerId,projectId,targetLocale,stage,claim,reasonCode}={}){
   return tx(ownerId,async c=>{const q=await c.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3 FOR UPDATE",[ownerId,projectId,targetLocale]);const row=q.rows[0];if(!row||row.claim_stage!==stage||row.claim_token!==claim?.token||!row.lease_expires_at||new Date(row.lease_expires_at)<=now())throw fail("Localization stage lease is stale.","LOCALIZATION_STAGE_LEASE_STALE");
    const items=parseJson(row.stages_json)||[],item=items.find(x=>x.name===stage);if(!item)throw fail("Localization stage is invalid.");item.status="failed";item.errorCode=String(reasonCode||"LOCALIZATION_STAGE_FAILED").slice(0,100);
    const updated=await c.query("UPDATE executive_visuals.localization_locales SET stages_json=$1::jsonb,claim_stage=NULL,claim_token=NULL,claim_worker=NULL,lease_expires_at=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE id=$2 RETURNING *",[JSON.stringify(items),row.id]);return localeRow(updated.rows[0]);});
  },
  async requeueFailedStages({ownerId,projectId,targetLocale,stages:failed}={}){
   const q=await scopedQuery(ownerId,"SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3",[ownerId,projectId,targetLocale]);const row=q.rows[0];if(!row)return null;
   const items=parseJson(row.stages_json)||[];for(const name of failed){const item=items.find(x=>x.name===name);if(item?.status==="failed"){item.status="queued";delete item.errorCode;}}
   const u=await scopedQuery(ownerId,"UPDATE executive_visuals.localization_locales SET stages_json=$1::jsonb,revision=revision+1,updated_at=clock_timestamp() WHERE id=$2 RETURNING *",[JSON.stringify(items),row.id]);return localeRow(u.rows[0]);
  }
 });
 const vectors=Object.freeze({
  async create({ownerId,projectId,title,svg,width=1920,height=1080}={}){
   assertUuid(ownerId,"Owner ID");assertUuid(projectId,"Project ID");
   if(typeof title!=="string"||!title.trim()||title.length>160)throw fail("Vector design title is invalid.","VECTOR_ARTIFACT_INVALID");
   const safeSvg=sanitizeSvg(svg);if([width,height].some(n=>!Number.isInteger(n)||n<1||n>10000))throw fail("Vector dimensions must be between 1 and 10000 pixels.","VECTOR_ARTIFACT_INVALID");
   return tx(ownerId,async c=>{await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[projectId+":"+title.trim()]);const r=await c.query("SELECT coalesce(max(revision),0)+1 AS revision FROM executive_visuals.vector_design_artifacts WHERE project_id=$1 AND title=$2",[projectId,title.trim()]);const id=randomUUID();
    const row=await c.query("INSERT INTO executive_visuals.vector_design_artifacts(id,owner_id,project_id,title,revision,svg_text,content_hash,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",[id,ownerId,projectId,title.trim(),Number(r.rows[0].revision),safeSvg,hash(safeSvg),width,height]);return vectorRow(row.rows[0]);});
  },
  async list({ownerId,projectId,limit=50}={}){const r=await scopedQuery(ownerId,"SELECT * FROM executive_visuals.vector_design_artifacts WHERE owner_id=$1 AND project_id=$2 ORDER BY created_at DESC LIMIT $3",[ownerId,projectId,Math.max(1,Math.min(100,Number(limit)||50))]);return r.rows.map(vectorRow);},
  async get({ownerId,projectId,artifactId}={}){const r=await scopedQuery(ownerId,"SELECT * FROM executive_visuals.vector_design_artifacts WHERE owner_id=$1 AND project_id=$2 AND id=$3",[ownerId,projectId,artifactId]);return vectorRow(r.rows[0]);}
 });
 return Object.freeze({audio,localization,vectors,async checkReadiness(){
  const r=await pool.query(`SELECT
   to_regclass('executive_visuals.provider_audio_submissions') IS NOT NULL AS audio,
   to_regclass('executive_visuals.localization_locales') IS NOT NULL AS localization,
   to_regclass('executive_visuals.vector_design_artifacts') IS NOT NULL AS vectors,
   coalesce((select relrowsecurity and relforcerowsecurity from pg_class where oid=to_regclass('executive_visuals.provider_audio_submissions')),false) AS audio_forced_rls,
   coalesce((select relrowsecurity and relforcerowsecurity from pg_class where oid=to_regclass('executive_visuals.localization_locales')),false) AS localization_forced_rls,
   coalesce((select relrowsecurity and relforcerowsecurity from pg_class where oid=to_regclass('executive_visuals.vector_design_artifacts')),false) AS vectors_forced_rls,
   exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_submissions' and policyname='provider_audio_owner_scope') AS audio_owner_policy,
   exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='localization_locales' and policyname='localization_owner_scope') AS localization_owner_policy,
   exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='vector_design_artifacts' and policyname='vector_artifact_owner_scope') AS vectors_owner_policy,
   exists(select 1 from information_schema.columns where table_schema='executive_visuals' and table_name='provider_audio_submissions' and column_name='completion_claim_token') AS audio_completion_claim,
   exists(select 1 from information_schema.columns where table_schema='executive_visuals' and table_name='provider_audio_submissions' and column_name='completion_lease_expires_at') AS audio_completion_lease,
   exists(select 1 from information_schema.columns where table_schema='executive_visuals' and table_name='provider_audio_submissions' and column_name='completion_checkpoint') AS audio_completion_checkpoint,
   has_schema_privilege('executive_visuals_api_login','executive_visuals','USAGE') AS audio_api_schema_usage,
   has_schema_privilege('executive_visuals_worker_login','executive_visuals','USAGE') AS audio_worker_schema_usage`);
  const row=r.rows[0]||{};const ready=["audio","localization","vectors","audio_forced_rls","localization_forced_rls","vectors_forced_rls","audio_owner_policy","localization_owner_policy","vectors_owner_policy","audio_completion_claim","audio_completion_lease","audio_completion_checkpoint","audio_api_schema_usage","audio_worker_schema_usage"].every(key=>row[key]===true);
  return {backend:"neon-postgres",branch:"executive-visuals-staging",ready,checks:row};
 }});
}
