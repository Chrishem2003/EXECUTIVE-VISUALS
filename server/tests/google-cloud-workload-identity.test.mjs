import test from "node:test";
import assert from "node:assert/strict";
import { createGoogleCloudWorkloadIdentity } from "../google-cloud-workload-identity.mjs";

const fixedNow=()=>new Date("2026-12-06T15:45:00.000Z");
const outputPrefix="gs://private-veo-bucket/executive-visuals/veo/";

test("constructs metadata-server workload identity without making network calls",()=>{
 let calls=0;
 const identity=createGoogleCloudWorkloadIdentity({
  outputStorageUri:outputPrefix,fetchImpl:async()=>{calls++;throw new Error("no network during construction");},now:fixedNow
 });
 assert.equal(identity.identityMode,"google-metadata-server");
 assert.equal(identity.storageBucket,"private-veo-bucket");
 assert.equal(identity.storagePrefix,"executive-visuals/veo/");
 assert.equal(calls,0);
});

test("uses the metadata service account and IAM signBlob to create a short-lived V4 GCS URL",async()=>{
 const calls=[];
 const email="veo-worker@executive-visuals.iam.gserviceaccount.com";
 const signature=Buffer.alloc(128,7).toString("base64");
 const fetchImpl=async(url,init={})=>{
  calls.push({url,init});
  if(url.endsWith("/instance/service-accounts/default/email"))return {ok:true,status:200,text:async()=>email};
  if(url.includes("/instance/service-accounts/default/token"))return {ok:true,status:200,json:async()=>({access_token:"short-lived-google-token-123456",expires_in:3600,token_type:"Bearer"})};
  if(url.includes(":signBlob"))return {ok:true,status:200,json:async()=>({signedBlob:signature,keyId:"key-1"})};
  throw new Error("unexpected endpoint");
 };
 const identity=createGoogleCloudWorkloadIdentity({outputStorageUri:outputPrefix,fetchImpl,now:fixedNow});
 const url=await identity.resolveGcsOutputUrl({
  uri:"gs://private-veo-bucket/executive-visuals/veo/output-001.mp4",
  projectId:"executive-visuals-staging",location:"us-central1",model:"veo-3.1-generate-001"
 });
 const parsed=new URL(url);
 assert.equal(parsed.origin,"https://storage.googleapis.com");
 assert.equal(parsed.pathname,"/private-veo-bucket/executive-visuals/veo/output-001.mp4");
 assert.equal(parsed.searchParams.get("X-Goog-Algorithm"),"GOOG4-RSA-SHA256");
 assert.equal(parsed.searchParams.get("X-Goog-Credential"),email+"/20261206/auto/storage/goog4_request");
 assert.equal(parsed.searchParams.get("X-Goog-Date"),"20261206T154500Z");
 assert.equal(parsed.searchParams.get("X-Goog-Expires"),"900");
 assert.equal(parsed.searchParams.get("X-Goog-SignedHeaders"),"host");
 assert.equal(parsed.searchParams.get("X-Goog-Signature"),Buffer.alloc(128,7).toString("hex"));
 assert.equal(calls.length,3);
 assert.equal(calls[0].init.headers["Metadata-Flavor"],"Google");
 assert.equal(calls[1].init.headers["Metadata-Flavor"],"Google");
 assert.equal(calls[2].init.headers.authorization,"Bearer short-lived-google-token-123456");
 const payload=JSON.parse(calls[2].init.body);
 assert.equal(typeof payload.payload,"string");
 assert.ok(Buffer.from(payload.payload,"base64").toString("utf8").includes("GOOG4-RSA-SHA256"));
});

test("uses an explicitly configured service account identity without metadata email lookup",async()=>{
 const calls=[];
 const identity=createGoogleCloudWorkloadIdentity({
  outputStorageUri:outputPrefix,
  serviceAccountEmail:"veo-worker@executive-visuals.iam.gserviceaccount.com",
  fetchImpl:async(url,init={})=>{
   calls.push(url);
   if(url.includes("/token"))return {ok:true,status:200,json:async()=>({access_token:"short-lived-google-token-123456",expires_in:3600})};
   if(url.includes(":signBlob"))return {ok:true,status:200,json:async()=>({signedBlob:Buffer.alloc(128,1).toString("base64")})};
   throw new Error("email metadata should not be requested");
  },now:fixedNow
 });
 await identity.resolveGcsOutputUrl({uri:outputPrefix+"out.mp4",projectId:"staging",location:"us-central1",model:"veo-3.1-generate-001"});
 assert.equal(calls.length,2);
 assert.ok(calls.every(url=>!url.endsWith("/email")));
});

test("refuses GCS objects outside the configured private output prefix before signing",async()=>{
 let calls=0;
 const identity=createGoogleCloudWorkloadIdentity({outputStorageUri:outputPrefix,fetchImpl:async()=>{calls++;throw new Error("must not sign");}});
 for(const uri of [
  "gs://other-bucket/executive-visuals/veo/out.mp4",
  "gs://private-veo-bucket/other-prefix/out.mp4",
  "gs://private-veo-bucket/executive-visuals/veo/../private.mp4",
  "https://storage.googleapis.com/private-veo-bucket/executive-visuals/veo/out.mp4"
 ]){
  const expected=uri.startsWith("gs://")?"GOOGLE_CLOUD_GCS_OBJECT_OUT_OF_SCOPE":"GOOGLE_CLOUD_GCS_OBJECT_INVALID";
  await assert.rejects(()=>identity.resolveGcsOutputUrl({uri,projectId:"p",location:"us-central1",model:"veo-3.1-generate-001"}),{code:expected});
 }
 assert.equal(calls,0);
});

test("rejects invalid service account, GCS prefix, and IAM signature responses",async()=>{
 assert.throws(()=>createGoogleCloudWorkloadIdentity({outputStorageUri:"gs://bucket/prefix"}),{code:"GOOGLE_CLOUD_GCS_PREFIX_INVALID"});
 assert.throws(()=>createGoogleCloudWorkloadIdentity({outputStorageUri:outputPrefix,serviceAccountEmail:"user@example.com"}),{code:"GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID"});
 const identity=createGoogleCloudWorkloadIdentity({
  outputStorageUri:outputPrefix,serviceAccountEmail:"veo-worker@executive-visuals.iam.gserviceaccount.com",
  fetchImpl:async url=>url.includes("/token")
   ?{ok:true,status:200,json:async()=>({access_token:"short-lived-google-token-123456",expires_in:3600})}
   :{ok:true,status:200,json:async()=>({signedBlob:Buffer.from("short").toString("base64")})},now:fixedNow
 });
 await assert.rejects(()=>identity.resolveGcsOutputUrl({uri:outputPrefix+"out.mp4",projectId:"p",location:"us-central1",model:"veo-3.1-generate-001"}),{code:"GOOGLE_CLOUD_GCS_SIGNATURE_INVALID"});
});


test("refuses a signing request that changes the configured project, region or model",async()=>{
 const identity=createGoogleCloudWorkloadIdentity({
  outputStorageUri:outputPrefix,
  expectedProjectId:"executive-visuals-staging",expectedLocation:"us-central1",expectedModel:"veo-3.1-generate-001",
  serviceAccountEmail:"veo-worker@executive-visuals.iam.gserviceaccount.com",
  fetchImpl:async()=>{throw new Error("scope mismatch must fail before signing");}
 });
 await assert.rejects(()=>identity.resolveGcsOutputUrl({
  uri:outputPrefix+"out.mp4",projectId:"different-project",location:"us-central1",model:"veo-3.1-generate-001"
 }),{code:"GOOGLE_CLOUD_GCS_SCOPE_MISMATCH"});
});
