import test from "node:test";
import assert from "node:assert/strict";
import {createHeyGenAvatarVideoAdapter} from "../heygen-avatar-video-adapter.mjs";

function adapter({model="avatar-iv",authorizeAvatar=async()=>({authorized:true,consentVerified:true}),outputUrl="https://cdn.heygen.com/video.mp4",supportedApiEngines=["avatar_v"]}={}){
 const calls=[],costCalls=[];
 const instance=createHeyGenAvatarVideoAdapter({
  apiKey:"test-heygen-key",model,enabled:true,allowRemote:true,
  outputHosts:["cdn.heygen.com"],authorizeAvatar,
  resolveActualCost:async args=>{costCalls.push(args);return args.mode==="estimate"
   ?{available:true,estimatedUsd:0.7,maximumProviderCostUsd:2,currency:"USD",pricingVersion:"heygen-card-v1",rateCardSnapshot:{version:"heygen-card-v1",provider:"heygen",model,currency:"USD"}}
   :{amount:0.54,currency:"USD",evidenceReference:"heygen:task-1:card-v1",pricingVersion:"heygen-card-v1"};},
  ingestOutputs:async args=>({assets:[{assetId:"private-heygen-output"}],usage:args.task?.usage||null}),
  fetchImpl:async(url,options)=>{
   calls.push({url:String(url),options});
   const parsed=new URL(String(url));
   const lookMatch=parsed.pathname.match(/^\/v3\/avatars\/looks\/([^/]+)$/);
   const payload=lookMatch
    ?{data:{id:decodeURIComponent(lookMatch[1]),status:"completed",supported_api_engines:supportedApiEngines}}
    :parsed.pathname==="/v3/videos"?{data:{video_id:"video-123"}}
    :{data:{status:"completed",video_url:outputUrl,duration:12}};
   return new Response(JSON.stringify(payload),{status:200,headers:{"content-type":"application/json"}});
  }
 });
 return {instance,calls,costCalls};
}
const input={provider:"heygen",model:"avatar-iv",requestHash:"c".repeat(64),providerInput:{
 type:"image",image_asset_id:"asset-owned-1",voice_id:"voice-123",script:"Hello from Executive Visuals",
 durationSeconds:12,resolution:"1080p",aspect_ratio:"16:9",expressiveness:"medium"
}};

test("HeyGen Avatar IV requires project-scoped consent and an explicit duration quote",async()=>{
 let authorization;
 const {instance}=adapter({authorizeAvatar:async args=>{authorization=args;return {authorized:true,consentVerified:true};}});
 const prepared=await instance.prepareInput(input,{job:{id:"job-1",owner_id:"owner-1",project_id:"project-1"}});
 assert.equal(authorization.imageAssetId,"asset-owned-1");
 assert.equal(authorization.requireImageConsent,true);
 assert.equal(prepared.durationSeconds,12);
 const quote=await instance.preflight(prepared,{job:{estimated_cost:{amount:2}},quoteLine:{pricingEvidence:{rateCardSnapshot:{version:"heygen-card-v1",provider:"heygen",model:"avatar-iv",currency:"USD"}}}});
 assert.equal(quote.estimatedUsd,0.7);
 await assert.rejects(()=>instance.prepareInput({...input,providerInput:{...input.providerInput,durationSeconds:0}}),{code:"VIDEO_JOB_INPUT_INVALID"});
});

test("HeyGen submits with an idempotency key and returns only allowlisted output URLs",async()=>{
 const {instance,calls,costCalls}=adapter();
 const prepared=await instance.prepareInput(input,{job:{id:"job-1"}});
 const submitted=await instance.submit(prepared,{job:{id:"job-1"}});
 assert.deepEqual(submitted,{taskId:"video-123",status:"queued"});
 assert.equal(calls[0].url,"https://api.heygen.com/v3/videos");
 assert.equal(calls[0].options.headers["Idempotency-Key"],"c".repeat(64));
 const task=await instance.getStatus(submitted.taskId);
 assert.equal(task.status,"succeeded");
 assert.equal(task.usage.durationSeconds,12);
 assert.equal(task.outputUrls[0],"https://cdn.heygen.com/video.mp4");
 const ingested=await instance.ingestOutputs({task});
 assert.equal(ingested.assets[0].assetId,"private-heygen-output");
 const cost=await instance.resolveActualCost({task,providerTaskId:submitted.taskId,job:{estimated_cost:{amount:3}},preflightQuote:{maximumProviderCostUsd:2.25,rateCardSnapshot:{version:"heygen-card-v1"}}});
 assert.equal(cost.amount,0.54);
 assert.equal(costCalls.at(-1).maxProviderCostUsd,2.25);
});

test("HeyGen Avatar V requires consent for the selected avatar and reference look and submits the v3 engine config",async()=>{
 let authorization;
 const {instance,calls}=adapter({model:"avatar-v",authorizeAvatar:async args=>{
  authorization=args;return{authorized:true,consentVerified:true};
 }});
 const avatarVInput={provider:"heygen",model:"avatar-v",requestHash:"d".repeat(64),providerInput:{
  type:"avatar",avatar_id:"avatar_123",voice_id:"voice_123",script:"A product introduction",durationSeconds:30,
  resolution:"1080p",aspect_ratio:"9:16",engine:{type:"avatar_v",reference_look_id:"look_456",more_blinking:true}
 }};
 const prepared=await instance.prepareInput(avatarVInput,{job:{id:"job-v",owner_id:"owner-1",project_id:"project-1"}});
 assert.equal(authorization.avatarId,"avatar_123");
 assert.equal(authorization.referenceLookId,"look_456");
 assert.equal(authorization.requiredApiEngine,"avatar_v");
 assert.equal(prepared.providerInput.engine.type,"avatar_v");
 const quote=await instance.preflight(prepared,{job:{estimated_cost:{amount:3}},quoteLine:{pricingEvidence:{
  rateCardSnapshot:{version:"heygen-avatar-v-card-v1",provider:"heygen",model:"avatar-v",currency:"USD"}
 }}});
 assert.equal(quote.model,"avatar-v");
 const ineligible=adapter({model:"avatar-v",supportedApiEngines:["avatar_iv"]});
 await assert.rejects(()=>ineligible.instance.prepareInput(avatarVInput),{code:"HEYGEN_AVATAR_ENGINE_UNSUPPORTED"});
 await instance.submit(prepared,{job:{id:"job-v"}});
 const submittedCall=calls.find(call=>new URL(call.url).pathname==="/v3/videos");
 assert.equal(calls.filter(call=>new URL(call.url).pathname.startsWith("/v3/avatars/looks/")).length,2);
 const body=JSON.parse(submittedCall.options.body);
 assert.deepEqual(body.engine,{type:"avatar_v",reference_look_id:"look_456",more_blinking:true});
 await assert.rejects(()=>instance.prepareInput({...avatarVInput,providerInput:{...avatarVInput.providerInput,engine:null}}),
  {code:"VIDEO_JOB_INPUT_INVALID"});
});

test("HeyGen revalidates identity and voice consent at submission and makes no provider call after revocation",async()=>{
 let authorizationCalls=0,submissionCalls=0;
 const instance=createHeyGenAvatarVideoAdapter({
  apiKey:"test-key",model:"avatar-iv",enabled:true,allowRemote:true,outputHosts:["cdn.heygen.com"],
  authorizeAvatar:async()=>{authorizationCalls++;return authorizationCalls===1
   ?{authorized:true,consentVerified:true}
   :{authorized:false,consentVerified:false};},
  resolveActualCost:async()=>({available:true,estimatedUsd:0.7,maximumProviderCostUsd:2,currency:"USD",
   pricingVersion:"heygen-card-v1",rateCardSnapshot:{version:"heygen-card-v1"}}),
  ingestOutputs:async()=>({assets:[]}),
  fetchImpl:async()=>{submissionCalls++;return Response.json({data:{video_id:"video-123"}});}
 });
 const prepared=await instance.prepareInput(input,{job:{id:"job-1",owner_id:"owner-1",project_id:"project-1"}});
 assert.equal(authorizationCalls,1);
 await assert.rejects(()=>instance.submit(prepared,{job:{id:"job-1"}}),{code:"HEYGEN_AVATAR_CONSENT_REQUIRED"});
 assert.equal(authorizationCalls,2);
 assert.equal(submissionCalls,0);
});

test("built-in project-scoped consent resolver authorizes Avatar V through the final submission boundary",async()=>{
 const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
 const consent={kind:"authorized",scopes:["likeness","face-animation","voice"],evidenceReference:"signed-release:avatar-v",expiresAt:"2027-01-01"};
 const calls=[];
 const instance=createHeyGenAvatarVideoAdapter({
  apiKey:"test-key",model:"avatar-v",enabled:true,allowRemote:true,outputHosts:["cdn.heygen.com"],
  now:()=>new Date("2026-12-07T00:00:00Z"),
  resolveIdentityProfile:async()=>({id:"identity-1",ownerId,projectId,state:"ready",providerAvatarId:"avatar_123",providerLookId:"look_456",consent}),
  resolvePrivateAsset:async()=>{throw new Error("Avatar V must not resolve an image asset");},
  resolveVoiceProfile:async()=>({id:"voice-profile-1",ownerId,projectId,state:"ready",providerVoiceId:"voice_123",consent}),
  resolveActualCost:async()=>({available:true,estimatedUsd:0.7,maximumProviderCostUsd:2,currency:"USD",pricingVersion:"card-v1",rateCardSnapshot:{version:"card-v1"}}),
  ingestOutputs:async()=>({assets:[]}),
  fetchImpl:async(url,options)=>{calls.push({url:String(url),options});const parsed=new URL(String(url));
   if(parsed.pathname.startsWith("/v3/avatars/looks/"))return Response.json({data:{id:decodeURIComponent(parsed.pathname.split("/").at(-1)),status:"completed",supported_api_engines:["avatar_v"]}});
   if(parsed.pathname==="/v3/videos")return Response.json({data:{video_id:"video-avatar-v"}});
   return Response.json({data:{status:"processing"}});
  }
 });
 const request={provider:"heygen",model:"avatar-v",requestHash:"e".repeat(64),providerInput:{type:"avatar",avatar_id:"avatar_123",
  voice_id:"voice_123",script:"A product introduction",durationSeconds:30,resolution:"1080p",aspect_ratio:"9:16",
  engine:{type:"avatar_v",reference_look_id:"look_456",more_blinking:true}}};
 const prepared=await instance.prepareInput(request,{job:{id:"job-avatar-v",owner_id:ownerId,project_id:projectId}});
 assert.equal(prepared.authorizationContext.requiredApiEngine,"avatar_v");
 const submitted=await instance.submit(prepared,{job:{id:"job-avatar-v"}});
 assert.equal(submitted.taskId,"video-avatar-v");
 assert.equal(calls.filter(x=>new URL(x.url).pathname==="/v3/videos").length,1);
});

test("HeyGen refuses missing identity consent and non-allowlisted output URLs",async()=>{
 const denied=adapter({authorizeAvatar:async()=>({authorized:false,consentVerified:false})});
 await assert.rejects(()=>denied.instance.prepareInput(input),{code:"HEYGEN_AVATAR_CONSENT_REQUIRED"});
 const unsafe=adapter({outputUrl:"https://cdn.heygen.com.attacker.invalid/video.mp4"});
 const prepared=await unsafe.instance.prepareInput(input);
 const submitted=await unsafe.instance.submit(prepared,{job:{id:"job-1"}});
 await assert.rejects(()=>unsafe.instance.getStatus(submitted.taskId),{code:"VIDEO_OUTPUT_URL_REJECTED"});
});

test("built-in HeyGen resolver re-reads authoritative consent and blocks an expired release at submission",async()=>{
 const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
 let identityConsent={kind:"authorized",scopes:["likeness","face-animation","voice"],evidenceReference:"release:avatar:42",expiresAt:"2027-01-01"};
 let providerCalls=0;
 const instance=createHeyGenAvatarVideoAdapter({
  apiKey:"test-key",model:"avatar-iv",enabled:true,allowRemote:true,outputHosts:["cdn.heygen.com"],
  now:()=>new Date("2026-12-07T00:00:00Z"),
  resolveIdentityProfile:async()=>({id:"identity-1",ownerId,projectId,state:"ready",consent:identityConsent}),
  resolvePrivateAsset:async({assetId})=>({id:assetId,ownerId,projectId,state:"ready",mediaType:"image/png"}),
  resolveVoiceProfile:async()=>({id:"voice-profile-1",ownerId,projectId,state:"ready",providerVoiceId:"voice-123",consent:identityConsent}),
  resolveActualCost:async()=>({available:true,estimatedUsd:0.7,maximumProviderCostUsd:2,currency:"USD",pricingVersion:"card-v1",rateCardSnapshot:{version:"card-v1"}}),
  ingestOutputs:async()=>({assets:[]}),
  fetchImpl:async()=>{providerCalls++;return Response.json({data:{video_id:"video-123"}});}
 });
 const prepared=await instance.prepareInput(input,{job:{id:"job-1",owner_id:ownerId,project_id:projectId}});
 identityConsent={...identityConsent,expiresAt:"2026-12-06"};
 await assert.rejects(()=>instance.submit(prepared,{job:{id:"job-1"}}),{code:"IDENTITY_PERMISSION_EXPIRED"});
 assert.equal(providerCalls,0);
});

test("HeyGen avatar adapter can use the built-in project-scoped identity and voice consent resolver",async()=>{
 const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
 const consent={kind:"authorized",scopes:["likeness","face-animation","voice"],evidenceReference:"release:avatar:42",expiresAt:"2027-01-01"};
 const instance=createHeyGenAvatarVideoAdapter({
  apiKey:"test-key",model:"avatar-iv",enabled:true,allowRemote:true,outputHosts:["cdn.heygen.com"],
  now:()=>new Date("2026-12-07T00:00:00Z"),
  resolveIdentityProfile:async()=>({id:"identity-1",ownerId,projectId,state:"ready",consent}),
  resolvePrivateAsset:async({assetId})=>({id:assetId,ownerId,projectId,state:"ready",mediaType:"image/png"}),
  resolveVoiceProfile:async()=>({id:"voice-profile-1",ownerId,projectId,state:"ready",providerVoiceId:"voice-123",consent}),
  resolveActualCost:async()=>({available:true,estimatedUsd:0.7,maximumProviderCostUsd:2,currency:"USD",pricingVersion:"card-v1",rateCardSnapshot:{version:"card-v1"}}),
  ingestOutputs:async()=>({assets:[]}),
  fetchImpl:async()=>Response.json({data:{}})
 });
 const prepared=await instance.prepareInput(input,{job:{id:"job-1",owner_id:ownerId,project_id:projectId}});
 assert.equal(prepared.provider,"heygen");
 await assert.rejects(()=>instance.prepareInput(input,{job:{id:"job-2",owner_id:ownerId,project_id:"33333333-3333-4333-8333-333333333333"}}),
  {code:"HEYGEN_AVATAR_IDENTITY_SCOPE_INVALID"});
});
