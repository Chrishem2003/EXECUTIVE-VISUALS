import {createHash} from "node:crypto";

const API="https://api.replicate.com/v1";
const ID=/^[a-zA-Z0-9_-]{1,80}$/;
const HASH=/^[a-f0-9]{64}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
function assertTextOnlyProviderInput(value,depth=0,budget={count:0}){
 if(depth>12||++budget.count>1000)throw fail("Replicate provider input exceeds the supported structural limits.","VIDEO_JOB_INPUT_INVALID");
 if(typeof value==="string"){
  if(/(?:https?:\/\/|data:[a-z0-9.+-]+\/|(?:gs|s3|file):\/\/)/i.test(value))
   throw fail("Replicate text-to-video input cannot contain raw URLs, data URLs or storage URIs.","VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
  return;
 }
 if(value===null||typeof value==="boolean")return;
 if(typeof value==="number"){
  if(!Number.isFinite(value))throw fail("Replicate provider input contains a non-finite number.","VIDEO_JOB_INPUT_INVALID");
  return;
 }
 if(Array.isArray(value)){for(const item of value)assertTextOnlyProviderInput(item,depth+1,budget);return;}
 if(object(value)){
  const prototype=Object.getPrototypeOf(value);
  if(prototype!==Object.prototype&&prototype!==null)throw fail("Replicate provider input must contain plain JSON objects only.","VIDEO_JOB_INPUT_INVALID");
  for(const [key,item] of Object.entries(value)){
   if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)||["__proto__","constructor","prototype"].includes(key.toLowerCase()))
    throw fail("Replicate provider input contains an invalid or reserved key.","VIDEO_JOB_INPUT_INVALID");
   const compact=key.toLowerCase().replace(/[^a-z0-9]/g,"");
   if(/^(?:image|images|video|videos|references?|reference.*|.*assetid|sourceasset|sourcevideo|startframe|endframe|lastframe|startimage|file|files|url|uri|inputimage|inputvideo|imageurl|videourl|imageinput|videoinput)$/.test(compact))
    throw fail("Replicate reference media is disabled until an owner-scoped resolver is integrated.","VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
   assertTextOnlyProviderInput(item,depth+1,budget);
  }
  return;
 }
 throw fail("Replicate provider input contains an unsupported JSON value.","VIDEO_JOB_INPUT_INVALID");
}
function safeUrl(raw,hosts){
 let u;try{u=new URL(raw);}catch{throw fail("Replicate returned an invalid output URL.","VIDEO_OUTPUT_URL_REJECTED");}
 if(u.protocol!=="https:"||u.username||u.password||u.port||u.hash||!hosts.some(h=>u.hostname===h||u.hostname.endsWith("."+h)))
  throw fail("Replicate output host is not in the configured allowlist.","VIDEO_OUTPUT_URL_REJECTED");
 return u.toString();
}
function collectVideoUrls(value,hosts,out=[]){
 if(typeof value==="string"){if(/\.(?:mp4|webm|mov)(?:\?|$)/i.test(value))out.push(safeUrl(value,hosts));}
 else if(Array.isArray(value)){for(const item of value)collectVideoUrls(item,hosts,out);}
 else if(object(value)){
  if(typeof value.url==="string")collectVideoUrls(value.url,hosts,out);
  else for(const [key,item] of Object.entries(value))if(["video","videos","output","outputs","file"].includes(key))collectVideoUrls(item,hosts,out);
 }
 return [...new Set(out)];
}
export function createReplicateCloudVideoAdapter({
 model=process.env.REPLICATE_VIDEO_MODEL,version=process.env.REPLICATE_VIDEO_VERSION,
 apiToken=process.env.REPLICATE_API_TOKEN,enabled=process.env.REPLICATE_VIDEO_ENABLED==="true",
 allowRemote=process.env.REPLICATE_VIDEO_ALLOW_REMOTE==="true",webhookUrl=process.env.REPLICATE_WEBHOOK_URL||"",
 outputHosts=String(process.env.REPLICATE_OUTPUT_HOSTS||"replicate.delivery").split(",").map(x=>x.trim()).filter(Boolean),
 fetchImpl=globalThis.fetch,ingestOutputs,resolveActualCost,prepareInput,timeoutMs=30000
}={}){
 const selectedModel=String(model||"").trim();
 if(!/^[a-z0-9][a-z0-9._/-]{1,180}$/i.test(selectedModel)||selectedModel.includes(".."))throw fail("REPLICATE_VIDEO_MODEL must be an exact allowlisted model slug.","VIDEO_ADAPTER_CONFIGURATION_INVALID");
 if(!HASH.test(String(version||"")))throw fail("REPLICATE_VIDEO_VERSION must be a pinned 64-character version hash.","VIDEO_ADAPTER_CONFIGURATION_INVALID");
 if(!apiToken||typeof fetchImpl!=="function"||typeof ingestOutputs!=="function"||typeof resolveActualCost!=="function")throw fail("Replicate requires a server token, fetch, private output ingestor and authoritative rate-card cost resolver.","VIDEO_EXECUTION_GATES_MISSING");
 if(!Array.isArray(outputHosts)||!outputHosts.length||outputHosts.some(h=>!/^[a-z0-9.-]{1,253}$/i.test(h)))throw fail("Replicate output host allowlist is invalid.","VIDEO_ADAPTER_CONFIGURATION_INVALID");
 const request=async(path,{method="GET",body,signal}={})=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  if(signal?.aborted)throw fail("Replicate operation was cancelled.","JOB_CANCELLED");
  const abort=()=>controller.abort();signal?.addEventListener("abort",abort,{once:true});
  try{
   let response;try{response=await fetchImpl(API+path,{method,headers:{authorization:"Bearer "+apiToken,"content-type":"application/json",...(method==="POST"?{"Prefer":"wait=1"}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal,redirect:"error"});}
   catch(e){if(e?.name==="AbortError")throw fail("Replicate request timed out; submission state requires reconciliation.","VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");throw fail("Replicate is temporarily unreachable.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE");}
   if(response.status===429){const retry=Number(response.headers?.get?.("retry-after"))||30;throw Object.assign(fail("Replicate rate limit reached.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE"),{retryAfterSeconds:Math.max(5,Math.min(900,retry))});}
   if(response.status>=500)throw fail("Replicate returned a temporary server error.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE");
   if(!response.ok)throw fail("Replicate rejected the request ("+response.status+").","VIDEO_PROVIDER_REQUEST_REJECTED");
   return await response.json();
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 };
 const taskId=id=>{if(typeof id!=="string"||!ID.test(id))throw fail("Replicate prediction ID is invalid.","VIDEO_PROVIDER_TASK_INVALID");return id;};
 return Object.freeze({
  provider:"replicate",model:selectedModel,minimumPollIntervalMs:5000,
  async prepareInput(input,context){
   if(input?.provider!=="replicate"||input?.model!==selectedModel)throw fail("Replicate job identity mismatch.","VIDEO_JOB_INPUT_MISMATCH");
   const referenceFields=["referenceAssetIds","referenceImageAssetIds","referenceVideoAssetIds","referenceImages","referenceVideos",
    "referenceImageDataUrl","imageDataUrl","startFrameAssetId","endFrameAssetId","sourceVideoAssetId","sourceAssetId"];
   const hasReferences=referenceFields.some(key=>Array.isArray(input?.[key])?input[key].length>0:input?.[key]!==undefined&&input[key]!==null&&input[key]!=="");
   if(hasReferences&&typeof prepareInput!=="function")
    throw fail("Replicate reference media requires an owner-scoped asset resolver.","VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
   const prepared=typeof prepareInput==="function"?await prepareInput(input,context):input;
   if(!prepared||!object(prepared.providerInput))throw fail("Replicate requires a normalized text-only providerInput object.","VIDEO_JOB_INPUT_INVALID");
   assertTextOnlyProviderInput(prepared.providerInput);
   return prepared;
  },
  async preflight(input,{job,quoteLine}={}){
   if(!object(input)||input.provider!=="replicate"||input.model!==selectedModel)throw fail("Replicate job identity mismatch.","VIDEO_JOB_INPUT_MISMATCH");
   const runtime=Number(input.estimatedRuntimeSeconds??input.providerInput?.estimatedRuntimeSeconds);
   if(!Number.isFinite(runtime)||runtime<=0||runtime>1800)throw fail("Replicate requires a bounded estimatedRuntimeSeconds before submission.","VIDEO_BUDGET_COST_UNRESOLVED");
   const rateCardSnapshot=quoteLine?.pricingEvidence?.rateCardSnapshot;
   const quote=await resolveActualCost({mode:"estimate",provider:"replicate",model:selectedModel,input,
    usage:{renderSeconds:runtime},maxProviderCostUsd:Number(job?.estimated_cost?.amount),rateCardSnapshot});
   if(!quote||quote.available!==true||!Number.isFinite(quote.estimatedUsd)||quote.estimatedUsd<=0||quote.currency!=="USD"||!quote.pricingVersion||!quote.rateCardSnapshot)
    throw fail("Replicate requires a current exact-model source-backed USD render-time rate card.","VIDEO_BUDGET_COST_UNRESOLVED");
   return Object.freeze({provider:"replicate",estimatedUsd:quote.estimatedUsd,priceCeilingCredits:null,
    priceCeilingUsd:quote.maximumProviderCostUsd,maximumProviderCostUsd:quote.maximumProviderCostUsd,
    currency:quote.currency,model:selectedModel,pricingVersion:quote.pricingVersion,
    rateCardSnapshot:quote.rateCardSnapshot,estimated:true,billable:false});
  },
  async submit(input,{signal}={}){
   if(!enabled)throw fail("Replicate execution is disabled.","VIDEO_GATEWAY_DISABLED");
   if(!allowRemote)throw fail("Replicate remote execution requires explicit opt-in.","VIDEO_GATEWAY_REMOTE_DISABLED");
   if(input?.provider!=="replicate"||input?.model!==selectedModel)throw fail("Replicate job identity mismatch.","VIDEO_JOB_INPUT_MISMATCH");
   if(!object(input.providerInput)||Buffer.byteLength(JSON.stringify(input.providerInput),"utf8")>24000)
    throw fail("Replicate requires a bounded, server-validated providerInput object.","VIDEO_JOB_INPUT_INVALID");
   assertTextOnlyProviderInput(input.providerInput);
   const payload={version,input:input.providerInput};
   if(webhookUrl){
    const u=new URL(webhookUrl);if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash)throw fail("Replicate webhook URL must be a clean HTTPS URL.","VIDEO_ADAPTER_CONFIGURATION_INVALID");
    payload.webhook=u.toString();payload.webhook_events_filter=["completed"];
   }
   const prediction=await request("/predictions",{method:"POST",body:payload,signal});
   return {taskId:taskId(prediction.id),status:"queued"};
  },
  async getStatus(providerTaskId,{signal}={}){
   if(!enabled||!allowRemote)throw fail("Replicate execution is disabled.","VIDEO_GATEWAY_DISABLED");
   const p=await request("/predictions/"+encodeURIComponent(taskId(providerTaskId)),{signal});
   if(p.status==="starting"||p.status==="processing")return {taskId:providerTaskId,status:"running"};
   if(p.status==="queued")return {taskId:providerTaskId,status:"queued"};
   if(p.status==="failed"||p.status==="canceled")return {taskId:providerTaskId,status:p.status==="canceled"?"cancelled":"failed",
    failure:String(p.error||"Replicate prediction failed.").slice(0,500),failureCode:"REPLICATE_PREDICTION_FAILED"};
   if(p.status!=="succeeded")return {taskId:providerTaskId,status:"running"};
   const outputUrls=collectVideoUrls(p.output,outputHosts);
   if(!outputUrls.length||outputUrls.length>10)throw fail("Replicate completed without a bounded video output collection.","VIDEO_OUTPUT_COLLECTION_INVALID");
   const runtime=Number(p.metrics?.predict_time);
   return {status:"succeeded",taskId:providerTaskId,outputUrls,provider:"replicate",model:selectedModel,
    usage:{renderSeconds:Number.isFinite(runtime)&&runtime>0?runtime:null}};
  },
  async ingestOutputs(args){return ingestOutputs({...args,provider:"replicate",model:selectedModel});},
  async resolveActualCost(args){
   const runtime=Number(args?.task?.usage?.renderSeconds??args?.task?.usage?.predictTimeSeconds);
   if(!Number.isFinite(runtime)||runtime<=0)throw fail("Replicate actual cost requires provider-reported prediction runtime.","VIDEO_BUDGET_COST_UNRESOLVED");
   return resolveActualCost({...args,provider:"replicate",model:selectedModel,mode:"actual",
    task:{...args.task,usage:{renderSeconds:runtime}},rateCardSnapshot:args?.preflightQuote?.rateCardSnapshot});
  }
 });
}
