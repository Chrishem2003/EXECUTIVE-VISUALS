import {createNeonWorkflowVideoQuoteConfiguration} from "./neon-workflow-video-quote-configuration.mjs";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function sourceOutput(source,portId){
 if(!object(source)||typeof portId!=="string"||!Array.isArray(source.outputs)||!source.outputs.some(port=>port?.id===portId))return undefined;
 const config=object(source.config)?source.config:{};
 if(source.kind==="prompt"||source.kind==="text")return typeof(config.text??config.prompt??config.value)==="string"?(config.text??config.prompt??config.value):undefined;
 if(source.kind==="reference"||source.kind==="upload")return typeof(config.assetId??config.sourceAssetId)==="string"?(config.assetId??config.sourceAssetId):undefined;
 return undefined;
}
function connectedAudioValues(snapshot,node){
 if(!object(snapshot)||!Array.isArray(snapshot.nodes)||!Array.isArray(snapshot.edges))fail("WORKFLOW_AUDIO_QUOTE_GRAPH_INVALID","ElevenLabs audio quotes require the immutable workflow graph.");
 const nodes=new Map(snapshot.nodes.filter(object).map(item=>[item.id,item])),values={};
 const allowed=new Set(["text","prompt","voiceid","sourceasset","sourceassetid","audio","audioassetid","video","videoassetid","targetlanguage"]);
 for(const edge of snapshot.edges.filter(item=>item?.targetNodeId===node.id)){
  const key=String(edge.targetPortId||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  if(!allowed.has(key))fail("WORKFLOW_AUDIO_QUOTE_INPUT_UNRESOLVED","A connected audio input is outside the verified ElevenLabs quote contract.");
  const value=sourceOutput(nodes.get(edge.sourceNodeId),edge.sourcePortId);
  if(value===undefined)fail("WORKFLOW_AUDIO_QUOTE_INPUT_UNRESOLVED","A connected audio input is dynamic or cannot be reconstructed from the immutable graph.");
  values[edge.targetPortId]=value;
  if(key==="text"||key==="prompt")values.text=value;
  if(key==="voiceid")values.voiceId=value;
  if(["sourceasset","sourceassetid","audio","audioassetid","video","videoassetid"].includes(key))values.sourceAssetId=value;
  if(key==="targetlanguage")values.targetLanguage=value;
 }
 return values;
}
const boundedText=(value,label,max)=>{
 if(typeof value!=="string"||!value.trim()||value.length>max)fail("WORKFLOW_AUDIO_QUOTE_INPUT_INVALID",label+" is required and bounded.");
 return value.trim();
};

/** Source-backed ElevenLabs quote descriptors. No provider calls or credentials are used here. */
export function createNeonWorkflowElevenLabsQuoteConfiguration({env=process.env}={}){
 const base=createNeonWorkflowVideoQuoteConfiguration({env});
 if(!base)return null;
 const describeNode=async({node,nodeId,runId,projectId,snapshot}={})=>{
  if(!object(node))return null;
  if(!["voice.generate","audio.speech.generate","audio.sound_effect.generate","audio.dubbing.create"].includes(node.kind))return null;
  if(typeof projectId!=="string"||!UUID.test(projectId)||typeof runId!=="string"||!runId.trim())fail("WORKFLOW_AUDIO_QUOTE_SCOPE_INVALID","ElevenLabs quote requires immutable project and run identity.");
  const config=object(node.config)?node.config:{},values=connectedAudioValues(snapshot,node);
  if(node.kind==="voice.generate"||node.kind==="audio.speech.generate"){
   const text=boundedText(config.text??values.text,"Speech text",100000);
   const voiceId=boundedText(config.voiceId??values.voiceId,"Voice ID",160);
   const model=boundedText(config.modelId??"eleven_multilingual_v2","Speech model",160);
   const characterCount=Array.from(text).length;
   if(characterCount<1||characterCount>100000)fail("WORKFLOW_AUDIO_QUOTE_INPUT_INVALID","Speech character count is outside the supported range.");
   return Object.freeze({provider:"elevenlabs",model,request:Object.freeze({operation:"speech.generate",projectId,runId,nodeId:String(nodeId||node.id),text,voiceId,config,values}),usage:Object.freeze({characterBlocks:Math.ceil(characterCount/1000)})});
  }
  if(node.kind==="audio.sound_effect.generate"){
   const prompt=boundedText(config.prompt??values.text??values.prompt,"Sound-effect prompt",2000);
   const model=boundedText(config.modelId??"eleven_text_to_sound_v2","Sound-effect model",160);
   const durationSeconds=Number(config.durationSeconds??5);
   if(!Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>30)fail("WORKFLOW_AUDIO_QUOTE_INPUT_INVALID","Sound-effect duration must be between 0.5 and 30 seconds.");
   return Object.freeze({provider:"elevenlabs",model,request:Object.freeze({operation:"sound_effect.generate",projectId,runId,nodeId:String(nodeId||node.id),prompt,durationSeconds,config,values}),usage:Object.freeze({soundEffectSeconds:durationSeconds})});
  }
  const sourceAssetId=config.sourceAssetId??values.sourceAssetId;
  if(!UUID.test(String(sourceAssetId||"")))fail("WORKFLOW_AUDIO_QUOTE_SOURCE_INVALID","Dubbing requires a tenant-scoped source asset UUID.");
  const targetLanguage=boundedText(config.targetLanguage??values.targetLanguage,"Dubbing target language",32);
  const sourceDurationSeconds=Number(config.sourceDurationSeconds??config.maxSourceDurationSeconds);
  if(!Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<=0||sourceDurationSeconds>10800)
   fail("WORKFLOW_AUDIO_QUOTE_SOURCE_DURATION_REQUIRED","Dubbing quotes require a server-verified or explicitly overestimated source duration in seconds.");
  const model="dubbing_v2";
  return Object.freeze({provider:"elevenlabs",model,request:Object.freeze({operation:"dubbing",projectId,runId,nodeId:String(nodeId||node.id),sourceAssetId,targetLanguage,sourceDurationSeconds,config,values}),usage:Object.freeze({dubbingMinutes:Math.ceil(sourceDurationSeconds/60)})});
 };
 return Object.freeze({describeNode,resolveRateCard:base.resolveRateCard,cardCount:base.cardCount});
}
