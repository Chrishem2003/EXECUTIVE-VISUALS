import { apiRequest } from "../core/api";
import { createEmptyWorkflow, planWorkflowExecution, validateWorkflow, type MediaPortType, type WorkflowEdge, type WorkflowGraph, type WorkflowNode, type WorkflowNodeKind, type WorkflowPort } from "../core/workflow";
import { createTranscriptionCaptionWorkflow, createVideoCaptionLocalizationWorkflow, createMultilingualDubbingWorkflow, createDubbingTranscriptRegenerationWorkflow } from "../core/workflow-templates";
import { getVideoWorkflowModelOptions, isVideoWorkflowModelReleaseBlocked } from "../core/video-workflow-model-policy.mjs";
import { isWorkflowQuoteExpired } from "../core/workflow-quote-expiry.mjs";
import { getVideoWorkflowOperationOptions, validateRunwayRouterVideoSourceInput } from "../core/video-workflow-operations.mjs";
import { getLatestWorkflowRunId, normalizeWorkflowRunHistory } from "../core/workflow-run-selection.mjs";

type SavedWorkflow={id:string;projectId?:string|null;name:string;revision:number;graph?:WorkflowGraph;graphHash?:string};
type WorkflowRunSummary={id:string;status:string;created_at?:string;updated_at?:string};
type WorkflowAsset={id:string;name:string;mediaType:string;size:number;projectId?:string|null};
type WorkflowTimeline={id:string;projectId:string;name:string;revision:number;updatedAt?:string};
type WorkflowNodeCapability={ready:boolean;requirement?:string;reasonCode?:string|null};
type WorkflowRunNode={node_id:string;status:string;error?:{code?:string;message?:string}|null;output?:{videoQuote?:{quoteId:string;requestId:string;requestHash:string;provider?:string;model?:string;operation?:string;routedProvider?:string;routedModel:string;configId?:string;estimatedCredits?:number;estimatedAmount:number;currency:string;pricingSource?:string;pricingUrl?:string;expiresAt:string;paidExecutionEnabled:boolean;creditAvailability?:{status:"sufficient"|"insufficient"|"suspended"|"unavailable";requiredCredits:number;availableCredits:number|null;reservedCredits:number|null;ledgerBalance:number|null;fundingSource:"personal"|"project_pool"|null;poolStatus:"active"|"suspended"|null;canCoverQuote:boolean|null};cloudNode:WorkflowNode;cloudValues:Record<string,unknown>};cloudJobId?:string;status?:string;quoteId?:string;approvedMaxAmount?:number;actualAmount?:number;currency?:string;assetId?:string;asset?:string;video?:string;assetIds?:string[];subtitleAssetIds?:(string|null)[];targetLanguages?:string[];translationIds?:string[];provider?:string;model?:string;mimeType?:string;cloudAssetIds?:string[];assetProvenance?:Array<{assetId:string;status:string;present:boolean|null;valid:boolean;trusted:boolean;validationState:string|null;findings:string[]}>;durationSeconds?:number;operation?:string;timelineId?:string;timelineRevision?:number;processingMs?:number;providerTaskId?:string;c2paPreservation?:{status?:string;preserved?:boolean;ingredientCount?:number};sourceAssetId?:string;mediaType?:string;sha256?:string;byteSize?:number;evidenceReference?:string;evidenceType?:string;qualityReport?:{schemaVersion?:number;method?:string;status?:string;durationSeconds?:number|null;streams?:{total?:number;video?:number;audio?:number};video?:Array<{codec?:string;width?:number;height?:number;frameRate?:string}>;audio?:Array<{codec?:string;sampleRate?:number;channels?:number}>;counts?:{errors?:number;warnings?:number};findings?:Array<{code?:string;severity?:string;message?:string}>;limitations?:string[]};settled?:boolean;evidenceId?:string;transcript?:string;segments?:Array<{start:number;end:number;text:string}>;words?:Array<{start:number;end:number;word:string}>;wordCount?:number;wordLevel?:boolean;language?:string;duration?:number;subtitleAssetId?:string;cueCount?:number}|null};
type VideoCostEstimate={available:boolean;estimated:boolean;reason?:string;provider?:string;model?:string;currency?:string;amount?:number;billableSeconds?:number;breakdown?:{video:number;audio:number;references:number;minimumApplied:number};pricing?:{sourceUrl:string;observedAt:string;expiresAt:string};disclaimer?:string};
const state:{graph:WorkflowGraph|null;workflows:SavedWorkflow[];serverRevision:number;status:"loading"|"ready"|"offline"|"auth";message:string;selectedNode:string;plan:string;latestRunId:string;runStatus:string;runNodes:WorkflowRunNode[];workflowRuns:WorkflowRunSummary[];costEstimate:VideoCostEstimate|null;assets:WorkflowAsset[];timelines:WorkflowTimeline[];nodeCapabilities:Record<string,WorkflowNodeCapability>|null;capabilityStatus:"unknown"|"ready"|"unavailable"}={
 graph:null,workflows:[],serverRevision:0,status:"loading",message:"Loading workflow canvas…",selectedNode:"",plan:"",latestRunId:"",runStatus:"",runNodes:[],workflowRuns:[],costEstimate:null,assets:[],timelines:[],nodeCapabilities:null,capabilityStatus:"unknown"
};
const esc=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
const port=(id:string,type:MediaPortType,required=false,multiple=false):WorkflowPort=>({id,label:id,type,required,multiple});
const palette:Record<string,{kind:WorkflowNodeKind;label:string;inputs:WorkflowPort[];outputs:WorkflowPort[]}>={
 knowledge:{kind:"knowledge.search",label:"Search Project Knowledge",inputs:[port("query","text",true)],outputs:[port("document","document"),port("records","structured-data"),port("sources","document",false,true),port("text","text")]},
 text:{kind:"text",label:"Text / Prompt",inputs:[],outputs:[port("text","text")]},
 upload:{kind:"upload",label:"Use Uploaded Asset",inputs:[],outputs:[port("asset","asset"),port("media","media"),port("audio","audio")]},
 reference:{kind:"reference",label:"Reference Asset",inputs:[],outputs:[port("asset","asset"),port("media","media")]},
 llm:{kind:"llm.prompt",label:"AI Text Processor",inputs:[port("prompt","text",true)],outputs:[port("text","text")]},
 image:{kind:"image.generate",label:"Image Generation",inputs:[port("prompt","text",true),port("reference","image")],outputs:[port("image","image")]},
 video:{kind:"video.generate",label:"Video Generation",inputs:[port("prompt","text",true),port("start-frame","start-frame"),port("reference","video",false,true)],outputs:[port("video","video")]},
 videoTranslate:{kind:"video.translate",label:"Translate Video · HeyGen",inputs:[port("sourceAssetId","video",true),port("approval","any",true)],outputs:[port("video","video",false,true),port("subtitle","subtitle-file",false,true),port("asset","asset",false,true)]},
 audioSpeech:{kind:"audio.speech.generate",label:"ElevenLabs Speech",inputs:[port("text","text",true)],outputs:[port("audio","audio"),port("asset","asset")]},
 audioSfx:{kind:"audio.sound_effect.generate",label:"ElevenLabs Sound Effects",inputs:[port("prompt","text",true)],outputs:[port("audio","audio"),port("asset","asset")]},
 audioDubbing:{kind:"audio.dubbing.create",label:"ElevenLabs Dubbing",inputs:[port("sourceAssetId","asset",true),port("sourceDurationSeconds","structured-data",true),port("approval","any",true)],outputs:[port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("languageId","structured-data"),port("sourceAudioSeconds","structured-data"),port("audio","audio"),port("subtitle","subtitle-file"),port("asset","asset")]},
 audioDubbingLanguage:{kind:"audio.dubbing.add_language",label:"Add Dubbing Language",inputs:[port("providerProjectId","structured-data",true),port("providerLanguageId","structured-data",true),port("sourceAssetId","asset",true),port("sourceDurationSeconds","structured-data",true),port("approval","any",true)],outputs:[port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("languageId","structured-data"),port("sourceAudioSeconds","structured-data"),port("status","text")]},
 audioDubbingSourceTranscript:{kind:"audio.dubbing.get_transcript",label:"Review Source Transcript",inputs:[port("providerProjectId","structured-data",true),port("providerLanguageId","structured-data",true)],outputs:[port("segments","transcript"),port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("sourceAssetId","asset"),port("sourceAudioSeconds","structured-data"),port("revision","structured-data")]},
 audioDubbingTranscript:{kind:"audio.dubbing.get_language_transcript",label:"Review Translated Transcript",inputs:[port("providerProjectId","structured-data",true),port("providerLanguageId","structured-data",true)],outputs:[port("segments","transcript"),port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("sourceAssetId","asset"),port("sourceAudioSeconds","structured-data"),port("targetLanguage","structured-data"),port("revision","structured-data")]},
 audioDubbingEdit:{kind:"audio.dubbing.update_translation",label:"Edit Translation Segment",inputs:[port("providerProjectId","structured-data",true),port("providerLanguageId","structured-data",true),port("segmentId","structured-data",true),port("translation","text",true),port("approval","any",true)],outputs:[port("revision","structured-data"),port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("sourceAssetId","asset"),port("sourceAudioSeconds","structured-data"),port("targetLanguage","structured-data"),port("status","text")]},
 audioDubbingRegenerate:{kind:"audio.dubbing.regenerate_language",label:"Regenerate Edited Language",inputs:[port("providerProjectId","structured-data",true),port("providerLanguageId","structured-data",true),port("sourceAssetId","asset",true),port("sourceDurationSeconds","structured-data",true),port("approval","any",true)],outputs:[port("status","text"),port("providerProjectId","structured-data"),port("providerLanguageId","structured-data"),port("regeneratedSeconds","structured-data"),port("chargedSeconds","structured-data")]},
 voice:{kind:"voice.generate",label:"Voice Generation",inputs:[port("script","text",true)],outputs:[port("audio","audio")]},
 transcribe:{kind:"voice.transcribe",label:"Audio Transcription",inputs:[port("audio","audio",true),port("approval","any")],outputs:[port("transcript","transcript"),port("text","text"),port("segments","structured-data"),port("words","structured-data"),port("sourceAudio","audio"),port("language","text")]},
 translate:{kind:"voice.translate",label:"Translate Captions",inputs:[port("segments","structured-data",true),port("approval","any"),port("language","text")],outputs:[port("segments","structured-data"),port("language","text")]},
 captions:{kind:"voice.caption",label:"Create Timed Captions",inputs:[port("segments","structured-data"),port("words","structured-data"),port("sourceAudio","audio"),port("language","text")],outputs:[port("subtitle","subtitle-file"),port("asset","asset")]},
 frame:{kind:"utility.frame-extract",label:"Extract Video Frame",inputs:[port("media","media",true)],outputs:[port("image","image")]},
 audio:{kind:"video.extract-audio",label:"Extract Audio",inputs:[port("media","media",true)],outputs:[port("audio","audio")]},
 audioClean:{kind:"media.audio-clean",label:"Audio Cleanup",inputs:[port("audio","audio",true)],outputs:[port("audio","audio")]},
 audioMaster:{kind:"media.audio-master",label:"Audio Mastering · EBU R128",inputs:[port("audio","audio",true)],outputs:[port("audio","audio")]},
 replaceAudio:{kind:"video.replace-audio",label:"Replace Video Soundtrack",inputs:[port("media","media",true),port("audio","audio",true),port("approval","any",true)],outputs:[port("video","video"),port("asset","asset")]},
 transcode:{kind:"utility.convert",label:"Convert / Compress",inputs:[port("asset","asset",true)],outputs:[port("asset","asset")]},
 timeline:{kind:"timeline",label:"Render Saved Timeline",inputs:[],outputs:[port("video","video")]},
 upscale:{kind:"media.upscale",label:"Image Upscale",inputs:[port("image","image",true)],outputs:[port("image","image")]},
 approval:{kind:"approval",label:"Human Approval",inputs:[port("input","any",true)],outputs:[port("result","any"),port("approved","structured-data")]},
 quality:{kind:"quality-check",label:"Quality Gate",inputs:[port("media","media",true)],outputs:[port("report","structured-data")]},
 export:{kind:"export",label:"Export Deliverable",inputs:[port("media","media",true)],outputs:[port("deliverable","asset")]},
 merge:{kind:"merge",label:"Merge Branches",inputs:[port("items","any",true,true)],outputs:[port("result","any")]},
 batch:{kind:"batch",label:"Batch Inputs",inputs:[port("items","asset",true,true)],outputs:[port("results","asset",false,true)]}
};
function nodePosition(index:number){return {x:30+(index%3)*300,y:30+Math.floor(index/3)*210};}
function addNode(definition:keyof typeof palette){
 if(!state.graph)return;
 const spec=palette[definition],capability=state.nodeCapabilities?.[spec.kind];
 if(state.capabilityStatus==="ready"&&capability?.ready!==true){state.message=capability?.reasonCode||"This node is not currently executable by the durable Neon worker.";paint();return;}
 const id=crypto.randomUUID();
 const defaultConfig=definition==="video"?{provider:"runway",model:"model-router",durationSeconds:5,aspectRatio:"16:9"}:definition==="videoTranslate"?{provider:"heygen",model:"video-translation",mode:"speed",targetLanguages:[]}:definition==="audioSpeech"?{modelId:"eleven_multilingual_v2",outputFormat:"mp3_44100_128"}:definition==="audioSfx"?{modelId:"eleven_text_to_sound_v3",durationSeconds:5,promptInfluence:0.3,loop:false,outputFormat:"mp3_44100_128"}:definition==="audioDubbing"?{modelId:"dubbing_v2"}:definition==="audioClean"?{noiseFloor:-25,targetLufs:-16}:definition==="audioMaster"?{targetLufs:-16,targetLra:11,truePeakDbtp:-1.5}:definition==="replaceAudio"?{sourceRightsConfirmed:false}:definition==="quality"?{minimumWidth:0,minimumHeight:0,minimumDurationSeconds:0,maximumDurationSeconds:0,minimumFrameRate:0,minimumAudioChannels:0,requireVideo:false,requireAudio:false}:definition==="timeline"?{timelineId:"",timelineRevision:0,estimatedRenderSeconds:0}:{};
 const node:WorkflowNode={id,kind:spec.kind,label:spec.label,inputs:spec.inputs.map(x=>({...x})),outputs:spec.outputs.map(x=>({...x})),config:defaultConfig,position:nodePosition(state.graph.nodes.length)};
 state.graph={...state.graph,revision:state.graph.revision+1,nodes:[...state.graph.nodes,node]};
 state.selectedNode=id;state.plan="";state.costEstimate=null;void persist().then(paint).catch(error=>{state.message=error.message;paint();});
}
function options(values:Array<{id:string;label:string}> ,selected=""){return values.map(x=>'<option value="'+esc(x.id)+'" '+(selected===x.id?"selected":"")+'>'+esc(x.label)+'</option>').join("");}
function portOptions(node:WorkflowNode|undefined,side:"inputs"|"outputs"){
 return (node?.[side]||[]).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.label)+' · '+esc(p.type)+'</option>').join("");
}
function renderNode(node:WorkflowNode){
 const position=node.position||{x:30,y:30};
 return '<article class="wf-node" draggable="true" data-wf-node="'+esc(node.id)+'" style="left:'+position.x+'px;top:'+position.y+'px"><header><span>'+esc(node.kind)+'</span><button data-wf-remove-node="'+esc(node.id)+'">×</button></header><b>'+esc(node.label)+'</b><small>'+esc(node.id.slice(0,8))+'</small><div class="wf-ports"><div><strong>IN</strong>'+node.inputs.map(p=>'<span>'+esc(p.label)+' · '+esc(p.type)+'</span>').join("")+'</div><div><strong>OUT</strong>'+node.outputs.map(p=>'<span>'+esc(p.label)+' · '+esc(p.type)+'</span>').join("")+'</div></div></article>';
}
function renderEdges(){
 return state.graph?.edges.map(edge=>'<div class="wf-edge-row"><span>'+esc(state.graph?.nodes.find(n=>n.id===edge.sourceNodeId)?.label||edge.sourceNodeId)+' / '+esc(edge.sourcePortId)+' → '+esc(state.graph?.nodes.find(n=>n.id===edge.targetNodeId)?.label||edge.targetNodeId)+' / '+esc(edge.targetPortId)+'</span><button data-wf-remove-edge="'+esc(edge.id)+'">Remove</button></div>').join("")||'<div class="empty">No connections yet.</div>';
}
function renderGraphSvg(){
 if(!state.graph)return "";
 const paths=state.graph.edges.map(edge=>{
  const source=state.graph!.nodes.find(n=>n.id===edge.sourceNodeId),target=state.graph!.nodes.find(n=>n.id===edge.targetNodeId);
  if(!source||!target)return "";
  const s=source.position||{x:30,y:30},t=target.position||{x:30,y:30};
  const x1=s.x+238,y1=s.y+92,x2=t.x,y2=t.y+92,curve=Math.max(40,Math.abs(x2-x1)*.45);
  return '<path d="M '+x1+' '+y1+' C '+(x1+curve)+' '+y1+', '+(x2-curve)+' '+y2+', '+x2+' '+y2+'" />';
 }).join("");
 return '<svg class="wf-links" width="1400" height="900" viewBox="0 0 1400 900">'+paths+'</svg>';
}
function renderCanvas(){
 if(!state.graph)return '<div class="empty">'+esc(state.message)+'</div>';
 return '<div class="wf-canvas-scroll"><div id="wf-canvas" class="wf-canvas">'+renderGraphSvg()+state.graph.nodes.map(renderNode).join("")+'</div></div>';
}
function renderUploadAssetField(selected:WorkflowNode){
 const hasTranscription=Boolean(state.graph?.nodes.some(item=>item.kind==="voice.transcribe"));
 const hasDubbing=Boolean(state.graph?.nodes.some(item=>item.kind.startsWith("audio.dubbing.")));
 if(selected.kind!=="upload"||(!hasTranscription&&!hasDubbing))return "";
 const isVideoSource=state.graph?.nodes.some(item=>item.kind==="video.extract-audio");
 if(hasDubbing){
  const mediaAssets=state.assets.filter(asset=>/^(audio|video)\//i.test(asset.mediaType));
  return '<label>Private source audio/video asset · current project<select name="sourceAssetId" required><option value="">Choose private media…</option>'+mediaAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(String(selected.config.assetId||"")===asset.id?"selected":"")+'>'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>'+
   '<label>Measured source duration · seconds<input name="sourceDurationSeconds" type="number" min="0.5" max="10800" step="0.1" value="'+esc(((selected.config.metadata as Record<string,unknown>|undefined)?.durationSeconds)??"")+'" required></label>'+
   '<p>The server independently verifies this duration against the selected private asset before quoting or submitting any provider operation.</p>';
 }
 const label=isVideoSource?"Private source video asset ID":"Private audio asset ID";
 const placeholder=isVideoSource?"Paste an existing private video asset ID":"Paste an existing private audio asset ID";
 const guidance=isVideoSource?"The workflow extracts audio locally before transcription. The server rechecks video ownership and media type.":"Use an audio asset you own. The server rechecks ownership and verifies its checksum before transcription.";
 return '<label>'+label+'</label><input name="sourceAssetId" value="'+esc(selected.config.assetId||"")+'" maxlength="128" placeholder="'+placeholder+'" required><p>'+guidance+'</p>';
}

function renderTimelineRunResult(node:WorkflowRunNode){
 const output=node.output;
 if(output?.operation!=="timeline.render")return "";
 const sha256=typeof output.sha256==="string"&&/^[a-f0-9]{64}$/i.test(output.sha256)?output.sha256:"";
 const byteSize=Number.isSafeInteger(output.byteSize)&&Number(output.byteSize)>0?Number(output.byteSize):null;
 const assetId=String(output.assetId||output.asset||"");
 const verified=output.settled===true&&Boolean(output.providerTaskId)&&typeof output.processingMs==="number"&&Number.isSafeInteger(output.processingMs)&&output.processingMs>0&&Boolean(output.evidenceId)&&Boolean(output.evidenceReference)&&Boolean(assetId)&&Boolean(sha256)&&byteSize!==null;
 const amount=typeof output.actualAmount==="number"&&Number.isFinite(output.actualAmount)&&output.actualAmount>=0
  ?esc((output.currency||"USD")+" "+output.actualAmount.toFixed(6)):"Not reported";
 return '<section class="wf-quality-result" data-status="'+(verified?"passed":"unverified")+'"><div class="wf-quality-result-heading"><b>Timeline Render Receipt</b><strong>'+(verified?"OUTPUT AND COMPUTE VERIFIED":"RECEIPT INCOMPLETE")+'</strong></div>'+
  '<p>Saved timeline '+esc(output.timelineId||"unidentified")+' · revision '+esc(output.timelineRevision??"—")+'</p>'+
  '<dl><div><dt>Private output asset</dt><dd>'+esc(assetId||"Not reported")+'</dd></div>'+
  '<div><dt>Media type</dt><dd>'+esc(output.mediaType||"Not reported")+'</dd></div>'+
  '<div><dt>Output size</dt><dd>'+(byteSize===null?"Not reported":esc(byteSize.toLocaleString("en-US")+" bytes"))+'</dd></div>'+
  '<div><dt>Worker processing time</dt><dd>'+(typeof output.processingMs==="number"&&Number.isSafeInteger(output.processingMs)&&output.processingMs>0?esc((output.processingMs/1000).toFixed(2)+" seconds"):"Not reported")+'</dd></div>'+
  '<div><dt>Measured compute</dt><dd>'+amount+'</dd></div>'+
  '<div><dt>Compute task receipt</dt><dd>'+esc(output.providerTaskId||"Not reported")+'</dd></div>'+
  '<div><dt>C2PA preservation</dt><dd>'+esc(output.c2paPreservation?.status||"Not reported")+'</dd></div></dl>'+
  (sha256?'<details><summary>Output SHA-256</summary><code>'+sha256+'</code></details>':'')+
  (output.evidenceId?'<p>Settlement evidence · '+esc(String(output.evidenceId).slice(0,128))+(output.evidenceReference?' · '+esc(String(output.evidenceReference).slice(0,200)):"")+'</p>':'<p>Durable settlement evidence is not present in this result.</p>')+
  '<p class="wf-quality-disclaimer">The receipt records the worker-reported timeline render and compute settlement. It does not certify perceptual quality or editorial approval.</p></section>';
}
function renderQualityRunResult(node:WorkflowRunNode){
 const report=node.output?.qualityReport;
 if(!report)return "";
 const allowed=["passed","review","needs-attention"];
 const status=allowed.includes(String(report.status))?String(report.status):"unverified";
 const statusLabel=status==="passed"?"TECHNICAL CHECKS PASSED":status==="review"?"REVIEW REQUIRED":status==="needs-attention"?"DELIVERY CONSTRAINTS FAILED":"RESULT UNVERIFIED";
 const number=(value:unknown,digits=0)=>Number.isFinite(Number(value))?Number(value).toFixed(digits):"—";
 const video=Array.isArray(report.video)?report.video.slice(0,4).map((stream,index)=>'<li>Video '+(index+1)+': '+esc(stream.codec||"codec unknown")+' · '+esc(number(stream.width))+' × '+esc(number(stream.height))+' · '+esc(stream.frameRate||"frame rate unknown")+'</li>').join(""):"";
 const audio=Array.isArray(report.audio)?report.audio.slice(0,4).map((stream,index)=>'<li>Audio '+(index+1)+': '+esc(stream.codec||"codec unknown")+' · '+esc(number(stream.sampleRate))+' Hz · '+esc(number(stream.channels))+' channels</li>').join(""):"";
 const findings=Array.isArray(report.findings)?report.findings.slice(0,30):[];
 const findingMarkup=findings.length?'<ul>'+findings.map(item=>'<li class="'+(item.severity==="error"?"error":"warning")+'"><b>'+esc(item.code||"QUALITY_FINDING")+'</b> · '+esc(item.message||"Review this technical finding.")+'</li>').join("")+'</ul>':'<p>No automated technical findings were reported.</p>';
 const limitations=Array.isArray(report.limitations)?report.limitations.slice(0,8):[];
 const settlement=node.output?.settled===true&&node.output?.evidenceId
  ?'<p class="wf-quality-settlement">Measured inspection cost settled · '+esc(node.output.evidenceId)+(typeof node.output.actualAmount==="number"?' · '+esc(node.output.currency||"USD")+' '+esc(node.output.actualAmount.toFixed(6)):"")+'</p>'
  :'<p class="wf-quality-settlement">Settlement evidence is not present in this result.</p>';
 return '<section class="wf-quality-result" data-status="'+status+'"><div class="wf-quality-result-heading"><b>Delivery Quality Report</b><strong>'+statusLabel+'</strong></div>'+
  '<p>FFprobe / FFmpeg technical inspection · '+esc(number(report.durationSeconds,2))+' seconds · '+esc(number(report.streams?.total))+' streams</p>'+
  '<div class="wf-quality-streams">'+(video?'<ul>'+video+'</ul>':"")+(audio?'<ul>'+audio+'</ul>':"")+'</div>'+
  '<p class="wf-quality-counts">'+esc(number(report.counts?.errors))+' errors · '+esc(number(report.counts?.warnings))+' warnings</p>'+
  findingMarkup+settlement+(limitations.length?'<details><summary>Inspection limitations</summary><ul>'+limitations.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul></details>':"")+
  '<p class="wf-quality-disclaimer">Technical checks only. This report does not certify perceptual quality, rights, colour accuracy or editorial approval.</p></section>';
}

function renderMediaRunResult(node:WorkflowRunNode){
 const output=node.output;
 if(output?.provider!=="ffmpeg"||typeof output.operation!=="string"||!output.operation.startsWith("media."))return "";
 const assetId=String(output.assetId||output.asset||"");
 const sha256=typeof output.sha256==="string"&&/^[a-f0-9]{64}$/i.test(output.sha256)?output.sha256:"";
 const byteSize=Number.isSafeInteger(output.byteSize)&&Number(output.byteSize)>0?Number(output.byteSize):null;
 const verified=output.settled===true&&Boolean(output.evidenceId)&&Boolean(output.evidenceReference)&&Boolean(assetId)&&Boolean(sha256)&&byteSize!==null;
 const status=verified?"verified":"incomplete";
 const statusLabel=verified?"OUTPUT AND COMPUTE RECEIPT VERIFIED":"RECEIPT INCOMPLETE";
 const amount=typeof output.actualAmount==="number"&&Number.isFinite(output.actualAmount)&&output.actualAmount>=0
  ?esc((output.currency||"USD")+" "+output.actualAmount.toFixed(6)):"Not reported";
 return '<section class="wf-media-result" data-status="'+status+'"><div class="wf-media-result-heading"><b>Media Processing Receipt</b><strong>'+statusLabel+'</strong></div>'+
  '<p>'+esc(output.operation.slice(0,80))+' · '+esc(String(output.mediaType||"media type unavailable").slice(0,120))+'</p>'+
  '<dl><div><dt>Source asset</dt><dd>'+esc(String(output.sourceAssetId||"Not reported").slice(0,128))+'</dd></div>'+
  '<div><dt>Output asset</dt><dd>'+esc(assetId.slice(0,128)||"Not reported")+'</dd></div>'+
  '<div><dt>Output size</dt><dd>'+(byteSize===null?"Not reported":esc(byteSize.toLocaleString("en-US")+" bytes"))+'</dd></div>'+
  '<div><dt>Measured compute</dt><dd>'+amount+'</dd></div></dl>'+
  (sha256?'<details><summary>Output SHA-256</summary><code>'+esc(sha256)+'</code></details>':'')+
  (output.evidenceId?'<p class="wf-media-evidence">Settlement evidence · '+esc(String(output.evidenceId).slice(0,128))+(output.evidenceReference?' · '+esc(String(output.evidenceReference).slice(0,200)):"")+'</p>':'<p class="wf-media-evidence">Durable settlement evidence is not present in this result.</p>')+
  '<p class="wf-media-disclaimer">The receipt records the worker-reported media operation and compute settlement. It does not certify perceptual quality or editorial approval.</p></section>';
}
function renderQualityGateConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const width=Number(config.minimumWidth??0),height=Number(config.minimumHeight??0);
 const minimumWidth=Number.isInteger(width)&&width>=0&&width<=16384?width:0;
 const minimumHeight=Number.isInteger(height)&&height>=0&&height<=16384?height:0;
 const durationMin=Number(config.minimumDurationSeconds??0),durationMax=Number(config.maximumDurationSeconds??0);
 const minimumDurationSeconds=Number.isFinite(durationMin)&&durationMin>=0&&durationMin<=21600?durationMin:0;
 const maximumDurationSeconds=Number.isFinite(durationMax)&&durationMax>=0&&durationMax<=21600?durationMax:0;
 const frameRate=Number(config.minimumFrameRate??0),channels=Number(config.minimumAudioChannels??0);
 const minimumFrameRate=Number.isFinite(frameRate)&&frameRate>=0&&frameRate<=120?frameRate:0;
 const minimumAudioChannels=Number.isInteger(channels)&&channels>=0&&channels<=16?channels:0;
 const projectId=String(state.graph?.projectId||"");
 const connectedMedia=Boolean(state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="media"));
 const sourceAssets=state.assets.filter(asset=>asset.projectId===projectId&&(asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("audio/")));
 const assetOptions=[{id:"",label:"Use connected media input"},...sourceAssets.map(asset=>({id:asset.id,label:asset.name+" · "+asset.mediaType}))];
 return '<fieldset class="wf-quality-policy"><legend>Automated delivery checks</legend>'+
  '<label>Private source asset<select name="qualitySourceAssetId" '+(connectedMedia?"":"required")+'>'+options(assetOptions,String(config.sourceAssetId||""))+'</select></label>'+
  '<p>'+(connectedMedia?"Choose a private project asset to override the connected input, or leave this empty to inspect the connected Media input.":"Select an existing private audio/video asset from this project, or connect an upstream node to the Media input.")+'</p>'+
  '<label><input type="checkbox" name="requireVideo" '+(config.requireVideo===true?"checked":"")+'> Require a video stream</label>'+
  '<label><input type="checkbox" name="requireAudio" '+(config.requireAudio===true?"checked":"")+'> Require an audio stream</label>'+
  '<label>Minimum width (pixels)<input name="minimumWidth" type="number" min="0" max="16384" step="1" value="'+minimumWidth+'"></label>'+
  '<label>Minimum height (pixels)<input name="minimumHeight" type="number" min="0" max="16384" step="1" value="'+minimumHeight+'"></label>'+
  '<label>Minimum duration (seconds)<input name="minimumDurationSeconds" type="number" min="0" max="21600" step="0.1" value="'+minimumDurationSeconds+'"></label>'+
  '<label>Maximum duration (seconds)<input name="maximumDurationSeconds" type="number" min="0" max="21600" step="0.1" value="'+maximumDurationSeconds+'"></label>'+
  '<label>Minimum frame rate (fps)<input name="minimumFrameRate" type="number" min="0" max="120" step="0.1" value="'+minimumFrameRate+'"></label>'+
  '<label>Minimum audio channels<input name="minimumAudioChannels" type="number" min="0" max="16" step="1" value="'+minimumAudioChannels+'"></label>'+
  '<p>Set numeric constraints to 0 to disable them. Duration bounds must be consistent. Only audio/video assets are supported; image assets are rejected by FFprobe delivery inspection.</p>'+
  '<p>Automated inspection reports technical findings; it does not certify perceptual quality, rights, colour accuracy or editorial approval.</p>'+
  '</fieldset>';
}
function renderTimelineNodeConfig(selected:WorkflowNode){
 const projectId=String(state.graph?.projectId||"");
 const timelines=state.timelines.filter(item=>item.projectId===projectId&&Number.isSafeInteger(item.revision)&&item.revision>0);
 const configuredId=String(selected.config.timelineId||"");
 const selectedTimeline=timelines.find(item=>item.id===configuredId)||timelines[0];
 const estimate=Number(selected.config.estimatedRenderSeconds??0);
 const estimatedRenderSeconds=Number.isInteger(estimate)&&estimate>=1&&estimate<=21600?String(estimate):"";
 const timelineOptions=[{id:"",label:timelines.length?"Choose a saved timeline":"No saved project timelines found"},...timelines.map(item=>({id:item.id,label:item.name+" · revision "+item.revision}))];
 return '<fieldset class="wf-quality-policy"><legend>Saved timeline render</legend>'+
  '<label>Project timeline<select name="timelineId" required '+(timelines.length?"":"disabled")+'>'+options(timelineOptions,selectedTimeline?.id||"")+'</select></label>'+
  '<p>'+(selectedTimeline?"Pinned revision: "+esc(selectedTimeline.revision):"Create and save a timeline in Video Studio for this project first.")+'</p>'+
  '<label>Estimated worker processing time (seconds)<input name="timelineEstimatedRenderSeconds" type="number" min="1" max="21600" step="1" value="'+estimatedRenderSeconds+'" required></label>'+
  '<p>The estimate reserves an owner-approved internal FFmpeg budget. Actual worker processing time is measured and reconciled against the immutable rate-card snapshot; an over-budget render is held for reconciliation.</p>'+
  '<p>The render uses the selected immutable revision and only private assets already registered to this project. Editing the timeline later does not silently change this workflow run.</p>'+
  '</fieldset>';
}
function renderVideoWorkflowConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const provider=String(config.provider||"runway"),model=String(config.model||"model-router");
 const luma=provider==="luma",veo=provider==="google-veo",heygen=provider==="heygen",routerRunway=provider==="runway"&&model==="model-router",modelReleaseBlocked=provider==="runway"&&isVideoWorkflowModelReleaseBlocked(model),directRunway=provider==="runway"&&model!=="model-router"&&!modelReleaseBlocked,operation=String(config.operation||(routerRunway?"text-to-video":"generate"));
 const operationOptions=modelReleaseBlocked?[{id:"generate",label:"Generate new video"}]:getVideoWorkflowOperationOptions(provider,model);
 const directVideoEdit=directRunway&&operationOptions.some(value=>value.id==="video-to-video");
 const resolutions=modelReleaseBlocked?["provider_default"]:luma?(operation==="reframe"?["360p","540p","720p"]:["360p","540p","720p","1080p"]):
  veo||heygen?["720p","1080p"]:model==="model-router"?["provider_default"]:model==="seedance2_5"?["480p","720p","1080p","4k"]:model==="kling_4"?["720p","1080p"]:
  model==="kling_4_flash"?["720p"]:model==="gemini_omni_flash_1.2"?["360p","720p","1080p","4k"]:model.startsWith("kling3.0_")?["provider_default"]:
  model==="gen4.5"?["provider_default","720p","1080p","4k"]:["provider_default","480p","720p","1080p"];
 const selectedResolution=resolutions.includes(String(config.resolution||""))?String(config.resolution):(modelReleaseBlocked?"provider_default":luma?"720p":veo?"720p":heygen?"1080p":model==="seedance2_5"?"1080p":model==="kling_4"?"720p":"provider_default");
 const modelOptions=getVideoWorkflowModelOptions(provider,model);

 const supportsVideoMode=model==="seedance2_5";
 const draftEnhancement=provider==="runway"&&model==="seedance2_5"&&operation==="draft-enhancement";
 const sourceVideoEnabled=luma&&operation!=="generate"||directVideoEdit&&operation==="video-to-video"||routerRunway&&operation==="video-to-video";
 const startFrameEnabled=luma&&operation==="generate"||directRunway&&operation==="generate"||routerRunway&&operation==="image-to-video";
 const draftEnabled=provider==="runway"&&model==="seedance2_5"&&operation==="generate";
 const durationMin=veo?4:heygen?1:luma&&operation==="generate"?5:model==="seedance2_5"?4:model==="kling_4"||model.startsWith("kling3.0_")?3:2;
 const durationMax=veo?8:heygen?300:luma?10:model==="seedance2_5"||model==="kling_4"?30:model.startsWith("kling3.0_")?15:model==="gen4.5"?10:30;
 const keyframeAssetIds=Array.isArray(config.keyframeAssetIds)?config.keyframeAssetIds.join(", "):"";
 const keyframeIndexes=Array.isArray(config.keyframeIndexes)?config.keyframeIndexes.join(", "):"";
 const position=(config.sourcePosition&&typeof config.sourcePosition==="object"?config.sourcePosition:{}) as Record<string,number|undefined>;
 const videoAssets=state.assets.filter(asset=>asset.mediaType.toLowerCase().startsWith("video/"));
 const imageAssets=state.assets.filter(asset=>asset.mediaType.toLowerCase().startsWith("image/"));
 const selectedKeyframes=new Set(Array.isArray(config.keyframeAssetIds)?config.keyframeAssetIds.map(String):[]);
 const selectedVeoReferences=new Set(Array.isArray(config.referenceImageAssetIds)?config.referenceImageAssetIds.map(String):[]);
 const selectedSource=String(config.sourceVideoAssetId||"");
 return '<div class="wf-video-provider-grid"><label>Provider<select name="videoProvider"><option value="runway" '+(provider==="runway"?"selected":"")+'>Runway</option><option value="luma" '+(luma?"selected":"")+'>Luma</option><option value="google-veo" '+(veo?"selected":"")+'>Google Veo</option><option value="heygen" '+(heygen?"selected":"")+'>HeyGen</option></select></label><label>Model<select name="videoModel">'+modelOptions.map(value=>'<option value="'+esc(value.id)+'" '+(model===value.id?"selected":"")+(value.disabled?" disabled":"")+'>'+esc(value.label)+'</option>').join("")+'</select></label></div>'+
 (modelReleaseBlocked?'<p class="wf-release-warning" role="status">This saved model is currently disabled by the cloud execution release gate. Choose an available model before running this workflow. Existing saved settings are preserved; no provider request will be submitted.</p>':"")+
 '<label>Operation<select name="videoOperation" '+(!(luma||directRunway||routerRunway)?"disabled":"")+'>'+operationOptions.map(value=>'<option value="'+esc(value.id)+'" '+(operation===value.id?"selected":"")+'>'+esc(value.label)+'</option>').join("")+'</select></label>'+
 '<label>Source-video mode<select name="videoMode" '+(!supportsVideoMode||operation!=="video-to-video"?"disabled ":"")+'>'+[{id:"reference",label:"Use as creative reference"},{id:"extend",label:"Extend existing footage"},{id:"edit",label:"Edit existing footage in place"}].map(value=>'<option value="'+value.id+'" '+(String(config.mode||"reference")===value.id?"selected":"")+'>'+value.label+'</option>').join("")+'</select></label>'+
 '<div class="wf-video-provider-grid"><label>Duration / output duration · seconds<input name="videoDuration" type="number" min="'+durationMin+'" max="'+durationMax+'" step="'+(veo?2:1)+'" value="'+esc(config.durationSeconds??(veo?8:5))+'"></label><label>Aspect ratio<select name="videoAspectRatio">'+[...(heygen?["auto"]:[]),"16:9","9:16","1:1","4:3","3:4","21:9"].map(value=>'<option value="'+value+'" '+(String(config.aspectRatio||(heygen?"auto":"16:9"))===value?"selected":"")+'>'+value+'</option>').join("")+'</select></label></div>'+
 '<div class="wf-video-provider-grid"><label>Portrait image · private project asset<select name="heygenImageAssetId" '+(!heygen?"disabled ":"")+' required><option value="">Choose a project image…</option>'+imageAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(String(config.imageAssetId||"")===asset.id?"selected":"")+'>'+esc(asset.name)+'</option>').join("")+'</select></label><label>HeyGen voice ID<input name="heygenVoiceId" '+(!heygen?"disabled ":"")+'value="'+esc(config.voiceId||"")+'" maxlength="160" required placeholder="Approved HeyGen voice ID"></label></div>'+
 '<div class="wf-video-provider-grid"><label>Reference images · up to three private project assets<select name="veoReferenceImageAssetIds" multiple size="3" '+(!veo?"disabled ":"")+'>'+imageAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(selectedVeoReferences.has(asset.id)?"selected":"")+'>'+esc(asset.name)+'</option>').join("")+'</select></label><label>Person generation<select name="videoPersonGeneration" '+(!veo?"disabled ":"")+'><option value="allow_adult" '+(String(config.personGeneration||"allow_adult")==="allow_adult"?"selected":"")+' >Allow adults</option><option value="disallow" '+(String(config.personGeneration||"allow_adult")==="disallow"?"selected":"")+' >Disallow people</option></select></label></div>'+
 '<label>Negative prompt · optional<input name="videoNegativePrompt" '+(!veo?"disabled ":"")+'value="'+esc(config.negativePrompt||"")+'" maxlength="1000" placeholder="Exclude unwanted visual elements"></label><label class="rights-confirm"><input type="checkbox" name="videoGenerateAudio" '+(!veo?"disabled ":"")+(config.generateAudio!==false?"checked":"")+'> Generate native audio</label>'+
 '<label>Output resolution<select name="videoResolution">'+resolutions.map(value=>'<option value="'+value+'" '+(selectedResolution===value?"selected":"")+'>'+value+'</option>').join("")+'</select></label>'+
 (provider==="runway"&&model==="seedance2_5"&&!modelReleaseBlocked?'<div data-wf-draft-enhancement '+(draftEnhancement?"":"hidden")+'><label>Completed Seedance draft cloud job ID<input name="sourceDraftJobId" value="'+esc(config.sourceDraftJobId||"")+'" maxlength="160" '+(draftEnhancement?"":"disabled ")+'placeholder="Cloud job ID shown on the succeeded draft node"></label><p>Only a succeeded 480p Seedance draft from this project, owned by you and less than seven days old, can be enhanced. Executive Visuals retrieves its original provider task ID securely and the provider reuses the prompt, references, duration, seed and audio.</p></div>':"")+
 '<label>Choose source video from this project<select name="sourceVideoAssetPicker" '+(!sourceVideoEnabled?"disabled ":"")+'><option value="">Select a private video asset…</option>'+videoAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(selectedSource===asset.id?"selected":"")+' >'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>'+
 '<label>Or enter private source-video asset ID<input name="sourceVideoAssetId" '+(!sourceVideoEnabled?"disabled ":"")+'value="'+esc(selectedSource)+'" maxlength="160" placeholder="Private project video asset ID"></label>'+
 '<label>Edit strength<select name="editStrength" '+(!luma||operation!=="edit"?"disabled ":"")+'>'+["adhere_1","adhere_2","adhere_3","flex_1","flex_2","flex_3","reimagine_1","reimagine_2","reimagine_3"].map(value=>'<option value="'+value+'" '+(String(config.editStrength||"flex_2")===value?"selected":"")+'>'+value+'</option>').join("")+'</select></label>'+
 '<div class="wf-video-provider-grid"><label>Reframe crop X<input name="sourcePositionX" '+(!luma||operation!=="reframe"?"disabled ":"")+'type="number" min="-2" max="2" step="0.01" value="'+esc(position.x_norm??0)+'"></label><label>Reframe crop Y<input name="sourcePositionY" '+(!luma||operation!=="reframe"?"disabled ":"")+'type="number" min="-2" max="2" step="0.01" value="'+esc(position.y_norm??0)+'"></label></div>'+
 '<div class="wf-video-provider-grid"><label>Reframe crop width<input name="sourcePositionW" '+(!luma||operation!=="reframe"?"disabled ":"")+'type="number" min="0.01" max="2" step="0.01" value="'+esc(position.w_norm??1)+'"></label><label>Reframe crop height<input name="sourcePositionH" '+(!luma||operation!=="reframe"?"disabled ":"")+'type="number" min="0.01" max="2" step="0.01" value="'+esc(position.h_norm??1)+'"></label></div>'+
 '<label>Choose first-frame image from this project<select name="startFrameAssetPicker" '+(!startFrameEnabled?"disabled ":"")+'><option value="">No first frame</option>'+imageAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(String(config.startFrameAssetId||"")===asset.id?"selected":"")+'>'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>'+
 '<label>Or enter private first-frame asset ID<input name="startFrameAssetId" '+(!startFrameEnabled?"disabled ":"")+'value="'+esc(config.startFrameAssetId||"")+'" maxlength="160" placeholder="Optional project image asset ID"></label>'+
 '<label>Private last-frame asset ID · Generate only<input name="endFrameAssetId" '+(!luma||operation!=="generate"?"disabled ":"")+'value="'+esc(config.endFrameAssetId||"")+'" maxlength="160" placeholder="Optional project image asset ID"></label>'+
 '<label>Choose keyframe images from this project · asset-library order<select name="keyframeAssetPicker" multiple size="5" '+(!luma||operation!=="generate"?"disabled ":"")+'>'+imageAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(selectedKeyframes.has(asset.id)?"selected":"")+ '>'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>'+
 '<label>Or enter private keyframe asset IDs<input name="keyframeAssetIds" '+(!luma||operation!=="generate"?"disabled ":"")+'value="'+esc(keyframeAssetIds)+'" maxlength="12000" placeholder="Paste project image asset IDs, comma-separated"></label>'+
 '<label>Output-frame indexes · match selected asset-library order<input name="keyframeIndexes" '+(!luma||operation!=="generate"?"disabled ":"")+'value="'+esc(keyframeIndexes)+'" maxlength="1200" placeholder="e.g. 0, 72, 120"></label>'+
 '<label class="wf-rights-confirm"><input type="checkbox" name="videoDraft" '+(config.draft===true?'checked':'')+(draftEnabled?'':' disabled')+'> Seedance 2.5 draft preview · fixed 480p, enhance to 1080p (4K requires a full generation)</label>'+
 '<p>Direct Runway models execute through the owner-approved cloud queue. Text, private first-frame and source-video operations are validated against each model profile; Seedance draft previews are billed at 480p. Luma retains its separate generate/edit/reframe contract. Every source asset is revalidated before quote, approval and provider upload.</p>'+
 '<label class="wf-rights-confirm"><input type="checkbox" name="rightsConfirmed" '+(config.rightsConfirmed===true?'checked':'')+'> I confirm I have the rights to use every connected source/reference asset.</label>';
}
function renderVideoTranslationConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const videoAssets=state.assets.filter(asset=>asset.mediaType.toLowerCase().startsWith("video/"));
 const targetLanguages=Array.isArray(config.targetLanguages)?config.targetLanguages.join(", "):"";
 return '<section class="wf-video-translation-config"><p>Localize a private project video into up to 12 languages. The server rechecks the source duration and project ownership, creates an immutable provider quote, and requires approval before HeyGen is contacted.</p>'+
 '<label>Private source video · current project<select name="translationSourceAssetId" required><option value="">Choose a project video…</option>'+videoAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(String(config.sourceAssetId||"")===asset.id?"selected":"")+'>'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>'+
 '<label>Measured source duration · seconds<input name="translationSourceDuration" type="number" min="2" max="18000" step="0.1" value="'+esc(config.sourceDurationSeconds??"")+'" required></label>'+
 '<label>Target language codes · comma-separated, 1–12<input name="translationTargetLanguages" value="'+esc(targetLanguages)+'" maxlength="240" placeholder="es, fr-FR, sw" required></label>'+
 '<div class="wf-video-provider-grid"><label>Source language · optional<input name="translationInputLanguage" value="'+esc(config.inputLanguage||"")+'" maxlength="20" placeholder="en or en-US"></label><label>Translation mode<select name="translationMode">'+[{id:"speed",label:"Speed"},{id:"precision",label:"Precision"}].map(value=>'<option value="'+value.id+'" '+(String(config.mode||"speed")===value.id?"selected":"")+'>'+value.label+'</option>').join("")+'</select></label></div>'+
 '<label>Video title · optional<input name="translationTitle" value="'+esc(config.title||"")+'" maxlength="160"></label>'+
 '<label>Brand glossary ID · optional<input name="translationBrandGlossaryId" value="'+esc(config.brandGlossaryId||"")+'" maxlength="160"></label>'+
 '<div class="wf-translation-options"><label class="check-label"><input type="checkbox" name="translationAudioOnly" '+(config.translateAudioOnly===true?"checked":"")+'> Translate audio only</label>'+
 '<label class="check-label"><input type="checkbox" name="translationDynamicDuration" '+(config.enableDynamicDuration!==false?"checked":"")+'> Allow dynamic duration</label>'+
 '<label class="check-label"><input type="checkbox" name="translationRemoveMusic" '+(config.removeBackgroundMusic===true?"checked":"")+'> Remove background music</label>'+
 '<label class="check-label"><input type="checkbox" name="translationEnhanceSpeech" '+(config.enhanceSpeech===true?"checked":"")+'> Enhance speech</label>'+
 '<label class="check-label"><input type="checkbox" name="translationKeepFormat" '+(config.keepSameFormat===true?"checked":"")+'> Keep source format</label></div>'+
 '<p class="wf-release-warning" role="status">No generation is triggered by saving this node. The immutable quote, approval, reserved budget, per-language task journal and private output settlement are checked by the server before and after provider execution.</p></section>';
}
function renderElevenLabsSpeechConfig(selected:WorkflowNode){
 const config=selected.config||{},settings=(config.settings&&typeof config.settings==="object"?config.settings:{}) as Record<string,unknown>;
 return '<section class="wf-elevenlabs-config"><p>Generate a private speech asset. The worker verifies the exact source-backed quote, owner/project authorization, durable submission receipt, private publication and actual-cost settlement before exposing the audio.</p>'+
 '<label>Speech text<textarea name="speechText" rows="4" maxlength="10000" required>'+esc(config.text||"")+'</textarea></label>'+
 '<label>Authorized voice ID<input name="speechVoiceId" value="'+esc(config.voiceId||"")+'" maxlength="100" required placeholder="Voice ID from your authorized voice library"></label>'+
 '<div class="wf-video-provider-grid"><label>Model<select name="speechModel">'+[{id:"eleven_multilingual_v2",label:"Multilingual v2"},{id:"eleven_turbo_v2_5",label:"Turbo v2.5"},{id:"eleven_flash_v2_5",label:"Flash v2.5"}].map(value=>'<option value="'+value.id+'" '+(String(config.modelId||"eleven_multilingual_v2")===value.id?"selected":"")+'>'+value.label+'</option>').join("")+'</select></label>'+
 '<label>Output format<select name="speechOutputFormat">'+["mp3_22050_32","mp3_44100_128","mp3_44100_192"].map(value=>'<option value="'+value+'" '+(String(config.outputFormat||"mp3_44100_128")===value?"selected":"")+'>'+value+'</option>').join("")+'</select></label></div>'+
 '<div class="wf-video-provider-grid"><label>Stability · optional<input name="speechStability" type="number" min="0" max="1" step="0.01" value="'+esc(settings.stability??"")+'"></label><label>Similarity boost · optional<input name="speechSimilarity" type="number" min="0" max="1" step="0.01" value="'+esc(settings.similarity_boost??"")+'"></label></div>'+
 '<div class="wf-video-provider-grid"><label>Style · optional<input name="speechStyle" type="number" min="0" max="1" step="0.01" value="'+esc(settings.style??"")+'"></label><label class="check-label"><input type="checkbox" name="speechSpeakerBoost" '+(settings.use_speaker_boost===true?"checked":"")+'> Speaker boost</label></div></section>';
}
function renderElevenLabsSoundEffectConfig(selected:WorkflowNode){
 const config=selected.config||{};
 return '<section class="wf-elevenlabs-config"><p>Generate a sound effect from a text prompt. An explicit duration is required for an accurate preflight quote; no provider request occurs when saving.</p>'+
 '<label>Sound-effect prompt<textarea name="sfxPrompt" rows="3" maxlength="2000" required>'+esc(config.prompt||"")+'</textarea></label>'+
 '<div class="wf-video-provider-grid"><label>Duration · seconds<input name="sfxDuration" type="number" min="0.5" max="30" step="0.1" value="'+esc(config.durationSeconds??5)+'" required></label><label>Prompt influence<input name="sfxInfluence" type="number" min="0" max="1" step="0.05" value="'+esc(config.promptInfluence??0.3)+'"></label></div>'+
 '<label>Output quality<select name="sfxOutputFormat"><option value="mp3_22050_32" '+(String(config.outputFormat||"mp3_44100_128")==="mp3_22050_32"?"selected":"")+' >Compact MP3 · 22.05 kHz / 32 kbps</option><option value="mp3_44100_128" '+(String(config.outputFormat||"mp3_44100_128")==="mp3_44100_128"?"selected":"")+' >High quality MP3 · 44.1 kHz / 128 kbps</option></select></label>'+
 '<label class="check-label"><input type="checkbox" name="sfxLoop" '+(config.loop===true?"checked":"")+'> Seamless loop</label><p>Model: ElevenLabs Sound Effects v3. Pricing uses the exact source-verified rate card for the selected model and requested audio duration. Existing saved v2 nodes require their own legacy rate card.</p></section>';
}
function renderElevenLabsDubbingConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const mediaAssets=state.assets.filter(asset=>/^(audio|video)\//i.test(asset.mediaType));
 const sourceConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="sourceAssetId")===true;
 const durationConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="sourceDurationSeconds")===true;
 const sourceField=sourceConnected?'<p>Private source media is connected from an upstream upload node.</p>':
  '<label>Private source media · current project<select name="dubbingSourceAssetId" required><option value="">Choose audio or video…</option>'+mediaAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(String(config.sourceAssetId||"")===asset.id?"selected":"")+'>'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>';
 const durationField=durationConnected?'<p>Measured source duration is connected from private upload metadata.</p>':
  '<label>Measured source duration · seconds<input name="dubbingSourceDuration" type="number" min="0.5" max="10800" step="0.1" value="'+esc(config.sourceDurationSeconds??"")+'" required></label>';
 return '<section class="wf-elevenlabs-config"><p>Dub a private audio or video asset into one target language. The server rechecks private media ownership and measured duration before submission.</p>'+
 sourceField+
 '<div class="wf-video-provider-grid"><label>Target language code<input name="dubbingTargetLanguage" value="'+esc(config.targetLanguage||"")+'" maxlength="20" placeholder="es or fr-FR" required></label><label>Source language · optional<input name="dubbingSourceLanguage" value="'+esc(config.sourceLanguage||"")+'" maxlength="20" placeholder="en or en-US"></label></div>'+
 durationField+
 '<p>One immutable quote is required per source/target language pair. Human approval and an approved spend ceiling are mandatory.</p></section>';
}
function renderElevenLabsDubbingLanguageConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const projectConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerProjectId")===true;
 const languageConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerLanguageId")===true;
 const sourceConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="sourceAssetId")===true;
 const durationConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="sourceDurationSeconds")===true;
 const mediaAssets=state.assets.filter(asset=>/^(audio|video)\//i.test(asset.mediaType));
 const ids=(!projectConnected?'<label>Provider project ID<input name="dubbingProviderProjectId" value="'+esc(config.providerProjectId||"")+'" maxlength="128" placeholder="proj_…" required></label>':'')+
  (!languageConnected?'<label>Anchor language ID<input name="dubbingProviderLanguageId" value="'+esc(config.providerLanguageId||"")+'" maxlength="128" placeholder="lang_…" required></label>':'');
 const source=!sourceConnected?'<label>Private source asset<select name="dubbingSourceAssetId" required><option value="">Choose audio or video…</option>'+mediaAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(String(config.sourceAssetId||"")===asset.id?"selected":"")+'>'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>':'';
 const duration=!durationConnected?'<label>Measured source duration · seconds<input name="dubbingSourceDuration" type="number" min="0.5" max="10800" step="0.1" value="'+esc(config.sourceDurationSeconds??"")+'" required></label>':'';
 return '<section class="wf-elevenlabs-config"><p>Add a new language to an existing authorized Dubbing v2 project. Each target has its own quote, approval and financial settlement.</p>'+ids+
 '<label>Target language code<input name="dubbingTargetLanguage" value="'+esc(config.targetLanguage||"")+'" maxlength="20" placeholder="fr or sw-UG" required></label>'+source+duration+'</section>';
}
function renderElevenLabsDubbingTranscriptConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const projectConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerProjectId")===true;
 const languageConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerLanguageId")===true;
 return '<section class="wf-elevenlabs-config"><p>Retrieve a tenant-scoped source or translated transcript. Connect an authorized Dubbing project and language task, or provide the verified IDs in this node.</p>'+
 (projectConnected?'':'<label>Provider project ID<input name="dubbingProviderProjectId" value="'+esc(config.providerProjectId||"")+'" maxlength="128" placeholder="proj_…" required></label>')+
 (languageConnected?'':'<label>Provider language ID<input name="dubbingProviderLanguageId" value="'+esc(config.providerLanguageId||"")+'" maxlength="128" placeholder="lang_…" required></label>')+'</section>';
}
function renderElevenLabsDubbingTranslationConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const projectConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerProjectId")===true;
 const languageConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerLanguageId")===true;
 return '<section class="wf-elevenlabs-config"><p>Translation edits require a current Enterprise subscription and a tenant-owned language task. The provider marks the rendered language stale; regeneration is a separate quoted and approved operation.</p>'+
 (projectConnected?'':'<label>Provider project ID<input name="dubbingProviderProjectId" value="'+esc(config.providerProjectId||"")+'" maxlength="128" placeholder="proj_…" required></label>')+
 (languageConnected?'':'<label>Provider language ID<input name="dubbingProviderLanguageId" value="'+esc(config.providerLanguageId||"")+'" maxlength="128" placeholder="lang_…" required></label>')+
 '<label>Transcript segment ID<input name="dubbingSegmentId" value="'+esc(config.segmentId||"")+'" maxlength="120" required></label>'+
 '<label>Replacement translation<textarea name="dubbingTranslation" rows="3" maxlength="10000">'+esc(config.translation??"")+'</textarea></label>'+
 '<label class="check-label"><input type="checkbox" name="dubbingClearTranslation" '+(config.translation===null?"checked":"")+'> Clear this translation instead of replacing it</label></section>';
}
function renderElevenLabsDubbingRegenerationConfig(selected:WorkflowNode){
 const config=selected.config||{};
 const projectConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerProjectId")===true;
 const languageConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="providerLanguageId")===true;
 const sourceConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="sourceAssetId")===true;
 const durationConnected=state.graph?.edges.some(edge=>edge.targetNodeId===selected.id&&edge.targetPortId==="sourceDurationSeconds")===true;
 const mediaAssets=state.assets.filter(asset=>/^(audio|video)\//i.test(asset.mediaType));
 return '<section class="wf-elevenlabs-config"><p>Regeneration is Enterprise-gated and separately billed. Connect the edited language task, private source asset and measured duration, then obtain a fresh quote and explicit approval. The server settles only provider-confirmed charged seconds.</p>'+
 (projectConnected?'':'<label>Provider project ID<input name="dubbingProviderProjectId" value="'+esc(config.providerProjectId||"")+'" maxlength="128" placeholder="proj_…" required></label>')+
 (languageConnected?'':'<label>Provider language ID<input name="dubbingProviderLanguageId" value="'+esc(config.providerLanguageId||"")+'" maxlength="128" placeholder="lang_…" required></label>')+
 (sourceConnected?'':'<label>Private source asset<select name="dubbingSourceAssetId" required><option value="">Choose audio or video…</option>'+mediaAssets.map(asset=>'<option value="'+esc(asset.id)+'" '+(String(config.sourceAssetId||"")===asset.id?"selected":"")+'>'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></label>')+
 (durationConnected?'':'<label>Measured source duration · seconds<input name="dubbingSourceDuration" type="number" min="0.5" max="10800" step="0.1" value="'+esc(config.sourceDurationSeconds??"")+'" required></label>')+
 '</section>';
}
function renderVideoCostEstimate(){
 const quote=state.costEstimate;
 if(!quote)return '<section class="wf-cost-estimate"><b>Cost preflight</b><p>Configure an exact provider, model and duration, then estimate against a current source-attributed pricing schedule. This check never submits a generation job or reserves credits.</p></section>';
 if(!quote.available)return '<section class="wf-cost-estimate is-unavailable"><b>Estimate unavailable</b><p>'+esc(quote.reason||"No verified pricing is available for this configuration.")+'</p></section>';
 const breakdown=quote.breakdown||{video:0,audio:0,references:0,minimumApplied:0};
 return '<section class="wf-cost-estimate"><div class="wf-cost-heading"><b>Estimated generation cost</b><strong>'+esc(Number(quote.amount||0).toFixed(4))+' '+esc(quote.currency||"")+'</strong></div><p>'+esc(quote.provider||"")+' · '+esc(quote.model||"")+' · '+esc(String(quote.billableSeconds||0))+' billable seconds</p><dl><div><dt>Video</dt><dd>'+esc(breakdown.video.toFixed(4))+'</dd></div><div><dt>Audio</dt><dd>'+esc(breakdown.audio.toFixed(4))+'</dd></div><div><dt>References</dt><dd>'+esc(breakdown.references.toFixed(4))+'</dd></div><div><dt>Minimum applied</dt><dd>'+esc(breakdown.minimumApplied.toFixed(4))+'</dd></div></dl><small>Source: <a href="'+esc(quote.pricing?.sourceUrl||"#")+'" target="_blank" rel="noopener noreferrer">pricing schedule</a> · observed '+esc(quote.pricing?.observedAt||"")+' · expires '+esc(quote.pricing?.expiresAt||"")+'</small><p class="wf-cost-disclaimer">'+esc(quote.disclaimer||"Estimate only; the provider invoice is authoritative.")+'</p></section>';
}
export function renderWorkflowWorkspace(){
 const nodes=state.graph?.nodes||[];
 const selected=nodes.find(n=>n.id===state.selectedNode)||nodes[0];
 return '<div id="workflow-workspace"><div class="wf-toolbar"><span class="runtime-status '+state.status+'"><i></i>'+esc(state.status==="ready"?"WORKFLOW SAVED":state.status==="auth"?"SIGN IN REQUIRED":state.status==="offline"?"API OFFLINE":"LOADING")+'</span><select id="wf-select">'+options(state.workflows.map(w=>({id:w.id,label:w.name+" · r"+w.revision})),state.graph?.id||"")+'</select><button class="secondary" data-wf-action="new">＋ New workflow</button><button class="secondary" data-wf-action="template-transcription">Audio → captions template</button><button class="secondary" data-wf-action="template-localization">Video → localized captions</button><button class="secondary" data-wf-action="template-dubbing">Multilingual dubbing</button><button class="secondary" data-wf-action="template-dubbing-regeneration">Review / edit / regenerate dubbing</button><button class="secondary" data-wf-action="validate">Validate</button><button class="secondary" data-wf-action="plan">Preview run</button><button class="primary" data-wf-action="run">Run workflow</button><button class="primary" data-wf-action="save">Save version</button></div>'+
 (state.message?'<div class="notice">'+esc(state.message)+'</div>':'')+
 '<div class="wf-layout"><aside class="panel wf-palette"><div class="eyebrow">NODE PALETTE</div><h3>Build a workflow</h3><p>Drag nodes into the canvas, position them, then connect typed ports.</p>'+(state.capabilityStatus==="unavailable"?'<p class="wf-capability-note" role="status">Runtime capabilities could not be loaded. The server will still reject unsupported nodes before queueing.</p>':state.capabilityStatus==="ready"?'<p class="wf-capability-note">Only verified durable node types are enabled. Other adapters remain unavailable.</p>':"")+Object.entries(palette).map(([key,value])=>{const capability=state.nodeCapabilities?.[value.kind],disabled=state.capabilityStatus==="ready"&&capability?.ready!==true;return '<button data-wf-add="'+key+'" '+(disabled?'disabled aria-disabled="true" title="'+esc(capability?.reasonCode||"Not registered for durable execution")+'"':"")+'>＋ '+esc(value.label)+(disabled?' · NOT READY':"")+'</button>';}).join("")+'</aside>'+
 '<section class="panel wf-main"><div class="wf-canvas-heading"><div><div class="eyebrow">VISUAL NODE GRAPH</div><h3>'+(state.graph?esc(state.graph.name||"Untitled workflow"):"Workflow")+'</h3></div><span>'+nodes.length+' nodes · '+(state.graph?.edges.length||0)+' connections</span></div>'+renderCanvas()+
 '<div class="wf-connection"><div class="eyebrow">CONNECT NODES</div><form id="wf-connect-form"><label>Source node</label><select name="sourceNode">'+options(nodes.map(n=>({id:n.id,label:n.label+" · "+n.id.slice(0,6)})))+'</select><label>Output port</label><select name="sourcePort">'+portOptions(nodes[0],"outputs")+'</select><label>Target node</label><select name="targetNode">'+options(nodes.map(n=>({id:n.id,label:n.label+" · "+n.id.slice(0,6)})))+'</select><label>Input port</label><select name="targetPort">'+portOptions(nodes[0],"inputs")+'</select><button class="secondary">＋ Connect ports</button></form><div class="wf-edge-list">'+renderEdges()+'</div></div></section>'+
 '<aside class="panel wf-inspector"><div class="eyebrow">NODE INSPECTOR</div><h3>Configuration</h3>'+(selected?'<form id="wf-config-form"><input type="hidden" name="nodeId" value="'+esc(selected.id)+'"><label>Node label</label><input name="label" value="'+esc(selected.label)+'" maxlength="120">'+(selected.kind==="voice.translate"?'<label>Target language</label><input name="targetLanguage" maxlength="48" value="'+esc(selected.config.targetLanguage||"")+'" placeholder="e.g. Lango, English, Swahili" required>':"")+(selected.kind==="video.replace-audio"?'<label class="check-label"><input type="checkbox" name="sourceRightsConfirmed" '+(selected.config.sourceRightsConfirmed===true?'checked':'')+'> I confirm I have the necessary rights to use both media assets.</label>':"")+renderUploadAssetField(selected)+(selected.kind==="quality-check"?renderQualityGateConfig(selected):"")+(selected.kind==="timeline"?renderTimelineNodeConfig(selected):"")+'<label>Node configuration (JSON)</label><textarea name="config" rows="9">'+esc(JSON.stringify(selected.config,null,2))+'</textarea>'+(selected.kind==="video.generate"?renderVideoWorkflowConfig(selected):selected.kind==="video.translate"?renderVideoTranslationConfig(selected):selected.kind==="audio.speech.generate"?renderElevenLabsSpeechConfig(selected):selected.kind==="audio.sound_effect.generate"?renderElevenLabsSoundEffectConfig(selected):selected.kind==="audio.dubbing.create"?renderElevenLabsDubbingConfig(selected):selected.kind==="audio.dubbing.add_language"?renderElevenLabsDubbingLanguageConfig(selected):selected.kind==="audio.dubbing.get_transcript"||selected.kind==="audio.dubbing.get_language_transcript"?renderElevenLabsDubbingTranscriptConfig(selected):selected.kind==="audio.dubbing.update_translation"?renderElevenLabsDubbingTranslationConfig(selected):selected.kind==="audio.dubbing.regenerate_language"?renderElevenLabsDubbingRegenerationConfig(selected):selected.kind==="image.generate"?'<p>Reference-conditioned image generation: optionally connect one private JPEG, PNG or WebP asset to Reference. Set FAL_IMAGE_REFERENCE_FIELD only to the exact field documented by the configured model. For saved shot continuity, add a shotId to node configuration.</p>':"")+'<button class="secondary">Apply configuration</button>'+(selected.kind==="video.generate"?'<button type="button" class="secondary" data-wf-action="estimate-cost">Estimate generation cost</button>':"")+'</form>'+(selected.kind==="video.generate"?renderVideoCostEstimate():""):'<div class="empty">Select a node to configure it.</div>')+
 '<div class="wf-run-status">'+(state.latestRunId?'<div><b>Run history</b> · '+esc(state.runStatus)+' <select id="wf-run-select" aria-label="Select workflow run">'+options(state.workflowRuns.map(run=>({id:run.id,label:workflowRunLabel(run)})),state.latestRunId)+'</select> <button data-wf-action="refresh-run">Refresh</button>'+(state.runStatus==="awaiting_approval"&&!state.runNodes.some(n=>n.status==="awaiting_approval"&&n.output?.videoQuote)?'<button data-wf-action="approve">Approve step</button>':'')+'</div>'+state.runNodes.map(n=>{const assetId=String(n.output?.assetId||n.output?.video||n.output?.asset||"");const transcript=String(n.output?.transcript||"");const localizedAssets=n.output?.provider==="heygen"&&n.output?.model==="video-translation"&&Array.isArray(n.output?.assetIds)?n.output.assetIds:[];const localizedSubtitles=Array.isArray(n.output?.subtitleAssetIds)?n.output.subtitleAssetIds:[];const targetLanguages=Array.isArray(n.output?.targetLanguages)?n.output.targetLanguages:[];return '<span>'+esc(n.node_id)+' · '+esc(n.status)+(n.error?.message?' · '+esc(n.error.message):'')+(n.output?.cloudJobId?' · cloud job '+esc(n.output.cloudJobId):'')+(n.output?.cloudJobId&&!["completed","succeeded","failed","cancelled","needs_input"].includes(n.status)?' · <button data-wf-action="cancel-cloud-video-job" data-wf-job-id="'+esc(n.output.cloudJobId)+'">Cancel cloud job</button>':'')+(n.output?.quoteId?' · quote '+esc(n.output.quoteId):'')+(typeof n.output?.approvedMaxAmount==="number"?' · approved ceiling '+esc(n.output.approvedMaxAmount.toFixed(6))+' USD':'')+(typeof n.output?.actualAmount==="number"?' · actual cost '+esc(n.output.actualAmount.toFixed(6))+' '+esc(n.output.currency||"USD"):'')+(n.output?.provider?' · provider '+esc(n.output.provider):'')+(n.output?.model?' · model '+esc(n.output.model):'')+(assetId?' · <a href="/api/assets/'+encodeURIComponent(assetId)+'/file" target="_blank" rel="noopener noreferrer">Open generated asset</a>':'')+(localizedAssets.length?' · localized videos: '+localizedAssets.map((id,index)=>typeof id==="string"?'<a href="/api/assets/'+encodeURIComponent(id)+'/file" target="_blank" rel="noopener noreferrer">'+esc(targetLanguages[index]||("language "+(index+1)))+'</a>':"").filter(Boolean).join(", "):'')+(localizedSubtitles.some(id=>typeof id==="string")?' · subtitles: '+localizedSubtitles.map((id,index)=>typeof id==="string"?'<a href="/api/assets/'+encodeURIComponent(id)+'/file" download>'+esc(targetLanguages[index]||("language "+(index+1)))+' captions</a>':"").filter(Boolean).join(", "):'')+(Array.isArray(n.output?.assetProvenance)&&n.output.assetProvenance.length?' · C2PA '+n.output.assetProvenance.map(item=>esc(item.status)+(item.trusted?' (trusted)':item.valid?' (untrusted)':'')).join(', '):'')+(transcript?'<details class="wf-transcript-preview"><summary>Transcript · '+esc(n.output?.language||"language not detected")+(Array.isArray(n.output?.segments)?" · "+n.output.segments.length+" segments":"")+(Number.isFinite(Number(n.output?.duration))?" · "+Number(n.output?.duration).toFixed(1)+"s":"")+'</summary><p>'+esc(transcript.slice(0,5000))+(transcript.length>5000?"…":"")+'</p></details>':'')+(n.output?.subtitleAssetId?' · <a href="/api/assets/'+encodeURIComponent(n.output.subtitleAssetId)+'/file" download>Download captions (.vtt) · '+esc(n.output.cueCount||0)+' cues</a>':'')+(n.output?.cloudAssetIds?.[0]&&state.graph?.projectId?' · <button data-wf-action="add-to-timeline" data-wf-node-id="'+esc(n.node_id)+'">Add to cloud timeline</button>':'')+renderQualityRunResult(n)+renderMediaRunResult(n)+renderTimelineRunResult(n)+'</span>';}).join("")+(state.runStatus==="awaiting_approval"&&state.runNodes.some(n=>n.status==="awaiting_approval"&&n.output?.videoQuote)?(()=>{const q=state.runNodes.find(n=>n.status==="awaiting_approval"&&n.output?.videoQuote)?.output?.videoQuote;return '<section class="wf-cost-estimate"><b>Project owner approval required</b><p>'+esc(q?.provider||"Provider")+' / '+esc(q?.model||q?.routedModel||"Model")+' · '+esc(q?.operation||"generate")+'</p><p>Estimated cost: '+esc(q?.currency||"USD")+' '+esc(Number(q?.estimatedAmount||0).toFixed(6))+(Number.isFinite(Number(q?.estimatedCredits))&&Number(q?.estimatedCredits)>0?' · '+esc(Number(q?.estimatedCredits))+' credits':"")+'</p>'+(q?.creditAvailability?'<p class="wf-credit-availability" data-credit-status="'+esc(q.creditAvailability.status)+'"><b>Customer wallet</b> · '+(q.creditAvailability.status==="sufficient"?'Sufficient balance':q.creditAvailability.status==="insufficient"?'Insufficient balance':q.creditAvailability.status==="suspended"?'Project wallet suspended':'Balance could not be verified')+' · Required '+esc(Number(q.creditAvailability.requiredCredits).toLocaleString())+' customer credits'+(Number.isSafeInteger(q.creditAvailability.availableCredits)?' · Available '+esc(Number(q.creditAvailability.availableCredits).toLocaleString()):'')+(Number.isSafeInteger(q.creditAvailability.reservedCredits)?' · Reserved '+esc(Number(q.creditAvailability.reservedCredits).toLocaleString()):'')+(q.creditAvailability.fundingSource?' · '+(q.creditAvailability.fundingSource==="project_pool"?'Shared project pool':'Personal wallet'):'')+'<small class="muted">Quote-time advisory snapshot only. Other jobs may consume credits before approval; the server rechecks and reserves atomically.</small></p>':'<p class="wf-credit-availability" data-credit-status="unavailable">Customer credit balance was not returned. Refresh the quote; approval is blocked until affordability is verified.</p>')+(q?.routedModel&&q?.routedModel!==q?.model?'<p>Routed model: '+esc(q.routedModel)+'</p>':"")+(q?.pricingSource?'<p>Pricing basis: '+esc(q.pricingSource)+'</p>':"")+'<p>Quote expires '+esc(q?.expiresAt||"")+'. No provider job or credit reservation exists yet.</p>'+(q?.paidExecutionEnabled===true&&q?.creditAvailability?.status==="sufficient"&&q?.creditAvailability?.canCoverQuote===true&&!isWorkflowQuoteExpired(q?.expiresAt)?'<label for="wf-approved-max-amount">Maximum approved spend (USD)</label><input id="wf-approved-max-amount" type="number" min="'+esc(Number(q?.estimatedAmount||0))+'" step="0.000001" value="'+esc(Number(q?.estimatedAmount||0).toFixed(6))+'"><label><input id="wf-video-approve-confirm" type="checkbox"> I approve this exact quote and authorize the stated maximum spend.</label><button data-wf-action="approve-video-quote">'+(q?.operation==="video.translate"?"Approve quote and queue translations":q?.model==="dubbing_v2"?"Approve quote and start dubbing":(q?.model==="eleven_text_to_sound_v2"||q?.model==="eleven_text_to_sound_v3")?"Approve quote and generate sound effect":q?.provider==="elevenlabs"?"Approve quote and generate speech":"Approve quote and queue generation")+'</button>':q?.creditAvailability?.status==="insufficient"?'<p role="status">There are not enough customer credits for this quote. Add credits or reduce the production scope, then refresh the quote. No reservation or provider request has been made.</p>':q?.creditAvailability?.status==="suspended"?'<p role="status">The project credit pool is suspended. Ask the project owner to review its funding and spend controls. No reservation or provider request has been made.</p>':q?.creditAvailability?.status!=="sufficient"?'<p role="status">Customer credit affordability is unavailable or unverified. Refresh the quote; approval remains blocked. No reservation or provider request has been made.</p>':isWorkflowQuoteExpired(q?.expiresAt)?'<p role="status">This quote has expired or has no valid expiry. No approval can be submitted. Refresh the workflow to request a new non-billable quote.</p>':'<p>Paid execution is currently disabled by server-side release gates. This quote is non-billable; no approval or generation can be submitted yet.</p>')+'</section>';})():""):'No workflow runs yet.')+'</div><div class="wf-plan">'+(state.plan?'<pre>'+esc(state.plan)+'</pre>':'<p>Preview is planning-only. Paid provider nodes pause at human approval; execution requires a configured server-side provider and explicit remote opt-in.</p>')+'</div></aside></div></div>';
}
async function refresh(){
 try{
  const capabilityResponse=await apiRequest<{capabilities:{nodes:Record<string,WorkflowNodeCapability>}}>("/api/workflows/capabilities");
  state.nodeCapabilities=capabilityResponse.capabilities.nodes;state.capabilityStatus="ready";
 }catch{state.nodeCapabilities=null;state.capabilityStatus="unavailable";}
 const list=await apiRequest<{workflows:SavedWorkflow[]}>("/api/workflows");state.workflows=list.workflows;
 if(state.graph&&state.workflows.some(w=>w.id===state.graph?.id)){
  const current=await apiRequest<{workflow:SavedWorkflow}>("/api/workflows/"+state.graph.id);
  state.graph=current.workflow.graph||null;state.serverRevision=current.workflow.revision;
 }else if(state.workflows.length){
  const current=await apiRequest<{workflow:SavedWorkflow}>("/api/workflows/"+state.workflows[0].id);
  state.graph=current.workflow.graph||null;state.serverRevision=current.workflow.revision;
 }else{
  const graph=createEmptyWorkflow("","local-workflow");
  const created=await apiRequest<{workflow:SavedWorkflow}>("/api/workflows",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"Untitled workflow",graph})});
  state.graph=created.workflow.graph||graph;state.serverRevision=created.workflow.revision;
 }
 state.selectedNode=state.graph?.nodes[0]?.id||"";state.costEstimate=null;
 state.assets=[];state.timelines=[];
 if(state.graph?.projectId){
  try{const assetResponse=await apiRequest<{assets:WorkflowAsset[]}>("/api/assets?projectId="+encodeURIComponent(state.graph.projectId));state.assets=assetResponse.assets.filter(asset=>asset.projectId===state.graph?.projectId);}
  catch{state.assets=[];}
  try{const timelineResponse=await apiRequest<{timelines:WorkflowTimeline[]}>("/api/core-postgres/projects/"+encodeURIComponent(state.graph.projectId)+"/timelines");state.timelines=timelineResponse.timelines.filter(item=>item&&item.projectId===state.graph?.projectId&&typeof item.id==="string"&&typeof item.name==="string"&&Number.isSafeInteger(item.revision)&&item.revision>0);}
  catch{state.timelines=[];}
 }
 const runs=await apiRequest<{runs:WorkflowRunSummary[]}>("/api/workflows/"+state.graph!.id+"/runs");
 state.workflowRuns=normalizeWorkflowRunHistory(runs.runs);state.latestRunId=getLatestWorkflowRunId(state.workflowRuns);
 if(state.latestRunId)await loadRun();else{state.runStatus="";state.runNodes=[];}
 state.status="ready";state.message="";
}
let runPollTimer:ReturnType<typeof setTimeout>|null=null;
let runPollInFlight=false;
function workflowRunLabel(run:WorkflowRunSummary){
 const date=run.created_at?new Date(run.created_at):null;
 const when=date&&Number.isFinite(date.getTime())?date.toLocaleString():run.id.slice(0,8);
 return run.status+" · "+when+" · "+run.id.slice(0,8);
}
async function selectWorkflowRun(runId:string){
 if(!runId||!state.workflowRuns.some(run=>run.id===runId))return;
 if(runPollTimer!==null){clearTimeout(runPollTimer);runPollTimer=null;}
 state.latestRunId=runId;
 state.runStatus=state.workflowRuns.find(run=>run.id===runId)?.status||"loading";
 state.runNodes=[];state.message="Loading selected execution history…";paint();
 try{await loadRun();state.message="";}
 catch(error){state.message=error instanceof Error?error.message:"The selected workflow run could not be loaded.";}
 paint();
}
function shouldPollWorkflowRun(){
 if(!state.latestRunId)return false;
 if(["queued","running","awaiting_approval"].includes(state.runStatus))return true;
 return state.runStatus==="blocked"&&state.runNodes.some(node=>node.error?.code==="CLOUD_VIDEO_JOB_PENDING");
}
function scheduleWorkflowRunPoll(delayMs=5000){
 if(runPollTimer!==null){clearTimeout(runPollTimer);runPollTimer=null;}
 if(!shouldPollWorkflowRun())return;
 const delay=document.visibilityState==="hidden"?15000:Math.max(2000,Math.min(30000,delayMs));
 runPollTimer=setTimeout(async()=>{
  runPollTimer=null;
  if(!shouldPollWorkflowRun()||runPollInFlight)return;
  runPollInFlight=true;
  try{await loadRun();paint();}
  catch(error){state.message=error instanceof Error?"Workflow status refresh failed: "+error.message:"Workflow status refresh failed. The last known run state is still shown.";paint();}
  finally{runPollInFlight=false;scheduleWorkflowRunPoll();}
 },delay);
}
async function loadRun(){
 const runId=state.latestRunId;
 if(!runId){scheduleWorkflowRunPoll();return;}
 const response=await apiRequest<{run:{status:string;updatedAt?:string};nodes:WorkflowRunNode[]}>("/api/workflow-runs/"+runId);
 if(state.latestRunId!==runId)return;
 state.runStatus=response.run.status;state.runNodes=response.nodes;state.workflowRuns=state.workflowRuns.map(run=>run.id===runId?{...run,status:response.run.status,updated_at:response.run.updatedAt||run.updated_at}:run);if(state.message.startsWith("Workflow status refresh failed")||state.message.startsWith("Workflow status could not be refreshed"))state.message="";
 if(["completed","succeeded"].includes(response.run.status))void apiRequest("/api/customer-success/events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({eventType:"workflow_completed",eventKey:"workflow-run:"+runId})}).catch(()=>{});
 scheduleWorkflowRunPoll();
}

let workflowSelectionEpoch=0;
async function selectWorkflow(workflowId:string){
 const epoch=++workflowSelectionEpoch;
 if(runPollTimer!==null){clearTimeout(runPollTimer);runPollTimer=null;}
 state.latestRunId="";state.runStatus="";state.runNodes=[];state.workflowRuns=[];state.assets=[];state.costEstimate=null;state.plan="";
 state.status="loading";state.message="Loading selected workflow and its latest run…";paint();
 try{
  const response=await apiRequest<{workflow:SavedWorkflow}>("/api/workflows/"+encodeURIComponent(workflowId));
  if(epoch!==workflowSelectionEpoch)return;
  state.graph=response.workflow.graph||null;state.serverRevision=response.workflow.revision;
  state.selectedNode=state.graph?.nodes[0]?.id||"";
  const projectId=String(state.graph?.projectId||"");
  if(projectId){
   try{
    const assets=await apiRequest<{assets:WorkflowAsset[]}>("/api/assets?projectId="+encodeURIComponent(projectId));
    if(epoch!==workflowSelectionEpoch)return;
    state.assets=assets.assets.filter(asset=>asset.projectId===projectId);
   }catch{if(epoch===workflowSelectionEpoch)state.assets=[];}
  }
  const runs=await apiRequest<{runs:Array<{id:string;status:string}>}>("/api/workflows/"+encodeURIComponent(workflowId)+"/runs");
  if(epoch!==workflowSelectionEpoch)return;
  state.workflowRuns=normalizeWorkflowRunHistory(runs.runs);state.latestRunId=getLatestWorkflowRunId(state.workflowRuns);
  if(state.latestRunId)await loadRun();
  else{state.runStatus="";state.runNodes=[];}
  if(epoch!==workflowSelectionEpoch)return;
  state.status="ready";state.message="";
 }catch(error){
  if(epoch!==workflowSelectionEpoch)return;
  state.status=error instanceof Error&&error.message.includes("Sign in")?"auth":"offline";
  state.message=error instanceof Error?error.message:"The selected workflow could not be loaded.";
 }
 if(epoch===workflowSelectionEpoch)paint();
}
async function persist(){
 if(!state.graph)return;
 const result=await apiRequest<{revision:number}>("/api/workflows/"+state.graph.id,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({revision:state.serverRevision,name:state.graph.name||"Untitled workflow",graph:state.graph})});
 state.serverRevision=result.revision;state.graph={...state.graph,revision:result.revision};state.status="ready";state.message="Saved workflow revision "+result.revision+".";
}
async function createNew(){
 const graph=createEmptyWorkflow("","local-workflow");
 const created=await apiRequest<{workflow:SavedWorkflow}>("/api/workflows",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"Untitled workflow",graph})});
 state.graph=created.workflow.graph||graph;state.serverRevision=created.workflow.revision;state.workflows.unshift(created.workflow);state.selectedNode="";state.plan="";state.costEstimate=null;state.latestRunId="";state.runStatus="";state.runNodes=[];state.workflowRuns=[];state.message="New workflow created.";paint();
}
export async function initWorkflowWorkspace(){
 try{await refresh();}catch(error){state.status=error instanceof Error&&error.message.includes("Sign in")?"auth":"offline";state.message=error instanceof Error?error.message:"Workflow service unavailable.";}
 paint();
}
export async function refreshWorkflowWorkspace(message=""){
 try{await refresh();if(message)state.message=message;}
 catch(error){state.status=error instanceof Error&&error.message.includes("Sign in")?"auth":"offline";state.message=error instanceof Error?error.message:"Workflow service unavailable.";}
 paint();
}

function paint(){const root=document.querySelector<HTMLElement>("#workflow-workspace");if(root)root.outerHTML=renderWorkflowWorkspace();}
async function action(actionName:string,actionElement?:HTMLElement){
 if(actionName==="new"){await createNew();return;}
 if(actionName==="template-transcription"){
  if(!state.graph)return;
  if(state.graph.nodes.length&&!window.confirm("Replace the current workflow graph with the review-first Audio → Captions template? Save or duplicate your current workflow first if you need to keep it."))return;
  state.graph=createTranscriptionCaptionWorkflow({id:state.graph.id,projectId:state.graph.projectId||""});
  state.selectedNode="source-audio";state.plan="";state.costEstimate=null;state.latestRunId="";state.runStatus="";state.runNodes=[];state.workflowRuns=[];
  await persist();
  state.message="Template saved. Select the source-audio node, enter the private audio asset ID, configure the server-side speech gateway, then run and approve the transcription step.";
  paint();return;
 }
 if(actionName==="template-dubbing"){
  if(!state.graph)return;
  if(state.graph.nodes.length&&!window.confirm("Replace the current workflow graph with the multilingual dubbing template? Save or duplicate your current workflow first if you need to keep it."))return;
  state.graph=createMultilingualDubbingWorkflow({id:state.graph.id,projectId:state.graph.projectId||"",targetLanguages:["es","fr","de"]});
  state.selectedNode="source-video";state.plan="";state.costEstimate=null;state.latestRunId="";state.runStatus="";state.runNodes=[];state.workflowRuns=[];
  await persist();
  state.message="Multilingual dubbing template saved. Select the private source upload node, choose audio/video and enter its measured duration. Configure the first language, then approve the separately quoted language tasks.";
  paint();return;
 }
 if(actionName==="template-dubbing-regeneration"){
  if(!state.graph)return;
  if(state.graph.nodes.length&&!window.confirm("Replace the current workflow graph with the dubbing review/edit/regeneration template? Save or duplicate your current workflow first if you need to keep it."))return;
  state.graph=createDubbingTranscriptRegenerationWorkflow({id:state.graph.id,projectId:state.graph.projectId||""});
  state.selectedNode="select-dubbing-source";state.plan="";state.costEstimate=null;state.latestRunId="";state.runStatus="";state.runNodes=[];state.workflowRuns=[];
  await persist();
  state.message="Dubbing review template saved. Select the private source asset and measured duration, configure the existing ElevenLabs project/language IDs, review the transcript, edit a segment, then approve the separately quoted regeneration.";
  paint();return;
 }
 if(actionName==="template-localization"){
  if(!state.graph)return;
  if(state.graph.nodes.length&&!window.confirm("Replace the current workflow graph with the review-first Video → Localized Captions template? Save or duplicate your current workflow first if you need to keep it."))return;
  state.graph=createVideoCaptionLocalizationWorkflow({id:state.graph.id,projectId:state.graph.projectId||""});
  state.selectedNode="source-video";state.plan="";state.costEstimate=null;state.latestRunId="";state.runStatus="";state.runNodes=[];state.workflowRuns=[];
  await persist();
  state.message="Template saved. Select the source-video node and enter a private video asset ID. Configure the speech and translation gateways, review each approval step, and set the target language before running. The workflow creates a separate WebVTT caption asset; it does not alter the source video.";
  paint();return;
 }
 if(actionName==="refresh-run"){await loadRun();paint();return;}

 if(actionName==="cancel-cloud-video-job"){
  const jobId=String(actionElement?.dataset.wfJobId||"");
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)){
   state.message="The cloud job identifier is invalid; no cancellation request was sent.";paint();return;
  }
  if(!window.confirm("Cancel this cloud video job? If a provider task has already started, the worker will request cancellation and reconcile any actual charge."))return;
  state.message="Sending cancellation request to the cloud worker…";paint();
  try{
   const result=await apiRequest<{job:{id:string;status:string};providerCancellation:string;message:string}>("/api/video-generation-jobs/"+encodeURIComponent(jobId)+"/cancel",{method:"POST"});
   state.message=result.message||"Cancellation accepted. Provider cancellation and cost reconciliation remain the worker's responsibility.";
   await loadRun();
  }catch(error){
   state.message=error instanceof Error?error.message:"Cloud video cancellation could not be confirmed. Refresh the run before retrying.";
  }
  paint();return;
 }

 if(actionName==="approve"||actionName==="approve-video-quote"){
  if(!state.latestRunId)return;
  if(actionName==="approve-video-quote"){
   const quoteNode=state.runNodes.find(n=>n.status==="awaiting_approval"&&n.output?.videoQuote);
   const amount=Number(document.querySelector<HTMLInputElement>("#wf-approved-max-amount")?.value);
   const confirmed=document.querySelector<HTMLInputElement>("#wf-video-approve-confirm")?.checked===true;
   if(!quoteNode?.output?.videoQuote||!confirmed||!Number.isFinite(amount)||amount<quoteNode.output.videoQuote.estimatedAmount){
    state.message="Review the quote, enter a sufficient USD ceiling and explicitly confirm approval.";paint();return;
   }
   await apiRequest<{status:string}>("/api/workflow-runs/"+state.latestRunId+"/approve",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({confirmed:true,approvedMaxAmount:amount,approvalNote:"Approved in Video Studio against quote "+quoteNode.output.videoQuote.quoteId})});
  }else{
   await apiRequest<{status:string}>("/api/workflow-runs/"+state.latestRunId+"/approve",{method:"POST"});
  }
  await loadRun();window.dispatchEvent(new Event("ev:jobs-updated"));paint();return;
 }
 if(actionName==="add-to-timeline"){
  const nodeId=String(actionElement?.dataset.wfNodeId||"");
  const node=state.runNodes.find(item=>item.node_id===nodeId);
  const cloudAssetId=String(node?.output?.cloudAssetIds?.[0]||"");
  const projectId=String(state.graph?.projectId||"");
  if(!node||!cloudAssetId||!projectId){state.message="The completed workflow does not have a project-scoped private cloud video asset to hand off.";paint();return;}
  window.dispatchEvent(new CustomEvent("ev:workflow-video-ready",{detail:{
   projectId,cloudAssetId,durationSeconds:Number(node.output?.durationSeconds||5),
   workflowRunId:state.latestRunId,provider:String(node.output?.provider||"runway"),model:String(node.output?.model||"model-router")
  }}));
  state.message="Sending the verified generated video to the selected project's cloud timeline…";paint();return;
 }
 if(!state.graph)return;
 if(actionName==="estimate-cost"){
  const node=state.graph.nodes.find(item=>item.id===state.selectedNode)||state.graph.nodes.find(item=>item.kind==="video.generate");
  if(!node||node.kind!=="video.generate"){state.message="Select a video-generation node before estimating cost.";paint();return;}
  const config=node.config||{};
  try{
   state.costEstimate=await apiRequest<VideoCostEstimate>("/api/video-cost-estimate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({provider:String(config.provider||""),model:String(config.model||""),durationSeconds:Number(config.durationSeconds),resolution:String(config.resolution||"provider_default"),audioMode:String(config.audioMode||"provider_default"),referenceImageCount:Number(config.referenceImageCount??0)})});
   state.message=state.costEstimate.available?"Read-only estimate calculated. No provider request or charge was made.":state.costEstimate.reason||"A verified estimate is unavailable.";
  }catch(error){state.costEstimate={available:false,estimated:false,reason:error instanceof Error?error.message:"Cost estimation request failed."};state.message="Cost preflight could not be completed.";}
  paint();return;
 }
 if(actionName==="save"){await persist();paint();return;}
 if(actionName==="run"){await persist();const result=await apiRequest<{runId:string;status:string}>("/api/workflows/"+state.graph.id+"/run",{method:"POST"});state.latestRunId=result.runId;state.runStatus=result.status;state.workflowRuns=[{id:result.runId,status:result.status},...state.workflowRuns.filter(run=>run.id!==result.runId)].slice(0,50);await loadRun();window.dispatchEvent(new Event("ev:jobs-updated"));state.message="Workflow run queued. Paid provider nodes pause at human approval and require configured server-side credentials and remote opt-in.";paint();return;}
 if(actionName==="validate"||actionName==="plan"){
  const validation=validateWorkflow(state.graph),plan=planWorkflowExecution(state.graph,{kind:"all"});
  state.plan=validation.valid&&plan.valid
   ?"VALID · "+plan.executionOrder.length+" nodes\n\n"+plan.executionOrder.map((id,i)=>(i+1)+". "+(state.graph?.nodes.find(n=>n.id===id)?.label||id)).join("\n")+(plan.reusedNodeIds.length?"\n\nREUSED OUTPUTS\n"+plan.reusedNodeIds.join(", "):"")+(plan.runNodeIds.length?"\n\nPLANNED NODES\n"+plan.runNodeIds.join(", "):"")+(actionName==="plan"?"\n\nPlanning only · no provider calls":"")
   :"BLOCKED\n"+[...validation.issues,...plan.issues].map(issue=>issue.code+": "+issue.message).join("\n");
  paint();return;
 }
}
document.addEventListener("click",event=>{
 const target=event.target as HTMLElement;
 const actionButton=target.closest<HTMLElement>("[data-wf-action]");if(actionButton){
  void action(actionButton.dataset.wfAction||"",actionButton).catch(error=>{
   state.message=error instanceof Error?error.message:"The workflow action could not be completed. Refresh the workflow state before retrying.";
   paint();
  });
  return;
 }
 const add=target.closest<HTMLElement>("[data-wf-add]");if(add){addNode(add.dataset.wfAdd as keyof typeof palette);return;}
 const removeNode=target.closest<HTMLElement>("[data-wf-remove-node]");
 if(removeNode&&state.graph){const id=removeNode.dataset.wfRemoveNode||"";state.graph={...state.graph,revision:state.graph.revision+1,nodes:state.graph.nodes.filter(n=>n.id!==id),edges:state.graph.edges.filter(e=>e.sourceNodeId!==id&&e.targetNodeId!==id)};state.selectedNode="";state.plan="";state.costEstimate=null;void persist().then(paint).catch(error=>{state.message=error.message;paint();});return;}
 const removeEdge=target.closest<HTMLElement>("[data-wf-remove-edge]");
 if(removeEdge&&state.graph){const id=removeEdge.dataset.wfRemoveEdge||"";state.graph={...state.graph,revision:state.graph.revision+1,edges:state.graph.edges.filter(e=>e.id!==id)};state.costEstimate=null;void persist().then(paint).catch(error=>{state.message=error.message;paint();});return;}
 const node=target.closest<HTMLElement>("[data-wf-node]");
 if(node){state.selectedNode=node.dataset.wfNode||"";state.costEstimate=null;paint();}
});
document.addEventListener("submit",event=>{
 const form=event.target as HTMLFormElement;if(!state.graph)return;
 if(form.id==="wf-connect-form"){
  event.preventDefault();const data=new FormData(form),sourceNodeId=String(data.get("sourceNode")),sourcePortId=String(data.get("sourcePort")),targetNodeId=String(data.get("targetNode")),targetPortId=String(data.get("targetPort"));
  const edge:WorkflowEdge={id:crypto.randomUUID(),sourceNodeId,sourcePortId,targetNodeId,targetPortId};
  state.graph={...state.graph,revision:state.graph.revision+1,edges:[...state.graph.edges,edge]};state.plan="";state.costEstimate=null;void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="wf-config-form"){
  event.preventDefault();const data=new FormData(form),nodeId=String(data.get("nodeId")),node=state.graph.nodes.find(n=>n.id===nodeId);if(!node)return;
  try{const config=JSON.parse(String(data.get("config")||"{}"));if(!config||typeof config!=="object"||Array.isArray(config))throw new Error("Configuration must be a JSON object.");if(node.kind==="voice.translate"){const targetLanguage=String(data.get("targetLanguage")||"").trim();if(!targetLanguage)throw new Error("Choose a target language.");config.targetLanguage=targetLanguage;}if(node.kind==="video.replace-audio")config.sourceRightsConfirmed=data.get("sourceRightsConfirmed")==="on";if(node.kind==="upload"&&(state.graph.nodes.some(item=>item.kind==="voice.transcribe")||state.graph.nodes.some(item=>item.kind.startsWith("audio.dubbing.")))){
 const hasDubbing=state.graph.nodes.some(item=>item.kind.startsWith("audio.dubbing."));
 const sourceAssetId=String(data.get("sourceAssetId")||"").trim();
 if(!sourceAssetId)throw new Error("Choose a private source asset before saving this workflow.");
 if(hasDubbing){
  const source=state.assets.find(asset=>asset.id===sourceAssetId&&(!state.graph?.projectId||asset.projectId===state.graph.projectId)&&/^(audio|video)\//i.test(asset.mediaType));
  if(!source)throw new Error("Choose a private audio or video asset from the active project.");
  const durationSeconds=Number(data.get("sourceDurationSeconds"));
  if(!Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>10800)throw new Error("Measured source duration must be between 0.5 seconds and 3 hours.");
  config.assetId=sourceAssetId;config.metadata={...(config.metadata||{}),durationSeconds};
 }else config.assetId=sourceAssetId;
}if(node.kind==="quality-check"){const minimumWidth=Number(data.get("minimumWidth")||0),minimumHeight=Number(data.get("minimumHeight")||0),minimumDurationSeconds=Number(data.get("minimumDurationSeconds")||0),maximumDurationSeconds=Number(data.get("maximumDurationSeconds")||0),minimumFrameRate=Number(data.get("minimumFrameRate")||0),minimumAudioChannels=Number(data.get("minimumAudioChannels")||0),qualitySourceAssetId=String(data.get("qualitySourceAssetId")||"").trim();if(!Number.isInteger(minimumWidth)||minimumWidth<0||minimumWidth>16384||!Number.isInteger(minimumHeight)||minimumHeight<0||minimumHeight>16384)throw new Error("Quality gate dimensions must be whole pixels between 0 and 16384.");if(!Number.isFinite(minimumDurationSeconds)||minimumDurationSeconds<0||minimumDurationSeconds>21600||!Number.isFinite(maximumDurationSeconds)||maximumDurationSeconds<0||maximumDurationSeconds>21600||(minimumDurationSeconds>0&&maximumDurationSeconds>0&&maximumDurationSeconds<minimumDurationSeconds))throw new Error("Quality gate duration bounds must be between 0 and 21600 seconds, with maximum not below minimum.");if(!Number.isFinite(minimumFrameRate)||minimumFrameRate<0||minimumFrameRate>120||!Number.isInteger(minimumAudioChannels)||minimumAudioChannels<0||minimumAudioChannels>16)throw new Error("Quality gate frame rate or audio channel policy is outside the supported range.");const sourceAsset=state.assets.find(asset=>asset.id===qualitySourceAssetId&&asset.projectId===state.graph?.projectId&&(asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("audio/")));const hasConnectedMedia=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="media");if(qualitySourceAssetId&&!sourceAsset)throw new Error("Choose a private audio or video asset from the active project.");if(!qualitySourceAssetId&&!hasConnectedMedia)throw new Error("Select a private project media asset or connect an upstream node to the Media input.");if(qualitySourceAssetId)config.sourceAssetId=qualitySourceAssetId;else delete config.sourceAssetId;config.minimumWidth=minimumWidth;config.minimumHeight=minimumHeight;config.minimumDurationSeconds=minimumDurationSeconds;config.maximumDurationSeconds=maximumDurationSeconds;config.minimumFrameRate=minimumFrameRate;config.minimumAudioChannels=minimumAudioChannels;config.requireVideo=data.get("requireVideo")==="on";config.requireAudio=data.get("requireAudio")==="on";}if(node.kind==="timeline"){const timelineId=String(data.get("timelineId")||"").trim(),estimatedRenderSeconds=Number(data.get("timelineEstimatedRenderSeconds")||0);const timeline=state.timelines.find(item=>item.id===timelineId&&item.projectId===state.graph?.projectId&&Number.isSafeInteger(item.revision)&&item.revision>0);if(!timeline)throw new Error("Choose a saved timeline from the active project before configuring this render node.");if(!Number.isInteger(estimatedRenderSeconds)||estimatedRenderSeconds<1||estimatedRenderSeconds>21600)throw new Error("Enter a render-time budget estimate between 1 and 21600 seconds.");config.timelineId=timeline.id;config.timelineRevision=timeline.revision;config.estimatedRenderSeconds=estimatedRenderSeconds;}if(node.kind==="video.generate"){
 const provider=String(data.get("videoProvider")||"runway"),model=String(data.get("videoModel")||"model-router");
 const luma=provider==="luma",veo=provider==="google-veo",heygen=provider==="heygen",routerRunway=provider==="runway"&&model==="model-router",directRunway=provider==="runway"&&model!=="model-router",directVideoEdit=directRunway&&["seedance2_5","kling_4","kling_4_flash","gemini_omni_flash_1.2","aleph2"].includes(model);
 const supportedRunway=["model-router","gen4.5","seedance2_5","kling_4","kling_4_flash","kling3.0_standard","kling3.0_pro","kling3.0_4k","gemini_omni_flash_1.2","aleph2"];
 if(!(provider==="runway"&&supportedRunway.includes(model))&&!(luma&&model==="ray-3.2")&&!(veo&&["veo-3.1-generate-001","veo-3.1-fast-generate-001"].includes(model))&&!(heygen&&model==="avatar-iv"))throw new Error("Choose a supported provider/model pair.");
 const operation=luma||directRunway?String(data.get("videoOperation")||"generate"):routerRunway?String(data.get("videoOperation")||"text-to-video"):"generate";
 if(!(luma?["generate","edit","reframe"].includes(operation):directRunway?(operation==="generate"||directVideoEdit&&(operation==="video-to-video"||model==="seedance2_5"&&operation==="draft-enhancement")):routerRunway?["text-to-video","image-to-video","video-to-video"].includes(operation):operation==="generate"))throw new Error("Choose a supported operation for the selected Runway model.");
 const durationSeconds=Number(data.get("videoDuration")||5);
 const minDuration=veo?4:heygen?1:luma&&operation==="generate"?5:model==="seedance2_5"?4:model==="kling_4"||model==="kling_4_flash"||model==="gemini_omni_flash_1.2"||model.startsWith("kling3.0_")?3:2;
 const maxDuration=veo?8:heygen?300:luma?10:model==="seedance2_5"||model==="kling_4"?30:model==="kling_4_flash"?20:model==="gemini_omni_flash_1.2"?15:model.startsWith("kling3.0_")?15:model==="gen4.5"?10:30;
 if(!Number.isInteger(durationSeconds)||durationSeconds<minDuration||durationSeconds>maxDuration||
    luma&&operation==="generate"&&![5,10].includes(durationSeconds)||veo&&![4,6,8].includes(durationSeconds))throw new Error("Duration is outside the selected provider/model's supported range.");
 config.provider=provider;config.model=model;config.durationSeconds=durationSeconds;
 config.aspectRatio=String(data.get("videoAspectRatio")||(heygen?"auto":"16:9"));
 config.resolution=String(data.get("videoResolution")||(luma||veo?"720p":heygen?"1080p":model==="seedance2_5"?"1080p":model==="kling_4"||model==="kling_4_flash"||model==="gemini_omni_flash_1.2"?"720p":"provider_default"));
 config.rightsConfirmed=data.get("rightsConfirmed")==="on";
 if(luma||directRunway||routerRunway)config.operation=operation;else delete config.operation;
 if(veo){
  config.generateAudio=data.get("videoGenerateAudio")==="on";
  config.negativePrompt=String(data.get("videoNegativePrompt")||"").trim();
   const referenceImageAssetIds=data.getAll("veoReferenceImageAssetIds").map(value=>String(value).trim()).filter(Boolean);
   if(referenceImageAssetIds.length>3||new Set(referenceImageAssetIds).size!==referenceImageAssetIds.length||referenceImageAssetIds.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))throw new Error("Choose up to three unique private project image assets for Veo.");
   if(referenceImageAssetIds.length&&config.rightsConfirmed!==true)throw new Error("Confirm rights to use every Veo reference image before saving.");
   if(referenceImageAssetIds.length)config.referenceImageAssetIds=referenceImageAssetIds;else delete config.referenceImageAssetIds;
   config.personGeneration=String(data.get("videoPersonGeneration")||"allow_adult");
   if(!["allow_adult","disallow"].includes(config.personGeneration))throw new Error("Choose a supported Veo person-generation safety setting.");
  delete config.imageAssetId;delete config.voiceId;
 }else if(heygen){
  const imageAssetId=String(data.get("heygenImageAssetId")||"").trim();
  const voiceId=String(data.get("heygenVoiceId")||"").trim();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(imageAssetId))throw new Error("Choose a project-owned image asset for HeyGen Avatar IV.");
  if(!/^[A-Za-z0-9_-]{1,160}$/.test(voiceId))throw new Error("Enter a valid HeyGen voice ID; the server will verify its consent authorization.");
  config.imageAssetId=imageAssetId;config.voiceId=voiceId;
  delete config.generateAudio;delete config.negativePrompt;delete config.referenceImageAssetIds;delete config.personGeneration;
 }else{
  delete config.imageAssetId;delete config.voiceId;delete config.generateAudio;delete config.negativePrompt;delete config.referenceImageAssetIds;delete config.personGeneration;
 }
 if(operation==="draft-enhancement"){
  config.sourceDraftJobId=String(data.get("sourceDraftJobId")||"").trim();
  delete config.draftTaskId;
  if(!config.sourceDraftJobId)throw new Error("Enter the completed draft cloud job ID.");
  delete config.draft;delete config.draftTargetResolution;delete config.sourceVideoAssetId;delete config.startFrameAssetId;
 }else{delete config.sourceDraftJobId;delete config.draftTaskId;}
 const sourceVideoAssetId=String(data.get("sourceVideoAssetPicker")||data.get("sourceVideoAssetId")||"").trim();
 const startFrameAssetId=String(data.get("startFrameAssetPicker")||data.get("startFrameAssetId")||"").trim(),endFrameAssetId=String(data.get("endFrameAssetId")||"").trim();
 const pickedKeyframeIds=data.getAll("keyframeAssetPicker").map(value=>String(value).trim()).filter(Boolean);
 const assetText=(pickedKeyframeIds.length?pickedKeyframeIds.join(","):String(data.get("keyframeAssetIds")||"").trim()),indexText=String(data.get("keyframeIndexes")||"").trim();
 if(luma){
  if(operation==="generate"){
   if(sourceVideoAssetId)throw new Error("Clear the source-video asset ID when generating a new video.");
   if(durationSeconds===10&&(startFrameAssetId||endFrameAssetId))throw new Error("Luma 10-second clips require multi-keyframe mode rather than single first/last anchors.");
   if(startFrameAssetId)config.startFrameAssetId=startFrameAssetId;else delete config.startFrameAssetId;
   if(endFrameAssetId)config.endFrameAssetId=endFrameAssetId;else delete config.endFrameAssetId;
   if((startFrameAssetId||endFrameAssetId)&&config.rightsConfirmed!==true)throw new Error("Confirm source-media rights before saving first/last frame anchors.");
   if(assetText||indexText){
    if(startFrameAssetId||endFrameAssetId)throw new Error("Use either first/last anchors or multi-keyframe mode, not both.");
    const assetIds=assetText.split(",").map(value=>value.trim()).filter(Boolean);
    const indexes=indexText.split(",").map(value=>value.trim()).filter(Boolean).map(Number);
    if(assetIds.length<1||assetIds.length>64||new Set(assetIds).size!==assetIds.length||indexes.length!==assetIds.length||indexes.some(value=>!Number.isSafeInteger(value)))throw new Error("Enter 1–64 unique private asset IDs and the same number of integer frame indexes.");
    let previous=-1;
    for(const index of indexes){if(index<0||index>durationSeconds*24||index<=previous)throw new Error("Frame indexes must be strictly increasing and within the selected clip duration.");previous=index;}
    if(config.rightsConfirmed!==true)throw new Error("Confirm source-media rights before saving multi-keyframe inputs.");
    config.keyframeAssetIds=assetIds;config.keyframeIndexes=indexes;
   }else{delete config.keyframeAssetIds;delete config.keyframeIndexes;}
   delete config.sourceVideoAssetId;delete config.sourcePosition;delete config.editStrength;
  }else{
   if(!sourceVideoAssetId)throw new Error("Edit and Reframe require a private source-video asset ID from this project.");
   if(config.rightsConfirmed!==true)throw new Error("Confirm source-media rights before saving an Edit or Reframe operation.");
   if(startFrameAssetId||endFrameAssetId||assetText||indexText)throw new Error("Source-video Edit/Reframe cannot be combined with generation frame anchors.");
   if(operation==="edit"&&![5,10].includes(durationSeconds))throw new Error("Luma Edit quotes currently support the published 5- or 10-second pricing tiers.");
   if(operation==="reframe"&&config.resolution==="1080p")throw new Error("Luma 1080p Reframe is not enabled until provider account capability is verified.");
   config.sourceVideoAssetId=sourceVideoAssetId;
   delete config.startFrameAssetId;delete config.endFrameAssetId;delete config.keyframeAssetIds;delete config.keyframeIndexes;
   if(operation==="edit"){config.editStrength=String(data.get("editStrength")||"flex_2");delete config.sourcePosition;}
   else{
    delete config.editStrength;
    const sourcePosition={x_norm:Number(data.get("sourcePositionX")||0),y_norm:Number(data.get("sourcePositionY")||0),w_norm:Number(data.get("sourcePositionW")||1),h_norm:Number(data.get("sourcePositionH")||1)};
    if(!Number.isFinite(sourcePosition.x_norm)||sourcePosition.x_norm< -2||sourcePosition.x_norm>2||!Number.isFinite(sourcePosition.y_norm)||sourcePosition.y_norm< -2||sourcePosition.y_norm>2||!Number.isFinite(sourcePosition.w_norm)||sourcePosition.w_norm<=0||sourcePosition.w_norm>2||!Number.isFinite(sourcePosition.h_norm)||sourcePosition.h_norm<=0||sourcePosition.h_norm>2)throw new Error("Reframe crop coordinates must be normalized and within the supported bounds.");
    config.sourcePosition=sourcePosition;
   }
  }
 }else if(directRunway){
  if(operation==="video-to-video"){
   if(!sourceVideoAssetId)throw new Error("Choose a private source-video asset from this project.");
   if(config.rightsConfirmed!==true)throw new Error("Confirm rights to use the source video before saving this operation.");
   if(startFrameAssetId||endFrameAssetId||assetText||indexText)throw new Error("Source-video transformations cannot be combined with first/last frame or keyframe inputs.");
   config.sourceVideoAssetId=sourceVideoAssetId;
   if(["seedance2_5","gemini_omni_flash_1.2"].includes(model)){
    config.mode=String(data.get("videoMode")||"reference");
    if(config.mode==="edit")config.duration="auto";
    else if(config.mode==="extend")config.duration=durationSeconds;
    else delete config.duration;
   }else delete config.mode;
   delete config.startFrameAssetId;delete config.endFrameAssetId;delete config.keyframeAssetIds;delete config.keyframeIndexes;
  }else{
   if(sourceVideoAssetId)throw new Error("Clear the source-video asset when generating from text or a first frame.");
   if(startFrameAssetId&&config.rightsConfirmed!==true)throw new Error("Confirm rights to use the first-frame image before saving.");
   if(startFrameAssetId)config.startFrameAssetId=startFrameAssetId;else delete config.startFrameAssetId;
   delete config.sourceVideoAssetId;delete config.endFrameAssetId;delete config.keyframeAssetIds;delete config.keyframeIndexes;
  }
  if(model==="seedance2_5"&&data.get("videoDraft")==="on"){
   if(config.resolution!=="1080p")throw new Error("Seedance draft previews enhance to 1080p. Select 1080p for draft mode; use a separate full generation for 4K.");
   config.draft=true;
   config.draftTargetResolution="1080p";
   config.resolution="480p";
  }else{delete config.draft;delete config.draftTargetResolution;}
  delete config.editStrength;delete config.sourcePosition;
 }else if(routerRunway){
  if(operation==="image-to-video"){
   if(sourceVideoAssetId)throw new Error("Clear the source-video asset when generating from a first frame.");
   if(!startFrameAssetId)throw new Error("Choose a private first-frame image from this project.");
   if(config.rightsConfirmed!==true)throw new Error("Confirm rights to use the first-frame image before saving.");
   config.startFrameAssetId=startFrameAssetId;delete config.sourceVideoAssetId;
  }else if(operation==="video-to-video"){
   config.sourceVideoAssetId=validateRunwayRouterVideoSourceInput({
    sourceVideoAssetId,rightsConfirmed:config.rightsConfirmed===true,startFrameAssetId,endFrameAssetId,
    referenceImageAssetIds:assetText.split(",").map(value=>value.trim()).filter(Boolean),
    keyframeIndexes:indexText.split(",").map(value=>value.trim()).filter(Boolean)
   });
   delete config.startFrameAssetId;
  }else if(operation==="text-to-video"){
   if(sourceVideoAssetId||startFrameAssetId||endFrameAssetId||assetText||indexText)throw new Error("Clear source and reference assets when generating from text.");
   delete config.sourceVideoAssetId;delete config.startFrameAssetId;
  }
  delete config.endFrameAssetId;delete config.keyframeAssetIds;delete config.keyframeIndexes;delete config.draft;delete config.draftTargetResolution;
 }else{
  if(sourceVideoAssetId||startFrameAssetId||endFrameAssetId||assetText||indexText)throw new Error("This provider/model does not accept these source asset roles.");
  delete config.sourceVideoAssetId;delete config.startFrameAssetId;delete config.endFrameAssetId;delete config.keyframeAssetIds;delete config.keyframeIndexes;delete config.draft;delete config.draftTargetResolution;
 }
 }else if(node.kind==="video.translate"){
  const sourceAssetId=String(data.get("translationSourceAssetId")||"").trim();
  const source=state.assets.find(asset=>asset.id===sourceAssetId&&asset.mediaType.toLowerCase().startsWith("video/"));
  if(!source)throw new Error("Choose a private video asset from the active project.");
  const sourceDurationSeconds=Number(data.get("translationSourceDuration"));
  if(!Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<2||sourceDurationSeconds>18000)throw new Error("Source duration must be between 2 seconds and 5 hours; the server will verify the measured media duration.");
  const targetLanguages=String(data.get("translationTargetLanguages")||"").split(",").map(value=>value.trim()).filter(Boolean);
  if(targetLanguages.length<1||targetLanguages.length>12||targetLanguages.some(value=>!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value))||new Set(targetLanguages.map(value=>value.toLowerCase())).size!==targetLanguages.length)throw new Error("Enter 1–12 unique language codes such as es, fr-FR or sw.");
  const inputLanguage=String(data.get("translationInputLanguage")||"").trim();
  if(inputLanguage&&!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(inputLanguage))throw new Error("Enter a valid source language code, such as en or en-US.");
  const mode=String(data.get("translationMode")||"speed");
  if(!["speed","precision"].includes(mode))throw new Error("Choose a supported translation mode.");
  config.provider="heygen";config.model="video-translation";config.sourceAssetId=sourceAssetId;
  config.sourceDurationSeconds=sourceDurationSeconds;config.targetLanguages=targetLanguages;config.inputLanguage=inputLanguage||null;config.mode=mode;
  config.title=String(data.get("translationTitle")||"").trim().slice(0,160)||null;
  config.brandGlossaryId=String(data.get("translationBrandGlossaryId")||"").trim().slice(0,160)||null;
  config.translateAudioOnly=data.get("translationAudioOnly")==="on";
  config.enableDynamicDuration=data.get("translationDynamicDuration")==="on";
  config.removeBackgroundMusic=data.get("translationRemoveMusic")==="on";
  config.enhanceSpeech=data.get("translationEnhanceSpeech")==="on";
  config.keepSameFormat=data.get("translationKeepFormat")==="on";
 }else if(node.kind==="audio.speech.generate"){
  const text=String(data.get("speechText")||"").trim(),voiceId=String(data.get("speechVoiceId")||"").trim();
  const modelId=String(data.get("speechModel")||"eleven_multilingual_v2"),outputFormat=String(data.get("speechOutputFormat")||"mp3_44100_128");
  if(!text||text.length>10000)throw new Error("Speech text must contain 1–10,000 characters.");
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(voiceId))throw new Error("Enter a valid authorized ElevenLabs voice ID.");
  if(!["eleven_multilingual_v2","eleven_turbo_v2_5","eleven_flash_v2_5"].includes(modelId))throw new Error("Choose an enabled ElevenLabs speech model.");
  if(!["mp3_22050_32","mp3_44100_128","mp3_44100_192"].includes(outputFormat))throw new Error("Choose a supported MP3 output format.");
  const settings:Record<string,unknown>={};
  for(const [field,key] of [["speechStability","stability"],["speechSimilarity","similarity_boost"],["speechStyle","style"]] as const){
   const raw=String(data.get(field)||"").trim();if(raw!==""){const value=Number(raw);if(!Number.isFinite(value)||value<0||value>1)throw new Error("Voice settings must be between 0 and 1.");settings[key]=value;}
  }
  settings.use_speaker_boost=data.get("speechSpeakerBoost")==="on";
  config.text=text;config.voiceId=voiceId;config.modelId=modelId;config.outputFormat=outputFormat;config.settings=settings;
 }else if(node.kind==="audio.sound_effect.generate"){
  const prompt=String(data.get("sfxPrompt")||"").trim(),durationSeconds=Number(data.get("sfxDuration")),promptInfluence=Number(data.get("sfxInfluence")??0.3),loop=data.get("sfxLoop")==="on",outputFormat=String(data.get("sfxOutputFormat")||"mp3_44100_128");
  if(!prompt||prompt.length>2000)throw new Error("Sound-effect prompt must contain 1–2,000 characters.");
  if(!Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>30)throw new Error("Sound-effect duration must be between 0.5 and 30 seconds.");
  if(!Number.isFinite(promptInfluence)||promptInfluence<0||promptInfluence>1)throw new Error("Prompt influence must be between 0 and 1.");
  config.prompt=prompt;config.durationSeconds=durationSeconds;config.promptInfluence=promptInfluence;config.loop=loop;config.outputFormat=outputFormat;config.modelId="eleven_text_to_sound_v3";
 }else if(node.kind==="audio.dubbing.create"){
  const sourceConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="sourceAssetId");
  const durationConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="sourceDurationSeconds");
  const sourceAssetId=String(data.get("dubbingSourceAssetId")||"").trim();
  if(!sourceConnected){
   const source=state.assets.find(asset=>asset.id===sourceAssetId&&/^(audio|video)\//i.test(asset.mediaType));
   if(!source)throw new Error("Choose a private audio or video asset from the active project.");
   config.sourceAssetId=sourceAssetId;
  }else delete config.sourceAssetId;
  const targetLanguage=String(data.get("dubbingTargetLanguage")||"").trim(),sourceLanguage=String(data.get("dubbingSourceLanguage")||"").trim();
  const languagePattern=/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
  if(!languagePattern.test(targetLanguage)||sourceLanguage&&!languagePattern.test(sourceLanguage))throw new Error("Enter valid BCP-47 language codes such as es or en-US.");
  config.targetLanguage=targetLanguage;config.sourceLanguage=sourceLanguage||null;config.modelId="dubbing_v2";
  if(!durationConnected){
   const sourceDurationSeconds=Number(data.get("dubbingSourceDuration"));
   if(!Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<0.5||sourceDurationSeconds>10800)throw new Error("Source duration must be between 0.5 seconds and 3 hours; the server verifies the actual media duration.");
   config.sourceDurationSeconds=sourceDurationSeconds;
  }else delete config.sourceDurationSeconds;
 }else if(node.kind==="audio.dubbing.add_language"){
  const targetLanguage=String(data.get("dubbingTargetLanguage")||"").trim();
  if(!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(targetLanguage))throw new Error("Enter a valid target language code such as fr or sw-UG.");
  config.targetLanguage=targetLanguage;config.modelId="dubbing_v2";
  const projectConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerProjectId");
  const languageConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerLanguageId");
  const sourceConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="sourceAssetId");
  const durationConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="sourceDurationSeconds");
  const providerProjectId=String(data.get("dubbingProviderProjectId")||"").trim(),providerLanguageId=String(data.get("dubbingProviderLanguageId")||"").trim();
  if(!projectConnected&&!/^proj_[A-Za-z0-9_-]{8,120}$/.test(providerProjectId))throw new Error("Connect or enter a verified ElevenLabs project ID.");
  if(!languageConnected&&!/^lang_[A-Za-z0-9_-]{8,120}$/.test(providerLanguageId))throw new Error("Connect or enter a verified ElevenLabs anchor-language ID.");
  if(projectConnected)delete config.providerProjectId;else config.providerProjectId=providerProjectId;
  if(languageConnected)delete config.providerLanguageId;else config.providerLanguageId=providerLanguageId;
  if(!sourceConnected){const sourceAssetId=String(data.get("dubbingSourceAssetId")||"").trim();if(!state.assets.some(asset=>asset.id===sourceAssetId&&/^(audio|video)\//i.test(asset.mediaType)))throw new Error("Choose a private source asset.");config.sourceAssetId=sourceAssetId;}else delete config.sourceAssetId;
  if(!durationConnected){const duration=Number(data.get("dubbingSourceDuration"));if(!Number.isFinite(duration)||duration<0.5||duration>10800)throw new Error("Enter a verified source duration.");config.sourceDurationSeconds=duration;}else delete config.sourceDurationSeconds;
 }else if(node.kind==="audio.dubbing.get_transcript"||node.kind==="audio.dubbing.get_language_transcript"){
  const projectConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerProjectId");
  const languageConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerLanguageId");
  const providerProjectId=String(data.get("dubbingProviderProjectId")||"").trim();
  const providerLanguageId=String(data.get("dubbingProviderLanguageId")||"").trim();
  if(!projectConnected&&!/^proj_[A-Za-z0-9_-]{8,120}$/.test(providerProjectId))throw new Error("Connect or enter a verified ElevenLabs project ID.");
  if(!languageConnected&&!/^lang_[A-Za-z0-9_-]{8,120}$/.test(providerLanguageId))throw new Error("Connect or enter a verified ElevenLabs language ID.");
  if(projectConnected)delete config.providerProjectId;else config.providerProjectId=providerProjectId;
  if(languageConnected)delete config.providerLanguageId;else config.providerLanguageId=providerLanguageId;
 }else if(node.kind==="audio.dubbing.update_translation"){
  const segmentId=String(data.get("dubbingSegmentId")||"").trim();
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(segmentId))throw new Error("Enter a valid transcript segment ID.");
  config.segmentId=segmentId;
  config.translation=data.get("dubbingClearTranslation")==="on"?null:String(data.get("dubbingTranslation")||"").trim();
  if(config.translation!==null&&!config.translation)throw new Error("Enter a replacement translation or choose Clear this translation.");
  const projectConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerProjectId");
  const languageConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerLanguageId");
  const providerProjectId=String(data.get("dubbingProviderProjectId")||"").trim(),providerLanguageId=String(data.get("dubbingProviderLanguageId")||"").trim();
  if(!projectConnected&&!/^proj_[A-Za-z0-9_-]{8,120}$/.test(providerProjectId))throw new Error("Connect or enter a verified ElevenLabs project ID.");
  if(!languageConnected&&!/^lang_[A-Za-z0-9_-]{8,120}$/.test(providerLanguageId))throw new Error("Connect or enter a verified ElevenLabs language ID.");
  if(projectConnected)delete config.providerProjectId;else config.providerProjectId=providerProjectId;
  if(languageConnected)delete config.providerLanguageId;else config.providerLanguageId=providerLanguageId;
 }else if(node.kind==="audio.dubbing.regenerate_language"){
  config.modelId="dubbing_v2";config.estimate=config.estimate||{};
  const projectConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerProjectId");
  const languageConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="providerLanguageId");
  const sourceConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="sourceAssetId");
  const durationConnected=state.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetPortId==="sourceDurationSeconds");
  const providerProjectId=String(data.get("dubbingProviderProjectId")||"").trim(),providerLanguageId=String(data.get("dubbingProviderLanguageId")||"").trim();
  if(!projectConnected&&!/^proj_[A-Za-z0-9_-]{8,120}$/.test(providerProjectId))throw new Error("Connect or enter a verified ElevenLabs project ID.");
  if(!languageConnected&&!/^lang_[A-Za-z0-9_-]{8,120}$/.test(providerLanguageId))throw new Error("Connect or enter a verified ElevenLabs language ID.");
  if(projectConnected)delete config.providerProjectId;else config.providerProjectId=providerProjectId;
  if(languageConnected)delete config.providerLanguageId;else config.providerLanguageId=providerLanguageId;
  if(!sourceConnected){const sourceAssetId=String(data.get("dubbingSourceAssetId")||"").trim();if(!state.assets.some(asset=>asset.id===sourceAssetId&&/^(audio|video)\//i.test(asset.mediaType)))throw new Error("Choose a private source asset.");config.sourceAssetId=sourceAssetId;}else delete config.sourceAssetId;
  if(!durationConnected){const duration=Number(data.get("dubbingSourceDuration"));if(!Number.isFinite(duration)||duration<0.5||duration>10800)throw new Error("Enter a verified source duration.");config.sourceDurationSeconds=duration;}else delete config.sourceDurationSeconds;
 }
 node.label=String(data.get("label")||node.label).trim().slice(0,120);node.config=config;state.costEstimate=null;state.graph={...state.graph,revision:state.graph.revision+1};state.plan="";void persist().then(paint).catch(error=>{state.message=error.message;paint();});}
  catch(error){alert(error instanceof Error?error.message:String(error));}
 }
});
document.addEventListener("change",event=>{
 const target=event.target as HTMLSelectElement;if(!state.graph)return;
 if(target.name==="sourceVideoAssetPicker"||target.name==="startFrameAssetPicker"){
  const form=target.closest<HTMLFormElement>("#wf-config-form");
  const manualName=target.name==="sourceVideoAssetPicker"?"sourceVideoAssetId":"startFrameAssetId";
  const manual=form?.querySelector<HTMLInputElement>('[name="'+manualName+'"]');
  if(manual)manual.value="";
 }
 if(target.id==="wf-select"){void selectWorkflow(target.value);}
 if(target.id==="wf-run-select"){void selectWorkflowRun(target.value);}
 if(target.name==="videoProvider"||target.name==="videoOperation"||target.name==="videoModel"||target.name==="videoMode"){
  const form=target.closest<HTMLFormElement>("#wf-config-form");
  const provider=form?.querySelector<HTMLSelectElement>('[name="videoProvider"]')?.value||"runway";
  const operationSelect=form?.querySelector<HTMLSelectElement>('[name="videoOperation"]');
  const model=form?.querySelector<HTMLSelectElement>('[name="videoModel"]');
  const resolution=form?.querySelector<HTMLSelectElement>('[name="videoResolution"]');
  const aspectRatio=form?.querySelector<HTMLSelectElement>('[name="videoAspectRatio"]');
  const videoMode=form?.querySelector<HTMLSelectElement>('[name="videoMode"]');
  const duration=form?.querySelector<HTMLInputElement>('[name="videoDuration"]');
  if(target.name==="videoProvider"){
   const options=getVideoWorkflowModelOptions(provider);
   if(model){model.innerHTML=options.map(value=>'<option value="'+value.id+'" '+(value.disabled?"disabled":"")+'>'+value.label+'</option>').join("");
    model.value=provider==="luma"?"ray-3.2":provider==="google-veo"?"veo-3.1-generate-001":provider==="heygen"?"avatar-iv":provider==="google"?"gemini-omni-1.1-flash":"model-router";}
   if(operationSelect)operationSelect.value=provider==="runway"?"text-to-video":"generate";
  }
  const modelValue=model?.value||"model-router";
  const luma=provider==="luma",veo=provider==="google-veo",heygen=provider==="heygen",routerRunway=provider==="runway"&&modelValue==="model-router",directRunway=provider==="runway"&&modelValue!=="model-router",modelBlocked=provider==="runway"&&isVideoWorkflowModelReleaseBlocked(modelValue);
  const operation=luma||directRunway?(operationSelect?.value||"generate"):routerRunway?(operationSelect?.value||"text-to-video"):"generate";
  const supportsVideoMode=["seedance2_5","gemini_omni_flash_1.2"].includes(modelValue);
  if(videoMode)videoMode.disabled=!supportsVideoMode||(operationSelect?.value||"generate")!=="video-to-video";
  const operationValues=modelBlocked?[{id:"generate",label:"Generate new video"}]:getVideoWorkflowOperationOptions(provider,modelValue);
  const directVideoEdit=directRunway&&operationValues.some(value=>value.id==="video-to-video");
  if(operationSelect){
   const selected=operationValues.some(({id})=>id===operation)?operation:routerRunway?"text-to-video":"generate";
   operationSelect.innerHTML=operationValues.map(({id,label})=>'<option value="'+id+'" '+(id===selected?"selected":"")+'>'+label+'</option>').join("");
   operationSelect.disabled=!(luma||directRunway||routerRunway);
  }
  const activeOperation=operationValues.some(({id})=>id===operation)?operation:routerRunway?"text-to-video":"generate";
  const draftPanel=form?.querySelector<HTMLElement>("[data-wf-draft-enhancement]");
  if(draftPanel){draftPanel.hidden=activeOperation!=="draft-enhancement";const draftInput=draftPanel.querySelector<HTMLInputElement>('[name="sourceDraftJobId"]');if(draftInput)draftInput.disabled=activeOperation!=="draft-enhancement";}
  if(videoMode)videoMode.disabled=!supportsVideoMode||activeOperation!=="video-to-video";
  const sourceVideoEnabled=luma&&activeOperation!=="generate"||directVideoEdit&&activeOperation==="video-to-video"||routerRunway&&activeOperation==="video-to-video";
  const startFrameEnabled=luma&&activeOperation==="generate"||directRunway&&activeOperation==="generate"||routerRunway&&activeOperation==="image-to-video";
  if(!sourceVideoEnabled){
   const picker=form?.querySelector<HTMLSelectElement>('[name="sourceVideoAssetPicker"]');if(picker)picker.value="";
   const manual=form?.querySelector<HTMLInputElement>('[name="sourceVideoAssetId"]');if(manual)manual.value="";
  }
  if(!startFrameEnabled){
   const picker=form?.querySelector<HTMLSelectElement>('[name="startFrameAssetPicker"]');if(picker)picker.value="";
   const manual=form?.querySelector<HTMLInputElement>('[name="startFrameAssetId"]');if(manual)manual.value="";
  }
  for(const name of ["sourceVideoAssetPicker","sourceVideoAssetId"]) {const input=form?.querySelector<HTMLElement>('[name="'+name+'"]') as HTMLInputElement|HTMLSelectElement|null;if(input)input.disabled=!sourceVideoEnabled;}
  for(const name of ["editStrength"]) {const input=form?.querySelector<HTMLSelectElement>('[name="'+name+'"]');if(input)input.disabled=!luma||activeOperation!=="edit";}
  for(const name of ["sourcePositionX","sourcePositionY","sourcePositionW","sourcePositionH"]) {const input=form?.querySelector<HTMLInputElement>('[name="'+name+'"]');if(input)input.disabled=!luma||activeOperation!=="reframe";}
  for(const name of ["startFrameAssetPicker","startFrameAssetId"]) {const input=form?.querySelector<HTMLElement>('[name="'+name+'"]') as HTMLInputElement|HTMLSelectElement|null;if(input)input.disabled=!startFrameEnabled;}
  for(const name of ["endFrameAssetId","keyframeAssetPicker","keyframeAssetIds","keyframeIndexes"]) {const input=form?.querySelector<HTMLElement>('[name="'+name+'"]') as HTMLInputElement|HTMLSelectElement|null;if(input)input.disabled=!luma||activeOperation!=="generate";}
  const draft=form?.querySelector<HTMLInputElement>('[name="videoDraft"]');if(draft)draft.disabled=!(provider==="runway"&&modelValue==="seedance2_5");
  const values=luma?(activeOperation==="reframe"?["360p","540p","720p"]:["360p","540p","720p","1080p"]):
   veo||heygen?["720p","1080p"]:modelValue==="model-router"?["provider_default"]:modelValue==="seedance2_5"?["480p","720p","1080p","4k"]:modelValue==="kling_4"?["720p","1080p"]:
   modelValue==="kling_4_flash"?["720p"]:modelValue==="gemini_omni_flash_1.2"?["360p","720p","1080p","4k"]:modelValue.startsWith("kling3.0_")?["provider_default"]:
   modelValue==="gen4.5"?["provider_default","720p","1080p","4k"]:["provider_default","480p","720p","1080p"];
  const activeMode=videoMode?.value||"reference";
  const geminiSourceMode=modelValue==="gemini_omni_flash_1.2"&&activeOperation==="video-to-video";
  if(resolution)resolution.disabled=false;
  if(aspectRatio)aspectRatio.disabled=geminiSourceMode&&activeMode!=="reference";
  if(duration)duration.disabled=geminiSourceMode&&activeMode==="edit";
  if(duration){
   const min=veo?4:heygen?1:luma&&activeOperation==="generate"?5:modelValue==="seedance2_5"?4:modelValue==="kling_4"||modelValue.startsWith("kling3.0_")?3:2;
   const max=veo?8:heygen?300:luma?10:modelValue==="seedance2_5"||modelValue==="kling_4"?30:modelValue.startsWith("kling3.0_")?15:modelValue==="gen4.5"?10:30;
   duration.min=String(min);duration.max=String(max);duration.step=veo?"2":"1";
   const current=Number(duration.value);
   if(!Number.isInteger(current)||current<min||current>max||(veo&&![4,6,8].includes(current)))duration.value=String(veo?8:heygen?12:5);
  }
  if(aspectRatio){
   const previous=aspectRatio.value;
   const ratios=[...(heygen?["auto"]:[]),"16:9","9:16","1:1","4:3","3:4","21:9"];
   const selected=ratios.includes(previous)?previous:(heygen?"auto":"16:9");
   aspectRatio.innerHTML=ratios.map(value=>'<option value="'+value+'" '+(value===selected?"selected":"")+'>'+value+'</option>').join("");
  }
  const heygenImage=form?.querySelector<HTMLSelectElement>('[name="heygenImageAssetId"]');if(heygenImage)heygenImage.disabled=!heygen;
  const heygenVoice=form?.querySelector<HTMLInputElement>('[name="heygenVoiceId"]');if(heygenVoice)heygenVoice.disabled=!heygen;
  const veoNegative=form?.querySelector<HTMLInputElement>('[name="videoNegativePrompt"]');if(veoNegative)veoNegative.disabled=!veo;
  const veoAudio=form?.querySelector<HTMLInputElement>('[name="videoGenerateAudio"]');if(veoAudio)veoAudio.disabled=!veo;
   const veoReferences=form?.querySelector<HTMLSelectElement>('[name="veoReferenceImageAssetIds"]');if(veoReferences)veoReferences.disabled=!veo;
   const veoPersonGeneration=form?.querySelector<HTMLSelectElement>('[name="videoPersonGeneration"]');if(veoPersonGeneration)veoPersonGeneration.disabled=!veo;
  if(resolution){
   const previous=resolution.value;
   const fallback=luma?"720p":veo?"720p":heygen?"1080p":modelValue==="seedance2_5"?"1080p":modelValue==="kling_4"||modelValue==="kling_4_flash"||modelValue==="gemini_omni_flash_1.2"?"720p":"provider_default";
   const selected=values.includes(previous)&&!(activeOperation==="reframe"&&previous==="1080p")?previous:fallback;
   resolution.innerHTML=values.map(value=>'<option value="'+value+'" '+(value===selected?"selected":"")+'>'+value+'</option>').join("");
  }
  if(duration){
   const min=luma&&activeOperation==="generate"?5:modelValue==="seedance2_5"?4:modelValue==="kling_4"||modelValue==="kling_4_flash"||modelValue.startsWith("kling3.0_")?3:2;
   const max=luma?10:modelValue==="seedance2_5"||modelValue==="kling_4"?30:modelValue==="kling_4_flash"?20:modelValue==="gemini_omni_flash_1.2"?15:modelValue.startsWith("kling3.0_")?15:modelValue==="gen4.5"?10:30;
   duration.min=String(min);duration.max=String(max);duration.step="1";
   if(Number(duration.value)<min)duration.value=String(min);
   else if(Number(duration.value)>max)duration.value=String(max);
  }
 }
 if(target.name==="videoDraft"){
  const form=target.closest<HTMLFormElement>("#wf-config-form");
  const resolution=form?.querySelector<HTMLSelectElement>('[name="videoResolution"]');
  const draft=form?.querySelector<HTMLInputElement>('[name="videoDraft"]');
  const selectedNode=state.graph.nodes.find(node=>node.id===state.selectedNode);
  const targetResolution=String(selectedNode?.config.draftTargetResolution||"1080p");
  if(resolution&&resolution.value==="480p")resolution.value=targetResolution;
  if(draft?.checked&&resolution&&resolution.value==="provider_default")resolution.value="1080p";
 }
 if(target.name==="sourceNode"||target.name==="targetNode"){const form=target.closest("form");if(!form)return;const source=form.querySelector<HTMLSelectElement>('[name="sourceNode"]'),targetNode=form.querySelector<HTMLSelectElement>('[name="targetNode"]');const sourceNode=state.graph.nodes.find(n=>n.id===source?.value),dest=state.graph.nodes.find(n=>n.id===targetNode?.value);const sourcePort=form.querySelector<HTMLSelectElement>('[name="sourcePort"]'),targetPort=form.querySelector<HTMLSelectElement>('[name="targetPort"]');if(sourcePort)sourcePort.innerHTML=portOptions(sourceNode,"outputs");if(targetPort)targetPort.innerHTML=portOptions(dest,"inputs");}
});
document.addEventListener("dragstart",event=>{
 const target=event.target as HTMLElement,node=target.closest<HTMLElement>("[data-wf-node]");
 if(node&&event.dataTransfer){event.dataTransfer.setData("text/plain",node.dataset.wfNode||"");event.dataTransfer.effectAllowed="move";}
});
document.addEventListener("dragover",event=>{if((event.target as HTMLElement).closest("#wf-canvas"))event.preventDefault();});
document.addEventListener("drop",event=>{
 const canvas=(event.target as HTMLElement).closest<HTMLElement>("#wf-canvas");if(!canvas||!state.graph)return;
 event.preventDefault();const id=event.dataTransfer?.getData("text/plain")||"",node=state.graph.nodes.find(n=>n.id===id);if(!node)return;
 const rect=canvas.getBoundingClientRect(),x=Math.max(0,Math.round(event.clientX-rect.left)),y=Math.max(0,Math.round(event.clientY-rect.top));
 node.position={x,y};state.graph={...state.graph,revision:state.graph.revision+1};void persist().then(paint).catch(error=>{state.message=error.message;paint();});
});
window.addEventListener("ev:timeline-luma-edit-requested",event=>{
 const detail=(event as CustomEvent<{projectId:string;sourceVideoAssetId:string;durationSeconds:number;assetName?:string}>).detail;
 if(!detail||!state.graph)return;
 if(state.graph.projectId!==detail.projectId){
  state.message="Open a workflow for the same cloud project as the selected timeline before sending a clip to Luma.";
  paint();return;
 }
 const asset=state.assets.find(item=>item.id===detail.sourceVideoAssetId&&item.projectId===detail.projectId&&item.mediaType.toLowerCase().startsWith("video/"));
 if(!asset){state.message="The selected private source video is not in the active workflow project's asset list. Refresh the workflow and try again.";paint();return;}
 const durationSeconds=Number(detail.durationSeconds);
 if(![5,10].includes(durationSeconds)){
  state.message="Luma Reframe requires a verified 2–10 second source clip.";paint();return;
 }
 let node=state.graph.nodes.find(item=>item.id===state.selectedNode&&item.kind==="video.generate")||state.graph.nodes.find(item=>item.kind==="video.generate");
 if(!node){
  const spec=palette.video,id=crypto.randomUUID();
  node={id,kind:spec.kind,label:"Reframe · "+String(detail.assetName||asset.name).slice(0,80),inputs:spec.inputs.map(port=>({...port})),outputs:spec.outputs.map(port=>({...port})),config:{},position:nodePosition(state.graph.nodes.length)};
  state.graph={...state.graph,nodes:[...state.graph.nodes,node]};
 }
 node.config={...node.config,provider:"luma",model:"ray-3.2",operation:"edit",sourceVideoAssetId:asset.id,durationSeconds,aspectRatio:"16:9",resolution:"720p",editStrength:"flex_2",rightsConfirmed:false};
 node.label="Luma Edit · "+String(detail.assetName||asset.name).slice(0,72);
 state.selectedNode=node.id;state.costEstimate=null;state.plan="";
 state.graph={...state.graph,revision:state.graph.revision+1};
 state.message="Selected timeline source connected to Luma Ray 3.2. Review the prompt, confirm source rights, estimate cost and obtain approval before execution.";
 void persist().then(()=>{paint();window.dispatchEvent(new Event("ev:workflow-luma-edit-ready"));}).catch(error=>{state.message=error instanceof Error?error.message:"The Luma edit workflow could not be saved.";paint();});
});
window.addEventListener("ev:timeline-luma-reframe-requested",event=>{
 const detail=(event as CustomEvent<{projectId:string;sourceVideoAssetId:string;durationSeconds:number;assetName?:string}>).detail;
 if(!detail||!state.graph)return;
 if(state.graph.projectId!==detail.projectId){
  state.message="Open a workflow for the same cloud project as the selected timeline before sending a clip to Luma.";
  paint();return;
 }
 const asset=state.assets.find(item=>item.id===detail.sourceVideoAssetId&&item.projectId===detail.projectId&&item.mediaType.toLowerCase().startsWith("video/"));
 if(!asset){state.message="The selected private source video is not in the active workflow project's asset list. Refresh the workflow and try again.";paint();return;}
 const durationSeconds=Number(detail.durationSeconds);
 if(!Number.isSafeInteger(durationSeconds)||durationSeconds<2||durationSeconds>10){
  state.message="Luma Reframe requires a verified 2–10 second source clip.";paint();return;
 }
 let node=state.graph.nodes.find(item=>item.id===state.selectedNode&&item.kind==="video.generate")||state.graph.nodes.find(item=>item.kind==="video.generate");
 if(!node){
  const spec=palette.video,id=crypto.randomUUID();
  node={id,kind:spec.kind,label:"Reframe · "+String(detail.assetName||asset.name).slice(0,80),inputs:spec.inputs.map(port=>({...port})),outputs:spec.outputs.map(port=>({...port})),config:{},position:nodePosition(state.graph.nodes.length)};
  state.graph={...state.graph,nodes:[...state.graph.nodes,node]};
 }
 node.config={...node.config,provider:"luma",model:"ray-3.2",operation:"reframe",sourceVideoAssetId:asset.id,durationSeconds,aspectRatio:"9:16",resolution:"720p",sourcePosition:{x_norm:0,y_norm:0,w_norm:1,h_norm:1},rightsConfirmed:false};
 node.label="Luma Reframe · "+String(detail.assetName||asset.name).slice(0,72);
 state.selectedNode=node.id;state.costEstimate=null;state.plan="";
 state.graph={...state.graph,revision:state.graph.revision+1};
 state.message="Selected timeline source connected to Luma Ray 3.2. Review the prompt, confirm source rights, estimate cost and obtain approval before execution.";
 void persist().then(()=>{paint();window.dispatchEvent(new Event("ev:workflow-luma-reframe-ready"));}).catch(error=>{state.message=error instanceof Error?error.message:"The Luma edit workflow could not be saved.";paint();});
});
window.addEventListener("ev:authenticated",()=>void initWorkflowWorkspace());
window.addEventListener("ev:jobs-updated",()=>{if(!state.latestRunId)return;void loadRun().then(paint).catch(error=>{state.message=error instanceof Error?"Workflow status could not be refreshed: "+error.message:"Workflow status could not be refreshed. The last known run state is still shown.";paint();});});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")scheduleWorkflowRunPoll(1000);});
