import test from "node:test";
import assert from "node:assert/strict";
import { requireStagingConfiguration, runNeonStorageRoundTrip } from "../../scripts/accept-neon-storage-roundtrip.mjs";

function storageFixture({verifyReceipt=null,verifyError=null,readinessError=null,uploadReceipt=null,removeResult=true,bucket="executive-visuals-media",readinessBucket=bucket}={}) {
  const calls=[];
  const storage={
    bucket,
    async checkReadiness(){calls.push(["readiness"]);if(readinessError)throw readinessError;return {ready:true,storage:"private",provider:"neon-object-storage",bucket:readinessBucket};},
    async upload(path,bytes,contentType){calls.push(["upload",path,Buffer.from(bytes),contentType]);return uploadReceipt||{bucket:this.bucket,path,size:bytes.byteLength,contentType};},
    async verifyObject(path,options){calls.push(["verify",path,options]);if(verifyError)throw verifyError;return verifyReceipt||{
      bucket:this.bucket,path,size:options.expectedSize,sha256:options.expectedSha256,contentType:options.contentType
    };},
    async remove(path){calls.push(["remove",path]);return removeResult;}
  };
  return {storage,calls};
}

test("requires explicit staging scope and every storage credential without printing secret values",()=>{
 const env={
  NEON_STORAGE_ACCEPTANCE_SCOPE:"staging-only",
  NEON_STORAGE_ENDPOINT:"https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
  NEON_STORAGE_REGION:"us-east-2",
  NEON_STORAGE_ACCESS_KEY_ID:"test-access-key",
  NEON_STORAGE_SECRET_ACCESS_KEY:"test-secret-key",
  NEON_STORAGE_BUCKET:"executive-visuals-media"
 };
 assert.doesNotThrow(()=>requireStagingConfiguration(env));
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_ACCEPTANCE_SCOPE:"production"}),/staging-only/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_SECRET_ACCESS_KEY:""}),/NEON_STORAGE_SECRET_ACCESS_KEY/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_BUCKET:"unexpected-bucket"}),/canonical isolated staging bucket/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_ENDPOINT:"https://production.storage.example.test"}),/isolated staging branch/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_REGION:"us-west-2"}),/isolated staging branch/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_ENDPOINT:"https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech.attacker.example"}),/isolated staging branch/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_ENDPOINT:"https://br-rapid-cherry-bemy096c.storage.attacker.example"}),/isolated staging branch/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_ENDPOINT:"https://user:pass@br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech"}),/isolated staging branch/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_ENDPOINT:"https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech:8443"}),/isolated staging branch/);
});

test("performs a private staging round-trip and removes its unique temporary object",async()=>{
  const f=storageFixture();
  const result=await runNeonStorageRoundTrip(f.storage);
  assert.equal(result.ready,true);
  assert.equal(result.storage,"private");
  assert.equal(result.bucket,"executive-visuals-media");
  assert.equal(result.cleanup,"removed");
  assert.equal(f.calls[0][0],"readiness");
  assert.equal(f.calls[1][0],"upload");
  assert.equal(f.calls[2][0],"verify");
  assert.equal(f.calls[3][0],"remove");
  assert.equal(f.calls[1][1],f.calls[2][1]);
  assert.equal(f.calls[2][1],f.calls[3][1]);
  assert.match(f.calls[1][1],/^[0-9a-f-]{36}\/acceptance\/[0-9a-f-]{36}\.txt$/);
  assert.equal(f.calls[1][3],"text/plain");
  assert.equal(f.calls[2][2].expectedSha256,result.sha256);
});

test("removes the temporary object when checksum or receipt verification fails",async()=>{
  const f=storageFixture({verifyError:new Error("checksum mismatch")});
  await assert.rejects(runNeonStorageRoundTrip(f.storage),/checksum mismatch/);
  assert.equal(f.calls.at(-1)[0],"remove");
});

test("reports the exact temporary object path when cleanup cannot be confirmed",async()=>{
  const f=storageFixture({removeResult:false});
  await assert.rejects(runNeonStorageRoundTrip(f.storage),error=>{
    assert.match(error.message,/cleanup was not confirmed/);
    assert.match(error.message,/[0-9a-f-]{36}\/acceptance\/[0-9a-f-]{36}\.txt/);
    return true;
  });
});

test("does not attempt an object write when private bucket readiness fails",async()=>{
  const f=storageFixture({readinessError:new Error("bucket unavailable")});
  await assert.rejects(runNeonStorageRoundTrip(f.storage),/bucket unavailable/);
  assert.deepEqual(f.calls.map(call=>call[0]),["readiness"]);
});

test("rejects an unexpected verification receipt and still cleans up",async()=>{
  const f=storageFixture({verifyReceipt:{bucket:"wrong-bucket",path:"wrong",size:1,sha256:"a".repeat(64),contentType:"text/plain"}});
  await assert.rejects(runNeonStorageRoundTrip(f.storage),/does not match/);
  assert.equal(f.calls.at(-1)[0],"remove");
});
test("binds the caller, storage client and readiness receipt to the canonical staging bucket before writing",async()=>{
 const wrongClient=storageFixture({bucket:"production-media"});
 await assert.rejects(runNeonStorageRoundTrip(wrongClient.storage),/canonical isolated staging bucket identity/);
 assert.deepEqual(wrongClient.calls,[]);
 const wrongArgument=storageFixture();
 await assert.rejects(runNeonStorageRoundTrip(wrongArgument.storage,{bucket:"production-media"}),/canonical isolated staging bucket identity/);
 assert.deepEqual(wrongArgument.calls,[]);
 const wrongReadiness=storageFixture({readinessBucket:"production-media"});
 await assert.rejects(runNeonStorageRoundTrip(wrongReadiness.storage),/canonical private staging bucket identity/);
 assert.deepEqual(wrongReadiness.calls.map(call=>call[0]),["readiness"]);
});
test("validates the upload receipt before readback and cleans up every rejected upload",async()=>{
 const invalidReceipts=[
  ["bucket",{bucket:"production-media",path:"PLACEHOLDER",size:1,contentType:"text/plain"}],
  ["path",{bucket:"executive-visuals-media",path:"wrong",size:1,contentType:"text/plain"}],
  ["size",{bucket:"executive-visuals-media",path:"PLACEHOLDER",size:0,contentType:"text/plain"}],
  ["content type",{bucket:"executive-visuals-media",path:"PLACEHOLDER",size:1,contentType:"application/octet-stream"}],
  ["missing receipt",null]
 ];
 for(const [label,receipt] of invalidReceipts){
  const f=storageFixture({uploadReceipt:receipt===null?{}:receipt});
  const originalUpload=f.storage.upload;
  f.storage.upload=async(path,bytes,contentType)=>{
   const result=await originalUpload(path,bytes,contentType);
   if(receipt===null)return null;
   return {...result,...receipt,path:receipt.path==="PLACEHOLDER"?path:receipt.path,
    size:receipt.size===1?bytes.byteLength:receipt.size};
  };
  await assert.rejects(runNeonStorageRoundTrip(f.storage),/upload returned a receipt that does not match/,{message:label});
  assert.deepEqual(f.calls.map(call=>call[0]),["readiness","upload","remove"],label);
  assert.equal(f.calls[1][1],f.calls[2][1],label);
 }
});
