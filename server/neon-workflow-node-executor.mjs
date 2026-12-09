const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const blocked=(message,code="WORKFLOW_NODE_ADAPTER_NOT_READY")=>Object.assign(new Error(message),{code,blocked:true});
const MAX_TEXT=30000;
const MAX_OUTPUT_BYTES=256*1024;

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
  if(jobOwner&&runOwner&&jobOwner!==runOwner)throw blocked("Workflow owner scope does not match its claimed job.","WORKFLOW_TENANT_SCOPE_MISMATCH");
  if(jobProject&&runProject&&jobProject!==runProject)throw blocked("Workflow project scope does not match its claimed job.","WORKFLOW_TENANT_SCOPE_MISMATCH");
  const ownerId=jobOwner||runOwner,projectId=jobProject||runProject;
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw blocked("A canonical owner and project scope is required for private assets and provider operations.","WORKFLOW_TENANT_SCOPE_REQUIRED");
  return {ownerId,projectId};
}
function requiredText(value,label,max=50000){
  if(typeof value!=="string"||!value.trim()||value.length>max)throw blocked(label+" is missing or invalid.","WORKFLOW_AUDIO_INPUT_INVALID");
  return value.trim();
}
function requiredEstimate(value){
  if(!object(value))throw blocked("Audio provider nodes require an approved, versioned cost estimate.","WORKFLOW_AUDIO_ESTIMATE_REQUIRED");
  return value;
}

function transcriptSegments(words){
  const segments=[];
  for(const word of words){
    const speakerId=word.speakerId??null;
    const previous=segments[segments.length-1];
    const gap=previous?Number(word.start)-previous.end:Infinity;
    if(previous&&previous.speakerId===speakerId&&gap>=0&&gap<=1.25&&!/[.!?]$/.test(previous.text)){
      previous.end=word.end;
      previous.text+=(word.type==="spacing"?"":" ")+word.text;
    }else{
      segments.push({start:word.start,end:word.end,text:word.text,speakerId});
    }
  }
  return segments;
}

/**
 * Safe Neon workflow adapter. Deterministic nodes and private asset references
 * are local. Governed audio operations are enabled only when an explicitly
 * constructed ElevenLabs adapter is injected; that adapter must enforce quote,
 * customer-credit/provider-budget reservations, consent, private ingestion and
 * actual-cost settlement. This adapter never calls a provider directly.
 */
export function createNeonWorkflowNodeExecutor({assets=null,storage=null,audioAdapter=null}={}){
  if(audioAdapter!==null&&(audioAdapter.provider!=="elevenlabs"||
    typeof audioAdapter.generateSpeech!=="function"||
    typeof audioAdapter.generateSoundEffect!=="function"||
    typeof audioAdapter.createDubbing!=="function"||typeof audioAdapter.transcribeAudio!=="function"||typeof audioAdapter.alignAudio!=="function")){
    throw new TypeError("Neon workflow audio requires a complete governed ElevenLabs adapter.");
  }
  return async function executeNeonWorkflowNode({node,dependencies=[],signal,assertLease,job,run,idempotencyKey,persistCheckpoint}={}){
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
    }else if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"||node.kind==="audio.sound_effect.generate"||node.kind==="audio.dubbing.create"||node.kind==="audio.transcribe"||node.kind==="voice.transcribe"||node.kind==="audio.align"){
      if(!audioAdapter)throw blocked("Governed ElevenLabs audio execution is not registered in this worker. No provider request was made.","WORKFLOW_AUDIO_ADAPTER_NOT_READY");
      const {ownerId,projectId}=workflowScope(job,run);
      const estimate=requiredEstimate(config.estimate);
      if(typeof persistCheckpoint!=="function")throw blocked("Provider audio nodes require a durable pre-submission checkpoint writer.","WORKFLOW_CHECKPOINT_REQUIRED");
      let submissionCheckpointSeen=false;
      const onSubmitting=async detail=>{
        if(submissionCheckpointSeen)throw blocked("Provider adapter attempted more than one initial submission checkpoint for this node.","WORKFLOW_SUBMISSION_CHECKPOINT_DUPLICATE");
        if(!object(detail)||detail.submissionState!=="submitting"||detail.provider!=="elevenlabs"||
          typeof detail.model!=="string"||!detail.model.trim()||typeof detail.operation!=="string"||!detail.operation.trim()||
          !HASH.test(String(detail.requestHash||""))||typeof detail.reservationId!=="string"||!detail.reservationId.trim()||
          typeof detail.quoteId!=="string"||!detail.quoteId.trim()){
          throw blocked("Provider adapter did not supply a complete reservation-bound submission checkpoint.","WORKFLOW_SUBMISSION_CHECKPOINT_INVALID");
        }
        if(typeof assertLease==="function")await assertLease();
        await persistCheckpoint({...detail,nodeId:node.id});
        submissionCheckpointSeen=true;
      };
      const requireSubmissionCheckpoint=()=>{if(!submissionCheckpointSeen)throw blocked("Provider adapter returned without persisting its pre-submission checkpoint.","WORKFLOW_SUBMISSION_CHECKPOINT_REQUIRED");};
      if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"){
        const text=requiredText(config.text??values.text??values.script??values.prompt,"Speech text");
        const voiceId=requiredText(config.voiceId,"Authorized voice ID",100);
        const result=await audioAdapter.generateSpeech({ownerId,projectId,text,voiceId,
          modelId:config.modelId,outputFormat:config.outputFormat,settings:object(config.settings)?config.settings:{},estimate,signal,idempotencyKey,onSubmitting});
        requireSubmissionCheckpoint();
        if(!result||result.provider!=="elevenlabs"||typeof result.assetId!=="string"||!result.assetId||result.settlement?.settled!==true){
          throw blocked("Speech output was not privately ingested and financially settled.","WORKFLOW_AUDIO_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.assetId);
        Object.assign(output,{assetId:result.assetId,audio:result.assetId,mediaType:"audio",provider:"elevenlabs",operation:result.operation,usage:result.usage,settled:true});
      }else if(node.kind==="audio.transcribe"||node.kind==="voice.transcribe"){
        const sourceAssetId=requiredText(config.sourceAssetId??values.assetId??values.audio??values.video,"Private source asset ID",160);
        const result=await audioAdapter.transcribeAudio({ownerId,projectId,sourceAssetId,modelId:config.modelId,languageCode:config.languageCode,diarize:config.diarize!==false,numSpeakers:config.numSpeakers,tagAudioEvents:config.tagAudioEvents!==false,estimate,signal,idempotencyKey,onSubmitting});
        requireSubmissionCheckpoint();
        if(!result||result.provider!=="elevenlabs"||result.operation!=="speech_to_text.transcribe"||result.settlement?.settled!==true||typeof result.transcript!=="string"||!Array.isArray(result.words)){
          throw blocked("Transcription was not verified and financially settled.","WORKFLOW_TRANSCRIPTION_RESULT_UNVERIFIED");
        }
        output=outputFor(node,{text:result.transcript,transcript:result.transcript,languageCode:result.languageCode,words:result.words});
        const segments=transcriptSegments(result.words);
        Object.assign(output,{text:result.transcript,transcript:result.transcript,segments,words:result.words,sourceAudio:sourceAssetId,sourceAssetId,language:result.languageCode,languageCode:result.languageCode,languageProbability:result.languageProbability,provider:"elevenlabs",operation:result.operation,usage:result.usage,settled:true});
      }else if(node.kind==="audio.align"){
        const sourceAssetId=requiredText(config.sourceAssetId??values.assetId??values.audio??values.video,"Private source asset ID",160);
        const text=requiredText(config.text??values.text??values.transcript,"Alignment transcript",200000);
        const result=await audioAdapter.alignAudio({ownerId,projectId,sourceAssetId,text,estimate,signal,idempotencyKey,onSubmitting});
        requireSubmissionCheckpoint();
        if(!result||result.provider!=="elevenlabs"||result.operation!=="forced_alignment.create"||result.settlement?.settled!==true||!Array.isArray(result.words)||!result.words.length){
          throw blocked("Forced alignment was not verified and financially settled.","WORKFLOW_ALIGNMENT_RESULT_UNVERIFIED");
        }
        output=outputFor(node,{words:result.words,loss:result.loss});
        Object.assign(output,{words:result.words,loss:result.loss,sourceAssetId,provider:"elevenlabs",operation:result.operation,usage:result.usage,settled:true});
      }else if(node.kind==="audio.sound_effect.generate"){
        const prompt=requiredText(config.prompt??values.prompt??values.text,"Sound-effect prompt",2000);
        const durationSeconds=config.durationSeconds===undefined||config.durationSeconds===null?undefined:Number(config.durationSeconds);
        const result=await audioAdapter.generateSoundEffect({ownerId,projectId,prompt,durationSeconds,
          modelId:config.modelId,promptInfluence:config.promptInfluence,estimate,signal,idempotencyKey,onSubmitting});
        requireSubmissionCheckpoint();
        if(!result||result.provider!=="elevenlabs"||typeof result.assetId!=="string"||!result.assetId||result.settlement?.settled!==true){
          throw blocked("Sound-effect output was not privately ingested and financially settled.","WORKFLOW_AUDIO_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.assetId);
        Object.assign(output,{assetId:result.assetId,audio:result.assetId,mediaType:"audio",provider:"elevenlabs",operation:result.operation,usage:result.usage,settled:true});
      }else{
        const sourceAssetId=requiredText(config.sourceAssetId??values.assetId??values.audio??values.video,"Private source asset ID",160);
        const targetLanguage=requiredText(config.targetLanguage,"Target language",20);
        const result=await audioAdapter.createDubbing({ownerId,projectId,sourceAssetId,targetLanguage,
          sourceLanguage:config.sourceLanguage,estimate,signal,idempotencyKey,onSubmitting});
        requireSubmissionCheckpoint();
        if(!result||result.provider!=="elevenlabs"||result.status!=="queued"||!result.projectId||!result.languageId){
          throw blocked("Dubbing submission was not durably journaled and linked to its provider task.","WORKFLOW_DUBBING_TASK_UNVERIFIED");
        }
        output=outputFor(node,{providerProjectId:result.projectId,languageId:result.languageId,targetLanguage});
        Object.assign(output,{status:"queued",provider:"elevenlabs",providerProjectId:result.projectId,languageId:result.languageId,targetLanguage,sourceAssetId});
      }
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
