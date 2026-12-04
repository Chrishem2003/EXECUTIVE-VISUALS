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
function validatePack(pack){
 if(!isObject(pack)||pack.schemaVersion!==1||pack.packType!=="executive_visuals_campaign_delivery"||
    !isObject(pack.campaign)||typeof pack.campaign.product!=="string"||!pack.campaign.product.trim()||
    typeof pack.campaign.promise!=="string"||!pack.campaign.promise.trim()||
    !isObject(pack.brand)||!Array.isArray(pack.outputs)||pack.outputs.length<1||pack.outputs.length>40||
    !Array.isArray(pack.claimReview)||!Array.isArray(pack.complianceChecks)||
    !Number.isFinite(Date.parse(pack.createdAt))||pack.status!=="planning_only_requires_human_review"){
  throw fail("Campaign delivery pack schema or review status is invalid.","CAMPAIGN_PACK_INVALID");
 }
 for(const output of pack.outputs){
  if(!isObject(output)||!isObject(output.template)||!Array.isArray(output.hooks)||output.hooks.length!==3||
     !Array.isArray(output.scriptBeats)||!Array.isArray(output.productionNotes)||
     !Number.isInteger(output.targetDurationSeconds)||output.targetDurationSeconds<1||output.targetDurationSeconds>3600){
   throw fail("Campaign delivery output is incomplete or invalid.","CAMPAIGN_PACK_INVALID");
  }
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
 validatePack(pack);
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
