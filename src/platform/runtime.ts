import { apiRequest, apiRequestWithBearer, ApiError } from "../core/api";
import { cloudAssetProjectQuery, selectCloudAssetProject } from "./cloud-asset-project";
import { describePersistenceReadiness } from "./persistence-readiness";
import { describeRuntimeCapabilities, resolveLocalAssetUploadReadiness } from "./runtime-capabilities";
import { buildCreativeGraph, compareCreativeGraphSnapshot } from "../core/creative-graph";
import { hasCloudJobFinished } from "./cloud-job-polling";
import { validateCloudUploadFiles, runCloudUploadQueue, type CloudUploadItem } from "./cloud-upload-queue";
import { uploadNeonWorkflowFile } from "./neon-workflow-asset-client";

type RuntimeUser={id:string;email:string};
type RuntimeProject={id:string;name:string;description?:string;revision?:number;settings?:Record<string,any>;access_role?:"owner"|"editor"|"reviewer"|"viewer"};
type RuntimeAsset={id:string;projectId?:string|null;name:string;mediaType:string;size:number;sha256:string;derivativeOf?:string|null;metadata?:Record<string,unknown>;createdAt:string};
type RuntimeCloudProject={id:string;name:string;revision?:number};
type RuntimeCloudAsset=RuntimeAsset&{downloadUrl?:string|null};
type NeonWorkflowAsset={id:string;projectId:string;mediaType:string;byteSize:number;sha256:string;originalName:string;metadata:Record<string,unknown>;state:"ready";createdAt:string;updatedAt:string};
type CloudRuntimeJob={id:string;owner_id:string;project_id:string|null;job_type:string;status:string;progress:number;input:Record<string,unknown>;output?:Record<string,unknown>|null;error?:{code?:string;message?:string}|null;attempt_count?:number;cancel_requested_at?:string|null;created_at:string;updated_at:string;completed_at?:string|null};
type RuntimeJob={id:string;projectId?:string|null;jobType:string;status:string;progress:number;input:Record<string,unknown>;output?:Record<string,unknown>|null;error?:{code?:string;message?:string}|null;createdAt:string;updatedAt:string};
type RuntimeCloudUploadItem=CloudUploadItem<File>;
type RuntimeCloudUploadRejection={id:string;name:string;reason:string};
type RuntimeReview={id:string;project_id:string;asset_id?:string|null;timecode_seconds?:number|null;decision:string;body:string;status:string;created_at:string};
type C2paVerification={status:"trusted"|"valid_untrusted"|"invalid"|"not_present"|"validation_unavailable";present:boolean;valid:boolean;trusted:boolean;assetSha256:string;validationState:string|null;findings:string[];manifest:null|{title:string|null;format:string|null;claimGenerator:string|null;ingredientCount:number;ingredients:Array<{title:string|null;format:string|null;relationship:string|null;hasManifestData:boolean}>};validationStatuses:Array<{code:string;success:boolean|null;explanation:string|null}>};
type C2paInspectionState={loading:boolean;verification?:C2paVerification;notice?:string;error?:string};
type ProviderStatus={id:string;provider:string;enabled:boolean;configured:boolean;remote:boolean;model:string|null;selfTestAllowed?:boolean;videoAiUpscaleEnabled?:boolean;videoAiUpscaleWorkerSelfTestPassed?:boolean;videoAiUpscaleReason?:string;flashVsrEnabled?:boolean;flashVsrReady?:boolean;flashVsrReason?:string;availableModels?:Array<{id:string;label:string;minDurationSeconds?:number;maxDurationSeconds?:number;aspectRatios?:string[];resolutions?:string[];inputModes?:string[];readiness?:string;available?:boolean;executionVerified?:boolean;qualityVerified?:boolean;reason?:string}>;modelCapabilities?:{minDurationSeconds?:number;maxDurationSeconds?:number;aspectRatios?:string[];resolutions?:string[];referenceImages?:boolean;maxReferenceImages?:number;audioModes?:string[]};status:"ready"|"disabled"|"needs_configuration"|"remote_opt_in_required"|"unavailable"|"unverified";reason:string;capabilities:string[]};
type RemoteUsage={window:string;configurationValid:boolean;limit:number|null;used:number;remaining:number|null;projectUsed:number|null;remoteDisabled:boolean};
let workspaceRevisions=new Map<string,number>();
let workspaceSaveTimers=new Map<string,ReturnType<typeof setTimeout>>();
let workspaceSaveChain:Promise<void>=Promise.resolve();
let cloudJobPollingTimer:ReturnType<typeof setInterval>|null=null;
let cloudJobPollingBusy=false;
let localJobPollingTimer:ReturnType<typeof setInterval>|null=null;
let localJobPollingBusy=false;
let cloudUploadAbortController:AbortController|null=null;
let cloudUploadBusy=false;
let neonWorkflowUploadBusy=false;
let neonWorkflowUploadAbortController:AbortController|null=null;
let neonWorkflowAssetLoadSequence=0;
let neonWorkflowAssetLoadSequence=0;
const state:{status:"checking"|"offline"|"auth-required"|"online";authMode:"local"|"supabase";cloudMediaReady:boolean;cloudProjectsDurable:boolean;creativeArtifactsDurable:boolean;cloudMediaStorageProvider:string;cloudMediaJobsEnabled:boolean;cloudMediaJobs:CloudRuntimeJob[];cloudAssets:RuntimeCloudAsset[];neonWorkflowAssets:NeonWorkflowAsset[];neonWorkflowAssetsLoading:boolean;neonWorkflowAssetsError:string;neonWorkflowAssetSearch:string;neonWorkflowAssetDownloadUrls:Record<string,string>;neonWorkflowAssetDownloadExpiresAt:Record<string,number>;neonWorkflowAssetDownloadExpiresAt:Record<string,number>;neonWorkflowAssetSearch:string;neonWorkflowUploadItems:RuntimeCloudUploadItem[];cloudUploadItems:RuntimeCloudUploadItem[];cloudUploadRejected:RuntimeCloudUploadRejection[];cloudProjects:RuntimeCloudProject[];cloudProjectId:string;authView:"login"|"recover"|"reset";recoveryToken:string;dataDirectoryPersistence:"unknown"|"ephemeral"|"unverified"|"operator-confirmed-volume";databaseMode:"unknown"|"sqlite"|"postgres";storageMode:"unknown"|"local-disk"|"object-storage";persistentVolumeRequired:boolean;localAssetUploadsAllowed:boolean;localAssetUploadBlockReason:string;authSessionReady:boolean;authSessionEncrypted:boolean;billingEnabled:boolean;billingProviderConfigured:boolean;billingWebhookConfigured:boolean;billingProviderMode:"unknown"|"sandbox"|"live";cloudVideoWorker:{enabled:boolean;remoteExecutionGates:boolean;modelRouterEnabled:boolean;modelRouterRemoteEnabled:boolean;modelRouterConfigPresent:boolean;providerCredentialConfigured:boolean;outputHostAllowlistConfigured:boolean;supabaseCredentialsConfigured:boolean;directRunwayModelsRequested:boolean;runtimeMode:"separate-process"|"embedded"|"unknown"};user:RuntimeUser|null;projects:RuntimeProject[];assets:RuntimeAsset[];jobs:RuntimeJob[];audit:Array<Record<string,unknown>>;members:Array<{id:string;email:string;role:string;createdAt:string}>;reviews:RuntimeReview[];projectId:string;message:string;ffmpeg:boolean;ffprobe:boolean;textGatewayEnabled:boolean;textGatewayConfigured:boolean;imageGatewayEnabled:boolean;imageGatewayConfigured:boolean;providers:ProviderStatus[];providerMarketplace:Record<string,any>|null;remoteUsage:RemoteUsage|null;c2paInspections:Record<string,C2paInspectionState>;evidenceAssetId:string;evidenceRecords:Array<Record<string,any>>;evidenceLoading:boolean;evidenceError:string;projectEvidenceRecords:Array<any>;creativeGraphWorkspace:Record<string,any>|null;creativeGraphTimelines:Array<any>;creativeGraph:ReturnType<typeof buildCreativeGraph>|null;creativeGraphSnapshot:Record<string,any>|null}={
 status:"checking",authMode:"local",cloudMediaReady:false,cloudProjectsDurable:false,creativeArtifactsDurable:false,cloudMediaStorageProvider:"unknown",cloudMediaJobsEnabled:false,cloudMediaJobs:[],cloudAssets:[],neonWorkflowAssets:[],neonWorkflowAssetsLoading:false,neonWorkflowAssetsError:"",neonWorkflowAssetSearch:"",neonWorkflowAssetDownloadUrls:{},neonWorkflowAssetDownloadExpiresAt:{},neonWorkflowAssetDownloadExpiresAt:{},neonWorkflowAssetSearch:"",neonWorkflowUploadItems:[],cloudUploadItems:[],cloudUploadRejected:[],cloudProjects:[],cloudProjectId:"",authView:"login",recoveryToken:"",dataDirectoryPersistence:"unknown",databaseMode:"unknown",storageMode:"unknown",persistentVolumeRequired:false,localAssetUploadsAllowed:false,localAssetUploadBlockReason:"Checking server storage readiness before enabling local uploads.",authSessionReady:false,authSessionEncrypted:false,billingEnabled:false,billingProviderConfigured:false,billingWebhookConfigured:false,billingProviderMode:"unknown",cloudVideoWorker:{enabled:false,remoteExecutionGates:false,modelRouterEnabled:false,modelRouterRemoteEnabled:false,modelRouterConfigPresent:false,providerCredentialConfigured:false,outputHostAllowlistConfigured:false,supabaseCredentialsConfigured:false,directRunwayModelsRequested:false,runtimeMode:"unknown"},user:null,projects:[],assets:[],jobs:[],audit:[],members:[],reviews:[],projectId:"",message:"",ffmpeg:false,ffprobe:false,textGatewayEnabled:false,textGatewayConfigured:false,imageGatewayEnabled:false,imageGatewayConfigured:false,providers:[],providerMarketplace:null,remoteUsage:null,c2paInspections:{},evidenceAssetId:"",evidenceRecords:[],evidenceLoading:false,evidenceError:"",projectEvidenceRecords:[],creativeGraphWorkspace:null,creativeGraphTimelines:[],creativeGraph:null,creativeGraphSnapshot:null
};
const esc=(value:unknown)=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
const fmt=(value:string)=>new Date(value).toLocaleString();
const C2PA_SUPPORTED_MEDIA_TYPES=new Set(["image/jpeg","image/png","image/webp","image/gif","audio/mpeg","audio/wav","audio/x-wav","audio/mp4","video/mp4","video/quicktime"]);
function statusMarkup(){return '<span class="runtime-status '+state.status+'"><i></i>'+esc(state.status==="online"?"API CONNECTED":state.status==="auth-required"?"SIGN IN REQUIRED":state.status==="offline"?"OFFLINE":"CONNECTING")+'</span>';}
function updateShell(){
 const project=state.projects.find(item=>item.id===state.projectId);
 const projectLabel=document.querySelector<HTMLElement>("#project-name");
 if(projectLabel)projectLabel.textContent=project?.name||"No project selected";
 const foot=document.querySelector<HTMLElement>(".sidebar-foot small");
 if(foot)foot.textContent=state.status==="online"?(state.dataDirectoryPersistence==="ephemeral"?"Preview storage · temporary":state.dataDirectoryPersistence==="operator-confirmed-volume"?"Persistent volume · operator configured":"Storage persistence unverified"):state.status==="auth-required"?"Sign in to access account-backed projects":state.status==="offline"?"API offline · local planning only":"Connecting to API";
 const footTitle=document.querySelector<HTMLElement>(".sidebar-foot b");
 if(footTitle)footTitle.textContent=state.user?state.user.email:"Executive Visuals";
 const footIcon=document.querySelector<HTMLElement>(".sidebar-foot .local-dot");
 if(footIcon){footIcon.textContent=state.user?state.user.email.trim().slice(0,1).toUpperCase():"";footIcon.classList.toggle("account-avatar",Boolean(state.user));footIcon.style.background=state.user?"#252039":state.status==="online"?"#68c9a2":state.status==="offline"?"#d8a65b":"#8791a1";}
 const badge=document.querySelector<HTMLElement>(".local-badge");
 if(badge)badge.textContent=state.status==="online"?"API CONNECTED":state.status==="auth-required"?"SIGN IN REQUIRED":state.status==="offline"?"OFFLINE MODE":"CONNECTING";
 const dot=document.querySelector<HTMLElement>(".local-dot");
 if(dot&&!state.user)dot.style.background=state.status==="online"?"#68c9a2":state.status==="offline"?"#d8a65b":"#8791a1";
 const actions=document.querySelector<HTMLElement>(".topbar > div:last-child");
 if(actions){
  let chip=actions.querySelector<HTMLButtonElement>(".ev-account-chip");
  if(state.user){
   if(!chip){chip=document.createElement("button");chip.type="button";chip.className="ev-account-chip";chip.dataset.tab="runtime";chip.setAttribute("aria-label","Open account and workspace console");actions.insertBefore(chip,actions.firstChild);}
   const initials=state.user.email.trim().slice(0,1).toUpperCase();
   chip.innerHTML='<span class="ev-account-avatar">'+esc(initials)+'</span><span class="ev-account-copy"><b>'+esc(state.user.email)+'</b><small>'+esc(project?.access_role||"Personal account")+' · '+esc(project?.name||"Personal workspace")+'</small></span><span class="ev-account-chevron">⌄</span>';
   chip.title="Signed in as "+state.user.email+" · Open account and workspace console";
  }else chip?.remove();
 }
}
function renderGate(){
 document.querySelector("#ev-auth-gate")?.remove();
 if(state.status!=="auth-required")return;
 const external=state.authMode==="supabase";
 if(external&&(state.authView==="recover"||state.authView==="reset")){const reset=state.authView==="reset";const title=reset?"Choose a new password":"Reset your password";const description=reset?"Set a new password for your Executive Visuals account.":"Enter your account email. If an account exists, Supabase will send a secure recovery link.";const form=reset?'<form id="ev-auth-reset"><label>New password</label><input name="password" type="password" minlength="12" maxlength="256" required autocomplete="new-password"><label>Confirm new password</label><input name="confirmPassword" type="password" minlength="12" maxlength="256" required autocomplete="new-password"><button class="primary wide" type="submit">Update password</button></form>':'<form id="ev-auth-recover"><label>Email address</label><input name="email" type="email" required maxlength="254" autocomplete="email" placeholder="you@example.com"><button class="primary wide" type="submit">Send recovery email</button></form>';document.body.insertAdjacentHTML("beforeend",'<main id="ev-auth-gate" class="auth-landing"><section class="auth-story"><a class="auth-brand" href="#" aria-label="Executive Visuals home"><span class="brand-mark">EV</span><span><b>EXECUTIVE</b><small>VISUALS STUDIO</small></span></a><div class="auth-story-copy"><div class="eyebrow">ACCOUNT SECURITY</div><h1>Get back to<br>your <em>studio.</em></h1><p>Secure account recovery for your private production workspace.</p></div><div class="auth-story-footer">EXECUTIVE VISUALS · ACCOUNT SECURITY</div></section><section class="auth-panel-wrap"><div class="auth-card auth-card-modern"><div class="eyebrow">YOUR PRIVATE STUDIO</div><h2>'+title+'</h2><p>'+description+'</p>'+form+'<button class="secondary auth-back" type="button" data-auth-view="login">Back to sign in</button><p class="auth-error">'+esc(state.message)+'</p><small class="auth-footnote">Recovery links are short-lived. Never share them with anyone. If your link has expired, request a new one.</small></div></section></main>');return;}
 document.body.insertAdjacentHTML("beforeend",'<main id="ev-auth-gate" class="auth-landing"><section class="auth-story"><a class="auth-brand" href="#" aria-label="Executive Visuals home"><span class="brand-mark">EV</span><span><b>EXECUTIVE</b><small>VISUALS STUDIO</small></span></a><div class="auth-story-copy"><div class="eyebrow">YOUR PRODUCTION WORKSPACE</div><h1>Plan the work.<br>Make it <em>real.</em></h1><p>A focused place to develop briefs, manage source media, edit timelines and prepare finished work.</p><div class="auth-feature-list"><div><i>✳</i><span><b>Develop the direction</b><small>Creative briefs, series plans and storyboards.</small></span></div><div><i>▤</i><span><b>Keep production organised</b><small>Projects, source media, timelines and versions.</small></span></div><div><i>◈</i><span><b>Review before delivery</b><small>Caption, rights, quality and master checks.</small></span></div></div></div><div class="auth-story-footer">EXECUTIVE VISUALS · CREATIVE PRODUCTION</div></section><section class="auth-panel-wrap"><div class="auth-card auth-card-modern"><div class="eyebrow">YOUR PRIVATE STUDIO</div><h2>'+(external?"Sign in to your studio":"Welcome back")+'</h2><p>'+(external?"Use your workspace email and password. New accounts may need email confirmation.":"Sign in to continue, or create a local development account to explore the workspace.")+'</p><div class="auth-switch" role="group" aria-label="Account action"><button type="button" class="active" data-auth-mode="login">Sign in</button><button type="button" data-auth-mode="register">Create account</button></div><form id="ev-auth"><input type="hidden" name="mode" value="login"><label>Email address</label><input name="email" type="email" required autocomplete="username" placeholder="you@example.com"><label>Password</label><input name="password" type="password" minlength="12" required autocomplete="current-password" placeholder="At least 12 characters"><button class="primary wide" type="submit">Continue securely</button></form><div class="auth-security"><span>⌑</span><div><b>Private by design</b><small>Your projects and media remain account-scoped. Authentication is handled by the configured service.</small></div></div><p class="auth-error">'+esc(state.message)+'</p><small class="auth-footnote">'+(external?"Supabase handles your password and email verification. Session cookies are HttpOnly.":"Local password accounts are for development only. Production sign-in requires the configured external identity service.")+'</small></div></section></main>');
 if(external){document.querySelector("#ev-auth")?.insertAdjacentHTML("afterend",'<button class="auth-forgot" type="button" data-auth-view="recover">Forgot your password?</button>');}
}
function renderMediaQualityReport(asset:RuntimeAsset){
 const probe=asset.metadata?.probe;
 if(!probe||typeof probe!=="object"||Array.isArray(probe))return "";
 const report=(probe as Record<string,unknown>).qualityReport;
 if(!report||typeof report!=="object"||Array.isArray(report))return "";
 const qa=report as Record<string,any>;
 const status=["passed","review","needs-attention"].includes(String(qa.status))?String(qa.status):"review";
 const statusLabel=status==="passed"?"No automated issues detected":status==="needs-attention"?"Issues need attention":"Review recommended";
 const counts=qa.counts&&typeof qa.counts==="object"?qa.counts:{};
 const findings=Array.isArray(qa.findings)?qa.findings.filter((item:any)=>item&&typeof item==="object"):[];
 const metrics=qa.signalAnalysis?.audioMetrics&&typeof qa.signalAnalysis.audioMetrics==="object"?qa.signalAnalysis.audioMetrics:{};
 const metric=(value:unknown,suffix="")=>typeof value==="number"&&Number.isFinite(value)?esc(value.toFixed(1)+suffix):"Not measured";
 const video=Array.isArray(qa.video)?qa.video[0]:null,audio=Array.isArray(qa.audio)?qa.audio[0]:null;
 const technical=[video?[String(video.width||"?")+" × "+String(video.height||"?"),video.frameRate?String(video.frameRate)+" fps":"frame rate unknown",video.codec||"video codec unknown"].map(esc).join(" · "):"",audio?[audio.codec||"audio codec unknown",audio.sampleRate?String(audio.sampleRate)+" Hz":"sample rate unknown",audio.channels?String(audio.channels)+" ch":"channels unknown"].map(esc).join(" · "):""].filter(Boolean);
 const performed=Array.isArray(qa.signalAnalysis?.performed)?qa.signalAnalysis.performed.filter((item:unknown)=>typeof item==="string"):[];
 const unavailable=Array.isArray(qa.signalAnalysis?.unavailable)?qa.signalAnalysis.unavailable.filter((item:any)=>item&&typeof item==="object"):[];
 const findingMarkup=findings.length?'<ul class="media-quality-findings">'+findings.map((item:any)=>'<li><b>'+esc(item.code||"QUALITY_FINDING")+'</b><span>'+esc(item.message||"Review this automated finding.")+'</span></li>').join("")+'</ul>':'<p class="media-quality-clear">No structural or signal-analysis findings were detected in the checks that ran.</p>';
 const limitationMarkup=Array.isArray(qa.limitations)&&qa.limitations.length?'<details class="media-quality-limitations"><summary>What this report cannot certify</summary><ul>'+qa.limitations.map((item:unknown)=>'<li>'+esc(item)+'</li>').join("")+'</ul></details>':"";
 return '<section class="media-quality-report" aria-label="Automated media quality report"><div class="media-quality-heading"><div><small class="eyebrow">AUTOMATED MEDIA QA</small><b>'+esc(statusLabel)+'</b></div><span class="media-quality-status '+status+'">'+esc(status.replaceAll("-"," "))+'</span></div><p>'+esc(qa.summary||"Automated media checks completed.")+'</p><div class="media-quality-counts"><span>'+Number(counts.errors||0)+' errors</span><span>'+Number(counts.warnings||0)+' warnings</span><span>'+metric(qa.durationSeconds," s")+'</span></div>'+(technical.length?'<div class="media-quality-technical">'+technical.map(item=>'<small>'+item+'</small>').join("")+'</div>':"")+(metrics.truePeakDbfs!==undefined||metrics.integratedLufs!==undefined||metrics.peakDbfs!==undefined?'<div class="media-quality-audio"><b>Audio measurements</b><span>True peak '+metric(metrics.truePeakDbfs," dBFS")+'</span><span>Sample peak '+metric(metrics.peakDbfs," dBFS")+'</span><span>Integrated loudness '+metric(metrics.integratedLufs," LUFS")+'</span></div>':"")+'<details class="media-quality-findings-details" open><summary>Findings · '+findings.length+'</summary>'+findingMarkup+'</details>'+(performed.length?'<small class="media-quality-checks">Checks run: '+performed.map(esc).join(" · ")+'</small>':"")+(unavailable.length?'<small class="media-quality-unavailable">Unavailable checks: '+unavailable.map((item:any)=>esc(item.check||"optional check")+" ("+esc(item.reason||"unknown")+")").join(" · ")+'</small>':"")+limitationMarkup+'</section>';
}
function renderProjectMembers(){
 const project=state.projects.find(item=>item.id===state.projectId);
 if(!project)return '<section class="panel"><div class="eyebrow">PROJECT COLLABORATION</div><h3>Project members & access</h3><div class="empty">Select a project to view its collaborators and access roles.</div></section>';
 const owner=project.access_role==="owner";
 const rows=state.members.length?state.members.map(member=>'<article class="ev-member-row"><span class="ev-member-avatar">'+esc(member.email.trim().slice(0,1).toUpperCase())+'</span><span class="ev-member-identity"><b>'+esc(member.email)+'</b><small>Added '+esc(fmt(member.createdAt))+'</small></span><span class="ev-member-role">'+esc(member.role)+'</span>'+(owner?'<button class="quiet" type="button" data-ev-remove-member="'+esc(member.id)+'" aria-label="Remove '+esc(member.email)+' from project">Remove</button>':'')+'</article>').join(""):'<div class="empty">No additional members have access to this project yet.</div>';
 return '<section class="panel ev-members-panel"><div class="runtime-section-heading"><div><div class="eyebrow">PROJECT COLLABORATION</div><h3>Members & access</h3></div><span>'+state.members.length+' collaborator(s)</span></div><div class="ev-current-access"><b>You · '+esc(project.access_role||"member")+'</b><small>Current project: '+esc(project.name)+'</small></div><div class="ev-member-list">'+rows+'</div>'+(owner?'<form id="ev-member-form" class="ev-member-form"><div><label for="ev-member-email">Add an existing account by email</label><input id="ev-member-email" name="email" type="email" required maxlength="254" placeholder="teammate@example.com"><small>They must already have an account in this workspace. Access is granted immediately; this does not send an email invitation.</small></div><div><label for="ev-member-role">Project role</label><select id="ev-member-role" name="role"><option value="editor">Editor · edit project work</option><option value="reviewer">Reviewer · comment and approve</option><option value="viewer">Viewer · read-only access</option></select></div><button class="primary" type="submit">Add project member</button></form>':'<p class="muted">Only the project owner can add or remove members. Your '+esc(project.access_role||"member")+' access is read-only for membership settings.</p>')+'</section>';
}
function projectOptions(){return '<option value="">Personal library</option>'+state.projects.map(p=>'<option value="'+esc(p.id)+'" '+(state.projectId===p.id?"selected":"")+'>'+esc(p.name)+'</option>').join("");}

function renderC2paInspection(assetId:string){
 const inspection=state.c2paInspections[assetId];
 if(!inspection)return "";
 if(inspection.loading)return '<section class="c2pa-inspection"><b>Content Credentials</b><span class="job-status">Inspecting…</span><p>Checking the stored-file checksum and validating any embedded C2PA manifest.</p></section>';
 if(inspection.error)return '<section class="c2pa-inspection"><b>Content Credentials inspection unavailable</b><p class="job-error">'+esc(inspection.error)+'</p></section>';
 const result=inspection.verification;if(!result)return "";
 const labels:Record<string,string>={trusted:"Trusted certificate chain",valid_untrusted:"Valid signature · signer not trusted",invalid:"Invalid Content Credentials",not_present:"No embedded Content Credentials",validation_unavailable:"Validation unavailable"};
 const ingredients=result.manifest?.ingredients||[];
 const validation=result.validationStatuses||[];
 return '<section class="c2pa-inspection"><div class="c2pa-inspection-heading"><b>Content Credentials</b><span class="job-status '+(result.trusted?"succeeded":result.status==="invalid"?"failed":"")+'">'+esc(labels[result.status]||result.status)+'</span></div>'+
  (result.manifest?'<div class="c2pa-manifest-summary"><b>'+esc(result.manifest.title||"Untitled manifest")+'</b><small>'+esc(result.manifest.format||"Unknown format")+' · Generator: '+esc(result.manifest.claimGenerator||"Not recorded")+'</small><small>'+result.manifest.ingredientCount+' declared ingredient(s)</small></div>':'')+
  (ingredients.length?'<div class="c2pa-ingredients"><b>Source ingredients</b>'+ingredients.map(item=>'<div><span>'+esc(item.title||"Untitled source")+'</span><small>'+esc(item.relationship||"relationship unavailable")+' · '+esc(item.format||"unknown format")+' · '+(item.hasManifestData?"embedded source manifest":"no embedded source manifest")+'</small></div>').join("")+'</div>':'')+
  (result.findings.length?'<div class="c2pa-findings"><b>Findings</b><ul>'+result.findings.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul></div>':'')+
  (validation.length?'<details class="c2pa-validation"><summary>Validation details · '+validation.length+'</summary>'+validation.map(item=>'<div><b>'+esc(item.code)+'</b><small>'+(item.success===true?"Passed":item.success===false?"Failed":"Informational")+(item.explanation?" · "+esc(item.explanation):"")+'</small></div>').join("")+'</details>':'')+
  '<small class="c2pa-trust-note">Asset SHA-256 verified · '+esc(result.assetSha256.slice(0,20))+'…</small>'+
  '<p class="c2pa-trust-note">'+esc(inspection.notice||"Signature validity, signer trust, identity, rights clearance and factual accuracy are separate checks.")+'</p></section>';
}
export function renderAiUpscaleReadiness():string{
 const provider=state.providers.find(item=>item.id==="ai-upscale");
 const models=provider?.availableModels||[];
 const modelCards=models.map(model=>{
  const readiness=model.readiness||"unverified";
  const label=readiness==="ready"?"QUALITY VERIFIED":readiness==="quality_review_required"?"QUALITY REVIEW REQUIRED":readiness==="unavailable"?"NOT INSTALLED":readiness==="disabled"?"DISABLED":"EXECUTION UNVERIFIED";
  const stateClass=readiness==="ready"?"is-ready":"is-locked";
  const execution=model.executionVerified?"Execution self-test passed":"Execution self-test not verified";
  const quality=model.qualityVerified?"Five-category visual review verified":"Independent five-category human review required";
  return '<article class="ai-upscale-model"><div class="ai-upscale-model-head"><strong>'+esc(model.label||model.id)+'</strong><span class="ai-upscale-state '+stateClass+'" role="status">'+label+'</span></div><p>'+esc(model.reason||"No model-specific readiness explanation was returned.")+'</p><div class="ai-upscale-footnote">'+esc(execution)+' · '+esc(quality)+'</div></article>';
 }).join("");
 const explanation=provider?.reason||"The worker has not reported AI super-resolution readiness yet. Refresh runtime status after the worker is connected.";
 const selfTestAssets=state.assets.filter(asset=>["image/png","image/jpeg","image/webp"].includes(asset.mediaType)&&asset.size<=5*1024*1024);
 const selfTestModels=models.filter(model=>model.available===true);
 const selfTestMarkup=provider?.selfTestAllowed===true?'<section class="ai-upscale-model ai-upscale-self-test"><div class="ai-upscale-model-head"><strong>Administrator inference self-test</strong><span class="ai-upscale-state is-locked">LOCAL WORKER</span></div><p>Verify real model execution with a private test image before collecting independent visual-quality evidence. The source image is not modified.</p><div class="ai-upscale-batch-controls"><label>Test image<select id="ev-upscale-self-test-asset" '+(selfTestAssets.length?"":"disabled")+'>'+selfTestAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+'</option>').join("")+'</select></label><label>Model<select id="ev-upscale-self-test-model" '+(selfTestModels.length?"":"disabled")+'>'+selfTestModels.map(model=>'<option value="'+esc(model.id)+'">'+esc(model.label||model.id)+'</option>').join("")+'</select></label><label>Scale<select id="ev-upscale-self-test-scale"><option value="2">2×</option><option value="3">3×</option><option value="4">4×</option></select></label><button type="button" class="primary" data-ev-upscale-self-test '+(provider.enabled&&selfTestAssets.length&&selfTestModels.length?"":"disabled aria-disabled=\"true\"")+'">Run inference self-test</button></div><small class="ai-upscale-footnote">'+(selfTestAssets.length?"Select a PNG, JPEG or WebP image no larger than 5 MB.":"Upload a PNG, JPEG or WebP test image no larger than 5 MB first.")+' Only allowlisted administrators can run this check. A successful execution test does not approve visual quality.</small></section>':"";
 return '<section class="ai-upscale-controls" aria-label="AI super-resolution model readiness"><div class="ai-upscale-heading"><div><small class="ai-upscale-label">NEURAL IMAGE RESTORATION</small><strong>Real-ESRGAN model readiness</strong></div><span class="ai-upscale-original">SOURCE PRESERVED</span></div>'+(models.length?'<div class="ai-upscale-model-grid">'+modelCards+'</div>':'<p class="ai-upscale-footnote">No model readiness records are available. '+esc(explanation)+'</p>')+selfTestMarkup+'<p class="ai-upscale-footnote">A model is unlocked only after its own installation, execution self-test and complete five-category human-reviewed quality evidence pass. This panel reports readiness; it does not submit inference or incur provider charges.</p></section>';
}
function renderAiUpscaleControls(assetId:string):string{
 const provider=state.providers.find(item=>item.id==="ai-upscale");
 const models=provider?.availableModels||[];
 const general=models.find(item=>item.id==="realesrgan-x4plus");
 const anime=models.find(item=>item.id==="realesrgan-x4plus-anime");
 const button=(model:string,scale:number,label:string,readiness:{id:string;readiness?:string;reason?:string}|undefined)=>{
  const ready=readiness?.readiness==="ready";
  const title=readiness?.reason||provider?.reason||"Model-specific readiness has not been reported.";
  return '<button type="button" '+(ready?'':'disabled aria-disabled="true"')+' aria-label="'+label+'" title="'+esc(title)+'" data-ev-job="media.ai-upscale" data-ev-asset="'+esc(assetId)+'" data-ev-model="'+model+'" data-ev-scale="'+scale+'" data-ev-tile="0" data-ev-format="png">'+label+'</button>';
 };
 const modelCard=(label:string,readiness:{id:string;readiness?:string;reason?:string}|undefined,presets:string)=>{
  const ready=readiness?.readiness==="ready";
  const stateLabel=ready?"READY":readiness?.readiness==="unavailable"?"NOT INSTALLED":readiness?.readiness==="disabled"?"DISABLED":"LOCKED";
  const reason=readiness?.reason||"The worker has not reported readiness for this model.";
  return '<section class="ai-upscale-model" aria-label="'+label+' model presets"><div class="ai-upscale-model-head"><strong>'+label+'</strong><span class="ai-upscale-state '+(ready?'is-ready':'is-locked')+'" role="status">'+stateLabel+'</span></div><div class="ai-upscale-presets">'+presets+'</div><p>'+esc(reason)+'</p></section>';
 };
 const stateText=provider?.reason||"The worker has not reported AI upscaling readiness.";
 return '<section class="ai-upscale-controls" aria-label="AI image super-resolution"><div class="ai-upscale-heading"><div><small class="ai-upscale-label">IMAGE FINISHING</small><strong>AI super-resolution</strong></div><span class="ai-upscale-original">ORIGINAL PRESERVED</span></div><div class="ai-upscale-model-grid">'+
  modelCard("General-purpose",general,button("realesrgan-x4plus",2,"2×",general)+button("realesrgan-x4plus",3,"3×",general)+button("realesrgan-x4plus",4,"4×",general))+
  modelCard("Anime & illustration",anime,button("realesrgan-x4plus-anime",4,"4×",anime))+
  '</div><p class="ai-upscale-footnote">'+esc(stateText)+' Each model must pass its own installation, execution and reviewed-quality checks. Results are saved as separate derivatives; the source asset is not overwritten.</p></section>';
}

function renderVideoAiUpscaleControls(assetId:string):string{
 const provider=state.providers.find(item=>item.id==="ai-upscale");
 const model=(provider?.availableModels||[]).find(item=>item.id==="realesrgan-x4plus");
 const workerEnabled=provider?.videoAiUpscaleEnabled===true;
 const workerVerified=provider?.videoAiUpscaleWorkerSelfTestPassed===true;
 const ready=model?.readiness==="ready"&&model.qualityVerified===true&&model.executionVerified===true&&workerEnabled&&workerVerified;
 const reason=!workerEnabled?"Video AI upscaling is disabled on the cloud worker.":!workerVerified?"A worker-side video inference self-test has not been confirmed.":model?.reason||provider?.reason||"Video enhancement requires a verified Real-ESRGAN model and worker execution self-test.";
 const flashReady=provider?.flashVsrReady===true&&workerEnabled&&workerVerified;
 const flashReason=!workerEnabled?"The video worker feature gate is disabled.":!workerVerified?"The worker-side video inference self-test is not confirmed.":provider?.flashVsrReason||"FlashVSR requires its own CUDA runtime, v1.1 weights and successful inference self-test.";
 const button=(scale:number)=>'<button type="button" '+(ready?'':'disabled aria-disabled="true"')+' title="'+esc(reason)+'" data-ev-job="media.video-ai-upscale" data-ev-engine="realesrgan-framewise" data-ev-asset="'+esc(assetId)+'" data-ev-model="realesrgan-x4plus" data-ev-scale="'+scale+'" data-ev-tile="0">Framewise · '+scale+'×</button>';
 const temporalButton='<button type="button" '+(flashReady?'':'disabled aria-disabled="true"')+' title="'+esc(flashReason)+'" data-ev-job="media.video-ai-upscale" data-ev-engine="flashvsr-v1.1-tiny-long" data-ev-asset="'+esc(assetId)+'" data-ev-model="FlashVSR-v1.1-tiny-long" data-ev-scale="4" data-ev-tile="0">FlashVSR temporal · 4×</button>';
 return '<section class="ai-upscale-controls" aria-label="AI video super-resolution"><div class="ai-upscale-heading"><div><small class="ai-upscale-label">VIDEO FINISHING</small><strong>AI video super-resolution</strong></div><span class="ai-upscale-original">SOURCE PRESERVED</span></div><div class="ai-upscale-presets">'+button(2)+button(4)+temporalButton+'</div><p class="ai-upscale-footnote">'+esc(reason)+' Framewise jobs are limited to 300 frames and 10 minutes. FlashVSR is a separate, hardware-gated temporal model requiring an isolated CUDA worker and model-specific operator self-test. Audio and subtitles are preserved or safely transcoded. Temporal consistency is never certified automatically; every derivative requires human quality review.</p><p class="ai-upscale-footnote">FlashVSR readiness: '+esc(flashReady?"verified":"locked")+' · '+esc(flashReason)+'</p></section>';
}
function renderBatchUpscaleControls():string{
 const images=state.assets.filter(asset=>String(asset.mediaType||"").startsWith("image/")&&!asset.derivativeOf&&(asset.projectId||null)===(state.projectId||null));
 if(!images.length)return "";
 const provider=state.providers.find(item=>item.id==="ai-upscale");
 const readyModels=(provider?.availableModels||[]).filter(model=>model.readiness==="ready"&&model.qualityVerified===true&&model.executionVerified===true);
 const modelOptions=readyModels.map(model=>'<option value="'+esc(model.id)+'">'+esc(model.label||model.id)+'</option>').join("");
 const disabled=state.status!=="online"||!readyModels.length;
 return '<section class="ai-upscale-batch"><div class="runtime-section-heading"><div><div class="eyebrow">BATCH IMAGE ENHANCEMENT</div><h3>Enhance selected originals</h3></div><span>'+images.length+' eligible image(s)</span></div><p>Select original images below, then submit one batch. Each image becomes an independently tracked queue job; originals are never overwritten.</p><div class="ai-upscale-batch-controls"><label>Verified model<select id="ev-batch-upscale-model" '+(readyModels.length?'':'disabled')+'>'+modelOptions+'</select></label><label>Scale<select id="ev-batch-upscale-scale"><option value="2">2×</option><option value="3">3×</option><option value="4" selected>4×</option></select></label><button type="button" class="primary" data-ev-batch-upscale '+(disabled?'disabled aria-disabled="true"':'')+'>Queue selected images</button></div><small class="ai-upscale-footnote">'+(readyModels.length?'Only models with installed weights, execution self-tests and reviewed quality evidence are selectable.':'Batch submission is locked until at least one model passes its execution and five-category visual-quality gates.')+'</small></section>';
}
function renderBatchMediaControls():string{
 const videos=state.assets.filter(asset=>String(asset.mediaType||"").startsWith("video/")&&!asset.derivativeOf&&(asset.projectId||null)===(state.projectId||null));
 if(!videos.length)return "";
 return '<section class="ai-upscale-batch"><div class="runtime-section-heading"><div><div class="eyebrow">BATCH VIDEO FINISHING</div><h3>Process selected video originals</h3></div><span>'+videos.length+' eligible video(s)</span></div><p>Select source videos in the library, choose one FFmpeg operation and queue up to 50 independent derivative jobs. Original files are never overwritten; these deterministic operations do not call paid AI providers.</p><form id="ev-media-batch-form" class="ai-upscale-batch-controls"><label>Operation<select name="jobType"><option value="media.color">Color correction</option><option value="media.denoise">Video denoise</option><option value="media.resize">Resize / reframe</option><option value="media.interpolate">Frame interpolation</option><option value="media.proxy">Editing proxy</option><option value="media.audio_extract">Extract audio</option></select></label><label data-ev-media-option="media.color">Brightness · -1 to 1<input name="brightness" type="number" min="-1" max="1" step="0.05" value="0"></label><label data-ev-media-option="media.color">Contrast · 0 to 2<input name="contrast" type="number" min="0" max="2" step="0.05" value="1"></label><label data-ev-media-option="media.color">Saturation · 0 to 3<input name="saturation" type="number" min="0" max="3" step="0.05" value="1"></label><label data-ev-media-option="media.denoise" hidden>Denoise luma · 0 to 10<input name="luma" type="number" min="0" max="10" step="0.5" value="4"></label><label data-ev-media-option="media.denoise" hidden>Denoise chroma · 0 to 10<input name="chroma" type="number" min="0" max="10" step="0.5" value="3"></label><label data-ev-media-option="media.resize" hidden>Output width<input name="width" type="number" min="256" max="4320" step="2" value="1920"></label><label data-ev-media-option="media.resize" hidden>Output height<input name="height" type="number" min="144" max="4320" step="2" value="1080"></label><label data-ev-media-option="media.resize" hidden>Resize fit<select name="fit"><option value="contain">Contain · preserve full frame</option><option value="cover">Cover · fill and crop</option></select></label><label data-ev-media-option="media.interpolate" hidden>Target frame rate<input name="fps" type="number" min="24" max="60" step="1" value="30"></label><label data-ev-media-option="media.proxy" hidden>Proxy width<input name="proxyWidth" type="number" min="320" max="1920" step="2" value="960"></label><label data-ev-media-option="media.proxy" hidden>Proxy quality · CRF<input name="proxyCrf" type="number" min="18" max="35" step="1" value="28"></label><button class="primary" type="submit" '+(state.status==="online"?"":"disabled")+'>Queue selected video batch</button></form><small class="ai-upscale-footnote">Options are validated against the selected FFmpeg operation. Every item has its own queue record, progress, cancellation and derivative lineage. AI object replacement and other generative transformations remain separately gated.</small></section>';
}
function renderBatchAudioMasterControls():string{
 const audios=state.assets.filter(asset=>String(asset.mediaType||"").startsWith("audio/")&&!asset.derivativeOf&&(asset.projectId||null)===(state.projectId||null));
 if(!audios.length)return "";
 return '<section class="ai-upscale-batch"><div class="runtime-section-heading"><div><div class="eyebrow">BATCH AUDIO MASTERING</div><h3>Master selected audio originals</h3></div><span>'+audios.length+' eligible audio asset(s)</span></div><p>Run measured two-pass EBU R128 loudness normalization. Each source gets a private 48 kHz / 24-bit PCM WAV master with measured loudness evidence. Originals remain unchanged; no paid AI provider is called.</p><form id="ev-audio-master-batch-form" class="ai-upscale-batch-controls"><div class="form-grid"><label>Integrated loudness · LUFS<input name="targetLufs" type="number" min="-24" max="-12" step="0.5" value="-16" required></label><label>Loudness range · LU<input name="targetLra" type="number" min="1" max="20" step="0.5" value="11" required></label><label>True-peak ceiling · dBTP<input name="truePeakDbtp" type="number" min="-9" max="-1" step="0.5" value="-1.5" required></label></div><fieldset><legend>Select original audio assets · up to 50</legend><div class="runtime-asset-select-list">'+audios.map(asset=>'<label class="runtime-asset-select"><input type="checkbox" name="sourceAssetIds" value="'+esc(asset.id)+'"><span><b>'+esc(asset.name)+'</b><small>'+esc(asset.mediaType)+' · '+(asset.size/1048576).toFixed(2)+' MB</small></span></label>').join("")+'</div></fieldset><button class="primary" type="submit" '+(state.status==="online"?"":"disabled")+'>Queue selected audio masters</button></form><small class="ai-upscale-footnote">Targets are validated before any job is written. Jobs are independently tracked, cancellable and retryable. Very short or silent audio may fail measurement rather than receive a misleading master.</small></section>';
}
function rebuildCreativeGraph(){
 const project=state.projects.find(item=>item.id===state.projectId);
 const workspace=state.creativeGraphWorkspace||{},production=project?.settings?.creativeProduction||{};
 if(!state.projectId||!project){state.creativeGraph=null;return;}
 state.creativeGraph=buildCreativeGraph({
  project:{id:project.id,name:project.name,brief:String(workspace.creativeProjects?.[0]?.brief||workspace.plan||"")},
  creativeDNA:production.creativeDNA||{},
  seriesPlans:Array.isArray(production.seriesPlans)?production.seriesPlans:[],
  shots:Array.isArray(workspace.shots)?workspace.shots:[],
  characters:Array.isArray(workspace.characters)?workspace.characters:[],
  assets:state.assets.filter(asset=>asset.projectId===project.id).map(asset=>({id:asset.id,name:asset.name,mediaType:asset.mediaType,sha256:asset.sha256,size:asset.size})),
  evidenceRecords:state.projectEvidenceRecords,
  timelines:state.creativeGraphTimelines
 });
}
function renderCreativeGraphPanel():string{
 const selectedAsset=state.assets.find(item=>item.id===state.evidenceAssetId);
 if(!state.projectId||!selectedAsset?.projectId)return "";
 const graph=state.creativeGraph;
 if(!graph)return '<section class="creative-graph-panel"><b>Creative dependency graph</b><p class="muted">Select a project and load its creative workspace to build the graph.</p></section>';
 const baseline=state.creativeGraphSnapshot;
 const comparison=baseline?.graph?compareCreativeGraphSnapshot(graph,baseline.graph):null;
 const nodeRows=graph.nodes.slice(0,40).map(node=>'<span class="creative-graph-node '+esc(node.type)+' '+esc(node.status)+'"><b>'+esc(node.type.replaceAll("_"," "))+'</b> '+esc(node.label)+'</span>').join("");
 const stale=comparison?.potentiallyStaleIds||[];
 return '<section class="creative-graph-panel"><div class="creative-graph-heading"><div><small class="eyebrow">CREATIVE TRACEABILITY</small><h3>Creative dependency graph</h3><p>Explicit links between project intent, shots, characters, source assets and reviewed evidence. Project membership is shown separately from authored links.</p></div><button type="button" class="secondary" data-ev-graph-save>Save review baseline</button></div><div class="creative-graph-metrics"><div><b>'+graph.nodes.length+'</b><small>Nodes</small></div><div><b>'+graph.edges.length+'</b><small>Links</small></div><div><b>'+graph.unlinkedShots.length+'</b><small>Unlinked shots</small></div><div><b>'+graph.unlinkedEvidence.length+'</b><small>Evidence gaps</small></div><div><b>'+graph.counts.timeline+'</b><small>Timelines</small></div><div><b>'+graph.counts.clip+'</b><small>Timeline clips</small></div></div><div class="creative-graph-nodes">'+(nodeRows||'<span class="muted">No connected production records yet.</span>')+'</div>'+(graph.nodes.length>40?'<small class="muted">Showing 40 of '+graph.nodes.length+' graph nodes.</small>':"")+(baseline?'<p class="creative-graph-baseline">Saved baseline · revision '+esc(baseline.revision)+' · '+esc(String(baseline.graphHash||"").slice(0,16))+'…</p>':'<p class="muted">No review baseline has been saved for this project.</p>')+(comparison?'<div class="creative-graph-diff"><b>Baseline comparison</b><span>'+comparison.changedNodeIds.length+' changed · '+comparison.addedNodeIds.length+' added · '+comparison.removedNodeIds.length+' removed · '+stale.length+' potentially stale</span>'+(stale.length?'<small>Review downstream items: '+esc(stale.slice(0,12).join(", "))+'</small>':'<small>No downstream review candidates identified.</small>')+'</div>':"")+'</section>';
}
function renderEvidencePanel():string{
 if(!state.evidenceAssetId)return "";
 const asset=state.assets.find(item=>item.id===state.evidenceAssetId);
 if(!asset)return "";
 const projectId=asset.projectId||"",role=state.projects.find(item=>item.id===projectId)?.access_role||"";
 const canReview=!projectId||["owner","editor","reviewer"].includes(role);
 const records=state.evidenceRecords.map(record=>'<article class="evidence-record"><div class="evidence-record-head"><b>'+esc(record.kind||"Evidence")+'</b><span class="evidence-status '+esc(record.status||"submitted")+'">'+esc(String(record.status||"submitted").replaceAll("_"," "))+'</span></div><p>'+esc(record.claim||"")+'</p><small>Source: '+esc(record.sourceAssetName||asset.name)+' · SHA-256 '+esc(String(record.sourceSha256||"").slice(0,16))+'… · Target: '+esc(record.target?.type||"unknown")+' / '+esc(record.target?.id||"")+'</small>'+(record.reviewNote?'<p class="evidence-review-note">Reviewer note: '+esc(record.reviewNote)+'</p>':"")+(canReview&&["submitted","needs_review"].includes(record.status)?'<div class="evidence-review-controls"><select data-evidence-status="'+esc(record.id)+'"><option value="verified">Verify evidence</option><option value="rejected">Reject evidence</option><option value="needs_review">Needs more review</option></select><textarea data-evidence-note="'+esc(record.id)+'" rows="2" minlength="8" placeholder="Explain the review decision (at least 8 characters)"></textarea><button type="button" data-ev-evidence-review="'+esc(record.id)+'">Save review decision</button></div>':"")+'</article>').join("");
 const targetDefault=projectId||asset.id,targetType=projectId?"project":"asset";
 return '<section class="evidence-ledger-panel" aria-label="Asset evidence ledger"><p class="evidence-storage-note">Production evidence writes require an operator-confirmed persistent data volume. Temporary or unverified production storage is rejected to protect review history.</p><div class="evidence-ledger-heading"><div><small class="eyebrow">PROVENANCE & REVIEW</small><h3>Evidence ledger</h3><p>Evidence is linked to this exact source file and its SHA-256. A reviewer decision records review status; it does not prove the claim by itself.</p></div><button type="button" class="secondary" data-ev-evidence-close>Close</button></div>'+(state.evidenceError?'<p class="evidence-error">'+esc(state.evidenceError)+'</p>':"")+(state.evidenceLoading?'<p class="muted">Loading evidence records…</p>':'')+'<form id="ev-evidence-form" class="evidence-submit-form"><input type="hidden" name="assetId" value="'+esc(asset.id)+'"><label>Evidence target<select name="targetType"><option value="'+targetType+'">'+(targetType==="project"?"Current project":"This asset")+'</option><option value="shot">Shot</option><option value="scene">Scene</option><option value="timeline">Timeline</option><option value="asset">Another asset</option></select></label><label>Target ID<input name="targetId" value="'+esc(targetDefault)+'" required maxlength="160"></label><label>Evidence kind<input name="kind" value="source_reference" required maxlength="64"></label><label>Claim or observation<textarea name="claim" rows="3" minlength="8" maxlength="1200" required placeholder="Describe what this source is evidence for"></textarea></label><div class="evidence-form-grid"><label>Method<input name="method" maxlength="120" placeholder="How it was observed"></label><label>Source reference<input name="sourceRef" maxlength="1000" placeholder="Capture ID, document reference, etc."></label><label>Observed at<input name="observedAt" type="datetime-local"></label></div><button type="submit" class="primary">Submit for review</button></form><div class="evidence-record-list"><div class="evidence-record-list-heading"><b>Recorded evidence</b><span>'+state.evidenceRecords.length+' record(s)</span></div>'+(records||'<div class="empty">No evidence records are attached to this source yet.</div>')+'</div></section>'+renderCreativeGraphPanel();
}
function renderAssets(){
 if(!state.assets.length)return '<div class="empty">No stored media yet. Upload a source file to begin.</div>';
 return '<div class="runtime-assets">'+state.assets.map(a=>{
  const isVideo=a.mediaType.startsWith("video/"),isAudio=a.mediaType.startsWith("audio/"),isImage=a.mediaType.startsWith("image/");
  const file="/api/assets/"+esc(a.id)+"/file";
  const preview=isImage?'<img loading="lazy" src="'+file+'" alt="">':isVideo?'<video controls preload="metadata" src="'+file+'"></video>':isAudio?'<audio controls preload="metadata" src="'+file+'"></audio>':'<a href="'+file+'" target="_blank" rel="noopener">Open file</a>';
  const sourceAsset=a.derivativeOf?state.assets.find(item=>item.id===a.derivativeOf):undefined;
  const processing=a.metadata&&typeof a.metadata==="object"&&a.metadata.processing&&typeof a.metadata.processing==="object"?a.metadata.processing as Record<string,unknown>:{};
  const tileSummary=Number.isInteger(processing.tile)?" · tile "+(processing.tile===0?"auto":String(processing.tile))+(Number.isInteger(processing.requestedTile)&&processing.requestedTile!==processing.tile?" (requested "+(processing.requestedTile===0?"auto":String(processing.requestedTile))+")":""):"";
  const tileFallbackSummary=processing.tileFallbackUsed===true?" · VRAM fallback "+(Array.isArray(processing.tileAttempts)?processing.tileAttempts.map(String).join(" → "):"applied"):"";
  const lineage=sourceAsset&&isImage?'<section class="asset-comparison"><div class="eyebrow">SOURCE / ENHANCED REVIEW</div><div class="asset-compare-wipe" data-ev-compare style="--ev-compare:50%"><div class="asset-compare-stage"><img class="asset-compare-source" loading="lazy" src="/api/assets/'+esc(sourceAsset.id)+'/file" alt="Original source image"><div class="asset-compare-enhanced"><img loading="lazy" src="'+file+'" alt="Enhanced derivative image"></div><span class="asset-compare-divider" aria-hidden="true"></span><span class="asset-compare-tag asset-compare-tag-source">ORIGINAL</span><span class="asset-compare-tag asset-compare-tag-enhanced">ENHANCED</span></div><label class="asset-compare-control"><span>Drag to compare original and enhanced</span><input type="range" min="0" max="100" value="50" data-ev-compare-slider aria-label="Reveal enhanced image over original" aria-valuetext="50% enhanced revealed"></label><div class="asset-compare-links"><a href="/api/assets/'+esc(sourceAsset.id)+'/file" target="_blank" rel="noopener">Open original</a><a href="'+file+'" target="_blank" rel="noopener">Open enhanced</a></div></div><p>'+esc(processing.method||"Processed derivative")+' · '+esc(processing.model||"model not recorded")+' · '+esc(processing.scale?String(processing.scale)+"×":"scale not recorded")+(processing.dimensionsVerified?" · dimensions verified":"")+tileSummary+tileFallbackSummary+'</p><small>Original SHA-256: '+esc(sourceAsset.sha256.slice(0,16))+'… · Enhanced SHA-256: '+esc(a.sha256.slice(0,16))+'…</small></section>':'';
  const c2paAction=(isImage||isVideo||isAudio)?(C2PA_SUPPORTED_MEDIA_TYPES.has(a.mediaType)?'<button data-ev-c2pa="'+esc(a.id)+'">Inspect Content Credentials</button>':'<small class="c2pa-unsupported-note">C2PA inspection is not supported for this media format.</small>'):"";
  const actions='<a class="download-output" href="'+file+'" target="_blank" rel="noopener">Open original</a>'+c2paAction+'<button type="button" data-ev-evidence-open="'+esc(a.id)+'">Evidence ledger</button>'+(state.projectId&&["owner","editor","reviewer"].includes(state.projects.find(p=>p.id===state.projectId)?.access_role||"")?'<button data-ev-review-asset="'+esc(a.id)+'">Review asset</button>':'')+'<button data-ev-job="media.probe" data-ev-asset="'+esc(a.id)+'">Inspect</button>'+(isVideo?renderVideoAiUpscaleControls(a.id)+'<button data-ev-job="media.thumbnail" data-ev-asset="'+esc(a.id)+'">Extract frame</button><button data-ev-job="media.proxy" data-ev-asset="'+esc(a.id)+'">Create proxy</button><button data-ev-job="media.audio_extract" data-ev-asset="'+esc(a.id)+'">Extract audio</button><button data-ev-job="media.denoise" data-ev-asset="'+esc(a.id)+'" data-ev-luma="4" data-ev-chroma="3">Denoise</button><button data-ev-job="media.color" data-ev-asset="'+esc(a.id)+'" data-ev-brightness="0" data-ev-contrast="1" data-ev-saturation="1">Color correction</button><button data-ev-job="media.resize" data-ev-asset="'+esc(a.id)+'" data-ev-width="1920" data-ev-height="1080" data-ev-fit="contain">Reframe 16:9</button><button data-ev-job="media.interpolate" data-ev-asset="'+esc(a.id)+'" data-ev-fps="30">Interpolate 30 fps</button><button data-ev-job="media.upscale" data-ev-asset="'+esc(a.id)+'" data-ev-width="2560" data-ev-height="1440" data-ev-algorithm="lanczos">Scale to QHD · Lanczos</button><button data-ev-job="media.upscale" data-ev-asset="'+esc(a.id)+'" data-ev-width="2560" data-ev-height="1440" data-ev-algorithm="spline36" data-ev-sharpness="0.5">Scale to QHD · Spline + sharpen</button><button data-ev-job="media.upscale" data-ev-asset="'+esc(a.id)+'" data-ev-width="3840" data-ev-height="2160" data-ev-algorithm="lanczos">Scale to 4K · Lanczos</button>':isAudio?'<button data-ev-job="media.probe" data-ev-asset="'+esc(a.id)+'">Inspect audio</button><button data-ev-job="media.audio-clean" data-ev-asset="'+esc(a.id)+'" data-ev-noise-floor="-25" data-ev-target-lufs="-16">Clean speech & normalize</button>':isImage?renderAiUpscaleControls(a.id):'');
  const batchSelect=isImage&&!a.derivativeOf&&(a.projectId||null)===(state.projectId||null)?'<label class="ai-upscale-batch-select"><input type="checkbox" data-ev-batch-asset="'+esc(a.id)+'"> Include in batch image enhancement</label>':isVideo&&!a.derivativeOf&&(a.projectId||null)===(state.projectId||null)?'<label class="ai-upscale-batch-select"><input type="checkbox" data-ev-batch-media-asset="'+esc(a.id)+'"> Include in batch video finishing</label>':"";
  return '<article class="runtime-asset"><div class="runtime-asset-preview">'+preview+'</div><div class="runtime-asset-info"><b>'+esc(a.name)+'</b><small>'+Math.max(1,Math.round(a.size/1024))+' KB · '+esc(a.mediaType)+'</small><code>'+esc(a.sha256.slice(0,20))+'…</code>'+(a.derivativeOf?'<small>Derivative of '+esc(sourceAsset?.name||a.derivativeOf)+'</small>':'')+batchSelect+'</div>'+lineage+renderMediaQualityReport(a)+renderC2paInspection(a.id)+'<div class="runtime-asset-actions">'+actions+'</div></article>';
 }).join("")+'</div>'+renderEvidencePanel();
}
function renderCloudAssets(){
 if(!state.cloudAssets.length)return '<div class="empty">No private cloud assets are stored in this project yet. Cloud uploads remain separate from local preview storage.</div>';
 return '<div class="runtime-assets">'+state.cloudAssets.map(asset=>{
  const url=asset.downloadUrl?esc(asset.downloadUrl):"";
  const isVideo=asset.mediaType.startsWith("video/"),isAudio=asset.mediaType.startsWith("audio/"),isImage=asset.mediaType.startsWith("image/");
  const preview=url?(isImage?'<img loading="lazy" src="'+url+'" alt="">':isVideo?'<video controls preload="metadata" src="'+url+'"></video>':isAudio?'<audio controls preload="metadata" src="'+url+'"></audio>':'<a href="'+url+'" target="_blank" rel="noopener noreferrer">Open file</a>'):'<div class="empty">Secure download link unavailable. Refresh to retry.</div>';
  const probeJob=state.cloudMediaJobs.find(job=>job.job_type==="media.probe"&&job.status==="succeeded"&&job.output?.sourceAssetId===asset.id&&job.output?.metadata&&typeof job.output.metadata==="object"&&!Array.isArray(job.output.metadata));
  const reportAsset=probeJob?{...asset,metadata:{...(asset.metadata||{}),probe:probeJob.output!.metadata as Record<string,unknown>}}:asset;
  const mediaActions=state.cloudMediaJobsEnabled?'<button data-ev-cloud-job="media.probe" data-ev-cloud-asset="'+esc(asset.id)+'">Inspect</button>'+(isVideo?'<button data-ev-cloud-job="media.thumbnail" data-ev-cloud-asset="'+esc(asset.id)+'">Extract thumbnail</button><button data-ev-cloud-job="media.proxy" data-ev-cloud-asset="'+esc(asset.id)+'">Create proxy</button><button data-ev-cloud-job="media.denoise" data-ev-cloud-asset="'+esc(asset.id)+'">Denoise video</button>':'')+(isAudio?'<button data-ev-cloud-job="media.audio-clean" data-ev-cloud-asset="'+esc(asset.id)+'">Clean audio</button>':''):'';
  return '<article class="runtime-asset"><div class="runtime-asset-preview">'+preview+'</div><div class="runtime-asset-info"><b>'+esc(asset.name)+'</b><small>'+Math.max(1,Math.round(asset.size/1024))+' KB · '+esc(asset.mediaType)+' · PRIVATE CLOUD</small><code>'+esc(asset.sha256.slice(0,20))+'…</code></div>'+renderMediaQualityReport(reportAsset)+'<div class="runtime-asset-actions">'+(url?'<a class="download-output" href="'+url+'" target="_blank" rel="noopener noreferrer">Open secure original</a>':'')+mediaActions+'<button data-ev-cloud-remove="'+esc(asset.id)+'">Archive cloud asset</button></div></article>';
 }).join("")+'</div>';
}
function renderCloudMediaJobs(){
 if(!state.cloudMediaJobsEnabled)return '<div class="notice">Cloud processing remains disabled until an isolated worker is deployed and its private storage, queue and authorization checks are verified.</div>';
 if(!state.cloudMediaJobs.length)return '<div class="empty">No cloud processing jobs yet. Choose an operation on a private cloud asset above.</div>';
 return '<div class="runtime-jobs" aria-live="polite">'+state.cloudMediaJobs.map(job=>{
  const progress=Math.max(0,Math.min(100,Number(job.progress)||0));
  const cancelRequested=Boolean(job.cancel_requested_at);
  const status=cancelRequested?"CANCELLATION REQUESTED":String(job.status||"unknown").toUpperCase();
  const attempt=Number.isSafeInteger(job.attempt_count)&&Number(job.attempt_count)>0?' · attempt '+Number(job.attempt_count):"";
  const error=job.error?.message?'<small class="muted">'+esc(job.error.code||"JOB_ERROR")+' · '+esc(job.error.message)+'</small>':"";
  const completed=job.completed_at?'<small>Finished '+esc(fmt(job.completed_at))+'</small>':"";
  const cancelButton=["queued","processing"].includes(job.status)&&!cancelRequested?'<button class="secondary" data-ev-cloud-cancel="'+esc(job.id)+'">Cancel job</button>':"";
  return '<article class="runtime-job" data-cloud-job-status="'+esc(job.status)+'"><div class="runtime-job-main"><b>'+esc(job.job_type.replaceAll("media.","").replaceAll("-"," "))+'</b><small>'+esc(status)+' · '+progress+'%'+attempt+'</small><div class="progress" role="progressbar" aria-label="Cloud job progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+progress+'"><i style="width:'+progress+'%"></i></div><small>'+esc(job.id)+' · '+esc(fmt(job.created_at))+'</small>'+completed+error+cancelButton+'</div></article>';
 }).join("")+'</div>';
}
async function refreshCloudMediaJobs(){
 if(cloudJobPollingBusy||!state.user||!state.cloudMediaReady||!state.cloudMediaJobsEnabled||!state.cloudProjectId)return;
 if(document.visibilityState!=="visible"||!document.querySelector<HTMLElement>('#runtime-workspace[data-runtime-view="library"]'))return;
 const scope=cloudAssetProjectQuery(state.cloudProjectId);if(!scope)return;
 cloudJobPollingBusy=true;
 try{
  const response=await apiRequest<{jobs:CloudRuntimeJob[]}>("/api/cloud/jobs"+scope);
  const next=Array.isArray(response.jobs)?response.jobs:[];
  const finished=hasCloudJobFinished(state.cloudMediaJobs,next);
  state.cloudMediaJobs=next;
  if(finished){
   await refresh();
   paint();
   return;
  }
  const list=document.querySelector<HTMLElement>("#cloud-media-jobs-list");
  if(list)list.innerHTML=renderCloudMediaJobs();
  const count=document.querySelector<HTMLElement>("#cloud-media-job-count");
  if(count)count.textContent=state.cloudMediaJobs.length+" recent jobs";
  const status=document.querySelector<HTMLElement>("#cloud-media-job-refresh-status");
  if(status)status.textContent="Live · updated "+new Date().toLocaleTimeString();
 }catch{
  const status=document.querySelector<HTMLElement>("#cloud-media-job-refresh-status");
  if(status)status.textContent="Refresh unavailable · showing the last known job status";
 }finally{
  cloudJobPollingBusy=false;
 }
}
function startCloudJobPolling(){
 if(!cloudJobPollingTimer)cloudJobPollingTimer=setInterval(()=>{void refreshCloudMediaJobs();},5000);
}
function renderCloudUploadQueue(){
 if(!state.cloudUploadItems.length&&!state.cloudUploadRejected.length)return "";
 const counts=state.cloudUploadItems.reduce((result,item)=>{result[item.status]=(result[item.status]||0)+1;return result;},{queued:0,uploading:0,succeeded:0,failed:0,cancelled:0} as Record<string,number>);
 const rows=state.cloudUploadItems.map(item=>{
  const status=item.status.toUpperCase();
  return '<div class="runtime-job"><div class="runtime-job-main"><b>'+esc(item.file.name)+'</b><small>'+Math.max(1,Math.ceil(item.file.size/1024))+' KB · '+esc(status)+'</small>'+(item.error?'<small class="muted">'+esc(item.error)+'</small>':'')+'</div></div>';
 }).join("");
 const rejected=state.cloudUploadRejected.map(item=>'<div class="runtime-job"><div class="runtime-job-main"><b>'+esc(item.name)+'</b><small class="muted">NOT QUEUED · '+esc(item.reason)+'</small></div></div>').join("");
 const summary=counts.succeeded+' uploaded · '+counts.uploading+' uploading · '+counts.queued+' queued · '+counts.failed+' failed · '+counts.cancelled+' cancelled';
 const controls=(cloudUploadBusy?'<button type="button" class="secondary" data-ev-cloud-upload-cancel>Cancel remaining uploads</button>':counts.failed?'<button type="button" class="secondary" data-ev-cloud-upload-retry>Retry failed uploads</button>':"");
 return '<section class="panel" id="ev-cloud-upload-queue"><div class="runtime-section-heading"><div><div class="eyebrow">UPLOAD ACTIVITY</div><h3>Private upload queue</h3></div><span>'+state.cloudUploadItems.length+' accepted</span></div><p>'+esc(summary)+'</p>'+controls+rows+rejected+'</section>';
}
function updateCloudUploadQueueView(){
 const container=document.querySelector<HTMLElement>("#ev-cloud-upload-queue");
 if(container){const wrapper=document.createElement("div");wrapper.innerHTML=renderCloudUploadQueue();container.replaceWith(wrapper.firstElementChild||document.createElement("div"));}
}
async function startCloudUploadBatch(items:RuntimeCloudUploadItem[],projectId:string){
 if(cloudUploadBusy||!items.length)return;
 cloudUploadBusy=true;
 const controller=new AbortController();cloudUploadAbortController=controller;
 updateCloudUploadQueueView();
 const results=await runCloudUploadQueue(items,async(file,signal)=>{
  await apiRequest("/api/cloud/assets",{method:"POST",headers:{"content-type":file.type,"x-file-name":encodeURIComponent(file.name),"x-project-id":projectId},body:file,signal});
 },{signal:controller.signal,concurrency:3,onUpdate(updated){
  const index=state.cloudUploadItems.findIndex(item=>item.id===updated.id);
  if(index>=0)state.cloudUploadItems[index]=updated;
  updateCloudUploadQueueView();
 }});
 for(const result of results){
  const index=state.cloudUploadItems.findIndex(item=>item.id===result.id);
  if(index>=0)state.cloudUploadItems[index]=result;
 }
 cloudUploadBusy=false;cloudUploadAbortController=null;
 const succeeded=results.filter(item=>item.status==="succeeded").length;
 const failed=results.filter(item=>item.status==="failed").length;
 state.message=succeeded+" private file(s) uploaded successfully."+(failed?" "+failed+" failed; retry is available.":"")+(results.some(item=>item.status==="cancelled")?" Remaining uploads were cancelled.":"");
 if(succeeded)await refresh();
 paint();
}
function renderCloudAssetLibrary(){
 if(!state.cloudMediaReady)return '<section class="panel"><div class="eyebrow">PRIVATE CLOUD STORAGE</div><h3>Cloud originals · not connected</h3><p>Local media storage remains available. Cloud uploads and signed downloads stay disabled until this environment passes the authenticated isolated-database and private-bucket readiness checks.</p></section>';
 const projectOptions=state.cloudProjects.map(project=>'<option value="'+esc(project.id)+'" '+(project.id===state.cloudProjectId?'selected':'')+'>'+esc(project.name)+'</option>').join("");
 const projectPicker=state.cloudProjects.length?'<label>Cloud project<select id="ev-cloud-project-select"><option value="">Select a cloud project</option>'+projectOptions+'</select></label>':'<div class="notice">Create a cloud project in the Cloud Projects workspace before uploading media. Unassigned cloud uploads are disabled so assets cannot become detached from the editor project.</div>';
 const upload=state.cloudProjectId?'<label class="upload primary">＋ Upload to selected cloud project<input id="ev-cloud-upload" type="file" multiple accept="image/*,video/*,audio/*,application/pdf,text/plain"></label>':'<button class="secondary" disabled>＋ Upload unavailable · select a cloud project</button>';
 return '<section class="panel"><div class="runtime-section-heading"><div><div class="eyebrow">PRIVATE PROJECT MEDIA</div><h3>Cloud project originals</h3></div><span>'+state.cloudAssets.length+' cloud assets</span></div><p>Uploads are stored against the selected cloud project, so the same assets are available in its cloud timeline editor. Local project IDs and local disk assets remain separate.</p>'+projectPicker+upload+'<small>Up to 50 files per batch · three concurrent uploads · 250 MiB maximum per file · server-side signature validation · project-role authorization · short-lived signed downloads</small>'+renderCloudUploadQueue()+renderCloudAssets()+'</section><section class="panel"><div class="runtime-section-heading"><div><div class="eyebrow">CLOUD WORKER QUEUE</div><h3>Private cloud processing</h3></div><div><span id="cloud-media-job-count">'+state.cloudMediaJobs.length+' recent jobs</span> <button type="button" class="secondary" data-ev-cloud-jobs-refresh '+(state.cloudMediaJobsEnabled?'':'disabled')+'>↻ Refresh queue</button></div></div><small id="cloud-media-job-refresh-status">Auto-refreshes every 5 seconds while this library is open.</small><div id="cloud-media-jobs-list">'+renderCloudMediaJobs()+'</div></section>';
}
async function loadNeonWorkflowAssets(projectId=state.cloudProjectId){
 const sequence=++neonWorkflowAssetLoadSequence;
 if(!projectId){state.neonWorkflowAssets=[];state.neonWorkflowAssetsError="";state.neonWorkflowAssetDownloadUrls={};state.neonWorkflowAssetDownloadExpiresAt={};state.neonWorkflowAssetsLoading=false;return;}
 const scope=cloudAssetProjectQuery(projectId,100);
 if(!scope){state.neonWorkflowAssets=[];state.neonWorkflowAssetsError="Select a valid cloud project to load its private asset library.";state.neonWorkflowAssetDownloadUrls={};state.neonWorkflowAssetDownloadExpiresAt={};state.neonWorkflowAssetsLoading=false;return;}
 state.neonWorkflowAssetsLoading=true;state.neonWorkflowAssets=[];state.neonWorkflowAssetDownloadUrls={};state.neonWorkflowAssetDownloadExpiresAt={};
 try{
  const response=await apiRequest<{assets:NeonWorkflowAsset[]}>("/api/cloud/workflow-assets"+scope);
  if(sequence!==neonWorkflowAssetLoadSequence||projectId!==state.cloudProjectId)return;
  state.neonWorkflowAssets=Array.isArray(response.assets)?response.assets:[];
  state.neonWorkflowAssetsError="";
 }catch(error){
  if(sequence!==neonWorkflowAssetLoadSequence||projectId!==state.cloudProjectId)return;
  state.neonWorkflowAssets=[];
  state.neonWorkflowAssetsError=error instanceof Error?error.message:"The Neon workflow asset library is not available in this environment.";
 }finally{if(sequence===neonWorkflowAssetLoadSequence)state.neonWorkflowAssetsLoading=false;}
}
function renderNeonWorkflowUploadQueue(){
 if(!state.neonWorkflowUploadItems.length)return "";
 return '<div class="neon-workflow-upload-queue">'+state.neonWorkflowUploadItems.map(item=>
  '<div class="neon-workflow-upload-row"><div><b>'+esc(item.file.name)+'</b><small>'+esc(item.status)+(item.error?' · '+esc(item.error):'')+'</small></div><span>'+Math.round(item.progress||0)+'%</span><progress max="100" value="'+Math.round(item.progress||0)+'"></progress></div>'
 ).join("")+'</div>';
}
function renderNeonWorkflowAssetLibrary(){
 const options=state.cloudProjects.map(project=>'<option value="'+esc(project.id)+'" '+(project.id===state.cloudProjectId?"selected":"")+'>'+esc(project.name)+'</option>').join("");
 const picker=state.cloudMediaReady?'<small>Using the selected cloud project above. Change the project there to switch this library.</small>':
  state.cloudProjects.length?'<label>Cloud project<select id="ev-neon-workflow-project-select"><option value="">Select a project</option>'+options+'</select></label>':
  '<div class="notice">Create a durable cloud project before uploading workflow assets. <button type="button" class="secondary" data-tab="cloud">Open Cloud Projects</button></div>';
 const upload=state.cloudProjectId
  ?'<label class="upload primary">＋ Upload private workflow assets<input id="ev-neon-workflow-upload" type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/x-matroska,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/ogg,application/pdf,text/plain,text/vtt,application/json"></label>'
  :'<button class="secondary" disabled>＋ Upload unavailable · select a project</button>';
 const search=state.neonWorkflowAssetSearch.trim().toLowerCase();
 const visibleAssets=state.neonWorkflowAssets.filter(asset=>!search||asset.originalName.toLowerCase().includes(search)||asset.mediaType.toLowerCase().includes(search)||asset.sha256.toLowerCase().includes(search));
 const assets=visibleAssets.length?'<div class="asset-grid neon-workflow-asset-grid">'+visibleAssets.map(asset=>{
  const download=state.neonWorkflowAssetDownloadUrls[asset.id],expiresAt=state.neonWorkflowAssetDownloadExpiresAt[asset.id]||0;
  const linkReady=Boolean(download&&expiresAt>Date.now());
  let preview='<button type="button" class="secondary" data-ev-neon-asset-link="'+esc(asset.id)+'">'+(download?"Renew private link":"Get private link")+'</button>';
  if(linkReady&&asset.mediaType.startsWith("image/"))preview='<img class="neon-workflow-preview-image" src="'+esc(download)+'" loading="lazy" alt="'+esc(asset.originalName)+'">';
  else if(linkReady&&asset.mediaType.startsWith("video/"))preview='<video class="neon-workflow-preview-video" controls preload="none"><source src="'+esc(download)+'" type="'+esc(asset.mediaType)+'"></video>';
  else if(linkReady&&asset.mediaType.startsWith("audio/"))preview='<audio class="neon-workflow-preview-audio" controls preload="none" src="'+esc(download)+'"></audio>';
  const open=linkReady?'<a class="download-output" href="'+esc(download)+'" target="_blank" rel="noopener noreferrer">Open private file ↗</a>':"";
  return '<article class="asset-card neon-workflow-asset-card"><div class="asset-thumb">'+(linkReady?preview:(asset.mediaType.startsWith("image/")?"▧":asset.mediaType.startsWith("video/")?"▷":asset.mediaType.startsWith("audio/")?"♫":"▤"))+'</div><b>'+esc(asset.originalName)+'</b><small>'+esc(asset.mediaType)+' · '+(asset.byteSize/1024/1024).toFixed(2)+' MiB</small><small>SHA-256 '+esc(asset.sha256.slice(0,16))+'…</small><small>'+esc(new Date(asset.createdAt).toLocaleString())+'</small>'+open+(!linkReady?preview:"")+'</article>';
 }).join("")+'</div>':'<div class="empty-inline">'+(search?"No verified assets match this search.":"No verified workflow assets in this project yet. Upload a source file to begin.")+'</div>';
 const status=state.neonWorkflowAssetsLoading?'<div class="notice">Loading the private project asset library…</div>':state.neonWorkflowAssetsError?'<div class="notice error">'+esc(state.neonWorkflowAssetsError)+'</div>':'';
 const cancel=neonWorkflowUploadBusy?'<button type="button" class="secondary" data-ev-neon-upload-cancel>Cancel upload batch</button>':'';
 return '<section class="panel neon-workflow-asset-library"><div class="runtime-section-heading"><div><div class="eyebrow">NEON · PRIVATE WORKFLOW ASSETS</div><h3>Verified project asset library</h3></div><span>'+visibleAssets.length+' of '+state.neonWorkflowAssets.length+' ready assets</span></div><p>Assets are uploaded directly to private object storage, verified by SHA-256 and registered against the selected project. Previews and download links are issued only on request and expire automatically.</p>'+picker+upload+'<label class="neon-workflow-asset-search">Search this project library<input id="ev-neon-workflow-search" type="search" value="'+esc(state.neonWorkflowAssetSearch)+'" placeholder="Filename, media type or SHA-256"></label><div class="neon-workflow-asset-actions"><button type="button" class="secondary" data-ev-neon-assets-refresh '+(state.cloudProjectId?"":"disabled")+'>↻ Refresh assets</button>'+cancel+'</div>'+renderNeonWorkflowUploadQueue()+status+assets+'</section>';
}
async function startNeonWorkflowUploadBatch(items:RuntimeCloudUploadItem[],projectId:string){
 if(neonWorkflowUploadBusy||!items.length)return;
 neonWorkflowUploadBusy=true;
 const controller=new AbortController();neonWorkflowUploadAbortController=controller;
 state.neonWorkflowUploadItems=items;paint();
 const results=await runCloudUploadQueue(items,async(file,signal,onProgress)=>{
  await uploadNeonWorkflowFile({file,projectId,signal,onProgress});
 },{signal:controller.signal,concurrency:1,onUpdate(updated){
  if(!state.user)return;
  const index=state.neonWorkflowUploadItems.findIndex(item=>item.id===updated.id);
  if(index>=0)state.neonWorkflowUploadItems[index]=updated;
  paint();
 }});
 for(const result of results){
  const index=state.neonWorkflowUploadItems.findIndex(item=>item.id===result.id);
  if(index>=0)state.neonWorkflowUploadItems[index]=result;
 }
 neonWorkflowUploadBusy=false;neonWorkflowUploadAbortController=null;
 if(!state.user){state.neonWorkflowUploadItems=[];return;}
 const succeeded=results.filter(item=>item.status==="succeeded").length;
 const failed=results.filter(item=>item.status==="failed").length;
 state.message=succeeded+" private workflow asset(s) uploaded and verified."+(failed?" "+failed+" failed; review the error and retry.":"")+(results.some(item=>item.status==="cancelled")?" Remaining uploads were cancelled and handed to cleanup.":"");
 if(projectId===state.cloudProjectId)await loadNeonWorkflowAssets(projectId);
 paint();
}
async function refreshLocalJobs(){
 if(localJobPollingBusy||!state.user||state.status!=="online")return;
 if(document.visibilityState!=="visible"||!document.querySelector<HTMLElement>('#runtime-workspace[data-runtime-view="library"]'))return;
 localJobPollingBusy=true;
 try{
  const response=await apiRequest<{jobs:RuntimeJob[]}>("/api/jobs");
  const next=Array.isArray(response.jobs)?response.jobs:[];
  const prior=new Map(state.jobs.map(job=>[job.id,String(job.status||"").toLowerCase()]));
  const terminal=new Set(["completed","succeeded","failed","cancelled","canceled"]);
  const finished=next.some(job=>terminal.has(String(job.status||"").toLowerCase())&&prior.has(job.id)&&!terminal.has(prior.get(job.id)||""));
  state.jobs=next;
  if(finished){await refresh();paint();return;}
  const list=document.querySelector<HTMLElement>("#local-media-jobs-list");
  if(list)list.innerHTML=renderJobs();
  const status=document.querySelector<HTMLElement>("#local-media-job-refresh-status");
  if(status)status.textContent="Live · updated "+new Date().toLocaleTimeString();
 }catch{
  const status=document.querySelector<HTMLElement>("#local-media-job-refresh-status");
  if(status)status.textContent="Refresh unavailable · showing the last known job status";
 }finally{localJobPollingBusy=false;}
}
function startLocalJobPolling(){
 if(!localJobPollingTimer)localJobPollingTimer=setInterval(()=>{void refreshLocalJobs();},5000);
}
function renderJobs(){
 if(!state.jobs.length)return '<div class="empty">No jobs submitted. Media processing jobs will appear here with progress, events and output assets.</div>';
 return '<div class="runtime-jobs">'+state.jobs.map(j=>{
  const batchId=typeof j.input?.batchId==="string"?j.input.batchId:"";
  const batchIndex=Number.isSafeInteger(j.input?.batchIndex)?Number(j.input.batchIndex)+1:0;
  const batchTotal=Number.isSafeInteger(j.input?.batchTotal)?Number(j.input.batchTotal):0;
  const batchOperation=typeof j.input?.batchOperation==="string"?j.input.batchOperation.replace("media.","").replaceAll("-"," "):"image enhancement";
  const batchMeta=batchId?'<small class="runtime-job-batch">Batch '+esc(batchId.slice(0,8))+' · '+esc(batchOperation)+' · item '+(batchIndex||"—")+'/'+(batchTotal||"—")+'</small>':"";
  const retryMeta=Number.isSafeInteger(j.input?.retrySequence)?'<small class="runtime-job-batch">Retry #'+Number(j.input.retrySequence)+' · of '+esc(String(j.input.retryOfJobId||"").slice(0,8))+'</small>':"";
  const canWriteJob=!j.projectId||["owner","editor"].includes(state.projects.find(project=>project.id===j.projectId)?.access_role||"");
  return '<article class="runtime-job"><div class="runtime-job-heading"><b>'+esc(j.jobType)+'</b><span class="job-status '+esc(j.status)+'">'+esc(j.status)+'</span></div>'+batchMeta+retryMeta+'<code>'+esc(j.id)+'</code><div class="progress"><i style="width:'+Math.max(0,Math.min(100,j.progress))+'%"></i></div><small>'+Math.round(j.progress)+'% · '+fmt(j.createdAt)+'</small>'+(j.error?'<p class="job-error">'+esc(j.error.code||"ERROR")+' · '+esc(j.error.message||"")+'</p>':'')+(j.status==="queued"||j.status==="running"?'<button data-ev-cancel="'+esc(j.id)+'">Cancel</button>':'')+(j.status==="failed"&&canWriteJob&&["media.probe","media.thumbnail","media.transcode","media.audio_extract","media.audio-clean","media.audio-master","media.proxy","media.denoise","media.color","media.resize","media.interpolate","media.upscale","timeline.render"].includes(j.jobType)?'<button class="secondary" data-ev-retry="'+esc(j.id)+'">Retry job</button>':"")+((j.output&&typeof j.output==="object"&&"outputAsset" in j.output&&j.output.outputAsset&&typeof j.output.outputAsset==="object"&&"id" in j.output.outputAsset)?'<a class="download-output" href="/api/assets/'+esc((j.output.outputAsset as {id:string}).id)+'/file">Download output · '+esc((j.output.outputAsset as {name?:string}).name||"media file")+'</a>':'')+'</article>';
 }).join("")+'</div>';
}
function persistenceNoticeMarkup(){
 const readiness=describePersistenceReadiness({dataDirectory:state.dataDirectoryPersistence,database:state.databaseMode,storage:state.storageMode,cloudProjectsDurable:state.cloudProjectsDurable,creativeArtifactsDurable:state.creativeArtifactsDurable,cloudMediaReady:state.cloudMediaReady,cloudMediaStorageProvider:state.cloudMediaStorageProvider});
 if(readiness.level==="ready")return "";
 return '<div class="notice" role="status" data-persistence-readiness="'+readiness.level+'"><b>'+esc(readiness.title)+'</b><p>'+esc(readiness.message)+'</p>'+(readiness.details.length?'<ul>'+readiness.details.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul>':"")+'</div>';
}

function capabilityReadinessMarkup(){
 const items=describeRuntimeCapabilities({authMode:state.authMode,authSessionReady:state.authSessionReady,authSessionEncrypted:state.authSessionEncrypted,cloudMediaReady:state.cloudMediaReady,cloudMediaJobsEnabled:state.cloudMediaJobsEnabled,textGatewayEnabled:state.textGatewayEnabled,textGatewayConfigured:state.textGatewayConfigured,imageGatewayEnabled:state.imageGatewayEnabled,imageGatewayConfigured:state.imageGatewayConfigured,ffmpeg:state.ffmpeg,ffprobe:state.ffprobe,billingEnabled:state.billingEnabled,billingProviderConfigured:state.billingProviderConfigured,billingWebhookConfigured:state.billingWebhookConfigured,billingProviderMode:state.billingProviderMode,cloudVideoWorker:state.cloudVideoWorker});
 const counts=items.reduce((acc,item)=>{acc[item.state]=(acc[item.state]||0)+1;return acc;},{ready:0,limited:0,disabled:0,blocked:0} as Record<string,number>);
 return '<section class="panel" data-runtime-capability-readiness><div class="eyebrow">LIVE SERVICE READINESS</div><h3>What is actually enabled</h3><div class="runtime-summary"><div><small>Ready</small><b>'+counts.ready+'</b></div><div><small>Limited</small><b>'+counts.limited+'</b></div><div><small>Disabled</small><b>'+counts.disabled+'</b></div><div><small>Blocked</small><b>'+counts.blocked+'</b></div></div><div class="engine-grid">'+items.map(item=>'<div class="engine" data-capability="'+esc(item.id)+'" data-state="'+item.state+'"><i></i><b>'+esc(item.label)+' · '+esc(item.state.toUpperCase())+'</b><small>'+esc(item.detail)+'</small></div>').join('')+'</div><p class="runtime-engine-note">Read-only status from the server health contract. A ready configuration does not bypass project permissions, human approvals, spending limits or provider-specific release gates.</p></section>';
}

export function renderRuntimeWorkspace(){
 return '<div id="runtime-workspace" data-runtime-view="runtime"><div class="runtime-toolbar">'+statusMarkup()+'<button class="secondary" data-ev-action="refresh">↻ Refresh</button>'+(state.user?'<button class="secondary" data-ev-action="logout">Sign out · '+esc(state.user.email)+'</button>':'')+'</div>'+
 (state.status==="offline"?'<div class="notice">The local API is not reachable. Start the complete stack with <code>npm run dev</code>. Planning workspaces remain available; uploads and processing require the API.</div>':'')+
 (state.status==="auth-required"?'<div class="notice">Sign in to activate persistent project and media storage. Other planning workspaces remain available.</div>':'')+
 persistenceNoticeMarkup()+
 capabilityReadinessMarkup()+
 '<div class="runtime-summary"><div><small>Projects</small><b>'+state.projects.length+'</b></div><div><small>Stored assets</small><b>'+state.assets.length+'</b></div><div><small>Jobs</small><b>'+state.jobs.length+'</b></div><div><small>Local media tools</small><b>'+(state.ffmpeg&&state.ffprobe?"Ready":state.ffprobe?"Probe only":"Not detected")+'</b></div></div>'+
 '<div class="runtime-two-col"><section class="panel"><div class="eyebrow">PROJECT REGISTRY</div><h3>Persistent projects</h3><form id="ev-project-form"><label>New project name</label><input name="name" required maxlength="160" placeholder="Campaign, film, episode or client project"><button class="primary">Create project</button></form><label>Current project</label><select id="ev-project-select">'+projectOptions()+'</select><div class="runtime-project-list">'+state.projects.map(p=>'<div><b>'+esc(p.name)+'</b><small>'+esc(p.id)+'</small></div>').join("")+'</div></section>'+
 '<section class="panel"><div class="eyebrow">MEDIA INGEST</div><h3>Upload original media</h3><p>Originals are stored unchanged. Uploads receive a SHA-256 checksum and remain private to this account.</p>'+(state.localAssetUploadsAllowed?'<label class="upload primary">＋ Select media<input id="ev-upload" type="file" multiple accept="image/*,video/*,audio/*,application/pdf,text/plain"></label><small>250 MiB maximum per file · supported image, video, audio and document types</small>':'<div class="notice" role="status" data-local-upload-readiness="blocked"><b>Local uploads are disabled</b><p>'+esc(state.localAssetUploadBlockReason)+'</p><p>Uploads will be re-enabled after persistent storage is explicitly verified and required by the server.</p>'+(state.cloudMediaReady?'<p>Private cloud media uploads remain a separate capability when an authorized cloud project is available.</p>':'')+'</div>')+'<p class="runtime-engine-note">FFmpeg: '+(state.ffmpeg?"available":"not detected")+' · FFprobe: '+(state.ffprobe?"available":"not detected")+'</p></section></div>'+renderProjectMembers()+
 '<section class="panel"><div class="eyebrow">REMOTE AI USAGE GUARDRAIL</div><h3>Request allowance</h3>'+(state.remoteUsage?('<div class="runtime-summary"><div><small>Used · rolling 24h</small><b>'+state.remoteUsage.used+'</b></div><div><small>Daily limit</small><b>'+(state.remoteUsage.limit===null?"Config error":state.remoteUsage.limit)+'</b></div><div><small>Remaining</small><b>'+(state.remoteUsage.remaining===null?"—":state.remoteUsage.remaining)+'</b></div><div><small>Remote execution</small><b>'+(state.remoteUsage.configurationValid?(state.remoteUsage.remoteDisabled?"Disabled by limit":"Guarded"):"Blocked · invalid config")+'</b></div></div><p class="runtime-engine-note">'+(state.remoteUsage.configurationValid?"Account-wide remote requests are counted before dispatch. Failed requests remain counted until they age out of the 24-hour window.":"Remote requests fail closed until REMOTE_AI_DAILY_REQUEST_LIMIT is corrected.")+' Cost is not estimated; check provider pricing before enabling remote services.</p>'):'<div class="empty">Usage allowance is unavailable until the API is connected.</div>')+'</section>'+'<section class="panel"><div class="runtime-section-heading"><div><div class="eyebrow">SOURCE & DERIVATIVE LIBRARY</div><h3>Media assets</h3></div><span>'+state.assets.length+' items</span></div>'+renderAssets()+'</section>'+renderCloudAssetLibrary()+
 '<section class="panel"><div class="runtime-section-heading"><div><div class="eyebrow">ASYNC PROCESSING</div><h3>Job queue</h3></div><span>'+state.jobs.filter(j=>["queued","running"].includes(j.status)).length+' active</span></div>'+renderJobs()+'</section>'+
 '<section class="panel"><div class="eyebrow">COLLABORATIVE REVIEW</div><h3>Comments and decisions</h3>'+(state.projectId&&["owner","editor","reviewer"].includes(state.projects.find(p=>p.id===state.projectId)?.access_role||"")?'<form id="ev-review-form"><input type="hidden" name="assetId" value=""><p class="review-target" id="ev-review-target">Project-level review · choose “Review asset” on a media item to attach feedback to that asset.</p><label>Decision</label><select name="decision"><option value="comment">Comment</option><option value="request_changes">Request changes</option><option value="approve">Approve</option></select><label>Timecode (seconds, optional)</label><input name="timecode" type="number" min="0" step="0.001" placeholder="12.500"><label>Review note</label><textarea name="body" rows="3" required maxlength="10000" placeholder="Describe the issue, requested change or approval."></textarea><button class="primary">Submit review</button></form>':'<small>Select a project and use an owner, editor or reviewer account to comment or approve.</small>')+
 '<div class="review-list">'+state.reviews.map(r=>'<article><div><b>'+esc(r.decision.replace("_"," "))+(r.asset_id?' · '+esc(state.assets.find(a=>a.id===r.asset_id)?.name||"media asset"):' · project')+'</b><span class="job-status">'+esc(r.status)+'</span></div><p>'+esc(r.body)+'</p><small>'+(r.timecode_seconds===null||r.timecode_seconds===undefined?"No timecode":r.timecode_seconds.toFixed(3)+"s")+' · '+esc(r.created_at)+'</small>'+(state.projects.find(p=>p.id===state.projectId)?.access_role==="owner"||["editor","reviewer"].includes(state.projects.find(p=>p.id===state.projectId)?.access_role||"")?'<div><button data-ev-review-status="resolved" data-ev-review-id="'+esc(r.id)+'">Resolve</button><button data-ev-review-status="open" data-ev-review-id="'+esc(r.id)+'">Reopen</button></div>':'')+'</article>').join("")+'</div></section>'+
 '<section class="panel"><div class="eyebrow">AUDIT TRAIL</div><h3>Recent workspace events</h3>'+(state.audit.length?'<div class="audit-list">'+state.audit.slice(0,25).map(e=>'<div><b>'+esc(e.type)+'</b><small>'+esc(e.subjectType)+' · '+esc(e.subjectId)+' · '+esc(e.createdAt)+'</small></div>').join("")+'</div>':'<div class="empty">No events recorded yet.</div>')+'</section></div>';
}

export function renderAssetLibrary(){
 startCloudJobPolling();
 startLocalJobPolling();
 return '<div id="runtime-workspace" data-runtime-view="library"><div class="runtime-toolbar">'+statusMarkup()+'<button class="secondary" data-ev-action="refresh">↻ Refresh</button>'+(state.user?'<button class="secondary" data-ev-action="logout">Sign out</button>':'')+'</div>'+
 (state.status==="offline"||state.status==="auth-required"?'<div class="notice">Sign in to use the persistent asset library. Browser planning drafts remain available offline.</div>':'')+
 '<section class="panel"><div class="runtime-section-heading"><div><div class="eyebrow">PRIVATE MEDIA LIBRARY</div><h3>Originals and derivatives</h3></div><span>'+state.assets.length+' stored assets</span></div><label>Project scope</label><select id="ev-project-select">'+projectOptions()+'</select><p>Upload originals, inspect media metadata, create thumbnails, proxies and audio extracts. Source files remain unchanged.</p><label class="upload primary">＋ Import media<input id="ev-upload" type="file" multiple accept="image/*,video/*,audio/*,application/pdf,text/plain"></label>'+renderBatchUpscaleControls()+renderBatchMediaControls()+renderBatchAudioMasterControls()+renderAssets()+'</section>'+renderCloudAssetLibrary()+renderNeonWorkflowAssetLibrary()+
 '<section class="panel"><div class="eyebrow">PROCESSING HISTORY</div><h3>Recent media jobs</h3><small id="local-media-job-refresh-status">Live updates every 5 seconds while this library is open.</small><div id="local-media-jobs-list">'+renderJobs()+'</div></section></div>';
}
export function renderReferenceImageOptions(){
 const images=state.assets.filter(asset=>String(asset.mediaType||"").startsWith("image/"));
 return '<option value="">No reference image · text-to-image/video</option>'+images.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+'</option>').join("");
}
export function renderImageModelOptions(){
 const provider=state.providers.find(item=>item.id==="image");
 if(!provider)return '<option value="">No image provider configured</option>';
 const models=provider.availableModels||[];
 if(models.length)return models.map(model=>'<option value="'+esc(model.id)+'" '+(provider.model===model.id?"selected":"")+'>'+esc((provider.provider==="gemini"?"Google Gemini":provider.provider==="fal"?"fal.ai":"Configured image gateway")+" · "+model.label)+'</option>').join("");
 if(provider.model)return '<option value="'+esc(provider.model)+'" selected>'+esc((provider.provider==="fal"?"fal.ai":provider.provider==="gemini"?"Google Gemini":"Configured image gateway")+" · "+provider.model)+'</option>';
 return '<option value="" disabled>No configured image model is selectable</option>';
}
export function renderImageModelNote(){
 const provider=state.providers.find(item=>item.id==="image");
 if(!provider)return "No image provider is configured. Connect a supported provider in administrator settings.";
 const label=provider.provider==="gemini"?"Google Gemini":provider.provider==="fal"?"fal.ai":"Configured image gateway";
 return esc(provider.status==="ready"?label+" model "+String(provider.model||"")+" is configured. Provider pricing and owner approval apply to each generation.":provider.reason)+" The image workspace accepts a validated reference asset for image editing.";
}
function videoModelEntries(){
 const providers=state.providers.filter(item=>item.provider==="runway"||item.provider==="google"||item.provider==="luma"||item.provider==="fal");
 return providers.flatMap(provider=>{
  const available=provider.availableModels||[];
  if(available.length)return available.map(model=>({provider,model}));
  if(provider.provider==="fal"&&provider.status==="ready"&&provider.model){
   const caps=provider.modelCapabilities||{};
   return [{provider,model:{
    id:provider.model,label:provider.model,
    minDurationSeconds:caps.minDurationSeconds,maxDurationSeconds:caps.maxDurationSeconds,
    aspectRatios:caps.aspectRatios||[],resolutions:caps.resolutions||[],
    readiness:"ready",available:true,executionVerified:true
   }}];
  }
  return [];
 });
}
export function renderVideoModelOptions(){
 const models=videoModelEntries();
 const selected=models.find(({provider,model})=>provider.status==="ready"&&model.available===true&&
  model.executionVerified===true&&(model.qualityVerified===true||model.readiness==="ready")&&provider.model===model.id);
 const options=models.map(({provider,model})=>{
  const ready=provider.status==="ready"&&model.available===true&&model.executionVerified===true&&
   (model.qualityVerified===true||model.readiness==="ready");
  const reason=ready?"":String(model.reason||provider.reason||model.readiness||provider.status||"Not verified");
  const duration=Number.isFinite(model.minDurationSeconds)&&Number.isFinite(model.maxDurationSeconds)
   ?" · "+model.minDurationSeconds+"–"+model.maxDurationSeconds+"s":"";
  const selectedModel=selected?.provider===provider&&selected?.model===model;
  const profile={
   minDurationSeconds:model.minDurationSeconds??provider.modelCapabilities?.minDurationSeconds,
   maxDurationSeconds:model.maxDurationSeconds??provider.modelCapabilities?.maxDurationSeconds,
   aspectRatios:model.aspectRatios?.length?model.aspectRatios:provider.modelCapabilities?.aspectRatios||[],
   resolutions:model.resolutions?.length?model.resolutions:provider.modelCapabilities?.resolutions||[]
  };
  const providerLabel=provider.provider==="runway"?"Runway Dev":provider.provider==="fal"?"fal.ai":provider.provider==="luma"?"Luma Labs":provider.provider==="google"?"Google Gemini":String(provider.provider||"Provider");
  return '<option value="'+esc(model.id)+'" data-provider="'+esc(provider.provider)+'" data-video-profile="'+esc(JSON.stringify(profile))+'" '+
   (selectedModel?"selected ":"")+(ready?"":"disabled ")+
   '>'+esc(providerLabel+" · "+model.label)+duration+(ready?"":" · "+esc(reason.slice(0,90)))+'</option>';
 });
 return options.join("")||'<option value="" disabled>No verified video models available</option>';
}
export function selectedVideoModel(){
 return videoModelEntries()
  .find(({provider,model})=>provider.status==="ready"&&model.available===true&&model.executionVerified===true&&
   (model.qualityVerified===true||model.readiness==="ready")&&provider.model===model.id);
}
export function renderVideoAspectRatioOptions(){
 const selected=selectedVideoModel();
 const ratios=Array.isArray(selected?.model.aspectRatios)&&selected.model.aspectRatios.length?selected.model.aspectRatios:["16:9","9:16"];
 return ratios.map((ratio,index)=>'<option value="'+esc(ratio)+'"'+(index===0?' selected':'')+'>'+esc(ratio)+'</option>').join("");
}
export function renderVideoResolutionOptions(){
 const selected=selectedVideoModel();
 const resolutions=Array.isArray(selected?.model.resolutions)&&selected.model.resolutions.length?selected.model.resolutions:["provider_default"];
 return resolutions.map((resolution,index)=>'<option value="'+esc(resolution)+'"'+(index===0?' selected':'')+'>'+esc(resolution==="provider_default"?"Provider default":resolution.toUpperCase())+'</option>').join("");
}
export function renderVideoDurationOptions(){
 const selected=selectedVideoModel(),model=selected?.model;
 const minimum=Math.max(1,Math.ceil(Number(model?.minDurationSeconds??2)));
 const maximum=Math.max(minimum,Math.min(60,Math.floor(Number(model?.maxDurationSeconds??10))));
 const values:number[]=Array.from({length:maximum-minimum+1},(_,index)=>minimum+index);
 return values.map((duration,index)=>'<option value="'+duration+'"'+(duration===5||index===0?' selected':'')+'>'+duration+' seconds</option>').join("");
}
export function renderVideoModelNote(){
 const fal=state.providers.find(item=>item.provider==="fal");
 if(fal)return esc(fal.status==="ready"?"FAL is configured for the exact server-selected video model "+String(fal.model||"")+". The Video Studio compares it only when the provider adapter, current pricing and shot requirements are verified.":fal.reason)+" No provider request is submitted until the exact quote is approved.";
 const luma=state.providers.find(item=>item.provider==="luma");
 if(luma){
  const note=luma.status==="ready"
   ?"Luma Ray 3.2 is ready for approved text-to-video, first-frame image-to-video, private source-video edit and reframe in Video Studio. Workflow Canvas additionally supports up to 64 indexed private keyframe images. Supported quoted tiers: 360p draft, 540p, 720p and 1080p; 5- or 10-second clips. Private references are uploaded through the owner/project-scoped Luma Files service."
   :"Luma Ray 3.2 is not selectable: "+String(luma.reason||"Provider readiness is incomplete.");
  return esc(note)+" No provider request is submitted until the exact quote is approved.";
 }
 const provider=state.providers.find(item=>item.provider==="runway");
 if(!provider)return "The active provider is configured server-side. Verified Runway and Luma models appear only when their worker and governance gates are ready.";
 return esc(provider.status==="ready"?"Runway is configured. Only exact allowlisted model profiles are selectable; provider billing applies to each approved generation.":provider.reason)+" Seedance 2.5 supports text, first-frame image and private source-video reference/extend/edit. Kling 4 supports text, first-frame image and private source-video editing. Kling 3.0 Standard, Pro and 4K support text/image generation, multi-shot prompt segments and model-gated audio. Unsupported reference collections and keyframe modes remain disabled.";
}
export function renderEngineStatus(){
 const local=state.ffmpeg&&state.ffprobe?"Ready":state.ffprobe?"Probe only":"Unavailable";
 const text=state.textGatewayEnabled&&state.textGatewayConfigured?"Enabled · approval-gated":state.textGatewayEnabled?"Enabled but incomplete":"Disabled by default";
 const image=state.imageGatewayEnabled&&state.imageGatewayConfigured?"Enabled · approval-gated":state.imageGatewayEnabled?"Enabled but incomplete":"Disabled by default";
 return '<div id="runtime-workspace" data-runtime-view="engines"><div class="runtime-toolbar">'+statusMarkup()+'<button class="secondary" data-ev-action="refresh">↻ Refresh status</button></div>'+
 '<div class="runtime-summary"><div><small>Local media engine</small><b>'+local+'</b></div><div><small>Text gateway</small><b>'+text+'</b></div><div><small>Image gateway</small><b>'+image+'</b></div><div><small>Stored assets</small><b>'+state.assets.length+'</b></div><div><small>Active jobs</small><b>'+state.jobs.filter(j=>["queued","running"].includes(j.status)).length+'</b></div></div>'+
 '<section class="panel"><div class="eyebrow">UNIFIED PROVIDER CONTROL</div><h3>Capability routing & readiness</h3><p>One shared registry for all production workspaces. Status checks do not submit generation requests. Remote execution remains blocked until server-side opt-in is configured.</p><div class="engine-grid">'+state.providers.map(provider=>'<div class="engine"><i></i><b>'+esc(provider.id.replace(/-/g," "))+' · '+esc(provider.status.replace(/_/g," "))+'</b><small>'+esc(provider.model||"No model selected")+' · '+esc(provider.reason)+'</small><small>Capabilities: '+esc(provider.capabilities.join(", "))+'</small></div>').join("")+'</div></section>'+(state.providerMarketplace?.providers?.length?'<section class="panel"><div class="eyebrow">MULTI-PROVIDER CREATIVE MARKETPLACE</div><h3>Choose the right engine for each job</h3><p>Explore video, image, audio, speech, avatar and 3D providers. Only models backed by a configured, verified adapter are selectable in production workspaces; other providers remain visible as integration targets.</p><div class="runtime-summary"><div><small>Provider directory</small><b>'+esc(state.providerMarketplace.summary?.total||state.providerMarketplace.providers.length)+'</b></div><div><small>Selectable now</small><b>'+esc(state.providerMarketplace.summary?.selectable||0)+'</b></div><div><small>Integration targets</small><b>'+esc(state.providerMarketplace.summary?.adapterNotIntegrated||0)+'</b></div></div><div class="engine-grid">'+state.providerMarketplace.providers.map((provider:Record<string,any>)=>'<div class="engine"><i></i><b>'+esc(provider.name)+' · '+esc(String(provider.status||"unknown").replace(/_/g," "))+(provider.selectable?" · selectable":"")+'</b><small>'+esc((provider.connectedModalities?.length?"Connected: "+provider.connectedModalities.join(", "):"Catalog: "+(provider.modalities||[]).join(", ")))+' · '+esc(provider.route||"")+(provider.modelCount?" · "+provider.modelCount+" verified model(s)":"")+'</small><small>'+esc(provider.description||"")+'</small><small>'+esc(provider.reason||"")+(provider.models?.length?" · Models: "+provider.models.map((model:Record<string,any>)=>model.name).join(", "):"")+'</small>'+(provider.id==="fal"&&provider.models?.length?provider.models.map((model:Record<string,any>)=>'<div class="provider-pricing"><button class="secondary" type="button" data-ev-fal-pricing="'+esc(model.id)+'">Check live unit price</button><small data-ev-fal-pricing-result="'+esc(model.id)+'">Fetches current published pricing; does not generate media.</small></div>').join(""):"")+'</div>').join("")+'</div></section>':"")+'<section class="panel"><div class="eyebrow">CONNECTED LOCAL ADAPTERS</div><h3>Media processing</h3><div class="engine-grid">'+["Media probe · FFprobe","Thumbnails · FFmpeg","Transcode · FFmpeg","Audio extraction · FFmpeg","Proxy generation · FFmpeg","Denoise · hqdn3d","Color correction · eq","Resize / reframe · scale + pad","Frame interpolation · minterpolate","Upscale / scaling · Lanczos, bicubic, spline36 + sharpening","Speech cleanup · afftdn + loudnorm","Timeline master render · FFmpeg"].map(label=>'<div class="engine"><i></i><b>'+label+'</b><small>'+(state.ffmpeg||label.startsWith("Media probe")&&state.ffprobe?"Local adapter connected":"Engine unavailable")+'</small></div>').join("")+'</div></section>'+
 '<section class="panel"><div class="eyebrow">APPROVAL-GATED TEXT ADAPTER</div><h3>Text-model gateway</h3><p>'+text+'. Configure <code>AI_GATEWAY_ENABLED</code>, <code>AI_GATEWAY_URL</code> and <code>AI_GATEWAY_MODEL</code> on the server. The API key remains server-side. A completed upstream human-approval node is required before any text request is sent.</p></section>'+
 '<section class="panel"><div class="eyebrow">APPROVAL-GATED IMAGE ADAPTER</div><h3>Image generation</h3><p>'+image+'. Configure <code>IMAGE_GATEWAY_ENABLED</code>, <code>IMAGE_GATEWAY_URL</code> and <code>IMAGE_GATEWAY_MODEL</code> on the server. Outputs are validated and stored as private assets. A completed upstream human-approval node is required before a request is sent.</p></section><section class="panel"><div class="eyebrow">NOT CONNECTED</div><h3>Other external media generation</h3><p>Remote video generation, voice generation, dubbing, lip-sync, neural restoration models and publishing adapters are not connected. Local video denoise, color correction, resize/reframe, interpolation and scaling are available from video asset actions. Their nodes fail closed; the application does not pretend a missing provider has completed a job.</p></section></div>';
}
export function renderRuntimeOverview(){
 const project=state.projects.find(item=>item.id===state.projectId);
 const role=project?.access_role||"Personal account";
 const account=state.user?'<section class="ev-account-panel"><div class="ev-account-panel-avatar">'+esc(state.user.email.trim().slice(0,1).toUpperCase())+'</div><div class="ev-account-panel-main"><div class="eyebrow">SIGNED-IN ACCOUNT</div><h3>'+esc(state.user.email)+'</h3><p>'+(state.authMode==="supabase"?"Authenticated workspace account":"Local development account")+' · '+esc(role)+'</p><small>Active workspace: '+esc(project?.name||"Personal library")+'</small></div><div class="ev-account-panel-actions"><button class="secondary" data-tab="runtime">Account & access</button><button class="quiet" data-ev-action="logout">Sign out</button></div></section>':'<section class="ev-account-panel is-guest"><div class="ev-account-panel-avatar">EV</div><div class="ev-account-panel-main"><div class="eyebrow">WORKSPACE ACCESS</div><h3>Sign in to your private studio</h3><p>Projects, media and collaboration are available after account authentication.</p></div><button class="secondary" data-tab="runtime">Open account console</button></section>';
 return '<div id="runtime-workspace" data-runtime-view="overview" class="stats"><div><small>Project records</small><b>'+state.projects.length+'</b><span>Account-scoped</span></div><div><small>Stored assets</small><b>'+state.assets.length+'</b><span>Account-scoped media</span></div><div><small>Active jobs</small><b>'+state.jobs.filter(j=>["queued","running"].includes(j.status)).length+'</b><span>Queued or running</span></div><div><small>Media tools</small><b>'+(state.ffmpeg&&state.ffprobe?"Ready":state.ffprobe?"Probe only":"Unavailable")+'</b><span>FFmpeg / FFprobe</span></div></div>'+account+persistenceNoticeMarkup();
}

export function getCurrentProjectId(){return state.projectId;}
export function canEditCurrentProject(){const project=state.projects.find(item=>item.id===state.projectId);return Boolean(project&&["owner","editor"].includes(project.access_role||""));}
export async function importResearchIntoProject(projectId:string,url:string){
 const project=state.projects.find(item=>item.id===projectId);
 if(!project||!["owner","editor"].includes(project.access_role||""))throw new Error("Owner or editor access is required to import research.");
 const workspace=await loadCreativeDraft(projectId);
 if(!workspace)throw new Error("Project workspace is not available.");
 const result=await apiRequest<{ok:boolean;revision:number;source:Record<string,unknown>;record:Record<string,unknown>;extracted:{contentType:string;characterCount:number}}>("/api/projects/"+projectId+"/research/import",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({revision:workspace.revision,url})});
 workspaceRevisions.set(projectId,result.revision);
 return result;
}
export async function loadCreativeDraft(projectId=state.projectId){
 if(!projectId||state.status!=="online")return null;
 const result=await apiRequest<{document:Record<string,unknown>;revision:number}>("/api/projects/"+projectId+"/workspace");
 workspaceRevisions.set(projectId,result.revision);
 return result;
}
function queueCreativeDraft(document:Record<string,unknown>){
 const projectId=state.projectId;
 const project=state.projects.find(item=>item.id===projectId);
 if(!projectId||state.status!=="online"||!project||!["owner","editor"].includes(project.access_role||""))return;
 const old=workspaceSaveTimers.get(projectId);if(old)clearTimeout(old);
 const timer=setTimeout(()=>{
  workspaceSaveTimers.delete(projectId);
  workspaceSaveChain=workspaceSaveChain.then(async()=>{
   const current=state.projects.find(item=>item.id===projectId);
   if(state.status!=="online"||!current||!["owner","editor"].includes(current.access_role||""))return;
   const revision=workspaceRevisions.get(projectId)||0;
   const result=await apiRequest<{revision:number}>("/api/projects/"+projectId+"/workspace",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({revision,document})});
   workspaceRevisions.set(projectId,result.revision);
  }).catch(error=>{state.message=error instanceof Error?"Creative draft save failed: "+error.message:"Creative draft save failed.";paint();});
 },600);
 workspaceSaveTimers.set(projectId,timer);
}
window.addEventListener("ev:save-creative-draft",event=>{
 const detail=(event as CustomEvent<Record<string,unknown>>).detail;
 if(detail&&typeof detail==="object")queueCreativeDraft(detail);
});

async function refresh(){
 const previousProjectId=state.projectId;
 const [projects,assets,jobs,audit,providerCatalog,usageResponse]=await Promise.all([
  apiRequest<{projects:RuntimeProject[]}>("/api/projects"),
  apiRequest<{assets:RuntimeAsset[]}>("/api/assets"),
  apiRequest<{jobs:RuntimeJob[]}>("/api/jobs"),
  apiRequest<{events:Array<Record<string,unknown>>}>("/api/audit"),
  apiRequest<{providers:ProviderStatus[];marketplace?:Record<string,any>}>("/api/providers"),
  apiRequest<{remoteUsage:RemoteUsage}>("/api/usage")
 ]);
 state.projects=projects.projects;state.assets=assets.assets;state.c2paInspections={};state.jobs=jobs.jobs;for(const job of state.jobs){if(job.jobType==="timeline.render"&&["completed","succeeded"].includes(job.status))void apiRequest("/api/customer-success/events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({eventType:"render_completed",eventKey:"render-job:"+job.id})}).catch(()=>{});}state.audit=audit.events;state.providers=providerCatalog.providers;state.providerMarketplace=providerCatalog.marketplace||null;state.remoteUsage=usageResponse.remoteUsage;window.dispatchEvent(new Event("ev:assets-updated"));
 if(state.projectId&&!state.projects.some(p=>p.id===state.projectId))state.projectId="";
 if(!state.projectId&&state.projects.length)state.projectId=state.projects[0].id;
 if(previousProjectId!==state.projectId)window.dispatchEvent(new CustomEvent("ev:project-changed",{detail:{projectId:state.projectId}}));
 state.cloudAssets=[];state.cloudProjects=[];
 try{
  const projectResponse=await apiRequest<{projects:RuntimeCloudProject[]}>("/api/cloud/projects?limit=100");
  state.cloudProjects=Array.isArray(projectResponse.projects)?projectResponse.projects.filter(project=>typeof project?.id==="string"&&typeof project?.name==="string"):[];
  state.cloudProjectId=selectCloudAssetProject(state.cloudProjectId,state.cloudProjects);
 }catch{state.cloudProjects=[];state.cloudProjectId="";}
 if(state.cloudMediaReady&&state.cloudProjectId){
  try{
   const scope=cloudAssetProjectQuery(state.cloudProjectId);
   if(scope){
    const response=await apiRequest<{assets:RuntimeCloudAsset[]}>("/api/cloud/assets"+scope);
    state.cloudAssets=await Promise.all(response.assets.map(async asset=>{
     try{
      const signed=await apiRequest<{url:string}>("/api/cloud/assets/"+encodeURIComponent(asset.id));
      return {...asset,downloadUrl:signed.url};
     }catch{return {...asset,downloadUrl:null};}
    }));
   }
  }catch{state.cloudAssets=[];}
 }
 if(state.cloudProjectId)await loadNeonWorkflowAssets(state.cloudProjectId);
 else{state.neonWorkflowAssets=[];state.neonWorkflowAssetsError="";state.neonWorkflowAssetDownloadUrls={};}
 if(state.cloudMediaJobsEnabled&&state.cloudMediaReady&&state.cloudProjectId){
  try{
   const scope=cloudAssetProjectQuery(state.cloudProjectId);
   const response=scope?await apiRequest<{jobs:CloudRuntimeJob[]}>("/api/cloud/jobs"+scope):{jobs:[]};
   state.cloudMediaJobs=response.jobs||[];
  }catch{state.cloudMediaJobs=[];}
 }else state.cloudMediaJobs=[];
 if(state.projectId){try{const response=await apiRequest<{members:Array<{id:string;email:string;role:string;createdAt:string}>}>("/api/projects/"+state.projectId+"/members");state.members=response.members;}catch{state.members=[];}
  try{const response=await apiRequest<{reviews:RuntimeReview[]}>("/api/reviews?projectId="+encodeURIComponent(state.projectId));state.reviews=response.reviews;}catch{state.reviews=[];}
 }
 else {state.members=[];state.reviews=[];}
}
function paint(){updateShell();renderGate();const root=document.querySelector<HTMLElement>("#runtime-workspace");if(root){const view=root.dataset.runtimeView;root.outerHTML=view==="library"?renderAssetLibrary():view==="engines"?renderEngineStatus():view==="overview"?renderRuntimeOverview():renderRuntimeWorkspace();}}
export async function initRuntime(){
 const fragment=new URLSearchParams(window.location.hash.startsWith("#")?window.location.hash.slice(1):window.location.hash);if(fragment.get("type")==="recovery"){const token=fragment.get("access_token")||"";if(token){state.recoveryToken=token;state.authView="reset";state.message="Recovery link verified. Choose a new password.";}else{state.message=fragment.get("error_description")||"This recovery link is invalid or expired. Request a new one.";state.authView="login";}window.history.replaceState({},document.title,window.location.pathname+window.location.search);}
 try{
  const health=await apiRequest<{authMode:"local"|"supabase";authSession?:{configurationReady?:boolean;encryptedServerTokens?:boolean};cloudMedia?:{enabled:boolean;ready:boolean;provider?:string;storage?:string};cloudProjects?:{ready?:boolean;durableAcrossDeploys?:boolean};creativeArtifacts?:{ready?:boolean;durableAcrossDeploys?:boolean};cloudMediaJobsApi?:{enabled:boolean};persistence?:{dataDirectory:"ephemeral"|"unverified"|"operator-confirmed-volume";persistentVolumeRequired:boolean};localAssetUploads?:{enabled?:boolean;code?:string|null;message?:string|null};database?:"sqlite"|"postgres";storage?:"local-disk"|"object-storage";media:{ffmpeg:boolean;ffprobe:boolean};textGateway:{enabled:boolean;configured:boolean};imageGateway:{enabled:boolean;configured:boolean};billing?:{enabled?:boolean;providerKeyConfigured?:boolean;webhookSecretConfigured?:boolean;provider?:"sandbox"|"live"};cloudVideoWorker?:{enabled?:boolean;remoteExecutionGates?:boolean;modelRouterEnabled?:boolean;modelRouterRemoteEnabled?:boolean;modelRouterConfigPresent?:boolean;providerCredentialConfigured?:boolean;outputHostAllowlistConfigured?:boolean;supabaseCredentialsConfigured?:boolean;directRunwayModelsRequested?:boolean;runtimeMode?:"separate-process"|"embedded"|"unknown"}}>("/api/health");
  state.authMode=health.authMode;state.cloudMediaReady=Boolean(health.cloudMedia?.enabled&&health.cloudMedia?.ready);state.cloudProjectsDurable=health.cloudProjects?.ready===true&&health.cloudProjects?.durableAcrossDeploys===true;state.creativeArtifactsDurable=health.creativeArtifacts?.ready===true&&health.creativeArtifacts?.durableAcrossDeploys===true;state.cloudMediaStorageProvider=String(health.cloudMedia?.provider||"unknown");state.cloudMediaJobsEnabled=health.cloudMediaJobsApi?.enabled===true;state.dataDirectoryPersistence=health.persistence?.dataDirectory||"unknown";state.databaseMode=health.database||"unknown";state.storageMode=health.storage||"unknown";state.persistentVolumeRequired=Boolean(health.persistence?.persistentVolumeRequired);const localUploadReadiness=resolveLocalAssetUploadReadiness(health.localAssetUploads);state.localAssetUploadsAllowed=localUploadReadiness.enabled;state.localAssetUploadBlockReason=localUploadReadiness.message;state.ffmpeg=health.media.ffmpeg;state.ffprobe=health.media.ffprobe;state.textGatewayEnabled=health.textGateway.enabled;state.textGatewayConfigured=health.textGateway.configured;state.imageGatewayEnabled=health.imageGateway.enabled;state.imageGatewayConfigured=health.imageGateway.configured;state.authSessionReady=health.authMode!=="supabase"||health.authSession?.configurationReady===true;state.authSessionEncrypted=health.authMode!=="supabase"||health.authSession?.encryptedServerTokens===true;state.billingEnabled=health.billing?.enabled===true;state.billingProviderConfigured=health.billing?.providerKeyConfigured===true;state.billingWebhookConfigured=health.billing?.webhookSecretConfigured===true;state.billingProviderMode=health.billing?.provider||"unknown";state.cloudVideoWorker={enabled:health.cloudVideoWorker?.enabled===true,remoteExecutionGates:health.cloudVideoWorker?.remoteExecutionGates===true,modelRouterEnabled:health.cloudVideoWorker?.modelRouterEnabled===true,modelRouterRemoteEnabled:health.cloudVideoWorker?.modelRouterRemoteEnabled===true,modelRouterConfigPresent:health.cloudVideoWorker?.modelRouterConfigPresent===true,providerCredentialConfigured:health.cloudVideoWorker?.providerCredentialConfigured===true,outputHostAllowlistConfigured:health.cloudVideoWorker?.outputHostAllowlistConfigured===true,supabaseCredentialsConfigured:health.cloudVideoWorker?.supabaseCredentialsConfigured===true,directRunwayModelsRequested:health.cloudVideoWorker?.directRunwayModelsRequested===true,runtimeMode:health.cloudVideoWorker?.runtimeMode||"unknown"};
  if(health.authMode==="supabase"&&health.authSession?.configurationReady===false){state.status="auth-required";state.authView="login";state.message="Account sign-in is temporarily unavailable. The operator must configure SUPABASE_SESSION_ENCRYPTION_KEY in the server secret manager before sessions can be issued. No browser token fallback is enabled.";}
  else{
   try{const me=await apiRequest<{user:RuntimeUser}>("/api/me");state.user=me.user;state.status="online";await refresh();window.dispatchEvent(new Event("ev:authenticated"));}
   catch(error){if(error instanceof ApiError&&error.status===401)state.status="auth-required";else throw error;}
  }
 }catch(error){state.status="offline";state.message=error instanceof Error?error.message:"API unavailable";}
 paint();
 window.dispatchEvent(new Event("ev:runtime-ready"));
}
async function authenticate(form:HTMLFormElement){
 const data=new FormData(form);
 try{
  const mode=String(data.get("mode")||"login");
  const response=await apiRequest<{user:RuntimeUser;authMode:"local"|"supabase";confirmationRequired?:boolean}>("/api/auth/"+(mode==="register"?"register":"login"),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:String(data.get("email")),password:String(data.get("password"))})});
  if(response.confirmationRequired){state.user=null;state.status="auth-required";state.message="Account created. Check your email to confirm the address, then sign in.";paint();return;}
  state.user=response.user;
  const me=await apiRequest<{user:RuntimeUser}>("/api/me");state.user=me.user;state.status="online";state.message="";await refresh();window.dispatchEvent(new Event("ev:authenticated"));paint();
 }catch(error){state.status="auth-required";state.message=error instanceof Error?error.message:"Authentication failed.";paint();}
}
document.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLButtonElement>("[data-auth-mode]");
 if(!button)return;
 const form=document.querySelector<HTMLFormElement>("#ev-auth");
 if(!form)return;
 const mode=button.dataset.authMode==="register"?"register":"login";
 const hidden=form.elements.namedItem("mode") as HTMLInputElement|null;
 if(hidden)hidden.value=mode;
 document.querySelectorAll<HTMLButtonElement>("[data-auth-mode]").forEach(item=>item.classList.toggle("active",item===button));
 const submit=form.querySelector<HTMLButtonElement>('button[type="submit"]');
 if(submit)submit.textContent=mode==="register"?"Create secure account":"Continue securely";
 const password=form.elements.namedItem("password") as HTMLInputElement|null;
 if(password){password.autocomplete=mode==="register"?"new-password":"current-password";password.minLength=mode==="register"?12:1;password.placeholder=mode==="register"?"At least 12 characters":"Your password";}
});
document.addEventListener("submit",event=>{
 const form=event.target as HTMLFormElement;
 if(form.id==="ev-media-batch-form"){
  event.preventDefault();
  const data=new FormData(form),jobType=String(data.get("jobType")||"");
  const selected=Array.from(document.querySelectorAll<HTMLInputElement>("[data-ev-batch-media-asset]:checked")).map(input=>input.dataset.evBatchMediaAsset||"").filter(Boolean);
  if(!selected.length){alert("Select at least one original video in the current project.");return;}
  if(selected.length>50){alert("A video finishing batch can contain at most 50 source videos.");return;}
  const number=(name:string,fallback:number)=>{const value=Number(data.get(name));return Number.isFinite(value)?value:fallback;};
  const options:Record<string,unknown>={};
  if(jobType==="media.color")Object.assign(options,{brightness:number("brightness",0),contrast:number("contrast",1),saturation:number("saturation",1)});
  if(jobType==="media.denoise")Object.assign(options,{luma:number("luma",4),chroma:number("chroma",3)});
  if(jobType==="media.resize")Object.assign(options,{width:number("width",1920),height:number("height",1080),fit:String(data.get("fit")||"contain")});
  if(jobType==="media.interpolate")Object.assign(options,{fps:number("fps",30)});
  if(jobType==="media.proxy")Object.assign(options,{proxyWidth:number("proxyWidth",960),proxyCrf:number("proxyCrf",28)});
  const button=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(button){button.disabled=true;button.textContent="Validating and queueing…";}
  void apiRequest<{batchId:string;total:number;status:string}>("/api/jobs/media-batch",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({projectId:state.projectId||null,jobType,options,items:selected.map(sourceAssetId=>({sourceAssetId}))})})
   .then(async result=>{state.message=result.status==="replayed"?"Existing media batch restored · "+result.total+" jobs.":"Video finishing batch queued · "+result.total+" independent jobs. Originals remain unchanged.";await refresh();paint();})
   .catch(error=>{state.message=error instanceof Error?error.message:"Video finishing batch could not be queued.";paint();})
   .finally(()=>{const current=document.querySelector<HTMLButtonElement>('#ev-media-batch-form button[type="submit"]');if(current){current.disabled=state.status!=="online";current.textContent="Queue selected video batch";}});
  return;
 }
 if(form.id==="ev-audio-master-batch-form"){
  event.preventDefault();
  const data=new FormData(form),selected=data.getAll("sourceAssetIds").map(String).filter(Boolean);
  if(!selected.length){alert("Select at least one original audio asset in the current project.");return;}
  if(selected.length>50){alert("An audio mastering batch can contain at most 50 source assets.");return;}
  const targets={targetLufs:Number(data.get("targetLufs")),targetLra:Number(data.get("targetLra")),truePeakDbtp:Number(data.get("truePeakDbtp"))};
  if(!Object.values(targets).every(Number.isFinite)){alert("Enter valid finite EBU R128 mastering targets.");return;}
  const button=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(button){button.disabled=true;button.textContent="Validating and queueing…";}
  void apiRequest<{batchId:string;total:number;status:string}>("/api/jobs/media-batch",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({projectId:state.projectId||null,jobType:"media.audio-master",options:targets,items:selected.map(sourceAssetId=>({sourceAssetId}))})})
   .then(async result=>{state.message=result.status==="replayed"?"Existing audio mastering batch restored · "+result.total+" jobs.":"Audio mastering batch queued · "+result.total+" independent two-pass EBU R128 jobs. Originals remain unchanged.";await refresh();paint();})
   .catch(error=>{state.message=error instanceof Error?error.message:"Audio mastering batch could not be queued.";paint();})
   .finally(()=>{const current=document.querySelector<HTMLButtonElement>('#ev-audio-master-batch-form button[type="submit"]');if(current){current.disabled=state.status!=="online";current.textContent="Queue selected audio masters";}});
  return;
 }
 if(form.id==="ev-auth-recover"){event.preventDefault();const email=String(new FormData(form).get("email")||"");void apiRequest<{ok:boolean;message:string}>("/api/auth/recover",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email})}).then(result=>{state.message=result.message;paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not request a recovery email.";paint();});return;}
 if(form.id==="ev-auth-reset"){event.preventDefault();const data=new FormData(form),password=String(data.get("password")||""),confirmPassword=String(data.get("confirmPassword")||"");if(password!==confirmPassword){state.message="The two passwords do not match.";paint();return;}if(password.length<12){state.message="Use a password with at least 12 characters.";paint();return;}if(!state.recoveryToken){state.message="Your recovery session is missing. Request a new recovery email.";state.authView="login";paint();return;}void apiRequestWithBearer<{ok:boolean}>("/api/auth/password",state.recoveryToken,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({password})}).then(()=>{state.recoveryToken="";state.authView="login";state.message="Password updated. Sign in with your new password.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not update your password.";paint();});return;}
 if(form.id==="ev-auth"){event.preventDefault();void authenticate(form);}
 if(form.id==="ev-project-form"){event.preventDefault();const name=String(new FormData(form).get("name")||"").trim();if(!name)return;void apiRequest<{project:RuntimeProject}>("/api/projects",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name})}).then(async result=>{state.projectId=result.project.id;void apiRequest("/api/customer-success/events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({eventType:"project_created",eventKey:"project-created:"+result.project.id})}).catch(()=>{});await refresh();window.dispatchEvent(new CustomEvent("ev:project-changed",{detail:{projectId:state.projectId}}));paint();}).catch(error=>alert(error.message||error));}
 if(form.id==="ev-member-form"){event.preventDefault();const data=new FormData(form);void apiRequest("/api/projects/"+state.projectId+"/members",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:String(data.get("email")),role:String(data.get("role"))})}).then(async()=>{await refresh();paint();}).catch(error=>alert(error.message||error));}
 if(form.id==="ev-evidence-form"){event.preventDefault();const data=new FormData(form),assetId=String(data.get("assetId")||"");const observed=String(data.get("observedAt")||"");void apiRequest("/api/assets/"+encodeURIComponent(assetId)+"/evidence",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({targetType:String(data.get("targetType")||""),targetId:String(data.get("targetId")||""),kind:String(data.get("kind")||""),claim:String(data.get("claim")||""),method:String(data.get("method")||""),sourceRef:String(data.get("sourceRef")||""),observedAt:observed?new Date(observed).toISOString():null})}).then(async()=>{state.evidenceError="";state.evidenceRecords=(await apiRequest<{records:Array<Record<string,any>>}>("/api/assets/"+encodeURIComponent(assetId)+"/evidence")).records;if(state.projectId){state.projectEvidenceRecords=(await apiRequest<{records:Array<Record<string,any>>}>("/api/evidence?projectId="+encodeURIComponent(state.projectId))).records;rebuildCreativeGraph();}paint();}).catch(error=>{state.evidenceError=error instanceof Error?error.message:"Evidence submission failed.";paint();});return;}
 if(form.id==="ev-review-form"){event.preventDefault();const data=new FormData(form),timecode=String(data.get("timecode")||"");void apiRequest("/api/reviews",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.projectId,decision:String(data.get("decision")),body:String(data.get("body")),assetId:String(data.get("assetId")||"")||null,timecodeSeconds:timecode?Number(timecode):null})}).then(async()=>{await refresh();paint();}).catch(error=>alert(error.message||error));}
});
document.addEventListener("input",event=>{
 const target=event.target as HTMLInputElement;
 if(target.id==="ev-neon-workflow-search"){
   const cursor=target.selectionStart??target.value.length;
   state.neonWorkflowAssetSearch=target.value;
   paint();
   const next=document.querySelector<HTMLInputElement>("#ev-neon-workflow-search");
   next?.focus();next?.setSelectionRange(cursor,cursor);
   return;
  }
  if(!target.matches("[data-ev-compare-slider]"))return;
 const value=Math.max(0,Math.min(100,Number(target.value)||0));
 const compare=target.closest<HTMLElement>("[data-ev-compare]");
 if(compare)compare.style.setProperty("--ev-compare",value+"%");
 target.setAttribute("aria-valuetext",value+"% enhanced revealed");
});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"){void refreshCloudMediaJobs();void refreshLocalJobs();}});
window.addEventListener("beforeunload",()=>{if(cloudJobPollingTimer)clearInterval(cloudJobPollingTimer);cloudJobPollingTimer=null;if(localJobPollingTimer)clearInterval(localJobPollingTimer);localJobPollingTimer=null;});
document.addEventListener("change",event=>{
 const target=event.target as HTMLInputElement;
 if(target.matches('#ev-media-batch-form select[name="jobType"]')){
  const form=document.querySelector<HTMLFormElement>("#ev-media-batch-form");
  const operation=target.value;
  form?.querySelectorAll<HTMLElement>("[data-ev-media-option]").forEach(field=>{field.hidden=field.dataset.evMediaOption!==operation;});
  return;
 }
 if(target.id==="ev-project-select"){state.projectId=target.value;void refresh().then(()=>{window.dispatchEvent(new CustomEvent("ev:project-changed",{detail:{projectId:state.projectId}}));paint();}).catch(error=>alert(error.message||error));return;}
 if(target.id==="ev-cloud-project-select"){state.cloudProjectId=target.value;void refresh().then(paint).catch(error=>alert(error.message||error));return;}
 if(target.id==="ev-neon-workflow-project-select"){state.cloudProjectId=target.value;state.neonWorkflowAssetDownloadUrls={};void loadNeonWorkflowAssets().then(paint);return;}
 if(target.id==="ev-neon-workflow-upload"&&target.files){
  const files=Array.from(target.files);target.value="";
  if(neonWorkflowUploadBusy){state.message="Wait for the current Neon asset upload batch to finish or cancel it.";paint();return;}
  if(!state.cloudProjectId){state.message="Select a cloud project before uploading workflow assets.";paint();return;}
  const checked=validateCloudUploadFiles(files,250*1024*1024);
  const items:RuntimeCloudUploadItem[]=checked.accepted.map(file=>({id:crypto.randomUUID(),file,status:"queued"}));
  state.neonWorkflowUploadItems=items;
  if(checked.rejected.length)state.message=checked.rejected.length+" file(s) were rejected during upload preflight.";
  if(!items.length){paint();return;}
  void startNeonWorkflowUploadBatch(items,state.cloudProjectId);
  paint();return;
 }
 if(target.id==="ev-cloud-upload"&&target.files){
  const files=Array.from(target.files),cloudProjectId=state.cloudProjectId;
  target.value="";
  if(cloudUploadBusy){state.message="Wait for the current private upload batch to finish or cancel it before starting another.";paint();return;}
  if(!cloudProjectId){state.message="Select a cloud project before uploading private media.";paint();return;}
  const checked=validateCloudUploadFiles(files);
  state.cloudUploadRejected=checked.rejected.map(item=>({id:crypto.randomUUID(),name:item.file.name,reason:item.reason}));
  const items:RuntimeCloudUploadItem[]=checked.accepted.map(file=>({id:crypto.randomUUID(),file,status:"queued"}));
  state.cloudUploadItems=items;
  if(!items.length){state.message=checked.rejected.length+" file(s) were not queued. Review the upload preflight results.";paint();return;}
  void startCloudUploadBatch(items,cloudProjectId);
  paint();
 }
 if(target.id==="ev-upload"&&target.files){const files=Array.from(target.files);void (async()=>{for(const file of files){try{const uploaded=await apiRequest<{asset?:{id?:string}}>("/api/assets",{method:"POST",headers:{"content-type":file.type||"application/octet-stream","x-file-name":encodeURIComponent(file.name),"x-project-id":state.projectId},body:file});void apiRequest("/api/customer-success/events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({eventType:"asset_uploaded",eventKey:"asset-upload:"+String(uploaded.asset?.id||crypto.randomUUID())})}).catch(()=>{});}catch(error){alert(file.name+": "+(error instanceof Error?error.message:"Upload failed"));}}await refresh();paint();})();}
});
document.addEventListener("click",event=>{
 const target=event.target as HTMLElement;
 const authView=target.closest<HTMLElement>("[data-auth-view]");if(authView){state.authView=authView.dataset.authView==="recover"?"recover":"login";state.message="";paint();return;}
 const authMode=target.closest<HTMLElement>("[data-auth-mode]");if(authMode){const form=document.querySelector<HTMLFormElement>("#ev-auth");const mode=form?.elements.namedItem("mode") as HTMLInputElement|null;if(mode)mode.value=authMode.dataset.authMode||"login";document.querySelectorAll("[data-auth-mode]").forEach(button=>button.classList.toggle("active",button===authMode));return;}
 const neonUploadCancel=target.closest<HTMLElement>("[data-ev-neon-upload-cancel]");
 if(neonUploadCancel){neonWorkflowUploadAbortController?.abort();state.message="Cancelling active and pending Neon uploads. Reserved objects will be handed to the cleanup worker.";paint();return;}
 if(target.closest("[data-ev-neon-assets-refresh]")){void loadNeonWorkflowAssets().then(paint);return;}
 const neonAssetLink=target.closest<HTMLElement>("[data-ev-neon-asset-link]");
  if(neonAssetLink){
   const assetId=neonAssetLink.dataset.evNeonAssetLink||"",projectId=state.cloudProjectId;
   if(!projectId||!assetId)return;
   neonAssetLink.setAttribute("disabled","true");
   void apiRequest<{downloadUrl:string;expiresInSeconds?:number}>("/api/cloud/workflow-assets/"+encodeURIComponent(assetId)+"/download-url",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId})
   }).then(result=>{
    if(state.cloudProjectId!==projectId)return;
    if(!/^https:\/\//i.test(result.downloadUrl))throw new Error("The private download URL is not HTTPS.");
    const ttl=Number.isFinite(result.expiresInSeconds)?Math.max(30,Math.min(3600,Number(result.expiresInSeconds))):300;
    state.neonWorkflowAssetDownloadUrls[assetId]=result.downloadUrl;
    state.neonWorkflowAssetDownloadExpiresAt[assetId]=Date.now()+ttl*1000;
   }).catch(error=>{state.neonWorkflowAssetsError=error instanceof Error?error.message:"Could not issue a private download link.";})
    .finally(paint);
   return;
  }
  const cloudUploadCancel=target.closest<HTMLElement>("[data-ev-cloud-upload-cancel]");
 if(cloudUploadCancel){cloudUploadAbortController?.abort();state.message="Cancelling active upload and marking pending files as cancelled.";updateCloudUploadQueueView();return;}
 const cloudUploadRetry=target.closest<HTMLElement>("[data-ev-cloud-upload-retry]");
 if(cloudUploadRetry){
  if(cloudUploadBusy)return;
  const failed=state.cloudUploadItems.filter(item=>item.status==="failed").map(item=>({...item,status:"queued" as const,error:undefined}));
  for(const item of failed){const index=state.cloudUploadItems.findIndex(current=>current.id===item.id);if(index>=0)state.cloudUploadItems[index]=item;}
  if(failed.length)void startCloudUploadBatch(failed,state.cloudProjectId);
  return;
 }
 const cloudJobsRefresh=target.closest<HTMLElement>("[data-ev-cloud-jobs-refresh]");
 if(cloudJobsRefresh){void refreshCloudMediaJobs();return;}
 const falPricing=target.closest<HTMLElement>("[data-ev-fal-pricing]");
 if(falPricing){
  const model=falPricing.dataset.evFalPricing||"";
  const result=document.querySelector<HTMLElement>('[data-ev-fal-pricing-result="'+CSS.escape(model)+'"]');
  if(!model||!result)return;
  falPricing.setAttribute("disabled","true");result.textContent="Checking current provider price…";
  void apiRequest<{pricing:{unitPrice:number;unit:string;currency:string;fetchedAt:string}}>(
    "/api/providers/fal/pricing?model="+encodeURIComponent(model)
  ).then(({pricing})=>{
    result.textContent="Published price: "+pricing.currency+" "+pricing.unitPrice+" / "+pricing.unit+" · checked "+fmt(pricing.fetchedAt);
  }).catch(error=>{
    result.textContent=error instanceof Error?error.message:"Live provider pricing is unavailable.";
  }).finally(()=>falPricing.removeAttribute("disabled"));
  return;
 }
 const action=target.closest<HTMLElement>("[data-ev-action]");
 if(action?.dataset.evAction==="refresh"){void refresh().then(paint).catch(error=>alert(error.message||error));return;}
 if(action?.dataset.evAction==="logout"){neonWorkflowUploadAbortController?.abort();neonWorkflowUploadAbortController=null;neonWorkflowUploadBusy=false;void apiRequest("/api/auth/logout",{method:"POST"}).catch(()=>{});state.user=null;state.status="auth-required";state.jobs=[];state.assets=[];state.cloudAssets=[];state.neonWorkflowAssets=[];state.neonWorkflowAssetsError="";state.neonWorkflowAssetDownloadUrls={};state.neonWorkflowUploadItems=[];state.cloudProjects=[];state.cloudProjectId="";state.projects=[];paint();return;}
 const evidenceOpen=target.closest<HTMLElement>("[data-ev-evidence-open]");
 if(evidenceOpen){const assetId=evidenceOpen.dataset.evEvidenceOpen||"";state.evidenceAssetId=assetId;state.evidenceRecords=[];state.evidenceLoading=true;state.evidenceError="";paint();void (async()=>{const asset=state.assets.find(item=>item.id===assetId);const result=await apiRequest<{records:Array<Record<string,any>>}>("/api/assets/"+encodeURIComponent(assetId)+"/evidence");state.evidenceRecords=result.records;if(asset?.projectId){const [projectEvidence,workspace,snapshot,timelineData]=await Promise.all([apiRequest<{records:Array<Record<string,any>>}>("/api/evidence?projectId="+encodeURIComponent(asset.projectId)),apiRequest<{document:Record<string,any>}>("/api/projects/"+encodeURIComponent(asset.projectId)+"/workspace"),apiRequest<{snapshot:Record<string,any>|null}>("/api/projects/"+encodeURIComponent(asset.projectId)+"/creative-graph/snapshots"),apiRequest<{timelines:Array<any>}>("/api/timelines?projectId="+encodeURIComponent(asset.projectId)+"&includeGraphData=true")]);state.projectEvidenceRecords=projectEvidence.records;state.creativeGraphWorkspace=workspace.document;state.creativeGraphSnapshot=snapshot.snapshot;state.creativeGraphTimelines=timelineData.timelines.map(timeline=>({id:timeline.id,name:timeline.name,timeline:timeline.graphData}));rebuildCreativeGraph();}else{state.projectEvidenceRecords=result.records;state.creativeGraphWorkspace=null;state.creativeGraphTimelines=[];state.creativeGraphSnapshot=null;state.creativeGraph=null;}state.evidenceLoading=false;paint();})().catch(error=>{state.evidenceLoading=false;state.evidenceError=error instanceof Error?error.message:"Evidence records could not be loaded.";paint();});return;}
 const graphSave=target.closest<HTMLElement>("[data-ev-graph-save]");
 if(graphSave){if(!state.projectId||!state.creativeGraph){alert("Load a project creative graph before saving a baseline.");return;}graphSave.setAttribute("disabled","true");void apiRequest<{snapshot:Record<string,any>}>("/api/projects/"+encodeURIComponent(state.projectId)+"/creative-graph/snapshots",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({graph:state.creativeGraph})}).then(result=>{state.creativeGraphSnapshot=result.snapshot;paint();}).catch(error=>{state.evidenceError=error instanceof Error?error.message:"Creative graph baseline could not be saved.";paint();});return;}
 const evidenceClose=target.closest<HTMLElement>("[data-ev-evidence-close]");
 if(evidenceClose){state.evidenceAssetId="";state.evidenceRecords=[];state.evidenceError="";paint();return;}
 const evidenceReview=target.closest<HTMLElement>("[data-ev-evidence-review]");
 if(evidenceReview){const evidenceId=evidenceReview.dataset.evEvidenceReview||"",note=document.querySelector<HTMLTextAreaElement>('[data-evidence-note="'+CSS.escape(evidenceId)+'"]'),status=document.querySelector<HTMLSelectElement>('[data-evidence-status="'+CSS.escape(evidenceId)+'"]'),asset=state.assets.find(item=>item.id===state.evidenceAssetId);if(!asset||!note||!status)return;if(note.value.trim().length<8){alert("Provide a review reason of at least eight characters.");return;}evidenceReview.setAttribute("disabled","true");void apiRequest("/api/assets/"+encodeURIComponent(asset.id)+"/evidence/"+encodeURIComponent(evidenceId)+"/review",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({status:status.value,reviewNote:note.value})}).then(async()=>{state.evidenceRecords=(await apiRequest<{records:Array<Record<string,any>>}>("/api/assets/"+encodeURIComponent(asset.id)+"/evidence")).records;if(state.projectId){state.projectEvidenceRecords=(await apiRequest<{records:Array<Record<string,any>>}>("/api/evidence?projectId="+encodeURIComponent(state.projectId))).records;rebuildCreativeGraph();}state.evidenceError="";paint();}).catch(error=>{state.evidenceError=error instanceof Error?error.message:"Evidence review failed.";paint();});return;}
 const cloudRemove=target.closest<HTMLElement>("[data-ev-cloud-remove]");
 if(cloudRemove){
  const assetId=cloudRemove.dataset.evCloudRemove||"";
  if(!assetId)return;
  if(!window.confirm("Archive this private cloud asset? The asset will be soft-deleted and storage cleanup will follow the configured retention policy."))return;
  void apiRequest("/api/cloud/assets/"+encodeURIComponent(assetId),{method:"DELETE"}).then(async()=>{await refresh();paint();}).catch(error=>alert(error instanceof Error?error.message:"Cloud asset could not be archived."));
  return;
 }
 const cloudJob=target.closest<HTMLElement>("[data-ev-cloud-job]");
 if(cloudJob){
  const assetId=cloudJob.dataset.evCloudAsset||"",jobType=cloudJob.dataset.evCloudJob||"";
  if(!assetId||!jobType)return;
  cloudJob.setAttribute("disabled","true");
  void apiRequest("/api/cloud/assets/"+encodeURIComponent(assetId)+"/media-jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType,options:jobType==="media.thumbnail"?{seconds:1}:{}})})
   .then(async()=>{await refresh();paint();alert("Private cloud processing job queued. Track its status in the Cloud Worker Queue.");})
   .catch(error=>{cloudJob.removeAttribute("disabled");alert(error instanceof Error?error.message:"Cloud media job could not be queued.");});
  return;
 }
 const c2paButton=target.closest<HTMLElement>("[data-ev-c2pa]");
 if(c2paButton){
  const assetId=c2paButton.dataset.evC2pa||"";
  if(!assetId)return;
  state.c2paInspections[assetId]={loading:true};paint();
  void apiRequest<{verification:C2paVerification;notice:string}>("/api/assets/"+encodeURIComponent(assetId)+"/c2pa")
   .then(result=>{state.c2paInspections[assetId]={loading:false,verification:result.verification,notice:result.notice};paint();})
   .catch(error=>{state.c2paInspections[assetId]={loading:false,error:error instanceof Error?error.message:"C2PA inspection failed."};paint();});
  return;
 }
 const selfTestButton=target.closest<HTMLElement>("[data-ev-upscale-self-test]");
 if(selfTestButton){
  const sourceAssetId=document.querySelector<HTMLSelectElement>("#ev-upscale-self-test-asset")?.value||"";
  const model=document.querySelector<HTMLSelectElement>("#ev-upscale-self-test-model")?.value||"";
  const scale=Number(document.querySelector<HTMLSelectElement>("#ev-upscale-self-test-scale")?.value||2);
  if(!sourceAssetId||!model){alert("Select an eligible test image and an installed model first.");return;}
  selfTestButton.setAttribute("disabled","true");
  void apiRequest<{selfTest:{passed:boolean;executionVerified:boolean;inferenceVerified:boolean;model:string;scale:number;outputBytes:number}}>("/api/admin/ai-upscale/self-test",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({sourceAssetId,model,scale})})
   .then(async result=>{await refresh();paint();alert("Inference self-test passed for "+result.selfTest.model+" at "+result.selfTest.scale+"×. Output: "+result.selfTest.outputBytes.toLocaleString()+" bytes. Independent five-category visual review is still required.");})
   .catch(error=>{selfTestButton.removeAttribute("disabled");alert(error instanceof Error?error.message:"Worker inference self-test failed.");});
  return;
 }
 const batchButton=target.closest<HTMLElement>("[data-ev-batch-upscale]");
 if(batchButton){
  const selected=Array.from(document.querySelectorAll<HTMLInputElement>("[data-ev-batch-asset]:checked")).map(input=>input.dataset.evBatchAsset||"").filter(Boolean);
  if(!selected.length){alert("Select at least one original image.");return;}
  if(selected.length>100){alert("A batch can contain at most 100 images.");return;}
  const model=(document.querySelector<HTMLSelectElement>("#ev-batch-upscale-model")?.value||"").trim();
  const scale=Number(document.querySelector<HTMLSelectElement>("#ev-batch-upscale-scale")?.value||4);
  if(!model){alert("No verified enhancement model is available.");return;}
  batchButton.setAttribute("disabled","true");
  void apiRequest("/api/jobs/batch",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({projectId:state.projectId||undefined,model,scale,format:"png",tile:0,items:selected.map(sourceAssetId=>({sourceAssetId}))})})
   .then(async()=>{await refresh();paint();alert("Batch queued. Each image has its own job and shared batch ID.");})
   .catch(error=>{batchButton.removeAttribute("disabled");alert(error instanceof Error?error.message:"Batch submission failed.");});
  return;
 }
 const cloudCancel=target.closest<HTMLElement>("[data-ev-cloud-cancel]");
 if(cloudCancel){
  const id=cloudCancel.dataset.evCloudCancel||"";cloudCancel.setAttribute("disabled","true");
  void apiRequest<{job:{status:string;cancel_requested_at?:string|null};idempotentReplay:boolean;cancellationRequested:boolean}>("/api/cloud/jobs/"+encodeURIComponent(id)+"/cancel",{method:"POST"})
   .then(async result=>{state.message=result.cancellationRequested?(result.job.status==="queued"?"Cancellation queued. The worker will mark the job cancelled before starting execution.":"Cancellation requested. The active worker will stop at its next cancellation check."):"Cloud job cancelled.";await refresh();paint();})
   .catch(error=>{cloudCancel.removeAttribute("disabled");state.message=error instanceof Error?error.message:"Cloud job cancellation could not be recorded.";paint();});
  return;
 }
 const job=target.closest<HTMLElement>("[data-ev-job]");
 if(job){const assetId=job.dataset.evAsset||"",jobType=job.dataset.evJob||"",input:Record<string,unknown>={};for(const [key,value] of Object.entries(job.dataset))if(key.startsWith("ev")&&!["evAsset","evJob"].includes(key)){const name=key.slice(2).replace(/^[A-Z]/,letter=>letter.toLowerCase());input[name]=value!==""&&Number.isFinite(Number(value))?Number(value):value;}void apiRequest("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType,sourceAssetId:assetId,projectId:state.projectId||undefined,...input})}).then(async()=>{await refresh();paint();}).catch(error=>alert(error.message||error));return;}
 const remove=target.closest<HTMLElement>("[data-ev-remove-member]");
 if(remove){void apiRequest("/api/projects/"+state.projectId+"/members/"+remove.dataset.evRemoveMember,{method:"DELETE"}).then(async()=>{await refresh();paint();}).catch(error=>alert(error.message||error));return;}
 const reviewAsset=target.closest<HTMLElement>("[data-ev-review-asset]");
 if(reviewAsset){const form=document.querySelector<HTMLFormElement>("#ev-review-form");if(form){const field=form.elements.namedItem("assetId") as HTMLInputElement|null;if(field)field.value=reviewAsset.dataset.evReviewAsset||"";const asset=state.assets.find(item=>item.id===field?.value);const label=document.querySelector<HTMLElement>("#ev-review-target");if(label)label.textContent="Review attached to: "+(asset?.name||"selected media");form.scrollIntoView({behavior:"smooth",block:"center"});(form.elements.namedItem("body") as HTMLTextAreaElement|null)?.focus();}return;}
 const review=target.closest<HTMLElement>("[data-ev-review-status]");
 if(review){void apiRequest("/api/reviews/"+review.dataset.evReviewId,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({status:review.dataset.evReviewStatus})}).then(async()=>{await refresh();paint();}).catch(error=>alert(error.message||error));return;}
 const retry=target.closest<HTMLElement>("[data-ev-retry]");
 if(retry){
  const id=retry.dataset.evRetry||"";
  retry.setAttribute("disabled","true");
  void apiRequest<{job:RuntimeJob;idempotentReplay:boolean}>("/api/jobs/"+encodeURIComponent(id)+"/retry",{method:"POST",headers:{"idempotency-key":crypto.randomUUID()}})
   .then(async result=>{state.message=result.idempotentReplay?"The existing retry job was restored.":"A new retry job was queued. The failed job remains in history.";await refresh();paint();})
   .catch(error=>{state.message=error instanceof Error?error.message:"The failed job could not be retried.";paint();});
  return;
 }
 const cancel=target.closest<HTMLElement>("[data-ev-cancel]");
 if(cancel){void apiRequest("/api/jobs/"+cancel.dataset.evCancel+"/cancel",{method:"POST"}).then(async()=>{await refresh();paint();}).catch(error=>alert(error.message||error));}
});
