import { createHash, randomUUID } from "node:crypto";

const isObject=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const stable=value=>Array.isArray(value)?"["+value.map(stable).join(",")+"]":isObject(value)?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stable(value[key])).join(",")+"}":(JSON.stringify(value)??"null");
const digest=value=>createHash("sha256").update(value,"utf8").digest("hex");
const fail=(message,code)=>Object.assign(new Error(message),{code});
const encode=(value,label)=>{
 if(!isObject(value))throw fail(label+" must be a JSON object.","CAMPAIGN_PACK_INVALID");
 const json=stable(value);
 if(Buffer.byteLength(json,"utf8")>512*1024)throw fail(label+" exceeds the 512 KiB limit.","CAMPAIGN_PACK_TOO_LARGE");
 return json;
};
function validatePerformanceSnapshot(snapshot){
 const text=(value,max)=>typeof value==="string"&&value.length<=max;
 const date=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+"T00:00:00.000Z"))&&new Date(value+"T00:00:00.000Z").toISOString().slice(0,10)===value;
 const numeric=value=>typeof value==="number"&&Number.isFinite(value)&&Math.abs(value)<=1e15;
 const nonNegative=value=>numeric(value)&&value>=0;
 const optionalMetric=(value,allowNegative=false)=>value===null||(allowNegative?numeric(value):nonNegative(value));
 const object=value=>isObject(value);
 const onlyKeys=(value,keys)=>object(value)&&Object.keys(value).every(key=>keys.includes(key));
 if(!onlyKeys(snapshot,["schemaVersion","capturedAt","report","experimentThresholds"])||snapshot.schemaVersion!==1||!Number.isFinite(Date.parse(snapshot.capturedAt))||
    !onlyKeys(snapshot.report,["source","importedAt","periodStart","periodEnd","totals","campaigns","warnings"])||snapshot.report.source!=="csv"||!Number.isFinite(Date.parse(snapshot.report.importedAt))||
    !(snapshot.report.periodStart===null||date(snapshot.report.periodStart))||
    !(snapshot.report.periodEnd===null||date(snapshot.report.periodEnd))||
    (snapshot.report.periodStart!==null&&snapshot.report.periodEnd!==null&&snapshot.report.periodStart>snapshot.report.periodEnd)||
    !object(snapshot.report.totals)||!Array.isArray(snapshot.report.campaigns)||snapshot.report.campaigns.length>10000||
    !Array.isArray(snapshot.report.warnings)||snapshot.report.warnings.length>100){
  throw fail("Campaign performance snapshot metadata is invalid.","CAMPAIGN_PACK_INVALID");
 }
 const totals=snapshot.report.totals;
 if(!onlyKeys(totals,["rows","impressions","clicks","spend","conversions","revenue","currency","clickThroughRatePercent","costPerClick","costPerThousandImpressions","costPerAcquisition","returnOnAdSpend","revenueAfterMediaSpend","conversionRatePercent"])||!Number.isSafeInteger(totals.rows)||totals.rows<1||totals.rows>10000||
    !["impressions","clicks","spend","clickThroughRatePercent"].every(key=>nonNegative(totals[key]))||
    !["conversions","revenue","costPerClick","costPerThousandImpressions","costPerAcquisition","returnOnAdSpend","conversionRatePercent"].every(key=>optionalMetric(totals[key]))||
    !optionalMetric(totals.revenueAfterMediaSpend,true)||
    !(totals.currency===null||typeof totals.currency==="string"&&/^[A-Z0-9 _-]{1,12}$/.test(totals.currency))){
  throw fail("Campaign performance totals are invalid.","CAMPAIGN_PACK_INVALID");
 }
 for(const [index,item] of snapshot.report.campaigns.entries()){
  if(!onlyKeys(item,["campaignId","campaignName","rows","impressions","clicks","spend","conversions","revenue","clickThroughRatePercent","costPerClick","costPerAcquisition","returnOnAdSpend"])||!(item.campaignId===null||text(item.campaignId,180))||
     !text(item.campaignName,180)||!item.campaignName.trim()||
     !Number.isSafeInteger(item.rows)||item.rows<1||item.rows>10000||
     !["impressions","clicks","spend","clickThroughRatePercent"].every(key=>nonNegative(item[key]))||
     !["conversions","revenue","costPerClick","costPerAcquisition","returnOnAdSpend"].every(key=>optionalMetric(item[key]))){
   throw fail("Campaign performance row "+(index+1)+" is invalid.","CAMPAIGN_PACK_INVALID");
  }
 }
 if(snapshot.report.warnings.some(item=>!text(item,500)))throw fail("Campaign performance warnings are invalid.","CAMPAIGN_PACK_INVALID");
 const thresholds=snapshot.experimentThresholds;
 if(!onlyKeys(thresholds,["targetClickThroughRatePercent","targetReturnOnAdSpend","minimumImpressions","minimumClicks"])||!numeric(thresholds.targetClickThroughRatePercent)||thresholds.targetClickThroughRatePercent<=0||thresholds.targetClickThroughRatePercent>100||
    !numeric(thresholds.targetReturnOnAdSpend)||thresholds.targetReturnOnAdSpend<=0||thresholds.targetReturnOnAdSpend>1000||
    !Number.isSafeInteger(thresholds.minimumImpressions)||thresholds.minimumImpressions<1||thresholds.minimumImpressions>1_000_000_000||
    !Number.isSafeInteger(thresholds.minimumClicks)||thresholds.minimumClicks<1||thresholds.minimumClicks>1_000_000_000){
  throw fail("Campaign experiment thresholds are invalid.","CAMPAIGN_PACK_INVALID");
 }
 encode(snapshot,"Campaign performance snapshot");
}
export function validateCampaignDeliveryPack(pack){
 const text=(value,max)=>typeof value==="string"&&value.length<=max;
 const required=(value,max)=>text(value,max)&&value.trim().length>0;
 if(!isObject(pack)||pack.schemaVersion!==1||pack.packType!=="executive_visuals_campaign_delivery"||
    !isObject(pack.campaign)||!required(pack.campaign.product,180)||!required(pack.campaign.promise,1200)||
    !isObject(pack.brand)||!Array.isArray(pack.outputs)||pack.outputs.length<1||pack.outputs.length>40||
    !Array.isArray(pack.claimReview)||pack.claimReview.length>100||
    !Array.isArray(pack.complianceChecks)||pack.complianceChecks.length>40||
    !Number.isFinite(Date.parse(pack.createdAt))||pack.status!=="planning_only_requires_human_review"){
  throw fail("Campaign delivery pack schema or review status is invalid.","CAMPAIGN_PACK_INVALID");
 }
 for(const item of pack.claimReview){
  if(!isObject(item)||!text(item.claim,1200)||!required(item.status,100)||!text(item.note,800))
   throw fail("Campaign claim review metadata is invalid.","CAMPAIGN_PACK_INVALID");
 }
 if(pack.complianceChecks.some(item=>!required(item,500)))throw fail("Campaign compliance checklist is invalid.","CAMPAIGN_PACK_INVALID");
 for(const output of pack.outputs){
  const template=output?.template;
  if(!isObject(output)||!isObject(template)||!required(template.name,120)||!required(template.channel,100)||
     !["9:16","16:9","1:1","4:5","3:4","2:3","21:9","4:3"].includes(template.aspectRatio)||
     !Number.isInteger(template.width)||template.width<1||template.width>8192||
     !Number.isInteger(template.height)||template.height<1||template.height>8192||
     !Array.isArray(output.hooks)||output.hooks.length!==3||
     output.hooks.some(hook=>!isObject(hook)||!required(hook.label,80)||!required(hook.copy,1200))||
     !text(output.captionDraft,1600)||!Array.isArray(output.scriptBeats)||output.scriptBeats.length>10||
     output.scriptBeats.some(beat=>!isObject(beat)||!required(beat.beat,80)||!required(beat.direction,1200)||!Number.isInteger(beat.seconds)||beat.seconds<1||beat.seconds>3600)||
     !Array.isArray(output.productionNotes)||output.productionNotes.length>30||
     output.productionNotes.some(note=>!required(note,500))||
     !Number.isInteger(output.targetDurationSeconds)||output.targetDurationSeconds<1||output.targetDurationSeconds>3600){
   throw fail("Campaign delivery output is incomplete or invalid.","CAMPAIGN_PACK_INVALID");
  }
 }
 if(pack.performanceSnapshot!==undefined)validatePerformanceSnapshot(pack.performanceSnapshot);
 if(pack.researchSource!==null&&pack.researchSource!==undefined){
  if(!isObject(pack.researchSource)||!required(pack.researchSource.url,2048))throw fail("Campaign research source is invalid.","CAMPAIGN_PACK_INVALID");
  let url;try{url=new URL(pack.researchSource.url);}catch{}
  if(!url||url.protocol!=="https:"||url.username||url.password||!text(pack.researchSource.title,180)||!text(pack.researchSource.excerpt,1600))
   throw fail("Campaign research source must be HTTPS and contain no embedded credentials.","CAMPAIGN_PACK_INVALID");
 }
 return pack;
}
function map(row){
 return {id:row.id,projectId:row.project_id,createdBy:row.created_by,revision:Number(row.revision),
  inputHash:row.input_hash,contentHash:row.content_hash,input:JSON.parse(row.input_json),
  pack:JSON.parse(row.content_json),createdAt:row.created_at};
}
export function saveCampaignDeliveryPack(db,{projectId,createdBy,pack}={}){
 if(!db||typeof db.prepare!=="function"||typeof db.exec!=="function")throw new TypeError("A SQLite-compatible database is required.");
 if(typeof projectId!=="string"||!projectId||typeof createdBy!=="string"||!createdBy)throw fail("A project and authenticated creator are required.","CAMPAIGN_PACK_PROJECT_REQUIRED");
 validateCampaignDeliveryPack(pack);
 if(!db.prepare("SELECT id FROM projects WHERE id=?").get(projectId))throw fail("Project not found.","PROJECT_NOT_FOUND");
 const input={campaign:pack.campaign,brand:pack.brand,createdAt:pack.createdAt};
 const inputJson=encode(input,"Campaign pack input"),contentJson=encode(pack,"Campaign pack");
 const inputHash=digest(inputJson),contentHash=digest(contentJson);
 db.exec("BEGIN IMMEDIATE");
 try{
  const revision=Number(db.prepare("SELECT COALESCE(MAX(revision),0)+1 AS revision FROM campaign_delivery_packs WHERE project_id=?").get(projectId).revision);
  const id=randomUUID();
  const row=db.prepare("INSERT INTO campaign_delivery_packs(id,project_id,created_by,revision,input_hash,content_hash,input_json,content_json) VALUES(?,?,?,?,?,?,?,?) RETURNING *")
   .get(id,projectId,createdBy,revision,inputHash,contentHash,inputJson,contentJson);
  db.exec("COMMIT");return map(row);
 }catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
}
export function listCampaignDeliveryPacks(db,{projectId,limit=20}={}){
 if(!projectId)throw fail("Project ID is required.","CAMPAIGN_PACK_QUERY_INVALID");
 const bounded=Number.isInteger(Number(limit))?Math.max(1,Math.min(100,Number(limit))):20;
 return db.prepare("SELECT * FROM campaign_delivery_packs WHERE project_id=? ORDER BY revision DESC LIMIT ?").all(projectId,bounded).map(map);
}
export function getCampaignDeliveryPack(db,{projectId,packId}={}){
 if(!projectId||!packId)return null;
 const row=db.prepare("SELECT * FROM campaign_delivery_packs WHERE project_id=? AND id=?").get(projectId,packId);
 return row?map(row):null;
}
