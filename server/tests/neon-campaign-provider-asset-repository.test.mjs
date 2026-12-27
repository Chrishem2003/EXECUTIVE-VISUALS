import test from "node:test";
import assert from "node:assert/strict";
import {createNeonCampaignProviderAssetRepository} from "../neon-campaign-provider-asset-repository.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const assetId="33333333-3333-4333-8333-333333333333";
const sha256="a".repeat(64);
const workflow={id:assetId,ownerId,projectId,state:"ready",objectPath:ownerId+"/"+projectId+"/"+assetId+"/original.mp4",
 mediaType:"video/mp4",byteSize:4096,sha256};
const provider={id:assetId,ownerId,projectId,objectPath:workflow.objectPath,mediaType:"video/mp4",size:4096,
 sha256,storageBucket:"executive-visuals-media",name:"source.mp4"};
function fixture({workflowOverride={},providerOverride={},signedOverride={}}={}){
 const calls=[];
 const workflowAssets={async get(args){calls.push(["workflow.get",args]);return {...workflow,...workflowOverride};}};
 const providerAssets={
  async get(args){calls.push(["provider.get",args]);return {...provider,...providerOverride};},
  async createSignedUrl(args){calls.push(["provider.sign",args]);return {url:"https://storage.example.com/private/signed",
    asset:{...provider,...signedOverride}};}
 };
 return {repository:createNeonCampaignProviderAssetRepository({workflowAssets,providerAssets}),calls};
}
const scope={ownerId,projectId,assetId};

test("campaign provider bridge resolves only exact ready Neon and provider records",async()=>{
 const {repository,calls}=fixture();
 const result=await repository.get(scope);
 assert.equal(result.id,assetId);
 assert.deepEqual(calls.map(call=>call[0]),["workflow.get","provider.get"]);
 assert.deepEqual(calls[0][1],scope);
});

test("campaign provider bridge rejects cross-tenant, wrong-project and unready Neon records",async()=>{
 for(const workflowOverride of [
  {ownerId:"99999999-9999-4999-8999-999999999999"},
  {projectId:"99999999-9999-4999-8999-999999999999"},
  {state:"quarantined"}
 ]){
  const {repository,calls}=fixture({workflowOverride});
  await assert.rejects(()=>repository.get(scope),error=>error.code==="CAMPAIGN_PROVIDER_ASSET_NOT_READY");
  assert.equal(calls.some(call=>call[0]==="provider.get"),false);
 }
});

test("campaign provider bridge rejects mismatched object path, checksum, size or media type",async()=>{
 for(const providerOverride of [
  {objectPath:"other/object.mp4"},{sha256:"b".repeat(64)},{size:2048},{mediaType:"image/png"}
 ]){
  const {repository,calls}=fixture({providerOverride});
  await assert.rejects(()=>repository.get(scope),error=>error.code==="CAMPAIGN_PROVIDER_ASSET_REGISTRY_MISMATCH");
  assert.equal(calls.some(call=>call[0]==="provider.sign"),false);
 }
});

test("campaign signing rechecks both registries immediately before issuing the short-lived URL",async()=>{
 const {repository,calls}=fixture();
 const signed=await repository.createSignedUrl({...scope,expiresIn:300});
 assert.equal(signed.url,"https://storage.example.com/private/signed");
 assert.deepEqual(calls.map(call=>call[0]),["workflow.get","provider.get","workflow.get","provider.get","provider.sign"]);
 assert.deepEqual(calls.at(-1)[1],{...scope,expiresIn:300});
});

test("campaign signing rejects a provider receipt that changed after the registry lookup",async()=>{
 const {repository,calls}=fixture({signedOverride:{sha256:"b".repeat(64)}});
 await assert.rejects(()=>repository.createSignedUrl(scope),error=>error.code==="CAMPAIGN_PROVIDER_ASSET_SIGNING_MISMATCH");
 assert.equal(calls.at(-1)[0],"provider.sign");
});

test("campaign provider bridge requires both trusted repositories",()=>{
 assert.throws(()=>createNeonCampaignProviderAssetRepository({}),/requires both Neon workflow assets/);
});
