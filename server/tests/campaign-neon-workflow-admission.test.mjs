import test from "node:test";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {createCampaignNeonWorkflowAdmission,compileCampaignProductionWorkflow} from "../campaign-neon-workflow-admission.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const campaignId="323e4567-e89b-42d3-a456-426614174000";
const variantId="423e4567-e89b-42d3-a456-426614174000";
const quoteId="523e4567-e89b-42d3-a456-426614174000";
const providerJob="623e4567-e89b-42d3-a456-426614174000";
const reservationId="723e4567-e89b-42d3-a456-426614174000";
const workflowQuoteHash="a".repeat(64);
const campaignQuoteHash="b".repeat(64);
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
const campaign={id:campaignId,title:"Arua Creator Launch",objective:"sales",audience:"Ugandan small businesses",productOrService:"Video production",offer:"Launch package",primaryCta:"Start today"};
const variant={id:variantId,status:"approved_for_production",spec:{hooks:["Save time"],offers:["Starter"],ctas:["Start now"],locales:["en-UG"],durationsSec:[15],aspectRatios:["9:16"],sourceAssetIds:[]}};
const selected={quoteId:"provider-quote-1",providerId:"runway",modelId:"gen4.5"};
const productionSnapshot={
 schemaVersion:1,
 scope:{projectId:project,campaignId,variantId,brandVersion:1,brandDigest:"c".repeat(64)},
 generatedAt:"2026-12-27T00:00:00.000Z",
 campaign:{title:campaign.title,objective:campaign.objective,audience:campaign.audience,productOrService:campaign.productOrService,offer:campaign.offer,primaryCta:campaign.primaryCta},
 creativeDNA:{version:1,digest:"c".repeat(64),profile:{voice:{tone:"confident"},colors:[{name:"Ink",hex:"#111111"}]}},
 variant:{id:variantId,status:"approved_for_production",spec:variant.spec},
 routing:{recommendationId:"route-1",requirements:{durationSeconds:15,resolution:"720p",aspectRatio:"9:16"},optimizeFor:"cost",selected},
 assurance:{id:"assurance-1",status:"ready_for_human_approval",counts:{blocked:0}},
 rightsPassports:[]
};
const productionSnapshotHash=digest(productionSnapshot);
const quote={id:quoteId,createdAt:"2026-12-27T00:00:00.000Z",providerQuoteId:selected.quoteId,provider:selected.providerId,model:selected.modelId,brandVersion:1,brandDigest:"c".repeat(64),
 customerCredits:240,productionSnapshotHash,productionSnapshot};
function application({status=202,receipt={}}={}){
 const calls=[];
 return {calls,app:{async create(input){calls.push(input);return {status,body:{runId:quoteId,jobId:providerJob,creditReservationId:reservationId,
  creditReservationKind:"campaign_customer_price",reservedCredits:240,availableCredits:760,providerReservationCount:1,quoteHash:workflowQuoteHash,...receipt}};}}};
}

test("compiles a quote-bound campaign into a valid immutable single-video workflow and retail reservation",()=>{
 const compiled=compileCampaignProductionWorkflow({ownerId:owner,projectId:project,campaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash});
 assert.equal(compiled.runId,quoteId,"the quote ID, not a caller-supplied acceptance key, is the unique durable run key");
 assert.equal(compiled.workflowId,campaignId);
 assert.equal(compiled.snapshot.nodes[0].kind,"video.generate");
 assert.equal(compiled.snapshot.nodes[0].config.provider,"runway");
 assert.equal(compiled.snapshot.nodes[0].config.model,"gen4.5");
 assert.equal(compiled.snapshot.nodes[0].config.durationSeconds,15);
 assert.equal(compiled.snapshot.nodes[0].config.aspectRatio,"9:16");
 assert.match(compiled.snapshot.nodes[0].config.prompt,/Ugandan small businesses/);
 assert.equal(compiled.creditReservation.kind,"campaign_customer_price");
 assert.equal(compiled.creditReservation.credits,240);
 assert.equal(compiled.creditReservation.quotedAt,quote.createdAt);
 assert.equal(compiled.snapshotHash,digest(compiled.snapshot));
});

test("campaign admission calls the existing Neon execution application with separate retail credits",async()=>{
 const f=application();
 const admit=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>f.app});
 const receipt=await admit({ownerId:owner,projectId:project,campaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash,acceptanceId:"823e4567-e89b-42d3-a456-426614174000"});
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].runId,quoteId);
 assert.equal(f.calls[0].creditReservation.kind,"campaign_customer_price");
 assert.equal(f.calls[0].creditReservation.credits,240);
 assert.equal(f.calls[0].snapshot.campaignOrder.quoteHash,campaignQuoteHash);
 assert.equal(receipt.accepted,true);
 assert.equal(receipt.quoteHash,campaignQuoteHash);
 assert.equal(receipt.workflowQuoteHash,workflowQuoteHash);
 assert.equal(receipt.creditReservationId,reservationId);
});

test("different HTTP acceptance keys for one quote reuse the same durable run identity",async()=>{
 const f=application();
 const admit=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>f.app});
 const first=await admit({ownerId:owner,projectId:project,campaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash,acceptanceId:"823e4567-e89b-42d3-a456-426614174000"});
 const second=await admit({ownerId:owner,projectId:project,campaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash,acceptanceId:"923e4567-e89b-42d3-a456-426614174000"});
 assert.equal(first.workflowRunId,second.workflowRunId);
 assert.equal(f.calls[0].snapshotHash,f.calls[1].snapshotHash);
});

test("rejects a tampered snapshot or provider/model drift before touching Neon",async()=>{
 const f=application();
 const admit=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>f.app});
 await assert.rejects(()=>admit({ownerId:owner,projectId:project,campaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot:{...productionSnapshot,campaign:{title:"tampered"}},productionSnapshotHash}),
  error=>error.code==="CAMPAIGN_PRODUCTION_SNAPSHOT_INVALID");
 const mismatched={...productionSnapshot,routing:{...productionSnapshot.routing,selected:{...selected,modelId:"other-model"}}};
 const mismatchHash=digest(mismatched);
 const quoteForMismatch={...quote,productionSnapshotHash:mismatchHash};
 await assert.rejects(()=>admit({ownerId:owner,projectId:project,campaign,variant,quote:quoteForMismatch,quoteHash:campaignQuoteHash,productionSnapshot:mismatched,productionSnapshotHash:mismatchHash}),
  error=>error.code==="CAMPAIGN_WORKFLOW_ROUTE_MISMATCH");
 assert.equal(f.calls.length,0);
});

test("fails closed when Neon is unavailable or returns an incomplete reservation receipt",async()=>{
 const unavailable=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>null});
 await assert.rejects(()=>unavailable({ownerId:owner,projectId:project,campaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash}),
  error=>error.code==="CAMPAIGN_WORKFLOW_ADMISSION_NOT_READY");
 const f=application({receipt:{creditReservationKind:"provider_cost"}});
 const admit=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>f.app});
 await assert.rejects(()=>admit({ownerId:owner,projectId:project,campaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash}),
  error=>error.code==="CAMPAIGN_WORKFLOW_ADMISSION_RECEIPT_INVALID");
});

test("keeps legacy untyped source asset IDs fail-closed until the customer re-quotes with typed roles",async()=>{
 const f=application();
 const admit=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>f.app});
 const withAssets={...variant,spec:{...variant.spec,sourceAssetIds:["823e4567-e89b-42d3-a456-426614174000"]}};
 const snapshotWithAssets={...productionSnapshot,variant:{...productionSnapshot.variant,spec:withAssets.spec}};
 const hashWithAssets=digest(snapshotWithAssets);
 const quoteWithAssets={...quote,productionSnapshotHash:hashWithAssets};
 await assert.rejects(()=>admit({ownerId:owner,projectId:project,campaign,variant:withAssets,quote:quoteWithAssets,quoteHash:campaignQuoteHash,productionSnapshot:snapshotWithAssets,productionSnapshotHash:hashWithAssets}),
  error=>error.code==="CAMPAIGN_WORKFLOW_ASSET_ROLE_RESOLUTION_REQUIRED");
 assert.equal(f.calls.length,0);
});

test("resolves an approved private start-frame asset into the immutable provider input",async()=>{
 const f=application();
 const assetId="823e4567-e89b-42d3-a456-426614174000";
 const roles=[{assetId,role:"start_frame"}];
 const withAssets={...variant,spec:{...variant.spec,sourceAssetRoles:roles}};
 const snapshotWithAssets={...productionSnapshot,variant:{...productionSnapshot.variant,spec:withAssets.spec},rightsPassports:[{id:"b23e4567-e89b-42d3-a456-426614174000",campaignId,assetId,status:"approved",modelReleaseStatus:"not_required",createdAt:"2026-12-27T00:00:00.000Z"}]};
 const hashWithAssets=digest(snapshotWithAssets);
 const quoteWithAssets={...quote,productionSnapshotHash:hashWithAssets};
 const asset={id:assetId,ownerId:owner,projectId:project,state:"ready",mediaType:"image/png",byteSize:1024,sha256:"d".repeat(64)};
 const lookups=[];
 const admit=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>f.app,getWorkflowAssetRepository:()=>({async get(input){lookups.push(input);return asset;}})});
 const receipt=await admit({ownerId:owner,projectId:project,campaign,variant:withAssets,quote:quoteWithAssets,quoteHash:campaignQuoteHash,productionSnapshot:snapshotWithAssets,productionSnapshotHash:hashWithAssets});
 assert.deepEqual(lookups,[{assetId,ownerId:owner,projectId:project}]);
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].snapshot.nodes[0].config.startFrameAssetId,assetId);
 assert.equal(f.calls[0].snapshot.nodes[0].config.rightsConfirmed,true);
 assert.equal(receipt.accepted,true);
});

test("rejects cross-tenant, unready, wrong-media or unsupported-model source assets before Neon admission",async()=>{
 const assetId="923e4567-e89b-42d3-a456-426614174000";
 const roles=[{assetId,role:"start_frame"}];
 const withAssets={...variant,spec:{...variant.spec,sourceAssetRoles:roles}};
 const snapshotWithAssets={...productionSnapshot,variant:{...productionSnapshot.variant,spec:withAssets.spec},rightsPassports:[{id:"c23e4567-e89b-42d3-a456-426614174000",campaignId,assetId,status:"approved",modelReleaseStatus:"not_required",createdAt:"2026-12-27T00:00:00.000Z"}]};
 const hashWithAssets=digest(snapshotWithAssets);
 const quoteWithAssets={...quote,productionSnapshotHash:hashWithAssets};
 const badAssets=[
  {id:assetId,ownerId:"923e4567-e89b-42d3-a456-426614174000",projectId:project,state:"ready",mediaType:"image/png",byteSize:12,sha256:"e".repeat(64)},
  {id:assetId,ownerId:owner,projectId:project,state:"quarantined",mediaType:"image/png",byteSize:12,sha256:"e".repeat(64)},
  {id:assetId,ownerId:owner,projectId:project,state:"ready",mediaType:"video/mp4",byteSize:12,sha256:"e".repeat(64)}
 ];
 for(const asset of badAssets){
  const f=application();
  const admit=createCampaignNeonWorkflowAdmission({getExecutionApplication:()=>f.app,getWorkflowAssetRepository:()=>({async get(){return asset;}})});
  await assert.rejects(()=>admit({ownerId:owner,projectId:project,campaign,variant:withAssets,quote:quoteWithAssets,quoteHash:campaignQuoteHash,productionSnapshot:snapshotWithAssets,productionSnapshotHash:hashWithAssets}),
   error=>error.code==="CAMPAIGN_WORKFLOW_ASSET_RESOLUTION_FAILED");
  assert.equal(f.calls.length,0);
 }
});

test("requires a current approved rights passport and provider-compatible asset roles",()=>{
 const assetId="a23e4567-e89b-42d3-a456-426614174000";
 const roles=[{assetId,role:"source_video"}];
 const withoutRights={...variant,spec:{...variant.spec,sourceAssetRoles:roles}};
 const snapshotWithoutRights={...productionSnapshot,variant:{...productionSnapshot.variant,spec:withoutRights.spec}};
 const hash=digest(snapshotWithoutRights);
 assert.throws(()=>compileCampaignProductionWorkflow({ownerId:owner,projectId:project,campaign,variant:withoutRights,quote:{...quote,productionSnapshotHash:hash},quoteHash:campaignQuoteHash,productionSnapshot:snapshotWithoutRights,productionSnapshotHash:hash}),
  error=>error.code==="MEDIA_RIGHTS_REQUIRED");
 const unsupported={...variant,spec:{...variant.spec,sourceAssetRoles:roles}};
 const unsupportedSnapshot={...productionSnapshot,variant:{...productionSnapshot.variant,spec:unsupported.spec},rightsPassports:[{id:"d23e4567-e89b-42d3-a456-426614174000",campaignId,assetId,status:"approved",modelReleaseStatus:"not_required",createdAt:"2026-12-27T00:00:00.000Z"}]};
 const unsupportedHash=digest(unsupportedSnapshot);
 const compiled=()=>compileCampaignProductionWorkflow({ownerId:owner,projectId:project,campaign,variant:unsupported,quote:{...quote,productionSnapshotHash:unsupportedHash},quoteHash:campaignQuoteHash,productionSnapshot:unsupportedSnapshot,productionSnapshotHash:unsupportedHash,
  resolvedSourceAssets:[{ownerId:owner,projectId:project,asset:{id:assetId,ownerId:owner,projectId:project,state:"ready",mediaType:"video/mp4",byteSize:12,sha256:"f".repeat(64)}}]});
 assert.throws(compiled,error=>error.code==="CAMPAIGN_WORKFLOW_ASSET_ROLE_UNSUPPORTED");
});

test("rejects live campaign or variant edits that diverge from the immutable customer quote",()=>{
 const changedCampaign={...campaign,title:"Changed after quote"};
 assert.throws(()=>compileCampaignProductionWorkflow({ownerId:owner,projectId:project,campaign:changedCampaign,variant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash}),
  error=>error.code==="CAMPAIGN_WORKFLOW_CAMPAIGN_SNAPSHOT_MISMATCH");
 const changedVariant={...variant,spec:{...variant.spec,hooks:["Changed after quote"]}};
 assert.throws(()=>compileCampaignProductionWorkflow({ownerId:owner,projectId:project,campaign,variant:changedVariant,quote,quoteHash:campaignQuoteHash,productionSnapshot,productionSnapshotHash}),
  error=>error.code==="CAMPAIGN_WORKFLOW_VARIANT_SNAPSHOT_MISMATCH");
});
