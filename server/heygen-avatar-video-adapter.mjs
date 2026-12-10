import {createHeyGenAvatarConsentResolver} from "./heygen-avatar-consent-resolver.mjs";
const fail=(message,code)=>Object.assign(new Error(message),{code});
const ORIGIN="https://api.heygen.com";
const ID=/^[A-Za-z0-9_-]{1,160}$/;
function safeOutput(raw,hosts){
 let url;try{url=new URL(raw);}catch{throw fail("HeyGen returned an invalid video URL.","VIDEO_OUTPUT_URL_REJECTED");}
 if(url.protocol!=="https:"||url.username||url.password||url.port||url.hash||!hosts.some(h=>url.hostname===h||url.hostname.endsWith("."+h)))throw fail("HeyGen output host is not in the configured private-ingestion allowlist.","VIDEO_OUTPUT_URL_REJECTED");
 return url.toString();
}
/** HeyGen v3 avatar video adapter for the shared durable, leased video worker. */
export function createHeyGenAvatarVideoAdapter({
 apiKey=process.env.HEYGEN_API_KEY,model=process.env.HEYGEN_VIDEO_MODEL||"avatar-iv",
 enabled=process.env.HEYGEN_VIDEO_ENABLED==="true",allowRemote=process.env.HEYGEN_VIDEO_ALLOW_REMOTE==="true",
 outputHosts=String(process.env.HEYGEN_OUTPUT_HOSTS||"").split(",").map(x=>x.trim()).filter(Boolean),
 fetchImpl=globalThis.fetch,ingestOutputs,resolveActualCost,authorizeAvatar,
 resolveIdentityProfile,resolvePrivateAsset,resolveVoiceProfile,now=()=>new Date(),timeoutMs=30000
}={}){
 const consentAuthorizer=authorizeAvatar||([resolveIdentityProfile,resolvePrivateAsset,resolveVoiceProfile].every(value=>typeof value==="function")
  ?createHeyGenAvatarConsentResolver({resolveIdentityProfile,resolvePrivateAsset,resolveVoiceProfile,now}):null);
 if(!apiKey||typeof fetchImpl!=="function"||typeof ingestOutputs!=="function"||typeof resolveActualCost!=="function"||typeof consentAuthorizer!=="function")throw fail("HeyGen requires server credentials, private ingestion, cost reconciliation and owner-scoped avatar/voice consent authorization.","HEYGEN_CONFIGURATION_REQUIRED");
 if(!["avatar-v3","avatar-iv","avatar-v"].includes(model)||!outputHosts.length||outputHosts.some(h=>!/^[a-z0-9.-]{1,253}$/i.test(h)))throw fail("HeyGen v3 model or output-host allowlist is invalid.","HEYGEN_CONFIGURATION_INVALID");
 const assertEnabled=()=>{if(!enabled)throw fail("HeyGen avatar generation is disabled.","HEYGEN_DISABLED");if(!allowRemote)throw fail("HeyGen remote execution requires explicit opt-in.","HEYGEN_REMOTE_DISABLED");};
 const request=async(path,{method="GET",body,headers={},signal}={})=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);const abort=()=>controller.abort();signal?.addEventListener("abort",abort,{once:true});
  try{
   let response;try{response=await fetchImpl(ORIGIN+path,{method,headers:{"x-api-key":apiKey,"content-type":"application/json",...headers},...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal,redirect:"error"});}
   catch(e){if(e?.name==="AbortError")throw fail("HeyGen request timed out; submission outcome requires reconciliation.","VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");throw fail("HeyGen is temporarily unreachable.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE");}
   if(response.status===429){const retry=Number(response.headers?.get?.("retry-after"))||30;throw Object.assign(fail("HeyGen concurrency or rate limit reached.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE"),{retryAfterSeconds:Math.max(5,Math.min(900,retry))});}
   if(response.status>=500)throw fail("HeyGen returned a temporary server error.","VIDEO_PROVIDER_SUBMISSION_RETRYABLE");
   if(!response.ok)throw fail("HeyGen rejected the request ("+response.status+").","VIDEO_PROVIDER_REQUEST_REJECTED");
   return response.status===204?{}:await response.json();
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 };
 const unwrap=p=>p?.data&&typeof p.data==="object"?p.data:p;
 const resolveAvatarLook=async(lookId,signal)=>{
  const look=unwrap(await request("/v3/avatars/looks/"+encodeURIComponent(lookId),{signal}));
  if(!look||look.id!==lookId||look.status!=="completed"||!Array.isArray(look.supported_api_engines))
   throw fail("HeyGen avatar look metadata is incomplete or the selected look is not ready.","HEYGEN_AVATAR_LOOK_UNVERIFIED");
  return look;
 };
 return Object.freeze({
  provider:"heygen",model,minimumPollIntervalMs:15000,
  async prepareInput(input,context){
   if(input?.provider!=="heygen"||input?.model!==model||!input.providerInput||typeof input.providerInput!=="object"||Array.isArray(input.providerInput))throw fail("HeyGen requires a server-validated v3 providerInput object.","VIDEO_JOB_INPUT_MISMATCH");
   const p=input.providerInput;
   const durationSeconds=Number(p.durationSeconds??p.duration_seconds);
   if(!Number.isFinite(durationSeconds)||durationSeconds<1||durationSeconds>300)throw fail("HeyGen requires an explicit bounded duration estimate for its exact video rate card.","VIDEO_JOB_INPUT_INVALID");
   if(typeof p.voice_id!=="string"||!ID.test(p.voice_id)||(typeof p.script!=="string"&&!p.audio_url&&!p.audio_asset_id)||typeof p.script==="string"&&(!p.script.trim()||p.script.length>50000))
    throw fail("HeyGen requires a valid voice ID and script or authorized audio input.","VIDEO_JOB_INPUT_INVALID");
   let providerInput;
   let identity;
   let authorizationContext;
   if(model==="avatar-iv"){
    if(p.type!=="image"||typeof p.image_asset_id!=="string"||!ID.test(p.image_asset_id)||p.audio_url||p.audio_asset_id)
     throw fail("Avatar IV requires a project-owned image asset ID, script and voice ID; external image URLs are not accepted.","VIDEO_JOB_INPUT_INVALID");
    authorizationContext={job:Object.freeze({owner_id:context?.job?.owner_id,project_id:context?.job?.project_id}),avatarId:null,imageAssetId:p.image_asset_id,voiceId:p.voice_id,operation:"avatar_iv",requireImageConsent:true};
    identity=await consentAuthorizer(authorizationContext);
    providerInput={type:"image",image:{type:"asset_id",asset_id:p.image_asset_id},script:p.script,voice_id:p.voice_id,resolution:p.resolution||"1080p",aspect_ratio:p.aspect_ratio||"auto",...(p.motion_prompt?{motion_prompt:String(p.motion_prompt).slice(0,1000)}:{}),expressiveness:p.expressiveness||"low"};
   }else if(model==="avatar-v"){
    if(p.type!=="avatar"||typeof p.avatar_id!=="string"||!ID.test(p.avatar_id)||
       !p.engine||p.engine.type!=="avatar_v"||typeof p.engine.reference_look_id!=="string"||!ID.test(p.engine.reference_look_id)||
       typeof p.script!=="string"||!p.script.trim()||p.script.length>50000)
     throw fail("HeyGen Avatar V requires a selected avatar, reference look, voice and script.","VIDEO_JOB_INPUT_INVALID");
    assertEnabled();
    authorizationContext={job:Object.freeze({owner_id:context?.job?.owner_id,project_id:context?.job?.project_id}),avatarId:p.avatar_id,referenceLookId:p.engine.reference_look_id,
     voiceId:p.voice_id,operation:"avatar_video",requiredApiEngine:"avatar_v"};
    identity=await consentAuthorizer(authorizationContext);
    const [avatarLook,referenceLook]=await Promise.all([
     resolveAvatarLook(p.avatar_id,context?.signal),resolveAvatarLook(p.engine.reference_look_id,context?.signal)
    ]);
    if(!avatarLook.supported_api_engines.includes("avatar_v")||!referenceLook.supported_api_engines.includes("avatar_v"))
     throw fail("Both the selected HeyGen avatar and reference look must explicitly support Avatar V.","HEYGEN_AVATAR_ENGINE_UNSUPPORTED");
    providerInput={type:"avatar",avatar_id:p.avatar_id,script:p.script,voice_id:p.voice_id,
     resolution:p.resolution||"1080p",aspect_ratio:p.aspect_ratio||"16:9",
     engine:{type:"avatar_v",reference_look_id:p.engine.reference_look_id,more_blinking:p.engine.more_blinking===true},
     ...(p.motion_prompt?{motion_prompt:String(p.motion_prompt).slice(0,1000)}:{})};
   }else{
    if(p.type!=="avatar"||typeof p.avatar_id!=="string"||!ID.test(p.avatar_id))
     throw fail("Legacy HeyGen avatar videos require a valid avatar ID.","VIDEO_JOB_INPUT_INVALID");
    authorizationContext={job:Object.freeze({owner_id:context?.job?.owner_id,project_id:context?.job?.project_id}),avatarId:p.avatar_id,voiceId:p.voice_id,operation:"avatar_video"};
    identity=await consentAuthorizer(authorizationContext);
    providerInput=input.providerInput;
   }
   if(!identity||identity.authorized!==true||identity.consentVerified!==true)throw fail("Image/avatar and voice identity must be authorized with verified consent for this project.","HEYGEN_AVATAR_CONSENT_REQUIRED");
   if(model==="avatar-iv"&&(!["720p","1080p"].includes(providerInput.resolution)||!["auto","16:9","9:16","1:1"].includes(providerInput.aspect_ratio)||!["low","medium","high"].includes(providerInput.expressiveness)))throw fail("Avatar IV resolution, aspect ratio or expressiveness is invalid.","VIDEO_JOB_INPUT_INVALID");
   if(model==="avatar-v"&&(!["720p","1080p"].includes(providerInput.resolution)||!["auto","16:9","9:16","4:5","5:4","1:1"].includes(providerInput.aspect_ratio)))throw fail("Avatar V resolution or aspect ratio is invalid.","VIDEO_JOB_INPUT_INVALID");
   return Object.freeze({provider:"heygen",model,providerInput,durationSeconds,requestHash:input.requestHash,jobId:context?.job?.id,
    authorizationContext:Object.freeze(authorizationContext)});
  },
  async preflight(input,{job,quoteLine}={}){
   const rateCardSnapshot=quoteLine?.pricingEvidence?.rateCardSnapshot;
   const quote=await resolveActualCost({mode:"estimate",provider:"heygen",model,input,maxProviderCostUsd:Number(job?.estimated_cost?.amount),rateCardSnapshot});
   if(!quote||quote.available!==true||!Number.isFinite(quote.estimatedUsd)||quote.estimatedUsd<=0||quote.currency!=="USD"||!quote.pricingVersion||!quote.rateCardSnapshot)throw fail("HeyGen requires the immutable approved USD workflow rate-card snapshot before submission.","VIDEO_BUDGET_COST_UNRESOLVED");
   return {provider:"heygen",estimatedUsd:quote.estimatedUsd,priceCeilingCredits:null,priceCeilingUsd:quote.maximumProviderCostUsd,maximumProviderCostUsd:quote.maximumProviderCostUsd,currency:quote.currency,model,pricingVersion:quote.pricingVersion,rateCardSnapshot:quote.rateCardSnapshot,estimated:true,billable:false};
  },
  async submit(prepared,{job,signal}={}){
   assertEnabled();if(prepared?.provider!=="heygen"||prepared.model!==model||!prepared.providerInput||!prepared.authorizationContext)throw fail("HeyGen prepared request identity or consent context is missing.","VIDEO_JOB_INPUT_MISMATCH");
   const idempotencyKey=String(prepared.requestHash||job?.id||"").slice(0,200);if(!/^[a-f0-9]{64}$/.test(idempotencyKey))throw fail("HeyGen requires a canonical SHA-256 request hash for idempotent submission.","VIDEO_JOB_INPUT_INVALID");
   const latestConsent=await consentAuthorizer(prepared.authorizationContext);
   if(!latestConsent||latestConsent.authorized!==true||latestConsent.consentVerified!==true)throw fail("HeyGen identity and voice consent must still be valid at the provider submission boundary.","HEYGEN_AVATAR_CONSENT_REQUIRED");
   const payload=await request("/v3/videos",{method:"POST",body:prepared.providerInput,headers:{"Idempotency-Key":idempotencyKey},signal});
   const data=unwrap(payload),id=data.video_id||data.id;
   if(typeof id!=="string"||!ID.test(id))throw fail("HeyGen returned an invalid video task ID.","VIDEO_PROVIDER_TASK_INVALID");
   return {taskId:id,status:"queued"};
  },
  async getStatus(taskId,{signal}={}){
   assertEnabled();if(typeof taskId!=="string"||!ID.test(taskId))throw fail("HeyGen video task ID is invalid.","VIDEO_PROVIDER_TASK_INVALID");
   const payload=unwrap(await request("/v3/videos/"+encodeURIComponent(taskId),{signal}));
   const status=String(payload.status||"").toLowerCase();
   if(["queued","pending","waiting"].includes(status))return {taskId,status:"queued"};
   if(["processing","rendering","running"].includes(status))return {taskId,status:"running"};
   if(["failed","error"].includes(status))return {taskId,status:"failed",failure:String(payload.error?.message||payload.error||"HeyGen rendering failed.").slice(0,500),failureCode:"HEYGEN_VIDEO_FAILED"};
   if(["completed","succeeded","success"].includes(status)){
    const url=payload.video_url||payload.download_url;
    if(typeof url!=="string")throw fail("HeyGen completed without a downloadable video URL.","VIDEO_OUTPUT_COLLECTION_INVALID");
    return {status:"succeeded",taskId,outputUrls:[safeOutput(url,outputHosts)],provider:"heygen",model,usage:{durationSeconds:Number(payload.duration)||null}};
   }
   return {taskId,status:"running"};
  },
  async ingestOutputs(args){return ingestOutputs({...args,provider:"heygen",model});},
  async resolveActualCost(args){return resolveActualCost({...args,provider:"heygen",model,mode:"actual",maxProviderCostUsd:Number(args.preflightQuote?.maximumProviderCostUsd??args.job?.estimated_cost?.amount),rateCardSnapshot:args.preflightQuote?.rateCardSnapshot});}
 });
}
