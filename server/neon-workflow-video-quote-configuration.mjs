import {createHash} from "node:crypto";
import {createVideoWorkflowCloudRequest} from "./video-workflow-cloud-contract.mjs";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const SFX_V2_RETIRES_AT=Date.parse("2027-03-01T00:00:00.000Z");
const billableAudioMinutes=seconds=>Number((Math.floor(seconds*1_000_000/60)/1_000_000).toFixed(6));
const fail=(code,message)=>Object.assign(new Error(message),{code});
function sourceOutput(source,portId){
 if(!object(source)||typeof portId!=="string"||!Array.isArray(source.outputs)||!source.outputs.some(port=>port?.id===portId))return undefined;
 const config=object(source.config)?source.config:{};
 if(source.kind==="prompt"||source.kind==="text"){
  const value=config.text??config.prompt??config.value;
  return typeof value==="string"?value:undefined;
 }
 if(source.kind==="reference"||source.kind==="upload"){
  if(["durationSeconds","sourceVideoDurationSeconds"].includes(portId)){
   const duration=config.durationSeconds??config.sourceDurationSeconds??config.metadata?.durationSeconds;
   return Number.isFinite(Number(duration))?Number(duration):undefined;
  }
  const value=config.assetId??config.sourceAssetId;
  return typeof value==="string"?value:undefined;
 }
 if(["media.probe","video.probe","probe"].includes(source.kind)&&["durationSeconds","sourceVideoDurationSeconds"].includes(portId)){
  const duration=config.durationSeconds??config.metadata?.durationSeconds;
  return Number.isFinite(Number(duration))?Number(duration):undefined;
 }
 return undefined;
}
function connectedVideoValues(snapshot,node){
 const values={},nodes=new Map((snapshot.nodes||[]).filter(object).map(item=>[item.id,item]));
 const incoming=(snapshot.edges||[]).filter(edge=>edge?.targetNodeId===node.id);
 const requestPorts=new Set(["prompt","text","script","input","negativeprompt","negativeprompttext",
  "sourcevideo","sourcevideoassetid","sourceassetid","video","startframe","startframeassetid","image",
  "referenceimages","referenceimageassetids","references","referencevideos","referencevideoassetids",
  "referenceaudio","referenceaudioassetids","sourcevideodurationseconds","sourceaudiodurationseconds","sourceaudioseconds","sourcedurationseconds","durationseconds","providerprojectid","providerlanguageid","targetlanguage","approval","approved"]);
 for(const edge of incoming){
  const inputKey=String(edge?.targetPortId||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  if(["approval","approved"].includes(inputKey))continue;
  if(!requestPorts.has(inputKey))throw fail("WORKFLOW_VIDEO_QUOTE_INPUT_UNRESOLVED","A connected video input is not part of the verified Runway quote contract.");
  const source=nodes.get(edge.sourceNodeId),value=sourceOutput(source,edge.sourcePortId);
  if(value===undefined)throw fail("WORKFLOW_VIDEO_QUOTE_INPUT_UNRESOLVED","A connected video request input is dynamic or cannot be reconstructed from the immutable graph; refusing to quote a different request.");
  const input=(node.inputs||[]).find(port=>port?.id===edge.targetPortId);
  const current=values[edge.targetPortId];
  values[edge.targetPortId]=current===undefined?value:input?.multiple?(Array.isArray(current)?[...current,value]:[current,value]):[current,value];
 }
 for(const [portId,value] of Object.entries(values)){
  const key=portId.toLowerCase().replace(/[^a-z0-9]/g,"");
  if(["prompt","text","script","input"].includes(key)&&typeof value==="string")values.prompt=value;
  else if(["negativeprompt","negativeprompttext"].includes(key)&&typeof value==="string")values.negativePrompt=value;
  else if(["sourcevideo","sourcevideoassetid","video"].includes(key)&&typeof value==="string")values.sourceVideoAssetId=value;
  else if(key==="sourceassetid"&&typeof value==="string")values.sourceAssetId=value;
  else if(["startframe","startframeassetid","image"].includes(key)&&typeof value==="string")values.startFrameAssetId=value;
  else if(["referenceimages","referenceimageassetids","references"].includes(key))values.referenceImageAssetIds=Array.isArray(value)?value:[value];
  else if(["referencevideos","referencevideoassetids"].includes(key))values.referenceVideoAssetIds=Array.isArray(value)?value:[value];
  else if(["referenceaudio","referenceaudioassetids"].includes(key))values.referenceAudioAssetIds=Array.isArray(value)?value:[value];
  else if(["sourcevideodurationseconds","sourceaudiodurationseconds","sourceaudioseconds","sourcedurationseconds","durationseconds"].includes(key)&&Number.isFinite(Number(value)))values.sourceAudioSeconds=Number(value);
  else if(key==="providerprojectid"&&typeof value==="string")values.providerProjectId=value;
  else if(key==="providerlanguageid"&&typeof value==="string")values.providerLanguageId=value;
  else if(key==="targetlanguage"&&typeof value==="string")values.targetLanguage=value;
 }
 return values;
}
function connectedImageValues(snapshot,node){
 const values={},nodes=new Map((snapshot.nodes||[]).filter(object).map(item=>[item.id,item]));
 const incoming=(snapshot.edges||[]).filter(edge=>edge?.targetNodeId===node.id);
 const requestPorts=new Set(["prompt","text","negativeprompt","negativeprompttext","referenceimage","referenceimageassetid","image","imageassetid","input"]);
 for(const edge of incoming){
  const port=String(edge?.targetPortId||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  if(!requestPorts.has(port))throw fail("WORKFLOW_IMAGE_QUOTE_INPUT_UNRESOLVED","A connected image input is not part of the verified image quote contract.");
  const source=nodes.get(edge.sourceNodeId),value=sourceOutput(source,edge.sourcePortId);
  if(value===undefined)throw fail("WORKFLOW_IMAGE_QUOTE_INPUT_UNRESOLVED","A connected image input is dynamic or cannot be reconstructed from the immutable graph; refusing to quote a different request.");
  const input=(node.inputs||[]).find(item=>item?.id===edge.targetPortId),current=values[edge.targetPortId];
  values[edge.targetPortId]=current===undefined?value:input?.multiple?(Array.isArray(current)?[...current,value]:[current,value]):[current,value];
 }
 return values;
}
const boundedCards=raw=>{
 if(typeof raw!=="string"||!raw.trim())return [];
 if(Buffer.byteLength(raw,"utf8")>256*1024)throw fail("WORKFLOW_RATE_CARD_CONFIG_INVALID","Provider rate-card configuration exceeds 256 KiB.");
 let parsed;
 try{parsed=JSON.parse(raw);}catch{throw fail("WORKFLOW_RATE_CARD_CONFIG_INVALID","NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON must contain valid JSON.");}
 if(!Array.isArray(parsed)||parsed.length<1||parsed.length>100||parsed.some(card=>!object(card))){
  throw fail("WORKFLOW_RATE_CARD_CONFIG_INVALID","Workflow provider rate-card configuration must contain 1–100 JSON objects.");
 }
 return parsed.map(card=>JSON.parse(JSON.stringify(card)));
};

/**
 * Build deterministic image, video and ElevenLabs audio quote descriptors
 * backed by administrator-attested, source-fingerprinted USD rate cards.
 * No provider or database requests are made while constructing this config.
 */
export function createNeonWorkflowVideoQuoteConfiguration({env=process.env,now=()=>new Date()}={}){
 const cards=boundedCards(env.NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON);
 if(!cards.length)return null;
 const keys=new Set();
 for(const card of cards){
  const key=String(card.provider||"").toLowerCase()+":"+String(card.model||"");
  if(!/^[a-z0-9][a-z0-9._-]{0,99}:[^:]{1,160}$/.test(key)||keys.has(key))throw fail("WORKFLOW_RATE_CARD_CONFIG_INVALID","Workflow rate cards must use unique exact provider/model keys.");
  keys.add(key);
 }
 const resolveRateCard=async({provider,model}={})=>{
  const card=cards.find(item=>String(item.provider||"").toLowerCase()===String(provider||"").toLowerCase()&&item.model===model);
  return card?JSON.parse(JSON.stringify(card)):null;
 };
 const describeNode=async({node,nodeId,runId,projectId,snapshot}={})=>{
  if(!object(node))return null;
  if(node.kind==="image.generate"){
   const provider=String(node.config?.provider||"").toLowerCase(),model=String(node.config?.model||"");
   if(!provider||!model)return null;
   if(!object(snapshot)||!Array.isArray(snapshot.nodes)||!Array.isArray(snapshot.edges))
    throw fail("WORKFLOW_IMAGE_QUOTE_GRAPH_INVALID","Image workflow quote requires the immutable workflow graph.");
   const values=connectedImageValues(snapshot,node);
   return Object.freeze({provider,model,request:{config:object(node.config)?node.config:{},values},usage:Object.freeze({imageCount:1})});
  }
  if(node.kind==="video.translate"){
   const provider=String(node.config?.provider||"heygen").toLowerCase(),model=String(node.config?.model||"video-translation");
   if(provider!=="heygen"||model!=="video-translation")return null;
   if(!object(snapshot)||!Array.isArray(snapshot.nodes)||!Array.isArray(snapshot.edges))
    throw fail("WORKFLOW_VIDEO_TRANSLATION_QUOTE_GRAPH_INVALID","HeyGen translation quote requires the immutable workflow graph.");
   const values=connectedVideoValues(snapshot,node),config=object(node.config)?node.config:{};
   const sourceAssetId=String(config.sourceAssetId||values.sourceVideoAssetId||"").trim();
   const targetLanguages=Array.isArray(config.targetLanguages)?config.targetLanguages.map(value=>typeof value==="string"?value.trim():value):[];
   const sourceDurationSeconds=Number(config.sourceDurationSeconds??values.sourceAudioSeconds??values.sourceVideoDurationSeconds);
   if(!sourceAssetId.trim()||!Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<2||sourceDurationSeconds>18000||
      targetLanguages.length<1||targetLanguages.length>12||targetLanguages.some(value=>typeof value!=="string"||!value.trim()))
    throw fail("WORKFLOW_VIDEO_TRANSLATION_QUOTE_USAGE_INVALID","HeyGen translation quote requires a private source asset, verified duration and 1–12 target languages.");
   if(typeof projectId!=="string"||!projectId.trim()||typeof runId!=="string"||!runId.trim())
    throw fail("WORKFLOW_VIDEO_TRANSLATION_QUOTE_SCOPE_INVALID","HeyGen translation quote requires immutable project and run identities.");
   const request={
    sourceAssetId,targetLanguages,inputLanguage:typeof config.inputLanguage==="string"?config.inputLanguage.trim()||null:null,mode:config.mode||"speed",
    translateAudioOnly:config.translateAudioOnly===true,speakerCount:config.speakerCount??null,
    brandGlossaryId:typeof config.brandGlossaryId==="string"?config.brandGlossaryId.trim()||null:null,
    title:typeof config.title==="string"?config.title.trim()||null:null,
    enableDynamicDuration:config.enableDynamicDuration!==false,removeBackgroundMusic:config.removeBackgroundMusic===true,
    enhanceSpeech:config.enhanceSpeech===true,keepSameFormat:config.keepSameFormat===true,
    startTime:config.startTime??null,endTime:config.endTime??null,sourceDurationSeconds
   };
   return Object.freeze({provider,model,request:Object.freeze(request),
    usage:Object.freeze({referenceVideoSeconds:sourceDurationSeconds*targetLanguages.length})});
  }
  if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"){
   const config=object(node.config)?node.config:{},values=connectedVideoValues(snapshot,node);
   const text=String(config.text??values.text??values.script??values.prompt??"").trim();
   const voiceId=String(config.voiceId||"").trim();
   const model=String(config.modelId||"eleven_multilingual_v2");
   const outputFormat=String(config.outputFormat||"mp3_44100_128");
   const allowedModels=new Set(["eleven_multilingual_v2","eleven_turbo_v2_5","eleven_flash_v2_5"]);
   if(!text||text.length>10000||! /^[A-Za-z0-9_-]{1,100}$/.test(voiceId)||!allowedModels.has(model)||
      !["mp3_22050_32","mp3_44100_128","mp3_44100_192"].includes(outputFormat))
    throw fail("WORKFLOW_ELEVENLABS_SPEECH_QUOTE_INVALID","ElevenLabs speech quote requires bounded text, an authorized voice ID, an enabled model and output format.");
   const settings=object(config.settings)?config.settings:{};
   return Object.freeze({provider:"elevenlabs",model,request:Object.freeze({text,voiceId,modelId:model,outputFormat,settings}),
    usage:Object.freeze({characterCount:text.length})});
  }
  if(node.kind==="audio.sound_effect.generate"){
   const config=object(node.config)?node.config:{},values=connectedVideoValues(snapshot,node);
   const prompt=String(config.prompt??values.prompt??values.text??"").trim();
   const durationSeconds=Number(config.durationSeconds);
   const promptInfluence=Number(config.promptInfluence??0.3);
   const loop=config.loop===true;
   if(config.loop!==undefined&&typeof config.loop!=="boolean")throw fail("WORKFLOW_ELEVENLABS_SOUND_QUOTE_INVALID","Sound-effect loop must be a boolean.");
   const outputFormat=String(config.outputFormat||"mp3_44100_128");
   const model=String(config.modelId||"eleven_text_to_sound_v3");
   if(model==="eleven_text_to_sound_v2"){
    const current=now();
    if(!(current instanceof Date)||!Number.isFinite(current.getTime()))throw fail("WORKFLOW_ELEVENLABS_SOUND_MODEL_CLOCK_INVALID","SFX model retirement clock is invalid; legacy quotes are blocked.");
    if(current.getTime()>=SFX_V2_RETIRES_AT)throw fail("WORKFLOW_ELEVENLABS_SOUND_MODEL_RETIRED","ElevenLabs Sound Effects v2 is retired; request a v3 quote with its separately verified rate card.");
   }
   if(!prompt||prompt.length>2000||!["eleven_text_to_sound_v2","eleven_text_to_sound_v3"].includes(model)||
      !Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>30||
      !Number.isFinite(promptInfluence)||promptInfluence<0||promptInfluence>1||
      !["mp3_22050_32","mp3_44100_128"].includes(outputFormat))
    throw fail("WORKFLOW_ELEVENLABS_SOUND_QUOTE_INVALID","Sound-effect quote requires a prompt, explicit 0.5–30 second duration, valid prompt influence and enabled output format.");
   return Object.freeze({provider:"elevenlabs",model,request:Object.freeze({prompt,durationSeconds,promptInfluence,loop,outputFormat,modelId:model}),
    usage:Object.freeze({audioMinutes:billableAudioMinutes(durationSeconds)})});
  }
  if(node.kind==="audio.dubbing.create"){
   const config=object(node.config)?node.config:{};
   const values=connectedVideoValues(snapshot,node);
   const sourceAssetId=String(config.sourceAssetId||values.sourceAssetId||"").trim();
   const targetLanguage=String(config.targetLanguage||"").trim();
   const sourceLanguage=String(config.sourceLanguage||"").trim();
   const sourceDurationSeconds=Number(config.sourceDurationSeconds??values.sourceAudioSeconds??values.sourceVideoDurationSeconds);
   const model=String(config.modelId||"dubbing_v2");
   const languagePattern=/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
   if(!sourceAssetId||sourceAssetId.length>160||!languagePattern.test(targetLanguage)||
      sourceLanguage&&!languagePattern.test(sourceLanguage)||model!=="dubbing_v2"||
      !Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<0.5||sourceDurationSeconds>10800)
    throw fail("WORKFLOW_ELEVENLABS_DUBBING_QUOTE_INVALID","Dubbing quote requires a private source asset, valid locale tags and a verified 0.5–10,800 second source duration.");
   return Object.freeze({provider:"elevenlabs",model,request:Object.freeze({sourceAssetId,targetLanguage,sourceLanguage:sourceLanguage||null,sourceDurationSeconds,modelId:model}),
    usage:Object.freeze({audioMinutes:billableAudioMinutes(sourceDurationSeconds)})});
  }
  if(node.kind==="audio.dubbing.add_language"||node.kind==="audio.dubbing.regenerate_language"){
   const config=object(node.config)?node.config:{};
   const values=connectedVideoValues(snapshot,node);
   const sourceAssetId=String(config.sourceAssetId||values.sourceAssetId||"").trim();
   const providerProjectId=String(config.providerProjectId||values.providerProjectId||"").trim();
   const providerLanguageId=String(config.providerLanguageId||values.providerLanguageId||values.languageId||"").trim();
   const sourceDurationSeconds=Number(config.sourceDurationSeconds??values.sourceAudioSeconds??values.sourceAudioDurationSeconds??values.sourceVideoDurationSeconds);
   const targetLanguage=String(config.targetLanguage||values.targetLanguage||"").trim();
   const model=String(config.modelId||"dubbing_v2");
   if(!sourceAssetId||sourceAssetId.length>160||!/^proj_[A-Za-z0-9_-]{8,120}$/.test(providerProjectId)||
      !/^lang_[A-Za-z0-9_-]{8,120}$/.test(providerLanguageId)||model!=="dubbing_v2"||
      !Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<0.5||sourceDurationSeconds>10800||
      node.kind==="audio.dubbing.add_language"&&!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(targetLanguage))
    throw fail("WORKFLOW_ELEVENLABS_DUBBING_LANGUAGE_QUOTE_INVALID","Dubbing language quote requires the authorized project/language, private source asset and verified source duration.");
   const operation=node.kind==="audio.dubbing.regenerate_language"?"dubbing.language.regenerate":"dubbing.language.create";
   const request={sourceAssetId,providerProjectId,providerLanguageId,sourceDurationSeconds,modelId:model,operation};
   if(targetLanguage)request.targetLanguage=targetLanguage;
   return Object.freeze({provider:"elevenlabs",model,request:Object.freeze(request),
    usage:Object.freeze({audioMinutes:billableAudioMinutes(sourceDurationSeconds)})});
  }
  if(node.kind!=="video.generate")return null;
  const provider=String(node.config?.provider||"").toLowerCase(),model=String(node.config?.model||"");
  const supported=provider==="runway"&&model==="model-router"||
   provider==="google-veo"&&["veo-3.1-generate-001","veo-3.1-fast-generate-001"].includes(model)||
   provider==="heygen"&&["avatar-iv","avatar-v"].includes(model)||
   provider==="replicate"&&/^[a-z0-9][a-z0-9._/-]{1,180}$/i.test(model)&&!model.includes("..");
  if(!supported)return null;
  if(!object(snapshot)||!Array.isArray(snapshot.nodes)||!Array.isArray(snapshot.edges)){
   throw fail("WORKFLOW_VIDEO_QUOTE_GRAPH_INVALID","Governed video workflow quote requires the immutable workflow graph.");
  }
  if(typeof projectId!=="string"||!projectId.trim()||typeof runId!=="string"||!runId.trim()){
   throw fail("WORKFLOW_VIDEO_QUOTE_SCOPE_INVALID","Governed video workflow quote requires immutable project and run identities.");
  }
  const requestId="workflow-"+createHash("sha256").update(runId+":"+String(nodeId||node.id)).digest("hex").slice(0,48);
  const values=connectedVideoValues(snapshot,node);
  const request=createVideoWorkflowCloudRequest({node,values,projectId,requestId});
  // Replicate's contract intentionally returns a top-level immutable request,
  // not the { input } envelope used by the other provider adapters.
  // Normalize only the quote descriptor here; keep the provider payload and
  // runtime estimate bound to the exact request that will be approved.
  if(provider==="replicate"){
   const renderSeconds=Number(request.estimatedRuntimeSeconds);
   const durationSeconds=Number(request.durationSeconds);
   if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>180||
      !Number.isFinite(renderSeconds)||renderSeconds<=0||renderSeconds>1800)
    throw fail("WORKFLOW_VIDEO_QUOTE_USAGE_INVALID","Replicate workflow quotes require a bounded output duration and explicit estimatedRuntimeSeconds between 1 and 1,800.");
   const quoteRequest=Object.freeze({
    prompt:request.prompt,durationSeconds,estimatedRuntimeSeconds:renderSeconds,
    providerInput:request.providerInput
   });
   return Object.freeze({provider:request.provider,model,request:quoteRequest,usage:Object.freeze({renderSeconds})});
  }
  const durationSeconds=Number(request.input.durationSeconds??request.input.providerInput?.durationSeconds);
  const sampleCount=provider==="google-veo"?Number(request.input.providerInput?.sampleCount??1):1;
  if(!Number.isFinite(durationSeconds)||durationSeconds<=0||!Number.isInteger(sampleCount)||sampleCount<1||sampleCount>4)
   throw fail("WORKFLOW_VIDEO_QUOTE_USAGE_INVALID","Governed video node requires a positive output duration and a bounded output count.");
  return Object.freeze({
   provider:request.provider,model,request:request.input,
   usage:Object.freeze({outputVideoSeconds:durationSeconds*sampleCount})
  });
 };
 return Object.freeze({resolveRateCard,describeNode,cardCount:cards.length});
}
