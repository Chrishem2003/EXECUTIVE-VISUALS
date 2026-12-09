import test from "node:test";
import assert from "node:assert/strict";
import { requireStagingConfiguration, runNeonStorageRoundTrip } from "../../scripts/accept-neon-storage-roundtrip.mjs";

function storageFixture({verifyReceipt=null,verifyError=null,readinessError=null,readinessBucket=null,uploadReceipt=null,removeResult=true,removeError=null}={}) {
  const calls=[];
  const storage={
    bucket:"executive-visuals-media",
    async checkReadiness(){calls.push(["readiness"]);if(readinessError)throw readinessError;return {ready:true,storage:"private",bucket:readinessBucket||this.bucket};},
    async upload(path,bytes,contentType){calls.push(["upload",path,Buffer.from(bytes),contentType]);return uploadReceipt||{bucket:this.bucket,path,size:bytes.byteLength,contentType};},
    async verifyObject(path,options){calls.push(["verify",path,options]);if(verifyError)throw verifyError;return verifyReceipt||{
      bucket:this.bucket,path,size:options.expectedSize,sha256:options.expectedSha256,contentType:options.contentType
    };},
    async remove(path){calls.push(["remove",path]);if(removeError)throw removeError;return removeResult;}
  };
  return {storage,calls};
}

test("requires explicit staging scope and every storage credential without printing secret values",()=>{
 const env={
  NEON_STORAGE_ACCEPTANCE_SCOPE:"staging-only",
  NEON_STORAGE_ENDPOINT:"https://storage.example.test",
  NEON_STORAGE_REGION:"us-east-2",
  NEON_STORAGE_ACCESS_KEY_ID:"test-access-key",
  NEON_STORAGE_SECRET_ACCESS_KEY:"test-secret-key",
  NEON_STORAGE_BUCKET:"executive-visuals-media"
 };
 assert.doesNotThrow(()=>requireStagingConfiguration(env));
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_ACCEPTANCE_SCOPE:"production"}),/staging-only/);
 assert.throws(()=>requireStagingConfiguration({...env,NEON_STORAGE_SECRET_ACCESS_KEY:""}),/NEON_STORAGE_SECRET_ACCESS_KEY/);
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

test("rejects a storage adapter whose configured bucket differs from the requested target before writing",async()=>{
  const f=storageFixture();
  await assert.rejects(
    runNeonStorageRoundTrip(f.storage,{bucket:"unexpected-bucket"}),
    /does not match the configured bucket identity/
  );
  assert.deepEqual(f.calls,[]);
});

test("rejects a readiness receipt for a different bucket before writing",async()=>{
  const f=storageFixture({readinessBucket:"unexpected-bucket"});
  await assert.rejects(
    runNeonStorageRoundTrip(f.storage),
    /exact private bucket/
  );
  assert.deepEqual(f.calls.map(call=>call[0]),["readiness"]);
});

test("rejects a mismatched upload receipt and removes the temporary object",async()=>{
  const f=storageFixture({uploadReceipt:{bucket:"unexpected-bucket",path:"wrong",size:1,contentType:"text/plain"}});
  await assert.rejects(
    runNeonStorageRoundTrip(f.storage),
    /upload returned a receipt that does not match/
  );
  assert.deepEqual(f.calls.map(call=>call[0]),["readiness","upload","remove"]);
  assert.equal(f.calls[1][1],f.calls[2][1]);
});

test("preserves both the primary verification failure and cleanup failure",async()=>{
  const primary=new Error("verification checksum mismatch");
  const cleanup=new Error("object deletion transport failure");
  const f=storageFixture({verifyError:primary,removeError:cleanup});
  await assert.rejects(runNeonStorageRoundTrip(f.storage),error=>{
    assert.equal(error.name,"AggregateError");
    assert.match(error.message,/cleanup was not confirmed/);
    assert.equal(error.errors[0],primary);
    assert.equal(error.errors[1],cleanup);
    return true;
  });
  assert.deepEqual(f.calls.map(call=>call[0]),["readiness","upload","verify","remove"]);
});

test("does not report acceptance success when cleanup throws after verified readback",async()=>{
  const cleanup=new Error("object deletion transport failure");
  const f=storageFixture({removeError:cleanup});
  await assert.rejects(runNeonStorageRoundTrip(f.storage),error=>{
    assert.match(error.message,/cleanup was not confirmed/);
    assert.equal(error.cause,cleanup);
    return true;
  });
  assert.deepEqual(f.calls.map(call=>call[0]),["readiness","upload","verify","remove"]);
});
