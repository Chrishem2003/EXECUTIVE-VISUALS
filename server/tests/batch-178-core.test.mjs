import test from "node:test";
import assert from "node:assert/strict";
import { quoteProviderOperation, assertQuoteBinding } from "../provider-operation-pricing.mjs";
import { sanitizeSvg } from "../svg-artifact-sanitizer.mjs";
import { recommendCreativeModels } from "../creative-model-router.mjs";
import { createReplicateCloudVideoAdapter } from "../replicate-cloud-video-adapter.mjs";
import { createElevenLabsAudioAdapter } from "../elevenlabs-audio-adapter.mjs";
import { createHeyGenAvatarVideoAdapter } from "../heygen-avatar-video-adapter.mjs";
import { createGoogleVeoCloudVideoAdapter } from "../google-veo-cloud-video-adapter.mjs";
import { createProviderOperationCostResolver } from "../provider-operation-cost-resolver.mjs";
import { openDatabase } from "../db.mjs";
import { createBatch178Persistence } from "../batch-178-persistence.mjs";
import { createNeonBatch178Repositories } from "../neon-batch178-repositories.mjs";

test("provider operation quote binds exact model, operation, unit and fresh pricing",()=>{
 const pricingRecords=[{provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",currency:"USD",sourceUrl:"https://elevenlabs.io/pricing",version:"2026-11",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"characters",amountPerUnit:0.00003,marginFloor:0.25}];
 const quote=quoteProviderOperation({provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",quantity:1000,unit:"characters",pricingRecords,marginMarkup:0.3,now:new Date("2026-11-30T00:00:00Z")});
 assert.equal(quote.available,true);assert.equal(quote.providerCost,0.03);assert.equal(quote.customerAmount,0.039);
 assert.equal(quoteProviderOperation({provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",quantity:1000,unit:"seconds",pricingRecords,marginMarkup:0.3,now:new Date("2026-11-30T00:00:00Z")}).available,false);
 assert.throws(()=>assertQuoteBinding({quote,requestHash:"a",approvedRequestHash:"b",approvedQuoteId:"q",reservationId:"r"}),{code:"PROVIDER_APPROVAL_REQUIRED"});
 assert.equal(assertQuoteBinding({quote,requestHash:"a",approvedRequestHash:"a",approvedQuoteId:"q",reservationId:"r",now:new Date("2026-11-30T00:00:00Z")}),true);
});

test("SVG sanitizer permits bounded local vectors and rejects active content",()=>{
 const safe=sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0 L10 10" fill="#fff"/></svg>');
 assert.match(safe,/<path/);
 assert.throws(()=>sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),{code:"SVG_ARTIFACT_REJECTED"});
 assert.throws(()=>sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>'),{code:"SVG_ARTIFACT_REJECTED"});
 assert.throws(()=>sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path onload="alert(1)" d="M0 0"/></svg>'),{code:"SVG_ARTIFACT_REJECTED"});
});

test("creative model router requires live capability, verified price and benchmark evidence",()=>{
 const providers=[{id:"p",enabled:true,availability:"ready",models:[{id:"m",availability:"ready",executionVerified:true,capabilities:{textToVideo:true},verifiedQuote:{available:true,amount:0.5,currency:"USD",expiresAt:"2026-12-01T00:00:00Z",pricingVersion:"r1"}}]}];
 const benchmarks=[{id:"b",provider:"p",model:"m",operation:"video.generate",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",qualityScore:90,successRate:0.99,p95LatencyMs:10000}];
 const result=recommendCreativeModels({request:{operation:"video.generate",capabilities:["textToVideo"],maxProviderCost:1},providers,benchmarks,now:new Date("2026-11-30T00:00:00Z")});
 assert.equal(result.recommendations[0].model,"m");assert.equal(result.executionStarted,false);assert.equal(result.requiresHumanApproval,true);
});

test("Replicate adapter pins version, requires approval metadata and polls async predictions",async()=>{
 const calls=[];
 const adapter=createReplicateCloudVideoAdapter({
  model:"owner/video-model",version:"a".repeat(64),apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],costPerSecond:"0.01",pricingVersion:"rate-1",
  ingestOutputs:async()=>({assetIds:["asset-1"]}),
  resolveActualCost:async({mode})=>mode==="estimate"
   ?({available:true,estimatedUsd:0.02,currency:"USD",pricingVersion:"rate-1"})
   :({amount:0.02,currency:"USD",evidenceReference:"replicate:receipt:pred_123"}),
  fetchImpl:async(url,init)=>{calls.push({url,init});if(init.method==="POST")return {ok:true,status:201,json:async()=>({id:"pred_123",status:"starting"})};return {ok:true,status:200,json:async()=>({id:"pred_123",status:"succeeded",output:{video:{url:"https://replicate.delivery/video.mp4"}},metrics:{predict_time:2}})};}
 });
 const input={provider:"replicate",model:"owner/video-model",requestHash:"b".repeat(64),providerInput:{prompt:"test",durationSeconds:2}};
 const quote=await adapter.preflight(input);
 assert.equal(quote.billable,false);
 const submitted=await adapter.submit(input);
 assert.equal(submitted.taskId,"pred_123");
 const status=await adapter.getStatus("pred_123");
 assert.equal(status.status,"succeeded");assert.deepEqual(status.outputUrls,["https://replicate.delivery/video.mp4"]);
 assert.match(calls[0].init.body,/"version":"aaaaaaaa/);
});

test("ElevenLabs fails closed before voice lookup when disabled",async()=>{
 let calls=0;
 const adapter=createElevenLabsAudioAdapter({apiKey:"test",enabled:false,allowRemote:false,fetchImpl:async()=>{calls++;throw new Error("must not call");},
  authorizeAndReserve:async()=>({approved:true,quoteId:"q",reservationId:"r"}),settleActualCost:async()=>({settled:true}),releaseReservation:async()=>{},
  resolveVoice:async()=>{calls++;return {authorized:true,consentVerified:true,voiceId:"voice_1"};},ingestPrivateAudio:async()=>({assetId:"a"}),
  rateCard:{version:"r1",sourceUrl:"https://elevenlabs.io/pricing"}});
 await assert.rejects(()=>adapter.generateSpeech({text:"hello",voiceId:"voice_1"}),{code:"ELEVENLABS_DISABLED"});
 assert.equal(calls,0);
});

test("HeyGen v3 and direct Veo preflight are estimates, never billable receipts",async()=>{
 const heygen=createHeyGenAvatarVideoAdapter({apiKey:"test",model:"avatar-v3",enabled:true,allowRemote:true,outputHosts:["heygen.com"],fetchImpl:async()=>{throw new Error("no network");},
  ingestOutputs:async()=>({assetIds:["a"]}),authorizeAvatar:async()=>({authorized:true,consentVerified:true}),
  resolveActualCost:async()=>({available:true,estimatedUsd:0.4,currency:"USD",pricingVersion:"h1"})});
 const preparedHeygen=await heygen.prepareInput({provider:"heygen",model:"avatar-v3",requestHash:"c".repeat(64),providerInput:{type:"avatar",avatar_id:"avatar_1",voice_id:"voice_1",script:"Hello",durationSeconds:10}},{job:{id:"job_1"}});
 assert.equal(preparedHeygen.model,"avatar-v3");
 const h=await heygen.preflight({provider:"heygen",model:"avatar-v3",providerInput:{durationSeconds:10}});
 assert.equal(h.billable,false);
 const veo=createGoogleVeoCloudVideoAdapter({projectId:"project-123",location:"us-central1",model:"veo-3.1-generate-001",outputStorageUri:"gs://executive-visuals-staging/veo-output",enabled:true,allowRemote:true,
  getAccessToken:async()=>"token",resolveGcsOutputUrl:async()=> "https://storage.googleapis.com/bucket/video.mp4",resolveActualCost:async()=>({available:true,estimatedUsd:0.8,currency:"USD",pricingVersion:"v1"}),
  ingestOutputs:async()=>({assetIds:["v"]}),fetchImpl:async()=>{throw new Error("no network");},outputHosts:["storage.googleapis.com"]});
 const v=await veo.preflight({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{durationSeconds:8,resolution:"1080p",generateAudio:true}});
 assert.equal(v.billable,false);
});

test("unified provider cost resolver uses exact rate cards and task-reported usage",async()=>{
 const pricingRecords=[{provider:"heygen",model:"avatar-v3",operation:"video.generate",currency:"USD",sourceUrl:"https://www.heygen.com/pricing",version:"h1",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"seconds",amountPerUnit:0.08,minimumAmount:0,marginFloor:0}];
 const resolve=createProviderOperationCostResolver({pricingRecords,provider:"heygen",model:"avatar-v3",operation:"video.generate",unit:"seconds",usageFields:["input.durationSeconds","usage.durationSeconds"],creditsPerUsd:1000,now:()=>new Date("2026-11-30T00:00:00Z")});
 const estimate=await resolve({mode:"estimate",input:{providerInput:{durationSeconds:10}}});
 assert.equal(estimate.estimatedUsd,0.8);assert.equal(estimate.billable,false);
 const actual=await resolve({mode:"actual",providerTaskId:"video_123",task:{usage:{durationSeconds:9}}});
 assert.equal(actual.amount,0.72);assert.equal(actual.actualCredits,720);assert.match(actual.evidenceReference,/video_123/);
 await assert.rejects(()=>resolve({mode:"actual",task:{usage:{}}}),{code:"VIDEO_BUDGET_COST_UNRESOLVED"});
});

test("ElevenLabs SFX v3 uses the documented text field and private settlement path",async()=>{
 let requestBody;
 const adapter=createElevenLabsAudioAdapter({apiKey:"test",enabled:true,allowRemote:true,rateCards:{"sound_effect.generate":{version:"sfx-v3",sourceUrl:"https://elevenlabs.io/pricing"}},
  authorizeAndReserve:async({rateCard})=>{assert.equal(rateCard.version,"sfx-v3");return {approved:true,quoteId:"q1",reservationId:"r1"};},settleActualCost:async()=>({settled:true,reference:"receipt-1"}),releaseReservation:async()=>{},
  resolveVoice:async()=>({authorized:true,consentVerified:true,voiceId:"v1"}),ingestPrivateAudio:async()=>({assetId:"audio-1"}),
  fetchImpl:async(_url,init)=>{requestBody=JSON.parse(init.body);return {ok:true,status:200,headers:{get:name=>name==="character-cost"?"17":null},arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer};}});
 const result=await adapter.generateSoundEffect({prompt:"A cinematic whoosh",durationSeconds:2,ownerId:"123e4567-e89b-42d3-a456-426614174000",projectId:"223e4567-e89b-42d3-a456-426614174000"});
 assert.equal(requestBody.text,"A cinematic whoosh");assert.equal(requestBody.text_prompt,undefined);assert.equal(result.assetId,"audio-1");
});

test("ElevenLabs dubbing persists external project and internal project scope separately",async()=>{
 let persisted;
 const ownerId="123e4567-e89b-42d3-a456-426614174000",projectId="223e4567-e89b-42d3-a456-426614174000",sourceAssetId="323e4567-e89b-42d3-a456-426614174000";
 const adapter=createElevenLabsAudioAdapter({apiKey:"test",enabled:true,allowRemote:true,rateCards:{"dubbing.create":{version:"dub-v2",sourceUrl:"https://elevenlabs.io/pricing"}},
  authorizeAndReserve:async({rateCard})=>{assert.equal(rateCard.version,"dub-v2");return {approved:true,quoteId:"q1",reservationId:"r1"};},settleActualCost:async()=>({settled:true}),releaseReservation:async()=>{},
  resolveVoice:async()=>({authorized:true,consentVerified:true,voiceId:"v1"}),ingestPrivateAudio:async()=>({assetId:"a1"}),
  resolveAuthorizedAsset:async()=>({authorized:true,ownerId,projectId,assetId:sourceAssetId,downloadUrl:"https://storage.googleapis.com/private/source.mp4",durationSeconds:30}),
  recordDubbingSubmission:async()=>({created:true}),markDubbingSubmissionFailure:async()=>({state:"failed"}),
  persistDubbingTask:async value=>{persisted=value;},
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"r1",ownerId:"owner-1"}),
  fetchImpl:async(_url,init)=>{assert.equal(init.method,"POST");assert.equal(init.body.get("target_language"),"fr");assert.equal(init.body.get("model_id"),"dubbing_v2");return {ok:true,status:201,json:async()=>({project_id:"proj_123",language_ids:["lang_123"],status:"queued"})};}});
 const result=await adapter.createDubbing({sourceAssetId,targetLanguage:"fr",sourceLanguage:"en",ownerId,projectId});
 assert.equal(result.projectId,"proj_123");assert.equal(persisted.projectId,"proj_123");assert.equal(persisted.projectScopeId,projectId);assert.equal(persisted.sourceAudioSeconds,30);
});

test("direct Google Veo submits to private GCS and reports output usage for settlement",async()=>{
 const requests=[];
 const adapter=createGoogleVeoCloudVideoAdapter({projectId:"project-123",location:"us-central1",model:"veo-3.1-generate-001",outputStorageUri:"gs://executive-visuals-staging/veo-output",enabled:true,allowRemote:true,
  getAccessToken:async()=>"token",resolveGcsOutputUrl:async({uri})=>"https://storage.googleapis.com/"+uri.slice(5),
  resolveActualCost:async({mode})=>mode==="estimate"?({available:true,estimatedUsd:0.8,currency:"USD",pricingVersion:"v1"}):({amount:0.8,currency:"USD",evidenceReference:"veo:receipt:op-1"}),
  ingestOutputs:async()=>({assetIds:["v"]}),outputHosts:["storage.googleapis.com"],
  fetchImpl:async(url,init)=>{requests.push({url,init});return {ok:true,status:200,json:async()=>init.method==="POST"?({name:"projects/project-123/locations/us-central1/operations/op-1"}):({done:true,response:{predictions:[{videos:[{gcsUri:"gs://executive-visuals-staging/veo-output/clip.mp4",duration:"8s"}]}]}})};}});
 const input={provider:"google-veo",model:"veo-3.1-generate-001",requestHash:"d".repeat(64),providerInput:{prompt:"A cinematic mountain sunrise",durationSeconds:8,resolution:"1080p"}};
 const prepared=await adapter.prepareInput(input);
 const submitted=await adapter.submit(prepared);
 assert.match(requests[0].init.body,/storageUri/);
 assert.ok(requests[0].init.body.includes("gs://executive-visuals-staging/"));
 const status=await adapter.getStatus(submitted.taskId);
 assert.equal(status.status,"succeeded");assert.equal(status.usage.durationSeconds,8);
 assert.deepEqual(status.outputUrls,["https://storage.googleapis.com/executive-visuals-staging/veo-output/clip.mp4"]);
});

test("Batch 178 audio and localization repositories persist tenant-scoped idempotent work",()=>{
 const db=openDatabase(":memory:");
 try{
  db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run("owner-1","owner@example.test");
  db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run("owner-2","other@example.test");
  db.prepare("INSERT INTO projects(id,owner_id,name) VALUES(?,?,?)").run("project-1","owner-1","Staging project");
  db.prepare("INSERT INTO assets(id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_path) VALUES(?,?,?,?,?,?,?,?)")
   .run("asset-1","owner-1","project-1","source.mp4","video/mp4",1024,"a".repeat(64),"/private/source.mp4");
  const store=createBatch178Persistence({db});
  const journal=store.audio.recordDubbingSubmission({ownerId:"owner-1",projectScopeId:"project-1",provider:"elevenlabs",operation:"dubbing.create",requestHash:"b".repeat(64),sourceAssetId:"asset-1",targetLanguage:"fr",sourceLanguage:"en",sourceAudioSeconds:30,quoteId:"quote-1",reservationId:"reservation-1",rateCardVersion:"rate-v1"});
  assert.equal(journal.created,true);
  assert.throws(()=>store.audio.recordDubbingSubmission({ownerId:"owner-1",projectScopeId:"project-1",provider:"elevenlabs",operation:"dubbing.create",requestHash:"b".repeat(64),sourceAssetId:"asset-1",targetLanguage:"fr",sourceAudioSeconds:30,quoteId:"quote-2",reservationId:"reservation-2",rateCardVersion:"rate-v1"}),{code:"ELEVENLABS_SUBMISSION_REPLAY"});
  const task=store.audio.persistDubbingTask({ownerId:"owner-1",projectScopeId:"project-1",requestHash:"b".repeat(64),projectId:"proj_external",languageId:"lang_external"});
  assert.equal(task.providerProjectId,"proj_external");
  assert.equal(store.audio.getDubbingTask({ownerId:"owner-1",projectId:"proj_external",languageId:"lang_external",projectScopeId:"project-1"}).state,"submitted");
  assert.deepEqual(store.audio.claimDubbingCompletion({ownerId:"owner-1",projectId:"proj_external",languageId:"lang_external",projectScopeId:"project-1"}),{claimed:true,reason:null});
  assert.deepEqual(store.audio.claimDubbingCompletion({ownerId:"owner-1",projectId:"proj_external",languageId:"lang_external",projectScopeId:"project-1"}),{claimed:false,reason:"already_claimed_or_terminal"});
  assert.equal(store.audio.getDubbingTask({ownerId:"owner-1",projectId:"proj_external",languageId:"lang_external",projectScopeId:"project-1"}).state,"processing");
  const locale=store.localization.createLocale({ownerId:"owner-1",projectId:"project-1",sourceAssetId:"asset-1",sourceLocale:"en",targetLocale:"fr",glossaryVersion:"glossary-v1",voiceConsentRef:"consent-1",stages:[{name:"transcribe",status:"queued"},{name:"translate",status:"queued"},{name:"human_review",status:"awaiting_review"}]});
  assert.equal(locale.targetLocale,"fr");
  const claim=store.localization.claimStage({ownerId:"owner-1",projectId:"project-1",targetLocale:"fr",stage:"transcribe",workerId:"worker-1"});
  assert.equal(claim.claimed,true);
  store.localization.finishStage({ownerId:"owner-1",projectId:"project-1",targetLocale:"fr",stage:"transcribe",claim,result:{transcriptAssetId:"transcript-1"}});
  assert.equal(store.localization.getLocale({ownerId:"owner-1",projectId:"project-1",targetLocale:"fr"}).stages[0].status,"completed");
  assert.throws(()=>store.localization.finishStage({ownerId:"owner-1",projectId:"project-1",targetLocale:"fr",stage:"human_review",reviewerId:"owner-1",approved:true}),{code:"LOCALIZATION_REVIEW_REQUIRED"});
  const vector=store.vectors.create({ownerId:"owner-1",projectId:"project-1",title:"Logo",svg:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#fff"/></svg>',width:100,height:100});
  assert.equal(vector.revision,1);assert.equal(store.vectors.list({ownerId:"owner-1",projectId:"project-1"}).length,1);
  assert.equal(store.vectors.list({ownerId:"owner-2",projectId:"project-1"}).length,0);
  assert.equal(store.vectors.get({ownerId:"owner-2",projectId:"project-1",artifactId:vector.id}),null);
  assert.throws(()=>store.vectors.create({ownerId:"owner-1",projectId:"project-1",title:"Unsafe",svg:'<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>'}),{code:"SVG_ARTIFACT_REJECTED"});
 }finally{db.close();}
});

test("HeyGen Avatar IV uses a project-owned image asset and consent gate",async()=>{
 const calls=[];
 const adapter=createHeyGenAvatarVideoAdapter({apiKey:"test",model:"avatar-iv",enabled:true,allowRemote:true,outputHosts:["heygen.com"],
  authorizeAvatar:async args=>{assert.equal(args.imageAssetId,"image-asset-1");assert.equal(args.requireImageConsent,true);return {authorized:true,consentVerified:true};},
  ingestOutputs:async()=>({assetIds:["private-video-1"]}),
  resolveActualCost:async()=>({available:true,estimatedUsd:1,currency:"USD",pricingVersion:"heygen-rate-v1"}),
  fetchImpl:async(url,init)=>{calls.push({url,init});return {ok:true,status:200,json:async()=>({data:{video_id:"video_task_1"}})};}
 });
 const prepared=await adapter.prepareInput({provider:"heygen",model:"avatar-iv",requestHash:"e".repeat(64),providerInput:{type:"image",image_asset_id:"image-asset-1",script:"Welcome to our product.",voice_id:"voice-1",resolution:"1080p",aspect_ratio:"16:9",expressiveness:"medium"}},{job:{id:"job-1"}});
 assert.equal(prepared.providerInput.type,"image");assert.equal(prepared.providerInput.image.type,"asset_id");
 const submitted=await adapter.submit(prepared,{job:{id:"job-1"}});
 assert.equal(submitted.taskId,"video_task_1");assert.equal(calls[0].url,"https://api.heygen.com/v3/videos");
 assert.equal(JSON.parse(calls[0].init.body).image.asset_id,"image-asset-1");
});

test("Neon Batch 178 repository exposes forced-RLS readiness and atomic dubbing completion claims",async()=>{
 let completionClaimed=false;
 const ownerId="22222222-2222-4222-8222-222222222222";
 const pool={
  query:async()=>({rows:[{audio:true,localization:true,vectors:true,
   audio_forced_rls:true,localization_forced_rls:true,vectors_forced_rls:true,
   audio_owner_policy:true,localization_owner_policy:true,vectors_owner_policy:true,audio_completion_claim:true,audio_completion_lease:true,audio_completion_checkpoint:true,audio_api_schema_usage:true,audio_worker_schema_usage:true}]}),
  connect:async()=>({query:async(sql)=>{
   if(String(sql).startsWith("UPDATE executive_visuals.provider_audio_submissions")){
    if(completionClaimed)return {rowCount:0,rows:[]};
    completionClaimed=true;return {rowCount:1,rows:[{id:"audio-task-1",completion_checkpoint:"none",output_asset_id:null,completion_attempt_count:1}]};
   }
   return {rowCount:0,rows:[]};
  },release(){}})
 };
 const repositories=createNeonBatch178Repositories({pool});
 const status=await repositories.checkReadiness();
 assert.equal(status.backend,"neon-postgres");assert.equal(status.branch,"executive-visuals-staging");assert.equal(status.ready,true);
 const first=await repositories.audio.claimDubbingCompletion({ownerId,projectId:"provider-project",languageId:"language-1",workerId:"batch178-test-worker",leaseSeconds:90});
 assert.equal(first.claimed,true);assert.equal(first.attemptCount,1);assert.match(first.claimToken,/^[0-9a-f-]{36}$/i);
 const replay=await repositories.audio.claimDubbingCompletion({ownerId,projectId:"provider-project",languageId:"language-1",workerId:"batch178-test-worker-2",leaseSeconds:90});
 assert.equal(replay.claimed,false);
});

test("ElevenLabs dubbing completion is atomically claimed, privately ingested and settled once",async()=>{
 const ownerId="423e4567-e89b-42d3-a456-426614174000",projectScopeId="523e4567-e89b-42d3-a456-426614174000";
 let task={provider:"elevenlabs",ownerId,projectScopeId,reservationId:"reservation-1",state:"submitted",sourceAssetId:"623e4567-e89b-42d3-a456-426614174000",requestHash:"f".repeat(64),sourceAudioSeconds:30};
 let claimCount=0,downloadCount=0,settlementCount=0,assetCount=0,checkpointCount=0;
 const adapter=createElevenLabsAudioAdapter({
  apiKey:"test-key",enabled:true,allowRemote:true,
  rateCards:{"dubbing.create":{"dubbing_v2":{version:"eleven-dub-v1",sourceUrl:"https://elevenlabs.io/pricing"}}},
  authorizeAndReserve:async()=>({approved:true,reservationId:"reservation-1",quoteId:"quote-1"}),
  settleActualCost:async()=>{settlementCount++;return {settled:true,reference:"receipt-1"};},
  releaseReservation:async()=>({released:true}),
  resolveVoice:async()=>({authorized:true,consentVerified:true}),
  ingestPrivateAudio:async({bytes})=>{assetCount++;assert.equal(bytes.byteLength,4);return {assetId:"private-audio-1"};},
  getDubbingTask:async()=>({...task}),
  claimDubbingCompletion:async()=>{claimCount++;if(task.state!=="submitted")return {claimed:false};task.state="processing";return {claimed:true,claimToken:"623e4567-e89b-42d3-a456-426614174000",attemptCount:1,checkpoint:"none",outputAssetId:null};},
  renewDubbingCompletion:async()=>true,
  checkpointDubbingOutput:async({assetId})=>{checkpointCount++;task={...task,outputAssetId:assetId,completionCheckpoint:"output_ingested"};return {assetId};},
  markDubbingState:async({state,assetId})=>{task={...task,state,outputAssetId:assetId||task.outputAssetId};return task;},
  fetchImpl:async(url)=>{
   if(String(url).startsWith("https://storage.googleapis.com/")){downloadCount++;return {ok:true,status:200,arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer};}
   return {ok:true,status:200,headers:{get:()=>null},json:async()=>String(url).endsWith("/language/lang-1")
    ?{status:"completed",target_language:"fr",outputs:{lossless_audio:"https://storage.googleapis.com/private-bucket/audio.wav"}}
    :{status:"ready"}};
  }
 });
 const first=await adapter.completeDubbing({projectId:"provider-project-1",languageId:"lang-1",ownerId,projectScopeId,workerId:"batch178-test-worker"});
 assert.equal(first.status,"completed");assert.equal(first.assetId,"private-audio-1");
 const replay=await adapter.completeDubbing({projectId:"provider-project-1",languageId:"lang-1",ownerId,projectScopeId,workerId:"batch178-test-worker"});
 assert.equal(replay.replayed,true);assert.equal(replay.assetId,"private-audio-1");
 assert.equal(claimCount,1);assert.equal(downloadCount,1);assert.equal(assetCount,1);assert.equal(checkpointCount,1);assert.equal(settlementCount,1);
});
