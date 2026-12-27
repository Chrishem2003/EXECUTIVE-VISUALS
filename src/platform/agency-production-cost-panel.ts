type ApiRequest=<T=any>(path:string,init?:RequestInit)=>Promise<T>;
type CostRow={provider?:string;model?:string;operation?:string;currency?:string;costBasis?:string;eventCount?:number;failedCount?:number;succeededCount?:number;knownCostMinor?:number|null;unpricedEvents?:number};
type MemberRow={memberId?:string;generationCount?:number;reservedCredits?:number;settledCredits?:number;openReservations?:number;releasedReservations?:number};
type Report={projectId:string;periodStart:string;periodEnd:string;generatedAt:string;byProviderModel:CostRow[];byCurrencyAndEvidence:Array<{currency?:string;costBasis?:string;eventCount?:number;knownCostMinor?:number|null;unpricedEvents?:number}>;memberUsage:MemberRow[];settledVideoGeneration:{byProviderModel:Array<{provider?:string;model?:string;currency?:string;settlementCount?:number;reservedAmount?:number;actualAmount?:number;unusedReservationAmount?:number}>;eventRowsTruncated?:boolean};eventRowsTruncated?:boolean;limitations?:string[]};
const csvText=(value:unknown)=>{let text=String(value??"");if(typeof value==="string"&&/^[\\s]*[=+@\\-\\t\\r]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
const csvNumber=(value:unknown)=>value===null||value===undefined||value===""?"":Number.isFinite(Number(value))?Number(value):"";
export function buildAgencyProductionCostCsv(report:Report){
 const rows:unknown[][]=[
  ["Executive Visuals production cost evidence",""],
  ["Project ID",report.projectId],["Period start",report.periodStart],["Period end",report.periodEnd],["Generated at",report.generatedAt],
  [],
  ["Provider/model usage"],["Provider","Model","Operation","Currency","Evidence basis","Events","Succeeded","Failed","Known cost (minor units)","Unpriced events"],
  ...(report.byProviderModel||[]).map(row=>[row.provider||"Unknown",row.model||"Unknown",row.operation||"",row.currency||"",row.costBasis||"",csvNumber(row.eventCount),csvNumber(row.succeededCount),csvNumber(row.failedCount),csvNumber(row.knownCostMinor),csvNumber(row.unpricedEvents)]),
  [],
  ["Currency and evidence quality"],["Currency","Evidence basis","Events","Known cost (minor units)","Unpriced events"],
  ...(report.byCurrencyAndEvidence||[]).map(row=>[row.currency||"",row.costBasis||"",csvNumber(row.eventCount),csvNumber(row.knownCostMinor),csvNumber(row.unpricedEvents)]),
  [],
  ["Settled video-generation ledger"],["Provider","Model","Currency","Settlements","Reserved amount","Actual amount","Unused reservation"],
  ...(report.settledVideoGeneration?.byProviderModel||[]).map(row=>[row.provider||"Unknown",row.model||"Unknown",row.currency||"",csvNumber(row.settlementCount),csvNumber(row.reservedAmount),csvNumber(row.actualAmount),csvNumber(row.unusedReservationAmount)]),
  [],
  ["Team credit activity"],["Member ID","Generations","Reserved credits","Settled credits","Open reservations","Released reservations"],
  ...(report.memberUsage||[]).map(row=>[row.memberId||"Unknown",csvNumber(row.generationCount),csvNumber(row.reservedCredits),csvNumber(row.settledCredits),csvNumber(row.openReservations),csvNumber(row.releasedReservations)]),
  [],
  ["Evidence limitations"],...(report.limitations||[]).map(item=>[item])
 ];
 return "\\uFEFF"+rows.map(row=>row.map(csvText).join(",")).join("\\r\\n");
};
const dateValue=(date:Date)=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
export function createAgencyProductionCostPanel(apiRequest:ApiRequest,getProjectId:()=>string){
 const today=new Date(),end=dateValue(today),startDate=new Date(today);startDate.setDate(startDate.getDate()-29);
 const state:{projectId:string;start:string;end:string;report:Report|null;loading:boolean;error:string;message:string}={projectId:"",start:dateValue(startDate),end,report:null,loading:false,error:"",message:""};
 const esc=(value:unknown)=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
 const number=(value:unknown)=>value===null||value===undefined||value===""?"—":Number.isFinite(Number(value))?Number(value).toLocaleString():"—";
 async function load(projectId=getProjectId()){
  const next=projectId||"";
  if(next!==state.projectId){state.report=null;state.error="";state.message="";}
  state.projectId=next;
 }
 async function refresh(){
  const projectId=getProjectId();
  if(!projectId){state.error="Select a cloud project to view production cost intelligence.";renderIntoView();return;}
  state.loading=true;state.error="";state.message="";renderIntoView();
  try{
   const query=new URLSearchParams({periodStart:state.start,periodEnd:state.end});
   const result=await apiRequest("/api/cloud/projects/"+encodeURIComponent(projectId)+"/production-cost-report?"+query.toString());
   state.report=result.report;state.projectId=projectId;state.message="Owner-scoped production cost evidence loaded. Cost categories remain separate to prevent double counting.";
  }catch(error){state.report=null;state.error=error instanceof Error?error.message:"Production cost evidence could not be loaded.";}
  finally{state.loading=false;renderIntoView();}
 }
 function render(){
  const projectId=getProjectId();
  if(!projectId)return "";
  const report=state.projectId===projectId?state.report:null;
  const providerRows=report?.byProviderModel||[];
  const currencyRows=report?.byCurrencyAndEvidence||[];
  const memberRows=report?.memberUsage||[];
  const videoRows=report?.settledVideoGeneration?.byProviderModel||[];
  const table=(headers:string[],rows:string)=>'<div class="agency-cost-table-wrap"><table class="agency-cost-table"><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join("")+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
  const providerTable=providerRows.length?table(["Provider / model","Operation","Currency","Evidence","Events","Succeeded","Failed","Known cost (minor units)"],providerRows.map(row=>'<tr><td><b>'+esc(row.provider||"Unknown")+'</b><small>'+esc(row.model||"Model not recorded")+'</small></td><td>'+esc(row.operation||"—")+'</td><td>'+esc(row.currency||"—")+'</td><td>'+esc(row.costBasis||"Unspecified")+'</td><td>'+number(row.eventCount)+'</td><td>'+number(row.succeededCount)+'</td><td>'+number(row.failedCount)+'</td><td>'+number(row.knownCostMinor)+'</td></tr>').join("")):'<div class="empty">No provider usage evidence was recorded for this period.</div>';
  const currencyTable=currencyRows.length?table(["Currency","Evidence basis","Events","Known cost (minor units)","Unpriced"],currencyRows.map(row=>'<tr><td>'+esc(row.currency||"—")+'</td><td>'+esc(row.costBasis||"Unspecified")+'</td><td>'+number(row.eventCount)+'</td><td>'+number(row.knownCostMinor)+'</td><td>'+number(row.unpricedEvents)+'</td></tr>').join("")):'<div class="empty">No currency-level evidence is available.</div>';
  const memberTable=memberRows.length?table(["Member ID","Generations","Reserved credits","Settled credits","Open reservations","Released"],memberRows.map(row=>'<tr><td>'+esc(row.memberId||"Unknown")+'</td><td>'+number(row.generationCount)+'</td><td>'+number(row.reservedCredits)+'</td><td>'+number(row.settledCredits)+'</td><td>'+number(row.openReservations)+'</td><td>'+number(row.releasedReservations)+'</td></tr>').join("")):'<div class="empty">No member credit usage was recorded for this period.</div>';
  const videoTable=videoRows.length?table(["Provider / model","Currency","Settlements","Reserved amount","Actual amount","Unused reservation"],videoRows.map(row=>'<tr><td><b>'+esc(row.provider||"Unknown")+'</b><small>'+esc(row.model||"Model not recorded")+'</small></td><td>'+esc(row.currency||"—")+'</td><td>'+number(row.settlementCount)+'</td><td>'+number(row.reservedAmount)+'</td><td>'+number(row.actualAmount)+'</td><td>'+number(row.unusedReservationAmount)+'</td></tr>').join("")):'<div class="empty">No settled video-generation ledger evidence was recorded.</div>';
  const limitations=report?.limitations||[
   "Provider-reported costs, catalogue estimates and settled video costs are separate evidence sources.",
   "Unpriced events are counted but are not assigned invented monetary values.",
   "Provider-reported amounts are not invoice-confirmed without independent reconciliation.",
   "Credit usage is not converted into currency or added to provider cost totals."
  ];
  return '<div data-agency-production-cost-panel><section class="panel agency-production-cost-panel"><div class="section-title"><div><div class="eyebrow">AGENCY INTELLIGENCE · VERIFIED PROJECT EVIDENCE</div><h2>Production cost intelligence</h2></div><span class="status">Owner-only report</span></div><p class="muted">Read-only usage, provider-cost evidence, settled video ledger and member credit activity for the selected project. This report does not estimate missing costs or combine unlike evidence.</p><form id="agency-production-cost-period" class="agency-cost-period"><label>From<input name="periodStart" type="date" required value="'+esc(state.start)+'"></label><label>Through<input name="periodEnd" type="date" required value="'+esc(state.end)+'"></label><button class="primary" type="submit" '+(state.loading?"disabled":"")+'>'+(state.loading?"Loading evidence…":"Load cost report")+'</button></form>'+(state.error?'<div class="notice" role="alert">'+esc(state.error)+'</div>':'')+(state.message?'<div class="notice" role="status">'+esc(state.message)+'</div>':'')+
   (report?'<div class="agency-cost-report-meta"><span>Period <b>'+esc(report.periodStart)+' to '+esc(report.periodEnd)+'</b></span><span>Generated <b>'+esc(new Date(report.generatedAt).toLocaleString())+'</b></span><span>Usage rows capped <b>'+((report.eventRowsTruncated||report.settledVideoGeneration?.eventRowsTruncated)?"Yes · inspect full evidence in ledger":"No")+'</b></span></div><div class="agency-cost-export-row"><button type="button" class="secondary" data-agency-cost-export>Export evidence CSV</button><span class="muted">Separate evidence sections · no blended or inferred totals</span></div><h3>Provider and model usage</h3>'+providerTable+'<h3>Currency and evidence quality</h3>'+currencyTable+'<h3>Settled video-generation ledger</h3>'+videoTable+'<h3>Team credit activity</h3>'+memberTable+'<details class="agency-cost-limitations"><summary>Evidence limitations and interpretation</summary><ul>'+limitations.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul></details>':'<div class="empty">Choose a reporting period and load the owner-scoped project evidence. Reports cover up to 93 inclusive calendar days.</div>')+'</section></div>';
 }
 async function submit(event:Event){
  const form=event.target as HTMLFormElement;if(form.id!=="agency-production-cost-period")return;
  event.preventDefault();const data=new FormData(form);
  state.start=String(data.get("periodStart")||"");state.end=String(data.get("periodEnd")||"");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(state.start)||!/^\d{4}-\d{2}-\d{2}$/.test(state.end)||state.end<state.start){state.error="Choose a valid inclusive date range.";renderIntoView();return;}
  const days=(Date.parse(state.end+"T00:00:00Z")-Date.parse(state.start+"T00:00:00Z"))/86400000;
  if(days>92){state.error="Reports can cover up to 93 inclusive calendar days.";renderIntoView();return;}
  await refresh();
 }
 function renderIntoView(){if(typeof document==="undefined")return;const host=document.querySelector<HTMLElement>("[data-agency-production-cost-panel]");if(host)host.outerHTML=render();}
 function exportCsv(event:Event){
  const target=event.target as HTMLElement|null;
  if(!target?.closest("[data-agency-cost-export]"))return;
  const report=state.projectId===getProjectId()?state.report:null;
  if(!report||typeof document==="undefined"||typeof URL==="undefined"||typeof Blob==="undefined")return;
  const blob=new Blob([buildAgencyProductionCostCsv(report)],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob),anchor=document.createElement("a");
  anchor.href=url;anchor.download="executive-visuals-production-cost-"+report.periodStart+"-to-"+report.periodEnd+".csv";
  document.body.appendChild(anchor);anchor.click();anchor.remove();URL.revokeObjectURL(url);
 }
 function bind(){document.addEventListener("submit",submit);document.addEventListener("click",exportCsv);}
 return{load,refresh,render:()=>render(),bind};
}
