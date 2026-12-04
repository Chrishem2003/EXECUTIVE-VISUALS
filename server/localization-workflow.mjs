const STAGES=["transcribe","translate","glossary_review","dub","subtitle_timing","graphics_localize","human_review","export"];
const fail=(message,code="LOCALIZATION_WORKFLOW_INVALID")=>Object.assign(new Error(message),{code});
const ID=/^[A-Za-z0-9_-]{1,100}$/;
function locale(value){const v=String(value||"").trim();if(!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(v))throw fail("Target locale must be a valid BCP-47 language tag.");return v;}
/** Per-locale durable workflow coordinator; completed locales are never re-enqueued by retrying another locale. */
export function createLocalizationWorkflow({repository,stages={},authorizeProject,requireHumanApproval=true}={}){
 if(!repository||typeof repository.getProject!=="function"||typeof repository.createLocale!=="function"||typeof repository.getLocale!=="function"||typeof repository.claimStage!=="function"||typeof repository.finishStage!=="function"||typeof repository.failStage!=="function"||typeof authorizeProject!=="function")throw fail("Localization requires a durable repository and project authorization.");
 for(const stage of STAGES)if(typeof stages[stage]!=="function"&&stage!=="human_review")throw fail("Missing localization stage handler: "+stage);
 async function authorize({ownerId,projectId}){if(!ID.test(String(ownerId||""))||!ID.test(String(projectId||""))||await authorizeProject({ownerId,projectId,action:"write"})!==true)throw fail("Project authorization failed.","LOCALIZATION_FORBIDDEN");}
 return Object.freeze({
  stages:Object.freeze([...STAGES]),
  async create({ownerId,projectId,sourceAssetId,sourceLocale,targetLocales,glossaryVersion,voiceConsentRef}={}){
   await authorize({ownerId,projectId});
   if(!ID.test(String(sourceAssetId||""))||!Array.isArray(targetLocales)||targetLocales.length<1||targetLocales.length>30)throw fail("A source asset and 1–30 target locales are required.");
   const unique=[...new Set(targetLocales.map(locale))];if(unique.length!==targetLocales.length)throw fail("Target locales must be unique.");
   if(unique.includes(sourceLocale))throw fail("Source locale cannot also be a target locale.");
   if(!glossaryVersion||typeof glossaryVersion!=="string"||glossaryVersion.length>100)throw fail("A versioned glossary is required.");
   const rows=[];
   for(const targetLocale of unique){
    rows.push(await repository.createLocale({ownerId,projectId,sourceAssetId,sourceLocale:sourceLocale||null,targetLocale,glossaryVersion,voiceConsentRef:voiceConsentRef||null,stages:STAGES.map(name=>({name,status:name==="human_review"?(requireHumanApproval?"awaiting_review":"completed"):"queued"}))}));
   }
   return Object.freeze({projectId,locales:Object.freeze(rows),requiresHumanApproval:requireHumanApproval});
  },
  async runNext({ownerId,projectId,locale:targetLocale,workerId}={}){
   await authorize({ownerId,projectId});const target=locale(targetLocale);
   const row=await repository.getLocale({ownerId,projectId,targetLocale:target});if(!row)throw fail("Localization target does not exist.","LOCALIZATION_TARGET_NOT_FOUND");
   const stage=STAGES.find(name=>row.stages?.find(s=>s.name===name)?.status!=="completed");
   if(!stage)return Object.freeze({status:"idle",targetLocale:target,completed:row.stages?.filter(s=>s.status==="completed").length||0});
   const stageState=row.stages?.find(s=>s.name===stage)?.status;
   if(stage==="human_review"&&stageState==="awaiting_review")return Object.freeze({status:"awaiting_review",targetLocale:target,stage});
   if(stage==="human_review")return Object.freeze({status:"awaiting_review",targetLocale:target,stage});
   if(stageState!=="queued")return Object.freeze({status:stageState==="running"?"already_claimed":"stage_blocked",targetLocale:target,stage});
   const claim=await repository.claimStage({ownerId,projectId,targetLocale:target,stage,workerId});
   if(!claim?.claimed)return Object.freeze({status:"already_claimed",targetLocale:target,stage});
   try{
    const result=await stages[stage]({ownerId,projectId,targetLocale:target,sourceAssetId:row.sourceAssetId,sourceLocale:row.sourceLocale,glossaryVersion:row.glossaryVersion,voiceConsentRef:row.voiceConsentRef,previous:row.stageOutputs||{},claim});
    if(!result||typeof result!=="object"||Array.isArray(result))throw fail("Localization stage returned an invalid result.");
    await repository.finishStage({ownerId,projectId,targetLocale:target,stage,claim,result});
    return Object.freeze({status:"stage_completed",targetLocale:target,stage});
   }catch(error){
    await repository.failStage({ownerId,projectId,targetLocale:target,stage,claim,reasonCode:String(error?.code||"LOCALIZATION_STAGE_FAILED").slice(0,100)});
    throw error;
   }
  },
  async approveLocale({ownerId,projectId,locale:targetLocale,reviewerId,approval}={}){
   await authorize({ownerId,projectId});const target=locale(targetLocale);
   if(!reviewerId||approval!==true)throw fail("An explicit reviewer approval is required.","LOCALIZATION_REVIEW_REQUIRED");
   const row=await repository.getLocale({ownerId,projectId,targetLocale:target});if(!row)throw fail("Localization target does not exist.","LOCALIZATION_TARGET_NOT_FOUND");
   const review=row.stages?.find(s=>s.name==="human_review");if(!review||review.status!=="awaiting_review")throw fail("Locale is not awaiting human review.");
   return repository.finishStage({ownerId,projectId,targetLocale:target,stage:"human_review",reviewerId,approved:true,result:{approved:true}});
  },
  async retryFailed({ownerId,projectId,locale:targetLocale}={}){
   await authorize({ownerId,projectId});const target=locale(targetLocale);
   const row=await repository.getLocale({ownerId,projectId,targetLocale:target});if(!row)throw fail("Localization target does not exist.","LOCALIZATION_TARGET_NOT_FOUND");
   const failed=row.stages?.filter(s=>s.status==="failed").map(s=>s.name)||[];
   if(!failed.length)return Object.freeze({retried:false,targetLocale:target});
   await repository.requeueFailedStages({ownerId,projectId,targetLocale:target,stages:failed});
   return Object.freeze({retried:true,targetLocale:target,stages:Object.freeze(failed)});
  }
 });
}
