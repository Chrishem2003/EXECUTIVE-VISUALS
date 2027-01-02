import test from "node:test";
import assert from "node:assert/strict";
import {createCustomerDeliveryHandoffService} from "../customer-delivery-handoff.mjs";
import {compileCustomerDeliveryPackage} from "../../src/core/customer-delivery-package.ts";

const ownerId="123e4567-e89b-42d3-a456-426614174000",projectId="223e4567-e89b-42d3-a456-426614174000";
const assetIds=["323e4567-e89b-42d3-a456-426614174000","423e4567-e89b-42d3-a456-426614174000"];
const plan={id:"plan-1",campaignId:"campaign-1",blueprintId:"blueprint-1",blueprintDigest:"a".repeat(64),inputDigest:"b".repeat(64),status:"draft_for_human_review",items:[
 {channel:"tiktok",format:"9:16",deliverable:"Vertical master",openingDirection:"Open with proof",captionDirection:"Short local copy",cta:"Learn more",adaptationChecks:["Rights cleared"]},
 {channel:"youtube",format:"16:9",deliverable:"Landscape master",openingDirection:"Establish scene",captionDirection:"Searchable title",cta:"Visit site",adaptationChecks:["Rights cleared"]}
]};
const campaign={id:"campaign-1",title:"Launch"};
const basePackage=await compileCustomerDeliveryPackage({id:"pkg-1",campaign,distributionPlan:plan,market:"Uganda",locale:"en-UG",createdAt:"2027-01-01T00:00:00.000Z"});
const approvedPackage={...basePackage,status:"approved_for_delivery",review:{...basePackage.review,status:"approved_for_delivery",signoffs:[{reviewerId:ownerId,decision:"approved_for_delivery",note:"Reviewed final package",createdAt:"2027-01-01T00:01:00.000Z"}]}};
const now=new Date("2027-01-02T00:00:00.000Z");
function asset(id,index,overrides={}){
 const spec=basePackage.deliverables[index],dimensions=spec.resolution.split("x").map(Number);
 return {id,ownerId,projectId,name:"final-"+index+".mp4",mediaType:"video/mp4",size:1024,sha256:String(index+1).repeat(64),metadata:{
  rights:{status:"cleared",reference:"license:contract-"+index,expiresAt:"2027-02-01T00:00:00.000Z",requiresSubjectConsent:false},
  probe:{streams:[{codec_type:"video",width:dimensions[0],height:dimensions[1],avg_frame_rate:"30/1"}]},
  ...overrides
 }};
}
function fixture({assetOverrides={},verifyOverrides={},signedOverrides={},receiptOverrides={},verifyError=null,clock=()=>now}={}){
 const assetsById=new Map(assetIds.map((id,index)=>[id,asset(id,index,assetOverrides[index]||{})])),calls=[];
 const assets={
  async verifyStoredObject({ownerId:requestOwner,assetId}){calls.push(["verify",requestOwner,assetId]);if(verifyError)throw verifyError;const item=assetsById.get(assetId);return item?{asset:{...item,...(verifyOverrides[assetId]||{})},verified:true,receipt:{bucket:"executive-visuals-media",path:projectId+"/"+assetId+"/original.mp4",size:item.size,sha256:item.sha256,contentType:item.mediaType,...(receiptOverrides[assetId]||{})}}:null;},
  async createSignedUrl(args){calls.push(["sign",args]);const item=assetsById.get(args.assetId);return{asset:{...item,...(signedOverrides[args.assetId]||{})},url:"https://storage.example.com/signed/object?token=opaque"};}
 };
 return {service:createCustomerDeliveryHandoffService({assets,clock}),calls};
}
const bindings=[{deliverableIndex:0,assetId:assetIds[0]},{deliverableIndex:1,assetId:assetIds[1]}];
const input={ownerId,projectId,deliveryPackage:approvedPackage,campaign,distributionPlan:plan,assetBindings:bindings};

test("creates a checksum-bound handoff with one short-lived private link per approved deliverable",async()=>{
 const f=fixture(),result=await f.service.create(input);
 assert.equal(result.status,"ready_for_customer_download");
 assert.equal(result.downloads.length,2);
 assert.equal(result.downloads[0].format,"9:16");
 assert.equal(result.downloads[0].size,1024);
 assert.match(result.downloads[0].sha256,/^[a-f0-9]{64}$/);
 assert.equal(result.downloads[0].expiresAt,"2027-01-02T00:02:00.000Z");
 assert.match(result.manifestDigest,/^[a-f0-9]{64}$/);
 assert.equal(JSON.stringify(result.manifest).includes("https://"),false,"bearer URLs must never enter the durable manifest");
 assert.equal(result.manifest.downloads.length,2);
 assert.equal(result.manifest.downloads[0].sha256,result.downloads[0].sha256);
 assert.equal(result.providerCalls,0);assert.equal(result.creditsDeducted,0);assert.equal(result.published,false);
 assert.equal(f.calls.filter(call=>call[0]==="verify").length,2);
 assert.equal(f.calls.filter(call=>call[0]==="sign").length,2);
});

test("requires approved, integrity-valid package and exact one-to-one asset bindings",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.service.create({...input,deliveryPackage:basePackage}),{code:"DELIVERY_HANDOFF_SIGNOFF_REQUIRED"});
 await assert.rejects(()=>f.service.create({...input,deliveryPackage:{...approvedPackage,market:"Kenya"}}),{code:"DELIVERY_HANDOFF_PACKAGE_INVALID"});
 await assert.rejects(()=>f.service.create({...input,assetBindings:bindings.slice(0,1)}),{code:"DELIVERY_HANDOFF_BINDINGS_INCOMPLETE"});
 await assert.rejects(()=>f.service.create({...input,assetBindings:[bindings[0],bindings[0]]}),{code:"DELIVERY_HANDOFF_BINDING_INVALID"});
});

test("rejects wrong tenant/project, corrupt checksums, missing files and invalid signed origins",async()=>{
 const wrongProject=fixture({verifyOverrides:{[assetIds[0]]:{projectId:"523e4567-e89b-42d3-a456-426614174000"}}});
 await assert.rejects(()=>wrongProject.service.create(input),{code:"DELIVERY_HANDOFF_ASSET_IDENTITY_INVALID"});
 const wrongPath=fixture({receiptOverrides:{[assetIds[0]]:{path:"other-project/"+assetIds[0]+"/original.mp4"}}});
 await assert.rejects(()=>wrongPath.service.create(input),{code:"DELIVERY_HANDOFF_ASSET_IDENTITY_INVALID"});
 const badDigest=fixture();
 badDigest.service= createCustomerDeliveryHandoffService({assets:{
  ...{},
  async verifyStoredObject(){return{asset:asset(assetIds[0],0),verified:true,receipt:{bucket:"executive-visuals-media",path:"x",size:1024,sha256:"f".repeat(64),contentType:"video/mp4"}}},
  async createSignedUrl(){return{asset:asset(assetIds[0],0),url:"https://storage.example.com/file"}}
 },clock:()=>now});
 await assert.rejects(()=>badDigest.service.create({...input,assetBindings:[bindings[0],bindings[1]]}),{code:"DELIVERY_HANDOFF_ASSET_IDENTITY_INVALID"});
 const badUrl=fixture();
 badUrl.service=createCustomerDeliveryHandoffService({assets:{async verifyStoredObject({assetId}){const index=assetIds.indexOf(assetId);const a=asset(assetId,index);return{asset:a,verified:true,receipt:{bucket:"executive-visuals-media",path:projectId+"/"+assetId+"/original.mp4",size:a.size,sha256:a.sha256,contentType:a.mediaType}}},async createSignedUrl({assetId}){return{asset:asset(assetId,assetIds.indexOf(assetId)),url:"http://storage.example.com/file"}}},clock:()=>now});
 await assert.rejects(()=>badUrl.service.create(input),{code:"DELIVERY_HANDOFF_SIGNED_ASSET_MISMATCH"});
});

test("requires current rights and subject consent evidence and a measured export profile",async()=>{
 const rights=fixture({assetOverrides:{0:{rights:{status:"revoked",reference:"license:revoked"}}}});
 await assert.rejects(()=>rights.service.create(input),{code:"DELIVERY_HANDOFF_RIGHTS_NOT_CLEARED"});
 const consent=fixture({assetOverrides:{0:{rights:{status:"cleared",reference:"license:ok",requiresSubjectConsent:true},subjectConsent:{status:"pending",reference:"consent:pending"}}}});
 await assert.rejects(()=>consent.service.create(input),{code:"DELIVERY_HANDOFF_CONSENT_NOT_CLEARED"});
 const expired=fixture({assetOverrides:{0:{rights:{status:"cleared",reference:"license:old",expiresAt:"2027-01-01T00:00:00.000Z"}}}});
 await assert.rejects(()=>expired.service.create(input),{code:"DELIVERY_HANDOFF_RIGHTS_NOT_CLEARED"});
 const wrongProfile=fixture({assetOverrides:{0:{probe:{streams:[{codec_type:"video",width:640,height:480,avg_frame_rate:"24/1"}]}}}});
 await assert.rejects(()=>wrongProfile.service.create(input),{code:"DELIVERY_HANDOFF_MEDIA_QC_FAILED"});
});

test("bounds URL lifetime and validates owner/project scope before touching storage",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.service.create({...input,expiresInSeconds:301}),{code:"DELIVERY_HANDOFF_TTL_INVALID"});
 await assert.rejects(()=>f.service.create({...input,projectId:"bad"}),{code:"DELIVERY_HANDOFF_SCOPE_INVALID"});
 assert.equal(f.calls.length,0);
});
