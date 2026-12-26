export type CampaignCopySeverity = "blocker" | "warning" | "info";
export interface CampaignCopyIssue {
 code:string; severity:CampaignCopySeverity; title:string; detail:string;
 term?:string; channel?:string; template?:string; location?:string;
}
export interface CampaignCopyAudit {
 status:"blocked"|"review_required"|"clear_for_human_review";
 blockerCount:number; warningCount:number; infoCount:number;
 scannedTextCount:number; scannedDeliverableCount:number;
 issues:CampaignCopyIssue[];
}
type CopyPack={
 campaign?:{product?:string;promise?:string;proof?:string;callToAction?:string};
 brand?:{name?:string;prohibitedTerms?:unknown[];requiredTerms?:unknown[];legalFooter?:string};
 outputs?:Array<{template?:{name?:string;channel?:string};hooks?:Array<{copy?:string}>;captionDraft?:string;scriptBeats?:Array<{direction?:string}>;productionNotes?:string[]}>;
};
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const escapeRegExp=(v:string)=>v.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const ABSOLUTE_CLAIMS=[
 {pattern:/\b(?:guaranteed?|guarantees|guaranteeing)\b/giu,label:"guarantee"},
 {pattern:/\b(?:best|number\s*one|#1|world'?s\s+leading|industry[- ]leading)\b/giu,label:"absolute superiority"},
 {pattern:/\b(?:risk[- ]free|zero risk|no risk|100\s*%\s*(?:safe|effective|guaranteed))\b/giu,label:"absolute safety or efficacy"},
 {pattern:/\b(?:clinically proven|scientifically proven|FDA approved|doctor recommended)\b/giu,label:"regulated or substantiation-sensitive claim"},
 {pattern:/\b(?:cures?|treats?|prevents?)\s+(?:all\s+)?[\p{L}][\p{L}\s-]{1,48}/giu,label:"health outcome claim"},
 {pattern:/\b(?:instant|immediate)\s+(?:results?|transformation|recovery)\b/giu,label:"guaranteed outcome"}
];
export function auditCampaignCopy(pack:CopyPack):CampaignCopyAudit{
 if(!record(pack))throw new TypeError("A campaign delivery pack is required.");
 const issues:CampaignCopyIssue[]=[];
 const add=(issue:CampaignCopyIssue)=>issues.push(issue);
 const campaign=record(pack.campaign)?pack.campaign:{};
 const brand=record(pack.brand)?pack.brand:{};
 const outputs=Array.isArray(pack.outputs)?pack.outputs:[];
 const prohibited=Array.isArray(brand.prohibitedTerms)?brand.prohibitedTerms.map(text).filter(x=>x.length>=2).slice(0,80):[];\n const required=Array.isArray(brand.requiredTerms)?brand.requiredTerms.map(text).filter(x=>x.length>=2).slice(0,80):[];
 let scannedTextCount=0;
 const scan=(value:string,meta:{channel?:string;template?:string;location:string})=>{
  if(!value)return;
  scannedTextCount++;
  for(const term of prohibited){
   const pattern=new RegExp("(?<![\\p{L}\\p{N}])"+escapeRegExp(term)+"(?![\\p{L}\\p{N}])","giu");
   if(pattern.test(value))add({code:"prohibited_brand_term",severity:"blocker",title:"Prohibited brand language",detail:"This draft contains a term restricted by the active brand kit. Replace it before approval.",term, ...meta});
  }
  for(const claim of ABSOLUTE_CLAIMS){
   claim.pattern.lastIndex=0;
   const match=claim.pattern.exec(value);
   if(match)add({code:"substantiation_sensitive_claim",severity:"warning",title:"Substantiation-sensitive wording",detail:"Review this absolute or regulated-sounding statement and attach evidence or rewrite it as a qualified, supportable claim.",term:match[0],...meta});
  }
 };
 const campaignText=[text(campaign.product),text(campaign.promise),text(campaign.proof),text(campaign.callToAction)];
 campaignText.forEach((v,i)=>scan(v,{location:["Product / offer","Core promise","Evidence supplied","Call to action"][i]}));
 outputs.forEach((output,index)=>{
  const template=record(output.template)?output.template:{};
  const meta={channel:text(template.channel)||undefined,template:text(template.name)||"Deliverable "+(index+1)};
  (Array.isArray(output.hooks)?output.hooks:[]).forEach((hook,i)=>scan(text(hook?.copy),{...meta,location:"Hook "+(i+1)}));
  scan(text(output.captionDraft),{...meta,location:"Caption"});
  (Array.isArray(output.scriptBeats)?output.scriptBeats:[]).forEach((beat,i)=>scan(text(beat?.direction),{...meta,location:"Script beat "+(i+1)}));
  (Array.isArray(output.productionNotes)?output.productionNotes:[]).forEach((note,i)=>scan(text(note),{...meta,location:"Production note "+(i+1)}));

  // Required brand language is evaluated per deliverable so a phrase in one
  // channel cannot silently satisfy a different channel's brand requirement.
  const deliverableText=[
   ...(Array.isArray(output.hooks)?output.hooks.map(hook=>text(hook?.copy)):[]),
   text(output.captionDraft),
   ...(Array.isArray(output.scriptBeats)?output.scriptBeats.map(beat=>text(beat?.direction)):[]),
   ...(Array.isArray(output.productionNotes)?output.productionNotes.map(text):[])
  ].filter(Boolean).join("\\n");
  for(const term of required){
   const leading=/^[\\p{L}\\p{N}]/u.test(term)?"(?<![\\\\p{L}\\\\p{N}])":"";
   const trailing=/[\\p{L}\\p{N}]$/u.test(term)?"(?![\\\\p{L}\\\\p{N}])":"";
   const pattern=new RegExp(leading+escapeRegExp(term)+trailing,"iu");
   if(!pattern.test(deliverableText))add({
    code:"required_brand_term_missing",severity:"blocker",
    title:"Required brand language missing",
    detail:"This channel deliverable is missing wording required by the active brand kit. Add the approved phrase or update the brand policy before review.",
    term,...meta,location:"Required brand language"
   });
  }
 });
 if(!text(campaign.promise))add({code:"missing_core_promise",severity:"blocker",title:"Core promise missing",detail:"Define the customer outcome before approving campaign copy."});
 if(!text(campaign.callToAction))add({code:"missing_call_to_action",severity:"blocker",title:"Call to action missing",detail:"Add one clear, measurable audience action."});
 if(!text(campaign.proof))add({code:"missing_evidence",severity:"blocker",title:"Evidence not supplied",detail:"Provide verifiable support for objective product and performance claims before publication."});
 else add({code:"evidence_requires_verification",severity:"warning",title:"Evidence needs independent review",detail:"Supplied evidence has not been independently verified for accuracy, recency, scope or usage rights."});
 if(!text(brand.legalFooter))add({code:"legal_footer_not_configured",severity:"info",title:"No brand legal footer configured",detail:"Confirm whether this campaign requires a legal, pricing, sponsorship or disclosure footer."});
 if(!outputs.length)add({code:"no_delivery_outputs",severity:"blocker",title:"No channel deliverables",detail:"Compile at least one enabled delivery template before reviewing copy."});
 const blockerCount=issues.filter(x=>x.severity==="blocker").length;
 const warningCount=issues.filter(x=>x.severity==="warning").length;
 const infoCount=issues.filter(x=>x.severity==="info").length;
 return {status:blockerCount?"blocked":warningCount?"review_required":"clear_for_human_review",blockerCount,warningCount,infoCount,scannedTextCount,scannedDeliverableCount:outputs.length,issues};
}
