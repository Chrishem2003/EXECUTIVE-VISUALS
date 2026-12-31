import { randomUUID, createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, extname } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createCloudAssetAuthorizer } from "./cloud-asset-auth.mjs";
import { createCloudTimelineService } from "./cloud-timeline-service.mjs";
import { buildTransformationReadinessReport } from "./transformation-readiness.mjs";
import { validateSrt, validateWebVtt } from "./caption-validation.mjs";
import { createRunwaySourceAssetResolver } from "./runway-source-asset-resolver.mjs";
import { createVideoWorkflowCloudRequest } from "./video-workflow-cloud-contract.mjs";
import { createRunwayModelRouterVideoAdapter } from "./runway-model-router-video-adapter.mjs";
import { createLumaRay32Adapter } from "./luma-ray32-video-adapter.mjs";
import { createLumaWorkflowQuoteAdapter } from "./luma-workflow-quote-adapter.mjs";
import { createCloudReviewRepository } from "./cloud-reviews.mjs";
import { estimateVideoGenerationCost } from "./video-generation-cost-estimator.mjs";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";
import { createProjectCreditPoolApi } from "./project-credit-pool-api.mjs";
import { createCreativeCorrectionExecutor } from "./creative-correction-executor.mjs";
import { prepareCreativeCorrectionApproval } from "./creative-correction-approval.mjs";
import { issueCreativeCorrectionApprovalToken } from "./creative-correction-approval-token.mjs";
import { buildMediaQualityReport } from "./media-quality.mjs";
import { buildClientReviewPacket } from "./client-review-packet.mjs";
function stableQualityEvidenceJson(value){
 if(Array.isArray(value))return "["+value.map(stableQualityEvidenceJson).join(",")+"]";
 if(value&&typeof value==="object")return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableQualityEvidenceJson(value[key])).join(",")+"}";
 return JSON.stringify(value);
}


const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const safeId=(value)=>typeof value==="string"&&UUID.test(value);
const DIRECT_RUNWAY_WORKFLOW_MODELS=new Set(["gen4.5","seedance2_5","kling_4","kling_4_flash","kling3.0_standard","kling3.0_pro","kling3.0_4k","gemini_omni_flash_1.2"]);
const DISABLED_DIRECT_RUNWAY_WORKFLOW_MODELS=new Set(["kling_4_flash","gemini_omni_flash_1.2"]);
const isDisabledDirectRunwayWorkflowModel=model=>DISABLED_DIRECT_RUNWAY_WORKFLOW_MODELS.has(String(model||""));
const directRunwayConfigId=model=>"runway-direct-"+String(model).replace(/[^a-z0-9]+/gi,"-").toLowerCase();
function directRunwayEnabled(env,model){
 const allowlist=String(env.RUNWAY_VIDEO_MODELS||env.RUNWAY_VIDEO_MODEL||"").split(",").map(value=>value.trim()).filter(Boolean);
 return DIRECT_RUNWAY_WORKFLOW_MODELS.has(model)&&env.CLOUD_WORKER_ENABLED==="true"&&env.CLOUD_VIDEO_WORKER_ENABLED==="true"&&
  env.VIDEO_GATEWAY_ENABLED==="true"&&env.VIDEO_GATEWAY_ALLOW_REMOTE==="true"&&env.RUNWAY_VIDEO_ALLOW_REMOTE==="true"&&
  Boolean(env.RUNWAY_API_KEY||env.RUNWAYML_API_SECRET)&&allowlist.includes(model);
}
async function validateDirectRunwayFrameAsset(assets,ownerId,projectId,assetId){
 if(!assetId)return true;
 if(typeof assets?.get!=="function")return false;
 const asset=await assets.get({ownerId,assetId});
 return Boolean(asset&&asset.id===assetId&&(asset.projectId||null)===projectId&&
  ["image/jpeg","image/png","image/webp"].includes(String(asset.mediaType||"").toLowerCase())&&
  Number.isSafeInteger(asset.size)&&asset.size>0&&asset.size<=250*1024*1024&&/^[a-f0-9]{64}$/i.test(asset.sha256||""));
}
const CANCELLABLE_CLOUD_JOB_TYPES=new Set(["timeline.render","media.probe","media.thumbnail","media.audio_extract","media.audio-clean","media.audio-master","media.audio_replace","media.denoise","media.color","media.resize","media.interpolate","media.upscale","media.ai-upscale","media.transcode","media.proxy"]);
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
function neonStorageConfigured(env={}) {
 const endpoint=String(env.NEON_STORAGE_ENDPOINT||"").trim();
 let parsed;
 try{parsed=new URL(endpoint);}catch{return false;}
 const validEndpoint=parsed.protocol==="https:"&&!parsed.username&&!parsed.password&&!parsed.search&&!parsed.hash&&parsed.pathname==="/"&&
  /^br-[a-z0-9-]+\.storage\.c-\d+\.[a-z0-9-]+\.aws\.neon\.tech$/i.test(parsed.hostname);
 const region=String(env.NEON_STORAGE_REGION||env.AWS_REGION||"").trim().toLowerCase();
 const accessKey=String(env.NEON_STORAGE_ACCESS_KEY_ID||env.AWS_ACCESS_KEY_ID||"").trim();
 const secret=String(env.NEON_STORAGE_SECRET_ACCESS_KEY||env.AWS_SECRET_ACCESS_KEY||"");
 const bucket=String(env.NEON_STORAGE_BUCKET||"executive-visuals-media").trim();
 return validEndpoint&&/^[a-z0-9]+(?:-[a-z0-9]+){2,3}$/.test(region)&&
  /^[A-Za-z0-9_-]{8,256}$/.test(accessKey)&&secret.length>=16&&secret.length<=512&&
  bucket==="executive-visuals-media";
}
function cloudVideoCommonConfigured(env={}) {
 const outputHosts=String(env.CLOUD_VIDEO_OUTPUT_HOSTS||"").split(",").map(value=>value.trim()).filter(Boolean);
 const validOutputHosts=outputHosts.length>0&&outputHosts.length<=100&&outputHosts.every(host=>/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host));
 const storageProvider=String(env.CLOUD_MEDIA_STORAGE_PROVIDER||"supabase").trim().toLowerCase();
 const privateStorageReady=storageProvider==="r2"?Boolean(env.R2_ACCOUNT_ID&&env.R2_ACCESS_KEY_ID&&env.R2_SECRET_ACCESS_KEY):
  storageProvider==="b2"?Boolean(env.B2_REGION&&env.B2_APPLICATION_KEY_ID&&env.B2_APPLICATION_KEY):
  storageProvider==="neon"?neonStorageConfigured(env):storageProvider==="supabase";
 return env.CLOUD_WORKER_ENABLED==="true"&&env.CLOUD_VIDEO_WORKER_ENABLED==="true"&&
  env.VIDEO_GATEWAY_ENABLED==="true"&&env.VIDEO_GATEWAY_ALLOW_REMOTE==="true"&&
  Boolean(env.SUPABASE_URL&&resolveSupabaseServerKey(env))&&privateStorageReady&&validOutputHosts;
}
function runwayRouterLaunchConfigured(env={}) {
 return cloudVideoCommonConfigured(env)&&env.RUNWAY_MODEL_ROUTER_ENABLED==="true"&&env.RUNWAY_VIDEO_ALLOW_REMOTE==="true"&&
  /^[a-z][a-z0-9_-]{0,63}$/.test(String(env.RUNWAY_VIDEO_ROUTER_CONFIG||""))&&
  Boolean(env.RUNWAY_API_KEY||env.RUNWAYML_API_SECRET)&&!String(env.RUNWAY_VIDEO_MODELS||"").trim();
}
function lumaLaunchConfigured(env={}) {
 const lumaRate=String(env.LUMA_USD_PER_CREDIT||"").trim();
 return cloudVideoCommonConfigured(env)&&env.LUMA_VIDEO_ENABLED==="true"&&env.LUMA_VIDEO_ALLOW_REMOTE==="true"&&
  env.LUMA_PROVIDER_FILES_SCHEMA_READY==="true"&&Boolean(env.LUMA_AGENTS_API_KEY)&&
  /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,9})?$/.test(lumaRate)&&Number(lumaRate)>0&&Number(lumaRate)<=1000;
}
function directRunwayLaunchConfigured(env={},model) {
 return cloudVideoCommonConfigured(env)&&directRunwayEnabled(env,model);
}
function workflowProviderLaunchConfigured(env={},request) {
 if(request?.provider==="luma"&&request.model==="ray-3.2")return lumaLaunchConfigured(env);
 if(request?.provider==="runway"&&request.model==="model-router")return runwayRouterLaunchConfigured(env);
 if(request?.provider==="runway"&&DIRECT_RUNWAY_WORKFLOW_MODELS.has(request.model))return directRunwayLaunchConfigured(env,request.model);
 return false;
}

function timelineDurationSeconds(timeline){
 let end=0;
 for(const track of timeline?.tracks||[])for(const clip of track?.clips||[]){
  const start=Number(clip?.timelineStart?.value)/Number(clip?.timelineStart?.rate);
  const duration=Number(clip?.duration?.value)/Number(clip?.duration?.rate);
  if(!Number.isFinite(start)||!Number.isFinite(duration)||start<0||duration<=0)
   throw Object.assign(new Error("Timeline contains invalid timing and cannot be priced."),{code:"TIMELINE_BILLING_TIMING_INVALID"});
  end=Math.max(end,start+duration);
 }
 return end;
}

/**
 * Authenticated cloud timeline API. The caller must pass the user ID returned
 * by the app's verified authentication middleware; request bodies never set
 * owner_id. Service-role credentials remain inside this server-only module.
 */
export function createCloudTimelineApi({url=process.env.SUPABASE_URL,serviceRoleKey=resolveSupabaseServerKey(process.env),fetchImpl=globalThis.fetch,timelineService,authorize,maxJobBytes=5*1024*1024,timeoutMs=15000,maxUploadBytes=50*1024*1024,tempRoot=tmpdir(),transformationReadiness=()=>({}),runwaySourceResolver=null,runwayRouterAdapter=null,env=process.env,timelineCreditsPerSecond=Number(process.env.CLOUD_TIMELINE_CREDITS_PER_SECOND||0),mediaJobsEnabled=false,workflowNodeDispatch=null,workflowNodeDispatchEnabled=()=>false,workflowJobLookup=null,workflowJobCancel=null,quoteCustomerCredits=null}={}){
 if(!url||!serviceRoleKey)throw new Error("Cloud timeline API requires server-side Supabase credentials.");
 if(typeof fetchImpl!=="function")throw new Error("Cloud timeline API requires fetch.");
 if(!Number.isInteger(maxJobBytes)||maxJobBytes<1024||maxJobBytes>10*1024*1024)throw new Error("Cloud timeline API payload limit is invalid.");
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>60000)throw new Error("Cloud timeline API timeout is invalid.");
 if(!Number.isInteger(maxUploadBytes)||maxUploadBytes<1||maxUploadBytes>1024*1024*1024)throw new Error("Cloud asset upload limit is invalid.");
 if(!Number.isSafeInteger(timelineCreditsPerSecond)||timelineCreditsPerSecond<0||timelineCreditsPerSecond>1000000)throw new Error("Cloud timeline credit rate must be an integer from 0 to 1000000; zero disables credit reservations.");
 const service=timelineService||createCloudTimelineService({url,serviceRoleKey,fetchImpl,maxBytes:maxUploadBytes,storageProvider:env.CLOUD_MEDIA_STORAGE_PROVIDER,r2:{accountId:env.R2_ACCOUNT_ID,accessKeyId:env.R2_ACCESS_KEY_ID,secretAccessKey:env.R2_SECRET_ACCESS_KEY,bucket:env.R2_BUCKET},b2:{region:env.B2_REGION,accessKeyId:env.B2_APPLICATION_KEY_ID,secretAccessKey:env.B2_APPLICATION_KEY,bucket:env.B2_BUCKET},neon:{endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION||env.AWS_REGION,accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID||env.AWS_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY||env.AWS_SECRET_ACCESS_KEY,bucket:env.NEON_STORAGE_BUCKET||"executive-visuals-media"}});
 const allow=authorize||createCloudAssetAuthorizer({url,serviceRoleKey,fetchImpl});
 const creativeCorrectionExecutor=service.timelines?.get&&service.timelines?.update?createCreativeCorrectionExecutor({timelines:service.timelines,authorize:allow,approvalSecret:serviceRoleKey}):null;
 const projectCreditPoolApiEnabled=env.PROJECT_CREDIT_POOL_API_ENABLED==="true";
 const projectCreditPoolApi=projectCreditPoolApiEnabled?createProjectCreditPoolApi({url,serviceRoleKey,fetchImpl}):null;
 const reviews=service.projects?.get&&service.assets?.get&&service.timelines?.get
  ? createCloudReviewRepository({url,serviceRoleKey,fetchImpl,authorize:allow,projects:service.projects,assets:service.assets,timelines:service.timelines,timeoutMs})
  : null;
 const base=new URL(url).origin;
 const sourceResolver=runwaySourceResolver || (service.assets?.get&&service.assets?.createSignedUrl
  ? createRunwaySourceAssetResolver({assets:service.assets,fetchImpl,supabaseUrl:url,storageProvider:env.CLOUD_MEDIA_STORAGE_PROVIDER,r2AccountId:env.R2_ACCOUNT_ID,r2Bucket:env.R2_BUCKET,b2Region:env.B2_REGION,b2Bucket:env.B2_BUCKET,neonEndpoint:env.NEON_STORAGE_ENDPOINT,neonBucket:env.NEON_STORAGE_BUCKET||"executive-visuals-media"})
  : null);
 const routerConfig=String(env.RUNWAY_VIDEO_ROUTER_CONFIG||"");
 const routerKey=String(env.RUNWAY_API_KEY||env.RUNWAYML_API_SECRET||"");
 const workflowRouterAdapter=runwayRouterAdapter || (
  sourceResolver && routerKey && /^[a-z][a-z0-9_-]{0,63}$/.test(routerConfig)
   ? createRunwayModelRouterVideoAdapter({
      configId:routerConfig,apiKey:routerKey,
      enabled:env.RUNWAY_MODEL_ROUTER_ENABLED==="true",
      allowRemote:env.RUNWAY_VIDEO_ALLOW_REMOTE==="true",
      fetchImpl,prepareInput:sourceResolver.prepare,
      ingestOutputs:async()=>{throw Object.assign(new Error("Output ingestion is worker-only."),{code:"VIDEO_OUTPUT_INGESTION_WORKER_ONLY"});}
     })
   : null
 );
 const lumaRate=String(env.LUMA_USD_PER_CREDIT||"").trim();
 const storageProvider=String(env.CLOUD_MEDIA_STORAGE_PROVIDER||"supabase").toLowerCase();
 const lumaPrivateStorageReady=storageProvider==="r2"?Boolean(env.R2_ACCOUNT_ID&&env.R2_ACCESS_KEY_ID&&env.R2_SECRET_ACCESS_KEY):
  storageProvider==="b2"?Boolean(env.B2_REGION&&env.B2_APPLICATION_KEY_ID&&env.B2_APPLICATION_KEY):true;
 const lumaQuoteReady=env.LUMA_VIDEO_ENABLED==="true"&&env.LUMA_VIDEO_ALLOW_REMOTE==="true"&&
  env.CLOUD_WORKER_ENABLED==="true"&&env.CLOUD_VIDEO_WORKER_ENABLED==="true"&&
  env.VIDEO_GATEWAY_ENABLED==="true"&&env.VIDEO_GATEWAY_ALLOW_REMOTE==="true"&&
  env.LUMA_PROVIDER_FILES_SCHEMA_READY==="true"&&Boolean(env.LUMA_AGENTS_API_KEY)&&lumaPrivateStorageReady&&
  /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,9})?$/.test(lumaRate)&&Number(lumaRate)>0&&Number(lumaRate)<=1000;
 const lumaWorkflowAdapter=lumaQuoteReady?createLumaWorkflowQuoteAdapter({
  client:createLumaRay32Adapter({apiKey:env.LUMA_AGENTS_API_KEY,fetchImpl}),
  usdPerCredit:lumaRate
 }):null;
 async function validateLumaFrameAssets(ownerId,projectId,input){
  const keyframeAssetIds=Array.isArray(input?.keyframeAssetIds)?input.keyframeAssetIds:[];
  if(keyframeAssetIds.length>64)return false;
  for(const assetId of [input?.startFrameAssetId,input?.endFrameAssetId,...keyframeAssetIds].filter(Boolean)){
   const asset=await service.assets.get({ownerId,assetId});
   if(!asset||asset.id!==assetId||(asset.projectId||null)!==projectId||
      !["image/jpeg","image/png","image/webp","image/gif"].includes(String(asset.mediaType||"").toLowerCase())||
      !Number.isSafeInteger(asset.size)||asset.size<1||asset.size>250*1024*1024||
      !/^[a-f0-9]{64}$/i.test(asset.sha256||""))return false;
  }
  return true;
 }
 async function request(path,{method="GET",body=null,prefer="return=representation"}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
  const headers={apikey:serviceRoleKey,"accept-profile":"executive_visuals","content-profile":"executive_visuals",accept:"application/json",prefer};if(!String(serviceRoleKey).startsWith("sb_secret_"))headers.authorization="Bearer "+serviceRoleKey;
  if(body!==null)headers["content-type"]="application/json";
  const response=await fetchImpl(base+"/rest/v1/"+path,{method,headers,...(body===null?{}:{body:JSON.stringify(body)}),signal:controller.signal});
  const raw=await response.text();let data=null;if(raw){try{data=JSON.parse(raw);}catch{throw new Error("Cloud timeline API received an invalid database response.");}}
  if(!response.ok){const error=new Error("Cloud timeline API database request failed (HTTP "+response.status+").");error.status=response.status;error.code="CLOUD_TIMELINE_API_DATABASE_ERROR";throw error;}
  return data;
  }catch(error){if(error?.name==="AbortError"){const timeout=new Error("Cloud timeline API request timed out.");timeout.code="CLOUD_TIMELINE_API_TIMEOUT";throw timeout;}throw error;}finally{clearTimeout(timer);}
 }
 async function prepareSeedanceDraftEnhancementNode(node,ownerId,projectId){
  const config=node?.config&&typeof node.config==="object"&&!Array.isArray(node.config)?node.config:{};
  if(config.operation!=="draft-enhancement")return node;
  const sourceJobId=String(config.sourceDraftJobId||""),requestedDraftTaskId=String(config.draftTaskId||"");
  if(!safeId(sourceJobId)||(requestedDraftTaskId&&!safeId(requestedDraftTaskId)))throw Object.assign(new Error("Select a valid completed Seedance draft cloud job."),{code:"SEEDANCE_DRAFT_SOURCE_INVALID"});
  const rows=await request("jobs?select=id,owner_id,project_id,job_type,status,input,output,created_at&id=eq."+encodeURIComponent(sourceJobId)+
   "&owner_id=eq."+encodeURIComponent(ownerId)+"&project_id=eq."+encodeURIComponent(projectId)+
   "&job_type=eq.video.generate&status=eq.succeeded&limit=1");
  const source=Array.isArray(rows)?rows[0]:null;
  const created=Date.parse(source?.created_at||"");
  const input=source?.input&&typeof source.input==="object"&&!Array.isArray(source.input)?source.input:{};
  const output=source?.output&&typeof source.output==="object"&&!Array.isArray(source.output)?source.output:{};
  if(!source||source.owner_id!==ownerId||source.project_id!==projectId||source.job_type!=="video.generate"||source.status!=="succeeded"||
     !Number.isFinite(created)||Date.now()-created<0||Date.now()-created>7*24*60*60*1000||
     input.provider!=="runway"||input.model!=="seedance2_5"||input.draft!==true||input.resolution!=="480p"||
     input.operation==="video-to-video"&&input.mode!=="reference"||
     output.provider!=="runway"||output.model!=="seedance2_5"||!safeId(output.providerTaskId)||
     requestedDraftTaskId&&output.providerTaskId!==requestedDraftTaskId||
     !Array.isArray(output.assetIds)||output.assetIds.length<1||
     !Number.isInteger(input.durationSeconds)||input.durationSeconds<4||input.durationSeconds>30){
   throw Object.assign(new Error("The source must be a succeeded Seedance 2.5 480p preview from this project, owned by this account and created within the last seven days."),{code:"SEEDANCE_DRAFT_SOURCE_INVALID"});
  }
  return {...node,config:{...config,provider:"runway",model:"seedance2_5",durationSeconds:input.durationSeconds,
   aspectRatio:input.aspectRatio||"16:9",audio:input.audio!==false,resolution:"1080p",draftTaskId:output.providerTaskId,sourceDraftJobId:sourceJobId,
   ...(safeId(input.sourceVideoAssetId)?{sourceDraftVideoAssetId:input.sourceVideoAssetId}:{})}};
 }
 const response=(status,body)=>({status,body});
 async function handle({method,path,ownerId,body={},query={},idempotencyKey=null}={}){
  if(!["GET","POST","PUT","PATCH","DELETE"].includes(method)||typeof path!=="string")return null;
  if(!safeId(ownerId))return response(401,{error:{code:"AUTH_REQUIRED",message:"A verified account identity is required."}});
  if(Buffer.byteLength(JSON.stringify(body||{}))>maxJobBytes)return response(413,{error:{code:"PAYLOAD_TOO_LARGE",message:"Cloud timeline request is too large."}});
  try{
   if(path==="/api/cloud/projects"&&method==="POST"){
    const requestedProjectId=body.projectId==null?null:String(body.projectId);
    if(requestedProjectId!==null&&!safeId(requestedProjectId))return response(400,{error:{code:"PROJECT_ID_INVALID",message:"Cloud project ID must be a valid UUID."}});
    const project=await service.projects.create({ownerId,projectId:requestedProjectId,name:body.name,description:body.description||"",settings:body.settings||{}});
    return response(requestedProjectId?200:201,{project,projectIdBound:Boolean(requestedProjectId)});
   }
   if(path==="/api/cloud/projects"&&method==="GET"){
    const projects=await service.projects.list({ownerId,limit:Number(query.limit)||50,offset:Number(query.offset)||0});
    return response(200,{projects});
   }
       const projectMembersMatch=path.match(/^\/api\/cloud\/projects\/([0-9a-f-]+)\/members(?:\/([0-9a-f-]+))?$/i);
    if(projectMembersMatch){
     const projectId=projectMembersMatch[1],memberId=projectMembersMatch[2]||null;
     if(!projectCreditPoolApi)return response(503,{error:{code:"PROJECT_CREDIT_POOL_API_DISABLED",message:"Cloud project team management is not enabled in this runtime."}});
     const project=await service.projects.get({ownerId,projectId});
     if(!project)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
     if(project.ownerId!==ownerId)return response(403,{error:{code:"PROJECT_CREDIT_POOL_OWNER_REQUIRED",message:"Only the project owner can manage project membership."}});
     if(method==="GET"&&!memberId){
      const members=await projectCreditPoolApi.listMembers({ownerId,projectId});
      let seatSummary=null,seatSummaryError=null;
      if(typeof projectCreditPoolApi.getTeamSeatSummary==="function"){
       try{seatSummary=await projectCreditPoolApi.getTeamSeatSummary({ownerId,projectId});}
       catch(error){
        const code=String(error?.code||"SUBSCRIPTION_TEAM_SEAT_LOOKUP_UNAVAILABLE");
        const message=code==="SUBSCRIPTION_TEAM_SEAT_ENTITLEMENT_REQUIRED"||code==="SUBSCRIPTION_REQUIRED_FOR_TEAM_SEATS"?"The active plan has no verified team-seat allowance. Choose a plan with team seats before adding members.":code==="SUBSCRIPTION_RECORD_AMBIGUOUS"?"Multiple active subscriptions need billing reconciliation before team membership can expand.":"Team seat capacity could not be verified. Adding members is disabled until the subscription can be checked.";
        seatSummaryError={code,message};
       }
      }else seatSummaryError={code:"SUBSCRIPTION_TEAM_SEAT_ENTITLEMENT_REQUIRED",message:"Team seat entitlement reporting is unavailable in this runtime."};
      return response(200,{members,seatSummary,seatSummaryError});
     }
     if(method==="POST"&&!memberId){
      const member=await projectCreditPoolApi.addMember({ownerId,projectId,email:body.email,role:body.role||"viewer"});
      return response(201,{member});
     }
     if(method==="DELETE"&&memberId){
      await projectCreditPoolApi.removeMember({ownerId,projectId,memberId});
      return response(200,{ok:true,memberId});
     }
     return response(405,{error:{code:"PROJECT_MEMBER_METHOD_NOT_ALLOWED",message:"This method is not supported for cloud project membership."}});
    }
    const projectCreditPoolMatch=path.match(/^\/api\/cloud\/projects\/([0-9a-f-]+)\/credit-pool(?:\/(fund|members|members\/([0-9a-f-]+)\/policy))?$/i);
    if(projectCreditPoolMatch){
     const projectId=projectCreditPoolMatch[1],action=projectCreditPoolMatch[2]||"configure",memberId=projectCreditPoolMatch[3]||null;
     if(!projectCreditPoolApi)return response(503,{error:{code:"PROJECT_CREDIT_POOL_API_DISABLED",message:"Shared project credits are not enabled in this runtime."}});
     const project=await service.projects.get({ownerId,projectId});
     if(!project)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
     if(project.ownerId!==ownerId)return response(403,{error:{code:"PROJECT_CREDIT_POOL_OWNER_REQUIRED",message:"Only the project owner can manage shared credits and member limits."}});
     let result;
     if(action==="configure"&&method==="POST"){
      result=await projectCreditPoolApi.configure({ownerId,projectId,monthlySpendLimitCredits:body.monthlySpendLimitCredits??0});
     }else if(action==="fund"&&method==="POST"){
      result=await projectCreditPoolApi.fund({ownerId,projectId,credits:body.credits,idempotencyKey});
     }else if(action==="members"&&method==="GET"){
      result=await projectCreditPoolApi.listMemberUsage({ownerId,projectId});
     }else if(memberId&&action.startsWith("members/")&&method==="PUT"){
      result=await projectCreditPoolApi.setMemberPolicy({ownerId,projectId,memberId,monthlyLimitCredits:body.monthlyLimitCredits??0,status:body.status??"active"});
     }else{
      return response(405,{error:{code:"PROJECT_CREDIT_POOL_METHOD_NOT_ALLOWED",message:"This method is not supported for the project credit pool endpoint."}});
     }
     return response(200,{result});
    }
const projectMatch=path.match(/^\/api\/cloud\/projects\/([0-9a-f-]+)$/i);
   if(projectMatch&&safeId(projectMatch[1])){
    const projectId=projectMatch[1];
    if(method==="GET"){const project=await service.projects.get({ownerId,projectId});return project?response(200,{project}):response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});}
    if(method==="PATCH"){const project=await service.projects.update({ownerId,projectId,expectedRevision:Number(body.expectedRevision),name:body.name,description:body.description,settings:body.settings});return response(200,{project});}
    if(method==="DELETE"){const archived=await service.projects.archive({ownerId,projectId,expectedRevision:Number(body.expectedRevision)});return response(200,{project:archived});}
   }
   if(path==="/api/cloud/reviews"&&method==="GET"){
    if(!reviews)return response(503,{error:{code:"CLOUD_REVIEW_UNAVAILABLE",message:"The cloud review repository is not configured."}});
    const projectId=String(query.projectId||"");
    if(!safeId(projectId))return response(400,{error:{code:"REVIEW_INVALID",message:"A valid project ID is required."}});
    const items=await reviews.list({actorId:ownerId,projectId,assetId:query.assetId||null,limit:Number(query.limit)||100,offset:Number(query.offset)||0});
    return response(200,{reviews:items});
   }
   if(path==="/api/cloud/reviews"&&method==="POST"){
    if(!reviews)return response(503,{error:{code:"CLOUD_REVIEW_UNAVAILABLE",message:"The cloud review repository is not configured."}});
    const result=await reviews.create({actorId:ownerId,input:body,idempotencyKey});
    return response(result.idempotentReplay?200:201,result);
   }
   const reviewMatch=path.match(/^\/api\/cloud\/reviews\/([0-9a-f-]+)$/i);
   if(reviewMatch&&safeId(reviewMatch[1])){
    if(!reviews)return response(503,{error:{code:"CLOUD_REVIEW_UNAVAILABLE",message:"The cloud review repository is not configured."}});
    if(method==="GET"){
     const review=await reviews.get({actorId:ownerId,reviewId:reviewMatch[1]});
     return review?response(200,{review}):response(404,{error:{code:"REVIEW_NOT_FOUND",message:"Review not found."}});
    }
    if(method==="PATCH"){
     const review=await reviews.update({actorId:ownerId,reviewId:reviewMatch[1],input:body});
     return response(200,{review});
    }
   }
   if(path==="/api/cloud/assets/usage"&&method==="GET"){
    if(typeof service.assets.getStorageUsage!=="function")return response(503,{error:{code:"CLOUD_ASSET_QUOTA_UNAVAILABLE",message:"Storage quota reporting is not configured."}});
    const snapshot=await service.assets.getStorageUsage({ownerId});
    return response(200,{usage:{
     usedBytes:snapshot.ownerBytes,assetCount:snapshot.ownerAssetCount,
     limitBytes:snapshot.maxOwnerBytes,remainingBytes:snapshot.remainingOwnerBytes
    }});
   }
   if(path==="/api/cloud/assets"&&method==="GET"){
    const assets=await service.assets.list({ownerId,projectId:query.projectId||null,limit:Number(query.limit)||50,offset:Number(query.offset)||0});
    return response(200,{assets});
   }
   if(path==="/api/cloud/timelines"&&method==="GET"){
    const timelines=await service.timelines.list({ownerId,projectId:query.projectId||null,limit:Number(query.limit)||50,offset:Number(query.offset)||0});
    return response(200,{timelines});
   }
   if(path==="/api/cloud/timelines"&&method==="POST"){
    const timeline=await service.timelines.create({ownerId,projectId:body.projectId||null,name:body.name||"Untitled timeline",timeline:body.timeline,otio:body.otio??null});
    return response(201,{timeline});
   }
      const mediaJobMatch=path.match(/^\/api\/cloud\/assets\/([0-9a-f-]+)\/media-jobs$/i);
   if(mediaJobMatch&&method==="POST"&&typeof body.operation==="string"){
    if(!["proxy","thumbnail"].includes(String(body.operation)))return response(400,{error:{code:"MEDIA_JOB_OPERATION_INVALID",message:"Choose proxy or thumbnail preview."}});
    const legacyAsset=await service.assets.get({ownerId,assetId:mediaJobMatch[1]});
    if(!legacyAsset.mediaType.startsWith("video/"))return response(422,{error:{code:"MEDIA_JOB_SOURCE_INVALID",message:"Cloud preview jobs require a video source asset."}});
    const legacyProjectId=legacyAsset.projectId||null;
    if(await allow({ownerId,projectId:legacyProjectId,action:"write"})!==true)return response(404,{error:{code:"ASSET_NOT_FOUND",message:"Asset not found or editor access required."}});
    const legacyKey=typeof idempotencyKey==="string"?idempotencyKey.trim().slice(0,180):"";
    if(legacyKey.length<8)return response(400,{error:{code:"IDEMPOTENCY_KEY_REQUIRED",message:"An idempotency key is required."}});
    const legacyType=body.operation==="proxy"?"media.proxy":"media.thumbnail";
    const legacySeconds=body.operation==="thumbnail"?Number(body.seconds??1):null;
    if(body.operation==="thumbnail"&&(!Number.isFinite(legacySeconds)||legacySeconds<0||legacySeconds>3600))return response(400,{error:{code:"MEDIA_JOB_OPTIONS_INVALID",message:"Thumbnail time must be between 0 and 3600 seconds."}});
    const legacyInput=body.operation==="proxy"?{sourceAssetId:legacyAsset.id,container:"mp4",videoCodec:"libx264",audioCodec:"aac",preset:"veryfast",proxyWidth:960,proxyCrf:28,proxyProfile:"timeline-preview-960p"}:{sourceAssetId:legacyAsset.id,seconds:legacySeconds};
    const legacyExisting=await request("jobs?select=id,owner_id,project_id,job_type,status,input,created_at,updated_at&owner_id=eq."+encodeURIComponent(ownerId)+"&idempotency_key=eq."+encodeURIComponent(legacyKey)+"&limit=1");
    if(Array.isArray(legacyExisting)&&legacyExisting[0]){
     const row=legacyExisting[0];
     if(row.job_type!==legacyType||stableJson(row.input)!==stableJson(legacyInput))return response(409,{error:{code:"IDEMPOTENCY_CONFLICT",message:"This idempotency key was used for a different media operation."}});
     return response(200,{job:row,idempotentReplay:true});
    }
    const legacyJobId=randomUUID();
    const legacyRows=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,created_at,updated_at",{method:"POST",body:{id:legacyJobId,owner_id:ownerId,project_id:legacyProjectId,job_type:legacyType,status:"queued",progress:0,input:legacyInput,idempotency_key:legacyKey}});
    if(!Array.isArray(legacyRows)||legacyRows.length!==1||legacyRows[0].id!==legacyJobId||legacyRows[0].owner_id!==ownerId||legacyRows[0].project_id!==(legacyProjectId||null)||legacyRows[0].job_type!==legacyType||legacyRows[0].status!=="queued")throw new Error("Cloud media preview job creation returned an invalid receipt.");
    await request("job_events",{method:"POST",body:{job_id:legacyJobId,owner_id:ownerId,event_type:"job.queued",event_data:{jobType:legacyType,sourceAssetId:legacyAsset.id,operation:body.operation}},prefer:"return=minimal"});
    return response(202,{job:legacyRows[0],idempotentReplay:false});
   }
   if(mediaJobMatch&&method==="POST"&&!mediaJobsEnabled)return response(503,{error:{code:"CLOUD_MEDIA_WORKER_DISABLED",message:"Cloud media processing is not enabled for this environment."}});
   if(mediaJobMatch&&safeId(mediaJobMatch[1])&&method==="POST"){
    const assetId=mediaJobMatch[1];
    let asset;
    try{asset=await service.assets.get({ownerId,assetId});}catch{return response(404,{error:{code:"ASSET_NOT_FOUND",message:"Private cloud asset not found."}});}
    if(!asset)return response(404,{error:{code:"ASSET_NOT_FOUND",message:"Private cloud asset not found."}});
    if(asset.projectId&&await allow({ownerId,projectId:asset.projectId,action:"write"})!==true)
     return response(403,{error:{code:"EDITOR_REQUIRED",message:"Owner or editor access is required to process this project asset."}});
    const jobType=String(body.jobType||"");
    const optionKeys={
     "media.probe":[],
     "media.thumbnail":["seconds"],
     "media.audio_extract":[],
     "media.audio-clean":["noiseFloor","targetLufs"],
     "media.audio-master":["targetLufs","targetLra","truePeakDbtp"],
     "media.audio_replace":["replacementAudioAssetId"],
     "media.denoise":["luma","chroma"],
     "media.color":["brightness","contrast","saturation"],
     "media.resize":["width","height","fit"],
     "media.interpolate":["fps"],
     "media.upscale":["width","height","fit","algorithm","sharpness"],
     "media.transcode":["container"],
     "media.proxy":[]
    };
    if(!Object.hasOwn(optionKeys,jobType))return response(400,{error:{code:"MEDIA_JOB_TYPE_INVALID",message:"Choose a supported cloud media operation."}});
    const mediaType=String(asset.mediaType||"");
    const compatible=jobType==="media.probe"?/^(image|video|audio)\//.test(mediaType):
     ["media.thumbnail","media.audio_extract","media.denoise","media.color","media.resize","media.interpolate","media.upscale","media.proxy"].includes(jobType)?mediaType.startsWith("video/"):
     jobType==="media.audio-master"?mediaType.startsWith("audio/"):
     jobType==="media.audio_replace"?mediaType.startsWith("video/"):
     jobType==="media.audio-clean"?mediaType.startsWith("audio/"):
     jobType==="media.ai-upscale"?mediaType.startsWith("image/"):
     jobType==="media.transcode"?(mediaType.startsWith("video/")||mediaType.startsWith("audio/")):false;
    if(!compatible)return response(415,{error:{code:"UNSUPPORTED_MEDIA_TYPE",message:"This media operation does not support the selected asset type."}});
    const options=body.options===undefined?{}:body.options;
    if(!options||typeof options!=="object"||Array.isArray(options))return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Media options must be a JSON object."}});
    const allowedOptions=new Set(optionKeys[jobType]);
    if(Object.keys(options).some(key=>!allowedOptions.has(key)))return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Media options contain unsupported fields for this operation."}});
    if(jobType==="media.audio_replace"){
     const replacementAudioAssetId=String(options.replacementAudioAssetId||"");
     if(!safeId(replacementAudioAssetId)||replacementAudioAssetId===asset.id)return response(400,{error:{code:"REPLACEMENT_AUDIO_REQUIRED",message:"Select a different private audio asset for soundtrack replacement."}});
     let replacementAudioAsset;
     try{replacementAudioAsset=await service.assets.get({ownerId,assetId:replacementAudioAssetId});}catch{return response(404,{error:{code:"REPLACEMENT_AUDIO_NOT_FOUND",message:"Private replacement audio asset not found."}});}
     if(!replacementAudioAsset||replacementAudioAsset.ownerId!==ownerId||
        (replacementAudioAsset.projectId||null)!==(asset.projectId||null)||
        !String(replacementAudioAsset.mediaType||"").startsWith("audio/")||
        !Number.isSafeInteger(replacementAudioAsset.size)||replacementAudioAsset.size<1||replacementAudioAsset.size>250*1024*1024||
        !/^[a-f0-9]{64}$/i.test(replacementAudioAsset.sha256||"")){
      return response(422,{error:{code:"REPLACEMENT_AUDIO_INVALID",message:"Replacement audio must be a verified private audio asset in the same project."}});
     }
    }
    const numericRanges={seconds:[0,3600],noiseFloor:[-80,0],targetLufs:[-30,-5],targetLra:[1,20],truePeakDbtp:[-9,-1],luma:[0,100],chroma:[0,100],brightness:[-1,1],contrast:[0,3],saturation:[0,3],fps:[1,120],sharpness:[0,2]};
    if(jobType==="media.audio-master"&&options.targetLufs!==undefined&&(!Number.isFinite(options.targetLufs)||options.targetLufs< -24||options.targetLufs> -12))return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Audio mastering integrated loudness must be between -24 and -12 LUFS."}});
    for(const [key,[minimum,maximum]] of Object.entries(numericRanges)){
     if(options[key]!==undefined&&(!Number.isFinite(options[key])||options[key]<minimum||options[key]>maximum))
      return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Media option "+key+" is outside its supported range."}});
    }
    for(const key of ["width","height"]){
     if(options[key]!==undefined&&(!Number.isInteger(options[key])||options[key]<1||options[key]>8192))
      return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Media dimensions must be integers from 1 to 8192."}});
    }
    if(options.fit!==undefined&&!["contain","cover","fill"].includes(String(options.fit)))
     return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Media fit must be contain, cover or fill."}});
    if(options.algorithm!==undefined&&!["lanczos","bicubic","bilinear","neighbor"].includes(String(options.algorithm)))
     return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Choose a supported resize algorithm."}});
    if(jobType==="media.transcode"&&options.container!==undefined&&!["mp4","webm","mov","mkv","mp3","wav"].includes(String(options.container).toLowerCase()))
     return response(400,{error:{code:"MEDIA_OPTIONS_INVALID",message:"Choose a supported transcode container."}});
    const key=typeof idempotencyKey==="string"?idempotencyKey.trim():"";
    if(key.length<8||key.length>180)return response(400,{error:{code:"IDEMPOTENCY_KEY_REQUIRED",message:"An idempotency key between 8 and 180 characters is required."}});
    const input={sourceAssetId:asset.id,...options};
    const existing=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,created_at,updated_at&idempotency_key=eq."+encodeURIComponent(key)+"&owner_id=eq."+encodeURIComponent(ownerId)+"&limit=1");
    if(Array.isArray(existing)&&existing[0]){
     const row=existing[0];
     if(row.job_type!==jobType||row.project_id!==(asset.projectId||null)||stableJson(row.input||{})!==stableJson(input))
      return response(409,{error:{code:"IDEMPOTENCY_CONFLICT",message:"This idempotency key belongs to a different media request."}});
     return response(200,{job:row,idempotentReplay:true});
    }
    const jobId=randomUUID();
    const rows=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,created_at,updated_at",{method:"POST",body:{id:jobId,owner_id:ownerId,project_id:asset.projectId||null,job_type:jobType,status:"queued",progress:0,input,idempotency_key:key}});
    if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==jobId||rows[0].owner_id!==ownerId||rows[0].project_id!==(asset.projectId||null)||rows[0].job_type!==jobType||rows[0].status!=="queued")
     throw new Error("Cloud media job creation returned an invalid receipt.");
    await request("job_events",{method:"POST",body:{job_id:jobId,owner_id:ownerId,event_type:"job.queued",event_data:{jobType,sourceAssetId:asset.id}},prefer:"return=minimal"});
    return response(202,{job:rows[0],idempotentReplay:false});
   }
const assetMatch=path.match(/^\/api\/cloud\/assets\/([0-9a-f-]+)$/i);
   if(assetMatch&&safeId(assetMatch[1])){
    if(method==="GET"){
     const signed=await service.assets.createSignedUrl({ownerId,assetId:assetMatch[1],expiresIn:3600});
     return response(200,{asset:signed.asset,url:signed.url,expiresIn:3600});
    }
    if(method==="DELETE"){
     const result=await service.assets.softDelete({ownerId,assetId:assetMatch[1]});
     return response(200,{asset:result});
    }
   }
   if(path==="/api/cloud/workflows/video/quote"&&method==="POST"){
    if(!body||typeof body!=="object"||Array.isArray(body))return response(400,{error:{code:"VIDEO_WORKFLOW_QUOTE_BODY_INVALID",message:"Video workflow quote must be a JSON object."}});
    const projectId=String(body.projectId||"");
    if(!safeId(projectId)||await allow({ownerId,projectId,action:"write"})!==true)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}});
    const quoteProject=await service.projects.get({ownerId,projectId});
    if(!quoteProject)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
    if(quoteProject.ownerId!==ownerId)return response(403,{error:{code:"VIDEO_WORKFLOW_PROJECT_OWNER_REQUIRED",message:"The project owner must create and approve paid video workflow quotes. Editors can prepare the workflow, but cannot authorize project spending."}});
    try{
     const requestId=String(body.requestId||"");
     const quoteNode=await prepareSeedanceDraftEnhancementNode(body.node,ownerId,projectId);
     const workflowRequest=createVideoWorkflowCloudRequest({node:quoteNode,values:body.values||{},projectId,requestId});
     if(workflowRequest.provider==="runway"&&isDisabledDirectRunwayWorkflowModel(workflowRequest.model))return response(422,{error:{code:"VIDEO_WORKFLOW_MODEL_DISABLED",message:"This model is not approved for governed cloud execution. Choose a released model; no quote, reservation or provider task was created."}});
     const directRunway=workflowRequest.provider==="runway"&&DIRECT_RUNWAY_WORKFLOW_MODELS.has(workflowRequest.model);
     const quoteAdapter=workflowRequest.provider==="luma"?lumaWorkflowAdapter:directRunway?null:workflowRouterAdapter;
     if(!quoteAdapter&&!directRunway)return response(503,{error:{code:"VIDEO_WORKFLOW_QUOTE_UNAVAILABLE",message:"The selected provider's governed quote adapter is not configured. Paid execution remains disabled."}});
     if(workflowRequest.provider==="luma"&&!await validateLumaFrameAssets(ownerId,projectId,workflowRequest.input))
      return response(422,{error:{code:"LUMA_WORKFLOW_FRAME_ASSET_INVALID",message:"Luma frame inputs must be verified private image assets in this exact project."}});
     if(directRunway&&!await validateDirectRunwayFrameAsset(service.assets,ownerId,projectId,workflowRequest.input.startFrameAssetId))
      return response(422,{error:{code:"RUNWAY_WORKFLOW_FRAME_ASSET_INVALID",message:"Seedance and Kling first frames must be verified private image assets in this exact project."}});
     let sourceMetadata=null;
     const metadataSourceAssetId=workflowRequest.input.sourceVideoAssetId||workflowRequest.input.sourceDraftVideoAssetId;
     if(metadataSourceAssetId){
      if(typeof sourceResolver?.resolveMetadata!=="function")return response(503,{error:{code:"VIDEO_SOURCE_METADATA_UNAVAILABLE",message:"Video source quotes require a server-side private source metadata probe."}});
      sourceMetadata=await sourceResolver.resolveMetadata({ownerId,projectId,assetId:metadataSourceAssetId});
      if(!sourceMetadata||sourceMetadata.ownerId!==ownerId||sourceMetadata.projectId!==projectId||sourceMetadata.assetId!==metadataSourceAssetId||
         !String(sourceMetadata.mediaType||"").startsWith("video/")||!Number.isFinite(sourceMetadata.durationSeconds)||
         sourceMetadata.durationSeconds<2||sourceMetadata.durationSeconds>30){
       return response(422,{error:{code:"VIDEO_SOURCE_METADATA_INVALID",message:"The source video must be a verified project asset between 2 and 30 seconds."}});
      }
      if(!directRunway&&Math.ceil(sourceMetadata.durationSeconds)!==workflowRequest.input.durationSeconds){
       return response(422,{error:{code:"VIDEO_SOURCE_METADATA_MISMATCH",message:"Video-to-video duration must match the server-probed source duration rounded up to whole seconds."}});
      }
      if(workflowRequest.model==="seedance2_5"&&(!Number.isSafeInteger(sourceMetadata.width)||!Number.isSafeInteger(sourceMetadata.height)||Math.min(sourceMetadata.width,sourceMetadata.height)<480)){
       return response(422,{error:{code:"VIDEO_SOURCE_METADATA_INVALID",message:"Seedance 2.5 source video must be at least 480p."}});
      }
      if(workflowRequest.model==="gemini_omni_flash_1.2"){
       const mode=workflowRequest.input.mode||"reference";
       const maxSourceSeconds=mode==="extend"?30:10;
       if(!["reference","extend","edit"].includes(mode)||!Number.isFinite(sourceMetadata.durationSeconds)||sourceMetadata.durationSeconds<=0||
          sourceMetadata.durationSeconds>maxSourceSeconds||mode==="edit"&&sourceMetadata.durationSeconds>=10){
        return response(422,{error:{code:"VIDEO_SOURCE_METADATA_INVALID",message:"Gemini Omni 1.2 reference sources must be at most 10 seconds, edit sources must be under 10 seconds, and extend sources must be at most 30 seconds."}});
       }
      }
      if(["kling_4","kling_4_flash"].includes(workflowRequest.model)){
       const aspect=sourceMetadata.width/sourceMetadata.height;
       const maxSourceSeconds=workflowRequest.model==="kling_4_flash"?21:30;
       if(sourceMetadata.durationSeconds<3||sourceMetadata.durationSeconds>maxSourceSeconds||
          !Number.isSafeInteger(sourceMetadata.width)||!Number.isSafeInteger(sourceMetadata.height)||Math.min(sourceMetadata.width,sourceMetadata.height)<700||
          !Number.isFinite(sourceMetadata.frameRate)||sourceMetadata.frameRate<24||sourceMetadata.frameRate>60||
          aspect<0.4||aspect>2.5){
        return response(422,{error:{code:"VIDEO_SOURCE_METADATA_INVALID",message:"Kling source video must meet its model-specific duration, 700px, 24–60 fps and aspect-ratio requirements."}});
       }
      }
     }
     let estimate;
     if(directRunway){
      const input=workflowRequest.input;
      const priced=estimateVideoGenerationCost({
       provider:"runway",model:workflowRequest.model,operation:workflowRequest.operation,
       durationSeconds:workflowRequest.operation==="video-to-video"&&(
        workflowRequest.model==="kling_4"||
        ["seedance2_5","gemini_omni_flash_1.2"].includes(workflowRequest.model)&&input.mode==="edit"
       )?Math.ceil(sourceMetadata.durationSeconds):input.durationSeconds,outputFormat:"mp4",resolution:input.resolution,
       audio:input.audio,inputVideoSeconds:sourceMetadata?.durationSeconds||0,
       hasStartFrame:Boolean(input.startFrameAssetId),
       inputType:input.sourceVideoAssetId||input.sourceDraftVideoAssetId?"video":input.startFrameAssetId?"image":"text"
      });
      estimate={provider:"runway",model:workflowRequest.model,estimatedCredits:Math.ceil(priced.credits),
       estimatedUsd:Number((Math.ceil(priced.credits)*0.01).toFixed(6)),currency:priced.currency,billable:false,
       pricingSource:"runway_direct_model_list_price",pricingUrl:"https://docs.dev.runwayml.com/guides/pricing/"};
     }else{
      const prepared=await quoteAdapter.prepareInput(workflowRequest.input,{job:{owner_id:ownerId,project_id:projectId},sourceMetadata});
      estimate=await quoteAdapter.preflight(prepared,{sourceMetadata});
     }
     if(!estimate||estimate.billable!==false||estimate.currency!=="USD"||
        !Number.isFinite(estimate.estimatedUsd)||estimate.estimatedUsd<=0||
        !Number.isSafeInteger(estimate.estimatedCredits)||estimate.estimatedCredits<=0||
        typeof estimate.model!=="string"||!estimate.model.trim()||
        typeof estimate.provider!=="string"||!estimate.provider.trim()){
      return response(503,{error:{code:"VIDEO_WORKFLOW_QUOTE_INVALID",message:"The provider dry-run did not return a verifiable non-billable quote."}});
     }
     // Provider credits are not customer credits. Convert the verified provider
     // cost through the same server-owned margin/fee policy used by staging.
     if(typeof quoteCustomerCredits!=="function"){
      return response(503,{error:{code:"CUSTOMER_CREDIT_PRICING_UNCONFIGURED",message:"Customer credit pricing is not configured; no paid workflow quote can be issued."}});
     }
     const providerCostMicros=Math.round(estimate.estimatedUsd*1000000);
     if(!Number.isSafeInteger(providerCostMicros)||providerCostMicros<1||
        Math.abs(estimate.estimatedUsd*1000000-providerCostMicros)>0.0001){
      return response(503,{error:{code:"CUSTOMER_CREDIT_COST_INVALID",message:"Provider cost could not be normalized to safe USD micro-units."}});
     }
     let estimatedCustomerCredits;
     try{
      estimatedCustomerCredits=quoteCustomerCredits({currency:"USD",amountMicros:providerCostMicros});
     }catch{
      return response(503,{error:{code:"CUSTOMER_CREDIT_QUOTE_UNAVAILABLE",message:"The server could not calculate a safe customer credit quote."}});
     }
     if(!Number.isSafeInteger(estimatedCustomerCredits)||estimatedCustomerCredits<1||estimatedCustomerCredits>100000000){
      return response(503,{error:{code:"CUSTOMER_CREDIT_QUOTE_INVALID",message:"The server returned an invalid customer credit quote."}});
     }
     let creditAvailability={status:"unavailable",requiredCredits:estimatedCustomerCredits,
      availableCredits:null,reservedCredits:null,ledgerBalance:null,fundingSource:null,poolStatus:null,
      canCoverQuote:null};
     try{
      const balanceRows=await request("rpc/get_generation_credit_balance_for_project",{method:"POST",body:{
       p_owner_id:ownerId,p_project_id:projectId
      }});
      const balance=Array.isArray(balanceRows)?balanceRows[0]:null;
      const ledgerBalance=Number(balance?.ledger_balance);
      const reservedCredits=Number(balance?.reserved_credits);
      const availableCredits=Number(balance?.available_credits);
      const fundingSource=String(balance?.funding_source||"");
      const poolStatus=String(balance?.pool_status||"");
      if(balance&&[ledgerBalance,reservedCredits,availableCredits].every(Number.isSafeInteger)&&
         ledgerBalance>=0&&reservedCredits>=0&&availableCredits>=0&&
         ledgerBalance===reservedCredits+availableCredits&&
         ["personal","project_pool"].includes(fundingSource)&&
         ["active","suspended"].includes(poolStatus)){
       const status=poolStatus!=="active"?"suspended":
        availableCredits>=estimatedCustomerCredits?"sufficient":"insufficient";
       creditAvailability={status,requiredCredits:estimatedCustomerCredits,
        availableCredits,reservedCredits,ledgerBalance,fundingSource,poolStatus,
        canCoverQuote:status==="sufficient"};
      }
     }catch{
      // Keep the quote visible when the advisory read is unavailable. The
      // approval RPC remains the authoritative balance and reservation gate.
     }
     const quoteId=randomUUID();
     const expiresAt=new Date(Date.now()+5*60*1000).toISOString();
     const quoteRecord=await request("rpc/record_video_workflow_quote_with_customer_credits",{method:"POST",body:{
      p_quote_id:quoteId,p_owner_id:ownerId,p_project_id:projectId,
      p_request_id:workflowRequest.requestId,p_request_hash:workflowRequest.requestHash,
      p_provider:workflowRequest.provider,p_model:workflowRequest.model,p_operation:workflowRequest.operation,
      p_routed_provider:estimate.provider,p_routed_model:estimate.model,
      p_estimated_credits:estimate.estimatedCredits,p_estimated_customer_credits:estimatedCustomerCredits,p_estimated_amount:estimate.estimatedUsd,
      p_currency:estimate.currency,p_config_id:String(estimate.configId||(directRunway?directRunwayConfigId(workflowRequest.model):"")),
      p_pricing_source:String(estimate.pricingSource||"runway_model_router_dry_run"),p_expires_at:expiresAt
     }});
     if(quoteRecord!==quoteId)throw Object.assign(new Error("The non-billable workflow quote could not be durably recorded."),{code:"VIDEO_WORKFLOW_QUOTE_PERSISTENCE_FAILED"});
     return response(200,{quote:{
      id:quoteId,projectId,requestId:workflowRequest.requestId,
      requestHash:workflowRequest.requestHash,provider:workflowRequest.provider,
      model:workflowRequest.model,operation:workflowRequest.operation,
      routedProvider:estimate.provider,routedModel:estimate.model,
      estimatedCredits:estimate.estimatedCredits,estimatedProviderCredits:estimate.estimatedCredits,estimatedCustomerCredits,estimatedAmount:estimate.estimatedUsd,
      currency:estimate.currency,configId:estimate.configId||(directRunway?directRunwayConfigId(workflowRequest.model):null),
      pricingSource:String(estimate.pricingSource||"runway_model_router_dry_run"),pricingUrl:estimate.pricingUrl||null,billable:false,
      requiresExplicitApproval:true,paidExecutionEnabled:workflowProviderLaunchConfigured(env,workflowRequest),
      creditAvailability,
      expiresAt
     }});
    }catch(error){
     const code=String(error?.code||"VIDEO_WORKFLOW_QUOTE_FAILED");
     const status=code.includes("UNSUPPORTED")||code.includes("INVALID")||code.includes("MISMATCH")||code.includes("REQUIRED")?422:503;
     return response(status,{error:{code,message:String(error?.message||"Video workflow quote failed.").slice(0,300)}});
    }
   }
   if(path==="/api/cloud/workflows/video/approve"&&method==="POST"){
    if(!body||typeof body!=="object"||Array.isArray(body))return response(400,{error:{code:"VIDEO_WORKFLOW_APPROVAL_BODY_INVALID",message:"Video workflow approval must be a JSON object."}});
    if(body.confirmed!==true)return response(403,{error:{code:"VIDEO_WORKFLOW_APPROVAL_CONFIRMATION_REQUIRED",message:"Explicit confirmation is required before approving and queueing video generation."}});
    const projectId=String(body.projectId||""),quoteId=String(body.quoteId||""),requestId=String(body.requestId||"");
    if(!safeId(projectId)||!safeId(quoteId)||await allow({ownerId,projectId,action:"write"})!==true)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}});
    const approvalProject=await service.projects.get({ownerId,projectId});
    if(!approvalProject)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
    if(approvalProject.ownerId!==ownerId)return response(403,{error:{code:"VIDEO_WORKFLOW_PROJECT_OWNER_REQUIRED",message:"Only the project owner can authorize this paid video workflow. No budget reservation or job was created."}});
    const approvedMaxAmount=body.approvedMaxAmount;
    if(typeof approvedMaxAmount!=="number"||!Number.isFinite(approvedMaxAmount)||approvedMaxAmount<=0||approvedMaxAmount>1000000||
       Math.abs(approvedMaxAmount*1000000-Math.round(approvedMaxAmount*1000000))>0.0001){
     return response(400,{error:{code:"VIDEO_WORKFLOW_APPROVED_AMOUNT_INVALID",message:"Provide a positive USD approval ceiling with at most six decimal places."}});
    }
    const approvalNote=typeof body.approvalNote==="string"?body.approvalNote.trim():"Approved by project editor in Video Studio";
    if(!approvalNote||approvalNote.length>1000)return response(400,{error:{code:"VIDEO_WORKFLOW_APPROVAL_NOTE_INVALID",message:"Approval note must contain 1 to 1,000 characters."}});
    try{
     const approvalNode=await prepareSeedanceDraftEnhancementNode(body.node,ownerId,projectId);
     const workflowRequest=createVideoWorkflowCloudRequest({node:approvalNode,values:body.values||{},projectId,requestId});
     if(workflowRequest.provider==="runway"&&isDisabledDirectRunwayWorkflowModel(workflowRequest.model))return response(422,{error:{code:"VIDEO_WORKFLOW_MODEL_DISABLED",message:"This model is not approved for governed cloud execution. No budget reservation or provider task was created."}});
     const isLuma=workflowRequest.provider==="luma";
     const directRunway=workflowRequest.provider==="runway"&&DIRECT_RUNWAY_WORKFLOW_MODELS.has(workflowRequest.model);
     const configId=isLuma?"luma-ray32":directRunway?directRunwayConfigId(workflowRequest.model):String(env.RUNWAY_VIDEO_ROUTER_CONFIG||"");
     const quoteAdapter=isLuma?lumaWorkflowAdapter:directRunway?null:workflowRouterAdapter;
     const remoteReady=isLuma?lumaLaunchConfigured(env):directRunway?directRunwayLaunchConfigured(env,workflowRequest.model):runwayRouterLaunchConfigured(env);
      env.RUNWAY_MODEL_ROUTER_ENABLED==="true"&&env.CLOUD_VIDEO_WORKER_ENABLED==="true"&&
      env.RUNWAY_VIDEO_ALLOW_REMOTE==="true"&&env.VIDEO_GATEWAY_ENABLED==="true"&&
      env.VIDEO_GATEWAY_ALLOW_REMOTE==="true"&&/^[a-z][a-z0-9_-]{0,63}$/.test(configId)&&
      Boolean(env.RUNWAY_API_KEY||env.RUNWAYML_API_SECRET);
     if((!quoteAdapter&&!directRunway)||!remoteReady)return response(503,{error:{code:"VIDEO_WORKFLOW_CLOUD_EXECUTION_DISABLED",message:"The selected provider's worker, remote-execution, private-file and gateway release gates are not all configured."}});
     if(directRunway&&!await validateDirectRunwayFrameAsset(service.assets,ownerId,projectId,workflowRequest.input.startFrameAssetId))
      return response(422,{error:{code:"RUNWAY_WORKFLOW_FRAME_ASSET_INVALID",message:"The first frame must remain a verified private image asset in this exact project."}});
     if(isLuma&&!await validateLumaFrameAssets(ownerId,projectId,workflowRequest.input))
      return response(422,{error:{code:"LUMA_WORKFLOW_FRAME_ASSET_INVALID",message:"Luma frame inputs must remain verified private image assets in this exact project."}});
     const approvalMetadataSourceId=workflowRequest.input.sourceVideoAssetId||workflowRequest.input.sourceDraftVideoAssetId;
     if(approvalMetadataSourceId){
      if(typeof sourceResolver?.resolveMetadata!=="function")return response(503,{error:{code:"VIDEO_SOURCE_METADATA_UNAVAILABLE",message:"Video source approval requires a private server-side source metadata probe."}});
      const metadata=await sourceResolver.resolveMetadata({ownerId,projectId,assetId:approvalMetadataSourceId});
      if(!metadata||metadata.ownerId!==ownerId||metadata.projectId!==projectId||metadata.assetId!==approvalMetadataSourceId||
         !String(metadata.mediaType||"").startsWith("video/")||!Number.isFinite(metadata.durationSeconds)||
         metadata.durationSeconds<2||metadata.durationSeconds>30){
       return response(422,{error:{code:"VIDEO_SOURCE_METADATA_INVALID",message:"The source video must remain a verified project asset between 2 and 30 seconds."}});
      }
      if(workflowRequest.model==="gemini_omni_flash_1.2"){
       const mode=workflowRequest.input.mode||"reference";
       const maxSourceSeconds=mode==="extend"?30:10;
       if(!["reference","extend","edit"].includes(mode)||!Number.isFinite(metadata.durationSeconds)||metadata.durationSeconds<=0||
          metadata.durationSeconds>maxSourceSeconds||mode==="edit"&&metadata.durationSeconds>=10){
        return response(422,{error:{code:"VIDEO_SOURCE_METADATA_INVALID",message:"Gemini Omni 1.2 reference sources must be at most 10 seconds, edit sources must be under 10 seconds, and extend sources must be at most 30 seconds."}});
       }
      }
      if(!directRunway&&Math.ceil(metadata.durationSeconds)!==workflowRequest.input.durationSeconds){
       return response(422,{error:{code:"VIDEO_SOURCE_METADATA_MISMATCH",message:"Video-to-video duration must match the current server-probed source duration."}});
      }
     }
     const prepared=quoteAdapter?await quoteAdapter.prepareInput(workflowRequest.input,{job:{owner_id:ownerId,project_id:projectId}}):workflowRequest.input;
     if(!prepared||typeof prepared!=="object"||Array.isArray(prepared))return response(503,{error:{code:"VIDEO_INPUT_ASSET_RESOLUTION_FAILED",message:"Private workflow inputs could not be revalidated for approval."}});
     const input={...workflowRequest.input,workflowQuoteId:quoteId,workflowRequestId:requestId,approvedMaxAmount};
     if(typeof workflowNodeDispatch==="function"&&workflowNodeDispatchEnabled()===true){
      const storedQuotes=await request("video_workflow_quotes?select=id,owner_id,project_id,request_id,request_hash,provider,model,operation,routed_provider,routed_model,estimated_credits,estimated_customer_credits,estimated_amount,currency,config_id,pricing_source,state,expires_at&id=eq."+encodeURIComponent(quoteId)+"&owner_id=eq."+encodeURIComponent(ownerId)+"&project_id=eq."+encodeURIComponent(projectId)+"&limit=1");
      const storedQuote=Array.isArray(storedQuotes)?storedQuotes[0]:null;
      if(!storedQuote||storedQuote.id!==quoteId||storedQuote.owner_id!==ownerId||storedQuote.project_id!==projectId||
         storedQuote.request_id!==requestId||storedQuote.request_hash!==workflowRequest.requestHash||
         storedQuote.provider!==workflowRequest.provider||storedQuote.model!==workflowRequest.model||
         storedQuote.operation!==workflowRequest.operation||storedQuote.currency!=="USD"||
         storedQuote.config_id!==configId||storedQuote.pricing_source!=="runway_model_router_dry_run"||
         storedQuote.routed_provider!=="runway"||
         typeof storedQuote.routed_model!=="string"||!storedQuote.routed_model.trim()||
         !Number.isSafeInteger(Number(storedQuote.estimated_credits))||Number(storedQuote.estimated_credits)<1||
         !Number.isSafeInteger(Number(storedQuote.estimated_customer_credits))||Number(storedQuote.estimated_customer_credits)<1||
         !Number.isFinite(Number(storedQuote.estimated_amount))||Number(storedQuote.estimated_amount)<=0||
         !["quoted","consumed"].includes(String(storedQuote.state||""))){
       return response(409,{error:{code:"VIDEO_WORKFLOW_QUOTE_MISMATCH",message:"The stored quote no longer matches this exact owner, project, model, operation and request. Request a fresh quote."}});
      }
      const alreadyConsumed=storedQuote.state==="consumed";
      // The Neon approval repository checks expiry against its durable
      // idempotency record: expired first-time approvals fail, while a retry
      // of an approval already registered before expiry returns the same job.
      const neonResult=await workflowNodeDispatch({
       quoteId,ownerId,projectId,requestId,requestHash:workflowRequest.requestHash,
       provider:workflowRequest.provider,model:workflowRequest.model,operation:workflowRequest.operation,
       input:workflowRequest.input,estimatedAmount:Number(storedQuote.estimated_amount),
       approvedMaxAmount,expiresAt:storedQuote.expires_at,
       estimatedCredits:Number(storedQuote.estimated_credits),estimatedCustomerCredits:Number(storedQuote.estimated_customer_credits),
       routedProvider:storedQuote.routed_provider,routedModel:storedQuote.routed_model,
       quoteState:storedQuote.state,approvalNote
      });
      if(neonResult){
       if(neonResult.status>=200&&neonResult.status<300&&!alreadyConsumed){
        try{await request("video_workflow_quotes?id=eq."+encodeURIComponent(quoteId)+"&state=eq.quoted",{method:"PATCH",body:{state:"consumed"}});}catch{}
       }
       return response(neonResult.status,neonResult.body);
      }
     }
     const rows=await request("rpc/approve_and_enqueue_video_workflow",{method:"POST",body:{
      p_quote_id:quoteId,p_approval_id:randomUUID(),p_owner_id:ownerId,p_project_id:projectId,
      p_request_hash:workflowRequest.requestHash,p_config_id:configId,p_idempotency_key:requestId,
      p_input:input,p_approved_max_amount:approvedMaxAmount,p_approval_note:approvalNote
     }});
     if(!Array.isArray(rows)||rows.length!==1||!safeId(rows[0]?.job_id)||!safeId(rows[0]?.budget_reservation_id)||!safeId(rows[0]?.approval_id)){
      throw Object.assign(new Error("The durable workflow approval RPC returned an invalid job and reservation receipt."),{code:"VIDEO_WORKFLOW_APPROVAL_RECEIPT_INVALID"});
     }
     const replay=rows[0].idempotent_replay===true;
     return response(replay?200:202,{job:{id:rows[0].job_id,status:rows[0].job_status},approval:{id:rows[0].approval_id,approvedMaxAmount,currency:"USD"},budgetReservationId:rows[0].budget_reservation_id,idempotentReplay:replay});
    }catch(error){
     const code=String(error?.code||"VIDEO_WORKFLOW_APPROVAL_FAILED");
     const status=code.includes("INVALID")||code.includes("MISMATCH")||code.includes("REQUIRED")?422:503;
     return response(status,{error:{code,message:String(error?.message||"Video workflow approval could not be recorded. No provider task was submitted.").slice(0,300)}});
    }
   }
   
   if(path==="/api/cloud/transformations/readiness"&&method==="GET"){
    const projectId=String(query.projectId||"");
    if(!safeId(projectId))return response(400,{error:{code:"INVALID_PROJECT_ID",message:"Choose a valid project."}});
    if(await allow({ownerId,projectId,action:"read"})!==true)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
    const evidence=await transformationReadiness({ownerId,projectId});
    return response(200,{readiness:buildTransformationReadinessReport(evidence)});
   }
   const transformationOps=new Set(["vehicle_replace","wardrobe_replace","object_replace","background_replace","person_replace","style_transfer","object_remove","relight"]);
   const preservationOptions=new Set(["camera_motion","timing","composition","source_audio","subject_identity","pose","lighting","background"]);
   const mapTransformation=row=>{
    const input=row.input||{},approval=row.estimated_cost||{};
    return {id:row.id,projectId:row.project_id,sourceAssetId:input.sourceAssetId,operation:input.operation,prompt:input.prompt,durationSeconds:input.durationSeconds,referenceAssetIds:input.referenceAssetIds||[],preservation:input.preservation||[],status:row.status==="cancelled"?"cancelled":row.status==="draft"?"draft":row.approved_at?"approved":row.status,rightsConfirmed:input.rightsConfirmed===true,subjectConsentConfirmed:input.subjectConsentConfirmed===true,approval:row.approved_at?{id:approval.approvalId,estimatedCostMicros:approval.estimatedCostMicros,approvedBudgetMicros:approval.approvedBudgetMicros,currency:approval.currency,adapterId:approval.adapterId,capability:approval.capability,approvedAt:row.approved_at}:null,createdAt:row.created_at,updatedAt:row.updated_at};
   };
   if(path==="/api/cloud/transformations"&&method==="GET"){
    const projectId=String(query.projectId||"");
    if(!safeId(projectId))return response(400,{error:{code:"INVALID_PROJECT_ID",message:"Choose a valid project."}});
    if(await allow({ownerId,projectId,action:"read"})!==true)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
    const rows=await request("jobs?select=id,owner_id,project_id,job_type,status,input,estimated_cost,approved_by,approved_at,created_at,updated_at&project_id=eq."+encodeURIComponent(projectId)+"&job_type=eq.video.transform.plan&order=created_at.desc&limit=100");
    return response(200,{plans:(Array.isArray(rows)?rows:[]).filter(row=>row.owner_id===ownerId||row.project_id===projectId).map(mapTransformation)});
   }
   if(path==="/api/cloud/transformations"&&method==="POST"){
    if(!body||typeof body!=="object"||Array.isArray(body))return response(400,{error:{code:"TRANSFORMATION_BODY_INVALID",message:"Transformation request must be a JSON object."}});
    const allowedFields=new Set(["projectId","sourceAssetId","operation","prompt","durationSeconds","referenceAssetIds","preservation","rightsConfirmed","subjectConsentConfirmed"]);
    if(Object.keys(body).some(field=>!allowedFields.has(field)))return response(400,{error:{code:"TRANSFORMATION_FIELD_UNSUPPORTED",message:"Transformation request contains an unsupported field."}});
    if(typeof body.projectId!=="string"||typeof body.sourceAssetId!=="string"||typeof body.operation!=="string")return response(400,{error:{code:"TRANSFORMATION_INPUT_INVALID",message:"Project, source asset and operation values must be strings."}});
    const projectId=body.projectId.trim(),sourceAssetId=body.sourceAssetId.trim(),operation=body.operation.trim();
    if(!safeId(projectId)||!safeId(sourceAssetId)||await allow({ownerId,projectId,action:"write"})!==true)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}});
    if(!transformationOps.has(operation))return response(400,{error:{code:"TRANSFORMATION_OPERATION_INVALID",message:"Choose a supported transformation."}});
    const prompt=typeof body.prompt==="string"?body.prompt.trim():"";
    const duration=body.durationSeconds;
    if(prompt.length<8||prompt.length>8000||!Number.isInteger(duration)||duration<1||duration>30)return response(400,{error:{code:"TRANSFORMATION_INPUT_INVALID",message:"Provide an edit prompt of 8–8000 characters and a duration from 1 to 30 seconds."}});
    if(body.rightsConfirmed!==true)return response(403,{error:{code:"MEDIA_RIGHTS_REQUIRED",message:"Confirm rights to use the source and reference media."}});
    if(operation==="person_replace"&&body.subjectConsentConfirmed!==true)return response(403,{error:{code:"SUBJECT_CONSENT_REQUIRED",message:"Explicit subject consent is required for person replacement."}});
    const source=await service.assets.get({ownerId,assetId:sourceAssetId});
    if(source.projectId!==projectId||!source.mediaType.startsWith("video/"))return response(422,{error:{code:"SOURCE_VIDEO_INVALID",message:"Source video must be an asset in this project."}});
    if(body.referenceAssetIds!==undefined&&(!Array.isArray(body.referenceAssetIds)||body.referenceAssetIds.some(id=>typeof id!=="string"||!id.trim()||id.length>80)))return response(400,{error:{code:"REFERENCE_ASSET_INVALID",message:"Reference asset IDs must be non-empty strings of at most 80 characters."}});
    const refs=body.referenceAssetIds===undefined?[]:body.referenceAssetIds.map(id=>id.trim());
    if(refs.length>4)return response(400,{error:{code:"REFERENCE_LIMIT_EXCEEDED",message:"Use no more than four reference images."}});
    if(new Set(refs).size!==refs.length)return response(400,{error:{code:"REFERENCE_ASSET_INVALID",message:"Reference asset IDs cannot contain duplicates."}});
    for(const id of refs){const asset=await service.assets.get({ownerId,assetId:id});if(asset.projectId!==projectId||!asset.mediaType.startsWith("image/"))return response(422,{error:{code:"REFERENCE_ASSET_INVALID",message:"Every reference must be a project image asset."}});}
    if(body.preservation!==undefined&&(!Array.isArray(body.preservation)||body.preservation.length>10||body.preservation.some(value=>typeof value!=="string"||!preservationOptions.has(value))))return response(400,{error:{code:"TRANSFORMATION_PRESERVATION_INVALID",message:"Preservation options contain an unsupported or invalid value."}});
    const preservation=body.preservation===undefined?[]:[...body.preservation];
    if(new Set(preservation).size!==preservation.length)return response(400,{error:{code:"TRANSFORMATION_PRESERVATION_INVALID",message:"Preservation options cannot contain duplicates."}});
    const key=typeof idempotencyKey==="string"?idempotencyKey.trim():"";
    if(key.length<8||key.length>180)return response(400,{error:{code:"IDEMPOTENCY_KEY_REQUIRED",message:"An idempotency key of 8 to 180 characters is required."}});
    const input={projectId,sourceAssetId,operation,prompt,durationSeconds:duration,referenceAssetIds:refs,preservation,rightsConfirmed:true,subjectConsentConfirmed:body.subjectConsentConfirmed===true};
    const existing=await request("jobs?select=id,owner_id,project_id,job_type,status,input,estimated_cost,approved_by,approved_at,created_at,updated_at&owner_id=eq."+encodeURIComponent(ownerId)+"&idempotency_key=eq."+encodeURIComponent(key)+"&limit=1");
    if(Array.isArray(existing)&&existing[0]){
     const row=existing[0];
     if(row.job_type!=="video.transform.plan"||stableJson(row.input)!==stableJson(input))return response(409,{error:{code:"IDEMPOTENCY_CONFLICT",message:"This idempotency key was used for a different transformation."}});
     return response(200,{plan:mapTransformation(row),idempotentReplay:true});
    }
    const id=randomUUID(),rows=await request("jobs?select=id,owner_id,project_id,job_type,status,input,estimated_cost,approved_by,approved_at,created_at,updated_at",{method:"POST",body:{id,owner_id:ownerId,project_id:projectId,job_type:"video.transform.plan",status:"draft",progress:0,input,idempotency_key:key}});
    if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==id||rows[0].owner_id!==ownerId||rows[0].project_id!==projectId||rows[0].status!=="draft")throw new Error("Cloud transformation draft creation returned an invalid receipt.");
    await request("job_events",{method:"POST",body:{job_id:id,owner_id:ownerId,event_type:"transformation.draft_created",event_data:{operation,sourceAssetId}}});
    return response(201,{plan:mapTransformation(rows[0]),idempotentReplay:false});
   }
   const cloudTransformationMatch=path.match(/^\/api\/cloud\/transformations\/([0-9a-f-]+)(?:\/(approve|submit|cancel))?$/i);
   if(cloudTransformationMatch&&safeId(cloudTransformationMatch[1])){
    const rows=await request("jobs?select=id,owner_id,project_id,job_type,status,input,estimated_cost,approved_by,approved_at,created_at,updated_at&id=eq."+encodeURIComponent(cloudTransformationMatch[1])+"&job_type=eq.video.transform.plan&limit=1");
    const row=Array.isArray(rows)?rows[0]:null;
    if(!row||await allow({ownerId,projectId:row.project_id,action:"read"})!==true)return response(404,{error:{code:"TRANSFORMATION_NOT_FOUND",message:"Transformation plan not found."}});
    if(!cloudTransformationMatch[2]&&method==="GET")return response(200,{plan:mapTransformation(row)});
    if(cloudTransformationMatch[2]==="approve"&&method==="POST"){
     if(await allow({ownerId,projectId:row.project_id,action:"write"})!==true)return response(403,{error:{code:"EDITOR_REQUIRED",message:"Owner or editor access is required."}});
     if(row.status!=="draft"||row.approved_at)return response(409,{error:{code:"TRANSFORMATION_STATE_CONFLICT",message:"Only an unapproved draft can be approved."}});
     const estimate=body?.estimatedCostMicros,budget=body?.approvedBudgetMicros,currency=String(body?.currency||"").toUpperCase(),adapterId=String(body?.adapterId||"").trim(),capability=String(body?.capability||"").trim();
     if(!Number.isSafeInteger(estimate)||estimate<0||!Number.isSafeInteger(budget)||budget<estimate||! /^[A-Z]{3}$/.test(currency)||!adapterId||!capability)return response(400,{error:{code:"TRANSFORMATION_BUDGET_INVALID",message:"Provide a known estimate, a covering budget, currency, adapter and capability."}});
     const approval={approvalId:randomUUID(),estimatedCostMicros:estimate,approvedBudgetMicros:budget,currency,adapterId,capability};
     const updated=await request("jobs?id=eq."+encodeURIComponent(row.id)+"&status=eq.draft&approved_at=is.null",{method:"PATCH",body:{status:"awaiting_approval",estimated_cost:approval,approved_by:ownerId,approved_at:new Date().toISOString(),updated_at:new Date().toISOString()}});
     if(!Array.isArray(updated)||updated.length!==1)return response(409,{error:{code:"TRANSFORMATION_STATE_CONFLICT",message:"Transformation plan changed while approval was recorded."}});
     await request("job_events",{method:"POST",body:{job_id:row.id,owner_id:row.owner_id,event_type:"transformation.approved",event_data:{approvalId:approval.approvalId,estimatedCostMicros:estimate,currency}}});
     return response(200,{plan:mapTransformation(updated[0])});
    }
    if(cloudTransformationMatch[2]==="cancel"&&method==="POST"){
     if(await allow({ownerId,projectId:row.project_id,action:"write"})!==true)return response(403,{error:{code:"EDITOR_REQUIRED",message:"Owner or editor access is required."}});
     if(row.status==="cancelled")return response(200,{plan:mapTransformation(row),idempotentReplay:true});
     if(!["draft","awaiting_approval"].includes(row.status))return response(409,{error:{code:"TRANSFORMATION_STATE_CONFLICT",message:"Only an unsubmitted draft or approved plan can be cancelled. Active work requires worker-aware cancellation."}});
     const updated=await request("jobs?id=eq."+encodeURIComponent(row.id)+"&status=eq."+encodeURIComponent(row.status),{method:"PATCH",prefer:"return=representation",body:{status:"cancelled",updated_at:new Date().toISOString(),error:{code:"TRANSFORMATION_CANCELLED",message:"Transformation plan was cancelled before provider submission."}}});
     if(!Array.isArray(updated)||updated.length!==1)return response(409,{error:{code:"TRANSFORMATION_STATE_CONFLICT",message:"Transformation plan changed while cancellation was recorded."}});
     await request("job_events",{method:"POST",body:{job_id:row.id,owner_id:row.owner_id,event_type:"transformation.cancelled",event_data:{phase:"before_execution",previousStatus:row.status}}});
     return response(200,{plan:mapTransformation(updated[0]),idempotentReplay:false});
    }
    if(cloudTransformationMatch[2]==="submit"&&method==="POST"){
     if(await allow({ownerId,projectId:row.project_id,action:"write"})!==true)return response(403,{error:{code:"EDITOR_REQUIRED",message:"Owner or editor access is required."}});
     if(!row.approved_at||!row.approved_by)return response(409,{error:{code:"TRANSFORMATION_APPROVAL_REQUIRED",message:"Approve the plan and budget before submission."}});
     return response(409,{error:{code:"TRANSFORMATION_ADAPTER_UNAVAILABLE",message:"No verified video-transformation adapter is enabled. No provider request or charge was made."}});
    }
   }
   if(path==="/api/cloud/jobs"&&method==="GET"){
    const projectId=String(query.projectId||"");
    const limit=Math.max(1,Math.min(50,Number(query.limit)||25));
    if(mediaJobsEnabled){
     if(projectId&&!safeId(projectId))return response(400,{error:{code:"INVALID_PROJECT_ID",message:"Choose a valid project."}});
     if(projectId&&await allow({ownerId,projectId,action:"read"})!==true)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
     const scope=projectId?"project_id=eq."+encodeURIComponent(projectId):"owner_id=eq."+encodeURIComponent(ownerId)+"&project_id=is.null";
     const types="media.probe,media.thumbnail,media.audio_extract,media.audio-clean,media.denoise,media.color,media.resize,media.interpolate,media.upscale,media.ai-upscale,media.transcode,media.proxy,timeline.render";
     const rows=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,attempt_count,cancel_requested_at,created_at,updated_at,completed_at&"+scope+"&job_type=in.("+types+")&order=created_at.desc&limit="+limit);
     return response(200,{jobs:Array.isArray(rows)?rows:[]});
    }
    if(!safeId(projectId))return response(400,{error:{code:"INVALID_PROJECT_ID",message:"Choose a valid project."}});
    if(await allow({ownerId,projectId,action:"read"})!==true)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
    const rows=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,attempt_count,cancel_requested_at,created_at,updated_at,completed_at&project_id=eq."+encodeURIComponent(projectId)+"&job_type=eq.timeline.render&order=created_at.desc&limit="+limit);
    return response(200,{jobs:Array.isArray(rows)?rows:[]});
   }
   const jobMatch=path.match(/^\/api\/cloud\/jobs\/([0-9a-f-]+)(?:\/(events|cancel))?$/i);
   if(jobMatch&&safeId(jobMatch[1])){
    if(jobMatch[2]==="cancel"&&method==="POST"&&typeof workflowJobCancel==="function"){
     const cancelled=await workflowJobCancel({jobId:jobMatch[1],ownerId});
     if(cancelled)return response(cancelled.status,cancelled.body);
    }
    if(!jobMatch[2]&&method==="GET"&&typeof workflowJobLookup==="function"){
     const workflowJob=await workflowJobLookup({jobId:jobMatch[1],ownerId});
     if(workflowJob)return response(200,{job:workflowJob});
    }
    const jobRows=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,attempt_count,cancel_requested_at,created_at,updated_at,completed_at&id=eq."+encodeURIComponent(jobMatch[1])+"&limit=1");
    const job=Array.isArray(jobRows)?jobRows[0]:null;
    if(!job)return response(404,{error:{code:"JOB_NOT_FOUND",message:"Job not found."}});
    const cancelling=jobMatch[2]==="cancel"&&method==="POST";
    if(jobMatch[2]==="cancel"&&!cancelling)return null;
    if(job.project_id){
     const permitted=await allow({ownerId,projectId:job.project_id,action:cancelling?"write":"read"});
     if(permitted!==true)return response(cancelling?403:404,{error:{code:cancelling?"EDITOR_REQUIRED":"JOB_NOT_FOUND",message:cancelling?"Owner or editor access is required.":"Job not found."}});
    } else if(job.owner_id!==ownerId)return response(404,{error:{code:"JOB_NOT_FOUND",message:"Job not found."}});
    if(cancelling){
     const supported=CANCELLABLE_CLOUD_JOB_TYPES.has(job.job_type);
     if(!supported)return response(409,{error:{code:"JOB_CANCELLATION_UNSUPPORTED",message:"This job type requires its dedicated cancellation workflow."}});
     if(job.status==="cancelled")return response(200,{job,idempotentReplay:true,cancellationRequested:false});
     if(["queued","processing"].includes(job.status)&&job.cancel_requested_at)return response(200,{job,idempotentReplay:true,cancellationRequested:true});
     if(!["queued","processing"].includes(job.status))return response(409,{error:{code:"JOB_STATE_CONFLICT",message:"Only queued or processing media jobs can be cancelled."}});
     const now=new Date().toISOString();
     // Keep queued jobs claimable so the normal lease-fenced worker can
     // finalize cancellation through finish_job_v2 and release any reservation.
     const patch={cancel_requested_at:now,updated_at:now};
     const updated=await request("jobs?id=eq."+encodeURIComponent(job.id)+"&status=eq."+encodeURIComponent(job.status)+"&cancel_requested_at=is.null",{method:"PATCH",prefer:"return=representation",body:patch});
     if(Array.isArray(updated)&&updated.length===1){
      await request("job_events",{method:"POST",body:{job_id:job.id,owner_id:job.owner_id,event_type:"job.cancellation_requested",event_data:{phase:job.status==="queued"?"before_claim":"worker_requested",requestedBy:ownerId}}});
      return response(200,{job:updated[0],idempotentReplay:false,cancellationRequested:true});
     }
     const latestRows=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,attempt_count,cancel_requested_at,created_at,updated_at,completed_at&id=eq."+encodeURIComponent(job.id)+"&limit=1");
     const latest=Array.isArray(latestRows)?latestRows[0]:null;
     if(latest?.status==="cancelled")return response(200,{job:latest,idempotentReplay:true,cancellationRequested:false});
     if(["queued","processing"].includes(latest?.status)&&latest.cancel_requested_at)return response(200,{job:latest,idempotentReplay:true,cancellationRequested:true});
     return response(409,{error:{code:"JOB_STATE_CONFLICT",message:"The job changed while cancellation was being recorded. Refresh its status and retry if it is still active."}});
    }
    if(method!=="GET")return null;
    if(jobMatch[2]==="events"){
     const events=await request("job_events?select=id,event_type,event_data,created_at&job_id=eq."+encodeURIComponent(job.id)+"&order=id.asc");
     return response(200,{events:Array.isArray(events)?events.map(event=>({id:event.id,type:event.event_type,data:event.event_data,createdAt:event.created_at})):[]});
    }
    return response(200,{job});
   }
   const revisionMatch=path.match(/^\/api\/cloud\/timelines\/([0-9a-f-]+)\/revisions(?:\/([0-9]+))?$/i);
   if(revisionMatch&&safeId(revisionMatch[1])&&method==="GET"){
    const timelineId=revisionMatch[1];
    if(revisionMatch[2]){
     const revision=Number(revisionMatch[2]);
     if(!Number.isSafeInteger(revision)||revision<1)return response(400,{error:{code:"INVALID_REVISION",message:"Revision must be a positive integer."}});
     const snapshot=await service.timelines.getRevision({ownerId,timelineId,revision});
     return snapshot?response(200,{revision:snapshot}):response(404,{error:{code:"TIMELINE_REVISION_NOT_FOUND",message:"Timeline revision not found."}});
    }
    const revisions=await service.timelines.listRevisions({ownerId,timelineId,limit:Math.min(100,Math.max(1,Number(query.limit)||50)),offset:Math.max(0,Number(query.offset)||0)});
    return revisions?response(200,{revisions}):response(404,{error:{code:"TIMELINE_NOT_FOUND",message:"Timeline not found."}});
   }
   const clientPacketMatch=path.match(/^\/api\/cloud\/timelines\/([0-9a-f-]+)\/client-review-packet$/i);
   if(clientPacketMatch&&safeId(clientPacketMatch[1])&&method==="GET"){
    if(!reviews)return response(503,{error:{code:"CLIENT_REVIEW_PACKET_UNAVAILABLE",message:"The cloud review repository is not configured."}});
    const current=await service.timelines.get({ownerId,timelineId:clientPacketMatch[1]});
    if(!current)return response(404,{error:{code:"CLOUD_TIMELINE_NOT_FOUND",message:"Timeline not found."}});
    if(!current.projectId||await allow({ownerId,projectId:current.projectId,action:"read"})!==true)
     return response(404,{error:{code:"CLOUD_TIMELINE_ACCESS_DENIED",message:"Project access is required."}});
    const project=await service.projects.get({ownerId,projectId:current.projectId});
    if(!project)return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
    const reviewItems=[];
    for(let offset=0;offset<1000;offset+=200){
     const page=await reviews.list({actorId:ownerId,projectId:current.projectId,limit:200,offset});
     reviewItems.push(...page);
     if(page.length<200)break;
    }
    const clips=(current.timeline?.tracks||[]).flatMap(track=>Array.isArray(track?.clips)?track.clips:[]);
    const assetIds=[...new Set(clips.map(clip=>clip?.assetId).filter(safeId))];
    if(assetIds.length>200)return response(422,{error:{code:"CLIENT_REVIEW_PACKET_ASSET_LIMIT",message:"This timeline references more than 200 assets; split the delivery into smaller review packets."}});
    const packetAssets=[];
    for(let offset=0;offset<assetIds.length;offset+=20){
     const batch=await Promise.all(assetIds.slice(offset,offset+20).map(assetId=>service.assets.get({ownerId:project.ownerId,assetId})));
     for(const asset of batch)if(asset&&asset.ownerId===project.ownerId&&asset.projectId===current.projectId)packetAssets.push(asset);
    }
    const result=buildClientReviewPacket({project,timeline:current,reviews:reviewItems,assets:packetAssets});
    return response(200,result);
   }
   const proposalMatch=path.match(/^\/api\/cloud\/timelines\/([0-9a-f-]+)\/quality-proposals$/i);
   if(proposalMatch&&safeId(proposalMatch[1])&&method==="POST"){
    const timelineId=proposalMatch[1];
    const current=await service.timelines.get({ownerId,timelineId});
    if(!current)return response(404,{error:{code:"CLOUD_TIMELINE_NOT_FOUND",message:"Timeline not found."}});
    if(typeof current.projectId!=="string"||!current.projectId)return response(409,{error:{code:"QUALITY_PROPOSAL_PROJECT_REQUIRED",message:"Quality proposals require a project-scoped cloud timeline."}});
    if(await allow({ownerId,projectId:current.projectId,action:"read"})!==true)return response(404,{error:{code:"CLOUD_TIMELINE_ACCESS_DENIED",message:"Project access is required."}});
    const jobId=body.jobId;
    if(!safeId(jobId))return response(400,{error:{code:"QUALITY_PROBE_JOB_REQUIRED",message:"A completed media-probe job ID is required."}});
    const rows=await request("jobs?select=id,owner_id,project_id,job_type,status,output&id=eq."+encodeURIComponent(jobId)+"&owner_id=eq."+encodeURIComponent(ownerId)+"&project_id=eq."+encodeURIComponent(current.projectId)+"&limit=1");
    const job=Array.isArray(rows)?rows[0]:null;
    if(!job||job.owner_id!==ownerId||job.project_id!==current.projectId)return response(404,{error:{code:"QUALITY_PROBE_JOB_NOT_FOUND",message:"A project-owned media-probe job was not found."}});
    if(job.job_type!=="media.probe")return response(409,{error:{code:"QUALITY_PROBE_JOB_TYPE_INVALID",message:"Only a media.probe job can supply quality proposal evidence."}});
    if(job.status!=="succeeded")return response(409,{error:{code:"QUALITY_PROBE_NOT_COMPLETED",message:"The media-probe job must finish successfully before proposals can be generated."}});
    const output=job.output&&typeof job.output==="object"?job.output:{};
    const sourceAssetId=output.sourceAssetId;
    if(!safeId(sourceAssetId))return response(409,{error:{code:"QUALITY_PROBE_SOURCE_MISSING",message:"The completed probe does not identify a valid source asset."}});
    const asset=await service.assets.get({ownerId,assetId:sourceAssetId});
    if(!asset||asset.ownerId!==ownerId||asset.projectId!==current.projectId)return response(404,{error:{code:"QUALITY_PROBE_SOURCE_NOT_FOUND",message:"The probe source asset is not available in this project."}});
    const metadata=output.metadata&&typeof output.metadata==="object"?output.metadata:null;
    if(!metadata||!Array.isArray(metadata.streams)||!metadata.streams.length||!metadata.signalAnalysis||!Array.isArray(metadata.signalAnalysis.performed))return response(409,{error:{code:"QUALITY_PROBE_EVIDENCE_INCOMPLETE",message:"The completed probe has no usable FFprobe and signal-analysis evidence."}});
    const isVideo=String(asset.mediaType||"").startsWith("video/");
    const isAudio=String(asset.mediaType||"").startsWith("audio/");
    if(!isVideo&&!isAudio)return response(409,{error:{code:"QUALITY_PROBE_MEDIA_TYPE_UNSUPPORTED",message:"Only video or audio source assets can generate timeline quality proposals."}});
    const qualityTimeline={...(current.timeline||{}),id:current.id,projectId:current.projectId,revision:current.revision};
    const report=buildMediaQualityReport(metadata,{requireVideo:isVideo,requireAudio:isAudio,timeline:qualityTimeline,sourceAssetId});
    const proposals=report.correctionPlans||{status:"unavailable",plans:[],limitations:["No timeline correction proposals could be mapped from this evidence."]};
    const evidenceManifest={
     schemaVersion:1,
     generatedAt:new Date().toISOString(),
     sourceAsset:{id:asset.id,sha256:asset.sha256||null,mediaType:asset.mediaType},
     timeline:{id:current.id,projectId:current.projectId,revision:current.revision},
     probe:{jobId:job.id,completedAt:job.updated_at||job.completed_at||null,performed:metadata.signalAnalysis.performed,unavailable:metadata.signalAnalysis.unavailable||[]},
     quality:{status:report.status,counts:report.counts,findings:report.findings},
     correctionProposals:{status:proposals.status,count:Array.isArray(proposals.plans)?proposals.plans.length:0}
    };
    const evidenceFingerprint=createHash("sha256").update(stableQualityEvidenceJson(evidenceManifest)).digest("hex");
    return response(200,{sourceAsset:{id:asset.id,name:asset.name||null,mediaType:asset.mediaType,sha256:asset.sha256||null},timeline:{id:current.id,projectId:current.projectId,revision:current.revision},probe:{jobId:job.id,completed:true,performed:metadata.signalAnalysis.performed,unavailable:metadata.signalAnalysis.unavailable||[]},quality:{status:report.status,counts:report.counts,findings:report.findings},timelineCorrectionMap:report.timelineCorrectionMap,proposals,evidenceManifest,evidenceFingerprint,integrity:{algorithm:"SHA-256",signed:false,meaning:"Fingerprint of the returned evidence manifest; not a digital signature or certification."},limitations:report.limitations});
   }
   const approvalMatch=path.match(/^\/api\/cloud\/timelines\/([0-9a-f-]+)\/corrections\/approve$/i);
   if(approvalMatch&&safeId(approvalMatch[1])&&method==="POST"){
    const current=await service.timelines.get({ownerId,timelineId:approvalMatch[1]});
    if(!current)return response(404,{error:{code:"CLOUD_TIMELINE_NOT_FOUND",message:"Timeline not found."}});
    if(typeof current.projectId!=="string"||!current.projectId)return response(409,{error:{code:"CORRECTION_PROJECT_REQUIRED",message:"Correction approval requires a project-scoped cloud timeline."}});
    if(await allow({ownerId,projectId:current.projectId,action:"write"})!==true)return response(404,{error:{code:"CLOUD_TIMELINE_ACCESS_DENIED",message:"Editor access is required."}});
    const approval={actorId:ownerId,approvalId:randomUUID(),approvedAt:new Date().toISOString()};
    const preflight=prepareCreativeCorrectionApproval({plan:body.plan,timeline:{...(current.timeline||{}),id:current.id,projectId:current.projectId,revision:current.revision},approval});
    if(preflight.status!=="approval_preflight_passed")return response(409,{error:{code:preflight.code||"CORRECTION_APPROVAL_REJECTED",message:preflight.message||"The correction proposal could not be approved."}});
    const approvalToken=issueCreativeCorrectionApprovalToken({approval,receiptFingerprint:preflight.receiptFingerprint,plan:body.plan,timeline:{id:current.id,projectId:current.projectId,revision:current.revision},ownerId,secret:serviceRoleKey});
    return response(200,{approval,receipt:preflight.receipt,receiptFingerprint:preflight.receiptFingerprint,approvalToken,executionAuthorized:false,mutations:[],limitations:preflight.limitations});
   }
   const undoMatch=path.match(/^\/api\/cloud\/timelines\/([0-9a-f-]+)\/corrections\/([0-9a-f-]+)\/undo$/i);
   if(undoMatch&&safeId(undoMatch[1])&&safeId(undoMatch[2])&&method==="POST"){
    if(!creativeCorrectionExecutor)return response(503,{error:{code:"CORRECTION_EXECUTOR_UNAVAILABLE",message:"Revision-checked timeline editing is not configured."}});
    const result=await creativeCorrectionExecutor.undo({ownerId,timelineId:undoMatch[1],commandId:undoMatch[2],undoId:body.undoId,executionAuthorization:{actorId:ownerId,confirmation:body.executionAuthorization?.confirmation}});
    return response(200,{result});
   }
   const correctionMatch=path.match(/^\/api\/cloud\/timelines\/([0-9a-f-]+)\/corrections\/execute$/i);
   if(correctionMatch&&safeId(correctionMatch[1])&&method==="POST"){
    if(!creativeCorrectionExecutor)return response(503,{error:{code:"CORRECTION_EXECUTOR_UNAVAILABLE",message:"Revision-checked timeline editing is not configured."}});
    const result=await creativeCorrectionExecutor.execute({ownerId,timelineId:correctionMatch[1],plan:body.plan,approvalToken:body.approvalToken,receiptFingerprint:body.receiptFingerprint,executionAuthorization:body.executionAuthorization,command:body.command});
    return response(200,{result});
   }
   const match=path.match(/^\/api\/cloud\/timelines\/([0-9a-f-]+)(?:\/(render))?$/i);
   if(!match||!safeId(match[1]))return null;
   const timelineId=match[1];
   if(match[2]==="render"&&method==="POST"){
    if(await allow({ownerId,projectId:(await service.timelines.get({ownerId,timelineId}))?.projectId||null,action:"write"})!==true)
     return response(404,{error:{code:"TIMELINE_NOT_FOUND",message:"Timeline not found or editor access required."}});
    const timeline=await service.timelines.get({ownerId,timelineId});
    if(!timeline)return response(404,{error:{code:"TIMELINE_NOT_FOUND",message:"Timeline not found."}});
    const key=typeof idempotencyKey==="string"?idempotencyKey.slice(0,180):"";
    if(key){
     const existing=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,created_at,updated_at&idempotency_key=eq."+encodeURIComponent(key)+"&owner_id=eq."+encodeURIComponent(ownerId)+"&limit=1");
     if(Array.isArray(existing)&&existing[0]){
      const row=existing[0],input=row.input||{};
      if(row.job_type!=="timeline.render"||input.timelineId!==timelineId||input.timelineRevision!==timeline.revision)return response(409,{error:{code:"IDEMPOTENCY_CONFLICT",message:"This idempotency key belongs to a different render request."}});
      return response(200,{job:row,idempotentReplay:true});
     }
    }
    const jobId=randomUUID(),input={timelineId,timelineRevision:timeline.revision};
    let creditReservation=null;
    if(timelineCreditsPerSecond>0){
     const durationSeconds=timelineDurationSeconds(timeline.timeline);
     if(!Number.isFinite(durationSeconds)||durationSeconds<=0)
      return response(422,{error:{code:"TIMELINE_DURATION_REQUIRED",message:"Add at least one valid timeline clip before submitting a billable render."}});
     const creditUnits=Math.ceil(durationSeconds*timelineCreditsPerSecond);
     if(!Number.isSafeInteger(creditUnits)||creditUnits<=0)
      return response(422,{error:{code:"TIMELINE_CREDIT_QUOTE_INVALID",message:"The server could not calculate a safe credit quote for this render."}});
     try{
      const reserved=await request("rpc/reserve_credit_units",{method:"POST",body:{
       p_owner_id:ownerId,p_credit_units:creditUnits,
       p_idempotency_key:"timeline-render:"+jobId,
       p_reason:"Reserved credits for cloud timeline render",
       p_job_id:jobId,
       p_metadata:{timelineId,timelineRevision:timeline.revision,durationSeconds,creditsPerSecond:timelineCreditsPerSecond}
      }});
      const row=Array.isArray(reserved)?reserved[0]:reserved;
      if(!row||row.status!=="reserved"||!row.reservation_id)
       throw Object.assign(new Error("Credit reservation returned an invalid result."),{code:"CREDIT_RESERVATION_INVALID"});
      creditReservation=row;
     }catch(error){
      if(error.status===400||error.status===409)
       return response(402,{error:{code:"INSUFFICIENT_OR_UNAVAILABLE_CREDITS",message:"This render could not reserve the required credits. Check your available balance or contact support."}});
      throw error;
     }
    }
    let rows;
    try{
     rows=await request("jobs?select=id,owner_id,project_id,job_type,status,progress,input,output,error,created_at,updated_at",{method:"POST",body:{id:jobId,owner_id:ownerId,project_id:timeline.projectId,job_type:"timeline.render",status:"queued",progress:0,input,idempotency_key:key||null}});
     if(!Array.isArray(rows)||rows.length!==1||rows[0].owner_id!==ownerId||rows[0].job_type!=="timeline.render")
      throw new Error("Cloud render job creation returned an invalid record.");
    }catch(error){
     // Only release on a definite client-side database rejection. A timeout,
     // network failure or server error may have committed the job; keep the
     // reservation held until reconciliation can inspect the durable job row.
     if(creditReservation&&Number.isInteger(error.status)&&error.status>=400&&error.status<500)
      await request("rpc/release_credit_reservation",{method:"POST",body:{p_reservation_id:creditReservation.reservation_id,p_reason:"Cloud render job creation was rejected"}});
     throw error;
    }
    await request("job_events",{method:"POST",body:{job_id:jobId,owner_id:ownerId,event_type:"job.queued",event_data:{jobType:"timeline.render",timelineId,timelineRevision:timeline.revision,creditReservationStatus:creditReservation?"reserved":"disabled"}},prefer:"return=minimal"});
    return response(202,{job:rows[0],billing:creditReservation?{reservedCredits:creditReservation.credit_units,status:"reserved"}:{enabled:false}});
   }
   if(method==="GET"&&!match[2]){
    const timeline=await service.timelines.get({ownerId,timelineId});
    return timeline?response(200,{timeline}):response(404,{error:{code:"TIMELINE_NOT_FOUND",message:"Timeline not found."}});
   }
   if(method==="PUT"&&!match[2]){
    const timeline=await service.timelines.update({ownerId,timelineId,expectedRevision:Number(body.expectedRevision),timeline:body.timeline,otio:body.otio});
    return response(200,{timeline});
   }
   return null;
  }catch(error){
   if(error.code==="CLOUD_REVIEW_NOT_FOUND")return response(404,{error:{code:"REVIEW_NOT_FOUND",message:"Review not found."}});
   if(error.code==="CLOUD_REVIEW_ACCESS_DENIED")return response(403,{error:{code:"REVIEW_ACCESS_DENIED",message:"Your project role does not permit this review action."}});
   if(error.code==="REVIEW_ASSET_VERSION_INVALID"||error.code==="CLOUD_REVIEW_INVALID"||error.code==="REVIEW_INVALID"||error.code==="REVIEW_ANNOTATION_INVALID")return response(422,{error:{code:error.code,message:String(error.message||"Review input is invalid.").slice(0,300)}});
   if(error.code==="REVIEW_ASSET_VERSION_STALE"||error.code==="REVIEW_ASSET_VERSION_UNAVAILABLE"||error.code==="CLOUD_REVIEW_IDEMPOTENCY_CONFLICT"||error.code==="CLOUD_REVIEW_CONFLICT")return response(409,{error:{code:error.code,message:String(error.message||"Review changed. Refresh and retry.").slice(0,300)}});
   if(error.code==="CLOUD_REVIEW_TIMEOUT"||error.code==="CLOUD_REVIEW_DATABASE_ERROR")return response(503,{error:{code:error.code,message:String(error.message||"Cloud review service is unavailable.").slice(0,300)}});
   if(error.code==="CLOUD_PROJECT_NOT_FOUND"||error.code==="CLOUD_PROJECT_ACCESS_DENIED")return response(404,{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}});
   if(String(error.code||"").startsWith("PROJECT_CREDIT_POOL_")||String(error.code||"").startsWith("PROJECT_MEMBER_")||String(error.code||"").startsWith("PROJECT_OWNER_")||String(error.code||"").startsWith("BILLING_")||String(error.code||"").startsWith("SUBSCRIPTION_TEAM_SEAT_")||["SUBSCRIPTION_REQUIRED_FOR_TEAM_SEATS","SUBSCRIPTION_RECORD_AMBIGUOUS"].includes(String(error.code||""))){
    const code=String(error.code||"PROJECT_CREDIT_POOL_OPERATION_FAILED");const status=code==="SUBSCRIPTION_TEAM_SEAT_LIMIT_REACHED"||code==="SUBSCRIPTION_RECORD_AMBIGUOUS"?409:["SUBSCRIPTION_REQUIRED_FOR_TEAM_SEATS","SUBSCRIPTION_TEAM_SEAT_ENTITLEMENT_REQUIRED"].includes(code)?403:(error.status||400);return response(status,{error:{code,message:String(error.message||"Project credit pool operation failed.").slice(0,300)}});
   }
   if(error.code==="CLOUD_PROJECT_REVISION_CONFLICT")return response(409,{error:{code:"REVISION_CONFLICT",message:"Project changed since it was loaded. Refresh and retry."}});
   if(error.code==="CLOUD_ASSET_STORAGE_QUOTA_CONFIG_MISSING"||error.code==="CLOUD_ASSET_STORAGE_USAGE_INVALID")return response(503,{error:{code:"CLOUD_ASSET_QUOTA_UNAVAILABLE",message:"Private media storage quota is not ready."}});
   if(error.code==="CLOUD_ASSET_NOT_FOUND")return response(404,{error:{code:"ASSET_NOT_FOUND",message:"Asset not found."}});
   if(error.code==="CLOUD_TIMELINE_NOT_FOUND")return response(404,{error:{code:"TIMELINE_NOT_FOUND",message:"Timeline not found."}});
   if(error.code==="CLOUD_ASSET_ACCESS_DENIED")return response(404,{error:{code:"ASSET_NOT_FOUND",message:"Asset not found."}});
   if(error.code==="CLOUD_TIMELINE_ACCESS_DENIED")return response(404,{error:{code:"TIMELINE_NOT_FOUND",message:"Timeline not found."}});
   if(error.code==="CLOUD_TIMELINE_REVISION_CONFLICT")return response(409,{error:{code:"REVISION_CONFLICT",message:"Timeline changed since it was loaded. Refresh and retry."}});
   if(error.code==="CLOUD_TIMELINE_INVALID")return response(422,{error:{code:"TIMELINE_INVALID",message:error.message,issues:error.issues||[]}});
   if(String(error.code||"").startsWith("CORRECTION_"))return response(error.status||422,{error:{code:error.code,message:String(error.message||"Creative correction was rejected.").slice(0,300)}});
   if(error.code==="CREDIT_RESERVATION_INVALID")return response(500,{error:{code:"CREDIT_RESERVATION_INVALID",message:"Credit reservation could not be confirmed. No render job was created."}});
   if(error.status===409)return response(409,{error:{code:"IDEMPOTENCY_CONFLICT",message:"The render request conflicts with an existing job."}});
   throw error;
  }
 }
 async function checkReadiness(){
  // project_members deliberately uses a composite (project_id, member_id) key;
  // unlike the other cloud timeline tables, it has no synthetic id column.
  const required=[["projects","id"],["project_members","project_id"],["assets","id"],["timelines","id"],["jobs","id"],["job_events","id"]];
  for(const [table,probeColumn] of required){
   const rows=await request(table+"?select="+probeColumn+"&limit=0");
   if(!Array.isArray(rows))throw new Error("Cloud timeline API readiness check failed for table "+table+".");
  }
  const leaseColumns=await request("jobs?select=id,lease_token,cancel_requested_at&limit=0");
  if(!Array.isArray(leaseColumns))throw new Error("Cloud timeline API readiness check failed for worker lease and cancellation columns.");
  const quota=await request("rpc/get_asset_storage_usage",{method:"POST",body:{p_owner_id:"00000000-0000-4000-8000-000000000000"}});
  const quotaRow=Array.isArray(quota)?quota[0]:null;
  if(!quotaRow||!Number.isSafeInteger(Number(quotaRow.max_total_bytes))||Number(quotaRow.max_total_bytes)<1||
     !Number.isSafeInteger(Number(quotaRow.max_owner_bytes))||Number(quotaRow.max_owner_bytes)<1)
   throw new Error("Cloud timeline API readiness check failed for private asset storage quotas.");
  if(typeof service.storage?.checkReadiness==="function"){
   await service.storage.checkReadiness();
  }else{
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
   try{
    const result=await fetchImpl(base+"/storage/v1/bucket/executive-visuals-media",{headers:(()=>{const value={apikey:serviceRoleKey,accept:"application/json"};if(!String(serviceRoleKey).startsWith("sb_secret_"))value.authorization="Bearer "+serviceRoleKey;return value;})(),signal:controller.signal});
    if(!result.ok)throw new Error("Cloud timeline API private storage bucket is unavailable (HTTP "+result.status+").");
    const bucket=await result.json();
    if(bucket.public!==false)throw new Error("Cloud timeline API refuses a media bucket that is not confirmed private.");
   }catch(error){if(error?.name==="AbortError")throw new Error("Cloud timeline API storage readiness check timed out.");throw error;}
   finally{clearTimeout(timer);}
  }
  return{ready:true,storage:"private",schema:"executive_visuals"};
 }
 async function uploadAsset({req,ownerId,projectId=null,originalName="upload",mediaType="application/octet-stream"}={}){
  if(!safeId(ownerId))return response(401,{error:{code:"AUTH_REQUIRED",message:"A verified account identity is required."}});
  if(projectId!==null&&projectId!==undefined&&projectId!==""&&!safeId(projectId))return response(400,{error:{code:"INVALID_PROJECT_ID",message:"Project ID must be a UUID."}});
  projectId=projectId||null;mediaType=String(mediaType).split(";")[0].trim().toLowerCase();
  const extensions={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov","video/x-matroska":"mkv","audio/mpeg":"mp3","audio/wav":"wav","audio/x-wav":"wav","audio/mp4":"m4a","audio/ogg":"ogg","application/pdf":"pdf","text/plain":"txt","application/x-subrip":"srt","text/vtt":"vtt","application/json":"json"};
  if(!extensions[mediaType])return response(415,{error:{code:"UNSUPPORTED_MEDIA_TYPE",message:"This media type is not accepted."}});
  if(!req||typeof req[Symbol.asyncIterator]!=="function")return response(400,{error:{code:"UPLOAD_STREAM_REQUIRED",message:"A binary upload stream is required."}});
  let name="upload";try{name=decodeURIComponent(String(originalName||"upload"));}catch{return response(400,{error:{code:"INVALID_FILE_NAME",message:"File name header is malformed."}});}
  name=basename(name.replace(/[\/\u0000-\u001f\u007f]/g,"_")).normalize("NFKC").replace(/[^\p{L}\p{N}._() -]/gu,"_").slice(0,180)||"upload";
  const declared=Number(req.headers?.["content-length"]||0);if(declared>maxUploadBytes)return response(413,{error:{code:"UPLOAD_TOO_LARGE",message:"Upload exceeds the configured size limit."}});
  const directory=await mkdtemp(join(tempRoot,"ev-cloud-upload-")),filePath=join(directory,randomUUID()+"."+extensions[mediaType]);
  let size=0,header=Buffer.alloc(0);
  const meter=new Transform({transform(chunk,encoding,callback){size+=chunk.length;if(size>maxUploadBytes){callback(Object.assign(new Error("Upload exceeds the configured size limit."),{code:"UPLOAD_TOO_LARGE"}));return;}if(header.length<32)header=Buffer.concat([header,chunk.subarray(0,32-header.length)]);callback(null,chunk);}});
  try{
   await pipeline(req,meter,createWriteStream(filePath,{flags:"wx"}));
   if(size<1)return response(400,{error:{code:"EMPTY_UPLOAD",message:"Empty uploads are not accepted."}});
   const valid=mediaType==="image/png"?header.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    :mediaType==="image/jpeg"?header[0]===255&&header[1]===216&&header[2]===255
    :mediaType==="image/webp"?header.subarray(0,4).toString()==="RIFF"&&header.subarray(8,12).toString()==="WEBP"
    :mediaType==="image/gif"?["GIF87a","GIF89a"].includes(header.subarray(0,6).toString())
    :["video/mp4","video/quicktime","audio/mp4"].includes(mediaType)?header.subarray(4,8).toString()==="ftyp"
    :["video/webm","video/x-matroska"].includes(mediaType)?header.subarray(0,4).equals(Buffer.from([26,69,223,163]))
    :["audio/wav","audio/x-wav"].includes(mediaType)?header.subarray(0,4).toString()==="RIFF"&&header.subarray(8,12).toString()==="WAVE"
    :mediaType==="audio/ogg"?header.subarray(0,4).toString()==="OggS"
    :mediaType==="audio/mpeg"?header.subarray(0,3).toString()==="ID3"||(header[0]===255&&(header[1]&224)===224)
    :mediaType==="application/pdf"?header.subarray(0,5).toString()==="%PDF-"
    :!header.includes(0);
   if(!valid)return response(415,{error:{code:"MEDIA_SIGNATURE_MISMATCH",message:"File signature does not match the declared media type."}});
   const captionFile=extname(name).toLowerCase();
   const captionValidation=captionFile===".srt"&&(mediaType==="text/plain"||mediaType==="application/x-subrip")?validateSrt(size>2*1024*1024?"x".repeat(2*1024*1024+1):await readFile(filePath,"utf8")):captionFile===".vtt"&&mediaType==="text/vtt"?validateWebVtt(size>2*1024*1024?"x".repeat(2*1024*1024+1):await readFile(filePath,"utf8")):null;
   const metadata={ingest:"cloud-api",...(captionValidation?{captionValidation}:{})};
   const asset=await service.assets.createFromFile({ownerId,projectId,originalName:name,mediaType,filePath,metadata});
   return response(201,{asset});
  }catch(error){
   if(error.code==="UPLOAD_TOO_LARGE")return response(413,{error:{code:error.code,message:error.message}});
   if(error.code==="CLOUD_ASSET_STORAGE_QUOTA_EXCEEDED"||error.code==="CLOUD_ASSET_OWNER_QUOTA_EXCEEDED")return response(507,{error:{code:error.code,message:"Private media storage quota has been reached."}});
   if(error.code==="CLOUD_ASSET_STORAGE_QUOTA_CONFIG_MISSING")return response(503,{error:{code:error.code,message:"Private media storage quota is not configured."}});
   if(error.code==="CLOUD_ASSET_ACCESS_DENIED"||error.code==="CLOUD_ASSET_NOT_FOUND")return response(404,{error:{code:"ASSET_NOT_FOUND",message:"Asset not found."}});
   throw error;
  }finally{await rm(directory,{recursive:true,force:true}).catch(()=>{});}
 }
 return Object.freeze({handle,uploadAsset,checkReadiness});
}
