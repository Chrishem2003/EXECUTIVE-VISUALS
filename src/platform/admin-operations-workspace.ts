import { apiRequest } from "../core/api";

import { isAdminOperationsAllowed, isOperatorReviewAllowed } from "./admin-operations-capability";

type Overview={users:number;projects:number;assets:number;jobs:number;jobsByStatus:Record<string,number>;queueHealth:{queued:number;running:number;failed24h:number;expiredLeaseJobs:number;missingLeaseJobs:number;oldestQueuedAt:string|null;oldestRunningAt:string|null;oldestQueuedAgeSeconds:number|null;oldestRunningAgeSeconds:number|null;status:"healthy"|"warning"|"critical"};usage30d:{operations:number;estimatedCostMicros:number};generatedAt:string;runtime:{authMode:string;dataPersistence:string;persistentDataRequired:boolean}};
type UserRow={id:string;email:string;authSource:string;createdAt:string;projects:number;jobs:number;usage30d:number;isSuspended:boolean|null;bannedUntil:string|null;emailVerified:boolean|null;platformAdminRole:string|null;accountStatus:string;ownerProtected:boolean};
type AdminSessionRow={userId:string;email:string;createdAt:string;accessExpiresAt:string;expiresAt:string};
type OwnerSecurity={ownerIdentity:boolean;emailVerified:boolean;assuranceLevel:string;adminAccess:boolean;factors:Array<{id:string;factor_type:string;friendly_name:string;status:string;created_at:string|null}>};
let adminSessions:AdminSessionRow[]=[];let adminControlsReady=false;let adminSessionMessage="";let adminAccountActionMessage="";let ownerSecurity:OwnerSecurity|null=null;
type JobRow={id:string;email:string;jobType:string;status:string;progress:number;attempts:number;createdAt:string;updatedAt:string;completedAt:string|null;leaseExpiresAt?:string|null;leaseHeartbeatAt?:string|null;leaseState?:"active"|"expired"|"missing"|"not_running"};
type ProviderModelRow={id:string;label:string;readiness?:string;available?:boolean;executionVerified?:boolean;qualityVerified?:boolean;reason?:string;resolutions?:string[];aspectRatios?:string[];inputModes?:string[];minDurationSeconds?:number;maxDurationSeconds?:number};
type ProviderRow={id:string;provider:string;status:string;enabled:boolean;configured:boolean;remote:boolean;model:string|null;reason:string;capabilities:string[];availableModels?:ProviderModelRow[];modelCapabilities?:{startFrame?:boolean;endFrame?:boolean;referenceImages?:boolean;audioModes?:string[];resolutions?:string[];aspectRatios?:string[];minDurationSeconds?:number;maxDurationSeconds?:number}|null;pricing?:{configured:boolean;rejectedCount:number;models:Array<{provider:string;model:string;currency:string;sourceUrl:string;observedAt:string;expiresAt:string}>}|null};
type ProviderSummary={total:number;ready:number;disabled:number;unverified:number;needsConfiguration:number;remoteOptInRequired:number;unavailable:number;models:number;qualityVerifiedModels:number};
type GenerationReadiness={status:"ready"|"blocked";canSubmit:boolean;checks:Record<string,boolean>;blockers:Array<{check:string;message:string}>;videoProvider:{provider:string;model:string|null;status:string;remote:boolean}|null;appDataPersistence:string;appDataPersistenceWarning:string|null;policy:{requestsSubmitted:boolean;providerCredentialsExposed:boolean;chargesInitiated:boolean}};
type AuditRow={id:number|string;ownerId:string;customerId?:string|null;email:string;eventType:string;subjectType:string;subjectId:string;createdAt:string;durable?:boolean};
type SubmissionReview={review_id:string;receipt_id:string;job_id:string;task_id:string;provider:string;decision:string;observed_provider_task_id:string|null;opened_by:string;evidence_type:string;evidence_reference:string;evidence_sha256:string;rationale:string;status:string;reviewed_by:string|null;review_evidence_reference:string|null;review_evidence_sha256:string|null;review_rationale:string|null;created_at:string;reviewed_at:string|null};
type OperatorCandidate={receipt_id:string;job_id:string;task_id:string;owner_id:string;project_id:string;provider:string;model:string;receipt_state:string;task_state:string;job_status:string;created_at:string;updated_at:string;lease_expires_at:string|null;usage_tag:string};
type OperatorEvidence={evidenceId:string;evidenceReference:string;objectPath:string;contentType:string;byteSize:number;sha256:string;signedUrl:string;expiresInSeconds:number};
type BillingOps={access:"ready"|"restricted"|"partial";provider:any;reconciliation:any;recovery:any;message:string;actionMessage:string};
let refreshSequence=0;
const state:{loading:boolean;error:string;overview:Overview|null;users:UserRow[];jobs:JobRow[];providers:ProviderRow[];providerSummary:ProviderSummary;generationReadiness:GenerationReadiness|null;audit:AuditRow[];userQuery:string;billingOps:BillingOps;operatorCandidates:OperatorCandidate[];submissionReviews:SubmissionReview[];operatorReviewMessage:string;updatedAt:string}={loading:false,error:"Checking administrator access…",overview:null,users:[],jobs:[],providers:[],providerSummary:{total:0,ready:0,disabled:0,unverified:0,needsConfiguration:0,remoteOptInRequired:0,unavailable:0,models:0,qualityVerifiedModels:0},generationReadiness:null,audit:[],userQuery:"",billingOps:{access:"restricted",provider:null,reconciliation:null,recovery:null,message:"Billing administrator role has not been checked.",actionMessage:""},operatorCandidates:[],submissionReviews:[],operatorReviewMessage:"Recovery queue has not been loaded.",updatedAt:""};
const esc=(value:unknown)=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
const date=(value:string|null|undefined)=>{if(!value)return "—";const d=new Date(value);return Number.isNaN(d.getTime())?"—":d.toLocaleString();};
const duration=(value:number|null|undefined)=>{if(value===null||value===undefined||!Number.isFinite(value))return "—";const seconds=Math.max(0,Math.floor(value));if(seconds<60)return seconds+"s";const minutes=Math.floor(seconds/60);if(minutes<60)return minutes+"m";const hours=Math.floor(minutes/60);if(hours<24)return hours+"h "+(minutes%60)+"m";return Math.floor(hours/24)+"d "+(hours%24)+"h";};
const money=(value:number)=>{const n=Number(value||0)/1_000_000;return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(n);};
function pricingFreshness(expiresAt:string,observedAt:string){const expiry=Date.parse(expiresAt),observed=Date.parse(observedAt);if(!Number.isFinite(observed))return "Observation date not supplied";if(!Number.isFinite(expiry))return "Expiry not supplied";if(expiry<=Date.now())return "Expired";if(expiry<=Date.now()+7*24*60*60*1000)return "Expires within 7 days";return "Current until "+new Date(expiry).toLocaleDateString();}
function renderGenerationReadiness(){
 const readiness=state.generationReadiness;
 if(!readiness)return '<div class="notice warning">Video generation readiness has not been loaded.</div>';
 const checks=Object.entries(readiness.checks).map(([key,ok])=>'<span class="readiness-pill '+(ok?"good":"warn")+'">'+esc(key.replace(/([A-Z])/g," $1").replace(/^./,value=>value.toUpperCase()))+": "+(ok?"passed":"blocked")+'</span>').join("");
 const blockers=readiness.blockers.length?'<ul>'+readiness.blockers.map(item=>'<li>'+esc(item.message)+'</li>').join("")+'</ul>':'<p class="muted">Infrastructure gates are ready. Each generation still requires user authorization, a valid cost estimate and a recorded budget approval.</p>';
 return '<article class="admin-ops-provider admin-ops-generation-readiness"><div><b>Video generation execution gate</b><span class="readiness-pill '+(readiness.canSubmit?"good":"warn")+'">'+(readiness.canSubmit?"Ready for approved submissions":"Blocked · prerequisites missing")+'</span></div><p>'+esc(readiness.videoProvider?readiness.videoProvider.provider+" · "+(readiness.videoProvider.model||"model not selected")+" · "+readiness.videoProvider.status:"No ready video provider")+'</p><div class="admin-ops-tags">'+checks+'</div>'+blockers+(readiness.appDataPersistenceWarning?'<p class="notice warning">'+esc(readiness.appDataPersistenceWarning)+'</p>':'')+'<small>Diagnostic only · no provider request, generation job or charge was submitted.</small></article>';
}
async function evidenceBase64(file:File):Promise<string>{
 if(file.size<1||file.size>8*1024*1024)throw new Error("Evidence files must be between 1 byte and 8 MiB.");
 const bytes=new Uint8Array(await file.arrayBuffer());
 let binary="";
 for(let offset=0;offset<bytes.length;offset+=0x8000)binary+=String.fromCharCode(...bytes.subarray(offset,Math.min(offset+0x8000,bytes.length)));
 return btoa(binary);
}
async function uploadOperatorEvidence({receiptId,reviewId=null,purpose,file}:{receiptId:string;reviewId?:string|null;purpose:"opening"|"decision";file:File}):Promise<OperatorEvidence>{
 const supported=["image/jpeg","image/png","image/webp","application/pdf","text/plain","text/vtt","application/json"];
 if(!supported.includes(file.type))throw new Error("Use a PNG, JPEG, WebP, PDF, plain-text, VTT or JSON evidence file.");
 const dataBase64=await evidenceBase64(file);
 const result=await apiRequest<{evidence:OperatorEvidence}>("/api/admin/operations/transformation-reviews/evidence",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({receiptId,reviewId,purpose,contentType:file.type,dataBase64})
 });
 return result.evidence;
}
async function refreshOperatorRecoveryQueue(){
 const [candidateResult,reviewResult]=await Promise.all([
  apiRequest<{candidates:OperatorCandidate[]}>("/api/admin/operations/transformation-reviews/candidates?limit=100"),
  apiRequest<{reviews:SubmissionReview[]}>("/api/admin/operations/transformation-reviews?limit=100")
 ]);
 state.operatorCandidates=candidateResult.candidates||[];
 state.submissionReviews=reviewResult.reviews||[];
 state.operatorReviewMessage="Loaded "+state.operatorCandidates.length+" ambiguous submissions and "+state.submissionReviews.length+" review records.";
}
function evidenceViewLink(reference:string|null|undefined):string{
 const match=String(reference||"").match(/^neon-evidence:\/\/([0-9a-f-]{36})$/i);
 return match?'<a href="/api/admin/operations/transformation-reviews/evidence/'+encodeURIComponent(match[1])+'" target="_blank" rel="noopener noreferrer">View private evidence</a>':'';
}
function renderSubmissionReviewPanel(){
 const candidates=state.operatorCandidates.map(row=>'<article class="admin-ops-provider"><div><b>'+esc(row.provider)+' · '+esc(row.model)+'</b><span class="readiness-pill neutral">'+esc(row.receipt_state)+' / '+esc(row.task_state)+'</span></div><small>Receipt '+esc(row.receipt_id)+'</small><small>Job '+esc(row.job_id)+' · Task '+esc(row.task_id)+'</small><small>Project '+esc(row.project_id)+' · Queue '+esc(row.job_status)+'</small><small>Dispatch '+esc(date(row.created_at))+' · Lease expires '+esc(date(row.lease_expires_at))+'</small><form data-operator-review-open><input type="hidden" name="receiptId" value="'+esc(row.receipt_id)+'"><label>Provider finding<select name="decision"><option value="provider_task_found">Provider task found</option><option value="provider_absence_confirmed">Provider confirms no task</option></select></label><label>Observed provider task ID<input name="providerTaskId" maxlength="240" placeholder="Required if task was found"></label><label>Evidence type<input name="evidenceType" required maxlength="80" value="provider_dashboard"></label><label>Evidence file<input name="evidenceFile" type="file" accept="image/png,image/jpeg,image/webp,application/pdf,text/plain,text/vtt,application/json" required></label><label>Investigation rationale<textarea name="rationale" required minlength="12" maxlength="2000" rows="3" placeholder="Record provider account, exact time window and evidence details"></textarea></label><button type="submit" class="secondary">Upload evidence and open review</button></form></article>').join("");
 const reviews=state.submissionReviews.map(row=>'<article class="admin-ops-provider"><div><b>'+esc(row.provider)+' · '+esc(row.decision.replaceAll("_"," "))+'</b><span class="readiness-pill '+(row.status==="approved"?"good":row.status==="rejected"?"warn":"neutral")+'">'+esc(row.status)+'</span></div><small>Receipt '+esc(row.receipt_id)+' · Job '+esc(row.job_id)+' · Task '+esc(row.task_id)+'</small><small>Opened by '+esc(row.opened_by)+' · '+esc(date(row.created_at))+'</small><small>Opening evidence '+esc(row.evidence_reference)+' · SHA-256 '+esc(row.evidence_sha256)+'</small>'+evidenceViewLink(row.evidence_reference)+'<p>'+esc(row.rationale)+'</p>'+(row.status==="pending"?'<form data-operator-review-decision><input type="hidden" name="reviewId" value="'+esc(row.review_id)+'"><input type="hidden" name="receiptId" value="'+esc(row.receipt_id)+'"><label>Independent decision<select name="decision"><option value="approved">Approve evidence</option><option value="rejected">Reject evidence</option></select></label><label>Independent evidence file<input name="evidenceFile" type="file" accept="image/png,image/jpeg,image/webp,application/pdf,text/plain,text/vtt,application/json" required></label><label>Independent rationale<textarea name="rationale" required minlength="12" maxlength="2000" rows="3" placeholder="Explain your independent verification"></textarea></label><button type="submit" class="secondary">Upload evidence and record decision</button></form>':'<small>Reviewed by '+esc(row.reviewed_by||"—")+' · '+esc(date(row.reviewed_at))+'</small><small>Decision evidence '+esc(row.review_evidence_reference||"—")+' · SHA-256 '+esc(row.review_evidence_sha256||"—")+'</small>'+evidenceViewLink(row.review_evidence_reference)+'<p>'+esc(row.review_rationale||"")+'</p>')+'</article>').join("");
 return '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">TWO-PERSON PROVIDER RECOVERY</div><h2>Ambiguous submission control centre</h2></div><button class="secondary" type="button" data-operator-review-refresh '+(state.loading?'disabled':'')+'>Refresh recovery queue</button></div><p class="muted">The queue discovers ambiguous durable submissions automatically. Opening and decision evidence are uploaded to private Neon object storage, read back and SHA-256 verified before the database accepts their immutable references. A different AAL2 operator must make the second decision. No provider resubmission occurs here.</p>'+(state.operatorReviewMessage?'<div class="notice">'+esc(state.operatorReviewMessage)+'</div>':'')+'<h3>Unreviewed ambiguous submissions</h3>'+(state.operatorCandidates.length?'<div class="admin-ops-grid">'+candidates+'</div>':'<div class="empty">No ambiguous submissions currently require review.</div>')+'<h3>Two-person review history</h3>'+(state.submissionReviews.length?'<div class="admin-ops-grid">'+reviews+'</div>':'<div class="empty">No operator review records are available.</div>')+'</section>';
}
function statusClass(value:string){return ["ready","succeeded","completed","active"].includes(value)?"good":["failed","disabled","needs_configuration","remote_opt_in_required"].includes(value)?"warn":"neutral";}
function renderAdminSecurityPanel(){
 const sessionRows=adminSessions.map(s=>'<tr><td><b>'+esc(s.email)+'</b><small>'+esc(s.userId)+'</small></td><td>'+esc(date(s.createdAt))+'</td><td>'+esc(date(s.accessExpiresAt))+'</td><td>'+esc(date(s.expiresAt))+'</td></tr>').join("");
 const owner=ownerSecurity;
 return '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">OWNER IDENTITY & MFA</div><h2>Owner security posture</h2></div><span class="readiness-pill '+(owner?.adminAccess?"good":"warn")+'">'+(owner?.adminAccess?"AAL2 verified":"MFA verification required")+'</span></div>'+
 '<div class="admin-ops-status-grid"><div><span>Owner identity</span><b>'+(owner?.ownerIdentity?"Verified":"Not verified")+'</b></div><div><span>Email verification</span><b>'+(owner?.emailVerified?"Confirmed":"Unconfirmed")+'</b></div><div><span>Assurance level</span><b>'+esc(owner?.assuranceLevel||"unknown")+'</b></div><div><span>Authenticator factors</span><b>'+Number(owner?.factors?.filter(f=>f.status==="verified").length||0)+'</b></div></div>'+
 (owner?.factors?.length?'<div class="admin-ops-audit">'+owner.factors.map(f=>'<article><b>'+esc(f.friendly_name||"Authenticator")+'</b><small>'+esc(f.factor_type)+' · '+esc(f.status)+'</small><time>'+esc(date(f.created_at))+'</time></article>').join("")+'</div>':'<p class="muted">No verified authenticator factor was returned. Complete owner TOTP enrollment in Project settings.</p>')+
 '<div class="admin-ops-section"><div><div class="eyebrow">ACTIVE APPLICATION SESSIONS</div><h2>Session inventory</h2></div><span class="muted">'+adminSessions.length+' sessions</span></div>'+
 (adminSessionMessage?'<div class="notice">'+esc(adminSessionMessage)+'</div>':'')+
 (adminSessions.length?'<div class="admin-ops-table-wrap"><table class="admin-ops-table"><thead><tr><th>Account</th><th>Created</th><th>Access token expiry</th><th>Session expiry</th></tr></thead><tbody>'+sessionRows+'</tbody></table></div>':'<div class="empty">No active application sessions were found.</div>')+
 (owner?.adminAccess?'<form data-owner-revoke-all><label>Emergency sign-out reason<input name="reason" required minlength="8" maxlength="500" placeholder="Why are all owner sessions being revoked?"></label><small>Do not include passwords, tokens or authenticator codes.</small><button type="submit" class="secondary">Revoke all owner sessions and sign out everywhere</button></form>':'')+
 '<small>Session tokens and refresh credentials are never exposed. Session revocation is performed through Supabase Auth and removes local encrypted records only after remote revocation is confirmed.</small></section>';
}
function renderComplimentaryAccessPanel(){
 const customers=state.users.filter(user=>user.authSource==="supabase"&&user.accountStatus==="active"&&user.emailVerified===true&&!user.isSuspended&&!user.ownerProtected&&!user.platformAdminRole);
 const ready=adminControlsReady&&state.billingOps.access!=="restricted";
 const options=customers.map(user=>'<option value="'+esc(user.id)+'">'+esc(user.email)+' · '+esc(user.id.slice(0,8))+'</option>').join("");
 const status=!adminControlsReady
  ?"Account directory and server-side Supabase administration are not ready."
  :state.billingOps.access==="restricted"
   ?"Billing administration is disabled or unavailable. Verify the server-side Supabase key and enable the staging billing API before granting access."
   :customers.length===0
    ?"No active customer accounts are available for a complimentary grant."
    :"Ready · owner AAL2 required at submission.";
 return '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">COMPLIMENTARY ACCESS</div><h2>Grant Free plan access</h2></div><span class="readiness-pill '+(ready&&customers.length?"good":"warn")+'">'+(ready&&customers.length?"Ready":"Not yet available")+'</span></div>'+
 '<p class="muted">The current Free plan includes 3 projects, 1 team seat, timeline editing and 512 MB asset storage. It grants <b>0 AI credits</b> and keeps AI generation disabled, so this grant does not authorize paid model execution.</p>'+
 '<div class="notice '+(ready&&customers.length?"":"warning")+'">'+esc(status)+'</div>'+
 '<form class="admin-ops-user-search" data-admin-free-access-grant><label>Customer account<select name="customerId" required '+(!ready||!customers.length?'disabled':'')+'><option value="">Choose an active customer</option>'+options+'</select></label>'+
 '<label>Complimentary access period (days)<input name="periodDays" type="number" min="1" max="366" step="1" value="30" required '+(!ready||!customers.length?'disabled':'')+'></label>'+
 '<label>Audit reason<textarea name="reason" required minlength="8" maxlength="500" rows="2" placeholder="Explain why this customer is receiving complimentary access" '+(!ready||!customers.length?'disabled':'')+'></textarea></label>'+
 '<small>Free plan only · 30-day default · maximum 366 days · no AI generation credits. Every grant requires recent owner MFA and is recorded in the subscription event ledger. Do not include passwords, tokens or authenticator codes in the reason.</small>'+
 '<button type="submit" class="secondary" '+(!ready||!customers.length?'disabled':'')+'>Grant complimentary Free access</button></form></section>';
}

export function renderAdminOperationsWorkspace(){
 if(!isAdminOperationsAllowed()&&!isOperatorReviewAllowed())return '<div class="notice warning">Administrator or separately provisioned operator access is required to view this workspace.</div>';
 if(!isAdminOperationsAllowed())return '<div class="admin-ops-head"><div><div class="eyebrow">RESTRICTED · OPERATOR ACCESS</div><h1>Provider recovery review</h1><p>Two-person review of ambiguous provider submissions. This role cannot access billing or general platform administration.</p></div><button class="secondary" data-operator-review-refresh>Refresh</button></div>'+renderSubmissionReviewPanel();
 const o=state.overview;
 const metric=(label:string,value:string|number,detail:string)=>'<article class="admin-ops-metric"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong><span>'+esc(detail)+'</span></article>';
 return '<div class="admin-ops-head"><div><div class="eyebrow">RESTRICTED · PLATFORM OPERATIONS</div><h1>Administrator control centre</h1><p>Live operational visibility for accounts, workloads, model providers and audit activity. Sensitive provider credentials are never returned to this screen.</p></div><button class="secondary" data-admin-ops-refresh '+(state.loading?'disabled':'')+'>↻ '+(state.loading?'Refreshing':'Refresh live data')+'</button></div>'+renderSubmissionReviewPanel()+
 (state.error?'<div class="notice '+(state.overview?'':'warning')+'">'+esc(state.error)+'</div>':'')+(adminAccountActionMessage?'<div class="notice">'+esc(adminAccountActionMessage)+'</div>':'')+
 '<section class="admin-ops-metrics">'+metric("Accounts",o?.users??"—","Registered application users")+metric("Projects",o?.projects??"—","Persistent project records")+metric("Private assets",o?.assets??"—","Asset metadata records")+metric("Jobs",o?.jobs??"—","All recorded processing jobs")+'</section>'+
 '<section class="admin-ops-grid"><article class="panel"><div class="eyebrow">WORKER HEALTH</div><h2>Job queue by state</h2><span class="readiness-pill '+(o?.queueHealth?.status==="critical"?"warn":o?.queueHealth?.status==="warning"?"neutral":"good")+'">'+esc(o?.queueHealth?.status||"unknown")+' queue health</span><div class="admin-ops-status-grid">'+Object.entries(o?.jobsByStatus||{}).map(([key,value])=>'<div><span>'+esc(key.replaceAll("_"," "))+'</span><b>'+Number(value).toLocaleString()+'</b></div>').join("")+'</div><div class="admin-ops-status-grid"><div><span>Queued</span><b>'+Number(o?.queueHealth?.queued||0).toLocaleString()+'</b></div><div><span>Running</span><b>'+Number(o?.queueHealth?.running||0).toLocaleString()+'</b></div><div><span>Failed · 24h</span><b>'+Number(o?.queueHealth?.failed24h||0).toLocaleString()+'</b></div><div><span>Expired leases</span><b>'+Number(o?.queueHealth?.expiredLeaseJobs||0).toLocaleString()+'</b></div><div><span>Missing leases</span><b>'+Number(o?.queueHealth?.missingLeaseJobs||0).toLocaleString()+'</b></div></div><p class="muted">Oldest queued: '+esc(duration(o?.queueHealth?.oldestQueuedAgeSeconds))+' ago ('+esc(date(o?.queueHealth?.oldestQueuedAt))+') · oldest running: '+esc(duration(o?.queueHealth?.oldestRunningAgeSeconds))+' ago ('+esc(date(o?.queueHealth?.oldestRunningAt))+')</p><p class="muted">Read-only health snapshot. This view does not retry, cancel or modify jobs.</p></article>'+
 '<article class="panel"><div class="eyebrow">AI USAGE · LAST 30 DAYS</div><h2>'+Number(o?.usage30d.operations||0).toLocaleString()+' operations</h2><div class="admin-ops-cost">'+money(o?.usage30d.estimatedCostMicros||0)+'</div><p class="muted">Estimated provider cost from recorded usage events; not an invoice or settled charge.</p></article></section>'+
 '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">MODEL CONNECTIVITY</div><h2>AI provider readiness</h2></div><span class="muted">Status only · credentials remain server-side</span></div>'+
 (renderGenerationReadiness())+
 '<div class="admin-ops-status-grid">'+[["Ready",state.providerSummary.ready],["Remote opt-in",state.providerSummary.remoteOptInRequired],["Needs configuration",state.providerSummary.needsConfiguration],["Unverified",state.providerSummary.unverified],["Disabled",state.providerSummary.disabled],["Unavailable",state.providerSummary.unavailable],["Models",state.providerSummary.models],["Quality verified",state.providerSummary.qualityVerifiedModels]].map(([label,value])=>'<div><span>'+label+'</span><b>'+Number(value).toLocaleString()+'</b></div>').join("")+'</div>'+
 (state.providers.length?'<div class="admin-ops-provider-grid">'+state.providers.map(p=>'<article class="admin-ops-provider"><div><b>'+esc(p.provider||p.id)+'</b><span class="readiness-pill '+statusClass(p.status)+'">'+esc(p.status.replaceAll("_"," "))+'</span></div><small>'+esc(p.model||"No model selected")+'</small><p>'+esc(p.reason||"No additional status details.")+'</p><div class="admin-ops-tags"><span>'+ (p.enabled?"Enabled":"Disabled")+'</span><span>'+ (p.configured?"Configured":"Not configured")+'</span><span>'+ (p.remote?"Remote":"Local / unknown")+'</span></div>'+(p.capabilities?.length?'<div class="admin-ops-tags">'+p.capabilities.map(cap=>'<span>'+esc(cap)+'</span>').join("")+'</div>':'')+(p.availableModels?.length?'<div class="admin-ops-models"><small>Supported models</small>'+p.availableModels.map(model=>'<div><b>'+esc(model.label||model.id)+'</b><span>'+esc(model.readiness|| (model.qualityVerified?"Quality verified":model.executionVerified?"Execution verified":"Adapter supported"))+'</span>'+(model.resolutions?.length?'<small>Resolutions: '+esc(model.resolutions.join(" · "))+'</small>':'')+(model.aspectRatios?.length?'<small>Aspect ratios: '+esc(model.aspectRatios.join(" · "))+'</small>':'')+(model.inputModes?.length?'<small>Inputs: '+esc(model.inputModes.join(" · "))+'</small>':'')+(model.minDurationSeconds!==undefined||model.maxDurationSeconds!==undefined?'<small>Duration: '+esc(String(model.minDurationSeconds??"—"))+'–'+esc(String(model.maxDurationSeconds??"—"))+' sec</small>':'')+(model.reason?'<small>'+esc(model.reason)+'</small>':'')+'</div>').join("")+'</div>':'')+(p.modelCapabilities?'<small>Video profile: '+esc((p.modelCapabilities.resolutions||[]).join(" / ")||"Provider defaults")+' · '+esc((p.modelCapabilities.aspectRatios||[]).join(" / ")||"Provider aspect ratios")+'</small>':'')+(p.pricing?'<div class="admin-ops-pricing"><b>Pricing catalogue metadata</b><small>'+(p.pricing.configured?"Configured":"Not configured")+' · '+p.pricing.models.length+' model entries · '+p.pricing.rejectedCount+' rejected</small><small>Source and freshness metadata only; this screen does not display a price quote or guarantee provider billing rates.</small>'+(p.pricing.models.length?'<div class="admin-ops-pricing-list">'+p.pricing.models.map(item=>'<div><b>'+esc(item.provider+" · "+item.model)+'</b><span>'+esc(item.currency||"Currency not supplied")+' · '+esc(pricingFreshness(item.expiresAt,item.observedAt))+'</span><small>Observed: '+esc(date(item.observedAt))+' · Expires: '+esc(date(item.expiresAt))+'</small></div>').join("")+'</div>':'<small>No validated model pricing metadata is available.</small>')+'</div>':'')+'</article>').join("")+'</div>':'<div class="empty">No provider status has been returned.</div>')+'</section>'+
 renderAdminSecurityPanel()+
 '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">ACCOUNT DIRECTORY</div><h2>Recent application users</h2></div><span class="muted">'+state.users.length+' matching accounts</span></div>'+
 '<form class="admin-ops-user-search" data-admin-user-search><label for="admin-user-query">Find an account by email or ID</label><div><input id="admin-user-query" name="q" type="search" maxlength="120" value="'+esc(state.userQuery)+'" placeholder="Search email address or account ID" '+(state.loading?'disabled':'')+'><button class="secondary" type="submit" '+(state.loading?'disabled':'')+'>Search accounts</button><button class="secondary" type="button" data-admin-user-clear '+(!state.userQuery||state.loading?'disabled':'')+'>Clear search</button></div></form>' +
 (state.users.length?'<div class="admin-ops-table-wrap"><table class="admin-ops-table"><thead><tr><th>Account</th><th>Auth</th><th>Projects</th><th>Jobs</th><th>Usage · 30d</th><th>Created</th><th>Security controls</th></tr></thead><tbody>'+state.users.map(u=>'<tr><td><b>'+esc(u.email)+'</b><small>'+esc(u.id)+'</small></td><td>'+esc(u.authSource)+'</td><td>'+u.projects+'</td><td>'+u.jobs+'</td><td>'+u.usage30d+'</td><td>'+esc(date(u.createdAt))+'</td><td>'+(u.ownerProtected?'<span class="readiness-pill good">'+(u.platformAdminRole?'Administrator protected · '+esc(u.platformAdminRole):'Owner protected')+'</span>':adminControlsReady&&u.authSource==="supabase"&&u.accountStatus!=="not_found"&&u.isSuspended!==null?'<span class="readiness-pill '+(u.accountStatus==="suspended"?"warn":u.accountStatus==="active"?"good":"neutral")+'">'+esc(u.accountStatus||"unknown")+'</span><form data-admin-user-action><input type="hidden" name="userId" value="'+esc(u.id)+'"><label>Action<select name="action"><option value="revoke-sessions">Revoke all sessions</option>'+(u.isSuspended?'<option value="restore">Restore account</option>':'<option value="suspend">Suspend account</option>')+'</select></label><label>Reason<input name="reason" required minlength="8" maxlength="500" placeholder="Required audit reason"></label><small>Do not include passwords, tokens or authenticator codes.</small><button type="submit" class="secondary">Apply security action</button></form>':'<span class="muted">Supabase account controls unavailable</span>')+'</td></tr>').join("")+'</tbody></table></div>':state.userQuery?'<div class="empty">No accounts matched “'+esc(state.userQuery)+'”. Clear the search to view recent accounts.</div>':'<div class="empty">No application users found.</div>')+'</section>'+
 '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">SUBSCRIPTION & BILLING OPERATIONS</div><h2>Billing readiness and recovery</h2></div><button class="secondary" data-tab="billing">Open customer billing</button></div>'+
 (state.billingOps.access==="ready"?'<div class="admin-ops-grid"><article class="admin-ops-provider"><b>Payment provider readiness</b><span class="readiness-pill '+(state.billingOps.provider?.liveRecurringChargesEnabled?"warn":"neutral")+'">'+(state.billingOps.provider?.liveRecurringChargesEnabled?"Recurring enabled":"Recurring charges disabled")+'</span><p>'+esc(state.billingOps.provider?.reason||state.billingOps.provider?.migrationRequired||"Provider readiness loaded.")+'</p><small>API versions: '+esc(state.billingOps.provider?.currentIntegrationApiVersion||"—")+' · plan API '+esc(state.billingOps.provider?.recurringPaymentPlansApiVersion||"—")+'</small></article><article class="admin-ops-provider"><b>Subscription reconciliation</b><strong>'+Number(state.billingOps.reconciliation?.events?.length||0).toLocaleString()+' events awaiting review</strong><p>Automated entitlement changes: '+(state.billingOps.reconciliation?.automatedEntitlementChanges?"enabled":"disabled")+'</p></article><article class="admin-ops-provider"><b>Payment recovery</b><strong>'+Number(state.billingOps.recovery?.summary?.openAttempts||0).toLocaleString()+' open attempts</strong><p>'+Number(state.billingOps.recovery?.summary?.scheduledRetries||0)+' scheduled retries · '+Number(state.billingOps.recovery?.summary?.exhausted||0)+' exhausted</p><small>'+esc(state.billingOps.recovery?.note||"Customer retry remains explicit; automatic charges are disabled.")+'</small></article></div>'+
 (state.billingOps.actionMessage?'<div class="notice">'+esc(state.billingOps.actionMessage)+'</div>':'')+
 (state.billingOps.reconciliation?.events?.length?'<div class="admin-ops-grid">'+state.billingOps.reconciliation.events.map((event:any)=>'<article class="admin-ops-provider"><b>'+esc(event.eventType||"subscription.cancelled")+'</b><small>'+esc(event.customerEmail||"Customer email unavailable")+' · provider plan '+esc(event.providerPlanId??"missing")+' · status '+esc(event.providerStatus||"unknown")+'</small><small>Event '+esc(event.id)+' · received '+esc(date(event.receivedAt))+'</small><form data-admin-subscription-reconcile><input type="hidden" name="eventId" value="'+esc(event.id)+'"><label>Exact local subscription ID<input name="subscriptionId" required minlength="36" maxlength="36" placeholder="UUID from the customer subscription record"></label><label>Review reason<textarea name="reason" required minlength="3" maxlength="500" rows="2" placeholder="Explain how the provider plan and customer identity were matched"></textarea></label><button type="submit" class="secondary">Verify match and reconcile cancellation</button></form><small>Requires a configured provider plan ID, exact customer email match and exactly one current subscription. Ambiguous events remain in review.</small></article>').join("")+'</div>':'<div class="empty">No subscription cancellation events are awaiting review.</div>'):'<div class="notice warning">'+esc(state.billingOps.message||"Billing admin endpoints are unavailable.")+' Billing mutations remain in the protected Financial Command Centre and require recent owner AAL2 or an explicitly provisioned finance role.</div>')+
 '</section>'+
 renderComplimentaryAccessPanel()+
 '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">EXECUTION MONITOR</div><h2>Recent processing jobs</h2></div><span class="muted">'+state.jobs.length+' shown</span></div>'+
 (state.jobs.length?'<div class="admin-ops-table-wrap"><table class="admin-ops-table"><thead><tr><th>Job</th><th>Account</th><th>Type</th><th>Status</th><th>Progress</th><th>Attempts</th><th>Created</th></tr></thead><tbody>'+state.jobs.map(j=>'<tr><td><code>'+esc(j.id.slice(0,12))+'</code></td><td>'+esc(j.email)+'</td><td>'+esc(j.jobType)+'</td><td><span class="readiness-pill '+statusClass(j.status)+'">'+esc(j.status)+'</span>'+(j.status==="running"?'<small class="readiness-pill '+(j.leaseState==="active"?"good":"warn")+'">Lease: '+esc(j.leaseState||"unknown")+'</small>'+(j.leaseExpiresAt?'<small class="muted">Expires '+esc(date(j.leaseExpiresAt))+'</small>':''):'')+'</td><td>'+Math.max(0,Math.min(100,Number(j.progress)||0))+'%</td><td>'+j.attempts+'</td><td>'+esc(date(j.createdAt))+'</td></tr>').join("")+'</tbody></table></div>':'<div class="empty">No processing jobs found.</div>')+'</section>'+
 '<section class="panel"><div class="admin-ops-section"><div><div class="eyebrow">GOVERNANCE</div><h2>Recent audit activity</h2></div><span class="muted">'+state.audit.length+' shown</span></div>'+
 (state.audit.length?'<div class="admin-ops-audit">'+state.audit.map(e=>{const customer=e.customerId?state.users.find(user=>user.id===e.customerId)?.email||e.customerId.slice(0,8):"";return '<article><b>'+esc(e.eventType.replaceAll("_"," "))+'</b><small>'+esc(e.email)+(customer?' · Customer '+esc(customer):'')+' · '+esc(e.subjectType)+' '+esc(e.subjectId)+' · '+(e.durable?"durable":"local")+'</small><time>'+esc(date(e.createdAt))+'</time></article>';}).join("")+'</div>':'<div class="empty">No audit activity recorded.</div>')+'</section>'+
 '<footer class="admin-ops-footer">Last fully successful refresh: '+esc(state.updatedAt||"Not yet")+'. Runtime: '+esc(o?.runtime.authMode||"unknown")+'. Storage: '+esc(o?.runtime.dataPersistence||"unknown")+'. '+(o?.runtime.persistentDataRequired?"Persistent storage is required by configuration.":"Persistent storage is not enforced by configuration.")+'</footer>'+
 '<div class="admin-ops-links"><button class="secondary" data-tab="finance">Open financial command centre</button><button class="secondary" data-tab="readiness">Open release readiness</button><button class="secondary" data-tab="engines">Open creative engines</button></div>';
}
export async function loadAdminOperationsWorkspace(){
 if(!isAdminOperationsAllowed()&&!isOperatorReviewAllowed()){state.error="Administrator or operator access is required to load this workspace.";state.loading=false;paint();return;}
 const requestId=++refreshSequence;
 state.loading=true;state.error="";paint();
 if(!isAdminOperationsAllowed()){
  try{await refreshOperatorRecoveryQueue();}
  catch(error){state.operatorReviewMessage=error instanceof Error?error.message:"Operator recovery queue unavailable.";}
  finally{if(requestId===refreshSequence){state.loading=false;paint();}}
  return;
 }
 try{
  await refreshOperatorRecoveryQueue().catch(error=>{state.operatorReviewMessage=error instanceof Error?error.message:"Operator recovery queue unavailable.";});
  const coreResults=await Promise.allSettled([
   apiRequest<{overview:Overview}>("/api/admin/operations/overview"),
   apiRequest<{users:UserRow[]}>("/api/admin/operations/users?limit=100&q="+encodeURIComponent(state.userQuery)),
   apiRequest<{jobs:JobRow[]}>("/api/admin/operations/jobs?limit=100"),
   apiRequest<{providers:ProviderRow[];summary:ProviderSummary;generationReadiness:GenerationReadiness}>("/api/admin/operations/providers"),
   apiRequest<{events:AuditRow[]}>("/api/admin/operations/audit?limit=100"),
   apiRequest<{sessions:AdminSessionRow[]}>("/api/admin/operations/sessions?limit=100"),
   apiRequest<OwnerSecurity>("/api/security/owner")
  ]);
  const [overviewResult,usersResult,jobsResult,providersResult,auditResult,sessionsResult,ownerSecurityResult]=coreResults;
  if(requestId!==refreshSequence)return;
  const unavailable:string[]=[];
  if(overviewResult.status==="fulfilled")state.overview=overviewResult.value.overview;else unavailable.push("overview");
  if(usersResult.status==="fulfilled")state.users=usersResult.value.users;else unavailable.push("account directory");
  if(jobsResult.status==="fulfilled")state.jobs=jobsResult.value.jobs;else unavailable.push("job monitor");
  if(providersResult.status==="fulfilled"){state.providers=providersResult.value.providers;state.providerSummary=providersResult.value.summary;state.generationReadiness=providersResult.value.generationReadiness;}else unavailable.push("provider readiness");
  if(auditResult.status==="fulfilled")state.audit=auditResult.value.events;else unavailable.push("audit activity");
  if(sessionsResult.status==="fulfilled"){adminSessions=sessionsResult.value.sessions;adminSessionMessage="";}else{adminSessions=[];adminSessionMessage="Session inventory unavailable; verify Supabase session storage.";unavailable.push("session inventory");}
  if(ownerSecurityResult.status==="fulfilled")ownerSecurity=ownerSecurityResult.value;else ownerSecurity=null;
  adminControlsReady=usersResult.status==="fulfilled"&&(usersResult.value as any).accountControlsReady===true;
  const billingResults=await Promise.allSettled([
   apiRequest<any>("/api/admin/billing/provider-readiness"),
   apiRequest<any>("/api/admin/subscriptions/reconciliation?limit=50"),
   apiRequest<any>("/api/admin/billing/recovery?limit=50")
  ]);
  const [providerBilling,subscriptionReconciliation,billingRecovery]=billingResults;
  if(requestId!==refreshSequence)return;
  const billingUnavailable:string[]=[];
  if(providerBilling.status==="fulfilled")state.billingOps.provider=providerBilling.value;else billingUnavailable.push("provider readiness");
  if(subscriptionReconciliation.status==="fulfilled")state.billingOps.reconciliation=subscriptionReconciliation.value;else billingUnavailable.push("subscription reconciliation");
  if(billingRecovery.status==="fulfilled")state.billingOps.recovery=billingRecovery.value;else billingUnavailable.push("billing recovery");
  const billingAvailable=[state.billingOps.provider,state.billingOps.reconciliation,state.billingOps.recovery].filter(value=>value!==null).length;
  state.billingOps.access=billingAvailable===3&&billingUnavailable.length===0?"ready":billingAvailable>0?"partial":"restricted";
  state.billingOps.message=billingUnavailable.length
   ?"Billing refresh incomplete: "+billingUnavailable.join(", ")+" unavailable. Previously loaded results are retained."
   :billingAvailable===0
    ?"Billing endpoints are disabled or require a recent owner MFA challenge or an explicitly provisioned finance role."
    :"";
  if(unavailable.length===0&&billingUnavailable.length===0)state.updatedAt=new Date().toISOString();
  const refreshUnavailable=[...unavailable,...billingUnavailable.map(value=>"billing "+value)];
  state.error=refreshUnavailable.length
   ?"Partial refresh: "+refreshUnavailable.join(", ")+" unavailable. Other sections remain available; previously loaded values are retained where a refresh failed."
   :"";
 }catch(error){if(requestId===refreshSequence)state.error=error instanceof Error?error.message:"Administrator data could not be loaded. Check the administrator allowlist and sign-in.";}
 finally{if(requestId===refreshSequence){state.loading=false;paint();}}
}
function paint(){const view=document.querySelector<HTMLElement>("#view");if(view?.dataset.adminOperations==="true")view.innerHTML=renderAdminOperationsWorkspace();}
export function initAdminOperationsWorkspace(){
 document.addEventListener("click",event=>{const target=event.target as HTMLElement;if(target.closest("[data-admin-ops-refresh]")||target.closest("[data-operator-review-refresh]"))void loadAdminOperationsWorkspace();if(target.closest("[data-admin-user-clear]")){state.userQuery="";void loadAdminOperationsWorkspace();}});
 document.addEventListener("submit",async event=>{
  const target=event.target as HTMLElement;
  const openReviewForm=target.closest<HTMLFormElement>("[data-operator-review-open]");
  if(openReviewForm){
   event.preventDefault();
   const values=new FormData(openReviewForm),receiptId=String(values.get("receiptId")||""),
    decision=String(values.get("decision")||""),providerTaskId=String(values.get("providerTaskId")||"").trim(),
    evidenceType=String(values.get("evidenceType")||"").trim(),rationale=String(values.get("rationale")||"").trim(),
    file=values.get("evidenceFile");
   if(!(file instanceof File)||!["provider_task_found","provider_absence_confirmed"].includes(decision)||
      (decision==="provider_task_found"&&!providerTaskId)||rationale.length<12){
    state.operatorReviewMessage="Choose a valid evidence file, finding and rationale. A provider task ID is required when a task was found.";paint();return;
   }
   const button=openReviewForm.querySelector<HTMLButtonElement>('button[type="submit"]');if(button)button.disabled=true;
   try{
    state.operatorReviewMessage="Uploading private evidence and verifying the stored bytes…";paint();
    const evidence=await uploadOperatorEvidence({receiptId,purpose:"opening",file});
    await apiRequest("/api/admin/operations/transformation-reviews",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
     receiptId,decision,providerTaskId:decision==="provider_task_found"?providerTaskId:null,
     evidenceType,evidenceReference:evidence.evidenceReference,evidenceSha256:evidence.sha256,rationale
    })});
    state.operatorReviewMessage="Evidence verified and review opened. A different AAL2 operator must make the independent decision.";
    openReviewForm.reset();await loadAdminOperationsWorkspace();
   }catch(error){state.operatorReviewMessage=error instanceof Error?error.message:"Evidence upload or review opening failed.";if(button)button.disabled=false;paint();}
   return;
  }
  const decisionForm=target.closest<HTMLFormElement>("[data-operator-review-decision]");
  if(decisionForm){
   event.preventDefault();
   const values=new FormData(decisionForm),reviewId=String(values.get("reviewId")||""),
    receiptId=String(values.get("receiptId")||""),decision=String(values.get("decision")||""),
    rationale=String(values.get("rationale")||"").trim(),file=values.get("evidenceFile");
   if(!(file instanceof File)||!["approved","rejected"].includes(decision)||rationale.length<12){
    state.operatorReviewMessage="Choose an independent evidence file, decision and rationale.";paint();return;
   }
   const button=decisionForm.querySelector<HTMLButtonElement>('button[type="submit"]');if(button)button.disabled=true;
   try{
    state.operatorReviewMessage="Uploading and verifying independent reviewer evidence…";paint();
    const evidence=await uploadOperatorEvidence({receiptId,reviewId,purpose:"decision",file});
    await apiRequest("/api/admin/operations/transformation-reviews/"+encodeURIComponent(reviewId)+"/decision",{
     method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
      decision,evidenceReference:evidence.evidenceReference,evidenceSha256:evidence.sha256,rationale
     })
    });
    state.operatorReviewMessage="Independent two-person decision recorded. The fenced worker will reconcile the approved outcome.";
    await loadAdminOperationsWorkspace();
   }catch(error){state.operatorReviewMessage=error instanceof Error?error.message:"Independent review decision failed.";if(button)button.disabled=false;paint();}
   return;
  }
  const accessForm=target.closest<HTMLFormElement>("[data-admin-user-access]");
  if(accessForm){
   event.preventDefault();
   const values=new FormData(accessForm),userId=String(values.get("userId")||""),disabled=accessForm.dataset.disabled==="true",reason=String(values.get("reason")||"").trim();
   if(!userId||reason.length<3){state.error="A target account and an audit reason are required.";paint();return;}
   if(!window.confirm((disabled?"Suspend":"Restore access for")+" this account? This change will be audited."))return;
   const button=accessForm.querySelector<HTMLButtonElement>('button[type="submit"]');if(button)button.disabled=true;
   try{
    const result=await apiRequest<{access:{disabled:boolean};revokedLocalSessions:number;remoteRefreshRevocationConfirmed:boolean}>("/api/admin/operations/users/"+encodeURIComponent(userId)+"/access",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({disabled,reason})});
    state.error=disabled
     ?"Account suspended. "+result.revokedLocalSessions+" local sessions revoked; remote refresh-token revocation "+(result.remoteRefreshRevocationConfirmed?"confirmed.":"not confirmed; the local app deny-list remains active.")
     :"Account access restored. The user must sign in again.";
    await loadAdminOperationsWorkspace();
   }catch(error){state.error=error instanceof Error?error.message:"Account access change failed.";if(button)button.disabled=false;paint();}
   return;
  }
  const reconcileForm=target.closest<HTMLFormElement>("[data-admin-subscription-reconcile]");
  if(reconcileForm){
   event.preventDefault();
   const values=new FormData(reconcileForm);
   const submitButton=reconcileForm.querySelector<HTMLButtonElement>('button[type="submit"]');
   if(submitButton)submitButton.disabled=true;
   state.billingOps.actionMessage="Checking the signed provider event against the selected subscription…";
   paint();
   void apiRequest<{reconciliation:{resolved:boolean}}>(
    "/api/admin/subscriptions/reconciliation/resolve",
    {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
     eventId:String(values.get("eventId")||""),
     subscriptionId:String(values.get("subscriptionId")||"").trim(),
     reason:String(values.get("reason")||"").trim()
    })}
   ).then(result=>{
    state.billingOps.actionMessage=result.reconciliation?.resolved
     ?"Subscription cancellation reconciled and audit history recorded."
     :"The event remains in review; no subscription access was changed.";
    return loadAdminOperationsWorkspace();
   }).catch(error=>{
    state.billingOps.actionMessage=error instanceof Error?error.message:"Subscription reconciliation could not be completed.";
    if(submitButton)submitButton.disabled=false;
    paint();
   });
   return;
  }
  const ownerRevokeForm=target.closest<HTMLFormElement>("[data-owner-revoke-all]");
  if(ownerRevokeForm){
   event.preventDefault();
   const values=new FormData(ownerRevokeForm),reason=String(values.get("reason")||"").trim();
   if(reason.length<8){adminAccountActionMessage="Provide an audit reason of at least 8 characters.";paint();return;}
   if(!window.confirm("This revokes every active owner session, including this browser, and signs you out. Continue?"))return;
   const submit=ownerRevokeForm.querySelector<HTMLButtonElement>('button[type="submit"]');if(submit)submit.disabled=true;
   adminAccountActionMessage="Revoking owner sessions globally…";paint();
   void apiRequest<any>("/api/security/owner/sessions/revoke-all",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason})})
    .then(()=>{window.location.reload();})
    .catch(error=>{adminAccountActionMessage=error instanceof Error?error.message:"Owner sessions could not be revoked.";if(submit)submit.disabled=false;paint();});
   return;
  }
  const accountActionForm=target.closest<HTMLFormElement>("[data-admin-user-action]");
  if(accountActionForm){
   event.preventDefault();
   const values=new FormData(accountActionForm),userId=String(values.get("userId")||""),action=String(values.get("action")||""),reason=String(values.get("reason")||"").trim();
   if(!userId||!["revoke-sessions","suspend","restore"].includes(action)||reason.length<8){adminAccountActionMessage="Choose a valid account action and provide an audit reason of at least 8 characters.";paint();return;}
   const warning=action==="suspend"?"Suspend this customer account and revoke all active sessions?":action==="restore"?"Restore sign-in for this customer account?":"Revoke all active sessions for this customer account?";
   if(!window.confirm(warning))return;
   const submit=accountActionForm.querySelector<HTMLButtonElement>('button[type="submit"]');if(submit)submit.disabled=true;
   adminAccountActionMessage="Submitting the audited account security action…";paint();
   void apiRequest<any>("/api/admin/operations/users/"+encodeURIComponent(userId)+"/"+action,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason})})
    .then(result=>{adminAccountActionMessage="Account security action completed: "+action.replaceAll("-"," ")+". "+(action==="restore"?"The customer must sign in again.":"Session revocation: "+(result.result?.remoteRevocationConfirmed===false?"not confirmed":result.result?.remoteRevoked===false?"no active session":"confirmed")+".")+" Refreshing account status.";return loadAdminOperationsWorkspace();})
    .catch(error=>{adminAccountActionMessage=error instanceof Error?error.message:"Account security action failed.";if(submit)submit.disabled=false;paint();});
   return;
  }
  const complimentaryForm=target.closest<HTMLFormElement>("[data-admin-free-access-grant]");
  if(complimentaryForm){
   event.preventDefault();
   const values=new FormData(complimentaryForm),customerId=String(values.get("customerId")||""),periodDays=Number(values.get("periodDays")||0),reason=String(values.get("reason")||"").trim();
   const customer=state.users.find(user=>user.id===customerId&&user.authSource==="supabase"&&user.accountStatus==="active"&&user.emailVerified===true&&!user.isSuspended&&!user.ownerProtected&&!user.platformAdminRole);
   if(!adminControlsReady||state.billingOps.access==="restricted"){adminAccountActionMessage="Complimentary grants are disabled until Supabase account administration and the staging billing API are ready.";paint();return;}
   if(!customer||!Number.isInteger(periodDays)||periodDays<1||periodDays>366||reason.length<8){adminAccountActionMessage="Choose an active customer, a period from 1 to 366 days, and an audit reason of at least 8 characters.";paint();return;}
   if(!window.confirm("Grant "+periodDays+" days of the Free plan to "+customer.email+"? This plan includes zero AI credits and keeps AI generation disabled."))return;
   const submit=complimentaryForm.querySelector<HTMLButtonElement>('button[type="submit"]');if(submit)submit.disabled=true;
   adminAccountActionMessage="Granting audited complimentary Free access…";paint();
   const start=new Date(),end=new Date(start.getTime()+periodDays*24*60*60*1000);
   void apiRequest<any>("/api/admin/subscriptions/grant",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({customerId,planCode:"free",periodStart:start.toISOString(),periodEnd:end.toISOString(),reason})})
    .then(result=>{adminAccountActionMessage="Granted "+periodDays+" days of complimentary Free access to "+customer.email+". Zero AI credits were issued; AI generation remains disabled. Subscription ID: "+String(result.subscription?.id||"created")+". Refreshing durable audit history.";return loadAdminOperationsWorkspace();})
    .catch(error=>{adminAccountActionMessage=error instanceof Error?error.message:"Complimentary access could not be granted.";if(submit)submit.disabled=false;paint();});
   return;
  }
  const form=target.closest<HTMLFormElement>("[data-admin-user-search]");
  if(!form)return;
  event.preventDefault();
  const input=form.elements.namedItem("q");
  state.userQuery=input instanceof HTMLInputElement?input.value.trim().slice(0,120):"";
  void loadAdminOperationsWorkspace();
 });
 state.error=isAdminOperationsAllowed()?"Administrator access verified.":"This account is not on the platform administrator allowlist.";
}
