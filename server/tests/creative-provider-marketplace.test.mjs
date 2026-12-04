import test from "node:test";
import assert from "node:assert/strict";
import { buildCreativeProviderMarketplace } from "../creative-provider-marketplace.mjs";

const model = (id,label=id) => ({id,label,available:true,executionVerified:true,readiness:"ready"});
const record = (provider,models,extra={}) => ({id:"video-"+provider,provider,status:"ready",model:models[0]?.id||null,availableModels:models,capabilities:provider==="gemini"?["image.generate"]:["video.generate"],reason:"ready",...extra});

test("directory advertises broad creative ecosystem without claiming unintegrated providers are selectable",()=>{
  const result=buildCreativeProviderMarketplace({providerCatalog:{providers:[]}});
  assert.ok(result.summary.total>=25);
  assert.equal(result.summary.selectable,0);
  assert.equal(result.policy.credentialsExposed,false);
  assert.equal(result.policy.providerRequestsSubmitted,false);
  assert.equal(result.policy.unintegratedProvidersCannotBeSelected,true);
  for(const id of ["runway","fal","luma","kling","seedance","replicate","openai","elevenlabs","heygen","recraft"])
    assert.ok(result.providers.some(item=>item.id===id),id+" should be discoverable");
  assert.equal(result.providers.find(item=>item.id==="replicate").status,"adapter_not_integrated");
});

test("configured Runway models expose vendor choices only when exact models pass execution readiness",()=>{
  const result=buildCreativeProviderMarketplace({providerCatalog:{providers:[
    record("runway",[model("gen4.5","Runway Gen-4.5"),model("kling_4","Kling 4.0"),model("seedance2_5","Seedance 2.5"),model("gemini_omni_flash_1.2","Gemini Omni Flash 1.2")])
  ]}});
  for(const id of ["runway","kling","seedance","google-gemini"]) {
    const provider=result.providers.find(item=>item.id===id);
    assert.equal(provider.selectable,true,id);
    assert.equal(provider.route,id==="runway"?"direct":"aggregated");
  }
  assert.equal(result.providers.find(item=>item.id==="veo").selectable,false,"Veo is not inferred from Gemini Omni");
  assert.deepEqual(result.providers.find(item=>item.id==="runway").connectedModalities,["video"]);
  assert.deepEqual(result.providers.find(item=>item.id==="google-gemini").connectedModalities,["video"]);
  assert.equal(result.providers.find(item=>item.id==="replicate").selectable,false);
});

test("FAL, Luma and Gemini are selectable only from matching ready records",()=>{
  const result=buildCreativeProviderMarketplace({providerCatalog:{providers:[
    record("fal",[],{model:"fal-ai/seedance/video"}),
    record("luma",[model("ray-3.2","Luma Ray 3.2")]),
    record("gemini",[model("nano-banana-pro","Nano Banana Pro")])
  ]}});
  assert.equal(result.providers.find(item=>item.id==="fal").selectable,true);
  assert.equal(result.providers.find(item=>item.id==="luma").selectable,true);
  assert.equal(result.providers.find(item=>item.id==="google-gemini").selectable,true);
  assert.deepEqual(result.providers.find(item=>item.id==="google-gemini").connectedModalities,["image"]);
  assert.equal(result.providers.find(item=>item.id==="seedance").selectable,false,
    "An opaque FAL model id must not be guessed to be an approved Seedance adapter");
});

test("disabled and unverified model records never become selectable",()=>{
  const result=buildCreativeProviderMarketplace({providerCatalog:{providers:[
    {id:"video",provider:"runway",status:"remote_opt_in_required",availableModels:[model("kling_4")]},
    {id:"image",provider:"gemini",status:"ready",availableModels:[{...model("nano-banana-pro"),executionVerified:false}]}
  ]}});
  assert.equal(result.providers.find(item=>item.id==="runway").selectable,false);
  assert.equal(result.providers.find(item=>item.id==="kling").selectable,false);
  assert.equal(result.providers.find(item=>item.id==="google-gemini").selectable,false);
  assert.equal(result.providers.find(item=>item.id==="google-gemini").status,"unverified");
  assert.deepEqual(result.providers.find(item=>item.id==="google-gemini").connectedModalities,[]);
});

test("direct Replicate, Veo, HeyGen and ElevenLabs records are exposed only when ready",()=>{
 const result=buildCreativeProviderMarketplace({providerCatalog:{providers:[
  record("replicate",[model("owner/model","Pinned Replicate model")]),
  record("google-veo",[model("veo-3.1-generate-001","Google Veo 3.1")]),
  record("heygen",[model("avatar-iv","HeyGen Avatar IV")]),
  record("elevenlabs",[model("eleven_multilingual_v2","ElevenLabs Speech")],{capabilities:["voice.generate","audio.generate","voice.dub"]})
 ]}});
 for(const id of ["replicate","veo","heygen","elevenlabs"])assert.equal(result.providers.find(item=>item.id===id).selectable,true,id);
 assert.deepEqual(result.providers.find(item=>item.id==="elevenlabs").connectedModalities.sort(),["audio","speech"]);
});
