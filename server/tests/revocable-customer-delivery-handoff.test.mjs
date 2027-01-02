import test from "node:test";
import assert from "node:assert/strict";
import {createRevocableCustomerDeliveryHandoffService} from "../revocable-customer-delivery-handoff.mjs";
const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222",assetId="44444444-4444-4444-8444-444444444444";
const sha256="a".repeat(64),now=new Date("2027-01-02T10:00:00.000Z");
function setup({sha=sha256,rights=true}={}){
 const calls=[];
 const grantStore={create:async()=>({grant:{id:"55555555-5555-4555-8555-555555555555"},token:"A".repeat(43)}),resolve:async()=>({id:"55555555-5555-4555-8555-555555555555",ownerId,projectId,assetBindings:[{deliverableIndex:0,assetId,sha256}],expiresAt:"2027-01-02T10:05:00.000Z"}),revoke:async args=>({revoked:true,...args})};
 const assets={verifyStoredObject:async()=>({verified:true,asset:{id:assetId,projectId,size:12,sha256:sha,mediaType:"video/mp4",metadata:{rights:rights?{status:"cleared",reference:"rights-1"}:{status:"revoked",reference:"rights-1"}}},receipt:{bucket:"executive-visuals-media",path:projectId+"/"+assetId+"/original.mp4",sha256:sha,size:12}}),createSignedUrl:async()=>({url:"https://private.example/signed?token=temporary",asset:{id:assetId,projectId,size:12,sha256}})};
 return {calls,service:createRevocableCustomerDeliveryHandoffService({assets,grantStore,clock:()=>new Date(now)})};
}
test("download proxy re-verifies the asset and returns only a short-lived private redirect",async()=>{
 const {service}=setup();const result=await service.resolveDownload({token:"A".repeat(43),deliverableIndex:0});
 assert.equal(result.url,"https://private.example/signed?token=temporary");assert.equal(result.expiresInSeconds,90);assert.equal(result.assetId,assetId);
});
test("download proxy fails closed if the stored asset digest changed",async()=>{
 const {service}=setup({sha:"b".repeat(64)});
 await assert.rejects(()=>service.resolveDownload({token:"A".repeat(43),deliverableIndex:0}),{code:"DELIVERY_GRANT_ASSET_CHANGED"});
});
test("download proxy rechecks current rights before redirecting",async()=>{
 const {service}=setup({rights:false});
 await assert.rejects(()=>service.resolveDownload({token:"A".repeat(43),deliverableIndex:0}),{code:"DELIVERY_GRANT_RIGHTS_REVOKED"});
});
test("download proxy rejects deliverables outside the grant snapshot",async()=>{
 const {service}=setup();
 await assert.rejects(()=>service.resolveDownload({token:"A".repeat(43),deliverableIndex:1}),{code:"DELIVERY_GRANT_ASSET_NOT_FOUND"});
});

test("rechecks revocation immediately before issuing a storage redirect",async()=>{
 let resolutions=0,signedUrls=0;
 const grantStore={
  create:async()=>({grant:{id:"55555555-5555-4555-8555-555555555555"},token:"A".repeat(43)}),
  resolve:async()=>{resolutions++;if(resolutions===1)return {id:"55555555-5555-4555-8555-555555555555",ownerId,projectId,assetBindings:[{deliverableIndex:0,assetId,sha256:sha256}]};throw Object.assign(new Error("revoked"),{code:"DELIVERY_GRANT_REVOKED"});},
  revoke:async()=>({revoked:true})
 };
 const assets={verifyStoredObject:async()=>({verified:true,asset:{id:assetId,projectId,size:12,sha256:sha256,mediaType:"video/mp4",metadata:{rights:{status:"cleared",reference:"rights-1"}}},receipt:{bucket:"executive-visuals-media",path:projectId+"/"+assetId+"/original.mp4",sha256:sha256,size:12}}),createSignedUrl:async()=>{signedUrls++;return {url:"https://private.example/signed",asset:{id:assetId,projectId,size:12,sha256:sha256}};}};
 const service=createRevocableCustomerDeliveryHandoffService({assets,grantStore,clock:()=>new Date(now)});
 await assert.rejects(()=>service.resolveDownload({token:"A".repeat(43),deliverableIndex:0}),{code:"DELIVERY_GRANT_REVOKED"});
 assert.equal(resolutions,2);assert.equal(signedUrls,0);
});
