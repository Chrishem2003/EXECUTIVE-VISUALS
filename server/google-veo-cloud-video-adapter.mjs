const fail=(message,code)=>Object.assign(new Error(message),{code});
const ID=/^[a-z0-9][a-z0-9._-]{0,100}$/i;
const MODELS=new Set(["veo-3.1-generate-001","veo-3.1-fast-generate-001"]);
function safeUrl(raw,hosts){let u;try{u=new URL(raw);}catch{throw fail("Google Veo output URL is invalid.","VIDEO_OUTPUT_URL_REJECTED");}if(u.protocol!=="https:"||u.username||u.password||u.port||u.hash||!hosts.some(h=>u.hostname===h||u.hostname.endsWith("."+h)))throw fail("Google Veo output host is not allowlisted for private ingestion.","VIDEO_OUTPUT_URL_REJECTED");return u.toString();}
function outputUris(value,out=[]){if(Array.isArray(value)){for(const x of value)outputUris(x,out);}else if(value&&typeof value==="object"){if(typeof value.gcsUri==="string")out.push(value.gcsUri);for(const [k,v] of Object.entries(value))if(k!=="gcsUri")outputUris(v,out);}return [...new Set(out)];}
function outputDurationSeconds(value){
 if(Array.isArray(value)){for(const item of value){const found=outputDurationSeconds(item);if(found)return found;}}
 else if(value&&typeof value==="object"){
  for(const key of ["durationSeconds","duration_seconds"]){const n=Number(value[key]);if(Number.isFinite(n)&&n>0&&n<=180)return n;}
  if(typeof value.duration==="string"&&value.duration.endsWith("s")){const n=Number(value.duration.slice(0,-1));if(Number.isFinite(n)&&n>0&&n<=180)return n;}
  for(const [key,item] of Object.entries(value))if(key!=="gcsUri"){const found=outputDurationSeconds(item);if(found)return found;}
 }
 return null;
}
/** Direct Vertex AI Veo 3.1 long-running operation adapter; no Gemini/Runway proxy. */
export function createGoogleVeoCloudVideoAdapter({
 projectId=process.env.GOOGLE_CLOUD_PROJECT,location=process.env.GOOGLE_CLOUD_LOCATION||"us-central1",
 model=process.env.GOOGLE_VEO_MODEL||"veo-3.1-generate-001",
 outputStorageUri=process.env.GOOGLE_VEO_OUTPUT_GCS_URI,
 enabled=process.env.GOOGLE_VEO_VIDEO_ENABLED==="true",allowRemote=process.env.GOOGLE_VEO_VIDEO_ALLOW_REMOTE==="true",
 getAccessToken,resolveGcsOutputUrl,resolveActualCost,ingestOutputs,resolveReferenceImageDataUrl=null,fetchImpl=globalThis.fetch,
 outputHosts=String(process.env.GOOGLE_VEO_OUTPUT_HOSTS||"storage.googleapis.com").split(",").map(x=>x.trim()).filter(Boolean),
 timeoutMs=30000
}={}){
 if(!projectId||!ID.test(String(projectId))||!location||!/^[a-z0-9-]{3,40}$/i.test(location)||!MODELS.has(model))throw fail("Google Veo requires a valid project, region and stable Veo 3.1 model ID.","GOOGLE_VEO_CONFIGURATION_INVALID");
 if(typeof outputStorageUri!=="string"||!/^gs:\/\/[a-z0-9][a-z0-9._-]{1,220}\/[a-z0-9/_-]{1,500}$/i.test(outputStorageUri))throw fail("Google Veo requires a private GCS output prefix configured by the server.","GOOGLE_VEO_CONFIGURATION_INVALID");
 if(typeof getAccessToken!=="function"||typeof resolveGcsOutputUrl!=="function"||typeof resolveActualCost!=="function"||typeof ingestOutputs!=="function"||typeof fetchImpl!=="function")throw fail("Google Veo requires server-side token, output URL, cost and private ingestion resolvers.","GOOGLE_VEO_GOVERNANCE_REQUIRED");
 if(!outputHosts.length||outputHosts.some(h=>!/^[a-z0-9.-]{1,253}$/i.test(h)))throw fail("Google Veo output host allowlist is invalid.","GOOGLE_VEO_CONFIGURATION_INVALID");
 const root="https://"+location+"-aiplatform.googleapis.com/v1/projects/"+encodeURIComponent(projectId)+"/locations/"+encodeURIComponent(location)+"/publishers/google/models/"+encodeURIComponent(model);
 const assertEnabled=()=>{if(!enabled)throw fail("Google Veo is disabled.","GOOGLE_VEO_DISABLED");if(!allowRemote)throw fail("Google Veo remote execution requires explicit opt-in.","GOOGLE_VEO_REMOTE_DISABLED");};
 const request=async(url,{method="GET",body,signal}={})=>{
  const token=await getAccessToken();if(typeof token!=="string"||!token.trim())throw fail("Google Cloud access token is unavailable.","GOOGLE_VEO_AUTH_REQUIRED");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs),abort=()=>controller.abort();signal?.addEventListener("abort",abort,{once:true});
  try{let response;try{response=await fetchImpl(url,{method,headers:{authorization:"Bearer "+token,"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal,redirect:"error"});}catch(e){if(e?.name==="AbortError")throw fail("Google Veo request timed out; operation must be reconciled.","VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");throw fail("Google Veo is temporarily unreachable.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE");}
   if(response.status===429){const retry=Number(response.headers?.get?.("retry-after"))||30;throw Object.assign(fail("Google Veo quota or rate limit reached.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE"),{retryAfterSeconds:Math.max(5,Math.min(900,retry))});}
   if(response.status>=500)throw fail("Google Veo returned a temporary server error.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE");
   if(!response.ok)throw fail("Google Veo rejected the request ("+response.status+").","VIDEO_PROVIDER_REQUEST_REJECTED");
   return response.json();
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 };
 return Object.freeze({
  provider:"google-veo",model,minimumPollIntervalMs:10000,
  async prepareInput(input,{job}={}){
   if(input?.provider!=="google-veo"||input?.model!==model||!input.providerInput||typeof input.providerInput!=="object"||Array.isArray(input.providerInput))throw fail("Veo requires a server-validated providerInput object.","VIDEO_JOB_INPUT_MISMATCH");
   const p=input.providerInput,duration=Number(p.durationSeconds),resolution=p.resolution||"720p";
   if(![4,6,8].includes(duration)||!["720p","1080p"].includes(resolution)||!["16:9","9:16"].includes(p.aspectRatio||"16:9"))throw fail("Veo duration, resolution or aspect ratio is unsupported.","VIDEO_JOB_INPUT_INVALID");
   if(typeof p.prompt!=="string"||!p.prompt.trim()||p.prompt.length>1000)throw fail("Veo prompt is invalid.","VIDEO_JOB_INPUT_INVALID");
   const referenceIds=Array.isArray(p.referenceImageAssetIds)?p.referenceImageAssetIds:[];
   if(referenceIds.length>3||referenceIds.some(id=>typeof id!=="string"||!id.trim()||id.length>120)||new Set(referenceIds).size!==referenceIds.length)
    throw fail("Veo accepts at most three unique project-scoped reference image assets.","VIDEO_REFERENCE_IMAGE_INVALID");
   const referenceImages=[];
   if(referenceIds.length){
    if(typeof resolveReferenceImageDataUrl!=="function")throw fail("Veo private reference-image resolver is not registered.","VIDEO_REFERENCE_IMAGE_RESOLVER_REQUIRED");
    if(typeof job?.owner_id!=="string"||typeof job?.project_id!=="string")throw fail("Veo reference images require the immutable job owner and project scope.","VIDEO_REFERENCE_IMAGE_SCOPE_REQUIRED");
    for(const assetId of referenceIds){
     const dataUrl=await resolveReferenceImageDataUrl({assetId,ownerId:job.owner_id,projectId:job.project_id});
     const match=typeof dataUrl==="string"?dataUrl.match(/^data:(image\\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/):null;
     if(!match)throw fail("Veo reference resolver returned an unsupported private image data URL.","VIDEO_REFERENCE_IMAGE_INVALID");
     const bytes=Buffer.from(match[2],"base64");
     if(!bytes.length||bytes.length>20*1024*1024||bytes.toString("base64").replace(/=+$/,"")!==match[2].replace(/=+$/,""))
      throw fail("Veo reference image exceeds the bounded private image limit or has invalid base64.","VIDEO_REFERENCE_IMAGE_INVALID");
     referenceImages.push({image:{bytesBase64Encoded:match[2],mimeType:match[1]},referenceType:"asset"});
    }
   }
   return Object.freeze({provider:"google-veo",model,providerInput:p,requestHash:input.requestHash,referenceImages:Object.freeze(referenceImages)});
  },
  async preflight(input,{job}={}){
   const quote=await resolveActualCost({mode:"estimate",provider:"google-veo",model,input,maxProviderCostUsd:Number(job?.estimated_cost?.amount)});
   if(!quote||quote.available!==true||!Number.isFinite(quote.estimatedUsd)||quote.estimatedUsd<0||quote.currency!=="USD"||!quote.pricingVersion)throw fail("A current model/resolution/audio-specific Veo rate card is required.","VIDEO_BUDGET_COST_UNRESOLVED");
   return {estimatedUsd:quote.estimatedUsd,estimatedCredits:quote.estimatedCustomerCredits??null,maximumCustomerCredits:quote.maximumCustomerCredits??null,maximumCustomerAmountUsd:quote.maximumCustomerAmountUsd??null,maximumProviderCostUsd:quote.maximumProviderCostUsd??null,maximumGrossMargin:quote.maximumGrossMargin??null,commercialPolicySnapshot:quote.commercialPolicySnapshot??null,customerAmountUsd:quote.customerAmountUsd??null,grossMargin:quote.grossMargin??null,currency:quote.currency,model,pricingVersion:quote.pricingVersion,estimated:true,billable:false};
  },
  async submit(prepared,{signal}={}){
   assertEnabled();if(prepared?.provider!=="google-veo"||prepared.model!==model)throw fail("Veo prepared request identity mismatch.","VIDEO_JOB_INPUT_MISMATCH");
   const p=prepared.providerInput;
   const parameters={aspectRatio:p.aspectRatio||"16:9",durationSeconds:p.durationSeconds,resolution:p.resolution||"720p",generateAudio:p.generateAudio!==false,sampleCount:1,storageUri:outputStorageUri};
   if(p.negativePrompt)parameters.negativePrompt=String(p.negativePrompt).slice(0,1000);
   if(Number.isInteger(p.seed)&&p.seed>=0)parameters.seed=p.seed;
   const instance={prompt:p.prompt};if(Array.isArray(prepared.referenceImages)&&prepared.referenceImages.length)instance.referenceImages=prepared.referenceImages;const instances=[instance];
   const operation=await request(root+":predictLongRunning",{method:"POST",body:{instances,parameters},signal});
   const name=operation.name;
   if(typeof name!=="string"||!name.startsWith("projects/"+projectId+"/locations/"+location+"/"))throw fail("Google Veo returned an invalid operation resource name.","VIDEO_PROVIDER_TASK_INVALID");
   return {taskId:name,status:"queued"};
  },
  async getStatus(taskId,{signal}={}){
   assertEnabled();if(typeof taskId!=="string"||!taskId.startsWith("projects/"+projectId+"/locations/"+location+"/"))throw fail("Google Veo operation is outside the configured project and region.","VIDEO_PROVIDER_TASK_INVALID");
   const operation=await request("https://"+location+"-aiplatform.googleapis.com/v1/"+taskId,{signal});
   if(!operation.done)return {status:"running"};
   if(operation.error)return {status:"failed",failure:String(operation.error.message||"Google Veo operation failed.").slice(0,500),failureCode:"GOOGLE_VEO_GENERATION_FAILED"};
   const uris=outputUris(operation.response||operation);
   if(!uris.length||uris.length>4)throw fail("Google Veo completed without a bounded GCS output collection.","VIDEO_OUTPUT_COLLECTION_INVALID");
   const urls=[];
   for(const uri of uris){if(!uri.startsWith("gs://"))throw fail("Google Veo output is not a GCS object URI.","VIDEO_OUTPUT_URL_REJECTED");const signed=await resolveGcsOutputUrl({uri,projectId,location,model});urls.push(safeUrl(signed,outputHosts));}
   const durationSeconds=outputDurationSeconds(operation.response||operation);
   return {status:"succeeded",taskId,outputUrls:urls,provider:"google-veo",model,usage:durationSeconds?{durationSeconds}:null};
  },
  async ingestOutputs(args){return ingestOutputs({...args,provider:"google-veo",model});},
  async resolveActualCost(args){return resolveActualCost({...args,provider:"google-veo",model,mode:"actual"});}
 });
}
