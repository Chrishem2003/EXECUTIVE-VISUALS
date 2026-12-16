import test from "node:test";
import assert from "node:assert/strict";
import {createHeyGenVideoTranslationGateway} from "../heygen-video-translation-gateway.mjs";

const env={HEYGEN_TRANSLATION_ENABLED:"true",HEYGEN_TRANSLATION_ALLOW_REMOTE:"true",HEYGEN_API_KEY:"test-key",
 HEYGEN_TRANSLATION_SOURCE_HOSTS:"private.example.com",HEYGEN_TRANSLATION_OUTPUT_HOSTS:"cdn.heygen.com"};
const videoUrl="https://private.example.com/owner/project/source.mp4?signature=short-lived";
const translationIds=["translation_123456","translation_654321"];

test("HeyGen video translation submits one idempotent request for multiple selected languages",async()=>{
 let seen;
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async(url,options)=>{
  seen={url:String(url),options};return Response.json({data:{video_translation_ids:translationIds.map(id=>({video_translation_id:id}))}});
 }});
 const result=await gateway.createTranslation({videoUrl,targetLanguages:["Spanish (Spain)","French (France)"],inputLanguage:"English",
  mode:"precision",speakerCount:2,removeBackgroundMusic:true,enhanceSpeech:true,idempotencyKey:"workflow:run-1:node-1"});
 assert.deepEqual(result.translationIds,translationIds);
 assert.equal(result.status,"queued");
 assert.equal(seen.url,"https://api.heygen.com/v3/video-translations");
 assert.equal(seen.options.headers["x-api-key"],"test-key");
 assert.equal(seen.options.headers["Idempotency-Key"],"workflow:run-1:node-1");
 const body=JSON.parse(seen.options.body);
 assert.deepEqual(body.video,{type:"url",url:videoUrl});
 assert.deepEqual(body.output_languages,["Spanish (Spain)","French (France)"]);
 assert.equal(body.mode,"precision");
 assert.equal(body.speaker_num,2);
 assert.equal(body.disable_music_track,true);
 assert.equal(body.enable_speech_enhancement,true);
 assert.equal("enable_caption" in body,false);
});

test("HeyGen provider and remote gates block before network access",async()=>{
 let calls=0;
 const gateway=createHeyGenVideoTranslationGateway({env:{HEYGEN_API_KEY:"test-key"},fetchImpl:async()=>{calls++;}});
 await assert.rejects(()=>gateway.createTranslation({videoUrl,targetLanguages:["Spanish"]}),e=>e.code==="HEYGEN_TRANSLATION_REMOTE_DISABLED");
 assert.equal(calls,0);
});

test("translation source URLs must be HTTPS and from the private-storage allowlist",async()=>{
 let calls=0;
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async()=>{calls++;return Response.json({data:{video_translation_ids:["translation_123456"]}});}});
 await assert.rejects(()=>gateway.createTranslation({videoUrl:"https://attacker.example/source.mp4",targetLanguages:["Spanish"]}),
  e=>e.code==="HEYGEN_TRANSLATION_SOURCE_INVALID");
 await assert.rejects(()=>gateway.createTranslation({videoUrl:"http://private.example.com/source.mp4",targetLanguages:["Spanish"]}),
  e=>e.code==="HEYGEN_TRANSLATION_SOURCE_INVALID");
 assert.equal(calls,0);
});

test("translation rejects duplicate or excessive target languages and malformed idempotency keys",async()=>{
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async()=>Response.json({data:{video_translation_ids:["translation_123456"]}})});
 await assert.rejects(()=>gateway.createTranslation({videoUrl,targetLanguages:["Spanish","spanish"]}),e=>e.code==="HEYGEN_TRANSLATION_LANGUAGES_INVALID");
 await assert.rejects(()=>gateway.createTranslation({videoUrl,targetLanguages:Array(13).fill("Spanish")}),e=>e.code==="HEYGEN_TRANSLATION_LANGUAGES_INVALID");
 await assert.rejects(()=>gateway.createTranslation({videoUrl,targetLanguages:["Spanish"],idempotencyKey:"bad key"}),e=>e.code==="HEYGEN_TRANSLATION_IDEMPOTENCY_INVALID");
});

test("HeyGen proofread session requires valid language tags and exposes a review handle",async()=>{
 let seen;
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async(url,options)=>{
  seen={url:String(url),options};return Response.json({data:{proofread_id:"proofread_123456",status:"processing"}});
 }});
 const result=await gateway.createProofread({videoUrl,targetLanguages:["es-ES","fr-FR"],title:"Campaign localization",mode:"precision",
  idempotencyKey:"workflow:run-2:proofread"});
 assert.equal(result.proofreadId,"proofread_123456");
 assert.equal(result.status,"processing");
 assert.equal(seen.url,"https://api.heygen.com/v3/video-translations/proofreads");
 const body=JSON.parse(seen.options.body);
 assert.deepEqual(body.output_languages,["es-ES","fr-FR"]);
 assert.equal(body.title,"Campaign localization");
 await assert.rejects(()=>gateway.createProofread({videoUrl,targetLanguages:["Spanish"],title:"bad"}),e=>e.code==="HEYGEN_TRANSLATION_LANGUAGES_INVALID");
});

test("proofread SRT URLs are returned only from explicitly approved HeyGen output hosts",async()=>{
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async()=>Response.json({data:{
  edited_srt_url:"https://cdn.heygen.com/edited.srt?signature=temporary",
  original_srt_url:"https://attacker.example/original.srt"
 }})});
 const result=await gateway.getProofreadSrt("proofread_123456");
 assert.equal(result.editedSrtUrl,"https://cdn.heygen.com/edited.srt?signature=temporary");
 assert.equal(result.originalSrtUrl,null);
});

test("proofread subtitle downloads do not send provider credentials and enforce bounded media types",async()=>{
 let seen;
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async(url,options)=>{
  seen={url:String(url),options};return new Response(["1","00:00:00,000 --> 00:00:01,000","Hello",""].join(String.fromCharCode(10)),{status:200,headers:{"content-type":"application/x-subrip"}});
 }});
 const result=await gateway.downloadProofreadSrt({url:"https://cdn.heygen.com/edited.srt?signature=temporary"});
 assert.match(result.buffer.toString("utf8"),/Hello/);
 assert.equal(seen.options.headers?.["x-api-key"],undefined);
 assert.equal(seen.options.redirect,"error");
});

test("edited proofread SRT is uploaded by private URL and final generation uses the approved session",async()=>{
 const calls=[];
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async(url,options)=>{
  calls.push({url:String(url),options});
  return Response.json({data:{video_translation_ids:["translation_123456"]}});
 }});
 await gateway.updateProofreadSrt({proofreadId:"proofread_123456",srtUrl:videoUrl,idempotencyKey:"workflow:run-3:srt"});
 const generated=await gateway.generateFromProofread({proofreadId:"proofread_123456",translateAudioOnly:true,idempotencyKey:"workflow:run-3:generate"});
 assert.equal(calls[0].options.method,"PUT");
 assert.deepEqual(JSON.parse(calls[0].options.body),{srt:{type:"url",url:videoUrl}});
 assert.equal(calls[1].url,"https://api.heygen.com/v3/video-translations/proofreads/proofread_123456/generate");
 assert.deepEqual(JSON.parse(calls[1].options.body),{translate_audio_only:true});
 assert.deepEqual(generated.translationIds,["translation_123456"]);
});

test("translation status reads a provider task without leaking an unvalidated output URL",async()=>{
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async()=>Response.json({data:{
  id:"translation_123456",status:"completed",output_language:"es-ES",video_url:"https://cdn.heygen.com/result.mp4"
 }})});
 const result=await gateway.getTranslation("translation_123456");
 assert.equal(result.status,"completed");
 assert.equal(result.outputLanguage,"es-ES");
 assert.equal(result.videoUrl,"https://cdn.heygen.com/result.mp4");
 await assert.rejects(()=>gateway.getTranslation("../other"),e=>e.code==="HEYGEN_TRANSLATION_ID_INVALID");
});

test("reads the current HeyGen language catalogue without mutating provider state",async()=>{
 let seen;
 const gateway=createHeyGenVideoTranslationGateway({env,fetchImpl:async(url,options)=>{
  seen={url:String(url),options};return Response.json({data:{languages:["English","Spanish (Spain)","French (France)"],available_on_current_plan:["English","Spanish (Spain)"]}});
 }});
 const languages=await gateway.listLanguages();
 assert.deepEqual(languages,{languages:["English","Spanish (Spain)","French (France)"],available_on_current_plan:["English","Spanish (Spain)"]});
 assert.equal(seen.url,"https://api.heygen.com/v3/video-translations/languages");
 assert.equal(seen.options.method,"GET");
});
