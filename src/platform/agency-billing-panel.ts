type ApiRequest=(path:string,init?:RequestInit)=>Promise<any>;
type Member={member_id:string;email:string;role:string;created_at:string};
type Usage={member_id:string;role:string;status:string;monthly_limit_credits:number;used_this_month:number;remaining_this_month:number|null};
type Seats={seat_limit:number;used_seats:number;available_seats:number};
export function createAgencyBillingPanel(apiRequest:ApiRequest,getProjectId:()=>string){
 const state:{projectId:string;members:Member[];usage:Usage[];seats:Seats|null;seatError:string;error:string;message:string;poolBalance:number|null;personalBalance:number|null}={
  projectId:"",members:[],usage:[],seats:null,seatError:"",error:"",message:"",poolBalance:null,personalBalance:null
 };
 const esc=(value:unknown)=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
 async function load(projectId=getProjectId()){
  state.projectId=projectId||"";state.members=[];state.usage=[];state.seats=null;state.seatError="";state.error="";
  if(!state.projectId)return;
  const base="/api/cloud/projects/"+encodeURIComponent(state.projectId);
  const [directory,usage]=await Promise.all([
   apiRequest<{members:Member[];seatSummary?:Seats|null;seatSummaryError?:{message?:string}|null}>(base+"/members").catch(error=>({members:[],error} as any)),
   apiRequest<{result:Usage[]}>(base+"/credit-pool/members").catch(error=>({result:[],error} as any))
  ]);
  state.members=Array.isArray(directory.members)?directory.members:[];
  state.usage=Array.isArray(usage.result)?usage.result:[];
  state.seats=directory.seatSummary||null;
  state.seatError=String(directory.seatSummaryError?.message||"");
  const failure=(directory as any).error||(usage as any).error;
  if(failure)state.error=failure instanceof Error?failure.message:"Project billing data could not be loaded.";
 }
 function render(){
  const projectId=getProjectId();
  if(!projectId||state.projectId!==projectId)return "";
  const byMember=new Map(state.usage.map(item=>[item.member_id,item]));
  const members=state.members.map(member=>{
   const usage=byMember.get(member.member_id);
   const editor=member.role==="editor";
   return '<article class="agency-seat-member"><div><b>'+esc(member.email||member.member_id)+'</b><small>'+esc(member.role)+' · '+esc(usage?.status||"active")+' · '+Number(usage?.used_this_month||0).toLocaleString()+' credits used'+(usage?.monthly_limit_credits? ' / '+Number(usage.monthly_limit_credits).toLocaleString()+' monthly limit':'')+'</small></div>'+
    (editor?'<form data-agency-seat-policy data-member-id="'+esc(member.member_id)+'" class="inline-form"><input name="monthlyLimitCredits" aria-label="Monthly credit limit" type="number" min="0" max="1000000000" step="1" value="'+Number(usage?.monthly_limit_credits||0)+'" required><select name="status" aria-label="Member spending status"><option value="active" '+(usage?.status==="active"?"selected":"")+'>Active</option><option value="paused" '+(usage?.status==="paused"?"selected":"")+'>Paused</option></select><button class="secondary" type="submit">Save limit</button></form>':'')+
    '<button type="button" class="quiet" data-agency-seat-remove="'+esc(member.member_id)+'">Remove</button></article>';
  }).join("");
  const seat=state.seats?'<div class="notice">Account team seats: <b>'+Number(state.seats.used_seats).toLocaleString()+' / '+Number(state.seats.seat_limit).toLocaleString()+'</b> · '+Number(state.seats.available_seats).toLocaleString()+' available. Seats are counted across workspaces.</div>':'<div class="notice">A verified active subscription with a numeric team-seat entitlement is required before adding collaborators. '+esc(state.seatError)+'</div>';
  return '<section class="panel agency-team-seat-panel"><div class="section-title"><div><div class="eyebrow">AGENCY & STUDIO BILLING</div><h2>Team seats & shared production credits</h2></div><span class="status">Owner controls</span></div><p class="muted">Manage project collaborators, shared credit funding and individual editor limits. Membership additions are disabled unless the subscription service confirms available seats.</p>'+seat+
   (state.error?'<div class="notice">'+esc(state.error)+'</div>':'')+(state.message?'<div class="notice">'+esc(state.message)+'</div>':'')+
   '<form id="agency-seat-invite" class="inline-form"><input name="email" type="email" required maxlength="320" placeholder="teammate@example.com" '+(!state.seats||state.seats.available_seats<1?'disabled':'')+'><select name="role" '+(!state.seats||state.seats.available_seats<1?'disabled':'')+'><option value="editor">Editor · can generate</option><option value="reviewer">Reviewer · can review</option><option value="viewer">Viewer · read only</option></select><button class="primary" '+(!state.seats||state.seats.available_seats<1?'disabled':'')+'>Add team member</button></form>'+
   '<div class="agency-seat-members">'+(members||'<div class="empty">No project members yet.</div>')+'</div>'+
   '<div class="agency-credit-controls"><form id="agency-credit-pool-configure" class="inline-form"><label>Monthly project spend limit<input name="monthlySpendLimitCredits" type="number" min="0" max="1000000000" step="1" value="0" required></label><button class="secondary">Configure shared wallet</button></form><form id="agency-credit-pool-fund" class="inline-form"><label>Move personal credits to project<input name="credits" type="number" min="1" max="100000000" step="1" required></label><button class="secondary">Fund project wallet</button></form>'+(state.poolBalance===null?"":'<small>Project balance: '+Number(state.poolBalance).toLocaleString()+' · Personal balance: '+Number(state.personalBalance||0).toLocaleString()+'</small>')+'</div>'+
   '<p class="muted">The project owner funds the shared wallet. Editors can generate within their approved limits; reviewers and viewers cannot generate. Credit balances and reservations are enforced server-side.</p></section>';
 }
 async function submit(event:Event){
  const form=event.target as HTMLFormElement;if(!(form instanceof HTMLFormElement))return;
  const id=form.id,memberId=form.dataset.memberId||"",base="/api/cloud/projects/"+encodeURIComponent(state.projectId);
  if(!["agency-seat-invite","agency-credit-pool-configure","agency-credit-pool-fund"].includes(id)&&!form.matches("[data-agency-seat-policy]"))return;
  event.preventDefault();state.error="";state.message="";const data=new FormData(form);
  try{
   if(id==="agency-seat-invite"){
    await apiRequest(base+"/members",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:String(data.get("email")||""),role:String(data.get("role")||"viewer")})});
    state.message="Team member added.";form.reset();
   }else if(id==="agency-credit-pool-configure"){
    await apiRequest(base+"/credit-pool",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({monthlySpendLimitCredits:Number(data.get("monthlySpendLimitCredits"))})});
    state.message="Shared project wallet configured.";
   }else if(id==="agency-credit-pool-fund"){
    const result=await apiRequest<{result:any}>(base+"/credit-pool/fund",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"agency-pool-fund-"+crypto.randomUUID()},body:JSON.stringify({credits:Number(data.get("credits"))})});
    const row=Array.isArray(result.result)?result.result[0]:result.result;
    state.poolBalance=Number(row?.pool_balance??0);state.personalBalance=Number(row?.personal_balance??0);state.message="Project wallet funded.";
    form.reset();
   }else if(form.matches("[data-agency-seat-policy]")){
    await apiRequest(base+"/credit-pool/members/"+encodeURIComponent(memberId)+"/policy",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({monthlyLimitCredits:Number(data.get("monthlyLimitCredits")),status:String(data.get("status")||"active")})});
    state.message="Member spending policy updated.";
   }
   await load(state.projectId);renderIntoView();
  }catch(error){state.error=error instanceof Error?error.message:"The team or credit operation failed.";renderIntoView();}
 }
 async function click(event:Event){
  const target=event.target as HTMLElement|null,button=target?.closest<HTMLElement>("[data-agency-seat-remove]");
  if(!button)return;
  const memberId=button.dataset.agencySeatRemove;if(!memberId)return;
  button.setAttribute("aria-busy","true");state.error="";state.message="";
  try{await apiRequest("/api/cloud/projects/"+encodeURIComponent(state.projectId)+"/members/"+encodeURIComponent(memberId),{method:"DELETE"});state.message="Team member removed.";await load(state.projectId);}
  catch(error){state.error=error instanceof Error?error.message:"The member could not be removed.";}
  renderIntoView();
 }
 function renderIntoView(){const host=document.querySelector<HTMLElement>("[data-agency-team-seat-panel]");if(host)host.outerHTML=render();}
 function bind(){document.addEventListener("submit",submit);document.addEventListener("click",click);}
 return{load,render:()=>'<div data-agency-team-seat-panel>'+render()+'</div>',bind};
}
