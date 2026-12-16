import { searchProjectKnowledge, formatKnowledgeForWorkflow } from "./knowledge-search.mjs";
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const blocked=(message,code="WORKFLOW_NODE_ADAPTER_NOT_READY")=>Object.assign(new Error(message),{code,blocked:true});
const MAX_TEXT=30000;
const MAX_OUTPUT_BYTES=256*1024;

const nodeCapabilityRequirements=Object.freeze({
  text:"always",prompt:"always",merge:"always",batch:"always",branch:"always",
  upload:"privateAssets",reference:"privateAssets",export:"privateAssets","knowledge.search":"workspace",
  "video.generate":"video",
  "video.translate":"translation",
  "video.replace-audio":"media",
  "utility.frame-extract":"media","video.extract-frame":"media",
  "utility.audio-extract":"media","video.extract-audio":"media",
  "utility.convert":"media","utility.compress":"media","media.convert":"media","media.compress":"media",
  "media.audio-clean":"media","media.audio-master":"media","media.denoise":"media","media.color":"media",
  "media.resize":"media","video.resize":"media","media.interpolate":"media","media.upscale":"media",
  "image.generate":"image",
  "quality-check":"quality",
  timeline:"timeline",
  "voice.generate":"audio","audio.speech.generate":"audio",
  "audio.sound_effect.generate":"audio","audio.dubbing.create":"audio","audio.dubbing.add_language":"audio","audio.dubbing.get_transcript":"audio","audio.dubbing.get_language_transcript":"audio","audio.dubbing.update_translation":"audio","audio.dubbing.regenerate_language":"audio","audio.transcribe":"audio","audio.align":"audio",
  approval:"control"
});
const unsupportedNodeReasons=Object.freeze({
  "llm.prompt":"WORKFLOW_LLM_ADAPTER_NOT_REGISTERED",
  "llm.analyze":"WORKFLOW_LLM_ADAPTER_NOT_REGISTERED",
  "voice.transcribe":"WORKFLOW_TRANSCRIPTION_ADAPTER_NOT_REGISTERED",
  "voice.translate":"WORKFLOW_TRANSLATION_ADAPTER_NOT_REGISTERED",
  "voice.caption":"WORKFLOW_CAPTION_ADAPTER_NOT_REGISTERED",
  "voice.isolate":"WORKFLOW_AUDIO_ISOLATION_ADAPTER_NOT_REGISTERED",
  "voice.dub":"WORKFLOW_DUBBING_ADAPTER_NOT_REGISTERED"
});

/**
 * Reports the exact node kinds the durable Neon executor can run with the
 * currently verified runtime dependencies. This is intentionally stricter
 * than the visual canvas palette: unsupported nodes must never be queued.
 */
export function getNeonWorkflowNodeCapabilities({
  assetRegistryReady=false,privateStorageReady=false,workspaceContextReady=false,audioExecutionReady=false,audioExecutionBlocker="WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED",mediaExecutionReady=false,mediaExecutionBlocker="WORKFLOW_MEDIA_ADAPTER_NOT_REGISTERED",videoExecutionReady=false,videoExecutionBlocker="WORKFLOW_VIDEO_ADAPTER_NOT_REGISTERED",videoTranslationExecutionReady=false,videoTranslationExecutionBlocker="WORKFLOW_VIDEO_TRANSLATION_ADAPTER_NOT_REGISTERED",imageExecutionReady=false,imageExecutionBlocker="WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED",qualityExecutionReady=false,qualityExecutionBlocker="WORKFLOW_QUALITY_GATE_ADAPTER_NOT_REGISTERED",timelineExecutionReady=false,timelineExecutionBlocker="WORKFLOW_TIMELINE_RENDER_ADAPTER_NOT_REGISTERED"
}={}){
  const nodes={};
  for(const [kind,requirement] of Object.entries(nodeCapabilityRequirements)){
    const ready=requirement==="always"||requirement==="control"||
      requirement==="privateAssets"&&assetRegistryReady===true&&privateStorageReady===true||
      requirement==="workspace"&&workspaceContextReady===true||
      requirement==="audio"&&audioExecutionReady===true||
      requirement==="media"&&mediaExecutionReady===true||
      requirement==="video"&&videoExecutionReady===true||
      requirement==="translation"&&videoTranslationExecutionReady===true||
      requirement==="image"&&imageExecutionReady===true||
      requirement==="quality"&&qualityExecutionReady===true||
      requirement==="timeline"&&timelineExecutionReady===true;
    const reasonCode=ready?null:requirement==="privateAssets"
      ?(!assetRegistryReady?"NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY":"NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY")
      :requirement==="workspace"?"SUPABASE_WORKSPACE_CONTEXT_NOT_CONFIGURED"
      :requirement==="audio"?String(audioExecutionBlocker||"WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED").slice(0,100)
      :requirement==="media"?String(mediaExecutionBlocker||"WORKFLOW_MEDIA_ADAPTER_NOT_REGISTERED").slice(0,100)
      :requirement==="video"?String(videoExecutionBlocker||"WORKFLOW_VIDEO_ADAPTER_NOT_REGISTERED").slice(0,100)
      :requirement==="translation"?String(videoTranslationExecutionBlocker||"WORKFLOW_VIDEO_TRANSLATION_ADAPTER_NOT_REGISTERED").slice(0,100)
      :requirement==="image"?String(imageExecutionBlocker||"WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED").slice(0,100)
      :requirement==="quality"?String(qualityExecutionBlocker||"WORKFLOW_QUALITY_GATE_ADAPTER_NOT_REGISTERED").slice(0,100)
      :requirement==="timeline"?String(timelineExecutionBlocker||"WORKFLOW_TIMELINE_RENDER_ADAPTER_NOT_REGISTERED").slice(0,100):null;
    nodes[kind]=Object.freeze({ready,requirement,reasonCode});
  }
  for(const [kind,reasonCode] of Object.entries(unsupportedNodeReasons)){
    nodes[kind]=Object.freeze({ready:false,requirement:"adapter",reasonCode});
  }
  return Object.freeze({
    backend:"neon-postgres",
    nodes:Object.freeze(nodes),
    supportedKinds:Object.freeze(Object.keys(nodes).filter(kind=>nodes[kind].ready)),
    unavailableKinds:Object.freeze(Object.keys(nodes).filter(kind=>!nodes[kind].ready))
  });
}

function boundedOutput(value){
  if(!object(value))throw blocked("Workflow node adapter must return a JSON object.","WORKFLOW_NODE_OUTPUT_INVALID");
  let encoded;
  try{encoded=JSON.stringify(value);}catch{throw blocked("Workflow node output is not JSON serializable.","WORKFLOW_NODE_OUTPUT_INVALID");}
  if(Buffer.byteLength(encoded,"utf8")>MAX_OUTPUT_BYTES)throw blocked("Workflow node output exceeds the 256 KiB checkpoint limit.","WORKFLOW_NODE_OUTPUT_TOO_LARGE");
  return value;
}
function outputFor(node,value){
  const ports=Array.isArray(node.outputs)?node.outputs:[];
  const output={};
  if(ports[0]?.id)output[ports[0].id]=value;
  return output;
}
function connectedValues(node,dependencies){
  const values={};
  for(const item of dependencies){
    const edge=item?.edge,upstream=item?.output;
    if(!object(edge)||!object(upstream))continue;
    if(typeof edge.targetPortId!=="string"||typeof edge.sourcePortId!=="string")continue;
    if(!Object.hasOwn(upstream,edge.sourcePortId))continue;
    const current=values[edge.targetPortId],next=upstream[edge.sourcePortId];
    const input=(node.inputs||[]).find(port=>port.id===edge.targetPortId);
    values[edge.targetPortId]=current===undefined?next:input?.multiple?(Array.isArray(current)?[...current,next]:[current,next]):[current,next];
  }
  return values;
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
function workflowScope(job,run){
  const jobOwner=job?.owner_id,runOwner=run?.ownerId;
  const jobProject=job?.project_id,runProject=run?.projectId;
  if(!UUID.test(String(jobOwner||""))||!UUID.test(String(runOwner||""))||
     !UUID.test(String(jobProject||""))||!UUID.test(String(runProject||""))){
    throw blocked("A canonical owner and project scope is required on both the claimed job and immutable run.","WORKFLOW_TENANT_SCOPE_REQUIRED");
  }
  if(jobOwner!==runOwner||jobProject!==runProject){
    throw blocked("Workflow owner and project scope must match across the claimed job and immutable run.","WORKFLOW_TENANT_SCOPE_MISMATCH");
  }
  return {ownerId:jobOwner,projectId:jobProject};
}
function requiredText(value,label,max=50000){
  if(typeof value!=="string"||!value.trim()||value.length>max)throw blocked(label+" is missing or invalid.","WORKFLOW_AUDIO_INPUT_INVALID");
  return value.trim();
}
function verifiedAudioReceipt(result){
  return object(result)&&result.provider==="elevenlabs"&&typeof result.model==="string"&&result.model.trim()&&
    UUID.test(String(result.assetId||""))&&result.settlement?.settled===true&&result.submissionState==="completed"&&
    typeof result.providerTaskId==="string"&&result.providerTaskId.trim()&&
    typeof result.evidenceId==="string"&&result.evidenceId.trim()&&
    typeof result.evidenceReference==="string"&&result.evidenceReference.trim()&&
    result.currency==="USD"&&Number.isFinite(result.actualAmount)&&result.actualAmount>=0;
}
function requiredEstimate(value){
  if(!object(value))throw blocked("Audio provider nodes require an approved, versioned cost estimate.","WORKFLOW_AUDIO_ESTIMATE_REQUIRED");
  return value;
}

/**
 * Safe Neon workflow adapter. Deterministic nodes and private asset references
 * are local. Governed audio operations are enabled only when an explicitly
 * constructed ElevenLabs adapter is injected; that adapter must enforce quote,
 * customer-credit/provider-budget reservations, consent, private ingestion and
 * actual-cost settlement. This adapter never calls a provider directly.
 */
export function createNeonWorkflowNodeExecutor({assets=null,storage=null,audioAdapter=null,mediaAdapter=null,qualityAdapter=null,timelineAdapter=null,videoAdapter=null,translationAdapter=null,imageAdapter=null,workspaceContext=null}={}){
  if(workspaceContext!==null&&typeof workspaceContext!=="function")throw new TypeError("Supabase workspace context must be a function.");
  if(mediaAdapter!==null&&(mediaAdapter.provider!=="ffmpeg"||mediaAdapter.supported!==true||typeof mediaAdapter.execute!=="function"))throw new TypeError("Neon workflow media requires a governed FFmpeg adapter with durable compute settlement.");
  if(qualityAdapter!==null&&(qualityAdapter.provider!=="ffmpeg"||qualityAdapter.supported!==true||typeof qualityAdapter.execute!=="function"||!qualityAdapter.supportedKinds?.includes("quality-check")))throw new TypeError("Neon workflow quality checks require a governed FFmpeg inspection and settlement adapter.");
  if(timelineAdapter!==null&&(timelineAdapter.provider!=="ffmpeg"||timelineAdapter.supported!==true||typeof timelineAdapter.execute!=="function"||!timelineAdapter.supportedKinds?.includes("timeline")))throw new TypeError("Neon workflow timeline rendering requires a governed FFmpeg render and settlement adapter.");
  if(videoAdapter!==null&&(videoAdapter.supported!==true||typeof videoAdapter.execute!=="function"))throw new TypeError("Neon workflow video execution requires a verified provider adapter.");
  if(imageAdapter!==null&&(imageAdapter.supported!==true||typeof imageAdapter.execute!=="function"))throw new TypeError("Neon workflow image execution requires a verified governed provider adapter.");
  if(translationAdapter!==null&&(translationAdapter.supported!==true||translationAdapter.provider!=="heygen"||typeof translationAdapter.createTranslation!=="function"))throw new TypeError("Neon workflow video translation requires a verified HeyGen workflow adapter.");
  if(audioAdapter!==null&&(audioAdapter.provider!=="elevenlabs"||
    typeof audioAdapter.generateSpeech!=="function"||
    typeof audioAdapter.generateSoundEffect!=="function"||
    typeof audioAdapter.createDubbing!=="function")){
    throw new TypeError("Neon workflow audio requires a complete governed ElevenLabs adapter.");
  }
  return async function executeNeonWorkflowNode({node,dependencies=[],signal,assertLease,job,run,idempotencyKey,financialContext=null,checkpointOutput=null,persistCheckpoint=null,onProgress=()=>{}}={}){
    if(signal?.aborted)throw blocked("Workflow execution was aborted before node evaluation.","WORKFLOW_CANCELLED");
    if(typeof assertLease==="function")await assertLease();
    if(!object(node)||typeof node.id!=="string"||!node.id.trim())throw blocked("Workflow node identity is invalid.","WORKFLOW_NODE_INVALID");
    const config=object(node.config)?node.config:{};
    const values=connectedValues(node,dependencies);
    let output;
    if(node.kind==="text"||node.kind==="prompt"){
      const text=String(config.text??config.prompt??config.value??"");
      if(text.length>MAX_TEXT)throw blocked("Text/prompt node exceeds the 30,000-character limit.","WORKFLOW_TEXT_TOO_LARGE");
      output=outputFor(node,text);
      output.text=text;
    }else if(node.kind==="merge"||node.kind==="batch"){
      const collected=Object.values(values).flat().filter(value=>value!==undefined);
      if(collected.length>1000)throw blocked("Merge/batch node exceeds the 1,000-value limit.","WORKFLOW_BATCH_TOO_LARGE");
      output=outputFor(node,collected);
      output.items=collected;
    }else if(node.kind==="branch"){
      const left=values[config.field||"input"]??values.input??config.value;
      const right=config.compareTo;
      const operator=String(config.operator||"truthy");
      let condition=false;
      if(operator==="equals")condition=String(left)===String(right);
      else if(operator==="not-equals")condition=String(left)!==String(right);
      else if(operator==="contains")condition=String(left??"").includes(String(right??""));
      else if(operator==="greater-than"||operator==="less-than"){
        const leftNumber=Number(left),rightNumber=Number(right);
        if(left===null||left===undefined||String(left).trim()===""||right===null||right===undefined||String(right).trim()===""||
          !Number.isFinite(leftNumber)||!Number.isFinite(rightNumber)){
          throw blocked("Numeric branch comparisons require two finite numeric operands.","WORKFLOW_BRANCH_OPERAND_INVALID");
        }
        condition=operator==="greater-than"?leftNumber>rightNumber:leftNumber<rightNumber;
      }
      else if(operator==="falsy")condition=!Boolean(left);
      else if(operator==="truthy")condition=Boolean(left);
      else throw blocked("Branch operator is not supported.","WORKFLOW_BRANCH_OPERATOR_INVALID");
      const selected=condition?"true":"false";
      const payload=values.input??left;
      output=Object.fromEntries((node.outputs||[]).filter(port=>port?.id===selected).map(port=>[port.id,payload]));
      if(!Object.hasOwn(output,selected))output[selected]=payload;
      output.condition=condition;output.selectedBranch=selected;
    }else if(node.kind==="upload"||node.kind==="reference"){
      if(typeof assets?.get!=="function"||typeof storage?.verifyObject!=="function"){
        throw blocked("Private workflow asset resolution is not configured in this runtime.","WORKFLOW_ASSET_ADAPTER_NOT_READY");
      }
      const {ownerId,projectId}=workflowScope(job,run);
      const candidate=config.assetId??config.sourceAssetId??values.assetId??values.asset??values.media??values.image??values.video??values.audio??values.input;
      if(typeof candidate!=="string"||!candidate.trim()){
        throw blocked("Upload/reference nodes require one explicit saved asset ID.","WORKFLOW_ASSET_ID_REQUIRED");
      }
      const asset=await assets.get({assetId:candidate,ownerId,projectId});
      if(!asset)throw blocked("The referenced private asset is not available in this owner and project scope.","WORKFLOW_ASSET_NOT_FOUND");
      try{
        await storage.verifyObject(asset.objectPath,{expectedSize:Number(asset.byteSize),expectedSha256:asset.sha256,contentType:asset.mediaType});
      }catch(error){
        const integrityCodes=new Set(["NEON_OBJECT_SIZE_MISMATCH","NEON_OBJECT_SHA256_MISMATCH","NEON_OBJECT_MEDIA_TYPE_MISMATCH"]);
        if(integrityCodes.has(error?.code)&&typeof assets.quarantine==="function"){
          await assets.quarantine({assetId:asset.id,ownerId,projectId,reason:error.code});
          throw blocked("Private asset integrity verification failed; the asset was quarantined.","WORKFLOW_ASSET_INTEGRITY_FAILED");
        }
        throw blocked("Private asset could not be verified from object storage.","WORKFLOW_ASSET_VERIFICATION_FAILED");
      }
      output=outputFor(node,asset.id);
      output.asset=asset.id;output.assetId=asset.id;output.media=asset.id;
      output.mediaType=asset.mediaType;output.sha256=asset.sha256;output.byteSize=Number(asset.byteSize);
      if(asset.mediaType.startsWith("image/"))output.image=asset.id;
      if(asset.mediaType.startsWith("video/"))output.video=asset.id;
      if(asset.mediaType.startsWith("audio/"))output.audio=asset.id;
      if(asset.mediaType.startsWith("audio/")||asset.mediaType.startsWith("video/")){
        const durationSeconds=Number(asset.metadata?.durationSeconds??asset.metadata?.probe?.durationSeconds??asset.metadata?.media?.durationSeconds??config.metadata?.durationSeconds);
        if(Number.isFinite(durationSeconds)&&durationSeconds>=0.5&&durationSeconds<=10800){
          output.sourceAudioSeconds=durationSeconds;
          output.sourceVideoDurationSeconds=durationSeconds;
        }
      }
    }else if(node.kind==="export"){
      if(typeof assets?.get!=="function"||typeof storage?.verifyObject!=="function"){
        throw blocked("Private workflow export resolution is not configured in this runtime.","WORKFLOW_ASSET_ADAPTER_NOT_READY");
      }
      const {ownerId,projectId}=workflowScope(job,run);
      const candidate=config.assetId??config.sourceAssetId??values.assetId??values.asset??values.media??values.image??values.video??values.audio??values.input;
      if(typeof candidate!=="string"||!candidate.trim()){
        throw blocked("Export nodes require one explicit saved asset ID.","WORKFLOW_ASSET_ID_REQUIRED");
      }
      const asset=await assets.get({assetId:candidate,ownerId,projectId});
      if(!asset)throw blocked("The exported private asset is not available in this owner and project scope.","WORKFLOW_ASSET_NOT_FOUND");
      try{
        await storage.verifyObject(asset.objectPath,{expectedSize:Number(asset.byteSize),expectedSha256:asset.sha256,contentType:asset.mediaType});
      }catch(error){
        const integrityCodes=new Set(["NEON_OBJECT_SIZE_MISMATCH","NEON_OBJECT_SHA256_MISMATCH","NEON_OBJECT_MEDIA_TYPE_MISMATCH"]);
        if(integrityCodes.has(error?.code)&&typeof assets.quarantine==="function"){
          await assets.quarantine({assetId:asset.id,ownerId,projectId,reason:error.code});
          throw blocked("Private export asset integrity verification failed; the asset was quarantined.","WORKFLOW_ASSET_INTEGRITY_FAILED");
        }
        throw blocked("Private export asset could not be verified from object storage.","WORKFLOW_ASSET_VERIFICATION_FAILED");
      }
      output=outputFor(node,asset.id);
      output.asset=asset.id;output.assetId=asset.id;output.media=asset.id;
      output.mediaType=asset.mediaType;output.sha256=asset.sha256;output.byteSize=Number(asset.byteSize);
      output.export={assetId:asset.id,fileName:String(config.fileName||asset.fileName||"").slice(0,240),mediaType:asset.mediaType};
    }else if(node.kind==="video.translate"){
      if(!translationAdapter)throw blocked("Governed HeyGen video translation is not registered in this worker. No provider request was made.","WORKFLOW_VIDEO_TRANSLATION_ADAPTER_NOT_READY");
      const {ownerId,projectId}=workflowScope(job,run);
      const estimate=requiredEstimate(config.estimate);
      if(typeof persistCheckpoint!=="function")throw blocked("Video translation requires a durable submission and completion checkpoint.","WORKFLOW_CHECKPOINT_REQUIRED");
      const sourceAssetId=requiredText(config.sourceAssetId??values.sourceVideoAssetId??values.sourceVideo??values.assetId??values.video??values.media,"Private source video asset ID",160);
      const targetLanguages=Array.isArray(config.targetLanguages)?config.targetLanguages:[];
      if(!targetLanguages.length||targetLanguages.length>12||targetLanguages.some(language=>typeof language!=="string"||!language.trim()))
        throw blocked("Video translation requires between 1 and 12 explicit target languages.","WORKFLOW_VIDEO_TRANSLATION_LANGUAGES_REQUIRED");
      const result=await translationAdapter.createTranslation({ownerId,projectId,sourceAssetId,targetLanguages,
        inputLanguage:config.inputLanguage,mode:config.mode||"speed",sourceDurationSeconds:config.sourceDurationSeconds??values.sourceVideoDurationSeconds,
        estimate,signal,idempotencyKey,job,run,node,financialContext,
        onSubmitting:async detail=>persistCheckpoint({submissionState:"submitting",provider:"heygen",model:"video-translation",
          operation:"video.translate",requestHash:detail.requestHash})});
      if(!object(result)||result.provider!=="heygen"||!Array.isArray(result.translationIds)||
        result.translationIds.length!==targetLanguages.length||result.translationIds.some(id=>typeof id!=="string"||!id.trim()))
        throw blocked("HeyGen translation was not durably journaled and linked to every target-language task.","WORKFLOW_VIDEO_TRANSLATION_TASK_UNVERIFIED");
      if(result.status==="completed"){
        if(result.submissionState!=="completed"||result.financialState!=="settled"||result.settled!==true||
          !Array.isArray(result.assetIds)||result.assetIds.length!==targetLanguages.length||result.assetIds.some(id=>!UUID.test(String(id)))||
          !Array.isArray(result.evidenceIds)||result.evidenceIds.length!==targetLanguages.length||
          !Array.isArray(result.evidenceReferences)||result.evidenceReferences.length!==targetLanguages.length||
          typeof result.settlementId!=="string"||!result.settlementId.trim()||typeof result.settlementReference!=="string"||!result.settlementReference.trim()||
          result.currency!=="USD"||!Number.isFinite(result.actualAmount)||result.actualAmount<0)
          throw blocked("Completed HeyGen translation replay is missing private assets or per-language settlement evidence.","WORKFLOW_VIDEO_TRANSLATION_RESULT_UNVERIFIED");
        output=outputFor(node,{assetIds:result.assetIds,translationIds:result.translationIds,targetLanguages:result.targetLanguages});
        Object.assign(output,{status:"completed",provider:"heygen",model:"video-translation",operation:"video.translate",
          assetIds:result.assetIds,assets:result.assetIds,translationIds:result.translationIds,targetLanguages:result.targetLanguages,
          sourceAssetId,subtitleAssetIds:result.subtitleAssetIds||[],actualAmounts:result.actualAmounts||[],
          evidenceIds:result.evidenceIds,evidenceReferences:result.evidenceReferences,settlementId:result.settlementId,
          settlementReference:result.settlementReference,actualAmount:result.actualAmount,currency:result.currency,
          submissionState:"completed",financialState:"settled",settled:true,replayed:result.replayed===true});
        await persistCheckpoint(output);
      }else{
        if(result.status!=="queued"||result.submissionState!=="submitted"||result.financialState!=="reserved")
          throw blocked("HeyGen translation was not durably journaled as a reserved asynchronous task.","WORKFLOW_VIDEO_TRANSLATION_TASK_UNVERIFIED");
        output=outputFor(node,{translationIds:result.translationIds,targetLanguages:result.targetLanguages});
        Object.assign(output,{status:"queued",provider:"heygen",model:"video-translation",operation:"video.translate",
          translationIds:result.translationIds,targetLanguages:result.targetLanguages,sourceAssetId,
          submissionState:"submitted",financialState:"reserved",reservationId:result.reservationId||null,
          replayed:result.replayed===true});
        await persistCheckpoint(output);
        throw Object.assign(new Error("HeyGen video translation is processing; workflow execution will resume after each language task is reconciled."),{code:"WORKFLOW_NODE_DEFERRED",retryAfterSeconds:30});
      }
    }else if(node.kind==="video.generate"){
      if(!videoAdapter)throw blocked("Governed Runway video execution is not registered in this worker. No provider request was made.","WORKFLOW_VIDEO_ADAPTER_NOT_READY");
      workflowScope(job,run);
      const result=await videoAdapter.execute({node,values,job,run,financialContext,
        idempotencyKey,checkpointOutput,persistCheckpoint,signal,assertLease});
      if(!object(result)||!Array.isArray(result.assetIds)||result.assetIds.length<1||
        typeof result.providerTaskId!=="string"||typeof result.evidenceReference!=="string"||
        !Number.isFinite(result.actualAmount)||result.currency!=="USD"){
        throw blocked("Video provider output was not privately ingested and financially reconciled.","WORKFLOW_VIDEO_RESULT_UNVERIFIED");
      }
      output=outputFor(node,result.assetIds[0]);
      Object.assign(output,{...result,asset:result.assetIds[0],assetId:result.assetIds[0],video:result.assetIds[0],assets:result.assetIds});
    }else if(node.kind==="image.generate"){
      if(!imageAdapter)throw blocked("Governed image generation is not registered in this worker. No provider request was made.","WORKFLOW_IMAGE_ADAPTER_NOT_READY");
      workflowScope(job,run);
      const result=await imageAdapter.execute({node,values,job,run,financialContext,idempotencyKey,checkpointOutput,persistCheckpoint,signal,assertLease});
      if(!object(result)||!Array.isArray(result.assetIds)||result.assetIds.length<1||
        result.assetIds.length>10||result.assetIds.some(id=>!UUID.test(String(id)))||
        typeof result.provider!=="string"||!result.provider.trim()||typeof result.model!=="string"||!result.model.trim()||
        !Number.isFinite(result.actualAmount)||result.actualAmount<0||result.currency!=="USD"||
        typeof result.evidenceReference!=="string"||!result.evidenceReference.trim()||
        typeof result.evidenceId!=="string"||!result.evidenceId.trim()){
        throw blocked("Image output was not privately ingested and financially reconciled.","WORKFLOW_IMAGE_RESULT_UNVERIFIED");
      }
      output=outputFor(node,result.assetIds[0]);
      Object.assign(output,{...result,asset:result.assetIds[0],assetId:result.assetIds[0],image:result.assetIds[0],assets:result.assetIds});
    }else if(node.kind==="knowledge.search"){
      if(typeof workspaceContext!=="function")throw blocked("Supabase project workspace context is not configured in this worker.","WORKFLOW_WORKSPACE_CONTEXT_NOT_READY");
      const {ownerId,projectId}=workflowScope(job,run);
      const query=String(values.query??values.text??values.input??config.query??"").trim();
      if(!query||query.length>2000)throw blocked("Knowledge search requires a query between 1 and 2,000 characters.","KNOWLEDGE_QUERY_REQUIRED");
      const context=await workspaceContext({ownerId,projectId,signal});
      if(!object(context?.document))throw blocked("The authorized Supabase workspace document is unavailable.","WORKFLOW_WORKSPACE_CONTEXT_UNAVAILABLE");
      const result=searchProjectKnowledge(context.document,query,{limit:config.limit??10});
      output=outputFor(node,result);
      output.document=result;output.records=result.records;
      output.sources=result.records.flatMap(record=>record.evidence);
      output.text=formatKnowledgeForWorkflow(result);
      output.workspaceRevision=Number(context.revision)||0;
      output.workspaceUpdatedAt=context.updatedAt||null;
    }else if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"||node.kind==="audio.sound_effect.generate"||node.kind==="audio.dubbing.create"||node.kind==="audio.dubbing.add_language"||node.kind==="audio.dubbing.get_transcript"||node.kind==="audio.dubbing.get_language_transcript"||node.kind==="audio.dubbing.update_translation"||node.kind==="audio.dubbing.regenerate_language"||node.kind==="audio.transcribe"||node.kind==="audio.align"){
      if(!audioAdapter)throw blocked("Governed ElevenLabs audio execution is not registered in this worker. No provider request was made.","WORKFLOW_AUDIO_ADAPTER_NOT_READY");
      const {ownerId,projectId}=workflowScope(job,run);
      const reviewOnly=["audio.dubbing.get_transcript","audio.dubbing.get_language_transcript","audio.dubbing.update_translation"].includes(node.kind);
      const estimate=reviewOnly?null:requiredEstimate(config.estimate);
      if(typeof persistCheckpoint!=="function")throw blocked("Audio provider nodes require a durable submission and completion checkpoint.","WORKFLOW_CHECKPOINT_REQUIRED");
      if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"){
        const text=requiredText(config.text??values.text??values.script??values.prompt,"Speech text");
        const voiceId=requiredText(config.voiceId,"Authorized voice ID",100);
        const result=await audioAdapter.generateSpeech({ownerId,projectId,text,voiceId,
          modelId:config.modelId,outputFormat:config.outputFormat,settings:object(config.settings)?config.settings:{},estimate,signal,idempotencyKey,job,run,node,financialContext,onSubmitting:async detail=>{if(typeof persistCheckpoint==="function")await persistCheckpoint({submissionState:"submitting",provider:"elevenlabs",model:detail.model,operation:detail.operation,requestHash:detail.requestHash,reservationId:detail.reservationId,quoteId:detail.quoteId});}});
        if(!verifiedAudioReceipt(result)){
          throw blocked("Speech output was not privately ingested and financially settled.","WORKFLOW_AUDIO_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.assetId);
        Object.assign(output,{assetId:result.assetId,audio:result.assetId,mediaType:"audio",provider:"elevenlabs",model:result.model,operation:result.operation,usage:result.usage,submissionState:"completed",providerTaskId:result.providerTaskId,actualAmount:result.actualAmount,currency:result.currency,evidenceId:result.evidenceId,evidenceReference:result.evidenceReference,evidenceType:"provider_task_receipt",settled:true});
        if(typeof persistCheckpoint==="function")await persistCheckpoint(output);
      }else if(node.kind==="audio.sound_effect.generate"){
        const prompt=requiredText(config.prompt??values.prompt??values.text,"Sound-effect prompt",2000);
        const durationSeconds=config.durationSeconds===undefined||config.durationSeconds===null?undefined:Number(config.durationSeconds);
        const result=await audioAdapter.generateSoundEffect({ownerId,projectId,prompt,durationSeconds,
          modelId:config.modelId,promptInfluence:config.promptInfluence,estimate,signal,idempotencyKey,job,run,node,financialContext,onSubmitting:async detail=>{if(typeof persistCheckpoint==="function")await persistCheckpoint({submissionState:"submitting",provider:"elevenlabs",model:detail.model,operation:detail.operation,requestHash:detail.requestHash,reservationId:detail.reservationId,quoteId:detail.quoteId});}});
        if(!verifiedAudioReceipt(result)){
          throw blocked("Sound-effect output was not privately ingested and financially settled.","WORKFLOW_AUDIO_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.assetId);
        Object.assign(output,{assetId:result.assetId,audio:result.assetId,mediaType:"audio",provider:"elevenlabs",model:result.model,operation:result.operation,usage:result.usage,submissionState:"completed",providerTaskId:result.providerTaskId,actualAmount:result.actualAmount,currency:result.currency,evidenceId:result.evidenceId,evidenceReference:result.evidenceReference,evidenceType:"provider_task_receipt",settled:true});
        if(typeof persistCheckpoint==="function")await persistCheckpoint(output);
      }else if(node.kind==="audio.dubbing.add_language"){
        if(typeof audioAdapter.addDubbingLanguage!=="function")throw blocked("Additional ElevenLabs dubbing languages are not registered in this worker.","WORKFLOW_DUBBING_LANGUAGE_ADAPTER_NOT_READY");
        const providerProjectId=requiredText(config.providerProjectId??values.providerProjectId,"Dubbing provider project ID",128);
        const providerLanguageId=requiredText(config.providerLanguageId??values.providerLanguageId??values.languageId,"Existing dubbing language ID",128);
        const sourceAssetId=requiredText(config.sourceAssetId??values.sourceAssetId,"Private source asset ID",160);
        const targetLanguage=requiredText(config.targetLanguage,"Target language",20);
        const result=await audioAdapter.addDubbingLanguage({ownerId,projectId,providerProjectId,providerLanguageId,sourceAssetId,targetLanguage,estimate,signal,idempotencyKey,job,run,node,financialContext,
          onSubmitting:async detail=>{await persistCheckpoint({submissionState:"submitting",provider:"elevenlabs",model:detail.model,operation:detail.operation,requestHash:detail.requestHash});}});
        if(!result||result.provider!=="elevenlabs"||result.projectId!==providerProjectId||typeof result.languageId!=="string"||
          !["queued","processing"].includes(result.status)||result.operation!=="dubbing.language.create"){
          throw blocked("Additional dubbing language was not durably journaled and linked to its provider target.","WORKFLOW_DUBBING_LANGUAGE_UNVERIFIED");
        }
        output=outputFor(node,{providerProjectId:result.projectId,languageId:result.languageId,targetLanguage});
        Object.assign(output,{status:"queued",provider:"elevenlabs",model:"dubbing_v2",operation:result.operation,providerProjectId:result.projectId,
          providerLanguageId:result.languageId,anchorProviderLanguageId:providerLanguageId,languageId:result.languageId,targetLanguage,sourceAssetId,sourceAudioSeconds:result.sourceAudioSeconds,submissionState:"submitted"});
        await persistCheckpoint(output);
        throw Object.assign(new Error("Additional ElevenLabs dubbing language is processing; workflow execution will resume after provider completion."),{code:"WORKFLOW_NODE_DEFERRED",retryAfterSeconds:30});
     }else if(node.kind==="audio.dubbing.get_transcript"){
        if(typeof audioAdapter.getDubbingTranscript!=="function")throw blocked("Dubbing source transcript review is not registered in this worker.","WORKFLOW_DUBBING_TRANSCRIPT_ADAPTER_NOT_READY");
        const providerProjectId=requiredText(config.providerProjectId??values.providerProjectId,"Dubbing provider project ID",128);
        const providerLanguageId=requiredText(config.providerLanguageId??values.providerLanguageId??values.languageId,"Authorized existing dubbing language ID",128);
        const result=await audioAdapter.getDubbingTranscript({ownerId,projectId,providerProjectId,providerLanguageId});
        if(!result||result.provider!=="elevenlabs"||!Array.isArray(result.segments)||!Number.isSafeInteger(result.revision))
          throw blocked("Dubbing source transcript was not owner-scoped and validated.","WORKFLOW_DUBBING_TRANSCRIPT_UNVERIFIED");
        output=outputFor(node,result.segments);
        Object.assign(output,{provider:"elevenlabs",providerProjectId,providerLanguageId,sourceAssetId:result.sourceAssetId,sourceAudioSeconds:result.sourceAudioSeconds,revision:result.revision,language:result.language,segments:result.segments});
        await persistCheckpoint(output);
     }else if(node.kind==="audio.dubbing.get_language_transcript"){
        if(typeof audioAdapter.getDubbingLanguageTranscript!=="function")throw blocked("Dubbing language transcript review is not registered in this worker.","WORKFLOW_DUBBING_TRANSCRIPT_ADAPTER_NOT_READY");
        const providerProjectId=requiredText(config.providerProjectId??values.providerProjectId,"Dubbing provider project ID",128);
        const providerLanguageId=requiredText(config.providerLanguageId??values.providerLanguageId??values.languageId,"Dubbing language ID",128);
        const result=await audioAdapter.getDubbingLanguageTranscript({ownerId,projectId,providerProjectId,providerLanguageId});
        if(!result||result.provider!=="elevenlabs"||!Array.isArray(result.segments)||!Number.isSafeInteger(result.revision))
          throw blocked("Dubbing translated transcript was not owner-scoped and validated.","WORKFLOW_DUBBING_TRANSCRIPT_UNVERIFIED");
        output=outputFor(node,result.segments);
        Object.assign(output,{provider:"elevenlabs",providerProjectId,providerLanguageId,sourceAssetId:result.sourceAssetId,sourceAudioSeconds:result.sourceAudioSeconds,revision:result.revision,sourceLanguage:result.sourceLanguage,targetLanguage:result.targetLanguage,segments:result.segments});
        await persistCheckpoint(output);
     }else if(node.kind==="audio.dubbing.update_translation"){
        if(typeof audioAdapter.updateDubbingTranslation!=="function")throw blocked("Enterprise dubbing translation editing is not registered in this worker.","WORKFLOW_DUBBING_TRANSLATION_ADAPTER_NOT_READY");
        const providerProjectId=requiredText(config.providerProjectId??values.providerProjectId,"Dubbing provider project ID",128);
        const providerLanguageId=requiredText(config.providerLanguageId??values.providerLanguageId??values.languageId,"Dubbing language ID",128);
        const segmentId=requiredText(config.segmentId??values.segmentId,"Transcript segment ID",120);
        const translation=Object.prototype.hasOwnProperty.call(config,"translation")?config.translation:values.translation;
        if(translation!==null&&typeof translation!=="string")throw blocked("Translation edits must contain text or an explicit null.","WORKFLOW_DUBBING_TRANSLATION_INVALID");
        const result=await audioAdapter.updateDubbingTranslation({ownerId,projectId,providerProjectId,providerLanguageId,segmentId,translation});
        if(!result||result.provider!=="elevenlabs"||result.status!=="stale"||!Number.isSafeInteger(result.revision))
          throw blocked("Enterprise translation edit was not verified by the provider.","WORKFLOW_DUBBING_TRANSLATION_UNVERIFIED");
        output=outputFor(node,{providerProjectId,providerLanguageId,segmentId,revision:result.revision});
        Object.assign(output,{provider:"elevenlabs",providerProjectId,providerLanguageId,sourceAssetId:result.sourceAssetId,sourceAudioSeconds:result.sourceAudioSeconds,targetLanguage:result.targetLanguage,segmentId,revision:result.revision,status:"stale"});
        await persistCheckpoint(output);
     }else if(node.kind==="audio.dubbing.regenerate_language"){
        if(typeof audioAdapter.regenerateDubbingLanguage!=="function")throw blocked("Enterprise dubbing regeneration is not registered in this worker.","WORKFLOW_DUBBING_REGENERATION_ADAPTER_NOT_READY");
        const providerProjectId=requiredText(config.providerProjectId??values.providerProjectId,"Dubbing provider project ID",128);
        const providerLanguageId=requiredText(config.providerLanguageId??values.providerLanguageId??values.languageId,"Dubbing language ID",128);
        const result=await audioAdapter.regenerateDubbingLanguage({ownerId,projectId,providerProjectId,providerLanguageId,estimate,signal,idempotencyKey,job,run,node,financialContext,
          onSubmitting:async detail=>{await persistCheckpoint({submissionState:"submitting",provider:"elevenlabs",model:detail.model,operation:detail.operation,requestHash:detail.requestHash});}});
        if(!result||result.provider!=="elevenlabs"||result.projectId!==providerProjectId||result.languageId!==providerLanguageId||
          result.status!=="queued"||result.operation!=="dubbing.language.regenerate"||
          !Number.isFinite(result.regeneratedSeconds)||result.regeneratedSeconds<=0||
          !Number.isFinite(result.chargedSeconds)||result.chargedSeconds<0||result.chargedSeconds>result.regeneratedSeconds){
          throw blocked("Dubbing regeneration was not durably journaled with provider-confirmed billable usage.","WORKFLOW_DUBBING_REGENERATION_UNVERIFIED");
        }
        output=outputFor(node,{providerProjectId,providerLanguageId,operation:result.operation});
        Object.assign(output,{status:"queued",provider:"elevenlabs",model:"dubbing_v2",operation:result.operation,providerProjectId,providerLanguageId,
          regeneratedSeconds:result.regeneratedSeconds,chargedSeconds:result.chargedSeconds,freeRegenerationSecondsRemaining:result.freeRegenerationSecondsRemaining??null,submissionState:"submitted"});
        await persistCheckpoint(output);
        throw Object.assign(new Error("ElevenLabs language regeneration is processing; workflow execution will resume after provider completion."),{code:"WORKFLOW_NODE_DEFERRED",retryAfterSeconds:30});
     }else if(node.kind==="audio.transcribe"){
        const sourceAssetId=requiredText(config.sourceAssetId??values.sourceAssetId??values.assetId??values.audio??values.video,"Private source asset ID",160);
        const result=await audioAdapter.transcribeAudio({ownerId,projectId,sourceAssetId,modelId:config.modelId,languageCode:config.languageCode,
          diarize:config.diarize??true,numSpeakers:config.numSpeakers,tagAudioEvents:config.tagAudioEvents??true,estimate,signal,idempotencyKey,job,run,node,financialContext,
          onSubmitting:async detail=>{await persistCheckpoint({submissionState:"submitting",provider:"elevenlabs",model:detail.model,operation:detail.operation,requestHash:detail.requestHash,reservationId:detail.reservationId,quoteId:detail.quoteId});}});
        if(!result||result.provider!=="elevenlabs"||typeof result.transcript!=="string"||!result.transcript.trim()||!Array.isArray(result.words)||result.words.length<1||result.settlement?.settled!==true){
          throw blocked("Transcription was not validated and financially settled.","WORKFLOW_TRANSCRIPTION_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.transcript);
        Object.assign(output,{transcript:result.transcript,words:result.words,languageCode:result.languageCode||null,languageProbability:result.languageProbability??null,
          sourceAssetId,provider:"elevenlabs",model:result.model,operation:result.operation,usage:result.usage,settled:true,settlement:result.settlement});
        await persistCheckpoint(output);
      }else if(node.kind==="audio.align"){
        const sourceAssetId=requiredText(config.sourceAssetId??values.sourceAssetId??values.assetId??values.audio??values.video,"Private source asset ID",160);
        const text=requiredText(config.text??values.transcript??values.text,"Transcript text",200000);
        const result=await audioAdapter.alignAudio({ownerId,projectId,sourceAssetId,text,estimate,signal,idempotencyKey,job,run,node,financialContext,
          onSubmitting:async detail=>{await persistCheckpoint({submissionState:"submitting",provider:"elevenlabs",model:detail.model,operation:detail.operation,requestHash:detail.requestHash,reservationId:detail.reservationId,quoteId:detail.quoteId});}});
        if(!result||result.provider!=="elevenlabs"||!Array.isArray(result.words)||result.words.length<1||result.settlement?.settled!==true){
          throw blocked("Forced alignment was not validated and financially settled.","WORKFLOW_ALIGNMENT_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.words);
        Object.assign(output,{words:result.words,loss:result.loss??null,sourceAssetId,provider:"elevenlabs",model:result.model,operation:result.operation,usage:result.usage,settled:true,settlement:result.settlement});
        await persistCheckpoint(output);
      }else{
        const sourceAssetId=requiredText(config.sourceAssetId??values.sourceAssetId??values.assetId??values.audio??values.video,"Private source asset ID",160);
        const targetLanguage=requiredText(config.targetLanguage,"Target language",20);
        const result=await audioAdapter.createDubbing({ownerId,projectId,sourceAssetId,targetLanguage,
          sourceLanguage:config.sourceLanguage,sourceDurationSeconds:config.sourceDurationSeconds??values.sourceAudioSeconds??values.sourceVideoDurationSeconds,estimate,signal,idempotencyKey,job,run,node,financialContext,onSubmitting:async detail=>{if(typeof persistCheckpoint==="function")await persistCheckpoint({submissionState:"submitting",provider:"elevenlabs",model:detail.model,operation:detail.operation,requestHash:detail.requestHash,reservationId:detail.reservationId,quoteId:detail.quoteId});}});
        if(!result||result.provider!=="elevenlabs"||!result.projectId||!result.languageId||
          !["queued","completed"].includes(result.status)||(result.status==="completed"&&(!UUID.test(String(result.assetId||""))||typeof result.providerTaskId!=="string"||!result.providerTaskId.trim()||typeof result.evidenceId!=="string"||!result.evidenceId.trim()||typeof result.evidenceReference!=="string"||!result.evidenceReference.trim()||result.currency!=="USD"||!Number.isFinite(result.actualAmount)||result.actualAmount<0))){
          throw blocked("Dubbing submission was not durably journaled and linked to its provider task.","WORKFLOW_DUBBING_TASK_UNVERIFIED");
        }
        if(result.status==="completed"){
          output=outputFor(node,result.assetId);
          Object.assign(output,{status:"completed",provider:"elevenlabs",model:"dubbing_v2",providerProjectId:result.projectId,providerLanguageId:result.languageId,languageId:result.languageId,targetLanguage,sourceAssetId,sourceAudioSeconds:result.sourceAudioSeconds,assetId:result.assetId,audio:result.assetId,subtitleAssetId:result.subtitleAssetId||null,submissionState:"completed",providerTaskId:result.providerTaskId,actualAmount:result.actualAmount,currency:result.currency,evidenceId:result.evidenceId,evidenceReference:result.evidenceReference,evidenceType:"provider_task_receipt",settled:true,replayed:true});
          if(typeof persistCheckpoint==="function")await persistCheckpoint(output);
        }else{
          output=outputFor(node,{providerProjectId:result.projectId,languageId:result.languageId,targetLanguage});
          Object.assign(output,{status:"queued",provider:"elevenlabs",model:"dubbing_v2",providerProjectId:result.projectId,providerLanguageId:result.languageId,languageId:result.languageId,targetLanguage,sourceAssetId,sourceAudioSeconds:result.sourceAudioSeconds,submissionState:"submitted"},result.replayed===true?{replayed:true}:{});
          if(typeof persistCheckpoint!=="function")throw blocked("Queued dubbing requires a durable workflow submission checkpoint.","WORKFLOW_CHECKPOINT_REQUIRED");
          await persistCheckpoint(output);
          throw Object.assign(new Error("ElevenLabs dubbing is still processing; workflow execution will resume after provider completion."),{code:"WORKFLOW_NODE_DEFERRED",retryAfterSeconds:30});
        }
      }
    }else if(mediaAdapter&&mediaAdapter.supportedKinds?.includes(node.kind)){
      const result=await mediaAdapter.execute({node,values,job,run,signal,assertLease,idempotencyKey,financialContext});
      if(!object(result)||result.provider!=="ffmpeg"||!Array.isArray(result.assetIds)||result.assetIds.length!==1||
        !UUID.test(String(result.assetIds[0]))||result.settled!==true||!Number.isFinite(result.actualAmount)||result.actualAmount<0||
        result.currency!=="USD"||typeof result.evidenceId!=="string"||!result.evidenceId.trim()||
        typeof result.evidenceReference!=="string"||!result.evidenceReference.trim()){
        throw blocked("Media output was not privately published and durably compute-settled.","WORKFLOW_MEDIA_RESULT_UNVERIFIED");
      }
      output=outputFor(node,result.assetIds[0]);
      Object.assign(output,{...result,asset:result.assetIds[0],assetId:result.assetIds[0],media:result.assetIds[0],mediaType:result.mediaType,sha256:result.sha256,byteSize:result.byteSize});
    }else if(node.kind==="quality-check"){
      if(!qualityAdapter)throw blocked("Governed media quality inspection is not registered in this worker. No media inspection was run.","WORKFLOW_QUALITY_GATE_ADAPTER_NOT_READY");
      const result=await qualityAdapter.execute({node,values,job,run,signal,assertLease,idempotencyKey,financialContext});
      if(!object(result)||result.provider!=="ffmpeg"||result.operation!=="media.probe"||result.settled!==true||
        typeof result.passed!=="boolean"||!["passed","review","needs-attention"].includes(result.status)||
        !object(result.report)||!Number.isFinite(result.actualAmount)||result.actualAmount<0||result.currency!=="USD"||
        typeof result.evidenceId!=="string"||!result.evidenceId.trim()||typeof result.evidenceReference!=="string"||!result.evidenceReference.trim()){
        throw blocked("Quality inspection was not verified and durably compute-settled.","WORKFLOW_QUALITY_RESULT_UNVERIFIED");
      }
      output=outputFor(node,result.passed);
      Object.assign(output,{...result,qualityReport:result.report,passed:result.passed,status:result.status});
    }else if(node.kind==="timeline"){
      if(!timelineAdapter)throw blocked("Governed timeline rendering is not registered in this worker. No timeline render was run.","WORKFLOW_TIMELINE_RENDER_ADAPTER_NOT_READY");
      const result=await timelineAdapter.execute({node,values,job,run,signal,assertLease,idempotencyKey,financialContext,onProgress});
      if(!object(result)||result.provider!=="ffmpeg"||result.operation!=="timeline.render"||result.settled!==true||
        !UUID.test(String(result.assetId||""))||!Array.isArray(result.assetIds)||!result.assetIds.includes(result.assetId)||
        !HASH.test(String(result.sha256||""))||!Number.isSafeInteger(result.byteSize)||result.byteSize<1||
        !Number.isFinite(result.actualAmount)||result.actualAmount<0||result.currency!=="USD"||
        typeof result.evidenceId!=="string"||!result.evidenceId.trim()||typeof result.evidenceReference!=="string"||!result.evidenceReference.trim()){
        throw blocked("Timeline render was not privately published and durably compute-settled.","WORKFLOW_TIMELINE_RESULT_UNVERIFIED");
      }
      output=outputFor(node,result.assetId);
      Object.assign(output,{...result,asset:result.assetId,assetId:result.assetId,media:result.assetId,mediaType:result.mediaType});
    }else if(node.kind==="approval"){
      throw blocked("Approval nodes are paused and resumed by the durable approval repository, not the node adapter.","WORKFLOW_APPROVAL_CONTROLLED");
    }else{
      throw blocked("Node type '"+String(node.kind||"unknown")+"' is not enabled in the Neon adapter. Provider, media and asset execution remain blocked until their durable authorization and financial adapters are registered.","WORKFLOW_NODE_ADAPTER_NOT_READY");
    }
    if(signal?.aborted)throw blocked("Workflow execution was aborted during node evaluation.","WORKFLOW_CANCELLED");
    if(typeof assertLease==="function")await assertLease();
    return boundedOutput(output);
  };
}
