import { searchProjectKnowledge, formatKnowledgeForWorkflow } from "./knowledge-search.mjs";
import { assertIdentityUseAllowed } from "./identity-consent.mjs";
import { buildShotContinuityPrompt, getShotContinuityReferenceIds } from "./shot-continuity.mjs";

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
function requiredEstimate(value){
  if(!object(value))throw blocked("Audio provider nodes require an approved, versioned cost estimate.","WORKFLOW_AUDIO_ESTIMATE_REQUIRED");
  return value;
}
async function readWorkspaceDocument(workspaceDocuments,ownerId,projectId,expectedRevision=null){
  if(typeof workspaceDocuments?.getWorkspaceDocument!=="function"){
    throw blocked("Durable Supabase workspace context is not configured for this Neon worker.","WORKFLOW_WORKSPACE_ADAPTER_NOT_READY");
  }
  let result;
  try{result=await workspaceDocuments.getWorkspaceDocument({ownerId,projectId});}
  catch{throw blocked("Durable workspace context could not be read or authorized.","WORKFLOW_WORKSPACE_READ_FAILED");}
  if(!result||result.projectId!==projectId||!object(result.document)||
     !Number.isInteger(result.revision)||result.revision<0){
    throw blocked("Workspace context is missing, malformed or outside the claimed project scope.","WORKFLOW_WORKSPACE_SCOPE_INVALID");
  }
  if(expectedRevision!==null&&expectedRevision!==undefined&&
     (!Number.isInteger(expectedRevision)||expectedRevision<0||result.revision!==expectedRevision)){
    throw blocked("Project workspace changed after this immutable workflow run was created. Start a new run to use the current workspace revision.","WORKFLOW_WORKSPACE_REVISION_MISMATCH");
  }
  return result;
}
function authorizeWorkspaceIdentity(document,profileId,scope){
  if(typeof profileId!=="string"||!profileId.trim())return null;
  const matches=(Array.isArray(document.characters)?document.characters:[]).filter(item=>String(item?.id||"")===profileId);
  if(matches.length!==1)throw blocked("The selected identity profile is missing or ambiguous in this project workspace.","IDENTITY_PERMISSION_REQUIRED");
  return assertIdentityUseAllowed(matches[0],scope);
}
async function resolveContinuityReference({assets,storage,document,shotId,explicitReference,ownerId,projectId}){
  let assetId=String(explicitReference||"").trim();
  if(!assetId){
    const candidates=getShotContinuityReferenceIds({document,shotId});
    if(candidates.length>1)throw blocked("This shot has multiple saved reference images. Connect one explicit reference asset to choose the intended image.","SHOT_REFERENCE_AMBIGUOUS");
    assetId=candidates[0]||"";
  }
  if(!assetId)return null;
  if(typeof assets?.get!=="function"||typeof storage?.verifyObject!=="function"){
    throw blocked("Shot continuity references require the durable Neon asset registry and private object storage.","WORKFLOW_ASSET_ADAPTER_NOT_READY");
  }
  const asset=await assets.get({assetId,ownerId,projectId});
  if(!asset||asset.mediaType!=="image/jpeg"&&asset.mediaType!=="image/png"&&asset.mediaType!=="image/webp"){
    throw blocked("The saved shot reference is missing, inaccessible or not a supported private image asset.","SHOT_REFERENCE_NOT_ACCESSIBLE");
  }
  try{
    await storage.verifyObject(asset.objectPath,{expectedSize:Number(asset.byteSize),expectedSha256:asset.sha256,contentType:asset.mediaType});
  }catch(error){
    const integrityCodes=new Set(["NEON_OBJECT_SIZE_MISMATCH","NEON_OBJECT_SHA256_MISMATCH","NEON_OBJECT_MEDIA_TYPE_MISMATCH"]);
    if(integrityCodes.has(error?.code)&&typeof assets.quarantine==="function"){
      await assets.quarantine({assetId:asset.id,ownerId,projectId,reason:error.code});
    }
    throw blocked("The saved shot reference failed private object integrity verification.","SHOT_REFERENCE_INTEGRITY_FAILED");
  }
  return asset;
}

/**
 * Safe Neon workflow adapter. Deterministic nodes and private asset references
 * are local. Governed audio operations are enabled only when an explicitly
 * constructed ElevenLabs adapter is injected; that adapter must enforce quote,
 * customer-credit/provider-budget reservations, consent, private ingestion and
 * actual-cost settlement. This adapter never calls a provider directly.
 */
export function createNeonWorkflowNodeExecutor({assets=null,storage=null,audioAdapter=null,workspaceDocuments=null}={}){
  if(audioAdapter!==null&&(audioAdapter.provider!=="elevenlabs"||
    typeof audioAdapter.generateSpeech!=="function"||
    typeof audioAdapter.generateSoundEffect!=="function"||
    typeof audioAdapter.createDubbing!=="function")){
    throw new TypeError("Neon workflow audio requires a complete governed ElevenLabs adapter.");
  }
  return async function executeNeonWorkflowNode({node,dependencies=[],signal,assertLease,job,run,idempotencyKey}={}){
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
      const left=values[config.field||"input"]??values.input??config.value??false;
      const right=config.compareTo;
      const operator=String(config.operator||"truthy");
      let condition=false;
      if(operator==="equals")condition=String(left)===String(right);
      else if(operator==="not-equals")condition=String(left)!==String(right);
      else if(operator==="contains")condition=String(left??"").includes(String(right??""));
      else if(operator==="greater-than")condition=Number(left)>Number(right);
      else if(operator==="less-than")condition=Number(left)<Number(right);
      else if(operator==="falsy")condition=!Boolean(left);
      else if(operator==="truthy")condition=Boolean(left);
      else throw blocked("Branch operator is not supported.","WORKFLOW_BRANCH_OPERATOR_INVALID");
      const payload=values.input??left;
      output=condition?{true:payload}:{false:payload};
    }else if(node.kind==="knowledge.search"){
      const {ownerId,projectId}=workflowScope(job,run);
      const workspace=await readWorkspaceDocument(workspaceDocuments,ownerId,projectId,run?.snapshot?.workspaceContext?.revision??null);
      const query=String(values.query??values.text??values.input??config.query??"");
      const result=searchProjectKnowledge(workspace.document,query,{limit:config.limit??10});
      output=outputFor(node,result);
      Object.assign(output,{document:result,records:result.records,sources:result.records.flatMap(record=>record.evidence),text:formatKnowledgeForWorkflow(result),workspaceRevision:workspace.revision});
    }else if(node.kind==="shot.continuity"||node.kind==="shot.continuity.prompt"){
      const {ownerId,projectId}=workflowScope(job,run);
      const workspace=await readWorkspaceDocument(workspaceDocuments,ownerId,projectId,run?.snapshot?.workspaceContext?.revision??null);
      const shotId=requiredText(config.shotId??values.shotId,"Shot ID",80);
      const prompt=requiredText(config.prompt??values.prompt??values.text??values.input,"Generation prompt",20000);
      const identityScope=String(config.identityScope||"likeness");
      const contextualPrompt=buildShotContinuityPrompt({document:workspace.document,shotId,prompt,
        authorizeCharacter:profile=>assertIdentityUseAllowed(profile,identityScope)});
      const explicitReference=config.referenceAssetId??values.referenceAssetId??values.reference??values.image??"";
      const reference=await resolveContinuityReference({assets,storage,document:workspace.document,shotId,
        explicitReference,ownerId,projectId});
      output=outputFor(node,contextualPrompt);
      Object.assign(output,{prompt:contextualPrompt,shotId,workspaceRevision:workspace.revision});
      if(reference)Object.assign(output,{referenceAssetId:reference.id,reference:reference.id});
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
    }else if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"||node.kind==="audio.sound_effect.generate"||node.kind==="audio.dubbing.create"){
      if(!audioAdapter)throw blocked("Governed ElevenLabs audio execution is not registered in this worker. No provider request was made.","WORKFLOW_AUDIO_ADAPTER_NOT_READY");
      const {ownerId,projectId}=workflowScope(job,run);
      const estimate=requiredEstimate(config.estimate);
      const identityProfileId=config.identityProfileId??values.identityProfileId;
      if(identityProfileId!==undefined&&identityProfileId!==null&&String(identityProfileId).trim()){
        const workspace=await readWorkspaceDocument(workspaceDocuments,ownerId,projectId,run?.snapshot?.workspaceContext?.revision??null);
        authorizeWorkspaceIdentity(workspace.document,String(identityProfileId), "voice");
      }
      if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"){
        const text=requiredText(config.text??values.text??values.script??values.prompt,"Speech text");
        const voiceId=requiredText(config.voiceId,"Authorized voice ID",100);
        const result=await audioAdapter.generateSpeech({ownerId,projectId,text,voiceId,
          modelId:config.modelId,outputFormat:config.outputFormat,settings:object(config.settings)?config.settings:{},estimate,signal,idempotencyKey});
        if(!result||result.provider!=="elevenlabs"||typeof result.assetId!=="string"||!result.assetId||result.settlement?.settled!==true){
          throw blocked("Speech output was not privately ingested and financially settled.","WORKFLOW_AUDIO_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.assetId);
        Object.assign(output,{assetId:result.assetId,audio:result.assetId,mediaType:"audio",provider:"elevenlabs",operation:result.operation,usage:result.usage,settled:true});
      }else if(node.kind==="audio.sound_effect.generate"){
        const prompt=requiredText(config.prompt??values.prompt??values.text,"Sound-effect prompt",2000);
        const durationSeconds=config.durationSeconds===undefined||config.durationSeconds===null?undefined:Number(config.durationSeconds);
        const result=await audioAdapter.generateSoundEffect({ownerId,projectId,prompt,durationSeconds,
          modelId:config.modelId,promptInfluence:config.promptInfluence,estimate,signal,idempotencyKey});
        if(!result||result.provider!=="elevenlabs"||typeof result.assetId!=="string"||!result.assetId||result.settlement?.settled!==true){
          throw blocked("Sound-effect output was not privately ingested and financially settled.","WORKFLOW_AUDIO_RESULT_UNVERIFIED");
        }
        output=outputFor(node,result.assetId);
        Object.assign(output,{assetId:result.assetId,audio:result.assetId,mediaType:"audio",provider:"elevenlabs",operation:result.operation,usage:result.usage,settled:true});
      }else{
        const sourceAssetId=requiredText(config.sourceAssetId??values.assetId??values.audio??values.video,"Private source asset ID",160);
        const targetLanguage=requiredText(config.targetLanguage,"Target language",20);
        const result=await audioAdapter.createDubbing({ownerId,projectId,sourceAssetId,targetLanguage,
          sourceLanguage:config.sourceLanguage,estimate,signal,idempotencyKey});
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
