import test from "node:test";
import assert from "node:assert/strict";
import {buildRunwayVideoPayload,buildRunwayImageToVideoPayload,buildRunwayVideoToVideoPayload,uploadRunwayEphemeralAsset,getRunwayVideoCapabilities,listRunwayVideoModels,generateRunwayVideo,editRunwayVideo,submitRunwayVideoTask,getRunwayVideoTask,cancelRunwayVideoTask,downloadRunwayVideoTaskOutput} from "../runway-video-gateway.mjs";

test("catalog contains only models with explicit text-to-video profiles",()=>{
 const models=listRunwayVideoModels();
 assert.ok(models.some(x=>x.id==="seedance2_5"));
 assert.ok(models.some(x=>x.id==="kling_4"));
 assert.ok(models.some(x=>x.id==="gen4.5"));
 assert.ok(models.some(x=>x.id==="gemini_omni_flash_1.2"&&x.inputModes.includes("video-to-video")));
 assert.ok(!models.some(x=>x.id==="nano_banana_pro"));
});
test("Gemini Omni 1.2 exposes documented output tiers for text and first-frame generation",()=>{
 assert.deepEqual(buildRunwayVideoPayload({model:"gemini_omni_flash_1.2",prompt:"A cinematic city at dusk",durationSeconds:5,aspectRatio:"16:9",resolution:"4k"}),{
  model:"gemini_omni_flash_1.2",promptText:"A cinematic city at dusk",ratio:"3840:2160",duration:5
 });
 assert.deepEqual(buildRunwayImageToVideoPayload({
  model:"gemini_omni_flash_1.2",prompt:"Animate the approved first frame",
  promptImage:"data:image/png;base64,AA==",durationSeconds:5,aspectRatio:"9:16",resolution:"1080p"
 }),{
  model:"gemini_omni_flash_1.2",promptText:"Animate the approved first frame",
  promptImage:"data:image/png;base64,AA==",ratio:"1080:1920",duration:5
 });
 assert.equal(getRunwayVideoCapabilities("gemini_omni_flash_1.2").maxDurationSeconds,15);
});

test("Seedance 2.5 payload maps documented duration, ratio and resolution",()=>{
 assert.deepEqual(buildRunwayVideoPayload({model:"seedance2_5",prompt:"A coastal sunrise",durationSeconds:8,aspectRatio:"16:9",resolution:"720p"}),{
  model:"seedance2_5",promptText:"A coastal sunrise",ratio:"1280:720",duration:8
 });
});
test("Seedance 2.5 draft previews are explicitly fixed to 480p",()=>{
 assert.deepEqual(buildRunwayVideoPayload({model:"seedance2_5",prompt:"A coastal sunrise",durationSeconds:8,aspectRatio:"16:9",resolution:"480p",draft:true}),{
  model:"seedance2_5",promptText:"A coastal sunrise",ratio:"854:480",duration:8,draft:true
 });
 assert.throws(()=>buildRunwayVideoPayload({model:"seedance2_5",prompt:"A coastal sunrise",resolution:"720p",draft:true}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
 assert.throws(()=>buildRunwayVideoPayload({model:"kling_4",prompt:"A coastal sunrise",draft:true}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});
test("Kling 4 maps portrait 1080p dimensions",()=>{
 assert.deepEqual(buildRunwayVideoPayload({model:"kling_4",prompt:"A moving camera",durationSeconds:8,aspectRatio:"9:16",resolution:"1080p"}),{
  model:"kling_4",promptText:"A moving camera",ratio:"1080:1920",duration:8
 });
});
test("Gen-4.5 enforces its documented duration and aspect ratio limits",()=>{
 assert.throws(()=>buildRunwayVideoPayload({model:"gen4.5",prompt:"x",durationSeconds:12}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
 assert.throws(()=>buildRunwayVideoPayload({model:"gen4.5",prompt:"x",durationSeconds:5,aspectRatio:"1:1"}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});
test("unsupported models and malformed prompts fail closed",()=>{
 assert.throws(()=>buildRunwayVideoPayload({model:"not-a-model",prompt:"x"}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_MODEL");
 assert.throws(()=>buildRunwayVideoPayload({model:"seedance2_5",prompt:""}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
});
test("first-frame image-to-video payload uses the correct endpoint contract per model",()=>{
 const image="data:image/png;base64,iVBORw0KGgo=";
 const gen=buildRunwayImageToVideoPayload({model:"gen4.5",prompt:"A moving camera",promptImage:image,durationSeconds:5,aspectRatio:"16:9"});
 assert.equal(gen.promptImage,image);assert.equal(gen.ratio,"1280:720");
 const seedance=buildRunwayImageToVideoPayload({model:"seedance2_5",prompt:"A cinematic scene",promptImage:image,durationSeconds:5,aspectRatio:"9:16"});
 assert.equal(seedance.ratio,"720:1280");
 const kling=buildRunwayImageToVideoPayload({model:"kling_4",prompt:"A cinematic scene",promptImage:image,durationSeconds:5,aspectRatio:"9:16"});
 assert.equal(kling.ratio,"auto_720p");
});
test("Seedance image-to-video draft previews use the 480p portrait ratio",()=>{
 const payload=buildRunwayImageToVideoPayload({model:"seedance2_5",prompt:"Animate this scene",promptImage:"data:image/png;base64,iVBORw0KGgo=",aspectRatio:"9:16",resolution:"480p",draft:true});
 assert.equal(payload.ratio,"480:854");
 assert.equal(payload.draft,true);
});
test("image-to-video rejects oversized or malformed frame data",()=>{
 assert.throws(()=>buildRunwayImageToVideoPayload({model:"seedance2_5",prompt:"A scene",promptImage:"https://example.com/frame.png"}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayImageToVideoPayload({model:"seedance2_5",prompt:"A scene",promptImage:"data:image/png;base64,"+"A".repeat(7*1024*1024)}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
});
test("capabilities are model-specific and declare only implemented first-frame reference inputs",()=>{
 const caps=getRunwayVideoCapabilities("seedance2_5");
 assert.equal(caps.referenceImages,true);
 assert.equal(caps.startFrame,true);
 assert.equal(caps.maxDurationSeconds,30);
 assert.deepEqual(caps.resolutions,["provider_default","480p","720p","1080p","4k"]);
});
test("remote execution stays disabled until explicit server opt-in",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="false";process.env.RUNWAYML_API_SECRET="test";
 await assert.rejects(()=>generateRunwayVideo({model:"seedance2_5",prompt:"A sunrise"}),e=>e.code==="VIDEO_GATEWAY_REMOTE_DISABLED");
 for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;
});
test("image-to-video uses the Runway image endpoint with a validated first frame",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 const calls=[];
 const fetchImpl=async(url,options={})=>{
  const u=String(url);calls.push({url:u,body:options.body?JSON.parse(options.body):null});
  if(u.endsWith("/image_to_video"))return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174000"}),{status:200});
  if(u.includes("/tasks/"))return new Response(JSON.stringify({status:"FAILED"}),{status:200});
  throw new Error("unexpected URL "+u);
 };
 await assert.rejects(()=>generateRunwayVideo({model:"seedance2_5",prompt:"A moving scene",durationSeconds:5,aspectRatio:"16:9",referenceImageDataUrl:"data:image/png;base64,iVBORw0KGgo=",fetchImpl,sleepImpl:async()=>{}}),e=>e.code==="VIDEO_GATEWAY_JOB_FAILED");
 assert.equal(calls[0].url,"https://api.dev.runwayml.com/v1/image_to_video");
 assert.equal(calls[0].body.promptImage,"data:image/png;base64,iVBORw0KGgo=");
 assert.equal(calls[0].body.model,"seedance2_5");
 for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;
});
test("task polling downloads only bounded MP4 output from the documented CDN host",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET,timeout:process.env.VIDEO_GATEWAY_TIMEOUT_MS};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";process.env.VIDEO_GATEWAY_TIMEOUT_MS="10000";
 const mp4=Buffer.concat([Buffer.from("0000ftyp"),Buffer.alloc(16)]);
 const calls=[];
 const fetchImpl=async(url,options={})=>{
  const u=String(url);calls.push(u);
  if(u.endsWith("/text_to_video"))return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174000",estimatedCost:{credits:20}}),{status:200});
  if(u.includes("/tasks/"))return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174000",status:"SUCCEEDED",model:"seedance2_5",output:["https://cdn.example.cloudfront.net/output.mp4"]}),{status:200});
  if(u==="https://cdn.example.cloudfront.net/output.mp4")return new Response(mp4,{status:200,headers:{"content-type":"video/mp4"}});
  throw new Error("unexpected URL "+u);
 };
 const result=await generateRunwayVideo({model:"seedance2_5",prompt:"A sunrise",fetchImpl,sleepImpl:async()=>{}});
 assert.equal(result.provider,"runway");assert.equal(result.model,"seedance2_5");assert.equal(result.estimatedCostCredits,20);assert.equal(result.buffer.toString("ascii",4,8),"ftyp");
 assert.equal(calls.length,3);
 for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key,VIDEO_GATEWAY_TIMEOUT_MS:original.timeout}))if(v===undefined)delete process.env[k];else process.env[k]=v;
});
test("rejects a task output URL outside the provider CDN",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 const fetchImpl=async url=>String(url).endsWith("/text_to_video")
  ?new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174000"}),{status:200})
  :String(url).includes("/tasks/")
   ?new Response(JSON.stringify({status:"SUCCEEDED",output:["https://evil.example/output.mp4"]}),{status:200})
   :new Response("no",{status:500});
 await assert.rejects(()=>generateRunwayVideo({model:"seedance2_5",prompt:"A sunrise",fetchImpl,sleepImpl:async()=>{}}),e=>e.code==="VIDEO_GATEWAY_INVALID_RESPONSE");
 for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;
});


test("video-to-video builds a documented Aleph2 request with ordered guidance keyframes", () => {
 const payload=buildRunwayVideoToVideoPayload({
  model:"aleph2",videoUri:"runway://upload/source-video",
  prompt:"Replace the background with a forest; preserve the subject and camera movement.",
  keyframes:[{uri:"runway://upload/frame-1",at:0},{uri:"runway://upload/frame-2",at:0.15}]
 });
 assert.deepEqual(payload,{
  model:"aleph2",videoUri:"runway://upload/source-video",
  promptText:"Replace the background with a forest; preserve the subject and camera movement.",
  keyframes:[{uri:"runway://upload/frame-1",at:0},{uri:"runway://upload/frame-2",at:0.15}],
  outputFormat:"mp4"
 });
});

test("Seedance 2.5 exposes verified video-to-video reference, extend and edit modes", () => {
 const reference=buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",
  prompt:"Preserve the product and camera movement; replace the setting.",
  mode:"reference",durationSeconds:8,aspectRatio:"16:9",resolution:"1080p",audio:true
 });
 assert.deepEqual(reference,{
  model:"seedance2_5",videoUri:"runway://upload/source",
  promptText:"Preserve the product and camera movement; replace the setting.",
  mode:"reference",outputFormat:"mp4",duration:8,ratio:"1920:1080",audio:true
 });
 const extend=buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Continue the shot naturally.",
  mode:"extend",duration:"auto"
 });
 assert.deepEqual(extend,{
  model:"seedance2_5",videoUri:"runway://upload/source",promptText:"Continue the shot naturally.",
  mode:"extend",outputFormat:"mp4",duration:"auto"
 });
 const edit=buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Remove the sign from the background.",
  mode:"edit",duration:"auto"
 });
 assert.deepEqual(edit,{
  model:"seedance2_5",videoUri:"runway://upload/source",promptText:"Remove the sign from the background.",
  mode:"edit",outputFormat:"mp4",duration:"auto"
 });
 assert.ok(listRunwayVideoModels().find(item=>item.id==="seedance2_5").inputModes.includes("video-to-video"));
});

test("Seedance 2.5 video-to-video draft is reference-only and fixed to 480p", () => {
 const payload=buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Preview the visual treatment.",
  mode:"reference",durationSeconds:6,aspectRatio:"9:16",resolution:"480p",draft:true
 });
 assert.deepEqual(payload,{
  model:"seedance2_5",videoUri:"runway://upload/source",promptText:"Preview the visual treatment.",
  mode:"reference",outputFormat:"mp4",duration:6,ratio:"480:854",draft:true
 });
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Edit",
  mode:"extend",duration:"auto",draft:true
 }),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Edit",
  mode:"edit",duration:8
 }),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
});

test("video-to-video fails closed on unverified models, unsafe inputs and unsupported output formats", () => {
 assert.throws(()=>buildRunwayVideoToVideoPayload({model:"kling_4",videoUri:"runway://upload/v",prompt:"Edit"}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_MODEL");
 assert.throws(()=>buildRunwayVideoToVideoPayload({videoUri:"https://127.0.0.1/private.mp4",prompt:"Edit"}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({videoUri:"runway://upload/v",prompt:"Edit",keyframes:Array.from({length:6},(_,i)=>({uri:"runway://upload/f"+i,at:i}))}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({videoUri:"runway://upload/v",prompt:"Edit",keyframes:[{uri:"runway://upload/f1",at:0.8},{uri:"runway://upload/f2",at:0.6}]}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({videoUri:"runway://upload/v",prompt:"Edit",keyframes:[{uri:"runway://upload/f1",at:1.01}]}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({videoUri:"runway://upload/v",prompt:"Edit",outputFormat:"prores"}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});

test("Seedance video-to-video validates and carries authorized multimodal reference uploads",()=>{
 const images=Array.from({length:30},(_,i)=>({uri:"runway://upload/image-"+i}));
 const videos=Array.from({length:9},(_,i)=>({uri:"runway://upload/video-"+i}));
 const audio=Array.from({length:10},(_,i)=>({uri:"runway://upload/audio-"+i}));
 const full=buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Preserve the subject and use all approved references",
  mode:"reference",durationSeconds:8,aspectRatio:"16:9",resolution:"720p",
  references:images,referenceVideos:videos,referenceAudio:audio
 });
 assert.equal(full.references.length,30);
 assert.equal(full.referenceVideos.length,9);
 assert.equal(full.referenceAudio.length,10);
 assert.equal(full.referenceVideos[0].uri,"runway://upload/video-0");
 const flash=buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://upload/source",prompt:"Use the supplied visual and sound references",
  mode:"reference",durationSeconds:8,aspectRatio:"16:9",resolution:"720p",
  references:images.slice(0,10),referenceVideos:videos.slice(0,4),referenceAudio:audio.slice(0,5)
 });
 assert.equal(flash.references.length,10);
 assert.equal(flash.referenceVideos.length,4);
 assert.equal(flash.referenceAudio.length,5);
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Too many videos",
  referenceVideos:Array.from({length:10},(_,i)=>({uri:"runway://upload/v"+i}))
 }),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://upload/source",prompt:"Too many images",
  references:Array.from({length:11},(_,i)=>({uri:"runway://upload/i"+i}))
 }),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://upload/source",prompt:"Unsafe reference",
  referenceAudio:[{uri:"https://example.com/audio.mp3"}]
 }),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"aleph2",videoUri:"runway://upload/source",prompt:"Unsupported reference",
  references:[{uri:"runway://upload/image"}]
 }),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});

test("governed Seedance video-to-video submission forwards server-authorized reference URIs",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET,timeout:process.env.VIDEO_GATEWAY_TIMEOUT_MS};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";process.env.VIDEO_GATEWAY_TIMEOUT_MS="10000";
 const mp4=Buffer.concat([Buffer.from("0000ftyp"),Buffer.alloc(16)]),calls=[];
 let uploadCounter=0;
 const fetchImpl=async(url,options={})=>{
  const u=String(url);
  let body=null;
  if(typeof options.body==="string"){try{body=JSON.parse(options.body);}catch{}}
  calls.push({url:u,body});
  if(u.endsWith("/uploads")){
   uploadCounter+=1;
   return new Response(JSON.stringify({
    runwayUri:"runway://upload/reference-"+uploadCounter,
    uploadUrl:"https://upload.runway.example/"+uploadCounter,
    fields:{key:"test"}
   }),{status:200});
  }
  if(u.startsWith("https://upload.runway.example/"))return new Response(null,{status:204});
  if(u.endsWith("/video_to_video"))return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174010",estimatedCost:{credits:31}}),{status:200});
  if(u.includes("/tasks/"))return new Response(JSON.stringify({status:"SUCCEEDED",model:"seedance2_5",output:["https://cdn.example.cloudfront.net/seedance-edited.mp4"]}),{status:200});
  if(u==="https://cdn.example.cloudfront.net/seedance-edited.mp4")return new Response(mp4,{status:200,headers:{"content-type":"video/mp4"}});
  throw new Error("unexpected URL "+u);
 };
 try{
  await editRunwayVideo({
   model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Keep the character consistent with the supplied references",
   mode:"reference",durationSeconds:8,aspectRatio:"16:9",resolution:"720p",
   references:[{buffer:Buffer.alloc(512),filename:"character.png",mimeType:"image/png"}],
   referenceVideos:[{buffer:Buffer.alloc(512),filename:"motion.mp4",mimeType:"video/mp4"}],
   referenceAudio:[{buffer:Buffer.alloc(512),filename:"voice.mp3",mimeType:"audio/mpeg"}],
   fetchImpl,sleepImpl:async()=>{},now:(()=>{let n=0;return()=>n+=100;})()
  });
  const submitted=calls.find(c=>c.url.endsWith("/video_to_video"));
  assert.equal(uploadCounter,3);
  assert.equal(submitted.body.references[0].uri,"runway://upload/reference-1");
  assert.equal(submitted.body.referenceVideos[0].uri,"runway://upload/reference-2");
  assert.equal(submitted.body.referenceAudio[0].uri,"runway://upload/reference-3");
 }finally{
  for(const [key,value] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key,VIDEO_GATEWAY_TIMEOUT_MS:original.timeout}))if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});

test("video-to-video submits only after both server-side gates and downloads a private-ingestion-ready MP4", async () => {
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET,timeout:process.env.VIDEO_GATEWAY_TIMEOUT_MS};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";process.env.VIDEO_GATEWAY_TIMEOUT_MS="10000";
 const mp4=Buffer.concat([Buffer.from("0000ftyp"),Buffer.alloc(16)]),calls=[];
 const fetchImpl=async(url,options={})=>{
  const u=String(url);calls.push({url:u,body:options.body?JSON.parse(options.body):null});
  if(u.endsWith("/video_to_video"))return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174000",estimatedCost:{credits:31}}),{status:200});
  if(u.includes("/tasks/"))return new Response(JSON.stringify({status:"SUCCEEDED",model:"aleph2",output:["https://cdn.example.cloudfront.net/edited.mp4"]}),{status:200});
  if(u==="https://cdn.example.cloudfront.net/edited.mp4")return new Response(mp4,{status:200,headers:{"content-type":"video/mp4"}});
  throw new Error("unexpected URL "+u);
 };
 try {
  const result=await editRunwayVideo({videoUri:"runway://upload/source",prompt:"Preserve the actor; change the background.",fetchImpl,sleepImpl:async()=>{}});
  assert.equal(result.operation,"video-to-video");assert.equal(result.sourceIsImmutable,true);
  assert.equal(result.estimatedCostCredits,31);assert.equal(result.buffer.toString("ascii",4,8),"ftyp");
  assert.equal(calls[0].url,"https://api.dev.runwayml.com/v1/video_to_video");
  assert.equal(calls[0].body.videoUri,"runway://upload/source");
 } finally {
  for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key,VIDEO_GATEWAY_TIMEOUT_MS:original.timeout}))if(v===undefined)delete process.env[k];else process.env[k]=v;
 }
});


test("Seedance 2.5 video-to-video submits the verified reference mode and returns a private-ingestion-ready MP4", async () => {
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET,timeout:process.env.VIDEO_GATEWAY_TIMEOUT_MS};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";process.env.VIDEO_GATEWAY_TIMEOUT_MS="10000";
 const mp4=Buffer.concat([Buffer.from("0000ftyp"),Buffer.alloc(16)]),calls=[];
 const fetchImpl=async(url,options={})=>{
  const u=String(url);calls.push({url:u,body:options.body?JSON.parse(options.body):null});
  if(u.endsWith("/video_to_video"))return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174001",estimatedCost:{credits:120}}),{status:200});
  if(u.includes("/tasks/"))return new Response(JSON.stringify({status:"SUCCEEDED",model:"seedance2_5",output:["https://cdn.example.cloudfront.net/seedance-edited.mp4"]}),{status:200});
  if(u==="https://cdn.example.cloudfront.net/seedance-edited.mp4")return new Response(mp4,{status:200,headers:{"content-type":"video/mp4"}});
  throw new Error("unexpected URL "+u);
 };
 try {
  const result=await editRunwayVideo({
   model:"seedance2_5",videoUri:"runway://upload/source",
   prompt:"Preserve the product; replace the background with a studio.",
   mode:"reference",durationSeconds:6,aspectRatio:"16:9",resolution:"1080p",audio:true,
   fetchImpl,sleepImpl:async()=>{}
  });
  assert.equal(result.operation,"video-to-video");assert.equal(result.sourceIsImmutable,true);
  assert.equal(result.buffer.toString("ascii",4,8),"ftyp");
  assert.equal(calls[0].url,"https://api.dev.runwayml.com/v1/video_to_video");
  assert.deepEqual(calls[0].body,{
   model:"seedance2_5",videoUri:"runway://upload/source",
   promptText:"Preserve the product; replace the background with a studio.",
   mode:"reference",outputFormat:"mp4",duration:6,ratio:"1920:1080",audio:true
  });
 } finally {
  for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key,VIDEO_GATEWAY_TIMEOUT_MS:original.timeout}))if(v===undefined)delete process.env[k];else process.env[k]=v;
 }
});

test("ephemeral upload validates the media and follows Runway's signed multipart upload flow", async () => {
 const original=process.env.RUNWAYML_API_SECRET;
 process.env.RUNWAYML_API_SECRET="test";
 const calls=[];
 const fetchImpl=async(url,options={})=>{
  const u=String(url);calls.push({url:u,options});
  if(u.endsWith("/uploads"))return new Response(JSON.stringify({
   uploadUrl:"https://uploads.runway.example/signed",
   fields:{key:"ephemeral/object",policy:"signed-policy"},
   runwayUri:"runway://ephemeral/source-video"
  }),{status:200});
  if(u==="https://uploads.runway.example/signed")return new Response(null,{status:204});
  throw new Error("unexpected URL "+u);
 };
 try {
  const result=await uploadRunwayEphemeralAsset({
   buffer:Buffer.alloc(512),filename:"source.mp4",mimeType:"video/mp4",fetchImpl
  });
  assert.equal(result.runwayUri,"runway://ephemeral/source-video");
  assert.equal(result.expiresInHours,24);
  assert.equal(calls.length,2);
  assert.equal(calls[0].options.body,JSON.stringify({filename:"source.mp4",type:"ephemeral"}));
  assert.equal(calls[1].options.body instanceof FormData,true);
  assert.equal(calls[1].options.body.get("key"),"ephemeral/object");
  assert.equal(calls[1].options.body.get("file").size,512);
 } finally {
  if(original===undefined)delete process.env.RUNWAYML_API_SECRET;else process.env.RUNWAYML_API_SECRET=original;
 }
});

test("ephemeral upload rejects invalid media before making provider requests", async () => {
 let calls=0;
 await assert.rejects(()=>uploadRunwayEphemeralAsset({
  buffer:Buffer.alloc(511),filename:"source.mp4",mimeType:"video/mp4",
  fetchImpl:async()=>{calls++;throw new Error("must not be called");}
 }),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 await assert.rejects(()=>uploadRunwayEphemeralAsset({
  buffer:Buffer.alloc(512),filename:"source.exe",mimeType:"video/mp4",
  fetchImpl:async()=>{calls++;throw new Error("must not be called");}
 }),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.equal(calls,0);
});

test("durable task submission sends exactly one POST and returns the provider task identity without polling",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 const calls=[];
 const fetchImpl=async(url,options={})=>{calls.push({url:String(url),method:options.method});return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174000",estimatedCost:{credits:24}}),{status:200});};
 try{
  const task=await submitRunwayVideoTask({model:"seedance2_5",prompt:"A quiet sunrise",durationSeconds:5,fetchImpl});
  assert.equal(task.taskId,"123e4567-e89b-42d3-a456-426614174000");
  assert.equal(task.status,"PENDING");assert.equal(task.estimatedCostCredits,24);
  assert.equal(calls.length,1);assert.equal(calls[0].method,"POST");
 }finally{
  for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;
 }
});
test("ambiguous provider submission is marked unknown and is never automatically repeated",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 let calls=0;
 const fetchImpl=async()=>{calls++;throw new Error("connection reset after request write");};
 try{
  await assert.rejects(()=>submitRunwayVideoTask({model:"seedance2_5",prompt:"A sunrise",fetchImpl}),e=>e.code==="VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
  assert.equal(calls,1);
 }finally{
  for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;
 }
});
test("existing provider task can be polled independently without creating a new task",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 const calls=[];
 const fetchImpl=async(url,options={})=>{calls.push({url:String(url),method:options.method||"GET"});return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174000",status:"RUNNING",model:"seedance2_5",output:null}),{status:200});};
 try{
  const task=await getRunwayVideoTask({taskId:"123e4567-e89b-42d3-a456-426614174000",fetchImpl});
  assert.equal(task.status,"RUNNING");assert.equal(task.outputUrl,null);
  assert.equal(calls.length,1);assert.equal(calls[0].method,"GET");assert.ok(calls[0].url.endsWith("/tasks/123e4567-e89b-42d3-a456-426614174000"));
 }finally{
  for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;
 }
});
test("completed provider task output is bounded and MP4-validated by the separate downloader",async()=>{
 const mp4=Buffer.concat([Buffer.from("0000ftyp"),Buffer.alloc(16)]);
 const buffer=await downloadRunwayVideoTaskOutput({outputUrl:"https://cdn.example.cloudfront.net/result.mp4",fetchImpl:async()=>new Response(mp4,{status:200})});
 assert.equal(buffer.toString("ascii",4,8),"ftyp");
});

test("Runway task cancellation uses DELETE and treats an already-removed task as idempotent",async()=>{
 const previous={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 Object.assign(process.env,{VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",RUNWAYML_API_SECRET:"test-key"});
 const id="123e4567-e89b-42d3-a456-426614174000",calls=[];
 try{
  const cancelled=await cancelRunwayVideoTask({taskId:id,fetchImpl:async(url,options)=>{calls.push({url:String(url),method:options.method,headers:options.headers});return new Response(null,{status:204});}});
  assert.equal(cancelled.status,"CANCELLED");
  assert.equal(calls[0].method,"DELETE");
  assert.ok(calls[0].url.endsWith("/tasks/"+id));
  assert.equal(calls[0].headers["X-Runway-Version"],"2024-11-06");
  const missing=await cancelRunwayVideoTask({taskId:id,fetchImpl:async()=>new Response(null,{status:404})});
  assert.equal(missing.status,"NOT_FOUND");
 }finally{
  for(const [key,value] of Object.entries({VIDEO_GATEWAY_ENABLED:previous.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:previous.remote,RUNWAYML_API_SECRET:previous.key}))if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});

test("Runway 404 task lookup is reconciled as terminal cancellation",async()=>{
 const previous={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 Object.assign(process.env,{VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",RUNWAYML_API_SECRET:"test-key"});
 try{
  const task=await getRunwayVideoTask({taskId:"123e4567-e89b-42d3-a456-426614174000",fetchImpl:async()=>new Response(null,{status:404})});
  assert.equal(task.status,"CANCELED");
 }finally{
  for(const [key,value] of Object.entries({VIDEO_GATEWAY_ENABLED:previous.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:previous.remote,RUNWAYML_API_SECRET:previous.key}))if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});


test("Runway API JSON responses are streamed with a hard 2 MiB cap",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 const fetchImpl=async()=>new Response("x".repeat(2*1024*1024+1),{status:200});
 try{await assert.rejects(()=>generateRunwayVideo({model:"seedance2_5",prompt:"A test scene",fetchImpl}),e=>e.code==="VIDEO_GATEWAY_INVALID_RESPONSE");}
 finally{for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
test("Runway rejects JSON responses without a readable stream rather than buffering them",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};let textRead=false;
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 const fetchImpl=async()=>({status:200,ok:true,headers:new Headers(),body:null,text:async()=>{textRead=true;return "{}";}});
 try{await assert.rejects(()=>generateRunwayVideo({model:"seedance2_5",prompt:"A test scene",fetchImpl}),e=>e.code==="VIDEO_GATEWAY_INVALID_RESPONSE");assert.equal(textRead,false);}
 finally{for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
test("Runway cancels rejected API response bodies before parsing",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};let cancelled=false;
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 const fetchImpl=async()=>({status:429,ok:false,headers:new Headers(),body:{cancel:async()=>{cancelled=true;}}});
 try{await assert.rejects(()=>generateRunwayVideo({model:"seedance2_5",prompt:"A test scene",fetchImpl}),e=>e.code==="VIDEO_GATEWAY_RATE_LIMITED");assert.equal(cancelled,true);}
 finally{for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});

test("Runway cancels declared oversized JSON and media bodies before reading",async()=>{
 const original={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";process.env.RUNWAYML_API_SECRET="test";
 let jsonCancelled=false;
 const fetchImpl=async()=>({status:200,ok:true,headers:new Headers({"content-length":String(2*1024*1024+1)}),body:{cancel:async()=>{jsonCancelled=true;}}});
 try{await assert.rejects(()=>generateRunwayVideo({model:"seedance2_5",prompt:"A test scene",fetchImpl}),e=>e.code==="VIDEO_GATEWAY_INVALID_RESPONSE");assert.equal(jsonCancelled,true);}
 finally{for(const [k,v] of Object.entries({VIDEO_GATEWAY_ENABLED:original.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:original.remote,RUNWAYML_API_SECRET:original.key}))if(v===undefined)delete process.env[k];else process.env[k]=v;}
 let mediaCancelled=false;
 await assert.rejects(()=>downloadRunwayVideoTaskOutput({outputUrl:"https://cdn.example.cloudfront.net/oversized.mp4",fetchImpl:async()=>({status:200,ok:true,headers:new Headers({"content-length":String(250*1024*1024+1)}),body:{cancel:async()=>{mediaCancelled=true;}}})}),e=>e.code==="VIDEO_GATEWAY_INVALID_RESPONSE");
 assert.equal(mediaCancelled,true);
});

test("Seedance 2.5 4K uses a documented pixel ratio and no unsupported resolution field",()=>{
 const payload=buildRunwayVideoPayload({model:"seedance2_5",prompt:"A filmic scene",durationSeconds:8,aspectRatio:"16:9",resolution:"4k"});
 assert.deepEqual(payload,{model:"seedance2_5",promptText:"A filmic scene",ratio:"3840:2160",duration:8});
 assert.equal("resolution" in payload,false);
});
test("Kling 4.0 Flash exposes its documented 720p duration and framing contract",()=>{
 const text=buildRunwayVideoPayload({model:"kling_4_flash",prompt:"A cinematic city at night",durationSeconds:5,aspectRatio:"16:9",resolution:"720p"});
 assert.deepEqual(text,{model:"kling_4_flash",ratio:"1280:720",promptText:"A cinematic city at night",duration:5});
 const image=buildRunwayImageToVideoPayload({model:"kling_4_flash",prompt:"Animate the opening frame",promptImage:"data:image/png;base64,AA==",durationSeconds:5});
 assert.deepEqual(image,{model:"kling_4_flash",promptText:"Animate the opening frame",promptImage:"data:image/png;base64,AA==",duration:5});
 assert.throws(()=>buildRunwayVideoPayload({model:"kling_4_flash",prompt:"Too long",durationSeconds:21}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
 assert.throws(()=>buildRunwayVideoPayload({model:"kling_4_flash",prompt:"Bad ratio",durationSeconds:5,aspectRatio:"4:3"}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});
test("Kling 4 accepts its documented 26,000-character prompt limit",()=>{
 const prompt="x".repeat(26000);
 assert.equal(buildRunwayVideoPayload({model:"kling_4",prompt,durationSeconds:5}).promptText.length,26000);
 assert.throws(()=>buildRunwayVideoPayload({model:"kling_4",prompt:prompt+"x",durationSeconds:5}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
});

test("Kling 3.0 multi-shot validates six segments and sends providerSettings",()=>{
 const multiPrompt=[{prompt:"Wide shot of a storm approaching",duration:5},{prompt:"Close-up of rain hitting the glass",duration:4}];
 const payload=buildRunwayVideoPayload({model:"kling3.0_pro",prompt:"",multiPrompt,aspectRatio:"16:9"});
 assert.deepEqual(payload,{model:"kling3.0_pro",ratio:"1920:1080",providerSettings:{multiPrompt,shotType:"customize"}});
 assert.equal("duration" in payload,false);
});
test("Kling 3.0 multi-shot enforces segment counts, prompt lengths, total duration and intelligence prompt",()=>{
 const valid=[{prompt:"Shot one",duration:2},{prompt:"Shot two",duration:2}];
 assert.throws(()=>buildRunwayVideoPayload({model:"kling3.0_pro",prompt:"",multiPrompt:[]}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoPayload({model:"kling3.0_pro",prompt:"",multiPrompt:[{prompt:"x",duration:3}]}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoPayload({model:"kling3.0_pro",prompt:"",multiPrompt:Array.from({length:7},()=>({prompt:"shot",duration:1}))}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoPayload({model:"kling3.0_pro",prompt:"",multiPrompt:valid,shotType:"intelligence"}),e=>e.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoPayload({model:"kling_4",prompt:"",multiPrompt:valid}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});
test("Kling 3.0 4K maps only its documented 4K aspect ratios",()=>{
 assert.deepEqual(buildRunwayVideoPayload({model:"kling3.0_4k",prompt:"A cinematic shot",durationSeconds:8,aspectRatio:"16:9"}),{
  model:"kling3.0_4k",promptText:"A cinematic shot",ratio:"3840:2160",duration:8
 });
});

test("Seedance text-to-video accepts validated native image/audio references without a text prompt", () => {
 const payload = buildRunwayVideoPayload({
  model: "seedance2_5", durationSeconds: 8, aspectRatio: "16:9", resolution: "720p",
  references: [{ uri: "runway://ephemeral/reference-image" }],
  referenceAudio: [{ uri: "runway://ephemeral/reference-audio" }]
 });
 assert.deepEqual(payload, {
  model: "seedance2_5", ratio: "1280:720", duration: 8,
  references: [{ uri: "runway://ephemeral/reference-image" }],
  referenceAudio: [{ uri: "runway://ephemeral/reference-audio" }]
 });
 assert.throws(() => buildRunwayVideoPayload({
  model: "seedance2_5", references: Array.from({length:31},()=>({uri:"runway://ephemeral/ref"}))
 }), e => e.code === "VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(() => buildRunwayVideoPayload({
  model: "gen4.5", prompt: "A scene", references: [{uri:"runway://ephemeral/ref"}]
 }), e => e.code === "VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});


test("Seedance image-to-video accepts native reference images and audio without keyframe positions", () => {
 const payload = buildRunwayImageToVideoPayload({
  model: "seedance2_5", prompt: "Animate the subject with the supplied sound",
  promptImage: [{ uri: "runway://ephemeral/subject" }],
  referenceAudio: [{ uri: "runway://ephemeral/ambience" }],
  durationSeconds: 8, aspectRatio: "16:9", resolution: "720p"
 });
 assert.deepEqual(payload, {
  model: "seedance2_5",
  promptText: "Animate the subject with the supplied sound",
  promptImage: [{ uri: "runway://ephemeral/subject" }],
  referenceAudio: [{ uri: "runway://ephemeral/ambience" }],
  duration: 8, ratio: "1280:720"
 });
 const firstFrameOnly = buildRunwayImageToVideoPayload({
  model: "seedance2_5", prompt: "A shot",
  promptImage: [{ uri: "runway://ephemeral/subject", position: "first" }],
  durationSeconds: 5, aspectRatio: "16:9", resolution: "720p"
 });
 assert.deepEqual(firstFrameOnly.promptImage, [{ uri: "runway://ephemeral/subject", position: "first" }]);
 assert.equal(firstFrameOnly.ratio, "1280:720");
 assert.throws(() => buildRunwayImageToVideoPayload({
  model: "seedance2_5", prompt: "A shot",
  promptImage: [{ uri: "runway://ephemeral/subject", position: "last" }]
 }), e => e.code === "VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(() => buildRunwayImageToVideoPayload({
  model: "seedance2_5", prompt: "",
  promptImage: [{ uri: "runway://ephemeral/subject" }],
  referenceAudio: [{ uri: "runway://ephemeral/ambience" }]
 }), e => e.code === "VIDEO_GATEWAY_INVALID_INPUT");
});


test("Seedance text-to-video accepts up to 10 native video references", () => {
 const payload = buildRunwayVideoPayload({
  model: "seedance2_5", prompt: "Follow the motion reference", durationSeconds: 8,
  aspectRatio: "16:9", resolution: "720p",
  referenceVideos: [{ uri: "runway://ephemeral/video-reference" }]
 });
 assert.deepEqual(payload.referenceVideos, [{ uri: "runway://ephemeral/video-reference" }]);
 assert.throws(() => buildRunwayVideoPayload({
  model: "seedance2_5", prompt: "A scene",
  referenceVideos: Array.from({length:11},()=>({uri:"runway://ephemeral/video-reference"}))
 }), e => e.code === "VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(() => buildRunwayVideoPayload({
  model: "gen4.5", prompt: "A scene",
  referenceVideos: [{uri:"runway://ephemeral/video-reference"}]
 }), e => e.code === "VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});


test("Seedance image-to-video accepts a first keyframe and optional last keyframe with positions", () => {
 const payload = buildRunwayImageToVideoPayload({
  model: "seedance2_5", prompt: "Move naturally between the supplied frames",
  promptImage: [
   { uri: "runway://ephemeral/first-frame", position: "first" },
   { uri: "runway://ephemeral/last-frame", position: "last" }
  ],
  durationSeconds: 8, aspectRatio: "16:9", resolution: "720p"
 });
 assert.deepEqual(payload.promptImage, [
  { uri: "runway://ephemeral/first-frame", position: "first" },
  { uri: "runway://ephemeral/last-frame", position: "last" }
 ]);
 assert.throws(() => buildRunwayImageToVideoPayload({
  model: "seedance2_5", prompt: "Bad order",
  promptImage: [{ uri: "runway://ephemeral/last-frame", position: "last" }]
 }), e => e.code === "VIDEO_GATEWAY_INVALID_INPUT");
});


test("Seedance 2.5 Flash exposes its distinct documented limits and multimodal capabilities",()=>{
 const model=listRunwayVideoModels().find(item=>item.id==="seedance2_5_flash");
 assert.ok(model);
 assert.equal(model.label,"Seedance 2.5 Flash");
 assert.equal(model.minDurationSeconds,4);
 assert.equal(model.maxDurationSeconds,30);
 assert.deepEqual(model.resolutions,["provider_default","480p","720p"]);
 assert.deepEqual(model.inputModes,["text-to-video","image-to-video","video-to-video"]);
 const caps=getRunwayVideoCapabilities("seedance2_5_flash");
 assert.equal(caps.maxReferenceImages,10);
 assert.equal(caps.maxReferenceVideos,5);
 assert.equal(caps.maxReferenceAudio,5);
 assert.deepEqual(caps.audioModes,["generated","none","reference"]);
});

test("Seedance 2.5 Flash text-to-video maps verified 480p and 720p ratios and enforces reference caps",()=>{
 const payload=buildRunwayVideoPayload({
  model:"seedance2_5_flash",prompt:"A cinematic close-up of a glass artist at work",
  durationSeconds:8,aspectRatio:"16:9",resolution:"720p",
  references:[{uri:"runway://ephemeral/subject"}],
  referenceVideos:[{uri:"runway://ephemeral/motion"}],
  referenceAudio:[{uri:"runway://ephemeral/sound"}]
 });
 assert.equal(payload.ratio,"1280:720");
 assert.deepEqual(payload.references,[{uri:"runway://ephemeral/subject"}]);
 assert.deepEqual(payload.referenceVideos,[{uri:"runway://ephemeral/motion"}]);
 assert.deepEqual(payload.referenceAudio,[{uri:"runway://ephemeral/sound"}]);
 const low=buildRunwayVideoPayload({model:"seedance2_5_flash",prompt:"A scene",durationSeconds:8,aspectRatio:"21:9",resolution:"480p"});
 assert.equal(low.ratio,"992:432");
 assert.throws(()=>buildRunwayVideoPayload({
  model:"seedance2_5_flash",prompt:"A scene",durationSeconds:8,aspectRatio:"16:9",resolution:"1080p"
 }),error=>error.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
 assert.throws(()=>buildRunwayVideoPayload({
  model:"seedance2_5_flash",prompt:"A scene",durationSeconds:8,aspectRatio:"16:9",resolution:"720p",
  referenceVideos:Array.from({length:6},()=>({uri:"runway://ephemeral/video"}))
 }),error=>error.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoPayload({
  model:"seedance2_5_flash",prompt:"A scene",durationSeconds:8,aspectRatio:"16:9",resolution:"720p",draft:true
 }),error=>error.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});

test("Seedance 2.5 Flash image-to-video supports keyframes and bounded reference mode",()=>{
 const keyframes=buildRunwayImageToVideoPayload({
  model:"seedance2_5_flash",prompt:"Animate between these two keyframes",
  promptImage:[
   {uri:"runway://ephemeral/first",position:"first"},
   {uri:"runway://ephemeral/last",position:"last"}
  ],
  durationSeconds:8,aspectRatio:"9:16",resolution:"720p"
 });
 assert.equal(keyframes.ratio,"720:1280");
 assert.equal(keyframes.model,"seedance2_5_flash");
 const refs=buildRunwayImageToVideoPayload({
  model:"seedance2_5_flash",prompt:"Use the images as visual references",
  promptImage:Array.from({length:10},(_,i)=>({uri:"runway://ephemeral/ref-"+i})),
  referenceAudio:[{uri:"runway://ephemeral/audio"}],
  durationSeconds:8,aspectRatio:"1:1",resolution:"480p"
 });
 assert.equal(refs.ratio,"640:640");
 assert.equal(refs.promptImage.length,10);
 assert.equal(refs.referenceAudio.length,1);
 assert.throws(()=>buildRunwayImageToVideoPayload({
  model:"seedance2_5_flash",prompt:"Too many references",
  promptImage:Array.from({length:11},(_,i)=>({uri:"runway://ephemeral/ref-"+i})),
  durationSeconds:8,aspectRatio:"16:9",resolution:"720p"
 }),error=>error.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayImageToVideoPayload({
  model:"seedance2_5_flash",prompt:"Unsupported output tier",
  promptImage:"data:image/png;base64,aGVsbG8=",
  durationSeconds:8,aspectRatio:"16:9",resolution:"4k"
 }),error=>error.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});


test("Runway accepts the RUNWAY_API_KEY alias used by provider readiness",async()=>{
 const previous={enabled:process.env.VIDEO_GATEWAY_ENABLED,remote:process.env.VIDEO_GATEWAY_ALLOW_REMOTE,key:process.env.RUNWAY_API_KEY,legacy:process.env.RUNWAYML_API_SECRET};
 process.env.VIDEO_GATEWAY_ENABLED="true";
 process.env.VIDEO_GATEWAY_ALLOW_REMOTE="true";
 process.env.RUNWAY_API_KEY="test-api-key";
 delete process.env.RUNWAYML_API_SECRET;
 const calls=[];
 const fetchImpl=async(url,options={})=>{
  calls.push({url:String(url),authorization:options.headers?.authorization});
  return new Response(JSON.stringify({id:"123e4567-e89b-42d3-a456-426614174001"}),{status:200});
 };
 try{
  const task=await submitRunwayVideoTask({model:"seedance2_5_flash",prompt:"A quiet sunrise",durationSeconds:5,fetchImpl});
  assert.equal(task.taskId,"123e4567-e89b-42d3-a456-426614174001");
  assert.equal(calls.length,1);
  assert.equal(calls[0].authorization,"Bearer test-api-key");
 }finally{
  for(const [key,value] of Object.entries({VIDEO_GATEWAY_ENABLED:previous.enabled,VIDEO_GATEWAY_ALLOW_REMOTE:previous.remote,RUNWAY_API_KEY:previous.key,RUNWAYML_API_SECRET:previous.legacy}))if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});


test("Seedance 2.5 Flash advertises and validates its video-to-video reference, extend and edit modes",()=>{
 const model=listRunwayVideoModels().find(item=>item.id==="seedance2_5_flash");
 assert.ok(model.inputModes.includes("video-to-video"));
 const reference=buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://ephemeral/source-video",
  prompt:"Continue the scene with consistent wardrobe and lighting",
  mode:"reference",durationSeconds:8,aspectRatio:"9:16",audio:true
 });
 assert.deepEqual(reference,{
  model:"seedance2_5_flash",videoUri:"runway://ephemeral/source-video",
  promptText:"Continue the scene with consistent wardrobe and lighting",
  mode:"reference",outputFormat:"mp4",duration:8,ratio:"720:1280",audio:true
 });
 const extend=buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://ephemeral/source-video",
  prompt:"Extend the scene into the next beat",mode:"extend",duration:"auto"
 });
 assert.equal(extend.duration,"auto");
 assert.equal("ratio" in extend,false);
 const edit=buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://ephemeral/source-video",
  prompt:"Replace the background with a quiet mountain road",mode:"edit",duration:"auto"
 });
 assert.equal(edit.duration,"auto");
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://ephemeral/source-video",
  prompt:"Invalid edit duration",mode:"edit"
 }),error=>error.code==="VIDEO_GATEWAY_INVALID_INPUT");
 assert.throws(()=>buildRunwayVideoToVideoPayload({
  model:"seedance2_5_flash",videoUri:"runway://ephemeral/source-video",
  prompt:"Flash does not accept this overlay",keyframes:[{uri:"runway://ephemeral/keyframe",at:0.5}]
 }),error=>error.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});


test("Seedance 2.5 and Flash carry MOV output across text, image and video-to-video",()=>{
 const text=buildRunwayVideoPayload({model:"seedance2_5_flash",prompt:"A cinematic product reveal",durationSeconds:5,aspectRatio:"16:9",resolution:"720p",outputFormat:"mov"});
 assert.equal(text.outputFormat,"mov");
 const image=buildRunwayImageToVideoPayload({model:"seedance2_5_flash",prompt:"Animate the product frame",promptImage:"data:image/png;base64,iVBORw0KGgo=",durationSeconds:5,aspectRatio:"16:9",resolution:"720p",outputFormat:"mov"});
 assert.equal(image.outputFormat,"mov");
 const video=buildRunwayVideoToVideoPayload({model:"seedance2_5_flash",videoUri:"runway://upload/source",prompt:"Preserve the subject and motion",mode:"reference",durationSeconds:5,aspectRatio:"16:9",outputFormat:"mov"});
 assert.equal(video.outputFormat,"mov");
 assert.throws(()=>buildRunwayVideoPayload({model:"kling_4",prompt:"A scene",outputFormat:"mov"}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
 assert.throws(()=>buildRunwayVideoToVideoPayload({model:"seedance2_5",videoUri:"runway://upload/source",prompt:"Preview",mode:"reference",durationSeconds:5,aspectRatio:"16:9",draft:true,outputFormat:"mov"}),e=>e.code==="VIDEO_GATEWAY_UNSUPPORTED_CAPABILITY");
});
