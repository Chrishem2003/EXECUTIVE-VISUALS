import { createHash, randomUUID } from "node:crypto";
import { sanitizeSvg } from "./svg-artifact-sanitizer.mjs";

const fail=(message,code="BATCH178_PERSISTENCE_INVALID")=>Object.assign(new Error(message),{code});
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");
const parse=(value,fallback={})=>{try{return value?JSON.parse(value):fallback;}catch{return fallback;}};
const json=value=>JSON.stringify(value??{});
const stages=["transcribe","translate","glossary_review","dub","subtitle_timing","graphics_localize","human_review","export"];

export function createBatch178Persistence({db,now=()=>new Date()}={}){
 if(!db||typeof db.prepare!=="function"||typeof db.exec!=="function")throw new TypeError("A SQLite-compatible database is required.");
 db.exec(`
 CREATE TABLE IF NOT EXISTS provider_audio_submissions(
  id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_scope_id TEXT REFERENCES projects(id) ON DELETE CASCADE,provider TEXT NOT NULL,
  operation TEXT NOT NULL,request_hash TEXT NOT NULL,source_asset_id TEXT,target_language TEXT,
  source_language TEXT,source_audio_seconds REAL,quote_id TEXT,reservation_id TEXT NOT NULL,
  rate_card_version TEXT NOT NULL,provider_cost_ceiling_usd REAL,commercial_policy_snapshot_json TEXT,state TEXT NOT NULL CHECK(state IN ('submitting','submitted','processing','completed','failed','reconciliation_required')),
  provider_project_id TEXT,provider_language_id TEXT,output_asset_id TEXT,error_code TEXT,
  created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
  UNIQUE(owner_id,provider,request_hash)
 );
 CREATE INDEX IF NOT EXISTS provider_audio_owner_idx ON provider_audio_submissions(owner_id,created_at DESC);
 CREATE UNIQUE INDEX IF NOT EXISTS provider_audio_external_task_idx ON provider_audio_submissions(provider,provider_project_id,provider_language_id) WHERE provider_project_id IS NOT NULL AND provider_language_id IS NOT NULL;
 CREATE TABLE IF NOT EXISTS localization_locales(
  id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,source_asset_id TEXT NOT NULL REFERENCES assets(id),
  source_locale TEXT,target_locale TEXT NOT NULL,glossary_version TEXT NOT NULL,voice_consent_ref TEXT,
  stages_json TEXT NOT NULL,stage_outputs_json TEXT NOT NULL DEFAULT '{}',revision INTEGER NOT NULL DEFAULT 1,
  claim_stage TEXT,claim_token TEXT,claim_worker TEXT,lease_expires_at TEXT,
  created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(project_id,target_locale)
 );
 CREATE INDEX IF NOT EXISTS localization_owner_idx ON localization_locales(owner_id,project_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS vector_design_artifacts(
  id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,title TEXT NOT NULL,
  revision INTEGER NOT NULL,svg_text TEXT NOT NULL,content_hash TEXT NOT NULL,
  width INTEGER NOT NULL,height INTEGER NOT NULL,created_at TEXT NOT NULL,
  UNIQUE(project_id,title,revision)
 );
 CREATE INDEX IF NOT EXISTS vector_design_project_idx ON vector_design_artifacts(owner_id,project_id,created_at DESC);
 `);

 const audioColumns=new Set(db.prepare("PRAGMA table_info(provider_audio_submissions)").all().map(column=>column.name));
 if(!audioColumns.has("provider_cost_ceiling_usd"))db.exec("ALTER TABLE provider_audio_submissions ADD COLUMN provider_cost_ceiling_usd REAL");
 if(!audioColumns.has("commercial_policy_snapshot_json"))db.exec("ALTER TABLE provider_audio_submissions ADD COLUMN commercial_policy_snapshot_json TEXT");
 const audio=Object.freeze({
  recordDubbingSubmission(args={}){
   const id=randomUUID(),createdAt=now().toISOString();
   if(!Number.isFinite(args.providerCostCeilingUsd)||args.providerCostCeilingUsd<=0||!args.commercialPolicySnapshot||args.commercialPolicySnapshot.provider!=="elevenlabs"||args.commercialPolicySnapshot.operation!=="dubbing.create")throw fail("Dubbing requires an approved provider cost ceiling and commercial policy snapshot.","ELEVENLABS_COST_CEILING_REQUIRED");
   try{
    db.prepare(`INSERT INTO provider_audio_submissions(id,owner_id,project_scope_id,provider,operation,request_hash,source_asset_id,target_language,source_language,source_audio_seconds,quote_id,reservation_id,rate_card_version,provider_cost_ceiling_usd,commercial_policy_snapshot_json,state,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'submitting',?,?)`).run(id,args.ownerId,args.projectScopeId||null,args.provider,args.operation||"dubbing.create",args.requestHash,args.sourceAssetId,args.targetLanguage,args.sourceLanguage||null,args.sourceAudioSeconds,args.quoteId,args.reservationId,args.rateCardVersion,args.providerCostCeilingUsd,json(args.commercialPolicySnapshot),createdAt,createdAt);
   }catch(error){
    if(String(error?.message||"").includes("UNIQUE"))throw fail("This exact dubbing request already has a durable submission record; reconcile it instead of submitting again.","ELEVENLABS_SUBMISSION_REPLAY");
    throw error;
   }
   return Object.freeze({created:true,id,state:"submitting"});
  },
  recordAudioSubmission(args={}){
   if(!args.ownerId||!args.projectScopeId||args.provider!=="elevenlabs"||!["speech.generate","sound_effect.generate"].includes(args.operation)||
      !/^[a-f0-9]{64}$/i.test(String(args.requestHash||""))||!args.quoteId||!args.reservationId||!args.rateCardVersion||
      !Number.isFinite(args.providerCostCeilingUsd)||args.providerCostCeilingUsd<=0||
      !args.commercialPolicySnapshot||args.commercialPolicySnapshot.provider!=="elevenlabs"||args.commercialPolicySnapshot.operation!==args.operation||typeof args.commercialPolicySnapshot.model!=="string"||!args.commercialPolicySnapshot.model.trim())
    throw fail("Audio journal requires a scoped operation, quote, reservation, cost ceiling and policy snapshot.","ELEVENLABS_SUBMISSION_JOURNAL_INVALID");
   const id=randomUUID(),createdAt=now().toISOString();
   const result=db.prepare(`INSERT OR IGNORE INTO provider_audio_submissions(
      id,owner_id,project_scope_id,provider,operation,request_hash,quote_id,reservation_id,rate_card_version,
      provider_cost_ceiling_usd,commercial_policy_snapshot_json,state,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,'submitting',?,?)`).run(id,args.ownerId,args.projectScopeId,args.provider,args.operation,args.requestHash,args.quoteId,args.reservationId,args.rateCardVersion,args.providerCostCeilingUsd,json(args.commercialPolicySnapshot),createdAt,createdAt);
   if(result.changes===1)return Object.freeze({created:true,id,state:"submitting"});
   const existing=db.prepare("SELECT * FROM provider_audio_submissions WHERE owner_id=? AND provider=? AND request_hash=?").get(args.ownerId,args.provider,args.requestHash);
   if(!existing||existing.project_scope_id!==args.projectScopeId||existing.operation!==args.operation||existing.quote_id!==args.quoteId||existing.reservation_id!==args.reservationId||Number(existing.provider_cost_ceiling_usd)!==args.providerCostCeilingUsd||JSON.stringify(parse(existing.commercial_policy_snapshot_json,null))!==JSON.stringify(args.commercialPolicySnapshot))
    throw fail("Audio request idempotency key conflicts with an existing journal record.","ELEVENLABS_SUBMISSION_REPLAY");
   return Object.freeze({created:false,id:existing.id,state:existing.state});
  },
  markAudioSubmission({ownerId,requestHash,state,assetId,errorCode}={}){
   if(!ownerId||!/^[a-f0-9]{64}$/i.test(String(requestHash||""))||!["processing","completed","failed","reconciliation_required"].includes(state))throw fail("Audio submission state update is invalid.");
   const result=db.prepare(`UPDATE provider_audio_submissions SET state=?,output_asset_id=COALESCE(?,output_asset_id),error_code=?,updated_at=?
    WHERE owner_id=? AND provider='elevenlabs' AND request_hash=? AND state IN ('submitting','processing','reconciliation_required')`).run(state,assetId||null,errorCode||null,now().toISOString(),ownerId,requestHash);
   if(result.changes!==1)throw fail("Audio submission is not available for this state transition.","ELEVENLABS_SUBMISSION_STATE_CONFLICT");
   const row=db.prepare("SELECT * FROM provider_audio_submissions WHERE owner_id=? AND provider='elevenlabs' AND request_hash=?").get(ownerId,requestHash);
   return row?mapAudio(row):null;
  },
  persistDubbingTask(args={}){
   const result=db.prepare(`UPDATE provider_audio_submissions SET provider_project_id=?,provider_language_id=?,state='submitted',updated_at=?
    WHERE owner_id=? AND provider='elevenlabs' AND request_hash=? AND state='submitting'`).run(args.projectId,args.languageId,now().toISOString(),args.ownerId,args.requestHash);
   if(result.changes!==1)throw fail("Dubbing task could not be linked to its durable pre-submission journal.","ELEVENLABS_TASK_PERSISTENCE_FAILED");
   const row=db.prepare("SELECT * FROM provider_audio_submissions WHERE owner_id=? AND provider='elevenlabs' AND provider_project_id=? AND provider_language_id=? AND project_scope_id=?").get(args.ownerId,args.projectId,args.languageId,args.projectScopeId??null);return row?mapAudio(row):null;
  },
  getDubbingTask({projectId,languageId,ownerId,projectScopeId}={}){
   const row=db.prepare(`SELECT * FROM provider_audio_submissions WHERE owner_id=? AND provider='elevenlabs' AND provider_project_id=? AND provider_language_id=? AND (? IS NULL OR project_scope_id=?)`).get(ownerId,projectId,languageId,projectScopeId??null,projectScopeId??null);
   return row?mapAudio(row):null;
  },
  claimDubbingCompletion({projectId,languageId,ownerId,projectScopeId}={}){
   db.exec("BEGIN IMMEDIATE");
   try{
    const changed=db.prepare("UPDATE provider_audio_submissions SET state='processing',updated_at=? WHERE owner_id=? AND provider='elevenlabs' AND provider_project_id=? AND provider_language_id=? AND (? IS NULL OR project_scope_id=?) AND state='submitted'").run(now().toISOString(),ownerId,projectId,languageId,projectScopeId??null,projectScopeId??null);
    db.exec("COMMIT");return {claimed:changed.changes===1,reason:changed.changes===1?null:"already_claimed_or_terminal"};
   }catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
  },
  listDubbingTasks({ownerId,projectId,limit=50}={}){
   const rows=projectId
    ?db.prepare("SELECT * FROM provider_audio_submissions WHERE owner_id=? AND project_scope_id=? AND provider='elevenlabs' ORDER BY created_at DESC LIMIT ?").all(ownerId,projectId,Math.max(1,Math.min(100,Number(limit)||50)))
    :db.prepare("SELECT * FROM provider_audio_submissions WHERE owner_id=? AND provider='elevenlabs' ORDER BY created_at DESC LIMIT ?").all(ownerId,Math.max(1,Math.min(100,Number(limit)||50)));
   return rows.map(mapAudio);
  },
  markDubbingState({ownerId,projectId,languageId,state,assetId,errorCode}={}){
   if(!["processing","completed","failed","reconciliation_required"].includes(state))throw fail("Dubbing state is invalid.");
   const result=db.prepare(`UPDATE provider_audio_submissions SET state=?,output_asset_id=COALESCE(?,output_asset_id),error_code=?,updated_at=?
    WHERE owner_id=? AND provider='elevenlabs' AND provider_project_id=? AND provider_language_id=?`).run(state,assetId||null,errorCode||null,now().toISOString(),ownerId,projectId,languageId);
   if(result.changes!==1)throw fail("Dubbing task was not found for this owner.","ELEVENLABS_TASK_NOT_FOUND");
   const row=db.prepare("SELECT * FROM provider_audio_submissions WHERE owner_id=? AND provider='elevenlabs' AND provider_project_id=? AND provider_language_id=?").get(ownerId,projectId,languageId);return row?mapAudio(row):null;
  }
 });
 function mapAudio(row){return {id:row.id,ownerId:row.owner_id,projectId:row.project_scope_id,provider:row.provider,operation:row.operation,requestHash:row.request_hash,sourceAssetId:row.source_asset_id,targetLanguage:row.target_language,sourceLanguage:row.source_language,sourceAudioSeconds:row.source_audio_seconds,quoteId:row.quote_id,reservationId:row.reservation_id,rateCardVersion:row.rate_card_version,providerCostCeilingUsd:row.provider_cost_ceiling_usd===null?null:Number(row.provider_cost_ceiling_usd),commercialPolicySnapshot:parse(row.commercial_policy_snapshot_json,null),state:row.state,providerProjectId:row.provider_project_id,providerLanguageId:row.provider_language_id,outputAssetId:row.output_asset_id,errorCode:row.error_code,createdAt:row.created_at,updatedAt:row.updated_at};}

 const localization=Object.freeze({
  getProject({ownerId,projectId}={}){return db.prepare("SELECT id,owner_id FROM projects WHERE id=? AND owner_id=? AND archived_at IS NULL").get(projectId,ownerId)||null;},
  createLocale(args={}){
   const id=randomUUID(),timestamp=now().toISOString();
   db.prepare(`INSERT OR IGNORE INTO localization_locales(id,owner_id,project_id,source_asset_id,source_locale,target_locale,glossary_version,voice_consent_ref,stages_json,stage_outputs_json,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,'{}',?,?)`).run(id,args.ownerId,args.projectId,args.sourceAssetId,args.sourceLocale||null,args.targetLocale,args.glossaryVersion,args.voiceConsentRef||null,json(args.stages),timestamp,timestamp);
   const existing=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(args.ownerId,args.projectId,args.targetLocale);
   if(existing.source_asset_id!==args.sourceAssetId||existing.source_locale!==(args.sourceLocale||null)||existing.glossary_version!==args.glossaryVersion||existing.voice_consent_ref!==(args.voiceConsentRef||null))throw fail("A localization target already exists with different source, glossary or consent inputs.","LOCALIZATION_TARGET_CONFLICT");
   return mapLocale(existing);
  },
  getLocale({ownerId,projectId,targetLocale}={}){
   const row=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);
   return row?mapLocale(row):null;
  },
  listLocales({ownerId,projectId}={}){
   return db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? ORDER BY created_at,target_locale").all(ownerId,projectId).map(mapLocale);
  },
  claimStage({ownerId,projectId,targetLocale,stage,workerId}={}){
   db.exec("BEGIN IMMEDIATE");
   try{
    const row=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);
    if(!row){db.exec("COMMIT");return {claimed:false,reason:"not_found"};}
    const items=parse(row.stages_json,[]),item=items.find(x=>x.name===stage);
    if(!item||item.status!=="queued"){
     if(row.claim_stage===stage&&row.lease_expires_at&&Date.parse(row.lease_expires_at)<=now().getTime()){
      item.status="queued";row.claim_stage=null;row.claim_token=null;row.claim_worker=null;row.lease_expires_at=null;
     }else{db.exec("COMMIT");return {claimed:false,reason:"not_queued"};}
    }
    const token=randomUUID(),expires=new Date(now().getTime()+5*60*1000).toISOString();
    item.status="running";item.claimedAt=now().toISOString();
    db.prepare("UPDATE localization_locales SET stages_json=?,claim_stage=?,claim_token=?,claim_worker=?,lease_expires_at=?,revision=revision+1,updated_at=? WHERE id=?")
     .run(json(items),stage,token,String(workerId||"worker").slice(0,100),expires,now().toISOString(),row.id);
    db.exec("COMMIT");return {claimed:true,token,stage,leaseExpiresAt:expires};
   }catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
  },
  finishStage({ownerId,projectId,targetLocale,stage,claim,reviewerId,approved,result}={}){
   db.exec("BEGIN IMMEDIATE");
   try{
    const row=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);
    if(!row)throw fail("Localization target not found.","LOCALIZATION_TARGET_NOT_FOUND");
    const items=parse(row.stages_json,[]);
    if(stage==="human_review"){
     if(!reviewerId||approved!==true)throw fail("Human review approval is required.","LOCALIZATION_REVIEW_REQUIRED");
     const reviewIndex=items.findIndex(x=>x.name==="human_review");if(reviewIndex<0||items[reviewIndex].status!=="awaiting_review"||items.slice(0,reviewIndex).some(x=>x.status!=="completed"))throw fail("All localization stages must finish before human review.","LOCALIZATION_REVIEW_REQUIRED");
    }else if(!claim?.token||row.claim_stage!==stage||row.claim_token!==claim.token||Date.parse(row.lease_expires_at||"")<=now().getTime())throw fail("Localization stage lease is stale.","LOCALIZATION_STAGE_LEASE_STALE");
    const item=items.find(x=>x.name===stage);if(!item)throw fail("Localization stage is invalid.");
    item.status="completed";item.completedAt=now().toISOString();if(reviewerId)item.reviewerId=reviewerId;
    const outputs=parse(row.stage_outputs_json,{});outputs[stage]=result??{approved:true};
    db.prepare("UPDATE localization_locales SET stages_json=?,stage_outputs_json=?,claim_stage=NULL,claim_token=NULL,claim_worker=NULL,lease_expires_at=NULL,revision=revision+1,updated_at=? WHERE id=?")
     .run(json(items),json(outputs),now().toISOString(),row.id);
    db.exec("COMMIT");const updated=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);return mapLocale(updated);
   }catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
  },
  failStage({ownerId,projectId,targetLocale,stage,claim,reasonCode}={}){
   const row=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);
   if(!row||row.claim_stage!==stage||row.claim_token!==claim?.token||Date.parse(row.lease_expires_at||"")<=now().getTime())throw fail("Localization stage lease is stale.","LOCALIZATION_STAGE_LEASE_STALE");
   const items=parse(row.stages_json,[]),item=items.find(x=>x.name===stage);if(!item)throw fail("Localization stage is invalid.");
   item.status="failed";item.errorCode=String(reasonCode||"LOCALIZATION_STAGE_FAILED").slice(0,100);
   db.prepare("UPDATE localization_locales SET stages_json=?,claim_stage=NULL,claim_token=NULL,claim_worker=NULL,lease_expires_at=NULL,revision=revision+1,updated_at=? WHERE id=?")
    .run(json(items),now().toISOString(),row.id);
   const updated=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);return updated?mapLocale(updated):null;
  },
  requeueFailedStages({ownerId,projectId,targetLocale,stages:failed}={}){
   const row=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);
   if(!row)return null;const items=parse(row.stages_json,[]);
   for(const name of failed){const item=items.find(x=>x.name===name);if(item?.status==="failed"){item.status="queued";delete item.errorCode;}}
   db.prepare("UPDATE localization_locales SET stages_json=?,revision=revision+1,updated_at=? WHERE id=?").run(json(items),now().toISOString(),row.id);
   const updated=db.prepare("SELECT * FROM localization_locales WHERE owner_id=? AND project_id=? AND target_locale=?").get(ownerId,projectId,targetLocale);return updated?mapLocale(updated):null;
  }
 });
 function mapLocale(row){return {id:row.id,ownerId:row.owner_id,projectId:row.project_id,sourceAssetId:row.source_asset_id,sourceLocale:row.source_locale,targetLocale:row.target_locale,glossaryVersion:row.glossary_version,voiceConsentRef:row.voice_consent_ref,stages:parse(row.stages_json,[]),stageOutputs:parse(row.stage_outputs_json,{}),revision:row.revision,createdAt:row.created_at,updatedAt:row.updated_at};}

 const vectors=Object.freeze({
  create({ownerId,projectId,title,svg,width=1920,height=1080}={}){
   if(typeof title!=="string"||!title.trim()||title.length>160)throw fail("Vector design title is invalid.","VECTOR_ARTIFACT_INVALID");
   const safeSvg=sanitizeSvg(svg),contentHash=hash(safeSvg),id=randomUUID();
   const dims=[width,height];if(dims.some(n=>!Number.isInteger(n)||n<1||n>10000))throw fail("Vector dimensions must be between 1 and 10000 pixels.","VECTOR_ARTIFACT_INVALID");
   db.exec("BEGIN IMMEDIATE");
   try{
    const revision=Number(db.prepare("SELECT COALESCE(MAX(revision),0)+1 AS revision FROM vector_design_artifacts WHERE project_id=? AND title=?").get(projectId,title.trim()).revision);
    const row=db.prepare("INSERT INTO vector_design_artifacts(id,owner_id,project_id,title,revision,svg_text,content_hash,width,height,created_at) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING *")
     .get(id,ownerId,projectId,title.trim(),revision,safeSvg,contentHash,width,height,now().toISOString());
    db.exec("COMMIT");return mapVector(row);
   }catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
  },
  list({ownerId,projectId,limit=50}={}){
   return db.prepare("SELECT * FROM vector_design_artifacts WHERE owner_id=? AND project_id=? ORDER BY created_at DESC LIMIT ?").all(ownerId,projectId,Math.max(1,Math.min(100,Number(limit)||50))).map(mapVector);
  },
  get({ownerId,projectId,artifactId}={}){
   const row=db.prepare("SELECT * FROM vector_design_artifacts WHERE owner_id=? AND project_id=? AND id=?").get(ownerId,projectId,artifactId);return row?mapVector(row):null;
  }
 });
 function mapVector(row){return {id:row.id,projectId:row.project_id,title:row.title,revision:row.revision,svg:row.svg_text,contentHash:row.content_hash,width:row.width,height:row.height,createdAt:row.created_at};}
 return Object.freeze({audio,localization,vectors});
}
