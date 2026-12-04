import test from "node:test";
import assert from "node:assert/strict";
import { getProviderCatalog, findProviderForCapability, requireProviderForCapability } from "../provider-registry.mjs";

test("provider catalog is safe by default and never exposes credentials or submits work",()=>{
 const catalog=getProviderCatalog({});
 assert.equal(catalog.summary.total,12);
 assert.equal(catalog.summary.ready,0);
 assert.equal(catalog.summary.disabled,10);
 assert.equal(catalog.providers.find(x=>x.id==="local-media").status,"unavailable");
 assert.equal(catalog.providers.find(x=>x.id==="video-luma").status,"disabled");
 assert.equal(catalog.providers.find(x=>x.id==="local-media").capabilities.includes("media.upscale"),true);
 assert.deepEqual(catalog.policy,{remoteCallsRequireExplicitOptIn:true,credentialsExposed:false,pricesEstimated:false,pricingSchedulesConfigured:false,requestsSubmitted:false});
 assert.equal(JSON.stringify(catalog).includes("API_KEY"),false);
});

test("local gateways become ready without remote opt-in and secrets remain hidden",()=>{
 const catalog=getProviderCatalog({
  AI_GATEWAY_ENABLED:"true",AI_GATEWAY_URL:"http://127.0.0.1:20128/v1",AI_GATEWAY_MODEL:"local-text",AI_GATEWAY_API_KEY:"do-not-return",
  VOICE_GATEWAY_ENABLED:"true",VOICE_GATEWAY_URL:"http://localhost:9000/v1",VOICE_GATEWAY_MODEL:"local-speech",
  VOICE_TRANSCRIPTION_ENABLED:"true",VOICE_TRANSCRIPTION_MODEL:"local-asr"
 },{ffmpeg:true,ffprobe:true});
 assert.equal(catalog.providers.find(x=>x.id==="text").status,"ready");
 assert.equal(catalog.providers.find(x=>x.id==="voice").status,"ready");
 assert.equal(catalog.providers.find(x=>x.id==="transcription").status,"ready");
 assert.equal(catalog.providers.find(x=>x.id==="local-media").status,"ready");
 assert.deepEqual(catalog.providers.find(x=>x.id==="local-media").capabilities.filter(value=>value.startsWith("media.")),["media.probe","media.thumbnail","media.transcode","media.proxy","media.audio_extract","media.audio-clean","media.audio-master","media.audio_replace","media.denoise","media.color","media.resize","media.interpolate","media.upscale"]);
 assert.equal(JSON.stringify(catalog).includes("do-not-return"),false);
 assert.equal(findProviderForCapability(catalog,"text.generate").provider,"text");
});

test("remote providers stay blocked until explicit opt-in",()=>{
 const catalog=getProviderCatalog({
  IMAGE_GATEWAY_ENABLED:"true",IMAGE_GATEWAY_URL:"https://images.example.test/v1",IMAGE_GATEWAY_MODEL:"image-model",
  IMAGE_GATEWAY_ALLOW_REMOTE:"false",
  VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"false",FAL_KEY:"secret",FAL_VIDEO_MODEL:"video/model"
 });
 assert.equal(catalog.providers.find(x=>x.id==="image").status,"remote_opt_in_required");
 assert.equal(catalog.providers.find(x=>x.id==="video").status,"remote_opt_in_required");
 assert.equal(findProviderForCapability(catalog,"image.generate"),null);
 assert.equal(JSON.stringify(catalog).includes("secret"),false);
});

test("remote opt-in and valid HTTPS configuration make capability eligible without submitting a request",()=>{
 const catalog=getProviderCatalog({
  AI_GATEWAY_ENABLED:"true",AI_GATEWAY_URL:"https://gateway.example.test/v1",AI_GATEWAY_MODEL:"text-model",AI_GATEWAY_ALLOW_REMOTE:"true"
 });
 const selected=findProviderForCapability(catalog,"text.translate",{allowRemote:true});
 assert.deepEqual(selected,{provider:"text",model:"text-model",remote:true});
 assert.equal(catalog.policy.requestsSubmitted,false);
});

test("malformed, credential-bearing and insecure non-local URLs fail readiness",()=>{
 const catalog=getProviderCatalog({
  AI_GATEWAY_ENABLED:"true",AI_GATEWAY_URL:"http://gateway.example.test/v1",AI_GATEWAY_MODEL:"model",AI_GATEWAY_ALLOW_REMOTE:"true",
  IMAGE_GATEWAY_ENABLED:"true",IMAGE_GATEWAY_URL:"https://user:password@example.test/v1",IMAGE_GATEWAY_MODEL:"image",IMAGE_GATEWAY_ALLOW_REMOTE:"true"
 });
 assert.equal(catalog.providers.find(x=>x.id==="text").status,"needs_configuration");
 assert.equal(catalog.providers.find(x=>x.id==="image").status,"needs_configuration");
});

test("unsupported image provider identifiers never appear ready",()=>{
 const catalog=getProviderCatalog({IMAGE_GATEWAY_ENABLED:"true",IMAGE_GATEWAY_PROVIDER:"unknown",IMAGE_GATEWAY_URL:"https://images.example.test/v1",IMAGE_GATEWAY_MODEL:"model",IMAGE_GATEWAY_ALLOW_REMOTE:"true"});
 const image=catalog.providers.find(item=>item.id==="image");
 assert.equal(image.status,"needs_configuration");
 assert.equal(findProviderForCapability(catalog,"image.generate",{allowRemote:true}),null);
});

test("provider readiness never advertises unimplemented reference or image-to-video inputs",()=>{
 const catalog=getProviderCatalog({
  IMAGE_GATEWAY_ENABLED:"true",IMAGE_GATEWAY_URL:"https://images.example.test/v1",IMAGE_GATEWAY_MODEL:"image-model",IMAGE_GATEWAY_ALLOW_REMOTE:"true",
  VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",FAL_KEY:"secret",FAL_VIDEO_MODEL:"video/model"
 });
 const image=catalog.providers.find(x=>x.id==="image");
 const video=catalog.providers.find(x=>x.id==="video");
 assert.deepEqual(image.capabilities,["image.generate"]);
 assert.deepEqual(video.capabilities,["video.generate"]);
 assert.equal(findProviderForCapability(catalog,"image.reference",{allowRemote:true}),null);
 assert.equal(findProviderForCapability(catalog,"image.variation",{allowRemote:true}),null);
 assert.equal(findProviderForCapability(catalog,"video.image_to_video",{allowRemote:true}),null);
});

test("video provider catalog exposes the configured adapter's actual model capability declaration",()=>{
 const unconfigured=getProviderCatalog({VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",FAL_KEY:"secret",FAL_VIDEO_MODEL:"fal-ai/model"});
 const video=unconfigured.providers.find(item=>item.id==="video");
 assert.deepEqual(video.modelCapabilities.aspectRatios,["16:9","9:16","1:1"]);
 assert.deepEqual(video.modelCapabilities.resolutions,["provider_default"]);
 assert.equal(video.modelCapabilities.negativePrompt,false);
 assert.equal(video.modelCapabilities.referenceImages,false);
 const configuredReference=getProviderCatalog({FAL_VIDEO_IMAGE_INPUT_FIELD:"image_url"});
 assert.equal(configuredReference.providers.find(item=>item.id==="video").modelCapabilities.referenceImages,true);
 assert.equal(JSON.stringify(unconfigured).includes("secret"),false);
});


test("Runway adapter exposes verified text-to-video and first-frame image-to-video models",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAYML_API_SECRET:"do-not-return",RUNWAY_VIDEO_MODEL:"seedance2_5"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(video.provider,"runway");
 assert.equal(video.status,"ready");
 assert.equal(video.model,"seedance2_5");
 assert.equal(video.modelCapabilities.maxDurationSeconds,30);
 assert.equal(video.modelCapabilities.referenceImages,true);
 assert.ok(video.availableModels.some(model=>model.id==="kling_4"));
 assert.equal(JSON.stringify(catalog).includes("do-not-return"),false);
});
test("Runway remains blocked without remote opt-in or credentials",()=>{
 const noKey=getProviderCatalog({VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",RUNWAY_VIDEO_MODEL:"seedance2_5"});
 assert.equal(noKey.providers.find(item=>item.id==="video").status,"needs_configuration");
 const noOptIn=getProviderCatalog({VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"false",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",RUNWAYML_API_SECRET:"secret",RUNWAY_VIDEO_MODEL:"seedance2_5"});
 assert.equal(noOptIn.providers.find(item=>item.id==="video").status,"remote_opt_in_required");
});
test("Gemini Nano Banana Pro is exposed only when configured and explicitly opted in",()=>{
 const ready=getProviderCatalog({IMAGE_GATEWAY_PROVIDER:"gemini",IMAGE_GATEWAY_ENABLED:"true",IMAGE_GATEWAY_ALLOW_REMOTE:"true",GEMINI_API_KEY:"do-not-return",GEMINI_IMAGE_MODEL:"gemini-3-pro-image"});
 const image=ready.providers.find(item=>item.id==="image");
 assert.equal(image.provider,"gemini");assert.equal(image.status,"ready");assert.equal(image.model,"gemini-3-pro-image");
 assert.equal(image.availableModels[0].id,"gemini-3-pro-image");
 assert.equal(JSON.stringify(ready).includes("do-not-return"),false);
 const blocked=getProviderCatalog({IMAGE_GATEWAY_PROVIDER:"gemini",IMAGE_GATEWAY_ENABLED:"true",IMAGE_GATEWAY_ALLOW_REMOTE:"false",GEMINI_API_KEY:"secret",GEMINI_IMAGE_MODEL:"gemini-3-pro-image"});
 assert.equal(blocked.providers.find(item=>item.id==="image").status,"remote_opt_in_required");
});
test("AI upscaler is visible as a separate local capability and remains unavailable without a configured engine",()=>{
 const catalog=getProviderCatalog({});
 const provider=catalog.providers.find(item=>item.id==="ai-upscale");
 assert.equal(provider.status,"unavailable");
 assert.deepEqual(provider.capabilities,[]);
 assert.equal(findProviderForCapability(catalog,"media.ai-upscale"),null);
});

test("AI upscaler requires independent fixture evidence, not a claimed inference flag",()=>{
 const installed=getProviderCatalog({}, {aiUpscale:{available:true,executionEnabled:false,model:"realesrgan-x4plus",reason:"Execution is disabled."}});
 const installedProvider=installed.providers.find(item=>item.id==="ai-upscale");
 assert.equal(installedProvider.status,"disabled");
 assert.deepEqual(installedProvider.capabilities,[]);
 const enabled=getProviderCatalog({}, {aiUpscale:{available:true,executionEnabled:true,executionVerified:false,inferenceVerified:false,model:"realesrgan-x4plus",reason:"Self-test required."}});
 const enabledProvider=enabled.providers.find(item=>item.id==="ai-upscale");
 assert.equal(enabledProvider.status,"unverified");
 assert.deepEqual(enabledProvider.capabilities,[]);
 assert.equal(enabled.summary.unverified,1);
 assert.equal(findProviderForCapability(enabled,"media.ai-upscale"),null);
 const executionOnly=getProviderCatalog({}, {aiUpscale:{available:true,executionEnabled:true,executionVerified:true,inferenceVerified:true,model:"realesrgan-x4plus",reason:"A caller-supplied flag is not evidence."}});
 const executionProvider=executionOnly.providers.find(item=>item.id==="ai-upscale");
 assert.equal(executionProvider.status,"unverified");
 assert.deepEqual(executionProvider.capabilities,[]);
 const qualityChecked=getProviderCatalog({}, {aiUpscale:{available:true,executionEnabled:true,executionVerified:true,qualityVerified:true,qualityEvidence:{fixtureId:"fixture-set-v1",checkedAt:"2026-11-01T00:00:00.000Z",model:"realesrgan-x4plus"},models:[{model:"realesrgan-x4plus",available:true,executionEnabled:true,executionVerified:true,qualityVerified:true,qualityEvidence:{model:"realesrgan-x4plus",fixtureId:"fixture-set-v1",checkedAt:"2026-11-01T00:00:00.000Z"},reason:"Execution verified."},{model:"realesrgan-x4plus-anime",available:true,executionEnabled:true,executionVerified:true,qualityVerified:false,reason:"Execution verified."}],model:"realesrgan-x4plus",reason:"Fixture quality checks passed."}});
 const verifiedProvider=qualityChecked.providers.find(item=>item.id==="ai-upscale");
 assert.equal(verifiedProvider.status,"ready");
 assert.deepEqual(verifiedProvider.capabilities,["media.ai-upscale"]);
 assert.equal(verifiedProvider.availableModels.find(model=>model.id==="realesrgan-x4plus").readiness,"ready");
 assert.equal(verifiedProvider.availableModels.find(model=>model.id==="realesrgan-x4plus-anime").readiness,"quality_review_required");
 assert.equal(findProviderForCapability(qualityChecked,"media.ai-upscale").provider,"local");
});

test("provider catalog exposes only source-attributed pricing metadata and never assumes a price",()=>{
 const raw=JSON.stringify([{provider:"fal",model:"fal-ai/example",currency:"USD",sourceUrl:"https://fal.ai/pricing",observedAt:"2026-11-01T00:00:00.000Z",expiresAt:"2026-11-08T00:00:00.000Z",ratesPerSecond:{"720p":0.1}}]);
 const catalog=getProviderCatalog({VIDEO_MODEL_PRICING_JSON:raw});
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(catalog.policy.pricesEstimated,false);
 assert.equal(catalog.policy.pricingSchedulesConfigured,true);
 assert.equal(video.pricing.configured,true);
 assert.equal(video.pricing.models[0].model,"fal-ai/example");
 assert.equal(video.pricing.models[0].sourceUrl,"https://fal.ai/pricing");
 assert.equal(JSON.stringify(catalog).includes("FAL_KEY"),false);
 const empty=getProviderCatalog({});
 assert.equal(empty.policy.pricesEstimated,false);
 assert.equal(empty.policy.pricingSchedulesConfigured,false);
 assert.deepEqual(empty.providers.find(item=>item.id==="video").pricing.models,[]);
});



test("AI upscaler cannot become ready from reviewed evidence without a model self-test",()=>{
 const catalog=getProviderCatalog({}, {aiUpscale:{available:true,executionEnabled:true,executionVerified:false,qualityVerified:true,qualityEvidence:{fixtureId:"fixture-set-v1",checkedAt:"2026-11-01T00:00:00.000Z",model:"realesrgan-x4plus"},model:"realesrgan-x4plus",models:[{model:"realesrgan-x4plus",available:true,executionEnabled:true,executionVerified:false,qualityVerified:true,qualityEvidence:{model:"realesrgan-x4plus",fixtureId:"fixture-set-v1",checkedAt:"2026-11-01T00:00:00.000Z"}}]}});
 const provider=catalog.providers.find(item=>item.id==="ai-upscale");
 assert.equal(provider.status,"unverified");
 assert.deepEqual(provider.capabilities,[]);
 assert.equal(provider.availableModels[0].readiness,"unverified");
});

test("upscale model readiness is reported independently and never inferred from another model review",()=>{
 const catalog=getProviderCatalog({}, {aiUpscale:{available:true,executionEnabled:true,executionVerified:true,qualityVerified:true,qualityEvidence:{fixtureId:"general-fixture",checkedAt:"2026-11-01T00:00:00.000Z",model:"realesrgan-x4plus"},model:"realesrgan-x4plus",models:[{model:"realesrgan-x4plus",available:true,executionEnabled:true,executionVerified:true,qualityVerified:true,qualityEvidence:{model:"realesrgan-x4plus",fixtureId:"general-fixture",checkedAt:"2026-11-01T00:00:00.000Z"}},{model:"realesrgan-x4plus-anime",available:false,executionEnabled:true,executionVerified:false,qualityVerified:false}]}});
 const models=catalog.providers.find(item=>item.id==="ai-upscale").availableModels;
 assert.equal(models.find(model=>model.id==="realesrgan-x4plus").readiness,"ready");
 assert.equal(models.find(model=>model.id==="realesrgan-x4plus-anime").readiness,"unavailable");
 assert.equal(models.find(model=>model.id==="realesrgan-x4plus-anime").qualityVerified,false);
});

test("Luma Ray 3.2 is exposed only after credentials, contract pricing, schema and every remote gate are ready",()=>{
 const env={
  LUMA_VIDEO_ENABLED:"true",LUMA_VIDEO_ALLOW_REMOTE:"true",
  VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
  LUMA_AGENTS_API_KEY:"never-return-this",LUMA_USD_PER_CREDIT:"0.003",
  LUMA_PROVIDER_FILES_SCHEMA_READY:"true",SUPABASE_URL:"https://project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY:"server-only",CLOUD_VIDEO_OUTPUT_HOSTS:"media.example.com"
 };
 const catalog=getProviderCatalog(env);
 const luma=catalog.providers.find(item=>item.id==="video-luma");
 assert.equal(luma.status,"ready");
 assert.equal(luma.provider,"luma");
 assert.equal(luma.model,"ray-3.2");
 assert.deepEqual(luma.modelCapabilities.resolutions,["360p","540p","720p","1080p"]);
 assert.equal(luma.availableModels[0].readiness,"ready");
 assert.equal(luma.availableModels[0].available,true);
 assert.equal(JSON.stringify(catalog).includes("never-return-this"),false);
 const schemaBlocked=getProviderCatalog({...env,LUMA_PROVIDER_FILES_SCHEMA_READY:"false"});
 assert.equal(schemaBlocked.providers.find(item=>item.id==="video-luma").status,"needs_configuration");
 const globalOptInBlocked=getProviderCatalog({...env,VIDEO_GATEWAY_ALLOW_REMOTE:"false"});
 assert.equal(globalOptInBlocked.providers.find(item=>item.id==="video-luma").status,"remote_opt_in_required");
 const missingRate=getProviderCatalog({...env,LUMA_USD_PER_CREDIT:""});
 assert.equal(missingRate.providers.find(item=>item.id==="video-luma").status,"needs_configuration");
});

test("Luma Ray 3.2 readiness requires the actual worker gate, private schema, price rate and all explicit remote opt-ins",()=>{
 const env={
  LUMA_VIDEO_ENABLED:"true",LUMA_VIDEO_ALLOW_REMOTE:"true",
  VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
  SUPABASE_URL:"https://project.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"server-only",CLOUD_VIDEO_OUTPUT_HOSTS:"media.example.com",
  LUMA_AGENTS_API_KEY:"never-return-this",LUMA_USD_PER_CREDIT:"0.003",
  LUMA_PROVIDER_FILES_SCHEMA_READY:"true"
 };
 const luma=getProviderCatalog(env).providers.find(item=>item.id==="video-luma");
 assert.equal(luma.status,"ready");
 assert.deepEqual(luma.modelCapabilities.resolutions,["360p","540p","720p","1080p"]);
 assert.deepEqual(luma.modelCapabilities.durationsSeconds,[5,10]);
 assert.deepEqual(luma.modelCapabilities.operations,["generate","edit","reframe","extend"]);
 assert.equal(JSON.stringify(luma).includes("never-return-this"),false);
 assert.equal(getProviderCatalog({...env,CLOUD_WORKER_ENABLED:"false"}).providers.find(item=>item.id==="video-luma").status,"remote_opt_in_required");
 assert.equal(getProviderCatalog({...env,CLOUD_VIDEO_WORKER_ENABLED:"false"}).providers.find(item=>item.id==="video-luma").status,"remote_opt_in_required");
 assert.equal(getProviderCatalog({...env,LUMA_PROVIDER_FILES_SCHEMA_READY:"false"}).providers.find(item=>item.id==="video-luma").status,"needs_configuration");
 assert.equal(getProviderCatalog({...env,VIDEO_GATEWAY_ALLOW_REMOTE:"false"}).providers.find(item=>item.id==="video-luma").status,"remote_opt_in_required");
});

test("Runway model selection exposes only exact allowlisted profiles as executable",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAYML_API_SECRET:"private-test-key",RUNWAY_VIDEO_MODEL:"seedance2_5"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 const seedance=video.availableModels.find(model=>model.id==="seedance2_5");
 const kling=video.availableModels.find(model=>model.id==="kling_4");
 assert.equal(seedance.available,true);
 assert.equal(seedance.executionVerified,true);
 assert.equal(seedance.readiness,"ready");
 assert.equal(kling.available,false);
 assert.equal(kling.executionVerified,false);
});
test("Runway durable worker allowlist can expose multiple exact model profiles",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAYML_API_SECRET:"private-test-key",RUNWAY_VIDEO_MODELS:"seedance2_5,kling_4,kling3.0_standard,kling3.0_4k"
 });
 const models=catalog.providers.find(item=>item.id==="video").availableModels;
 for(const id of ["seedance2_5","kling_4","kling3.0_standard","kling3.0_4k"])assert.equal(models.find(model=>model.id===id).available,true);
 assert.equal(models.find(model=>model.id==="kling3.0_pro").available,false);
});


test("Runway Model Router is selectable from the provider catalogue without requiring a direct model allowlist",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_VIDEO_ROUTER_CONFIG:"production-video",RUNWAY_API_KEY:"never-return-this"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(video.status,"ready");
 assert.equal(video.provider,"runway");
 assert.equal(video.model,"model-router");
 assert.equal(video.modelCapabilities.minDurationSeconds,2);
 assert.equal(video.modelCapabilities.maxDurationSeconds,30);
 const router=video.availableModels.find(model=>model.id==="model-router");
 assert.ok(router);
 assert.equal(router.available,true);
 assert.equal(router.executionVerified,true);
 assert.equal(router.readiness,"ready");
 assert.deepEqual(findProviderForCapability(catalog,"video.generate",{allowRemote:true}),{
  provider:"runway",model:"model-router",remote:true
 });
 assert.equal(catalog.policy.requestsSubmitted,false);
 assert.equal(JSON.stringify(catalog).includes("never-return-this"),false);
});

test("Runway Model Router remains blocked when either remote gate is missing",()=>{
 const base={
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_VIDEO_ROUTER_CONFIG:"production-video",RUNWAY_API_KEY:"server-only"
 };
 for(const patch of [{VIDEO_GATEWAY_ALLOW_REMOTE:"false"},{RUNWAY_VIDEO_ALLOW_REMOTE:"false"}]){
  const video=getProviderCatalog({...base,...patch}).providers.find(item=>item.id==="video");
  assert.equal(video.status,"remote_opt_in_required");
  assert.equal(video.availableModels.find(model=>model.id==="model-router").available,false);
  assert.equal(findProviderForCapability(getProviderCatalog({...base,...patch}),"video.generate",{allowRemote:true}),null);
 }
});

test("Runway Model Router readiness requires the actual cloud video worker gates and a valid saved router",()=>{
 const base={
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_VIDEO_ROUTER_CONFIG:"production-video",RUNWAY_API_KEY:"server-only"
 };
 for(const patch of [{CLOUD_WORKER_ENABLED:"false"},{CLOUD_VIDEO_WORKER_ENABLED:"false"}]){
  const video=getProviderCatalog({...base,...patch}).providers.find(item=>item.id==="video");
  assert.equal(video.status,"needs_configuration");
  assert.equal(video.availableModels.find(model=>model.id==="model-router").available,false);
 }
 for(const patch of [{RUNWAY_API_KEY:""},{RUNWAY_VIDEO_ROUTER_CONFIG:"Invalid Slug"}]){
  const video=getProviderCatalog({...base,...patch}).providers.find(item=>item.id==="video");
  assert.equal(video.status,"needs_configuration");
  assert.equal(video.availableModels.find(model=>model.id==="model-router").readiness,"needs_configuration");
 }
});

test("Runway direct adapter accepts the current RUNWAY_API_KEY variable as well as the legacy secret name",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_API_KEY:"server-only",RUNWAY_VIDEO_MODEL:"seedance2_5"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(video.status,"ready");
 assert.equal(video.model,"seedance2_5");
 assert.equal(JSON.stringify(catalog).includes("server-only"),false);
});

test("Runway Model Router takes precedence over a direct model when explicitly configured",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ROUTER_CONFIG:"production-video",
  RUNWAY_API_KEY:"server-only",RUNWAY_VIDEO_MODEL:"seedance2_5"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(video.model,"model-router");
 assert.equal(findProviderForCapability(catalog,"video.generate",{allowRemote:true}).model,"model-router");
 assert.equal(video.availableModels.find(model=>model.id==="seedance2_5").available,false);
 assert.equal(video.availableModels.find(model=>model.id==="seedance2_5").readiness,"router_active");
 assert.equal(video.availableModels.find(model=>model.id==="model-router").available,true);
 assert.equal(video.modelCapabilities.videoToVideo,true);
 assert.equal(video.modelCapabilities.referenceVideos,true);
 assert.equal(video.modelCapabilities.referenceAudio,true);
 assert.equal(video.modelCapabilities.seed,true);
 assert.equal(video.modelCapabilities.startFrame,true);
 assert.equal(video.modelCapabilities.endFrame,true);
 assert.deepEqual(video.modelCapabilities.audioModes,["generated","none","reference"]);
 assert.deepEqual(video.modelCapabilities.resolutions,["provider_default","480p","720p","1080p","4k"]);
 assert.equal(JSON.stringify(catalog).includes("server-only"),false);
});

test("Runway Model Router never appears ready with an invalid saved router slug",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ROUTER_CONFIG:"Invalid Router",
  RUNWAY_API_KEY:"server-only",RUNWAY_VIDEO_MODEL:"seedance2_5"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(video.status,"needs_configuration");
 assert.equal(video.availableModels.find(model=>model.id==="model-router").available,false);
 assert.equal(findProviderForCapability(catalog,"video.generate",{allowRemote:true}),null);
});


test("Runway Model Router cannot be advertised ready when a direct-model allowlist blocks its launch gate",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ROUTER_CONFIG:"production-video",
  RUNWAY_API_KEY:"server-only",RUNWAY_VIDEO_MODELS:"seedance2_5,kling_4"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(video.status,"needs_configuration");
 assert.equal(video.availableModels.find(model=>model.id==="model-router").available,false);
 assert.equal(findProviderForCapability(catalog,"video.generate",{allowRemote:true}),null);
 assert.match(video.reason,/Clear RUNWAY_VIDEO_MODELS/);
 assert.equal(JSON.stringify(catalog).includes("server-only"),false);
});

test("Runway Model Router refuses a conflicting explicit multi-model allowlist",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ROUTER_CONFIG:"production-video",
  RUNWAY_API_KEY:"server-only",RUNWAY_VIDEO_MODELS:"seedance2_5,kling_4"
 });
 const video=catalog.providers.find(item=>item.id==="video");
 assert.equal(video.status,"needs_configuration");
 assert.equal(video.availableModels.find(model=>model.id==="model-router").available,false);
 assert.match(video.reason,/Clear RUNWAY_VIDEO_MODELS/);
 assert.equal(findProviderForCapability(catalog,"video.generate",{allowRemote:true}),null);
});

test("Runway and FAL can be configured side by side for user model selection",()=>{
 const catalog=getProviderCatalog({
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_API_KEY:"runway-secret",RUNWAY_VIDEO_MODEL:"kling_4",RUNWAY_VIDEO_MODELS:"kling_4,seedance2_5",
  FAL_KEY:"fal-secret",FAL_VIDEO_MODEL:"fal-ai/seedance/video"
 });
 const runway=catalog.providers.find(item=>item.id==="video");
 const fal=catalog.providers.find(item=>item.id==="video-fal");
 assert.equal(runway.provider,"runway");
 assert.equal(runway.status,"ready");
 assert.equal(fal.provider,"fal");
 assert.equal(fal.status,"ready");
 assert.equal(fal.model,"fal-ai/seedance/video");
 assert.equal(catalog.providers.filter(item=>["runway","fal"].includes(item.provider)&&item.capabilities.includes("video.generate")).length,2);
 assert.equal(JSON.stringify(catalog).includes("runway-secret"),false);
 assert.equal(JSON.stringify(catalog).includes("fal-secret"),false);
});

test("direct provider families require credentials, exact rate cards, private ingestion and worker readiness",()=>{
 const base={
  VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",PRIVATE_VIDEO_OUTPUT_INGESTION_READY:"true"
 };
 const replicate=getProviderCatalog({...base,REPLICATE_VIDEO_ENABLED:"true",REPLICATE_VIDEO_ALLOW_REMOTE:"true",REPLICATE_API_TOKEN:"secret",REPLICATE_VIDEO_MODEL:"owner/model",REPLICATE_VIDEO_VERSION:"a".repeat(64),REPLICATE_RATE_CARD_READY:"true",REPLICATE_VIDEO_STAGING_ACCEPTED:"true"}).providers.find(x=>x.provider==="replicate");
 assert.equal(replicate.status,"ready");assert.equal(replicate.availableModels[0].available,true);
 const noPricing=getProviderCatalog({...base,REPLICATE_VIDEO_ENABLED:"true",REPLICATE_VIDEO_ALLOW_REMOTE:"true",REPLICATE_API_TOKEN:"secret",REPLICATE_VIDEO_MODEL:"owner/model",REPLICATE_VIDEO_VERSION:"a".repeat(64)}).providers.find(x=>x.provider==="replicate");
 assert.equal(noPricing.status,"needs_configuration");
 const veo=getProviderCatalog({...base,GOOGLE_VEO_VIDEO_ENABLED:"true",GOOGLE_VEO_VIDEO_ALLOW_REMOTE:"true",GOOGLE_CLOUD_PROJECT:"staging-project",GOOGLE_VEO_OUTPUT_GCS_URI:"gs://private-bucket/outputs",GOOGLE_VEO_IDENTITY_READY:"true",GOOGLE_VEO_RATE_CARD_READY:"true",GOOGLE_VEO_VIDEO_STAGING_ACCEPTED:"true"}).providers.find(x=>x.provider==="google-veo");
 assert.equal(veo.status,"ready");
 const heygen=getProviderCatalog({...base,HEYGEN_VIDEO_ENABLED:"true",HEYGEN_VIDEO_ALLOW_REMOTE:"true",HEYGEN_API_KEY:"secret",HEYGEN_OUTPUT_HOSTS:"files.heygen.ai",HEYGEN_RATE_CARD_READY:"true",HEYGEN_AVATAR_CONSENT_READY:"true",HEYGEN_VIDEO_STAGING_ACCEPTED:"true"}).providers.find(x=>x.provider==="heygen");
 assert.equal(heygen.status,"ready");
 const audio=getProviderCatalog({ELEVENLABS_AUDIO_ENABLED:"true",ELEVENLABS_AUDIO_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"secret"}).providers.find(x=>x.provider==="elevenlabs");
 assert.equal(audio,undefined,"ElevenLabs stays non-selectable until its audio service and authenticated routes are actually composed");
 for(const result of [replicate,veo,heygen])assert.equal(JSON.stringify(result).includes("secret"),false);
});

test("Replicate provider readiness accepts the existing REPLICATE_API_KEY alias without exposing it",()=>{
 const catalog=getProviderCatalog({
  REPLICATE_API_KEY:"replicate-test-secret",
  REPLICATE_VIDEO_ENABLED:"true",REPLICATE_VIDEO_ALLOW_REMOTE:"true",
  REPLICATE_VIDEO_MODEL:"owner/model",REPLICATE_VIDEO_VERSION:"a".repeat(64),
  REPLICATE_RATE_CARD_READY:"true",REPLICATE_VIDEO_STAGING_ACCEPTED:"true",
  PRIVATE_VIDEO_OUTPUT_INGESTION_READY:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
  VIDEO_GATEWAY_ALLOW_REMOTE:"true"
 });
 const provider=catalog.providers.find(item=>item.id==="video-replicate");
 assert.equal(provider.status,"ready");
 assert.equal(provider.model,"owner/model");
 assert.equal(provider.availableModels[0].available,true);
 assert.equal(JSON.stringify(catalog).includes("replicate-test-secret"),false);
});
