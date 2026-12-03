import { apiRequest } from "../core/api";

type RoutingPolicy={
 ownerId:string;policyId:string;version:string;status:"draft"|"published"|"retired";objective:"cost"|"quality"|"latency";
 allowedRoutes:string[]|null;deniedRoutes:string[];
 budgets:Record<"image"|"video"|"audio",{enabled:boolean;maxPerGenerationUsd:number;monthlySpendLimitUsd:number;maxConcurrentJobs:number}>;
 benchmarkScope:{benchmarkId:string;version:string;taskCategory:string;taskType:string}|null;
 createdAt:string;publishedAt:string|null;notes:string;
};
type Decision={decisionId:string;policyId:string;policyVersion:string;occurredAt:string;record:{request:Record<string,unknown>;plan:{routeDecision:{status:string;reasonCode:string;explanation:string};selectedRoute?:{provider:string;model:string;estimatedProviderCostUsd:number}|null;summary:{pricedRoutes:number;withinBudget:number}}}};
const state:{policies:RoutingPolicy[];decisions:Decision[];events:Array<Record<string,any>>;loading:boolean;busy:boolean;error:string;message:string;lastPlan:any}={
 policies:[],decisions:[],events:[],loading:false,busy:false,error:"",message:"",lastPlan:null
};
const $=<T extends HTMLElement>(selector:string)=>document.querySelector<T>(selector);
const esc=(value:unknown)=>String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const money=(value:unknown)=>typeof value==="number"&&Number.isFinite(value)?"$"+value.toFixed(4):"—";
function jsonBody(value:unknown):RequestInit{return {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(value)};}
function statusPill(status:string){return '<span class="routing-status routing-'+esc(status)+'">'+esc(status.replaceAll("_"," "))+'</span>';}
function policyCard(policy:RoutingPolicy){
 const routes=policy.allowedRoutes===null?"All registered routes":policy.allowedRoutes.join(", ");
 return '<article class="panel routing-policy-card"><div class="routing-policy-top"><div><div class="eyebrow">POLICY · '+esc(policy.version)+'</div><h3>'+esc(policy.policyId)+'</h3></div>'+statusPill(policy.status)+'</div>'+
 '<p class="muted">Objective: <b>'+esc(policy.objective)+'</b> · Allow: '+esc(routes)+' · Deny: '+esc(policy.deniedRoutes.join(", ")||"None")+'</p>'+
 '<div class="routing-budget-grid">'+(["image","video","audio"] as const).map(kind=>{const b=policy.budgets[kind];return '<div><small>'+kind.toUpperCase()+'</small><b>'+(b.enabled?"Enabled":"Disabled")+'</b><span>'+money(b.maxPerGenerationUsd)+' / generation</span><span>'+money(b.monthlySpendLimitUsd)+' / month · '+b.maxConcurrentJobs+' concurrent</span></div>';}).join("")+'</div>'+
 (policy.benchmarkScope?'<p class="muted">Benchmark: '+esc(policy.benchmarkScope.benchmarkId)+' / '+esc(policy.benchmarkScope.version)+' · '+esc(policy.benchmarkScope.taskCategory)+' / '+esc(policy.benchmarkScope.taskType)+'</p>':'')+
 (policy.status==="draft"?'<div class="billing-actions"><button class="primary" data-routing-publish="'+esc(policy.policyId)+'" data-routing-version="'+esc(policy.version)+'">Publish version</button></div>':policy.status==="published"?'<div class="billing-actions"><button class="secondary" data-routing-retire="'+esc(policy.policyId)+'" data-routing-version="'+esc(policy.version)+'">Retire version</button></div>':'')+
 '<small class="muted">Created '+esc(new Date(policy.createdAt).toLocaleString())+'</small></article>';
}
export function renderProductionRoutingWorkspace():string{
 const options=state.policies.filter(item=>item.status==="published").map(item=>'<option value="'+esc(item.policyId)+'|'+esc(item.version)+'">'+esc(item.policyId)+' · '+esc(item.version)+' · '+esc(item.objective)+'</option>').join("");
 return '<div class="workspace-header"><div><div class="eyebrow">INTELLIGENT PRODUCTION CONTROL · BATCH 318</div><h1>Production control centre</h1><p>Version routing policies, set model restrictions and inspect benchmark-aware dry-run decisions before any paid work is approved.</p></div><button class="secondary" data-routing-refresh '+(state.loading||state.busy?"disabled":"")+'>↻ Refresh</button></div>'+
 (state.error?'<div class="notice error">'+esc(state.error)+'</div>':"")+(state.message?'<div class="notice">'+esc(state.message)+'</div>':"")+
 '<section class="panel"><div class="eyebrow">POLICY DESIGNER</div><h2>Create a routing policy version</h2><p class="muted">Published versions are immutable. Create a new version when changing cost, quality, latency, model restrictions or budgets.</p>'+
 '<form id="ev-routing-policy-create"><div class="form-grid"><label>Policy ID<input name="policyId" required maxlength="160" pattern="[A-Za-z0-9][A-Za-z0-9._:-]*" value="studio-default"></label><label>Version<input name="version" required maxlength="160" pattern="[A-Za-z0-9][A-Za-z0-9._:-]*" value="v1"></label><label>Routing objective<select name="objective"><option value="cost">Lowest verified cost</option><option value="quality">Highest benchmarked quality</option><option value="latency">Lowest benchmarked latency</option></select></label><label>Allowed routes · comma separated<input name="allowedRoutes" placeholder="runway/aleph2, luma/ray-3.2"></label><label>Denied routes · comma separated<input name="deniedRoutes" placeholder="provider/model"></label><label class="full">Policy notes<input name="notes" maxlength="2000" placeholder="When this policy should be used"></label></div>'+
 '<div class="routing-budget-grid">'+(["image","video","audio"] as const).map(kind=>'<fieldset><legend>'+kind.toUpperCase()+' BUDGET</legend><label class="routing-toggle"><input name="'+kind+'Enabled" type="checkbox" checked> Allow this modality</label><label>Max per generation (USD)<input name="'+kind+'Max" type="number" min="0.01" max="100000" step="0.01" value="'+(kind==="video"?"10":kind==="image"?"1.5":"0.5")+'" required></label><label>Configured monthly limit (USD)<input name="'+kind+'Monthly" type="number" min="0.01" max="10000000" step="0.01" value="'+(kind==="video"?"500":"100")+'" required></label><label>Max concurrent jobs<input name="'+kind+'Concurrent" type="number" min="1" max="100" step="1" value="2" required></label></fieldset>').join("")+'</div>'+
 '<div class="routing-benchmark-fields"><b>Benchmark scope · required for quality/latency</b><div class="form-grid"><label>Benchmark ID<input name="benchmarkId" placeholder="executive-visuals-core"></label><label>Benchmark version<input name="benchmarkVersion" placeholder="2026-12-v1"></label><label>Task category<input name="taskCategory" placeholder="product-commercial"></label><label>Task type<input name="taskType" placeholder="localized-edit"></label></div></div>'+
 '<button class="primary" type="submit" '+(state.busy?"disabled":"")+'>Save immutable draft →</button></form></section>'+
 '<section class="section-title"><div><div class="eyebrow">VERSIONED ROUTING GOVERNANCE</div><h2>Saved policies</h2></div><span>'+state.policies.length+' versions</span></section>'+
 (state.loading?'<div class="panel loading-state">Loading routing policies…</div>':state.policies.length?'<div class="routing-policy-list">'+state.policies.map(policyCard).join("")+'</div>':'<div class="panel empty">No routing policies yet. Create a draft above, review its restrictions and publish it before planning.</div>')+
 '<section class="panel"><div class="eyebrow">SAFE ROUTE SIMULATOR</div><h2>Plan a video edit</h2><p class="muted">This is a dry run only. It does not submit provider work or reserve credits.</p><form id="ev-routing-plan"><div class="form-grid"><label>Published policy<select name="policy" required '+(!options?"disabled":"")+'>'+options+'</select></label><label>Source duration (seconds)<input name="duration" type="number" min="0.1" max="30" step="0.1" value="8" required></label><label>Output resolution<select name="resolution"><option>720p</option><option>1080p</option><option>4k</option></select></label><label>Edit operation<select name="operation"><option value="localized-edit">Localized edit</option><option value="replace-shot">Replace shot</option><option value="structural-replan">Structural replan</option></select></label><label class="routing-toggle"><input name="includeAudio" type="checkbox"> Include audio</label></div><button class="primary" type="submit" '+(!options||state.busy?"disabled":"")+'>Run governed dry-run →</button></form>'+
 (state.lastPlan?'<div class="routing-plan-result"><div class="routing-policy-top"><b>Latest route decision</b>'+statusPill(state.lastPlan.plan.routeDecision.status)+'</div><h3>'+esc(state.lastPlan.plan.routeDecision.reasonCode)+'</h3><p>'+esc(state.lastPlan.plan.routeDecision.explanation)+'</p><div class="routing-budget-grid"><div><small>SELECTED ROUTE</small><b>'+esc(state.lastPlan.plan.selectedRoute?state.lastPlan.plan.selectedRoute.provider+"/"+state.lastPlan.plan.selectedRoute.model:"None")+'</b><span>'+money(state.lastPlan.plan.selectedRoute?.estimatedProviderCostUsd)+'</span></div><div><small>PER-GENERATION CAP</small><b>'+money(state.lastPlan.budgetGuard.appliedCeilingUsd)+'</b><span>Monthly and concurrency caps are enforced on the guarded Neon workflow reservation path; this dry-run does not reserve work</span></div><div><small>EXECUTION</small><b>Blocked by design</b><span>No provider request · no credit reservation</span></div></div></div>':'')+'</section>'+
 '<section class="panel"><div class="routing-policy-top"><div><div class="eyebrow">APPEND-ONLY DECISION HISTORY</div><h2>Recent routing decisions</h2></div><span>'+state.decisions.length+' records</span></div>'+
 (state.decisions.length?'<div class="table-wrap"><table><thead><tr><th>Time</th><th>Policy</th><th>Decision</th><th>Selected route</th><th>Estimated</th></tr></thead><tbody>'+state.decisions.map(item=>'<tr><td>'+esc(new Date(item.occurredAt).toLocaleString())+'</td><td>'+esc(item.policyId)+' · '+esc(item.policyVersion)+'</td><td>'+esc(item.record.plan.routeDecision.reasonCode)+'</td><td>'+esc(item.record.plan.selectedRoute?item.record.plan.selectedRoute.provider+"/"+item.record.plan.selectedRoute.model:"None")+'</td><td>'+money(item.record.plan.selectedRoute?.estimatedProviderCostUsd)+'</td></tr>').join("")+'</tbody></table></div>':'<div class="empty">No route decisions have been recorded yet.</div>')+
 '<p class="muted">Policy and decision histories are owner-scoped and append-only. Monthly spend and concurrent-job values are configuration only until the authoritative ledger and queue lease integration is complete.</p></section>';
}
export async function loadProductionRoutingWorkspace():Promise<void>{
 state.loading=true;state.error="";try{
  const [policies,decisions,events]=await Promise.all([
   apiRequest<{policies:RoutingPolicy[]}>("/api/production-routing/policies"),
   apiRequest<{decisions:Decision[]}>("/api/production-routing/decisions?limit=50"),
   apiRequest<{events:Array<Record<string,any>>}>("/api/production-routing/events?limit=100")
  ]);
  state.policies=policies.policies||[];state.decisions=decisions.decisions||[];state.events=events.events||[];
 }catch(error){state.error=error instanceof Error?error.message:"Production routing data could not be loaded.";}
 finally{state.loading=false;window.dispatchEvent(new Event("ev:production-routing-updated"));}
}
async function refresh(){await loadProductionRoutingWorkspace();}
async function createPolicy(form:HTMLFormElement){
 const data=new FormData(form),value=(name:string)=>String(data.get(name)||"").trim(),num=(name:string)=>Number(value(name));
 const routes=(name:string)=>value(name)?value(name).split(",").map(item=>item.trim()).filter(Boolean):[];
 const objective=value("objective");
 const benchmarkScope=objective==="cost"?null:{benchmarkId:value("benchmarkId"),version:value("benchmarkVersion"),taskCategory:value("taskCategory"),taskType:value("taskType")};
 const budgets=Object.fromEntries((["image","video","audio"] as const).map(kind=>[kind,{enabled:data.get(kind+"Enabled")==="on",maxPerGenerationUsd:num(kind+"Max"),monthlySpendLimitUsd:num(kind+"Monthly"),maxConcurrentJobs:num(kind+"Concurrent")}])) as RoutingPolicy["budgets"];
 const body={policyId:value("policyId"),version:value("version"),objective,allowedRoutes:routes("allowedRoutes").length?routes("allowedRoutes"):null,deniedRoutes:routes("deniedRoutes"),budgets,benchmarkScope,notes:value("notes")};
 await apiRequest("/api/production-routing/policies",jsonBody(body));
 state.message="Draft policy version saved. Review its limits and publish it when ready.";await refresh();
}
async function lifecycle(button:HTMLElement,action:"publish"|"retire"){
 const id=button.dataset.routingPublish||button.dataset.routingRetire||"",version=button.dataset.routingVersion||"";
 await apiRequest("/api/production-routing/policies/"+encodeURIComponent(id)+"/"+encodeURIComponent(version)+"/"+action,jsonBody({}));
 state.message="Policy "+id+" · "+version+" is now "+(action==="publish"?"published.":"retired.");await refresh();
}
async function runPlan(form:HTMLFormElement){
 const data=new FormData(form),selected=String(data.get("policy")||""),[policyId,version]=selected.split("|");
 if(!policyId||!version)throw new Error("Choose a published routing policy.");
 const request={sourceDurationSeconds:Number(data.get("duration")),resolution:String(data.get("resolution")||"720p"),
  operation:String(data.get("operation")||"localized-edit"),includeAudio:data.get("includeAudio")==="on",pricingDate:new Date().toISOString().slice(0,10)};
 state.lastPlan=await apiRequest("/api/production-routing/video-edit-plan",jsonBody({policyId,version,request}));
 state.message="Dry-run recorded. No provider work or credits were submitted.";await refresh();
}
export function initProductionRoutingWorkspace(){
 if(document.documentElement.dataset.productionRoutingBound==="true")return;
 document.documentElement.dataset.productionRoutingBound="true";
 document.addEventListener("submit",event=>{
  const form=(event.target as HTMLElement).closest<HTMLFormElement>("#ev-routing-policy-create,#ev-routing-plan");
  if(!form)return;event.preventDefault();if(state.busy)return;state.busy=true;state.error="";state.message="";
  const task=form.id==="ev-routing-policy-create"?createPolicy(form):runPlan(form);
  void task.catch(error=>{state.error=error instanceof Error?error.message:"Production routing action failed.";}).finally(()=>{state.busy=false;window.dispatchEvent(new Event("ev:production-routing-updated"));});
 });
 document.addEventListener("click",event=>{
  const target=(event.target as HTMLElement).closest<HTMLElement>("[data-routing-refresh],[data-routing-publish],[data-routing-retire]");
  if(!target||state.busy)return;event.preventDefault();state.busy=true;state.error="";state.message="";
  const task=target.hasAttribute("data-routing-publish")?lifecycle(target,"publish"):target.hasAttribute("data-routing-retire")?lifecycle(target,"retire"):refresh();
  void task.catch(error=>{state.error=error instanceof Error?error.message:"Production routing action failed.";}).finally(()=>{state.busy=false;window.dispatchEvent(new Event("ev:production-routing-updated"));});
 });
 window.addEventListener("ev:production-routing-updated",()=>{const view=$("#view");if(view&&view.dataset.productionRouting==="true")view.innerHTML=renderProductionRoutingWorkspace();});
}
