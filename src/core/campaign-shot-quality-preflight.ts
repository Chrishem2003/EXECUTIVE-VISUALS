export type CampaignShotQualityPreflightStatus="not_applicable"|"missing"|"stale"|"blocked"|"review_required"|"ready_for_human_approval"|"invalid";
export type CampaignShotQualityPreflightResult={
 ready:boolean;
 status:CampaignShotQualityPreflightStatus;
 reportId:string|null;
 score:number|null;
 blockerCount:number;
 warningCount:number;
 blocker:{code:string;message:string}|null;
};
type Campaign={id:string;productionBlueprint?:{id?:string;inputDigest?:string}|null};
type Audit={id?:string;campaignId?:string;blueprintId?:string;blueprintDigest?:string;status?:string;averageScore?:number;blockerCount?:number;warningCount?:number};
export function resolveCampaignShotQualityPreflight({campaign,state}:{campaign:Campaign;state:{shotQualityAudits?:Audit[]}}):CampaignShotQualityPreflightResult{
 const blueprint=campaign?.productionBlueprint;
 if(!blueprint)return {ready:true,status:"not_applicable",reportId:null,score:null,blockerCount:0,warningCount:0,blocker:null};
 if(typeof blueprint.id!=="string"||!blueprint.id||typeof blueprint.inputDigest!=="string"||!/^([a-f0-9]{64})$/i.test(blueprint.inputDigest)){
  return {ready:false,status:"invalid",reportId:null,score:null,blockerCount:0,warningCount:0,blocker:{code:"CAMPAIGN_SHOT_QUALITY_BLUEPRINT_INVALID",message:"The campaign production blueprint is missing a valid identity or input digest. Rebuild the storyboard before requesting a quote."}};
 }
 const report=(Array.isArray(state?.shotQualityAudits)?state.shotQualityAudits:[]).filter(item=>item?.campaignId===campaign.id&&item?.blueprintId===blueprint.id&&item?.blueprintDigest===blueprint.inputDigest).at(-1)||null;
 if(!report)return {ready:false,status:"missing",reportId:null,score:null,blockerCount:0,warningCount:0,blocker:{code:"CAMPAIGN_SHOT_QUALITY_AUDIT_REQUIRED",message:"Run the shot-quality audit for the current production storyboard before requesting a production quote."}};
 const summary={reportId:typeof report.id==="string"?report.id:null,score:typeof report.averageScore==="number"&&Number.isFinite(report.averageScore)?report.averageScore:null,blockerCount:typeof report.blockerCount==="number"&&Number.isSafeInteger(report.blockerCount)&&report.blockerCount>=0?report.blockerCount:0,warningCount:typeof report.warningCount==="number"&&Number.isSafeInteger(report.warningCount)&&report.warningCount>=0?report.warningCount:0};
 if(report.status==="blocked"||summary.blockerCount>0)return {ready:false,status:"blocked",...summary,blocker:{code:"CAMPAIGN_SHOT_QUALITY_AUDIT_BLOCKED",message:"The current storyboard audit found blocking shot-quality issues. Repair the storyboard and rerun the audit before requesting a production quote."}};
 if(report.status==="review_required"||report.status==="ready_for_human_approval")return {ready:true,status:report.status,...summary,blocker:null};
 return {ready:false,status:"invalid",...summary,blocker:{code:"CAMPAIGN_SHOT_QUALITY_AUDIT_INVALID",message:"The current storyboard audit has an unsupported status. Rerun the audit before requesting a production quote."}};
}
