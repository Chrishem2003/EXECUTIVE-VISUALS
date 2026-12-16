import type { WorkflowEdge, WorkflowGraph, WorkflowNode, WorkflowPort } from "./workflow";

const port=(id:string,type:WorkflowPort["type"],required=false):WorkflowPort=>({id,label:id,type,required});
const node=(id:string,kind:WorkflowNode["kind"],label:string,inputs:WorkflowPort[],outputs:WorkflowPort[],position:{x:number;y:number},config:Record<string,unknown>={}):WorkflowNode=>({
 id,kind,label,inputs,outputs,position,config
});

/**
 * A review-first, provider-neutral audio workflow.
 * The source asset is intentionally blank: the owner must select an existing
 * private audio asset before running. The approval node is a hard ancestor of
 * transcription, so no speech gateway request occurs before human approval.
 */
export function createTranscriptionCaptionWorkflow({id,projectId=""}:{id:string;projectId?:string}):WorkflowGraph{
 if(!String(id||"").trim())throw new Error("A workflow ID is required.");
 const nodes=[
  node("source-audio","upload","Select source audio",[],[
   port("asset","asset"),port("media","media"),port("audio","audio")
  ],{x:40,y:170},{assetId:""}),
  node("human-review","approval","Approve transcription",[
   port("input","any",true)
  ],[port("result","any"),port("approved","structured-data")],{x:350,y:170}),
  node("transcribe-audio","voice.transcribe","Transcribe audio",[
   port("audio","audio",true),port("approval","any")
  ],[
   port("transcript","transcript"),port("text","text"),port("segments","structured-data"),port("words","structured-data"),
   port("sourceAudio","audio"),port("language","text")
  ],{x:680,y:170}),
  node("create-captions","voice.caption","Create timed captions",[
   port("segments","structured-data",true),port("words","structured-data"),port("sourceAudio","audio"),port("language","text")
  ],[port("subtitle","subtitle-file"),port("asset","asset")],{x:1010,y:170})
 ];
 const edges:WorkflowEdge[]=[
  {id:"source-to-review",sourceNodeId:"source-audio",sourcePortId:"audio",targetNodeId:"human-review",targetPortId:"input"},
  {id:"source-to-transcription",sourceNodeId:"source-audio",sourcePortId:"audio",targetNodeId:"transcribe-audio",targetPortId:"audio"},
  {id:"review-to-transcription",sourceNodeId:"human-review",sourcePortId:"approved",targetNodeId:"transcribe-audio",targetPortId:"approval"},
  {id:"transcription-to-captions",sourceNodeId:"transcribe-audio",sourcePortId:"segments",targetNodeId:"create-captions",targetPortId:"segments"},
  {id:"transcription-words-to-captions",sourceNodeId:"transcribe-audio",sourcePortId:"words",targetNodeId:"create-captions",targetPortId:"words"},
  {id:"source-to-captions",sourceNodeId:"transcribe-audio",sourcePortId:"sourceAudio",targetNodeId:"create-captions",targetPortId:"sourceAudio"},
  {id:"language-to-captions",sourceNodeId:"transcribe-audio",sourcePortId:"language",targetNodeId:"create-captions",targetPortId:"language"}
 ];
 return {id,projectId,revision:1,name:"Audio transcription and captions",nodes,edges};
}


/**
 * A review-first video localization workflow.
 * It extracts audio from an explicitly selected private video, transcribes it,
 * pauses for human review, translates the timed cues, then writes a WebVTT
 * sidecar asset. It never overwrites or republishes the source video.
 */
export function createVideoCaptionLocalizationWorkflow({id,projectId=""}:{id:string;projectId?:string}):WorkflowGraph{
 if(!String(id||"").trim())throw new Error("A workflow ID is required.");
 const nodes=[
  node("source-video","upload","Select source video",[],[
   port("asset","asset"),port("media","media"),port("video","video")
  ],{x:40,y:100},{assetId:""}),
  node("extract-audio","video.extract-audio","Extract source audio",[
   port("media","media",true)
  ],[port("audio","audio"),port("asset","asset")],{x:480,y:100}),
  node("approve-transcription","approval","Approve transcription",[
   port("input","any",true)
  ],[port("result","any"),port("approved","structured-data")],{x:920,y:100}),
  node("transcribe-audio","voice.transcribe","Transcribe source audio",[
   port("audio","audio",true),port("approval","any")
  ],[
   port("transcript","transcript"),port("text","text"),port("segments","structured-data"),port("words","structured-data"),
   port("sourceAudio","audio"),port("language","text")
  ],{x:40,y:360}),
  node("review-transcript","approval","Review transcript and approve translation",[
   port("input","any",true)
  ],[port("result","any"),port("approved","structured-data")],{x:480,y:360}),
  node("translate-captions","voice.translate","Translate timed captions",[
   port("segments","structured-data",true),port("approval","any"),port("language","text")
  ],[port("segments","structured-data"),port("language","text")],{x:920,y:360},{targetLanguage:""}),
  node("create-captions","voice.caption","Create translated WebVTT",[
   port("segments","structured-data",true),port("sourceAudio","audio"),port("language","text")
  ],[port("subtitle","subtitle-file"),port("asset","asset")],{x:40,y:620}),
  node("export-captions","export","Export caption sidecar",[
   port("media","media",true)
  ],[port("deliverable","asset")],{x:480,y:620})
 ];
 const edges:WorkflowEdge[]=[
  {id:"video-to-audio",sourceNodeId:"source-video",sourcePortId:"media",targetNodeId:"extract-audio",targetPortId:"media"},
  {id:"audio-to-transcription-review",sourceNodeId:"extract-audio",sourcePortId:"audio",targetNodeId:"approve-transcription",targetPortId:"input"},
  {id:"audio-to-transcription",sourceNodeId:"extract-audio",sourcePortId:"audio",targetNodeId:"transcribe-audio",targetPortId:"audio"},
  {id:"transcription-approval",sourceNodeId:"approve-transcription",sourcePortId:"approved",targetNodeId:"transcribe-audio",targetPortId:"approval"},
  {id:"transcript-to-review",sourceNodeId:"transcribe-audio",sourcePortId:"transcript",targetNodeId:"review-transcript",targetPortId:"input"},
  {id:"transcript-approval",sourceNodeId:"review-transcript",sourcePortId:"approved",targetNodeId:"translate-captions",targetPortId:"approval"},
  {id:"segments-to-translation",sourceNodeId:"transcribe-audio",sourcePortId:"segments",targetNodeId:"translate-captions",targetPortId:"segments"},
  {id:"language-to-translation",sourceNodeId:"transcribe-audio",sourcePortId:"language",targetNodeId:"translate-captions",targetPortId:"language"},
  {id:"translated-segments-to-captions",sourceNodeId:"translate-captions",sourcePortId:"segments",targetNodeId:"create-captions",targetPortId:"segments"},
  {id:"source-audio-to-captions",sourceNodeId:"transcribe-audio",sourcePortId:"sourceAudio",targetNodeId:"create-captions",targetPortId:"sourceAudio"},
  {id:"translated-language-to-captions",sourceNodeId:"translate-captions",sourcePortId:"language",targetNodeId:"create-captions",targetPortId:"language"},
  {id:"captions-to-export",sourceNodeId:"create-captions",sourcePortId:"asset",targetNodeId:"export-captions",targetPortId:"media"}
 ];
 return {id,projectId,revision:1,name:"Review-first video caption localization",nodes,edges};
}

/**
 * Creates a review-first multilingual dubbing workflow.
 * The first language creates the Dubbing v2 project; each additional language
 * is a separately quoted, journaled workflow node using the same private source.
 */
export function createMultilingualDubbingWorkflow({id,projectId="",targetLanguages=["es","fr","de"]}:{id:string;projectId?:string;targetLanguages?:string[]}):WorkflowGraph{
 if(!String(id||"").trim())throw new Error("A workflow ID is required.");
 if(!Array.isArray(targetLanguages)||targetLanguages.length<1||targetLanguages.length>10)throw new Error("Choose between one and ten target languages.");
 const languages=targetLanguages.map(value=>String(value||"").trim());
 if(languages.some(value=>!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(value))||new Set(languages).size!==languages.length)
  throw new Error("Target languages must be unique valid language tags.");
 const nodes:WorkflowNode[]=[
  node("source-video","upload","Select original private media",[],[
   port("asset","asset"),port("media","media"),port("video","video"),port("audio","audio"),port("sourceVideoDurationSeconds","structured-data")
  ],{x:40,y:220},{assetId:""}),
  node("approve-dubbing","approval","Approve dubbing and paid language generation",[
   port("source","asset",true)
  ],[port("result","any"),port("approved","structured-data")],{x:390,y:220},{targetLanguages:languages}),
  node("create-dubbing-project","audio.dubbing.create","Create first language and dubbing project",[
   port("sourceAssetId","asset",true),port("sourceDurationSeconds","structured-data",true),port("approval","any",true)
  ],[port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("languageId","structured-data"),
   port("sourceAudioSeconds","structured-data"),port("targetLanguage","structured-data"),port("status","text")],
   {x:760,y:220},{targetLanguage:languages[0],sourceDurationSeconds:null,estimate:{}})
 ];
 const edges:WorkflowEdge[]=[
  {id:"source-to-approval",sourceNodeId:"source-video",sourcePortId:"asset",targetNodeId:"approve-dubbing",targetPortId:"source"},
  {id:"source-to-create",sourceNodeId:"source-video",sourcePortId:"asset",targetNodeId:"create-dubbing-project",targetPortId:"sourceAssetId"},
  {id:"source-duration-to-create",sourceNodeId:"source-video",sourcePortId:"sourceVideoDurationSeconds",targetNodeId:"create-dubbing-project",targetPortId:"sourceDurationSeconds"},
  {id:"approval-to-create",sourceNodeId:"approve-dubbing",sourcePortId:"approved",targetNodeId:"create-dubbing-project",targetPortId:"approval"}
 ];
 for(let index=1;index<languages.length;index++){
  const language=languages[index],nodeId="add-language-"+index;
  const x=1120+((index-1)%2)*380,y=100+Math.floor((index-1)/2)*260;
  nodes.push(node(nodeId,"audio.dubbing.add_language","Generate "+language+" language target",[
   port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),
   port("sourceAssetId","asset",true),port("sourceDurationSeconds","structured-data",true),port("approval","any",true)
  ],[port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("languageId","structured-data"),
   port("sourceAudioSeconds","structured-data"),port("targetLanguage","structured-data"),port("status","text")],
   {x,y},{targetLanguage:language,sourceDurationSeconds:null,estimate:{}}));
  edges.push(
   {id:"project-to-"+nodeId,sourceNodeId:"create-dubbing-project",sourcePortId:"providerProjectId",targetNodeId:nodeId,targetPortId:"providerProjectId"},
   {id:"language-to-"+nodeId,sourceNodeId:"create-dubbing-project",sourcePortId:"languageId",targetNodeId:nodeId,targetPortId:"providerLanguageId"},
   {id:"source-to-"+nodeId,sourceNodeId:"source-video",sourcePortId:"asset",targetNodeId:nodeId,targetPortId:"sourceAssetId"},
   {id:"duration-to-"+nodeId,sourceNodeId:"source-video",sourcePortId:"sourceVideoDurationSeconds",targetNodeId:nodeId,targetPortId:"sourceDurationSeconds"},
   {id:"approval-to-"+nodeId,sourceNodeId:"approve-dubbing",sourcePortId:"approved",targetNodeId:nodeId,targetPortId:"approval"}
  );
 }
 return {id,projectId,revision:1,name:"Multilingual dubbing production",nodes,edges};
}

/**
 * Review one existing dubbing language, edit a selected translation segment,
 * obtain paid regeneration approval, and regenerate only the edited regions.
 */
export function createDubbingTranscriptRegenerationWorkflow({
 id,projectId="",providerProjectId="",providerLanguageId="",sourceAssetId="",sourceAudioSeconds=0,targetLanguage="",segmentId="",translation=""
}:{id:string;projectId?:string;providerProjectId?:string;providerLanguageId?:string;sourceAssetId?:string;sourceAudioSeconds?:number;targetLanguage?:string;segmentId?:string;translation?:string|null}):WorkflowGraph{
 if(!String(id||"").trim())throw new Error("A workflow ID is required.");
 if(providerProjectId&&!/^proj_[A-Za-z0-9_-]{8,120}$/.test(String(providerProjectId)))throw new Error("Dubbing project ID is invalid.");
 if(providerLanguageId&&!/^lang_[A-Za-z0-9_-]{8,120}$/.test(String(providerLanguageId)))throw new Error("Dubbing language ID is invalid.");
 if(sourceAssetId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(sourceAssetId)))
  throw new Error("Private source asset ID is invalid.");
 if(sourceAudioSeconds!==0&&(!Number.isFinite(sourceAudioSeconds)||sourceAudioSeconds<0.5||sourceAudioSeconds>10800))
  throw new Error("Verified source duration must be between 0.5 and 10,800 seconds.");
 if(targetLanguage&&!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(String(targetLanguage)))
  throw new Error("A valid target language tag is required.");
 if(segmentId&&(!/^[A-Za-z0-9_-]{1,120}$/.test(segmentId)))throw new Error("Transcript segment ID is invalid.");
 if(translation!==null&&typeof translation!=="string")throw new Error("Translation must be text or null.");
 const nodes:WorkflowNode[]=[
  node("select-dubbing-source","upload","Select original private source asset",[],[port("asset","asset"),port("sourceVideoDurationSeconds","structured-data"),port("sourceAudioSeconds","structured-data")],{x:60,y:500},{assetId:sourceAssetId,metadata:{durationSeconds:sourceAudioSeconds}}),
  node("read-language-transcript","audio.dubbing.get_language_transcript","Review translated dubbing transcript",[
   port("providerProjectId","structured-data"),port("providerLanguageId","structured-data")
  ],[port("segments","transcript"),port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),
   port("sourceAssetId","asset"),port("sourceAudioSeconds","structured-data"),port("targetLanguage","structured-data"),port("revision","structured-data")],
   {x:60,y:240},{providerProjectId,providerLanguageId}),
  node("approve-translation-edit","approval","Approve selected translation edit",[
   port("source","asset",true)
  ],[port("result","any"),port("approved","structured-data")],{x:260,y:430},{targetLanguage}),
  node("edit-language-translation","audio.dubbing.update_translation","Edit selected translation segment",[
   port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),
   port("segmentId","structured-data"),port("translation","text"),port("approval","any",true)
  ],[port("revision","structured-data"),port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),
   port("sourceAssetId","asset"),port("sourceAudioSeconds","structured-data"),port("targetLanguage","structured-data"),port("status","text")],
   {x:450,y:240},{segmentId,translation}),
  node("approve-language-regeneration","approval","Approve separately quoted language regeneration",[
   port("source","asset",true)
  ],[port("result","any"),port("approved","structured-data")],{x:830,y:430},{targetLanguage}),
  node("regenerate-language-output","audio.dubbing.regenerate_language","Regenerate edited dubbing language",[
   port("providerProjectId","structured-data",true),port("providerLanguageId","structured-data",true),
   port("sourceAssetId","asset",true),port("sourceDurationSeconds","structured-data",true),port("approval","any",true)
  ],[port("status","text"),port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),
   port("regeneratedSeconds","structured-data"),port("chargedSeconds","structured-data"),port("freeRegenerationSecondsRemaining","structured-data")],
   {x:1190,y:240},{providerProjectId,providerLanguageId,estimate:{}})
 ];
 const edges:WorkflowEdge[]=[
  {id:"read-to-edit-project",sourceNodeId:"read-language-transcript",sourcePortId:"providerProjectId",targetNodeId:"edit-language-translation",targetPortId:"providerProjectId"},
  {id:"read-to-edit-language",sourceNodeId:"read-language-transcript",sourcePortId:"providerLanguageId",targetNodeId:"edit-language-translation",targetPortId:"providerLanguageId"},
  {id:"read-to-edit-approval-source",sourceNodeId:"read-language-transcript",sourcePortId:"sourceAssetId",targetNodeId:"approve-translation-edit",targetPortId:"source"},
  {id:"approval-to-edit",sourceNodeId:"approve-translation-edit",sourcePortId:"approved",targetNodeId:"edit-language-translation",targetPortId:"approval"},
  {id:"source-to-approval",sourceNodeId:"select-dubbing-source",sourcePortId:"asset",targetNodeId:"approve-language-regeneration",targetPortId:"source"},
  {id:"source-to-regeneration-asset",sourceNodeId:"select-dubbing-source",sourcePortId:"asset",targetNodeId:"regenerate-language-output",targetPortId:"sourceAssetId"},
  {id:"source-to-regeneration-duration",sourceNodeId:"select-dubbing-source",sourcePortId:"sourceVideoDurationSeconds",targetNodeId:"regenerate-language-output",targetPortId:"sourceDurationSeconds"},
  {id:"edit-to-regeneration-project",sourceNodeId:"edit-language-translation",sourcePortId:"providerProjectId",targetNodeId:"regenerate-language-output",targetPortId:"providerProjectId"},
  {id:"edit-to-regeneration-language",sourceNodeId:"edit-language-translation",sourcePortId:"providerLanguageId",targetNodeId:"regenerate-language-output",targetPortId:"providerLanguageId"},
  {id:"approval-to-regeneration",sourceNodeId:"approve-language-regeneration",sourcePortId:"approved",targetNodeId:"regenerate-language-output",targetPortId:"approval"}
 ];
 return {id,projectId,revision:1,name:"Review, edit and regenerate dubbing language",nodes,edges};
}

