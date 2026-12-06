import { createHash,randomUUID } from "node:crypto";
import { sanitizeSvg } from "./svg-artifact-sanitizer.mjs";
const fail=(message,code="BATCH178_PERSISTENCE_INVALID")=>Object.assign(new Error(message),{code});
const stages=["transcribe","translate","glossary_review","dub","subtitle_timing","graphics_localize","human_review","export"];
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const parseJson=value=>typeof value==="string"?JSON.parse(value):value;
function audioRow(r){return r?{id:r.id,ownerId:r.owner_id,projectId:r.project_scope_id,provider:r.provider,operation:r.operation,requestHash:r.request_hash,sourceAssetId:r.source_asset_id,targetLanguage:r.target_language,sourceLanguage:r.source_language,sourceAudioSeconds:Number(r.source_audio_seconds),quoteId:r.quote_id,reservationId:r.reservation_id,rateCardVersion:r.rate_card_version,providerCostCeilingUsd:r.provider_cost_ceiling_usd===null?null:Number(r.provider_cost_ceiling_usd),commercialPolicySnapshot:parseJson(r.commercial_policy_snapshot)||null,state:r.state,providerProjectId:r.provider_project_id,providerLanguageId:r.provider_language_id,outputAssetId:r.output_asset_id,errorCode:r.error_code,createdAt:r.created_at,updatedAt:r.updated_at}:null;}
function localeRow(r){return r?{id:r.id,ownerId:r.owner_id,projectId:r.project_id,sourceAssetId:r.source_asset_id,sourceLocale:r.source_locale,targetLocale:r.target_locale,glossaryVersion:r.glossary_version,voiceConsentRef:r.voice_consent_ref,stages:parseJson(r.stages_json)||[],stageOutputs:parseJson(r.stage_outputs_json)||{},revision:Number(r.revision),createdAt:r.created_at,updatedAt:r.updated_at}:null;}
function vectorRow(r){return r?{id:r.id,projectId:r.project_id,title:r.title,revision:Number(r.revision),svg:r.svg_text,contentHash:r.content_hash,width:Number(r.width),height:Number(r.height),createdAt:r.created_at}:null;}
function assertUuid(value,label){if(!UUID.test(String(value||"")))throw fail(label+" must be a UUID.","BATCH178_ID_INVALID");}
function assertAudioCommercialPolicySnapshot(value,operation){
 if(!value||typeof value!=="object"||Array.isArray(value)||value.provider!=="elevenlabs"||value.operation!==operation||
    typeof value.model!=="string"||!value.model.trim()||
    !Number.isFinite(value.targetGrossMargin)||value.targetGrossMargin<=0||value.targetGrossMargin>=1||
    !Number.isFinite(value.minimumMarkup)||value.minimumMarkup<0||
    !Number.isSafeInteger(value.creditsPerUsd)||value.creditsPerUsd<1||
    !Number.isFinite(value.operatingCostUsd)||value.operatingCostUsd<0||
    !Number.isFinite(value.paymentFeeRate)||value.paymentFeeRate<0||value.paymentFeeRate>=1||
    !Number.isFinite(value.paymentFeeFixedUsd)||value.paymentFeeFixedUsd<0)throw fail("Audio submission requires a validated immutable commercial policy snapshot.","ELEVENLABS_COMMERCIAL_POLICY_REQUIRED");
 return value;
}

export function createNeonBatch178Repositories({pool,now=()=>new Date()}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("A Neon PostgreSQL query pool is required.");
 async function tx(work){if(typeof pool.connect!=="function")throw new TypeError("A Neon PostgreSQL pool with transaction connections is required for writes.");const client=await pool.connect();try{await client.query("BEGIN");const result=await work(client);await client.query("COMMIT");return result;}catch(error){try{await client.query("ROLLBACK");}catch{}throw error;}finally{client.release();}}
 const audio=Object.freeze({
  async recordDubbingSubmission(a={}){
   assertUuid(a.ownerId,"Owner ID");if(a.projectScopeId)assertUuid(a.projectScopeId,"Project ID");
   if(!Number.isFinite(a.providerCostCeilingUsd)||a.providerCostCeilingUsd<=0)throw fail("Dubbing requires a bounded provider-cost ceiling.","ELEVENLABS_COST_CEILING_REQUIRED");
   assertAudioCommercialPolicySnapshot(a.commercialPolicySnapshot,"dubbing.create");
   try{const r=await pool.query(`INSERT INTO executive_visuals.provider_audio_submissions(id,owner_id,project_scope_id,provider,operation,request_hash,source_asset_id,target_language,source_language,source_audio_seconds,quote_id,reservation_id,rate_card_version,provider_cost_ceiling_usd,commercial_policy_snapshot,state)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'submitting') RETURNING id,state`,
    [randomUUID(),a.ownerId,a.projectScopeId||null,a.provider,a.operation||"dubbing.create",a.requestHash,a.sourceAssetId,a.targetLanguage,a.sourceLanguage||null,a.sourceAudioSeconds,a.quoteId,a.reservationId,a.rateCardVersion,a.providerCostCeilingUsd,a.commercialPolicySnapshot]);
    return {created:true,id:r.rows[0].id,state:r.rows[0].state};
   }catch(error){if(error.code==="23505")throw fail("This exact dubbing request already has a durable submission record; reconcile it instead of submitting again.","ELEVENLABS_SUBMISSION_REPLAY");throw error;}
  },
  async recordAudioSubmission(a={}){
   assertUuid(a.ownerId,"Owner ID");assertUuid(a.projectScopeId,"Project ID");
   if(a.provider!=="elevenlabs"||!["speech.generate","sound_effect.generate"].includes(a.operation)||
      typeof a.requestHash!=="string"||!/^[a-f0-9]{64}$/i.test(a.requestHash)||
      typeof a.quoteId!=="string"||!a.quoteId.trim()||typeof a.reservationId!=="string"||!a.reservationId.trim()||
      typeof a.rateCardVersion!=="string"||!a.rateCardVersion.trim()||
      !Number.isFinite(a.providerCostCeilingUsd)||a.providerCostCeilingUsd<=0)throw fail("Audio submission journal requires a scoped operation, quote, reservation and cost ceiling.","ELEVENLABS_SUBMISSION_JOURNAL_INVALID");
   assertAudioCommercialPolicySnapshot(a.commercialPolicySnapshot,a.operation);
   const r=await pool.query(`INSERT INTO executive_visuals.provider_audio_submissions(
      id,owner_id,project_scope_id,provider,operation,request_hash,quote_id,reservation_id,rate_card_version,provider_cost_ceiling_usd,commercial_policy_snapshot,state
     ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'submitting')
     ON CONFLICT(owner_id,provider,request_hash) DO NOTHING RETURNING id,state`,
     [randomUUID(),a.ownerId,a.projectScopeId,a.provider,a.operation,a.requestHash,a.quoteId,a.reservationId,a.rateCardVersion,a.providerCostCeilingUsd,a.commercialPolicySnapshot]);
   if(r.rowCount===1)return {created:true,id:r.rows[0].id,state:r.rows[0].state};
   const existingResult=await pool.query("SELECT * FROM executive_visuals.provider_audio_submissions WHERE owner_id=$1 AND provider=$2 AND request_hash=$3 LIMIT 1",[a.ownerId,a.provider,a.requestHash]);
   const existing=existingResult.rows[0];
   if(!existing||existing.project_scope_id!==a.projectScopeId||existing.operation!==a.operation||
      existing.quote_id!==a.quoteId||existing.reservation_id!==a.reservationId||
      Number(existing.provider_cost_ceiling_usd)!==a.providerCostCeilingUsd||
      JSON.stringify(parseJson(existing.commercial_policy_snapshot))!==JSON.stringify(a.commercialPolicySnapshot)){
    throw fail("Audio request idempotency key conflicts with an existing journal record.","ELEVENLABS_SUBMISSION_REPLAY");
   }
   return {created:false,id:existing.id,state:existing.state};
  },
  async markAudioSubmission({ownerId,requestHash,state,assetId,errorCode}={}){
   assertUuid(ownerId,"Owner ID");
   if(typeof requestHash!=="string"||!/^[a-f0-9]{64}$/i.test(requestHash)||
      !["processing","completed","failed","reconciliation_required"].includes(state))throw fail("Audio submission state update is invalid.");
   if(assetId)assertUuid(assetId,"Output asset ID");
   const r=await pool.query(`UPDATE executive_visuals.provider_audio_submissions
      SET state=$1,output_asset_id=coalesce($2,output_asset_id),error_code=$3,updated_at=clock_timestamp()
      WHERE owner_id=$4 AND provider='elevenlabs' AND request_hash=$5
        AND state IN ('submitting','processing','reconciliation_required') RETURNING *`,
      [state,assetId||null,typeof errorCode==="string"?errorCode.slice(0,80):null,ownerId,requestHash]);
   if(r.rowCount!==1)throw fail("Audio submission is not available for this state transition.","ELEVENLABS_SUBMISSION_STATE_CONFLICT");
   return audioRow(r.rows[0]);
  },
  async persistDubbingTask(a={}){
   const r=await pool.query(`UPDATE executive_visuals.provider_audio_submissions SET provider_project_id=$1,provider_language_id=$2,state='submitted',updated_at=clock_timestamp()
    WHERE owner_id=$3 AND provider='elevenlabs' AND request_hash=$4 AND state='submitting' RETURNING *`,[a.projectId,a.languageId,a.ownerId,a.requestHash]);
   if(r.rowCount!==1)throw fail("Dubbing task could not be linked to its durable pre-submission journal.","ELEVENLABS_TASK_PERSISTENCE_FAILED");
   return audioRow(r.rows[0]);
  },
  async getDubbingTask({projectId,languageId,ownerId,projectScopeId}={}){
   const r=await pool.query("SELECT * FROM executive_visuals.provider_audio_submissions WHERE owner_id=$1 AND provider='elevenlabs' AND provider_project_id=$2 AND provider_language_id=$3 AND ($4::uuid IS NULL OR project_scope_id=$4) LIMIT 1",[ownerId,projectId,languageId,projectScopeId||null]);return audioRow(r.rows[0]);
  },
  async claimDubbingCompletion({projectId,languageId,ownerId,projectScopeId}={}){
   const r=await pool.query("UPDATE executive_visuals.provider_audio_submissions SET state='processing',updated_at=clock_timestamp() WHERE owner_id=$1 AND provider='elevenlabs' AND provider_project_id=$2 AND provider_language_id=$3 AND ($4::uuid IS NULL OR project_scope_id=$4) AND state='submitted' RETURNING id",[ownerId,projectId,languageId,projectScopeId||null]);
   return {claimed:r.rowCount===1,reason:r.rowCount===1?null:"already_claimed_or_terminal"};
  },
  async listDubbingTasks({ownerId,projectId,limit=50}={}){
   const boundedLimit=Math.max(1,Math.min(100,Number(limit)||50));
   const r=projectId?await pool.query("SELECT * FROM executive_visuals.provider_audio_submissions WHERE owner_id=$1 AND project_scope_id=$2 AND provider='elevenlabs' ORDER BY created_at DESC LIMIT $3",[ownerId,projectId,boundedLimit]):await pool.query("SELECT * FROM executive_visuals.provider_audio_submissions WHERE owner_id=$1 AND provider='elevenlabs' ORDER BY created_at DESC LIMIT $2",[ownerId,boundedLimit]);return r.rows.map(audioRow);
  },
  async markDubbingState({ownerId,projectId,languageId,state,assetId,errorCode}={}){
   if(!["processing","completed","failed","reconciliation_required"].includes(state))throw fail("Dubbing state is invalid.");
   const r=await pool.query("UPDATE executive_visuals.provider_audio_submissions SET state=$1,output_asset_id=coalesce($2,output_asset_id),error_code=$3,updated_at=clock_timestamp() WHERE owner_id=$4 AND provider='elevenlabs' AND provider_project_id=$5 AND provider_language_id=$6 RETURNING *",[state,assetId||null,errorCode||null,ownerId,projectId,languageId]);
   if(r.rowCount!==1)throw fail("Dubbing task was not found for this owner.","ELEVENLABS_TASK_NOT_FOUND");return audioRow(r.rows[0]);
  }
 });
 const localization=Object.freeze({
  async createLocale(a={}){
   for(const [v,l] of [[a.ownerId,"Owner ID"],[a.projectId,"Project ID"],[a.sourceAssetId,"Source asset ID"]])assertUuid(v,l);
   const r=await pool.query(`INSERT INTO executive_visuals.localization_locales(id,owner_id,project_id,source_asset_id,source_locale,target_locale,glossary_version,voice_consent_ref,stages_json)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) ON CONFLICT(project_id,target_locale) DO NOTHING RETURNING *`,
    [randomUUID(),a.ownerId,a.projectId,a.sourceAssetId,a.sourceLocale||null,a.targetLocale,a.glossaryVersion,a.voiceConsentRef||null,JSON.stringify(a.stages||[])]);
   const row=r.rows[0]|| (await pool.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3",[a.ownerId,a.projectId,a.targetLocale])).rows[0];
   if(!row||row.source_asset_id!==a.sourceAssetId||row.glossary_version!==a.glossaryVersion||row.voice_consent_ref!==(a.voiceConsentRef||null))throw fail("A localization target already exists with different source, glossary or consent inputs.","LOCALIZATION_TARGET_CONFLICT");
   return localeRow(row);
  },
  async getLocale({ownerId,projectId,targetLocale}={}){const r=await pool.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3",[ownerId,projectId,targetLocale]);return localeRow(r.rows[0]);},
  async listLocales({ownerId,projectId}={}){const r=await pool.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 ORDER BY created_at,target_locale",[ownerId,projectId]);return r.rows.map(localeRow);},
  async claimStage({ownerId,projectId,targetLocale,stage,workerId}={}){
   return tx(async c=>{
    const q=await c.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3 FOR UPDATE",[ownerId,projectId,targetLocale]);const row=q.rows[0];if(!row)return {claimed:false,reason:"not_found"};
    const items=parseJson(row.stages_json)||[];if(row.claim_stage&&row.lease_expires_at&&new Date(row.lease_expires_at)<=now()){const expired=items.find(x=>x.name===row.claim_stage);if(expired?.status==="running")expired.status="queued";}
    const item=items.find(x=>x.name===stage);if(!item||item.status!=="queued")return {claimed:false,reason:"not_queued"};
    const token=randomUUID(),expires=new Date(now().getTime()+5*60*1000);item.status="running";item.claimedAt=now().toISOString();
    await c.query("UPDATE executive_visuals.localization_locales SET stages_json=$1::jsonb,claim_stage=$2,claim_token=$3,claim_worker=$4,lease_expires_at=$5,revision=revision+1,updated_at=clock_timestamp() WHERE id=$6",[JSON.stringify(items),stage,token,String(workerId||"worker").slice(0,100),expires,row.id]);
    return {claimed:true,token,stage,leaseExpiresAt:expires.toISOString()};
   });
  },
  async finishStage({ownerId,projectId,targetLocale,stage,claim,reviewerId,approved,result}={}){
   return tx(async c=>{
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
   return tx(async c=>{const q=await c.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3 FOR UPDATE",[ownerId,projectId,targetLocale]);const row=q.rows[0];if(!row||row.claim_stage!==stage||row.claim_token!==claim?.token||!row.lease_expires_at||new Date(row.lease_expires_at)<=now())throw fail("Localization stage lease is stale.","LOCALIZATION_STAGE_LEASE_STALE");
    const items=parseJson(row.stages_json)||[],item=items.find(x=>x.name===stage);if(!item)throw fail("Localization stage is invalid.");item.status="failed";item.errorCode=String(reasonCode||"LOCALIZATION_STAGE_FAILED").slice(0,100);
    const updated=await c.query("UPDATE executive_visuals.localization_locales SET stages_json=$1::jsonb,claim_stage=NULL,claim_token=NULL,claim_worker=NULL,lease_expires_at=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE id=$2 RETURNING *",[JSON.stringify(items),row.id]);return localeRow(updated.rows[0]);});
  },
  async requeueFailedStages({ownerId,projectId,targetLocale,stages:failed}={}){
   const q=await pool.query("SELECT * FROM executive_visuals.localization_locales WHERE owner_id=$1 AND project_id=$2 AND target_locale=$3",[ownerId,projectId,targetLocale]);const row=q.rows[0];if(!row)return null;
   const items=parseJson(row.stages_json)||[];for(const name of failed){const item=items.find(x=>x.name===name);if(item?.status==="failed"){item.status="queued";delete item.errorCode;}}
   const u=await pool.query("UPDATE executive_visuals.localization_locales SET stages_json=$1::jsonb,revision=revision+1,updated_at=clock_timestamp() WHERE id=$2 RETURNING *",[JSON.stringify(items),row.id]);return localeRow(u.rows[0]);
  }
 });
 const vectors=Object.freeze({
  async create({ownerId,projectId,title,svg,width=1920,height=1080}={}){
   assertUuid(ownerId,"Owner ID");assertUuid(projectId,"Project ID");
   if(typeof title!=="string"||!title.trim()||title.length>160)throw fail("Vector design title is invalid.","VECTOR_ARTIFACT_INVALID");
   const safeSvg=sanitizeSvg(svg);if([width,height].some(n=>!Number.isInteger(n)||n<1||n>10000))throw fail("Vector dimensions must be between 1 and 10000 pixels.","VECTOR_ARTIFACT_INVALID");
   return tx(async c=>{await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[projectId+":"+title.trim()]);const r=await c.query("SELECT coalesce(max(revision),0)+1 AS revision FROM executive_visuals.vector_design_artifacts WHERE project_id=$1 AND title=$2",[projectId,title.trim()]);const id=randomUUID();
    const row=await c.query("INSERT INTO executive_visuals.vector_design_artifacts(id,owner_id,project_id,title,revision,svg_text,content_hash,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",[id,ownerId,projectId,title.trim(),Number(r.rows[0].revision),safeSvg,hash(safeSvg),width,height]);return vectorRow(row.rows[0]);});
  },
  async list({ownerId,projectId,limit=50}={}){const r=await pool.query("SELECT * FROM executive_visuals.vector_design_artifacts WHERE owner_id=$1 AND project_id=$2 ORDER BY created_at DESC LIMIT $3",[ownerId,projectId,Math.max(1,Math.min(100,Number(limit)||50))]);return r.rows.map(vectorRow);},
  async get({ownerId,projectId,artifactId}={}){const r=await pool.query("SELECT * FROM executive_visuals.vector_design_artifacts WHERE owner_id=$1 AND project_id=$2 AND id=$3",[ownerId,projectId,artifactId]);return vectorRow(r.rows[0]);}
 });
 return Object.freeze({audio,localization,vectors,async checkReadiness(){
  const r=await pool.query(`SELECT
   to_regclass('executive_visuals.provider_audio_submissions') IS NOT NULL AS audio,
   to_regclass('executive_visuals.localization_locales') IS NOT NULL AS localization,
   to_regclass('executive_visuals.vector_design_artifacts') IS NOT NULL AS vectors,
   EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='executive_visuals' AND table_name='provider_audio_submissions' AND column_name='provider_cost_ceiling_usd') AS audio_cost_ceiling,
   EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='executive_visuals' AND table_name='provider_audio_submissions' AND column_name='commercial_policy_snapshot') AS audio_policy_snapshot`);
  const row=r.rows[0]||{};return {backend:"neon-postgres",branch:"executive-visuals-staging",
   ready:row.audio===true&&row.localization===true&&row.vectors===true,
   audioGovernanceReady:row.audio===true&&row.audio_cost_ceiling===true&&row.audio_policy_snapshot===true,checks:row};
 }
 }});
}
